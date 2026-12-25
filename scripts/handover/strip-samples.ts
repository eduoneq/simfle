/**
 * 샘플 제거 CLI — 운영자 콘솔(/admin/backup)에서 내려받은 백업 JSON 에서 샘플 데이터와 데모 계정만 걷어낸
 * 새 백업 JSON 을 만듭니다. 결과 파일은 새 사이트의 /admin/backup [파일 올리기] → 미리 보기 → 복원으로 넣습니다.
 *
 *   npm run handover:strip -- <입력.json> <출력.json>           샘플을 걷어낸 백업 저장
 *   npm run handover:strip -- <입력.json> [<출력.json>] --dry-run  저장하지 않고 표·경고만 출력
 *   npm run handover:strip -- <입력.json> <출력.json> --force      출력 파일이 있으면 덮어쓰기
 *
 * DB 에는 접속하지 않습니다(입력 파일은 읽기만). 메모리 SQLite 에 현재 마이그레이션을 적용해 두고
 * 입력·출력 모두 validateBackupDocument + 임시 DB 복원(applyTables, 외래 키·체크섬 검사)을 통과해야 저장합니다.
 *
 * 샘플 판정 근거
 *  - server/seed.ts: 샘플 광고주·인플루언서는 is_sample = 1, 이메일은 example.com · .invalid 예약 도메인만 씀
 *  - server/services/accounts.ts seedRoleAccounts: 데모 계정 demo.client@ · demo.influencer@ · demo.admin@example.com
 *  - server/services/performance.ts seedPerformanceSample: 샘플 성과 CSV 파일 이름 '샘플_메타광고_성과.csv'
 *  - 참조 관계: 메모리 DB 의 PRAGMA foreign_key_list(마이그레이션 SQL 의 REFERENCES)에서 읽습니다.
 *    부모 행이 제거되면 자식 행도 제거합니다(ON DELETE SET NULL 열도 제거 — 샘플 활동을 설명하는 행이라서).
 *  - 활동 기록(activity_log)에는 외래 키가 없어 entity_type · entity_id · action · meta 로 대상 행을 찾습니다.
 *    대상을 알 수 없는 기록(백업·설정·운영자 공용 비밀번호 로그인 등)은 남깁니다.
 *  - 데모 이메일이 아닌 실제 계정이 샘플 부모 행에 연결돼 있으면(가입할 때 같은 핸들로 연결되는 경우 등)
 *    그 부모 행은 지우지 않고 경고로 알립니다(실제 계정이 깨지지 않게).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { BACKUP_FORMAT, BACKUP_NOTE_MAX, tableLabel } from '../../shared/backup'
import { openDatabase, type Sql } from '../../server/db'
import { DATA_TABLES, type DataTable } from '../../server/migrations'
import { DEMO_ADMIN_EMAIL } from '../../server/services/accounts'
import {
  applyTables,
  serializeBackup,
  tablesChecksum,
  validateBackupDocument,
  type BackupDocument,
  type Row,
  type Tables,
} from '../../server/services/backup'

/* ── 판정 기준 ─────────────────────────────────────────── */

/** seedRoleAccounts 가 만드는 데모 계정 이메일 */
export const DEMO_EMAILS: ReadonlySet<string> = new Set([DEMO_ADMIN_EMAIL, 'demo.client@example.com', 'demo.influencer@example.com'])

/** seedPerformanceSample 이 올리는 샘플 성과 CSV 파일 이름 */
export const SAMPLE_PERFORMANCE_FILENAME = '샘플_메타광고_성과.csv'

/** 예약 도메인(RFC 2606·6761) — 남은 행에 있으면 경고만 합니다. */
const RESERVED_EMAIL = /@(?:[a-z0-9-]+\.)*(?:example\.(?:com|net|org)|example|invalid|test|localhost)$/i

/** 받는 사람·계정 이메일 열 (보내는 주소 from_email 은 기본값이 no-reply@example.com 이라 제외) */
const RECIPIENT_EMAIL_COLUMNS = new Set(['email', 'to_email', 'tax_email'])

