/**
 * DB 관리 CLI — 샘플 데이터 넣기와 초기화. 자세한 절차: docs/BACKUP_RESTORE.md · docs/HANDOVER.md
 *
 *   npm run db:seed                         빈 DB 에 샘플 데이터(가상의 광고주·인플루언서·캠페인) 넣기 — 데이터가 있으면 거부
 *   npm run db:seed -- --force              (샘플이 아닌) 데이터가 있어도 샘플을 덧붙이기 (먼저 자동 백업). 샘플은 한 번만 넣을 수 있음
 *   npm run db:reset -- --yes               DB 파일을 지우고 새로 만든 뒤 샘플 데이터 넣기 (먼저 자동 백업)
 *   npm run db:reset -- --yes --no-seed     빈 DB 로 초기화
 *
 * 초기화는 서버를 멈춘 뒤 실행하세요. 서버가 응답하면 거부합니다(--force 로 무시).
 * DB 파일이 손상되어 열리지 않으면, 초기화는 그 파일을 지우지 않고 옆으로 옮겨 둔 뒤(…db.broken-날짜) 새로 만듭니다.
 * 샘플 메일은 MAIL_MODE 와 관계없이 데모 발송함(data/outbox)에만 저장되고 실제로 나가지 않습니다.
 * 샘플 상태(seed_state)를 DB 에 남깁니다: 샘플을 넣으면 'seeded', --no-seed 로 비우면 'disabled'
 * → 'disabled' 인 DB 는 서버를 다시 시작해도 샘플을 넣지 않습니다(SEED_SAMPLE_DATA 와 관계없이). 넣으려면 npm run db:seed.
 */
import { existsSync, renameSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { sumCounts, tableLabel, type TableCounts } from '../shared/backup'
import { createContext } from '../server/app'
import { loadConfig, localConnectHost, type Config } from '../server/config'
import { seedAll } from '../server/seed'
import type { AppContext } from '../server/context'
import { writeSeedState } from '../server/services/app-meta'
import { backupDir, countTables, createBackup, seoulStamp } from '../server/services/backup'

const HELP = `053meta DB CLI

사용법
  npm run db:seed                         빈 DB 에 샘플 데이터 넣기 (데이터가 있으면 거부)
  npm run db:seed -- --force              (샘플이 아닌) 데이터가 있어도 샘플 덧붙이기 (먼저 자동 백업)
  npm run db:reset -- --yes               DB 를 지우고 새로 만든 뒤 샘플 넣기 (먼저 자동 백업)
  npm run db:reset -- --yes --no-seed     빈 DB 로 초기화

초기화(reset)는 서버를 멈춘 뒤 실행하세요. 설정: DATABASE_PATH · DATA_DIR · BACKUP_DIR (현재 폴더의 .env 를 읽음)`

class UsageError extends Error {}

function loadDotEnv(): void {
  const file = resolve('.env')
  if (!existsSync(file)) return
  try {
    process.loadEnvFile(file)
  } catch (err) {
    console.warn(`.env 를 읽지 못했습니다: ${(err as Error).message}`)
  }
}

function parseFlags(argv: string[], allowed: string[]): Set<string> {
  const flags = new Set<string>()
  for (const a of argv) {
    if (!a.startsWith('--')) throw new UsageError(`알 수 없는 인자입니다: ${a}`)
    const f = a.slice(2)
    if (!allowed.includes(f)) throw new UsageError(`알 수 없는 옵션입니다: ${a}`)
    flags.add(f)
  }
  return flags
}

/** 샘플을 넣을 때는 SMTP 설정이 있어도 데모 발송만 씁니다(샘플 주소로 실제 메일이 나가지 않게). */
function seedConfig(): Config {
  const config = loadConfig()
  return { ...config, mail: { ...config.mail, mode: 'demo' } }
}

const n = (v: number) => v.toLocaleString('ko-KR')

function countsLine(counts: TableCounts): string {
  return Object.entries(counts)
    .filter(([, c]) => c > 0)
    .map(([t, c]) => `${tableLabel(t)} ${n(c)}`)
    .join(' · ')
}

/** 활동 기록을 뺀 업무 데이터 행 수 */
function businessRows(counts: TableCounts): number {
  return sumCounts(Object.fromEntries(Object.entries(counts).filter(([t]) => t !== 'activity_log')))
}

function dbLabel(config: Config): string {
  return config.databasePath === ':memory:' ? ':memory:' : resolve(config.databasePath)
}

/** DB 를 엽니다. 열 수 없으면(손상된 파일 등) 영어 SQLite 메시지 대신 할 일을 알려 줍니다. */
function openContext(config: Config): AppContext {
  try {
    return createContext({ config })
  } catch (err) {
    throw new Error(
      `DB 파일을 열 수 없습니다(${dbLabel(config)}: ${(err as Error).message}). 파일이 손상되었다면 서버를 멈추고 npm run db:reset -- --yes --no-seed 로 새 DB 를 만든 뒤(손상된 파일은 옆으로 옮겨 둡니다) 백업으로 복원해 주세요.`,
    )
  }
}

/** 이미 들어 있는 샘플 데이터(is_sample=1) — 샘플은 같은 이름·핸들로 만들어지므로 두 번 넣을 수 없습니다. */
function sampleRows(ctx: AppContext): number {
  const n = (t: string) => ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t} WHERE is_sample = 1`)?.n ?? 0
  return n('influencers') + n('advertisers')
}

async function serverRunning(config: Config): Promise<boolean> {
  try {
    const res = await fetch(`http://${localConnectHost(config.host)}:${config.port}/api/meta`, { signal: AbortSignal.timeout(1500) })
    if (!res.ok) return false
    const body = (await res.json().catch(() => null)) as { app?: string } | null
    return body?.app === '053meta'
  } catch {
    return false
  }
}

