/**
 * 053meta 도메인 상수 — 상태값, 한국어 라벨, 허용 전이.
 * 서버와 클라이언트가 같은 정의를 쓰도록 이 파일 하나에 모읍니다.
 */

/* ── 행위자 ─────────────────────────────────────────────── */
export const ACTORS = ['광고주', '운영자', '인플루언서', '시스템'] as const
export type Actor = (typeof ACTORS)[number]

/*
 * 참여 단계·요청 결과 이름은 발주처 확인 후 확정 — 다른 이름으로 정해지면 이 라벨만 고친다.
 * 화면·서버 문구·메일은 모두 아래 *_LABEL 상수를 거쳐 나가므로, DB 값(키)은 그대로 두고 라벨만 바꾸면 된다.
 */

/* ── 053-F01 광고주 요청 ───────────────────────────────── */
export const REQUEST_STATUSES = ['reviewing', 'approved', 'rejected'] as const
export type RequestStatus = (typeof REQUEST_STATUSES)[number]
export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = {
  reviewing: '검토 중',
  approved: '수락',
  rejected: '반려',
}
/** 요청 상태 전이: 검토 중에서만 수락/반려할 수 있습니다. */
export const REQUEST_TRANSITIONS: Record<RequestStatus, RequestStatus[]> = {
  reviewing: ['approved', 'rejected'],
  approved: [],
  rejected: [],
}
/** 반려 사유 빠른 선택(직접 입력도 가능). 광고주에게 그대로 보이는 문장이라 해요체로 둡니다. */
export const REJECTION_REASON_PRESETS = [
  '제품 정보(URL·가격)를 확인할 수 없어요.',
  '월 예산 대비 최소 인플루언서 수가 많아 진행이 어려워요.',
  '현재 운영 중인 카테고리와 맞지 않아요.',
  '광고 심의상 집행이 어려운 품목이에요.',
] as const

/* ── 캠페인 ─────────────────────────────────────────────── */
export const CAMPAIGN_STATUSES = ['recruiting', 'in_progress', 'completed', 'paused'] as const
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number]
export const CAMPAIGN_STATUS_LABEL: Record<CampaignStatus, string> = {
  recruiting: '모집 중',
  in_progress: '진행 중',
  completed: '완료',
  paused: '일시중지',
}

/* ── 참여 현황(053ad.kr 진행 단계와 동일) ───────────────── */
export const PARTICIPATION_STAGES = [
  'applied',
  'approved',
  'contracted',
  'shipped',
  'content_review',
  'upload_confirmed',
  'settled',
] as const
export type ActiveParticipationStage = (typeof PARTICIPATION_STAGES)[number]
export type ParticipationStage = ActiveParticipationStage | 'dropped'
export const ALL_PARTICIPATION_STAGES = [...PARTICIPATION_STAGES, 'dropped'] as const
export const PARTICIPATION_STAGE_LABEL: Record<ParticipationStage, string> = {
  applied: '신청',
  approved: '선정',
  contracted: '계약',
  shipped: '제품 발송',
  content_review: '콘텐츠 검수',
  upload_confirmed: '게시 확인',
  settled: '완료',
  dropped: '중단',
}
/** 단계 순서(0부터). 중단은 -1 */
export function stageIndex(stage: ParticipationStage): number {
  return stage === 'dropped' ? -1 : PARTICIPATION_STAGES.indexOf(stage)
}

/* ── 053-F02/F03 인플루언서 DB ─────────────────────────── */
export const PLATFORMS = ['instagram', 'youtube', 'tiktok', 'blog'] as const
export type Platform = (typeof PLATFORMS)[number]
export const PLATFORM_LABEL: Record<Platform, string> = {
  instagram: '인스타그램',
  youtube: '유튜브',
  tiktok: '틱톡',
  blog: '블로그',
}

export const INFLUENCER_CATEGORIES = [
  '뷰티',
  '패션',
  '푸드',
  '리빙',
  '육아',
  '헬스',
  '반려동물',
  '여행',
  '테크',
] as const
export type InfluencerCategory = (typeof INFLUENCER_CATEGORIES)[number]

/** 053-F03 채널 분류 */
export const CHANNEL_TYPES = ['brand_collab', 'general_upload', 'unclassified'] as const
export type ChannelType = (typeof CHANNEL_TYPES)[number]
export const CHANNEL_TYPE_LABEL: Record<ChannelType, string> = {
  brand_collab: '광고 이력 있음',
  general_upload: '일반 채널',
  unclassified: '미분류',
}
/**
 * 바꾸기 전 라벨 — 화면에는 쓰지 않고, 검색어로 옛 이름(예: '협업 브랜드')을 넣어도 같은 채널을 찾도록 받아 줍니다.
 * (라벨 → 키로 거꾸로 읽는 곳: server/services/influencers.ts 검색)
 */
