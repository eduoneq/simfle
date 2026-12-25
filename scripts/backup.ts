/**
 * 053-F07 백업 CLI — 화면 없이 백업·복원·복원 리허설을 실행합니다. 자세한 절차: docs/BACKUP_RESTORE.md
 *
 *   npm run backup                                  백업 만들기 (data/backups/…-cli.json)
 *   npm run backup -- --note "배포 전"               메모를 붙여 백업
 *   npx tsx scripts/backup.ts list                   백업 목록
 *   npm run restore -- <파일 경로|백업 이름>          복원 미리 보기만 (바뀌지 않음)
 *   npm run restore -- <파일 경로|백업 이름> --yes    복원 (복원 직전 상태를 자동 백업한 뒤 복원)
 *   npx tsx scripts/backup.ts drill                  복원 리허설 (샘플 데이터 · 임시 메모리 DB)
 *
 * 설정은 서버와 같은 환경 변수(DATABASE_PATH, DATA_DIR, BACKUP_DIR, BACKUP_KEEP)를 씁니다.
 * 현재 폴더에 .env 가 있으면 읽습니다(이미 설정된 환경 변수가 우선).
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { BACKUP_KIND_LABEL, tableLabel, type BackupProblem, type TableCounts } from '../shared/backup'
import { createContext } from '../server/app'
import { loadConfig, localConnectHost } from '../server/config'
import type { AppContext } from '../server/context'
import { AppError } from '../server/http'
import {
  backupDir,
  createBackup,
  inFlightWork,
  isValidBackupName,
  keepCount,
  listBackups,
  previewBackup,
  readLastDrill,
  restoreBackup,
  runDrill,
  type BackupSource,
} from '../server/services/backup'

const HELP = `053meta 백업 CLI

사용법
  npm run backup [-- --note "메모"]            백업 만들기
  npx tsx scripts/backup.ts list                백업 목록
  npm run restore -- <파일|이름>                복원 미리 보기 (바뀌지 않음)
  npm run restore -- <파일|이름> --yes          복원 (복원 직전 상태를 먼저 자동 백업)
  npx tsx scripts/backup.ts drill               복원 리허설 (샘플 데이터 · 임시 DB, 운영 DB 그대로)

<파일|이름>: 백업 폴더 안의 파일 이름(예: simfle-backup-20261110-153000.json, 예전 이름 053meta-backup-… 도 됨) 또는 파일 경로
설정: DATABASE_PATH · DATA_DIR · BACKUP_DIR · BACKUP_KEEP (현재 폴더의 .env 를 읽음, 환경 변수가 우선)`

/* ── 공통 ─────────────────────────────────────────────── */

function loadDotEnv(): void {
  const file = resolve('.env')
  if (!existsSync(file)) return
  try {
    process.loadEnvFile(file)
  } catch (err) {
    console.warn(`.env 를 읽지 못했습니다: ${(err as Error).message}`)
  }
}

interface Args {
  positional: string[]
  flags: Set<string>
  options: Map<string, string>
}

function parseArgs(argv: string[], valueOptions: string[]): Args {
  const out: Args = { positional: [], flags: new Set(), options: new Map() }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const eq = a.indexOf('=')
      const key = (eq > 0 ? a.slice(2, eq) : a.slice(2)).trim()
      if (valueOptions.includes(key)) {
        const value = eq > 0 ? a.slice(eq + 1) : argv[++i]
        if (value === undefined) throw new UsageError(`--${key} 다음에 값을 적어 주세요.`)
        out.options.set(key, value)
      } else out.flags.add(key)
    } else out.positional.push(a)
  }
  return out
}

class UsageError extends Error {}

function onlyKnown(args: Args, flags: string[]): void {
  const unknown = [...args.flags].filter((f) => !flags.includes(f))
  if (unknown.length) throw new UsageError(`알 수 없는 옵션입니다: ${unknown.map((f) => `--${f}`).join(' ')}`)
}

const timeFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'medium' })
function time(iso: string | null | undefined): string {
  if (!iso) return '-'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '-' : timeFmt.format(d)
}

