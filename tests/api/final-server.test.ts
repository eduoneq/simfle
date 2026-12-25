/**
 * 최종 서버 통합 회귀 — 보안 점검(S1~S5)·데이터 무결성(R1~R9)·문구·검증(C1~C7)
 *  S1 바인드 주소·운영 모드 비밀번호 필수 · S2 다른 사이트 요청 차단·JSON 형식 · S3 로그아웃·비밀번호 변경 시 세션 무효
 *  S4 꾸민 X-Forwarded-For 무시(TRUST_PROXY 일 때만) · 전체 로그인 실패 한도 · S5 본문 크기 제한
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createContext } from '../../server/app'
import { loadConfig, startupCheck, testConfig } from '../../server/config'
import type { AutomationOutcome, MailResult } from '../../server/context'
import { openDatabase } from '../../server/db'
import { errorReason } from '../../server/errors'
import { DATA_TABLES, LATEST_SCHEMA_VERSION, MIGRATIONS, canRestoreBackupFrom } from '../../server/migrations'
import { seedOnStartup } from '../../server/seed'
import { readSeedState, writeSeedState } from '../../server/services/app-meta'
import { tablesChecksum } from '../../server/services/backup'
import { SESSION_HOURS } from '../../server/services/dashboard'
import { SESSION_TTL_HOURS } from '../../server/auth'
import { emailDraftCreateSchema, requestCreateSchema, toNumberish } from '../../shared/schemas'
import { josa } from '../../shared/text'
import { createTestEnv, insertInfluencer, sampleRequest, type TestEnv } from '../helpers'

const tsx = resolve('node_modules/.bin/tsx')

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix))
}

/** 요청 1건 접수 → 승인 → 캠페인 id */
async function approvedCampaign(env: TestEnv, overrides: Record<string, unknown> = {}): Promise<number> {
  const sub = await env.call('POST', '/api/public/requests', { ...sampleRequest, ...overrides })
  expect(sub.status).toBe(201)
  const list = await env.call('GET', '/api/admin/requests?status=reviewing')
  const id = list.body.items.at(-1).id
  const ap = await env.call('POST', `/api/admin/requests/${id}/approve`, {})
  expect(ap.status).toBe(200)
  return ap.body.campaign_id
}

async function customDraft(env: TestEnv, overrides: Record<string, unknown> = {}) {
  const res = await env.call('POST', '/api/admin/emails', { to_email: 'reader@example.com', subject: '안내드립니다', body: '본문입니다.', ...overrides })
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  return res.body as { id: number; updated_at: string; status: string }
}

/* ── S1 바인드 주소 · 운영 모드 ─────────────────────────── */

describe('S1 — 비밀번호 없는 콘솔은 이 컴퓨터에서만, 운영 모드는 ADMIN_PASSWORD 필수', () => {
  it('HOST 기본값: 비밀번호가 없으면 127.0.0.1, 있으면 0.0.0.0, HOST 를 주면 그대로', () => {
    expect(loadConfig({}).host).toBe('127.0.0.1')
    expect(loadConfig({ ADMIN_PASSWORD: 'secret' }).host).toBe('0.0.0.0')
    expect(loadConfig({ HOST: '0.0.0.0' }).host).toBe('0.0.0.0')
    expect(loadConfig({ HOST: '192.168.0.10', ADMIN_PASSWORD: 'secret' }).host).toBe('192.168.0.10')
    expect(loadConfig({ HOST: '  ' }).host).toBe('127.0.0.1')
  })

  it('SEED_SAMPLE_DATA·DEMO_LOGIN_HINT 기본값: 로컬 개발만 켜고, Vercel·production 은 끔(명시하면 그 값)', () => {
    expect(loadConfig({}).seedSampleData).toBe(true)
    expect(loadConfig({ VERCEL: '1' }).seedSampleData).toBe(false)
    expect(loadConfig({ NODE_ENV: 'production', ADMIN_PASSWORD: 'secret' }).seedSampleData).toBe(false)
    expect(loadConfig({ VERCEL: '1', SEED_SAMPLE_DATA: 'true' }).seedSampleData).toBe(true)
    expect(loadConfig({ SEED_SAMPLE_DATA: 'false' }).seedSampleData).toBe(false)
    expect(loadConfig({ VERCEL: '1', SEED_SAMPLE_DATA: '' }).seedSampleData).toBe(false)
    expect(loadConfig({}).demoLoginHint).toBe(true)
    expect(loadConfig({ VERCEL: '1' }).demoLoginHint).toBe(false)
  })

  it('비밀번호가 없으면 MAIL_MODE=smtp 여도 데모 발송 (요청한 방식은 requestedMode 에 남음)', () => {
    const noAuth = loadConfig({ MAIL_MODE: 'smtp', SMTP_HOST: 'smtp.example.com' })
    expect(noAuth.mail).toMatchObject({ mode: 'demo', requestedMode: 'smtp' })
    const withAuth = loadConfig({ MAIL_MODE: 'smtp', SMTP_HOST: 'smtp.example.com', ADMIN_PASSWORD: 'secret' })
    expect(withAuth.mail).toMatchObject({ mode: 'smtp', requestedMode: 'smtp' })
    const noHost = loadConfig({ MAIL_MODE: 'SMTP', ADMIN_PASSWORD: 'secret' })
    expect(noHost.mail).toMatchObject({ mode: 'demo', requestedMode: 'smtp' })
    expect(loadConfig({}).mail.requestedMode).toBe('demo')
  })

  it('TRUST_PROXY 는 기본 false', () => {
    expect(loadConfig({}).trustProxy).toBe(false)
    expect(loadConfig({ TRUST_PROXY: 'true' }).trustProxy).toBe(true)
    expect(loadConfig({ TRUST_PROXY: 'false' }).trustProxy).toBe(false)
  })

  it('startupCheck: NODE_ENV=production 인데 ADMIN_PASSWORD 가 없으면 시작하지 않는다(ALLOW_DEMO_AUTH=true 만 예외)', () => {
    const prod = startupCheck(loadConfig({ NODE_ENV: 'production' }))
    expect(prod.error).toContain('운영 모드에서는 ADMIN_PASSWORD 가 필요합니다')
    expect(startupCheck(loadConfig({ NODE_ENV: 'production', ADMIN_PASSWORD: 'secret' })).error).toBeNull()
    const allowed = startupCheck(loadConfig({ NODE_ENV: 'production', ALLOW_DEMO_AUTH: 'true' }))
    expect(allowed.error).toBeNull()
    expect(allowed.warnings.join(' ')).toContain('ALLOW_DEMO_AUTH=true')
    expect(startupCheck(loadConfig({})).error).toBeNull()
    // 비밀번호 없이 모든 주소에 열면 경고
    expect(startupCheck(loadConfig({ HOST: '0.0.0.0' })).warnings.join(' ')).toContain('인증 없이')
    expect(startupCheck(loadConfig({ MAIL_MODE: 'smtp', ADMIN_PASSWORD: 'x' })).warnings.join(' ')).toContain('SMTP_HOST 가 없어')
  })

  it('서버 진입점: 운영 모드 + 비밀번호 없음 → 한국어 안내와 함께 종료 코드 1 (포트를 열지 않음)', { timeout: 60_000 }, () => {
    const data = tempDir('053meta-prod-')
    const r = spawnSync(tsx, [resolve('server/index.ts')], {
      cwd: data,
      encoding: 'utf8',
      timeout: 45_000,
      env: { ...process.env, NODE_ENV: 'production', ADMIN_PASSWORD: '', ALLOW_DEMO_AUTH: '', DATA_DIR: data, DATABASE_PATH: join(data, 'app.db'), PORT: '9' },
    })
    expect(r.status, `${r.stdout}${r.stderr}`).toBe(1)
    expect(r.stderr).toContain('운영 모드에서는 ADMIN_PASSWORD 가 필요합니다')
    expect(existsSync(join(data, 'app.db'))).toBe(false) // DB 도 만들지 않음
  })
})

/* ── S2 다른 사이트 요청 차단 · JSON 형식 ───────────────── */

