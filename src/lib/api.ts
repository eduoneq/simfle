/**
 * API 클라이언트. 서버 오류 본문 { error: { code, message, fields } } 를 ApiError 로 바꿔 던집니다.
 * 화면은 error.message 를 그대로 보여 주면 됩니다(서버가 한국어 문장으로 보냄).
 */
import type { ApiErrorBody } from '../../shared/types'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export type QueryParams = Record<string, string | number | boolean | null | undefined>

export function withQuery(path: string, params?: QueryParams): string {
  if (!params) return path
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue
    qs.set(k, String(v))
  }
  const s = qs.toString()
  return s ? `${path}${path.includes('?') ? '&' : '?'}${s}` : path
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  query?: QueryParams
  signal?: AbortSignal
}

export async function api<T>(path: string, opts: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' }
  const init: RequestInit = {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    credentials: 'same-origin',
    headers,
    signal: opts.signal,
  }
  if (opts.body instanceof FormData) {
    init.body = opts.body
  } else if (opts.body !== undefined) {
    init.body = JSON.stringify(opts.body)
    headers['content-type'] = 'application/json'
  }
  let res: Response
  try {
    res = await fetch(withQuery(path, opts.query), init)
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    throw new ApiError(0, 'NETWORK_ERROR', '서버에 연결하지 못했어요. 네트워크 상태를 확인한 뒤 다시 시도해 주세요.')
  }
  const text = await res.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  if (!res.ok) {
    const err = (data as { error?: ApiErrorBody } | null)?.error
    if (res.status === 401 && path.startsWith('/api/admin')) {
      window.dispatchEvent(new CustomEvent('053meta:unauthorized'))
    }
    throw new ApiError(
      res.status,
      err?.code ?? `HTTP_${res.status}`,
      err?.message ?? `요청을 처리하지 못했어요. (HTTP ${res.status})`,
      err?.fields,
      err?.details,
    )
  }
  return data as T
}

/** 오류 객체에서 화면에 보여 줄 문장을 꺼냅니다. */
export function errorMessage(err: unknown, fallback = '알 수 없는 오류가 생겼어요.'): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error && err.message) return err.message
  return fallback
}

export function fieldErrors(err: unknown): Record<string, string> {
  return err instanceof ApiError && err.fields ? err.fields : {}
}