const n = (v: number) => v.toLocaleString('ko-KR')

function bytes(v: number): string {
  if (v < 1024) return `${v} B`
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`
  return `${(v / 1024 / 1024).toFixed(1)} MB`
}

function countsLine(counts: TableCounts): string {
  return Object.entries(counts)
    .map(([t, c]) => `${tableLabel(t)} ${n(c)}`)
    .join(' · ')
}

function dbLabel(path: string): string {
  return path === ':memory:' ? ':memory:' : resolve(path)
}

function openContext(): AppContext {
  const config = loadConfig()
  let ctx: AppContext
  try {
    ctx = createContext({ config })
  } catch (err) {
    // 손상된 파일·권한 문제 등 — SQLite 의 영어 메시지만으로는 무엇을 할지 알기 어렵습니다.
    throw new Error(
      `DB 파일을 열 수 없습니다(${dbLabel(config.databasePath)}: ${(err as Error).message}). ` +
        '파일이 손상되었다면 서버를 멈추고 npm run db:reset -- --yes --no-seed 로 새 DB 를 만든 뒤(손상된 파일은 옆으로 옮겨 둡니다) 백업으로 복원해 주세요. ' +
        '자세한 절차: docs/BACKUP_RESTORE.md 8장',
    )
  }
  console.log(`DB ${dbLabel(config.databasePath)}  ·  백업 폴더 ${backupDir(ctx)}`)
  return ctx
}

/** 같은 설정(PORT)으로 053meta 서버가 떠 있는지 — 진행 중인 발송·자동화가 '진짜 진행 중'인지 가르는 데 씁니다. */
async function serverRunning(host: string, port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://${localConnectHost(host)}:${port}/api/meta`, { signal: AbortSignal.timeout(1500) })
    if (!res.ok) return false
    const body = (await res.json().catch(() => null)) as { app?: string } | null
    return body?.app === '053meta'
  } catch {
    return false
  }
}

function printProblems(problems: BackupProblem[]): void {
  for (const p of problems) console.error(`  - ${p.message}`)
}

function printError(err: unknown): void {
  if (err instanceof UsageError) {
    console.error(`오류: ${err.message}\n`)
    console.error(HELP)
    return
  }
  const message = err instanceof Error ? err.message : String(err)
  console.error(`오류: ${message}`)
  if (err instanceof AppError) {
    const details = err.details as { problems?: BackupProblem[]; pre_restore_backup?: string } | undefined
    if (details?.problems && details.problems.length > 1) printProblems(details.problems)
    if (err.code === 'RESTORE_BUSY') {
      console.error('  서버가 메일을 보내거나 자동화를 실행하는 중입니다. 끝난 뒤(화면에서 "발송중"·"실행중"이 사라진 뒤) 다시 실행하세요.')
    }
  }
}

/* ── 명령 ─────────────────────────────────────────────── */

function cmdCreate(argv: string[]): number {
  const args = parseArgs(argv, ['note'])
  onlyKnown(args, [])
  if (args.positional.length) throw new UsageError(`알 수 없는 인자입니다: ${args.positional.join(' ')} (목록은 npx tsx scripts/backup.ts list)`)
  const ctx = openContext()
  try {
    const item = createBackup(ctx, { kind: 'cli', note: args.options.get('note') ?? null, actor: '운영자', via: 'cli' })
    console.log(`\n백업을 만들었습니다: ${item.name}`)
    console.log(`  위치    ${resolve(backupDir(ctx), item.name)}`)
    console.log(`  크기    ${bytes(item.size)} · ${n(item.total_rows ?? 0)}행 · 체크섬 ${item.checksum?.slice(0, 16)}…`)
    if (item.note) console.log(`  메모    ${item.note}`)
    if (item.pruned.length) console.log(`  정리    보관 개수(${keepCount(ctx)}개)를 넘은 오래된 백업 ${item.pruned.length}개를 지웠습니다: ${item.pruned.join(', ')}`)
    return 0
  } finally {
    ctx.db.close()
  }
}