describe('S2 — 같은 출처만 상태를 바꿀 수 있고, JSON 라우트는 application/json 만 받는다', () => {
  it('Sec-Fetch-Site 가 cross-site·same-site 면 403, same-origin·none 이면 통과, GET 은 막지 않는다', async () => {
    const env = createTestEnv()
    for (const site of ['cross-site', 'same-site']) {
      const res = await env.call('POST', '/api/public/requests', sampleRequest, { 'sec-fetch-site': site })
      expect(res.status, site).toBe(403)
      expect(res.body.error.code).toBe('CROSS_SITE_BLOCKED')
      expect(res.body.error.message).toContain('다른 사이트에서 보낸 요청')
    }
    expect((await env.call('POST', '/api/public/requests', sampleRequest, { 'sec-fetch-site': 'same-origin' })).status).toBe(201)
    expect((await env.call('POST', '/api/public/requests', sampleRequest, { 'sec-fetch-site': 'none' })).status).toBe(201)
    expect((await env.call('GET', '/api/admin/requests', undefined, { 'sec-fetch-site': 'cross-site' })).status).toBe(200)
    expect((await env.call('GET', '/api/admin/requests')).body.total).toBe(2)
  })

  it('Origin 의 host 가 Host 와 다르면 403 (null 출처 포함), 같으면 통과 — 두 머리글이 없으면(curl·CLI) 통과', async () => {
    const env = createTestEnv()
    const draft = { to_email: 'reader@example.com', subject: '안내', body: '본문' }
    const evil = await env.call('POST', '/api/admin/emails', draft, { origin: 'https://evil.example', host: 'console.example' })
    expect(evil.status).toBe(403)
    expect(evil.body.error.code).toBe('CROSS_SITE_BLOCKED')
    expect((await env.call('POST', '/api/admin/emails', draft, { origin: 'null', host: 'console.example' })).status).toBe(403)
    expect((await env.call('POST', '/api/admin/emails', draft, { origin: 'http://console.example:8080', host: 'console.example' })).status).toBe(403)
    const same = await env.call('POST', '/api/admin/emails', draft, { origin: 'http://console.example', host: 'console.example', 'sec-fetch-site': 'same-origin' })
    expect(same.status).toBe(201)
    // Vite 개발 서버(changeOrigin:false)처럼 포트까지 같은 경우
    expect((await env.call('POST', '/api/admin/emails', draft, { origin: 'http://127.0.0.1:5296', host: '127.0.0.1:5296' })).status).toBe(201)
    expect((await env.call('POST', '/api/admin/emails', draft)).status).toBe(201)
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM email_drafts')?.n).toBe(3)
  })

  it('PUBLIC_BASE_URL 의 출처는 같은 출처로 보고, X-Forwarded-Host 는 TRUST_PROXY 일 때만 믿는다', async () => {
    const env = createTestEnv({ publicBaseUrl: 'https://console.053meta.example' })
    const body = { to_email: 'reader@example.com', subject: '안내', body: '본문' }
    // 프록시가 Host 를 127.0.0.1:8787 로 바꿔 넘긴 경우
    expect((await env.call('POST', '/api/admin/emails', body, { origin: 'https://console.053meta.example', host: '127.0.0.1:8787' })).status).toBe(201)
    const fwd = { origin: 'https://other.example', host: '127.0.0.1:8787', 'x-forwarded-host': 'other.example' }
    expect((await env.call('POST', '/api/admin/emails', body, fwd)).status).toBe(403)
    const trusted = createTestEnv({ trustProxy: true })
    expect((await trusted.call('POST', '/api/admin/emails', body, fwd)).status).toBe(201)
  })

  it('다른 사이트에서 보낸 multipart 복원·CSV 업로드도 403 (파일을 읽기 전에)', async () => {
    const env = createTestEnv()
    const fd = new FormData()
    fd.append('file', new File(['{}'], 'x.json', { type: 'application/json' }))
    fd.append('confirm', '복원')
    const restore = await env.call('POST', '/api/admin/backups/restore', fd, { origin: 'https://evil.example', host: '127.0.0.1:8787' })
    expect(restore.status).toBe(403)
    const csv = new FormData()
    csv.append('file', new File(['캠페인 이름,노출\nA,1\n'], 'a.csv', { type: 'text/csv' }))
    const up = await env.call('POST', '/api/admin/performance/uploads', csv, { 'sec-fetch-site': 'cross-site' })
    expect(up.status).toBe(403)
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM performance_uploads')?.n).toBe(0)
  })

  it('본문이 있는데 Content-Type 이 JSON 이 아니면 415 (text/plain·form), 빈 본문·JSON(charset 포함)은 그대로', async () => {
    const env = createTestEnv()
    const post = (path: string, body: string, contentType?: string) =>
      env.app.request(path, { method: 'POST', headers: contentType ? { 'content-type': contentType } : {}, body })
    const json = JSON.stringify(sampleRequest)
    for (const [path, body] of [
      ['/api/public/requests', json],
      ['/api/admin/emails', JSON.stringify({ to_email: 'a@example.com', subject: 's', body: 'b' })],
      ['/api/admin/backups/restore', JSON.stringify({ name: 'x.json', confirm: '복원' })],
      ['/api/auth/login', JSON.stringify({ password: 'x' })],
    ] as const) {
      for (const ct of ['text/plain', 'application/x-www-form-urlencoded', undefined]) {
        const res = await post(path, body, ct)
        expect(res.status, `${path} ${ct}`).toBe(415)
        const err = ((await res.json()) as { error: { code: string; message: string } }).error
        expect(err.code).toBe('UNSUPPORTED_MEDIA_TYPE')
        expect(err.message).toContain('application/json')
      }
    }
    expect((await post('/api/public/requests', json, 'application/json; charset=utf-8')).status).toBe(201)
    // 본문 없는 POST(승인 취소·리허설 등)는 형식을 묻지 않습니다.
    const d = await customDraft(env)
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    expect((await env.app.request(`/api/admin/emails/${d.id}/revoke`, { method: 'POST' })).status).toBe(200)
    // 메일 만들기에서 JSON 이 아닌 본문은 400 INVALID_JSON
    const broken = await post('/api/admin/emails', '{oops', 'application/json')
    expect(broken.status).toBe(400)
    expect(((await broken.json()) as { error: { code: string } }).error.code).toBe('INVALID_JSON')
  })
})

/* ── S3 세션 ────────────────────────────────────────────── */

