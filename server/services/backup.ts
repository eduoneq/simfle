/**
 * 053-F07 백업·복원 서비스 — 절차 문서: docs/BACKUP_RESTORE.md
 *
 * 백업 파일(JSON 한 개, data/backups/simfle-backup-YYYYMMDD-HHmmss[-kind].json · 서울 시각. 예전 이름 053meta-backup-… 도 그대로 읽고 정리합니다)
 *   { format:'053meta-backup'(호환을 위해 예전 형식 이름 그대로), version:1, schema_version, app:{name, version}, created_at, kind, note?, counts, checksum, tables }
 *   checksum = tables 를 정규화한 JSON(객체 키 정렬, 행은 id 오름차순)의 SHA-256
 *   머리글(format~checksum)을 파일 앞에, tables 를 맨 뒤에 한 행씩 써서 목록은 앞부분만 읽고도 보여 줍니다.
 *
 * 미리 보기·복원 전 확인 = 형식·버전·구조·체크섬 검사 + 임시 메모리 DB 에 실제로 넣어 보기(제약 조건·외래 키)
 *        → 복원할 수 없는 파일은 미리 보기에서 사유가 나오고, 복원 전 자동 백업도 만들지 않습니다(보관 개수 정리로 옛 백업이 밀려나지 않게).
 * 복원 = 한 트랜잭션: 외래 키 검사 지연 → 데이터 테이블 비우기(역순) → 행 넣기(순서대로) → sqlite_sequence 재설정
 *        → PRAGMA foreign_key_check · 체크섬 재계산이 백업과 같을 때만 커밋, 하나라도 어긋나면 전부 되돌립니다.
 *        복원 직전 상태는 항상 'pre-restore' 백업으로 먼저 남깁니다(되돌리기용).
 *        메일 '발송중'·자동화 '실행중' 작업이 있으면 거부합니다(409) — 끝난 작업의 결과를 기록할 행이 바뀌어 중복 발송이 생길 수 있음.
 *        화면은 미리 본 시점의 현재 데이터 체크섬을 함께 보내, 그사이 데이터가 바뀌었으면 거부합니다(409, 미리 보기 새로 고침).
 * 복원 리허설 = 메모리 DB 에 샘플 데이터를 넣고 백업 → 비우기 → 복원 → 비교. 운영 DB 는 건드리지 않습니다.
 */
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { backupStore, type BackupFileInfo } from '../backup-store.js'
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  BACKUP_KINDS,
  BACKUP_KIND_LABEL,
  BACKUP_NOTE_MAX,
  sumCounts,
  tableLabel,
  type BackupItem,
  type BackupKind,
  type BackupListResponse,
  type CreatedBackup,
  type BackupPreview,
  type BackupProblem,
  type BackupSourceType,
  type DrillReport,
  type DrillStep,
  type DrillStepKey,
  type RestoreResult,
  type TableCounts,
} from '../../shared/backup.js'
import type { Actor } from '../../shared/domain.js'
import { josa } from '../../shared/text.js'
import type { AppContext } from '../context.js'
import { openDatabase, type Sql } from '../db.js'
import { errorReason, koreanErrorText, logRawError } from '../errors.js'
import { AppError, badRequest } from '../http.js'
import { DATA_TABLES, canRestoreBackupFrom, type DataTable } from '../migrations.js'
import { APP_VERSION } from '../routes/public.js'
import { seedAll } from '../seed.js'
import { logActivity } from './activity.js'
import { recoverInterruptedJobs } from './automation.js'
import { createDemoAutomation } from './automation-adapters.js'
import { recoverInterruptedSends } from './emails.js'
import { createDemoMailer } from './mailer.js'

/* ── 형식 ──────────────────────────────────────────────── */

export type CellValue = string | number | null
export type Row = Record<string, CellValue>
export type Tables = Record<DataTable, Row[]>

export type BackupHeader = {
  format: typeof BACKUP_FORMAT
  version: typeof BACKUP_FORMAT_VERSION
  schema_version: number
  app: { name: '053meta'; version: string }
  created_at: string
  kind: BackupKind
  note?: string
  counts: TableCounts
  checksum: string
}
export type BackupDocument = BackupHeader & { tables: Tables }

/** 복원할 백업: 백업 폴더의 파일 이름, 또는 올린(CLI 는 지정한) 파일 내용 */
export type BackupSource =
  | { type: 'stored'; name: string }
  | { type: 'upload'; filename: string; bytes: Uint8Array; origin?: 'upload' | 'file' }

export interface CreateBackupOptions {
  kind: Exclude<BackupKind, 'drill'>
  note?: string | null
  actor: Actor
  /** 보관 개수 정리에서 지우지 않을 파일 이름 (예: 지금 복원하는 원본) */
  protect?: string[]
  /** 활동 기록 meta 용 — 'web' | 'cli' */
  via?: string
}

const DRILL_FILE = 'last-drill.json'
const SAFE_NAME = /^[A-Za-z0-9._-]+\.json$/
/** 앱이 만든 백업 파일 이름(지금 simfle-backup-…, 예전 053meta-backup-…) — 보관 개수 정리는 이 이름만 대상으로 합니다(직접 넣은 파일은 지우지 않음). */
const GENERATED_NAME = /^(?:simfle|053meta)-backup-\d{8}-\d{6}(?:-[a-z][a-z-]*)?(?:-\d+)?\.json$/
const TABLES_MARK = ',\n  "tables": {'
const HEADER_SCAN_BYTES = 64 * 1024
/** 앱이 쓴 파일은 마지막 테이블 목록·tables·전체 객체를 닫는 `]\n  }\n}\n` 로 끝납니다. */
const TAIL_SCAN_BYTES = 256
const COMPLETE_TAIL = /\]\s*\}\s*\}\s*$/
const TRUNCATED_MESSAGE = '파일 끝이 잘려 복원할 수 없어요. 복사·전송이 중간에 끊겼다면 원본을 다시 받아 주세요.'
const FULL_PARSE_LIMIT = 64 * 1024 * 1024
const MAX_PROBLEMS = 40
const DEFAULT_KEEP = 30

/* ── 작은 헬퍼 ─────────────────────────────────────────── */

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isCell(v: unknown): v is CellValue {
  return v === null || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))
}

function describe(v: unknown): string {
  if (v === undefined) return '없음'
  let s: string
  try {
    s = JSON.stringify(v) ?? String(v)
  } catch {
    // 아주 깊게 중첩된 값(조작된 파일)은 직렬화 중 스택이 넘칠 수 있습니다.
    s = Array.isArray(v) ? '[…]' : typeof v === 'object' && v !== null ? '{…}' : String(v)
  }
  return s.length > 40 ? `${s.slice(0, 40)}…` : s
}

function num(n: number): string {
  return n.toLocaleString('ko-KR')
}

