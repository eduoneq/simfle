/**
 * Hono 앱 조립. createApp(ctx) 는 API 만 담당하고, 정적 파일 제공은 index.ts 에서 붙입니다.
 * 테스트는 createApp(createTestContext()) 로 같은 앱을 메모리 DB 위에서 호출합니다.
 *
 * 모든 /api/* 요청에 공통으로:
 *  - 다른 사이트에서 보낸 상태 변경 요청 차단 (Sec-Fetch-Site · Origin 확인 → 403 CROSS_SITE_BLOCKED)
 *    운영자 콘솔과 API 는 같은 출처(같은 주소·포트)에서 제공해야 합니다. curl·CLI·테스트처럼 두 머리글이 없는 요청은 통과합니다.
 *  - 본문 크기 제한 256KB (파일을 올리는 백업 미리 보기·복원, 성과 CSV 업로드는 각 라우트의 제한을 씀 → 413 PAYLOAD_TOO_LARGE)
 */
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { secureHeaders } from 'hono/secure-headers'
import { requireAdmin } from './auth.js'
import { attachBackupStore, pgBackupStore } from './backup-store.js'
import { loadConfig, type Config } from './config.js'
import type { AppContext } from './context.js'
import { openDatabase, type Sql } from './db.js'
import { openPostgres } from './pg-db.js'
import { AppError, payloadTooLarge } from './http.js'
import { authRoutes } from './routes/auth.js'
import { automationRoutes } from './routes/automation.js'
import { backupRoutes } from './routes/backup.js'
import { campaignRoutes, participationRoutes } from './routes/campaigns.js'
import { dashboardRoutes } from './routes/dashboard.js'
import { emailRoutes } from './routes/emails.js'
import { influencerRoutes } from './routes/influencers.js'
import { navRoutes } from './routes/nav.js'
import { performanceRoutes } from './routes/performance.js'
import { adminFulfillmentRoutes, publicFulfillmentRoutes } from './routes/fulfillment.js'
import { adminAccountRoutes, roleRoutes } from './routes/roles.js'
import { publicRoutes } from './routes/public.js'
import { simfleAdminRoutes, simflePublicRoutes } from './routes/simfle.js'
import { requestRoutes } from './routes/requests.js'
import { createDemoAutomation } from './services/automation-adapters.js'
import { createMailer, createSmtpMailer } from './services/mailer.js'
import { setMailerKit, syncMailSettings } from './services/site-settings.js'
import { siteSettingsAdminRoutes, siteSettingsPublicRoutes } from './routes/site-settings.js'

export function createContext(opts: { db?: Sql; config?: Config; now?: () => Date; fetch?: typeof fetch } = {}): AppContext {
  const config = opts.config ?? loadConfig()
  const now = opts.now ?? (() => new Date())
  const db = opts.db ?? (config.databaseUrl ? openPostgres(config.databaseUrl) : openDatabase(config.databasePath))
  // 테스트가 메모리 DB 를 넘기면 파일 백업·파일 발송함을 그대로 씁니다.
  if (!opts.db && config.databaseUrl) {
    attachBackupStore(config, pgBackupStore(db))
  }
  const persist =
    !opts.db && config.databaseUrl
      ? (filename: string, body: Buffer) => {
          db.run('INSERT INTO outbox_messages (filename, body, created_at) VALUES (?, ?, ?)', [filename, body.toString('utf8'), now().toISOString()])
        }
      : undefined
  const ctx: AppContext = {
    db,
    config,
    now,
    mailer: createMailer(config, now, persist),
    automation: createDemoAutomation(),
    fetch: opts.fetch ?? globalThis.fetch,
  }
  // 설정 화면에서 메일 설정을 저장하면 같은 방식(데모 발송함 저장 포함)으로 메일러를 다시 만듭니다.
  setMailerKit(ctx, { build: (cfg) => createMailer(cfg, now, persist), smtp: (cfg) => createSmtpMailer(cfg) })
  return ctx
}