/** 활동 기록 entity_type → 대상 테이블 */
const ENTITY_TABLE: Partial<Record<string, DataTable>> = {
  request: 'campaign_requests',
  campaign: 'campaigns',
  participation: 'participations',
  influencer: 'influencers',
  automation_job: 'automation_jobs',
  email_draft: 'email_drafts',
  performance_upload: 'performance_uploads',
}

/** auth.login 의 actor → 계정 테이블 */
const ACTOR_ACCOUNT_TABLE: Partial<Record<string, DataTable>> = {
  광고주: 'advertiser_accounts',
  인플루언서: 'influencer_accounts',
  운영자: 'admin_accounts',
}

/** 실제 계정이 샘플 부모에 연결됐을 때 부모를 지키는 계정 테이블 → 부모 테이블 */
const ACCOUNT_PARENT: ReadonlyArray<{ account: DataTable; column: string; parent: DataTable }> = [
  { account: 'influencer_accounts', column: 'influencer_id', parent: 'influencers' },
  { account: 'advertiser_accounts', column: 'advertiser_id', parent: 'advertisers' },
]

/* ── 형식 ──────────────────────────────────────────────── */

export interface ForeignKey {
  table: DataTable
  column: string
  parent: DataTable
  onDelete: string
}

export interface TableStat {
  table: DataTable
  input: number
  removed: number
  kept: number
}

export interface StripResult {
  doc: BackupDocument
  json: string
  stats: TableStat[]
  /** 제거 내역 중 알아 둘 것(실제 캠페인에 붙은 샘플 인플루언서 참여 등) */
  notes: string[]
  /** 자동으로 지우지 않고 남긴 것 — 사람이 확인 */
  warnings: string[]
  /** 테이블별 판정 규칙(출력용) */
  rules: Array<{ table: DataTable; rule: string }>
  foreignKeys: ForeignKey[]
}

export class StripError extends Error {
  constructor(
    message: string,
    readonly problems: string[] = [],
  ) {
    super(message)
  }
}

/* ── 헬퍼 ─────────────────────────────────────────────── */

function lower(v: unknown): string {
  return typeof v === 'string' ? v.trim().toLowerCase() : ''
}

function idOf(row: Row): number {
  return Number(row.id)
}

