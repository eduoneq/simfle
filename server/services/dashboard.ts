/**
 * 운영 대시보드 요약 · 연동 상태(설정) 조회.
 * 모든 값은 DB 에서 바로 셉니다(읽기 전용). 상태를 바꾸지 않으므로 활동 기록도 남기지 않습니다.
 */
import {
  EMAIL_STATUS_LABEL,
  JOB_STATUSES,
  JOB_TYPES,
  JOB_TYPE_DESCRIPTION,
  JOB_TYPE_LABEL,
  OUT_OF_SCOPE,
  PARTICIPATION_STAGE_LABEL,
  REQUEST_STATUS_LABEL,
  type EmailTemplate,
  type EntityType,
  type JobStatus,
  type JobType,
  type MailMode,
} from '../../shared/domain.js'
import {
  AUTOMATION_ADAPTER_NOTE,
  DASHBOARD_ACTIVITY_LIMIT,
  DASHBOARD_CAMPAIGN_LIMIT,
  DASHBOARD_PARTICIPANT_LIMIT,
  SCOPE_DEPENDENCIES,
  type DashboardCampaignProgress,
  type DashboardKpis,
  type DashboardParticipant,
  type DashboardResponse,
  type DashboardTodo,
  type SettingsResponse,
} from '../../shared/dashboard.js'
import { hasBatchim, josa } from '../../shared/text.js'
import type { ActivityEntry } from '../../shared/types.js'
import { SESSION_TTL_HOURS } from '../auth.js'
import type { AppContext } from '../context.js'
import { DATA_TABLES, LATEST_SCHEMA_VERSION, type DataTable } from '../migrations.js'
import { mapActivity } from './activity.js'
import { mailPassUnreadable, mailSource } from './site-settings.js'
import { readSeedState } from './app-meta.js'
import { integrationFlags } from './fulfillment.js'
import { getCampaign } from './campaigns.js'

type Ctx = Pick<AppContext, 'db' | 'now' | 'config' | 'mailer' | 'automation'>

const ACTIVE_CAMPAIGN = `('recruiting','in_progress')`
const DAY_MS = 86_400_000

/** 설명 문장 속 숫자 — 화면의 다른 숫자처럼 천 단위 쉼표(1,602) */
const num = (n: number) => n.toLocaleString('ko-KR')

/* ── KPI ───────────────────────────────────────────────── */

export function dashboardKpis(ctx: Pick<AppContext, 'db' | 'now'>): DashboardKpis {
  const since7d = new Date(ctx.now().getTime() - 7 * DAY_MS).toISOString()
  return ctx.db.get<DashboardKpis>(
    `SELECT
       (SELECT COUNT(*) FROM campaign_requests WHERE status = 'reviewing') AS requests_reviewing,
       (SELECT COUNT(*) FROM campaign_requests WHERE created_at >= :since7d) AS requests_submitted_7d,
       (SELECT COUNT(*) FROM campaigns WHERE status IN ${ACTIVE_CAMPAIGN}) AS campaigns_active,
       (SELECT COUNT(*) FROM campaigns WHERE status = 'recruiting') AS campaigns_recruiting,
       (SELECT COUNT(*) FROM campaigns WHERE status = 'in_progress') AS campaigns_in_progress,
       (SELECT COUNT(*) FROM participations p JOIN campaigns c ON c.id = p.campaign_id
         WHERE c.status IN ${ACTIVE_CAMPAIGN} AND p.stage <> 'dropped') AS participants_active,
       (SELECT COUNT(*) FROM participations p JOIN campaigns c ON c.id = p.campaign_id
         WHERE c.status IN ${ACTIVE_CAMPAIGN} AND p.stage IN ('upload_confirmed','settled')) AS uploads_confirmed,
       (SELECT COUNT(*) FROM automation_jobs WHERE status = 'failed') AS jobs_failed,
       (SELECT COUNT(*) FROM email_drafts WHERE status = 'draft') AS emails_awaiting_approval,
       (SELECT COUNT(*) FROM email_drafts WHERE status = 'approved') AS emails_ready_to_send,
       (SELECT COUNT(*) FROM email_drafts WHERE status = 'failed') AS emails_failed`,
    { since7d },
  )!
}

