/**
 * 운영자 화면에서 바꾸는 사이트 설정 — 메일 발송(SMTP)과 개인정보처리방침 값.
 *
 * 저장 위치: app_meta(이 DB 자체의 설정·상태). 업무 데이터가 아니라 백업 파일에 들어가지 않고, 복원해도 그대로 남습니다.
 *  - mail_settings: 발송 방식·발신 주소·SMTP 서버·계정. SMTP 비밀번호는 SESSION_SECRET 으로 만든 키로 암호화해 둡니다(AES-256-GCM).
 *    비밀번호는 API 응답·로그·활동 기록 어디에도 담지 않습니다. SESSION_SECRET 이 바뀌면 풀 수 없으므로 다시 넣게 안내합니다.
 *  - privacy_policy: 개인정보처리방침의 보호책임자·시행일·보관 기간·처리 위탁·국외 이전.
 *
 * 메일 설정 적용 규칙
 *  - 화면에서 저장한 값이 있으면 그 값을 쓰고, 없으면 서버 환경 변수(MAIL_MODE·SMTP_*·MAIL_FROM*)를 그대로 씁니다.
 *  - 실제 발송(SMTP)은 지금처럼 운영자 비밀번호(ADMIN_PASSWORD)가 있을 때만 켭니다. 인증 없는 콘솔은 저장한 값이 smtp 여도 데모 발송입니다.
 *  - 서버리스 인스턴스가 여럿이어도 같은 값을 쓰도록 /api 요청마다(최대 10초에 한 번) DB 값을 확인해 바뀌었으면 다시 적용합니다.
 *    저장한 인스턴스에는 바로 적용합니다.
 */
import type { Context } from 'hono'
import type { Config, SmtpConfig } from '../config.js'
import type { AppContext, Mailer } from '../context.js'
import { AppError } from '../http.js'
import type { MailMode } from '../../shared/domain.js'
import type { MailSettingsInput, MailSettingsView, MailTestResult, PrivacySettings, PrivacySettingsView } from '../../shared/site-settings.js'
import { PRIVACY_FIELDS } from '../../shared/site-settings.js'
import { getMeta, setMeta } from './app-meta.js'
import { logActivity } from './activity.js'
import { createSmtpMailer, headerText, isSingleAddress } from './mailer.js'
import { decryptSecret, encryptSecret } from './secret-box.js'
import { namedAdminSession } from './accounts.js'

export const MAIL_SETTINGS_KEY = 'mail_settings'
export const PRIVACY_SETTINGS_KEY = 'privacy_policy'
/** 다른 인스턴스가 저장한 값을 확인하는 간격 */
const SYNC_INTERVAL_MS = 10_000

/* ── 저장 형식 ─────────────────────────────────────────── */

interface StoredMail {
  v: 1
  mode: MailMode
  from: string
  from_name: string
  smtp_host: string | null
  smtp_port: number
  smtp_secure: boolean
  smtp_user: string | null
  /** encryptSecret(…, 'smtp-pass') 결과. 원문은 저장하지 않습니다. */
  smtp_pass_enc: string | null
  updated_at: string
  updated_by: string
}

interface StoredPrivacy extends PrivacySettings {
  v: 1
  updated_at: string
  updated_by: string
}

function parseStoredMail(raw: string | null): StoredMail | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<StoredMail>
    if (v?.v !== 1 || (v.mode !== 'demo' && v.mode !== 'smtp') || typeof v.from !== 'string') return null
    return {
      v: 1,
      mode: v.mode,
      from: v.from,
      from_name: typeof v.from_name === 'string' ? v.from_name : 'simfle',
      smtp_host: typeof v.smtp_host === 'string' && v.smtp_host ? v.smtp_host : null,
      smtp_port: Number.isInteger(v.smtp_port) ? (v.smtp_port as number) : 587,
      smtp_secure: v.smtp_secure === true,
      smtp_user: typeof v.smtp_user === 'string' && v.smtp_user ? v.smtp_user : null,
      smtp_pass_enc: typeof v.smtp_pass_enc === 'string' && v.smtp_pass_enc ? v.smtp_pass_enc : null,
      updated_at: typeof v.updated_at === 'string' ? v.updated_at : '',
      updated_by: typeof v.updated_by === 'string' ? v.updated_by : '운영자',
    }
  } catch {
    return null
  }
}

