import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { loginSchema } from '../../shared/schemas.js'
import type { SessionInfo } from '../../shared/types.js'
import { checkPassword, clearSession, createLoginFailureBudget, hasValidSession, isDemoAuth, issueSession, rateLimit } from '../auth.js'
import type { AppContext } from '../context.js'
import { AppError, payloadTooLarge, readJson } from '../http.js'
import { logActivity } from '../services/activity.js'
import { logoutRole, namedAdminSession } from '../services/accounts.js'
import { clientKey } from './public.js'

/** 로그인 본문은 비밀번호 하나뿐이라 8KB 면 충분합니다. */
export const LOGIN_BODY_LIMIT = 8 * 1024
/** 전체 로그인 실패 한도 — 10분에 30번 (접속 주소와 관계없이) */
export const LOGIN_FAILURE_WINDOW_MS = 10 * 60 * 1000
export const LOGIN_FAILURE_MAX = 30

export function authRoutes(ctx: AppContext): Hono {
  const r = new Hono()
  const failures = createLoginFailureBudget(ctx, { windowMs: LOGIN_FAILURE_WINDOW_MS, max: LOGIN_FAILURE_MAX })

  r.get('/session', (c) => {
    // 공용 비밀번호 세션이 없으면 이메일 운영자 계정 세션(/api/auth/admin 으로 받은 쿠키)도 인정합니다.
    // /api/admin/* 를 막는 requireAdmin 과 같은 기준입니다.
    const account = hasValidSession(c, ctx) ? null : namedAdminSession(c, ctx)
    const info: SessionInfo = {
      authenticated: hasValidSession(c, ctx) || account !== null,
      demo_auth: isDemoAuth(ctx),
      ...(account ? { account: { email: account.email, name: account.name } } : {}),
    }
    return c.json(info)
  })

  r.post(
    '/login',
    bodyLimit({
      maxSize: LOGIN_BODY_LIMIT,
      onError: () => {
        throw payloadTooLarge('로그인 요청이 너무 커요. 비밀번호만 보내 주세요.')
      },
    }),
    rateLimit({ windowMs: 60 * 1000, max: 10, key: (c) => `login:${clientKey(c, ctx.config.trustProxy)}` }),
    async (c) => {
      const { password } = await readJson(c, loginSchema)
      // 한도를 넘으면 비밀번호를 확인하지 않습니다(맞는 비밀번호인지도 알려 주지 않음).
      const wait = failures.blockedFor()
      if (wait > 0) {
        const minutes = Math.max(1, Math.ceil(wait / 60_000))
        throw new AppError(
          429,
          'LOGIN_LOCKED',
          `로그인 실패가 너무 많아 잠시 모든 로그인을 막았어요. 약 ${minutes}분 뒤 다시 시도해 주세요. (비밀번호를 잊었다면 서버의 ADMIN_PASSWORD를 바꾸고 다시 시작하면 돼요)`,
          undefined,
          { retry_after_seconds: Math.ceil(wait / 1000) },
        )
      }
      if (!checkPassword(ctx, password)) {
        failures.recordFailure()
        logActivity(ctx, { entityType: 'auth', action: 'auth.failed', actor: '운영자', message: '운영자 로그인에 실패했어요(비밀번호 불일치)' })
        throw new AppError(401, 'INVALID_PASSWORD', '비밀번호가 올바르지 않아요.')
      }
      issueSession(c, ctx)
      logActivity(ctx, { entityType: 'auth', action: 'auth.login', actor: '운영자', message: '운영자가 로그인했어요.' })
      const info: SessionInfo = { authenticated: true, demo_auth: isDemoAuth(ctx) }
      return c.json(info)
    },
  )

  r.post('/logout', (c) => {
    clearSession(c, ctx)
    logoutRole(c, ctx, 'admin')
    return c.json({ ok: true })
  })

  return r
}