function bytesLabel(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

function errorText(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  return String(err)
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

const stampFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

/** Date → 'YYYYMMDD-HHmmss' (Asia/Seoul) — 백업 파일 이름에 씁니다. */
export function seoulStamp(d: Date): string {
  const p = Object.fromEntries(stampFmt.formatToParts(d).map((x) => [x.type, x.value]))
  return `${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}`
}

/* ── 경로·이름 (경로 조작 차단) ────────────────────────── */

export function backupDir(ctx: Pick<AppContext, 'config'>): string {
  return backupStore(ctx.config).label()
}

export function keepCount(ctx: Pick<AppContext, 'config'>): number {
  const k = Number(ctx.config.backupKeep)
  return Number.isFinite(k) && k >= 1 ? Math.floor(k) : DEFAULT_KEEP
}

/** 백업 폴더 안의 파일 이름만 허용합니다: 영문·숫자·. _ - 로 된 .json (경로 구분자·숨김 파일 불가) */
export function isValidBackupName(name: string): boolean {
  return name.length <= 200 && SAFE_NAME.test(name) && !name.startsWith('.') && name !== DRILL_FILE
}

function invalidName(): AppError {
  return badRequest(
    'INVALID_BACKUP_NAME',
    '백업 파일 이름이 올바르지 않아요. 백업 목록에 있는 파일(영문·숫자·. _ - 로 된 .json)만 고를 수 있어요.',
  )
}

export function backupFilePath(_ctx: Pick<AppContext, 'config'>, name: unknown): string {
  if (typeof name !== 'string' || !isValidBackupName(name)) throw invalidName()
  return name
}

function existingBackupName(ctx: Pick<AppContext, 'config'>, name: unknown): string {
  const safe = backupFilePath(ctx, name)
  if (!backupStore(ctx.config).stat(safe)) {
    throw new AppError(404, 'BACKUP_NOT_FOUND', `백업 파일 ${josa(String(name), '을/를')} 찾을 수 없어요. 목록을 새로 고친 뒤 다시 골라 주세요.`)
  }
  return safe
}

function newBackupName(ctx: Pick<AppContext, 'config'>, at: Date, kind: BackupKind): string {
  const base = `simfle-backup-${seoulStamp(at)}${kind === 'manual' ? '' : `-${kind}`}`
  const store = backupStore(ctx.config)
  for (let i = 1; i < 1000; i++) {
    const name = i === 1 ? `${base}.json` : `${base}-${i}.json`
    if (!store.exists(name)) return name
  }
  throw new AppError(500, 'BACKUP_NAME_EXHAUSTED', '같은 시각에 만든 백업이 너무 많아요. 잠시 후 다시 시도해 주세요.')
}

/* ── 읽기·체크섬 ───────────────────────────────────────── */

function plainRow(table: string, row: Record<string, unknown>): Row {
  const out: Row = {}
  for (const [k, v] of Object.entries(row)) {
    if (!isCell(v)) {
      throw new AppError(500, 'BACKUP_UNSUPPORTED_VALUE', `'${tableLabel(table)}' 테이블 ${k} 열에 백업 파일에 담을 수 없는 값(${typeof v})이 있어요.`)
    }
    out[k] = v
  }
  return out
}

/** 데이터 테이블 전체를 id 순서로 읽습니다. */
export function readTables(db: Sql): Tables {
  const tables = {} as Tables
  for (const t of DATA_TABLES) {
    tables[t] = db.all<Record<string, unknown>>(`SELECT * FROM ${quoteIdent(t)} ORDER BY id`).map((r) => plainRow(t, r))
  }
  return tables
}

/** 테이블 사이에 다른 쓰기가 끼어들지 않도록 읽기 트랜잭션 하나로 스냅숏을 뜹니다. */
function readSnapshot(db: Sql): Tables {
  if (db.inTransaction) return readTables(db)
  db.exec('BEGIN')
  let tables: Tables
  try {
    tables = readTables(db)
  } catch (err) {
    // 실패하면 ROLLBACK 으로 트랜잭션을 끝냅니다(PostgreSQL 은 오류 뒤 COMMIT 을 받지 않음).
    try {
      db.exec('ROLLBACK')
    } catch {
      /* 이미 끊긴 연결 */
    }
    throw err
  }
  db.exec('COMMIT')
  return tables
}

export function countTables(db: Sql): TableCounts {
  const counts: TableCounts = {}
  for (const t of DATA_TABLES) counts[t] = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${quoteIdent(t)}`)?.n ?? 0
  return counts
}

function countRows(tables: Tables): TableCounts {
  const counts: TableCounts = {}
  for (const t of DATA_TABLES) counts[t] = tables[t]?.length ?? 0
  return counts
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  const obj = value as Record<string, unknown>
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`)
    .join(',')}}`
}

/**
 * 체크섬 — tables 를 정규화한 JSON 의 SHA-256 (16진수 64자).
 * 정규화: 테이블 이름·열 이름을 사전순으로, 행은 id 오름차순으로, 공백 없이 직렬화.
 * 같은 데이터면 파일 서식(들여쓰기·행 순서)과 관계없이 같은 값이 나옵니다.
 */
export function tablesChecksum(tables: Record<string, readonly Row[]>): string {
  const h = createHash('sha256')
  h.update('{')
  Object.keys(tables)
    .sort()
    .forEach((name, i) => {
      if (i) h.update(',')
      h.update(`${JSON.stringify(name)}:[`)
      const rows = [...tables[name]].sort((a, b) => Number(a.id) - Number(b.id))
      rows.forEach((row, j) => {
        if (j) h.update(',')
        h.update(canonical(row))
      })
      h.update(']')
    })
  h.update('}')
  return h.digest('hex')
}

/* ── 만들기 ────────────────────────────────────────────── */

/** 머리글을 앞에, tables 는 맨 뒤에 한 줄에 한 행씩 씁니다(사람이 열어 보기 쉽고, 목록은 앞부분만 읽음). */
export function serializeBackup(doc: BackupDocument): string {
  const { tables, ...header } = doc
  const head = JSON.stringify(header, null, 2)
  const parts = DATA_TABLES.map((t) => {
    const rows = tables[t] ?? []
    const body = rows.map((r) => `      ${JSON.stringify(r)}`).join(',\n')
    return `    ${JSON.stringify(t)}: [${rows.length ? `\n${body}\n    ` : ''}]`
  })
  return `${head.slice(0, -2)}${TABLES_MARK}\n${parts.join(',\n')}\n  }\n}\n`
}

/** DB 스냅숏으로 백업 문서와 파일 내용(JSON)을 만듭니다. 파일은 쓰지 않습니다. */
export function buildBackup(db: Sql, meta: { kind: BackupKind; note?: string | null; createdAt: string }): { doc: BackupDocument; json: string } {
  const tables = readSnapshot(db)
  const doc: BackupDocument = {
    format: BACKUP_FORMAT,
    version: BACKUP_FORMAT_VERSION,
    schema_version: db.schemaVersion(),
    app: { name: '053meta', version: APP_VERSION },
    created_at: meta.createdAt,
    kind: meta.kind,
    ...(meta.note ? { note: meta.note } : {}),
    counts: countRows(tables),
    checksum: tablesChecksum(tables),
    tables,
  }
  return { doc, json: serializeBackup(doc) }
}

function writeBackupFile(ctx: Pick<AppContext, 'config'>, name: string, json: string): number {
  const store = backupStore(ctx.config)
  try {
    return store.write(name, json)
  } catch (err) {
    logRawError('백업 파일 저장 실패', err)
    throw new AppError(
      500,
      'BACKUP_WRITE_FAILED',
      `백업 파일을 저장하지 못했어요: ${errorReason(err)}. 백업 위치(${store.label()})의 쓰기 권한과 남은 공간을 확인해 주세요.`,
    )
  }
}

/** 현재 DB 를 백업 파일로 저장하고, 보관 개수를 넘는 오래된 백업을 정리합니다. */
export function createBackup(ctx: AppContext, opts: CreateBackupOptions): CreatedBackup {
  const note = opts.note?.trim().slice(0, BACKUP_NOTE_MAX) || null
  const at = ctx.now()
  const { doc, json } = buildBackup(ctx.db, { kind: opts.kind, note, createdAt: at.toISOString() })
  const name = newBackupName(ctx, at, opts.kind)
  const size = writeBackupFile(ctx, name, json)
  const item = itemFromHeader(name, size, doc)
  // 복원 전 자동 백업은 곧바로 이어지는 복원 기록에 이름이 남으므로 따로 기록하지 않습니다.
  if (opts.kind !== 'pre-restore') {
    logActivity(ctx, {
      entityType: 'backup',
      action: 'backup.create',
      actor: opts.actor,
      message: `백업 ${josa(name, '을/를')} 만들었어요(${BACKUP_KIND_LABEL[opts.kind]} · ${num(item.total_rows ?? 0)}행${note ? ` · 메모: ${note}` : ''})`,
      meta: { name, kind: opts.kind, size, total_rows: item.total_rows, checksum: doc.checksum, via: opts.via ?? null },
    })
  }
  const pruned = pruneBackups(ctx, [name, ...(opts.protect ?? [])], opts.actor)
  return { ...item, pruned }
}

/* ── 목록·머리글 ───────────────────────────────────────── */

function listBackupFiles(ctx: Pick<AppContext, 'config'>): BackupFileInfo[] {
  return backupStore(ctx.config).list().filter((f) => isValidBackupName(f.name))
}

/**
 * 파일 앞부분만 읽어 머리글을 해석합니다. 앱이 쓰지 않은 파일은 전체를 읽습니다.
 * 앞부분만 읽은 경우에는 파일 끝(마지막 몇 바이트)도 확인해, 끝이 잘린 파일을 목록에서 바로 알아봅니다.
 */
function readHeader(ctx: Pick<AppContext, 'config'>, file: BackupFileInfo): { head: Record<string, unknown>; truncated: boolean } {
  const store = backupStore(ctx.config)
  const edges = store.readEdges(file.name, HEADER_SCAN_BYTES, TAIL_SCAN_BYTES)
  const text = stripBom(edges.head)
  const tail = edges.tail
  const idx = text.indexOf(TABLES_MARK)
  if (idx > 0) {
    try {
      const head: unknown = JSON.parse(`${text.slice(0, idx)}\n}`)
      if (isPlainObject(head)) return { head, truncated: !COMPLETE_TAIL.test(tail) }
    } catch {
      /* 아래에서 전체를 읽습니다 */
    }
  }
  if (file.size > FULL_PARSE_LIMIT) throw new Error('파일이 너무 커서 머리글을 읽지 못했어요.')
  const doc: unknown = JSON.parse(stripBom(store.read(file.name)))
  if (!isPlainObject(doc)) throw new Error('JSON 객체가 아니에요.')
  const head = { ...doc }
  delete head.tables
  return { head, truncated: false }
}

/** 목록에 보여 줄 읽기 오류 — JSON 파서·파일 시스템의 영어 메시지 대신 한국어로 */
function readErrorText(err: unknown): string {
  if (err instanceof SyntaxError) return 'JSON 형식이 아니거나 파일이 잘렸어요.'
  const code = (err as NodeJS.ErrnoException)?.code
  if (code === 'EACCES' || code === 'EPERM') return '파일을 읽을 권한이 없어요. 백업 폴더 권한을 확인해 주세요.'
  if (code === 'ENOENT') return '읽는 사이 파일이 지워졌어요.'
  return `${koreanErrorText(err)}.`.replace(/\.\.$/, '.')
}

function normalizeCounts(v: unknown): TableCounts | null {
  if (!isPlainObject(v)) return null
  const out: TableCounts = {}
  for (const [k, n] of Object.entries(v)) if (Number.isInteger(n) && (n as number) >= 0) out[k] = n as number
  return out
}

function itemFromHeader(name: string, size: number, head: Record<string, unknown>): BackupItem {
  const counts = normalizeCounts(head.counts)
  const app = isPlainObject(head.app) ? head.app : null
  return {
    name,
    size,
    created_at: typeof head.created_at === 'string' ? head.created_at : null,
    kind: (BACKUP_KINDS as readonly string[]).includes(head.kind as string) ? (head.kind as BackupKind) : 'unknown',
    note: typeof head.note === 'string' && head.note.trim() ? head.note.slice(0, BACKUP_NOTE_MAX) : null,
    counts,
    total_rows: counts ? sumCounts(counts) : null,
    schema_version: Number.isInteger(head.schema_version) ? (head.schema_version as number) : null,
    app_version: app && typeof app.version === 'string' ? app.version : null,
    checksum: typeof head.checksum === 'string' ? head.checksum : null,
    error: head.format === BACKUP_FORMAT ? null : 'simfle 백업 파일 형식이 아니에요.',
  }
}

function unreadableItem(f: BackupFileInfo, err: unknown): BackupItem {
  return {
    name: f.name,
    size: f.size,
    created_at: new Date(f.mtimeMs).toISOString(),
    kind: 'unknown',
    note: null,
    counts: null,
    total_rows: null,
    schema_version: null,
    app_version: null,
    checksum: null,
    error: `파일을 읽지 못했어요: ${readErrorText(err)}`,
  }
}

function itemOf(ctx: Pick<AppContext, 'config'>, f: BackupFileInfo): BackupItem {
  try {
    const { head, truncated } = readHeader(ctx, f)
    const item = itemFromHeader(f.name, f.size, head)
    const dated = item.created_at ? item : { ...item, created_at: new Date(f.mtimeMs).toISOString() }
    return truncated && !dated.error ? { ...dated, error: TRUNCATED_MESSAGE } : dated
  } catch (err) {
    return unreadableItem(f, err)
  }
}

function newestFirst(a: BackupItem, b: BackupItem): number {
  const ca = a.created_at ?? ''
  const cb = b.created_at ?? ''
  if (ca !== cb) return ca < cb ? 1 : -1
  return a.name < b.name ? 1 : a.name > b.name ? -1 : 0
}

/** 백업 폴더의 백업 목록 (최근 것부터). 리허설 결과 파일(last-drill.json)은 빠집니다. */
export function listBackups(ctx: Pick<AppContext, 'config'>): BackupItem[] {
  return listBackupFiles(ctx).map((f) => itemOf(ctx, f)).sort(newestFirst)
}

export function getBackupItem(ctx: Pick<AppContext, 'config'>, name: string): BackupItem {
  const safe = existingBackupName(ctx, name)
  const st = backupStore(ctx.config).stat(safe)
  if (!st) throw new AppError(404, 'BACKUP_NOT_FOUND', `백업 파일 ${josa(safe, '을/를')} 찾을 수 없어요. 목록을 새로 고친 뒤 다시 골라 주세요.`)
  return itemOf(ctx, st)
}

/** 보관 개수(keep)를 넘는 오래된 앱 생성 백업을 지웁니다. protect 에 든 파일은 남깁니다. */
export function pruneBackups(ctx: AppContext, protect: string[], actor: Actor): string[] {
  const keep = keepCount(ctx)
  const store = backupStore(ctx.config)
  const generated = listBackupFiles(ctx).filter((f) => GENERATED_NAME.test(f.name))
  if (generated.length <= keep) return []
  const byNewest = generated.map((f) => ({ f, item: itemOf(ctx, f) })).sort((a, b) => newestFirst(a.item, b.item))
  const removed: string[] = []
  for (const { f } of byNewest.slice(keep)) {
    if (protect.includes(f.name)) continue
    try {
      store.remove(f.name)
      removed.push(f.name)
    } catch {
      /* 이미 지워졌거나 권한이 없으면 다음 정리 때 다시 시도합니다 */
    }
  }
  if (removed.length) {
    logActivity(ctx, {
      entityType: 'backup',
      action: 'backup.prune',
      actor: '시스템',
      message: `보관 개수(${keep}개)를 넘은 오래된 백업 ${removed.length}개를 정리했어요: ${removed.slice(0, 3).join(', ')}${removed.length > 3 ? ' 외' : ''}`,
      meta: { removed, keep, triggered_by: actor },
    })
  }
  return removed
}

export function deleteBackup(ctx: AppContext, name: string, actor: Actor): void {
  const safe = existingBackupName(ctx, name)
  try {
    backupStore(ctx.config).remove(safe)
  } catch (err) {
    logRawError('백업 파일 삭제 실패', err)
    throw new AppError(500, 'BACKUP_DELETE_FAILED', `백업 파일을 지우지 못했어요: ${errorReason(err)}. 백업 폴더의 권한을 확인해 주세요.`)
  }
  logActivity(ctx, {
    entityType: 'backup',
    action: 'backup.delete',
    actor,
    message: `백업 ${josa(name, '을/를')} 삭제했어요.`,
    meta: { name },
  })
}

/** 내려받기용 파일 내용 */
export function readBackupFile(ctx: Pick<AppContext, 'config'>, name: string): string {
  return backupStore(ctx.config).read(existingBackupName(ctx, name))
}

/* ── 검증 ──────────────────────────────────────────────── */

export interface BackupValidation {
  problems: BackupProblem[]
  doc: Record<string, unknown> | null
  /** 구조가 온전할 때만 채웁니다. */
  tables: Tables | null
  /** tables 로 다시 계산한 체크섬 */
  checksum: string | null
  /** 이전 DB 구조 버전(그 뒤 마이그레이션이 모두 백업 호환)에서 만든 백업 — 복원 뒤 비교는 백업에 있는 열만으로 합니다. */
  olderSchema: boolean
  /** 그 버전 이후에 생긴 테이블. 백업 파일에는 없고, 복원 때는 빈 표로 둡니다. */
  absentTables: DataTable[]
}

function tableColumns(db: Sql, table: DataTable): Set<string> {
  return new Set(db.all<{ name: string }>(`PRAGMA table_info(${quoteIdent(table)})`).map((c) => c.name))
}

/**
 * 복원해도 되는 백업인지 검사합니다 (DB 는 바꾸지 않음).
 * 형식·형식 버전 → DB 구조 버전(현재와 같아야 함) → 테이블·열(모르는 열 거부)·값·id → 행 수 → 체크섬
 */
export function validateBackupDocument(db: Sql, raw: unknown): BackupValidation {
  const problems: BackupProblem[] = []
  const add = (code: string, message: string) => {
    if (problems.length < MAX_PROBLEMS) problems.push({ code, message })
  }
  let olderSchema = false
  const fail = (doc: Record<string, unknown> | null): BackupValidation => ({ problems, doc, tables: null, checksum: null, olderSchema, absentTables: [] })

  if (!isPlainObject(raw)) {
    add('BACKUP_FORMAT_INVALID', 'simfle 백업 파일이 아니에요. 백업 화면이나 CLI로 만든 .json 파일인지 확인해 주세요.')
    return fail(null)
  }
  const doc = raw
  if (doc.format !== BACKUP_FORMAT) {
    add('BACKUP_FORMAT_INVALID', `simfle 백업 파일이 아니에요 (format: ${describe(doc.format)}). 백업 화면이나 CLI로 만든 .json 파일인지 확인해 주세요.`)
    return fail(doc)
  }
  if (doc.version !== BACKUP_FORMAT_VERSION) {
    add('BACKUP_VERSION_UNSUPPORTED', `지원하지 않는 백업 형식 버전이에요 (파일: ${describe(doc.version)}, 지원: ${BACKUP_FORMAT_VERSION}). 이 파일을 만든 버전의 simfle로 복원해 주세요.`)
    return fail(doc)
  }

  const current = db.schemaVersion()
  const sv = doc.schema_version
  let schemaOk = true
  if (!Number.isInteger(sv)) {
    add('BACKUP_FORMAT_INVALID', 'DB 구조 버전(schema_version) 값이 없거나 올바르지 않아요.')
    schemaOk = false
  } else if (sv !== current && (sv as number) < current && canRestoreBackupFrom(sv as number, current)) {
    // 그 뒤 DB 구조 변경이 모두 "더하기만"(새 테이블·인덱스·빈 칸 허용 열)이라 그대로 복원할 수 있습니다.
    olderSchema = true
  } else if (sv !== current) {
    const hint =
      (sv as number) < current
        ? '이전 버전 simfle에서 만든 백업이에요. 그 버전으로 복원한 뒤 앱을 업데이트하면 DB 구조가 자동으로 올라가요.'
        : '더 새 버전 simfle에서 만든 백업이에요. 앱을 같은 버전으로 업데이트한 뒤 복원해 주세요.'
    add('BACKUP_SCHEMA_MISMATCH', `백업의 DB 구조 버전(v${sv})이 현재 DB 구조 버전(v${current})과 달라 복원할 수 없어요. ${hint}`)
    schemaOk = false
  }

  const rawTables = doc.tables
  if (!isPlainObject(rawTables)) {
    add('BACKUP_TABLES_MISSING', '백업 파일에 데이터(tables)가 없어요. 파일이 잘렸거나 다른 형식이에요.')
    return fail(doc)
  }
  const known = DATA_TABLES as readonly string[]
  const unknownTables = Object.keys(rawTables).filter((n) => !known.includes(n))
  const missingTables = DATA_TABLES.filter((t) => !Object.hasOwn(rawTables, t))
  const absentTables = olderSchema ? missingTables : []
  const hardMissing = olderSchema ? [] : missingTables
  if (schemaOk && unknownTables.length) add('BACKUP_UNKNOWN_TABLE', `현재 DB에 없는 테이블이 들어 있어요: ${unknownTables.join(', ')}`)
  if (hardMissing.length) add('BACKUP_TABLE_MISSING', `백업에 빠진 테이블이 있어요: ${hardMissing.map((t) => `${tableLabel(t)}(${t})`).join(', ')}`)

  let structureOk = hardMissing.length === 0
  // id·값 형식이 틀리면 체크섬을 계산하지 않습니다(의미가 없고, 깊게 중첩된 값은 계산 중 스택이 넘칠 수 있음).
  let valuesOk = true
  const tables = {} as Tables
  for (const t of DATA_TABLES) {
    if (!Object.hasOwn(rawTables, t)) continue
    const rows = rawTables[t]
    const label = `'${tableLabel(t)}(${t})'`
    if (!Array.isArray(rows)) {
      add('BACKUP_TABLE_INVALID', `${label} 데이터 형식이 잘못됐어요 (행 목록이 아님).`)
      structureOk = false
      continue
    }
    const columns = schemaOk ? tableColumns(db, t) : null
    const unknownColumns = new Set<string>()
    const seen = new Set<number>()
    let rowProblems = 0
    const flag = (code: string, message: string) => {
      rowProblems++
      if (rowProblems <= 3) add(code, message)
    }
    rows.forEach((row: unknown, i: number) => {
      if (!isPlainObject(row)) {
        flag('BACKUP_ROW_INVALID', `${label} ${num(i + 1)}번째 행이 올바른 형식이 아니에요.`)
        structureOk = false
        return
      }
      const id = row.id
      if (!Number.isInteger(id) || (id as number) <= 0) {
        flag('BACKUP_ID_INVALID', `${label} ${num(i + 1)}번째 행의 id 값(${describe(id)})이 올바르지 않아요.`)
        valuesOk = false
      } else if (seen.has(id as number)) {
        flag('BACKUP_ID_DUPLICATE', `${label} 테이블에 id ${id} 행이 두 번 들어 있어요.`)
        valuesOk = false
      } else seen.add(id as number)
      for (const [col, v] of Object.entries(row)) {
        if (columns && !columns.has(col)) {
          unknownColumns.add(col)
          continue
        }
        if (!isCell(v)) {
          flag('BACKUP_VALUE_INVALID', `${label} id ${describe(id)} 행의 ${col} 값 형식이 잘못됐어요 (문자열·숫자·null만 가능).`)
          valuesOk = false
        }
      }
    })
    if (unknownColumns.size) add('BACKUP_UNKNOWN_COLUMN', `${label} 테이블에 현재 DB에 없는 열이 있어요: ${[...unknownColumns].slice(0, 10).join(', ')}`)
    if (rowProblems > 3) add('BACKUP_ROW_INVALID', `${label} 테이블에 행 문제가 ${num(rowProblems - 3)}건 더 있어요.`)
    tables[t] = rows as Row[]
  }
  if (!structureOk) return fail(doc)

  const actual = countRows(tables)
  if (isPlainObject(doc.counts)) {
    const declared = doc.counts
    const diff = DATA_TABLES.filter((t) => (olderSchema && !Object.hasOwn(declared, t) ? false : declared[t] !== actual[t]))
    if (diff.length) {
      add(
        'BACKUP_COUNTS_MISMATCH',
        `머리글의 행 수와 실제 행 수가 달라요: ${diff.map((t) => `${tableLabel(t)} ${describe(declared[t])}→${actual[t]}`).join(', ')}. 파일이 수정되었을 수 있어요.`,
      )
    }
  }
  if (!valuesOk) return fail(doc)
  let checksum: string
  try {
    checksum = tablesChecksum(tables)
  } catch {
    add('BACKUP_FORMAT_INVALID', '파일 구조가 너무 깊거나 복잡해 확인할 수 없어요. simfle에서 만든 백업 파일인지 확인해 주세요.')
    return fail(doc)
  }
  if (typeof doc.checksum !== 'string' || doc.checksum === '') {
    add('BACKUP_CHECKSUM_MISSING', '체크섬(checksum)이 없어 파일이 온전한지 확인할 수 없어요.')
  } else if (doc.checksum.toLowerCase() !== checksum) {
    add('BACKUP_CHECKSUM_MISMATCH', '체크섬이 맞지 않아요. 파일이 손상되었거나 만든 뒤에 수정됐어요. 다른 백업 파일로 복원해 주세요.')
  }
  return { problems, doc, tables, checksum, olderSchema, absentTables }
}

/* ── 원본 읽기 (목록의 파일 / 올린 파일) ───────────────── */

interface LoadedSource {
  type: BackupSourceType
  origin: 'stored' | 'upload' | 'file'
  name: string
  size: number
  text: string | null
  decodeError?: string
}

/** 올린 파일 이름은 화면·기록 표시에만 씁니다(경로 부분·제어 문자 제거). */
function displayFileName(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? ''
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120)
  return clean || '업로드한 파일.json'
}

function loadSource(ctx: Pick<AppContext, 'config'>, source: BackupSource): LoadedSource {
  if (source.type === 'stored') {
    const text = backupStore(ctx.config).read(existingBackupName(ctx, source.name))
    return { type: 'stored', origin: 'stored', name: source.name, size: Buffer.byteLength(text, 'utf8'), text: stripBom(text) }
  }
  const name = displayFileName(source.filename)
  const origin = source.origin ?? 'upload'
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(source.bytes)
    return { type: 'upload', origin, name, size: source.bytes.byteLength, text: stripBom(text) }
  } catch {
    return { type: 'upload', origin, name, size: source.bytes.byteLength, text: null, decodeError: '백업 파일을 읽을 수 없어요. UTF-8 텍스트(JSON) 파일이 아니에요.' }
  }
}

function parseLoaded(loaded: LoadedSource): { value: unknown } | { problem: BackupProblem } {
  if (loaded.text === null) return { problem: { code: 'BACKUP_NOT_JSON', message: loaded.decodeError ?? '백업 파일을 읽을 수 없어요.' } }
  try {
    return { value: JSON.parse(loaded.text) }
  } catch {
    return { problem: { code: 'BACKUP_NOT_JSON', message: '백업 파일을 읽을 수 없어요. JSON 형식이 아니거나 파일이 중간에 잘렸어요.' } }
  }
}

function invalidBackupError(problems: BackupProblem[]): AppError {
  const [first] = problems
  const more = problems.length - 1
  return new AppError(422, first.code, more > 0 ? `${first.message} (그 밖에 문제 ${more}건)` : first.message, undefined, { problems })
}

/** 운영 DB 의 현재 데이터 체크섬 — 미리 본 뒤 데이터가 바뀌었는지 확인할 때 씁니다. */
export function currentChecksum(db: Sql): string {
  return tablesChecksum(readSnapshot(db))
}

/** 진행 중인 메일 발송('발송중')·자동화 실행('실행중') 수. 서버를 다시 시작하면 남은 표시는 실패로 정리됩니다. */
export function inFlightWork(db: Sql): { sending: number; running: number } {
  const sending = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM email_drafts WHERE status = 'sending'`)?.n ?? 0
  const running = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM automation_jobs WHERE status = 'running'`)?.n ?? 0
  return { sending, running }
}

/**
 * 임시 메모리 DB 에 백업을 실제로 넣어 봅니다(제약 조건 NOT NULL·CHECK·UNIQUE, 외래 키, 체크섬).
 * 운영 DB 는 건드리지 않습니다. 넣을 수 없으면 그 사유(AppError)를 돌려줍니다.
 */
function trialRestore(tables: Tables, checksum: string, opts: ApplyOptions = {}): AppError | null {
  let scratch: Sql | null = null
  try {
    scratch = openDatabase(':memory:')
    const db = scratch
    db.transaction(() => applyTables(db, tables, checksum, opts))
    return null
  } catch (err) {
    if (err instanceof AppError) return err
    logRawError('복원 미리 확인(임시 DB) 실패', err)
    return new AppError(422, 'RESTORE_TRIAL_FAILED', `백업을 임시 DB에 넣어 보다가 오류가 났어요(${errorReason(err)}).`)
  } finally {
    scratch?.close()
  }
}

/** 복원 전 미리 보기 — 검증 결과와 테이블별 행 수(현재 vs 백업). 아무것도 바꾸지 않습니다. */
export function previewBackup(ctx: AppContext, source: BackupSource): BackupPreview {
  const loaded = loadSource(ctx, source)
  const counts_current = countTables(ctx.db)
  const current_checksum = currentChecksum(ctx.db)
  const parsed = parseLoaded(loaded)
  if ('problem' in parsed) {
    return {
      ok: false,
      source: loaded.type,
      item: { ...itemFromHeader(loaded.name, loaded.size, {}), error: parsed.problem.message },
      counts_backup: null,
      counts_current,
      current_checksum,
      problems: [parsed.problem],
    }
  }
  const v = validateBackupDocument(ctx.db, parsed.value)
  const problems = [...v.problems]
  if (!problems.length && v.tables && v.checksum) {
    const trial = trialRestore(withAbsentTables(v.tables, v.absentTables), v.checksum, { projectToBackupColumns: v.olderSchema, omitChecksumTables: v.absentTables })
    if (trial) problems.push({ code: trial.code, message: trial.message })
  }
  const notices = v.olderSchema ? [olderSchemaNotice(v.doc?.schema_version, ctx.db.schemaVersion())] : []
  const head: Record<string, unknown> = v.doc ? { ...v.doc } : {}
  delete head.tables
  const item = itemFromHeader(loaded.name, loaded.size, head)
  return {
    ok: problems.length === 0,
    source: loaded.type,
    item,
    counts_backup: v.tables ? countRows(v.tables) : item.counts,
    counts_current,
    current_checksum,
    problems,
    ...(notices.length ? { notices } : {}),
  }
}

function olderSchemaNotice(from: unknown, current: number): string {
  return `이전 DB 구조(v${String(from)})에서 만든 백업이에요. 지금 구조(v${current})에서 새로 생긴 칸은 비어 있는 채로 복원되고, 필요한 값(성과 CSV 합계 등)은 화면에서 다시 계산돼요.`
}

/* ── 복원 ──────────────────────────────────────────────── */

function wipeTables(db: Sql): void {
  // 자식 → 부모 순서로 지워 ON DELETE CASCADE / SET NULL 이 다른 행을 건드리지 않게 합니다.
  for (const t of [...DATA_TABLES].reverse()) db.run(`DELETE FROM ${quoteIdent(t)}`)
}

function insertRows(db: Sql, table: DataTable, rows: Row[]): void {
  const statements = new Map<string, ReturnType<Sql['prepare']>>()
  for (const row of rows) {
    const cols = Object.keys(row)
    const key = cols.join('\u0000')
    let stmt = statements.get(key)
    if (!stmt) {
      stmt = db.prepare(`INSERT INTO ${quoteIdent(table)} (${cols.map(quoteIdent).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
      statements.set(key, stmt)
    }
    try {
      stmt.run(...cols.map((c) => row[c]))
    } catch (err) {
      throw new AppError(422, 'RESTORE_ROW_REJECTED', `'${tableLabel(table)}' 테이블 id ${describe(row.id)} 행을 넣을 수 없어요: ${errorReason(err)}.`)
    }
  }
}