function readStoredMail(ctx: Pick<AppContext, 'db'>): StoredMail | null {
  return parseStoredMail(getMeta(ctx.db, MAIL_SETTINGS_KEY))
}

/** 저장된 비밀번호를 풉니다. 풀 수 없으면(SESSION_SECRET 이 바뀜) null + unreadable */
function openPass(stored: StoredMail, sessionSecret: string): { pass: string | null; unreadable: boolean } {
  if (!stored.smtp_pass_enc) return { pass: null, unreadable: false }
  try {
    return { pass: decryptSecret(stored.smtp_pass_enc, sessionSecret, 'smtp-pass'), unreadable: false }
  } catch {
    return { pass: null, unreadable: true }
  }
}

/** 저장한 값 → 실제로 쓸 메일 설정. SMTP 는 서버 주소가 있고, 계정이 있으면 비밀번호도 풀 수 있고, 운영자 로그인이 켜져 있을 때만 켭니다. */
function effectiveMail(stored: StoredMail, config: Config): { mail: Config['mail']; passUnreadable: boolean } {
  const { pass, unreadable } = openPass(stored, config.sessionSecret)
  const accountBroken = !!stored.smtp_user && (unreadable || !pass)
  const smtp: SmtpConfig | null = stored.smtp_host
    ? { host: stored.smtp_host, port: stored.smtp_port, secure: stored.smtp_secure, user: stored.smtp_user ?? undefined, pass: pass ?? undefined }
    : null
  return {
    mail: {
      mode: stored.mode === 'smtp' && smtp && !accountBroken && config.adminPassword ? 'smtp' : 'demo',
      requestedMode: stored.mode,
      from: stored.from,
      fromName: stored.from_name,
      smtp,
    },
    passUnreadable: unreadable,
  }
}

/* ── 적용(인스턴스 안의 ctx.config.mail · ctx.mailer) ─────────────── */

interface MailerKit {
  /** 이 설정으로 쓸 메일러(데모 또는 SMTP) */
  build(config: Config): Mailer
  /** 테스트 메일에 쓸 SMTP 메일러 */
  smtp(config: Config): Mailer
}

interface SyncState {
  /** 마지막으로 적용한 app_meta 원문(없으면 null) */
  raw: string | null
  checkedAt: number
  /** 화면 값을 처음 적용하기 전의 설정·메일러 — 화면 값을 지우면 이것으로 되돌립니다. */
  baseline: { mail: Config['mail']; mailer: Mailer } | null
  passUnreadable: boolean
}

const kits = new WeakMap<object, MailerKit>()
const states = new WeakMap<object, SyncState>()

/** createContext 가 등록합니다. 테스트는 가짜 SMTP 를 쓰는 kit 으로 바꿀 수 있습니다. */
export function setMailerKit(ctx: AppContext, kit: MailerKit): void {
  kits.set(ctx, kit)
}

function stateOf(ctx: object): SyncState {
  let st = states.get(ctx)
  if (!st) {
    st = { raw: null, checkedAt: 0, baseline: null, passUnreadable: false }
    states.set(ctx, st)
  }
  return st
}

function apply(ctx: AppContext, st: SyncState, raw: string | null): void {
  const stored = parseStoredMail(raw)
  st.raw = raw
  if (!stored) {
    // 화면 값이 없어졌으면 처음 값(환경 변수)으로 되돌립니다. 처음부터 없었으면 아무것도 바꾸지 않습니다.
    if (st.baseline) {
      ctx.config.mail = st.baseline.mail
      ctx.mailer = st.baseline.mailer
      st.baseline = null
    }
    st.passUnreadable = false
    return
  }
  if (!st.baseline) st.baseline = { mail: ctx.config.mail, mailer: ctx.mailer }
  const { mail, passUnreadable } = effectiveMail(stored, ctx.config)
  ctx.config.mail = mail
  st.passUnreadable = passUnreadable
  const kit = kits.get(ctx)
  if (kit) ctx.mailer = kit.build(ctx.config)
}

/**
 * DB 의 메일 설정을 이 인스턴스에 맞춥니다. force 가 아니면 10초에 한 번만 확인합니다.
 * 화면 값이 한 번도 없었던 동안에는 ctx 를 건드리지 않습니다(환경 변수 값을 그대로 씀).
 */
