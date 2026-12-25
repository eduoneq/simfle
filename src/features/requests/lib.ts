/**
 * 요청 검토 화면 공통 — 응답 타입, 인당 예산 기준, 조회·처리 훅.
 * 광고주 요청 폼(/apply)도 인당 예산 계산을 같이 씁니다.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { RequestStatus } from '../../../shared/domain'
import type { ActivityEntry, AutomationJob, CampaignRequest, EmailDraft, Paginated, RequestCounts } from '../../../shared/types'
import { api } from '@/lib/api'
import { formatKRWCompact } from '@/lib/format'
import { qk } from '@/lib/queryKeys'

/* ── 응답 타입 (server/routes/requests.ts) ─────────────── */

export type RequestTab = RequestStatus | 'all'
export const REQUEST_TABS: RequestTab[] = ['reviewing', 'approved', 'rejected', 'all']

export type RequestListResponse = Paginated<CampaignRequest> & { counts: RequestCounts }

export interface RequestDetailResponse {
  request: CampaignRequest
  activity: ActivityEntry[]
  email_drafts: EmailDraft[]
}

export interface ApproveResponse {
  request: CampaignRequest
  campaign_id: number
  email_draft_id: number | null
}

export interface RejectResponse {
  request: CampaignRequest
  email_draft_id: number | null
}

/* ── 인당 예산 = 월 예산 ÷ 최소 인플루언서 수 ─────────── */

/** 참고용 운영 기준: 인당 5만 원 미만은 섭외가 어려운 수준, 10만 원 미만은 주의. */
export const PER_HEAD_LOW = 50_000
export const PER_HEAD_CAUTION = 100_000

export type PerHeadLevel = 'low' | 'caution' | 'ok'

export function perHeadBudget(monthlyBudget: number | null | undefined, minInfluencers: number | null | undefined): number | null {
  if (!monthlyBudget || !minInfluencers || minInfluencers <= 0 || monthlyBudget <= 0) return null
  return Math.floor(monthlyBudget / minInfluencers)
}

export function perHeadLevel(perHead: number | null): PerHeadLevel {
  if (perHead === null) return 'ok'
  if (perHead < PER_HEAD_LOW) return 'low'
  if (perHead < PER_HEAD_CAUTION) return 'caution'
  return 'ok'
}

export const PER_HEAD_HELP = `인당 예산 = 월 예산 ÷ 최소 인플루언서 수. 참고 기준: ${formatKRWCompact(PER_HEAD_LOW)} 미만은 '낮음', ${formatKRWCompact(PER_HEAD_CAUTION)} 미만은 '주의'로 표시해요.`

/* ── 시간 ─────────────────────────────────────────────── */

/** 경과 시간(ms) → "2일 3시간" / "5시간" / "12분" */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '-'
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 60) return `${Math.max(minutes, 1)}분`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}시간`
  const days = Math.floor(hours / 24)
  const rest = hours % 24
  return rest ? `${days}일 ${rest}시간` : `${days}일`
}

const seoulDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' })

export function isSameSeoulDay(iso: string, now: Date = new Date()): boolean {
  const d = new Date(iso)
  return !Number.isNaN(d.getTime()) && seoulDay.format(d) === seoulDay.format(now)
}

/* ── 조회 훅 ──────────────────────────────────────────── */

export interface RequestListParams {
  status: RequestTab
  q?: string
  page: number
  page_size: number
}

export function useRequestList(params: RequestListParams, enabled = true) {
  return useQuery({
    queryKey: [...qk.requests, 'list', params],
    queryFn: ({ signal }) => api<RequestListResponse>('/api/admin/requests', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  })
}

/** KPI 용 — 검토중 요청을 먼저 들어온 순으로(최대 100건) 받아 대기 시간을 계산합니다. */
export function useReviewingSnapshot() {
  return useQuery({
    queryKey: [...qk.requests, 'kpi'],
    queryFn: ({ signal }) => api<RequestListResponse>('/api/admin/requests', { query: { status: 'reviewing', page: 1, page_size: 100 }, signal }),
    refetchInterval: 60_000,
  })
}

/** rawId 는 주소의 :id 그대로 — 형식이 틀리면 서버의 안내 문장(400)을 그대로 보여 줍니다. */
export function useRequestDetail(rawId: string | null) {
  const num = rawId !== null && /^\d+$/.test(rawId) ? Number(rawId) : null
  return useQuery({
    queryKey: num !== null ? qk.request(num) : [...qk.requests, 'detail', rawId ?? ''],
    queryFn: ({ signal }) => api<RequestDetailResponse>(`/api/admin/requests/${encodeURIComponent(rawId ?? '')}`, { signal }),
    enabled: rawId !== null,
  })
}

export function useCampaignJobs(campaignId: number | null) {
  return useQuery({
    queryKey: [...qk.jobs, 'by-campaign', campaignId ?? 0],
    queryFn: ({ signal }) => api<{ items: AutomationJob[] }>('/api/admin/automation/jobs', { query: { campaign_id: campaignId }, signal }),
    enabled: campaignId !== null,
  })
}

/* ── 처리(승인·거절) 훅 ───────────────────────────────── */

/** 요청 처리 후 영향을 받는 화면 캐시를 모두 새로 고칩니다. */
export function useInvalidateAfterReview() {
  const qc = useQueryClient()
  return () =>
    Promise.all(
      [qk.requests, qk.campaigns, qk.jobs, qk.emails, qk.activity, qk.navCounts, qk.dashboard].map((queryKey) =>
        qc.invalidateQueries({ queryKey }),
      ),
    )
}

export function useApproveRequest() {
  const invalidate = useInvalidateAfterReview()
  return useMutation({
    mutationFn: (v: { id: number; note?: string }) =>
      api<ApproveResponse>(`/api/admin/requests/${v.id}/approve`, { method: 'POST', body: v.note ? { note: v.note } : {} }),
    onSettled: () => invalidate(),
  })
}

export function useRejectRequest() {
  const invalidate = useInvalidateAfterReview()
  return useMutation({
    mutationFn: (v: { id: number; reason: string }) =>
      api<RejectResponse>(`/api/admin/requests/${v.id}/reject`, { method: 'POST', body: { reason: v.reason } }),
    onSettled: () => invalidate(),
  })
}