function cmdList(argv: string[]): number {
  const args = parseArgs(argv, [])
  onlyKnown(args, [])
  const ctx = openContext()
  try {
    const items = listBackups(ctx)
    console.log(`\n백업 ${items.length}개 · 보관 개수 ${keepCount(ctx)}개 (새 백업을 만들 때 오래된 것부터 정리)`)
    for (const it of items) {
      const kind = it.kind === 'unknown' ? '형식 확인 필요' : BACKUP_KIND_LABEL[it.kind]
      const rows = it.total_rows === null ? '-' : `${n(it.total_rows)}행`
      console.log(`  ${it.name}  [${kind}]  ${time(it.created_at)}  ${bytes(it.size)}  ${rows}${it.note ? `  메모: ${it.note}` : ''}${it.error ? `  (${it.error})` : ''}`)
    }
    const drill = readLastDrill(ctx)
    console.log(drill ? `\n마지막 복원 리허설: ${drill.ok ? '성공' : '실패'} · ${time(drill.ran_at)}` : '\n복원 리허설 기록이 없습니다. (npx tsx scripts/backup.ts drill)')
    return 0
  } finally {
    ctx.db.close()
  }
}

/** 인자를 백업 폴더의 이름 또는 파일 경로로 해석합니다. */
function resolveSource(ctx: AppContext, target: string): BackupSource {
  const dir = backupDir(ctx)
  const asPath = resolve(target)
  if (existsSync(asPath) && statSync(asPath).isFile()) {
    if (dirname(asPath) === dir && isValidBackupName(basename(asPath))) return { type: 'stored', name: basename(asPath) }
    return { type: 'upload', filename: basename(asPath), bytes: readFileSync(asPath), origin: 'file' }
  }
  if (isValidBackupName(target)) {
    if (existsSync(resolve(dir, target))) return { type: 'stored', name: target }
    throw new Error(`백업 파일 ${target} 을(를) 찾을 수 없습니다. 백업 폴더(${dir})의 파일 이름은 npx tsx scripts/backup.ts list 로 확인하고, 다른 곳의 파일이면 경로를 적어 주세요.`)
  }
  throw new UsageError(`백업 파일을 찾을 수 없습니다: ${target} (백업 폴더의 파일 이름이나 실제 파일 경로를 적어 주세요)`)
}