export function syncMailSettings(ctx: AppContext, opts: { force?: boolean } = {}): void {
  const st = stateOf(ctx)
  const now = Date.now()
  if (!opts.force && now - st.checkedAt < SYNC_INTERVAL_MS) return
  st.checkedAt = now
  let raw: string | null
  try {
    raw = getMeta(ctx.db, MAIL_SETTINGS_KEY)
  } catch {
    return // DB 를 잠시 못 읽으면 지금 값을 그대로 씁니다.
  }
  if (raw === st.raw) return
  apply(ctx, st, raw)
}

/** 메일 설정이 어디서 왔는지 */
export function mailSource(ctx: object): 'screen' | 'env' {
  return stateOf(ctx).baseline ? 'screen' : 'env'
}

/** 저장된 SMTP 비밀번호를 풀 수 없는 상태인지 */
export function mailPassUnreadable(ctx: object): boolean {
  return stateOf(ctx).passUnreadable
}

/* ── 화면용 값 ─────────────────────────────────────────── */

/** 계정을 알아볼 수 있게 앞 두 글자와 도메인만 남깁니다. */
export function maskAccount(user: string | null | undefined): string | null {
  if (!user) return null
  const at = user.indexOf('@')
  const local = at > 0 ? user.slice(0, at) : user
  const head = local.slice(0, Math.min(2, Math.max(1, local.length - 1)))
  return `${head}***${at > 0 ? user.slice(at) : ''}`
}

function actorName(c: Context, ctx: AppContext): string {
  const named = namedAdminSession(c, ctx)
  return named ? `운영자 ${named.name}` : '운영자'
}

export function mailSettingsView(ctx: AppContext): MailSettingsView {
  syncMailSettings(ctx, { force: true })
  const stored = readStoredMail(ctx)
  const mail = ctx.config.mail
  const smtp = mail.smtp
  return {
    source: stored ? 'screen' : 'env',
    requested_mode: mail.requestedMode ?? mail.mode,
    mode: ctx.mailer.mode,
    from: mail.from,
    from_name: mail.fromName,
    smtp_host: smtp?.host ?? null,
    smtp_port: smtp?.port ?? 587,
    smtp_secure: smtp?.secure ?? false,
    smtp_auth: !!smtp?.user,
    smtp_user_hint: maskAccount(smtp?.user),
    smtp_pass_set: stored ? !!stored.smtp_pass_enc : !!smtp?.pass,
    smtp_pass_unreadable: stored ? openPass(stored, ctx.config.sessionSecret).unreadable : false,
    admin_auth: !!ctx.config.adminPassword,
    updated_at: stored?.updated_at || null,
    updated_by: stored?.updated_by ?? null,
  }
}

/* ── 저장 ──────────────────────────────────────────────── */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i

function fieldError(fields: Record<string, string>): AppError {
  const first = Object.values(fields)[0]
  const count = Object.keys(fields).length
  return new AppError(422, 'VALIDATION_ERROR', count > 1 ? `입력값 ${count}곳을 확인해 주세요. ${first}` : first, fields)
}

/**
 * 메일 설정 저장. 계정·비밀번호는 넣었을 때만 바꾸고, 비우면 저장된 값을 그대로 씁니다.
 * 처음 저장할 때(환경 변수 값을 쓰던 중)는 계정을 켜려면 계정과 비밀번호를 모두 넣어야 합니다.
 */
