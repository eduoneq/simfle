/** 053-F04 자동화 실패 추적·재실행 API */
import { Hono } from 'hono'
import { z } from 'zod'
import type { AutomationJobDetailResponse, AutomationListResponse, AutomationPatchResponse, AutomationRunResponse } from '../../shared/automation.js'
import { JOB_STATUSES, JOB_TYPES } from '../../shared/domain.js'
import type { AppContext } from '../context.js'
import { idParam, readJson, readQuery } from '../http.js'
import {
  executeJob,
  getJobCampaign,
  getJobItem,
  jobCounts,
  jobSummary,
  listJobItems,
  listJobRuns,
  retryJob,
  setSimulateFailure,
} from '../services/automation.js'

/** 한 번에 돌려줄 수 있는 최대 건수 (limit) */
const MAX_LIMIT = 1000

/** 빈 값과 'all'(전체 탭)은 필터 없음으로 봅니다. */
const anyValue = (v: unknown) => (v === '' || v === 'all' ? undefined : v)

const listQuery = z.object({
  status: z.preprocess(anyValue, z.enum(JOB_STATUSES, { error: '작업 상태 값이 올바르지 않아요. (pending, running, succeeded, failed 중 하나)' }).optional()),
  type: z.preprocess(anyValue, z.enum(JOB_TYPES, { error: '작업 종류 값이 올바르지 않아요. (folder, form, guide, sheet 중 하나)' }).optional()),
  campaign_id: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce
      .number({ error: '캠페인 번호는 숫자로 입력해 주세요.' })
      .int('캠페인 번호는 정수로 입력해 주세요.')
      .positive('캠페인 번호는 1 이상이어야 해요.')
      .optional(),
  ),
  /** 앞에서부터 몇 건만 받을지 (화면의 '더 보기' 단위). 생략하면 모두 돌려줍니다. */
  limit: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce
      .number({ error: '가져올 건수(limit)는 숫자로 입력해 주세요.' })
      .int('가져올 건수(limit)는 정수로 입력해 주세요.')
      .min(1, '가져올 건수(limit)는 1 이상이어야 해요.')
      .max(MAX_LIMIT, `가져올 건수(limit)는 ${MAX_LIMIT} 이하로 입력해 주세요.`)
      .optional(),
  ),
})

/** 본문이 객체가 아닐 때(null·배열 등)의 안내 */
const BODY_SHAPE_ERROR = { error: '요청 본문 형식이 올바르지 않아요. JSON 객체로 보내 주세요.' }

const patchSchema = z.object(
  {
    simulate_failure: z.boolean({ error: 'simulate_failure 값은 true/false 여야 해요.' }),
  },
  BODY_SHAPE_ERROR,
)

/** 실행·재실행 본문(생략 가능) — 화면이 보고 있던 시도 횟수로 중복 실행(더블클릭·두 탭)을 막습니다. */
const runSchema = z.object(
  {
    expected_attempts: z
      .number({ error: 'expected_attempts 값은 0 이상의 정수여야 해요.' })
      .int('expected_attempts 값은 0 이상의 정수여야 해요.')
      .min(0, 'expected_attempts 값은 0 이상의 정수여야 해요.')
      .optional(),
  },
  BODY_SHAPE_ERROR,
)

export function automationRoutes(ctx: AppContext): Hono {
  const r = new Hono()

  /** 작업 목록(limit 이 있으면 앞에서부터 그만큼) + 상태별 건수(전체) + 필터 범위 요약 */
  r.get('/jobs', (c) => {
    const q = readQuery(c, listQuery)
    const summary = jobSummary(ctx, { campaign_id: q.campaign_id, type: q.type })
    const body: AutomationListResponse = {
      items: listJobItems(ctx, q),
      total: q.status ? summary.counts[q.status] : summary.total,
      counts: jobCounts(ctx),
      summary,
      mode: ctx.automation.mode,
    }
    return c.json(body)
  })

  /** 작업 상세 + 실행 기록(최신 시도부터) + 작업이 기대는 캠페인 정보 */
  r.get('/jobs/:id', (c) => {
    const id = idParam(c)
    const job = getJobItem(ctx, id)
    const body: AutomationJobDetailResponse = { job, runs: listJobRuns(ctx, id), campaign: getJobCampaign(ctx, job) }
    return c.json(body)
  })

  /** 실패한 작업을 같은 내용으로 다시 실행 (본문 { expected_attempts } 를 주면 그사이 실행됐을 때 409 JOB_CHANGED) */
  r.post('/jobs/:id/retry', async (c) => {
    const id = idParam(c)
    const { expected_attempts } = await readJson(c, runSchema)
    await retryJob(ctx, id, '운영자', { expectedAttempts: expected_attempts })
    const body: AutomationRunResponse = { job: getJobItem(ctx, id), runs: listJobRuns(ctx, id) }
    return c.json(body)
  })

  /** 대기 작업 실행 (본문은 재실행과 같음) */
  r.post('/jobs/:id/run', async (c) => {
    const id = idParam(c)
    const { expected_attempts } = await readJson(c, runSchema)
    await executeJob(ctx, id, '운영자', 'run', { expectedAttempts: expected_attempts })
    const body: AutomationRunResponse = { job: getJobItem(ctx, id), runs: listJobRuns(ctx, id) }
    return c.json(body)
  })

  /** 데모 장애 주입 토글 (다음 실행 1회만 실패) */
  r.patch('/jobs/:id', async (c) => {
    const id = idParam(c)
    const { simulate_failure } = await readJson(c, patchSchema)
    setSimulateFailure(ctx, id, simulate_failure, '운영자')
    const body: AutomationPatchResponse = { job: getJobItem(ctx, id) }
    return c.json(body)
  })

  return r
}
