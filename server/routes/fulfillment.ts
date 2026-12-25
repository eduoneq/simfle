/** 배송·게시물·소셜 연동·크론. 비밀값은 응답에 넣지 않습니다. */
import { Hono } from 'hono'
import { z } from 'zod'
import { CARRIERS, POST_URL_FORMAT_MESSAGE, POST_URL_MAX, POST_URL_TOO_LONG_MESSAGE, SHIPMENT_STATUSES } from '../../shared/fulfillment.js'
import { socialReady } from '../config.js'
import type { AppContext } from '../context.js'
import { AppError, notFound, readJsonBody, validate } from '../http.js'
import {
  adminShip,
  adminStatus,
  importTrackingCsv,
  influencerView,
  listCampaignFulfillment,
  markNotificationRead,
  reviewPost,
  runCron,
  saveAddress,
  saveSocialConnection,
  shipmentToken,
  submitPost,
} from '../services/fulfillment.js'
import { instagramAuthorizeUrl, instagramLongToken, makeOAuthState, openOAuthState, threadsAuthorizeUrl, threadsLongToken } from '../services/social.js'

const addressSchema = z.object({
  recipient_name: z.string().trim().min(1).max(40),
  phone: z.string().trim().min(8).max(20),
  address1: z.string().trim().min(5).max(200),
  address2: z.string().trim().max(200).optional().nullable(),
  memo: z.string().trim().max(200).optional().nullable(),
})

const shipSchema = z.object({
  carrier: z.enum(CARRIERS.map((c) => c.code) as [string, ...string[]]),
  tracking_number: z.string().trim().regex(/^[A-Za-z0-9-]{8,40}$/),
})

const statusSchema = z.object({ status: z.enum(SHIPMENT_STATUSES) })
// 주소 형식·채널·게시물 여부는 submitPost 의 shared checkPostUrl 이 판단합니다(인플루언서 콘솔과 같은 문장).
const postSchema = z.object({
  url: z.string({ error: POST_URL_FORMAT_MESSAGE }).trim().min(1, POST_URL_FORMAT_MESSAGE).max(POST_URL_MAX, POST_URL_TOO_LONG_MESSAGE),
})
const reviewSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  reason: z.string().trim().max(500).optional(),
})
const csvSchema = z.object({ csv: z.string().min(1).max(200_000) })

function cronOk(ctx: AppContext, header: string | undefined) {
  if (!ctx.config.cronSecret) throw new AppError(503, 'SETUP_REQUIRED', '설정 필요: CRON_SECRET이 없어요.')
  if (header !== `Bearer ${ctx.config.cronSecret}`) throw new AppError(401, 'CRON_UNAUTHORIZED', '크론 인증이 필요해요.')
}