describe('S3 — 로그아웃·비밀번호 변경 후에는 같은 쿠키로 다시 들어올 수 없다', () => {
  async function login(env: TestEnv, password: string, headers: Record<string, string> = {}) {
    const res = await env.call('POST', '/api/auth/login', { password }, headers)
    return { res, cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] }
  }

  it('로그아웃하면 그 세션 id 가 폐기되어, 복사해 둔 쿠키로도 401', async () => {
    const env = createTestEnv({ adminPassword: 'secret-pass' })
    const { res, cookie } = await login(env, 'secret-pass')
    expect(res.status).toBe(200)
    expect(cookie).toMatch(/^meta053_session=admin\.\d+\.\d+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
    expect((await env.call('GET', '/api/admin/requests', undefined, { cookie })).status).toBe(200)
    const out = await env.call('POST', '/api/auth/logout', undefined, { cookie })
    expect(out.status).toBe(200)
    expect(out.headers.get('set-cookie')).toMatch(/meta053_session=;.*Max-Age=0/)
    const again = await env.call('GET', '/api/admin/requests', undefined, { cookie })
    expect(again.status).toBe(401)
    expect(again.body.error.code).toBe('UNAUTHORIZED')
    expect((await env.call('GET', '/api/auth/session', undefined, { cookie })).body).toEqual({ authenticated: false, demo_auth: false })
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM revoked_sessions')?.n).toBe(1)
    // 새로 로그인하면 새 세션은 된다
    const { cookie: fresh } = await login(env, 'secret-pass')
    expect(fresh).not.toBe(cookie)
    expect((await env.call('GET', '/api/admin/requests', undefined, { cookie: fresh })).status).toBe(200)
  })

  it('ADMIN_PASSWORD 를 바꾸면(재시작) 이전 비밀번호로 발급한 모든 세션이 무효', async () => {
    const env = createTestEnv({ adminPassword: 'old-pass' })
    const { cookie } = await login(env, 'old-pass')
    expect((await env.call('GET', '/api/admin/requests', undefined, { cookie })).status).toBe(200)
    env.ctx.config = { ...env.ctx.config, adminPassword: 'new-pass' }
    expect((await env.call('GET', '/api/admin/requests', undefined, { cookie })).status).toBe(401)
    expect((await login(env, 'old-pass')).res.status).toBe(401)
    const { cookie: next } = await login(env, 'new-pass')
    expect((await env.call('GET', '/api/admin/requests', undefined, { cookie: next })).status).toBe(200)
  })

  it('만료·변조·예전 형식(admin.<만료>.<서명>) 쿠키는 401', async () => {
    const env = createTestEnv({ adminPassword: 'secret-pass' })
    const { cookie } = await login(env, 'secret-pass')
    const value = cookie.split('=')[1]
    const parts = value.split('.')
    const tampered = `meta053_session=${[parts[0], parts[1], String(Number(parts[2]) + 1000), parts[3], parts[4]].join('.')}`
    expect((await env.call('GET', '/api/admin/requests', undefined, { cookie: tampered })).status).toBe(401)
    const otherSid = `meta053_session=${[parts[0], parts[1], parts[2], 'A'.repeat(24), parts[4]].join('.')}`
    expect((await env.call('GET', '/api/admin/requests', undefined, { cookie: otherSid })).status).toBe(401)
    expect((await env.call('GET', '/api/admin/requests', undefined, { cookie: `meta053_session=admin.${Date.now() + 1e7}.abc` })).status).toBe(401)
    env.clock.advance((SESSION_TTL_HOURS * 60 + 1) * 60 * 1000)
    expect((await env.call('GET', '/api/admin/requests', undefined, { cookie })).status).toBe(401)
  })

  it('HTTPS(프록시의 X-Forwarded-Proto: https)에서는 __Host- 접두사 Secure 쿠키를 쓰고, 그 쿠키로 들어올 수 있다', async () => {
    const env = createTestEnv({ adminPassword: 'secret-pass' })
    const { res, cookie } = await login(env, 'secret-pass', { 'x-forwarded-proto': 'https' })
    expect(res.status).toBe(200)
    const header = res.headers.get('set-cookie') ?? ''
    expect(header).toMatch(/^__Host-meta053_session=/)
    expect(header).toContain('Secure')
    expect(header).toContain('HttpOnly')
    expect(header).toContain('Path=/')
    expect(header).not.toContain('Domain')
    expect((await env.call('GET', '/api/admin/requests', undefined, { cookie })).status).toBe(200)
    const out = await env.call('POST', '/api/auth/logout', undefined, { cookie, 'x-forwarded-proto': 'https' })
    expect(out.headers.get('set-cookie')).toContain('__Host-meta053_session=;')
    expect((await env.call('GET', '/api/admin/requests', undefined, { cookie })).status).toBe(401)
  })

  it('만료가 지난 폐기 기록은 로그아웃 때 정리되고, 세션 유지 시간은 auth.ts 의 값 하나를 쓴다', async () => {
    const env = createTestEnv({ adminPassword: 'secret-pass' })
    env.ctx.db.run(`INSERT INTO revoked_sessions (sid, expires_at, revoked_at) VALUES ('old-sid-aaaaaaaaaaaaaa', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`)
    const { cookie } = await login(env, 'secret-pass')
    await env.call('POST', '/api/auth/logout', undefined, { cookie })
    expect(env.ctx.db.all<{ sid: string }>('SELECT sid FROM revoked_sessions').map((r) => r.sid)).not.toContain('old-sid-aaaaaaaaaaaaaa')
    expect(SESSION_HOURS).toBe(SESSION_TTL_HOURS)
    expect((await env.call('GET', '/api/admin/settings', undefined, { cookie: (await login(env, 'secret-pass')).cookie })).body.auth.session_hours).toBe(SESSION_TTL_HOURS)
  })
})

/* ── S4 요청 제한 · 로그인 실패 한도 ───────────────────── */

