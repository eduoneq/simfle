/**
 * 053-F04 자동화 실패 추적·재실행 — 화면 전용 응답 모양.
 * 공용 DTO(AutomationJob·AutomationRun, shared/types.ts)에 목록·상세 화면이 쓰는 정보만 덧붙입니다.
 */
import type { CampaignStatus, JobStatus } from './domain.js'
import type { AutomationJob, AutomationRun } from './types.js'

/** 작업 실행에 필요한 정보(어디를 고쳐야 하는지) — server/services/automation-adapters.ts 와 같은 값 */
export type JobRequirementField = 'name' | 'recruit_deadline' | 'guide_content' | 'folder'

/**
 * "지금 다시 실행하면?" 점검 — 현재 캠페인 정보로 작업 조건을 미리 검사한 결과입니다.
 * 대기·실패 작업에만 붙고(성공·실행중은 null), 데모 장애 주입은 따로(simulate_failure) 표시합니다.
 */
export interface JobPrecheck {
  ok: boolean
  /** 조건을 못 채운 항목 (ok 이면 null) */
  field: JobRequirementField | null
  /** 조건을 못 채운 이유 — 실행하면 남을 실패 사유와 같은 문장 (ok 이면 null) */
  message: string | null
}

/** 목록·상세에서 쓰는 작업 — 캠페인 코드·광고주 이름·점검 결과를 덧붙입니다. */
export interface AutomationJobItem extends AutomationJob {
  campaign_code: string
  company_name: string
  precheck: JobPrecheck | null
}

/** 필터(작업 종류·캠페인)를 적용한 범위의 요약 — 상태 탭 건수와 KPI 카드에 씁니다. */
export interface AutomationSummary {
  counts: Record<JobStatus, number>
  total: number
  /** 시도 횟수 합계 (첫 실행 + 재실행) */
  attempts: number
  /** 최근 24시간 동안 실패로 끝난 실행 수 */
  failed_runs_24h: number
  /** 한 번 이상 실패한 뒤 재실행으로 성공한 작업 수 */
  recovered: number
  /** 실패한 작업이 있는 캠페인 수 */
  failed_campaigns: number
  /** 마지막으로 실패한 실행의 종료 시각 */
  last_failure_at: string | null
}

/**
 * GET /api/admin/automation/jobs?status&type&campaign_id&limit
 * 순서: 최근 캠페인부터, 캠페인 안에서는 작업 순서(폴더 → 신청서 → 가이드 → 시트). limit 을 주면 그 순서로 앞에서부터 잘라 줍니다.
 */
export interface AutomationListResponse {
  /** limit 을 주면 앞에서부터 그만큼만 (없으면 전부) */
  items: AutomationJobItem[]
  /** 상태·작업 종류·캠페인 필터에 맞는 전체 건수 (limit 과 무관) — '더 보기'에 남은 건수를 셉니다 */
  total: number
  /** 전체 작업 상태별 건수 (필터와 무관) */
  counts: Record<JobStatus, number>
  /** 작업 종류·캠페인 필터를 적용한 범위의 요약 (상태 필터와 무관) */
  summary: AutomationSummary
  mode: 'demo'
}

/** 작업이 기대는 캠페인 정보 (상세 서랍의 "실행 조건"에 보여 줍니다) */
export interface AutomationJobCampaign {
  id: number
  code: string
  name: string
  company_name: string
  status: CampaignStatus
  recruit_deadline: string | null
  guide_length: number
  /** 같은 캠페인의 "캠페인 폴더" 작업 상태 (관리 시트가 기대는 작업) */
  folder_status: JobStatus | null
}

/** GET /api/admin/automation/jobs/:id */
export interface AutomationJobDetailResponse {
  job: AutomationJobItem
  /** 실행 기록 — 최신 시도부터 */
  runs: AutomationRun[]
  campaign: AutomationJobCampaign
}

/**
 * POST /api/admin/automation/jobs/:id/retry · /run 요청 본문 (생략 가능).
 * expected_attempts: 화면이 보고 있던 시도 횟수 — 그사이 다른 탭·더블클릭으로 이미 실행됐으면(횟수가 다르면)
 * 서버가 409 JOB_CHANGED 로 거절해, 같은 작업이 한 번만 실행되게 합니다.
 */
export interface AutomationRunRequest {
  expected_attempts?: number
}

/** POST /api/admin/automation/jobs/:id/retry · /run */
export interface AutomationRunResponse {
  job: AutomationJobItem
  runs: AutomationRun[]
}

/** PATCH /api/admin/automation/jobs/:id */
export interface AutomationPatchResponse {
  job: AutomationJobItem
}
