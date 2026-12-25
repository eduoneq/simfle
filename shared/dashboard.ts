/**
 * 운영 대시보드 · 활동 기록 · 연동 상태(설정) 응답 모양.
 * 서버(server/routes/dashboard.ts)가 이 모양으로 응답하고, 화면(src/features/dashboard·settings)이 이 타입으로 읽습니다.
 */
import type { DataTable } from '../server/migrations.js'
import type { JobStatus, JobType, MailMode, ParticipationStage, Platform } from './domain.js'
import type { ActivityEntry, Campaign } from './types.js'

/* ── GET /api/admin/dashboard ─────────────────────────── */

/**
 * 상단 KPI. 참여·업로드 수는 모집중·진행중 캠페인 기준이고, 나머지는 전체 기준입니다.
 * (메일 3종은 사이드바 배지의 '메일 검토·발송' 건수를 상태별로 나눈 값입니다)
 */
export interface DashboardKpis {
  /** 검토중 요청 */
  requests_reviewing: number
  /** 최근 7일 동안 접수된 요청(상태 무관) */
  requests_submitted_7d: number
  /** 모집중 + 진행중 캠페인 (사이드바 '캠페인' 배지와 같은 수) */
  campaigns_active: number
  /** 그중 모집중 캠페인 — 캠페인 화면의 '모집중' 수와 같습니다. */
  campaigns_recruiting: number
  /** 그중 진행중 캠페인 — 캠페인 화면의 '진행중 캠페인' 수와 같습니다. */
  campaigns_in_progress: number
  /** 모집중·진행중 캠페인의 참여 인플루언서(중단 제외) */
  participants_active: number
  /** 모집중·진행중 캠페인에서 업로드가 확인된 참여(업로드확인 + 정산완료) */
  uploads_confirmed: number
  /** 실패 상태로 남은 자동화 작업 */
  jobs_failed: number
  /** 발송 승인을 기다리는 메일 초안(status draft) */
  emails_awaiting_approval: number
  /** 승인을 마쳐 발송만 남은 메일(status approved) */
  emails_ready_to_send: number
  /** 발송에 실패한 메일(status failed) */
  emails_failed: number
}

export const DASHBOARD_TODO_KEYS = [
  'requests_reviewing',
  'jobs_failed',
  'emails_awaiting_approval',
  'emails_ready_to_send',
  'emails_failed',
  'participants_content_review',
] as const
export type DashboardTodoKey = (typeof DASHBOARD_TODO_KEYS)[number]

export type DashboardTone = 'amber' | 'red' | 'blue' | 'orange' | 'violet'

/** 오늘 처리할 일 — 건수가 1 이상인 항목만, 처리 순서대로 담깁니다. 모두 0이면 빈 배열입니다. */
export interface DashboardTodo {
  key: DashboardTodoKey
  /** 건수를 뺀 제목 (예: '검토 중 요청') — 상태 이름은 각 화면의 배지·탭과 같은 말을 씁니다. 화면은 'n건'을 붙여 보여 줍니다. */
  title: string
  count: number
  /** 건수 단위 — 참여자는 '명', 나머지는 '건' */
  unit: '건' | '명'
  /** 처리할 화면 주소 */
  href: string
  tone: DashboardTone
  /** 해요체 한 문장 설명 (예: "가장 오래된 펫앤조이 '저자극 강아지 샴푸' 요청이 2일째 기다리고 있어요") */
  detail: string | null
}

/** 캠페인 블록의 최근 참여자 1명 */
export interface DashboardParticipant {
  /** 참여(participation) id */
  id: number
  influencer_id: number
  handle: string
  display_name: string
  platform: Platform
  stage: ParticipationStage
  updated_at: string
}

/** 캠페인별 진행 현황 — 모집중·진행중 캠페인 (진행중 먼저, 같은 상태는 최근 개설 순) */
export interface DashboardCampaignProgress {
  campaign: Campaign
  /** 샘플(가상) 광고주의 캠페인이면 true — 화면에 '샘플'로 표시합니다. */
  is_sample: boolean
  /** 최근에 단계가 바뀐 참여자 최대 4명 (최근 변경 순, 중단 포함) */
  recent_participants: DashboardParticipant[]
}

export interface DashboardResponse {
  kpis: DashboardKpis
  todo: DashboardTodo[]
  campaign_progress: DashboardCampaignProgress[]
  /** 진행 현황에 싣지 못한 모집중·진행중 캠페인 수 (캠페인 화면에서 전체 확인) */
  campaign_progress_more: number
  /** 최근 활동 15건 (일어난 시각 최신순) */
  recent_activity: ActivityEntry[]
  /** 데모 표시용 — 메일·자동화 연동 방식과 인증 모드 */
  modes: { mail: MailMode; automation: 'demo'; demo_auth: boolean }
  /** 샘플(가상) 데이터 행 수 — 1 이상이면 화면에 '샘플'을 표시합니다. */
  sample_data: { advertisers: number; influencers: number }
  generated_at: string
}

export const DASHBOARD_CAMPAIGN_LIMIT = 6
export const DASHBOARD_PARTICIPANT_LIMIT = 4
export const DASHBOARD_ACTIVITY_LIMIT = 15

/* ── GET /api/admin/activity?entity_type&entity_id&limit ─ */

export interface ActivityListResponse {
  items: ActivityEntry[]
}

export const ACTIVITY_LIMIT_DEFAULT = 50
export const ACTIVITY_LIMIT_MAX = 200

