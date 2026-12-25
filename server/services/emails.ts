/**
 * 053-F05 이메일 초안 검토 → 승인 → 발송
 *  - 초안은 화면에서 검토·수정합니다. 발송 승인 전에는 절대 발송하지 않습니다.
 *  - 승인 시점의 내용 해시를 저장하고, 발송 직전에 다시 비교합니다(승인 후 변경 차단).
 *  - 내용을 고치면 승인이 해제되어 다시 승인해야 합니다.
 *  - 수신자는 1명만, 1건씩 발송합니다(대량 발송·DM 없음). 거부(영구 오류) 건은 우회 재발송을 막습니다.
 *    (그대로 다시 발송·재승인·승인 취소 후 재승인 모두 막고, 내용을 고쳐 저장해야 다시 검토 대기로 돌아갑니다)
 *  - 화면이 본 버전(updated_at)을 함께 보내면, 그사이 다른 곳에서 바뀐 초안은 승인·발송하지 않습니다(DRAFT_CHANGED).
 *  - 발송 결과를 알 수 없는 경우(서버 중단·메일러 예외)는 실패로 남기고 승인을 해제합니다(중복 발송 방지).
 *  - 이름·제목에는 줄바꿈·제어 문자를 받지 않습니다(헤더 주입 방지). =?…?= 형태(RFC 2047 인코딩)도 받지 않습니다
 *    (받는 사람의 메일 프로그램이 풀어서 보여 주면 승인한 사람이 본 글자와 달라짐). 요청 안내 템플릿은 요청 상태와 맞을 때만 만듭니다.
 *  - 캠페인 제안 메일은 같은 캠페인·같은 인플루언서에 검토 대기·승인된 초안이 있으면 또 만들지 않고, 완료된 캠페인으로는 만들지 않습니다.
 *  - 발송 시도 기록이 있는 초안은 기록을 지키기 위해 삭제하지 않습니다.
 *  - 발송 결과를 기록할 때 초안이 여전히 '발송중'인지 확인합니다. 그사이 다른 곳에서 바뀌었으면 상태를 덮어쓰지 않고
 *    발송 기록·활동 기록만 남긴 뒤 409 로 알려 줍니다.
 */
import { createHash } from 'node:crypto'
import {
  EMAIL_STATUSES,
  EMAIL_STATUS_LABEL,
  REJECTION_REASON_PRESETS,
  REQUEST_STATUS_LABEL,
  campaignCode,
  requestCode,
  type EmailStatus,
  type EmailTemplate,
  type MailMode,
  type RequestStatus,
} from '../../shared/domain.js'
import { ENCODED_WORD, encodedWordMessage, singleLineMessage } from '../../shared/schemas.js'
import { josa } from '../../shared/text.js'
import type { ActivityEntry, EmailDraft, EmailSendLog } from '../../shared/types.js'
import type { Actor, AppContext, MailResult } from '../context.js'
import { bool } from '../db.js'
import { errorReason, logRawError } from '../errors.js'
import { AppError, conflict, notFound } from '../http.js'
import { listActivity, logActivity } from './activity.js'
import { isSingleAddress } from './mailer.js'

/** 한 줄 헤더(이름·제목)에 넣을 수 없는 글자 — 줄바꿈·제어 문자(탭 제외). 헤더가 늘어나거나 이름이 여러 줄로 보이지 않게 합니다. */
const HEADER_UNSAFE = /[\u0000-\u0008\u000a-\u001f\u007f\u2028\u2029]/
const HEADER_FIELDS = { to_name: '수신자 이름', from_name: '발신자 이름', subject: '제목' } as const
type HeaderField = keyof typeof HEADER_FIELDS

function assertHeaderSafe(values: Partial<Record<HeaderField, string | null | undefined>>): void {
  const fields: Record<string, string> = {}
  for (const key of Object.keys(HEADER_FIELDS) as HeaderField[]) {
    const v = values[key]
    if (typeof v === 'string' && HEADER_UNSAFE.test(v)) fields[key] = singleLineMessage(HEADER_FIELDS[key])
    else if (typeof v === 'string' && ENCODED_WORD.test(v)) fields[key] = encodedWordMessage(HEADER_FIELDS[key])
  }
  const messages = Object.values(fields)
  if (messages.length) {
    throw new AppError(422, 'VALIDATION_ERROR', messages.length > 1 ? `입력값 ${messages.length}곳을 확인해 주세요. ${messages[0]}` : messages[0], fields)
  }
}

/**
 * 템플릿에 넣는 광고주·인플루언서·캠페인 정보는 한 줄로 정리합니다(요청 승인·거절이 이 때문에 실패하지 않게).
 * =?…?= (RFC 2047 인코딩) 모양은 '= ?' 로 끊어, 받는 사람에게 승인한 글자 그대로 보이게 합니다.
 */
function oneLine(v: string): string {
  return v
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
    .replace(/=\?(?=[^?\s]*\?[bBqQ]\?)/g, '= ?')
}

