/**
 * SQLite 접근 계층 — Node 내장 node:sqlite(DatabaseSync)를 얇게 감쌉니다.
 * 외부 네이티브 모듈 없이 동작하므로 설치·배포가 단순합니다. (Node 22.13+)
 */
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import type { DatabaseSync as DatabaseSyncType, SQLInputValue } from 'node:sqlite'
import { MIGRATIONS } from './migrations.js'

// node:sqlite 는 아직 experimental 경고를 한 번 출력합니다. 운영 로그가 지저분해지지 않게 이 경고만 숨깁니다.
const originalEmitWarning = process.emitWarning.bind(process)
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const text = typeof warning === 'string' ? warning : warning?.message
  if (typeof text === 'string' && text.includes('SQLite is an experimental feature')) return
  return (originalEmitWarning as (...a: unknown[]) => void)(warning, ...rest)
}) as typeof process.emitWarning

/**
 * node:sqlite 는 이 파일을 불러올 때가 아니라 SQLite 를 실제로 열 때만 불러옵니다.
 * Vercel 함수는 DATABASE_URL(Postgres)만 쓰고, 이 모듈이 없는 런타임에서도 API 가 기동해야 합니다.
 */
function loadSqlite(): typeof import('node:sqlite') {
  try {
    return createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite')
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    throw new Error(`이 환경에서는 SQLite(node:sqlite)를 쓸 수 없습니다. Vercel 에서는 DATABASE_URL 로 Postgres 를 연결해 주세요. (${reason})`)
  }
}

export type Params = Record<string, SQLInputValue | boolean | undefined> | Array<SQLInputValue | boolean | undefined>

export interface RunResult {
  changes: number
  lastInsertRowid: number
}

export interface Prepared {
  run(...args: Array<SQLInputValue | boolean | undefined>): RunResult
}

/** SQLite·Postgres 가 같이 구현하는 동기 쿼리 인터페이스. 서비스 코드는 이 모양만 사용합니다. */
export interface Sql {
  readonly path: string
  freshSchema: boolean
  all<T = Record<string, unknown>>(sql: string, params?: Params): T[]
  get<T = Record<string, unknown>>(sql: string, params?: Params): T | undefined
  run(sql: string, params?: Params): RunResult
  insert(sql: string, params?: Params): number
  exec(sql: string): void
  transaction<T>(fn: () => T): T
  readonly inTransaction: boolean
  schemaVersion(): number
  close(): void
  prepare(sql: string): Prepared
}

function normalize(params?: Params): Record<string, SQLInputValue> | SQLInputValue[] | undefined {
  if (params === undefined) return undefined
  const conv = (v: SQLInputValue | boolean | undefined): SQLInputValue => {
    if (v === undefined) return null
    if (typeof v === 'boolean') return v ? 1 : 0
    return v
  }
  if (Array.isArray(params)) return params.map(conv)
  const out: Record<string, SQLInputValue> = {}
  for (const [k, v] of Object.entries(params)) out[k] = conv(v)
  return out
}

export class Db {
  private depth = 0
  private savepointSeq = 0
  /** 이 프로세스에서 마이그레이션을 처음부터 적용해 DB 구조를 새로 만들었는지(= 새 DB) — 샘플 데이터 정책(seed.ts)에 씁니다. */
  freshSchema = false

  constructor(
    readonly raw: DatabaseSyncType,
    readonly path: string,
  ) {}

  all<T = Record<string, unknown>>(sql: string, params?: Params): T[] {
    const stmt = this.raw.prepare(sql)
    const p = normalize(params)
    const rows = p === undefined ? stmt.all() : Array.isArray(p) ? stmt.all(...p) : stmt.all(p)
    return rows as T[]
  }

  get<T = Record<string, unknown>>(sql: string, params?: Params): T | undefined {
    const stmt = this.raw.prepare(sql)
    const p = normalize(params)
    const row = p === undefined ? stmt.get() : Array.isArray(p) ? stmt.get(...p) : stmt.get(p)
    return (row ?? undefined) as T | undefined
  }

  run(sql: string, params?: Params): { changes: number; lastInsertRowid: number } {
    const stmt = this.raw.prepare(sql)
    const p = normalize(params)
    const res = p === undefined ? stmt.run() : Array.isArray(p) ? stmt.run(...p) : stmt.run(p)
    return { changes: Number(res.changes), lastInsertRowid: Number(res.lastInsertRowid) }
  }

  /** INSERT 후 새 행 id 를 돌려줍니다. */
  insert(sql: string, params?: Params): number {
    return this.run(sql, params).lastInsertRowid
  }