async function cmdSeed(argv: string[]): Promise<number> {
  const flags = parseFlags(argv, ['force'])
  const config = seedConfig()
  const ctx = openContext(config)
  console.log(`DB ${dbLabel(config)}`)
  try {
    const before = countTables(ctx.db)
    const existing = businessRows(before)
    const samples = sampleRows(ctx)
    if (samples > 0) {
      // --force 여도 거부합니다: 샘플은 같은 핸들(@…)로 만들어져 두 번 넣으면 중복 오류가 납니다.
      console.error(`\n샘플 데이터가 이미 들어 있어 다시 넣지 않았습니다 (샘플 광고주·인플루언서 ${n(samples)}건 · ${countsLine(before)}).`)
      console.error('  샘플을 처음 상태로 다시 넣으려면  npm run db:reset -- --yes   (먼저 자동 백업, 서버를 멈춘 뒤)')
      return 1
    }
    if (existing > 0 && !flags.has('force')) {
      console.error(`\n이미 데이터가 있어 샘플을 넣지 않았습니다 (${countsLine(before)}).`)
      console.error('  지금 데이터에 샘플을 덧붙이려면  npm run db:seed -- --force   (먼저 자동 백업)')
      console.error('  모두 지우고 샘플만 새로 넣으려면  npm run db:reset -- --yes   (먼저 자동 백업, 서버를 멈춘 뒤)')
      return 1
    }
    let safety: string | null = null
    if (sumCounts(before) > 0) {
      safety = createBackup(ctx, { kind: 'cli', note: 'db:seed --force 직전 자동 백업', actor: '운영자', via: 'cli' }).name
      console.log(`먼저 백업했습니다: ${safety}`)
    }
    try {
      await seedAll(ctx)
    } catch (err) {
      console.error(`\n샘플 데이터를 넣지 못했습니다: ${(err as Error).message}`)
      if (safety) console.error(`  이전 상태로 되돌리려면: npm run restore -- ${safety} --yes`)
      return 1
    }
    writeSeedState(ctx.db, 'seeded')
    const after = countTables(ctx.db)
    console.log(`\n샘플 데이터를 넣었습니다 (가상의 이름 · 화면에 "샘플" 표시): ${countsLine(after)}`)
    return 0
  } finally {
    ctx.db.close()
  }
}

