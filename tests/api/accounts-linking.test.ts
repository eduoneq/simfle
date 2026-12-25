/**
 * 계정 빈틈 — 광고주 초대가 기존 광고주(요청·캠페인)에 이어지는지, 다시 초대, 재설정 링크(만료·한 번만 사용), 인플루언서 비밀번호 찾기.
 */
import { existsSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cookieFrom, createTestEnv, sampleRequest, type TestEnv } from '../helpers'

const ADMIN_PASSWORD = 'admin-secret-1'
const HOUR = 60 * 60 * 1000

async function adminCookie(env: TestEnv) {
  const res = await env.call('POST', '/api/auth/login', { password: ADMIN_PASSWORD })
  expect(res.status).toBe(200)
  return cookieFrom(res, 'meta053_session')
}

/** 공개 폼 요청 1건을 보내고 승인해 캠페인까지 만듭니다. */
async function requestWithCampaign(env: TestEnv, admin: string, overrides: Partial<typeof sampleRequest> = {}) {
  const created = await env.call('POST', '/api/public/requests', { ...sampleRequest, ...overrides })
  expect(created.status).toBe(201)
  const requestId = Number(String(created.body.code).replace('REQ-', ''))
  const approved = await env.call('POST', `/api/admin/requests/${requestId}/approve`, {}, { cookie: admin })
  expect(approved.status).toBe(200)
  const advertiserId = env.ctx.db.get<{ advertiser_id: number }>('SELECT advertiser_id FROM campaign_requests WHERE id = ?', [requestId])!.advertiser_id
  return { requestId, campaignId: approved.body.campaign_id as number, advertiserId }
}

const tokenOf = (path: string) => String(path).split('/').pop()!

