/**
 * 외부 사용자 로그인 — 데모 계정 안내, 계정 응답의 비밀 값 차단, 이메일 운영자 계정 세션.
 * (운영 로그: 광고주 로그인 401 16회·429 5회 — 비밀번호를 알 길이 없었고 실패가 화면에 안 보였음)
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Hono } from 'hono'
import { issueRoleSession } from '../../server/services/role-session'
import { seedAll } from '../../server/seed'
import { resetDemoLoginCache } from '../../server/services/accounts'
import { createTestEnv, type TestEnv } from '../helpers'

function cookieOf(res: { headers: Headers }, name: string) {
  const all = res.headers.getSetCookie?.() ?? []
  return (all.find((c) => c.startsWith(`${name}=`)) ?? '').split(';')[0]
}

async function seeded(): Promise<TestEnv> {
  const env = createTestEnv({ adminPassword: 'admin-secret-1' })
  await seedAll(env.ctx)
  resetDemoLoginCache()
  return env
}

afterEach(() => resetDemoLoginCache())

describe('데모 계정 안내 (/api/meta demo_logins)', () => {
  it('샘플 계정이 처음 비밀번호 그대로면 광고주·인플루언서 계정만 안내하고, 그 값으로 실제 로그인된다', async () => {
    const env = await seeded()
    const meta = await env.call('GET', '/api/meta')
    expect(meta.status).toBe(200)
    const logins = meta.body.demo_logins as Array<{ role: string; email: string; password: string }>
    expect(logins.map((l) => l.role).sort()).toEqual(['client', 'influencer'])
    expect(logins.some((l) => l.email.includes('admin'))).toBe(false)
    for (const l of logins) {
      const res = await env.call('POST', `/api/${l.role}/login`, { email: l.email, password: l.password })
      expect(res.status, `${l.role} ${JSON.stringify(res.body)}`).toBe(200)
    }
  })

  it('데모 계정을 끄거나 비밀번호를 바꾸면 안내가 사라진다', async () => {
    const env = await seeded()
    env.ctx.db.run(`UPDATE advertiser_accounts SET active = 0 WHERE email = 'demo.client@example.com'`)
    env.ctx.db.run(`UPDATE influencer_accounts SET password_hash = 'scrypt$x$y' WHERE email = 'demo.influencer@example.com'`)
    resetDemoLoginCache()
    expect((await env.call('GET', '/api/meta')).body.demo_logins).toEqual([])
  })

  it('샘플 데이터가 없는 DB 에서는 안내하지 않는다', async () => {
    const env = createTestEnv({ adminPassword: 'admin-secret-1' })
    expect((await env.call('GET', '/api/meta')).body.demo_logins).toEqual([])
  })
})

describe('계정 응답에 비밀 값을 넣지 않는다', () => {
  it('/api/client/me 에 password_hash·invite_token 이 없다', async () => {
    const env = await seeded()
    const login = await env.call('POST', '/api/client/login', { email: 'demo.client@example.com', password: 'demo-pass' })
    const me = await env.call('GET', '/api/client/me', undefined, { cookie: cookieOf(login, 'meta053_client') })
    expect(me.status).toBe(200)
    expect(me.body.email).toBe('demo.client@example.com')
    expect(me.body).not.toHaveProperty('password_hash')
    expect(me.body).not.toHaveProperty('invite_token')
    expect(me.body).not.toHaveProperty('invite_expires_at')
    expect(JSON.stringify(me.body)).not.toContain('scrypt$')
  })

  it('틀린 비밀번호는 401 과 한국어 안내 문장을 돌려준다(화면이 그대로 보여 줌)', async () => {
    const env = await seeded()
    const res = await env.call('POST', '/api/client/login', { email: 'demo.client@example.com', password: 'wrong-pass' })
    expect(res.status).toBe(401)
    expect(res.body.error.message).toBe('이메일 또는 비밀번호가 올바르지 않아요.')
  })
})

async function adminCookie(env: TestEnv, password = 'admin-secret-1') {
  const res = await env.call('POST', '/api/auth/login', { password })
  return cookieOf(res, 'meta053_session')
}

async function makeOperator(env: TestEnv) {
  const made = await env.call('POST', '/api/admin/admins', { email: 'ops.kim@example.com', name: '김운영', password: 'ops-pass-123' }, { cookie: await adminCookie(env) })
  expect(made.status, JSON.stringify(made.body)).toBe(201)
  return made.body.id as number
}

describe('데모 운영자 계정 차단 (공용 비밀번호로 보호된 배포)', () => {
  it('공개된 데모 비밀번호로는 운영자 로그인이 안 된다 — 안내에 나온 값 그대로 시도해도 401', async () => {
    const env = await seeded()
    const hint = (await env.call('GET', '/api/meta')).body.demo_logins as Array<{ password: string }>
    expect(hint.length).toBeGreaterThan(0)
    for (const { password } of hint) {
      const res = await env.call('POST', '/api/auth/admin', { email: 'demo.admin@example.com', password })
      expect(res.status).toBe(401)
      expect(res.body.error.message).toBe('이메일 또는 비밀번호가 올바르지 않아요.')
    }
    const failed = env.ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM activity_log WHERE action = 'auth.failed'`)
    expect(failed?.n ?? 0).toBeGreaterThan(0)
  })

  it('같은 서명 키로 발급된 데모 운영자 쿠키도 세션으로 인정하지 않는다', async () => {
    const env = await seeded()
    const demo = env.ctx.db.get<{ id: number }>('SELECT id FROM admin_accounts WHERE email = ?', ['demo.admin@example.com'])!
    // 이 배포의 서명 키로 데모 운영자 쿠키를 직접 발급(이전 버전이 발급해 둔 쿠키를 흉내)
    const issuer = new Hono()
    issuer.get('/issue', (c) => {
      issueRoleSession(c, env.ctx, 'admin', demo.id)
      return c.text('ok')
    })
    const issued = await issuer.request('/issue')
    const cookie = cookieOf(issued, 'meta053_admin')
    expect(cookie).toContain('meta053_admin=')
    expect((await env.call('GET', '/api/auth/session', undefined, { cookie })).body.authenticated).toBe(false)
    expect((await env.call('GET', '/api/admin/nav-counts', undefined, { cookie })).status).toBe(401)
    // 대조군: 보호 없는 데모 모드에서는 같은 계정이 인정된다(차단은 공용 비밀번호 배포에서만)
    const open = createTestEnv({ adminPassword: null })
    await seedAll(open.ctx)
    const ok = await open.call('POST', '/api/auth/admin', { email: 'demo.admin@example.com', password: 'demo-pass' })
    expect(ok.status).toBe(200)
  })

  it('운영자 계정을 만들 때 데모 비밀번호는 쓸 수 없다', async () => {
    const env = await seeded()
    const res = await env.call('POST', '/api/admin/admins', { email: 'x@example.com', name: '엑스', password: 'demo-pass' }, { cookie: await adminCookie(env) })
    expect(res.status).toBe(422)
  })
})

describe('이메일 운영자 계정 세션', () => {
  it('/api/auth/admin 으로 받은 쿠키를 /api/auth/session 이 로그인으로 인정하고, 로그아웃하면 그 쿠키는 다시 못 쓴다', async () => {
    const env = await seeded()
    await makeOperator(env)
    expect((await env.call('GET', '/api/auth/session')).body.authenticated).toBe(false)
    const login = await env.call('POST', '/api/auth/admin', { email: 'ops.kim@example.com', password: 'ops-pass-123' })
    expect(login.status).toBe(200)
    const cookie = cookieOf(login, 'meta053_admin')
    const session = await env.call('GET', '/api/auth/session', undefined, { cookie })
    expect(session.body).toMatchObject({ authenticated: true, account: { email: 'ops.kim@example.com', name: '김운영' } })
    expect((await env.call('GET', '/api/admin/nav-counts', undefined, { cookie })).status).toBe(200)

    const out = await env.call('POST', '/api/auth/logout', undefined, { cookie })
    expect(out.status).toBe(200)
    const cleared = (out.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('meta053_admin='))
    expect(cleared, '운영자 계정 쿠키를 지우는 Set-Cookie').toBeTruthy()
    // 복사해 둔 쿠키도 폐기됨
    expect((await env.call('GET', '/api/auth/session', undefined, { cookie })).body.authenticated).toBe(false)
    expect((await env.call('GET', '/api/admin/nav-counts', undefined, { cookie })).status).toBe(401)
  })

  it('꺼진 운영자 계정 쿠키는 세션으로 인정하지 않는다', async () => {
    const env = await seeded()
    const id = await makeOperator(env)
    const login = await env.call('POST', '/api/auth/admin', { email: 'ops.kim@example.com', password: 'ops-pass-123' })
    const cookie = cookieOf(login, 'meta053_admin')
    env.ctx.db.run('UPDATE admin_accounts SET active = 0 WHERE id = ?', [id])
    expect((await env.call('GET', '/api/auth/session', undefined, { cookie })).body.authenticated).toBe(false)
  })

  it('공용 비밀번호(ADMIN_PASSWORD)를 바꾸면 이메일 운영자 세션도 무효가 된다', async () => {
    const env = await seeded()
    await makeOperator(env)
    const login = await env.call('POST', '/api/auth/admin', { email: 'ops.kim@example.com', password: 'ops-pass-123' })
    const cookie = cookieOf(login, 'meta053_admin')
    env.ctx.config.adminPassword = 'rotated-secret-2'
    expect((await env.call('GET', '/api/admin/nav-counts', undefined, { cookie })).status).toBe(401)
  })

  it('광고주 로그아웃도 복사해 둔 쿠키를 폐기한다', async () => {
    const env = await seeded()
    const login = await env.call('POST', '/api/client/login', { email: 'demo.client@example.com', password: 'demo-pass' })
    const cookie = cookieOf(login, 'meta053_client')
    expect((await env.call('POST', '/api/client/logout', undefined, { cookie })).status).toBe(200)
    expect((await env.call('GET', '/api/client/me', undefined, { cookie })).status).toBe(401)
  })
})

describe('로그인 입력 검사와 계정 저장', () => {
  it('8자 미만 비밀번호도 가입 규칙 문장이 아니라 같은 401 문장으로 답한다', async () => {
    const env = await seeded()
    const res = await env.call('POST', '/api/client/login', { email: 'demo.client@example.com', password: '1234' })
    expect(res.status).toBe(401)
    expect(res.body.error.message).toBe('이메일 또는 비밀번호가 올바르지 않아요.')
  })

  it('세금계산서 메일을 비워 저장하면 지운 것으로 처리하고, 광고주 연락 메일은 지우지 않는다', async () => {
    const env = await seeded()
    const login = await env.call('POST', '/api/client/login', { email: 'demo.client@example.com', password: 'demo-pass' })
    const cookie = cookieOf(login, 'meta053_client')
    const before = env.ctx.db.get<{ email: string | null }>(`SELECT a.email FROM advertisers a JOIN advertiser_accounts x ON x.advertiser_id = a.id WHERE x.email = 'demo.client@example.com'`)
    const res = await env.call('PATCH', '/api/client/me', { company_name: '포근홈', tax_email: '' }, { cookie })
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.tax_email).toBeNull()
    const after = env.ctx.db.get<{ email: string | null }>(`SELECT a.email FROM advertisers a JOIN advertiser_accounts x ON x.advertiser_id = a.id WHERE x.email = 'demo.client@example.com'`)
    expect(after?.email).toBe(before?.email)
  })
})

describe('데모 계정 안내 설정 (DEMO_LOGIN_HINT)', () => {
  it('설정이 꺼져 있으면 안내하지 않는다', async () => {
    const env = createTestEnv({ adminPassword: 'admin-secret-1', demoLoginHint: false })
    await seedAll(env.ctx)
    resetDemoLoginCache()
    expect((await env.call('GET', '/api/meta')).body.demo_logins).toEqual([])
  })
})