async function cmdReset(argv: string[]): Promise<number> {
  const flags = parseFlags(argv, ['yes', 'no-seed', 'force'])
  const config = seedConfig()
  if (config.databaseUrl) {
    // Postgres 는 지울 파일이 없어, 그대로 두면 아무것도 지우지 않고 '새로 만들었다'고만 알리게 됩니다.
    throw new UsageError('DATABASE_URL(Postgres)을 쓰는 DB는 db:reset으로 비울 수 없습니다. 빈 백업으로 복원하는 방법은 docs/DEPLOY.md 4장에 있습니다.')
  }
  if (config.databasePath === ':memory:') throw new UsageError('DATABASE_PATH 가 :memory: 이면 초기화할 파일이 없습니다.')
  const dbPath = resolve(config.databasePath)
  console.log(`DB ${dbPath}  ·  백업 폴더 ${resolve(config.backupDir)}`)
  if (!flags.has('yes')) {
    console.error('\nDB 를 초기화하면 모든 데이터가 지워집니다(지우기 전에 자동 백업).')
    console.error(`계속하려면 --yes 를 붙여 다시 실행하세요: npm run db:reset -- --yes${flags.has('no-seed') ? ' --no-seed' : ''}`)
    return 1
  }
  if (!flags.has('force') && (await serverRunning(config))) {
    console.error(`\n053meta 서버가 실행 중입니다 (http://${localConnectHost(config.host)}:${config.port}). 서버를 멈춘 뒤 다시 실행해 주세요.`)
    console.error('  실행 중인 서버는 지운 DB 파일을 계속 붙잡고 있어 데이터가 엇갈립니다. (다른 DB 를 쓰는 서버라면 --force)')
    return 1
  }

  let damaged = false
  if (existsSync(dbPath)) {
    let ctx: AppContext | null = null
    try {
      ctx = createContext({ config })
    } catch (err) {
      // 열리지 않는 DB(손상·SQLite 가 아닌 파일)는 백업할 수 없습니다. 지우지 않고 옆으로 옮겨 둡니다.
      damaged = true
      console.error(`\n지금 DB 파일을 열 수 없어 자동 백업을 만들지 못했습니다 (${(err as Error).message}).`)
    }
    if (ctx) {
      try {
        const counts = countTables(ctx.db)
        if (sumCounts(counts) > 0) {
          const item = createBackup(ctx, { kind: 'cli', note: 'db:reset 직전 자동 백업', actor: '운영자', via: 'cli' })
          console.log(`지우기 전에 백업했습니다: ${item.name} (${n(item.total_rows ?? 0)}행)`)
          console.log(`  되돌리려면: npm run restore -- ${item.name} --yes`)
        }
      } finally {
        ctx.db.close()
      }
    }
  }
  if (damaged) {
    const aside = `${dbPath}.broken-${seoulStamp(new Date())}`
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      if (existsSync(`${dbPath}${suffix}`)) renameSync(`${dbPath}${suffix}`, `${aside}${suffix}`)
    }
    console.log(`손상된 DB 파일은 지우지 않고 옮겨 두었습니다: ${aside}`)
  } else {
    for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(`${dbPath}${suffix}`, { force: true })
    console.log('DB 파일을 지웠습니다.')
  }

  const ctx = createContext({ config })
  try {
    if (flags.has('no-seed')) {
      // 서버를 다시 시작해도 이 빈 DB 에 샘플을 넣지 않도록 남겨 둡니다(SEED_SAMPLE_DATA 와 관계없이).
      writeSeedState(ctx.db, 'disabled')
      console.log(`\n빈 DB 를 새로 만들었습니다 (DB 구조 v${ctx.db.schemaVersion()}). 백업은 ${backupDir(ctx)} 에 그대로 있습니다.`)
      console.log('  샘플 데이터는 넣지 않습니다(서버를 다시 시작해도 마찬가지). 샘플이 필요하면: npm run db:seed')
      return 0
    }
    await seedAll(ctx)
    writeSeedState(ctx.db, 'seeded')
    console.log(`\nDB 를 새로 만들고 샘플 데이터를 넣었습니다: ${countsLine(countTables(ctx.db))}`)
    return 0
  } finally {
    ctx.db.close()
  }
}

async function main(argv: string[]): Promise<number> {
  const [command = 'help', ...rest] = argv
  switch (command) {
    case 'seed':
      return cmdSeed(rest)
    case 'reset':
      return cmdReset(rest)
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
    console.error(`오류: ${err instanceof Error ? err.message : String(err)}`)
    if (err instanceof UsageError) console.error(`\n${HELP}`)
    process.exitCode = err instanceof UsageError ? 2 : 1
  })
