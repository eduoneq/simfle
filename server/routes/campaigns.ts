/** 캠페인 운영 API — 캠페인 목록·상세·수정, 참여 현황(인플루언서 추가·단계 변경) */
import { Hono } from 'hono'
import { z } from 'zod'
import { ALL_PARTICIPATION_STAGES, CAMPAIGN_STATUSES } from '../../shared/domain.js'
import { campaignPatchSchema, optionalText, participantsAddSchema, participationPatchSchema } from '../../shared/schemas.js'
import type { AppContext } from '../context.js'
import { idParam, readJson, readQuery } from '../http.js'
import { listJobs, runPendingJobs } from '../services/automation.js'
import {
  addParticipants,
  getCampaign,
  getCampaignRequestSummary,
  listCampaignActivity,
  listCampaigns,
  listParticipants,
  lockedParticipationIds,
  participantsCsv,
  removeParticipation,
  updateCampaign,
  updateParticipation,
} from '../services/campaigns.js'
import { listDrafts } from '../services/emails.js'

const listQuery = z.object({
  status: z.preprocess(
    (v) => (v === '' || v === 'all' ? undefined : v),
    z.enum(CAMPAIGN_STATUSES, { error: '캠페인 상태 값이 올바르지 않아요. (recruiting, in_progress, completed, paused 중 하나)' }).optional(),
  ),
  q: optionalText('검색어', 100),
})

const SEEN_ERROR = '화면에서 본 값(expected) 형식이 올바르지 않아요. 화면을 새로 고친 뒤 다시 저장해 주세요.'

/** 화면이 보고 있던 값 — 비교만 하므로 형식 검사는 느슨하게(문자열·null) 받습니다. */
const seenValue = z.union([z.string().max(5000, SEEN_ERROR), z.null()], { error: SEEN_ERROR }).optional()

/** 캠페인 수정 + expected(화면이 보고 있던 값, 다르면 409 CAMPAIGN_CHANGED) */
const campaignPatchBody = campaignPatchSchema.extend({
  expected: z
    .object(
      {
        name: z.string({ error: SEEN_ERROR }).max(200, SEEN_ERROR).optional(),
        status: z.enum(CAMPAIGN_STATUSES, { error: SEEN_ERROR }).optional(),
        recruit_deadline: seenValue,
        start_date: seenValue,
        end_date: seenValue,
        guide_content: seenValue,
      },
      { error: SEEN_ERROR },
    )
    .optional(),
})

/** 참여 수정 + expected_stage(화면이 보고 있던 단계, 다르면 409 STAGE_CHANGED) */
const participationPatchBody = participationPatchSchema.extend({
  expected_stage: z.enum(ALL_PARTICIPATION_STAGES, { error: '참여 단계 값이 올바르지 않아요.' }).optional(),
})

export function campaignRoutes(ctx: AppContext): Hono {
  const r = new Hono()

  r.get('/', (c) => c.json({ items: listCampaigns(ctx, readQuery(c, listQuery)) }))

  r.get('/:id', (c) => {
    const id = idParam(c)
    const campaign = getCampaign(ctx, id)
    return c.json({
      campaign,
      request: getCampaignRequestSummary(ctx, campaign.request_id),
      participants: listParticipants(ctx, id),
      locked_participation_ids: lockedParticipationIds(ctx, id),
      jobs: listJobs(ctx, { campaign_id: id }),
      email_drafts: listDrafts(ctx, { campaign_id: id }),
      // 캠페인 자체 기록 + 원본 요청 + 참여 단계 + 자동화 + 메일·성과 기록 (최신 순)
      activity: listCampaignActivity(ctx, id, 100),
    })
  })

  /** 참여 현황 CSV 내보내기 (엑셀용 UTF-8 BOM) */
  r.get('/:id/participants.csv', (c) => {
    const { filename, body } = participantsCsv(ctx, idParam(c))
    const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
    return c.body(body, 200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'cache-control': 'no-store',
    })
  })

  r.patch('/:id', async (c) => {
    const id = idParam(c)
    const { expected, ...patch } = await readJson(c, campaignPatchBody)
    return c.json(updateCampaign(ctx, id, patch, '운영자', { expected }))
  })

  r.post('/:id/participants', async (c) => {
    const id = idParam(c)
    const { influencer_ids } = await readJson(c, participantsAddSchema)
    return c.json(addParticipants(ctx, id, influencer_ids, '운영자'))
  })

  /** 아직 실행하지 않은(대기) 자동화 작업을 순서대로 실행 */
  r.post('/:id/automation/run', async (c) => {
    const id = idParam(c)
    getCampaign(ctx, id)
    return c.json({ items: await runPendingJobs(ctx, id, '운영자') })
  })

  return r
}

export function participationRoutes(ctx: AppContext): Hono {
  const r = new Hono()
  r.patch('/:id', async (c) => {
    const id = idParam(c)
    const { expected_stage, ...patch } = await readJson(c, participationPatchBody)
    return c.json(updateParticipation(ctx, id, patch, '운영자', { expectedStage: expected_stage }))
  })
  r.delete('/:id', (c) => {
    removeParticipation(ctx, idParam(c), '운영자')
    return c.json({ ok: true })
  })
  return r
}