/* ── 오늘 처리할 일 ────────────────────────────────────── */
/*
 * 제목의 상태 이름은 각 화면의 배지·탭과 같은 말(shared/domain.ts 라벨)을 씁니다.
 *  요청 '검토 중' · 메일 '초안'/'보내기 확정'/'실패' · 자동화 '실패' · 참여 단계 '콘텐츠 검수'
 * 설명(detail)은 해요체 한 문장으로 씁니다. (예: "가장 오래된 펫앤조이 '저자극 강아지 샴푸' 요청이 2일째 기다리고 있어요")
 */

/** 경과 시간 → '2일째' / '5시간째' / '12분째' / '방금' */
export function elapsedLabel(fromIso: string, now: Date): string {
  const ms = Math.max(0, now.getTime() - new Date(fromIso).getTime())
  const days = Math.floor(ms / DAY_MS)
  if (days >= 1) return `${days}일째`
  const hours = Math.floor(ms / 3_600_000)
  if (hours >= 1) return `${hours}시간째`
  const minutes = Math.floor(ms / 60_000)
  return minutes >= 1 ? `${minutes}분째` : '방금'
}

/**
 * 자동화 실패 사유를 짧은 이름으로 묶습니다. (오늘 처리할 일의 '주요 사유')
 * 어댑터(server/services/automation-adapters.ts)의 실패 문장을 기준으로 하며, 모르는 문장은 첫 구절을 씁니다.
 */
const FAILURE_REASONS: Array<[RegExp, string]> = [
  [/데모 장애 주입|실패 연습|시간 초과|응답하지 않(?:습니다|아요)/, '외부 서비스 응답 없음'],
  [/가이드 본문이 비어/, '가이드 본문 없음'],
  [/가이드 본문이 너무 짧/, '가이드 본문 부족'],
  [/모집 마감일이 없어/, '모집 마감일 없음'],
  [/모집 마감일.*지났/, '모집 마감일 지남'],
  [/캠페인 폴더가 아직 없/, '캠페인 폴더 먼저 필요'],
  [/폴더 이름으로 쓸 수 없는 문자|캠페인 이름이 비어/, '캠페인 이름 확인 필요'],
  [/서버가 재시작/, '서버 재시작으로 중단'],
]

