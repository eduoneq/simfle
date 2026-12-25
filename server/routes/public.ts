/** 공개 API — 앱 정보, 광고주 요청 접수(053-F01), 광고주 진행 현황 조회 */
import { createHash } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getConnInfo } from '@hono/node-server/conninfo'
import { requestCreateSchema } from '../../shared/schemas.js'
import type { AppMeta, SetupNeeded } from '../../shared/types.js'
import { isDemoAuth, rateLimit } from '../auth.js'
import type { AppContext } from '../context.js'
import { mailPassUnreadable, mailSource } from '../services/site-settings.js'
import { AppError, readJsonBody, validate } from '../http.js'
import { getPublicRequestStatus, submitRequest } from '../services/requests.js'
import { demoLogins, requireClient } from '../services/accounts.js'
import { seoulDateString } from '../services/time.js'

export const APP_VERSION = '0.1.0'

/** 사설·루프백 주소 — 같은 기기나 내부망에 있는 리버스 프록시(Nginx 등)에서 넘어온 연결 */
export function isPrivateAddress(ip: string): boolean {
  const v4 = ip.replace(/^::ffff:/i, '')
  if (/^(127|10)\./.test(v4) || /^192\.168\./.test(v4) || /^172\.(1[6-9]|2\d|3[01])\./.test(v4) || /^169\.254\./.test(v4)) return true
  const v6 = ip.toLowerCase()
  return v6 === '::1' || /^f[cd][0-9a-f]{2}:/.test(v6) || v6.startsWith('fe80:')
}

function peerAddress(c: unknown): string | null {
  try {
    return getConnInfo(c as Context).remote.address ?? null
  } catch {
    // 테스트(app.request)처럼 소켓이 없는 호출
    return null
  }
}

/** 데모 계정 안내 — DB 오류가 나도 앱 정보 응답은 막지 않습니다(안내만 빠짐). */
function safeDemoLogins(ctx: AppContext) {
  try {
    return demoLogins(ctx)
  } catch (err) {
    console.warn(`[053meta] 데모 계정 안내를 확인하지 못했습니다: ${err instanceof Error ? err.message : String(err)}`)
    return []
  }
}

/**
 * 요청 제한(rate limit)에 쓰는 클라이언트 키.
 * X-Forwarded-For·X-Real-IP 는 누구나 꾸며 보낼 수 있으므로, 믿으면 머리글만 바꿔 제한을 피할 수 있습니다.
 *  - 기본(TRUST_PROXY 없음): 소켓 주소만 씁니다. 머리글은 무시합니다(같은 기기·내부망에서 온 연결도).
 *  - TRUST_PROXY=true (리버스 프록시 뒤): 프록시가 마지막에 덧붙인 X-Forwarded-For 의 맨 끝 값을 쓰고,
 *    X-Forwarded-For 가 없을 때만 X-Real-IP 를 씁니다. 프록시는 받은 X-Forwarded-For 에 자기가 본 주소를 덧붙여야 합니다
 *    (Nginx: proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;).
 */
export function clientKey(c: { req: { header: (n: string) => string | undefined }; env?: unknown }, trustProxy = false): string {
  const peer = peerAddress(c)
  if (!trustProxy) return peer || 'local'
  const forwarded = c.req
    .header('x-forwarded-for')
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const viaProxy = forwarded?.length ? forwarded[forwarded.length - 1] : c.req.header('x-real-ip')?.trim()
  return viaProxy || peer || 'local'
}

/** 같은 제출을 두 번 보내도(두 번 클릭·응답을 못 받은 재시도) 요청이 하나만 만들어지게 하는 키 */
const SUBMISSION_ID = /^[A-Za-z0-9_-]{8,100}$/
const SUBMISSION_TTL_MS = 30 * 60 * 1000

interface SubmitResponseBody {
  code: string
  status: string
  tracking_token: string
  tracking_path: string
}

