/**
 * 설정 화면에서 바꾸는 메일 발송(SMTP)·개인정보처리방침 값.
 * - 비밀번호는 응답·DB 원문·활동 기록 어디에도 남지 않는다(암호화해 저장)
 * - 실제 발송은 운영자 비밀번호 로그인이 켜져 있을 때만
 * - 화면 값을 지우면 환경 변수 값으로 돌아간다
 * - 다른 인스턴스(같은 DB)도 다음 요청에서 같은 값을 쓴다
 */
import { describe, expect, it } from 'vitest'
import type { MailMessage, MailResult, Mailer } from '../../server/context'
import { createApp, createContext } from '../../server/app'
import { createDemoMailer } from '../../server/services/mailer'
import { maskAccount, MAIL_SETTINGS_KEY, setMailerKit, syncMailSettings } from '../../server/services/site-settings'
import { getMeta } from '../../server/services/app-meta'
import type { MailSettingsView, PrivacySettings } from '../../shared/site-settings'
import { createTestEnv, type TestEnv } from '../helpers'

const PASS = 'smtp-Pass-7731!'
const USER = 'ops.mailer@studio1216.example.com'

async function login(env: TestEnv, password = 'secret-pass'): Promise<Record<string, string>> {
  const res = await env.call('POST', '/api/auth/login', { password })
  expect(res.status).toBe(200)
  return { cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] }
}

/** 보낸 메일을 모으는 가짜 SMTP 메일러를 설정 적용 경로에 끼웁니다. */
function fakeSmtpKit(env: TestEnv, results: MailResult[] = []) {
  const sent: MailMessage[] = []
  const smtp = (): Mailer => ({
    mode: 'smtp',
    async send(m) {
      sent.push(m)
      return results.shift() ?? { ok: true, mode: 'smtp', messageId: `fake-${sent.length}` }
    },
  })
  setMailerKit(env.ctx, {
    build: (cfg) => (cfg.mail.mode === 'smtp' ? smtp() : createDemoMailer(cfg.outboxDir, env.ctx.now)),
    smtp,
  })
  return sent
}

const fullSmtp = {
  mode: 'smtp',
  from: 'hello@studio1216.example.com',
  from_name: '스튜디오1216',
  smtp_host: 'smtp.example.com',
  smtp_port: 465,
  smtp_secure: true,
  smtp_auth: true,
  smtp_user: USER,
  smtp_pass: PASS,
}

