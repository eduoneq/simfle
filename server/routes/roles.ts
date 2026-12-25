/** 인플루언서·광고주·운영자 계정 API. 역할 쿠키가 아니면 401. */
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppContext } from '../context.js'
import { josa } from '../../shared/text.js'
import { AppError, notFound, readJsonBody, validate } from '../http.js'
import { createLoginFailureBudget, rateLimit } from '../auth.js'
import { clientKey } from './public.js'
import {
  acceptAdvertiserInvite,
  createAdminAccount,
  influencerProfile,
  influencerAccountFor,
  inviteAdvertiser,
  issueAdvertiserReset,
  issueInfluencerReset,
  listAdminAccounts,
  listAdvertiserAccounts,
  listAdvertiserCompanies,
  loginAdminAccount,
  loginRole,
  logoutRole,
  namedAdminSession,
  registerInfluencer,
  requestInfluencerReset,
  requireClient,
  requireInfluencer,
  resetInfluencerPassword,
  setAdminActive,
  setAdvertiserActive,
  updateClientProfile,
  updateInfluencerProfile,
} from '../services/accounts.js'
import { clientReview, clientShip, clientStatus, importTrackingCsv, influencerView, listCampaignFulfillment } from '../services/fulfillment.js'
import { updateParticipation } from '../services/campaigns.js'
import { logActivity } from '../services/activity.js'
import { seoulDateString } from '../services/time.js'

const password = z.string().min(8).max(100)
const email = z.string().trim().email().max(200)
// 로그인은 가입 규칙(8자 이상)을 다시 검사하지 않습니다 — 짧거나 틀린 비밀번호는 모두 같은 401 문장으로 답합니다.
const loginEmail = z.string().trim().min(1, '이메일을 입력해 주세요.').max(200, '이메일 또는 비밀번호가 올바르지 않아요.').email('이메일 형식을 확인해 주세요.')
const loginPassword = z.string().min(1, '비밀번호를 입력해 주세요.').max(200, '이메일 또는 비밀번호가 올바르지 않아요.')
const loginBody = z.object({ email: loginEmail, password: loginPassword })

/**
 * 계정 정보 칸 — 길이·형식 오류를 칸 이름이 든 해요체 문장으로 돌려줍니다
 * (zod 기본 문장 'string이 너무 큽니다: 20문자 이하여야 합니다'가 화면에 나가지 않게). 칸 이름은 화면 라벨과 같습니다.
 */
const profileText = (label: string, max: number) =>
  z.string({ error: `${josa(label, '을/를')} 글자로 입력해 주세요.` }).trim().max(max, `${josa(label, '은/는')} ${max}자까지 넣을 수 있어요.`)

/** 광고주 계정 정보(PATCH /api/client/me) 칸별 최대 글자 수 — 화면 입력칸 maxLength 와 같게 둡니다. */
export const CLIENT_PROFILE_MAX = { company_name: 100, business_number: 20, contact_name: 50, tax_email: 200, phone: 20 } as const
/** 이메일 운영자 로그인 전체 실패 한도 — 10분에 30번 (접속 주소와 관계없이, 공용 비밀번호 로그인과는 따로) */
const ADMIN_ACCOUNT_FAILURE_WINDOW_MS = 10 * 60 * 1000
const ADMIN_ACCOUNT_FAILURE_MAX = 30