/** AUTOINCREMENT 일련번호를 복원한 데이터의 최대 id 로 맞춥니다. */
function resetSequences(db: Sql): void {
  if (!db.get(`SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'`)) return
  for (const t of DATA_TABLES) {
    const max = db.get<{ m: number | null }>(`SELECT MAX(id) AS m FROM ${quoteIdent(t)}`)?.m ?? 0
    db.run('DELETE FROM sqlite_sequence WHERE name = ?', [t])
    if (max > 0) db.run('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)', [t, max])
  }
}

/**
 * 복원 핵심 — 반드시 트랜잭션 안에서 부릅니다. 검증에 실패하면 예외를 던져 호출한 트랜잭션이 전부 되돌리게 합니다.
 * 비우기 → 넣기 → 일련번호 → 외래 키 검사 → 체크섬 재계산(백업과 같아야 함)
 * 오류 문장은 "무엇이 문제인지"만 담고, 결과(복원하지 않음·되돌림)는 부르는 쪽이 덧붙입니다.
 */
export interface ApplyOptions {
  /**
   * 이전 DB 구조 버전의 백업: 복원 뒤 체크섬을 다시 계산할 때 백업에 있는 열만 봅니다
   * (지금 구조에서 새로 생긴 열은 백업에 없으므로 비교에서 뺍니다).
   */
  projectToBackupColumns?: boolean
  /** 백업 파일에 없던 새 테이블. 체크섬은 백업에 있던 표만으로 다시 계산합니다. */
  omitChecksumTables?: DataTable[]
}

