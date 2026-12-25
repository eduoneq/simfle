/**
 * 운영자 인증. ADMIN_PASSWORD 가 설정되어 있으면 로그인(서명된 세션 쿠키)이 필요하고,
 * 설정이 없으면 "데모 모드"로 인증 없이 열립니다(화면 상단에 표시).
 *
 * 세션 쿠키 값: admin.<발급 시각>.<만료 시각>.<세션 id>.<서명>
 *  - 서명 키는 SESSION_SECRET 과 ADMIN_PASSWORD 로 만듭니다 → 비밀번호를 바꾸면 모든 세션이 무효가 됩니다.
 *  - 로그아웃하면 세션 id 를 revoked_sessions 에 남겨, 쿠키를 복사해 두었어도 다시 쓸 수 없습니다(만료 시각이 지나면 정리).
 *  - HTTPS 에서는 __Host- 접두사 쿠키(Secure·Path=/·도메인 없음)를 씁니다. HTTP(개발)에서는 예전과 같은 이름을 씁니다.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Context, MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { AppContext } from './context.js'
import { AppError } from './http.js'
import { namedAdminSession } from './services/accounts.js'

const COOKIE = 'meta053_session'
/** 운영자 세션 유지 시간(시간) — 연동 상태 화면(services/dashboard.ts)도 이 값을 보여 줍니다. */
export const SESSION_TTL_HOURS = 12
const TTL_MS = SESSION_TTL_HOURS * 60 * 60 * 1000
/** 발급 시각이 서버 시계보다 이만큼까지 앞서도 받아 줍니다(시계 보정 여유). */
const CLOCK_SKEW_MS = 5 * 60 * 1000
const SID = /^[A-Za-z0-9_-]{16,64}$/

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

/** 세션 서명 키 — SESSION_SECRET + ADMIN_PASSWORD. 비밀번호가 바뀌면 키가 바뀌어 기존 쿠키의 서명이 맞지 않습니다. */
function signingKey(ctx: AppContext): Buffer {
  return createHmac('sha256', ctx.config.sessionSecret)
    .update(`053meta-session\u0000${ctx.config.adminPassword ?? ''}`)
    .digest()
}

function sign(ctx: AppContext, payload: string): string {
  return createHmac('sha256', signingKey(ctx)).update(payload).digest('base64url')
}

export function isDemoAuth(ctx: AppContext): boolean {
  return !ctx.config.adminPassword
}

export function checkPassword(ctx: AppContext, password: string): boolean {
  const expected = ctx.config.adminPassword
  if (!expected) return true
  // 길이가 달라도 비교 시간이 같도록 해시끼리 비교합니다.
  const h = (s: string) => createHmac('sha256', ctx.config.sessionSecret).update(s).digest('hex')
  return safeEqual(h(password), h(expected))
}

/** 직접 HTTPS 이거나 TLS 를 끝내는 프록시(x-forwarded-proto: https) 뒤인지 */
function isSecureRequest(c: Context): boolean {
  return c.req.url.startsWith('https://') || c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase() === 'https'
}

export function issueSession(c: Context, ctx: AppContext): void {
  const iat = ctx.now().getTime()
  const exp = iat + TTL_MS
  const sid = randomBytes(18).toString('base64url')
  const payload = `admin.${iat}.${exp}.${sid}`
  const value = `${payload}.${sign(ctx, payload)}`
  const secure = isSecureRequest(c)
  setCookie(c, COOKIE, value, {
    httpOnly: true,
    sameSite: 'Lax',
    secure,
    path: '/',
    maxAge: Math.floor(TTL_MS / 1000),
    ...(secure ? { prefix: 'host' as const } : {}),
  })
}

interface SessionToken {
  sid: string
  iat: number
  exp: number
}

/** 쿠키 값의 서명·만료를 확인합니다(폐기 여부는 따로). 예전 형식(admin.<만료>.<서명>)은 받지 않습니다. */
function parseToken(ctx: AppContext, raw: string | undefined): SessionToken | null {
  if (!raw || raw.length > 300) return null
  const parts = raw.split('.')
  if (parts.length !== 5 || parts[0] !== 'admin') return null
  const [, iatRaw, expRaw, sid, sig] = parts
  if (!/^\d{1,16}$/.test(iatRaw) || !/^\d{1,16}$/.test(expRaw) || !SID.test(sid)) return null
  if (!safeEqual(sig, sign(ctx, parts.slice(0, 4).join('.')))) return null
  const iat = Number(iatRaw)
  const exp = Number(expRaw)
  const now = ctx.now().getTime()
  if (!(exp > now) || iat > now + CLOCK_SKEW_MS || exp - iat > TTL_MS + CLOCK_SKEW_MS) return null
  return { sid, iat, exp }
}

