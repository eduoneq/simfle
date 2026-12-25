/**
 * API 응답 DTO 타입. 서버 라우트가 이 모양으로 응답하고, 클라이언트가 이 타입으로 읽습니다.
 * 날짜·시간은 모두 ISO 8601(UTC) 문자열, 날짜만 있는 값은 'YYYY-MM-DD' 입니다.
 */
import type {
  Actor,
  CampaignStatus,
  ChannelType,
  EmailStatus,
  EmailTemplate,
  EntityType,
  JobStatus,
  JobType,
  MailMode,
  ParticipationStage,
  Platform,
  RequestStatus,
} from './domain.js'

export interface Paginated<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}

/** 모든 오류 응답의 본문: { error: ApiErrorBody } */
export interface ApiErrorBody {
  code: string
  message: string
  /** 필드별 오류 메시지 (폼 검증) */
  fields?: Record<string, string>
  /** 추가 안내(예: CSV 형식 오류 목록) */
  details?: unknown
}

export interface SetupNeeded {
  id: string
  /** 화면 배지. 빠진 키는 '설정 필요', 일부러 끈 연동은 '데모' */
  label: '설정 필요' | '데모'
  /** 운영자 콘솔·설정에만 보여 줄 상세 문장(환경 변수 이름 포함) */
  detail: string
  /**
   * 공개·광고주·인플루언서 화면에 보여 줄 짧은 문장(환경 변수 이름 없음).
   * null 이면 운영자 전용 항목이라 공개 화면에는 보이지 않게 합니다.
   */
  public_detail: string | null
}

export interface AppMeta {
  app: string
  version: string
  demo_auth: boolean
  mail_mode: MailMode
  automation_mode: 'demo'
  now: string
  /** 빠진 환경 변수. 없으면 빈 배열입니다. */
  setup_needed?: SetupNeeded[]
  /** 로그인 화면에 안내할 데모 계정(샘플 계정이 켜져 있고 처음 비밀번호 그대로일 때만). */
  demo_logins?: DemoLogin[]
}

export interface DemoLogin {
  role: 'client' | 'influencer'
  email: string
  password: string
}

export interface SessionInfo {
  authenticated: boolean
  demo_auth: boolean
  /** 이메일 운영자 계정으로 로그인했으면 그 계정 (공용 비밀번호 로그인이면 없음) */
  account?: { email: string; name: string }
}

/* ── 광고주·요청 ───────────────────────────────────────── */

export interface Advertiser {
  id: number
  company_name: string
  contact_name: string
  phone: string
  email: string | null
  is_sample: boolean
  created_at: string
}

export interface CampaignRequest {
  id: number
  code: string
  advertiser: Advertiser
  product_name: string
  product_url: string
  price: number
  monthly_budget: number
  min_influencers: number
  category: string | null
  desired_content_count: number | null
  message: string | null
  status: RequestStatus
  rejection_reason: string | null
  review_note: string | null
  reviewed_at: string | null
  reviewed_by: string | null
  campaign_id: number | null
  created_at: string
  updated_at: string
}

/** 광고주 조회 화면(공개)용 — 내부 메모·연락처는 빼고 보여 줍니다. */
export interface PublicRequestStatus {
  code: string
  company_name: string
  product_name: string
  product_url: string
  status: RequestStatus
  rejection_reason: string | null
  submitted_at: string
  reviewed_at: string | null
  campaign: null | {
    code: string
    name: string
    status: CampaignStatus
    target_influencers: number
    stage_counts: Record<ParticipationStage, number>
    participants: Array<{ alias: string; stage: ParticipationStage; updated_at: string }>
  }
  timeline: Array<{ at: string; message: string }>
}

export interface RequestCounts {
  reviewing: number
  approved: number
  rejected: number
  all: number
}

/* ── 인플루언서 ────────────────────────────────────────── */

export interface Influencer {
  id: number
  handle: string
  display_name: string
  platform: Platform
  followers: number
  avg_views: number | null
  engagement_rate: number | null
  category: string
  region: string | null
  channel_type: ChannelType
  channel_type_updated_at: string | null
  channel_type_updated_by: string | null
  recent_brands: string[]
  tags: string[]
  email: string | null
  note: string | null
  profile_url: string | null
  is_sample: boolean
  created_at: string
  updated_at: string
}

export interface InfluencerFacets {
  total: number
  channel_type: Record<ChannelType, number>
  platform: Record<Platform, number>
  category: Record<string, number>
}

/* ── 캠페인·참여 ───────────────────────────────────────── */

export interface Campaign {
  id: number
  code: string
  request_id: number | null
  advertiser: Pick<Advertiser, 'id' | 'company_name' | 'contact_name' | 'email'>
  name: string
  status: CampaignStatus
  product_name: string
  product_url: string
  target_influencers: number
  budget: number
  recruit_deadline: string | null
  start_date: string | null
  end_date: string | null
  guide_content: string | null
  /** 공개 모집(/campaigns 인플루언서 모집 목록)에 내놓았는지. 바꾸기: PATCH /api/admin/campaigns/:id/listing */
  is_open: boolean
  stage_counts: Record<ParticipationStage, number>
  participant_count: number
  failed_jobs: number
  created_at: string
  updated_at: string
}

export interface Participation {
  id: number
  campaign_id: number
  influencer: Pick<Influencer, 'id' | 'handle' | 'display_name' | 'platform' | 'followers' | 'category' | 'channel_type'>
  stage: ParticipationStage
  content_url: string | null
  note: string | null
  created_at: string
  updated_at: string
}

/* ── 053-F04 자동화 ────────────────────────────────────── */

export interface AutomationJob {
  id: number
  campaign_id: number
  campaign_name: string
  type: JobType
  status: JobStatus
  attempts: number
  last_error: string | null
  output_url: string | null
  adapter: 'demo'
  simulate_failure: boolean
  last_run_at: string | null
  created_at: string
  updated_at: string
}

export interface AutomationRun {
  id: number
  job_id: number
  attempt: number
  status: 'succeeded' | 'failed'
  error: string | null
  output_url: string | null
  triggered_by: Actor
  started_at: string
  finished_at: string
}

/* ── 053-F05 이메일 ───────────────────────────────────── */

export interface EmailDraft {
  id: number
  template: EmailTemplate
  campaign_id: number | null
  request_id: number | null
  influencer_id: number | null
  to_email: string
  to_name: string | null
  from_email: string
  from_name: string | null
  reply_to: string | null
  subject: string
  body: string
  status: EmailStatus
  approved_by: string | null
  approved_at: string | null
  sent_at: string | null
  delivery_mode: MailMode | null
  last_error: string | null
  error_permanent: boolean
  created_at: string
  updated_at: string
}

export interface EmailSendLog {
  id: number
  draft_id: number
  mode: MailMode
  result: 'success' | 'failure'
  error: string | null
  message_id: string | null
  attempted_at: string
  actor: Actor
}

/* ── 053-F06 성과 CSV ─────────────────────────────────── */

export interface PerformanceUpload {
  id: number
  campaign_id: number | null
  campaign_name: string | null
  filename: string
  encoding: string
  row_count: number
  /** 인식한 표준 열 키 목록 */
  columns: string[]
  /** 원본 머리글 → 표준 열 키 */
  header_map: Record<string, string>
  warnings: string[]
  uploaded_at: string
  uploaded_by: string
}

/* ── 활동 기록 ─────────────────────────────────────────── */

export interface ActivityEntry {
  id: number
  entity_type: EntityType
  entity_id: number | null
  action: string
  actor: Actor
  message: string
  meta: Record<string, unknown> | null
  created_at: string
}
