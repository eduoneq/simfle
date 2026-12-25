/**
 * Postgres 용 Db. 서비스·라우트는 SQLite 와 같은 동기 메서드를 호출하고,
 * 실제 쿼리는 pg-worker.mjs 가 처리합니다.
 *
 * 접속 문자열은 로그·오류 문장에 남기지 않습니다.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { MessageChannel, Worker, receiveMessageOnPort } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import { migrate } from './db.js'
import type { Params, Prepared, RunResult, Sql } from './db.js'
import { bindParams, splitSql, toPostgresDdl, translateSqliteToPostgres } from './sql-compat.js'

// 워커가 node_modules 의 postgres 를 찾도록, 서버리스 번들러가 패키지를 포함하게 합니다.
import 'postgres'

type Row = Record<string, unknown>

interface WorkerOk {
  ok: true
  rows: Row[]
  count: number
}
interface WorkerErr {
  ok: false
  message: string
  code: string | null
}

let worker: Worker | null = null
let workerUrl = ''

/** 워커가 메시지 하나(연결 + 쿼리)에 답하는 시한. 넘으면 워커가 그 연결을 버리고 ETIMEDOUT 을 돌려줍니다. */
export const PG_QUERY_TIMEOUT_MS = 20_000
/** 메인 스레드가 워커 답을 기다리는 시간. 워커 시한보다 길어야 워커의 오류 답을 받을 수 있습니다. */
const WORKER_WAIT_MS = PG_QUERY_TIMEOUT_MS + 10_000

function workerFile(): string {
  const candidates = [fileURLToPath(new URL('./pg-worker.mjs', import.meta.url)), join(process.cwd(), 'server', 'pg-worker.mjs')]
  const found = candidates.find((p) => existsSync(p))
  if (!found) throw new Error(`설정 필요: DB 워커 파일(server/pg-worker.mjs)을 찾지 못했습니다.`)
  return found
}

function getWorker(): Worker {
  if (worker) return worker
  const w = new Worker(workerFile(), { workerData: { url: workerUrl, queryTimeoutMs: PG_QUERY_TIMEOUT_MS } })
  w.unref()
  // 종료한 옛 워커의 늦은 exit 가 새 워커 참조를 지우지 않게 자기 자신일 때만 비웁니다.
  w.on('exit', () => {
    if (worker === w) worker = null
  })
  // 리스너가 없으면 워커 안의 처리되지 않은 오류가 함수 프로세스 전체를 끝냅니다.
  w.on('error', (err) => {
    console.error('[053meta] DB 워커 오류:', String(err?.message ?? err).replace(/postgres(?:ql)?:\/\/\S+/gi, 'postgres://***'))
    if (worker === w) worker = null
  })
  worker = w
  return w
}

export function stopPgWorker(): void {
  if (!worker) return
  worker.terminate()
  worker = null
}

function callWorker(op: 'query' | 'close', text = '', values: unknown[] = []): { rows: Row[]; count: number } {
  const w = getWorker()
  const sab = new SharedArrayBuffer(4)
  const flag = new Int32Array(sab)
  const { port1, port2 } = new MessageChannel()
  w.postMessage({ op, text, values, sab, port: port2 }, [port2])
  const status = Atomics.wait(flag, 0, 0, WORKER_WAIT_MS)
  const received = receiveMessageOnPort(port1) as { message: WorkerOk | WorkerErr } | undefined
  if (!received) {
    if (status === 'timed-out') {
      w.terminate()
      worker = null
      const err = new Error('DB 응답 시간이 초과되었습니다')
      ;(err as { code?: string }).code = 'ETIMEDOUT'
      throw err
    }
    throw new Error('DB 워커가 응답하지 않았습니다. 함수 런타임이 워커 스레드를 막았는지 확인해 주세요.')
  }
  const data = received?.message
  if (!data) throw new Error('DB 워커가 응답하지 않았습니다. 함수 런타임이 워커 스레드를 막았는지 확인해 주세요.')
  if (!data.ok) {
    const err = new Error(data.message || 'DB 오류')
    if (data.code) (err as { code?: string }).code = data.code
    throw err
  }
  return { rows: data.rows ?? [], count: data.count ?? 0 }
}