const ADDRESS_FIELDS = [
  ['to_email', '수신 주소'],
  ['from_email', '발신 주소'],
  ['reply_to', '회신 주소'],
] as const

/** 승인·발송 직전에 주소가 1개씩인지 다시 확인합니다(복원한 데이터 등 API 검증을 거치지 않은 값 대비). */
function assertAddressesValid(row: Pick<DraftRow, 'to_email' | 'from_email' | 'reply_to'>, action: '보내기 확정' | '발송'): void {
  for (const [key, label] of ADDRESS_FIELDS) {
    const v = row[key]
    if (key === 'reply_to' && !v) continue
    if (!isSingleAddress(v)) {
      throw conflict('INVALID_ADDRESS', `${label}(${v ?? ''})가 주소 1개 형식이 아니라 ${action}할 수 없어요. 대량 발송은 하지 않아요. 주소를 고쳐 저장한 뒤 다시 보내기 확정해 주세요.`)
    }
  }
}

interface DraftRow {
  id: number
  template: EmailTemplate
  campaign_id: number | null
  request_id: number | null
  influencer_id: number | null
  to_email: string
  to_name: string | null
  from_email: string
  from_name: string | null
  reply_to: string | null
  subject: string
  body: string
  status: EmailStatus
  approved_by: string | null
  approved_at: string | null
  approved_hash: string | null
  sent_at: string | null
  delivery_mode: MailMode | null
  last_error: string | null
  error_permanent: number
  provider_message_id: string | null
  created_at: string
  updated_at: string
}

function mapDraft(row: DraftRow): EmailDraft {
  return {
    id: row.id,
    template: row.template,
    campaign_id: row.campaign_id,
    request_id: row.request_id,
    influencer_id: row.influencer_id,
    to_email: row.to_email,
    to_name: row.to_name,
    from_email: row.from_email,
    from_name: row.from_name,
    reply_to: row.reply_to,
    subject: row.subject,
    body: row.body,
    status: row.status,
    approved_by: row.approved_by,
    approved_at: row.approved_at,
    sent_at: row.sent_at,
    delivery_mode: row.delivery_mode,
    last_error: row.last_error,
    error_permanent: bool(row.error_permanent),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

function getDraftRow(ctx: Pick<AppContext, 'db'>, id: number): DraftRow {
  const row = ctx.db.get<DraftRow>('SELECT * FROM email_drafts WHERE id = ?', [id])
  if (!row) throw notFound(`메일 초안 #${id}`)
  return row
}

export function getDraft(ctx: Pick<AppContext, 'db'>, id: number): EmailDraft {
  return mapDraft(getDraftRow(ctx, id))
}

export function listSendLog(ctx: Pick<AppContext, 'db'>, draftId: number): EmailSendLog[] {
  return ctx.db.all<EmailSendLog>('SELECT * FROM email_send_log WHERE draft_id = ? ORDER BY id DESC', [draftId]).map((r) => ({ ...r }))
}

/** 초안 1건의 처리 기록(작성·수정·승인·발송…) — 최신순 */
export function listDraftActivity(ctx: Pick<AppContext, 'db'>, draftId: number): ActivityEntry[] {
  return listActivity(ctx, { entityType: 'email_draft', entityId: draftId, limit: 100 })
}

/** LIKE 검색어의 %, _ 를 글자 그대로 찾도록 이스케이프합니다. (ESCAPE '\' 와 함께 씁니다) */
function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`
}

export function contentHash(d: Pick<DraftRow, 'to_email' | 'to_name' | 'from_email' | 'from_name' | 'reply_to' | 'subject' | 'body'>): string {
  return createHash('sha256')
    .update(JSON.stringify([d.to_email, d.to_name ?? '', d.from_email, d.from_name ?? '', d.reply_to ?? '', d.subject, d.body]))
    .digest('hex')
}

export function emailCounts(ctx: Pick<AppContext, 'db'>): Record<EmailStatus, number> {
  const counts = Object.fromEntries(EMAIL_STATUSES.map((s) => [s, 0])) as Record<EmailStatus, number>
  for (const r of ctx.db.all<{ status: EmailStatus; n: number }>('SELECT status, COUNT(*) AS n FROM email_drafts GROUP BY status')) {
    counts[r.status] = r.n
  }
  return counts
}

export interface DraftFilter {
  status?: EmailStatus
  campaign_id?: number
  request_id?: number
  q?: string
}

/** 목록 조건(상태·캠페인·요청·검색어)을 WHERE 절로 바꿉니다. 목록과 건수가 같은 조건을 씁니다. */
function draftFilterSql(filter: DraftFilter): { where: string; params: Record<string, string | number> } {
  const where: string[] = []
  const params: Record<string, string | number> = {}
  if (filter.status) {
    where.push('status = :status')
    params.status = filter.status
  }
  if (filter.campaign_id) {
    where.push('campaign_id = :campaign_id')
    params.campaign_id = filter.campaign_id
  }
  if (filter.request_id) {
    where.push('request_id = :request_id')
    params.request_id = filter.request_id
  }
  const q = filter.q?.trim()
  if (q) {
    const conds = [`subject LIKE :q ESCAPE '\\'`, `to_email LIKE :q ESCAPE '\\'`, `to_name LIKE :q ESCAPE '\\'`]
    params.q = likePattern(q)
    // 요청·캠페인 코드로도 찾습니다. (예: REQ-0003, CMP-0002)
    const req = /^REQ-?0*(\d+)$/i.exec(q)
    if (req) {
      conds.push('request_id = :q_request')
      params.q_request = Number(req[1])
    }
    const cmp = /^CMP-?0*(\d+)$/i.exec(q)
    if (cmp) {
      conds.push('campaign_id = :q_campaign')
      params.q_campaign = Number(cmp[1])
    }
    where.push(`(${conds.join(' OR ')})`)
  }
  return { where: where.length ? `WHERE ${where.join(' AND ')}` : '', params }
}

/** 초안 목록(최근 변경 순). limit 을 주면 그만큼만 돌려줍니다(화면 목록은 끊어서 불러옵니다). */
export function listDrafts(ctx: Pick<AppContext, 'db'>, filter: DraftFilter & { limit?: number } = {}): EmailDraft[] {
  const { where, params } = draftFilterSql(filter)
  const limit = filter.limit && filter.limit > 0 ? ` LIMIT ${Math.floor(filter.limit)}` : ''
  return ctx.db.all<DraftRow>(`SELECT * FROM email_drafts ${where} ORDER BY updated_at DESC, id DESC${limit}`, params).map(mapDraft)
}

/** 목록 조건에 맞는 초안 수 */
export function countDrafts(ctx: Pick<AppContext, 'db'>, filter: DraftFilter = {}): number {
  const { where, params } = draftFilterSql(filter)
  return ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM email_drafts ${where}`, params)?.n ?? 0
}

