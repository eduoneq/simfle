/**
 * 캠페인 운영 화면 전용 DTO — 공용 타입(shared/types.ts)의 Campaign·Participation 을 그대로 쓰고,
 * 캠페인 상세 응답에만 붙는 원본 요청 요약·활동 타임라인 모양을 여기에 둡니다.
 */
import type { CampaignStatus, ParticipationStage, RequestStatus } from './domain.js'
import type { ActivityEntry, AutomationJob, Campaign, EmailDraft, Participation } from './types.js'

/** 캠페인 정보에서 고칠 수 있는 칸과 화면 이름 (충돌 안내·포커스 이동에 씁니다) */
export const CAMPAIGN_FIELD_LABEL = {
  name: '캠페인 이름',
  status: '상태',
  recruit_deadline: '모집 마감일',
  start_date: '시작일',
  end_date: '종료일',
  guide_content: '가이드 본문',
} as const
export type CampaignField = keyof typeof CAMPAIGN_FIELD_LABEL

/**
 * PATCH /api/admin/campaigns/:id 의 expected — 화면이 수정을 시작할 때 보고 있던 값.
 * 지금 저장된 값이 이와 다르면(다른 탭·다른 사람이 먼저 바꿈) 409 CAMPAIGN_CHANGED 로 거절하고 덮어쓰지 않습니다.
 */
export type CampaignExpected = Partial<{
  name: string
  status: CampaignStatus
  recruit_deadline: string | null
  start_date: string | null
  end_date: string | null
  guide_content: string | null
}>

/**
 * PATCH /api/admin/participations/:id 의 expected_stage — 화면이 보고 있던 단계.
 * 지금 단계가 이와 다르면 409 STAGE_CHANGED (오래된 화면이 다른 탭에서 옮긴 단계를 되돌리지 않게).
 */
export interface ParticipationPatchGuard {
  expected_stage?: ParticipationStage
}

/** 캠페인을 만든 광고주 요청 요약 (캠페인 상세 머리글·인플루언서 추천 카테고리에 씁니다) */
export interface CampaignRequestSummary {
  id: number
  code: string
  status: RequestStatus
  category: string | null
  price: number
  monthly_budget: number
  min_influencers: number
  desired_content_count: number | null
  message: string | null
  review_note: string | null
  created_at: string
  reviewed_at: string | null
}

/** GET /api/admin/campaigns/:id */
export interface CampaignDetail {
  campaign: Campaign
  /** 원본 요청 (요청 없이 만든 캠페인이면 null) */
  request: CampaignRequestSummary | null
  participants: Participation[]
  /** 참여 목록에서 뺄 수 없는 참여 id — 지금 계약 이후 단계이거나, 계약 이후 단계까지 진행한 기록이 있는 참여 */
  locked_participation_ids: number[]
  jobs: AutomationJob[]
  email_drafts: EmailDraft[]
  /**
   * 캠페인 타임라인 — 캠페인 자체 기록 + 원본 요청 접수·승인 + 참여 단계 변경 + 자동화 실행 + 연결된 메일·성과 CSV 기록.
   * 최신 순(created_at 내림차순, 같은 시각이면 id 내림차순)입니다.
   */
  activity: ActivityEntry[]
}

/** GET /api/admin/campaigns */
export interface CampaignListResponse {
  items: Campaign[]
}

/** POST /api/admin/campaigns/:id/participants */
export interface ParticipantsAddResult {
  added: number
  skipped: number
  participants: Participation[]
}

/** POST /api/admin/campaigns/:id/automation/run */
export interface AutomationRunResult {
  items: AutomationJob[]
}

/** 참여자 CSV 내보내기(GET /api/admin/campaigns/:id/participants.csv) 머리글 */
export const PARTICIPANT_CSV_HEADER = [
  '번호',
  '이름',
  '채널 아이디',
  '플랫폼',
  '팔로워',
  '카테고리',
  '채널 분류',
  '참여 단계',
  '게시물 주소',
  '메모',
  '추가일',
  '최근 변경',
] as const