function compact(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim().toLowerCase()
}

function qident(name: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`허용되지 않는 식별자입니다: ${name}`)
  return `"${name}"`
}

const COMPAT_SQL = [
  `CREATE OR REPLACE FUNCTION json_valid(t text) RETURNS boolean
   LANGUAGE plpgsql IMMUTABLE AS $fn$
   BEGIN
     IF t IS NULL OR btrim(t) = '' THEN RETURN false; END IF;
     PERFORM t::json;
     RETURN true;
   EXCEPTION WHEN others THEN
     RETURN false;
   END;
   $fn$`,
  `CREATE OR REPLACE FUNCTION json_extract(t text, path text) RETURNS text
   LANGUAGE plpgsql IMMUTABLE AS $fn$
   DECLARE
     key text;
   BEGIN
     IF t IS NULL OR path IS NULL OR NOT json_valid(t) THEN RETURN NULL; END IF;
     IF path !~ '^\\$\\.[A-Za-z0-9_]+$' THEN RETURN NULL; END IF;
     key := substring(path from 3);
     RETURN (t::json ->> key);
   END;
   $fn$`,
  `DROP FUNCTION IF EXISTS json_each(text)`,
  `CREATE FUNCTION json_each(t text) RETURNS TABLE(value text)
   LANGUAGE plpgsql IMMUTABLE AS $fn$
   BEGIN
     IF t IS NULL OR NOT json_valid(t) THEN RETURN; END IF;
     IF json_typeof(t::json) = 'array' THEN
       RETURN QUERY SELECT json_array_elements_text(t::json);
     ELSIF json_typeof(t::json) = 'object' THEN
       RETURN QUERY SELECT v FROM json_each_text(t::json) AS x(k, v);
     END IF;
   END;
   $fn$`,
  `DROP FUNCTION IF EXISTS json_each(text, text)`,
  `CREATE FUNCTION json_each(t text, path text) RETURNS TABLE(value text)
   LANGUAGE plpgsql IMMUTABLE AS $fn$
   DECLARE
     key text;
     extracted json;
   BEGIN
     IF t IS NULL OR path IS NULL OR NOT json_valid(t) THEN RETURN; END IF;
     IF path !~ '^\\$\\.[A-Za-z0-9_]+$' THEN RETURN; END IF;
     key := substring(path from 3);
     extracted := t::json -> key;
     IF extracted IS NULL OR json_typeof(extracted) <> 'array' THEN RETURN; END IF;
     RETURN QUERY SELECT json_array_elements_text(extracted);
   END;
   $fn$`,
  `CREATE OR REPLACE FUNCTION json_type(t text, path text) RETURNS text
   LANGUAGE plpgsql IMMUTABLE AS $fn$
   DECLARE
     key text;
     extracted json;
   BEGIN
     IF t IS NULL OR NOT json_valid(t) THEN RETURN NULL; END IF;
     IF path IS NULL OR path = '$' THEN RETURN json_typeof(t::json); END IF;
     IF path !~ '^\\$\\.[A-Za-z0-9_]+$' THEN RETURN NULL; END IF;
     key := substring(path from 3);
     extracted := t::json -> key;
     IF extracted IS NULL THEN RETURN NULL; END IF;
     RETURN json_typeof(extracted);
   END;
   $fn$`,
  `CREATE OR REPLACE FUNCTION sqlite_date(t text) RETURNS text
   LANGUAGE plpgsql IMMUTABLE AS $fn$
   BEGIN
     IF t IS NULL THEN RETURN NULL; END IF;
     RETURN to_char(t::date, 'YYYY-MM-DD');
   EXCEPTION WHEN others THEN
     RETURN NULL;
   END;
   $fn$`,
  // 이 앱이 쓰는 GLOB 패턴([0-9] 날짜)은 같은 정규식입니다. * 와 ? 는 쓰지 않습니다.
  `CREATE OR REPLACE FUNCTION glob_match(val text, pattern text) RETURNS boolean
   LANGUAGE sql IMMUTABLE AS $fn$
     SELECT val IS NOT NULL AND pattern IS NOT NULL AND val ~ ('^' || pattern || '$')
   $fn$`,
  `CREATE OR REPLACE FUNCTION total_step(state double precision, val text) RETURNS double precision
   LANGUAGE plpgsql IMMUTABLE AS $fn$
   BEGIN
     IF val IS NULL OR btrim(val) = '' THEN RETURN state; END IF;
     IF val ~ '^-?[0-9]+(\\.[0-9]+)?([eE][+-]?[0-9]+)?$' THEN
       RETURN state + val::double precision;
     END IF;
     RETURN state;
   END;
   $fn$`,
  `DROP AGGREGATE IF EXISTS total(text)`,
  `CREATE AGGREGATE total(text) (SFUNC = total_step, STYPE = double precision, INITCOND = '0')`,
  `CREATE TABLE IF NOT EXISTS backup_objects (
     name TEXT PRIMARY KEY,
     body TEXT NOT NULL,
     bytes INTEGER NOT NULL,
     updated_at TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS outbox_messages (
     id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
     filename TEXT NOT NULL,
     body TEXT NOT NULL,
     created_at TEXT NOT NULL
   )`,
]