export interface DraftInput {
  template?: EmailTemplate
  campaign_id?: number
  request_id?: number
  influencer_id?: number
  to_email: string
  to_name?: string
  from_email?: string
  from_name?: string
  reply_to?: string
  subject: string
  body: string
}

export function createDraft(ctx: AppContext, input: DraftInput, actor: Actor = '운영자'): EmailDraft {
  assertHeaderSafe(input)
  return ctx.db.transaction(() => {
    const now = ctx.now().toISOString()
    const id = ctx.db.insert(
      `INSERT INTO email_drafts
         (template, campaign_id, request_id, influencer_id, to_email, to_name, from_email, from_name, reply_to, subject, body, status, created_at, updated_at)
       VALUES (:template, :campaign_id, :request_id, :influencer_id, :to_email, :to_name, :from_email, :from_name, :reply_to, :subject, :body, 'draft', :now, :now)`,
      {
        template: input.template ?? 'custom',
        campaign_id: input.campaign_id ?? null,
        request_id: input.request_id ?? null,
        influencer_id: input.influencer_id ?? null,
        to_email: input.to_email.trim(),
        to_name: input.to_name ?? null,
        from_email: (input.from_email ?? ctx.config.mail.from).trim(),
        from_name: input.from_name ?? ctx.config.mail.fromName,
        reply_to: input.reply_to ?? null,
        subject: input.subject,
        body: input.body,
        now,
      },
    )
    logActivity(ctx, {
      entityType: 'email_draft',
      entityId: id,
      action: 'email.drafted',
      actor,
      message: `메일 초안을 만들었어요: "${input.subject}" → ${input.to_email}. 보내기 전에 검토해 주세요.`,
      meta: { template: input.template ?? 'custom', request_id: input.request_id, campaign_id: input.campaign_id },
    })
    return getDraft(ctx, id)
  })
}

function won(n: number): string {
  return `${n.toLocaleString('ko-KR')}원`
}

/** 반려 사유 프리셋(화면용 해요체)을 메일 본문 말투(합니다체)로 바꿉니다. 직접 쓴 사유는 그대로 둡니다. */
const REJECTION_REASON_MAIL: Record<(typeof REJECTION_REASON_PRESETS)[number], string> = {
  '제품 정보(URL·가격)를 확인할 수 없어요.': '제품 정보(URL·가격)를 확인할 수 없었습니다.',
  '월 예산 대비 최소 인플루언서 수가 많아 진행이 어려워요.': '월 예산 대비 최소 인플루언서 수가 많아 진행이 어렵습니다.',
  '현재 운영 중인 카테고리와 맞지 않아요.': '현재 운영 중인 카테고리와 맞지 않습니다.',
  '광고 심의상 집행이 어려운 품목이에요.': '광고 심의상 집행이 어려운 품목입니다.',
}
export function rejectionReasonForMail(reason: string | null): string {
  const text = reason?.trim()
  if (!text) return '-'
  return (REJECTION_REASON_MAIL as Record<string, string>)[text] ?? text
}