function submissionId(c: Context, raw: unknown): string | null {
  const fromBody = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { submission_id?: unknown }).submission_id : undefined
  const id = typeof fromBody === 'string' ? fromBody : c.req.header('idempotency-key')
  return id && SUBMISSION_ID.test(id) ? id : null
}

/**
 * 빠진 키만 '설정 필요'. 일부러 데모로 두는 메일·자동화는 여기 넣지 않습니다.
 * detail 은 운영자 화면 전용(환경 변수 이름 포함), public_detail 은 공개 화면용 짧은 문장(null 이면 공개 화면에 내지 않음).
 */
export function setupNeeded(ctx: AppContext): SetupNeeded[] {
  const items: SetupNeeded[] = []
  const requested = ctx.config.mail.requestedMode ?? ctx.config.mail.mode
  if (requested === 'smtp' && ctx.mailer.mode !== 'smtp') {
    items.push({
      id: 'mail',
      label: '설정 필요',
      detail:
        mailSource(ctx) === 'screen'
          ? !ctx.config.mail.smtp
            ? '실제 발송을 골랐지만 SMTP 서버 주소가 없어요. 설정 › 연동 상태 › 메일 발송에서 SMTP 서버를 넣기 전에는 데모 발송(기록만)으로 동작해요.'
            : mailPassUnreadable(ctx)
              ? '저장된 SMTP 비밀번호를 읽을 수 없어요. 설정 › 연동 상태 › 메일 발송에서 비밀번호를 다시 넣어 주세요.'
              : '실제 발송을 골랐지만 ADMIN_PASSWORD가 없어 실제 발송을 켜지 않았어요. 비밀번호를 설정하면 보내기 확정한 메일만 1건씩 나가요.'
          : ctx.config.mail.smtp
            ? 'MAIL_MODE=smtp이지만 ADMIN_PASSWORD가 없어 실제 발송을 켜지 않았어요. 비밀번호를 설정하면 보내기 확정한 메일만 1건씩 나가요.'
            : 'MAIL_MODE=smtp이지만 SMTP_HOST가 없어요. SMTP 설정을 넣기 전에는 데모 발송(기록만)으로 동작해요.',
      public_detail: '지금은 안내 메일이 실제로 가지 않아요.',
    })
  }
  if (ctx.config.vercel && ctx.config.publicBaseUrlSet === false) {
    items.push({
      id: 'public-url',
      label: '설정 필요',
      detail:
        'PUBLIC_BASE_URL이 없어 메일 링크가 배포 주소(*.vercel.app)로 나가요. 받는 사람에게 Vercel 로그인 화면이 열릴 수 있으니 운영 주소(예: https://simfle.ai)를 넣어 주세요.',
      public_detail: null,
    })
  } else if (ctx.config.vercel && /localhost|127\.0\.0\.1/.test(ctx.config.publicBaseUrl)) {
    items.push({
      id: 'public-url',
      label: '설정 필요',
      detail: 'PUBLIC_BASE_URL이 이 컴퓨터에서만 열리는 주소예요. 광고주가 진행 현황 링크를 열 수 있는 배포 주소로 바꿔 주세요.',
      public_detail: null,
    })
  }
  return items
}

