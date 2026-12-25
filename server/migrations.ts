/**
 * DB 스키마 마이그레이션. 순서대로 한 번씩만 적용되며 schema_migrations 에 기록됩니다.
 * 새 변경은 기존 항목을 고치지 말고 배열 끝에 새 항목을 추가하세요.
 *
 * 백업 호환(keepsOlderBackupsRestorable): 그 마이그레이션이 데이터 테이블에 "더하기만" 할 때(백업에 넣지 않는 새 테이블,
 * 인덱스, NULL 을 허용하는 새 열) true 로 둡니다. 그러면 그 앞 버전에서 만든 백업도 그대로 복원할 수 있습니다
 * (새 열은 비어 있는 채로 복원). 열 이름·제약을 바꾸거나 지우는 마이그레이션은 false — 옛 백업은 그 버전 앱으로 복원해야 합니다.
 */
export interface Migration {
  id: number
  name: string
  sql: string
  keepsOlderBackupsRestorable?: boolean
}

export const MIGRATIONS: Migration[] = [
  {
    id: 1,
    name: 'init',
    sql: /* sql */ `
CREATE TABLE advertisers (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  company_name  TEXT NOT NULL,
  contact_name  TEXT NOT NULL,
  phone         TEXT NOT NULL,
  email         TEXT,
  is_sample     INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);

CREATE TABLE influencers (
  id                       INTEGER PRIMARY KEY AUTOINCREMENT,
  handle                   TEXT NOT NULL UNIQUE,
  display_name             TEXT NOT NULL,
  platform                 TEXT NOT NULL CHECK (platform IN ('instagram','youtube','tiktok','blog')),
  followers                INTEGER NOT NULL DEFAULT 0 CHECK (followers >= 0),
  avg_views                INTEGER,
  engagement_rate          REAL,
  category                 TEXT NOT NULL,
  region                   TEXT,
  channel_type             TEXT NOT NULL DEFAULT 'unclassified'
                           CHECK (channel_type IN ('brand_collab','general_upload','unclassified')),
  channel_type_updated_at  TEXT,
  channel_type_updated_by  TEXT,
  recent_brands            TEXT NOT NULL DEFAULT '[]',
  tags                     TEXT NOT NULL DEFAULT '[]',
  email                    TEXT,
  note                     TEXT,
  profile_url              TEXT,
  is_sample                INTEGER NOT NULL DEFAULT 0,
  created_at               TEXT NOT NULL,
  updated_at               TEXT NOT NULL
);
CREATE INDEX idx_influencers_channel_type ON influencers(channel_type);
CREATE INDEX idx_influencers_category ON influencers(category);
CREATE INDEX idx_influencers_followers ON influencers(followers);

CREATE TABLE campaign_requests (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  advertiser_id          INTEGER NOT NULL REFERENCES advertisers(id),
  product_name           TEXT NOT NULL,
  product_url            TEXT NOT NULL,
  price                  INTEGER NOT NULL CHECK (price >= 0),
  monthly_budget         INTEGER NOT NULL CHECK (monthly_budget >= 0),
  min_influencers        INTEGER NOT NULL CHECK (min_influencers >= 1),
  category               TEXT,
  desired_content_count  INTEGER,
  message                TEXT,
  status                 TEXT NOT NULL DEFAULT 'reviewing'
                         CHECK (status IN ('reviewing','approved','rejected')),
  rejection_reason       TEXT,
  review_note            TEXT,
  reviewed_at            TEXT,
  reviewed_by            TEXT,
  tracking_token         TEXT NOT NULL UNIQUE,
  created_at             TEXT NOT NULL,
  updated_at             TEXT NOT NULL,
  CHECK (status <> 'rejected' OR (rejection_reason IS NOT NULL AND length(trim(rejection_reason)) > 0))
);
CREATE INDEX idx_requests_status ON campaign_requests(status, created_at);

CREATE TABLE campaigns (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id          INTEGER UNIQUE REFERENCES campaign_requests(id),
  advertiser_id       INTEGER NOT NULL REFERENCES advertisers(id),
  name                TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT 'recruiting'
                      CHECK (status IN ('recruiting','in_progress','completed','paused')),
  product_name        TEXT NOT NULL,
  product_url         TEXT NOT NULL,
  target_influencers  INTEGER NOT NULL DEFAULT 1,
  budget              INTEGER NOT NULL DEFAULT 0,
  recruit_deadline    TEXT,
  start_date          TEXT,
  end_date            TEXT,
  guide_content       TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

CREATE TABLE participations (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id    INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  influencer_id  INTEGER NOT NULL REFERENCES influencers(id),
  stage          TEXT NOT NULL DEFAULT 'applied'
                 CHECK (stage IN ('applied','approved','contracted','shipped','content_review','upload_confirmed','settled','dropped')),
  content_url    TEXT,
  note           TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  UNIQUE (campaign_id, influencer_id)
);
CREATE INDEX idx_participations_campaign ON participations(campaign_id, stage);

CREATE TABLE automation_jobs (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id       INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  type              TEXT NOT NULL CHECK (type IN ('folder','form','guide','sheet')),
  status            TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','running','succeeded','failed')),
  attempts          INTEGER NOT NULL DEFAULT 0,
  last_error        TEXT,
  output_url        TEXT,
  adapter           TEXT NOT NULL DEFAULT 'demo',
  simulate_failure  INTEGER NOT NULL DEFAULT 0,
  last_run_at       TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  UNIQUE (campaign_id, type)
);
CREATE INDEX idx_jobs_status ON automation_jobs(status);

CREATE TABLE automation_runs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id        INTEGER NOT NULL REFERENCES automation_jobs(id) ON DELETE CASCADE,
  attempt       INTEGER NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('succeeded','failed')),
  error         TEXT,
  output_url    TEXT,
  triggered_by  TEXT NOT NULL,
  started_at    TEXT NOT NULL,
  finished_at   TEXT NOT NULL
);
CREATE INDEX idx_runs_job ON automation_runs(job_id, attempt);

CREATE TABLE email_drafts (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  template             TEXT NOT NULL DEFAULT 'custom'
                       CHECK (template IN ('request_approved','request_rejected','influencer_offer','custom')),
  campaign_id          INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
  request_id           INTEGER REFERENCES campaign_requests(id) ON DELETE SET NULL,
  influencer_id        INTEGER REFERENCES influencers(id) ON DELETE SET NULL,
  to_email             TEXT NOT NULL,
  to_name              TEXT,
  from_email           TEXT NOT NULL,
  from_name            TEXT,
  reply_to             TEXT,
  subject              TEXT NOT NULL,
  body                 TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'draft'
                       CHECK (status IN ('draft','approved','sending','sent','failed')),
  approved_by          TEXT,
  approved_at          TEXT,
  approved_hash        TEXT,
  sent_at              TEXT,
  delivery_mode        TEXT,
  last_error           TEXT,
  error_permanent      INTEGER NOT NULL DEFAULT 0,
  provider_message_id  TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL,
  CHECK (status NOT IN ('approved','sending','sent') OR approved_at IS NOT NULL)
);
CREATE INDEX idx_email_status ON email_drafts(status, updated_at);

CREATE TABLE email_send_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  draft_id      INTEGER NOT NULL REFERENCES email_drafts(id) ON DELETE CASCADE,
  mode          TEXT NOT NULL CHECK (mode IN ('demo','smtp')),
  result        TEXT NOT NULL CHECK (result IN ('success','failure')),
  error         TEXT,
  message_id    TEXT,
  attempted_at  TEXT NOT NULL,
  actor         TEXT NOT NULL
);

CREATE TABLE performance_uploads (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id  INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
  filename     TEXT NOT NULL,
  encoding     TEXT NOT NULL,
  row_count    INTEGER NOT NULL,
  columns      TEXT NOT NULL DEFAULT '[]',
  header_map   TEXT NOT NULL DEFAULT '{}',
  warnings     TEXT NOT NULL DEFAULT '[]',
  uploaded_at  TEXT NOT NULL,
  uploaded_by  TEXT NOT NULL
);

CREATE TABLE performance_rows (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  upload_id      INTEGER NOT NULL REFERENCES performance_uploads(id) ON DELETE CASCADE,
  row_index      INTEGER NOT NULL,
  campaign_name  TEXT NOT NULL,
  data           TEXT NOT NULL
);
CREATE INDEX idx_perf_rows_upload ON performance_rows(upload_id, row_index);

CREATE TABLE activity_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type  TEXT NOT NULL,
  entity_id    INTEGER,
  action       TEXT NOT NULL,
  actor        TEXT NOT NULL,
  message      TEXT NOT NULL,
  meta         TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX idx_activity_entity ON activity_log(entity_type, entity_id, id);
CREATE INDEX idx_activity_created ON activity_log(created_at);
`,
  },
  {
    id: 2,
    name: 'app_meta_sessions_perf_summary',
    // 새 테이블 2개(백업 대상 아님) · 인덱스 · NULL 허용 열만 더합니다 → v1 백업도 그대로 복원할 수 있습니다.
    keepsOlderBackupsRestorable: true,
    sql: /* sql */ `
-- 캠페인별 작업 상태 조회(캠페인 목록의 실패 건수 등)
CREATE INDEX IF NOT EXISTS idx_jobs_campaign_status ON automation_jobs(campaign_id, status);

-- 이 DB 자체에 대한 설정·상태 (예: seed_state = 'seeded' | 'disabled'). 백업에 넣지 않으며 복원해도 그대로 남습니다.
CREATE TABLE app_meta (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- 로그아웃한 운영자 세션 id (만료 시각이 지나면 정리). 백업에 넣지 않습니다.
CREATE TABLE revoked_sessions (
  sid         TEXT PRIMARY KEY,
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT NOT NULL
);
CREATE INDEX idx_revoked_sessions_expires ON revoked_sessions(expires_at);

-- 성과 CSV 업로드의 합계·기간 요약(JSON). 올릴 때 채우고, 비어 있으면(이전 버전 데이터) 행에서 다시 계산합니다.
ALTER TABLE performance_uploads ADD COLUMN summary TEXT;
`,
  },
  {
    id: 3,
    name: 'shipping_posts_social',
    keepsOlderBackupsRestorable: true,
    sql: /* sql */ `
ALTER TABLE campaigns ADD COLUMN required_hashtags TEXT;
ALTER TABLE campaigns ADD COLUMN content_deadline TEXT;

CREATE TABLE shipments (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  participation_id    INTEGER NOT NULL UNIQUE REFERENCES participations(id) ON DELETE CASCADE,
  status              TEXT NOT NULL DEFAULT 'address_pending'
                      CHECK (status IN ('address_pending','ready_to_ship','shipped','in_transit','delivered','cancelled','returned')),
  recipient_name      TEXT,
  phone               TEXT,
  address1            TEXT,
  address2            TEXT,
  memo                TEXT,
  carrier             TEXT,
  tracking_number     TEXT,
  address_updated_at  TEXT,
  shipped_at          TEXT,
  in_transit_at       TEXT,
  delivered_at        TEXT,
  status_updated_at   TEXT,
  post_deadline       TEXT,
  last_sync_at        TEXT,
  last_sync_error     TEXT,
  access_token        TEXT NOT NULL UNIQUE,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE INDEX idx_shipments_status ON shipments(status);

CREATE TABLE shipment_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id  INTEGER NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  status       TEXT NOT NULL,
  note         TEXT,
  actor        TEXT NOT NULL,
  source       TEXT NOT NULL CHECK (source IN ('manual','sweettracker','system')),
  created_at   TEXT NOT NULL
);
CREATE INDEX idx_shipment_events_shipment ON shipment_events(shipment_id, id);

CREATE TABLE post_submissions (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  participation_id   INTEGER NOT NULL REFERENCES participations(id) ON DELETE CASCADE,
  url                TEXT NOT NULL,
  platform           TEXT NOT NULL,
  status             TEXT NOT NULL CHECK (status IN ('submitted','auto_pass','auto_fail','approved','rejected')),
  reachable          INTEGER NOT NULL DEFAULT 0,
  public_confirmed   INTEGER NOT NULL DEFAULT 0,
  preview_html       TEXT,
  title              TEXT,
  caption            TEXT,
  hashtags_ok        INTEGER,
  disclosure_ok      INTEGER,
  check_note         TEXT,
  like_count         INTEGER,
  comment_count      INTEGER,
  provider_media_id  TEXT,
  metrics_updated_at TEXT,
  rejection_reason   TEXT,
  deadline_at        TEXT,
  submitted_at       TEXT NOT NULL,
  checked_at         TEXT,
  reviewed_at        TEXT,
  reviewed_by        TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
CREATE INDEX idx_posts_participation ON post_submissions(participation_id, id);

CREATE TABLE notifications (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  participation_id  INTEGER REFERENCES participations(id) ON DELETE CASCADE,
  influencer_id     INTEGER REFERENCES influencers(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL,
  title             TEXT NOT NULL,
  body              TEXT NOT NULL,
  mail_mode         TEXT,
  read_at           TEXT,
  created_at        TEXT NOT NULL
);

CREATE TABLE social_connections (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  influencer_id      INTEGER NOT NULL REFERENCES influencers(id) ON DELETE CASCADE,
  provider           TEXT NOT NULL CHECK (provider IN ('instagram','threads')),
  provider_user_id   TEXT,
  username           TEXT,
  account_kind       TEXT,
  access_token_enc   TEXT NOT NULL,
  token_expires_at   TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  UNIQUE (influencer_id, provider)
);
`,
  },
  {
    id: 4,
    name: 'role_accounts_open_campaigns',
    keepsOlderBackupsRestorable: true,
    sql: /* sql */ `
ALTER TABLE campaigns ADD COLUMN is_open INTEGER NOT NULL DEFAULT 0;
ALTER TABLE campaigns ADD COLUMN alcohol INTEGER NOT NULL DEFAULT 0;
ALTER TABLE participations ADD COLUMN apply_followers INTEGER;
ALTER TABLE participations ADD COLUMN ad_consent INTEGER;
ALTER TABLE participations ADD COLUMN age_confirmed INTEGER;

CREATE TABLE influencer_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  influencer_id INTEGER UNIQUE REFERENCES influencers(id),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  phone TEXT,
  recipient_name TEXT,
  address1 TEXT,
  address2 TEXT,
  memo TEXT,
  instagram TEXT,
  youtube TEXT,
  blog TEXT,
  threads TEXT,
  followers INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  reset_token TEXT,
  reset_expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE advertiser_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  advertiser_id INTEGER UNIQUE REFERENCES advertisers(id),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  company_name TEXT,
  business_number TEXT,
  contact_name TEXT,
  phone TEXT,
  tax_email TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  invite_token TEXT,
  invite_expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE admin_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`,
  },
  {
    id: 5,
    name: 'simfle_sheets_metrics_posts',
    keepsOlderBackupsRestorable: true,
    sql: /* sql */ `
ALTER TABLE campaign_requests ADD COLUMN intake_source TEXT NOT NULL DEFAULT 'apply';
ALTER TABLE campaign_requests ADD COLUMN budget_label TEXT;
ALTER TABLE campaign_requests ADD COLUMN shorts_label TEXT;
ALTER TABLE post_submissions ADD COLUMN review_state TEXT NOT NULL DEFAULT 'submitted';

CREATE TABLE ad_keywords (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  country TEXT NOT NULL CHECK (country IN ('KR','BR')),
  keyword TEXT NOT NULL,
  category TEXT,
  collected_on TEXT,
  ads INTEGER,
  accounts INTEGER,
  collab INTEGER,
  brand INTEGER,
  source_file TEXT,
  imported_at TEXT NOT NULL,
  UNIQUE (country, keyword)
);

CREATE TABLE ad_influencers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  country TEXT NOT NULL CHECK (country IN ('KR','BR')),
  keyword TEXT NOT NULL,
  handle TEXT NOT NULL,
  profile_url TEXT NOT NULL DEFAULT '',
  contact TEXT,
  followers TEXT,
  brand TEXT,
  ad_library_url TEXT NOT NULL DEFAULT '',
  landing_url TEXT,
  type TEXT,
  collected_on TEXT,
  source_file TEXT,
  imported_at TEXT NOT NULL,
  UNIQUE (country, keyword, profile_url, ad_library_url)
);
CREATE INDEX idx_ad_influencers_match ON ad_influencers(country, keyword);

CREATE TABLE analyze_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  country TEXT NOT NULL,
  host TEXT NOT NULL,
  title TEXT,
  matched_keyword TEXT
);
CREATE INDEX idx_analyze_requests_ip ON analyze_requests(ip_hash, created_at);

CREATE TABLE metric_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  advertiser_id INTEGER NOT NULL REFERENCES advertisers(id),
  campaign_ref TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('campaign','adset','ad')),
  date TEXT NOT NULL,
  spend REAL NOT NULL,
  roas REAL,
  cpc REAL,
  cost_per_result REAL,
  purchases REAL,
  source TEXT NOT NULL CHECK (source IN ('csv','manual','meta_api')),
  imported_at TEXT NOT NULL
);
CREATE INDEX idx_metric_snapshots_adv ON metric_snapshots(advertiser_id, date);
`,
  },
]