describe('광고주 초대 — 기존 광고주 연결', () => {
  it('이메일이 같은(대소문자 무시) 기존 광고주에 연결하고, 광고주 홈에 기존 요청·캠페인이 보인다', async () => {
    const env = createTestEnv({ adminPassword: ADMIN_PASSWORD })
    const admin = await adminCookie(env)
    const { requestId, campaignId, advertiserId } = await requestWithCampaign(env, admin)

    const invite = await env.call('POST', '/api/admin/advertisers', { email: 'Owner@Test-Brand.example.com', company_name: '테스트브랜드(주)' }, { cookie: admin })
    expect(invite.status, JSON.stringify(invite.body)).toBe(201)
    expect(invite.body.reinvited).toBe(false)
    expect(invite.body.linked).toEqual({ advertiser_id: advertiserId, company_name: '테스트브랜드', requests: 1, campaigns: 1 })
    expect(invite.body.expires_at).toBe(new Date(env.clock.now.getTime() + 7 * 24 * HOUR).toISOString())
    expect(typeof invite.body.draft_id).toBe('number')
    // 새 광고주 행을 만들지 않습니다.
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM advertisers')!.n).toBe(1)

    const joined = await env.call('POST', '/api/client/invite', { token: tokenOf(invite.body.path), password: 'password1' })
    expect(joined.status).toBe(200)
    const client = cookieFrom(joined, 'meta053_client')
    const dash = await env.call('GET', '/api/client/dashboard', undefined, { cookie: client })
    expect(dash.body.requests.map((r: { id: number }) => r.id)).toEqual([requestId])
    expect((await env.call('GET', `/api/client/campaigns/${campaignId}`, undefined, { cookie: client })).status).toBe(200)

    // 계정 목록에도 연결된 요청·캠페인 수가 보입니다.
    const list = await env.call('GET', '/api/admin/advertisers', undefined, { cookie: admin })
    expect(list.body.items[0]).toMatchObject({ advertiser_id: advertiserId, requests: 1, campaigns: 1, password_set: 1 })
  })

  it('이메일이 없으면 회사명이 정확히 같은 광고주가 하나뿐일 때만 연결하고, 여럿이거나 없으면 새로 만든다', async () => {
    const env = createTestEnv({ adminPassword: ADMIN_PASSWORD })
    const admin = await adminCookie(env)
    const one = await requestWithCampaign(env, admin, { company_name: '하나브랜드', email: 'a@hana.example.com' })
    const linked = await env.call('POST', '/api/admin/advertisers', { email: 'new@hana.example.com', company_name: '하나브랜드' }, { cookie: admin })
    expect(linked.status).toBe(201)
    expect(linked.body.linked).toMatchObject({ advertiser_id: one.advertiserId, requests: 1, campaigns: 1 })
    // 비어 있던 이메일만 채우고, 있던 이메일은 바꾸지 않습니다.
    expect(env.ctx.db.get<{ email: string }>('SELECT email FROM advertisers WHERE id = ?', [one.advertiserId])!.email).toBe('a@hana.example.com')

    // 같은 회사명의 광고주가 둘(담당자 다름) → 어느 쪽인지 모르므로 새로 만듭니다.
    await env.call('POST', '/api/public/requests', { ...sampleRequest, company_name: '두개브랜드', contact_name: '김일', email: 'one@two.example.com' })
    await env.call('POST', '/api/public/requests', { ...sampleRequest, company_name: '두개브랜드', contact_name: '김이', email: 'two@two.example.com' })
    const before = env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM advertisers')!.n
    const fresh = await env.call('POST', '/api/admin/advertisers', { email: 'boss@two.example.com', company_name: '두개브랜드' }, { cookie: admin })
    expect(fresh.status).toBe(201)
    expect(fresh.body.linked).toBeNull()
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM advertisers')!.n).toBe(before + 1)
  })

  it('운영자가 고른 광고주(advertiser_id)에 연결하고, 이미 계정이 있거나 샘플이면 막는다', async () => {
    const env = createTestEnv({ adminPassword: ADMIN_PASSWORD })
    const admin = await adminCookie(env)
    const target = await requestWithCampaign(env, admin, { company_name: '고른브랜드', email: 'picked@brand.example.com' })

    const companies = await env.call('GET', '/api/admin/advertisers/companies', undefined, { cookie: admin })
    expect(companies.status).toBe(200)
    expect(companies.body.items).toEqual([
      expect.objectContaining({ id: target.advertiserId, company_name: '고른브랜드', email: 'picked@brand.example.com', requests: 1, campaigns: 1, has_account: 0 }),
    ])

    // 이메일·회사명이 달라도 고른 광고주에 연결합니다. 회사명을 비우면 광고주의 회사명을 씁니다.
    const invite = await env.call('POST', '/api/admin/advertisers', { email: 'ceo@other.example.com', advertiser_id: target.advertiserId }, { cookie: admin })
    expect(invite.status, JSON.stringify(invite.body)).toBe(201)
    expect(invite.body.linked).toMatchObject({ advertiser_id: target.advertiserId, company_name: '고른브랜드' })
    expect(invite.body.company_name).toBe('고른브랜드')

    const taken = await env.call('POST', '/api/admin/advertisers', { email: 'second@other.example.com', advertiser_id: target.advertiserId }, { cookie: admin })
    expect(taken.status).toBe(409)
    expect(taken.body.error).toMatchObject({ code: 'ADVERTISER_HAS_ACCOUNT', message: '이 광고주에는 이미 계정이 있어요.' })
    const after = await env.call('GET', '/api/admin/advertisers/companies', undefined, { cookie: admin })
    expect(after.body.items[0].has_account).toBe(1)

    const now = env.ctx.now().toISOString()
    const sample = env.ctx.db.insert(`INSERT INTO advertisers (company_name, contact_name, phone, email, is_sample, created_at) VALUES ('샘플', '샘플', '010-0000-0000', NULL, 1, ?)`, [now])
    const sampled = await env.call('POST', '/api/admin/advertisers', { email: 'x@sample.example.com', advertiser_id: sample }, { cookie: admin })
    expect(sampled.status).toBe(422)
    const missing = await env.call('POST', '/api/admin/advertisers', { email: 'y@sample.example.com', advertiser_id: 99999 }, { cookie: admin })
    expect(missing.status).toBe(404)
    // 고르지도 않고 회사명도 없으면 422
    const noName = await env.call('POST', '/api/admin/advertisers', { email: 'z@sample.example.com' }, { cookie: admin })
    expect(noName.status).toBe(422)
    expect(noName.body.error.fields).toMatchObject({ company_name: '회사명을 입력해 주세요.' })
  })
})