export function publicFulfillmentRoutes(ctx: AppContext) {
  const r = new Hono()

  // 진행 현황 링크(/track/:token)는 보기 전용입니다. 화면은 GET /api/public/requests/:token 만 쓰고,
  // 송장 입력·배송 상태·송장 CSV·게시물 검수는 로그인한 광고주(/api/client/*)와 운영자(/api/admin/*)만 합니다.

  r.get('/public/ship/:token', (c) => c.json(influencerView(ctx, c.req.param('token'))))
  r.patch('/public/ship/:token/address', async (c) => c.json(saveAddress(ctx, c.req.param('token'), validate(addressSchema, await readJsonBody(c)))))
  r.post('/public/ship/:token/posts', async (c) => c.json(await submitPost(ctx, c.req.param('token'), validate(postSchema, await readJsonBody(c)).url)))
  r.post('/public/ship/:token/notifications/:id/read', (c) => c.json(markNotificationRead(ctx, c.req.param('token'), Number(c.req.param('id')))))

  r.get('/public/ship/:token/connect/:provider', (c) => {
    const provider = c.req.param('provider')
    const view = influencerView(ctx, c.req.param('token'))
    const app = provider === 'instagram' ? ctx.config.instagram : provider === 'threads' ? ctx.config.threads : null
    if (!app || (provider !== 'instagram' && provider !== 'threads')) throw notFound('연동')
    if (!socialReady(app)) throw new AppError(503, 'SOCIAL_SETUP', '연동 필요')
    const state = makeOAuthState(ctx.config.sessionSecret, { provider, influencerId: view.influencer.id, shipmentId: view.id }, ctx.now())
    const url = provider === 'instagram' ? instagramAuthorizeUrl(app, state) : threadsAuthorizeUrl(app, state)
    return c.json({ url })
  })

  r.get('/public/oauth/:provider/callback', async (c) => {
    const provider = c.req.param('provider')
    const code = c.req.query('code') ?? ''
    const state = openOAuthState(ctx.config.sessionSecret, c.req.query('state') ?? '', ctx.now())
    if (!state || state.provider !== provider || !code) throw new AppError(400, 'OAUTH_STATE', '연동 요청이 만료됐어요. 다시 연결해 주세요.')
    const token = shipmentToken(ctx, state.shipmentId)
    if (!token) throw notFound('배송지')
    const fetched = provider === 'instagram'
      ? await instagramLongToken(ctx.config.instagram, code, ctx.fetch)
      : provider === 'threads'
        ? await threadsLongToken(ctx.config.threads, code, ctx.fetch)
        : null
    if (!fetched) throw new AppError(502, 'OAUTH_TOKEN', '계정을 연결하지 못했어요. 비즈니스 또는 크리에이터 계정인지 확인해 주세요.')
    saveSocialConnection(ctx, state.influencerId, state.provider, fetched.token, fetched.userId, fetched.expiresAt)
    return c.redirect(`/ship/${token}?connected=${provider}`)
  })

  r.get('/cron/fulfillment', async (c) => {
    cronOk(ctx, c.req.header('authorization'))
    return c.json({ ok: true, ...(await runCron(ctx)) })
  })

  return r
}

export function adminFulfillmentRoutes(ctx: AppContext) {
  const r = new Hono()
  r.get('/campaigns/:id/fulfillment', (c) => c.json(listCampaignFulfillment(ctx, Number(c.req.param('id')), { link: true })))
  r.patch('/campaigns/:id/listing', async (c) => {
    const body = z.object({ is_open: z.boolean().optional(), alcohol: z.boolean().optional() }).parse(await c.req.json())
    const sets: string[] = []
    const params: Array<string | number> = []
    if (body.is_open !== undefined) { sets.push('is_open = ?'); params.push(body.is_open ? 1 : 0) }
    if (body.alcohol !== undefined) { sets.push('alcohol = ?'); params.push(body.alcohol ? 1 : 0) }
    if (sets.length) {
      params.push(ctx.now().toISOString(), Number(c.req.param('id')))
      ctx.db.run(`UPDATE campaigns SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`, params)
    }
    return c.json({ ok: true })
  })
  r.post('/shipments/:id/ship', async (c) => {
    const body = validate(shipSchema, await readJsonBody(c))
    const row = await adminShip(ctx, Number(c.req.param('id')), body.carrier as never, body.tracking_number)
    return c.json({ item: row })
  })
  r.patch('/shipments/:id', async (c) => {
    const body = validate(statusSchema, await readJsonBody(c))
    const row = await adminStatus(ctx, Number(c.req.param('id')), body.status)
    return c.json({ item: row })
  })
  r.post('/campaigns/:id/shipments/csv', async (c) => {
    const body = validate(csvSchema, await readJsonBody(c))
    return c.json(await importTrackingCsv(ctx, Number(c.req.param('id')), body.csv, '운영자'))
  })
  r.post('/posts/:id/review', async (c) => {
    const body = validate(reviewSchema, await readJsonBody(c))
    reviewPost(ctx, Number(c.req.param('id')), body.decision, '운영자', body.reason)
    return c.json({ ok: true })
  })
  return r
}
