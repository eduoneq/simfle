/**
 * Vercel 서버리스 함수 — /api/* 전부.
 *
 * server/ 는 정적 import(`.js`)로 묶습니다. 확장자 없는 동적 import 는 함수 트레이서가
 * 컴파일된 파일을 넣지 않아, DATABASE_URL 이 있을 때 런타임에 server/boot 를 찾지 못합니다.
 * 워커 스레드가 경로로 여는 `server/pg-worker.mjs` 는 import 그래프 밖이라 vercel.json includeFiles(`server/**`)에 둡니다.
 *
 * 필수 환경 변수가 없으면 DB 에 연결하지 않고 바로 503(설정 필요)을 돌려줍니다.
 * 모듈을 불러오는 것만으로는 접속하지 않습니다.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { getRequestListener } from '@hono/node-server'
import { Hono } from 'hono'
import { createApp } from '../server/app.js'
import { prepareContext, SetupError } from '../server/boot.js'

export const config = { maxDuration: 300 }

type WebLike = { url?: string; method?: string; headers?: { get?: (name: string) => string | null } }

function isWebRequest(value: unknown): value is Request {
  if (typeof Request !== 'undefined' && value instanceof Request) return true
  if (!value || typeof value !== 'object') return false
  const v = value as WebLike
  return typeof v.url === 'string' && typeof v.headers?.get === 'function'
}

/** Vercel(또는 production)에서 빠진 키. 없으면 null. 값 자체는 문장에 넣지 않습니다. */
export function missingSetupMessage(env: NodeJS.ProcessEnv = process.env): string | null {
  const vercel = env.VERCEL === '1'
  const production = (env.NODE_ENV || '').toLowerCase() === 'production'
  const missing: string[] = []
  if ((vercel || production) && !env.ADMIN_PASSWORD) missing.push('ADMIN_PASSWORD')
  if (vercel && !env.DATABASE_URL) missing.push('DATABASE_URL')
  if (vercel && !env.SESSION_SECRET) missing.push('SESSION_SECRET')
  if (!missing.length) return null
  return `설정 필요: ${missing.join(', ')} 환경 변수가 없습니다. Vercel 프로젝트 설정에 넣은 뒤 다시 배포해 주세요. 접속 문자열과 비밀번호는 응답에 포함하지 않습니다.`
}

function setupResponse(message: string): Response {
  return new Response(JSON.stringify({ error: { code: 'SETUP_REQUIRED', message } }), {
    status: 503,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function writeNode(res: ServerResponse, response: Response): Promise<void> {
  return response.text().then((text) => {
    res.writeHead(response.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(text)
  })
}

/**
 * Vite 프리셋은 `api/[...path]` 를 한 구간만 함수로 연결합니다.
 * `/api/influencer/login` 같은 경로는 `/api/endpoint?__p=` 로 다시 쓴 뒤 여기서 원래 경로로 되돌립니다.
 */
export function routedRequest(request: Request): Request {
  const url = new URL(request.url)
  if (url.pathname !== '/api/endpoint') return request
  const rest = url.searchParams.get('__p')
  if (!rest) return request
  url.searchParams.delete('__p')
  const suffix = rest.startsWith('/') ? rest : `/${rest}`
  url.pathname = suffix.startsWith('/api/') ? suffix : `/api${suffix}`
  return new Request(url, request)
}

/**
 * 부팅에 실패하면 그 요청에는 503 앱을 주고, 이 간격이 지난 뒤 들어온 요청에서 다시 부팅합니다.
 * (서버리스 인스턴스는 요청 사이에 멈추므로 타이머 대신 요청 시각을 비교합니다)
 */
export const BOOT_RETRY_MS = 5_000

type BootState = { app: Promise<Hono>; failedAt: number | null }
const g = globalThis as unknown as { __053meta?: BootState }

/**
 * 화면(익명 사용자 포함)에 보낼 설정 안내. 드라이버 오류 원문('원인:' 줄 — DB 호스트·계정 이름이 들어갈 수 있음)은
 * 빼고, 자세한 원인은 서버 로그(console.error)에만 남깁니다.
 */
export function publicSetupMessage(message: string): string {
  const lines = message
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^원인\s*:/.test(l))
  const text = lines.join(' ').replace(/^\[053meta\]\s*/, '').replace(/\s*\((?:[^()]*(?:ENOTFOUND|ECONNREFUSED|password|authentication|getaddrinfo)[^()]*)\)/gi, '')
  const withPrefix = text.includes('설정 필요') ? text : `설정 필요: ${text}`
  return `${withPrefix} 자세한 원인은 서버 로그에 있습니다.`
}

function failedApp(err: unknown): Hono {
  const message = err instanceof SetupError ? err.message : err instanceof Error ? err.message : '서버를 시작하지 못했습니다.'
  console.error(message)
  const app = new Hono()
  const body = {
    error: {
      code: 'SETUP_REQUIRED',
      message: publicSetupMessage(message),
    },
  }
  app.all('*', (c) => c.json(body, 503))
  return app
}

function appPromise(now = Date.now()): Promise<Hono> {
  const cached = g.__053meta
  if (cached && (cached.failedAt === null || now - cached.failedAt < BOOT_RETRY_MS)) return cached.app
  // 처음이거나, 실패한 부팅을 다시 시도할 때. 부팅 중에 들어온 요청은 같은 Promise 를 기다립니다.
  const state = { failedAt: null } as BootState
  state.app = (async () => {
    try {
      return createApp(await prepareContext())
    } catch (err) {
      state.failedAt = Date.now()
      return failedApp(err)
    }
  })()
  g.__053meta = state
  return state.app
}

export default async function handler(request: Request | IncomingMessage, res?: ServerResponse): Promise<Response | void> {
  try {
    const early = missingSetupMessage()
    if (early) {
      const response = setupResponse(early)
      if (!isWebRequest(request) && res) {
        await writeNode(res, response)
        return
      }
      return response
    }
    const app = await appPromise()
    if (isWebRequest(request)) return app.fetch(routedRequest(request))
    if (!res) return setupResponse('설정 필요: 요청 형식을 처리하지 못했습니다.')
    const listener = getRequestListener((req) => app.fetch(req))
    await listener(request, res)
  } catch (err) {
    const message = err instanceof Error ? err.message : '서버를 시작하지 못했습니다.'
    console.error(message)
    const response = setupResponse(publicSetupMessage(message))
    if (res && !res.headersSent) {
      await writeNode(res, response)
      return
    }
    return response
  }
}