/** 요청에 담긴 세션 쿠키 값들 (__Host- 접두사 쿠키 먼저) */
function sessionCookies(c: Context): string[] {
  return [getCookie(c, COOKIE, 'host'), getCookie(c, COOKIE)].filter((v): v is string => typeof v === 'string' && v !== '')
}

function isRevoked(ctx: AppContext, sid: string): boolean {
  return !!ctx.db.get('SELECT 1 AS x FROM revoked_sessions WHERE sid = ?', [sid])
}

/** 유효한(서명·만료·폐기 확인) 세션 토큰 */
function currentSession(c: Context, ctx: AppContext): SessionToken | null {
  for (const raw of sessionCookies(c)) {
    const token = parseToken(ctx, raw)
    if (token && !isRevoked(ctx, token.sid)) return token
  }
  return null
}

export function hasValidSession(c: Context, ctx: AppContext): boolean {
  if (isDemoAuth(ctx)) return true
  return currentSession(c, ctx) !== null
}

/**
 * 로그아웃 — 쿠키를 지우고, 세션 id 를 폐기 목록에 남깁니다(만료가 지난 폐기 기록은 함께 정리).
 * 쿠키를 미리 복사해 두었어도 로그아웃한 세션으로는 다시 들어올 수 없습니다.
 */
export function clearSession(c: Context, ctx: AppContext): void {
  const now = ctx.now()
  for (const raw of sessionCookies(c)) {
    const token = parseToken(ctx, raw)
    if (!token) continue
    ctx.db.run('INSERT OR IGNORE INTO revoked_sessions (sid, expires_at, revoked_at) VALUES (?, ?, ?)', [
      token.sid,
      new Date(token.exp).toISOString(),
      now.toISOString(),
    ])
  }
  pruneRevokedSessions(ctx)
  if (getCookie(c, COOKIE, 'host') !== undefined) deleteCookie(c, COOKIE, { path: '/', secure: true, prefix: 'host' })
  deleteCookie(c, COOKIE, { path: '/' })
}

/** 만료 시각이 지난 폐기 기록 정리 — 그 쿠키는 어차피 만료로 거절됩니다. */
export function pruneRevokedSessions(ctx: Pick<AppContext, 'db' | 'now'>): number {
  return ctx.db.run('DELETE FROM revoked_sessions WHERE expires_at < ?', [ctx.now().toISOString()]).changes
}

/** /api/admin/* 보호 미들웨어 */
export function requireAdmin(ctx: AppContext): MiddlewareHandler {
  return async (c, next) => {
    if (!hasValidSession(c, ctx) && !namedAdminSession(c, ctx)) {
      throw new AppError(401, 'UNAUTHORIZED', '로그인이 필요해요. 운영자 로그인 화면에서 다시 로그인해 주세요.')
    }
    await next()
  }
}

/** 간단한 메모리 기반 요청 제한 (공개 폼 남용 방지) */
export function rateLimit(opts: { windowMs: number; max: number; key: (c: Context) => string }): MiddlewareHandler {
  const hits = new Map<string, number[]>()
  return async (c, next) => {
    const now = Date.now()
    const k = opts.key(c)
    const list = (hits.get(k) ?? []).filter((t) => now - t < opts.windowMs)
    if (list.length >= opts.max) {
      throw new AppError(429, 'RATE_LIMITED', '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.')
    }
    list.push(now)
    hits.set(k, list)
    if (hits.size > 5000) {
      for (const [key, times] of hits) if (!times.some((t) => now - t < opts.windowMs)) hits.delete(key)
    }
    await next()
  }
}

/**
 * 전체 로그인 실패 한도 — 접속 주소와 관계없이 windowMs 동안 max 번 실패하면 그동안 모든 로그인을 막습니다.
 * (여러 주소로 나눠 비밀번호를 대입하는 공격 대비. 막힌 동안에는 비밀번호를 확인하지 않습니다)
 */
export function createLoginFailureBudget(ctx: Pick<AppContext, 'now'>, opts: { windowMs: number; max: number }) {
  let failures: number[] = []
  const prune = () => {
    const now = ctx.now().getTime()
    failures = failures.filter((t) => now - t < opts.windowMs)
    return now
  }
  return {
    /** 한도를 넘었으면 다시 시도할 수 있을 때까지 남은 시간(ms), 아니면 0 */
    blockedFor(): number {
      const now = prune()
      if (failures.length < opts.max) return 0
      return Math.max(0, failures[failures.length - opts.max] + opts.windowMs - now)
    },
    recordFailure(): void {
      // prune() 가 failures 를 새 배열로 바꾸므로, 먼저 정리한 뒤 새 배열에 넣습니다.
      const now = prune()
      failures.push(now)
    },
  }
}