/** 지금 DB 에만 있는 열(백업에 없는 새 열)을 뺀 사본 */
function withAbsentTables(tables: Tables, absent: readonly DataTable[]): Tables {
  const copy = { ...tables }
  for (const t of absent) copy[t] = []
  return copy
}

function projectToColumnsOf(live: Tables, like: Tables, omit: readonly DataTable[] = []): Tables {
  const out = {} as Tables
  for (const t of DATA_TABLES) {
    if (omit.includes(t)) continue
    const cols = new Set<string>()
    for (const r of like[t] ?? []) for (const k of Object.keys(r)) cols.add(k)
    out[t] = (live[t] ?? []).map((r) => {
      const o: Row = {}
      for (const [k, v] of Object.entries(r)) if (cols.has(k)) o[k] = v
      return o
    })
  }
  return out
}

export function applyTables(db: Sql, tables: Tables, expectedChecksum: string, opts: ApplyOptions = {}): { counts: TableCounts; checksum: string } {
  if (!db.inTransaction) throw new Error('applyTables는 트랜잭션 안에서만 부를 수 있어요.')
  db.exec('PRAGMA defer_foreign_keys = ON')
  wipeTables(db)
  for (const t of DATA_TABLES) insertRows(db, t, tables[t] ?? [])
  resetSequences(db)
  const violations = db.all<{ table: string; rowid: number; parent: string }>('PRAGMA foreign_key_check')
  if (violations.length) {
    const sample = violations
      .slice(0, 3)
      .map((v) => `${tableLabel(v.table)} id ${v.rowid} → ${tableLabel(v.parent)}`)
      .join(', ')
    throw new AppError(
      422,
      'RESTORE_FK_VIOLATION',
      `서로 연결되지 않는 행이 ${num(violations.length)}건 있어요 (예: ${sample}). 파일이 수정된 것으로 보여요.`,
      undefined,
      { violations: violations.slice(0, 50).map((v) => ({ ...v })) },
    )
  }
  const live = readTables(db)
  const checksum = tablesChecksum(opts.projectToBackupColumns ? projectToColumnsOf(live, tables, opts.omitChecksumTables) : live)
  if (checksum !== expectedChecksum) {
    throw new AppError(422, 'RESTORE_VERIFY_FAILED', '넣은 데이터로 다시 계산한 체크섬이 백업과 달라요. 백업 파일의 값 형식을 확인해 주세요.')
  }
  return { counts: countRows(live), checksum }
}