/** 호환 객체 정의(COMPAT_SQL) 의 내용 해시. COMPAT_SQL 을 고치면 값이 바뀌어 다음 부팅에서 DDL 을 다시 실행합니다. */
export const COMPAT_MARK = `053meta-compat ${createHash('sha256').update(COMPAT_SQL.join('\n;\n')).digest('hex').slice(0, 16)}`

/** 부팅(호환 DDL·마이그레이션)을 인스턴스 사이에서 한 줄로 세우는 advisory lock 키. 이 앱 전용 고정값 */
export const BOOT_LOCK_KEY = 530_530_001

/**
 * 표식과 호환 객체가 다 있는지 한 번에 확인합니다.
 * 표식은 json_valid(text) 의 COMMENT 에 둡니다. 테이블 행이 아니므로 업무 백업·복원(DATA_TABLES)과 무관하고,
 * 함수를 지우면 표식도 같이 사라집니다.
 */
const COMPAT_PROBE = `SELECT obj_description(to_regprocedure('json_valid(text)')::oid, 'pg_proc') AS mark,
  (to_regprocedure('json_extract(text,text)') IS NOT NULL
   AND to_regprocedure('json_each(text)') IS NOT NULL
   AND to_regprocedure('json_each(text,text)') IS NOT NULL
   AND to_regprocedure('json_type(text,text)') IS NOT NULL
   AND to_regprocedure('sqlite_date(text)') IS NOT NULL
   AND to_regprocedure('glob_match(text,text)') IS NOT NULL
   AND to_regprocedure('total(text)') IS NOT NULL
   AND to_regclass('backup_objects') IS NOT NULL
   AND to_regclass('outbox_messages') IS NOT NULL) AS complete`

export class PgDb implements Sql {
  freshSchema = false
  private depth = 0
  private savepointSeq = 0
  readonly path = 'postgres'

  constructor(readonly url: string) {
    workerUrl = url
  }

  private rawQuery(text: string, values: unknown[] = []): { rows: Row[]; count: number } {
    return callWorker('query', text, values)
  }

  private query(sql: string, params?: Params): { rows: Row[]; count: number } {
    const text = toPostgresDdl(translateSqliteToPostgres(sql))
    const bound = bindParams(text, params)
    return this.rawQuery(bound.text, bound.values)
  }

  private tableInfo(table: string): Array<{ name: string }> {
    return this.query(
      `SELECT column_name AS name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ?
        ORDER BY ordinal_position`,
      [table],
    ).rows as Array<{ name: string }>
  }