export function roleRoutes(ctx: AppContext) {
  const r = new Hono()
  const limit = rateLimit({ windowMs: 60_000, max: 10, key: (c) => `acct:${clientKey(c, ctx.config.trustProxy)}` })

  const adminFailures = createLoginFailureBudget(ctx, { windowMs: ADMIN_ACCOUNT_FAILURE_WINDOW_MS, max: ADMIN_ACCOUNT_FAILURE_MAX })
  r.post('/auth/admin', limit, async (c) => {
    const body = validate(loginBody, await readJsonBody(c))
    const wait = adminFailures.blockedFor()
    if (wait > 0) {
      const minutes = Math.max(1, Math.ceil(wait / 60_000))
      throw new AppError(429, 'LOGIN_LOCKED', `운영자 계정 로그인 실패가 너무 많아 잠시 막았어요. 약 ${minutes}분 뒤 다시 시도해 주세요.`, undefined, {
        retry_after_seconds: Math.ceil(wait / 1000),
      })
    }
    try {
      loginAdminAccount(c, ctx, body.email, body.password)
    } catch (err) {
      if (err instanceof AppError && err.status === 401) adminFailures.recordFailure()
      throw err
    }
    return c.json({ authenticated: true, role: 'admin' })
  })
  r.post('/influencer/register', limit, async (c) => {
    const body = validate(z.object({ email, password, handle: z.string().trim().max(80).optional(), display_name: z.string().trim().max(50).optional() }), await readJsonBody(c))
    return c.json(registerInfluencer(c, ctx, body), 201)
  })
  r.post('/influencer/login', limit, async (c) => {
    const body = validate(loginBody, await readJsonBody(c))
    loginRole(c, ctx, 'influencer', body.email, body.password)
    return c.json({ authenticated: true, role: 'influencer' })
  })
  r.post('/influencer/logout', (c) => { logoutRole(c, ctx, 'influencer'); return c.json({ ok: true }) })
  r.get('/influencer/session', (c) => {
    try { requireInfluencer(c, ctx); return c.json({ authenticated: true }) } catch { return c.json({ authenticated: false }) }
  })
  // 응답은 계정 유무와 관계없이 같습니다({ ok, mail_mode, expires_in_minutes }). mail_mode 가 demo 면 메일은 실제로 나가지 않습니다.
  r.post('/influencer/password/forgot', limit, async (c) => {
    const body = validate(z.object({ email: z.string({ error: '이메일을 입력해 주세요.' }).trim().min(1, '이메일을 입력해 주세요.').max(200, '이메일 형식을 확인해 주세요.').email('이메일 형식을 확인해 주세요.') }), await readJsonBody(c))
    return c.json(await requestInfluencerReset(ctx, body.email))
  })
  r.post('/influencer/password/reset', async (c) => {
    const body = validate(z.object({ token: z.string().min(10), password }), await readJsonBody(c))
    resetInfluencerPassword(ctx, body.token, body.password)
    return c.json({ ok: true })
  })
  r.get('/influencer/me', (c) => c.json(influencerProfile(ctx, requireInfluencer(c, ctx).id)))
  r.patch('/influencer/me', async (c) => {
    const account = requireInfluencer(c, ctx)
    const body = validate(z.object({
      phone: profileText('휴대폰 번호', 20).optional(),
      recipient_name: profileText('받는 분', 40).optional(),
      address1: profileText('주소', 200).optional(),
      address2: profileText('상세 주소', 200).optional(),
      memo: profileText('배송 요청사항', 200).optional(),
      instagram: profileText('인스타그램', 80).optional(),
      youtube: profileText('유튜브', 200).optional(),
      blog: profileText('블로그', 200).optional(),
      threads: profileText('스레드', 80).optional(),
      followers: z
        .number({ error: '팔로워 수는 숫자로 입력해 주세요.' })
        .int('팔로워 수는 정수로 입력해 주세요.')
        .min(0, '팔로워 수는 0 이상이어야 해요.')
        .max(100_000_000, '팔로워 수는 100,000,000 이하여야 해요.')
        .optional(),
    }), await readJsonBody(c))
    return c.json(updateInfluencerProfile(ctx, account.id, body))
  })
  r.get('/influencer/dashboard', (c) => {
    const account = requireInfluencer(c, ctx)
    if (!account.influencer_id) return c.json({ items: [] })
    // post_status · post_rejection_reason: 가장 최근에 제출한 게시물(post_submissions 의 마지막 행)의 검수 상태와 반려 사유.
    // 제출한 게시물이 없으면 둘 다 null, 마지막 제출이 반려가 아니면 사유는 null 입니다(다시 제출하면 이전 사유는 보이지 않음).
    const items = ctx.db.all(
      `SELECT p.id, p.stage, p.updated_at, c.id AS campaign_id, c.name, c.product_name, c.recruit_deadline, s.id AS shipment_id, s.status AS shipment_status, s.access_token,
              (SELECT ps.status FROM post_submissions ps WHERE ps.participation_id = p.id ORDER BY ps.id DESC LIMIT 1) AS post_status,
              (SELECT ps.rejection_reason FROM post_submissions ps WHERE ps.participation_id = p.id ORDER BY ps.id DESC LIMIT 1) AS post_rejection_reason
         FROM participations p JOIN campaigns c ON c.id = p.campaign_id
         LEFT JOIN shipments s ON s.participation_id = p.id
        WHERE p.influencer_id = ? ORDER BY p.id DESC`,
      [account.influencer_id],
    )
    return c.json({ items })
  })
  r.get('/influencer/participations/:id', (c) => {
    const account = requireInfluencer(c, ctx)
    const row = ownedParticipation(ctx, account.influencer_id, Number(c.req.param('id')))
    const ship = ctx.db.get<{ access_token: string }>('SELECT access_token FROM shipments WHERE participation_id = ?', [row.id])
    if (!ship) throw new AppError(409, 'NOT_SELECTED', '선정된 뒤에 배송지를 입력할 수 있어요.')
    return c.json(influencerView(ctx, ship.access_token))
  })
  r.post('/influencer/campaigns/:id/apply', async (c) => {
    const account = requireInfluencer(c, ctx)
    if (!account.influencer_id) throw new AppError(409, 'PROFILE', '프로필을 먼저 저장해 주세요.')
    const body = validate(z.object({
      followers: z.number().int().min(0),
      ad_consent: z.literal(true),
      age_confirmed: z.boolean().optional(),
    }), await readJsonBody(c))
    const campaign = ctx.db.get<{ id: number; is_open: number; alcohol: number; recruit_deadline: string | null; status: string }>('SELECT id, is_open, alcohol, recruit_deadline, status FROM campaigns WHERE id = ?', [Number(c.req.param('id'))])
    if (!campaign || !campaign.is_open) throw new AppError(404, 'NOT_FOUND', '모집이 끝났거나 없는 캠페인이에요.')
    const today = seoulDateString(ctx.now())
    if (campaign.recruit_deadline && campaign.recruit_deadline < today) throw new AppError(409, 'RECRUIT_CLOSED', '모집이 끝난 캠페인이에요.')
    if (campaign.alcohol && !body.age_confirmed) throw new AppError(422, 'AGE_CONFIRM', '주류 캠페인은 만 19세 이상만 신청할 수 있어요.')
    if (ctx.db.get('SELECT 1 AS x FROM participations WHERE campaign_id = ? AND influencer_id = ?', [campaign.id, account.influencer_id])) {
      throw new AppError(409, 'ALREADY_APPLIED', '이미 신청한 캠페인이에요.')
    }
    const now = ctx.now().toISOString()
    const id = ctx.db.insert(
      `INSERT INTO participations (campaign_id, influencer_id, stage, apply_followers, ad_consent, age_confirmed, created_at, updated_at)
       VALUES (?, ?, 'applied', ?, 1, ?, ?, ?)`,
      [campaign.id, account.influencer_id, body.followers, body.age_confirmed ? 1 : 0, now, now],
    )
    if (body.followers) ctx.db.run('UPDATE influencers SET followers = ?, updated_at = ? WHERE id = ?', [body.followers, now, account.influencer_id])
    logActivity(ctx, { entityType: 'participation', entityId: id, action: 'participation.applied', actor: '인플루언서', message: '캠페인에 신청했어요.', meta: { campaign_id: campaign.id } })
    return c.json({ id, stage: 'applied' }, 201)
  })

  r.post('/client/login', limit, async (c) => {
    const body = validate(loginBody, await readJsonBody(c))
    loginRole(c, ctx, 'client', body.email, body.password)
    return c.json({ authenticated: true, role: 'client' })
  })
  r.post('/client/logout', (c) => { logoutRole(c, ctx, 'client'); return c.json({ ok: true }) })
  r.get('/client/session', (c) => {
    try { requireClient(c, ctx); return c.json({ authenticated: true }) } catch { return c.json({ authenticated: false }) }
  })
  r.post('/client/invite', async (c) => {
    const body = validate(z.object({ token: z.string().min(10), password }), await readJsonBody(c))
    acceptAdvertiserInvite(c, ctx, body.token, body.password)
    return c.json({ ok: true })
  })
  r.get('/client/me', (c) => c.json(requireClient(c, ctx)))
  r.patch('/client/me', async (c) => {
    const account = requireClient(c, ctx)
    const body = validate(z.object({
      company_name: profileText('회사·브랜드명', CLIENT_PROFILE_MAX.company_name).optional(),
      business_number: profileText('사업자등록번호', CLIENT_PROFILE_MAX.business_number).optional(),
      contact_name: profileText('담당자 이름', CLIENT_PROFILE_MAX.contact_name).optional(),
      // 비워 두면 지운 것으로 봅니다(NULL) — 초대로 만든 광고주는 처음부터 비어 있습니다.
      tax_email: z
        .union([
          z.literal(''),
          z
            .string({ error: '세금계산서 받을 메일 형식을 확인해 주세요.' })
            .trim()
            .email('세금계산서 받을 메일 형식을 확인해 주세요.')
            .max(CLIENT_PROFILE_MAX.tax_email, `세금계산서 받을 메일은 ${CLIENT_PROFILE_MAX.tax_email}자까지 넣을 수 있어요.`),
        ])
        .optional()
        .transform((v) => (v === '' ? null : v)),
      phone: profileText('연락처', CLIENT_PROFILE_MAX.phone).optional(),
    }), await readJsonBody(c))
    return c.json(updateClientProfile(ctx, account.id, body))
  })
  r.get('/client/dashboard', (c) => {
    const account = requireClient(c, ctx)
    const requests = ctx.db.all(
      `SELECT r.id, r.status, r.product_name, r.rejection_reason, r.tracking_token, r.created_at, c.id AS campaign_id
         FROM campaign_requests r LEFT JOIN campaigns c ON c.request_id = r.id
        WHERE r.advertiser_id = ? ORDER BY r.id DESC`,
      [account.advertiser_id],
    )
    return c.json({ requests })
  })
  r.get('/client/campaigns/:id', (c) => {
    const account = requireClient(c, ctx)
    const id = Number(c.req.param('id'))
    const owned = ctx.db.get('SELECT id FROM campaigns WHERE id = ? AND advertiser_id = ?', [id, account.advertiser_id])
    if (!owned) throw notFound('캠페인')
    const data = listCampaignFulfillment(ctx, id, { link: false })
    const applicants = ctx.db.all(
      `SELECT p.id, p.stage, p.apply_followers, i.handle, i.display_name, i.is_sample FROM participations p JOIN influencers i ON i.id = p.influencer_id WHERE p.campaign_id = ? ORDER BY p.id`,
      [id],
    )
    return c.json({ ...data, applicants })
  })
  r.post('/client/shipments/:id/ship', async (c) => {
    const account = requireClient(c, ctx)
    const body = validate(z.object({ carrier: z.string(), tracking_number: z.string() }), await readJsonBody(c))
    await clientShip(ctx, account.advertiser_id!, Number(c.req.param('id')), body.carrier as never, body.tracking_number)
    return c.json({ ok: true })
  })
  r.patch('/client/shipments/:id', async (c) => {
    const account = requireClient(c, ctx)
    const body = validate(z.object({ status: z.string() }), await readJsonBody(c))
    await clientStatus(ctx, account.advertiser_id!, Number(c.req.param('id')), body.status as never)
    return c.json({ ok: true })
  })
  r.post('/client/campaigns/:id/shipments/csv', async (c) => {
    const account = requireClient(c, ctx)
    const owned = ctx.db.get('SELECT id FROM campaigns WHERE id = ? AND advertiser_id = ?', [Number(c.req.param('id')), account.advertiser_id])
    if (!owned) throw notFound('캠페인')
    const body = validate(z.object({ csv: z.string() }), await readJsonBody(c))
    return c.json(await importTrackingCsv(ctx, Number(c.req.param('id')), body.csv, '광고주'))
  })
  r.post('/client/posts/:id/review', async (c) => {
    const account = requireClient(c, ctx)
    const body = validate(z.object({ decision: z.enum(['approved', 'rejected']), reason: z.string().optional() }), await readJsonBody(c))
    clientReview(ctx, account.advertiser_id!, Number(c.req.param('id')), body.decision, body.reason)
    return c.json({ ok: true })
  })
  r.post('/client/participations/:id/select', (c) => {
    const account = requireClient(c, ctx)
    const id = Number(c.req.param('id'))
    const row = ctx.db.get<{ campaign_id: number }>('SELECT p.campaign_id FROM participations p JOIN campaigns c ON c.id = p.campaign_id WHERE p.id = ? AND c.advertiser_id = ?', [id, account.advertiser_id])
    if (!row) throw notFound('참여')
    return c.json(updateParticipation(ctx, id, { stage: 'approved' }, '광고주'))
  })

  return r
}