export const CHANNEL_TYPE_LABEL_ALIASES: Record<ChannelType, readonly string[]> = {
  brand_collab: ['협업 브랜드'],
  general_upload: ['일반 업로드'],
  unclassified: [],
}
export const CHANNEL_TYPE_DESCRIPTION: Record<ChannelType, string> = {
  brand_collab: '브랜드 협업·광고 콘텐츠를 올린 적이 있어요',
  general_upload: '협업 없이 일반 콘텐츠만 올려요',
  unclassified: '아직 분류하지 않았어요',
}

/** 팔로워 규모 구간 */
export const FOLLOWER_TIERS = [
  { key: 'nano', label: '나노', min: 0, max: 9_999 },
  { key: 'micro', label: '마이크로', min: 10_000, max: 99_999 },
  { key: 'macro', label: '매크로', min: 100_000, max: 999_999 },
  { key: 'mega', label: '메가', min: 1_000_000, max: Number.MAX_SAFE_INTEGER },
] as const
export type FollowerTier = (typeof FOLLOWER_TIERS)[number]['key']
export function followerTier(followers: number): (typeof FOLLOWER_TIERS)[number] {
  return FOLLOWER_TIERS.find((t) => followers >= t.min && followers <= t.max) ?? FOLLOWER_TIERS[0]
}

/* ── 053-F04 캠페인 자동화 ─────────────────────────────── */
export const JOB_TYPES = ['folder', 'form', 'guide', 'sheet'] as const
export type JobType = (typeof JOB_TYPES)[number]
export const JOB_TYPE_LABEL: Record<JobType, string> = {
  folder: '캠페인 폴더',
  form: '신청서',
  guide: '가이드',
  sheet: '관리 시트',
}
export const JOB_TYPE_DESCRIPTION: Record<JobType, string> = {
  folder: '캠페인 자료를 모을 공유 폴더를 만들어요.',
  form: '인플루언서 모집용 신청서를 만들어요. 모집 마감일이 필요해요.',
  guide: '콘텐츠 제작 가이드 문서를 만들어요. 가이드 본문이 필요해요.',
  sheet: '참여 현황 관리 시트를 만들어요. 캠페인 폴더가 먼저 있어야 해요.',
}
export const JOB_STATUSES = ['pending', 'running', 'succeeded', 'failed'] as const
export type JobStatus = (typeof JOB_STATUSES)[number]
export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  pending: '대기',
  running: '실행 중',
  succeeded: '성공',
  failed: '실패',
}

/* ── 053-F05 이메일 초안 ──────────────────────────────── */
export const EMAIL_STATUSES = ['draft', 'approved', 'sending', 'sent', 'failed'] as const
export type EmailStatus = (typeof EMAIL_STATUSES)[number]
export const EMAIL_STATUS_LABEL: Record<EmailStatus, string> = {
  draft: '초안',
  approved: '보내기 확정',
  sending: '보내는 중',
  sent: '보냄',
  failed: '실패',
}
export const EMAIL_TEMPLATES = ['request_approved', 'request_rejected', 'influencer_offer', 'custom'] as const
export type EmailTemplate = (typeof EMAIL_TEMPLATES)[number]
export const EMAIL_TEMPLATE_LABEL: Record<EmailTemplate, string> = {
  request_approved: '요청 수락 안내(광고주)',
  request_rejected: '요청 검토 결과 안내(광고주)',
  influencer_offer: '캠페인 제안(인플루언서)',
  custom: '직접 작성',
}
export type MailMode = 'demo' | 'smtp'

/* ── 활동 기록 ─────────────────────────────────────────── */
export const ENTITY_TYPES = [
  'request',
  'campaign',
  'participation',
  'influencer',
  'automation_job',
  'email_draft',
  'performance_upload',
  'backup',
  'auth',
  'settings',
] as const
export type EntityType = (typeof ENTITY_TYPES)[number]

/* ── 범위 제외(후속) — 과업·기능명세 "제외·의존" ─────────── */
export const OUT_OF_SCOPE = [
  '플랫폼 전체 재개발',
  '대량 메일 발송',
  '인스타 DM 자동·웹 내 발송',
  'Meta API 자동 연동',
  'PG 결제',
  '커머스 매출 실시간 연동',
  '해시태그 스크래핑 재구축',
] as const

/** 요청/캠페인 표시용 코드 */
export function requestCode(id: number): string {
  return `REQ-${String(id).padStart(4, '0')}`
}
export function campaignCode(id: number): string {
  return `CMP-${String(id).padStart(4, '0')}`
}