/**
 * 템플릿으로 초안을 만듭니다. 요청 승인/거절 시 자동으로 호출됩니다(발송은 운영자 승인 후).
 * 요청 안내는 요청 상태와 맞을 때만 만들고(승인 안내 ↔ 승인된 요청, 거절 안내 ↔ 거절된 요청), 요청의 캠페인에만 연결합니다.
 */
export function createTemplateDraft(
  ctx: AppContext,
  template: Exclude<EmailTemplate, 'custom'>,
  refs: { requestId?: number; campaignId?: number; influencerId?: number },
  actor: Actor = '운영자',
): EmailDraft {
  const base = ctx.config.publicBaseUrl
  if (template === 'request_approved' || template === 'request_rejected') {
    const r = ctx.db.get<{
      id: number
      status: RequestStatus
      product_name: string
      monthly_budget: number
      min_influencers: number
      rejection_reason: string | null
      tracking_token: string
      contact_name: string
      company_name: string
      email: string | null
      campaign_id: number | null
    }>(
      `SELECT r.id, r.status, r.product_name, r.monthly_budget, r.min_influencers, r.rejection_reason, r.tracking_token,
              a.contact_name, a.company_name, a.email,
              (SELECT c.id FROM campaigns c WHERE c.request_id = r.id) AS campaign_id
         FROM campaign_requests r JOIN advertisers a ON a.id = r.advertiser_id WHERE r.id = ?`,
      [refs.requestId ?? 0],
    )
    if (!r) throw notFound('요청')
    const expected: RequestStatus = template === 'request_approved' ? 'approved' : 'rejected'
    if (r.status !== expected) {
      throw conflict(
        'REQUEST_STATUS_MISMATCH',
        template === 'request_approved'
          ? `${josa(requestCode(r.id), '은/는')} 수락된 요청이 아니라(현재: ${REQUEST_STATUS_LABEL[r.status]}) 수락 안내 메일을 만들 수 없어요.`
          : `${josa(requestCode(r.id), '은/는')} 반려된 요청이 아니라(현재: ${REQUEST_STATUS_LABEL[r.status]}) 검토 결과(반려) 안내 메일을 만들 수 없어요.`,
      )
    }
    if (template === 'request_approved' && refs.campaignId !== undefined && refs.campaignId !== r.campaign_id) {
      throw conflict(
        'CAMPAIGN_MISMATCH',
        r.campaign_id
          ? `수락 안내 메일은 ${requestCode(r.id)}의 캠페인(${campaignCode(r.campaign_id)})에만 연결할 수 있어요.`
          : `${josa(requestCode(r.id), '으로/로')} 만든 캠페인이 없어 수락 안내 메일을 캠페인에 연결할 수 없어요.`,
      )
    }
    if (!r.email) throw conflict('NO_RECIPIENT', '광고주 이메일이 없어 메일 초안을 만들 수 없어요.')
    const contactName = oneLine(r.contact_name)
    const productName = oneLine(r.product_name)
    const track = `${base}/track/${r.tracking_token}`
    const greeting = `${contactName}님, 안녕하세요. simfle 운영팀입니다.`
    const footer = '궁금한 점은 이 메일에 회신해 주세요.\n감사합니다.\n\nsimfle 운영팀 드림'
    if (template === 'request_approved') {
      return createDraft(
        ctx,
        {
          template,
          request_id: r.id,
          campaign_id: r.campaign_id ?? undefined,
          to_email: r.email,
          to_name: contactName,
          subject: `[simfle] '${productName}' 캠페인 요청이 수락되었습니다`,
          body: [
            greeting,
            '',
            `요청하신 '${productName}' 시딩 캠페인 요청(${requestCode(r.id)})이 수락되었습니다.`,
            '캠페인을 개설했고, 제품에 맞는 인플루언서 섭외·선정을 시작합니다.',
            '진행 상황은 아래 링크에서 언제든 확인하실 수 있습니다.',
            '',
            `▶ 진행 현황 보기: ${track}`,
            '',
            `- 제품명: ${productName}`,
            `- 월 예산: ${won(r.monthly_budget)}`,
            `- 최소 인플루언서 수: ${r.min_influencers}명`,
            '',
            footer,
          ].join('\n'),
        },
        actor,
      )
    }
    return createDraft(
      ctx,
      {
        template,
        request_id: r.id,
        to_email: r.email,
        to_name: contactName,
        subject: `[simfle] '${productName}' 캠페인 요청 검토 결과 안내`,
        body: [
          greeting,
          '',
          `요청하신 '${productName}' 시딩 캠페인 요청(${requestCode(r.id)})을 검토했으나, 이번에는 진행이 어렵다는 말씀을 드립니다.`,
          '',
          `■ 사유: ${rejectionReasonForMail(r.rejection_reason)}`,
          '',
          '조건(예산·인원·일정)을 조정해 다시 요청해 주시면 다시 검토하겠습니다.',
          `요청 내용은 아래 링크에서 확인하실 수 있습니다.\n▶ ${track}`,
          '',
          footer,
        ].join('\n'),
      },
      actor,
    )
  }
  // influencer_offer
  const inf = ctx.db.get<{ id: number; display_name: string; handle: string; email: string | null }>(
    'SELECT id, display_name, handle, email FROM influencers WHERE id = ?',
    [refs.influencerId ?? 0],
  )
  if (!inf) throw notFound('인플루언서')
  if (!inf.email) throw conflict('NO_RECIPIENT', `${inf.handle} 님의 이메일이 등록되어 있지 않아 초안을 만들 수 없어요.`)
  const c = ctx.db.get<{ id: number; name: string; status: string; product_name: string; product_url: string; recruit_deadline: string | null }>(
    'SELECT id, name, status, product_name, product_url, recruit_deadline FROM campaigns WHERE id = ?',
    [refs.campaignId ?? 0],
  )
  if (!c) throw notFound('캠페인')
  if (c.status === 'completed') {
    throw conflict('CAMPAIGN_CLOSED', `완료된 캠페인(${campaignCode(c.id)})으로는 제안 메일을 만들 수 없어요. 진행 중인 캠페인을 골라 주세요.`)
  }
  // 같은 캠페인·같은 사람에게 아직 보내지 않은 제안 초안이 있으면 또 만들지 않습니다(두 번 클릭·두 탭·중복 제안 방지).
  const existing = ctx.db.get<{ id: number; status: EmailStatus }>(
    `SELECT id, status FROM email_drafts
      WHERE template = 'influencer_offer' AND campaign_id = ? AND influencer_id = ? AND status IN ('draft', 'approved')
      ORDER BY id DESC LIMIT 1`,
    [c.id, inf.id],
  )
  if (existing) {
    throw conflict('OFFER_DRAFT_EXISTS', '이 캠페인으로 만든 제안 메일 초안이 이미 있어요. 메일 화면에서 확인해 주세요.', {
      draft_id: existing.id,
      status: existing.status,
    })
  }
  const displayName = oneLine(inf.display_name)
  const productName = oneLine(c.product_name)
  return createDraft(
    ctx,
    {
      template,
      campaign_id: c.id,
      influencer_id: inf.id,
      to_email: inf.email,
      to_name: displayName,
      subject: `[simfle] '${productName}' 제품 협찬 캠페인을 제안드립니다`,
      body: [
        `${displayName}님, 안녕하세요. simfle 운영팀입니다.`,
        '',
        `${inf.handle} 채널의 콘텐츠를 보고 '${productName}' 협찬 캠페인을 제안드리고 싶어 연락드렸습니다.`,
        '',
        `- 캠페인: ${c.name}`,
        `- 제품 정보: ${c.product_url}`,
        `- 모집 마감: ${c.recruit_deadline ?? '추후 안내'}`,
        '',
        '참여를 원하시면 이 메일에 회신해 주세요. 조건과 가이드를 안내해 드리겠습니다.',
        '',
        '감사합니다.\nsimfle 운영팀 드림',
      ].join('\n'),
    },
    actor,
  )
}