/* ── GET /api/admin/settings ──────────────────────────── */

export interface SettingsJob {
  type: JobType
  label: string
  description: string
  /** 상태별 작업 수 */
  counts: Record<JobStatus, number>
}

export interface SettingsResponse {
  app: {
    name: string
    version: string
    public_base_url: string
    /** 서버가 연결을 받는 주소(HOST) — 127.0.0.1 이면 이 컴퓨터에서만 접속할 수 있습니다. */
    host?: string
    /** TRUST_PROXY — 리버스 프록시가 넘긴 X-Forwarded-For 를 믿는지 */
    trust_proxy?: boolean
  }
  auth: {
    /** true 면 데모 모드(인증 없음) — ADMIN_PASSWORD 를 설정하면 로그인이 필요해집니다. */
    demo: boolean
    session_hours: number
  }
  mail: {
    mode: MailMode
    /** 설정(MAIL_MODE)이 요청한 방식 — mode 와 다르면 note 에 이유(SMTP_HOST 없음·운영자 인증 꺼짐)가 있습니다. */
    requested_mode?: MailMode
    from: string
    from_name: string
    /** SMTP 서버 주소만 보여 줍니다. 계정·비밀번호는 응답에 담지 않습니다. */
    smtp_host: string | null
    smtp_port: number | null
    smtp_secure: boolean | null
    /** SMTP 계정(SMTP_USER)이 설정되어 있는지 — 값은 담지 않습니다. SMTP 서버가 없으면 null */
    smtp_auth: boolean | null
    /** 실제 발송(SMTP) 준비가 끝났는지 */
    ready: boolean
    /** MAIL_MODE=smtp 를 요청했는데 키가 빠져 데모로 남은 경우 */
    setup_required?: boolean
    note: string
    /** 메일 설정이 어디서 왔는지 — 'screen'(설정 화면에서 저장) · 'env'(서버 환경 변수) */
    source?: 'screen' | 'env'
    /** 저장된 SMTP 비밀번호를 풀 수 없음(SESSION_SECRET 이 바뀜) — 설정 화면에서 다시 넣어야 합니다. */
    smtp_pass_unreadable?: boolean
    /** 데모 발송 파일(.eml)이 쌓이는 폴더 */
    outbox_dir: string
    /** 발송 완료 메일 수 — 발송 방식별 */
    sent: Record<MailMode, number>
  }
  automation: {
    mode: 'demo'
    jobs: SettingsJob[]
    note: string
  }
  data: {
    database_path: string
    backup_dir: string
    /** sqlite 파일 또는 postgres. Vercel 운영은 postgres 입니다. */
    engine?: 'sqlite' | 'postgres'
    schema_version: number
    schema_latest: number
    /** 테이블별 행 수 (백업 대상 테이블, 부모 → 자식 순) */
    counts: Record<DataTable, number>
    sample_rows: { influencers: number; advertisers: number }
    /** 빈 DB 에 샘플 데이터를 넣는 설정(SEED_SAMPLE_DATA) — 새 DB 를 처음 만들 때만 적용됩니다. */
    seed_sample_data: boolean
    /** 이 DB 의 샘플 데이터 상태: 'seeded'(넣음) · 'disabled'(넣지 않기로 함 — 서버를 다시 시작해도 넣지 않음) · null(기록 없음) */
    seed_state?: 'seeded' | 'disabled' | null
  }
  scope: {
    out_of_scope: string[]
    dependencies: string[]
  }
  integrations?: {
    tracking_sync: 'sweettracker' | 'manual'
    tracking_label: string
    instagram: boolean
    threads: boolean
    youtube: boolean
    naver: boolean
    instagram_redirect_uri: string | null
    privacy_path: string
  }
}

/**
 * 과업·기능명세 "제외·의존" 중 의존 사항 — 연동 상태 화면에 그대로 보여 줍니다.
 * 기술 사실만 적습니다. 금액·예산·담당 판단 같은 내부 메모는 넣지 않습니다(저장소와 화면이 고객에게 넘어갈 수 있음).
 */
export const SCOPE_DEPENDENCIES = [
  '기존 053ad.kr 소스·배포·권한 확인',
  '외부 메일은 운영자가 보내기 확정한 뒤 발송',
] as const

export const AUTOMATION_ADAPTER_NOTE = '053ad.kr 자동화 소스·권한 확인 후 실제 어댑터 연결'

/** 테이블 한국어 이름 (연동 상태 화면의 데이터 표) */
export const DATA_TABLE_LABEL: Record<DataTable, string> = {
  advertisers: '광고주',
  influencers: '인플루언서',
  campaign_requests: '광고주 요청',
  campaigns: '캠페인',
  participations: '참여 현황',
  automation_jobs: '자동화 작업',
  automation_runs: '자동화 실행 기록',
  email_drafts: '메일 초안',
  email_send_log: '메일 발송 기록',
  performance_uploads: '성과 CSV 업로드',
  performance_rows: '성과 CSV 행',
  activity_log: '활동 기록',
  shipments: '배송',
  shipment_events: '배송 이력',
  post_submissions: '게시물 제출',
  notifications: '알림',
  social_connections: '소셜 연동',
  influencer_accounts: '인플루언서 계정',
  advertiser_accounts: '광고주 계정',
  admin_accounts: '운영자 계정',
  ad_keywords: '시트 검색어',
  ad_influencers: '시트 인플루언서',
  analyze_requests: '무료 분석 기록',
  metric_snapshots: '성과 지표',
}