export function failureReasonLabel(error: string | null): string {
  if (!error?.trim()) return '사유 미기록'
  for (const [re, label] of FAILURE_REASONS) if (re.test(error)) return label
  const first = error.trim().split(/[.。(]/)[0].trim()
  return first.length > 24 ? `${first.slice(0, 23)}…` : first || '기타 오류'
}

const TEMPLATE_SHORT: Record<EmailTemplate, string> = {
  request_approved: '수락 안내',
  request_rejected: '검토 결과 안내',
  influencer_offer: '캠페인 제안',
  custom: '직접 작성',
}

const JOB_ORDER: Record<JobType, number> = { folder: 0, form: 1, guide: 2, sheet: 3 }

function requestsTodo(ctx: Pick<AppContext, 'db' | 'now'>, count: number): DashboardTodo {
  const oldest = ctx.db.get<{ created_at: string; product_name: string; company_name: string }>(
    `SELECT r.created_at, r.product_name, a.company_name
       FROM campaign_requests r JOIN advertisers a ON a.id = r.advertiser_id
      WHERE r.status = 'reviewing' ORDER BY r.created_at ASC, r.id ASC LIMIT 1`,
  )
  let detail: string | null = null
  if (oldest) {
    const waited = elapsedLabel(oldest.created_at, ctx.now())
    const who = `${oldest.company_name} '${oldest.product_name}'`
    detail = waited === '방금' ? `${who} 요청이 방금 들어왔어요` : `${count > 1 ? '가장 오래된 ' : ''}${who} 요청이 ${waited} 기다리고 있어요`
  }
  return { key: 'requests_reviewing', title: `${REQUEST_STATUS_LABEL.reviewing} 요청`, count, unit: '건', href: '/admin/requests', tone: 'amber', detail }
}

function jobsTodo(ctx: Pick<AppContext, 'db'>, count: number): DashboardTodo {
  const rows = ctx.db.all<{ type: JobType; last_error: string | null; campaign_id: number }>(
    `SELECT type, last_error, campaign_id FROM automation_jobs WHERE status = 'failed'`,
  )
  // 사유별 건수 (같은 건수면 작업 순서: 폴더 → 신청서 → 가이드 → 시트)
  const reasons = new Map<string, { n: number; order: number }>()
  for (const r of rows) {
    const label = failureReasonLabel(r.last_error)
    const cur = reasons.get(label)
    if (cur) {
      cur.n++
      cur.order = Math.min(cur.order, JOB_ORDER[r.type] ?? 9)
    } else reasons.set(label, { n: 1, order: JOB_ORDER[r.type] ?? 9 })
  }
  const ranked = [...reasons.entries()].sort((a, b) => b[1].n - a[1].n || a[1].order - b[1].order).map(([label]) => label)
  const campaigns = new Set(rows.map((r) => r.campaign_id)).size
  let detail: string | null = null
  if (ranked.length) {
    const reasons = `${ranked.slice(0, 2).join(', ')}${ranked.length > 2 ? ` 외 ${num(ranked.length - 2)}가지` : ''}`
    const main = `주요 사유는 ${reasons}${hasBatchim(reasons) ? '이에요' : '예요'}`
    detail = campaigns > 1 ? `캠페인 ${num(campaigns)}개에서 실패했고, ${main}` : main
  }
  return { key: 'jobs_failed', title: '자동화 실패', count, unit: '건', href: '/admin/automation?status=failed', tone: 'red', detail }
}

function awaitingApprovalTodo(ctx: Pick<AppContext, 'db' | 'now'>, count: number): DashboardTodo {
  const rows = ctx.db.all<{ template: EmailTemplate; n: number; oldest: string }>(
    `SELECT template, COUNT(*) AS n, MIN(updated_at) AS oldest FROM email_drafts WHERE status = 'draft' GROUP BY template ORDER BY n DESC, template`,
  )
  const list = rows.map((r) => `${TEMPLATE_SHORT[r.template] ?? r.template} ${num(r.n)}건`).join(', ')
  const oldest = rows.map((r) => r.oldest).sort()[0]
  let detail: string | null = null
  if (list) {
    const waited = oldest && ctx.now().getTime() - new Date(oldest).getTime() >= DAY_MS ? elapsedLabel(oldest, ctx.now()) : null
    detail = waited
      ? `${josa(list, '이/가')} 보내기 확정을 기다리고 있고, 가장 오래된 초안은 ${waited}${hasBatchim(waited) ? '이에요' : '예요'}`
      : `${josa(list, '이/가')} 보내기 확정을 기다리고 있어요`
  }
  return {
    key: 'emails_awaiting_approval',
    title: `${EMAIL_STATUS_LABEL.draft} 메일`,
    count,
    unit: '건',
    href: '/admin/emails?tab=draft',
    tone: 'amber',
    detail,
  }
}

function readyToSendTodo(mode: MailMode, count: number): DashboardTodo {
  return {
    key: 'emails_ready_to_send',
    // 메일 화면의 '보내기 확정' 탭 — 확정만 끝나고 아직 보내지 않은 메일
    title: `${EMAIL_STATUS_LABEL.approved} 메일`,
    count,
    unit: '건',
    href: '/admin/emails?tab=approved',
    tone: 'blue',
    detail:
      mode === 'smtp'
        ? '확정한 내용 그대로 실제 메일로 1건씩 보내 주세요'
        : '데모 발송이라 1건씩 보내도 실제 메일은 나가지 않아요',
  }
}

function emailsFailedTodo(ctx: Pick<AppContext, 'db'>, count: number): DashboardTodo {
  // PostgreSQL 에는 sum(boolean) 이 없어 비교식 대신 CASE 로 셉니다(SQLite 와 결과 같음).
  const row = ctx.db.get<{ permanent: number; temporary: number }>(
    `SELECT COALESCE(SUM(CASE WHEN error_permanent = 1 THEN 1 ELSE 0 END), 0) AS permanent,
            COALESCE(SUM(CASE WHEN error_permanent = 0 THEN 1 ELSE 0 END), 0) AS temporary
       FROM email_drafts WHERE status = 'failed'`,
  )!
  const permanent = `수신 거부 ${num(row.permanent)}건은 주소나 내용을 고쳐야`
  const temporary = `일시 실패 ${num(row.temporary)}건은 다시 보낼 수 있어요`
  const detail =
    row.permanent && row.temporary
      ? `${permanent} 하고, ${temporary}`
      : row.permanent
        ? `${permanent} 다시 보낼 수 있어요`
        : row.temporary
          ? temporary
          : null
  return {
    key: 'emails_failed',
    title: `${EMAIL_STATUS_LABEL.failed} 메일`,
    count,
    unit: '건',
    href: '/admin/emails?tab=failed',
    tone: 'red',
    detail,
  }
}

function contentReviewTodo(ctx: Pick<AppContext, 'db'>): DashboardTodo | null {
  const rows = ctx.db.all<{ campaign_id: number; company_name: string; n: number }>(
    `SELECT c.id AS campaign_id, a.company_name, COUNT(*) AS n
       FROM participations p
       JOIN campaigns c ON c.id = p.campaign_id
       JOIN advertisers a ON a.id = c.advertiser_id
      WHERE p.stage = 'content_review' AND c.status IN ${ACTIVE_CAMPAIGN}
      GROUP BY c.id, a.company_name ORDER BY n DESC, c.id`,
  )
  const count = rows.reduce((s, r) => s + r.n, 0)
  if (!count) return null
  const who = rows.slice(0, 3).map((r) => `${r.company_name} ${num(r.n)}명`).join(', ')
  const more = rows.length > 3 ? ` 외 캠페인 ${num(rows.length - 3)}개` : ''
  return {
    key: 'participants_content_review',
    title: `${PARTICIPATION_STAGE_LABEL.content_review} 단계 참여자`,
    count,
    unit: '명',
    href: rows.length === 1 ? `/admin/campaigns/${rows[0].campaign_id}` : '/admin/campaigns',
    tone: 'orange',
    detail: `${who}${more}의 콘텐츠를 검수하고, 게시되면 게시물 주소를 등록해 주세요`,
  }
}

export function dashboardTodo(ctx: Pick<AppContext, 'db' | 'now' | 'mailer'>, kpis: DashboardKpis): DashboardTodo[] {
  const items: Array<DashboardTodo | null> = [
    kpis.requests_reviewing ? requestsTodo(ctx, kpis.requests_reviewing) : null,
    kpis.jobs_failed ? jobsTodo(ctx, kpis.jobs_failed) : null,
    kpis.emails_awaiting_approval ? awaitingApprovalTodo(ctx, kpis.emails_awaiting_approval) : null,
    kpis.emails_ready_to_send ? readyToSendTodo(ctx.mailer.mode, kpis.emails_ready_to_send) : null,
    kpis.emails_failed ? emailsFailedTodo(ctx, kpis.emails_failed) : null,
    contentReviewTodo(ctx),
  ]
  return items.filter((t): t is DashboardTodo => t !== null)
}

/* ── 캠페인별 진행 현황 ───────────────────────────────── */

export function campaignProgress(ctx: Pick<AppContext, 'db'>): { items: DashboardCampaignProgress[]; more: number } {
  // 진행중 먼저, 같은 상태 안에서는 캠페인 목록과 같은 순서(최근 개설 순: created_at DESC, id DESC).
  // 캠페인이 수천 개여도 빠르도록 번호만 정렬해 고르고, 보여 줄 캠페인만 캠페인 화면과 같은 모양(getCampaign)으로 읽습니다.
  const activeIds = ctx.db
    .all<{ id: number }>(
      `SELECT id FROM campaigns WHERE status IN ${ACTIVE_CAMPAIGN}
        ORDER BY CASE status WHEN 'in_progress' THEN 0 ELSE 1 END, created_at DESC, id DESC`,
    )
    .map((r) => r.id)
  const shown = activeIds.slice(0, DASHBOARD_CAMPAIGN_LIMIT).map((id) => getCampaign(ctx, id))
  const sampleIds = new Set(
    shown.length
      ? ctx.db
          .all<{ id: number }>(
            `SELECT c.id FROM campaigns c JOIN advertisers a ON a.id = c.advertiser_id
              WHERE a.is_sample = 1 AND c.id IN (${shown.map(() => '?').join(',')})`,
            shown.map((c) => c.id),
          )
          .map((r) => r.id)
      : [],
  )
  const items = shown.map((campaign) => {
    const recent = ctx.db.all<DashboardParticipant>(
      `SELECT p.id, p.influencer_id, i.handle, i.display_name, i.platform, p.stage, p.updated_at
         FROM participations p JOIN influencers i ON i.id = p.influencer_id
        WHERE p.campaign_id = ?
        ORDER BY p.updated_at DESC, p.id DESC
        LIMIT ?`,
      [campaign.id, DASHBOARD_PARTICIPANT_LIMIT],
    )
    return {
      campaign,
      is_sample: sampleIds.has(campaign.id),
      recent_participants: recent.map((p) => ({ ...p })),
    }
  })
  return { items, more: activeIds.length - shown.length }
}

/* ── 활동 기록 ─────────────────────────────────────────── */

type ActivityRow = Parameters<typeof mapActivity>[0]

/**
 * 활동 기록 — 일어난 시각(created_at) 최신순, 같은 시각이면 나중에 남긴 기록이 먼저입니다.
 * 운영 중에는 기록 순서(id)와 같고, 샘플 데이터처럼 과거 시각으로 넣은 기록이 섞여도 시간 순서가 맞게 보입니다.
 * (대상별 필터는 services/activity.ts 의 listActivity 와 같습니다)
 */
export function listRecentActivity(
  ctx: Pick<AppContext, 'db'>,
  filter: { entityType?: EntityType; entityId?: number; limit: number },
): ActivityEntry[] {
  const where: string[] = []
  const params: Record<string, string | number> = { limit: Math.min(Math.max(filter.limit, 1), 500) }
  if (filter.entityType) {
    where.push('entity_type = :entity_type')
    params.entity_type = filter.entityType
  }
  if (filter.entityId !== undefined) {
    where.push('entity_id = :entity_id')
    params.entity_id = filter.entityId
  }
  return ctx.db
    .all<ActivityRow>(
      `SELECT * FROM activity_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id DESC LIMIT :limit`,
      params,
    )
    .map(mapActivity)
}

function sampleCounts(ctx: Pick<AppContext, 'db'>): { advertisers: number; influencers: number } {
  return ctx.db.get<{ advertisers: number; influencers: number }>(
    `SELECT (SELECT COUNT(*) FROM advertisers WHERE is_sample = 1) AS advertisers,
            (SELECT COUNT(*) FROM influencers WHERE is_sample = 1) AS influencers`,
  )!
}

export function getDashboard(ctx: Ctx): DashboardResponse {
  const kpis = dashboardKpis(ctx)
  const progress = campaignProgress(ctx)
  return {
    kpis,
    todo: dashboardTodo(ctx, kpis),
    campaign_progress: progress.items,
    campaign_progress_more: progress.more,
    recent_activity: listRecentActivity(ctx, { limit: DASHBOARD_ACTIVITY_LIMIT }),
    modes: { mail: ctx.mailer.mode, automation: ctx.automation.mode, demo_auth: !ctx.config.adminPassword },
    sample_data: sampleCounts(ctx),
    generated_at: ctx.now().toISOString(),
  }
}

/* ── 연동 상태(설정) ───────────────────────────────────── */

/** 운영자 세션 유지 시간 — server/auth.ts 의 세션 쿠키 유효 기간(SESSION_TTL_HOURS)을 그대로 씁니다. */
export const SESSION_HOURS = SESSION_TTL_HOURS

function mailNote(ctx: Ctx): string {
  const smtp = ctx.config.mail.smtp
  if (ctx.mailer.mode === 'smtp') {
    return '보내기 확정한 메일은 SMTP로 1건씩 실제 발송해요. 배송 완료 안내와 인플루언서 비밀번호 찾기 메일은 확정 없이 바로 나가요. 수신 서버가 거부한 메일은 우회해서 다시 보내지 않아요.'
  }
  // 설정 화면에서 저장한 값이면 화면에서 고치는 방법으로, 환경 변수 값이면 환경 변수 이름으로 안내합니다.
  if (mailSource(ctx) === 'screen') {
    if ((ctx.config.mail.requestedMode ?? ctx.config.mail.mode) === 'smtp') {
      if (!smtp) return '실제 발송을 골랐지만 SMTP 서버 주소가 없어 데모 발송으로 동작해요. 아래 메일 발송 설정에서 SMTP 서버를 넣어 주세요.'
      if (mailPassUnreadable(ctx)) return '저장된 SMTP 비밀번호를 읽을 수 없어(SESSION_SECRET이 바뀜) 데모 발송으로 동작해요. 아래 메일 발송 설정에서 비밀번호를 다시 넣어 주세요.'
      if (!ctx.config.adminPassword) {
        return '실제 발송을 골랐지만 운영자 인증이 꺼져 있어(ADMIN_PASSWORD 없음) 데모 발송으로 동작해요. 인증 없는 콘솔에서는 누구나 메일을 확정하고 보낼 수 있어 실제 발송을 켜지 않아요.'
      }
      return '실제 발송을 골랐지만 데모 발송으로 동작해요. 아래 메일 발송 설정을 확인해 주세요.'
    }
    return '데모 발송: 보내기 확정한 메일을 실제로 보내지 않고 데모 발송함에 기록만 남겨요. 실제로 보내려면 아래 메일 발송 설정에서 발송 방식을 SMTP 실제 발송으로 바꿔 주세요.'
  }
  // MAIL_MODE=smtp 를 요청했지만 데모로 남은 이유를 알려 줍니다.
  if ((ctx.config.mail.requestedMode ?? ctx.config.mail.mode) === 'smtp') {
    if (!smtp) {
      return 'MAIL_MODE=smtp이지만 SMTP_HOST가 없어 데모 발송으로 동작해요. 보내기 확정한 메일은 데모 발송함에 .eml 파일로만 저장돼요. 실제로 보내려면 아래 메일 발송 설정에 SMTP 서버를 넣거나 SMTP_HOST 등 환경 변수를 넣고 서버를 다시 시작해 주세요.'
    }
    if (!ctx.config.adminPassword) {
      return 'MAIL_MODE=smtp이지만 운영자 인증이 꺼져 있어(ADMIN_PASSWORD 없음) 데모 발송으로 동작해요. 인증 없는 콘솔에서는 누구나 메일을 확정하고 보낼 수 있어 실제 발송을 켜지 않아요. ADMIN_PASSWORD를 설정한 뒤 서버를 다시 시작해 주세요.'
    }
    return 'MAIL_MODE=smtp이지만 데모 발송으로 동작해요. SMTP 설정을 확인한 뒤 서버를 다시 시작해 주세요.'
  }
  if (smtp) {
    return 'SMTP 서버 주소는 설정되어 있지만 MAIL_MODE가 smtp가 아니어서 데모 발송으로 동작해요. 실제로 보내려면 아래 메일 발송 설정에서 SMTP 실제 발송을 고르거나 MAIL_MODE=smtp로 바꾼 뒤 서버를 다시 시작해 주세요.'
  }
  return '데모 발송: 보내기 확정한 메일을 실제로 보내지 않고 데모 발송함에 .eml 파일로 저장해요. 실제로 보내려면 아래 메일 발송 설정에서 SMTP 서버와 계정을 넣고 SMTP 실제 발송을 고르거나, 서버 환경 변수에 MAIL_MODE=smtp와 SMTP 설정을 넣어 주세요.'
}

export function getSettings(ctx: Ctx, app: { version: string }): SettingsResponse {
  const { config } = ctx
  const smtp = config.mail.smtp
  // 응답에는 SMTP 서버 주소·포트·보안 연결 여부와 계정 설정 여부(참/거짓)만 담습니다. (계정·비밀번호·세션 비밀값·관리자 비밀번호 값은 담지 않음)
  const sentRows = ctx.db.all<{ mode: MailMode | null; n: number }>(
    `SELECT delivery_mode AS mode, COUNT(*) AS n FROM email_drafts WHERE status = 'sent' GROUP BY delivery_mode`,
  )
  const sent: Record<MailMode, number> = { demo: 0, smtp: 0 }
  for (const r of sentRows) if (r.mode === 'demo' || r.mode === 'smtp') sent[r.mode] = r.n

  const jobCounts = new Map<JobType, Record<JobStatus, number>>()
  for (const type of JOB_TYPES) jobCounts.set(type, Object.fromEntries(JOB_STATUSES.map((s) => [s, 0])) as Record<JobStatus, number>)
  for (const r of ctx.db.all<{ type: JobType; status: JobStatus; n: number }>(
    'SELECT type, status, COUNT(*) AS n FROM automation_jobs GROUP BY type, status',
  )) {
    const c = jobCounts.get(r.type)
    if (c && r.status in c) c[r.status] = r.n
  }

  // 테이블 이름은 코드에 정의된 상수(DATA_TABLES)만 씁니다.
  const counts = Object.fromEntries(
    DATA_TABLES.map((t) => [t, ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`)!.n]),
  ) as Record<DataTable, number>

  return {
    app: { name: '053meta', version: app.version, public_base_url: config.publicBaseUrl, host: config.host, trust_proxy: config.trustProxy },
    auth: { demo: !config.adminPassword, session_hours: SESSION_HOURS },
    mail: {
      mode: ctx.mailer.mode,
      requested_mode: config.mail.requestedMode ?? config.mail.mode,
      from: config.mail.from,
      from_name: config.mail.fromName,
      smtp_host: smtp?.host ?? null,
      smtp_port: smtp?.port ?? null,
      smtp_secure: smtp ? smtp.secure : null,
      // 계정이 있는지만 알려 줍니다(값은 담지 않음).
      smtp_auth: smtp ? !!smtp.user : null,
      ready: ctx.mailer.mode === 'smtp' && !!smtp,
      setup_required: (config.mail.requestedMode ?? config.mail.mode) === 'smtp' && ctx.mailer.mode !== 'smtp',
      note: mailNote(ctx),
      source: mailSource(ctx),
      smtp_pass_unreadable: mailPassUnreadable(ctx),
      outbox_dir: config.databaseUrl ? 'PostgreSQL outbox_messages (데모 발송 원문)' : config.outboxDir,
      sent,
    },
    automation: {
      mode: ctx.automation.mode,
      jobs: JOB_TYPES.map((type) => ({
        type,
        label: JOB_TYPE_LABEL[type],
        description: JOB_TYPE_DESCRIPTION[type],
        counts: jobCounts.get(type)!,
      })),
      note: AUTOMATION_ADAPTER_NOTE,
    },
    data: {
      database_path: config.databaseUrl ? 'PostgreSQL (DATABASE_URL, 접속 문자열은 표시하지 않음)' : config.databasePath,
      backup_dir: config.databaseUrl ? 'PostgreSQL backup_objects 테이블' : config.backupDir,
      engine: config.databaseUrl ? 'postgres' : 'sqlite',
      schema_version: ctx.db.schemaVersion(),
      schema_latest: LATEST_SCHEMA_VERSION,
      counts,
      sample_rows: sampleCounts(ctx),
      seed_sample_data: config.seedSampleData,
      seed_state: readSeedState(ctx.db),
    },
    scope: {
      out_of_scope: [...OUT_OF_SCOPE],
      dependencies: [...SCOPE_DEPENDENCIES],
    },
    integrations: integrationFlags({ config }),
  }
}
