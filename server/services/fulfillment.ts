/**
 * 배송 상태와 게시물 확인.
 * 개인정보(수령인·연락처·주소)는 로그인한 광고주(자기 캠페인)와 운영자만 받습니다.
 * 진행 현황 링크(요청 추적 토큰)로는 배송·게시물을 읽거나 바꿀 수 없습니다.
 * 인플루언서는 자기 배송지 토큰으로만 자기 정보를 고칩니다.
 */
import { randomBytes } from 'node:crypto'
import {
  CARRIERS,
  POST_STATUS_LABEL,
  SHIPMENT_STATUS_LABEL,
  SHIPMENT_TRANSITIONS,
  carrierByCode,
  carrierByLabel,
  checkPostUrl,
  POST_CHANNEL_NAMES,
  type CarrierCode,
  type PostStatus,
  type ShipmentStatus,
} from '../../shared/fulfillment.js'
import type { Actor } from '../../shared/domain.js'
import { josa } from '../../shared/text.js'
import { socialReady } from '../config.js'
import type { AppContext } from '../context.js'
import { AppError, notFound } from '../http.js'
import { logActivity } from './activity.js'
import {
  instagramMedia,
  instagramOembed,
  instagramShortcode,
  judgeCaption,
  naverBlogOg,
  platformOf,
  requiredTags,
  threadsPosts,
  threadsShortcode,
  youtubeVideo,
  youtubeVideoId,
  type FetchLike,
} from './post-check.js'
import { decryptSecret, encryptSecret } from './secret-box.js'
import { refreshInstagramToken } from './social.js'
import { addDays, seoulDateString } from './time.js'

type Ctx = AppContext

const DAY = 86_400_000

interface ShipRow {
  id: number
  participation_id: number
  status: ShipmentStatus
  recipient_name: string | null
  phone: string | null
  address1: string | null
  address2: string | null
  memo: string | null
  carrier: string | null
  tracking_number: string | null
  address_updated_at: string | null
  shipped_at: string | null
  in_transit_at: string | null
  delivered_at: string | null
  status_updated_at: string | null
  post_deadline: string | null
  last_sync_at: string | null
  last_sync_error: string | null
  access_token: string
  campaign_id: number
  influencer_id: number
  handle: string
  display_name: string
  email: string | null
  is_sample: number
  guide_content: string | null
  required_hashtags: string | null
  content_deadline: string | null
  product_name: string
  campaign_name: string
  stage: string
}

interface PostRow {
  id: number
  participation_id: number
  url: string
  platform: string
  status: PostStatus
  reachable: number
  public_confirmed: number
  preview_html: string | null
  title: string | null
  caption: string | null
  hashtags_ok: number | null
  disclosure_ok: number | null
  check_note: string | null
  like_count: number | null
  comment_count: number | null
  provider_media_id: string | null
  metrics_updated_at: string | null
  rejection_reason: string | null
  deadline_at: string | null
  submitted_at: string
  checked_at: string | null
  reviewed_at: string | null
  reviewed_by: string | null
}

interface EventRow {
  id: number
  status: string
  note: string | null
  actor: string
  source: string
  created_at: string
}

const SHIP_SELECT = `
  SELECT s.*, p.campaign_id, p.influencer_id, p.stage, i.handle, i.display_name, i.email, i.is_sample,
         c.guide_content, c.required_hashtags, c.content_deadline, c.product_name, c.name AS campaign_name
    FROM shipments s
    JOIN participations p ON p.id = s.participation_id
    JOIN influencers i ON i.id = p.influencer_id
    JOIN campaigns c ON c.id = p.campaign_id`

export function ensureShipment(ctx: Ctx, participationId: number): number {
  const token = randomBytes(18).toString('base64url')
  const now = ctx.now().toISOString()
  ctx.db.run(
    `INSERT OR IGNORE INTO shipments (participation_id, status, access_token, status_updated_at, created_at, updated_at)
     VALUES (?, 'address_pending', ?, ?, ?, ?)`,
    [participationId, token, now, now, now],
  )
  const row = ctx.db.get<{ id: number; created_at: string }>('SELECT id, created_at FROM shipments WHERE participation_id = ?', [participationId])
  if (!row) throw notFound('배송')
  if (row.created_at === now) {
    ctx.db.run(
      `INSERT INTO shipment_events (shipment_id, status, note, actor, source, created_at) VALUES (?, 'address_pending', NULL, '시스템', 'system', ?)`,
      [row.id, now],
    )
  }
  return row.id
}

function shipById(ctx: Ctx, id: number): ShipRow {
  const row = ctx.db.get<ShipRow>(`${SHIP_SELECT} WHERE s.id = ?`, [id])
  if (!row) throw notFound('배송')
  return row
}

function shipByToken(ctx: Ctx, token: string): ShipRow {
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(token)) throw notFound('배송지')
  const row = ctx.db.get<ShipRow>(`${SHIP_SELECT} WHERE s.access_token = ?`, [token])
  if (!row) throw notFound('배송지')
  return row
}

function eventsOf(ctx: Ctx, shipmentId: number): EventRow[] {
  return ctx.db.all<EventRow>('SELECT id, status, note, actor, source, created_at FROM shipment_events WHERE shipment_id = ? ORDER BY id', [shipmentId])
}

function latestPost(ctx: Pick<Ctx, 'db'>, participationId: number): PostRow | null {
  return ctx.db.get<PostRow>('SELECT * FROM post_submissions WHERE participation_id = ? ORDER BY id DESC LIMIT 1', [participationId]) ?? null
}

function overdue(row: ShipRow, post: PostRow | null, now: Date): boolean {
  const deadline = post?.deadline_at ?? row.post_deadline ?? row.content_deadline
  if (!deadline) return false
  if (post?.status === 'approved') return false
  // 마감 전에 냈고 반려·자동 확인 실패가 아니면 기다리는 쪽은 광고주·운영자 — 인플루언서가 늦은 것이 아닙니다.
  if (post && post.status !== 'rejected' && post.status !== 'auto_fail' && new Date(post.submitted_at).getTime() <= new Date(deadline).getTime()) return false
  return new Date(deadline).getTime() < now.getTime()
}

