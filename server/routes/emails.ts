/** 053-F05 이메일 초안 검토 → 승인 → 발송 API */
import { Hono } from 'hono'
import { z } from 'zod'
import { EMAIL_STATUSES } from '../../shared/domain.js'
import { emailDraftCreateSchema, emailDraftUpdateSchema, optionalText } from '../../shared/schemas.js'
import type { AppContext } from '../context.js'
import { idParam, readJson, readJsonBody, readQuery, validate } from '../http.js'
import {
  approveDraft,
  countDrafts,
  createDraft,
  createTemplateDraft,
  deleteDraft,
  emailCounts,
  getDraft,
  listDraftActivity,
  listDrafts,
  listSendLog,
  revokeApproval,
  sendDraft,
  updateDraft,
} from '../services/emails.js'

/** 쿼리의 번호(캠페인·요청) — 1 이상의 정수 */
const queryId = (label: string) =>
  z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce
      .number({ error: `${label} 번호는 숫자로 입력해 주세요.` })
      .int(`${label} 번호는 정수로 입력해 주세요.`)
      .positive(`${label} 번호는 1 이상이어야 해요.`)
      .optional(),
  )

const listQuery = z.object({
  status: z.preprocess((v) => (v === '' ? undefined : v), z.enum(EMAIL_STATUSES, { error: '메일 상태 값이 올바르지 않아요.' }).optional()),
  campaign_id: queryId('캠페인'),
  request_id: queryId('요청'),
  q: optionalText('검색어', 100),
  // 메일이 쌓여도 목록이 무거워지지 않게 최근 변경 순으로 끊어서 돌려줍니다(화면의 '더 보기'로 늘립니다).
  limit: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number({ error: '목록 개수는 숫자로 입력해 주세요.' }).int('목록 개수는 정수로 입력해 주세요.').min(1, '목록 개수는 1 이상이어야 해요.').max(500, '목록은 한 번에 500건까지 불러올 수 있어요.').default(100),
  ),
})

/** 본문의 연결 번호(요청·캠페인·인플루언서) */
const bodyId = (label: string) =>
  z
    .number({ error: `${label} 선택해 주세요.` })
    .int(`${label} 다시 선택해 주세요. (번호 형식 오류)`)
    .positive(`${label} 다시 선택해 주세요. (번호 형식 오류)`)
    .optional()

const templateCreateSchema = z.object({
  template: z.enum(['request_approved', 'request_rejected', 'influencer_offer'], { error: '메일 템플릿을 목록에서 선택해 주세요.' }),
  request_id: bodyId('요청을'),
  campaign_id: bodyId('캠페인을'),
  influencer_id: bodyId('인플루언서를'),
})

/** 승인·발송 시 화면이 본 버전 — 보내면 그사이 바뀐 초안은 처리하지 않습니다(DRAFT_CHANGED). */
const guardSchema = z.object({
  expected_updated_at: z.preprocess(
    (v) => (v === '' || v === null ? undefined : v),
    z
      .string({ error: '화면에서 본 메일 버전(expected_updated_at) 형식이 올바르지 않아요. 화면을 새로 고친 뒤 다시 시도해 주세요.' })
      .max(40, '화면에서 본 메일 버전(expected_updated_at) 형식이 올바르지 않아요. 화면을 새로 고친 뒤 다시 시도해 주세요.')
      .optional(),
  ),
})

export function emailRoutes(ctx: AppContext): Hono {
  const r = new Hono()

  r.get('/', (c) => {
    const { limit, ...filter } = readQuery(c, listQuery)
    return c.json({
      items: listDrafts(ctx, { ...filter, limit }),
      /** 조건에 맞는 전체 건수(items 는 그중 최근 limit 건) */
      total: countDrafts(ctx, filter),
      limit,
      counts: emailCounts(ctx),
      mail_mode: ctx.mailer.mode,
      default_from: { email: ctx.config.mail.from, name: ctx.config.mail.fromName },
    })
  })

  r.post('/', async (c) => {
    // 본문이 있으면 JSON(Content-Type: application/json)이어야 합니다(415). JSON 이 아니면 400, 객체가 아니면 422.
    const body = await readJsonBody(c)
    const template = body && typeof body === 'object' && !Array.isArray(body) ? (body as { template?: unknown }).template : undefined
    if (template !== undefined && template !== null && template !== '' && template !== 'custom') {
      const input = validate(templateCreateSchema, body)
      const draft = createTemplateDraft(ctx, input.template, {
        requestId: input.request_id,
        campaignId: input.campaign_id,
        influencerId: input.influencer_id,
      }, '운영자')
      return c.json(draft, 201)
    }
    const input = validate(emailDraftCreateSchema, body)
    return c.json(createDraft(ctx, input, '운영자'), 201)
  })

  r.get('/:id', (c) => {
    const id = idParam(c)
    return c.json({ draft: getDraft(ctx, id), logs: listSendLog(ctx, id), activity: listDraftActivity(ctx, id) })
  })

  r.patch('/:id', async (c) => {
    const id = idParam(c)
    const patch = await readJson(c, emailDraftUpdateSchema)
    return c.json(updateDraft(ctx, id, patch, '운영자'))
  })

  r.post('/:id/approve', async (c) => {
    const id = idParam(c)
    const { expected_updated_at } = await readJson(c, guardSchema)
    return c.json(approveDraft(ctx, id, '운영자', { expectedUpdatedAt: expected_updated_at }))
  })
  r.post('/:id/revoke', (c) => c.json(revokeApproval(ctx, idParam(c), '운영자')))
  r.post('/:id/send', async (c) => {
    const id = idParam(c)
    const { expected_updated_at } = await readJson(c, guardSchema)
    const draft = await sendDraft(ctx, id, '운영자', { expectedUpdatedAt: expected_updated_at })
    return c.json({ draft, logs: listSendLog(ctx, id), activity: listDraftActivity(ctx, id) })
  })
  r.delete('/:id', (c) => {
    deleteDraft(ctx, idParam(c), '운영자')
    return c.json({ ok: true })
  })

  return r
}
