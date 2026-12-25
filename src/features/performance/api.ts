/** 성과 CSV API 훅 — 목록·상세·캠페인 선택지·업로드·연결·삭제 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type {
  PerformanceUploadDetail,
  PerformanceUploadList,
  PerformanceUploadResult,
} from '../../../shared/performance'
import type { Campaign, PerformanceUpload } from '../../../shared/types'
import { api, ApiError } from '@/lib/api'
import { qk } from '@/lib/queryKeys'

const BASE = '/api/admin/performance'
export const TEMPLATE_URL = `${BASE}/template.csv`

export const perfKeys = {
  list: (campaignId?: number) => [...qk.performance, 'list', campaignId ?? 'all'] as const,
  detail: (id: number) => qk.upload(id),
  /** 캠페인 연결 선택지 — 캠페인 접두 키 아래라 캠페인이 바뀌면 같이 새로 고칩니다. */
  campaignOptions: [...qk.campaigns, 'performance-options'] as const,
}

/** 404(이미 지워짐)·409(다른 곳에서 바뀜) — 화면이 낡았다는 뜻이라 최신 상태를 다시 불러옵니다. */
export function isStaleError(err: unknown): err is ApiError {
  return err instanceof ApiError && (err.status === 404 || err.status === 409)
}

export function usePerformanceUploads(campaignId?: number, opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: perfKeys.list(campaignId),
    queryFn: ({ signal }) => api<PerformanceUploadList>(`${BASE}/uploads`, { query: { campaign_id: campaignId }, signal }),
    enabled: opts.enabled,
  })
}

export function usePerformanceUpload(id: number) {
  return useQuery({
    queryKey: perfKeys.detail(id),
    queryFn: ({ signal }) => api<PerformanceUploadDetail>(`${BASE}/uploads/${id}`, { signal }),
    enabled: Number.isInteger(id) && id > 0,
  })
}

export function useCampaignOptions() {
  return useQuery({
    queryKey: perfKeys.campaignOptions,
    queryFn: ({ signal }) => api<{ items: Campaign[] }>('/api/admin/campaigns', { signal }),
    staleTime: 60_000,
    select: (d) => d.items,
  })
}

/** 업로드·연결·삭제 뒤 새로 고칠 것 — 성과 목록, 활동 기록, 사이드바·대시보드, 캠페인(상세의 성과 탭·활동 타임라인) */
function invalidateAfterChange(qc: QueryClient, opts: { skipDetailOf?: number } = {}) {
  const skip = opts.skipDetailOf === undefined ? null : perfKeys.detail(opts.skipDetailOf)
  return Promise.all([
    // 지운 상세는 낡은 것으로만 표시 — 뒤로 가기로 돌아오면 다시 불러와 "찾을 수 없습니다"를 보여 줍니다.
    skip ? qc.invalidateQueries({ queryKey: skip, refetchType: 'none' }) : null,
    qc.invalidateQueries({
      queryKey: qk.performance,
      // 지운 업로드의 상세는 다시 부르지 않습니다(404). 화면은 목록으로 이동합니다.
      predicate: skip ? (q) => !(q.queryKey[1] === skip[1] && q.queryKey[2] === skip[2]) : undefined,
    }),
    qc.invalidateQueries({ queryKey: qk.activity }),
    qc.invalidateQueries({ queryKey: qk.navCounts }),
    qc.invalidateQueries({ queryKey: qk.dashboard }),
    qc.invalidateQueries({ queryKey: qk.campaigns }),
  ])
}

export function useUploadCsv() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ file, campaignId }: { file: File; campaignId: number | null }) => {
      const fd = new FormData()
      fd.append('file', file, file.name)
      if (campaignId) fd.append('campaign_id', String(campaignId))
      return api<PerformanceUploadResult>(`${BASE}/uploads`, { method: 'POST', body: fd })
    },
    onSuccess: () => invalidateAfterChange(qc),
  })
}

/**
 * 캠페인 연결·해제. expected 는 화면이 보고 있는 연결(null = 연결 없음)로, 그사이 다른 탭에서 바뀌었으면
 * 서버가 409 로 거절합니다(덮어쓰지 않음). 409·404 면 상세를 다시 불러와 화면을 최신 상태로 맞춥니다.
 */
export function useLinkUpload(id: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ campaignId, expected }: { campaignId: number | null; expected: number | null }) =>
      api<{ upload: PerformanceUpload }>(`${BASE}/uploads/${id}`, {
        method: 'PATCH',
        body: { campaign_id: campaignId, expected_campaign_id: expected },
      }),
    onSuccess: (res) => {
      // 새 연결을 바로 보여 줍니다(다시 불러오는 동안 선택 상자가 이전 값으로 돌아가 보이지 않게).
      qc.setQueryData<PerformanceUploadDetail>(perfKeys.detail(id), (old) => (old ? { ...old, upload: res.upload } : old))
      return invalidateAfterChange(qc)
    },
    onError: (err) => {
      if (isStaleError(err)) return invalidateAfterChange(qc)
    },
  })
}

export function useDeleteUpload() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api<{ ok: true }>(`${BASE}/uploads/${id}`, { method: 'DELETE' }),
    onSuccess: (_d, id) => invalidateAfterChange(qc, { skipDetailOf: id }),
    // 404 = 다른 탭에서 이미 지움 — 목록을 새로 고칩니다(화면은 목록으로 이동).
    onError: (err, id) => {
      if (err instanceof ApiError && err.status === 404) return invalidateAfterChange(qc, { skipDetailOf: id })
    },
  })
}
