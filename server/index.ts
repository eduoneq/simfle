/**
 * 서버 진입점.
 *  - 개발: `npm run dev` → API(이 파일, 8787) + Vite(5173, /api 프록시)
 *  - 운영: `npm run build && npm start` → 이 서버가 API 와 dist/ 정적 파일을 함께 제공합니다.
 *
 * 시작 순서: .env 읽기 → 설정 점검(운영 모드인데 ADMIN_PASSWORD 가 없으면 종료) → DB 열기(열 수 없으면 복구 안내 후 종료)
 *            → 중단된 작업 정리 → 샘플 데이터 정책(seed_state) → 화면·API 제공(HOST:PORT)
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { createApp, spaSecurityHeaders } from './app.js'
import { isLoopbackHost, isWildcardHost, localConnectHost } from './config.js'
import type { AppContext } from './context.js'
import { SetupError, prepareContext } from './boot.js'

// .env 가 있으면 읽습니다(이미 설정된 환경 변수가 우선). npm start / npm run dev 모두 같은 설정을 씁니다.
if (existsSync('.env')) {
  try {
    process.loadEnvFile('.env')
  } catch (err) {
    console.error(`[053meta] .env 파일을 읽지 못했습니다(${(err as Error).message}). 한 줄에 이름=값 형식인지 확인해 주세요.`)
    process.exit(1)
  }
}

let ctx: AppContext
try {
  ctx = await prepareContext()
} catch (err) {
  const message = err instanceof SetupError ? err.message : err instanceof Error ? err.message : String(err)
  console.error(message.startsWith('[053meta]') ? message : `[053meta] 서버를 시작하지 않았습니다. ${message}`)
  process.exit(1)
}
const config = ctx.config

const app = createApp(ctx)

const distDir = resolve('dist')
if (existsSync(join(distDir, 'index.html'))) {
  // 화면(정적 파일·SPA)에는 보안 머리글을 붙입니다 — 다른 사이트의 iframe 에 넣을 수 없고(클릭재킹 방지),
  // 스크립트·연결은 같은 출처만 허용합니다. (API 응답의 보안 머리글은 app.ts 에서 붙입니다)
  app.use('*', spaSecurityHeaders(config))
  app.use('/*', serveStatic({ root: './dist' }))
  const indexHtml = readFileSync(join(distDir, 'index.html'), 'utf8')
  app.get('*', (c) => (c.req.path.startsWith('/api/') ? c.notFound() : c.html(indexHtml)))
}

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  const auth = config.adminPassword ? '비밀번호 로그인' : '데모 모드(인증 없음)'
  const reach = isWildcardHost(config.host)
    ? '모든 네트워크 주소에서 접속 가능'
    : isLoopbackHost(config.host)
      ? '이 컴퓨터에서만 접속 가능'
      : `${config.host} 로 접속`
  const mail =
    ctx.mailer.mode === (config.mail.requestedMode ?? ctx.mailer.mode)
      ? ctx.mailer.mode
      : `${ctx.mailer.mode} (MAIL_MODE=${config.mail.requestedMode} — ${config.mail.smtp ? 'ADMIN_PASSWORD 가 없어' : 'SMTP_HOST 가 없어'} 데모로 동작)`
  console.log(
    `[053meta] http://${localConnectHost(config.host)}:${info.port}  ·  바인드 ${config.host}:${info.port} (${reach})  ·  DB ${config.databasePath}  ·  메일 ${mail}  ·  콘솔 ${auth}${config.trustProxy ? '  ·  TRUST_PROXY' : ''}`,
  )
})

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[053meta] 포트 ${config.port} 를 이미 다른 프로그램이 쓰고 있어 시작하지 못했습니다. 다른 053meta 서버를 멈추거나 PORT 를 바꿔 주세요.`)
  } else if (err.code === 'EADDRNOTAVAIL' || err.code === 'ENOTFOUND') {
    console.error(`[053meta] HOST=${config.host} 주소로 연결을 받을 수 없습니다. 이 컴퓨터의 주소인지 확인해 주세요. (예: 127.0.0.1, 0.0.0.0)`)
  } else if (err.code === 'EACCES') {
    console.error(`[053meta] 포트 ${config.port} 를 열 권한이 없습니다. 1024 이상의 포트를 쓰거나 권한을 확인해 주세요.`)
  } else {
    console.error(`[053meta] 서버를 시작하지 못했습니다(${err.code ?? err.message}).`)
  }
  ctx.db.close()
  process.exit(1)
})

const shutdown = () => {
  ctx.db.close()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