describe('S4 — 꾸민 X-Forwarded-For 로 요청 제한을 피할 수 없다 (TRUST_PROXY 일 때만 믿음)', () => {
  const fromLoopback = { incoming: { socket: { remoteAddress: '127.0.0.1' } } }
  const submit = (env: TestEnv, xff: string) =>
    env.app.request(
      '/api/public/requests',
      { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': xff }, body: JSON.stringify({}) },
      fromLoopback,
    )

  it('기본: 같은 기기(루프백)에서 머리글만 바꿔 보내도 소켓 주소로 묶여 21번째부터 429', async () => {
    const env = createTestEnv()
    const statuses: number[] = []
    for (let i = 0; i < 22; i++) statuses.push((await submit(env, `198.51.100.${i}`)).status)
    expect(statuses.slice(0, 20).every((s) => s === 422)).toBe(true)
    expect(statuses.slice(20)).toEqual([429, 429])
  })

  it('TRUST_PROXY=true: 프록시가 덧붙인 맨 끝 값으로 나눠 셉니다 (앞쪽 값을 바꿔도 같은 주소면 묶임)', async () => {
    const env = createTestEnv({ trustProxy: true })
    const distinct: number[] = []
    for (let i = 0; i < 22; i++) distinct.push((await submit(env, `198.51.100.${i}`)).status)
    expect(distinct.every((s) => s === 422)).toBe(true)
    const spoofedPrefix: number[] = []
    for (let i = 0; i < 22; i++) spoofedPrefix.push((await submit(env, `6.6.6.${i}, 203.0.113.50`)).status)
    expect(spoofedPrefix.slice(20)).toEqual([429, 429])
  })

  it('전체 로그인 실패 한도: 여러 주소로 나눠 30번 틀리면 10분 동안 맞는 비밀번호도 확인하지 않고 429', async () => {
    const env = createTestEnv({ adminPassword: 'right-pass', trustProxy: true })
    for (let i = 0; i < 30; i++) {
      const res = await env.call('POST', '/api/auth/login', { password: `wrong-${i}` }, { 'x-forwarded-for': `203.0.113.${i}` })
      expect(res.status, String(i)).toBe(401)
    }
    const locked = await env.call('POST', '/api/auth/login', { password: 'right-pass' }, { 'x-forwarded-for': '198.51.100.200' })
    expect(locked.status).toBe(429)
    expect(locked.body.error.code).toBe('LOGIN_LOCKED')
    expect(locked.body.error.message).toContain('로그인 실패가 너무 많아')
    expect(locked.headers.get('set-cookie')).toBeNull()
    env.clock.advance(10 * 60 * 1000 + 1000)
    const ok = await env.call('POST', '/api/auth/login', { password: 'right-pass' }, { 'x-forwarded-for': '198.51.100.201' })
    expect(ok.status).toBe(200)
  })
})

/* ── S5 본문 크기 제한 ──────────────────────────────────── */

describe('S5 — 본문 크기 제한 (JSON 256KB · 로그인 8KB), 파일 업로드 라우트는 각자의 제한', () => {
  const streamOf = (text: string) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        const bytes = new TextEncoder().encode(text)
        for (let i = 0; i < bytes.length; i += 16 * 1024) controller.enqueue(bytes.subarray(i, i + 16 * 1024))
        controller.close()
      },
    })

  it('로그인 본문이 8KB 를 넘으면 비밀번호를 확인하기 전에 413', async () => {
    const env = createTestEnv({ adminPassword: 'secret' })
    const res = await env.call('POST', '/api/auth/login', { password: 'x'.repeat(9 * 1024) })
    expect(res.status).toBe(413)
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE')
    expect(res.body.error.message).toContain('너무 커요')
    // 길이를 밝히지 않은(chunked) 본문도 같은 제한
    const chunked = await env.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: streamOf(JSON.stringify({ password: 'y'.repeat(20 * 1024) })),
      duplex: 'half',
    } as RequestInit)
    expect(chunked.status).toBe(413)
    expect(env.ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM activity_log WHERE action = 'auth.failed'`)?.n).toBe(0)
  })

  it('JSON API 본문은 256KB 까지 — 넘으면 413 (공개 요청 폼은 자체 64KB 제한 문구)', async () => {
    const env = createTestEnv()
    const big = await env.call('POST', '/api/admin/emails', { to_email: 'a@example.com', subject: '큰 본문', body: '가'.repeat(100_000) })
    expect(big.status).toBe(413)
    expect(big.body.error).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' })
    const chunked = await env.app.request('/api/admin/emails', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: streamOf(JSON.stringify({ to_email: 'a@example.com', subject: 's', body: 'b'.repeat(300 * 1024) })),
      duplex: 'half',
    } as RequestInit)
    expect(chunked.status).toBe(413)
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM email_drafts')?.n).toBe(0)
    const form = await env.call('POST', '/api/public/requests', { ...sampleRequest, message: '가'.repeat(30_000) })
    expect(form.status).toBe(413)
    expect(form.body.error.message).toContain('요청 내용이 너무 길어요')
  })

  it('백업 미리 보기·복원, 성과 CSV 업로드는 256KB 보다 큰 파일도 받는다(각자의 제한)', async () => {
    const env = createTestEnv()
    const rows = Array.from({ length: 9_000 }, (_, i) => `시딩 캠페인 성과 행 번호 ${i},${i + 1}`).join('\n')
    const csv = new FormData()
    csv.append('file', new File([`캠페인 이름,노출\n${rows}\n`], 'big.csv', { type: 'text/csv' }))
    const up = await env.call('POST', '/api/admin/performance/uploads', csv)
    expect(up.status, JSON.stringify(up.body).slice(0, 200)).toBe(201)
    const backup = await env.call('POST', '/api/admin/backups', {})
    expect(backup.status).toBe(201)
    const file = readFileSync(join(env.ctx.config.backupDir, backup.body.name))
    expect(file.byteLength).toBeGreaterThan(256 * 1024)
    const fd = new FormData()
    fd.append('file', new File([file], backup.body.name, { type: 'application/json' }))
    const pv = await env.call('POST', '/api/admin/backups/preview', fd)
    expect(pv.status).toBe(200)
    expect(pv.body.ok).toBe(true)
  })
})

/* ── R1 메일 발송 결과 기록 ─────────────────────────────── */

describe('R1 — 발송 결과는 초안이 여전히 발송중일 때만 반영하고, 아니면 기록만 남기고 409', () => {
  it('발송하는 사이 상태가 바뀌면 상태를 덮어쓰지 않고 발송 기록·활동 기록을 남긴 뒤 409 SEND_STATE_CHANGED', async () => {
    const env = createTestEnv()
    const d = await customDraft(env)
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    env.ctx.mailer = {
      mode: 'demo',
      async send(): Promise<MailResult> {
        // 예: 그사이 복원·서버 재시작 정리로 '실패'가 됨
        env.ctx.db.run(`UPDATE email_drafts SET status = 'failed', last_error = '다른 곳에서 바뀜' WHERE id = ?`, [d.id])
        return { ok: true, mode: 'demo', messageId: 'raced-1' }
      },
    }
    const res = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('SEND_STATE_CHANGED')
    expect(res.body.error.message).toContain('결과를 기록하는 사이')
    expect(res.body.error.details).toMatchObject({ result: 'success', mode: 'demo', current_status: 'failed' })
    const detail = (await env.call('GET', `/api/admin/emails/${d.id}`)).body
    expect(detail.draft).toMatchObject({ status: 'failed', last_error: '다른 곳에서 바뀜' })
    expect(detail.logs).toHaveLength(1)
    expect(detail.logs[0]).toMatchObject({ result: 'success', message_id: 'raced-1' })
    expect(detail.activity[0]).toMatchObject({ action: 'email.sent', meta: { mode: 'demo', status_applied: false, current_status: 'failed' } })
    expect(detail.activity[0].message).toContain('상태는 바꾸지 않았어요')
  })

  it('발송하는 사이 초안이 없어지면 발송 기록은 남길 곳이 없으므로 활동 기록만 남기고 409', async () => {
    const env = createTestEnv()
    const d = await customDraft(env)
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    env.ctx.mailer = {
      mode: 'demo',
      async send(): Promise<MailResult> {
        env.ctx.db.run('DELETE FROM email_drafts WHERE id = ?', [d.id])
        return { ok: false, mode: 'demo', permanent: false, error: '일시 실패' }
      },
    }
    const res = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(res.status).toBe(409)
    expect(res.body.error.details).toMatchObject({ result: 'failure', current_status: null })
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM email_send_log')?.n).toBe(0)
    const log = env.ctx.db.get<{ message: string }>(`SELECT message FROM activity_log WHERE entity_type = 'email_draft' AND entity_id = ? ORDER BY id DESC LIMIT 1`, [d.id])
    expect(log?.message).toContain('초안이 없어짐')
  })
})

/* ── R2 자동화 결과 기록 ────────────────────────────────── */

describe('R2 — 자동화 결과는 작업이 여전히 실행중일 때만 기록하고, 아니면 409', () => {
  it('실행하는 사이 작업 상태가 바뀌면 실행 기록·상태를 덮어쓰지 않고 409 JOB_STATE_CHANGED', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const form = (await env.call('GET', `/api/admin/automation/jobs?campaign_id=${cid}&type=form`)).body.items[0]
    expect(form.status).toBe('failed')
    const runsBefore = env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM automation_runs WHERE job_id = ?', [form.id])!.n
    env.ctx.automation = {
      mode: 'demo',
      async run(): Promise<AutomationOutcome> {
        env.ctx.db.run(`UPDATE automation_jobs SET status = 'failed', attempts = attempts + 5, last_error = '다른 곳에서 바뀜' WHERE id = ?`, [form.id])
        return { ok: true, outputUrl: 'demo://raced' }
      },
    }
    const res = await env.call('POST', `/api/admin/automation/jobs/${form.id}/retry`, {})
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('JOB_STATE_CHANGED')
    expect(res.body.error.message).toContain('이번 결과(성공)는 기록하지 않았어요')
    const job = (await env.call('GET', `/api/admin/automation/jobs/${form.id}`)).body
    expect(job.job).toMatchObject({ status: 'failed', last_error: '다른 곳에서 바뀜', output_url: null })
    expect(job.runs).toHaveLength(runsBefore)
    const act = env.ctx.db.get<{ action: string; message: string }>(`SELECT action, message FROM activity_log WHERE entity_type = 'automation_job' AND entity_id = ? ORDER BY id DESC LIMIT 1`, [form.id])
    expect(act?.action).toBe('job.result_unapplied')
  })

  it('어댑터 예외의 원문(영어·내부 경로)은 화면 사유에 넣지 않는다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const form = (await env.call('GET', `/api/admin/automation/jobs?campaign_id=${cid}&type=form`)).body.items[0]
    env.ctx.automation = {
      mode: 'demo',
      async run(): Promise<AutomationOutcome> {
        throw Object.assign(new Error("EACCES: permission denied, open '/srv/053meta/secret/token.json'"), { code: 'EACCES' })
      },
    }
    const res = await env.call('POST', `/api/admin/automation/jobs/${form.id}/retry`, {})
    expect(res.status).toBe(200)
    expect(res.body.job.last_error).toContain('권한이 없어 파일·폴더에 접근할 수 없어요 (EACCES)')
    expect(res.body.job.last_error).not.toContain('/srv/053meta')
  })
})

/* ── R3 제안 메일 중복 · 완료 캠페인 ───────────────────── */

describe('R3 — 같은 캠페인·같은 인플루언서의 제안 초안은 하나만, 완료된 캠페인으로는 만들지 않는다', () => {
  it('검토 대기·승인된 제안 초안이 있으면 409 OFFER_DRAFT_EXISTS(details.draft_id), 발송한 뒤에는 다시 만들 수 있다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const inf = insertInfluencer(env.ctx, { handle: '@offer.once', email: 'offer.once@example.com' })
    const make = () => env.call('POST', '/api/admin/emails', { template: 'influencer_offer', campaign_id: cid, influencer_id: inf })
    const first = await make()
    expect(first.status).toBe(201)
    const dup = await make()
    expect(dup.status).toBe(409)
    expect(dup.body.error).toMatchObject({
      code: 'OFFER_DRAFT_EXISTS',
      message: '이 캠페인으로 만든 제안 메일 초안이 이미 있어요. 메일 화면에서 확인해 주세요.',
      details: { draft_id: first.body.id, status: 'draft' },
    })
    await env.call('POST', `/api/admin/emails/${first.body.id}/approve`)
    expect((await make()).body.error.details).toMatchObject({ draft_id: first.body.id, status: 'approved' })
    expect((await env.call('POST', `/api/admin/emails/${first.body.id}/send`)).body.draft.status).toBe('sent')
    expect((await make()).status).toBe(201)
    // 다른 인플루언서는 상관없음
    const other = insertInfluencer(env.ctx, { handle: '@offer.other', email: 'offer.other@example.com' })
    expect((await env.call('POST', '/api/admin/emails', { template: 'influencer_offer', campaign_id: cid, influencer_id: other })).status).toBe(201)
  })

  it('완료된 캠페인으로는 409 CAMPAIGN_CLOSED', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    await env.call('PATCH', `/api/admin/campaigns/${cid}`, { status: 'completed' })
    const inf = insertInfluencer(env.ctx, { email: 'closed@example.com' })
    const res = await env.call('POST', '/api/admin/emails', { template: 'influencer_offer', campaign_id: cid, influencer_id: inf })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('CAMPAIGN_CLOSED')
    expect(res.body.error.message).toContain('완료된 캠페인')
  })
})

/* ── R4 발송 시도 기록이 있는 초안 ──────────────────────── */

describe('R4 — 발송 시도 기록이 있는 메일은 기록 보존을 위해 삭제하지 않는다', () => {
  it('실패한 메일(시도 기록 1건)은 409, 고쳐서 검토 대기로 돌아가도 409, 시도한 적 없는 초안은 삭제된다', async () => {
    const env = createTestEnv()
    const d = await customDraft(env, { to_email: 'nobody@blocked.invalid' })
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    expect((await env.call('POST', `/api/admin/emails/${d.id}/send`)).body.draft.status).toBe('failed')
    const del = await env.call('DELETE', `/api/admin/emails/${d.id}`)
    expect(del.status).toBe(409)
    expect(del.body.error.code).toBe('SEND_LOG_EXISTS')
    expect(del.body.error.message).toContain('발송 시도 기록이 있는 메일은 기록 보존을 위해 삭제할 수 없어요')
    await env.call('PATCH', `/api/admin/emails/${d.id}`, { to_email: 'fixed@example.com' })
    expect((await env.call('GET', `/api/admin/emails/${d.id}`)).body.draft.status).toBe('draft')
    expect((await env.call('DELETE', `/api/admin/emails/${d.id}`)).status).toBe(409)
    expect((await env.call('GET', `/api/admin/emails/${d.id}`)).body.logs).toHaveLength(1)
    const fresh = await customDraft(env)
    expect((await env.call('DELETE', `/api/admin/emails/${fresh.id}`)).status).toBe(200)
  })
})

/* ── R5 마이그레이션 2 · 백업 호환 ─────────────────────── */

describe('R5 — 마이그레이션 2 (app_meta · revoked_sessions · 인덱스 · 성과 요약 열) 와 이전 버전 백업 복원', () => {
  it('새 DB 는 v2 구조이고, 새 테이블은 백업 대상이 아니다', () => {
    const db = openDatabase(':memory:')
    expect(db.schemaVersion()).toBe(LATEST_SCHEMA_VERSION)
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(2)
    const names = db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type IN ('table','index')`).map((r) => r.name)
    expect(names).toEqual(expect.arrayContaining(['app_meta', 'revoked_sessions', 'idx_jobs_campaign_status']))
    expect(db.all<{ name: string }>('PRAGMA table_info(performance_uploads)').map((c) => c.name)).toContain('summary')
    expect(DATA_TABLES as readonly string[]).not.toContain('app_meta')
    expect(DATA_TABLES as readonly string[]).not.toContain('revoked_sessions')
    expect(MIGRATIONS[0].sql).toContain('CREATE TABLE advertisers') // 1번 마이그레이션은 그대로
  })

  it('canRestoreBackupFrom: 그 뒤 변경이 모두 "더하기만" 일 때만 이전 버전 백업을 받는다', () => {
    expect(canRestoreBackupFrom(LATEST_SCHEMA_VERSION)).toBe(true)
    expect(canRestoreBackupFrom(1, 2)).toBe(true)
    expect(canRestoreBackupFrom(0)).toBe(false)
    expect(canRestoreBackupFrom(LATEST_SCHEMA_VERSION + 1)).toBe(false)
    expect(canRestoreBackupFrom(1.5)).toBe(false)
  })

  it('v1 백업(summary 열 없음)을 미리 보기·복원할 수 있고, 성과 목록 합계는 행에서 다시 계산된다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const csv = new FormData()
    csv.append('file', new File(['캠페인 이름,노출,클릭\nA,100,7\nB,50,3\n'], 'perf.csv', { type: 'text/csv' }))
    csv.append('campaign_id', String(cid))
    const up = await env.call('POST', '/api/admin/performance/uploads', csv)
    expect(up.status).toBe(201)
    const stored = env.ctx.db.get<{ summary: string | null }>('SELECT summary FROM performance_uploads WHERE id = ?', [up.body.upload.id])
    expect(JSON.parse(stored!.summary!)).toMatchObject({ v: 1, totals: { impressions: 150, clicks: 10 } })

    const backup = await env.call('POST', '/api/admin/backups', { note: 'v2' })
    const doc = JSON.parse(readFileSync(join(env.ctx.config.backupDir, backup.body.name), 'utf8'))
    // v1 앱이 만든 모양으로: schema_version 1, performance_uploads 에 summary 열 없음
    doc.schema_version = 1
    for (const r of doc.tables.performance_uploads) delete r.summary
    doc.checksum = tablesChecksum(doc.tables)
    writeFileSync(join(env.ctx.config.backupDir, 'from-v1.json'), JSON.stringify(doc))

    // 복원 전에 데이터를 바꿔 둡니다(복원으로 되돌아오는지 확인)
    await env.call('DELETE', `/api/admin/performance/uploads/${up.body.upload.id}`)
    const pv = await env.call('POST', '/api/admin/backups/preview', { name: 'from-v1.json' })
    expect(pv.body.ok, JSON.stringify(pv.body.problems)).toBe(true)
    expect(pv.body.notices?.[0]).toContain('이전 DB 구조(v1)')
    const res = await env.call('POST', '/api/admin/backups/restore', { name: 'from-v1.json', confirm: '복원' })
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.checksum).toBe(doc.checksum)
    expect(env.ctx.db.get<{ summary: string | null }>('SELECT summary FROM performance_uploads WHERE id = ?', [up.body.upload.id])?.summary).toBeNull()
    const list = await env.call('GET', '/api/admin/performance/uploads')
    expect(list.body.items[0].totals).toMatchObject({ impressions: 150, clicks: 10 })
    expect(env.ctx.db.schemaVersion()).toBe(LATEST_SCHEMA_VERSION)
  })

  it('알 수 없는 구조 버전(0·더 새 버전)은 여전히 거부한다', async () => {
    const env = createTestEnv()
    const backup = await env.call('POST', '/api/admin/backups', {})
    const doc = JSON.parse(readFileSync(join(env.ctx.config.backupDir, backup.body.name), 'utf8'))
    for (const [name, sv] of [['v0.json', 0], ['future.json', LATEST_SCHEMA_VERSION + 1]] as const) {
      writeFileSync(join(env.ctx.config.backupDir, name), JSON.stringify({ ...doc, schema_version: sv }))
      const pv = await env.call('POST', '/api/admin/backups/preview', { name })
      expect(pv.body.ok, name).toBe(false)
      expect(pv.body.problems.map((p: { code: string }) => p.code), name).toContain('BACKUP_SCHEMA_MISMATCH')
    }
  })
})