const UNCHANGED = '현재 데이터는 바뀌지 않았어요.'

function withSuffix(err: AppError, suffix: string, extraDetails: Record<string, unknown> = {}): AppError {
  const details = isPlainObject(err.details) ? err.details : {}
  return new AppError(err.status, err.code, `${err.message} ${suffix}`, err.fields, { ...details, ...extraDetails })
}

export interface RestoreOptions {
  /** 활동 기록 meta 용 — 'web' | 'cli' */
  via?: string
  /** 미리 본 시점의 현재 데이터 체크섬(BackupPreview.current_checksum). 다르면 그사이 데이터가 바뀐 것이므로 409 로 거부합니다. */
  expectedChecksum?: string | null
  /**
   * '발송중'·'실행중' 표시가 남아 있어도 복원합니다. 서버가 멈춘 상태의 CLI 복원처럼,
   * 그 표시가 끝나지 못한(중단된) 작업의 흔적일 때만 씁니다. 기본은 거부(409).
   */
  allowInFlight?: boolean
}

/**
 * 백업에서 복원합니다.
 *  1) 원본을 읽고 검증 + 임시 메모리 DB 에 넣어 보기 (문제가 있으면 422, 아무것도 바뀌지 않음 · 복원 전 자동 백업도 만들지 않음)
 *  2) 진행 중인 발송·자동화가 있으면 409, 미리 본 뒤 데이터가 바뀌었으면 409 (아무것도 바뀌지 않음)
 *  3) 현재 상태를 'pre-restore' 백업으로 저장 (되돌리기용 — 원본 파일과 함께 정리 대상에서 보호)
 *  4) 한 트랜잭션으로 복원·검증하고 복원 기록을 남김
 *  5) 백업에 '실행중'·'발송중'으로 남은 항목을 서버 재시작 때처럼 실패로 돌림
 * 1)~4) 는 중간에 await 가 없어 다른 요청이 끼어들 수 없습니다.
 */
