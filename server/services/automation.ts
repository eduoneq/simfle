/**
 * 053-F04 캠페인 자동화 실패 추적·재실행
 *  - 캠페인마다 폴더·신청서·가이드·시트 4개 작업을 둡니다.
 *  - 실행할 때마다 automation_runs 에 시도 기록(성공/실패·사유)을 남깁니다.
 *  - 실패 건은 같은 작업을 다시 실행(재실행)할 수 있고, 결과에 따라 상태가 바뀝니다.
 *  - 메시지 대량 발송 같은 외부 발송은 하지 않습니다.
 *  - 결과는 작업이 여전히 '실행중'일 때만 기록합니다. 그사이 다른 곳(복원·서버 재시작 정리)에서 바뀌었으면
 *    상태·실행 기록을 덮어쓰지 않고 활동 기록만 남긴 뒤 409(JOB_STATE_CHANGED)로 알려 줍니다.
 */
import type { AutomationJobCampaign, AutomationJobItem, AutomationSummary, JobPrecheck } from '../../shared/automation.js'
import { JOB_STATUSES, JOB_STATUS_LABEL, JOB_TYPES, JOB_TYPE_LABEL, campaignCode, type CampaignStatus, type JobStatus, type JobType } from '../../shared/domain.js'
import type { AutomationJob, AutomationRun } from '../../shared/types.js'
import type { Actor, AppContext, AutomationInput } from '../context.js'
import { bool } from '../db.js'
import { errorReason, logRawError } from '../errors.js'
import { AppError, conflict, notFound } from '../http.js'
import { logActivity } from './activity.js'
import { checkRequirements } from './automation-adapters.js'
import { seoulDateString } from './time.js'

interface JobRow {
  id: number
  campaign_id: number
  type: JobType
  status: JobStatus
  attempts: number
  last_error: string | null
  output_url: string | null
  adapter: string
  simulate_failure: number
  last_run_at: string | null
  created_at: string
  updated_at: string
  campaign_name: string
}

const JOB_SELECT = /* sql */ `
  SELECT j.*, c.name AS campaign_name
    FROM automation_jobs j
    JOIN campaigns c ON c.id = j.campaign_id`

const TYPE_ORDER = `CASE j.type WHEN 'folder' THEN 1 WHEN 'form' THEN 2 WHEN 'guide' THEN 3 ELSE 4 END`

/** 서버 재시작으로 끊긴 실행의 실패 사유 */
export const INTERRUPTED_ERROR = '서버가 재시작되어 작업이 중단됐어요. 재실행해 주세요.'