/* ── R6 샘플 데이터 정책 ────────────────────────────────── */

describe('R6 — 샘플 데이터는 새 DB 이거나 seed_state 가 없을 때만, 기록을 남긴다', () => {
  const ctxFor = (seedSampleData: boolean) => {
    const dir = tempDir('053meta-seed-')
    return createContext({ db: openDatabase(':memory:'), config: testConfig({ dataDir: dir, backupDir: join(dir, 'backups'), outboxDir: join(dir, 'outbox'), databasePath: ':memory:', seedSampleData }) })
  }
  const influencers = (ctx: ReturnType<typeof ctxFor>) => ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM influencers')!.n

  it('새 DB: 샘플을 넣고 seeded 를 남기며, 다시 시작해도(빈 DB 라도) 또 넣지 않는다', { timeout: 30_000 }, async () => {
    const ctx = ctxFor(true)
    expect(ctx.db.freshSchema).toBe(true)
    expect(await seedOnStartup(ctx)).toMatchObject({ seeded: true, state: 'seeded' })
    expect(influencers(ctx)).toBeGreaterThan(0)
    expect(readSeedState(ctx.db)).toBe('seeded')
    ctx.db.freshSchema = false // 다음 시작
    ctx.db.exec('DELETE FROM influencer_accounts; DELETE FROM advertiser_accounts; DELETE FROM admin_accounts; DELETE FROM participations; DELETE FROM performance_rows; DELETE FROM performance_uploads; DELETE FROM email_send_log; DELETE FROM email_drafts; DELETE FROM automation_runs; DELETE FROM automation_jobs; DELETE FROM campaigns; DELETE FROM campaign_requests; DELETE FROM advertisers; DELETE FROM influencers')
    expect(await seedOnStartup(ctx)).toMatchObject({ seeded: false, reason: 'state_recorded' })
    expect(influencers(ctx)).toBe(0)
  })

  it("seed_state=disabled 인 빈 DB 는 SEED_SAMPLE_DATA=true 여도 넣지 않고, SEED_SAMPLE_DATA=false 인 새 DB 는 disabled 를 남긴다", async () => {
    const off = ctxFor(false)
    expect(await seedOnStartup(off)).toMatchObject({ seeded: false, state: 'disabled', reason: 'disabled_by_config' })
    expect(readSeedState(off.db)).toBe('disabled')
    const disabled = ctxFor(true)
    disabled.db.freshSchema = false
    writeSeedState(disabled.db, 'disabled')
    expect(await seedOnStartup(disabled)).toMatchObject({ seeded: false, reason: 'state_recorded' })
    expect(influencers(disabled)).toBe(0)
  })

  it('시드가 중간에 끊긴 샘플만 있으면 지우고 데모 계정까지 다시 넣는다', { timeout: 30_000 }, async () => {
    const ctx = ctxFor(true)
    ctx.db.freshSchema = false
    const now = ctx.now().toISOString()
    ctx.db.run(
      `INSERT INTO influencers (handle, display_name, platform, followers, category, channel_type, recent_brands, tags, is_sample, created_at, updated_at)
       VALUES ('@partial', '부분', 'instagram', 10, '뷰티', 'unclassified', '[]', '[]', 1, ?, ?)`,
      [now, now],
    )
    const result = await seedOnStartup(ctx)
    expect(result).toMatchObject({ seeded: true, state: 'seeded' })
    expect(ctx.db.get('SELECT 1 AS x FROM influencers WHERE handle = ?', ['@partial'])).toBeUndefined()
    expect(ctx.db.get('SELECT 1 AS x FROM admin_accounts WHERE email = ?', ['demo.admin@example.com'])).toBeTruthy()
    expect(ctx.db.get('SELECT 1 AS x FROM influencer_accounts WHERE email = ?', ['demo.influencer@example.com'])).toBeTruthy()
    expect(ctx.db.get('SELECT 1 AS x FROM advertiser_accounts WHERE email = ?', ['demo.client@example.com'])).toBeTruthy()
  })

  it('캠페인까지 만들어진 끊긴 샘플은 데모 계정만 잇고 인플루언서를 다시 넣지 않는다', async () => {
    const ctx = ctxFor(true)
    ctx.db.freshSchema = false
    const now = ctx.now().toISOString()
    const influencerId = ctx.db.insert(
      `INSERT INTO influencers (handle, display_name, platform, followers, category, channel_type, recent_brands, tags, is_sample, created_at, updated_at)
       VALUES ('@partial', '부분', 'instagram', 10, '뷰티', 'unclassified', '[]', '[]', 1, ?, ?)`,
      [now, now],
    )
    const advertiserId = ctx.db.insert(
      `INSERT INTO advertisers (company_name, contact_name, phone, email, is_sample, created_at) VALUES ('포근홈', '담당', '010-0000-0000', 'brand@example.com', 1, ?)`,
      [now],
    )
    ctx.db.insert(
      `INSERT INTO campaigns (advertiser_id, name, product_name, product_url, status, created_at, updated_at)
       VALUES (?, '포근홈 캠페인', '호텔식 극세사 이불', 'https://example.com/item', 'in_progress', ?, ?)`,
      [advertiserId, now, now],
    )
    const result = await seedOnStartup(ctx)
    expect(result).toMatchObject({ seeded: true, state: 'seeded' })
    expect(ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM influencers')!.n).toBe(1)
    expect(ctx.db.get<{ id: number }>('SELECT id FROM influencers WHERE handle = ?', ['@partial'])!.id).toBe(influencerId)
    expect(ctx.db.get('SELECT 1 AS x FROM admin_accounts WHERE email = ?', ['demo.admin@example.com'])).toBeTruthy()
    expect(ctx.db.get<{ is_open: number }>('SELECT is_open FROM campaigns WHERE product_name LIKE ?', ['호텔식%'])!.is_open).toBe(1)
  })

  it('이 정책 이전의 DB(seed_state 없음): 데이터가 있으면 넣지 않고 상태만 남긴다', async () => {
    const ctx = ctxFor(true)
    ctx.db.freshSchema = false
    insertInfluencer(ctx)
    expect(await seedOnStartup(ctx)).toMatchObject({ seeded: false, state: 'disabled', reason: 'has_data' })
  })

  it('백업 복원은 seed_state 를 바꾸지 않는다(백업에 들어 있지 않음)', async () => {
    const env = createTestEnv()
    writeSeedState(env.ctx.db, 'disabled')
    const backup = await env.call('POST', '/api/admin/backups', {})
    writeSeedState(env.ctx.db, 'seeded')
    const doc = JSON.parse(readFileSync(join(env.ctx.config.backupDir, backup.body.name), 'utf8'))
    expect(Object.keys(doc.tables)).toEqual([...DATA_TABLES])
    expect((await env.call('POST', '/api/admin/backups/restore', { name: backup.body.name, confirm: '복원' })).status).toBe(200)
    expect(readSeedState(env.ctx.db)).toBe('seeded')
    expect((await env.call('GET', '/api/admin/settings')).body.data.seed_state).toBe('seeded')
  })

  it('npm run db:reset -- --yes --no-seed 는 disabled 를 남겨, 다음 서버 시작이 샘플을 넣지 않는다', { timeout: 90_000 }, async () => {
    const data = tempDir('053meta-reset-')
    const dbFile = join(data, 'app.db')
    const r = spawnSync(tsx, [resolve('scripts/db.ts'), 'reset', '--yes', '--no-seed'], {
      cwd: data,
      encoding: 'utf8',
      env: { ...process.env, DATA_DIR: data, DATABASE_PATH: dbFile, BACKUP_DIR: '', PORT: '9', SEED_SAMPLE_DATA: 'true' },
    })
    expect(r.status, `${r.stdout}${r.stderr}`).toBe(0)
    expect(r.stdout).toContain('샘플 데이터는 넣지 않습니다')
    const ctx = createContext({ config: { ...testConfig({ dataDir: data, databasePath: dbFile, backupDir: join(data, 'backups'), outboxDir: join(data, 'outbox') }), seedSampleData: true } })
    try {
      expect(readSeedState(ctx.db)).toBe('disabled')
      expect(ctx.db.freshSchema).toBe(false)
      expect(await seedOnStartup(ctx)).toMatchObject({ seeded: false, reason: 'state_recorded' })
      expect(ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM influencers')!.n).toBe(0)
    } finally {
      ctx.db.close()
    }
  })
})

/* ── R7 손상된 DB ───────────────────────────────────────── */

describe('R7 — DB 파일이 손상되었으면 스택 대신 복구 순서를 안내하고 종료 코드 1', () => {
  it('SQLite 가 아닌 파일로 서버를 시작하면 한국어 안내(db:reset --no-seed → restore)', { timeout: 60_000 }, () => {
    const data = tempDir('053meta-broken-')
    const dbFile = join(data, 'app.db')
    writeFileSync(dbFile, Buffer.alloc(8192, 0x5a))
    const r = spawnSync(tsx, [resolve('server/index.ts')], {
      cwd: data,
      encoding: 'utf8',
      timeout: 45_000,
      env: { ...process.env, NODE_ENV: 'development', ADMIN_PASSWORD: '', DATA_DIR: data, DATABASE_PATH: dbFile, PORT: '9' },
    })
    expect(r.status, `${r.stdout}${r.stderr}`).toBe(1)
    expect(r.stderr).toContain('DB 파일을 열 수 없어 서버를 시작하지 않았습니다')
    expect(r.stderr).toContain('SQLite DB 파일이 아니거나 손상되었습니다')
    expect(r.stderr).toContain('npm run db:reset -- --yes --no-seed')
    expect(r.stderr).toContain('npm run restore -- ')
    expect(r.stderr).toContain('docs/BACKUP_RESTORE.md')
    expect(r.stderr).not.toMatch(/\n\s+at .+\(.+:\d+:\d+\)/) // 스택 트레이스 없음
    expect(readFileSync(dbFile).subarray(0, 4).toString('hex')).toBe('5a5a5a5a') // 파일은 그대로
  })
})

/* ── R8 캠페인 활동 기록 ────────────────────────────────── */

describe('R8 — 캠페인 활동 기록의 대상·조사', () => {
  it('participants.added 는 실제로 추가된 사람(added_ids)과 요청한 사람을, participants.removed 는 누구를 뺐는지 남긴다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const [a, b, c] = [insertInfluencer(env.ctx, { handle: '@r8.a' }), insertInfluencer(env.ctx, { handle: '@r8.b' }), insertInfluencer(env.ctx, { handle: '@r8.lim' })]
    await env.call('POST', `/api/admin/campaigns/${cid}/participants`, { influencer_ids: [a, b] })
    const second = await env.call('POST', `/api/admin/campaigns/${cid}/participants`, { influencer_ids: [a, c] })
    expect(second.body).toMatchObject({ added: 1, skipped: 1 })
    const detail = (await env.call('GET', `/api/admin/campaigns/${cid}`)).body
    const added = detail.activity.filter((x: { action: string }) => x.action === 'participants.added')
    expect(added[0].meta).toEqual({ influencer_ids: [a, c], added_ids: [c] })
    expect(added[1].meta).toEqual({ influencer_ids: [a, b], added_ids: [a, b] })
    const pc = detail.participants.find((p: { influencer: { id: number } }) => p.influencer.id === c)
    expect((await env.call('DELETE', `/api/admin/participations/${pc.id}`)).status).toBe(200)
    const removed = (await env.call('GET', `/api/admin/campaigns/${cid}`)).body.activity.find((x: { action: string }) => x.action === 'participants.removed')
    expect(removed.message).toBe('@r8.lim을 참여 목록에서 뺐어요.')
    expect(removed.meta).toMatchObject({ influencer_id: c, participation_id: pc.id })
    const created = detail.activity.find((x: { action: string }) => x.action === 'campaign.created')
    expect(created.message).toBe("수락된 요청으로 캠페인 '테스트 수분크림 시딩 캠페인'을 개설했어요(모집 중)")
    expect(created.message).not.toContain('을(를)')
  })

  it('성과 CSV 를 다른 캠페인으로 옮긴 기록은 옮기기 전 캠페인의 타임라인에도 보인다', async () => {
    const env = createTestEnv()
    const first = await approvedCampaign(env)
    const second = await approvedCampaign(env, { company_name: '두번째브랜드', product_name: '두번째 제품' })
    const fd = new FormData()
    fd.append('file', new File(['캠페인 이름,노출\nA,1\n'], 'move.csv', { type: 'text/csv' }))
    fd.append('campaign_id', String(first))
    const up = await env.call('POST', '/api/admin/performance/uploads', fd)
    expect((await env.call('PATCH', `/api/admin/performance/uploads/${up.body.upload.id}`, { campaign_id: second })).status).toBe(200)
    const timeline = (await env.call('GET', `/api/admin/campaigns/${first}`)).body.activity as Array<{ action: string; meta: Record<string, unknown> | null }>
    const moved = timeline.find((x) => x.action === 'performance.linked')
    expect(moved?.meta).toMatchObject({ previous_campaign_id: first, linked_campaign_id: second })
  })
})

/* ── R9 메일 방식 안내 ──────────────────────────────────── */

describe('R9 — MAIL_MODE=smtp 인데 데모로 남은 이유를 연동 상태에서 알려 준다', () => {
  it('SMTP_HOST 가 없을 때 / 운영자 인증이 꺼져 있을 때', async () => {
    const noHost = createTestEnv({ adminPassword: null, mail: loadConfig({ MAIL_MODE: 'smtp', ADMIN_PASSWORD: 'x' }).mail })
    const a = (await noHost.call('GET', '/api/admin/settings')).body
    expect(a.mail).toMatchObject({ mode: 'demo', requested_mode: 'smtp' })
    expect(a.mail.note).toContain('MAIL_MODE=smtp이지만 SMTP_HOST가 없어 데모 발송으로 동작해요')
    const noAuth = createTestEnv({ mail: loadConfig({ MAIL_MODE: 'smtp', SMTP_HOST: 'smtp.example.com' }).mail })
    const b = (await noAuth.call('GET', '/api/admin/settings')).body
    expect(b.mail).toMatchObject({ mode: 'demo', requested_mode: 'smtp', smtp_host: 'smtp.example.com', ready: false })
    expect(b.mail.note).toContain('MAIL_MODE=smtp이지만 운영자 인증이 꺼져 있어')
    expect(b.app).toMatchObject({ host: noAuth.ctx.config.host, trust_proxy: false })
  })
})

/* ── C1~C7 문구·검증 ────────────────────────────────────── */

describe('C1~C7 — 한국어 문구와 입력 검증', () => {
  /** zod 영어 기본 문장(예: 'Invalid input: expected number, received string') */
  const hasEnglishFallback = (m: string) => /Invalid (input|option|type|string|number|value|element|key)|expected \w+, received|Too (big|small)|^Required$/i.test(m)

  it('C1: 메시지를 적지 않은 검사도 한국어 (zod 한국어 기본값) · 주요 필드 메시지', async () => {
    expect(z.string().safeParse(1).error?.issues[0].message).toMatch(/[가-힣]/)
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const cases: Array<[string, string, unknown]> = [
      ['POST', `/api/admin/campaigns/${cid}/participants`, { influencer_ids: ['x', -1] }],
      ['GET', '/api/admin/requests?status=bogus&page=abc', undefined],
      ['GET', '/api/admin/emails?campaign_id=abc', undefined],
      ['PATCH', `/api/admin/campaigns/${cid}`, { guide_content: 5, expected: 'x' }],
      ['POST', '/api/admin/emails', { template: 'influencer_offer', campaign_id: 'x' }],
      ['POST', '/api/admin/emails', { to_email: 'a@example.com', subject: 's', body: 'b', campaign_id: 1.5 }],
      ['POST', '/api/auth/login', { password: 'x'.repeat(201) }],
    ]
    for (const [method, path, body] of cases) {
      const res = await env.call(method, path, body)
      expect(res.status, path).toBe(422)
      for (const m of [res.body.error.message, ...Object.values(res.body.error.fields ?? {})] as string[]) {
        expect(m, `${path}: ${m}`).toMatch(/[가-힣]/)
        expect(hasEnglishFallback(m), `${path}: ${m}`).toBe(false)
      }
    }
    const patch = await env.call('PATCH', `/api/admin/emails/${(await customDraft(env)).id}`, { to_name: 'x'.repeat(51), from_name: 'y'.repeat(51) })
    expect(patch.body.error.fields).toEqual({ to_name: '수신자 이름은 50자 이하로 입력해 주세요.', from_name: '발신자 이름은 50자 이하로 입력해 주세요.' })
    expect((await env.call('POST', '/api/auth/login', { password: 'x'.repeat(201) })).body.error.message).toBe('비밀번호가 너무 길어요.')
  })

  it('C2: 한 줄 칸(이름·제목·회사·제품명)에는 줄바꿈·제어 문자를 받지 않고(탭은 허용), 제목·이름의 =?…?= 인코딩 모양도 막는다', async () => {
    const env = createTestEnv()
    const req = await env.call('POST', '/api/public/requests', { ...sampleRequest, company_name: '회사\r\n이름', contact_name: '홍\u0007길동', product_name: '제품\u2028명' })
    expect(req.status).toBe(422)
    expect(req.body.error.fields).toEqual({
      company_name: '회사·브랜드명에는 줄바꿈이나 제어 문자를 넣을 수 없어요.',
      contact_name: '담당자 이름에는 줄바꿈이나 제어 문자를 넣을 수 없어요.',
      product_name: '제품명에는 줄바꿈이나 제어 문자를 넣을 수 없어요.',
    })
    expect((await env.call('POST', '/api/public/requests', { ...sampleRequest, company_name: '탭\t회사' })).status).toBe(201)
    const enc = await env.call('POST', '/api/admin/emails', { to_email: 'a@example.com', subject: '=?UTF-8?B?7JWI64WV?= hello', body: '본문' })
    expect(enc.status).toBe(422)
    expect(enc.body.error.fields.subject).toContain('=?…?= 형태(메일 헤더 인코딩)')
    const d = await customDraft(env)
    const patched = await env.call('PATCH', `/api/admin/emails/${d.id}`, { to_name: '=?utf-8?q?Boss?=' })
    expect(patched.status).toBe(422)
    expect(patched.body.error.fields.to_name).toContain('메일 헤더 인코딩')
    const multi = await env.call('PATCH', `/api/admin/emails/${d.id}`, { subject: '첫 줄\n둘째 줄' })
    expect(multi.body.error.fields.subject).toBe('제목에는 줄바꿈이나 제어 문자를 넣을 수 없어요.')
    // 템플릿 초안에 들어가는 값(이전에 저장된 데이터)은 =? 를 끊어 받는 사람에게도 같은 글자로 보이게 합니다.
    env.ctx.db.run(`UPDATE campaign_requests SET product_name = ? WHERE id = 1`, ['=?UTF-8?B?7JWI64WV?='])
    const ap = await env.call('POST', '/api/admin/requests/1/approve', {})
    const draft = (await env.call('GET', `/api/admin/emails/${ap.body.email_draft_id}`)).body.draft
    expect(draft.subject).toContain('= ?UTF-8?B?7JWI64WV?=')
  })

  it('C3: 광고주 폼은 "이메일은 1개만", 메일 초안은 대량 발송 안내, 형식 오류는 "… 형식을 확인해 주세요."', () => {
    const email = requestCreateSchema.shape.email
    expect(email.safeParse('a@example.com, b@example.com').error?.issues[0].message).toBe('이메일은 1개만 입력해 주세요.')
    expect(email.safeParse('not-an-email').error?.issues[0].message).toBe('이메일 주소 형식을 확인해 주세요.')
    const to = emailDraftCreateSchema.shape.to_email
    expect(to.safeParse('a@example.com; b@example.com').error?.issues[0].message).toBe('주소는 1개만 입력할 수 있어요. 대량 발송은 지원하지 않아요.')
    expect(to.safeParse('nope').error?.issues[0].message).toBe('수신 주소 형식을 확인해 주세요.')
  })

  it('C4: 숫자 칸은 부호가 붙을 수 있는 십진수만 (0x10·1e3·0b101 은 숫자 형식 오류)', () => {
    expect(toNumberish('1,000,000원')).toBe(1_000_000)
    expect(toNumberish(' ₩3,000 ')).toBe(3000)
    expect(toNumberish('-5')).toBe(-5)
    expect(toNumberish('12.5')).toBe(12.5)
    for (const v of ['0x10', '1e3', '0b101', '0o7', 'Infinity', '1_000']) expect(toNumberish(v), v).toBe(v)
    const r = requestCreateSchema.safeParse({ ...sampleRequest, price: '0x10', monthly_budget: '1e7', min_influencers: '0b101' })
    const fields = Object.fromEntries((r.error?.issues ?? []).map((i) => [i.path.join('.'), i.message]))
    expect(fields).toEqual({ price: '가격은 숫자로 입력해 주세요.', monthly_budget: '월 예산은 숫자로 입력해 주세요.', min_influencers: '최소 인플루언서 수는 숫자로 입력해 주세요.' })
  })

  it('C5: 최소 2자 이상 칸이 비어 있으면 "…을/를 입력해 주세요."', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    for (const name of ['', '   ']) {
      const res = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { name })
      expect(res.body.error.fields.name, JSON.stringify(name)).toBe('캠페인 이름을 입력해 주세요.')
    }
    expect((await env.call('PATCH', `/api/admin/campaigns/${cid}`, { name: '가' })).body.error.fields.name).toBe('캠페인 이름은 2자 이상 입력해 주세요.')
  })

  it('C6: 조사 — 끝의 따옴표·괄호·공백은 보지 않고, 으로/로 는 ㄹ 받침·l·r·1·7·8 을 "로" 로', () => {
    expect(josa("'완료'", '으로/로')).toBe("'완료'로")
    expect(josa("'캠페인'", '을/를')).toBe("'캠페인'을")
    expect(josa('인플루언서(#1, #2)', '을/를')).toBe('인플루언서(#1, #2)를')
    expect(josa('제품명 ', '이/가')).toBe('제품명 이')
    expect(josa('서울', '으로/로')).toBe('서울로')
    expect(josa('URL', '으로/로')).toBe('URL로')
    expect(josa('Gmail', '으로/로')).toBe('Gmail로')
    expect(josa('7', '으로/로')).toBe('7로')
    expect(josa('8', '으로/로')).toBe('8로')
    expect(josa('1', '으로/로')).toBe('1로')
    expect(josa('3', '으로/로')).toBe('3으로')
    expect(josa('CMP-0010', '으로/로')).toBe('CMP-0010으로')
    expect(josa('보류', '으로/로')).toBe('보류로')
    expect(josa('일반 업로드', '으로/로')).toBe('일반 업로드로')
    expect(josa('정산완료', '으로/로')).toBe('정산완료로')
    expect(josa('😀', '을/를')).toBe('😀를')
  })

  it('C7: 404 조사 · 숫자 id 형식(1~9자리) · 객체가 아닌 본문은 422 BODY_NOT_OBJECT', async () => {
    const env = createTestEnv()
    const nf = await env.call('GET', '/api/admin/emails/12')
    expect(nf.body.error).toEqual({ code: 'NOT_FOUND', message: '메일 초안 #12를 찾을 수 없어요.' })
    expect((await env.call('GET', '/api/admin/campaigns/3')).body.error.message).toBe('캠페인 CMP-0003을 찾을 수 없어요.')
    for (const raw of ['1e3', '0x1', '1.0', '0', '-1', '1234567890', ' 1']) {
      const res = await env.call('GET', `/api/admin/emails/${encodeURIComponent(raw)}`)
      expect(res.status, raw).toBe(400)
      expect(res.body.error.code, raw).toBe('INVALID_ID')
    }
    expect((await env.call('GET', '/api/admin/emails/007')).status).toBe(404)
    for (const [method, path] of [
      ['POST', '/api/admin/emails'],
      ['POST', '/api/public/requests'],
      ['PATCH', '/api/admin/campaigns/1'],
      ['POST', '/api/admin/influencers/channel-type'],
    ] as const) {
      for (const body of [null, [1, 2], 'text', 42]) {
        const res = await env.call(method, path, body)
        expect(res.status, `${path} ${JSON.stringify(body)}`).toBe(422)
        expect(res.body.error).toMatchObject({ code: 'BODY_NOT_OBJECT', message: '요청 본문 형식이 올바르지 않아요. JSON 객체로 보내 주세요.' })
      }
    }
  })
})