export interface DraftPatch {
  to_email?: string
  to_name?: string
  from_email?: string
  from_name?: string
  reply_to?: string | null
  subject?: string
  body?: string
}

export function updateDraft(ctx: AppContext, id: number, patch: DraftPatch, actor: Actor = '운영자'): EmailDraft {
  assertHeaderSafe(patch)
  return ctx.db.transaction(() => {
    const row = getDraftRow(ctx, id)
    if (row.status === 'sent') throw conflict('ALREADY_SENT', '이미 발송된 메일은 수정할 수 없어요. 필요하면 새 초안을 만들어 주세요.')
    if (row.status === 'sending') throw conflict('SENDING', '발송 중인 메일은 수정할 수 없어요.')
    const next = {
      to_email: patch.to_email ?? row.to_email,
      to_name: patch.to_name !== undefined ? patch.to_name || null : row.to_name,
      from_email: patch.from_email ?? row.from_email,
      from_name: patch.from_name !== undefined ? patch.from_name || null : row.from_name,
      reply_to: patch.reply_to !== undefined ? patch.reply_to : row.reply_to,
      subject: patch.subject ?? row.subject,
      body: patch.body ?? row.body,
    }
    if (contentHash(next) === contentHash(row)) return mapDraft(row)
    const wasApproved = row.status === 'approved' || row.status === 'failed'
    ctx.db.run(
      `UPDATE email_drafts
          SET to_email = :to_email, to_name = :to_name, from_email = :from_email, from_name = :from_name,
              reply_to = :reply_to, subject = :subject, body = :body,
              status = 'draft', approved_by = NULL, approved_at = NULL, approved_hash = NULL,
              last_error = NULL, error_permanent = 0, updated_at = :now
        WHERE id = :id`,
      { ...next, id, now: ctx.now().toISOString() },
    )
    logActivity(ctx, {
      entityType: 'email_draft',
      entityId: id,
      action: 'email.edited',
      actor,
      message: wasApproved ? '메일 내용을 수정해 보내기 확정이 풀렸어요. 다시 검토하고 확정해야 보낼 수 있어요.' : '메일 초안을 수정했어요.',
    })
    return getDraft(ctx, id)
  })
}