export function publicRoutes(ctx: AppContext): Hono {
  const r = new Hono()
  const recentSubmissions = new Map<string, { hash: string; at: number; body: SubmitResponseBody }>()

  function rememberSubmission(key: string, hash: string, body: SubmitResponseBody): void {
    const now = Date.now()
    recentSubmissions.set(key, { hash, at: now, body })
    if (recentSubmissions.size > 2000) {
      for (const [k, v] of recentSubmissions) if (now - v.at > SUBMISSION_TTL_MS) recentSubmissions.delete(k)
      // 그래도 많으면 오래된 것부터 지웁니다(Map 은 넣은 순서를 지킵니다).
      for (const k of recentSubmissions.keys()) {
        if (recentSubmissions.size <= 2000) break
        recentSubmissions.delete(k)
      }
    }
  }

  r.get('/health', (c) => c.json({ ok: true, app: '053meta', version: APP_VERSION }))

  r.get('/meta', (c) => {
    const meta: AppMeta = {
      app: '053meta',
      version: APP_VERSION,
      demo_auth: isDemoAuth(ctx),
      mail_mode: ctx.mailer.mode,
      automation_mode: ctx.automation.mode,
      now: ctx.now().toISOString(),
      setup_needed: setupNeeded(ctx),
      demo_logins: safeDemoLogins(ctx),
    }
    return c.json(meta)
  })

  r.post(
    '/public/requests',
    // 요청서 본문은 수 KB 이면 충분합니다. 큰 본문은 읽기 전에 거절합니다.
    bodyLimit({
      maxSize: 64 * 1024,
      onError: () => {
        throw new AppError(413, 'PAYLOAD_TOO_LARGE', '요청 내용이 너무 길어요. 요청 내용을 줄여 다시 보내 주세요.')
      },
    }),
    rateLimit({ windowMs: 10 * 60 * 1000, max: 20, key: (c) => `req:${clientKey(c, ctx.config.trustProxy)}` }),
    async (c) => {
      const raw = await readJsonBody(c)
      const input = validate(requestCreateSchema, raw)
      // 제출 키(submission_id)는 스키마 밖의 값이라 원문에서 따로 읽습니다.
      const sid = submissionId(c, raw)
      const key = sid ? `${clientKey(c, ctx.config.trustProxy)}|${sid}` : null
      const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex')
      if (key) {
        const prev = recentSubmissions.get(key)
        // 같은 키 + 같은 내용이면 새로 만들지 않고 처음 만든 요청을 그대로 돌려줍니다.
        if (prev && prev.hash === hash && Date.now() - prev.at <= SUBMISSION_TTL_MS) return c.json(prev.body, 201)
      }
      // 광고주로 로그인한 채 보낸 요청이면 그 계정의 광고주에 묶습니다. 로그인하지 않았으면 예전처럼 회사·연락처로 찾거나 새로 만듭니다.
      let advertiserId: number | null = null
      try { advertiserId = requireClient(c, ctx).advertiser_id ?? null } catch { advertiserId = null }
      const { request, tracking_token } = submitRequest(ctx, input, { advertiserId })
      const body: SubmitResponseBody = {
        code: request.code,
        status: request.status,
        tracking_token,
        tracking_path: `/track/${tracking_token}`,
      }
      if (key) rememberSubmission(key, hash, body)
      return c.json(body, 201)
    },
  )

  r.get('/public/requests/:token', (c) => c.json(getPublicRequestStatus(ctx, c.req.param('token'))))

  r.get('/public/campaigns', (c) => {
    // 모집 마감일은 서울 날짜. UTC 로 자르면 마감 다음 날 00~09시에 아직 목록에 남아 보였습니다.
    const today = seoulDateString(ctx.now())
    const items = ctx.db.all(
      `SELECT id, name, product_name, product_url, recruit_deadline, alcohol, target_influencers, status
         FROM campaigns
        WHERE is_open = 1 AND status IN ('recruiting','in_progress') AND (recruit_deadline IS NULL OR recruit_deadline >= ?)
        ORDER BY id DESC`,
      [today],
    )
    return c.json({ items })
  })
  r.get('/public/campaigns/:id', (c) => {
    const row = ctx.db.get(
      `SELECT id, name, product_name, product_url, recruit_deadline, alcohol, target_influencers, status, guide_content
         FROM campaigns WHERE id = ? AND is_open = 1`,
      [Number(c.req.param('id'))],
    )
    if (!row) return c.json({ error: { code: 'NOT_FOUND', message: '모집이 끝났거나 없는 캠페인이에요.' } }, 404)
    return c.json(row)
  })

  return r
}