describe('메일 발송 설정 — 저장과 적용', () => {
  it('처음에는 환경 변수 값(데모)을 보여 주고, 비밀번호는 저장됐는지만 알려 준다', async () => {
    const env = createTestEnv()
    const v = (await env.call('GET', '/api/admin/settings/mail')).body as MailSettingsView
    expect(v).toMatchObject({ source: 'env', mode: 'demo', requested_mode: 'demo', smtp_host: null, smtp_pass_set: false, admin_auth: false, updated_at: null })
    expect((await env.call('GET', '/api/admin/settings')).body.mail.source).toBe('env')
  })

  it('빠진 값은 칸별로 알려 준다(SMTP 서버·계정·비밀번호·발신 주소)', async () => {
    const env = createTestEnv({ adminPassword: 'secret-pass' })
    const h = await login(env)
    // 빈 칸은 한 번에 모두 알려 준다(발신 주소·이름·포트 포함)
    const a = await env.call('PUT', '/api/admin/settings/mail', { ...fullSmtp, from: '', from_name: ' ', smtp_port: 0, smtp_host: '', smtp_user: '', smtp_pass: '' }, h)
    expect(a.status).toBe(422)
    expect(Object.keys(a.body.error.fields).sort()).toEqual(['from', 'from_name', 'smtp_host', 'smtp_pass', 'smtp_port', 'smtp_user'])
    const b = await env.call('PUT', '/api/admin/settings/mail', { ...fullSmtp, smtp_host: 'https://smtp.example.com' }, h)
    expect(b.status).toBe(422)
    expect(b.body.error.fields.smtp_host).toContain('https://')
    const c = await env.call('PUT', '/api/admin/settings/mail', { ...fullSmtp, from: 'a@x.example, b@x.example' }, h)
    expect(c.status).toBe(422)
    expect(c.body.error.fields.from).toBeTruthy()
  })

  it('저장하면 바로 SMTP 로 바뀌고, 비밀번호는 응답·DB 원문·활동 기록 어디에도 없다', async () => {
    const env = createTestEnv({ adminPassword: 'secret-pass' })
    const sent = fakeSmtpKit(env)
    const h = await login(env)
    const res = await env.call('PUT', '/api/admin/settings/mail', fullSmtp, h)
    expect(res.status).toBe(200)
    const v = res.body as MailSettingsView
    expect(v).toMatchObject({ source: 'screen', mode: 'smtp', requested_mode: 'smtp', smtp_host: 'smtp.example.com', smtp_port: 465, smtp_secure: true, smtp_auth: true, smtp_pass_set: true, smtp_pass_unreadable: false })
    expect(v.smtp_user_hint).toBe(maskAccount(USER))
    expect(v.smtp_user_hint).not.toContain('mailer')

    // 실제로 쓰는 설정·메일러가 바뀌었다
    expect(env.ctx.mailer.mode).toBe('smtp')
    expect(env.ctx.config.mail).toMatchObject({ from: 'hello@studio1216.example.com', fromName: '스튜디오1216', smtp: { host: 'smtp.example.com', user: USER, pass: PASS } })
    expect((await env.call('GET', '/api/meta')).body.mail_mode).toBe('smtp')
    const s = (await env.call('GET', '/api/admin/settings', undefined, h)).body
    expect(s.mail).toMatchObject({ mode: 'smtp', source: 'screen', ready: true, setup_required: false })

    // 비밀번호 원문은 어디에도 없다
    const raw = getMeta(env.ctx.db, MAIL_SETTINGS_KEY)!
    expect(raw).not.toContain(PASS)
    expect(JSON.stringify(v)).not.toContain(PASS)
    expect(JSON.stringify(s)).not.toContain(PASS)
    expect(JSON.stringify(s)).not.toContain(USER)
    const activity = env.ctx.db.all<{ message: string; meta: string | null }>("SELECT message, meta FROM activity_log WHERE entity_type = 'settings'")
    expect(activity.length).toBe(1)
    expect(JSON.stringify(activity)).not.toContain(PASS)

    // 운영 경로의 발송도 새 메일러로 나간다
    await env.ctx.mailer.send({ from: env.ctx.config.mail.from, to: 'r@example.com', subject: 's', text: 't' })
    expect(sent.map((m) => m.to)).toEqual(['r@example.com'])
  })

  it('비밀번호·계정 칸을 비워 다시 저장하면 저장된 값을 그대로 쓴다. 계정을 끄면 둘 다 지운다', async () => {
    const env = createTestEnv({ adminPassword: 'secret-pass' })
    fakeSmtpKit(env)
    const h = await login(env)
    await env.call('PUT', '/api/admin/settings/mail', fullSmtp, h)
    const again = await env.call('PUT', '/api/admin/settings/mail', { ...fullSmtp, from_name: 'simfle 운영팀', smtp_user: '', smtp_pass: '' }, h)
    expect(again.status).toBe(200)
    expect(env.ctx.config.mail.smtp).toMatchObject({ user: USER, pass: PASS })
    expect(env.ctx.config.mail.fromName).toBe('simfle 운영팀')

    const off = await env.call('PUT', '/api/admin/settings/mail', { ...fullSmtp, smtp_auth: false, smtp_user: '', smtp_pass: '' }, h)
    expect(off.body).toMatchObject({ smtp_auth: false, smtp_pass_set: false, smtp_user_hint: null, mode: 'smtp' })
    expect(env.ctx.config.mail.smtp?.user).toBeUndefined()
  })

  it('운영자 비밀번호 로그인이 꺼진 배포에서는 SMTP 를 골라도 데모 발송이고, 테스트 메일도 보내지 않는다', async () => {
    const env = createTestEnv()
    const sent = fakeSmtpKit(env)
    const res = await env.call('PUT', '/api/admin/settings/mail', fullSmtp)
    expect(res.body).toMatchObject({ requested_mode: 'smtp', mode: 'demo', admin_auth: false })
    expect(env.ctx.mailer.mode).toBe('demo')
    const s = (await env.call('GET', '/api/admin/settings')).body
    expect(s.mail.setup_required).toBe(true)
    expect(s.mail.note).toContain('운영자 인증')
    const t = await env.call('POST', '/api/admin/settings/mail/test', { to: 'me@example.com' })
    expect(t.status).toBe(409)
    expect(t.body.error.code).toBe('AUTH_REQUIRED')
    expect(sent).toEqual([])
  })

  it('지우면 환경 변수 값과 처음 메일러로 돌아간다', async () => {
    const env = createTestEnv({ adminPassword: 'secret-pass' })
    const original = env.ctx.mailer
    const originalMail = env.ctx.config.mail
    fakeSmtpKit(env)
    const h = await login(env)
    await env.call('PUT', '/api/admin/settings/mail', fullSmtp, h)
    expect(env.ctx.mailer).not.toBe(original)
    const del = await env.call('DELETE', '/api/admin/settings/mail', undefined, h)
    expect(del.body).toMatchObject({ source: 'env', mode: 'demo' })
    expect(env.ctx.mailer).toBe(original)
    expect(env.ctx.config.mail).toBe(originalMail)
    expect(getMeta(env.ctx.db, MAIL_SETTINGS_KEY)).toBeNull()
  })

  it('SESSION_SECRET 이 바뀌어 비밀번호를 풀 수 없으면 데모로 남기고 다시 넣게 한다', async () => {
    const env = createTestEnv({ adminPassword: 'secret-pass' })
    fakeSmtpKit(env)
    await env.call('PUT', '/api/admin/settings/mail', fullSmtp, await login(env))
    // 같은 DB 를 다른 SESSION_SECRET 으로 여는 새 인스턴스
    const ctx2 = createContext({ db: env.ctx.db, config: { ...env.ctx.config, sessionSecret: 'rotated-secret' }, now: env.ctx.now })
    const app2 = createApp(ctx2)
    syncMailSettings(ctx2, { force: true })
    expect(ctx2.mailer.mode).toBe('demo')
    const login2 = await app2.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'secret-pass' }) })
    const cookie = (login2.headers.get('set-cookie') ?? '').split(';')[0]
    const v = (await (await app2.request('/api/admin/settings/mail', { headers: { cookie } })).json()) as MailSettingsView
    expect(v).toMatchObject({ smtp_pass_unreadable: true, mode: 'demo' })
    const s = await (await app2.request('/api/admin/settings', { headers: { cookie } })).json()
    expect(s.mail.note).toContain('비밀번호를 다시')
    const keep = await app2.request('/api/admin/settings/mail', { method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ ...fullSmtp, smtp_pass: '' }) })
    expect(keep.status).toBe(422)
    expect((await keep.json()).error.fields.smtp_pass).toContain('다시')
  })

  it('같은 DB 를 쓰는 다른 인스턴스도 다음 요청에서 저장한 값을 쓴다', async () => {
    const env = createTestEnv({ adminPassword: 'secret-pass' })
    fakeSmtpKit(env)
    const ctx2 = createContext({ db: env.ctx.db, config: { ...env.ctx.config, mail: { ...env.ctx.config.mail } }, now: env.ctx.now })
    const app2 = createApp(ctx2)
    expect((await (await app2.request('/api/meta')).json()).mail_mode).toBe('demo')
    await env.call('PUT', '/api/admin/settings/mail', { ...fullSmtp, smtp_auth: false }, await login(env))
    // 두 번째 인스턴스는 10초 간격이 지나거나 강제로 확인하면 맞춥니다.
    syncMailSettings(ctx2, { force: true })
    expect((await (await app2.request('/api/meta')).json()).mail_mode).toBe('smtp')
  })
})

