/**
 * 053-F05 메일 발송 어댑터.
 * - demo: 실제로 보내지 않고 data/outbox 에 .eml 파일로 남깁니다. 화면에 "데모 발송"으로 표시됩니다.
 * - smtp: SMTP 서버로 1건을 실제 발송합니다. 운영자 승인 후에만 호출됩니다.
 * 두 모드는 같은 메시지 조립(nodemailer)을 씁니다. 데모 .eml 은 SMTP 로 나갈 메일과 같은 헤더·인코딩입니다.
 *  - 이름·제목의 줄바꿈·제어 문자는 공백으로 바꿔 헤더가 늘어나지 않게 합니다(헤더 주입 방지).
 *  - 이름에 쉼표·@ 같은 특수 문자가 있어도 따옴표로 감싸 주소가 하나로만 읽히게 하고, 한글·이모지는 RFC 2047 로 나눠 인코딩합니다.
 *  - 받는 사람은 머리글과 봉투(RCPT TO) 모두 1명으로 고정합니다(maxRecipients 1). 대량 발송은 하지 않습니다.
 * 수신 서버가 받는 사람·내용을 거부(5xx)하면 영구 실패로 기록하고, 우회 발송은 하지 않습니다.
 * SMTP 로그인 실패·연결 실패·일시 거부(4xx)는 일시 실패로 기록해, 설정을 고친 뒤 다시 발송할 수 있게 합니다.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import nodemailer, { type SendMailOptions } from 'nodemailer'
import type { Config } from '../config.js'
import type { MailMessage, MailResult, Mailer } from '../context.js'
import { errorReason, logRawError } from '../errors.js'

/** 헤더에 들어갈 한 줄 텍스트 — 줄바꿈·탭·제어 문자를 공백 하나로 바꿉니다. */
export function headerText(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
}

/**
 * 주소 1개(local@domain)인지 — 공백·쉼표·세미콜론·꺾쇠·따옴표처럼 주소를 여러 개로 읽히게 하는 글자는 받지 않습니다.
 * 형식 검사(도메인 모양 등)는 입력 단계의 스키마가 맡고, 여기서는 "받는 사람이 정확히 1명"만 확인합니다.
 */
const SINGLE_ADDRESS = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+$/
export function isSingleAddress(value: string | null | undefined): value is string {
  return typeof value === 'string' && SINGLE_ADDRESS.test(value)
}

function invalidAddressError(msg: MailMessage): string | null {
  const bad = !isSingleAddress(msg.to) ? '수신 주소' : !isSingleAddress(msg.from) ? '발신 주소' : msg.replyTo && !isSingleAddress(msg.replyTo) ? '회신 주소' : null
  return bad ? `${bad} 형식이 올바르지 않아 발송하지 않았어요. 주소는 1개만 넣을 수 있어요(대량 발송 없음).` : null
}

/** 데모·SMTP 공통 메시지 옵션 — 받는 사람 1명, 봉투도 그 1명으로 고정합니다. */
export function toMailOptions(msg: MailMessage): SendMailOptions {
  return {
    from: { name: headerText(msg.fromName), address: msg.from },
    to: { name: headerText(msg.toName), address: msg.to },
    // 문자열로 넘기면 주소 목록으로 다시 해석되므로 주소 객체로 넘깁니다.
    replyTo: msg.replyTo ? { name: '', address: msg.replyTo } : undefined,
    subject: headerText(msg.subject),
    // 본문 줄바꿈은 CRLF 하나로 맞춥니다(MIME 텍스트의 표준 형태 — base64 로 인코딩될 때도, 홀로 남은 CR 도 없게).
    text: msg.text.replace(/\r\n|\r|\n/g, '\r\n'),
    envelope: { from: msg.from, to: [msg.to] },
    maxRecipients: 1,
    disableFileAccess: true,
    disableUrlAccess: true,
  }
}

/** 실제로 보내지 않고 RFC 5322 메시지만 만드는 조립기 (줄바꿈 CRLF) */
function createComposer() {
  return nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' })
}

