/**
 * 앱 의존성 묶음. 라우트·서비스는 전역 상태 대신 이 컨텍스트를 받아 씁니다.
 * 테스트에서는 메모리 DB·고정 시계·가짜 메일러를 넣어 같은 코드를 검증합니다.
 */
import type { Actor, JobType, MailMode } from '../shared/domain.js'
import type { Config } from './config.js'
import type { Sql } from './db.js'

export interface MailMessage {
  from: string
  fromName?: string | null
  to: string
  toName?: string | null
  replyTo?: string | null
  subject: string
  text: string
}

export type MailResult =
  | { ok: true; mode: MailMode; messageId: string; note?: string }
  | { ok: false; mode: MailMode; error: string; permanent: boolean }

export interface Mailer {
  readonly mode: MailMode
  send(message: MailMessage): Promise<MailResult>
}

export interface AutomationInput {
  type: JobType
  attempt: number
  simulateFailure: boolean
  /** 실행일(서울 기준 YYYY-MM-DD) — 마감일 검사에 씁니다. */
  today: string
  campaign: {
    id: number
    name: string
    product_name: string
    product_url: string
    recruit_deadline: string | null
    guide_content: string | null
  }
  /** 이미 성공한 다른 작업의 결과물 주소 (예: 시트는 폴더가 먼저 필요) */
  outputs: Partial<Record<JobType, string>>
}

export type AutomationOutcome = { ok: true; outputUrl: string } | { ok: false; error: string }

export interface AutomationAdapter {
  readonly mode: 'demo'
  run(input: AutomationInput): Promise<AutomationOutcome>
}

export interface AppContext {
  db: Sql
  config: Config
  now: () => Date
  mailer: Mailer
  automation: AutomationAdapter
  /** 테스트가 외부 호출을 대신할 때 바꿉니다. */
  fetch: typeof fetch
}

export function nowIso(ctx: Pick<AppContext, 'now'>): string {
  return ctx.now().toISOString()
}

export type { Actor }