describe('테스트 메일', () => {
  it('저장된 SMTP 로 고정 제목·본문 1통을 보내고 기록한다. 실패하면 서버 사유를 돌려준다', async () => {
    const env = createTestEnv({ adminPassword: 'secret-pass' })
    const sent = fakeSmtpKit(env, [{ ok: true, mode: 'smtp', messageId: 'm1' }, { ok: false, mode: 'smtp', permanent: false, error: '메일 서버 로그인(SMTP 인증)에 실패했어요.' }])
    const h = await login(env)
    // 발송 방식이 데모여도 테스트 메일은 SMTP 로 보냅니다(실제 발송을 켜기 전 확인용).
    await env.call('PUT', '/api/admin/settings/mail', { ...fullSmtp, mode: 'demo' }, h)
    expect(env.ctx.mailer.mode).toBe('demo')
    const ok = await env.call('POST', '/api/admin/settings/mail/test', { to: 'me@example.com' }, h)
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ ok: true, to: 'me@example.com' })
    expect(sent[0]).toMatchObject({ to: 'me@example.com', from: 'hello@studio1216.example.com', subject: 'simfle 메일 발송 테스트' })
    const bad = await env.call('POST', '/api/admin/settings/mail/test', { to: 'me@example.com' }, h)
    expect(bad.body).toMatchObject({ ok: false, message: expect.stringContaining('SMTP 인증') })
    const actions = env.ctx.db.all<{ action: string }>("SELECT action FROM activity_log WHERE entity_type = 'settings' ORDER BY id").map((r) => r.action)
    expect(actions).toEqual(['settings.mail', 'settings.mail_test', 'settings.mail_test_failed'])
  })

  it('받을 주소는 1개만, SMTP 서버가 없으면 보내지 않고, 10분에 5번까지만 보낸다', async () => {
    const env = createTestEnv({ adminPassword: 'secret-pass' })
    fakeSmtpKit(env)
    const h = await login(env)
    expect((await env.call('POST', '/api/admin/settings/mail/test', { to: 'me@example.com' }, h)).body.error.code).toBe('SMTP_NOT_SET')
    await env.call('PUT', '/api/admin/settings/mail', { ...fullSmtp, smtp_auth: false }, h)
    expect((await env.call('POST', '/api/admin/settings/mail/test', { to: 'a@example.com, b@example.com' }, h)).status).toBe(422)
    const codes: number[] = []
    for (let i = 0; i < 4; i++) codes.push((await env.call('POST', '/api/admin/settings/mail/test', { to: 'me@example.com' }, h)).status)
    expect(codes).toEqual([200, 200, 200, 429])
  })

  it('로그인하지 않으면 설정을 보거나 바꿀 수 없다', async () => {
    const env = createTestEnv({ adminPassword: 'secret-pass' })
    for (const [m, p] of [
      ['GET', '/api/admin/settings/mail'],
      ['PUT', '/api/admin/settings/mail'],
      ['DELETE', '/api/admin/settings/mail'],
      ['POST', '/api/admin/settings/mail/test'],
      ['GET', '/api/admin/settings/privacy'],
      ['PUT', '/api/admin/settings/privacy'],
    ] as const) {
      expect((await env.call(m, p, m === 'GET' || m === 'DELETE' ? undefined : {})).status, `${m} ${p}`).toBe(401)
    }
  })
})