export function adminAccountRoutes(ctx: AppContext) {
  const r = new Hono()
  r.get('/advertisers', (c) => c.json({ items: listAdvertiserAccounts(ctx) }))
  // 초대 양식의 '연결할 광고주' 목록(읽기 전용) — 샘플이 아닌 광고주와 요청·캠페인 수·계정 유무
  r.get('/advertisers/companies', (c) => c.json({ items: listAdvertiserCompanies(ctx) }))
  // 초대·다시 초대. 201 = 새 계정, 200 = 다시 초대(비밀번호를 정하기 전 계정의 링크를 새로 만듦). 응답 linked = 연결한 기존 광고주(없으면 null)
  r.post('/advertisers', async (c) => {
    const body = validate(
      z.object({
        email: z.string({ error: '이메일을 입력해 주세요.' }).trim().min(1, '이메일을 입력해 주세요.').max(200, '이메일 형식을 확인해 주세요.').email('이메일 형식을 확인해 주세요.'),
        company_name: z.string({ error: '회사명을 글자로 입력해 주세요.' }).trim().max(100, '회사명은 100자까지 넣을 수 있어요.').optional(),
        contact_name: z.string({ error: '담당자 이름을 글자로 입력해 주세요.' }).trim().max(50, '담당자 이름은 50자까지 넣을 수 있어요.').optional(),
        advertiser_id: z.number({ error: '연결할 광고주를 다시 골라 주세요.' }).int().positive().nullable().optional(),
      }),
      await readJsonBody(c),
    )
    const result = inviteAdvertiser(ctx, body)
    return c.json(result, result.reinvited ? 200 : 201)
  })
  r.patch('/advertisers/:id', async (c) => {
    const body = validate(z.object({ active: z.boolean() }), await readJsonBody(c))
    setAdvertiserActive(ctx, Number(c.req.param('id')), body.active)
    return c.json({ ok: true })
  })
  // 광고주 비밀번호 재설정 링크(24시간, /client/invite/:token 화면 재사용) + 재설정 메일 초안
  r.post('/advertisers/:id/reset', (c) => c.json(issueAdvertiserReset(ctx, Number(c.req.param('id')))))
  // 인플루언서 프로필(운영자 서랍)에서 계정 유무 확인 — ?influencer_id=
  r.get('/influencer-accounts', (c) => {
    const influencerId = Number(c.req.query('influencer_id'))
    if (!Number.isInteger(influencerId) || influencerId <= 0) throw new AppError(422, 'VALIDATION_ERROR', '인플루언서를 다시 골라 주세요.')
    return c.json({ account: influencerAccountFor(ctx, influencerId) })
  })
  r.post('/influencer-accounts/:id/reset', (c) => c.json(issueInfluencerReset(ctx, Number(c.req.param('id')))))
  r.get('/admins', (c) => c.json({ items: listAdminAccounts(ctx), current: namedAdminSession(c, ctx) }))
  r.post('/admins', async (c) => {
    const body = validate(z.object({ email, name: z.string().trim().min(1).max(50), password }), await readJsonBody(c))
    return c.json(createAdminAccount(ctx, body), 201)
  })
  r.patch('/admins/:id', async (c) => {
    const body = validate(z.object({ active: z.boolean() }), await readJsonBody(c))
    setAdminActive(ctx, Number(c.req.param('id')), body.active, namedAdminSession(c, ctx)?.id ?? null)
    return c.json({ ok: true })
  })
  return r
}

function ownedParticipation(ctx: AppContext, influencerId: number | null, id: number) {
  const row = ctx.db.get<{ id: number }>('SELECT id FROM participations WHERE id = ? AND influencer_id = ?', [id, influencerId])
  if (!row) throw notFound('참여')
  return row
}
