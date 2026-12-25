/**
 * 캠페인 · 참여 현황
 * 승인된 요청 1건 = 캠페인 1개. 참여 인플루언서는 053ad.kr 과 같은 7단계(신청→정산완료)로 관리합니다.
 */
import {
  ALL_PARTICIPATION_STAGES,
  CAMPAIGN_STATUS_LABEL,
  CHANNEL_TYPE_LABEL,
  PARTICIPATION_STAGES,
  PARTICIPATION_STAGE_LABEL,
  PLATFORM_LABEL,
  campaignCode,
  requestCode,
  stageIndex,
  type CampaignStatus,
  type ChannelType,
  type ParticipationStage,
  type Platform,
  type RequestStatus,
} from '../../shared/domain.js'
import { CAMPAIGN_FIELD_LABEL, PARTICIPANT_CSV_HEADER, type CampaignExpected, type CampaignRequestSummary } from '../../shared/campaigns.js'
import { josa } from '../../shared/text.js'
import type { ActivityEntry, Campaign, Participation } from '../../shared/types.js'
import type { Actor, AppContext } from '../context.js'
import { AppError, conflict, notFound } from '../http.js'
import { logActivity, mapActivity } from './activity.js'
import { onParticipantSelected, reopenConfirmedPost, syncConfirmedPost } from './fulfillment.js'
import { createJobsForCampaign } from './automation.js'
import { seoulDateString } from './time.js'

export function emptyStageCounts(): Record<ParticipationStage, number> {
  return Object.fromEntries(ALL_PARTICIPATION_STAGES.map((s) => [s, 0])) as Record<ParticipationStage, number>
}

interface CampaignRow {
  id: number
  request_id: number | null
  advertiser_id: number
  name: string
  status: CampaignStatus
  product_name: string
  product_url: string
  target_influencers: number
  budget: number
  recruit_deadline: string | null
  start_date: string | null
  end_date: string | null
  guide_content: string | null
  is_open: number | null
  created_at: string
  updated_at: string
  a_company_name: string
  a_contact_name: string
  a_email: string | null
  participant_count: number
  failed_jobs: number
}

const CAMPAIGN_SELECT = /* sql */ `
  SELECT c.*,
         a.company_name AS a_company_name, a.contact_name AS a_contact_name, a.email AS a_email,
         (SELECT COUNT(*) FROM participations p WHERE p.campaign_id = c.id AND p.stage <> 'dropped') AS participant_count,
         (SELECT COUNT(*) FROM automation_jobs j WHERE j.campaign_id = c.id AND j.status = 'failed') AS failed_jobs
    FROM campaigns c
    JOIN advertisers a ON a.id = c.advertiser_id`

function stageCountsFor(ctx: Pick<AppContext, 'db'>, campaignIds: number[]): Map<number, Record<ParticipationStage, number>> {
  const map = new Map<number, Record<ParticipationStage, number>>()
  for (const id of campaignIds) map.set(id, emptyStageCounts())
  if (!campaignIds.length) return map
  const rows = ctx.db.all<{ campaign_id: number; stage: ParticipationStage; n: number }>(
    `SELECT campaign_id, stage, COUNT(*) AS n FROM participations
      WHERE campaign_id IN (${campaignIds.map(() => '?').join(',')})
      GROUP BY campaign_id, stage`,
    campaignIds,
  )
  for (const r of rows) map.get(r.campaign_id)![r.stage] = r.n
  return map
}

