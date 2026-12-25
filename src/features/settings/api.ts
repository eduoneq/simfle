/** 설정 화면 훅 — 연동 상태 조회, 메일 발송 설정·개인정보처리방침 값 조회·저장 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { SettingsResponse } from '../../../shared/dashboard'
import type { MailSettingsInput, MailSettingsView, MailTestResult, PrivacySettings, PrivacySettingsView } from '../../../shared/site-settings'
import { api } from '@/lib/api'
import { qk } from '@/lib/queryKeys'

const MAIL_KEY = ['settings', 'mail'] as const
const PRIVACY_KEY = ['settings', 'privacy'] as const
const PUBLIC_PRIVACY_KEY = ['public-privacy'] as const

export function useSettings() {
  return useQuery({
    queryKey: qk.settings,
    queryFn: ({ signal }) => api<SettingsResponse>('/api/admin/settings', { signal }),
    // 행 수·발송 완료 수·자동화 상태 수는 다른 화면에서 처리하면 바로 바뀝니다.
    // 다른 화면의 변경이 이 키를 무효화하지 않으므로, 화면을 열 때마다 새로 읽습니다(캐시는 먼저 보여 주기만).
    staleTime: 0,
    refetchOnMount: 'always',
  })
}

/** PUBLIC_BASE_URL 이 이 컴퓨터에서만 열리는 주소인지 (메일 속 진행 현황 링크를 받는 사람이 열 수 없음) */
export function isLocalUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '')
    return host === 'localhost' || host.endsWith('.localhost') || host === '0.0.0.0' || host === '::1' || /^127\./.test(host)
  } catch {
    return false
  }
}

/* ── 메일 발송 설정 ─────────────────────────────────────── */

export function useMailSettings(enabled = true) {
  return useQuery({ queryKey: MAIL_KEY, queryFn: ({ signal }) => api<MailSettingsView>('/api/admin/settings/mail', { signal }), enabled, staleTime: 0 })
}

/** 메일 설정이 바뀌면 연동 상태·대시보드·메일 화면의 발송 방식 표시도 다시 읽습니다. */
function useInvalidateMail() {
  const qc = useQueryClient()
  return (view: MailSettingsView) => {
    qc.setQueryData(MAIL_KEY, view)
    void qc.invalidateQueries({ queryKey: qk.settings })
    void qc.invalidateQueries({ queryKey: qk.dashboard })
    void qc.invalidateQueries({ queryKey: qk.emails })
    void qc.invalidateQueries({ queryKey: ['meta'] })
    void qc.invalidateQueries({ queryKey: qk.activity })
  }
}

export function useSaveMailSettings() {
  const done = useInvalidateMail()
  return useMutation({
    mutationFn: (body: MailSettingsInput) => api<MailSettingsView>('/api/admin/settings/mail', { method: 'PUT', body }),
    onSuccess: done,
  })
}

export function useClearMailSettings() {
  const done = useInvalidateMail()
  return useMutation({
    mutationFn: () => api<MailSettingsView>('/api/admin/settings/mail', { method: 'DELETE' }),
    onSuccess: done,
  })
}

export function useSendMailTest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (to: string) => api<MailTestResult>('/api/admin/settings/mail/test', { method: 'POST', body: { to } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: qk.activity }),
  })
}

/* ── 개인정보처리방침 값 ─────────────────────────────────── */

export function usePrivacySettings() {
  return useQuery({ queryKey: PRIVACY_KEY, queryFn: ({ signal }) => api<PrivacySettingsView>('/api/admin/settings/privacy', { signal }), staleTime: 0 })
}

export function useSavePrivacySettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: PrivacySettings) => api<PrivacySettingsView>('/api/admin/settings/privacy', { method: 'PUT', body }),
    onSuccess: (view) => {
      qc.setQueryData(PRIVACY_KEY, view)
      void qc.invalidateQueries({ queryKey: PUBLIC_PRIVACY_KEY })
      void qc.invalidateQueries({ queryKey: qk.activity })
    },
  })
}

/** 공개 화면(/privacy)용 — 로그인 없이 읽습니다. */
export function usePublicPrivacy() {
  return useQuery({ queryKey: PUBLIC_PRIVACY_KEY, queryFn: ({ signal }) => api<PrivacySettings>('/api/public/privacy', { signal }), staleTime: 60_000 })
}