describe('광고주 다시 초대', () => {
  it('비밀번호를 정하기 전이면 링크·만료일·메일 초안을 새로 만들고 이전 링크는 무효, 정한 뒤에는 409', async () => {
    const env = createTestEnv({ adminPassword: ADMIN_PASSWORD })
    let admin = await adminCookie(env)
    const first = await env.call('POST', '/api/admin/advertisers', { email: 'again@brand.example.com', company_name: '다시브랜드' }, { cookie: admin })
    expect(first.status).toBe(201)

    env.clock.advance(8 * 24 * HOUR) // 첫 링크가 만료된 뒤(운영자 세션도 만료되므로 다시 로그인)
    admin = await adminCookie(env)
    const second = await env.call('POST', '/api/admin/advertisers', { email: 'again@brand.example.com', company_name: '다시브랜드' }, { cookie: admin })
    expect(second.status, JSON.stringify(second.body)).toBe(200)
    expect(second.body.reinvited).toBe(true)
    expect(second.body.id).toBe(first.body.id)
    expect(second.body.path).not.toBe(first.body.path)
    expect(second.body.expires_at).toBe(new Date(env.clock.now.getTime() + 7 * 24 * HOUR).toISOString())
    expect(second.body.draft_id).not.toBe(first.body.draft_id)
    // 보내지 않은 첫 초안(만료될 링크)은 지우고 새 초안만 남깁니다.
    const drafts = env.ctx.db.all<{ id: number; subject: string; body: string }>("SELECT id, subject, body FROM email_drafts WHERE to_email = 'again@brand.example.com' ORDER BY id")
    expect(drafts.map((d) => d.id)).toEqual([second.body.draft_id])
    expect(drafts[0].body).toContain(second.body.path)
    expect(env.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'email.deleted' AND entity_id = ?", [first.body.draft_id])!.n).toBe(1)
    // 광고주 행은 하나 그대로(다시 초대가 새 광고주를 만들지 않음)
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM advertisers')!.n).toBe(1)

    const old = await env.call('POST', '/api/client/invite', { token: tokenOf(first.body.path), password: 'password1' })
    expect(old.status).toBe(400)
    expect(old.body.error.code).toBe('INVITE_EXPIRED')
    const ok = await env.call('POST', '/api/client/invite', { token: tokenOf(second.body.path), password: 'password1' })
    expect(ok.status).toBe(200)

    const taken = await env.call('POST', '/api/admin/advertisers', { email: 'AGAIN@brand.example.com', company_name: '다시브랜드' }, { cookie: admin })
    expect(taken.status).toBe(409)
    expect(taken.body.error).toMatchObject({ code: 'EMAIL_TAKEN', message: '이미 쓰고 있는 이메일이에요.' })
  })

  it('다시 초대할 때 고른 광고주로 연결을 바꿀 수 있고, 사용 중지된 초대 계정은 다시 켠다', async () => {
    const env = createTestEnv({ adminPassword: ADMIN_PASSWORD })
    const admin = await adminCookie(env)
    const first = await env.call('POST', '/api/admin/advertisers', { email: 'relink@brand.example.com', company_name: '처음이름' }, { cookie: admin })
    expect(first.body.linked).toBeNull()
    await env.call('PATCH', `/api/admin/advertisers/${first.body.id}`, { active: false }, { cookie: admin })
    const target = await requestWithCampaign(env, admin, { company_name: '진짜브랜드', email: 'real@brand.example.com' })

    const again = await env.call('POST', '/api/admin/advertisers', { email: 'relink@brand.example.com', advertiser_id: target.advertiserId }, { cookie: admin })
    expect(again.status, JSON.stringify(again.body)).toBe(200)
    expect(again.body.reinvited).toBe(true)
    expect(again.body.linked).toMatchObject({ advertiser_id: target.advertiserId, requests: 1, campaigns: 1 })
    const row = env.ctx.db.get<{ advertiser_id: number; active: number }>('SELECT advertiser_id, active FROM advertiser_accounts WHERE id = ?', [first.body.id])!
    expect(row).toEqual({ advertiser_id: target.advertiserId, active: 1 })
  })
})

describe('광고주 비밀번호 재설정 링크', () => {
  it('24시간짜리 링크와 메일 초안을 만들고, 한 번 쓰면 무효, 24시간이 지나면 만료', async () => {
    const env = createTestEnv({ adminPassword: ADMIN_PASSWORD })
    let admin = await adminCookie(env)
    const invite = await env.call('POST', '/api/admin/advertisers', { email: 'reset@brand.example.com', company_name: '재설정브랜드' }, { cookie: admin })

    // 비밀번호를 정하기 전에는 재설정이 아니라 다시 초대
    const early = await env.call('POST', `/api/admin/advertisers/${invite.body.id}/reset`, {}, { cookie: admin })
    expect(early.status).toBe(409)
    expect(early.body.error.code).toBe('PASSWORD_NOT_SET')

    await env.call('POST', '/api/client/invite', { token: tokenOf(invite.body.path), password: 'old-password1' })
    const reset = await env.call('POST', `/api/admin/advertisers/${invite.body.id}/reset`, {}, { cookie: admin })
    expect(reset.status, JSON.stringify(reset.body)).toBe(200)
    expect(reset.body.path).toMatch(/^\/client\/invite\//)
    expect(reset.body.expires_at).toBe(new Date(env.clock.now.getTime() + 24 * HOUR).toISOString())
    const draft = env.ctx.db.get<{ subject: string; body: string; status: string }>('SELECT subject, body, status FROM email_drafts WHERE id = ?', [reset.body.draft_id])!
    expect(draft).toMatchObject({ subject: '[simfle] 광고주 계정 비밀번호 재설정', status: 'draft' })
    expect(draft.body).toContain(reset.body.path)

    // 저장하기 전에는 지금 비밀번호도 그대로 됩니다.
    expect((await env.call('POST', '/api/client/login', { email: 'reset@brand.example.com', password: 'old-password1' })).status).toBe(200)
    const used = await env.call('POST', '/api/client/invite', { token: tokenOf(reset.body.path), password: 'new-password1' })
    expect(used.status).toBe(200)
    expect((await env.call('POST', '/api/client/login', { email: 'reset@brand.example.com', password: 'new-password1' })).status).toBe(200)
    expect((await env.call('POST', '/api/client/login', { email: 'reset@brand.example.com', password: 'old-password1' })).status).toBe(401)
    const reused = await env.call('POST', '/api/client/invite', { token: tokenOf(reset.body.path), password: 'third-password1' })
    expect(reused.status).toBe(400)
    expect(reused.body.error.code).toBe('INVITE_EXPIRED')

    const late = await env.call('POST', `/api/admin/advertisers/${invite.body.id}/reset`, {}, { cookie: admin })
    env.clock.advance(24 * HOUR + 1000)
    const expired = await env.call('POST', '/api/client/invite', { token: tokenOf(late.body.path), password: 'third-password1' })
    expect(expired.status).toBe(400)
    expect(expired.body.error.code).toBe('INVITE_EXPIRED')

    // 사용 중지된 계정은 링크를 만들지 않습니다.
    admin = await adminCookie(env)
    await env.call('PATCH', `/api/admin/advertisers/${invite.body.id}`, { active: false }, { cookie: admin })
    expect((await env.call('POST', `/api/admin/advertisers/${invite.body.id}/reset`, {}, { cookie: admin })).status).toBe(409)
    expect((await env.call('POST', '/api/admin/advertisers/99999/reset', {}, { cookie: admin })).status).toBe(404)
  })
})

describe('인플루언서 재설정', () => {
  it('운영자가 만든 링크는 24시간, 한 번 쓰면 무효이고 계정이 없으면 404', async () => {
    const env = createTestEnv({ adminPassword: ADMIN_PASSWORD })
    let admin = await adminCookie(env)
    const reg = await env.call('POST', '/api/influencer/register', { email: 'inf.reset@example.com', password: 'password1', handle: 'infreset', display_name: '재설정' })
    expect(reg.status).toBe(201)

    const lookup = await env.call('GET', `/api/admin/influencer-accounts?influencer_id=${reg.body.influencer_id}`, undefined, { cookie: admin })
    expect(lookup.status).toBe(200)
    expect(lookup.body.account).toMatchObject({ id: reg.body.id, email: 'inf.reset@example.com', active: 1, password_set: 1 })
    expect(lookup.body.account).not.toHaveProperty('password_hash')
    expect(lookup.body.account).not.toHaveProperty('reset_token')
    const none = await env.call('GET', '/api/admin/influencer-accounts?influencer_id=99999', undefined, { cookie: admin })
    expect(none.body.account).toBeNull()
    expect((await env.call('POST', '/api/admin/influencer-accounts/99999/reset', {}, { cookie: admin })).status).toBe(404)

    const link = await env.call('POST', `/api/admin/influencer-accounts/${reg.body.id}/reset`, {}, { cookie: admin })
    expect(link.status).toBe(200)
    expect(link.body.path).toMatch(/^\/influencer\/reset\//)
    expect(link.body.expires_at).toBe(new Date(env.clock.now.getTime() + 24 * HOUR).toISOString())
    env.clock.advance(23 * HOUR)
    const ok = await env.call('POST', '/api/influencer/password/reset', { token: tokenOf(link.body.path), password: 'password2' })
    expect(ok.status).toBe(200)
    const reused = await env.call('POST', '/api/influencer/password/reset', { token: tokenOf(link.body.path), password: 'password3' })
    expect(reused.status).toBe(400)
    expect(reused.body.error.code).toBe('RESET_EXPIRED')

    admin = await adminCookie(env)
    const link2 = await env.call('POST', `/api/admin/influencer-accounts/${reg.body.id}/reset`, {}, { cookie: admin })
    expect(link2.status).toBe(200)
    env.clock.advance(24 * HOUR + 1000)
    const expired = await env.call('POST', '/api/influencer/password/reset', { token: tokenOf(link2.body.path), password: 'password3' })
    expect(expired.status).toBe(400)
    expect(expired.body.error.code).toBe('RESET_EXPIRED')
  })

  it('비밀번호 찾기는 계정 유무와 관계없이 같은 응답이고, 데모 모드면 발송함에만 남기며 링크는 1시간', async () => {
    const env = createTestEnv({ adminPassword: ADMIN_PASSWORD })
    const reg = await env.call('POST', '/api/influencer/register', { email: 'forgot@example.com', password: 'password1', handle: 'forgotme' })
    expect(reg.status).toBe(201)
    const outbox = env.ctx.config.outboxDir
    const mails = () => (existsSync(outbox) ? readdirSync(outbox).filter((f) => f.endsWith('.eml')).length : 0)

    const missing = await env.call('POST', '/api/influencer/password/forgot', { email: 'nobody@example.com' })
    const found = await env.call('POST', '/api/influencer/password/forgot', { email: 'Forgot@Example.com' })
    expect(missing.status).toBe(200)
    expect(found.status).toBe(200)
    expect(found.body).toEqual(missing.body)
    expect(found.body).toEqual({ ok: true, mail_mode: 'demo', expires_in_minutes: 60 })
    expect(mails()).toBe(1) // 있는 계정에만 데모 발송(실제로는 나가지 않음)

    const row = env.ctx.db.get<{ reset_token: string; reset_expires_at: string }>('SELECT reset_token, reset_expires_at FROM influencer_accounts WHERE id = ?', [reg.body.id])!
    expect(row.reset_expires_at).toBe(new Date(env.clock.now.getTime() + HOUR).toISOString())
    const log = env.ctx.db.get<{ message: string; meta: string }>("SELECT message, meta FROM activity_log WHERE action = 'influencer.reset_requested' ORDER BY id DESC LIMIT 1")!
    expect(log.message).toContain('데모')
    expect(log.meta).not.toContain(row.reset_token)

    env.clock.advance(HOUR + 1000)
    const expired = await env.call('POST', '/api/influencer/password/reset', { token: row.reset_token, password: 'password2' })
    expect(expired.status).toBe(400)
    expect(expired.body.error.code).toBe('RESET_EXPIRED')

    // 같은 계정에는 1시간에 3번까지만 메일을 보냅니다(응답은 그대로).
    for (let i = 0; i < 3; i++) await env.call('POST', '/api/influencer/password/forgot', { email: 'forgot@example.com' })
    expect(mails()).toBe(4)
    const capped = await env.call('POST', '/api/influencer/password/forgot', { email: 'forgot@example.com' })
    expect(capped.body).toEqual(missing.body)
    expect(mails()).toBe(4)
  })
})