/** JSON API 본문 크기 제한 */
export const API_BODY_LIMIT = 256 * 1024
/** 파일을 올리는 라우트 — 각자 더 큰 제한(백업 50MB · CSV 5MB)을 씁니다. */
const OWN_BODY_LIMIT = new Set(['/api/admin/backups/preview', '/api/admin/backups/restore', '/api/admin/performance/uploads', '/api/admin/sheet-import', '/api/admin/metrics/csv'])

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

function crossSiteBlocked(): AppError {
  return new AppError(
    403,
    'CROSS_SITE_BLOCKED',
    '다른 사이트에서 보낸 요청이라 처리하지 않았어요. simfle 화면(운영자 콘솔)에서 다시 시도해 주세요. 콘솔과 API는 같은 주소에서 열어야 해요.',
  )
}

/** "host[:port]" 를 scheme 기준으로 정규화합니다(기본 포트 생략). 해석할 수 없으면 null */
function normalizeHost(protocol: string, host: string | undefined | null): string | null {
  if (!host) return null
  try {
    return new URL(`${protocol}//${host.trim()}`).host.toLowerCase()
  } catch {
    return null
  }
}

/**
 * 같은 출처 요청만 상태를 바꿀 수 있게 합니다(CSRF 방어).
 *  1) Sec-Fetch-Site 가 있으면 same-origin(같은 출처) 또는 none(사용자가 직접 연 요청)만 허용하고, 그것으로 판단을 끝냅니다.
 *     이 머리글은 브라우저만 붙일 수 있어(페이지 스크립트가 바꿀 수 없음) 교차 사이트 요청을 확실히 가려냅니다.
 *     프록시·미리보기 주소처럼 Host 머리글이 브라우저 주소와 달라져도 정상 요청이 막히지 않습니다.
 *  2) Sec-Fetch-Site 를 보내지 않는 오래된 브라우저: Origin 이 있으면 그 host 가 요청의 Host 와 같아야 함
 *     (TRUST_PROXY=true 면 X-Forwarded-Host 도, 그리고 PUBLIC_BASE_URL 의 host 도 같은 출처로 봅니다)
 *  두 머리글이 모두 없는 요청(curl·CLI·서버 간 호출·테스트)은 브라우저가 보낸 교차 사이트 요청이 아니므로 통과합니다.
 */