function mapCampaign(row: CampaignRow, stageCounts: Record<ParticipationStage, number>): Campaign {
  return {
    id: row.id,
    code: campaignCode(row.id),
    request_id: row.request_id,
    advertiser: { id: row.advertiser_id, company_name: row.a_company_name, contact_name: row.a_contact_name, email: row.a_email },
    name: row.name,
    status: row.status,
    product_name: row.product_name,
    product_url: row.product_url,
    target_influencers: row.target_influencers,
    budget: row.budget,
    recruit_deadline: row.recruit_deadline,
    start_date: row.start_date,
    end_date: row.end_date,
    guide_content: row.guide_content,
    is_open: row.is_open === 1,
    stage_counts: stageCounts,
    participant_count: row.participant_count,
    failed_jobs: row.failed_jobs,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export function getCampaign(ctx: Pick<AppContext, 'db'>, id: number): Campaign {
  const row = ctx.db.get<CampaignRow>(`${CAMPAIGN_SELECT} WHERE c.id = ?`, [id])
  if (!row) throw notFound(`캠페인 ${campaignCode(id)}`)
  return mapCampaign(row, stageCountsFor(ctx, [id]).get(id)!)
}

/**
 * 캠페인 목록. q 는 캠페인 이름·제품명·광고주(회사·담당자)에서 찾고,
 * 'CMP-0003' / 'REQ-0002' 처럼 코드로 입력하면 해당 캠페인(또는 그 요청으로 만든 캠페인)도 찾습니다.
 */
export function listCampaigns(ctx: Pick<AppContext, 'db'>, filter: { status?: CampaignStatus; q?: string } = {}): Campaign[] {
  const where: string[] = []
  const params: Record<string, string | number> = {}
  if (filter.status) {
    where.push('c.status = :status')
    params.status = filter.status
  }
  const q = filter.q?.trim()
  if (q) {
    const conds = ['c.name', 'c.product_name', 'a.company_name', 'a.contact_name'].map((col) => `${col} LIKE :q ESCAPE '\\'`)
    params.q = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`
    const cmp = q.match(/^cmp-?0*(\d{1,9})$/i)
    if (cmp) {
      conds.push('c.id = :code_id')
      params.code_id = Number(cmp[1])
    }
    const req = q.match(/^req-?0*(\d{1,9})$/i)
    if (req) {
      conds.push('c.request_id = :request_code_id')
      params.request_code_id = Number(req[1])
    }
    where.push(`(${conds.join(' OR ')})`)
  }
  const rows = ctx.db.all<CampaignRow>(
    `${CAMPAIGN_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.created_at DESC, c.id DESC`,
    params,
  )
  const counts = stageCountsFor(ctx, rows.map((r) => r.id))
  return rows.map((r) => mapCampaign(r, counts.get(r.id)!))
}

/** 승인된 요청으로 캠페인을 개설하고 자동화 작업 4종(폴더·신청서·가이드·시트)을 대기 상태로 만듭니다. */
export function createCampaignFromRequest(
  ctx: AppContext,
  request: { id: number; advertiser_id: number; product_name: string; product_url: string; min_influencers: number; monthly_budget: number },
  actor: Actor,
): number {
  const now = ctx.now().toISOString()
  const name = `${request.product_name} 시딩 캠페인`.slice(0, 100)
  const id = ctx.db.insert(
    `INSERT INTO campaigns (request_id, advertiser_id, name, status, product_name, product_url, target_influencers, budget, created_at, updated_at)
     VALUES (?, ?, ?, 'recruiting', ?, ?, ?, ?, ?, ?)`,
    [request.id, request.advertiser_id, name, request.product_name, request.product_url, request.min_influencers, request.monthly_budget, now, now],
  )
  logActivity(ctx, {
    entityType: 'campaign',
    entityId: id,
    action: 'campaign.created',
    actor,
    message: `수락된 요청으로 캠페인 ${quoted(name, '을/를')} 개설했어요(${CAMPAIGN_STATUS_LABEL.recruiting})`,
    meta: { request_id: request.id },
  })
  createJobsForCampaign(ctx, id)
  return id
}

export interface CampaignPatch {
  name?: string
  status?: CampaignStatus
  recruit_deadline?: string | null
  start_date?: string | null
  end_date?: string | null
  guide_content?: string | null
}

const DATE_FIELD_LABEL = { recruit_deadline: '모집 마감일', start_date: '시작일', end_date: '종료일' } as const

/** 'YYYY-MM-DD' 가 실제 달력 날짜인지 확인합니다. (Date.parse 는 2026-02-30 을 3월 2일로 넘겨 받아 줍니다) */
function isCalendarDate(v: string): boolean {
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

/** 'x' 처럼 따옴표로 감싼 말 + 알맞은 조사 (예: '완료'로, '제품 발송'으로) */
function quoted(word: string, pair: Parameters<typeof josa>[1]): string {
  return `'${word}'${josa(word, pair).slice(word.length)}`
}

function displayValue(field: keyof CampaignPatch, value: string | null): string {
  if (value === null || value === '') return '빈 값'
  if (field === 'status') return CAMPAIGN_STATUS_LABEL[value as CampaignStatus] ?? value
  if (field === 'guide_content') return `${value.length.toLocaleString('ko-KR')}자`
  return value
}

/**
 * 화면이 보고 있던 값(expected)과 지금 저장된 값이 다르면 409 CAMPAIGN_CHANGED — 다른 탭·다른 사람이 먼저 바꾼 값을 덮어쓰지 않습니다.
 * 바꾸려는 칸만 비교하고, 두 쪽이 같은 값으로 바꾼 경우는 충돌로 보지 않습니다.
 */
function assertCampaignUnchanged(current: Campaign, patch: CampaignPatch, expected: CampaignExpected | undefined): void {
  if (!expected) return
  const fields: Record<string, string> = {}
  const labels: string[] = []
  for (const f of Object.keys(expected) as Array<keyof CampaignPatch>) {
    if (patch[f] === undefined || !(f in CAMPAIGN_FIELD_LABEL)) continue
    const now = (current[f] ?? null) as string | null
    const seen = expected[f] ?? null
    const next = (patch[f] ?? null) as string | null
    if (seen === now || next === now) continue
    labels.push(CAMPAIGN_FIELD_LABEL[f])
    fields[f] = `다른 곳에서 먼저 바뀌었어요. 지금 저장된 값: ${displayValue(f, now)}`
  }
  if (!labels.length) return
  const keys = Object.keys(fields) as Array<keyof CampaignPatch>
  let what = `${josa(labels.join('·'), '이/가')} 먼저 바뀌었어요`
  if (keys.length === 1 && keys[0] !== 'guide_content') {
    const now = (current[keys[0]] ?? null) as string | null
    what = now === null ? `${josa(labels[0], '이/가')} 먼저 지워졌어요` : `${josa(labels[0], '이/가')} 먼저 ${quoted(displayValue(keys[0], now), '으로/로')} 바뀌었어요`
  }
  throw new AppError(409, 'CAMPAIGN_CHANGED', `다른 곳에서 ${what}. 최신 값을 불러왔으니 확인한 뒤 다시 저장해 주세요.`, fields, {
    current: Object.fromEntries(keys.map((f) => [f, current[f] ?? null])),
  })
}

export function updateCampaign(
  ctx: AppContext,
  id: number,
  patch: CampaignPatch,
  actor: Actor = '운영자',
  opts: { expected?: CampaignExpected } = {},
): Campaign {
  return ctx.db.transaction(() => {
    const current = getCampaign(ctx, id)
    assertCampaignUnchanged(current, patch, opts.expected)
    for (const f of Object.keys(DATE_FIELD_LABEL) as Array<keyof typeof DATE_FIELD_LABEL>) {
      const v = patch[f]
      if (typeof v === 'string' && !isCalendarDate(v)) {
        const message = `${josa(DATE_FIELD_LABEL[f], '이/가')} 올바른 날짜가 아니에요. (${v})`
        throw new AppError(422, 'VALIDATION_ERROR', message, { [f]: message })
      }
    }
    const next = { ...current, ...patch }
    if (next.start_date && next.end_date && next.end_date < next.start_date) {
      throw new AppError(422, 'VALIDATION_ERROR', '종료일은 시작일보다 빠를 수 없어요.', { end_date: '종료일은 시작일보다 빠를 수 없어요.' })
    }
    const sets: string[] = []
    const params: Record<string, string | number | null> = { id, updated_at: ctx.now().toISOString() }
    const changes: string[] = []
    const fields: Array<keyof CampaignPatch> = ['name', 'status', 'recruit_deadline', 'start_date', 'end_date', 'guide_content']
    for (const f of fields) {
      if (patch[f] === undefined) continue
      const value = patch[f] ?? null
      if (value === (current[f] ?? null)) continue
      sets.push(`${f} = :${f}`)
      params[f] = value
      if (f === 'status') changes.push(`상태를 ${quoted(CAMPAIGN_STATUS_LABEL[value as CampaignStatus], '으로/로')} 변경`)
      else if (f === 'guide_content') changes.push(value ? '가이드 본문 수정' : '가이드 본문 삭제')
      else if (f === 'name') changes.push(`이름을 ${quoted(String(value), '으로/로')} 변경`)
      else {
        const label = { recruit_deadline: '모집 마감일', start_date: '시작일', end_date: '종료일' }[f]
        changes.push(value ? `${label} ${value}` : `${label} 삭제`)
      }
    }
    if (!sets.length) return current
    ctx.db.run(`UPDATE campaigns SET ${sets.join(', ')}, updated_at = :updated_at WHERE id = :id`, params)
    logActivity(ctx, {
      entityType: 'campaign',
      entityId: id,
      action: 'campaign.updated',
      actor,
      message: `캠페인 정보를 수정했어요: ${changes.join(', ')}`,
    })
    return getCampaign(ctx, id)
  })
}

/* ── 참여 현황 ─────────────────────────────────────────── */

interface ParticipationRow {
  id: number
  campaign_id: number
  influencer_id: number
  stage: ParticipationStage
  content_url: string | null
  note: string | null
  created_at: string
  updated_at: string
  i_handle: string
  i_display_name: string
  i_platform: Platform
  i_followers: number
  i_category: string
  i_channel_type: ChannelType
}

const PARTICIPATION_SELECT = /* sql */ `
  SELECT p.*, i.handle AS i_handle, i.display_name AS i_display_name, i.platform AS i_platform,
         i.followers AS i_followers, i.category AS i_category, i.channel_type AS i_channel_type
    FROM participations p
    JOIN influencers i ON i.id = p.influencer_id`

function mapParticipation(row: ParticipationRow): Participation {
  return {
    id: row.id,
    campaign_id: row.campaign_id,
    influencer: {
      id: row.influencer_id,
      handle: row.i_handle,
      display_name: row.i_display_name,
      platform: row.i_platform,
      followers: row.i_followers,
      category: row.i_category,
      channel_type: row.i_channel_type,
    },
    stage: row.stage,
    content_url: row.content_url,
    note: row.note,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export function listParticipants(ctx: Pick<AppContext, 'db'>, campaignId: number): Participation[] {
  return ctx.db
    .all<ParticipationRow>(`${PARTICIPATION_SELECT} WHERE p.campaign_id = ? ORDER BY p.created_at ASC, p.id ASC`, [campaignId])
    .map(mapParticipation)
}

export function getParticipation(ctx: Pick<AppContext, 'db'>, id: number): Participation {
  const row = ctx.db.get<ParticipationRow>(`${PARTICIPATION_SELECT} WHERE p.id = ?`, [id])
  if (!row) throw notFound('참여 정보')
  return mapParticipation(row)
}

export function addParticipants(
  ctx: AppContext,
  campaignId: number,
  influencerIds: number[],
  actor: Actor = '운영자',
): { added: number; skipped: number; participants: Participation[] } {
  return ctx.db.transaction(() => {
    const campaign = getCampaign(ctx, campaignId)
    if (campaign.status === 'completed') throw conflict('CAMPAIGN_CLOSED', '완료된 캠페인에는 인플루언서를 추가할 수 없어요.')
    const unique = [...new Set(influencerIds)]
    const found = ctx.db.all<{ id: number; handle: string }>(
      `SELECT id, handle FROM influencers WHERE id IN (${unique.map(() => '?').join(',')})`,
      unique,
    )
    if (found.length !== unique.length) {
      const missing = unique.filter((id) => !found.some((f) => f.id === id))
      throw notFound(`인플루언서(#${missing.join(', #')})`)
    }
    const now = ctx.now().toISOString()
    const addedIds: number[] = []
    for (const inf of found) {
      const res = ctx.db.run(
        `INSERT OR IGNORE INTO participations (campaign_id, influencer_id, stage, created_at, updated_at) VALUES (?, ?, 'applied', ?, ?)`,
        [campaignId, inf.id, now, now],
      )
      if (res.changes === 1) addedIds.push(inf.id)
    }
    const added = addedIds.length
    if (added > 0) {
      logActivity(ctx, {
        entityType: 'campaign',
        entityId: campaignId,
        action: 'participants.added',
        actor,
        message: `인플루언서 ${added}명을 캠페인에 추가했어요(신청 단계)`,
        // influencer_ids = 요청한 사람(이미 참여 중이라 건너뛴 사람 포함), added_ids = 실제로 추가된 사람
        meta: { influencer_ids: found.map((f) => f.id), added_ids: addedIds },
      })
    }
    return { added, skipped: unique.length - added, participants: listParticipants(ctx, campaignId) }
  })
}

export interface ParticipationPatch {
  stage?: ParticipationStage
  content_url?: string | null
  note?: string
}

/** 게시물 URL 이 있어야 하는 단계 (업로드가 확인된 건만 정산하므로 정산완료도 URL 을 지울 수 없습니다) */
const URL_REQUIRED_STAGES: ReadonlySet<ParticipationStage> = new Set(['upload_confirmed', 'settled'])

/**
 * 참여 단계 변경 규칙
 *  - 업로드확인·정산완료: 게시물 URL 이 있어야 합니다. (이 단계에서는 URL 을 지울 수 없습니다)
 *  - 정산완료: 업로드확인을 거친 건만 가능합니다. (업로드가 확인된 건만 정산)
 *  - expectedStage(화면이 보고 있던 단계)가 지금 단계와 다르면 409 STAGE_CHANGED — 다른 탭에서 먼저 옮긴 단계를 오래된 화면이 되돌리지 않게 합니다.
 *  - 바뀌는 값이 없으면 아무것도 쓰지 않습니다(최근 변경 시각도 그대로).
 */
export function updateParticipation(
  ctx: AppContext,
  id: number,
  patch: ParticipationPatch,
  actor: Actor = '운영자',
  opts: { expectedStage?: ParticipationStage } = {},
): Participation {
  return ctx.db.transaction(() => {
    const current = getParticipation(ctx, id)
    if (opts.expectedStage && opts.expectedStage !== current.stage) {
      throw conflict(
        'STAGE_CHANGED',
        `다른 곳에서 ${current.influencer.handle}의 단계가 먼저 ${quoted(PARTICIPATION_STAGE_LABEL[current.stage], '으로/로')} 바뀌었어요. 최신 상태를 다시 불러왔으니 확인한 뒤 다시 옮겨 주세요.`,
        { current_stage: current.stage },
      )
    }
    const contentUrl = patch.content_url !== undefined ? patch.content_url : current.content_url
    const stage = patch.stage ?? current.stage
    // 정산완료는 업로드확인을 거쳐야 합니다 — URL 보다 먼저 확인해 "업로드가 확인된 건만…" 사유를 그대로 보여 줍니다.
    if (stage === 'settled' && current.stage !== 'settled' && current.stage !== 'upload_confirmed') {
      throw conflict(
        'SETTLE_REQUIRES_UPLOAD',
        `'${PARTICIPATION_STAGE_LABEL.upload_confirmed}' 단계를 거친 참여자만 '${PARTICIPATION_STAGE_LABEL.settled}' 단계로 바꿀 수 있어요. (현재 단계: ${PARTICIPATION_STAGE_LABEL[current.stage]})`,
      )
    }
    if (URL_REQUIRED_STAGES.has(stage) && !contentUrl) {
      const label = PARTICIPATION_STAGE_LABEL[stage]
      const message =
        stage === current.stage
          ? `${label} 단계에서는 게시물 주소를 지울 수 없어요. 주소를 바꾸려면 새 주소를 입력하고, 지우려면 먼저 단계를 되돌려 주세요.`
          : stage === 'upload_confirmed'
            ? `'${PARTICIPATION_STAGE_LABEL.upload_confirmed}' 단계로 바꾸려면 게시물 주소를 먼저 입력해 주세요.`
            : `'${PARTICIPATION_STAGE_LABEL.settled}' 단계로 바꾸려면 게시물 주소가 있어야 해요.`
      throw new AppError(422, 'CONTENT_URL_REQUIRED', message, {
        content_url: stage === current.stage ? `${label} 단계에서는 게시물 주소가 있어야 해요.` : '게시물 주소를 입력해 주세요.',
      })
    }
    const note = patch.note !== undefined ? patch.note || null : current.note
    if (stage === current.stage && (contentUrl ?? null) === (current.content_url ?? null) && note === (current.note ?? null)) return current
    const now = ctx.now().toISOString()
    ctx.db.run('UPDATE participations SET stage = ?, content_url = ?, note = ?, updated_at = ? WHERE id = ?', [stage, contentUrl ?? null, note, now, id])
    // 게시 확인·완료로 옮기거나 그 단계에서 URL 을 고치면 게시물 기록(배송·게시물 탭·광고주 화면)도 같은 주소의 '게시 확인'으로 맞춥니다.
    const enteredConfirmed = URL_REQUIRED_STAGES.has(stage) && !URL_REQUIRED_STAGES.has(current.stage)
    const urlChanged = (contentUrl ?? null) !== (current.content_url ?? null)
    if (URL_REQUIRED_STAGES.has(stage) && contentUrl && (enteredConfirmed || urlChanged)) syncConfirmedPost(ctx, id, contentUrl, actor)
    // 게시 확인을 되돌려 그 앞 단계(콘텐츠 검수 등)로 옮기면 게시물도 다시 검수 대기로 둡니다('중단'은 기록 그대로).
    else if (URL_REQUIRED_STAGES.has(current.stage) && !URL_REQUIRED_STAGES.has(stage) && stage !== 'dropped') reopenConfirmedPost(ctx, id)
    if (stage !== current.stage) {
      if (stage === 'approved' && current.stage !== 'approved') onParticipantSelected(ctx, id)
      const dir = stageIndex(stage) >= stageIndex(current.stage) ? '' : ' (되돌림)'
      logActivity(ctx, {
        entityType: 'participation',
        entityId: id,
        action: 'participation.stage_changed',
        actor,
        message: `${current.influencer.handle}: ${PARTICIPATION_STAGE_LABEL[current.stage]} → ${PARTICIPATION_STAGE_LABEL[stage]}${dir}`,
        meta: { campaign_id: current.campaign_id, from: current.stage, to: stage },
      })
    } else if (patch.content_url !== undefined && patch.content_url !== current.content_url) {
      logActivity(ctx, {
        entityType: 'participation',
        entityId: id,
        action: 'participation.content_url',
        actor,
        message: `${current.influencer.handle}: 게시물 주소를 ${patch.content_url ? '등록' : '삭제'}했어요.`,
        meta: { campaign_id: current.campaign_id },
      })
    }
    return getParticipation(ctx, id)
  })
}

/** 계약 이후 단계 (계약·제품발송·콘텐츠확인·업로드확인·정산완료) */
const CONTRACTED_STAGES = PARTICIPATION_STAGES.slice(stageIndex('contracted'))

/**
 * 참여 목록에서 뺄 수 없는 참여 id — 지금 계약 이후 단계이거나, 한 번이라도 계약 이후 단계로 옮긴 기록이 있는 참여.
 * (계약 → 신청으로 되돌리거나 '중단'으로 바꾼 뒤 지우는 식으로 계약 기록이 사라지지 않게 합니다.)
 */
export function lockedParticipationIds(ctx: Pick<AppContext, 'db'>, campaignId: number, participationId?: number): number[] {
  const stages = CONTRACTED_STAGES.map((s) => `'${s}'`).join(',')
  return ctx.db
    .all<{ id: number }>(
      `SELECT p.id FROM participations p
        WHERE p.campaign_id = :campaign_id ${participationId ? 'AND p.id = :participation_id' : ''}
          AND (p.stage IN (${stages})
               OR EXISTS (SELECT 1 FROM activity_log a
                           WHERE a.entity_type = 'participation' AND a.entity_id = p.id
                             AND a.action = 'participation.stage_changed'
                             AND json_valid(a.meta)
                             -- 그 단계로 옮겼거나(to), 그 단계에서 옮겨 나온(from) 기록 — 시드처럼 처음부터 계약 이후 단계였던 참여도 잡아요.
                             AND (json_extract(a.meta, '$.to') IN (${stages}) OR json_extract(a.meta, '$.from') IN (${stages}))))
        ORDER BY p.id`,
      participationId ? { campaign_id: campaignId, participation_id: participationId } : { campaign_id: campaignId },
    )
    .map((r) => r.id)
}

export function removeParticipation(ctx: AppContext, id: number, actor: Actor = '운영자'): void {
  ctx.db.transaction(() => {
    const current = getParticipation(ctx, id)
    if (stageIndex(current.stage) >= stageIndex('contracted')) {
      throw conflict('PARTICIPATION_LOCKED', '계약 이후 단계의 참여자는 삭제할 수 없어요. 단계를 "중단"으로 바꿔 주세요.')
    }
    if (lockedParticipationIds(ctx, current.campaign_id, id).length) {
      throw conflict(
        'PARTICIPATION_LOCKED',
        current.stage === 'dropped'
          ? '계약 단계까지 진행한 기록이 있는 참여자는 삭제할 수 없어요. 지금처럼 "중단"으로 남겨 기록을 보관해요.'
          : '계약 단계까지 진행한 기록이 있는 참여자는 삭제할 수 없어요. 빼려면 단계를 "중단"으로 바꿔 주세요.',
      )
    }
    ctx.db.run('DELETE FROM participations WHERE id = ?', [id])
    logActivity(ctx, {
      entityType: 'campaign',
      entityId: current.campaign_id,
      action: 'participants.removed',
      actor,
      message: `${josa(current.influencer.handle, '을/를')} 참여 목록에서 뺐어요.`,
      meta: { influencer_id: current.influencer.id, participation_id: id, stage: current.stage },
    })
  })
}

/* ── 캠페인 상세 보강 — 원본 요청 요약 · 통합 타임라인 · 참여자 CSV ─────────── */

/** 캠페인을 만든 광고주 요청 요약 (요청이 없으면 null) */
export function getCampaignRequestSummary(ctx: Pick<AppContext, 'db'>, requestId: number | null): CampaignRequestSummary | null {
  if (!requestId) return null
  const row = ctx.db.get<Omit<CampaignRequestSummary, 'code'> & { status: RequestStatus }>(
    `SELECT id, status, category, price, monthly_budget, min_influencers, desired_content_count, message, review_note, created_at, reviewed_at
       FROM campaign_requests WHERE id = ?`,
    [requestId],
  )
  if (!row) return null
  return { ...row, code: requestCode(row.id) }
}

/**
 * 캠페인 타임라인: 캠페인 자체 기록 + 원본 요청(접수·승인) + 참여 단계 변경 + 자동화 실행
 * + 이 캠페인에 연결된 메일 초안·성과 CSV 기록을 최신 순(created_at, 같으면 id 내림차순)으로 합칩니다.
 * (참여자를 뺀 뒤에도 단계 기록이 남도록 meta.campaign_id 로도 찾습니다.)
 */
export function listCampaignActivity(ctx: Pick<AppContext, 'db'>, campaignId: number, limit = 100): ActivityEntry[] {
  const campaign = ctx.db.get<{ request_id: number | null }>('SELECT request_id FROM campaigns WHERE id = ?', [campaignId])
  if (!campaign) throw notFound(`캠페인 ${campaignCode(campaignId)}`)
  const rows = ctx.db.all<Parameters<typeof mapActivity>[0]>(
    `SELECT a.* FROM activity_log a
      WHERE (a.entity_type = 'campaign' AND a.entity_id = :id)
         OR (a.entity_type = 'request' AND a.entity_id = :request_id)
         OR (a.entity_type = 'participation' AND a.entity_id IN (SELECT p.id FROM participations p WHERE p.campaign_id = :id))
         OR (a.entity_type = 'automation_job' AND a.entity_id IN (SELECT j.id FROM automation_jobs j WHERE j.campaign_id = :id))
         OR (a.entity_type = 'email_draft' AND a.entity_id IN (SELECT d.id FROM email_drafts d WHERE d.campaign_id = :id))
         OR (a.entity_type = 'performance_upload' AND a.entity_id IN (SELECT u.id FROM performance_uploads u WHERE u.campaign_id = :id))
         OR (a.entity_type IN ('participation', 'automation_job', 'email_draft', 'performance_upload')
             AND (CASE WHEN json_valid(a.meta) THEN CAST(json_extract(a.meta, '$.campaign_id') AS integer) END) = :id)
         -- 성과 CSV 를 다른 캠페인으로 옮긴 기록은 옮기기 전 캠페인에도 남겨요.
         OR (a.entity_type = 'performance_upload'
             AND (CASE WHEN json_valid(a.meta) THEN CAST(json_extract(a.meta, '$.previous_campaign_id') AS integer) END) = :id)
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT :limit`,
    { id: campaignId, request_id: campaign.request_id, limit: Math.min(Math.max(limit, 1), 500) },
  )
  return rows.map(mapActivity)
}

const csvDateTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

/** CSV 칸 — 쉼표·따옴표·줄바꿈은 따옴표로 감싸고, 스프레드시트가 수식으로 읽을 수 있는 첫 글자(= + - @)는 ' 로 막습니다. */
function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return ''
  let s = String(value)
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** 참여 현황 CSV (엑셀에서 한글이 깨지지 않도록 UTF-8 BOM 포함). 핸들은 수식 오인을 피하려고 @ 없이 씁니다. */
export function participantsCsv(ctx: Pick<AppContext, 'db' | 'now'>, campaignId: number): { filename: string; body: string } {
  const campaign = getCampaign(ctx, campaignId)
  const lines: Array<Array<string | number | null>> = [[...PARTICIPANT_CSV_HEADER]]
  listParticipants(ctx, campaignId).forEach((p, i) => {
    lines.push([
      i + 1,
      p.influencer.display_name,
      p.influencer.handle.replace(/^@/, ''),
      PLATFORM_LABEL[p.influencer.platform],
      p.influencer.followers,
      p.influencer.category,
      CHANNEL_TYPE_LABEL[p.influencer.channel_type],
      PARTICIPATION_STAGE_LABEL[p.stage],
      p.content_url,
      p.note,
      csvDateTime.format(new Date(p.created_at)),
      csvDateTime.format(new Date(p.updated_at)),
    ])
  })
  const body = `﻿${lines.map((cols) => cols.map(csvCell).join(',')).join('\r\n')}\r\n`
  return { filename: `${campaign.code}_참여현황_${seoulDateString(ctx.now())}.csv`, body }
}
