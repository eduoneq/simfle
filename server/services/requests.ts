/**
 * 053-F01 광고주 요청 · 검토 · 진행현황 핵심 흐름
 *   접수(검토중) → 승인(캠페인 개설 → 자동화 실행 → 안내 메일 초안) / 거절(사유 필수 → 안내 메일 초안)
 * 상태가 바뀌는 모든 지점은 트랜잭션으로 묶고 활동 기록을 남깁니다.
 */
import { randomBytes } from 'node:crypto'
import { REQUEST_STATUS_LABEL, requestCode, type RequestStatus } from '../../shared/domain.js'
import type { RequestCreate } from '../../shared/schemas.js'
import { josa } from '../../shared/text.js'
import type { CampaignRequest, Paginated, PublicRequestStatus, RequestCounts } from '../../shared/types.js'
import type { Actor, AppContext } from '../context.js'
import { bool } from '../db.js'
import { koreanErrorText, logRawError } from '../errors.js'
import { AppError, conflict, pageOffset } from '../http.js'
import { logActivity } from './activity.js'
import { runPendingJobs } from './automation.js'
import { createCampaignFromRequest, getCampaign, listParticipants } from './campaigns.js'
import { createTemplateDraft } from './emails.js'

export interface RequestRow {
  id: number
  advertiser_id: number
  product_name: string
  product_url: string
  price: number
  monthly_budget: number
  min_influencers: number
  category: string | null
  desired_content_count: number | null
  message: string | null
  status: RequestStatus
  rejection_reason: string | null
  review_note: string | null
  reviewed_at: string | null
  reviewed_by: string | null
  tracking_token: string
  created_at: string
  updated_at: string
  a_company_name: string
  a_contact_name: string
  a_phone: string
  a_email: string | null
  a_is_sample: number
  a_created_at: string
  campaign_id: number | null
}

const REQUEST_SELECT = /* sql */ `
  SELECT r.*,
         a.company_name AS a_company_name, a.contact_name AS a_contact_name, a.phone AS a_phone,
         a.email AS a_email, a.is_sample AS a_is_sample, a.created_at AS a_created_at,
         c.id AS campaign_id
    FROM campaign_requests r
    JOIN advertisers a ON a.id = r.advertiser_id
    LEFT JOIN campaigns c ON c.request_id = r.id`