export function saveMailSettings(c: Context, ctx: AppContext, input: MailSettingsInput): MailSettingsView {
  const prev = readStoredMail(ctx)
  const fields: Record<string, string> = {}
  const from = input.from.trim()
  const fromName = headerText(input.from_name)
  const host = (input.smtp_host ?? '').trim().toLowerCase()
  const port = input.smtp_port ?? 587
  const auth = input.smtp_auth ?? false
  const user = (input.smtp_user ?? '').trim()
  const pass = input.smtp_pass ?? ''

  if (!from) fields.from = '발신 주소를 넣어 주세요.'
  else if (!isSingleAddress(from) || !EMAIL.test(from)) fields.from = '발신 주소는 hello@simfle.ai 처럼 이메일 주소 1개로 넣어 주세요.'
  if (!fromName) fields.from_name = '발신 이름을 넣어 주세요.'
  if (host && !HOST.test(host)) fields.smtp_host = 'SMTP 서버는 smtp.example.com 처럼 주소만 넣어 주세요(https:// 없이).'
  if (input.mode === 'smtp' && !host) fields.smtp_host = '실제 발송을 쓰려면 SMTP 서버 주소를 넣어 주세요.'
  if (!Number.isInteger(port) || port < 1 || port > 65535) fields.smtp_port = '포트는 1~65535 사이 숫자로 넣어 주세요.'

  let nextUser: string | null = null
  let nextPassEnc: string | null = null
  if (auth) {
    nextUser = user || prev?.smtp_user || null
    if (!nextUser) fields.smtp_user = 'SMTP 계정(보통 메일 주소)을 넣어 주세요.'
    if (pass) {
      nextPassEnc = encryptSecret(pass, ctx.config.sessionSecret, 'smtp-pass')
    } else if (prev?.smtp_pass_enc && !openPass(prev, ctx.config.sessionSecret).unreadable) {
      nextPassEnc = prev.smtp_pass_enc
    } else {
      fields.smtp_pass = prev?.smtp_pass_enc ? '저장된 비밀번호를 읽을 수 없어요. 비밀번호를 다시 넣어 주세요.' : 'SMTP 비밀번호를 넣어 주세요.'
    }
  }
  if (Object.keys(fields).length) throw fieldError(fields)

  const stored: StoredMail = {
    v: 1,
    mode: input.mode,
    from,
    from_name: fromName,
    smtp_host: host || null,
    smtp_port: port,
    smtp_secure: input.smtp_secure ?? port === 465,
    smtp_user: nextUser,
    smtp_pass_enc: nextPassEnc,
    updated_at: ctx.now().toISOString(),
    updated_by: actorName(c, ctx),
  }
  setMeta(ctx.db, MAIL_SETTINGS_KEY, JSON.stringify(stored), ctx.now())
  syncMailSettings(ctx, { force: true })
  const changed: string[] = []
  if (!prev || prev.mode !== stored.mode) changed.push(`발송 방식 ${stored.mode === 'smtp' ? 'SMTP 실제 발송' : '데모 발송'}`)
  if (!prev || prev.from !== stored.from || prev.from_name !== stored.from_name) changed.push('발신 주소')
  if (!prev || prev.smtp_host !== stored.smtp_host || prev.smtp_port !== stored.smtp_port || prev.smtp_secure !== stored.smtp_secure) changed.push('SMTP 서버')
  if (!prev || prev.smtp_user !== stored.smtp_user || !!pass) changed.push('SMTP 계정')
  logActivity(ctx, {
    entityType: 'settings',
    action: 'settings.mail',
    actor: '운영자',
    // 계정·비밀번호 값은 남기지 않습니다.
    message: `메일 발송 설정을 저장했어요${changed.length ? `(${changed.join(', ')})` : ''}.`,
    meta: { mode: stored.mode, by: stored.updated_by },
  })
  return mailSettingsView(ctx)
}

/** 화면에서 저장한 메일 설정을 지우고 서버 환경 변수 값으로 돌아갑니다. */
export function clearMailSettings(c: Context, ctx: AppContext): MailSettingsView {
  if (readStoredMail(ctx)) {
    ctx.db.run('DELETE FROM app_meta WHERE key = ?', [MAIL_SETTINGS_KEY])
    syncMailSettings(ctx, { force: true })
    logActivity(ctx, { entityType: 'settings', action: 'settings.mail_reset', actor: '운영자', message: '메일 발송 설정을 지우고 서버 환경 변수 값으로 되돌렸어요.', meta: { by: actorName(c, ctx) } })
  }
  return mailSettingsView(ctx)
}

/* ── 테스트 메일 ───────────────────────────────────────── */

/**
 * 저장된 SMTP 설정으로 테스트 메일 1통을 보냅니다(발송 방식이 데모여도 SMTP 로 보냄 — 실제 발송을 켜기 전에 확인하는 용도).
 * 운영자 로그인이 켜져 있을 때만 보냅니다. 제목·본문은 고정이라 다른 내용을 실어 보낼 수 없습니다.
 */