/**
 * schema_version 이 from 인 백업을 지금 DB 구조에 그대로 복원할 수 있는지.
 * 같은 버전이거나, 그 뒤의 마이그레이션이 모두 keepsOlderBackupsRestorable 일 때만 true 입니다.
 */
export function canRestoreBackupFrom(from: number, current: number = LATEST_SCHEMA_VERSION): boolean {
  if (!Number.isInteger(from) || from < 1 || from > current) return false
  return MIGRATIONS.filter((m) => m.id > from && m.id <= current).every((m) => m.keepsOlderBackupsRestorable === true)
}

/** 백업에 담는 테이블 — 외래 키 순서(부모 → 자식)대로 나열합니다. */
export const DATA_TABLES = [
  'advertisers',
  'influencers',
  'campaign_requests',
  'campaigns',
  'participations',
  'automation_jobs',
  'automation_runs',
  'email_drafts',
  'email_send_log',
  'performance_uploads',
  'performance_rows',
  'activity_log',
  'shipments',
  'shipment_events',
  'post_submissions',
  'notifications',
  'social_connections',
  'influencer_accounts',
  'advertiser_accounts',
  'admin_accounts',
  'ad_keywords',
  'ad_influencers',
  'analyze_requests',
  'metric_snapshots',
] as const
export type DataTable = (typeof DATA_TABLES)[number]

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].id
