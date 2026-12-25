/**
 * 역할별 세션 쿠키. 운영자 비밀번호 세션(meta053_session)과는 쿠키가 다릅니다.
 *  - 로그아웃하면 세션 id 를 revoked_sessions 에 남겨, 쿠키를 복사해 두었어도 다시 쓸 수 없습니다.
 *  - 운영자(admin) 역할 쿠키는 서명 키에 ADMIN_PASSWORD 를 섞습니다 → 공용 비밀번호를 바꾸면
 *    이메일 운영자 계정 세션도 모두 무효가 됩니다(공용 비밀번호 세션과 같은 비상 절차).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { AppContext } from '../context.js'

export type Role = 'influencer' | 'client' | 'admin'
const COOKIE: Record<Role, string> = {
  influencer: 'meta053_influencer',
  client: 'meta053_client',
  admin: 'meta053_admin',
}
const TTL_MS = 12 * 60 * 60 * 1000
const SKEW = 5 * 60 * 1000
const SID = /^[A-Za-z0-9_-]{16,64}$/

function sign(ctx: AppContext, role: Role, payload: string): string {
  const key = role === 'admin' ? `${ctx.config.sessionSecret}\u0000admin\u0000${ctx.config.adminPassword ?? ''}` : ctx.config.sessionSecret
  return createHmac('sha256', key).update(`role\u0000${payload}`).digest('base64url')
}

function secure(c: Context): boolean {
  return c.req.url.startsWith('https://') || c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase() === 'https'
}

export function issueRoleSession(c: Context, ctx: AppContext, role: Role, accountId: number): void {
  const iat = ctx.now().getTime()
  const exp = iat + TTL_MS
  const sid = randomBytes(18).toString('base64url')
  const payload = `${role}.${accountId}.${iat}.${exp}.${sid}`
  const value = `${payload}.${sign(ctx, role, payload)}`
  const isSecure = secure(c)
  setCookie(c, COOKIE[role], value, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isSecure,
    path: '/',
    maxAge: Math.floor(TTL_MS / 1000),
  })
}

interface RoleToken {
  id: number
  sid: string
  exp: number
}

/** 서명·만료만 확인한 토큰(폐기 여부는 따로) */
function parseRoleToken(c: Context, ctx: AppContext, role: Role): RoleToken | null {
  const raw = getCookie(c, COOKIE[role])
  if (!raw || raw.length > 400) return null
  const parts = raw.split('.')
  if (parts.length !== 6 || parts[0] !== role) return null
  const sig = parts[5]
  const payload = parts.slice(0, 5).join('.')
  const a = Buffer.from(sig)
  const b = Buffer.from(sign(ctx, role, payload))
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  const id = Number(parts[1])
  const iat = Number(parts[2])
  const exp = Number(parts[3])
  const sid = parts[4]
  const now = ctx.now().getTime()
  if (!Number.isInteger(id) || id <= 0 || !(exp > now) || iat > now + SKEW || !SID.test(sid)) return null
  return { id, sid, exp }
}

/** 로그아웃: 유효한 쿠키면 세션 id 를 폐기 목록에 남기고 쿠키를 지웁니다. */
export function clearRoleSession(c: Context, ctx: AppContext, role: Role): void {
  const token = parseRoleToken(c, ctx, role)
  if (token) {
    ctx.db.run('INSERT OR IGNORE INTO revoked_sessions (sid, expires_at, revoked_at) VALUES (?, ?, ?)', [
      token.sid,
      new Date(token.exp).toISOString(),
      ctx.now().toISOString(),
    ])
  }
  deleteCookie(c, COOKIE[role], { path: '/' })
}

export function readRoleSession(c: Context, ctx: AppContext, role: Role): number | null {
  const token = parseRoleToken(c, ctx, role)
  if (!token) return null
  if (ctx.db.get('SELECT 1 AS x FROM revoked_sessions WHERE sid = ?', [token.sid])) return null
  return token.id
}