export async function sendMailTest(c: Context, ctx: AppContext, to: string): Promise<MailTestResult> {
  syncMailSettings(ctx, { force: true })
  if (!ctx.config.adminPassword) {
    throw new AppError(409, 'AUTH_REQUIRED', '운영자 비밀번호 로그인이 꺼져 있어 테스트 메일을 보내지 않아요. ADMIN_PASSWORD를 설정한 배포에서 다시 시도해 주세요.')
  }
  const smtp = ctx.config.mail.smtp
  if (!smtp) throw new AppError(409, 'SMTP_NOT_SET', 'SMTP 서버 주소가 없어요. 메일 발송 설정에서 SMTP 서버를 넣고 저장한 뒤 보내 주세요.')
  if (mailPassUnreadable(ctx)) throw new AppError(409, 'SMTP_PASS_UNREADABLE', '저장된 SMTP 비밀번호를 읽을 수 없어요. 비밀번호를 다시 넣고 저장해 주세요.')
  const kit = kits.get(ctx)
  const mailer = kit ? kit.smtp(ctx.config) : createSmtpMailer(ctx.config)
  const result = await mailer.send({
    from: ctx.config.mail.from,
    fromName: ctx.config.mail.fromName,
    to,
    subject: 'simfle 메일 발송 테스트',
    text: [
      'simfle 운영자 화면에서 보낸 테스트 메일입니다.',
      '',
      `SMTP 서버: ${smtp.host}:${smtp.port}`,
      `발신 주소: ${ctx.config.mail.from}`,
      '',
      '이 메일을 받았다면 메일 발송 설정이 맞습니다.',
    ].join('\n'),
  })
  const by = actorName(c, ctx)
  logActivity(ctx, {
    entityType: 'settings',
    action: result.ok ? 'settings.mail_test' : 'settings.mail_test_failed',
    actor: '운영자',
    message: result.ok ? `테스트 메일을 ${to}로 보냈어요.` : `테스트 메일을 보내지 못했어요: ${result.error}`,
    meta: { to, by },
  })
  return result.ok
    ? { ok: true, to, message: `${to}로 테스트 메일을 보냈어요. 받은편지함(스팸함 포함)을 확인해 주세요.` }
    : { ok: false, to, message: result.error }
}

/* ── 개인정보처리방침 ──────────────────────────────────── */

const EMPTY_PRIVACY: PrivacySettings = {
  officer_name: null,
  officer_email: null,
  officer_phone: null,
  effective_date: null,
  analyze_retention: null,
  entrust: null,
  overseas: null,
}

function readStoredPrivacy(ctx: Pick<AppContext, 'db'>): StoredPrivacy | null {
  const raw = getMeta(ctx.db, PRIVACY_SETTINGS_KEY)
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<StoredPrivacy>
    if (v?.v !== 1) return null
    const out = { ...EMPTY_PRIVACY } as PrivacySettings
    for (const k of PRIVACY_FIELDS) {
      const val = v[k]
      out[k] = typeof val === 'string' && val.trim() ? val : null
    }
    return { v: 1, ...out, updated_at: typeof v.updated_at === 'string' ? v.updated_at : '', updated_by: typeof v.updated_by === 'string' ? v.updated_by : '운영자' }
  } catch {
    return null
  }
}

/** 공개 화면(/privacy)에 쓰는 값 */
export function publicPrivacy(ctx: Pick<AppContext, 'db'>): PrivacySettings {
  const stored = readStoredPrivacy(ctx)
  if (!stored) return { ...EMPTY_PRIVACY }
  const out = { ...EMPTY_PRIVACY }
  for (const k of PRIVACY_FIELDS) out[k] = stored[k]
  return out
}

export function privacySettingsView(ctx: Pick<AppContext, 'db'>): PrivacySettingsView {
  const stored = readStoredPrivacy(ctx)
  return { ...publicPrivacy(ctx), updated_at: stored?.updated_at || null, updated_by: stored?.updated_by ?? null }
}

export function savePrivacySettings(c: Context, ctx: AppContext, input: PrivacySettings): PrivacySettingsView {
  const clean = { ...EMPTY_PRIVACY }
  for (const k of PRIVACY_FIELDS) {
    const v = input[k]
    clean[k] = typeof v === 'string' && v.trim() ? v.trim() : null
  }
  const stored: StoredPrivacy = { v: 1, ...clean, updated_at: ctx.now().toISOString(), updated_by: actorName(c, ctx) }
  setMeta(ctx.db, PRIVACY_SETTINGS_KEY, JSON.stringify(stored), ctx.now())
  const filled = PRIVACY_FIELDS.filter((k) => clean[k]).length
  logActivity(ctx, {
    entityType: 'settings',
    action: 'settings.privacy',
    actor: '운영자',
    message: `개인정보처리방침 값을 저장했어요(${PRIVACY_FIELDS.length}칸 중 ${filled}칸 채움).`,
    meta: { filled, by: stored.updated_by },
  })
  return privacySettingsView(ctx)
}