function parseMeta(v: unknown): Record<string, unknown> {
  if (typeof v !== 'string' || !v) return {}
  try {
    const parsed = JSON.parse(v)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** 메모리 DB 의 외래 키 목록(데이터 테이블끼리, 부모의 id 를 가리키는 것만) */
export function readForeignKeys(db: Sql): ForeignKey[] {
  const known = new Set<string>(DATA_TABLES)
  const out: ForeignKey[] = []
  for (const t of DATA_TABLES) {
    const rows = db.all<{ table: string; from: string; to: string | null; on_delete: string }>(`PRAGMA foreign_key_list("${t}")`)
    for (const fk of rows) {
      if (!known.has(fk.table)) continue
      if (fk.to && fk.to !== 'id') continue
      out.push({ table: t, column: fk.from, parent: fk.table as DataTable, onDelete: fk.on_delete })
    }
  }
  return out
}

/** 검증 + 임시 메모리 DB 에 넣어 보기. 문제가 있으면 문장 목록을 돌려줍니다. */
function checkRestorable(raw: unknown): { problems: string[]; tables: Tables | null; olderSchema: boolean; absent: DataTable[] } {
  const db = openDatabase(':memory:')
  try {
    const v = validateBackupDocument(db, raw)
    if (v.problems.length || !v.tables || !v.checksum) {
      return { problems: v.problems.map((p) => `${p.code}: ${p.message}`), tables: null, olderSchema: v.olderSchema, absent: v.absentTables }
    }
    const tables = { ...v.tables }
    for (const t of v.absentTables) tables[t] = []
    const scratch = openDatabase(':memory:')
    try {
      const checksum = v.checksum
      scratch.transaction(() => applyTables(scratch, tables, checksum, { projectToBackupColumns: v.olderSchema, omitChecksumTables: v.absentTables }))
    } catch (err) {
      const e = err as { code?: string; message?: string }
      return { problems: [`${e.code ?? 'RESTORE_TRIAL_FAILED'}: ${e.message ?? String(err)}`], tables: null, olderSchema: v.olderSchema, absent: v.absentTables }
    } finally {
      scratch.close()
    }
    return { problems: [], tables: v.tables, olderSchema: v.olderSchema, absent: v.absentTables }
  } finally {
    db.close()
  }
}

/* ── 핵심 ─────────────────────────────────────────────── */

/**
 * 백업 문서(JSON.parse 결과)에서 샘플·데모 계정을 걷어낸 새 백업 문서를 만듭니다. 입력 객체는 바꾸지 않습니다.
 * 입력이나 결과가 복원 검사를 통과하지 못하면 StripError 를 던집니다.
 */
export function stripSamples(raw: unknown): StripResult {
  const input = checkRestorable(raw)
  if (input.problems.length || !input.tables) {
    throw new StripError('입력 파일이 복원할 수 있는 simfle 백업이 아니라서 멈췄어요.', input.problems)
  }
  const src = input.tables
  const header = raw as Record<string, unknown>

  const meta = openDatabase(':memory:')
  let foreignKeys: ForeignKey[]
  try {
    foreignKeys = readForeignKeys(meta)
  } finally {
    meta.close()
  }

  const rowsOf = (t: DataTable): Row[] => src[t] ?? []
  const removed = new Map<DataTable, Set<number>>(DATA_TABLES.map((t) => [t, new Set<number>()]))
  const gone = (t: DataTable, id: unknown) => id !== null && id !== undefined && removed.get(t)!.has(Number(id))
  const warnings: string[] = []
  const notes: string[] = []

  // 1) 씨앗: is_sample 행, 데모 계정, 데모 계정에 보내는 메일, 샘플 성과 CSV
  for (const t of ['advertisers', 'influencers'] as const) for (const r of rowsOf(t)) if (Number(r.is_sample) === 1) removed.get(t)!.add(idOf(r))
  for (const t of ['admin_accounts', 'advertiser_accounts', 'influencer_accounts'] as const) {
    for (const r of rowsOf(t)) if (DEMO_EMAILS.has(lower(r.email))) removed.get(t)!.add(idOf(r))
  }
  for (const r of rowsOf('email_drafts')) if (DEMO_EMAILS.has(lower(r.to_email))) removed.get('email_drafts')!.add(idOf(r))
  for (const r of rowsOf('performance_uploads')) if (r.filename === SAMPLE_PERFORMANCE_FILENAME) removed.get('performance_uploads')!.add(idOf(r))

  // 2) 실제 계정이 연결된 샘플 부모는 지키기
  for (const { account, column, parent } of ACCOUNT_PARENT) {
    for (const r of rowsOf(account)) {
      if (gone(account, r.id)) continue
      const parentId = r[column]
      if (!gone(parent, parentId)) continue
      if (RESERVED_EMAIL.test(lower(r.email))) continue
      removed.get(parent)!.delete(Number(parentId))
      warnings.push(
        `${tableLabel(parent)}(${parent}) id ${parentId}: 샘플 행이지만 실제 계정(${tableLabel(account)} id ${r.id}, ${String(r.email)})이 연결돼 있어 남겼어요. 화면에 '샘플'로 보이니 운영자가 확인해 주세요.`,
      )
    }
  }

  // 3) 참조 따라 자식 제거 (부모 → 자식 순서, 더 바뀌지 않을 때까지)
  const fkByTable = new Map<DataTable, ForeignKey[]>()
  for (const fk of foreignKeys) fkByTable.set(fk.table, [...(fkByTable.get(fk.table) ?? []), fk])
  for (let changed = true; changed; ) {
    changed = false
    for (const t of DATA_TABLES) {
      const fks = fkByTable.get(t)
      if (!fks) continue
      for (const r of rowsOf(t)) {
        if (gone(t, r.id)) continue
        if (fks.some((fk) => gone(fk.parent, r[fk.column]))) {
          removed.get(t)!.add(idOf(r))
          changed = true
        }
      }
    }
  }

  // 4) 활동 기록 — 대상 행이 제거되면 같이 제거
  for (const r of rowsOf('activity_log')) {
    const type = String(r.entity_type ?? '')
    const action = String(r.action ?? '')
    const m = parseMeta(r.meta)
    let target: [DataTable, unknown] | null = null
    if (ENTITY_TABLE[type]) target = [ENTITY_TABLE[type]!, r.entity_id]
    else if (type === 'auth') {
      if (action.startsWith('influencer.')) target = ['influencer_accounts', r.entity_id]
      else if (action.startsWith('advertiser.')) target = ['advertiser_accounts', r.entity_id]
      else if (action === 'admin.created') target = ['admin_accounts', m.account_id]
      else if (action === 'auth.login' && m.account_id != null && ACTOR_ACCOUNT_TABLE[String(r.actor)]) target = [ACTOR_ACCOUNT_TABLE[String(r.actor)]!, m.account_id]
      else if (action === 'auth.failed' && DEMO_EMAILS.has(lower(m.email))) {
        removed.get('activity_log')!.add(idOf(r))
        continue
      }
    }
    if (target && gone(target[0], target[1])) removed.get('activity_log')!.add(idOf(r))
  }

  // 알아 둘 제거 내역
  const removedParticipations = rowsOf('participations').filter((r) => gone('participations', r.id))
  const sampleInRealCampaign = removedParticipations.filter((r) => !gone('campaigns', r.campaign_id) && gone('influencers', r.influencer_id)).length
  const realInSampleCampaign = removedParticipations.filter((r) => gone('campaigns', r.campaign_id) && !gone('influencers', r.influencer_id)).length
  if (sampleInRealCampaign) notes.push(`실제 캠페인에 붙어 있던 샘플 인플루언서 참여 ${sampleInRealCampaign}건을 (배송·게시물·알림과 함께) 제거했어요.`)
  if (realInSampleCampaign) notes.push(`실제 인플루언서가 샘플 캠페인에 신청한 참여 ${realInSampleCampaign}건을 제거했어요(인플루언서 본인 행은 남김).`)
  const realMail = rowsOf('email_drafts').filter((r) => gone('email_drafts', r.id) && !RESERVED_EMAIL.test(lower(r.to_email))).length
  if (realMail) notes.push(`샘플 캠페인·요청·인플루언서에 연결된 메일 초안 중 받는 주소가 예약 도메인이 아닌 ${realMail}건도 제거했어요.`)

  // 5) 결과 테이블
  const out = {} as Tables
  const stats: TableStat[] = []
  for (const t of DATA_TABLES) {
    const rows = rowsOf(t)
    const kept = rows.filter((r) => !gone(t, r.id))
    out[t] = kept
    stats.push({ table: t, input: rows.length, removed: rows.length - kept.length, kept: kept.length })
  }

  // 6) 남은 예약 도메인 이메일 — 실제 데이터일 수 있어 경고만
  for (const t of DATA_TABLES) {
    for (const r of out[t]) {
      for (const [col, v] of Object.entries(r)) {
        if (!RECIPIENT_EMAIL_COLUMNS.has(col) || typeof v !== 'string' || !RESERVED_EMAIL.test(v.trim())) continue
        warnings.push(`${tableLabel(t)}(${t}) id ${r.id} ${col}=${v}: 예약 도메인 이메일이 남아 있어요(샘플 표시가 없어 지우지 않음).`)
      }
    }
  }

  const prevNote = typeof header.note === 'string' ? header.note.trim() : ''
  const note = `${prevNote ? `${prevNote} · ` : ''}samples stripped`.slice(-BACKUP_NOTE_MAX)
  const counts: Record<string, number> = {}
  for (const t of DATA_TABLES) counts[t] = out[t].length
  const doc: BackupDocument = {
    format: BACKUP_FORMAT,
    version: header.version as BackupDocument['version'],
    schema_version: header.schema_version as number,
    app: header.app as BackupDocument['app'],
    created_at: String(header.created_at),
    kind: header.kind as BackupDocument['kind'],
    note,
    counts,
    checksum: tablesChecksum(out),
    tables: out,
  }
  const json = serializeBackup(doc)

  const check = checkRestorable(JSON.parse(json))
  if (check.problems.length) throw new StripError('샘플을 걷어낸 결과가 복원 검사를 통과하지 못해 저장하지 않았어요.', check.problems)

  return { doc, json, stats, notes, warnings, rules: describeRules(foreignKeys), foreignKeys }
}

/** 테이블별 판정 규칙 한 줄씩 (참조 관계는 실제 스키마에서 읽은 값) */
export function describeRules(foreignKeys: ForeignKey[]): Array<{ table: DataTable; rule: string }> {
  const parentsOf = (t: DataTable) =>
    foreignKeys
      .filter((fk) => fk.table === t)
      .map((fk) => `${fk.parent}(${fk.column}${fk.onDelete && fk.onDelete !== 'NO ACTION' ? `, ${fk.onDelete}` : ''})`)
  const extra: Partial<Record<DataTable, string>> = {
    advertisers: 'is_sample = 1 제거. 단 실제 계정(예약 도메인 아닌 이메일)이 연결된 행은 남기고 경고',
    influencers: 'is_sample = 1 제거. 단 실제 계정(예약 도메인 아닌 이메일)이 연결된 행은 남기고 경고',
    admin_accounts: `데모 계정(${DEMO_ADMIN_EMAIL}) 제거`,
    advertiser_accounts: '데모 계정(demo.client@example.com) 제거',
    influencer_accounts: '데모 계정(demo.influencer@example.com) 제거',
    email_drafts: '데모 계정에 보내는 초안 제거. 샘플에 연결된 초안은 SET NULL 열이라도 제거(샘플 활동이라서)',
    performance_uploads: `샘플 파일(${SAMPLE_PERFORMANCE_FILENAME}) 제거. 샘플 캠페인에 연결된 업로드도 제거`,
    activity_log: '외래 키 없음 → entity_type·entity_id(auth 는 action·meta.account_id)로 대상 행을 찾아 그 행이 제거되면 제거. 대상을 알 수 없는 기록(백업·설정·공용 비밀번호 로그인)은 남김',
    ad_keywords: '샘플 표시 없음(운영자가 올린 시트) → 모두 남김',
    ad_influencers: '샘플 표시 없음(운영자가 올린 시트) → 모두 남김',
    analyze_requests: '샘플 표시 없음(방문자 무료 분석 기록) → 모두 남김',
  }
  return DATA_TABLES.map((t) => {
    const parents = parentsOf(t)
    const parts = [extra[t], parents.length ? `부모 ${parents.join(' · ')} 가 제거되면 함께 제거` : null].filter(Boolean)
    return { table: t, rule: parts.length ? parts.join(' / ') : '참조 없음 → 모두 남김' }
  })
}

/* ── CLI ──────────────────────────────────────────────── */

const HELP = `simfle 샘플 제거 CLI

사용법
  npm run handover:strip -- <입력.json> <출력.json>              샘플·데모 계정을 걷어낸 백업 저장
  npm run handover:strip -- <입력.json> [<출력.json>] --dry-run   저장하지 않고 결과 표만 출력
  npm run handover:strip -- <입력.json> <출력.json> --force       출력 파일이 있으면 덮어쓰기

입력: 운영자 콘솔 /admin/backup 에서 내려받은 백업 JSON (읽기만 함)
출력: 새 사이트 /admin/backup [파일 올리기] → 미리 보기 → 복원 으로 넣을 백업 JSON`

/** 한글은 두 칸으로 세어 표를 맞춥니다. */
function width(s: string): number {
  let w = 0
  for (const ch of s) w += /[ᄀ-ᇿ㄰-㆏가-힯　-〿＀-￯]/.test(ch) ? 2 : 1
  return w
}
function pad(s: string, n: number, right = false): string {
  const gap = Math.max(0, n - width(s))
  return right ? ' '.repeat(gap) + s : s + ' '.repeat(gap)
}

export function formatReport(result: StripResult): string {
  const lines: string[] = []
  const name = (t: DataTable) => `${tableLabel(t)} (${t})`
  const w = Math.max(...result.stats.map((s) => width(name(s.table))), 8)
  lines.push(`${pad('테이블', w)}  ${pad('입력', 7, true)}  ${pad('제거', 7, true)}  ${pad('남음', 7, true)}`)
  lines.push('-'.repeat(w + 27))
  let a = 0
  let b = 0
  let c = 0
  for (const s of result.stats) {
    a += s.input
    b += s.removed
    c += s.kept
    lines.push(`${pad(name(s.table), w)}  ${pad(String(s.input), 7, true)}  ${pad(String(s.removed), 7, true)}  ${pad(String(s.kept), 7, true)}`)
  }
  lines.push('-'.repeat(w + 27))
  lines.push(`${pad('합계', w)}  ${pad(String(a), 7, true)}  ${pad(String(b), 7, true)}  ${pad(String(c), 7, true)}`)
  lines.push('')
  lines.push('판정 규칙')
  for (const r of result.rules) lines.push(`  - ${r.table}: ${r.rule}`)
  if (result.notes.length) {
    lines.push('')
    lines.push('알아 둘 제거 내역')
    for (const n of result.notes) lines.push(`  - ${n}`)
  }
  lines.push('')
  if (result.warnings.length) {
    lines.push(`확인이 필요한 항목 ${result.warnings.length}건 (자동으로 지우지 않음)`)
    for (const n of result.warnings) lines.push(`  - ${n}`)
  } else lines.push('확인이 필요한 항목 없음')
  lines.push('')
  lines.push(`체크섬 ${result.doc.checksum}`)
  return lines.join('\n')
}

class UsageError extends Error {}

export function main(argv: string[]): number {
  const flags = new Set(argv.filter((a) => a.startsWith('--')))
  const args = argv.filter((a) => !a.startsWith('--'))
  try {
    if (flags.has('--help') || args.length === 0) {
      console.log(HELP)
      return args.length === 0 && !flags.has('--help') ? 2 : 0
    }
    for (const f of flags) if (!['--dry-run', '--force', '--help'].includes(f)) throw new UsageError(`알 수 없는 옵션입니다: ${f}`)
    const dry = flags.has('--dry-run')
    const [inArg, outArg] = args
    if (args.length > 2) throw new UsageError('인자가 너무 많습니다.')
    if (!dry && !outArg) throw new UsageError('출력 파일 경로가 필요합니다(저장하지 않으려면 --dry-run).')
    const inPath = resolve(inArg)
    if (!existsSync(inPath)) throw new UsageError(`입력 파일이 없습니다: ${inPath}`)
    const outPath = outArg ? resolve(outArg) : null
    if (outPath && outPath === inPath) throw new UsageError('출력 파일은 입력 파일과 달라야 합니다(입력은 그대로 둡니다).')
    if (outPath && !dry && existsSync(outPath) && !flags.has('--force')) throw new UsageError(`출력 파일이 이미 있습니다: ${outPath} (덮어쓰려면 --force)`)

    let text = readFileSync(inPath, 'utf8')
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      throw new StripError('입력 파일이 JSON 이 아니거나 중간에 잘렸어요.')
    }
    const result = stripSamples(raw)
    console.log(formatReport(result))
    if (dry) {
      console.log('\n--dry-run: 파일을 저장하지 않았습니다.')
      return 0
    }
    writeFileSync(outPath!, result.json, 'utf8')
    console.log(`\n저장했습니다: ${outPath}`)
    console.log('새 사이트 /admin/backup → [파일 올리기] → 미리 보기에서 행 수를 확인한 뒤 복원하세요.')
    return 0
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`${err.message}\n\n${HELP}`)
      return 2
    }
    if (err instanceof StripError) {
      console.error(err.message)
      for (const p of err.problems) console.error(`  - ${p}`)
      return 1
    }
    console.error(err instanceof Error ? (err.stack ?? err.message) : String(err))
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2))
}
