/** 메일 API — 응답 타입, 쿼리 훅, 변경 후 새로 고칠 범위 */
import { useQuery, type QueryClient } from '@tanstack/react-query'
import type { EmailStatus, MailMode } from '../../../shared/domain'
import type { ActivityEntry, EmailDraft, EmailSendLog } from '../../../shared/types'
import { api } from '@/lib/api'
import { qk } from '@/lib/queryKeys'

/** 목록 탭: 초안 / 보내기 확정 / 실패 / 보냄 / 전체 (이름은 shared/domain 의 EMAIL_STATUS_LABEL) */
export const EMAIL_TABS = ['draft', 'approved', 'failed', 'sent', 'all'] as const
export type EmailTab = (typeof EMAIL_TABS)[number]

export function parseTab(v: string | null): EmailTab | null {
  return v && (EMAIL_TABS as readonly string[]).includes(v) ? (v as EmailTab) : null
}

export interface EmailListParams {
  status?: EmailStatus
  q?: string
  campaign_id?: number
  request_id?: number
  /** 최근 변경 순으로 몇 건까지 불러올지(서버 기본 100, 최대 500) */
  limit?: number
}

/** 목록을 한 번에 불러오는 건수 — '더 보기'를 누르면 이만큼씩 늘립니다. */
export const EMAIL_PAGE_SIZE = 100
export const EMAIL_LIST_MAX = 500

export interface EmailListResponse {
  items: EmailDraft[]
  /** 조건에 맞는 전체 건수(items 는 그중 최근 limit 건) */
  total: number
  limit: number
  counts: Record<EmailStatus, number>
  mail_mode: MailMode
  default_from: { email: string; name: string }
}

export interface EmailDetailResponse {
  draft: EmailDraft
  logs: EmailSendLog[]
  activity?: ActivityEntry[]
}

export const emailKeys = {
  lists: [...qk.emails, 'list'] as const,
  list: (p: EmailListParams) => [...qk.emails, 'list', p] as const,
  detail: (id: number) => qk.email(id),
}

function cleanParams(p: EmailListParams): EmailListParams {
  const out: EmailListParams = {}
  if (p.status) out.status = p.status
  if (p.q?.trim()) out.q = p.q.trim()
  if (p.campaign_id) out.campaign_id = p.campaign_id
  if (p.request_id) out.request_id = p.request_id
  if (p.limit) out.limit = p.limit
  return out
}

export function useEmailList(params: EmailListParams, opts: { enabled?: boolean } = {}) {
  const p = cleanParams(params)
  return useQuery({
    queryKey: emailKeys.list(p),
    queryFn: ({ signal }) => api<EmailListResponse>('/api/admin/emails', { query: { ...p }, signal }),
    enabled: opts.enabled ?? true,
    // 다른 탭·다른 사람이 처리한 결과가 보이도록 이 화면으로 돌아오면 다시 확인합니다.
    refetchOnWindowFocus: true,
    // 같은 탭에서 검색어만 바뀔 때는 이전 결과를 잠깐 유지해 깜빡임을 줄입니다(탭이 바뀌면 새로 불러옴).
    placeholderData: (prev, prevQuery) => {
      const prevParams = prevQuery?.queryKey[2] as EmailListParams | undefined
      return prevParams && prevParams.status === p.status && prevParams.campaign_id === p.campaign_id && prevParams.request_id === p.request_id
        ? prev
        : undefined
    },
  })
}

export function useEmailDetail(id: number | null) {
  return useQuery({
    queryKey: emailKeys.detail(id ?? 0),
    queryFn: ({ signal }) => api<EmailDetailResponse>(`/api/admin/emails/${id}`, { signal }),
    enabled: id !== null,
    // 다른 탭에서 고치거나 승인한 내용이 있으면 이 탭으로 돌아올 때 바로 반영합니다(편집 중인 입력은 덮어쓰지 않음).
    refetchOnWindowFocus: 'always',
    // 발송 중(sending)인 동안에는 결과가 나올 때까지 2초마다 확인합니다.
    refetchInterval: (q) => (q.state.data?.draft.status === 'sending' ? 2000 : false),
  })
}

/** 메일이 바뀌면 메일 목록·상세와 함께 이를 보여 주는 화면(사이드바 배지, 대시보드, 요청·캠페인 상세)도 새로 고칩니다. */
export function refreshAfterEmailChange(qc: QueryClient, opts: { deletedId?: number } = {}): void {
  if (opts.deletedId) {
    qc.removeQueries({ queryKey: emailKeys.detail(opts.deletedId), exact: true })
    void qc.invalidateQueries({ queryKey: emailKeys.lists })
  } else {
    void qc.invalidateQueries({ queryKey: qk.emails })
  }
  for (const key of [qk.navCounts, qk.dashboard, qk.requests, qk.campaigns, qk.activity]) {
    void qc.invalidateQueries({ queryKey: key })
  }
}

/** 상세 캐시에 서버가 돌려준 최신 초안을 바로 넣습니다(다음 승인·발송 요청의 버전 확인에 씁니다). */
export function putDraft(qc: QueryClient, draft: EmailDraft, extra: Partial<EmailDetailResponse> = {}): void {
  qc.setQueryData<EmailDetailResponse>(emailKeys.detail(draft.id), (old) => ({
    logs: old?.logs ?? [],
    activity: old?.activity,
    ...extra,
    draft,
  }))
}