/** 데모 메일러 — 발송 내용을 .eml 로 저장합니다. persist 가 있으면(Postgres) 파일과 함께 DB 에도 남깁니다. */
export function createDemoMailer(outboxDir: string, now: () => Date = () => new Date(), persist?: (filename: string, body: Buffer) => void): Mailer {
  const composer = createComposer()
  return {
    mode: 'demo',
    async send(msg: MailMessage): Promise<MailResult> {
      const invalid = invalidAddressError(msg)
      if (invalid) return { ok: false, mode: 'demo', permanent: true, error: invalid }
      const domain = msg.to.split('@')[1]?.toLowerCase() ?? ''
      // 데모에서 실패 경로를 확인할 수 있도록 예약 도메인(.invalid)은 영구 실패, tempfail@ 은 일시 실패로 흉내 냅니다.
      if (domain.endsWith('.invalid')) {
        return { ok: false, mode: 'demo', permanent: true, error: '수신 서버를 찾을 수 없어요. (데모: .invalid 도메인은 실패로 처리돼요)' }
      }
      if (msg.to.toLowerCase().startsWith('tempfail')) {
        return { ok: false, mode: 'demo', permanent: false, error: '수신 서버가 일시적으로 응답하지 않아요. (데모: tempfail 주소는 일시 실패로 처리돼요)' }
      }
      const at = now()
      const messageId = `demo-${at.getTime()}-${Math.random().toString(36).slice(2, 8)}@053meta.local`
      let eml: Buffer
      try {
        const info = await composer.sendMail({
          ...toMailOptions(msg),
          messageId: `<${messageId}>`,
          date: at,
          headers: { 'X-053meta-Mode': 'demo (not delivered)' },
        })
        if (!Buffer.isBuffer(info.message)) throw new Error('메시지를 버퍼로 만들지 못했어요.')
        eml = info.message
      } catch (err) {
        logRawError('데모 발송 메일 조립 실패', err)
        return { ok: false, mode: 'demo', permanent: false, error: `데모 발송 메일을 만들지 못했어요(${errorReason(err)}). 잠시 후 다시 발송해 주세요.` }
      }
      const filename = `${at.toISOString().replace(/[:.]/g, '-')}_${messageId.split('@')[0]}.eml`
      let fileError: unknown = null
      try {
        mkdirSync(outboxDir, { recursive: true })
        const file = join(outboxDir, filename)
        writeFileSync(file, eml)
      } catch (err) {
        fileError = err
      }
      if (persist) {
        try {
          persist(filename, eml)
        } catch (err) {
          logRawError('데모 발송함(DB) 저장 실패', err)
          return {
            ok: false,
            mode: 'demo',
            permanent: false,
            error: `데모 발송 기록을 저장하지 못했어요: ${errorReason(err)}. 데이터베이스 연결을 확인한 뒤 다시 발송해 주세요.`,
          }
        }
        // 디스크가 잠시뿐이어도(Vercel) DB 에 원문이 남으면 발송 기록은 성립합니다.
        return { ok: true, mode: 'demo', messageId, note: '데모 발송: 실제 메일은 나가지 않았어요.' }
      }
      if (fileError) {
        // 원문에는 서버의 절대 경로가 들어 있어 서버 로그에만 남기고, 화면에는 이유만 보여 줍니다.
        logRawError('데모 발송함 저장 실패', fileError)
        return {
          ok: false,
          mode: 'demo',
          permanent: false,
          error: `데모 발송함에 저장하지 못했어요: ${errorReason(fileError)}. 데모 발송함 폴더(연동 상태 화면에 표시)의 쓰기 권한과 디스크 공간을 확인한 뒤 다시 발송해 주세요.`,
        }
      }
      return { ok: true, mode: 'demo', messageId, note: '데모 발송: 실제 메일은 나가지 않았어요.' }
    },
  }
}

/** SMTP 메일러가 쓰는 발송 함수(테스트에서는 가짜를 넣습니다) */
export interface SmtpTransport {
  sendMail(options: SendMailOptions): Promise<{ messageId?: string; rejected?: unknown[] }>
}

function serverReply(e: { response?: unknown; message?: unknown }): string {
  const raw = typeof e.response === 'string' && e.response ? e.response : typeof e.message === 'string' ? e.message : ''
  const one = headerText(raw)
  return one.length > 200 ? `${one.slice(0, 200)}…` : one
}