export function mapRequest(row: RequestRow): CampaignRequest {
  return {
    id: row.id,
    code: requestCode(row.id),
    advertiser: {
      id: row.advertiser_id,
      company_name: row.a_company_name,
      contact_name: row.a_contact_name,
      phone: row.a_phone,
      email: row.a_email,
      is_sample: bool(row.a_is_sample),
      created_at: row.a_created_at,
    },
    product_name: row.product_name,
    product_url: row.product_url,
    price: row.price,
    monthly_budget: row.monthly_budget,
    min_influencers: row.min_influencers,
    category: row.category,
    desired_content_count: row.desired_content_count,
    message: row.message,
    status: row.status,
    rejection_reason: row.rejection_reason,
    review_note: row.review_note,
    reviewed_at: row.reviewed_at,
    reviewed_by: row.reviewed_by,
    campaign_id: row.campaign_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

/** 404 — 조사(을/를)를 받침에 맞춰 붙입니다. (예: '요청 REQ-0016을', '요청 REQ-0012를') */
function notFound(what: string): AppError {
  return new AppError(404, 'NOT_FOUND', `${josa(what, '을/를')} 찾을 수 없어요.`)
}

export function getRequestRow(ctx: Pick<AppContext, 'db'>, id: number): RequestRow {
  const row = Number.isSafeInteger(id) ? ctx.db.get<RequestRow>(`${REQUEST_SELECT} WHERE r.id = ?`, [id]) : undefined
  if (!row) throw notFound(Number.isSafeInteger(id) ? `요청 ${requestCode(id)}` : '요청')
  return row
}

export function getRequest(ctx: Pick<AppContext, 'db'>, id: number): CampaignRequest {
  return mapRequest(getRequestRow(ctx, id))
}

/** 광고주 요청 저장 — 저장되면 상태는 항상 '검토중'으로 시작합니다. */
export function submitRequest(
  ctx: AppContext,
  input: RequestCreate,
  opts: { isSample?: boolean; advertiserId?: number | null } = {},
): { request: CampaignRequest; tracking_token: string } {
  const now = ctx.now().toISOString()
  const token = randomBytes(18).toString('base64url')
  const id = ctx.db.transaction(() => {
    // 회사·연락처·담당자·이메일이 모두 같은 광고주만 재사용합니다.
    // 공개 폼은 누구나 보낼 수 있으므로, 새 요청이 기존 광고주의 담당자·이메일을 덮어쓰면 안 됩니다.
    // (덮어쓰면 이전 요청의 승인·거절 안내 메일이 다른 주소로 가고, 실제 요청이 샘플 광고주에 묶여 '샘플'로 보입니다.)
    // 로그인한 광고주가 보낸 요청은 그 계정의 광고주에 묶습니다(광고주 홈에 바로 보이게).
    const own = opts.advertiserId ? ctx.db.get<{ id: number }>('SELECT id FROM advertisers WHERE id = ?', [opts.advertiserId]) : undefined
    const existing = own ?? ctx.db.get<{ id: number }>(
      `SELECT id FROM advertisers
        WHERE company_name = :company
          AND replace(replace(phone, '-', ''), ' ', '') = :phone
          AND contact_name = :contact
          AND COALESCE(email, '') = :email
          AND is_sample = :sample
        ORDER BY id LIMIT 1`,
      {
        company: input.company_name,
        phone: input.phone.replace(/[\s-]/g, ''),
        contact: input.contact_name,
        email: input.email ?? '',
        sample: opts.isSample ? 1 : 0,
      },
    )
    const advertiserId =
      existing?.id ??
      ctx.db.insert(
        `INSERT INTO advertisers (company_name, contact_name, phone, email, is_sample, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [input.company_name, input.contact_name, input.phone, input.email ?? null, opts.isSample ? 1 : 0, now],
      )
    const requestId = ctx.db.insert(
      `INSERT INTO campaign_requests
         (advertiser_id, product_name, product_url, price, monthly_budget, min_influencers, category,
          desired_content_count, message, status, tracking_token, created_at, updated_at)
       VALUES (:advertiser_id, :product_name, :product_url, :price, :monthly_budget, :min_influencers, :category,
          :desired_content_count, :message, 'reviewing', :token, :now, :now)`,
      {
        advertiser_id: advertiserId,
        product_name: input.product_name,
        product_url: input.product_url,
        price: input.price,
        monthly_budget: input.monthly_budget,
        min_influencers: input.min_influencers,
        category: input.category ?? null,
        desired_content_count: input.desired_content_count ?? null,
        message: input.message ?? null,
        token,
        now,
      },
    )
    logActivity(ctx, {
      entityType: 'request',
      entityId: requestId,
      action: 'request.submitted',
      actor: '광고주',
      message: `${input.company_name}의 '${input.product_name}' 캠페인 요청이 접수됐어요(${REQUEST_STATUS_LABEL.reviewing})`,
      // 개인정보 수집·이용 동의 기록(동의 시각 = 이 활동 기록의 시각)
      meta: { min_influencers: input.min_influencers, monthly_budget: input.monthly_budget, privacy_agreed: true, advertiser_id: advertiserId },
    })
    return requestId
  })
  return { request: getRequest(ctx, id), tracking_token: token }
}

export function requestCounts(ctx: Pick<AppContext, 'db'>): RequestCounts {
  const rows = ctx.db.all<{ status: RequestStatus; n: number }>('SELECT status, COUNT(*) AS n FROM campaign_requests GROUP BY status')
  const counts: RequestCounts = { reviewing: 0, approved: 0, rejected: 0, all: 0 }
  for (const r of rows) {
    counts[r.status] = r.n
    counts.all += r.n
  }
  return counts
}

/* ── 검색 ─────────────────────────────────────────────── */

const CODE_SEP = String.raw`[\s#_\-–—]*`
/** REQ-0005 · req-5 · REQ 0005 · REQ_0005 · #5 · 0005 · 5 */
const REQ_CODE = new RegExp(`^(?:REQ)?${CODE_SEP}0*(\\d{1,9})$`, 'i')
/** CMP-0003 → 그 캠페인을 만든 요청 */
const CMP_CODE = new RegExp(`^CMP${CODE_SEP}0*(\\d{1,9})$`, 'i')
/** 010-1234-5678 · 01012345678 · 02 123 4567 */
const PHONE_LIKE = /^[\d\s-]{7,}$/

/** LIKE 패턴 — 검색어의 % _ \ 는 와일드카드가 아니라 글자 그대로 찾습니다. (예: "100%" 검색이 모든 행과 맞지 않게) */
function likeContains(term: string): string {
  return `%${term.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`
}

/**
 * 승인 대기열 검색 조건. 회사·제품·담당자·이메일(띄어 쓴 낱말은 모두 들어 있어야 함), REQ·CMP 코드, 연락처 숫자로 찾습니다.
 * exactFirst: 코드가 정확히 맞는 요청을 맨 앞에 두기 위한 정렬식
 */
export function buildRequestSearch(raw: string): { sql: string; params: Record<string, string | number>; exactFirst: string } | null {
  const q = raw.trim()
  if (!q) return null
  const params: Record<string, string | number> = {}
  const or: string[] = []
  let exactFirst = ''
  const req = REQ_CODE.exec(q)
  if (req) {
    or.push('r.id = :qid')
    params.qid = Number(req[1])
    exactFirst = '(r.id = :qid)'
  }
  const cmp = CMP_CODE.exec(q)
  if (cmp) {
    or.push('c.id = :qcid')
    params.qcid = Number(cmp[1])
    exactFirst = '(c.id = :qcid)'
  }
  if (PHONE_LIKE.test(q)) {
    or.push(`replace(replace(a.phone, '-', ''), ' ', '') LIKE :qphone`)
    params.qphone = `%${q.replace(/\D/g, '')}%`
  }
  const like = (k: string) => `LIKE :${k} ESCAPE '\\'`
  const terms = q.split(/\s+/).filter(Boolean).slice(0, 8)
  const termSql = terms.map((t, i) => {
    const k = `qt${i}`
    params[k] = likeContains(t)
    return `(a.company_name ${like(k)} OR r.product_name ${like(k)} OR a.contact_name ${like(k)} OR a.email ${like(k)})`
  })
  or.push(termSql.length > 1 ? `(${termSql.join(' AND ')})` : termSql[0])
  return { sql: `(${or.join(' OR ')})`, params, exactFirst }
}

export function listRequests(
  ctx: Pick<AppContext, 'db'>,
  query: { status: RequestStatus | 'all'; q?: string; page: number; page_size: number },
): Paginated<CampaignRequest> & { counts: RequestCounts } {
  const where: string[] = []
  const params: Record<string, string | number> = {}
  let exactFirst = ''
  if (query.status !== 'all') {
    where.push('r.status = :status')
    params.status = query.status
  }
  if (query.q) {
    const search = buildRequestSearch(query.q)
    if (search) {
      where.push(search.sql)
      Object.assign(params, search.params)
      exactFirst = search.exactFirst
    }
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
  // 검토 대기열은 먼저 들어온 요청부터(FIFO), 나머지는 최근 처리순. 코드(REQ-/CMP-)가 정확히 맞는 요청은 맨 앞에 둡니다.
  const base = query.status === 'reviewing' ? 'r.created_at ASC, r.id ASC' : 'COALESCE(r.reviewed_at, r.created_at) DESC, r.id DESC'
  const order = exactFirst ? `${exactFirst} DESC, ${base}` : base
  const total = ctx.db.get<{ n: number }>(
    `SELECT COUNT(*) AS n
       FROM campaign_requests r
       JOIN advertisers a ON a.id = r.advertiser_id
       LEFT JOIN campaigns c ON c.request_id = r.id
     ${whereSql}`,
    params,
  )!.n
  const rows = ctx.db.all<RequestRow>(`${REQUEST_SELECT} ${whereSql} ORDER BY ${order} LIMIT :limit OFFSET :offset`, {
    ...params,
    limit: query.page_size,
    offset: pageOffset(query.page, query.page_size),
  })
  return { items: rows.map(mapRequest), total, page: query.page, page_size: query.page_size, counts: requestCounts(ctx) }
}

function assertReviewing(row: RequestRow, action: '수락' | '반려'): void {
  if (row.status === 'reviewing') return
  const label = REQUEST_STATUS_LABEL[row.status]
  throw conflict(
    'INVALID_TRANSITION',
    `이미 '${label}' 처리된 요청이라 ${action}할 수 없어요. 목록을 새로 고쳐 최신 상태를 확인해 주세요.`,
    { current_status: row.status },
  )
}

export interface ApproveResult {
  request: CampaignRequest
  campaign_id: number
  email_draft_id: number | null
}

/**
 * 요청 승인: 캠페인 개설 + 자동화 작업 생성 + 승인 안내 메일 초안(발송은 별도 승인) 을 한 트랜잭션으로 처리하고,
 * 커밋 후 자동화 작업을 실행합니다. 자동화가 실패해도 승인은 유지되며 실패 건은 053-F04 에서 추적·재실행합니다.
 */
export async function approveRequest(
  ctx: AppContext,
  id: number,
  input: { note?: string },
  actor: Actor = '운영자',
): Promise<ApproveResult> {
  const { campaignId, draftId } = ctx.db.transaction(() => {
    const row = getRequestRow(ctx, id)
    assertReviewing(row, '수락')
    const now = ctx.now().toISOString()
    const res = ctx.db.run(
      `UPDATE campaign_requests
          SET status = 'approved', reviewed_at = ?, reviewed_by = ?, review_note = ?, rejection_reason = NULL, updated_at = ?
        WHERE id = ? AND status = 'reviewing'`,
      [now, actor, input.note ?? null, now, id],
    )
    if (res.changes !== 1) throw conflict('INVALID_TRANSITION', '다른 사용자가 먼저 처리한 요청이에요. 목록을 새로 고쳐 주세요.')
    logActivity(ctx, {
      entityType: 'request',
      entityId: id,
      action: 'request.approved',
      actor,
      message: `${josa(`요청 ${requestCode(id)}`, '을/를')} 수락했어요.${input.note ? ` 메모: ${input.note}` : ''}`,
    })
    const campaignId = createCampaignFromRequest(ctx, row, actor)
    const draft = row.a_email
      ? createTemplateDraft(ctx, 'request_approved', { requestId: id, campaignId }, '시스템')
      : null
    if (!row.a_email) {
      logActivity(ctx, {
        entityType: 'request',
        entityId: id,
        action: 'request.no_email',
        actor: '시스템',
        message: '광고주 이메일이 없어 수락 안내 메일 초안을 만들지 않았어요. 연락처로 직접 안내해 주세요.',
      })
    }
    return { campaignId, draftId: draft?.id ?? null }
  })
  // 커밋 이후 자동화 실행 (실패는 작업 상태로 기록되고 예외로 올라오지 않습니다)
  try {
    await runPendingJobs(ctx, campaignId, '시스템')
  } catch (err) {
    // 승인은 이미 커밋되었으므로 여기서 500 을 돌려주면 "승인 실패"로 보이고, 다시 누르면 409 가 납니다.
    // 실행하지 못한 작업은 대기/실패 상태로 남아 053-F04 화면에서 실행·재실행할 수 있습니다.
    logRawError(`요청 #${id} 수락 후 자동화 실행 실패`, err)
    logActivity(ctx, {
      entityType: 'campaign',
      entityId: campaignId,
      action: 'campaign.automation_error',
      actor: '시스템',
      message: `수락 후 자동화를 실행하지 못했어요(${koreanErrorText(err).replace(/\.$/, '')}). 자동화 실패 추적 화면에서 다시 실행해 주세요.`,
      meta: { request_id: id },
    })
  }
  return { request: getRequest(ctx, id), campaign_id: campaignId, email_draft_id: draftId }
}

export function rejectRequest(
  ctx: AppContext,
  id: number,
  input: { reason: string },
  actor: Actor = '운영자',
): { request: CampaignRequest; email_draft_id: number | null } {
  const reason = input.reason.trim()
  if (reason.length < 2) throw new AppError(422, 'VALIDATION_ERROR', '반려 사유를 2자 이상 입력해 주세요.', { reason: '반려 사유를 2자 이상 입력해 주세요.' })
  const draftId = ctx.db.transaction(() => {
    const row = getRequestRow(ctx, id)
    assertReviewing(row, '반려')
    const now = ctx.now().toISOString()
    const res = ctx.db.run(
      `UPDATE campaign_requests
          SET status = 'rejected', rejection_reason = ?, reviewed_at = ?, reviewed_by = ?, updated_at = ?
        WHERE id = ? AND status = 'reviewing'`,
      [reason, now, actor, now, id],
    )
    if (res.changes !== 1) throw conflict('INVALID_TRANSITION', '다른 사용자가 먼저 처리한 요청이에요. 목록을 새로 고쳐 주세요.')
    logActivity(ctx, {
      entityType: 'request',
      entityId: id,
      action: 'request.rejected',
      actor,
      message: `${josa(`요청 ${requestCode(id)}`, '을/를')} 반려했어요. 사유: ${reason}`,
      meta: { reason },
    })
    const draft = row.a_email ? createTemplateDraft(ctx, 'request_rejected', { requestId: id }, '시스템') : null
    return draft?.id ?? null
  })
  return { request: getRequest(ctx, id), email_draft_id: draftId }
}

/** 이름 일부만 보이게 가립니다. (예: @daily.skin → @da*******) */
export function maskHandle(handle: string): string {
  const h = handle.replace(/^@/, '')
  if (h.length <= 2) return `@${h[0] ?? ''}*`
  return `@${h.slice(0, 2)}${'*'.repeat(Math.min(h.length - 2, 6))}`
}

/** 광고주 조회 링크(/track/:token) 응답 — 내부 메모·연락처는 포함하지 않습니다. */
export function getPublicRequestStatus(ctx: Pick<AppContext, 'db'>, token: string): PublicRequestStatus {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw notFound('요청')
  const row = ctx.db.get<RequestRow>(`${REQUEST_SELECT} WHERE r.tracking_token = ?`, [token])
  if (!row) throw notFound('요청')
  const timeline: PublicRequestStatus['timeline'] = [
    { at: row.created_at, message: '캠페인 요청이 접수됐어요. 운영팀이 검토 중이에요.' },
  ]
  if (row.status === 'approved' && row.reviewed_at) {
    timeline.push({ at: row.reviewed_at, message: '요청이 수락되어 캠페인이 개설됐어요.' })
  }
  if (row.status === 'rejected' && row.reviewed_at) {
    timeline.push({ at: row.reviewed_at, message: '검토 결과 요청이 반려됐어요. 사유를 확인해 주세요.' })
  }
  let campaign: PublicRequestStatus['campaign'] = null
  if (row.campaign_id) {
    const c = getCampaign(ctx, row.campaign_id)
    const participants = listParticipants(ctx, row.campaign_id)
    campaign = {
      code: c.code,
      name: c.name,
      status: c.status,
      target_influencers: c.target_influencers,
      stage_counts: c.stage_counts,
      participants: participants.map((p) => ({
        alias: maskHandle(p.influencer.handle),
        stage: p.stage,
        updated_at: p.updated_at,
      })),
    }
    const firstMove = participants
      .filter((p) => p.stage !== 'applied')
      .map((p) => p.updated_at)
      .sort()[0]
    if (participants.length > 0) {
      const firstAdded = participants.map((p) => p.created_at).sort()[0]
      // 중단한 인플루언서는 '참여'에서 뺍니다. (화면의 '참여 인원'과 같은 기준)
      const active = participants.filter((p) => p.stage !== 'dropped').length
      timeline.push({ at: firstAdded, message: `인플루언서 섭외를 시작했어요. (현재 ${active}명 참여)` })
    }
    if (firstMove) timeline.push({ at: firstMove, message: '참여 인플루언서의 진행 단계가 업데이트되고 있어요.' })
  }
  timeline.sort((a, b) => a.at.localeCompare(b.at))
  return {
    code: requestCode(row.id),
    company_name: row.a_company_name,
    product_name: row.product_name,
    product_url: row.product_url,
    status: row.status,
    rejection_reason: row.rejection_reason,
    submitted_at: row.created_at,
    reviewed_at: row.reviewed_at,
    campaign,
    timeline,
  }
}
