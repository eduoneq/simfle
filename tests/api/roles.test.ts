/**
 * 역할 분리. 쿠키는 요청마다 직접 넘깁니다.
 */
import { describe, expect, it } from 'vitest'
import { createTestEnv, sampleRequest, type TestEnv } from '../helpers'

function cookieOf(res: { headers: Headers }, name: string) {
  const all = res.headers.getSetCookie?.() ?? []
  const line = all.find((c) => c.startsWith(`${name}=`)) ?? res.headers.get('set-cookie') ?? ''
  return line.split(';')[0]
}

async function loginAdmin(env: TestEnv, password: string) {
  const res = await env.call('POST', '/api/auth/login', { password })
  return cookieOf(res, 'meta053_session')
}

describe('역할 계정', () => {
  it('선정 전에는 배송이 없고, 다른 역할 쿠키는 막힌다', async () => {
    const env = createTestEnv({ adminPassword: 'admin-secret-1' })
    const admin = await loginAdmin(env, 'admin-secret-1')
    const created = await env.call('POST', '/api/public/requests', sampleRequest)
    const requestId = Number(String(created.body.code).replace('REQ-', ''))
    const approved = await env.call('POST', `/api/admin/requests/${requestId}/approve`, {}, { cookie: admin })
    const campaignId = approved.body.campaign_id as number
    expect((await env.call('PATCH', `/api/admin/campaigns/${campaignId}/listing`, { is_open: true }, { cookie: admin })).status).toBe(200)

    const inf = await env.call('POST', '/api/influencer/register', { email: 'role.inf@example.com', password: 'password1', handle: 'roleinf', display_name: '롤테스터' })
    expect(inf.status).toBe(201)
    const infCookie = cookieOf(inf, 'meta053_influencer')
    expect((await env.call('GET', '/api/admin/campaigns', undefined, { cookie: infCookie })).status).toBe(401)
    const applied = await env.call('POST', `/api/influencer/campaigns/${campaignId}/apply`, { followers: 1000, ad_consent: true }, { cookie: infCookie })
    expect(applied.status).toBe(201)
    const empty = await env.call('GET', `/api/admin/campaigns/${campaignId}/fulfillment`, undefined, { cookie: admin })
    expect(empty.body.items).toEqual([])

    const invite = await env.call('POST', '/api/admin/advertisers', { email: 'role.client@example.com', company_name: '롤광고주' }, { cookie: admin })
    expect(invite.status).toBe(201)
    const token = String(invite.body.path).split('/').pop()
    const joined = await env.call('POST', '/api/client/invite', { token, password: 'password1' })
    const client = cookieOf(joined, 'meta053_client')
    expect((await env.call('GET', '/api/influencer/me', undefined, { cookie: client })).status).toBe(401)
    expect((await env.call('GET', `/api/client/campaigns/${campaignId}`, undefined, { cookie: client })).status).toBe(404)

    const selected = await env.call('PATCH', `/api/admin/participations/${applied.body.id}`, { stage: 'approved' }, { cookie: admin })
    expect(selected.status).toBe(200)
    const board = await env.call('GET', `/api/admin/campaigns/${campaignId}/fulfillment`, undefined, { cookie: admin })
    expect(board.body.items).toHaveLength(1)
    expect(board.body.items[0].ship_path).toContain('/ship/')
  })

  it('운영자 이메일 계정은 켜고 끌 수 있다', async () => {
    const env = createTestEnv({ adminPassword: 'bootstrap-pass' })
    const admin = await loginAdmin(env, 'bootstrap-pass')
    const made = await env.call('POST', '/api/admin/admins', { email: 'ops@example.com', name: '김운영', password: 'password1' }, { cookie: admin })
    expect(made.status).toBe(201)
    const login = await env.call('POST', '/api/auth/admin', { email: 'ops@example.com', password: 'password1' })
    expect(login.status, JSON.stringify(login.body)).toBe(200)
    const acct = cookieOf(login, 'meta053_admin')
    expect(acct, login.headers.get('set-cookie') ?? '').toContain('meta053_admin=')
    expect((await env.call('GET', '/api/admin/nav-counts', undefined, { cookie: acct })).status).toBe(200)
    await env.call('PATCH', `/api/admin/admins/${made.body.id}`, { active: false }, { cookie: admin })
    expect((await env.call('POST', '/api/auth/admin', { email: 'ops@example.com', password: 'password1' })).status).toBe(401)
  })

  it('운영자 계정: 중복 이메일 409, 없는 계정 404, 자기 계정은 끌 수 없고 다른 운영자는 끄면 바로 로그아웃·기록이 남는다', async () => {
    const env = createTestEnv({ adminPassword: 'bootstrap-pass' })
    const admin = await loginAdmin(env, 'bootstrap-pass')
    const first = await env.call('POST', '/api/admin/admins', { email: 'lead@example.com', name: '이대표', password: 'password1' }, { cookie: admin })
    expect(first.status).toBe(201)
    const dup = await env.call('POST', '/api/admin/admins', { email: 'LEAD@example.com ', name: '중복', password: 'password1' }, { cookie: admin })
    expect(dup.status).toBe(409)
    expect(dup.body.error.code).toBe('EMAIL_TAKEN')
    const short = await env.call('POST', '/api/admin/admins', { email: 'short@example.com', name: '짧음', password: 'pass' }, { cookie: admin })
    expect(short.status).toBe(422)
    const second = await env.call('POST', '/api/admin/admins', { email: 'staff@example.com', name: '박직원', password: 'password2' }, { cookie: admin })
    expect(second.status).toBe(201)

    expect((await env.call('PATCH', '/api/admin/admins/99999', { active: false }, { cookie: admin })).status).toBe(404)

    const leadLogin = await env.call('POST', '/api/auth/admin', { email: 'lead@example.com', password: 'password1' })
    const lead = cookieOf(leadLogin, 'meta053_admin')
    const listed = await env.call('GET', '/api/admin/admins', undefined, { cookie: lead })
    expect(listed.body.current.id).toBe(first.body.id)
    const self = await env.call('PATCH', `/api/admin/admins/${first.body.id}`, { active: false }, { cookie: lead })
    expect(self.status).toBe(409)
    expect(self.body.error.code).toBe('SELF_DEACTIVATE')
    expect((await env.call('GET', '/api/admin/nav-counts', undefined, { cookie: lead })).status).toBe(200)

    const staffLogin = await env.call('POST', '/api/auth/admin', { email: 'staff@example.com', password: 'password2' })
    const staff = cookieOf(staffLogin, 'meta053_admin')
    expect((await env.call('GET', '/api/admin/nav-counts', undefined, { cookie: staff })).status).toBe(200)
    expect((await env.call('PATCH', `/api/admin/admins/${second.body.id}`, { active: false }, { cookie: lead })).status).toBe(200)
    expect((await env.call('GET', '/api/admin/nav-counts', undefined, { cookie: staff })).status).toBe(401)
    // 공용 비밀번호 세션(current = null)으로는 누구든 켜고 끌 수 있다
    expect((await env.call('PATCH', `/api/admin/admins/${second.body.id}`, { active: true }, { cookie: admin })).status).toBe(200)
    expect((await env.call('POST', '/api/auth/admin', { email: 'staff@example.com', password: 'password2' })).status).toBe(200)

    const logged = env.ctx.db.all<{ action: string }>(`SELECT action FROM activity_log WHERE action LIKE 'admin.%' ORDER BY id`)
    expect(logged.map((r) => r.action)).toEqual(['admin.created', 'admin.created', 'admin.deactivated', 'admin.activated'])
  })
})