/**
 * SMTP 오류를 영구/일시 실패로 나누고 화면에 보일 사유를 만듭니다.
 *  - 받는 사람(RCPT TO)·내용(DATA)·발신 주소(MAIL FROM)를 5xx 로 거부 → 영구 실패(그대로 재발송·재승인 불가, 차단 우회 없음)
 *  - SMTP 로그인 실패(EAUTH), 연결 실패, 4xx 일시 거부, 그 밖의 서버 설정 오류 → 일시 실패(승인 유지, 다시 발송 가능)
 */
export function classifySmtpError(err: unknown): { permanent: boolean; error: string } {
  const e = (err ?? {}) as { responseCode?: unknown; code?: unknown; command?: unknown; response?: unknown; message?: unknown }
  const status = typeof e.responseCode === 'number' ? e.responseCode : null
  const code = typeof e.code === 'string' ? e.code : null
  const reply = serverReply(e)
  const why = reply ? `서버 응답: ${reply}` : status ? `SMTP ${status}` : code ?? '알 수 없는 오류'
  if (code === 'EAUTH') {
    return {
      permanent: false,
      error: `메일 서버 로그인(SMTP 인증)에 실패했어요(${why}). 받는 사람·내용과는 관계없는 서버 설정 문제예요. SMTP 계정 설정을 확인한 뒤 다시 발송해 주세요.`,
    }
  }
  if (status !== null && status >= 500) {
    if (e.command === 'RCPT TO') {
      return { permanent: true, error: `수신 서버가 수신 주소를 거부했어요(${why}). 차단 우회 발송은 하지 않아요. 수신 주소를 확인해 주세요.` }
    }
    if (e.command === 'DATA' || code === 'EMESSAGE') {
      return { permanent: true, error: `수신 서버가 메일 내용을 거부했어요(${why}). 차단 우회 발송은 하지 않아요. 내용을 확인해 고친 뒤 다시 보내기 확정해 주세요.` }
    }
    if (e.command === 'MAIL FROM') {
      return { permanent: true, error: `메일 서버가 발신 주소를 거부했어요(${why}). 차단 우회 발송은 하지 않아요. 서버의 발신 주소 설정을 확인해 주세요.` }
    }
    return {
      permanent: false,
      error: `메일 서버가 요청을 거부했어요(${why}). 받는 사람·내용과는 관계없는 서버 설정 문제일 수 있어요. SMTP 설정을 확인한 뒤 다시 발송해 주세요.`,
    }
  }
  if (status !== null && status >= 400) {
    return { permanent: false, error: `메일 서버가 지금은 메일을 받지 않았어요(일시 오류 — ${why}). 잠시 후 다시 발송해 주세요.` }
  }
  return { permanent: false, error: `메일 서버에 연결하지 못했어요(${why}). 잠시 후 다시 발송해 주세요.` }
}

/** SMTP 메일러 — 실제 발송 */
export function createSmtpMailer(config: Config, transport?: SmtpTransport): Mailer {
  const smtp = config.mail.smtp
  if (!transport && !smtp) throw new Error('SMTP 설정이 없어요.')
  const t: SmtpTransport =
    transport ??
    nodemailer.createTransport({
      host: smtp!.host,
      port: smtp!.port,
      secure: smtp!.secure,
      auth: smtp!.user ? { user: smtp!.user, pass: smtp!.pass ?? '' } : undefined,
      connectionTimeout: 15_000,
      socketTimeout: 30_000,
    })
  return {
    mode: 'smtp',
    async send(msg: MailMessage): Promise<MailResult> {
      const invalid = invalidAddressError(msg)
      if (invalid) return { ok: false, mode: 'smtp', permanent: true, error: invalid }
      try {
        const info = await t.sendMail(toMailOptions(msg))
        if ((info.rejected ?? []).length > 0) {
          return { ok: false, mode: 'smtp', permanent: true, error: '수신 서버가 수신 주소를 거부했어요. 차단 우회 발송은 하지 않아요. 수신 주소를 확인해 주세요.' }
        }
        return { ok: true, mode: 'smtp', messageId: info.messageId ?? '' }
      } catch (err) {
        return { ok: false, mode: 'smtp', ...classifySmtpError(err) }
      }
    },
  }
}

export function createMailer(config: Config, now?: () => Date, persist?: (filename: string, body: Buffer) => void): Mailer {
  return config.mail.mode === 'smtp' ? createSmtpMailer(config) : createDemoMailer(config.outboxDir, now, persist)
}