function view(ctx: Ctx, row: ShipRow, opts: { pii: boolean; link?: boolean }) {
  const post = latestPost(ctx, row.participation_id)
  const carrier = carrierByCode(row.carrier)
  const now = ctx.now()
  return {
    id: row.id,
    participation_id: row.participation_id,
    campaign_id: row.campaign_id,
    status: row.status,
    recipient_name: opts.pii ? row.recipient_name : null,
    phone: opts.pii ? row.phone : null,
    address1: opts.pii ? row.address1 : null,
    address2: opts.pii ? row.address2 : null,
    memo: opts.pii ? row.memo : null,
    carrier: row.carrier,
    carrier_label: carrier?.label ?? null,
    tracking_number: row.tracking_number,
    tracking_url: carrier && row.tracking_number ? carrier.trackingUrl(row.tracking_number) : null,
    shipped_at: row.shipped_at,
    in_transit_at: row.in_transit_at,
    delivered_at: row.delivered_at,
    post_deadline: post?.deadline_at ?? row.post_deadline,
    overdue: overdue(row, post, now),
    address_updated_at: row.address_updated_at,
    last_sync_at: row.last_sync_at,
    last_sync_error: row.last_sync_error,
    ship_path: opts.link ? `/ship/${row.access_token}` : null,
    influencer: { id: row.influencer_id, handle: row.handle, display_name: row.display_name, is_sample: row.is_sample === 1 },
    events: eventsOf(ctx, row.id),
    post: post
      ? {
          id: post.id,
          url: post.url,
          platform: post.platform,
          status: post.status,
          public_confirmed: post.public_confirmed === 1,
          preview_html: post.preview_html,
          title: post.title,
          caption: post.caption,
          hashtags_ok: post.hashtags_ok === null ? null : post.hashtags_ok === 1,
          disclosure_ok: post.disclosure_ok === null ? null : post.disclosure_ok === 1,
          check_note: post.check_note,
          like_count: post.like_count,
          comment_count: post.comment_count,
          rejection_reason: post.rejection_reason,
          submitted_at: post.submitted_at,
          checked_at: post.checked_at,
          reviewed_at: post.reviewed_at,
        }
      : null,
  }
}

export function integrationFlags(ctx: Pick<Ctx, 'config'>) {
  const c = ctx.config
  return {
    tracking_sync: (c.sweettrackerApiKey ? 'sweettracker' : 'manual') as 'sweettracker' | 'manual',
    tracking_label: c.sweettrackerApiKey ? '자동조회' : '자동조회 연동 필요',
    instagram: socialReady(c.instagram),
    threads: socialReady(c.threads),
    youtube: !!c.youtubeApiKey,
    naver: !!(c.naver.clientId && c.naver.clientSecret),
    instagram_redirect_uri: c.instagram.redirectUri,
    privacy_path: '/privacy',
    meta_marketing: '연동 필요' as const,
    cafe24: '연동 필요' as const,
  }
}

const SELECTED_STAGES = new Set(['approved', 'contracted', 'shipped', 'content_review', 'upload_confirmed', 'settled'])

/** 메일 제목·본문에 넣는 이름 — 줄바꿈·제어 문자를 공백으로 바꿔 한 줄로 만듭니다. */
function oneLine(v: string): string {
  return v.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/ {2,}/g, ' ').trim()
}

/** '○○ 캠페인' 처럼 이름이 이미 '캠페인'으로 끝나면 한 번만 씁니다. */
function campaignPhrase(name: string): string {
  return /캠페인$/.test(name) ? `'${name}'` : `'${name}' 캠페인`
}

/**
 * 선정 안내 + 배송지 입력 요청 메일 초안(발송은 운영자가 메일 화면에서 확인한 뒤).
 * 링크는 로그인 없이 열리는 배송지 입력 링크(/ship/:token)입니다. 같은 링크에서 송장·배송 상태를 보고, 받은 뒤 게시물 주소도 제출합니다.
 * 인플루언서 계정에 배송지가 이미 있으면(발송 준비) 입력 대신 확인을 부탁합니다.
 */
export function selectionMail(input: { displayName: string; campaignName: string; productName: string; shipUrl: string; addressOnFile: boolean }) {
  const name = oneLine(input.displayName)
  const campaign = campaignPhrase(oneLine(input.campaignName))
  const product = oneLine(input.productName)
  const subject = input.addressOnFile
    ? `[simfle] ${campaign}에 선정되셨습니다 · 배송지를 확인해 주세요`
    : `[simfle] ${campaign}에 선정되셨습니다 · 배송지를 입력해 주세요`
  const body = [
    `${name}님, 안녕하세요. simfle 운영팀입니다.`,
    '',
    `${campaign}에 선정되셨습니다. 함께해 주셔서 감사합니다.`,
    '',
    ...(input.addressOnFile
      ? [
          `계정에 등록해 두신 배송지로 '${product}' 제품을 보내 드릴 예정입니다.`,
          '받으실 곳이 바뀌었다면 아래 배송지 입력 링크에서 고쳐 주세요. 로그인 없이 바로 열립니다.',
        ]
      : [
          `'${product}' 제품을 보내 드리려면 받으실 배송지가 필요합니다.`,
          '아래 배송지 입력 링크에서 받는 분 이름·연락처·주소를 남겨 주세요. 로그인 없이 바로 열립니다.',
        ]),
    '',
    `▶ 배송지 입력: ${input.shipUrl}`,
    '',
    '제품을 보내면 같은 링크에서 송장번호와 배송 상태를 확인하실 수 있고,',
    '제품을 받으신 뒤에는 같은 링크에서 게시물 주소를 제출해 주시면 됩니다.',
    `이 링크는 ${name}님 전용입니다. 다른 분과 공유하지 말아 주세요.`,
    '',
    '궁금한 점은 이 메일에 회신해 주세요.',
    '감사합니다.',
    '',
    'simfle 운영팀 드림',
  ].join('\n')
  return { subject, body }
}

