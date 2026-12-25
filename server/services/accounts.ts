/**
 * 인플루언서·광고주·운영자 계정.
 * 비밀번호는 해시만 저장합니다. 데모 비밀번호는 로그에 찍지 않습니다.
 */
import type { Context } from 'hono'
import type { Actor } from '../../shared/domain.js'
import type { DemoLogin } from '../../shared/types.js'
import type { AppContext } from '../context.js'
import { AppError, notFound } from '../http.js'
import { logActivity } from './activity.js'
import { hashPassword, newToken, verifyPassword } from './passwords.js'
import { clearRoleSession, issueRoleSession, readRoleSession, type Role } from './role-session.js'

type Ctx = AppContext
export const DEMO_ACCOUNT_PASSWORD = 'demo-pass'
/** 샘플 데이터가 만드는 운영자 데모 계정. 공용 비밀번호(ADMIN_PASSWORD)를 둔 배포에서는 로그인·세션을 막습니다. */
export const DEMO_ADMIN_EMAIL = 'demo.admin@example.com'

/** 없는 계정이어도 같은 시간이 걸리도록 비교할 가짜 해시(처음 쓸 때 한 번 만듦) */
let dummyHash: string | null = null
function timingHash(): string {
  if (!dummyHash) dummyHash = hashPassword(newToken())
  return dummyHash
}

/**
 * 데모 비밀번호는 로그인 화면에 공개될 수 있습니다. 공용 비밀번호로 보호하는 배포에서는
 * 운영자 데모 계정과, 데모 비밀번호를 쓰는 운영자 계정을 운영자로 인정하지 않습니다.
 */