/** 승인·발송 요청에 붙는 선택 조건 */
export interface DraftGuard {
  /** 화면이 마지막으로 본 초안의 updated_at. 다르면 그사이 다른 곳에서 바뀐 것이므로 처리하지 않습니다. */
  expectedUpdatedAt?: string
}

function assertSeenVersion(row: DraftRow, guard: DraftGuard, action: '보내기 확정' | '발송'): void {
  if (guard.expectedUpdatedAt && guard.expectedUpdatedAt !== row.updated_at) {
    throw conflict(
      'DRAFT_CHANGED',
      `화면을 연 뒤 다른 곳에서 메일이 바뀌었어요. 최신 내용을 다시 확인한 뒤 ${action}해 주세요.`,
      { current_status: row.status, updated_at: row.updated_at },
    )
  }
}

/** SMTP(실제 발송) 모드에서는 서버에 설정된 발신 주소만 쓸 수 있습니다. (발신 주소 위장 방지) */
function assertSenderAllowed(ctx: AppContext, row: DraftRow, next: '보내기 확정' | '발송'): void {
  if (ctx.mailer.mode === 'smtp' && row.from_email.trim().toLowerCase() !== ctx.config.mail.from.trim().toLowerCase()) {
    throw conflict(
      'FROM_NOT_ALLOWED',
      next === '보내기 확정'
        ? `SMTP 발송 모드에서는 서버에 설정된 발신 주소(${ctx.config.mail.from})만 쓸 수 있어요. 발신 주소를 고친 뒤 보내기 확정해 주세요.`
        : `발신 주소는 서버에 설정된 주소(${ctx.config.mail.from})만 쓸 수 있어요. 발신 주소를 고친 뒤 다시 보내기 확정해 주세요.`,
    )
  }
}

export function approveDraft(ctx: AppContext, id: number, actor: Actor = '운영자', guard: DraftGuard = {}): EmailDraft {
  return ctx.db.transaction(() => {
    const row = getDraftRow(ctx, id)
    // 화면이 본 뒤 다른 곳(다른 탭·다른 사람)에서 바뀌었으면 무엇이 바뀌었든 먼저 알려 줍니다.
    assertSeenVersion(row, guard, '보내기 확정')
    if (row.status === 'failed' && bool(row.error_permanent)) {
      throw conflict(
        'PERMANENT_FAILURE',
        '수신 서버가 거부한 메일은 그대로 다시 확정할 수 없어요. 차단 우회 발송은 하지 않아요. 수신 주소나 내용을 고친 뒤 보내기 확정해 주세요.',
      )
    }
    if (row.status !== 'draft' && row.status !== 'failed') {
      throw conflict('INVALID_TRANSITION', `'${EMAIL_STATUS_LABEL[row.status]}' 상태의 메일은 보내기 확정할 수 없어요.`)
    }
    assertAddressesValid(row, '보내기 확정')
    assertSenderAllowed(ctx, row, '보내기 확정')
    const now = ctx.now().toISOString()
    ctx.db.run(
      `UPDATE email_drafts SET status = 'approved', approved_by = ?, approved_at = ?, approved_hash = ?, last_error = NULL, error_permanent = 0, updated_at = ? WHERE id = ?`,
      [actor, now, contentHash(row), now, id],
    )
    logActivity(ctx, {
      entityType: 'email_draft',
      entityId: id,
      action: 'email.approved',
      actor,
      message: `메일 보내기를 확정했어요: "${row.subject}" → ${row.to_email}`,
    })
    return getDraft(ctx, id)
  })
}

export function revokeApproval(ctx: AppContext, id: number, actor: Actor = '운영자'): EmailDraft {
  return ctx.db.transaction(() => {
    const row = getDraftRow(ctx, id)
    if (row.status !== 'approved' && row.status !== 'failed') {
      throw conflict('INVALID_TRANSITION', `'${EMAIL_STATUS_LABEL.approved}' 상태의 메일만 확정을 취소할 수 있어요.`)
    }
    if (row.status === 'failed' && bool(row.error_permanent)) {
      // 승인 취소 → 재승인으로 같은 내용을 다시 보내는 우회를 막습니다. 고쳐 저장하면(수정) 검토 대기로 돌아갑니다.
      throw conflict(
        'PERMANENT_FAILURE',
        `수신 서버가 거부한 메일은 확정을 취소했다가 다시 확정하는 방식으로 재발송할 수 없어요. 차단 우회 발송은 하지 않아요. 수신 주소나 내용을 고쳐 저장하면 '${EMAIL_STATUS_LABEL.draft}' 상태로 돌아가요.`,
      )
    }
    ctx.db.run(
      `UPDATE email_drafts SET status = 'draft', approved_by = NULL, approved_at = NULL, approved_hash = NULL, last_error = NULL, error_permanent = 0, updated_at = ? WHERE id = ?`,
      [ctx.now().toISOString(), id],
    )
    logActivity(ctx, { entityType: 'email_draft', entityId: id, action: 'email.approval_revoked', actor, message: '메일 보내기 확정을 취소했어요.' })
    return getDraft(ctx, id)
  })
}

