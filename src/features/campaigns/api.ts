/**
 * 캠페인 운영 화면의 데이터 계층 — 조회 훅, 변경 함수, 캐시 갱신 규칙.
 *  - 목록: [campaigns, list, {q}] · 상세: [campaigns, detail, id] · 캠페인별 자동화 작업: [automation-jobs, by-campaign, id]
 *  - 자동화 작업은 qk.jobs 아래에 두어, 자동화 화면·JobList 가 재실행 후 qk.jobs 를 무효화하면 이 화면의 실패 안내도 함께 갱신됩니다.
 */
import { keepPreviousData, useQuery, type QueryClient } from '@tanstack/react-query'
import type { CampaignStatus, ParticipationStage } from '../../../shared/domain'
import type {
  AutomationRunResult,
  CampaignDetail,
  CampaignExpected,
  CampaignListResponse,
  ParticipantsAddResult,
  ParticipationPatchGuard,
} from '../../../shared/campaigns'
import type { AutomationJobItem } from '../../../shared/automation'
import type { AutomationJob, Campaign, EmailDraft, Participation } from '../../../shared/types'
import { api } from '@/lib/api'
import { qk } from '@/lib/queryKeys'

export const campaignKeys = {
  list: (q = '') => [...qk.campaigns, 'list', { q }] as const,
  detail: (id: number) => qk.campaign(id),
  jobs: (id: number) => [...qk.jobs, 'by-campaign', id] as const,
}

/* ── 조회 ──────────────────────────────────────────────── */

export function useCampaignList(q = '', opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: campaignKeys.list(q),
    queryFn: ({ signal }) => api<CampaignListResponse>('/api/admin/campaigns', { query: { q: q || undefined }, signal }),
    placeholderData: keepPreviousData,
    enabled: opts.enabled ?? true,
  })
}

export function useCampaignDetail(id: number | null) {
  return useQuery({
    queryKey: campaignKeys.detail(id ?? 0),
    queryFn: ({ signal }) => api<CampaignDetail>(`/api/admin/campaigns/${id}`, { signal }),
    enabled: id !== null,
  })
}

/**
 * 이 캠페인의 자동화 작업 4종 (실패 안내·대기 작업 실행 버튼용).
 * 응답 항목에는 서버의 "지금 다시 실행하면?" 점검(precheck)이 붙어 있습니다 — 자동화 화면의 JobList 와 같은 키·같은 주소입니다.
 */
export function useCampaignJobs(id: number | null) {
  return useQuery({
    queryKey: campaignKeys.jobs(id ?? 0),
    queryFn: ({ signal }) => api<{ items: Array<AutomationJob & Partial<Pick<AutomationJobItem, 'precheck'>>> }>('/api/admin/automation/jobs', { query: { campaign_id: id }, signal }),
    enabled: id !== null,
  })
}

/* ── 변경 ──────────────────────────────────────────────── */

export interface CampaignPatchBody {
  name?: string
  status?: CampaignStatus
  recruit_deadline?: string | null
  start_date?: string | null
  end_date?: string | null
  guide_content?: string | null
}

export interface ParticipationPatchBody {
  stage?: ParticipationStage
  content_url?: string | null
  note?: string
}

/**
 * 캠페인 수정. expected 에는 화면이 수정을 시작할 때 보고 있던 값을 넣습니다 —
 * 그사이 다른 탭·다른 사람이 같은 칸을 바꿨으면 서버가 409 CAMPAIGN_CHANGED 로 거절합니다(덮어쓰지 않음).
 */
export const patchCampaign = (id: number, body: CampaignPatchBody, expected?: CampaignExpected) =>
  api<Campaign>(`/api/admin/campaigns/${id}`, { method: 'PATCH', body: expected ? { ...body, expected } : body })

export const addParticipants = (campaignId: number, influencerIds: number[]) =>
  api<ParticipantsAddResult>(`/api/admin/campaigns/${campaignId}/participants`, { method: 'POST', body: { influencer_ids: influencerIds } })

/** 참여 수정. 단계를 옮길 때는 expected_stage(화면이 보고 있던 단계)를 함께 보내 오래된 화면이 단계를 되돌리지 않게 합니다. */
export const patchParticipation = (id: number, body: ParticipationPatchBody & ParticipationPatchGuard) =>
  api<Participation>(`/api/admin/participations/${id}`, { method: 'PATCH', body })

export const deleteParticipation = (id: number) => api<{ ok: true }>(`/api/admin/participations/${id}`, { method: 'DELETE' })

export const runPendingJobs = (campaignId: number) =>
  api<AutomationRunResult>(`/api/admin/campaigns/${campaignId}/automation/run`, { method: 'POST' })

/** 제안 메일 초안 1건 (1명 대상). 발송은 메일 화면에서 검토·승인한 뒤에만 됩니다. */
export const createOfferDraft = (campaignId: number, influencerId: number) =>
  api<EmailDraft>('/api/admin/emails', { method: 'POST', body: { template: 'influencer_offer', campaign_id: campaignId, influencer_id: influencerId } })

export const participantsCsvUrl = (campaignId: number) => `/api/admin/campaigns/${campaignId}/participants.csv`

/* ── 캐시 갱신 ─────────────────────────────────────────── */

/**
 * 캠페인·참여 변경 뒤 새로 읽을 화면들. 사이드바 건수·대시보드·활동 기록은 항상 포함합니다.
 * 캠페인 이름·모집 마감일·가이드·상태를 바꿨으면 jobs 도 넣어 주세요 — 자동화 작업의 "지금 다시 실행하면?" 점검(precheck)·실패 안내가 캠페인 값으로 계산됩니다.
 */
export function refreshCampaignData(
  qc: QueryClient,
  scope: { jobs?: boolean; emails?: boolean; influencers?: boolean; requests?: boolean } = {},
) {
  const keys: Array<readonly unknown[]> = [qk.campaigns, qk.navCounts, qk.dashboard, qk.activity]
  if (scope.jobs) keys.push(qk.jobs)
  if (scope.emails) keys.push(qk.emails)
  if (scope.influencers) keys.push(qk.influencers)
  if (scope.requests) keys.push(qk.requests)
  for (const queryKey of keys) void qc.invalidateQueries({ queryKey })
}

/** 서버가 돌려준 참여 정보를 상세 캐시에 바로 반영합니다(카드가 즉시 옮겨 가도록). 집계는 refreshCampaignData 로 다시 읽습니다. */
export function applyParticipation(qc: QueryClient, campaignId: number, updated: Participation) {
  qc.setQueryData<CampaignDetail>(campaignKeys.detail(campaignId), (old) =>
    old ? { ...old, participants: old.participants.map((p) => (p.id === updated.id ? updated : p)) } : old,
  )
}

export function dropParticipationFromCache(qc: QueryClient, campaignId: number, participationId: number) {
  qc.setQueryData<CampaignDetail>(campaignKeys.detail(campaignId), (old) =>
    old ? { ...old, participants: old.participants.filter((p) => p.id !== participationId) } : old,
  )
}