describe('개인정보처리방침 값', () => {
  const filled: PrivacySettings = {
    officer_name: '김담당',
    officer_email: 'privacy@studio1216.example.com',
    officer_phone: '053-123-4567',
    effective_date: '2027-01-01',
    analyze_retention: '요청일로부터 30일',
    entrust: '없음',
    overseas: 'Vercel Inc.(미국) — 서비스 운영 서버\n보유 기간: 위탁 계약 종료 시까지',
  }

  it('처음에는 모두 비어 있고(화면에는 확정 시 교체 예정), 저장하면 공개 화면 값이 바뀐다', async () => {
    const env = createTestEnv({ adminPassword: 'secret-pass' })
    const empty = (await env.call('GET', '/api/public/privacy')).body as PrivacySettings
    expect(Object.values(empty).every((v) => v === null)).toBe(true)
    const h = await login(env)
    const res = await env.call('PUT', '/api/admin/settings/privacy', { ...filled, analyze_retention: '   ' }, h)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ ...filled, analyze_retention: null, updated_by: '운영자' })
    const pub = (await env.call('GET', '/api/public/privacy')).body
    expect(pub).toEqual({ ...filled, analyze_retention: null })
    expect(pub).not.toHaveProperty('updated_by')
    expect(env.ctx.db.get<{ message: string }>("SELECT message FROM activity_log WHERE action = 'settings.privacy'")?.message).toContain('7칸 중 6칸')
  })

  it('형식이 맞지 않는 값은 칸별로 알려 준다', async () => {
    const env = createTestEnv({ adminPassword: 'secret-pass' })
    const h = await login(env)
    const res = await env.call('PUT', '/api/admin/settings/privacy', { ...filled, officer_email: 'not-mail', officer_phone: '전화 주세요', effective_date: '2027-13-45' }, h)
    expect(res.status).toBe(422)
    expect(Object.keys(res.body.error.fields).sort()).toEqual(['effective_date', 'officer_email', 'officer_phone'])
  })
})

describe('maskAccount', () => {
  it('앞 두 글자와 도메인만 남긴다', () => {
    expect(maskAccount('ops.mailer@studio.co.kr')).toBe('op***@studio.co.kr')
    expect(maskAccount('ab@x.kr')).toBe('a***@x.kr')
    expect(maskAccount('apikey')).toBe('ap***')
    expect(maskAccount(null)).toBeNull()
  })
})
