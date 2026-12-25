/**
 * 053-F07 백업·복원 — 서버·화면 공용 상수와 응답 타입.
 * 백업 파일 형식과 절차는 docs/BACKUP_RESTORE.md 에 정리되어 있습니다.
 */

/** 백업 파일 형식 표시값 — 파일 머리의 format/version 으로 053meta 백업인지 확인합니다. */
export const BACKUP_FORMAT = '053meta-backup'
export const BACKUP_FORMAT_VERSION = 1

export const BACKUP_KINDS = ['manual', 'pre-restore', 'cli', 'drill'] as const
export type BackupKind = (typeof BACKUP_KINDS)[number]
export const BACKUP_KIND_LABEL: Record<BackupKind, string> = {
  manual: '수동',
  'pre-restore': '복원 전 자동',
  cli: 'CLI',
  drill: '리허설',
}

/** 복원 확인 문구 — 이 단어를 정확히 입력해야 복원합니다. */
export const RESTORE_CONFIRM_WORD = '복원'

/** 확인 문구 비교 — 앞뒤 공백을 무시하고, 입력기에 따라 자모가 나뉘어 들어온 한글(NFD)도 같은 글자로 봅니다. */
export function isRestoreConfirmed(value: unknown): boolean {
  return typeof value === 'string' && value.normalize('NFC').trim() === RESTORE_CONFIRM_WORD
}
/** 화면에서 올릴 수 있는 백업 파일 최대 크기 (더 크면 CLI 로 복원) */
export const BACKUP_MAX_UPLOAD_BYTES = 50 * 1024 * 1024
export const BACKUP_NOTE_MAX = 200

/** 백업에 담는 테이블의 화면 표시 이름 (순서는 API 의 tables 배열을 따릅니다) */
export const BACKUP_TABLE_LABEL: Record<string, string> = {
  advertisers: '광고주',
  influencers: '인플루언서',
  campaign_requests: '캠페인 요청',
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

export function tableLabel(table: string): string {
  return BACKUP_TABLE_LABEL[table] ?? table
}

export type TableCounts = Record<string, number>

/** 백업 목록의 한 항목 (파일 머리글에서 읽은 값) */
export interface BackupItem {
  name: string
  size: number
  created_at: string | null
  kind: BackupKind | 'unknown'
  note: string | null
  counts: TableCounts | null
  total_rows: number | null
  schema_version: number | null
  app_version: string | null
  checksum: string | null
  /** 머리글을 읽지 못한 파일이면 그 사유 (목록에는 보이지만 복원할 수 없음) */
  error: string | null
}

/** POST /api/admin/backups 응답 — 만든 백업 + 보관 개수 정리로 지운 파일 이름 */
export type CreatedBackup = BackupItem & { pruned: string[] }

export type DrillStepKey = 'open' | 'seed' | 'backup' | 'validate' | 'wipe' | 'restore' | 'compare'

export interface DrillStep {
  key: DrillStepKey
  name: string
  ok: boolean
  /** 앞 단계가 실패해 실행하지 않은 단계 */
  skipped?: boolean
  detail: string
  ms: number
}

/** 복원 리허설 결과 — 샘플 데이터를 넣은 임시(메모리) DB 에서 백업 → 비우기 → 복원 → 비교 */
export interface DrillReport {
  ok: boolean
  steps: DrillStep[]
  counts: TableCounts
  total_rows: number
  checksum_before: string | null
  checksum_after: string | null
  backup_bytes: number
  schema_version: number
  ran_at: string
  duration_ms: number
}

export interface BackupPaths {
  database: string
  backups: string
  outbox: string
}

export interface BackupListResponse {
  items: BackupItem[]
  /** 백업 폴더(절대 경로) */
  dir: string
  /** 보관 개수 — 새 백업을 만들면 최근 keep 개만 남깁니다. */
  keep: number
  last_drill: DrillReport | null
  schema_version: number
  /** 백업에 담는 테이블 (외래 키 순서) */
  tables: string[]
  current_counts: TableCounts
  paths: BackupPaths
}

export interface BackupProblem {
  code: string
  message: string
}

export type BackupSourceType = 'stored' | 'upload'

/** 복원 전 미리 보기 — 파일 검증 결과(임시 DB 에 넣어 보기 포함)와 테이블별 행 수(현재 vs 백업) */
export interface BackupPreview {
  ok: boolean
  source: BackupSourceType
  item: BackupItem
  counts_backup: TableCounts | null
  counts_current: TableCounts
  /** 미리 본 시점의 현재 데이터 체크섬 — 복원할 때 expected_checksum 으로 보내면, 그사이 데이터가 바뀐 경우 409(RESTORE_STALE) */
  current_checksum: string
  problems: BackupProblem[]
  /** 복원을 막지 않는 안내 (예: 이전 DB 구조 버전에서 만든 백업이라 새로 생긴 칸은 비어 있는 채로 복원됨) */
  notices?: string[]
}

export interface RestoreResult {
  restored_from: string
  source: BackupSourceType
  /** 복원 직전 상태를 담은 자동 백업 — 되돌리려면 이 파일로 다시 복원합니다. */
  pre_restore_backup: string
  /** 복원 전 자동 백업을 만들면서 보관 개수 정리로 지운 오래된 백업 */
  pruned: string[]
  counts: TableCounts
  total_rows: number
  checksum: string
  restored_at: string
  /** 백업에 '실행중'·'발송중'으로 남아 있던 항목을 실패로 돌린 수 (서버 재시작 때와 같은 처리) */
  recovered: { jobs: number; sends: number }
}

export function sumCounts(counts: TableCounts | null | undefined): number {
  if (!counts) return 0
  return Object.values(counts).reduce((s, n) => s + (Number.isFinite(n) ? n : 0), 0)
}