function mapJob(row: JobRow): AutomationJob {
  return {
    id: row.id,
    campaign_id: row.campaign_id,
    campaign_name: row.campaign_name,
    type: row.type,
    status: row.status,
    attempts: row.attempts,
    last_error: row.last_error,
    output_url: row.output_url,
    adapter: 'demo',
    simulate_failure: bool(row.simulate_failure),
    last_run_at: row.last_run_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

function emptyCounts(): Record<JobStatus, number> {
  return Object.fromEntries(JOB_STATUSES.map((s) => [s, 0])) as Record<JobStatus, number>
}

export function createJobsForCampaign(ctx: AppContext, campaignId: number): void {
  const now = ctx.now().toISOString()
  for (const type of JOB_TYPES) {
    ctx.db.run(
      `INSERT OR IGNORE INTO automation_jobs (campaign_id, type, status, adapter, created_at, updated_at)
       VALUES (?, ?, 'pending', ?, ?, ?)`,
      [campaignId, type, ctx.automation.mode, now, now],
    )
  }
}

export function getJob(ctx: Pick<AppContext, 'db'>, id: number): AutomationJob {
  const row = ctx.db.get<JobRow>(`${JOB_SELECT} WHERE j.id = ?`, [id])
  if (!row) throw notFound(`자동화 작업 #${id}`)
  return mapJob(row)
}

/** 실행 기록 — 최신 시도부터 */
export function listJobRuns(ctx: Pick<AppContext, 'db'>, jobId: number): AutomationRun[] {
  return ctx.db
    .all<AutomationRun>('SELECT * FROM automation_runs WHERE job_id = ? ORDER BY attempt DESC, id DESC', [jobId])
    .map((r) => ({ ...r }))
}

export interface JobListFilter {
  status?: JobStatus
  campaign_id?: number
  type?: JobType
  /** 앞에서부터 이만큼만 (화면의 '더 보기' 단위) */
  limit?: number
}

/** 목록 순서: 최근 캠페인부터, 캠페인 안에서는 작업 순서(폴더 → 신청서 → 가이드 → 시트) — 화면 표의 순서와 같아 limit 으로 잘라도 이어집니다. */
export function listJobs(ctx: Pick<AppContext, 'db'>, filter: JobListFilter = {}): AutomationJob[] {
  const where: string[] = []
  const params: Record<string, string | number> = {}
  if (filter.status) {
    where.push('j.status = :status')
    params.status = filter.status
  }
  if (filter.campaign_id) {
    where.push('j.campaign_id = :campaign_id')
    params.campaign_id = filter.campaign_id
  }
  if (filter.type) {
    where.push('j.type = :type')
    params.type = filter.type
  }
  let limit = ''
  if (filter.limit) {
    limit = 'LIMIT :limit'
    params.limit = filter.limit
  }
  return ctx.db
    .all<JobRow>(`${JOB_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY j.campaign_id DESC, ${TYPE_ORDER} ${limit}`, params)
    .map(mapJob)
}

/** 전체 작업 상태별 건수 */
export function jobCounts(ctx: Pick<AppContext, 'db'>): Record<JobStatus, number> {
  const counts = emptyCounts()
  for (const r of ctx.db.all<{ status: JobStatus; n: number }>('SELECT status, COUNT(*) AS n FROM automation_jobs GROUP BY status')) {
    counts[r.status] = r.n
  }
  return counts
}

/* ── 작업 조건 점검·화면용 정보 ─────────────────────────── */

interface CampaignInputRow {
  id: number
  name: string
  product_name: string
  product_url: string
  recruit_deadline: string | null
  guide_content: string | null
  status: CampaignStatus
  company_name: string
}

function loadCampaignInputs(ctx: Pick<AppContext, 'db'>, campaignIds: number[]): Map<number, CampaignInputRow> {
  if (!campaignIds.length) return new Map()
  const rows = ctx.db.all<CampaignInputRow>(
    `SELECT c.id, c.name, c.product_name, c.product_url, c.recruit_deadline, c.guide_content, c.status, a.company_name
       FROM campaigns c
       JOIN advertisers a ON a.id = c.advertiser_id
      WHERE c.id IN (${campaignIds.map(() => '?').join(',')})`,
    campaignIds,
  )
  return new Map(rows.map((r) => [r.id, r]))
}

/** 캠페인별로 이미 성공한 작업의 결과물 주소 (예: 시트는 폴더 결과물이 있어야 함) */
function loadOutputs(ctx: Pick<AppContext, 'db'>, campaignIds: number[]): Map<number, Partial<Record<JobType, string>>> {
  const map = new Map<number, Partial<Record<JobType, string>>>()
  if (!campaignIds.length) return map
  for (const o of ctx.db.all<{ campaign_id: number; type: JobType; output_url: string }>(
    `SELECT campaign_id, type, output_url FROM automation_jobs
      WHERE status = 'succeeded' AND output_url IS NOT NULL AND campaign_id IN (${campaignIds.map(() => '?').join(',')})`,
    campaignIds,
  )) {
    const cur = map.get(o.campaign_id) ?? {}
    cur[o.type] = o.output_url
    map.set(o.campaign_id, cur)
  }
  return map
}

function toCampaignInput(c: CampaignInputRow): AutomationInput['campaign'] {
  return {
    id: c.id,
    name: c.name,
    product_name: c.product_name,
    product_url: c.product_url,
    recruit_deadline: c.recruit_deadline,
    guide_content: c.guide_content,
  }
}

/**
 * 목록·상세용 정보를 덧붙입니다: 캠페인 코드·광고주 이름, 그리고 대기·실패 작업은
 * "지금 캠페인 정보로 다시 실행하면 조건을 통과하는지"(precheck) — 운영자가 무엇을 고쳐야 하는지 보여 주는 데 씁니다.
 */
export function annotateJobs(ctx: Pick<AppContext, 'db' | 'now'>, jobs: AutomationJob[]): AutomationJobItem[] {
  const ids = [...new Set(jobs.map((j) => j.campaign_id))]
  const campaigns = loadCampaignInputs(ctx, ids)
  const outputs = loadOutputs(ctx, ids)
  const today = seoulDateString(ctx.now())
  return jobs.map((j) => {
    const c = campaigns.get(j.campaign_id)
    let precheck: JobPrecheck | null = null
    if (c && (j.status === 'pending' || j.status === 'failed')) {
      const r = checkRequirements({ type: j.type, today, campaign: toCampaignInput(c), outputs: outputs.get(j.campaign_id) ?? {} })
      precheck = r.ok ? { ok: true, field: null, message: null } : { ok: false, field: r.field, message: r.error }
    }
    return { ...j, campaign_code: campaignCode(j.campaign_id), company_name: c?.company_name ?? '', precheck }
  })
}

export function listJobItems(ctx: Pick<AppContext, 'db' | 'now'>, filter: JobListFilter = {}): AutomationJobItem[] {
  return annotateJobs(ctx, listJobs(ctx, filter))
}

export function getJobItem(ctx: Pick<AppContext, 'db' | 'now'>, id: number): AutomationJobItem {
  return annotateJobs(ctx, [getJob(ctx, id)])[0]
}

/** 작업이 기대는 캠페인 정보 (상세 서랍의 "실행 조건") */
export function getJobCampaign(ctx: Pick<AppContext, 'db'>, job: AutomationJob): AutomationJobCampaign {
  const c = loadCampaignInputs(ctx, [job.campaign_id]).get(job.campaign_id)
  if (!c) throw notFound(`캠페인 ${campaignCode(job.campaign_id)}`)
  const folder = ctx.db.get<{ status: JobStatus }>(`SELECT status FROM automation_jobs WHERE campaign_id = ? AND type = 'folder'`, [job.campaign_id])
  return {
    id: c.id,
    code: campaignCode(c.id),
    name: c.name,
    company_name: c.company_name,
    status: c.status,
    recruit_deadline: c.recruit_deadline,
    guide_length: (c.guide_content ?? '').trim().length,
    folder_status: folder?.status ?? null,
  }
}

/** 작업 종류·캠페인 필터를 적용한 범위의 요약 (상태 탭 건수·KPI) */
export function jobSummary(ctx: Pick<AppContext, 'db' | 'now'>, filter: { campaign_id?: number; type?: JobType } = {}): AutomationSummary {
  const where: string[] = []
  const params: Record<string, string | number> = {}
  if (filter.campaign_id) {
    where.push('j.campaign_id = :campaign_id')
    params.campaign_id = filter.campaign_id
  }
  if (filter.type) {
    where.push('j.type = :type')
    params.type = filter.type
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const counts = emptyCounts()
  for (const r of ctx.db.all<{ status: JobStatus; n: number }>(
    `SELECT j.status, COUNT(*) AS n FROM automation_jobs j ${whereSql} GROUP BY j.status`,
    params,
  )) {
    counts[r.status] = r.n
  }
  const agg = ctx.db.get<{ total: number; attempts: number | null; recovered: number | null; failed_campaigns: number }>(
    `SELECT COUNT(*) AS total,
            SUM(j.attempts) AS attempts,
            SUM(CASE WHEN j.status = 'succeeded' AND j.attempts > 1 THEN 1 ELSE 0 END) AS recovered,
            COUNT(DISTINCT CASE WHEN j.status = 'failed' THEN j.campaign_id END) AS failed_campaigns
       FROM automation_jobs j ${whereSql}`,
    params,
  )!
  const since = new Date(ctx.now().getTime() - 24 * 60 * 60 * 1000).toISOString()
  const runs = ctx.db.get<{ n: number | null; last: string | null }>(
    `SELECT SUM(CASE WHEN r.finished_at >= :since THEN 1 ELSE 0 END) AS n, MAX(r.finished_at) AS last
       FROM automation_runs r
       JOIN automation_jobs j ON j.id = r.job_id
      WHERE r.status = 'failed' ${where.length ? `AND ${where.join(' AND ')}` : ''}`,
    { ...params, since },
  )!
  return {
    counts,
    total: agg.total,
    attempts: agg.attempts ?? 0,
    failed_runs_24h: runs.n ?? 0,
    recovered: agg.recovered ?? 0,
    failed_campaigns: agg.failed_campaigns,
    last_failure_at: runs.last,
  }
}

/* ── 실행 ──────────────────────────────────────────────── */

export interface ExecuteOptions {
  /**
   * 화면이 보고 있던 시도 횟수. 지금 횟수와 다르면(그사이 다른 탭·더블클릭으로 이미 실행됨) 409 JOB_CHANGED 로 거절해
   * 오래된 화면의 요청이 같은 작업을 한 번 더 실행하지 않게 합니다. 생략하면 검사하지 않습니다(승인 직후 자동 실행 등).
   */
  expectedAttempts?: number
}

/**
 * 작업 1건 실행. 실행 중 표시 → 어댑터 호출 → 결과 기록 순서로 진행합니다.
 * mode 'run' 은 대기 작업 첫 실행, 'retry' 는 실패 작업 재실행입니다.
 */
export async function executeJob(ctx: AppContext, jobId: number, actor: Actor, mode: 'run' | 'retry', opts: ExecuteOptions = {}): Promise<AutomationJob> {
  // 1) 상태 확인 + 실행중 표시 (동시 재실행 방지)
  const startedAt = ctx.now().toISOString()
  const expected: JobStatus = mode === 'retry' ? 'failed' : 'pending'
  const job = ctx.db.transaction(() => {
    const j = getJob(ctx, jobId)
    if (j.status === 'running') throw conflict('JOB_RUNNING', '이미 실행 중인 작업이에요. 잠시 후 상태를 확인해 주세요.')
    if (j.status === 'succeeded') throw conflict('JOB_SUCCEEDED', '이미 성공한 작업이에요. 다시 실행할 필요가 없어요.')
    if (opts.expectedAttempts !== undefined && opts.expectedAttempts !== j.attempts) {
      throw conflict(
        'JOB_CHANGED',
        `화면을 연 뒤 다른 곳에서 이 작업이 먼저 실행됐어요(지금 ${j.attempts}회차 · ${JOB_STATUS_LABEL[j.status]}). 중복 실행을 막기 위해 이번 요청은 실행하지 않았어요. 최신 기록을 확인한 뒤 필요하면 다시 ${mode === 'retry' ? '재실행' : '실행'}해 주세요.`,
        { status: j.status, attempts: j.attempts },
      )
    }
    if (j.status !== expected) {
      throw mode === 'retry'
        ? conflict('JOB_NOT_FAILED', '실패한 작업만 재실행할 수 있어요. 아직 실행하지 않은 작업은 "실행"을 눌러 주세요.')
        : conflict('JOB_NOT_PENDING', '대기 중인 작업만 실행할 수 있어요. 실패한 작업은 "재실행"을 눌러 주세요.')
    }
    const res = ctx.db.run(`UPDATE automation_jobs SET status = 'running', updated_at = ? WHERE id = ? AND status = ?`, [startedAt, jobId, expected])
    if (res.changes !== 1) throw conflict('JOB_RUNNING', '다른 요청이 먼저 이 작업을 실행했어요. 목록을 새로 고쳐 주세요.')
    return j
  })

  // 2) 어댑터 실행 (트랜잭션 밖 — 외부 호출이 길어져도 DB 잠금을 잡지 않습니다)
  const campaign = loadCampaignInputs(ctx, [job.campaign_id]).get(job.campaign_id)!
  const outputs = loadOutputs(ctx, [job.campaign_id]).get(job.campaign_id) ?? {}
  const attempt = job.attempts + 1
  let outcome: Awaited<ReturnType<AppContext['automation']['run']>>
  try {
    outcome = await ctx.automation.run({
      type: job.type,
      attempt,
      simulateFailure: job.simulate_failure,
      today: seoulDateString(ctx.now()),
      campaign: toCampaignInput(campaign),
      outputs,
    })
  } catch (err) {
    // 원문(내부 경로·스택)은 서버 로그에만 남기고, 화면에는 이유만 보여 줍니다.
    logRawError(`자동화 작업 #${jobId} 실행 중 예외`, err)
    outcome = { ok: false, error: `자동화 실행 중 예기치 않은 오류가 발생했어요(${errorReason(err)}). 잠시 후 재실행해 주세요.` }
  }

  // 3) 결과 기록 — 작업이 여전히 '실행중'일 때만
  const finishedAt = ctx.now().toISOString()
  const label = JOB_TYPE_LABEL[job.type]
  const verb = mode === 'retry' ? `재실행(${attempt}회차)` : '실행'
  const applied = ctx.db.transaction(() => {
    const res = ctx.db.run(
      `UPDATE automation_jobs
          SET status = :status, attempts = :attempt, last_error = :last_error,
              output_url = COALESCE(:output_url, output_url), last_run_at = :finished, updated_at = :finished,
              simulate_failure = CASE WHEN :used_simulation = 1 THEN 0 ELSE simulate_failure END
        WHERE id = :id AND status = 'running'`,
      {
        id: jobId,
        status: outcome.ok ? 'succeeded' : 'failed',
        attempt,
        last_error: outcome.ok ? null : outcome.error,
        output_url: outcome.ok ? outcome.outputUrl : null,
        finished: finishedAt,
        // 데모 장애 주입은 1회용입니다(일시 장애 흉내). 한 번 실패시키면 자동으로 꺼집니다.
        used_simulation: job.simulate_failure ? 1 : 0,
      },
    )
    if (res.changes !== 1) {
      // 그사이 다른 곳에서 작업 상태가 바뀜 — "시도 횟수 = 실행 기록 수" 를 지키려고 실행 기록·상태는 건드리지 않고 활동 기록만 남깁니다.
      const now = ctx.db.get<{ status: JobStatus; attempts: number }>('SELECT status, attempts FROM automation_jobs WHERE id = ?', [jobId]) ?? null
      logActivity(ctx, {
        entityType: 'automation_job',
        entityId: jobId,
        action: 'job.result_unapplied',
        actor,
        message: `[${job.campaign_name}] ${label} 작업 ${verb} 결과(${outcome.ok ? '성공' : `실패: ${outcome.error}`})는 기록하지 않았어요. 실행하는 사이 작업 상태가 바뀌었어요(${now ? `지금 ${now.attempts}회차 · ${JOB_STATUS_LABEL[now.status]}` : '작업이 없어짐'})`,
        meta: { campaign_id: job.campaign_id, attempt, outcome: outcome.ok ? 'succeeded' : 'failed', current_status: now?.status ?? null },
      })
      return { ok: false as const, now }
    }
    ctx.db.insert(
      `INSERT INTO automation_runs (job_id, attempt, status, error, output_url, triggered_by, started_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [jobId, attempt, outcome.ok ? 'succeeded' : 'failed', outcome.ok ? null : outcome.error, outcome.ok ? outcome.outputUrl : null, actor, startedAt, finishedAt],
    )
    logActivity(ctx, {
      entityType: 'automation_job',
      entityId: jobId,
      action: outcome.ok ? 'job.succeeded' : 'job.failed',
      actor,
      message: outcome.ok
        ? `[${job.campaign_name}] ${label} 작업 ${verb}에 성공했어요.`
        : `[${job.campaign_name}] ${label} 작업 ${verb}에 실패했어요: ${outcome.error}`,
      meta: { campaign_id: job.campaign_id, attempt },
    })
    return { ok: true as const, now: null }
  })
  if (!applied.ok) {
    throw conflict(
      'JOB_STATE_CHANGED',
      `실행하는 사이 다른 곳에서 작업 상태가 바뀌어(${applied.now ? `지금 ${applied.now.attempts}회차 · ${JOB_STATUS_LABEL[applied.now.status]}` : '작업이 없어짐'}) 이번 결과(${outcome.ok ? '성공' : '실패'})는 기록하지 않았어요. 최신 기록을 확인한 뒤 필요하면 다시 실행해 주세요.`,
      { outcome: outcome.ok ? 'succeeded' : 'failed', status: applied.now?.status ?? null, attempts: applied.now?.attempts ?? null },
    )
  }
  return getJob(ctx, jobId)
}

export function retryJob(ctx: AppContext, jobId: number, actor: Actor = '운영자', opts: ExecuteOptions = {}): Promise<AutomationJob> {
  return executeJob(ctx, jobId, actor, 'retry', opts)
}

/** 캠페인의 대기 작업을 순서대로(폴더→신청서→가이드→시트) 실행합니다. */
export async function runPendingJobs(ctx: AppContext, campaignId: number, actor: Actor): Promise<AutomationJob[]> {
  const pending = listJobs(ctx, { campaign_id: campaignId, status: 'pending' })
  for (const job of pending) {
    try {
      await executeJob(ctx, job.id, actor, 'run')
    } catch (err) {
      // 목록을 읽은 뒤 다른 요청이 먼저 실행한 작업은 건너뛰고 나머지를 이어서 실행합니다.
      if (err instanceof AppError && err.status === 409) continue
      throw err
    }
  }
  return listJobs(ctx, { campaign_id: campaignId })
}

/** 데모 전용: 다음 실행 1회를 일부러 실패시켜(일시 장애) 재실행 흐름을 확인합니다. */
export function setSimulateFailure(ctx: AppContext, jobId: number, value: boolean, actor: Actor = '운영자'): AutomationJob {
  return ctx.db.transaction(() => {
    const job = getJob(ctx, jobId)
    if (job.simulate_failure === value) return job
    if (value && job.status === 'succeeded') {
      throw conflict('JOB_SUCCEEDED', '이미 성공한 작업은 다시 실행하지 않으므로 장애를 주입할 수 없어요.')
    }
    ctx.db.run('UPDATE automation_jobs SET simulate_failure = ?, updated_at = ? WHERE id = ?', [value ? 1 : 0, ctx.now().toISOString(), jobId])
    logActivity(ctx, {
      entityType: 'automation_job',
      entityId: jobId,
      action: 'job.simulate_failure',
      actor,
      message: `[${job.campaign_name}] ${JOB_TYPE_LABEL[job.type]} 작업 실패 연습(데모)을 ${value ? '켰어요' : '껐어요'}.`,
      meta: { campaign_id: job.campaign_id, simulate_failure: value },
    })
    return getJob(ctx, jobId)
  })
}

/**
 * 서버가 실행 도중 멈췄다면 '실행중'으로 남은 작업을 실패로 돌려 재실행할 수 있게 합니다.
 * 끊긴 시도도 실행 기록(실패)으로 남겨 "시도 횟수 = 실행 기록 수"가 유지되게 합니다.
 */
export function recoverInterruptedJobs(ctx: AppContext): number {
  return ctx.db.transaction(() => {
    const now = ctx.now().toISOString()
    const stuck = ctx.db.all<JobRow>(`${JOB_SELECT} WHERE j.status = 'running' ORDER BY j.id`)
    for (const row of stuck) {
      const attempt = row.attempts + 1
      ctx.db.run(
        `UPDATE automation_jobs
            SET status = 'failed', attempts = ?, last_error = ?, last_run_at = ?, updated_at = ?
          WHERE id = ? AND status = 'running'`,
        [attempt, INTERRUPTED_ERROR, now, now, row.id],
      )
      ctx.db.insert(
        `INSERT INTO automation_runs (job_id, attempt, status, error, output_url, triggered_by, started_at, finished_at)
         VALUES (?, ?, 'failed', ?, NULL, '시스템', ?, ?)`,
        [row.id, attempt, INTERRUPTED_ERROR, row.updated_at, now],
      )
      logActivity(ctx, {
        entityType: 'automation_job',
        entityId: row.id,
        action: 'job.interrupted',
        actor: '시스템',
        message: `[${row.campaign_name}] ${JOB_TYPE_LABEL[row.type]} 작업이 서버 재시작으로 중단돼 실패로 기록했어요. 재실행해 주세요.`,
        meta: { campaign_id: row.campaign_id, attempt },
      })
    }
    return stuck.length
  })
}