export function restoreBackup(ctx: AppContext, source: BackupSource, actor: Actor, opts: RestoreOptions = {}): RestoreResult {
  const loaded = loadSource(ctx, source)
  const parsed = parseLoaded(loaded)
  if ('problem' in parsed) throw invalidBackupError([parsed.problem])
  const v = validateBackupDocument(ctx.db, parsed.value)
  if (v.problems.length || !v.tables || !v.checksum) {
    throw invalidBackupError(v.problems.length ? v.problems : [{ code: 'BACKUP_FORMAT_INVALID', message: '백업 파일 구조를 확인할 수 없어요.' }])
  }
  const tables = withAbsentTables(v.tables, v.absentTables)
  const expected = v.checksum
  const applyOpts: ApplyOptions = { projectToBackupColumns: v.olderSchema, omitChecksumTables: v.absentTables }
  const trial = trialRestore(tables, expected, applyOpts)
  if (trial) throw withSuffix(trial, `이 파일로는 복원하지 않았어요. ${UNCHANGED}`)

  if (!opts.allowInFlight) {
    const busy = inFlightWork(ctx.db)
    if (busy.sending || busy.running) {
      const parts = [busy.sending ? `메일 발송 중 ${num(busy.sending)}건` : '', busy.running ? `자동화 실행 중 ${num(busy.running)}건` : ''].filter(Boolean).join(' · ')
      throw new AppError(
        409,
        'RESTORE_BUSY',
        `${parts}이 아직 끝나지 않아 지금은 복원할 수 없어요. 지금 복원하면 진행 중인 작업의 결과를 기록하지 못해 같은 메일이 다시 나갈 수 있어요. 잠시 뒤 다시 시도해 주세요. ${UNCHANGED}`,
        undefined,
        busy,
      )
    }
  }
  if (opts.expectedChecksum && opts.expectedChecksum.toLowerCase() !== currentChecksum(ctx.db)) {
    throw new AppError(
      409,
      'RESTORE_STALE',
      `미리 본 뒤 현재 데이터가 바뀌었어요(다른 탭이나 다른 운영자의 작업). 미리 보기를 새로 고쳐 바뀐 행 수를 다시 확인한 뒤 복원해 주세요. ${UNCHANGED}`,
    )
  }

  const pre = createBackup(ctx, {
    kind: 'pre-restore',
    note: `복원 직전 자동 백업 · 복원한 백업: ${loaded.name}`,
    actor,
    protect: loaded.type === 'stored' ? [loaded.name] : [],
    via: opts.via,
  })

  const label = loaded.origin === 'stored' ? loaded.name : `${loaded.name}(${loaded.origin === 'file' ? '지정한 파일' : '업로드한 파일'})`
  const restoredAt = ctx.now().toISOString()
  let verified: { counts: TableCounts; checksum: string }
  try {
    verified = ctx.db.transaction(() => {
      const result = applyTables(ctx.db, tables, expected, applyOpts)
      // 활동 기록도 복원되는 데이터에 들어 있으므로, 검증이 끝난 뒤 같은 트랜잭션에서 복원 기록을 덧붙입니다.
      // 복원 전 자동 백업을 만들며 보관 개수 정리로 지운 파일도 여기에 남깁니다(정리 기록은 복원으로 덮이므로).
      const pruned = pre.pruned.length ? ` · 보관 개수 정리로 오래된 백업 ${pre.pruned.length}개 삭제` : ''
      logActivity(ctx, {
        entityType: 'backup',
        action: 'backup.restore',
        actor,
        message: `백업 ${label}에서 복원했어요(복원 전 자동 백업: ${pre.name}${pruned})`,
        meta: {
          restored_from: loaded.name,
          source: loaded.origin,
          pre_restore_backup: pre.name,
          pruned: pre.pruned,
          total_rows: sumCounts(result.counts),
          checksum: result.checksum,
          via: opts.via ?? null,
        },
      })
      return result
    })
  } catch (err) {
    const keep = `복원을 취소하고 모두 되돌렸어요. ${UNCHANGED} 복원 전 자동 백업 ${josa(pre.name, '은/는')} 그대로 남겨 두었어요.`
    if (err instanceof AppError) throw withSuffix(err, keep, { pre_restore_backup: pre.name })
    logRawError('복원 실패', err)
    throw new AppError(500, 'RESTORE_FAILED', `복원 중 오류가 발생했어요(${errorReason(err)}). ${keep}`, undefined, {
      pre_restore_backup: pre.name,
    })
  }

  const recovered = { jobs: recoverInterruptedJobs(ctx), sends: recoverInterruptedSends(ctx) }
  return {
    restored_from: loaded.name,
    source: loaded.type,
    pre_restore_backup: pre.name,
    pruned: pre.pruned,
    counts: verified.counts,
    total_rows: sumCounts(verified.counts),
    checksum: verified.checksum,
    restored_at: restoredAt,
    recovered,
  }
}