function demoAdminBlocked(ctx: Ctx, email: string, password?: string): boolean {
  if (!ctx.config.adminPassword) return false
  return email === DEMO_ADMIN_EMAIL || password === DEMO_ACCOUNT_PASSWORD
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function cleanEmail(email: string): string {
  const v = email.trim().toLowerCase()
  if (!EMAIL.test(v) || v.length > 200) throw new AppError(422, 'EMAIL', '이메일 형식을 확인해 주세요.')
  return v
}

function assertPassword(password: string) {
  if (password.length < 8 || password.length > 100) throw new AppError(422, 'PASSWORD', '비밀번호는 8자 이상으로 설정해 주세요.')
}

// 세션으로 읽는 계정 행에는 비밀번호 해시·초대/재설정 토큰을 넣지 않습니다(/api/client/me 처럼 응답으로 그대로 나갈 수 있음).
const INFLUENCER_SESSION_COLUMNS =
  'id, influencer_id, email, active, phone, recipient_name, address1, address2, memo, instagram, youtube, blog, threads, followers, created_at, updated_at'
const CLIENT_SESSION_COLUMNS = 'id, advertiser_id, email, active, company_name, business_number, contact_name, phone, tax_email, created_at, updated_at'

export function influencerSession(c: Context, ctx: Ctx) {
  const id = readRoleSession(c, ctx, 'influencer')
  if (!id) return null
  return ctx.db.get<{ id: number; influencer_id: number | null; email: string; active: number; phone: string | null; recipient_name: string | null; address1: string | null; address2: string | null; memo: string | null; instagram: string | null; youtube: string | null; blog: string | null; threads: string | null; followers: number | null }>(
    `SELECT ${INFLUENCER_SESSION_COLUMNS} FROM influencer_accounts WHERE id = ? AND active = 1`,
    [id],
  ) ?? null
}

export function clientSession(c: Context, ctx: Ctx) {
  const id = readRoleSession(c, ctx, 'client')
  if (!id) return null
  return ctx.db.get<{ id: number; advertiser_id: number | null; email: string; active: number; company_name: string | null; business_number: string | null; contact_name: string | null; phone: string | null; tax_email: string | null }>(
    `SELECT ${CLIENT_SESSION_COLUMNS} FROM advertiser_accounts WHERE id = ? AND active = 1 AND password_hash IS NOT NULL`,
    [id],
  ) ?? null
}

export function namedAdminSession(c: Context, ctx: Ctx) {
  const id = readRoleSession(c, ctx, 'admin')
  if (!id) return null
  const row = ctx.db.get<{ id: number; email: string; name: string; active: number }>('SELECT id, email, name, active FROM admin_accounts WHERE id = ? AND active = 1', [id]) ?? null
  // 이미 발급된 데모 운영자 쿠키도 보호된 배포에서는 인정하지 않습니다.
  if (row && demoAdminBlocked(ctx, row.email)) return null
  return row
}

function requireRole<T>(row: T | null, message: string): T {
  if (!row) throw new AppError(401, 'UNAUTHORIZED', message)
  return row
}

export function requireInfluencer(c: Context, ctx: Ctx) {
  return requireRole(influencerSession(c, ctx), '인플루언서 로그인이 필요해요.')
}
export function requireClient(c: Context, ctx: Ctx) {
  return requireRole(clientSession(c, ctx), '광고주 로그인이 필요해요.')
}

function linkInfluencer(ctx: Ctx, email: string, handle: string | undefined, name: string): number {
  const byEmail = ctx.db.get<{ id: number }>('SELECT id FROM influencers WHERE lower(email) = ?', [email])
  if (byEmail) return byEmail.id
  const bare = handle?.replace(/^@/, '').trim()
  if (bare) {
    const byHandle = ctx.db.get<{ id: number }>("SELECT id FROM influencers WHERE replace(handle, '@', '') = ?", [bare])
    if (byHandle) {
      ctx.db.run('UPDATE influencers SET email = COALESCE(email, ?) WHERE id = ?', [email, byHandle.id])
      return byHandle.id
    }
  }
  const now = ctx.now().toISOString()
  const h = bare || email.split('@')[0]
  return ctx.db.insert(
    `INSERT INTO influencers (handle, display_name, platform, followers, category, channel_type, recent_brands, tags, email, created_at, updated_at)
     VALUES (?, ?, 'instagram', 0, '뷰티', 'unclassified', '[]', '[]', ?, ?, ?)`,
    [`@${h}`, name || h, email, now, now],
  )
}

export function registerInfluencer(c: Context, ctx: Ctx, input: { email: string; password: string; handle?: string; display_name?: string }) {
  const email = cleanEmail(input.email)
  assertPassword(input.password)
  if (ctx.db.get('SELECT 1 AS x FROM influencer_accounts WHERE email = ?', [email])) {
    throw new AppError(409, 'EMAIL_TAKEN', '이미 가입한 이메일이에요.')
  }
  const influencerId = linkInfluencer(ctx, email, input.handle, input.display_name?.trim() || email.split('@')[0])
  if (ctx.db.get('SELECT 1 AS x FROM influencer_accounts WHERE influencer_id = ?', [influencerId])) {
    throw new AppError(409, 'ACCOUNT_LINKED', '이 채널은 이미 계정이 있어요. 로그인해 주세요.')
  }
  const now = ctx.now().toISOString()
  const id = ctx.db.insert(
    `INSERT INTO influencer_accounts (influencer_id, email, password_hash, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)`,
    [influencerId, email, hashPassword(input.password), now, now],
  )
  issueRoleSession(c, ctx, 'influencer', id)
  return { id, influencer_id: influencerId, email }
}

/** 광고주·인플루언서 계정(이메일) 단위 로그인 실패 한도 — 10분 동안 10번 실패하면 그 이메일의 로그인을 잠시 막습니다. */
export const ACCOUNT_LOGIN_FAILURE_WINDOW_MS = 10 * 60 * 1000
export const ACCOUNT_LOGIN_FAILURE_MAX = 10

const likeEscape = (v: string) => v.replace(/[\\%_]/g, (m) => `\\${m}`)

/**
 * 이 이메일의 최근 로그인 실패(activity_log 의 auth.failed, meta.email)를 DB 에서 셉니다.
 * 메모리가 아니라 DB 기준이라 서버 인스턴스가 여럿이거나 새로 떠도 같은 수를 봅니다. 없는 계정의 이메일도 똑같이 셉니다(계정 유무를 드러내지 않음).
 * 한도를 넘었으면 다시 시도할 수 있을 때까지 남은 시간(ms), 아니면 0.
 */
export function accountLoginLockedFor(ctx: Pick<Ctx, 'db' | 'now'>, actor: Actor, email: string): number {
  const now = ctx.now().getTime()
  const since = new Date(now - ACCOUNT_LOGIN_FAILURE_WINDOW_MS).toISOString()
  const rows = ctx.db.all<{ created_at: string }>(
    `SELECT created_at FROM activity_log
      WHERE created_at >= ? AND action = 'auth.failed' AND actor = ? AND meta LIKE ? ESCAPE '\\'
      ORDER BY created_at DESC LIMIT ?`,
    [since, actor, `%${likeEscape(`"email":${JSON.stringify(email)}`)}%`, ACCOUNT_LOGIN_FAILURE_MAX],
  )
  if (rows.length < ACCOUNT_LOGIN_FAILURE_MAX) return 0
  const oldest = Date.parse(rows[rows.length - 1].created_at)
  return Math.max(0, oldest + ACCOUNT_LOGIN_FAILURE_WINDOW_MS - now)
}

export function loginRole(c: Context, ctx: Ctx, role: Role, email: string, password: string) {
  const clean = cleanEmail(email)
  const table = role === 'influencer' ? 'influencer_accounts' : role === 'client' ? 'advertiser_accounts' : 'admin_accounts'
  const actor: Actor = role === 'client' ? '광고주' : role === 'influencer' ? '인플루언서' : '운영자'
  if (role !== 'admin') {
    // 막힌 동안에는 비밀번호를 확인하지 않고, 실패로도 세지 않습니다(한도 시간이 끝없이 늘지 않게).
    const wait = accountLoginLockedFor(ctx, actor, clean)
    if (wait > 0) {
      const minutes = Math.max(1, Math.ceil(wait / 60_000))
      throw new AppError(429, 'LOGIN_LOCKED', `로그인 실패가 너무 많아 잠시 막았어요. 약 ${minutes}분 뒤 다시 시도해 주세요.`, undefined, {
        retry_after_seconds: Math.ceil(wait / 1000),
      })
    }
  }
  const row = ctx.db.get<{ id: number; password_hash: string | null; active: number }>(`SELECT id, password_hash, active FROM ${table} WHERE email = ?`, [clean])
  // 계정이 없거나 꺼져 있어도 비밀번호 확인을 똑같이 해서, 응답 시간으로 계정 유무를 알 수 없게 합니다.
  const matched = verifyPassword(password, row?.password_hash ?? timingHash())
  const blocked = role === 'admin' && demoAdminBlocked(ctx, clean, password)
  if (!row?.password_hash || !row.active || !matched || blocked) {
    logActivity(ctx, {
      entityType: 'auth',
      action: 'auth.failed',
      actor,
      message: blocked && matched ? `${actor} 데모 계정 로그인을 막았어요(공용 비밀번호로 보호된 배포)` : `${actor} 계정 로그인에 실패했어요.`,
      meta: { email: clean },
    })
    throw new AppError(401, 'INVALID_PASSWORD', '이메일 또는 비밀번호가 올바르지 않아요.')
  }
  issueRoleSession(c, ctx, role, row.id)
  logActivity(ctx, { entityType: 'auth', action: 'auth.login', actor, message: `${actor} 계정으로 로그인했어요.`, meta: { account_id: row.id } })
  return { id: row.id }
}

export function influencerProfile(ctx: Ctx, accountId: number) {
  const row = ctx.db.get<Record<string, unknown>>(
    `SELECT a.id, a.email, a.phone, a.recipient_name, a.address1, a.address2, a.memo, a.instagram, a.youtube, a.blog, a.threads, a.followers, i.handle, i.display_name
       FROM influencer_accounts a LEFT JOIN influencers i ON i.id = a.influencer_id WHERE a.id = ?`,
    [accountId],
  )
  if (!row) throw notFound('계정')
  return row
}

export function updateInfluencerProfile(ctx: Ctx, accountId: number, patch: Record<string, string | number | null>) {
  const fields = ['phone', 'recipient_name', 'address1', 'address2', 'memo', 'instagram', 'youtube', 'blog', 'threads', 'followers'] as const
  const sets: string[] = []
  const params: Record<string, string | number | null> = { id: accountId, updated_at: ctx.now().toISOString() }
  for (const f of fields) {
    if (patch[f] === undefined) continue
    sets.push(`${f} = :${f}`)
    params[f] = patch[f] as string | number | null
  }
  if (sets.length) ctx.db.run(`UPDATE influencer_accounts SET ${sets.join(', ')}, updated_at = :updated_at WHERE id = :id`, params)
  const account = ctx.db.get<{ influencer_id: number | null; followers: number | null; instagram: string | null }>('SELECT influencer_id, followers, instagram FROM influencer_accounts WHERE id = ?', [accountId])
  if (account?.influencer_id && patch.followers != null) {
    ctx.db.run('UPDATE influencers SET followers = ?, updated_at = ? WHERE id = ?', [Number(patch.followers), ctx.now().toISOString(), account.influencer_id])
  }
  return influencerProfile(ctx, accountId)
}

/* ── 링크 유효 시간 ─────────────────────────────────────────
 * 화면 문구(인플루언서 재설정 화면·광고주 비밀번호 정하기 화면·광고주 초대 카드)가 이 값을 그대로 적습니다. 바꾸면 문구도 함께 바꿉니다.
 */
const HOUR_MS = 60 * 60 * 1000
/** 인플루언서가 '비밀번호 찾기'로 직접 받은 재설정 링크 — 1시간 */
export const INFLUENCER_SELF_RESET_TTL_MS = HOUR_MS
/** 운영자가 만든 재설정 링크(인플루언서·광고주 모두) — 24시간 */
export const OPERATOR_RESET_TTL_MS = 24 * HOUR_MS
/** 광고주 초대 링크 — 7일 */
export const ADVERTISER_INVITE_TTL_MS = 7 * 24 * HOUR_MS
/** 같은 계정에 '비밀번호 찾기' 메일을 보내는 한도 — 1시간에 3번(그 뒤 요청은 같은 응답만 하고 메일은 보내지 않음) */
export const INFLUENCER_SELF_RESET_MAX_PER_HOUR = 3

const seoulDateTime = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
/** 메일 본문의 만료 시각('2026년 12월 20일 오후 3:00') — 서울 시각 */
function seoulLabel(iso: string): string {
  return seoulDateTime.format(new Date(iso))
}
/** 메일 본문에 넣는 이름 한 줄(줄바꿈 제거) */
const mailName = (v: string | null | undefined) => (v ?? '').replace(/[\r\n]+/g, ' ').trim()

/**
 * 인플루언서 '비밀번호 찾기'.
 * 응답은 계정이 있든 없든, 꺼져 있든, 한도를 넘었든 항상 같습니다(계정 유무를 드러내지 않음). mail_mode 는 서버 설정이라 계정과 관계없습니다.
 * 계정이 있으면 1시간짜리 재설정 링크를 만들어 메일 어댑터로 보냅니다.
 *  - smtp: 실제로 발송합니다(운영자 승인 없이 바로 — 본인이 요청한 계정 메일이라 초안을 거치지 않음).
 *  - demo: 실제로 나가지 않고 데모 발송함(data/outbox 또는 DB outbox_messages)에 .eml 로만 남습니다.
 * 발송 결과는 활동 기록(influencer.reset_requested)에 남깁니다. 링크(토큰)는 기록에 넣지 않습니다.
 */
export async function requestInfluencerReset(ctx: Ctx, email: string): Promise<{ ok: true; mail_mode: 'demo' | 'smtp'; expires_in_minutes: number }> {
  const clean = cleanEmail(email)
  const result = { ok: true as const, mail_mode: ctx.mailer.mode, expires_in_minutes: INFLUENCER_SELF_RESET_TTL_MS / 60_000 }
  const row = ctx.db.get<{ id: number; email: string; display_name: string | null; recipient_name: string | null }>(
    `SELECT a.id, a.email, i.display_name, a.recipient_name FROM influencer_accounts a LEFT JOIN influencers i ON i.id = a.influencer_id WHERE a.email = ? AND a.active = 1`,
    [clean],
  )
  if (!row) return result
  const since = new Date(ctx.now().getTime() - HOUR_MS).toISOString()
  const recent = ctx.db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM activity_log WHERE entity_type = 'auth' AND entity_id = ? AND action = 'influencer.reset_requested' AND created_at >= ?`,
    [row.id, since],
  )
  if (Number(recent?.n ?? 0) >= INFLUENCER_SELF_RESET_MAX_PER_HOUR) return result
  const token = newToken()
  const expires = new Date(ctx.now().getTime() + INFLUENCER_SELF_RESET_TTL_MS).toISOString()
  ctx.db.run('UPDATE influencer_accounts SET reset_token = ?, reset_expires_at = ? WHERE id = ?', [token, expires, row.id])
  const name = mailName(row.display_name || row.recipient_name) || '인플루언서'
  const url = `${ctx.config.publicBaseUrl}/influencer/reset/${token}`
  const sent = await ctx.mailer.send({
    from: ctx.config.mail.from,
    fromName: ctx.config.mail.fromName,
    to: row.email,
    toName: name,
    subject: '[simfle] 비밀번호 재설정 링크',
    text: [
      `${name}님, 안녕하세요. simfle 운영팀입니다.`,
      '',
      '비밀번호 재설정을 요청하셔서 링크를 보내 드립니다.',
      '아래 링크에서 새 비밀번호를 정해 주세요.',
      '',
      `▶ ${url}`,
      '',
      `이 링크는 1시간 동안(${seoulLabel(expires)}까지) 한 번만 쓸 수 있습니다.`,
      '직접 요청하지 않으셨다면 이 메일은 무시하셔도 됩니다. 비밀번호는 바뀌지 않습니다.',
      '',
      'simfle 운영팀 드림',
    ].join('\n'),
  })
  logActivity(ctx, {
    entityType: 'auth',
    entityId: row.id,
    action: 'influencer.reset_requested',
    actor: '인플루언서',
    message: !sent.ok
      ? `인플루언서가 비밀번호 재설정을 요청했지만 메일을 보내지 못했어요. ${sent.error}`
      : sent.mode === 'demo'
        ? '인플루언서가 비밀번호 재설정을 요청했어요. 데모 모드라 메일은 실제로 나가지 않고 데모 발송함에만 남았어요.'
        : '인플루언서가 비밀번호 재설정을 요청해 재설정 메일을 보냈어요.',
    meta: { account_id: row.id, mail_mode: sent.mode, ok: sent.ok },
  })
  return result
}

/** 재설정 링크로 새 비밀번호 저장 — 링크는 한 번 쓰면 지워집니다(다시 열면 만료 안내). */
export function resetInfluencerPassword(ctx: Ctx, token: string, password: string) {
  assertPassword(password)
  const row = ctx.db.get<{ id: number; reset_expires_at: string | null }>('SELECT id, reset_expires_at FROM influencer_accounts WHERE reset_token = ?', [token])
  if (!row?.reset_expires_at || new Date(row.reset_expires_at).getTime() < ctx.now().getTime()) {
    throw new AppError(400, 'RESET_EXPIRED', '재설정 링크가 만료됐거나 이미 썼어요.')
  }
  ctx.db.run('UPDATE influencer_accounts SET password_hash = ?, reset_token = NULL, reset_expires_at = NULL, updated_at = ? WHERE id = ?', [hashPassword(password), ctx.now().toISOString(), row.id])
}

/** 운영자 화면(인플루언서 프로필)에서 쓰는 계정 요약 — 비밀번호 해시·토큰은 넣지 않습니다. 계정이 없으면 null. */
export function influencerAccountFor(ctx: Ctx, influencerId: number) {
  return (
    ctx.db.get<{ id: number; email: string; active: number; password_set: number; reset_expires_at: string | null }>(
      `SELECT id, email, active, CASE WHEN password_hash IS NULL THEN 0 ELSE 1 END AS password_set, reset_expires_at
         FROM influencer_accounts WHERE influencer_id = ? ORDER BY id LIMIT 1`,
      [influencerId],
    ) ?? null
  )
}

/** 운영자가 만드는 인플루언서 재설정 링크(24시간). 메일은 만들지 않고 링크만 돌려줍니다(운영자가 복사해 전달). */
export function issueInfluencerReset(ctx: Ctx, accountId: number) {
  const row = ctx.db.get<{ id: number; active: number }>('SELECT id, active FROM influencer_accounts WHERE id = ?', [accountId])
  if (!row) throw notFound('인플루언서 계정')
  if (!row.active) throw new AppError(409, 'ACCOUNT_INACTIVE', '사용이 중지된 계정이라 재설정 링크를 만들 수 없어요.')
  const token = newToken()
  const expires = new Date(ctx.now().getTime() + OPERATOR_RESET_TTL_MS).toISOString()
  ctx.db.run('UPDATE influencer_accounts SET reset_token = ?, reset_expires_at = ? WHERE id = ?', [token, expires, accountId])
  logActivity(ctx, { entityType: 'auth', entityId: accountId, action: 'influencer.reset_issued', actor: '운영자', message: '운영자가 인플루언서 비밀번호 재설정 링크(24시간)를 만들었어요.', meta: { account_id: accountId } })
  return { path: `/influencer/reset/${token}`, expires_at: expires }
}

/* ── 광고주 계정 ─────────────────────────────────────────── */

/** 초대할 때 연결한 기존 광고주와 그 광고주의 요청·캠페인 수 */
export interface AdvertiserLink {
  advertiser_id: number
  company_name: string
  requests: number
  campaigns: number
}

function advertiserLink(ctx: Ctx, advertiserId: number): AdvertiserLink | null {
  const row = ctx.db.get<{ id: number; company_name: string; requests: number; campaigns: number }>(
    `SELECT a.id, a.company_name,
            (SELECT COUNT(*) FROM campaign_requests r WHERE r.advertiser_id = a.id) AS requests,
            (SELECT COUNT(*) FROM campaigns c WHERE c.advertiser_id = a.id) AS campaigns
       FROM advertisers a WHERE a.id = ?`,
    [advertiserId],
  )
  return row ? { advertiser_id: row.id, company_name: row.company_name, requests: Number(row.requests), campaigns: Number(row.campaigns) } : null
}

/**
 * 운영자가 직접 고른 광고주를 확인합니다 — 없거나 샘플이거나(다른 이메일의) 계정이 이미 있으면 막습니다.
 * exceptAccountId: 다시 초대하는 계정 자신은 '이미 계정이 있음'으로 보지 않습니다.
 */
function pickAdvertiser(ctx: Ctx, advertiserId: number, exceptAccountId?: number): { id: number; company_name: string } {
  const row = ctx.db.get<{ id: number; company_name: string; is_sample: number }>('SELECT id, company_name, is_sample FROM advertisers WHERE id = ?', [advertiserId])
  if (!row) throw new AppError(404, 'NOT_FOUND', '연결할 광고주를 찾을 수 없어요. 목록을 새로 고친 뒤 다시 골라 주세요.')
  if (row.is_sample) throw new AppError(422, 'SAMPLE_ADVERTISER', '샘플 광고주에는 계정을 연결하지 않아요.')
  const owner = ctx.db.get<{ id: number }>('SELECT id FROM advertiser_accounts WHERE advertiser_id = ?', [advertiserId])
  if (owner && owner.id !== exceptAccountId) throw new AppError(409, 'ADVERTISER_HAS_ACCOUNT', '이 광고주에는 이미 계정이 있어요.')
  return row
}

/**
 * '자동으로 찾기' — 샘플이 아니고 아직 계정이 없는 광고주 중에서
 * 1) 이메일(대소문자 무시)이 같은 행(여럿이면 가장 먼저 만든 행), 2) 없으면 회사명이 정확히 같은 행이 딱 하나일 때 그 행.
 * 둘 다 아니면 null(새 광고주를 만듦). 회사명이 같은 행이 여럿이면 어느 쪽인지 알 수 없으므로 고르지 않습니다(운영자가 직접 고름).
 */
function findAdvertiserToLink(ctx: Ctx, email: string, companyName: string): { id: number; company_name: string } | null {
  const free = `is_sample = 0 AND NOT EXISTS (SELECT 1 FROM advertiser_accounts aa WHERE aa.advertiser_id = advertisers.id)`
  const byEmail = ctx.db.get<{ id: number; company_name: string }>(`SELECT id, company_name FROM advertisers WHERE ${free} AND lower(email) = ? ORDER BY id LIMIT 1`, [email])
  if (byEmail) return byEmail
  if (!companyName) return null
  const byName = ctx.db.all<{ id: number; company_name: string }>(`SELECT id, company_name FROM advertisers WHERE ${free} AND company_name = ? ORDER BY id LIMIT 2`, [companyName])
  return byName.length === 1 ? byName[0] : null
}

/** 계정 메일(초대·재설정)을 초안으로 남깁니다 — 보내기는 메일 화면에서 운영자가 확정합니다. */
const ACCOUNT_LINK_SUBJECTS = ['[simfle] 광고주 계정 초대', '[simfle] 광고주 계정 비밀번호 재설정']

/**
 * 새 초대·재설정 링크를 만들면 이전 링크는 열리지 않으므로, 같은 받는 사람에게 갈 계정 링크 메일 중
 * 아직 보내지 않은 초안(작성 중·보내기 확정)을 지웁니다. 발송 시도 기록이 있는 초안은 기록 보존을 위해 남깁니다.
 */
function dropStaleAccountDrafts(ctx: Ctx, to: string): void {
  const stale = ctx.db.all<{ id: number; subject: string }>(
    `SELECT d.id, d.subject FROM email_drafts d
      WHERE d.template = 'custom' AND d.to_email = ? AND d.status IN ('draft', 'approved') AND d.subject IN (?, ?)
        AND NOT EXISTS (SELECT 1 FROM email_send_log l WHERE l.draft_id = d.id)`,
    [to, ...ACCOUNT_LINK_SUBJECTS],
  )
  for (const d of stale) {
    ctx.db.run('DELETE FROM email_drafts WHERE id = ?', [d.id])
    logActivity(ctx, { entityType: 'email_draft', entityId: d.id, action: 'email.deleted', actor: '시스템', message: `새 링크를 만들어 이전 메일 초안을 지웠어요: "${d.subject}"` })
  }
}

function accountMailDraft(ctx: Ctx, input: { to: string; toName: string; subject: string; body: string }): number {
  const now = ctx.now().toISOString()
  dropStaleAccountDrafts(ctx, input.to)
  return ctx.db.insert(
    `INSERT INTO email_drafts (template, to_email, to_name, from_email, from_name, subject, body, status, created_at, updated_at)
     VALUES ('custom', ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
    [input.to, input.toName, ctx.config.mail.from, ctx.config.mail.fromName, input.subject, input.body, now, now],
  )
}

function inviteMailBody(name: string, url: string, expires: string): string {
  return [
    `${name} 담당자님, 안녕하세요. simfle 운영팀입니다.`,
    '',
    'simfle 광고주 계정에 초대합니다.',
    '아래 링크에서 비밀번호를 정하시면 광고주 홈에서 요청하신 캠페인의 진행 상황을 보실 수 있습니다.',
    '',
    `▶ ${url}`,
    '',
    `이 링크는 7일 동안(${seoulLabel(expires)}까지) 쓸 수 있습니다.`,
    '궁금한 점은 이 메일에 회신해 주세요.',
    '',
    'simfle 운영팀 드림',
  ].join('\n')
}

export interface InviteAdvertiserInput {
  email: string
  company_name?: string
  contact_name?: string
  /** 연결할 기존 광고주(운영자가 목록에서 고름). 없으면 자동으로 찾습니다. */
  advertiser_id?: number | null
}

/**
 * 광고주 초대.
 *  - 새 이메일: 기존 광고주(advertiser_id 로 지정, 없으면 자동으로 찾기)에 연결하거나 새 광고주를 만들고, 7일짜리 초대 링크와 초대 메일 초안을 만듭니다.
 *  - 같은 이메일 계정이 있고 아직 비밀번호를 정하지 않았으면(다시 초대): 링크·만료일을 새로 만들고(이전 링크는 무효) 메일 초안을 새로 남깁니다.
 *    advertiser_id 를 주면 그 광고주로 다시 연결합니다. 사용 중지된 계정이면 다시 사용으로 켭니다.
 *  - 같은 이메일 계정이 이미 비밀번호를 정했으면 409(비밀번호를 잊었으면 재설정 링크를 씀).
 * linked: 계정이 이미 있던 광고주 행에 연결됐으면 그 광고주와 요청·캠페인 수, 새로 만들었으면 null.
 */
export function inviteAdvertiser(ctx: Ctx, input: InviteAdvertiserInput) {
  const email = cleanEmail(input.email)
  const typedCompany = input.company_name?.trim() ?? ''
  const contact = input.contact_name?.trim() || null
  const wanted = input.advertiser_id ?? null
  const now = ctx.now().toISOString()
  const token = newToken()
  const expires = new Date(ctx.now().getTime() + ADVERTISER_INVITE_TTL_MS).toISOString()
  const path = `/client/invite/${token}`
  const url = `${ctx.config.publicBaseUrl}${path}`

  const existing = ctx.db.get<{ id: number; advertiser_id: number | null; password_hash: string | null; company_name: string | null; contact_name: string | null; active: number }>(
    'SELECT id, advertiser_id, password_hash, company_name, contact_name, active FROM advertiser_accounts WHERE email = ?',
    [email],
  )
  if (existing?.password_hash) throw new AppError(409, 'EMAIL_TAKEN', '이미 쓰고 있는 이메일이에요.')

  if (existing) {
    const { advertiserId, draftId, company } = ctx.db.transaction(() => {
      let advertiserId = existing.advertiser_id
      if (wanted !== null && wanted !== existing.advertiser_id) {
        advertiserId = pickAdvertiser(ctx, wanted, existing.id).id
      }
      const company = typedCompany || existing.company_name || (advertiserId ? advertiserLink(ctx, advertiserId)?.company_name : null) || email
      ctx.db.run(
        `UPDATE advertiser_accounts SET advertiser_id = ?, company_name = ?, contact_name = COALESCE(?, contact_name), active = 1, invite_token = ?, invite_expires_at = ?, updated_at = ? WHERE id = ?`,
        [advertiserId, company, contact, token, expires, now, existing.id],
      )
      if (advertiserId) ctx.db.run('UPDATE advertisers SET email = COALESCE(email, ?) WHERE id = ?', [email, advertiserId])
      const draftId = accountMailDraft(ctx, { to: email, toName: contact || existing.contact_name || company, subject: '[simfle] 광고주 계정 초대', body: inviteMailBody(mailName(company), url, expires) })
      logActivity(ctx, {
        entityType: 'auth',
        entityId: existing.id,
        action: 'advertiser.reinvited',
        actor: '운영자',
        message: `${company} 광고주 계정 초대 링크를 새로 만들었어요. 이전 링크는 이제 열리지 않아요. 초대 메일은 초안으로 남아 있어요.`,
        meta: { account_id: existing.id, advertiser_id: advertiserId },
      })
      return { advertiserId, draftId, company }
    })
    return { id: existing.id, path, expires_at: expires, draft_id: draftId, reinvited: true, company_name: company, linked: advertiserId ? advertiserLink(ctx, advertiserId) : null }
  }

  if (wanted === null && !typedCompany) throw new AppError(422, 'VALIDATION_ERROR', '회사명을 입력해 주세요.', { company_name: '회사명을 입력해 주세요.' })
  const { id, advertiserId, linkedExisting, draftId, company } = ctx.db.transaction(() => {
    const target = wanted !== null ? pickAdvertiser(ctx, wanted) : findAdvertiserToLink(ctx, email, typedCompany)
    const company = typedCompany || target?.company_name || email
    let advertiserId: number
    if (target) {
      advertiserId = target.id
      // 공개 폼(상담 신청)으로 들어온 광고주는 이메일이 비어 있을 수 있습니다 — 비어 있을 때만 채웁니다(있던 주소는 바꾸지 않음).
      ctx.db.run('UPDATE advertisers SET email = COALESCE(email, ?) WHERE id = ?', [email, advertiserId])
    } else {
      advertiserId = ctx.db.insert(
        `INSERT INTO advertisers (company_name, contact_name, phone, email, created_at) VALUES (?, ?, '010-0000-0000', ?, ?)`,
        [company, contact || company, email, now],
      )
    }
    const id = ctx.db.insert(
      `INSERT INTO advertiser_accounts (advertiser_id, email, company_name, contact_name, active, invite_token, invite_expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)`,
      [advertiserId, email, company, contact, token, expires, now, now],
    )
    const draftId = accountMailDraft(ctx, { to: email, toName: contact || company, subject: '[simfle] 광고주 계정 초대', body: inviteMailBody(mailName(company), url, expires) })
    logActivity(ctx, {
      entityType: 'auth',
      entityId: id,
      action: 'advertiser.invited',
      actor: '운영자',
      message: target
        ? `${company} 광고주 계정을 초대하고 기존 광고주(#${advertiserId})에 연결했어요. 초대 메일은 초안으로 남아 있어요.`
        : `${company} 광고주 계정을 초대했어요(새 광고주). 초대 메일은 초안으로 남아 있어요.`,
      meta: { account_id: id, advertiser_id: advertiserId, linked: Boolean(target) },
    })
    return { id, advertiserId, linkedExisting: Boolean(target), draftId, company }
  })
  return { id, path, expires_at: expires, draft_id: draftId, reinvited: false, company_name: company, linked: linkedExisting ? advertiserLink(ctx, advertiserId) : null }
}

/**
 * 운영자가 만드는 광고주 비밀번호 재설정 링크(24시간). 초대 수락 화면(/client/invite/:token, '비밀번호 정하기')을 같이 씁니다.
 * 비밀번호를 아직 정하지 않은 계정은 초대 링크를 다시 만들어야 하므로(7일) 여기서는 막습니다. 재설정 메일은 초안으로 남깁니다.
 */
export function issueAdvertiserReset(ctx: Ctx, accountId: number) {
  const row = ctx.db.get<{ id: number; email: string; company_name: string | null; contact_name: string | null; active: number; password_hash: string | null }>(
    'SELECT id, email, company_name, contact_name, active, password_hash FROM advertiser_accounts WHERE id = ?',
    [accountId],
  )
  if (!row) throw notFound('광고주 계정')
  if (!row.active) throw new AppError(409, 'ACCOUNT_INACTIVE', '사용이 중지된 계정이에요. 다시 사용으로 바꾼 뒤 재설정 링크를 만들어 주세요.')
  if (!row.password_hash) throw new AppError(409, 'PASSWORD_NOT_SET', '아직 비밀번호를 정하지 않은 계정이에요. 초대 링크를 다시 만들어 주세요.')
  const token = newToken()
  const expires = new Date(ctx.now().getTime() + OPERATOR_RESET_TTL_MS).toISOString()
  const path = `/client/invite/${token}`
  const company = row.company_name || row.email
  const draftId = ctx.db.transaction(() => {
    ctx.db.run('UPDATE advertiser_accounts SET invite_token = ?, invite_expires_at = ?, updated_at = ? WHERE id = ?', [token, expires, ctx.now().toISOString(), row.id])
    const draftId = accountMailDraft(ctx, {
      to: row.email,
      toName: row.contact_name || company,
      subject: '[simfle] 광고주 계정 비밀번호 재설정',
      body: [
        `${mailName(company)} 담당자님, 안녕하세요. simfle 운영팀입니다.`,
        '',
        '요청하신 광고주 계정 비밀번호 재설정 링크를 보내 드립니다.',
        '아래 링크에서 새 비밀번호를 정해 주세요. 새 비밀번호를 저장하기 전까지는 지금 비밀번호도 그대로 쓸 수 있습니다.',
        '',
        `▶ ${ctx.config.publicBaseUrl}${path}`,
        '',
        `이 링크는 24시간 동안(${seoulLabel(expires)}까지) 한 번만 쓸 수 있습니다.`,
        '직접 요청하지 않으셨다면 이 메일에 회신해 알려 주세요.',
        '',
        'simfle 운영팀 드림',
      ].join('\n'),
    })
    logActivity(ctx, {
      entityType: 'auth',
      entityId: row.id,
      action: 'advertiser.reset_issued',
      actor: '운영자',
      message: `${company} 광고주 계정 비밀번호 재설정 링크(24시간)를 만들었어요. 재설정 메일은 초안으로 남아 있어요.`,
      meta: { account_id: row.id },
    })
    return draftId
  })
  return { path, expires_at: expires, draft_id: draftId }
}

/**
 * 초대 링크·재설정 링크로 비밀번호 저장(둘 다 같은 화면) — 링크는 한 번 쓰면 지워집니다.
 * 사용 중지된 계정은 비밀번호를 바꾸지 않습니다(저장해도 로그인할 수 없으므로).
 */
export function acceptAdvertiserInvite(c: Context, ctx: Ctx, token: string, password: string) {
  assertPassword(password)
  const row = ctx.db.get<{ id: number; active: number; invite_expires_at: string | null }>('SELECT id, active, invite_expires_at FROM advertiser_accounts WHERE invite_token = ?', [token])
  if (!row?.invite_expires_at || new Date(row.invite_expires_at).getTime() < ctx.now().getTime()) {
    throw new AppError(400, 'INVITE_EXPIRED', '링크가 만료됐거나 이미 썼어요. 운영팀에 새 링크를 요청해 주세요.')
  }
  if (!row.active) throw new AppError(403, 'ACCOUNT_INACTIVE', '사용이 중지된 계정이에요. 운영팀에 문의해 주세요.')
  ctx.db.run('UPDATE advertiser_accounts SET password_hash = ?, invite_token = NULL, invite_expires_at = NULL, updated_at = ? WHERE id = ?', [hashPassword(password), ctx.now().toISOString(), row.id])
  issueRoleSession(c, ctx, 'client', row.id)
}

/** 광고주 계정 목록 — 연결된 광고주의 요청·캠페인 수를 함께 돌려줍니다(초대가 기존 요청과 이어졌는지 목록에서 확인). */
export function listAdvertiserAccounts(ctx: Ctx) {
  return ctx.db
    .all<{ id: number; email: string; company_name: string | null; contact_name: string | null; active: number; advertiser_id: number | null; created_at: string; password_set: number; requests: number; campaigns: number }>(
      `SELECT aa.id, aa.email, aa.company_name, aa.contact_name, aa.active, aa.advertiser_id, aa.created_at,
              CASE WHEN aa.password_hash IS NULL THEN 0 ELSE 1 END AS password_set,
              (SELECT COUNT(*) FROM campaign_requests r WHERE r.advertiser_id = aa.advertiser_id) AS requests,
              (SELECT COUNT(*) FROM campaigns c WHERE c.advertiser_id = aa.advertiser_id) AS campaigns
         FROM advertiser_accounts aa ORDER BY aa.id DESC`,
    )
    .map((r) => ({ ...r, requests: Number(r.requests), campaigns: Number(r.campaigns) }))
}

/**
 * 초대 양식의 '연결할 광고주' 목록(읽기 전용) — 샘플이 아닌 광고주 전부, 최근 요청 순.
 * has_account: 이미 계정이 연결돼 있으면 1(다른 이메일로 다시 연결할 수 없음).
 */
export function listAdvertiserCompanies(ctx: Ctx) {
  return ctx.db
    .all<{ id: number; company_name: string; contact_name: string; email: string | null; requests: number; campaigns: number; has_account: number; last_request_at: string | null }>(
      `SELECT a.id, a.company_name, a.contact_name, a.email,
              (SELECT COUNT(*) FROM campaign_requests r WHERE r.advertiser_id = a.id) AS requests,
              (SELECT COUNT(*) FROM campaigns c WHERE c.advertiser_id = a.id) AS campaigns,
              CASE WHEN EXISTS (SELECT 1 FROM advertiser_accounts aa WHERE aa.advertiser_id = a.id) THEN 1 ELSE 0 END AS has_account,
              (SELECT MAX(r.created_at) FROM campaign_requests r WHERE r.advertiser_id = a.id) AS last_request_at
         FROM advertisers a
        WHERE a.is_sample = 0
        ORDER BY COALESCE((SELECT MAX(r.created_at) FROM campaign_requests r WHERE r.advertiser_id = a.id), a.created_at) DESC, a.id DESC
        LIMIT 500`,
    )
    .map((r) => ({ ...r, requests: Number(r.requests), campaigns: Number(r.campaigns), has_account: Number(r.has_account) }))
}

export function setAdvertiserActive(ctx: Ctx, id: number, active: boolean) {
  ctx.db.run('UPDATE advertiser_accounts SET active = ?, updated_at = ? WHERE id = ?', [active ? 1 : 0, ctx.now().toISOString(), id])
}

export function updateClientProfile(ctx: Ctx, accountId: number, patch: { company_name?: string; business_number?: string; contact_name?: string; tax_email?: string | null; phone?: string }) {
  const sets: string[] = []
  const params: Record<string, string | number | null> = { id: accountId, updated_at: ctx.now().toISOString() }
  for (const f of ['company_name', 'business_number', 'contact_name', 'tax_email', 'phone'] as const) {
    if (patch[f] === undefined) continue
    sets.push(`${f} = :${f}`)
    params[f] = patch[f] ?? null
  }
  if (sets.length) ctx.db.run(`UPDATE advertiser_accounts SET ${sets.join(', ')}, updated_at = :updated_at WHERE id = :id`, params)
  const row = ctx.db.get<{ advertiser_id: number | null; company_name: string | null; contact_name: string | null; phone: string | null; tax_email: string | null }>('SELECT advertiser_id, company_name, contact_name, phone, tax_email FROM advertiser_accounts WHERE id = ?', [accountId])
  if (row?.advertiser_id) {
    ctx.db.run('UPDATE advertisers SET company_name = COALESCE(?, company_name), contact_name = COALESCE(?, contact_name), phone = COALESCE(?, phone), email = COALESCE(?, email) WHERE id = ?', [
      row.company_name, row.contact_name, row.phone, row.tax_email, row.advertiser_id,
    ])
  }
  return ctx.db.get('SELECT id, email, company_name, business_number, contact_name, phone, tax_email FROM advertiser_accounts WHERE id = ?', [accountId])
}

export function createAdminAccount(ctx: Ctx, input: { email: string; name: string; password: string }) {
  const email = cleanEmail(input.email)
  assertPassword(input.password)
  if (input.password === DEMO_ACCOUNT_PASSWORD) throw new AppError(422, 'PASSWORD', '이 비밀번호는 데모용으로 공개되어 있어 운영자 계정에 쓸 수 없어요.')
  if (ctx.db.get('SELECT 1 AS x FROM admin_accounts WHERE email = ?', [email])) throw new AppError(409, 'EMAIL_TAKEN', '이미 있는 운영자 이메일이에요.')
  const now = ctx.now().toISOString()
  const id = ctx.db.insert(
    `INSERT INTO admin_accounts (email, name, password_hash, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)`,
    [email, input.name.trim(), hashPassword(input.password), now, now],
  )
  logActivity(ctx, { entityType: 'auth', action: 'admin.created', actor: '운영자', message: `${input.name} 운영자 계정을 만들었어요.`, meta: { account_id: id, actor_name: input.name } })
  return { id, email, name: input.name.trim() }
}

export function listAdminAccounts(ctx: Ctx) {
  return ctx.db.all('SELECT id, email, name, active, created_at FROM admin_accounts ORDER BY id')
}

/**
 * 운영자 이메일 계정 켜기·끄기. 끈 계정의 세션은 namedAdminSession 이 active = 1 만 인정하므로 바로 무효가 됩니다.
 * currentId: 지금 요청한 이메일 운영자(공용 비밀번호 로그인이면 null). 자기 계정을 끄면 그 자리에서 로그아웃되므로 막습니다.
 */
export function setAdminActive(ctx: Ctx, id: number, active: boolean, currentId: number | null = null) {
  const row = ctx.db.get<{ id: number; name: string; active: number }>('SELECT id, name, active FROM admin_accounts WHERE id = ?', [id])
  if (!row) throw notFound('운영자 계정')
  if (!active && currentId === id) {
    throw new AppError(409, 'SELF_DEACTIVATE', '지금 로그인한 계정은 사용 중지할 수 없어요. 다른 운영자 계정이나 공용 운영자 비밀번호로 로그인해 바꿔 주세요.')
  }
  if (!!row.active === active) return
  ctx.db.run('UPDATE admin_accounts SET active = ?, updated_at = ? WHERE id = ?', [active ? 1 : 0, ctx.now().toISOString(), id])
  logActivity(ctx, {
    entityType: 'auth',
    action: active ? 'admin.activated' : 'admin.deactivated',
    actor: '운영자',
    message: active ? `${row.name} 운영자 계정을 다시 켰어요.` : `${row.name} 운영자 계정을 사용 중지했어요.`,
    meta: { account_id: id },
  })
}

export function loginAdminAccount(c: Context, ctx: Ctx, email: string, password: string) {
  return loginRole(c, ctx, 'admin', email, password)
}

export function logoutRole(c: Context, ctx: Ctx, role: Role) {
  clearRoleSession(c, ctx, role)
}

export function seedRoleAccounts(ctx: Ctx) {
  const now = ctx.now().toISOString()
  const hash = hashPassword(DEMO_ACCOUNT_PASSWORD)
  // 데모 인플루언서는 '내 캠페인'에 할 일이 보이는 샘플로 고릅니다:
  // 제품이 발송됐고 게시물을 아직 내지 않은 참여가 있는 인플루언서(신청 가능한 캠페인과는 다른 캠페인).
  // 그런 참여가 없으면(시나리오가 바뀐 경우) 첫 샘플 인플루언서를 씁니다.
  const inf =
    ctx.db.get<{ id: number; recipient_name?: string | null; phone?: string | null; address1?: string | null; address2?: string | null }>(
      `SELECT p.influencer_id AS id, s.recipient_name, s.phone, s.address1, s.address2 FROM participations p
         JOIN influencers i ON i.id = p.influencer_id
         JOIN campaigns c ON c.id = p.campaign_id
         JOIN shipments s ON s.participation_id = p.id
        WHERE i.is_sample = 1 AND p.stage = 'shipped' AND s.status IN ('delivered', 'shipped', 'in_transit')
          AND c.product_name NOT LIKE '호텔식%'
          AND NOT EXISTS (SELECT 1 FROM post_submissions ps WHERE ps.participation_id = p.id)
        ORDER BY CASE s.status WHEN 'delivered' THEN 0 WHEN 'shipped' THEN 1 ELSE 2 END, p.id LIMIT 1`,
    ) ?? ctx.db.get<{ id: number; recipient_name?: string | null; phone?: string | null; address1?: string | null; address2?: string | null }>('SELECT id FROM influencers WHERE is_sample = 1 ORDER BY id LIMIT 1')
  if (inf && !ctx.db.get('SELECT 1 AS x FROM influencer_accounts WHERE email = ?', ['demo.influencer@example.com'])) {
    ctx.db.run('UPDATE influencers SET email = ? WHERE id = ?', ['demo.influencer@example.com', inf.id])
    ctx.db.run(
      // 마이페이지 배송지는 이 참여의 배송 기록과 같은 값으로 둡니다(데모 화면끼리 받는 분·주소가 어긋나지 않게).
      `INSERT INTO influencer_accounts (influencer_id, email, password_hash, phone, recipient_name, address1, address2, followers, active, created_at, updated_at)
       VALUES (?, 'demo.influencer@example.com', ?, ?, ?, ?, ?, 12000, 1, ?, ?)`,
      [inf.id, hash, inf.phone ?? '010-0000-1001', inf.recipient_name ?? '김데모', inf.address1 ?? '서울시 성동구 연무장길 1', inf.address2 ?? null, now, now],
    )
  }
  const ad = ctx.db.get<{ id: number; company_name: string; contact_name: string; phone: string }>("SELECT id, company_name, contact_name, phone FROM advertisers WHERE company_name = '포근홈' LIMIT 1")
  if (ad && !ctx.db.get('SELECT 1 AS x FROM advertiser_accounts WHERE email = ?', ['demo.client@example.com'])) {
    ctx.db.run(
      `INSERT INTO advertiser_accounts (advertiser_id, email, password_hash, company_name, business_number, contact_name, phone, tax_email, active, created_at, updated_at)
       VALUES (?, 'demo.client@example.com', ?, ?, '123-45-67890', ?, ?, 'tax@example.com', 1, ?, ?)`,
      [ad.id, hash, ad.company_name, ad.contact_name, ad.phone, now, now],
    )
  }
  if (!ctx.db.get('SELECT 1 AS x FROM admin_accounts WHERE email = ?', ['demo.admin@example.com'])) {
    ctx.db.run(
      `INSERT INTO admin_accounts (email, name, password_hash, active, created_at, updated_at) VALUES ('demo.admin@example.com', '데모 운영자', ?, 1, ?, ?)`,
      [hash, now, now],
    )
  }
  ctx.db.run(`UPDATE campaigns SET is_open = 1 WHERE product_name LIKE '호텔식%'`)
}

/**
 * 로그인 화면에 보여 줄 데모 계정(광고주·인플루언서만 — 운영자 데모 계정은 화면에 안내하지 않습니다).
 * 샘플 데이터로 만든 계정이 켜져 있고 비밀번호가 처음 그대로일 때만 돌려줍니다.
 * 운영자가 비밀번호를 바꾸거나 계정을 끄면 안내도 사라집니다.
 * scrypt 확인 비용 때문에 같은 DB 에 대해 1분 동안 결과를 재사용합니다.
 */
const DEMO_LOGIN_ACCOUNTS: ReadonlyArray<{ role: DemoLogin['role']; table: 'advertiser_accounts' | 'influencer_accounts'; email: string }> = [
  { role: 'client', table: 'advertiser_accounts', email: 'demo.client@example.com' },
  { role: 'influencer', table: 'influencer_accounts', email: 'demo.influencer@example.com' },
]
const DEMO_LOGIN_CACHE_MS = 60_000
let demoLoginCache: { db: unknown; at: number; value: DemoLogin[] } | null = null

/** DB 오류일 때는 이만큼만 빈 안내를 재사용합니다(멈춘 DB 를 요청마다 다시 기다리지 않게). */
const DEMO_LOGIN_ERROR_CACHE_MS = 15_000

export function demoLogins(ctx: Ctx): DemoLogin[] {
  // 공개 시연 배포에서만 켭니다(DEMO_LOGIN_HINT). 운영 배포는 기본으로 꺼져 있습니다.
  if (!ctx.config.demoLoginHint) return []
  const now = ctx.now().getTime()
  if (demoLoginCache && demoLoginCache.db === ctx.db && now - demoLoginCache.at >= 0 && now - demoLoginCache.at < DEMO_LOGIN_CACHE_MS) {
    return demoLoginCache.value
  }
  const value: DemoLogin[] = []
  try {
    for (const acct of DEMO_LOGIN_ACCOUNTS) {
      const row = ctx.db.get<{ password_hash: string | null; active: number }>(`SELECT password_hash, active FROM ${acct.table} WHERE email = ?`, [acct.email])
      if (row?.active && row.password_hash && verifyPassword(DEMO_ACCOUNT_PASSWORD, row.password_hash)) {
        value.push({ role: acct.role, email: acct.email, password: DEMO_ACCOUNT_PASSWORD })
      }
    }
  } catch (err) {
    demoLoginCache = { db: ctx.db, at: now - (DEMO_LOGIN_CACHE_MS - DEMO_LOGIN_ERROR_CACHE_MS), value: [] }
    throw err
  }
  demoLoginCache = { db: ctx.db, at: now, value }
  return value
}

/** 테스트·계정 변경 직후 안내를 바로 다시 계산하게 합니다. */
export function resetDemoLoginCache(): void {
  demoLoginCache = null
}