export function sameOriginGuard(ctx: AppContext): MiddlewareHandler {
  return async (c, next) => {
    if (SAFE_METHODS.has(c.req.method)) return next()
    const site = c.req.header('sec-fetch-site')?.trim().toLowerCase()
    if (site) {
      if (site === 'same-origin' || site === 'none') return next()
      throw crossSiteBlocked()
    }
    const origin = c.req.header('origin')
    if (origin !== undefined) {
      let originUrl: URL | null = null
      try {
        originUrl = new URL(origin.trim())
      } catch {
        originUrl = null // 'null' 출처(샌드박스 iframe·file:// 등)
      }
      if (!originUrl || (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:')) throw crossSiteBlocked()
      if (!allowedHosts(c, ctx, originUrl.protocol).has(originUrl.host.toLowerCase())) throw crossSiteBlocked()
    }
    await next()
  }
}

function allowedHosts(c: Context, ctx: AppContext, protocol: string): Set<string> {
  const hosts = new Set<string>()
  const add = (h: string | null) => {
    if (h) hosts.add(h)
  }
  add(normalizeHost(protocol, c.req.header('host')))
  if (ctx.config.trustProxy) {
    for (const h of (c.req.header('x-forwarded-host') ?? '').split(',')) add(normalizeHost(protocol, h))
  }
  try {
    add(new URL(ctx.config.publicBaseUrl).host.toLowerCase())
  } catch {
    /* PUBLIC_BASE_URL 이 주소 형식이 아니면 무시 */
  }
  return hosts
}

function apiBodyLimit(): MiddlewareHandler {
  const limit = bodyLimit({
    maxSize: API_BODY_LIMIT,
    onError: () => {
      throw payloadTooLarge()
    },
  })
  return async (c, next) => {
    const path = c.req.path.length > 1 ? c.req.path.replace(/\/+$/, '') : c.req.path
    if (OWN_BODY_LIMIT.has(path)) return next()
    return limit(c, next)
  }
}

/**
 * 화면(정적 파일·SPA)에 붙이는 보안 머리글.
 * 기본은 다른 사이트의 iframe 에 넣을 수 없게(클릭재킹 방지) X-Frame-Options: DENY + frame-ancestors 'none' 입니다.
 * FRAME_ANCESTORS 를 지정하면(미리보기 창·사내 포털에 넣을 때) 그 출처만 iframe 으로 넣을 수 있고 X-Frame-Options 는 보내지 않습니다.
 */
export function spaSecurityHeaders(config: Pick<Config, 'frameAncestors'>): MiddlewareHandler {
  const ancestors = config.frameAncestors ?? ["'none'"]
  const blocksAll = ancestors.length === 1 && ancestors[0] === "'none'"
  return secureHeaders({
    xFrameOptions: blocksAll ? 'DENY' : false,
    referrerPolicy: 'no-referrer',
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      fontSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ancestors,
    },
  })
}

export function createApp(ctx: AppContext): Hono {
  const app = new Hono()

  app.use('/api/*', secureHeaders())
  app.use('/api/*', sameOriginGuard(ctx))
  app.use('/api/*', apiBodyLimit())
  // 설정 화면에서 저장한 메일 설정을 이 인스턴스에 맞춥니다(최대 10초에 한 번 DB 확인).
  app.use('/api/*', async (_c, next) => {
    syncMailSettings(ctx)
    await next()
  })

  app.onError((err, c) => {
    if (err instanceof AppError) return c.json(err.toBody(), err.status)
    // Hono 의 HTTPException(본문 크기 제한 등)
    const status = (err as { status?: number }).status
    if (typeof status === 'number' && status >= 400 && status < 600) {
      const message = status === 413 ? '파일이 너무 커요. 허용 크기를 확인해 주세요.' : '요청을 처리할 수 없어요.'
      return c.json({ error: { code: `HTTP_${status}`, message } }, status as 400)
    }
    console.error('[053meta] unhandled error', err)
    return c.json({ error: { code: 'INTERNAL_ERROR', message: '서버 오류가 발생했어요. 잠시 후 다시 시도해 주세요.' } }, 500)
  })

  app.route('/api', publicRoutes(ctx))
  app.route('/api', publicFulfillmentRoutes(ctx))
  app.route('/api', roleRoutes(ctx))
  app.route('/api', simflePublicRoutes(ctx))
  app.route('/api', siteSettingsPublicRoutes(ctx))
  app.route('/api/auth', authRoutes(ctx))

  const admin = new Hono()
  admin.use('*', requireAdmin(ctx))
  admin.route('/requests', requestRoutes(ctx))
  admin.route('/influencers', influencerRoutes(ctx))
  admin.route('/campaigns', campaignRoutes(ctx))
  admin.route('/', adminFulfillmentRoutes(ctx))
  admin.route('/', adminAccountRoutes(ctx))
  admin.route('/participations', participationRoutes(ctx))
  admin.route('/automation', automationRoutes(ctx))
  admin.route('/emails', emailRoutes(ctx))
  admin.route('/performance', performanceRoutes(ctx))
  admin.route('/backups', backupRoutes(ctx))
  admin.route('/', navRoutes(ctx))
  admin.route('/', dashboardRoutes(ctx))
  admin.route('/', simfleAdminRoutes(ctx))
  admin.route('/', siteSettingsAdminRoutes(ctx))
  app.route('/api/admin', admin)

  app.all('/api/*', (c) => c.json({ error: { code: 'NOT_FOUND', message: '요청한 API를 찾을 수 없어요.' } }, 404))

  return app
}