/* ── S8 오류 사유 ───────────────────────────────────────── */

describe('S8 — 화면에 보이는 오류 사유는 한국어 (원문·절대 경로는 서버 로그에만)', () => {
  it('errno·SQLite 제약 오류를 한국어로 바꾼다', () => {
    const fsErr = (code: string, path = '/srv/053meta/data/outbox/x.eml') => Object.assign(new Error(`${code}: failed, open '${path}'`), { code })
    expect(errorReason(fsErr('EACCES'))).toBe('권한이 없어 파일·폴더에 접근할 수 없어요 (EACCES)')
    expect(errorReason(fsErr('ENOSPC'))).toBe('디스크 공간이 부족해요 (ENOSPC)')
    expect(errorReason(fsErr('EEXIST'))).toContain('같은 이름의 파일')
    expect(errorReason(fsErr('ENOTDIR'))).toContain('폴더가 아닌 파일')
    expect(errorReason(fsErr('ENOENT'))).toContain('찾을 수 없어요')
    expect(errorReason(new Error('UNIQUE constraint failed: influencers.handle'))).toBe('같은 값이 이미 있어요 (중복 — UNIQUE: influencers.handle)')
    expect(errorReason(new Error('NOT NULL constraint failed: advertisers.created_at'))).toContain('NOT NULL: advertisers.created_at')
    expect(errorReason(new Error('CHECK constraint failed: status'))).toContain('CHECK')
    expect(errorReason(new Error('FOREIGN KEY constraint failed'))).toContain('FOREIGN KEY')
    expect(errorReason(new Error('something odd at /srv/053meta/x'))).toBe('예기치 않은 오류')
  })

  it('데모 발송함에 쓸 수 없으면 사유는 한국어이고 서버 경로가 들어가지 않는다', async () => {
    const dir = tempDir('053meta-outbox-')
    const blocked = join(dir, 'not-a-dir')
    writeFileSync(blocked, 'x') // 폴더 자리에 파일 → ENOTDIR/EEXIST
    const env = createTestEnv({ outboxDir: join(blocked, 'outbox') })
    const d = await customDraft(env)
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    const res = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(res.body.draft.status).toBe('failed')
    expect(res.body.draft.last_error).toContain('데모 발송함에 저장하지 못했어요')
    expect(res.body.draft.last_error).not.toContain(dir)
    expect(res.body.draft.last_error).toMatch(/\((ENOTDIR|EEXIST)\)/)
  })
})
