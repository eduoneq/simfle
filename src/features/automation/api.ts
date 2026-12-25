/**
 * 자동화 화면의 데이터 계층 — 조회 훅, 실행·재실행, 실패 연습(데모), 캐시 갱신 규칙.
 *  - 목록: [automation-jobs, list, {status,type,campaign_id,limit}] · 상세: [automation-jobs, detail, id]
 *  - 캠페인별 작업: [automation-jobs, by-campaign, id] (요청 서랍·캠페인 상세와 같은 키·같은 주소)
 *  - 실행·재실행 결과는 받은 즉시 목록·상세 캐시에 반영하고, qk.jobs · qk.campaigns · qk.activity · qk.navCounts · qk.dashboard 를 새로 고칩니다.
 *  - 같은 작업은 한 번만 실행합니다: 더블클릭은 화면에서 막고, 다른 탭·오래된 화면은 expected_attempts 로 서버가 409 로 거절합니다.
 */
import { useCallback } from 'react'
import { keepPreviousData, useMutation, useMutationState, useQuery, useQueryClient, type MutateOptions, type QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import type {
  AutomationJobDetailResponse,
  AutomationJobItem,
  AutomationListResponse,
  AutomationPatchResponse,
  AutomationRunRequest,
  AutomationRunResponse,
} from '../../../shared/automation'
import { JOB_TYPE_LABEL, type JobStatus, type JobType } from '../../../shared/domain'
import type { AutomationJob, Campaign } from '../../../shared/types'
import { ApiError, api, errorMessage } from '@/lib/api'
import { qk } from '@/lib/queryKeys'

export interface JobFilter {
  status?: JobStatus
  type?: JobType
  campaign_id?: number
  /** 앞에서부터 이만큼만 받습니다 ('더 보기' 단위) — 서버가 화면과 같은 순서로 잘라 줍니다. */
  limit?: number
}

export const automationKeys = {
  list: (f: JobFilter) =>
    [...qk.jobs, 'list', { status: f.status ?? null, type: f.type ?? null, campaign_id: f.campaign_id ?? null, limit: f.limit ?? null }] as const,
  byCampaign: (id: number) => [...qk.jobs, 'by-campaign', id] as const,
  detail: (id: number) => qk.job(id),
  campaignOptions: [...qk.campaigns, 'list', { q: '' }] as const,
}

/** 실행 중인 작업이 있으면 짧게 다시 불러와 결과를 바로 보여 줍니다. */
const POLL_WHEN_RUNNING = 2500

function hasRunning(items: AutomationJob[] | undefined): boolean {
  return !!items?.some((j) => j.status === 'running')
}

export function useJobList(filter: JobFilter) {
  return useQuery({
    queryKey: automationKeys.list(filter),
    queryFn: ({ signal }) => api<AutomationListResponse>('/api/admin/automation/jobs', { query: { ...filter }, signal }),
    placeholderData: keepPreviousData,
    // "지금 다시 실행하면?" 점검은 캠페인 정보에 따라 바뀌므로, 화면에 들어올 때마다 새로 읽습니다.
    refetchOnMount: 'always',
    // 다른 탭에서 캠페인 정보를 고치고 돌아오면 점검 결과·상태를 다시 읽습니다.
    refetchOnWindowFocus: true,
    refetchInterval: (q) => (hasRunning(q.state.data?.items) ? POLL_WHEN_RUNNING : false),
  })
}

/** 캠페인 1곳의 작업 4종 (작업 순서대로) */
export function useCampaignJobList(campaignId: number) {
  return useQuery({
    queryKey: automationKeys.byCampaign(campaignId),
    queryFn: ({ signal }) => api<AutomationListResponse>('/api/admin/automation/jobs', { query: { campaign_id: campaignId }, signal }),
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    refetchInterval: (q) => (hasRunning(q.state.data?.items) ? POLL_WHEN_RUNNING : false),
  })
}

export function useJobDetail(id: number | null) {
  return useQuery({
    queryKey: automationKeys.detail(id ?? 0),
    queryFn: ({ signal }) => api<AutomationJobDetailResponse>(`/api/admin/automation/jobs/${id}`, { signal }),
    enabled: id !== null,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    refetchInterval: (q) => (q.state.data?.job.status === 'running' ? POLL_WHEN_RUNNING : false),
  })
}

/** 캠페인 필터용 목록 (캠페인 화면과 같은 캐시) */
export function useCampaignOptions() {
  return useQuery({
    queryKey: automationKeys.campaignOptions,
    queryFn: ({ signal }) => api<{ items: Campaign[] }>('/api/admin/campaigns', { signal }),
    staleTime: 30_000,
  })
}

/* ── 캐시 갱신 ─────────────────────────────────────────── */

export function useInvalidateAutomation() {
  const qc = useQueryClient()
  return () =>
    Promise.all([qk.jobs, qk.campaigns, qk.activity, qk.navCounts, qk.dashboard].map((queryKey) => qc.invalidateQueries({ queryKey })))
}

/* ── 실행·재실행 ───────────────────────────────────────── */

const RUN_KEY = ['automation-run'] as const

export type RunAction = 'retry' | 'run'

export interface RunVars {
  /** attempts 는 화면이 보고 있던 시도 횟수 — expected_attempts 로 보내 중복 실행을 막습니다. */
  job: Pick<AutomationJob, 'id' | 'type' | 'status' | 'campaign_name' | 'attempts'>
  action: RunAction
}

/** 실패 작업은 재실행, 대기 작업은 실행 */
export function actionFor(status: JobStatus): RunAction | null {
  return status === 'failed' ? 'retry' : status === 'pending' ? 'run' : null
}

/** 상태가 바뀌어 서버가 실행을 거절한 경우(409) — 오류가 아니라 "이미 처리됨"으로 안내합니다. */
const CONFLICT_CODES = new Set(['JOB_CHANGED', 'JOB_RUNNING', 'JOB_SUCCEEDED', 'JOB_NOT_FAILED', 'JOB_NOT_PENDING'])

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * 지금 요청을 보내고 있는 작업 id — 화면 전체(표·카드·서랍·캠페인 탭)가 함께 씁니다.
 * 버튼이 비활성으로 바뀌기 전에 들어온 두 번째 클릭(더블클릭)을 동기적으로 걸러, 요청을 한 번만 보냅니다.
 */
const inFlight = new Set<number>()

/** 실행 결과를 받은 즉시 목록·상세 캐시에 반영합니다 — 새로 읽기 전에도 상태·시도 횟수·버튼이 결과와 맞게 보입니다. */
function applyRunResult(qc: QueryClient, res: AutomationRunResponse) {
  const replace = (old: AutomationListResponse | undefined) =>
    old && old.items.some((j) => j.id === res.job.id) ? { ...old, items: old.items.map((j) => (j.id === res.job.id ? { ...j, ...res.job } : j)) } : old
  qc.setQueriesData<AutomationListResponse>({ queryKey: [...qk.jobs, 'list'] }, replace)
  qc.setQueriesData<AutomationListResponse>({ queryKey: [...qk.jobs, 'by-campaign'] }, replace)
  qc.setQueryData<AutomationJobDetailResponse>(automationKeys.detail(res.job.id), (old) => (old ? { ...old, job: res.job, runs: res.runs } : old))
}

/**
 * 작업 1건 실행·재실행. 결과(성공/다시 실패)를 알림으로 보여 주고 관련 화면을 새로 고칩니다.
 * 버튼의 진행 표시가 깜박이지 않도록 최소 0.45초는 실행 중으로 보여 줍니다.
 * 같은 작업을 이미 보내고 있으면 mutate 는 아무것도 하지 않습니다(더블클릭 방지).
 */
export function useJobRunner(opts: { onDone?: (job: AutomationJobItem, vars: RunVars) => void } = {}) {
  const qc = useQueryClient()
  const invalidate = useInvalidateAutomation()
  const { onDone } = opts
  const mutation = useMutation({
    mutationKey: RUN_KEY,
    mutationFn: async (vars: RunVars) => {
      try {
        const body: AutomationRunRequest = { expected_attempts: vars.job.attempts }
        const [res] = await Promise.all([
          api<AutomationRunResponse>(`/api/admin/automation/jobs/${vars.job.id}/${vars.action}`, { method: 'POST', body }),
          wait(450),
        ])
        return res
      } finally {
        inFlight.delete(vars.job.id)
      }
    },
    onSuccess: (res, vars) => {
      applyRunResult(qc, res)
      const { job } = res
      const verb = vars.action === 'retry' ? '재실행' : '실행'
      const where = `${job.company_name ? `${job.company_name} · ` : ''}${JOB_TYPE_LABEL[job.type]} (${job.attempts}회차)`
      if (job.status === 'succeeded') {
        toast.success(`${verb} 성공 — 상태가 '성공'으로 바뀌었어요`, {
          description: `${where}${job.output_url ? ` · 결과물 ${job.output_url} (데모 주소)` : ''}`,
        })
      } else if (job.status === 'failed') {
        toast.error(vars.action === 'retry' ? '재실행했지만 다시 실패했어요' : '실행했지만 실패했어요', {
          description: `${where}: ${job.last_error ?? '사유가 기록되지 않았어요.'}`,
          duration: 9000,
        })
      } else {
        toast.info(`${verb}을 시작했어요. 결과가 나오면 상태가 바뀌어요.`, { description: where })
      }
      onDone?.(job, vars)
    },
    onError: (err, vars) => {
      const verb = vars.action === 'retry' ? '재실행' : '실행'
      if (err instanceof ApiError && err.status === 409 && CONFLICT_CODES.has(err.code)) {
        // 다른 탭·더블클릭으로 이미 실행된 경우 — 이번 요청은 실행하지 않았고, 최신 상태를 다시 불러옵니다.
        toast.warning(`${JOB_TYPE_LABEL[vars.job.type]} 작업은 이미 상태가 바뀌어 ${verb}하지 않았어요`, {
          description: errorMessage(err),
          duration: 9000,
        })
        return
      }
      toast.error(`${JOB_TYPE_LABEL[vars.job.type]} 작업을 ${verb}하지 못했어요`, {
        description: errorMessage(err),
      })
    },
    // 새로 읽기를 기다리지 않습니다 — 결과는 이미 캐시에 반영했고, 버튼은 결과를 받은 즉시 다시 쓸 수 있습니다.
    onSettled: () => {
      void invalidate()
    },
  })
  const { mutate: rawMutate } = mutation
  const mutate = useCallback(
    (vars: RunVars, callOpts?: MutateOptions<AutomationRunResponse, Error, RunVars>) => {
      if (inFlight.has(vars.job.id)) return
      inFlight.add(vars.job.id)
      rawMutate(vars, callOpts)
    },
    [rawMutate],
  )
  return { ...mutation, mutate }
}

/** 지금 실행·재실행 요청이 진행 중인 작업 id (어느 화면에서 눌렀든) */
export function useRunningJobIds(): Set<number> {
  const ids = useMutationState({
    filters: { mutationKey: RUN_KEY, status: 'pending' },
    select: (m) => (m.state.variables as RunVars | undefined)?.job.id ?? 0,
  })
  return new Set(ids.filter(Boolean))
}

/* ── 실패 연습(데모) ─────────────────────────────────── */

export function useSimulateFailure() {
  const invalidate = useInvalidateAutomation()
  return useMutation({
    mutationFn: (v: { id: number; value: boolean }) =>
      api<AutomationPatchResponse>(`/api/admin/automation/jobs/${v.id}`, { method: 'PATCH', body: { simulate_failure: v.value } }),
    onSuccess: (res, v) => {
      if (v.value) {
        toast.success('실패 연습(데모)을 켰어요', {
          description: `${JOB_TYPE_LABEL[res.job.type]} 작업의 다음 실행 1회는 일부러 실패해요. 실제 외부 서비스에는 영향이 없어요.`,
        })
      } else {
        toast.success('실패 연습(데모)을 껐어요', { description: '다음 실행은 평소대로 조건을 확인해 진행해요.' })
      }
    },
    onError: (err) => toast.error(errorMessage(err)),
    onSettled: () => invalidate(),
  })
}

/* ── 결과물 주소 복사 ──────────────────────────────────── */

export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success('주소를 복사했어요', { description: `${text} — 데모 주소라 실제 파일은 열리지 않아요.` })
  } catch {
    toast.error('복사하지 못했어요. 주소를 직접 골라 복사해 주세요.')
  }
}