/* ── 복원 리허설 ───────────────────────────────────────── */

const DRILL_STEPS: Record<DrillStepKey, string> = {
  open: '임시 DB 만들기',
  seed: '샘플 데이터 넣기',
  backup: '백업 만들기',
  validate: '백업 파일 검증',
  wipe: '데이터 비우기',
  restore: '백업에서 복원',
  compare: '복원 결과 비교',
}

function saveLastDrill(ctx: Pick<AppContext, 'config'>, report: DrillReport): void {
  try {
    backupStore(ctx.config).write(DRILL_FILE, `${JSON.stringify(report, null, 2)}\n`)
  } catch (err) {
    console.warn('[053meta] 복원 리허설 결과를 저장하지 못했습니다:', errorText(err))
  }
}

export function readLastDrill(ctx: Pick<AppContext, 'config'>): DrillReport | null {
  try {
    const store = backupStore(ctx.config)
    if (!store.exists(DRILL_FILE)) return null
    const r: unknown = JSON.parse(store.read(DRILL_FILE))
    if (isPlainObject(r) && typeof r.ok === 'boolean' && Array.isArray(r.steps) && typeof r.ran_at === 'string') return r as unknown as DrillReport
  } catch {
    /* 아직 리허설 기록이 없음 */
  }
  return null
}