  private foreignKeyViolations(): Array<{ table: string; rowid: number; parent: string }> {
    const fks = this.rawQuery(
      `SELECT c.conrelid::regclass::text AS child,
              c.confrelid::regclass::text AS parent,
              a.attname AS child_col,
              af.attname AS parent_col
         FROM pg_constraint c
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         JOIN pg_attribute af ON af.attrelid = c.confrelid AND af.attnum = c.confkey[1]
        WHERE c.contype = 'f' AND cardinality(c.conkey) = 1`,
    ).rows as Array<{ child: string; parent: string; child_col: string; parent_col: string }>
    const out: Array<{ table: string; rowid: number; parent: string }> = []
    const clean = (name: string) => name.replace(/^public\./, '').replace(/"/g, '')
    for (const fk of fks) {
      const child = clean(fk.child)
      const parent = clean(fk.parent)
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(child) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(parent)) continue
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(fk.child_col) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(fk.parent_col)) continue
      const rows = this.rawQuery(
        `SELECT ch.${qident('id')} AS rowid FROM ${qident(child)} ch
           LEFT JOIN ${qident(parent)} p ON ch.${qident(fk.child_col)} = p.${qident(fk.parent_col)}
          WHERE ch.${qident(fk.child_col)} IS NOT NULL AND p.${qident(fk.parent_col)} IS NULL
          LIMIT 50`,
      ).rows as Array<{ rowid: number }>
      for (const r of rows) out.push({ table: child, rowid: Number(r.rowid), parent })
    }
    return out
  }

  private resetSequence(table: string, seq: number): void {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) return
    if (seq > 0) this.rawQuery(`SELECT setval(pg_get_serial_sequence($1, 'id'), $2, true)`, [table, seq])
    else this.rawQuery(`SELECT setval(pg_get_serial_sequence($1, 'id'), 1, false)`, [table])
  }

  /** SQLite 전용 문장(PRAGMA·sqlite_sequence)을 Postgres 동작으로 바꿉니다. 처리했으면 true */
  private special(sql: string, params: Params | undefined, kind: 'all' | 'run' | 'exec'): { rows: Row[]; count: number } | null {
    const c = compact(sql)
    if (c === 'pragma defer_foreign_keys = on') {
      if (kind === 'exec') this.rawQuery('SET CONSTRAINTS ALL DEFERRED')
      return { rows: [], count: 0 }
    }
    if (c === 'pragma foreign_key_check') return { rows: this.foreignKeyViolations(), count: 0 }
    const info = /pragma table_info\(\s*"?([a-z_][a-z0-9_]*)"?\s*\)/i.exec(sql)
    if (info) return { rows: this.tableInfo(info[1]), count: 0 }
    if (c.includes('from sqlite_master') && c.includes('sqlite_sequence')) return { rows: [{ x: 1 }], count: 1 }
    if (c.startsWith('delete from sqlite_sequence')) return { rows: [], count: 1 }
    if (c.startsWith('insert into sqlite_sequence')) {
      const arr = Array.isArray(params) ? params : []
      const table = String(arr[0] ?? '')
      const seq = Number(arr[1] ?? 0)
      this.resetSequence(table, Number.isFinite(seq) ? seq : 0)
      return { rows: [], count: 1 }
    }
    if (c.startsWith('pragma ')) return { rows: [], count: 0 }
    return null
  }

  all<T = Record<string, unknown>>(sql: string, params?: Params): T[] {
    const hit = this.special(sql, params, 'all')
    if (hit) return hit.rows as T[]
    return this.query(sql, params).rows as T[]
  }

  get<T = Record<string, unknown>>(sql: string, params?: Params): T | undefined {
    return this.all<T>(sql, params)[0]
  }

  run(sql: string, params?: Params): RunResult {
    const hit = this.special(sql, params, 'run')
    if (hit) return { changes: hit.count, lastInsertRowid: 0 }
    const { count } = this.query(sql, params)
    return { changes: count, lastInsertRowid: 0 }
  }

  insert(sql: string, params?: Params): number {
    let text = toPostgresDdl(translateSqliteToPostgres(sql)).replace(/;\s*$/, '')
    if (!/\breturning\b/i.test(text)) text += ' RETURNING id'
    const bound = bindParams(text, params)
    const row = this.rawQuery(bound.text, bound.values).rows[0]
    const id = row?.id
    if (typeof id !== 'number' && typeof id !== 'string') throw new Error('INSERT 가 id 를 돌려주지 않았습니다.')
    return Number(id)
  }

  exec(sql: string): void {
    for (const part of splitSql(sql)) {
      if (this.special(part, undefined, 'exec')) continue
      this.query(part)
    }
  }

  /**
   * 호환 함수·백업/발송함 테이블. 스키마 버전에는 넣지 않습니다(업무 백업 대상이 아님).
   * 표식이 지금 정의와 같고 객체가 다 있으면 DDL 을 건너뜁니다. DDL 은 한 트랜잭션에서 실행해
   * 다른 연결이 DROP 과 CREATE 사이(함수가 없는 순간)를 보지 않게 합니다. DDL 을 실행했으면 true
   */
  ensureCompat(): boolean {
    const probe = this.rawQuery(COMPAT_PROBE).rows[0]
    if (probe?.mark === COMPAT_MARK && probe?.complete === true) return false
    this.transaction(() => {
      for (const stmt of COMPAT_SQL) this.rawQuery(stmt)
      this.rawQuery(`COMMENT ON FUNCTION json_valid(text) IS '${COMPAT_MARK}'`)
    })
    return true
  }

  /**
   * 콜드스타트마다 호환 객체·마이그레이션을 준비합니다.
   * 여러 인스턴스가 동시에 떠도 DDL 이 부딪히지 않게 한 트랜잭션 안에서 advisory lock 으로 줄을 세웁니다.
   *  - pg_advisory_xact_lock: COMMIT·ROLLBACK 때 서버가 풀어 줍니다(오류로 빠져나가도 transaction() 이 ROLLBACK).
   *    세션 잠금(pg_advisory_lock)은 PgBouncer 트랜잭션 모드(Neon 풀러 주소)에서 다른 클라이언트의 서버 연결에 남을 수 있어 쓰지 않습니다.
   *  - lock_timeout: 앞선 인스턴스가 잠금을 오래 쥐고 있으면 기다리지 않고 실패합니다(다음 요청에서 다시 부팅).
   *  - idle_in_transaction_session_timeout: 잠금을 쥔 채 연결이 끊긴 세션은 서버가 정리합니다.
   */
  prepareSchema(): void {
    this.transaction(() => {
      this.rawQuery(`SELECT set_config('lock_timeout', '15s', true), set_config('idle_in_transaction_session_timeout', '30s', true)`)
      this.rawQuery(`SELECT pg_advisory_xact_lock(${BOOT_LOCK_KEY})`)
      this.ensureCompat()
      migrate(this)
    })
  }

  prepare(sql: string): Prepared {
    return { run: (...args) => this.run(sql, args) }
  }

  transaction<T>(fn: () => T): T {
    if (this.depth === 0) {
      this.exec('BEGIN')
      this.depth++
      try {
        const result = fn()
        this.exec('COMMIT')
        return result
      } catch (err) {
        try {
          this.rawQuery('ROLLBACK')
        } catch {
          /* 이미 끊긴 연결 */
        }
        throw err
      } finally {
        this.depth--
      }
    }
    const name = `sp_${++this.savepointSeq}`
    this.exec(`SAVEPOINT ${name}`)
    this.depth++
    try {
      const result = fn()
      this.exec(`RELEASE SAVEPOINT ${name}`)
      return result
    } catch (err) {
      try {
        this.rawQuery(`ROLLBACK TO SAVEPOINT ${name}`)
        this.rawQuery(`RELEASE SAVEPOINT ${name}`)
      } catch {
        /* 롤백 실패는 원래 오류를 가리지 않습니다 */
      }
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
    try {
      callWorker('close')
    } catch {
      /* 이미 종료 */
    }
    stopPgWorker()
  }
}

export function openPostgres(url: string): PgDb {
  const trimmed = url.trim()
  if (!/^postgres(ql)?:\/\//i.test(trimmed)) {
    throw new Error('설정 필요: DATABASE_URL 은 postgres:// 또는 postgresql:// 로 시작하는 접속 문자열이어야 합니다. 비밀번호가 들어 있으니 채팅·로그에 붙이지 마세요.')
  }
  const db = new PgDb(trimmed)
  try {
    db.prepareSchema()
    return db
  } catch (err) {
    db.close()
    const message = err instanceof Error ? err.message : String(err)
    throw new Error(`PostgreSQL 에 연결하지 못했습니다. DATABASE_URL(호스트·데이터베이스·계정·비밀번호·SSL)을 확인해 주세요. 접속 문자열은 표시하지 않습니다. (${message.replace(/postgres(?:ql)?:\/\/\S+/gi, 'postgres://***')})`)
  }
}