  prepare(sql: string): Prepared {
    const stmt = this.raw.prepare(sql)
    return {
      run: (...args) => {
        const p = args.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v))
        const res = stmt.run(...(p as SQLInputValue[]))
        return { changes: Number(res.changes), lastInsertRowid: Number(res.lastInsertRowid) }
      },
    }
  }

  exec(sql: string): void {
    this.raw.exec(sql)
  }

  /**
   * 트랜잭션. 중첩 호출은 SAVEPOINT 로 처리합니다.
   * fn 이 예외를 던지면 전부 되돌리고 예외를 다시 던집니다.
   */
  transaction<T>(fn: () => T): T {
    if (this.depth === 0) {
      this.raw.exec('BEGIN IMMEDIATE')
      this.depth++
      try {
        const result = fn()
        this.raw.exec('COMMIT')
        return result
      } catch (err) {
        if (this.raw.isTransaction) this.raw.exec('ROLLBACK')
        throw err
      } finally {
        this.depth--
      }
    }
    const name = `sp_${++this.savepointSeq}`
    this.raw.exec(`SAVEPOINT ${name}`)
    this.depth++
    try {
      const result = fn()
      this.raw.exec(`RELEASE ${name}`)
      return result
    } catch (err) {
      this.raw.exec(`ROLLBACK TO ${name}`)
      this.raw.exec(`RELEASE ${name}`)
      throw err
    } finally {
      this.depth--
    }
  }

  get inTransaction(): boolean {
    return this.depth > 0
  }

  schemaVersion(): number {
    const row = this.get<{ v: number | null }>('SELECT MAX(id) AS v FROM schema_migrations')
    return row?.v ?? 0
  }

  close(): void {
    if (this.raw.isOpen) this.raw.close()
  }
}

export function migrate(db: Sql): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`)
  const applied = new Set(db.all<{ id: number }>('SELECT id FROM schema_migrations').map((r) => r.id))
  if (applied.size === 0) db.freshSchema = true
  for (const m of MIGRATIONS) {
    if (applied.has(m.id)) continue
    db.transaction(() => {
      db.exec(m.sql)
      db.run('INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)', [m.id, m.name, new Date().toISOString()])
    })
  }
}

/** DB 를 열고 마이그레이션을 적용합니다. ':memory:' 는 테스트용 임시 DB 입니다. */
export function openDatabase(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const raw = new (loadSqlite().DatabaseSync)(path)
  try {
    raw.exec('PRAGMA foreign_keys = ON')
    raw.exec('PRAGMA busy_timeout = 5000')
    if (path !== ':memory:') raw.exec('PRAGMA journal_mode = WAL')
    const db = new Db(raw, path)
    migrate(db)
    return db
  } catch (err) {
    // 손상된 파일 등으로 열다가 실패하면 파일 핸들을 남기지 않습니다(옮기거나 지울 수 있게).
    try {
      if (raw.isOpen) raw.close()
    } catch {
      /* 이미 닫힘 */
    }
    throw err
  }
}

/** SQLite 가 DB 를 열지 못한 이유 — 영어 원문 대신 할 일을 알 수 있는 한국어로 */
function openFailureReason(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  const code = (err as NodeJS.ErrnoException)?.code
  if (/file is not a database|malformed|SQLITE_NOTADB|SQLITE_CORRUPT/i.test(message)) return 'SQLite DB 파일이 아니거나 손상되었습니다.'
  if (/database is locked|SQLITE_BUSY/i.test(message)) return '다른 프로그램(다른 053meta 서버·CLI 등)이 DB 를 잠그고 있습니다.'
  if (/readonly|read-only|EACCES|EPERM|permission/i.test(message) || code === 'EACCES' || code === 'EPERM') {
    return 'DB 파일이나 폴더에 쓸 권한이 없습니다. 서버를 실행하는 사용자의 권한을 확인해 주세요.'
  }
  if (/unable to open database file|ENOENT|ENOTDIR/i.test(message) || code === 'ENOENT' || code === 'ENOTDIR') {
    return 'DB 파일을 열 수 없습니다. DATABASE_PATH 경로와 폴더가 맞는지 확인해 주세요.'
  }
  if (/disk is full|ENOSPC/i.test(message) || code === 'ENOSPC') return '디스크 공간이 부족합니다.'
  return 'DB 를 여는 중 알 수 없는 오류가 났습니다.'
}

/**
 * DB 를 열 수 없을 때 운영자에게 보여 줄 안내(여러 줄). 스택 대신 원인과 복구 순서를 알려 줍니다.
 * 자세한 절차: docs/BACKUP_RESTORE.md 8장 "DB 파일 손상·디스크 고장"
 */
export function databaseOpenHelp(path: string, err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return [
    `[053meta] DB 파일을 열 수 없어 서버를 시작하지 않았습니다: ${path}`,
    `  원인: ${openFailureReason(err)} (SQLite: ${raw.split('\n')[0].slice(0, 200)})`,
    '  복구 순서 (자세한 절차: docs/BACKUP_RESTORE.md 8장):',
    '    1) 서버를 멈춥니다. (이 서버는 이미 멈췄습니다. 같은 DB 를 쓰는 다른 서버·CLI 가 있으면 함께 멈춥니다)',
    '    2) 손상된 파일을 옆으로 옮기고 빈 DB 를 만듭니다: npm run db:reset -- --yes --no-seed',
    '       (열리지 않는 파일은 지우지 않고 …db.broken-날짜 로 옮겨 둡니다. 직접 옮겨도 됩니다)',
    '    3) 백업으로 복원합니다: npm run restore -- <백업 파일 이름 또는 경로> --yes',
    '       (백업 목록: npx tsx scripts/backup.ts list)',
    '    4) 서버를 다시 시작한 뒤 /admin/backup 에서 복원 리허설과 데이터를 확인합니다.',
  ].join('\n')
}

/* ── 행 변환 헬퍼 ──────────────────────────────────────── */

export function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || value === '') return fallback
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

export function bool(value: unknown): boolean {
  return value === 1 || value === true || value === '1'
}