/**
 * 복원 리허설 — 과업명세 "샘플 데이터로 백업·복원이 한 번 재현".
 * 새 메모리 DB 에 샘플 데이터(seedAll, 같은 시계)를 넣고 → 체크섬 A·행 수 → 백업 JSON → 검증 → 비우기 → 복원 → 체크섬 B 비교.
 * 운영 DB·백업 폴더의 백업 파일은 건드리지 않고, 결과만 last-drill.json 으로 남깁니다.
 * 샘플 메일은 데모 발송함(임시 폴더, 끝나면 삭제)으로만 가며 SMTP 설정과 관계없이 실제로 나가지 않습니다.
 */
export async function runDrill(ctx: AppContext): Promise<DrillReport> {
  const started = performance.now()
  const ranAt = ctx.now().toISOString()
  const steps: DrillStep[] = []
  const state: {
    db: Sql | null
    outbox: string | null
    counts: TableCounts
    before: string | null
    after: string | null
    json: string
    bytes: number
    tables: Tables | null
    checksum: string | null
    schema: number
    failed: boolean
  } = { db: null, outbox: null, counts: {}, before: null, after: null, json: '', bytes: 0, tables: null, checksum: null, schema: 0, failed: false }

  const step = async (key: DrillStepKey, fn: (db: Sql) => string | Promise<string>) => {
    if (state.failed) {
      steps.push({ key, name: DRILL_STEPS[key], ok: false, skipped: true, detail: '앞 단계가 실패해 실행하지 않았어요.', ms: 0 })
      return
    }
    const t = performance.now()
    try {
      if (key === 'open') state.db = openDatabase(':memory:')
      if (!state.db) throw new Error('임시 DB가 없어요.')
      const detail = await fn(state.db)
      steps.push({ key, name: DRILL_STEPS[key], ok: true, detail, ms: Math.round(performance.now() - t) })
    } catch (err) {
      state.failed = true
      const detail = koreanErrorText(err)
      if (detail !== errorText(err)) logRawError(`복원 리허설 '${DRILL_STEPS[key]}' 단계 실패`, err)
      steps.push({ key, name: DRILL_STEPS[key], ok: false, detail, ms: Math.round(performance.now() - t) })
    }
  }

  try {
    await step('open', (db) => {
      state.schema = db.schemaVersion()
      return `메모리 DB · DB 구조 v${state.schema} · 운영 DB와 분리`
    })
    await step('seed', async (db) => {
      state.outbox = mkdtempSync(join(tmpdir(), '053meta-drill-'))
      // 파일을 쓰는 경로는 모두 임시 폴더로 돌려, 샘플 처리 중 운영 폴더에 아무것도 남지 않게 합니다.
      const drillCtx: AppContext = {
        ...ctx,
        db,
        config: {
          ...ctx.config,
          databasePath: ':memory:',
          dataDir: state.outbox,
          backupDir: join(state.outbox, 'backups'),
          outboxDir: state.outbox,
          mail: { ...ctx.config.mail, mode: 'demo' },
        },
        mailer: createDemoMailer(state.outbox, ctx.now),
        automation: createDemoAutomation(),
      }
      await seedAll(drillCtx)
      state.counts = countTables(db)
      state.before = tablesChecksum(readTables(db))
      const total = sumCounts(state.counts)
      if (total === 0) throw new Error('샘플 데이터가 들어가지 않았어요.')
      return `${DATA_TABLES.length}개 테이블 · ${num(total)}행 (가상의 샘플)`
    })
    await step('backup', (db) => {
      const built = buildBackup(db, { kind: 'drill', note: '복원 리허설', createdAt: ranAt })
      state.json = built.json
      state.bytes = Buffer.byteLength(built.json, 'utf8')
      if (built.doc.checksum !== state.before) throw new Error('백업 체크섬이 원본 데이터 체크섬과 달라요.')
      return `${bytesLabel(state.bytes)} JSON · 체크섬 ${built.doc.checksum.slice(0, 12)}…`
    })
    await step('validate', (db) => {
      const v = validateBackupDocument(db, JSON.parse(state.json))
      if (v.problems.length) throw new Error(v.problems[0].message)
      if (!v.tables || v.checksum !== state.before) throw new Error('다시 계산한 체크섬이 원본과 달라요.')
      state.tables = v.tables
      state.checksum = v.checksum
      return '형식·버전·DB 구조·열·체크섬 모두 통과'
    })
    await step('wipe', (db) => {
      db.transaction(() => {
        db.exec('PRAGMA defer_foreign_keys = ON')
        wipeTables(db)
      })
      const left = sumCounts(countTables(db))
      if (left) throw new Error(`비운 뒤에도 ${num(left)}행이 남아 있어요.`)
      return `${DATA_TABLES.length}개 테이블을 모두 0행으로 비움`
    })
    await step('restore', (db) => {
      const tables = state.tables
      const expected = state.checksum
      if (!tables || !expected) throw new Error('복원할 백업이 없어요.')
      const r = db.transaction(() => applyTables(db, tables, expected))
      return `${num(sumCounts(r.counts))}행 복원 · 외래 키 위반 0건 · 체크섬 확인`
    })
    await step('compare', (db) => {
      const after = countTables(db)
      state.after = tablesChecksum(readTables(db))
      const diff = DATA_TABLES.filter((t) => after[t] !== state.counts[t])
      if (diff.length) throw new Error(`행 수가 다른 테이블이 있어요: ${diff.map((t) => tableLabel(t)).join(', ')}`)
      if (state.after !== state.before) throw new Error('복원 전후 체크섬이 달라요.')
      return `테이블 ${DATA_TABLES.length}개 행 수 일치 · 체크섬 일치`
    })
  } finally {
    try {
      state.db?.close()
    } catch {
      /* 이미 닫힘 */
    }
    if (state.outbox) rmSync(state.outbox, { recursive: true, force: true })
  }

  const report: DrillReport = {
    ok: !state.failed && steps.length === Object.keys(DRILL_STEPS).length && steps.every((s) => s.ok),
    steps,
    counts: state.counts,
    total_rows: sumCounts(state.counts),
    checksum_before: state.before,
    checksum_after: state.after,
    backup_bytes: state.bytes,
    schema_version: state.schema,
    ran_at: ranAt,
    duration_ms: Math.round(performance.now() - started),
  }
  saveLastDrill(ctx, report)
  return report
}

/* ── 화면용 요약 ───────────────────────────────────────── */

export function backupOverview(ctx: AppContext): BackupListResponse {
  const dir = backupDir(ctx)
  return {
    items: listBackups(ctx),
    dir,
    keep: keepCount(ctx),
    last_drill: readLastDrill(ctx),
    schema_version: ctx.db.schemaVersion(),
    tables: [...DATA_TABLES],
    current_counts: countTables(ctx.db),
    paths: {
      database: ctx.config.databasePath === ':memory:' ? ':memory:' : resolve(ctx.config.databasePath),
      backups: dir,
      outbox: resolve(ctx.config.outboxDir),
    },
  }
}