async function cmdRestore(argv: string[]): Promise<number> {
  const args = parseArgs(argv, [])
  onlyKnown(args, ['yes'])
  const [target, ...extra] = args.positional
  if (!target) throw new UsageError('복원할 백업 파일 이름이나 경로를 적어 주세요. 예: npm run restore -- simfle-backup-20261110-153000.json --yes')
  if (extra.length) throw new UsageError(`알 수 없는 인자입니다: ${extra.join(' ')}`)
  const ctx = openContext()
  try {
    const source = resolveSource(ctx, target)
    if (!args.flags.has('yes')) {
      const preview = previewBackup(ctx, source)
      console.log(`\n복원 미리 보기: ${preview.item.name} (${time(preview.item.created_at)} · ${preview.item.kind === 'unknown' ? '형식 확인 필요' : BACKUP_KIND_LABEL[preview.item.kind]})`)
      if (preview.counts_backup) {
        for (const [t, c] of Object.entries(preview.counts_backup)) {
          const cur = preview.counts_current[t] ?? 0
          const diff = c - cur
          console.log(`  ${tableLabel(t)}: 현재 ${n(cur)} → 백업 ${n(c)}${diff ? ` (${diff > 0 ? '+' : ''}${n(diff)})` : ''}`)
        }
      }
      if (!preview.ok) {
        console.error('\n이 파일로는 복원할 수 없습니다:')
        printProblems(preview.problems)
        return 1
      }
      console.log('\n아직 아무것도 바뀌지 않았습니다. 복원하면 현재 데이터가 위 백업 시점으로 바뀝니다(복원 직전 상태는 자동 백업).')
      console.log(`계속하려면 --yes 를 붙여 다시 실행하세요: npm run restore -- ${target} --yes`)
      return 1
    }
    // '발송중'·'실행중' 표시가 남아 있을 때: 서버가 떠 있으면 진짜 진행 중이므로 거부(RESTORE_BUSY),
    // 서버가 없으면 중단된 작업의 흔적이므로 복원합니다(복원하면 그 행도 백업 시점으로 바뀝니다).
    const busy = inFlightWork(ctx.db)
    const stale = (busy.sending > 0 || busy.running > 0) && !(await serverRunning(ctx.config.host, ctx.config.port))
    if (stale) {
      console.log(`\n서버(포트 ${ctx.config.port})가 응답하지 않아, 남아 있던 '발송중' 메일 ${busy.sending}건 · '실행중' 자동화 ${busy.running}건은 중단된 작업으로 보고 복원합니다.`)
    }
    const result = restoreBackup(ctx, source, '운영자', { via: 'cli', allowInFlight: stale })
    console.log(`\n복원했습니다: ${result.restored_from}`)
    console.log(`  복원 전 자동 백업  ${result.pre_restore_backup}`)
    console.log(`  되돌리려면        npm run restore -- ${result.pre_restore_backup} --yes`)
    console.log(`  행 수            ${countsLine(result.counts)} (총 ${n(result.total_rows)}행)`)
    console.log(`  체크섬            ${result.checksum}`)
    if (result.pruned.length) console.log(`  정리            보관 개수(${keepCount(ctx)}개)를 넘은 오래된 백업 ${result.pruned.length}개를 지웠습니다: ${result.pruned.join(', ')}`)
    if (result.recovered.jobs || result.recovered.sends) {
      console.log(`  정리            '실행중' 자동화 ${result.recovered.jobs}건 · '발송중' 메일 ${result.recovered.sends}건을 실패로 돌렸습니다(다시 실행·승인 필요).`)
    }
    console.log('\n서버가 실행 중이었다면 화면을 새로 고쳐 주세요.')
    return 0
  } finally {
    ctx.db.close()
  }
}

async function cmdDrill(argv: string[]): Promise<number> {
  const args = parseArgs(argv, [])
  onlyKnown(args, [])
  const ctx = openContext()
  try {
    console.log('\n복원 리허설 — 샘플 데이터를 넣은 임시 메모리 DB 에서 백업 → 비우기 → 복원 → 비교 (운영 DB 는 그대로)')
    const report = await runDrill(ctx)
    for (const s of report.steps) {
      const mark = s.ok ? '[OK]  ' : s.skipped ? '[건너뜀]' : '[실패]'
      console.log(`  ${mark} ${s.name} — ${s.detail}${s.skipped ? '' : ` (${s.ms}ms)`}`)
    }
    console.log(`\n결과: ${report.ok ? '성공' : '실패'} · ${n(report.total_rows)}행 · ${report.duration_ms}ms`)
    if (report.checksum_before) console.log(`  복원 전 체크섬 ${report.checksum_before}`)
    if (report.checksum_after) console.log(`  복원 후 체크섬 ${report.checksum_after}`)
    console.log(`  기록 ${resolve(backupDir(ctx), 'last-drill.json')}`)
    return report.ok ? 0 : 1
  } finally {
    ctx.db.close()
  }
}

async function main(argv: string[]): Promise<number> {
  const [command = 'help', ...rest] = argv
  switch (command) {
    case 'create':
      return cmdCreate(rest)
    case 'list':
      return cmdList(rest)
    case 'restore':
      return cmdRestore(rest)
    case 'drill':
      return cmdDrill(rest)
    case 'help':
    case '--help':
    case '-h':
      console.log(HELP)
      return 0
    default:
      throw new UsageError(`알 수 없는 명령입니다: ${command}`)
  }
}

loadDotEnv()
main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code
  })
  .catch((err: unknown) => {
    printError(err)
    process.exitCode = err instanceof UsageError ? 2 : 1
  })
