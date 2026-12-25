/**
 * 운영자 화면에서 바꾸는 사이트 설정 — 메일 발송(SMTP)과 개인정보처리방침 값.
 * 서버(server/services/site-settings.ts)와 화면(src/features/settings)이 같이 씁니다.
 */
import type { MailMode } from './domain.js'

/** 메일 설정이 어디서 왔는지 — 'screen'(설정 화면에서 저장) · 'env'(서버 환경 변수) */
export type MailSettingsSource = 'screen' | 'env'

/** GET /api/admin/settings/mail — 설정 화면의 입력 칸 값. SMTP 비밀번호는 담지 않습니다(저장됐는지만). */
export interface MailSettingsView {
  source: MailSettingsSource
  /** 고른 발송 방식(저장한 값) */
  requested_mode: MailMode
  /** 지금 실제로 쓰는 발송 방식 — 빠진 값이 있거나 운영자 로그인이 꺼져 있으면 demo */
  mode: MailMode
  from: string
  from_name: string
  smtp_host: string | null
  smtp_port: number
  smtp_secure: boolean
  /** SMTP 서버에 계정으로 로그인하는지 */
  smtp_auth: boolean
  /** 저장된 계정을 알아볼 수 있게 일부만 가린 값(예: op***@studio.co.kr). 계정이 없으면 null */
  smtp_user_hint: string | null
  /** SMTP 비밀번호가 저장돼 있는지 — 값은 어디에도 담지 않습니다. */
  smtp_pass_set: boolean
  /** 저장된 비밀번호를 풀 수 없음(SESSION_SECRET 이 바뀜) — 다시 넣어야 합니다. */
  smtp_pass_unreadable: boolean
  /** 운영자 비밀번호 로그인이 켜져 있는지. 꺼져 있으면 SMTP 로 실제 발송하지 않습니다. */
  admin_auth: boolean
  updated_at: string | null
  updated_by: string | null
}

/** PUT /api/admin/settings/mail — 비밀번호·계정은 바꿀 때만 보냅니다(빈 값이면 저장된 값을 그대로 씀). */
export interface MailSettingsInput {
  mode: MailMode
  from: string
  from_name: string
  smtp_host?: string | null
  smtp_port?: number
  smtp_secure?: boolean
  smtp_auth?: boolean
  smtp_user?: string
  smtp_pass?: string
}

/** POST /api/admin/settings/mail/test 의 결과 */
export interface MailTestResult {
  ok: boolean
  to: string
  message: string
}

/** 개인정보처리방침에서 발주처(개인정보처리자)가 정하는 값. 비어 있으면(null) 화면에 '확정 시 교체 예정'으로 보입니다. */
export interface PrivacySettings {
  officer_name: string | null
  officer_email: string | null
  officer_phone: string | null
  /** 시행일 YYYY-MM-DD */
  effective_date: string | null
  /** 무료 분석 기록(IP 해시값 등)의 보관 기간 */
  analyze_retention: string | null
  /** 처리 위탁 — 위탁받는 업체와 맡기는 일 */
  entrust: string | null
  /** 국외 이전 — 받는 곳·국가·항목·시기와 방법·보유 기간 */
  overseas: string | null
}

export const PRIVACY_FIELDS = ['officer_name', 'officer_email', 'officer_phone', 'effective_date', 'analyze_retention', 'entrust', 'overseas'] as const
export type PrivacyField = (typeof PRIVACY_FIELDS)[number]

export const PRIVACY_FIELD_LABEL: Record<PrivacyField, string> = {
  officer_name: '보호책임자 성명',
  officer_email: '보호책임자 이메일',
  officer_phone: '보호책임자 전화',
  effective_date: '시행일',
  analyze_retention: '무료 분석 기록 보관 기간',
  entrust: '처리 위탁',
  overseas: '국외 이전',
}

/** GET /api/admin/settings/privacy */
export interface PrivacySettingsView extends PrivacySettings {
  updated_at: string | null
  updated_by: string | null
}

/** 비어 있는 칸 수 — 설정 화면 배지에 씁니다. */
export function privacyMissing(p: PrivacySettings): PrivacyField[] {
  return PRIVACY_FIELDS.filter((k) => !p[k])
}
