/**
 * 실제 PostgreSQL 에서 부팅·연결 신뢰성과 SQL 호환을 확인합니다.
 *  - 동시에 뜬 인스턴스(별도 프로세스)가 호환 DDL·마이그레이션에서 부딪히지 않는다.
 *  - 호환 DDL 은 표식이 같으면 다시 실행하지 않는다.
 *  - 쉬는 동안 서버가 끊은 연결은 다음 쿼리에서 바로 새로 연결한다(멈추지 않음).
 *  - 트랜잭션 중 연결을 잃으면 남은 문장을 새 연결에서 따로 실행하지 않는다.
 *  - 샘플 데이터가 든 DB 에서 운영자·공개 GET 이 500 을 내지 않는다(SQLite 에서만 통과하는 SQL 찾기).
 *
 * TEST_DATABASE_URL(버려도 되는 테스트용 DB)이 있을 때만 돕니다. 운영 DATABASE_URL 은 읽지 않습니다.
 *   docker run -d --name pgtest -e POSTGRES_PASSWORD=pg -p 127.0.0.1:55432:5432 postgres:16
 *   TEST_DATABASE_URL='postgres://postgres:pg@127.0.0.1:55432/postgres?sslmode=disable' npx vitest run tests/api/pg-reliability.test.ts
 * 테스트마다 임시 스키마를 만들어 search_path 로 쓰고, 끝나면 지웁니다. 접속 문자열은 출력하지 않습니다.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import postgres from 'postgres'
import { afterAll, describe, expect, it } from 'vitest'
import { createApp } from '../../server/app'
import { prepareContext } from '../../server/boot'
import { loadConfig } from '../../server/config'
import { COMPAT_MARK, openPostgres } from '../../server/pg-db'

const BASE = process.env.TEST_DATABASE_URL?.trim() || ''
const ROOT = resolve(__dirname, '../..')
const d = BASE ? describe : describe.skip

const admin = BASE ? postgres(BASE, { max: 1, onnotice: () => undefined }) : null
const schemas: string[] = []

async function freshSchema(): Promise<string> {
  const name = `t053_${process.pid}_${schemas.length}_${Math.random().toString(36).slice(2, 8)}`
  await admin!.unsafe(`CREATE SCHEMA ${name}`)
  schemas.push(name)
  return `${BASE}${BASE.includes('?') ? '&' : '?'}search_path=${name}`
}

afterAll(async () => {
  if (!admin) return
  for (const s of schemas) await admin.unsafe(`DROP SCHEMA IF EXISTS ${s} CASCADE`).catch(() => undefined)
  await admin.end({ timeout: 2 })
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 별도 프로세스 n 개가 같은 시각에 openPostgres 를 실행합니다. (서버리스 인스턴스 동시 콜드스타트) */
async function bootConcurrently(url: string, n: number): Promise<Array<{ ok: boolean; error?: string }>> {
  const dir = mkdtempSync(join(tmpdir(), '053meta-pgboot-'))
  const script = join(dir, 'boot.mts')
  writeFileSync(
    script,
    `const { openPostgres } = await import(${JSON.stringify(join(ROOT, 'server/pg-db.ts'))})
const startAt = Number(process.argv[2])
while (Date.now() < startAt) await new Promise((r) => setTimeout(r, 2))
try {
  const db = openPostgres(process.env.PG_BOOT_URL)
  db.close()
  process.stdout.write(JSON.stringify({ ok: true }))
} catch (err) {
  process.stdout.write(JSON.stringify({ ok: false, error: String(err && err.message).slice(-300) }))
}
process.exit(0)
`,
  )
  const startAt = Date.now() + 3000
  const runs = Array.from({ length: n }, () =>
    new Promise<{ ok: boolean; error?: string }>((done) => {
      const child = spawn(process.execPath, ['--import', 'tsx', script, String(startAt)], {
        cwd: ROOT,
        env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', PG_BOOT_URL: url },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let out = ''
      child.stdout.on('data', (b) => (out += b.toString()))
      child.on('close', () => {
        try {
          done(JSON.parse(out))
        } catch {
          done({ ok: false, error: `출력 없음: ${out.slice(0, 200)}` })
        }
      })
    }),
  )
  return Promise.all(runs)
}

d('PostgreSQL 부팅·연결 신뢰성', () => {
  it('동시에 뜬 인스턴스 6개가 빈 스키마에서도, 준비된 스키마에서도 모두 부팅한다', async () => {
    const url = await freshSchema()
    for (const round of ['빈 스키마', '준비된 스키마']) {
      const results = await bootConcurrently(url, 6)
      expect(results.filter((r) => !r.ok), round).toEqual([])
    }
    const schema = new URL(url).searchParams.get('search_path')!
    const mark = await admin!.unsafe(`SELECT obj_description(to_regprocedure('${schema}.json_valid(text)')::oid, 'pg_proc') AS mark`)
    expect(mark[0].mark).toBe(COMPAT_MARK)
    const applied = await admin!.unsafe(`SELECT COUNT(*)::int AS n, COUNT(DISTINCT id)::int AS d FROM ${schema}.schema_migrations`)
    expect(applied[0].n).toBe(applied[0].d)
  }, 120_000)

  it('표식이 같으면 호환 DDL 을 다시 실행하지 않고, 다르면 다시 만든다', async () => {
    const url = await freshSchema()
    const db = openPostgres(url)
    try {
      expect(db.ensureCompat()).toBe(false)
      db.exec(`COMMENT ON FUNCTION json_valid(text) IS 'old'`)
      expect(db.ensureCompat()).toBe(true)
      expect(db.ensureCompat()).toBe(false)
      expect(db.get<{ v: string }>(`SELECT json_extract('{"a":"b"}', '$.a') AS v`)?.v).toBe('b')
    } finally {
      db.close()
    }
  })

  it('쉬는 동안 서버가 끊은 연결은 다음 쿼리에서 바로 새로 연결한다', async () => {
    const url = await freshSchema()
    const db = openPostgres(url)
    try {
      const pid = db.get<{ pid: number }>('SELECT pg_backend_pid() AS pid')!.pid
      await admin!.unsafe(`SELECT pg_terminate_backend(${Number(pid)})`)
      await sleep(300) // 끊김 신호가 워커에 닿을 시간
      const started = Date.now()
      expect(db.get<{ x: number }>('SELECT 1 AS x')?.x).toBe(1)
      expect(Date.now() - started).toBeLessThan(5_000)
      expect(db.get<{ pid: number }>('SELECT pg_backend_pid() AS pid')!.pid).not.toBe(pid)
    } finally {
      db.close()
    }
  })

  it('트랜잭션 중 연결을 잃으면 남은 문장을 새 연결에서 따로 커밋하지 않는다', async () => {
    const url = await freshSchema()
    const db = openPostgres(url)
    try {
      db.exec('CREATE TABLE tx_probe (id INTEGER PRIMARY KEY)')
      const started = Date.now()
      expect(() =>
        db.transaction(() => {
          db.run('INSERT INTO tx_probe (id) VALUES (1)')
          try {
            db.get('SELECT pg_terminate_backend(pg_backend_pid())')
          } catch {
            /* 서비스 코드가 오류를 삼켜도 */
          }
          db.run('INSERT INTO tx_probe (id) VALUES (2)')
        }),
      ).toThrow()
      expect(Date.now() - started).toBeLessThan(5_000)
      expect(db.all('SELECT id FROM tx_probe')).toEqual([])
      db.run('INSERT INTO tx_probe (id) VALUES (3)')
      expect(db.all<{ id: number }>('SELECT id FROM tx_probe').map((r) => r.id)).toEqual([3])
    } finally {
      db.close()
    }
  })
})

d('PostgreSQL 위 운영자·공개 GET (샘플 데이터)', () => {
  it('500 없이 응답하고, 대시보드는 모든 할 일 분기를 계산한다', async () => {
    const url = await freshSchema()
    const env = {
      DATABASE_URL: url,
      ADMIN_PASSWORD: 'pg-test-admin-pass',
      SESSION_SECRET: 'pg-test-session-secret-0123456789',
      SEED_SAMPLE_DATA: 'true',
      DATA_DIR: mkdtempSync(join(tmpdir(), '053meta-pgdata-')),
    } as NodeJS.ProcessEnv
    const ctx = await prepareContext(loadConfig(env))
    try {
      const app = createApp(ctx)
      const db = ctx.db
      // 대시보드 '오늘 처리할 일' 의 모든 분기(실패 메일 영구·일시, 콘텐츠확인, 자동화 실패, 검토중 요청)를 타게 합니다.
      const drafts = db.all<{ id: number }>('SELECT id FROM email_drafts ORDER BY id LIMIT 2')
      db.run(`UPDATE email_drafts SET status = 'failed', error_permanent = 1, last_error = 'x' WHERE id = ?`, [drafts[0].id])
      db.run(`UPDATE email_drafts SET status = 'failed', error_permanent = 0, last_error = 'y' WHERE id = ?`, [drafts[1].id])
      const part = db.get<{ id: number }>(
        `SELECT p.id FROM participations p JOIN campaigns c ON c.id = p.campaign_id WHERE c.status IN ('recruiting','in_progress') ORDER BY p.id LIMIT 1`,
      )!
      db.run(`UPDATE participations SET stage = 'content_review' WHERE id = ?`, [part.id])
      const job = db.get<{ id: number }>('SELECT id FROM automation_jobs ORDER BY id LIMIT 1')!
      db.run(`UPDATE automation_jobs SET status = 'failed', last_error = '데모 장애 주입' WHERE id = ?`, [job.id])

      const login = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: env.ADMIN_PASSWORD }),
      })
      expect(login.status).toBe(200)
      const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
      const one = (sql: string) => String(db.get<{ v: number | string }>(sql)?.v ?? 0)
      const campaignId = one('SELECT id AS v FROM campaigns ORDER BY id LIMIT 1')
      const ids = {
        campaign: campaignId,
        request: one('SELECT id AS v FROM campaign_requests ORDER BY id LIMIT 1'),
        influencer: one('SELECT id AS v FROM influencers ORDER BY id LIMIT 1'),
        email: one('SELECT id AS v FROM email_drafts ORDER BY id LIMIT 1'),
        job: one('SELECT id AS v FROM automation_jobs ORDER BY id LIMIT 1'),
        upload: one('SELECT id AS v FROM performance_uploads ORDER BY id LIMIT 1'),
        track: one('SELECT tracking_token AS v FROM campaign_requests ORDER BY id LIMIT 1'),
        ship: one('SELECT access_token AS v FROM shipments ORDER BY id LIMIT 1'),
      }
      const adminPaths = [
        '/api/auth/session',
        '/api/admin/dashboard',
        '/api/admin/settings',
        '/api/admin/nav-counts',
        '/api/admin/activity',
        `/api/admin/activity?entity_type=campaign&entity_id=${ids.campaign}&limit=50`,
        '/api/admin/requests',
        '/api/admin/requests?status=all&q=a',
        `/api/admin/requests/${ids.request}`,
        '/api/admin/influencers',
        '/api/admin/influencers/summary',
        `/api/admin/influencers/${ids.influencer}`,
        '/api/admin/influencers?q=a&platform=instagram&tier=micro&min_followers=1&max_followers=999999&min_er=1&sort=er_desc',
        '/api/admin/campaigns',
        '/api/admin/campaigns?status=recruiting&q=a',
        `/api/admin/campaigns/${ids.campaign}`,
        `/api/admin/campaigns/${ids.campaign}/participants.csv`,
        `/api/admin/campaigns/${ids.campaign}/fulfillment`,
        '/api/admin/automation/jobs',
        `/api/admin/automation/jobs?status=failed&campaign_id=${ids.campaign}&limit=10`,
        `/api/admin/automation/jobs/${ids.job}`,
        '/api/admin/emails',
        `/api/admin/emails?status=failed&q=a&campaign_id=${ids.campaign}&limit=10`,
        `/api/admin/emails/${ids.email}`,
        '/api/admin/performance/template.csv',
        '/api/admin/performance/uploads',
        `/api/admin/performance/uploads/${ids.upload}`,
        '/api/admin/backups',
        '/api/admin/advertisers',
        '/api/admin/admins',
      ]
      const publicPaths = [
        '/api/health',
        '/api/meta',
        '/api/public/campaigns',
        `/api/public/requests/${ids.track}`,
        `/api/public/ship/${ids.ship}`,
      ]
      const failures: string[] = []
      for (const [path, headers] of [
        ...adminPaths.map((p) => [p, { cookie }] as const),
        ...publicPaths.map((p) => [p, {}] as const),
      ]) {
        const res = await app.request(path, { headers })
        const text = await res.text()
        if (res.status >= 500 || res.status === 401) failures.push(`${res.status} ${path} ${text.slice(0, 120)}`)
      }
      expect(failures).toEqual([])

      const dash = await (await app.request('/api/admin/dashboard', { headers: { cookie } })).json()
      const keys = (dash.todo as Array<{ key: string; detail: string | null }>).map((t) => t.key)
      expect(keys).toEqual(expect.arrayContaining(['jobs_failed', 'emails_failed', 'participants_content_review']))
      const counts = db.get<{ p: number; t: number }>(
        `SELECT COUNT(CASE WHEN error_permanent = 1 THEN 1 END) AS p, COUNT(CASE WHEN error_permanent = 0 THEN 1 END) AS t
           FROM email_drafts WHERE status = 'failed'`,
      )!
      const failed = dash.todo.find((t: { key: string }) => t.key === 'emails_failed')
      expect(failed.detail).toContain(`수신 거부 ${counts.p}건`)
      expect(failed.detail).toContain(`일시 실패 ${counts.t}건`)
    } finally {
      ctx.db.close()
    }
  }, 120_000)
})