/** 승인된 메일 1건 발송. 승인 전이거나 승인 후 내용이 바뀌었으면 발송하지 않습니다. */
export async function sendDraft(ctx: AppContext, id: number, actor: Actor = '운영자', guard: DraftGuard = {}): Promise<EmailDraft> {
  const row = ctx.db.transaction(() => {
    const r = getDraftRow(ctx, id)
    if (r.status === 'sent') throw conflict('ALREADY_SENT', '이미 발송된 메일이에요. 같은 메일을 다시 보내지 않아요.')
    if (r.status === 'sending') throw conflict('SENDING', '발송 중인 메일이에요. 잠시 후 결과를 확인해 주세요.')
    // 다른 탭에서 고쳐 승인이 풀렸거나 다시 승인된 경우: '승인 전' 보다 '그사이 바뀜' 이 정확한 안내입니다.
    assertSeenVersion(r, guard, '발송')
    if (r.status === 'draft' || !r.approved_at || !r.approved_hash) {
      throw conflict('NOT_APPROVED', '보내기 확정 전에는 메일을 보낼 수 없어요. 내용을 검토하고 먼저 보내기 확정해 주세요.')
    }
    if (r.status === 'failed' && bool(r.error_permanent)) {
      throw conflict(
        'PERMANENT_FAILURE',
        '수신 서버가 거부한 메일이라 다시 보낼 수 없어요. 차단 우회 발송은 하지 않아요. 수신 주소나 내용을 고친 뒤 다시 보내기 확정해 주세요.',
      )
    }
    if (contentHash(r) !== r.approved_hash) {
      throw conflict('APPROVAL_STALE', '확정한 뒤 내용이 바뀌었어요. 다시 검토하고 보내기 확정해 주세요.')
    }
    assertAddressesValid(r, '발송')
    assertSenderAllowed(ctx, r, '발송')
    ctx.db.run(`UPDATE email_drafts SET status = 'sending', updated_at = ? WHERE id = ?`, [ctx.now().toISOString(), id])
    return r
  })

  let result: MailResult
  // 메일러가 결과를 돌려주지 못하고 예외를 던지면 실제로 나갔는지 알 수 없습니다 → 실패로 남기고 승인을 해제합니다.
  let outcomeUnknown = false
  try {
    result = await ctx.mailer.send({
      from: row.from_email,
      fromName: row.from_name,
      to: row.to_email,
      toName: row.to_name,
      replyTo: row.reply_to,
      subject: row.subject,
      text: row.body,
    })
  } catch (err) {
    outcomeUnknown = true
    // 원문(내부 경로·스택이 들어 있을 수 있음)은 서버 로그에만 남깁니다.
    logRawError(`메일 #${id} 발송 중 메일러 예외`, err)
    result = {
      ok: false,
      mode: ctx.mailer.mode,
      permanent: false,
      error: `메일 발송 중 예기치 않은 오류가 나 결과를 확인하지 못했어요(${errorReason(err)}). 중복 발송을 막기 위해 보내기 확정을 풀었어요. 발송 기록을 확인한 뒤 필요하면 다시 확정해 주세요.`,
    }
  }

  const at = ctx.now().toISOString()
  // 결과는 초안이 여전히 '발송중'일 때만 반영합니다. (그사이 복원·서버 재시작 정리 등으로 바뀌었으면 덮어쓰지 않음)
  const applied = ctx.db.transaction(() => {
    const res = result.ok
      ? ctx.db.run(
          `UPDATE email_drafts SET status = 'sent', sent_at = ?, delivery_mode = ?, provider_message_id = ?, last_error = NULL, error_permanent = 0, updated_at = ?
            WHERE id = ? AND status = 'sending'`,
          [at, result.mode, result.messageId, at, id],
        )
      : outcomeUnknown
        ? ctx.db.run(
            `UPDATE email_drafts SET status = 'failed', delivery_mode = ?, last_error = ?, error_permanent = 0,
                    approved_by = NULL, approved_at = NULL, approved_hash = NULL, updated_at = ?
              WHERE id = ? AND status = 'sending'`,
            [result.mode, result.error, at, id],
          )
        : ctx.db.run(
            `UPDATE email_drafts SET status = 'failed', delivery_mode = ?, last_error = ?, error_permanent = ?, updated_at = ?
              WHERE id = ? AND status = 'sending'`,
            [result.mode, result.error, result.permanent ? 1 : 0, at, id],
          )
    const ok = res.changes === 1
    const current = ok ? null : (ctx.db.get<{ status: EmailStatus }>('SELECT status FROM email_drafts WHERE id = ?', [id]) ?? null)
    // 발송 시도 기록은 초안이 남아 있으면 항상 남깁니다(실제로 나갔는지가 가장 중요한 기록).
    if (ok || current) {
      ctx.db.insert(
        `INSERT INTO email_send_log (draft_id, mode, result, error, message_id, attempted_at, actor) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, result.mode, result.ok ? 'success' : 'failure', result.ok ? null : result.error, result.ok ? result.messageId : null, at, actor],
      )
    }
    const outcome = result.ok
      ? `메일을 보냈어요${result.mode === 'demo' ? '(데모 발송 — 실제 메일 아님)' : ''}: "${row.subject}" → ${row.to_email}`
      : `메일을 보내지 못했어요: ${result.error}`
    logActivity(ctx, {
      entityType: 'email_draft',
      entityId: id,
      action: result.ok ? 'email.sent' : 'email.failed',
      actor,
      message: ok
        ? outcome
        : `${outcome} — 결과를 기록하는 사이 메일 상태가 바뀌어(${current ? `현재 '${EMAIL_STATUS_LABEL[current.status]}'` : '초안이 없어짐'}) 상태는 바꾸지 않았어요. 발송 기록을 확인해 주세요.`,
      meta: ok ? { mode: result.mode } : { mode: result.mode, status_applied: false, current_status: current?.status ?? null },
    })
    return { ok, current }
  })
  if (!applied.ok) {
    const what = result.ok ? `메일은 ${result.mode === 'demo' ? '데모 발송' : '발송'}되었지만` : '메일 발송에 실패했지만'
    throw conflict(
      'SEND_STATE_CHANGED',
      `${what}, 결과를 기록하는 사이 다른 곳에서 메일 상태가 바뀌어(${applied.current ? `현재 '${EMAIL_STATUS_LABEL[applied.current.status]}'` : '초안이 없어짐'}) 상태를 덮어쓰지 않았어요. 발송 기록을 확인한 뒤 필요하면 다시 처리해 주세요.`,
      { result: result.ok ? 'success' : 'failure', mode: result.mode, current_status: applied.current?.status ?? null },
    )
  }
  return getDraft(ctx, id)
}

export function deleteDraft(ctx: AppContext, id: number, actor: Actor = '운영자'): void {
  ctx.db.transaction(() => {
    const row = getDraftRow(ctx, id)
    if (row.status === 'sending') throw conflict('SENDING', '발송 중인 메일은 삭제할 수 없어요. 결과가 나온 뒤 다시 확인해 주세요.')
    if (row.status === 'sent') {
      throw conflict('ALREADY_SENT', '발송된 메일은 기록으로 남기 위해 삭제할 수 없어요.')
    }
    // 발송 시도 기록(email_send_log)은 초안을 지우면 함께 지워지므로, 시도한 적이 있는 초안은 지우지 않습니다.
    const attempts = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM email_send_log WHERE draft_id = ?', [id])?.n ?? 0
    if (attempts > 0) {
      throw conflict(
        'SEND_LOG_EXISTS',
        `발송 시도 기록이 있는 메일은 기록 보존을 위해 삭제할 수 없어요(발송 시도 ${attempts}회). 다시 보내려면 내용을 고쳐 다시 확정하고, 필요 없으면 그대로 두세요.`,
        { attempts },
      )
    }
    ctx.db.run('DELETE FROM email_drafts WHERE id = ?', [id])
    logActivity(ctx, { entityType: 'email_draft', entityId: id, action: 'email.deleted', actor, message: `메일 초안을 삭제했어요: "${row.subject}"` })
  })
}

/**
 * 서버가 발송 도중 멈췄다면 결과를 알 수 없으므로 실패로 돌리고 재승인을 요구합니다(중복 발송 방지).
 * 승인 정보(승인자·시각·해시)를 지워 화면에서도 "다시 승인 필요"로 보이게 하고, 활동 기록을 남깁니다.
 */
export function recoverInterruptedSends(ctx: AppContext): number {
  return ctx.db.transaction(() => {
    const rows = ctx.db.all<{ id: number; subject: string; to_email: string }>(
      `SELECT id, subject, to_email FROM email_drafts WHERE status = 'sending' ORDER BY id`,
    )
    const now = ctx.now().toISOString()
    for (const r of rows) {
      ctx.db.run(
        `UPDATE email_drafts
            SET status = 'failed', error_permanent = 0, approved_by = NULL, approved_at = NULL, approved_hash = NULL,
                last_error = '서버 재시작으로 발송 결과를 확인하지 못했어요. 발송 기록을 확인한 뒤 필요하면 다시 확정해 주세요.',
                updated_at = ?
          WHERE id = ? AND status = 'sending'`,
        [now, r.id],
      )
      logActivity(ctx, {
        entityType: 'email_draft',
        entityId: r.id,
        action: 'email.send_interrupted',
        actor: '시스템',
        message: `서버가 보내는 도중 멈춰 결과를 확인하지 못했어요: "${r.subject}" → ${r.to_email}. 두 번 나가지 않도록 보내기 확정을 풀었어요.`,
      })
    }
    return rows.length
  })
}
