/** simfle 공개·운영자 API. 공개 응답에는 연락처를 넣지 않습니다. */
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { POST_URL_FORMAT_MESSAGE, POST_URL_MAX, POST_URL_TOO_LONG_MESSAGE } from '../../shared/fulfillment.js'
import type { AppContext } from '../context.js'
import { AppError, readJsonBody, validate } from '../http.js'
import { requireClient, requireInfluencer } from '../services/accounts.js'
import {
  importMetricsCsv,
  importSheetCsv,
  listAdInfluencers,
  listCampaignPosts,
  listClientPosts,
  metricSummary,
  runAnalyze,
  saveMetric,
  submitConsultation,
  submitInfluencerPost,
} from '../services/simfle.js'
import { clientKey } from './public.js'

export function simflePublicRoutes(ctx: AppContext) {
  const r = new Hono()
  r.post('/analyze', async (c) => {
    const body = await readJsonBody(c)
    const result = await runAnalyze(ctx, (body ?? {}) as { url?: unknown; country?: unknown; name?: unknown }, clientKey(c, ctx.config.trustProxy))
    return c.json(result.body, result.status as 200)
  })
  r.post('/consultation', async (c) => {
    const body = (await readJsonBody(c)) as Parameters<typeof submitConsultation>[1]
    const result = submitConsultation(ctx, body ?? {})
    if ('error' in result) return c.json({ error: result.error }, 400)
    return c.json({ success: true, ...result })
  })
  r.get('/client/metrics', (c) => {
    const account = requireClient(c, ctx)
    if (!account.advertiser_id) return c.json({ has_data: false, message: '광고주 계정이 연결되지 않았어요.', sources: [], period: null, cards: [], meta: '연동 필요', cafe24: '연동 필요' })
    return c.json(metricSummary(ctx, account.advertiser_id, c.req.query('from'), c.req.query('to')))
  })
  r.get('/client/campaigns/:id/posts', (c) => {
    const account = requireClient(c, ctx)
    if (!account.advertiser_id) return c.json({ items: [] })
    return c.json({ items: listClientPosts(ctx, account.advertiser_id, Number(c.req.param('id'))) })
  })
  r.post('/influencer/participations/:id/posts', async (c) => {
    const account = requireInfluencer(c, ctx)
    if (!account.influencer_id) throw new AppError(409, 'PROFILE', '프로필을 먼저 저장해 주세요.')
    // 주소 검사는 submitInfluencerPost 의 shared checkPostUrl(배송지 입력 링크와 같은 규칙·문장)
    const body = validate(
      z.object({ url: z.string({ error: POST_URL_FORMAT_MESSAGE }).trim().min(1, POST_URL_FORMAT_MESSAGE).max(POST_URL_MAX, POST_URL_TOO_LONG_MESSAGE) }),
      await readJsonBody(c),
    )
    // 주소 검사(422)·게시 확인이 끝난 참여(409)는 서비스가 상태 코드와 문장을 정합니다.
    return c.json(submitInfluencerPost(ctx, account.influencer_id, Number(c.req.param('id')), body.url), 201)
  })
  return r
}

const metricSchema = z.object({
  advertiser_id: z.number().int().positive(),
  campaign_ref: z.string().trim().min(1).max(200),
  level: z.enum(['campaign', 'adset', 'ad']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  spend: z.number().min(0),
  roas: z.number().nullable().optional(),
  cpc: z.number().nullable().optional(),
  cost_per_result: z.number().nullable().optional(),
  purchases: z.number().nullable().optional(),
})

export function simfleAdminRoutes(ctx: AppContext) {
  const r = new Hono()
  r.post('/sheet-import', bodyLimit({ maxSize: 6 * 1024 * 1024, onError: () => { throw new AppError(413, 'PAYLOAD_TOO_LARGE', '파일이 너무 커요. 6MB 이하 CSV로 올려 주세요.') } }), async (c) => {
    const body = validate(
      z.object({
        csv: z.string().min(1).max(5_000_000),
        country: z.enum(['KR', 'BR']),
        source_file: z.string().trim().max(200).optional(),
        // true 면 저장하지 않고 같은 모양의 결과(추가·갱신 수, 오류 행)만 돌려줍니다(미리보기 → 반영하기).
        dry_run: z.boolean().optional(),
      }),
      await readJsonBody(c),
    )
    return c.json(importSheetCsv(ctx, body.csv, body.country, body.source_file || 'upload.csv', { dryRun: body.dry_run === true }))
  })
  r.get('/ad-influencers', (c) => {
    const country = c.req.query('country')
    return c.json(listAdInfluencers(ctx, { country, collected_on: c.req.query('collected_on'), q: c.req.query('q'), page: Number(c.req.query('page') || 1) }))
  })
  r.get('/campaigns/:id/posts', (c) => c.json({ items: listCampaignPosts(ctx, Number(c.req.param('id'))) }))
  // 게시물 검수(POST /api/admin/posts/:id/review)는 adminFulfillmentRoutes(server/routes/fulfillment.ts)가 먼저 받습니다.
  // 여기 있던 같은 주소의 라우트는 요청이 닿지 않아 지웠고, review_state 도 fulfillment 의 reviewPost 가 함께 갱신합니다.
  r.post('/metrics', async (c) => {
    const body = validate(metricSchema, await readJsonBody(c))
    return c.json(saveMetric(ctx, { ...body, source: 'manual' }), 201)
  })
  r.post('/metrics/csv', async (c) => {
    const body = validate(z.object({ csv: z.string().min(1).max(2_000_000), advertiser_id: z.number().int().positive() }), await readJsonBody(c))
    return c.json(importMetricsCsv(ctx, body.csv, body.advertiser_id))
  })
  return r
}