export function onParticipantSelected(ctx: Ctx, participationId: number) {
  const shipId = ensureShipment(ctx, participationId)
  const info = ctx.db.get<{ influencer_id: number; email: string | null; display_name: string; product_name: string; campaign_name: string; campaign_id: number }>(
    `SELECT p.influencer_id, i.email, i.display_name, c.product_name, c.name AS campaign_name, p.campaign_id
       FROM participations p JOIN influencers i ON i.id = p.influencer_id JOIN campaigns c ON c.id = p.campaign_id WHERE p.id = ?`,
    [participationId],
  )
  if (!info) return
  const account = ctx.db.get<{ recipient_name: string | null; phone: string | null; address1: string | null; address2: string | null; memo: string | null }>(
    'SELECT recipient_name, phone, address1, address2, memo FROM influencer_accounts WHERE influencer_id = ?',
    [info.influencer_id],
  )
  const now = ctx.now().toISOString()
  if (account?.recipient_name && account.phone && account.address1) {
    ctx.db.run(
      `UPDATE shipments SET recipient_name = ?, phone = ?, address1 = ?, address2 = ?, memo = ?, status = 'ready_to_ship', address_updated_at = ?, status_updated_at = ?, updated_at = ? WHERE id = ? AND status = 'address_pending'`,
      [account.recipient_name, account.phone, account.address1, account.address2, account.memo, now, now, now, shipId],
    )
  }
  const ship = ctx.db.get<{ access_token: string; status: ShipmentStatus }>('SELECT access_token, status FROM shipments WHERE id = ?', [shipId])
  const token = ship?.access_token ?? ''
  ctx.db.insert(
    `INSERT INTO notifications (participation_id, influencer_id, kind, title, body, mail_mode, created_at) VALUES (?, ?, 'address', '배송지 입력', ?, ?, ?)`,
    [participationId, info.influencer_id, `${info.product_name} 캠페인에 선정됐어요. 배송지를 입력해 주세요.`, ctx.mailer.mode, now],
  )
  if (info.email) {
    const mail = selectionMail({
      displayName: info.display_name,
      campaignName: info.campaign_name,
      productName: info.product_name,
      shipUrl: `${ctx.config.publicBaseUrl}/ship/${token}`,
      addressOnFile: ship?.status === 'ready_to_ship',
    })
    ctx.db.insert(
      `INSERT INTO email_drafts (template, campaign_id, influencer_id, to_email, to_name, from_email, from_name, subject, body, status, created_at, updated_at)
       VALUES ('custom', ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
      [info.campaign_id, info.influencer_id, info.email, info.display_name, ctx.config.mail.from, ctx.config.mail.fromName, mail.subject, mail.body, now, now],
    )
  }
  logActivity(ctx, { entityType: 'campaign', entityId: info.campaign_id, action: 'shipment.created', actor: '시스템', message: '선정되어 배송지 입력을 요청했어요.', meta: { participation_id: participationId, ship_token_set: !!token } })
}

/** 단계를 '게시 확인'으로 옮기며 운영자·광고주가 직접 적은 게시물 주소에 남기는 메모 */
export function confirmedByNote(actor: Actor): string {
  return `${josa(actor, '이/가')} 게시 확인하며 등록한 주소예요.`
}

/**
 * 참여 단계를 '게시 확인'·'완료'로 옮기거나 그 단계에서 게시물 URL 을 고치면, 게시물 기록도 같은 주소의 '게시 확인'으로 맞춥니다.
 * (참여 현황의 게시물 URL 과 배송·게시물 탭·광고주 화면·게시물 검수가 서로 다른 상태를 보여 주지 않게 합니다.)
 *  - 가장 최근 게시물이 같은 주소: 검수 전이면 게시 확인으로 바꾸고, 이미 게시 확인이면 그대로 둡니다.
 *  - 가장 최근 게시물이 검수 전이거나 게시 확인인데 주소가 다름: 그 기록을 새 주소로 고칩니다(검수 대기에 옛 주소가 남지 않게).
 *    주소가 바뀌면 옛 주소로 가져온 미리보기·캡션·반응 수는 지웁니다.
 *  - 게시물이 없거나 가장 최근 것이 반려: 게시 확인 기록을 새로 만듭니다.
 * 같은 트랜잭션 안에서 부릅니다(updateParticipation).
 */
export function syncConfirmedPost(ctx: Ctx, participationId: number, url: string, actor: Actor) {
  const latest = latestPost(ctx, participationId)
  const now = ctx.now().toISOString()
  if (latest && latest.url === url) {
    if (latest.status === 'approved') return
    if (latest.status !== 'rejected') {
      ctx.db.run(
        `UPDATE post_submissions SET status = 'approved', review_state = 'approved', rejection_reason = NULL, reviewed_at = ?, reviewed_by = ?, updated_at = ? WHERE id = ?`,
        [now, actor, now, latest.id],
      )
      return
    }
  }
  if (latest && latest.status !== 'rejected') {
    ctx.db.run(
      `UPDATE post_submissions
          SET url = ?, platform = ?, status = 'approved', review_state = 'approved', reachable = 0, public_confirmed = 0,
              preview_html = NULL, title = NULL, caption = NULL, hashtags_ok = NULL, disclosure_ok = NULL, check_note = ?,
              like_count = NULL, comment_count = NULL, provider_media_id = NULL, metrics_updated_at = NULL,
              rejection_reason = NULL, checked_at = NULL, reviewed_at = ?, reviewed_by = ?, updated_at = ?
        WHERE id = ?`,
      [url, platformOf(url), confirmedByNote(actor), now, actor, now, latest.id],
    )
    return
  }
  const deadline = ctx.db.get<{ deadline: string | null }>(
    `SELECT COALESCE(s.post_deadline, c.content_deadline) AS deadline
       FROM participations p JOIN campaigns c ON c.id = p.campaign_id LEFT JOIN shipments s ON s.participation_id = p.id
      WHERE p.id = ?`,
    [participationId],
  )?.deadline ?? null
  ctx.db.insert(
    `INSERT INTO post_submissions (participation_id, url, platform, status, review_state, reachable, public_confirmed, check_note, deadline_at, submitted_at, reviewed_at, reviewed_by, created_at, updated_at)
     VALUES (?, ?, ?, 'approved', 'approved', 0, 0, ?, ?, ?, ?, ?, ?, ?)`,
    [participationId, url, platformOf(url), confirmedByNote(actor), deadline, now, now, actor, now, now],
  )
}

export function listCampaignFulfillment(ctx: Ctx, campaignId: number, opts: { link?: boolean; pii?: boolean } = {}) {
  const ids = ctx.db.all<{ id: number; stage: string }>('SELECT id, stage FROM participations WHERE campaign_id = ? ORDER BY id', [campaignId])
  for (const p of ids) if (SELECTED_STAGES.has(p.stage)) ensureShipment(ctx, p.id)
  const rows = ctx.db.all<ShipRow>(`${SHIP_SELECT} WHERE p.campaign_id = ? ORDER BY s.id`, [campaignId])
  return { ...integrationFlags(ctx), items: rows.map((row) => view(ctx, row, { pii: opts.pii !== false, link: opts.link !== false })) }
}

function addEvent(ctx: Ctx, shipmentId: number, status: ShipmentStatus, actor: Actor, source: 'manual' | 'sweettracker' | 'system', note: string | null) {
  ctx.db.run(
    `INSERT INTO shipment_events (shipment_id, status, note, actor, source, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [shipmentId, status, note, actor, source, ctx.now().toISOString()],
  )
}

/** 서울 날짜(YYYY-MM-DD)의 마지막 순간(23:59:59 KST)을 UTC ISO 로 */
function seoulEndOfDay(date: string): string {
  return new Date(`${date}T23:59:59.000+09:00`).toISOString()
}

/**
 * 게시 마감. 캠페인 콘텐츠 마감이 있으면 그 값(날짜만 있으면 그날 23:59 KST), 없으면 배송 완료일(서울 날짜) + 7일 23:59 KST.
 * UTC 기준으로 7일을 더하면 KST 00:00~09:00 에 배송 완료된 건의 마감 날짜가 하루 당겨져 보였습니다.
 */
export function deadlineFor(ctx: Pick<Ctx, 'now'>, row: Pick<ShipRow, 'content_deadline'>): string {
  if (row.content_deadline) return /^\d{4}-\d{2}-\d{2}$/.test(row.content_deadline) ? seoulEndOfDay(row.content_deadline) : row.content_deadline
  return seoulEndOfDay(addDays(seoulDateString(ctx.now()), 7))
}

const seoulMonthDay = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' })

/** 마감 표시('12월 20일') — 서울 날짜 기준 */
export function deadlineLabel(deadline: string): string {
  const d = new Date(deadline)
  return Number.isNaN(d.getTime()) ? deadline : seoulMonthDay.format(d)
}

/** 배송 완료 안내 메일 — 무엇을(게시물 주소), 언제까지(마감), 어디서(배송지 입력 링크) 내는지 적습니다. 합니다체(선정 안내 메일과 같은 형식). */
export function deliveredMail(input: { displayName: string; campaignName: string; productName: string; deadline: string; shipUrl: string; requiredTags: string[] }) {
  const name = oneLine(input.displayName)
  const campaign = campaignPhrase(oneLine(input.campaignName))
  const product = oneLine(input.productName)
  const due = deadlineLabel(input.deadline)
  const subject = `[simfle] '${product}' 배송 완료 · ${due}까지 게시물 주소를 제출해 주세요`
  const body = [
    `${name}님, 안녕하세요. simfle 운영팀입니다.`,
    '',
    `${campaign}의 '${product}' 제품 배송이 완료되었습니다.`,
    '제품을 사용해 보신 뒤 게시물을 올리고, 아래 링크에서 게시물 주소를 제출해 주세요.',
    '',
    `■ 제출할 것: 올리신 게시물 하나의 주소(${POST_CHANNEL_NAMES} 게시물 링크)`,
    `■ 제출 기한: ${due}까지`,
    '■ 제출하는 곳: 배송지 입력 링크(로그인 없이 바로 열립니다)',
    `▶ ${input.shipUrl}`,
    '',
    input.requiredTags.length
      ? `게시물에는 필수 해시태그 ${josa(input.requiredTags.map((t) => `#${t}`).join(' '), '과/와')} 광고 표기(#광고 또는 #협찬)를 꼭 넣어 주세요.`
      : '게시물에는 광고 표기(#광고 또는 #협찬)를 꼭 넣어 주세요.',
    `이 링크는 ${name}님 전용입니다. 다른 분과 공유하지 말아 주세요.`,
    '',
    '궁금한 점은 이 메일에 회신해 주세요.',
    '감사합니다.',
    '',
    'simfle 운영팀 드림',
  ].join('\n')
  return { subject, body }
}

async function notifyDelivered(ctx: Ctx, row: ShipRow, deadline: string) {
  const shipUrl = `${ctx.config.publicBaseUrl}/ship/${row.access_token}`
  const title = '배송이 완료됐어요'
  const body = `${row.product_name} 게시물 주소를 ${deadlineLabel(deadline)}까지 제출해 주세요.`
  const notificationId = ctx.db.insert(
    `INSERT INTO notifications (participation_id, influencer_id, kind, title, body, mail_mode, created_at)
     VALUES (?, ?, 'post_deadline', ?, ?, ?, ?)`,
    [row.participation_id, row.influencer_id, title, body, ctx.mailer.mode, ctx.now().toISOString()],
  )
  if (!row.email) return
  const mail = deliveredMail({
    displayName: row.display_name,
    campaignName: row.campaign_name,
    productName: row.product_name,
    deadline,
    shipUrl,
    requiredTags: requiredTags(row.guide_content, row.required_hashtags),
  })
  const result = await ctx.mailer.send({
    from: ctx.config.mail.from,
    fromName: ctx.config.mail.fromName,
    to: row.email,
    toName: row.display_name,
    subject: mail.subject,
    text: mail.body,
  })
  if (!result.ok) {
    ctx.db.run(`UPDATE notifications SET mail_mode = ? WHERE id = ?`, [result.mode, notificationId])
  }
}

export async function setShipmentStatus(
  ctx: Ctx,
  row: ShipRow,
  status: ShipmentStatus,
  actor: Actor,
  source: 'manual' | 'sweettracker' | 'system',
  note: string | null,
) {
  if (status === row.status) return shipById(ctx, row.id)
  if (source === 'manual' && !SHIPMENT_TRANSITIONS[row.status].includes(status)) {
    throw new AppError(422, 'SHIPMENT_STATUS', `배송 상태를 '${SHIPMENT_STATUS_LABEL[row.status]}'에서 '${SHIPMENT_STATUS_LABEL[status]}' 상태로 바꿀 수 없어요.`)
  }
  if (status === 'shipped' && (!row.carrier || !row.tracking_number)) {
    throw new AppError(422, 'TRACKING_REQUIRED', '택배사와 송장번호를 넣은 뒤 발송할 수 있어요.')
  }
  const now = ctx.now().toISOString()
  const shippedAt = status === 'shipped' ? now : row.shipped_at
  const transitAt = status === 'in_transit' ? now : row.in_transit_at
  let deliveredAt = row.delivered_at
  let postDeadline = row.post_deadline
  const becameDelivered = status === 'delivered' && row.status !== 'delivered'
  if (becameDelivered) {
    deliveredAt = now
    postDeadline = deadlineFor(ctx, row)
  }
  ctx.db.run(
    `UPDATE shipments SET status = ?, shipped_at = ?, in_transit_at = ?, delivered_at = ?, post_deadline = ?, status_updated_at = ?, updated_at = ?, last_sync_at = ?, last_sync_error = ?
     WHERE id = ?`,
    [status, shippedAt, transitAt, deliveredAt, postDeadline, now, now, source === 'sweettracker' ? now : row.last_sync_at, source === 'sweettracker' ? null : row.last_sync_error, row.id],
  )
  addEvent(ctx, row.id, status, actor, source, note)
  if (status === 'shipped') {
    ctx.db.run(`UPDATE participations SET stage = 'shipped', updated_at = ? WHERE id = ? AND stage IN ('approved','contracted')`, [now, row.participation_id])
  }
  logActivity(ctx, { entityType: 'participation', entityId: row.participation_id, action: 'shipment.status', actor, message: status === 'delivered' ? '배송이 완료됐어요.' : `배송 상태를 ${josa(`'${SHIPMENT_STATUS_LABEL[status]}'`, '으로/로')} 바꿨어요.`, meta: { shipment_id: row.id, status } })
  if (becameDelivered && postDeadline) await notifyDelivered(ctx, { ...row, post_deadline: postDeadline }, postDeadline)
  return shipById(ctx, row.id)
}

export interface AddressInput {
  recipient_name: string
  phone: string
  address1: string
  address2?: string | null
  memo?: string | null
}

export function saveAddress(ctx: Ctx, token: string, input: AddressInput) {
  const row = shipByToken(ctx, token)
  if (row.status === 'cancelled' || row.status === 'returned') {
    throw new AppError(409, 'SHIPMENT_CLOSED', '취소·반송된 배송의 주소는 바꿀 수 없어요.')
  }
  const now = ctx.now().toISOString()
  const next: ShipmentStatus = row.status === 'address_pending' ? 'ready_to_ship' : row.status
  ctx.db.run(
    `UPDATE shipments SET recipient_name = ?, phone = ?, address1 = ?, address2 = ?, memo = ?, address_updated_at = ?, status = ?, status_updated_at = ?, updated_at = ? WHERE id = ?`,
    [input.recipient_name.trim(), input.phone.trim(), input.address1.trim(), input.address2?.trim() || null, input.memo?.trim() || null, now, next, next === row.status ? row.status_updated_at : now, now, row.id],
  )
  if (next !== row.status) addEvent(ctx, row.id, next, '인플루언서', 'manual', '배송지를 등록했어요.')
  return influencerView(ctx, token)
}

export function saveTracking(ctx: Ctx, row: ShipRow, carrier: CarrierCode, trackingNumber: string, actor: Actor) {
  void actor
  const now = ctx.now().toISOString()
  ctx.db.run(
    `UPDATE shipments SET carrier = ?, tracking_number = ?, updated_at = ? WHERE id = ?`,
    [carrier, trackingNumber.trim(), now, row.id],
  )
  return shipById(ctx, row.id)
}

export async function markShipped(ctx: Ctx, row: ShipRow, carrier: CarrierCode, trackingNumber: string, actor: Actor) {
  const saved = saveTracking(ctx, row, carrier, trackingNumber, actor)
  return setShipmentStatus(ctx, saved, 'shipped', actor, 'manual', null)
}

export function influencerView(ctx: Ctx, token: string) {
  const row = shipByToken(ctx, token)
  const flags = integrationFlags(ctx)
  const notes = ctx.db.all<{ id: number; title: string; body: string; read_at: string | null; created_at: string; mail_mode: string | null }>(
    'SELECT id, title, body, read_at, created_at, mail_mode FROM notifications WHERE participation_id = ? ORDER BY id DESC',
    [row.participation_id],
  )
  const base = view(ctx, row, { pii: true })
  return {
    ...base,
    ship_path: undefined,
    product_name: row.product_name,
    is_sample: row.is_sample === 1,
    integrations: {
      instagram: flags.instagram ? 'ready' : '연동 필요',
      threads: flags.threads ? 'ready' : '연동 필요',
      youtube: flags.youtube ? 'ready' : '연동 필요',
      tracking: flags.tracking_label,
    },
    personal_account_hint: '인스타그램은 비즈니스 또는 크리에이터 계정으로 전환한 뒤 연결할 수 있어요.',
    notifications: notes,
  }
}

export function markNotificationRead(ctx: Ctx, token: string, id: number) {
  const row = shipByToken(ctx, token)
  ctx.db.run(`UPDATE notifications SET read_at = ? WHERE id = ? AND participation_id = ? AND read_at IS NULL`, [ctx.now().toISOString(), id, row.participation_id])
  return influencerView(ctx, token)
}

export const POST_CONFIRMED_MESSAGE = '게시 확인이 끝난 게시물이에요. 바꿀 일이 있으면 운영팀에 문의해 주세요.'

/**
 * 게시 확인이 끝난 참여에는 게시물을 다시 받지 않습니다(다시 내면 끝난 참여가 '확인할 게시물'로 되돌아갑니다).
 * 최신 게시물이 '게시 확인'이거나 참여 단계가 게시 확인·완료면 409. 배송지 입력 링크와 내 캠페인 제출이 함께 씁니다.
 */
export function assertPostOpen(ctx: Pick<Ctx, 'db'>, participationId: number): void {
  const stage = ctx.db.get<{ stage: string }>('SELECT stage FROM participations WHERE id = ?', [participationId])?.stage
  const latest = latestPost(ctx, participationId)
  if (latest?.status === 'approved' || stage === 'upload_confirmed' || stage === 'settled') {
    throw new AppError(409, 'POST_CONFIRMED', POST_CONFIRMED_MESSAGE)
  }
}

/** 게시물 주소 검사(shared checkPostUrl) — 통과하지 못하면 화면에 그대로 보일 422 */
export function assertPostUrl(url: string): void {
  const check = checkPostUrl(url)
  if (!check.ok) throw new AppError(422, 'POST_URL', check.message)
}

export async function submitPost(ctx: Ctx, token: string, url: string) {
  const row = shipByToken(ctx, token)
  assertPostUrl(url)
  assertPostOpen(ctx, row.participation_id)
  const platform = platformOf(url)
  const now = ctx.now().toISOString()
  const deadline = row.post_deadline ?? row.content_deadline
  const id = ctx.db.insert(
    `INSERT INTO post_submissions (participation_id, url, platform, status, reachable, public_confirmed, deadline_at, submitted_at, created_at, updated_at)
     VALUES (?, ?, ?, 'submitted', 0, 0, ?, ?, ?, ?)`,
    [row.participation_id, url, platform, deadline, now, now, now],
  )
  await checkPost(ctx, id, row)
  logActivity(ctx, { entityType: 'participation', entityId: row.participation_id, action: 'post.submitted', actor: '인플루언서', message: '게시물 주소를 제출했어요.', meta: { url, platform } })
  return influencerView(ctx, token)
}

async function checkPost(ctx: Ctx, postId: number, row: ShipRow) {
  const post = ctx.db.get<PostRow>('SELECT * FROM post_submissions WHERE id = ?', [postId])
  if (!post) return
  const fetchImpl = ctx.fetch
  const required = requiredTags(row.guide_content, row.required_hashtags)
  const now = ctx.now().toISOString()
  let status: PostStatus = 'submitted'
  let note = '수동 확인 필요'
  let caption: string | null = null
  let title: string | null = null
  let preview: string | null = null
  let publicConfirmed = 0
  let reachable = 0
  let hashtagsOk: number | null = null
  let disclosureOk: number | null = null
  let likes: number | null = null
  let comments: number | null = null
  let mediaId: string | null = null

  if (post.platform === 'instagram') {
    const linked = await matchInstagram(ctx, row, post.url, fetchImpl)
    if (linked.kind === 'matched') {
      caption = linked.caption
      const verdict = judgeCaption(caption, required)
      status = verdict.passed ? 'auto_pass' : 'auto_fail'
      note = verdict.passed ? '계정 미디어와 일치' : verdict.note
      hashtagsOk = verdict.hashtagsOk ? 1 : 0
      disclosureOk = verdict.disclosureOk ? 1 : 0
      likes = linked.like_count
      comments = linked.comments_count
      mediaId = linked.id
      reachable = 1
    } else if (linked.kind === 'personal') {
      note = '비즈니스/크리에이터 전환 후 연동'
    } else if (linked.kind === 'needs_setup') {
      const html = await instagramOembed(post.url, fetchImpl).catch(() => null)
      if (html) {
        preview = html
        publicConfirmed = 1
        reachable = 1
        note = '공개 게시물 확인됨'
        status = 'submitted'
      } else {
        note = '연동 필요'
      }
    } else {
      note = '수동 확인 필요'
    }
  } else if (post.platform === 'threads') {
    if (!socialReady(ctx.config.threads)) note = '연동 필요'
    else {
      const hit = await matchThreads(ctx, row, post.url, fetchImpl)
      if (hit) {
        caption = hit.text
        const verdict = judgeCaption(caption, required)
        status = verdict.passed ? 'auto_pass' : 'auto_fail'
        note = verdict.passed ? '스레드 글과 일치' : verdict.note
        hashtagsOk = verdict.hashtagsOk ? 1 : 0
        disclosureOk = verdict.disclosureOk ? 1 : 0
        mediaId = hit.id
        reachable = 1
      }
    }
  } else if (post.platform === 'youtube') {
    const id = youtubeVideoId(post.url)
    if (!ctx.config.youtubeApiKey) note = '연동 필요'
    else if (id) {
      const video = await youtubeVideo(id, ctx.config.youtubeApiKey, fetchImpl).catch(() => null)
      if (!video) note = '수동 확인 필요'
      else {
        title = video.title
        caption = `${video.title}\n${video.description}`
        const verdict = judgeCaption(caption, required)
        status = verdict.passed ? 'auto_pass' : 'auto_fail'
        note = verdict.passed ? '유튜브 동영상 확인' : verdict.note
        hashtagsOk = verdict.hashtagsOk ? 1 : 0
        disclosureOk = verdict.disclosureOk ? 1 : 0
        likes = video.likeCount
        comments = video.commentCount
        mediaId = id
        reachable = 1
      }
    }
  } else if (post.platform === 'naver_blog') {
    const og = await naverBlogOg(post.url, fetchImpl).catch(() => null)
    if (!og) note = '수동 확인 필요'
    else {
      title = og.title
      caption = `${og.title}\n${og.description}`
      const verdict = judgeCaption(caption, required)
      status = verdict.passed ? 'auto_pass' : 'auto_fail'
      note = verdict.passed ? '블로그 글 확인' : verdict.note || '수동 확인 필요'
      hashtagsOk = verdict.hashtagsOk ? 1 : 0
      disclosureOk = verdict.disclosureOk ? 1 : 0
      reachable = 1
    }
  } else note = '수동 확인 필요'

  ctx.db.run(
    `UPDATE post_submissions
        SET status = ?, reachable = ?, public_confirmed = ?, preview_html = ?, title = ?, caption = ?,
            hashtags_ok = ?, disclosure_ok = ?, check_note = ?, like_count = ?, comment_count = ?,
            provider_media_id = ?, metrics_updated_at = ?, checked_at = ?, updated_at = ?
      WHERE id = ?`,
    [status, reachable, publicConfirmed, preview, title, caption, hashtagsOk, disclosureOk, note, likes, comments, mediaId, likes !== null ? now : null, now, now, postId],
  )
}

async function connectionToken(ctx: Ctx, influencerId: number, provider: 'instagram' | 'threads', fetchImpl: FetchLike): Promise<{ token: string; userId: string } | null> {
  const row = ctx.db.get<{ access_token_enc: string; provider_user_id: string | null; token_expires_at: string | null }>(
    'SELECT access_token_enc, provider_user_id, token_expires_at FROM social_connections WHERE influencer_id = ? AND provider = ?',
    [influencerId, provider],
  )
  if (!row?.provider_user_id) return null
  let token = decryptSecret(row.access_token_enc, ctx.config.sessionSecret)
  if (provider === 'instagram' && row.token_expires_at && new Date(row.token_expires_at).getTime() - ctx.now().getTime() < 10 * DAY) {
    const refreshed = await refreshInstagramToken(token, fetchImpl).catch(() => null)
    if (refreshed) {
      token = refreshed.token
      ctx.db.run(
        `UPDATE social_connections SET access_token_enc = ?, token_expires_at = ?, updated_at = ? WHERE influencer_id = ? AND provider = 'instagram'`,
        [encryptSecret(token, ctx.config.sessionSecret), refreshed.expiresAt, ctx.now().toISOString(), influencerId],
      )
    }
  }
  return { token, userId: row.provider_user_id }
}

async function matchInstagram(ctx: Ctx, row: ShipRow, url: string, fetchImpl: FetchLike) {
  const code = instagramShortcode(url)
  if (!code) return { kind: 'manual' as const }
  if (!socialReady(ctx.config.instagram)) return { kind: 'needs_setup' as const }
  const conn = await connectionToken(ctx, row.influencer_id, 'instagram', fetchImpl)
  if (!conn) return { kind: 'needs_setup' as const }
  const media = await instagramMedia(conn.userId, conn.token, fetchImpl).catch(() => null)
  if (!media) return { kind: 'manual' as const }
  if (!media.ok) return media.personal ? { kind: 'personal' as const } : { kind: 'manual' as const }
  const hit = media.items.find((item) => item.shortcode === code || instagramShortcode(item.permalink) === code)
  if (!hit) return { kind: 'manual' as const }
  return { kind: 'matched' as const, ...hit }
}

async function matchThreads(ctx: Ctx, row: ShipRow, url: string, fetchImpl: FetchLike) {
  const code = threadsShortcode(url)
  const conn = await connectionToken(ctx, row.influencer_id, 'threads', fetchImpl)
  if (!conn) return null
  const posts = await threadsPosts(conn.token, fetchImpl).catch(() => null)
  if (!posts) return null
  return posts.find((item) => (code && item.shortcode === code) || item.permalink === url) ?? null
}

export function reviewPost(ctx: Ctx, postId: number, decision: 'approved' | 'rejected', actor: Actor, reason?: string) {
  const post = ctx.db.get<PostRow>('SELECT * FROM post_submissions WHERE id = ?', [postId])
  if (!post) throw notFound('게시물')
  if (post.status === 'approved' || post.status === 'rejected') throw new AppError(409, 'POST_CLOSED', `이미 '${POST_STATUS_LABEL.approved}' 또는 '${POST_STATUS_LABEL.rejected}' 처리한 게시물이에요.`)
  if (decision === 'rejected' && (!reason || reason.trim().length < 2)) {
    throw new AppError(422, 'REJECTION_REASON', '반려 사유를 2자 이상 적어 주세요.')
  }
  const now = ctx.now().toISOString()
  ctx.db.transaction(() => {
    // review_state(인플루언서 콘솔 제출 경로가 쓰는 검수 상태)도 같은 결정으로 맞춥니다. 화면은 status 를 먼저 보고, 없을 때 review_state 를 봅니다.
    ctx.db.run(
      `UPDATE post_submissions SET status = ?, review_state = ?, rejection_reason = ?, reviewed_at = ?, reviewed_by = ?, updated_at = ? WHERE id = ?`,
      [decision, decision, decision === 'rejected' ? reason!.trim() : null, now, actor, now, postId],
    )
    if (decision === 'approved') {
      ctx.db.run(
        `UPDATE participations SET stage = 'upload_confirmed', content_url = COALESCE(content_url, ?), updated_at = ? WHERE id = ? AND stage NOT IN ('dropped','settled','upload_confirmed')`,
        [post.url, now, post.participation_id],
      )
    }
    logActivity(ctx, {
      entityType: 'participation',
      entityId: post.participation_id,
      action: decision === 'approved' ? 'post.approved' : 'post.rejected',
      actor,
      message: decision === 'approved' ? `${POST_STATUS_LABEL.approved}했어요.` : `게시물을 반려했어요. 사유: ${reason!.trim()}`,
      meta: { post_id: postId },
    })
  })
}

/** 게시 확인을 되돌린 참여: 가장 최근 게시물이 '게시 확인'이면 다시 검수 대기('제출됨')로 둡니다. */
export function reopenConfirmedPost(ctx: Ctx, participationId: number) {
  const latest = latestPost(ctx, participationId)
  if (!latest || latest.status !== 'approved') return
  ctx.db.run(
    `UPDATE post_submissions SET status = 'submitted', review_state = 'submitted', reviewed_at = NULL, reviewed_by = NULL, updated_at = ? WHERE id = ?`,
    [ctx.now().toISOString(), latest.id],
  )
}

export function adminShip(ctx: Ctx, shipmentId: number, carrier: CarrierCode, trackingNumber: string) {
  return markShipped(ctx, shipById(ctx, shipmentId), carrier, trackingNumber, '운영자')
}

export function adminStatus(ctx: Ctx, shipmentId: number, status: ShipmentStatus) {
  return setShipmentStatus(ctx, shipById(ctx, shipmentId), status, '운영자', 'manual', null)
}

function assertClientShipment(ctx: Ctx, advertiserId: number, shipmentId: number): ShipRow {
  const row = shipById(ctx, shipmentId)
  const owner = ctx.db.get<{ advertiser_id: number }>('SELECT advertiser_id FROM campaigns WHERE id = ?', [row.campaign_id])
  if (!owner || owner.advertiser_id !== advertiserId) throw notFound('배송')
  return row
}

export function clientShip(ctx: Ctx, advertiserId: number, shipmentId: number, carrier: CarrierCode, trackingNumber: string) {
  return markShipped(ctx, assertClientShipment(ctx, advertiserId, shipmentId), carrier, trackingNumber, '광고주')
}

export function clientStatus(ctx: Ctx, advertiserId: number, shipmentId: number, status: ShipmentStatus) {
  return setShipmentStatus(ctx, assertClientShipment(ctx, advertiserId, shipmentId), status, '광고주', 'manual', null)
}

export function clientReview(ctx: Ctx, advertiserId: number, postId: number, decision: 'approved' | 'rejected', reason?: string) {
  const post = ctx.db.get<{ participation_id: number }>('SELECT participation_id FROM post_submissions WHERE id = ?', [postId])
  if (!post) throw notFound('게시물')
  const owner = ctx.db.get<{ advertiser_id: number }>('SELECT c.advertiser_id FROM participations p JOIN campaigns c ON c.id = p.campaign_id WHERE p.id = ?', [post.participation_id])
  if (!owner || owner.advertiser_id !== advertiserId) throw notFound('게시물')
  reviewPost(ctx, postId, decision, '광고주', reason)
}

export interface CsvResult {
  shipped: number
  errors: Array<{ line: number; message: string }>
}

/**
 * 송장 CSV 머리글 이름 맞추기 — 괄호 앞까지만 보고(채널 아이디(핸들) → 채널 아이디), 따옴표·공백·대소문자는 무시합니다.
 * 채널 아이디 열은 '채널 아이디'·'핸들'·'handle' 과 그 괄호 표기를 모두 받습니다.
 */
function trackingHeaderKey(raw: string): 'handle' | 'carrier' | 'invoice' | null {
  const key = raw.trim().replace(/^"|"$/g, '').replace(/[(（].*$/, '').replace(/\s+/g, '').toLowerCase()
  if (key === '채널아이디' || key === '핸들' || key === 'handle') return 'handle'
  if (key === '택배사') return 'carrier'
  if (key === '송장번호') return 'invoice'
  return null
}

const TRACKING_HEADER_HINT = '첫 줄에 채널 아이디, 택배사, 송장번호 열 이름이 있어야 해요.'

export async function importTrackingCsv(ctx: Ctx, campaignId: number, csv: string, actor: Actor): Promise<CsvResult> {
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (lines.length < 2) throw new AppError(422, 'CSV_EMPTY', `머리글과 데이터 행이 필요해요. ${TRACKING_HEADER_HINT}`)
  const header = lines[0].split(',').map(trackingHeaderKey)
  const handleIdx = header.indexOf('handle')
  const carrierIdx = header.indexOf('carrier')
  const invoiceIdx = header.indexOf('invoice')
  if (handleIdx < 0 || carrierIdx < 0 || invoiceIdx < 0) {
    throw new AppError(422, 'CSV_HEADER', TRACKING_HEADER_HINT)
  }
  let shipped = 0
  const errors: CsvResult['errors'] = []
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim())
    const handle = cols[handleIdx]?.replace(/^@/, '')
    const carrier = carrierByLabel(cols[carrierIdx] ?? '')
    const invoice = cols[invoiceIdx] ?? ''
    if (!handle || !carrier || !/^[A-Za-z0-9-]{8,40}$/.test(invoice)) {
      errors.push({ line: i + 1, message: '채널 아이디·택배사·송장번호(8자 이상)를 확인해 주세요.' })
      continue
    }
    const row = ctx.db.get<ShipRow>(`${SHIP_SELECT} WHERE p.campaign_id = ? AND replace(i.handle, '@', '') = ?`, [campaignId, handle.replace(/^@/, '')])
    if (!row) {
      errors.push({ line: i + 1, message: `${handle} 참여를 찾지 못했어요.` })
      continue
    }
    if (row.status !== 'ready_to_ship' && row.status !== 'shipped') {
      errors.push({ line: i + 1, message: `${handle}: 지금 배송 상태('${SHIPMENT_STATUS_LABEL[row.status]}')에서는 발송할 수 없어요.` })
      continue
    }
    try {
      if (row.status === 'ready_to_ship') await markShipped(ctx, row, carrier.code, invoice, actor)
      else saveTracking(ctx, row, carrier.code, invoice, actor)
      shipped++
    } catch (err) {
      errors.push({ line: i + 1, message: err instanceof Error ? err.message : '저장하지 못했어요.' })
    }
  }
  return { shipped, errors }
}

/** 스윗트래커. 키가 없으면 호출하지 않습니다. */
export async function syncSweetTracker(ctx: Ctx, fetchImpl: FetchLike = ctx.fetch): Promise<{ updated: number; mode: 'sweettracker' | 'manual' }> {
  if (!ctx.config.sweettrackerApiKey) return { updated: 0, mode: 'manual' }
  const rows = ctx.db.all<ShipRow>(`${SHIP_SELECT} WHERE s.status IN ('shipped','in_transit') AND s.tracking_number IS NOT NULL`)
  let updated = 0
  for (const row of rows) {
    const carrier = carrierByCode(row.carrier)
    if (!carrier || !row.tracking_number) continue
    try {
      const endpoint = `https://info.sweettracker.co.kr/api/v1/trackingInfo?t_key=${encodeURIComponent(ctx.config.sweettrackerApiKey)}&t_code=${carrier.sweet}&t_invoice=${encodeURIComponent(row.tracking_number)}`
      const res = await fetchImpl(endpoint, { redirect: 'manual' })
      const data = (await res.json()) as { level?: number; complete?: boolean; result?: string; msg?: string }
      if (!res.ok || data.result === 'N') {
        ctx.db.run(`UPDATE shipments SET last_sync_at = ?, last_sync_error = ? WHERE id = ?`, [ctx.now().toISOString(), data.msg || '조회 실패', row.id])
        continue
      }
      const level = typeof data.level === 'number' ? data.level : 0
      const next: ShipmentStatus | null = data.complete || level >= 6 ? 'delivered' : level >= 2 ? 'in_transit' : null
      if (next && next !== row.status && (row.status === 'shipped' || row.status === 'in_transit')) {
        await setShipmentStatus(ctx, shipById(ctx, row.id), next, '시스템', 'sweettracker', null)
        updated++
      } else {
        ctx.db.run(`UPDATE shipments SET last_sync_at = ?, last_sync_error = NULL WHERE id = ?`, [ctx.now().toISOString(), row.id])
      }
    } catch {
      ctx.db.run(`UPDATE shipments SET last_sync_at = ?, last_sync_error = ? WHERE id = ?`, [ctx.now().toISOString(), '조회 실패', row.id])
    }
  }
  return { updated, mode: 'sweettracker' }
}

export async function refreshSocialMetrics(ctx: Ctx): Promise<{ refreshed: number }> {
  if (!socialReady(ctx.config.instagram)) return { refreshed: 0 }
  const posts = ctx.db.all<{ id: number; participation_id: number; url: string }>(
    `SELECT id, participation_id, url FROM post_submissions WHERE platform = 'instagram' AND provider_media_id IS NOT NULL ORDER BY id DESC LIMIT 40`,
  )
  let refreshed = 0
  for (const post of posts) {
    const row = ctx.db.get<ShipRow>(`${SHIP_SELECT} WHERE p.id = ?`, [post.participation_id])
    if (!row) continue
    const linked = await matchInstagram(ctx, row, post.url, ctx.fetch).catch(() => null)
    if (!linked || linked.kind !== 'matched') continue
    ctx.db.run(
      `UPDATE post_submissions SET like_count = ?, comment_count = ?, metrics_updated_at = ?, caption = ?, updated_at = ? WHERE id = ?`,
      [linked.like_count, linked.comments_count, ctx.now().toISOString(), linked.caption, ctx.now().toISOString(), post.id],
    )
    refreshed++
  }
  return { refreshed }
}

export function carriers() {
  return CARRIERS.map((c) => ({ code: c.code, label: c.label }))
}

export function saveSocialConnection(ctx: Ctx, influencerId: number, provider: 'instagram' | 'threads', token: string, userId: string, expiresAt: string) {
  const enc = encryptSecret(token, ctx.config.sessionSecret)
  const now = ctx.now().toISOString()
  const existing = ctx.db.get<{ id: number }>('SELECT id FROM social_connections WHERE influencer_id = ? AND provider = ?', [influencerId, provider])
  if (existing) {
    ctx.db.run(
      `UPDATE social_connections SET provider_user_id = ?, access_token_enc = ?, token_expires_at = ?, updated_at = ? WHERE id = ?`,
      [userId, enc, expiresAt, now, existing.id],
    )
  } else {
    ctx.db.insert(
      `INSERT INTO social_connections (influencer_id, provider, provider_user_id, access_token_enc, token_expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [influencerId, provider, userId, enc, expiresAt, now, now],
    )
  }
}

export function shipmentToken(ctx: Ctx, shipmentId: number): string | null {
  return ctx.db.get<{ access_token: string }>('SELECT access_token FROM shipments WHERE id = ?', [shipmentId])?.access_token ?? null
}

export async function runCron(ctx: Ctx) {
  const tracking = await syncSweetTracker(ctx)
  const metrics = await refreshSocialMetrics(ctx)
  return { tracking, metrics }
}

/** 연동 없이 주소 형식만 확인한 게시물 메모 — 인플루언서 콘솔 제출(simfle)과 샘플 제출이 같은 문장을 씁니다. */
export const FORMAT_ONLY_NOTE = 'URL 형식만 확인했어요. 게시물 내용은 가져오지 않아요.'

/**
 * 샘플 게시물 제출 — 인플루언서 콘솔 제출과 같은 값('제출됨', 주소 형식만 확인)으로 넣습니다.
 * 샘플에는 채널 연동이 없으므로 자동 확인(외부 호출)을 하지 않고, 자동 확인 결과도 만들지 않습니다.
 */
export function seedSubmittedPost(ctx: Ctx, token: string, url: string): number {
  const row = shipByToken(ctx, token)
  const now = ctx.now().toISOString()
  const id = ctx.db.insert(
    `INSERT INTO post_submissions (participation_id, url, platform, status, review_state, reachable, public_confirmed, check_note, deadline_at, submitted_at, created_at, updated_at)
     VALUES (?, ?, ?, 'submitted', 'submitted', 0, 0, ?, ?, ?, ?, ?)`,
    [row.participation_id, url, platformOf(url), FORMAT_ONLY_NOTE, row.post_deadline ?? row.content_deadline, now, now, now],
  )
  logActivity(ctx, { entityType: 'participation', entityId: row.participation_id, action: 'post.submitted', actor: '인플루언서', message: '게시물 주소를 제출했어요.', meta: { url, platform: platformOf(url) } })
  return id
}

/**
 * 샘플 캠페인 보강. 배송·게시물 기록은 seed.ts 가 참여 단계를 옮기면서 실제 서비스(배송지 입력 → 발송 → 배송 완료 →
 * 게시물 제출 → 게시 확인)로 함께 남기므로 단계와 어긋나지 않습니다. 여기서는 포근홈 캠페인의 필수 해시태그만 넣습니다.
 * 샘플에는 채널 연동이 없으므로 자동 확인 결과(자동 확인 통과·계정 미디어와 일치 등)를 만들지 않습니다.
 */
export function seedFulfillmentSamples(ctx: Ctx) {
  ctx.db.run(`UPDATE campaigns SET required_hashtags = ? WHERE product_name LIKE '호텔식%' AND required_hashtags IS NULL`, ['포근홈,호텔이불'])
}
