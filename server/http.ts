/**
 * HTTP 공통 — 오류 형식, 입력 검증, 페이지네이션 헬퍼.
 * 모든 오류는 { error: { code, message, fields?, details? } } 로 응답하고,
 * message 는 화면에 그대로 보여 줄 수 있는 한국어 문장입니다. (053-F01 "실패 사유가 화면에 보인다")
 */
import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { ZodType } from 'zod'
import { josa } from '../shared/text.js'
import type { ApiErrorBody } from '../shared/types.js'

export class AppError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'AppError'
  }

  toBody(): { error: ApiErrorBody } {
    const error: ApiErrorBody = { code: this.code, message: this.message }
    if (this.fields && Object.keys(this.fields).length) error.fields = this.fields
    if (this.details !== undefined) error.details = this.details
    return { error }
  }
}

/** 404 — 조사(을/를)를 받침에 맞춰 붙입니다. (예: '메일 초안 #12를', '캠페인 CMP-0003을') */
export const notFound = (what: string) => new AppError(404, 'NOT_FOUND', `${josa(what, '을/를')} 찾을 수 없어요.`)
export const conflict = (code: string, message: string, details?: unknown) => new AppError(409, code, message, undefined, details)
export const badRequest = (code: string, message: string, details?: unknown) => new AppError(400, code, message, undefined, details)

/** 본문이 JSON 객체가 아닐 때(null·배열·문자열·숫자) — 모든 JSON API 가 같은 422 로 답합니다. */
export const BODY_NOT_OBJECT_MESSAGE = '요청 본문 형식이 올바르지 않아요. JSON 객체로 보내 주세요.'

/** 413 — 본문 크기 제한을 넘은 요청 */
export function payloadTooLarge(message = '요청 본문이 너무 커요. 내용을 줄여 다시 보내 주세요.'): AppError {
  return new AppError(413, 'PAYLOAD_TOO_LARGE', message)
}

/** zod 스키마로 값을 검증합니다. 실패하면 필드별 한국어 메시지를 담은 422 오류를 던집니다. */
export function validate<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  // 객체를 기대했는데 본문 자체가 객체가 아님 → 필드 오류 대신 한 문장으로 안내합니다.
  if (result.error.issues.some((i) => i.path.length === 0 && i.code === 'invalid_type' && i.expected === 'object')) {
    throw new AppError(422, 'BODY_NOT_OBJECT', BODY_NOT_OBJECT_MESSAGE, { _: BODY_NOT_OBJECT_MESSAGE })
  }
  const fields: Record<string, string> = {}
  for (const issue of result.error.issues) {
    const key = issue.path.length ? issue.path.join('.') : '_'
    if (!fields[key]) fields[key] = issue.message
  }
  const first = Object.values(fields)[0] ?? '입력값을 확인해 주세요.'
  const count = Object.keys(fields).length
  throw new AppError(422, 'VALIDATION_ERROR', count > 1 ? `입력값 ${count}곳을 확인해 주세요. ${first}` : first, fields)
}

/** application/json · application/*+json (charset 등 매개변수 허용) */
export function isJsonContentType(value: string | undefined | null): boolean {
  return typeof value === 'string' && /^\s*application\/(?:[\w.+-]+\+)?json\s*(?:;|$)/i.test(value)
}

/** 415 — 본문이 있는데 JSON 이라고 밝히지 않은 요청 (다른 사이트의 form/text 전송을 받지 않습니다) */
export function unsupportedMediaType(): AppError {
  return new AppError(
    415,
    'UNSUPPORTED_MEDIA_TYPE',
    '요청 형식(Content-Type)이 JSON이 아니어서 처리하지 않았어요. 본문은 application/json으로 보내 주세요.',
  )
}

/**
 * JSON 본문을 읽습니다. 본문이 비어 있으면 {} 로 봅니다(형식 검사 없음).
 * 본문이 있으면 Content-Type 이 application/json 이어야 하고(아니면 415), JSON 이 아니면 400 입니다.
 */
export async function readJsonBody(c: Context): Promise<unknown> {
  let text: string
  try {
    text = await c.req.text()
  } catch {
    throw badRequest('INVALID_JSON', '요청 본문을 읽을 수 없어요. JSON 형식인지 확인해 주세요.')
  }
  if (text.trim() === '') return {}
  if (!isJsonContentType(c.req.header('content-type'))) throw unsupportedMediaType()
  try {
    return JSON.parse(text)
  } catch {
    throw badRequest('INVALID_JSON', '요청 본문을 읽을 수 없어요. JSON 형식인지 확인해 주세요.')
  }
}

/** JSON 본문을 읽어 검증합니다. (readJsonBody + validate) */
export async function readJson<T>(c: Context, schema: ZodType<T>): Promise<T> {
  return validate(schema, await readJsonBody(c))
}

/** 쿼리 문자열을 검증합니다. */
export function readQuery<T>(c: Context, schema: ZodType<T>): T {
  return validate(schema, c.req.query())
}

/** 경로의 숫자 id 를 읽습니다. 1~9자리 숫자만 받습니다("1e3"·"1.0"·"0x10"·아주 큰 수는 형식 오류). */
export function idParam(c: Context, name = 'id'): number {
  const raw = c.req.param(name) ?? ''
  const id = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN
  if (!Number.isInteger(id) || id <= 0) throw badRequest('INVALID_ID', '잘못된 주소예요. (id 형식 오류)')
  return id
}

export function pageOffset(page: number, pageSize: number): number {
  return (Math.max(1, page) - 1) * pageSize
}
