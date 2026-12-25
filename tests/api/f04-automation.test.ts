/**
 * 053-F04 캠페인 자동화 실패 추적·재실행 — 검수 기준
 *  "실패 상태와 사유가 보이고, 재실행 후 상태가 바뀌는지 확인된다" (대량 발송은 하지 않음)
 * core-flow.test.ts 의 기본 흐름에 더해 작업 종류별 실패→수정→재실행, 시트의 폴더 의존, 실행/재실행 상태 규칙(409),
 * 실행 기록 순서·실행 주체, 건수·요약, 필터, 데모 장애 주입(1회용), 활동 기록, 중단 작업 복구를 확인합니다.
 */
import { describe, expect, it } from 'vitest'
import type { AutomationJobItem } from '../../shared/automation'
import type { JobType } from '../../shared/domain'
import type { AutomationRun } from '../../shared/types'
import type { AutomationAdapter, AutomationInput } from '../../server/context'
import { createJobsForCampaign, INTERRUPTED_ERROR, recoverInterruptedJobs } from '../../server/services/automation'
import { SIMULATED_FAILURE_ERROR } from '../../server/services/automation-adapters'
import { createTestEnv, sampleRequest, type TestEnv } from '../helpers'

/* ── 도우미 ─────────────────────────────────────────────── */

let phoneSeq = 0

/** 광고주 요청을 넣고 승인합니다. 승인하면 캠페인이 열리고 자동화 4개 작업이 바로 실행됩니다. */
async function approvedCampaign(env: TestEnv, over: Record<string, unknown> = {}): Promise<number> {
  phoneSeq++
  const sub = await env.call('POST', '/api/public/requests', { ...sampleRequest, phone: `010-7000-${String(phoneSeq).padStart(4, '0')}`, ...over })
  expect(sub.status, JSON.stringify(sub.body)).toBe(201)
  const requestId = Number(String(sub.body.code).replace('REQ-', ''))
  const res = await env.call('POST', `/api/admin/requests/${requestId}/approve`, {})
  expect(res.status, JSON.stringify(res.body)).toBe(200)
  return res.body.campaign_id as number
}

/**
 * 자동화가 아직 한 번도 돌지 않은 캠페인 — 승인은 커밋됐지만 실행 전에 서버가 멈춘 경우와 같습니다.
 * (승인하면 곧바로 실행되므로, 작업을 지우고 대기 상태로 다시 만듭니다)
 */
async function pendingCampaign(env: TestEnv, over: Record<string, unknown> = {}): Promise<number> {
  const cid = await approvedCampaign(env, over)
  env.ctx.db.run('DELETE FROM automation_jobs WHERE campaign_id = ?', [cid])
  createJobsForCampaign(env.ctx, cid)
  return cid
}

async function jobsByType(env: TestEnv, cid: number): Promise<Record<JobType, AutomationJobItem>> {
  const res = await env.call('GET', `/api/admin/automation/jobs?campaign_id=${cid}`)
  expect(res.status).toBe(200)
  return Object.fromEntries((res.body.items as AutomationJobItem[]).map((j) => [j.type, j])) as Record<JobType, AutomationJobItem>
}

async function detail(env: TestEnv, jobId: number) {
  const res = await env.call('GET', `/api/admin/automation/jobs/${jobId}`)
  expect(res.status).toBe(200)
  return res.body as { job: AutomationJobItem; runs: AutomationRun[]; campaign: Record<string, unknown> }
}

const retry = (env: TestEnv, id: number) => env.call('POST', `/api/admin/automation/jobs/${id}/retry`)
const run = (env: TestEnv, id: number) => env.call('POST', `/api/admin/automation/jobs/${id}/run`)
const patchCampaign = async (env: TestEnv, cid: number, body: Record<string, unknown>) => {
  const res = await env.call('PATCH', `/api/admin/campaigns/${cid}`, body)
  expect(res.status, JSON.stringify(res.body)).toBe(200)
}
const list = (env: TestEnv, qs = '') => env.call('GET', `/api/admin/automation/jobs${qs ? `?${qs}` : ''}`)

const GUIDE_OK = '세안 후 첫 단계에서 쓰는 장면을 15초 릴스로 보여 주세요. 해시태그 필수.'

/** 실행 결과를 원하는 시점까지 붙잡아 두는 어댑터 — '실행중' 상태를 재현합니다. */
function gatedAdapter(real: AutomationAdapter, only?: JobType) {
  let open!: () => void
  const gate = new Promise<void>((resolve) => (open = resolve))
  const adapter: AutomationAdapter = {
    mode: 'demo',
    async run(input: AutomationInput) {
      if (!only || input.type === only) await gate
      return real.run(input)
    },
  }
  return { adapter, release: () => open() }
}

async function waitForStatus(env: TestEnv, jobId: number, status: string) {
  for (let i = 0; i < 100; i++) {
    const row = env.ctx.db.get<{ status: string }>('SELECT status FROM automation_jobs WHERE id = ?', [jobId])
    if (row?.status === status) return
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error(`작업 #${jobId} 이(가) ${status} 상태가 되지 않았습니다.`)
}

function activity(env: TestEnv, jobId: number) {
  return env.ctx.db.all<{ action: string; actor: string; message: string; meta: string | null }>(
    `SELECT action, actor, message, meta FROM activity_log WHERE entity_type = 'automation_job' AND entity_id = ? ORDER BY id`,
    [jobId],
  )
}

/* ── 작업 종류별 실패 → 원인 수정 → 재실행 ─────────────── */

describe('053-F04 작업 종류별 실패 사유와 재실행', () => {
  it('승인 직후 4개 작업이 폴더→신청서→가이드→시트 순서로 실행되고, 조건이 없는 신청서·가이드는 사유와 함께 실패로 남는다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)

    const res = await list(env, `campaign_id=${cid}`)
    expect(res.body.mode).toBe('demo')
    const items = res.body.items as AutomationJobItem[]
    expect(items.map((j) => j.type)).toEqual(['folder', 'form', 'guide', 'sheet'])
    expect(items.map((j) => j.status)).toEqual(['succeeded', 'failed', 'failed', 'succeeded'])
    for (const j of items) {
      expect(j).toMatchObject({ attempts: 1, adapter: 'demo', campaign_code: 'CMP-0001', company_name: '테스트브랜드', campaign_name: '테스트 수분크림 시딩 캠페인' })
      expect(j.last_run_at).toBe(env.clock.now.toISOString())
    }
    const [folder, form, guide, sheet] = items
    expect(folder.output_url).toBe(`demo://drive/folders/campaign-${cid}`)
    expect(sheet.output_url).toBe(`demo://sheets/campaign-${cid}/participants`)
    expect(form.last_error).toBe('모집 마감일이 없어 신청서를 만들 수 없어요. 캠페인 정보에서 모집 마감일을 입력한 뒤 재실행해 주세요.')
    expect(guide.last_error).toBe('가이드 본문이 비어 있어 가이드 문서를 만들 수 없어요. 캠페인 정보에서 가이드를 작성한 뒤 재실행해 주세요.')
    expect(form.output_url).toBeNull()

    // 지금 다시 실행하면? — 무엇을 고쳐야 하는지 필드로 알려 줍니다(성공한 작업은 점검 없음)
    expect(form.precheck).toEqual({ ok: false, field: 'recruit_deadline', message: form.last_error })
    expect(guide.precheck).toMatchObject({ ok: false, field: 'guide_content' })
    expect(folder.precheck).toBeNull()
    expect(sheet.precheck).toBeNull()

    // 첫 실행은 시스템이 했습니다
    for (const j of items) {
      const d = await detail(env, j.id)
      expect(d.runs).toHaveLength(1)
      expect(d.runs[0]).toMatchObject({ attempt: 1, triggered_by: '시스템', status: j.status === 'succeeded' ? 'succeeded' : 'failed' })
    }
  })

  it('신청서: 마감일 없음 → 지난 마감일 → 미래 마감일로 고치면 사유가 바뀌고 마지막에 성공한다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const { form } = await jobsByType(env, cid)
    expect(form.status).toBe('failed')

    await patchCampaign(env, cid, { recruit_deadline: '2026-11-01' })
    // 재실행 전에도 점검 결과가 새 사유를 알려 줍니다
    expect((await jobsByType(env, cid)).form.precheck).toEqual({
      ok: false,
      field: 'recruit_deadline',
      message: '모집 마감일(2026-11-01)이 이미 지났어요. 마감일을 고친 뒤 재실행해 주세요.',
    })
    const r1 = await retry(env, form.id)
    expect(r1.status).toBe(200)
    expect(r1.body.job).toMatchObject({ status: 'failed', attempts: 2, last_error: '모집 마감일(2026-11-01)이 이미 지났어요. 마감일을 고친 뒤 재실행해 주세요.' })

    await patchCampaign(env, cid, { recruit_deadline: '2026-11-30' })
    expect((await jobsByType(env, cid)).form.precheck).toEqual({ ok: true, field: null, message: null })
    const r2 = await retry(env, form.id)
    expect(r2.body.job).toMatchObject({ status: 'succeeded', attempts: 3, last_error: null, output_url: `demo://forms/campaign-${cid}/apply`, precheck: null })
    expect(r2.body.runs.map((r: AutomationRun) => [r.attempt, r.status, r.triggered_by])).toEqual([
      [3, 'succeeded', '운영자'],
      [2, 'failed', '운영자'],
      [1, 'failed', '시스템'],
    ])
  })

  it('신청서: 오늘이 마감일이면 아직 유효하고, 날짜는 서울 기준으로 판단한다', async () => {
    const env = createTestEnv({}, '2026-11-10T01:00:00.000Z') // 서울 11월 10일 오전 10시
    const a = await approvedCampaign(env, { company_name: '알파' })
    const b = await approvedCampaign(env, { company_name: '베타' })

    await patchCampaign(env, a, { recruit_deadline: '2026-11-10' })
    expect((await retry(env, (await jobsByType(env, a)).form.id)).body.job.status).toBe('succeeded')

    // UTC 로는 아직 11월 10일이지만 서울은 11월 11일 00:30 → 11월 10일 마감은 지났습니다
    env.clock.set('2026-11-10T15:30:00.000Z')
    await patchCampaign(env, b, { recruit_deadline: '2026-11-10' })
    const res = await retry(env, (await jobsByType(env, b)).form.id)
    expect(res.body.job.status).toBe('failed')
    expect(res.body.job.last_error).toContain('모집 마감일(2026-11-10)이 이미 지났어요')
  })

  it('가이드: 비어 있음 → 공백만 → 20자 미만 → 20자 이상으로 고치면 성공한다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const { guide } = await jobsByType(env, cid)
    expect(guide.last_error).toContain('가이드 본문이 비어 있어')

    await patchCampaign(env, cid, { guide_content: '     ' })
    expect((await retry(env, guide.id)).body.job.last_error).toContain('가이드 본문이 비어 있어')

    await patchCampaign(env, cid, { guide_content: '짧은 가이드입니다' })
    const short = await retry(env, guide.id)
    expect(short.body.job).toMatchObject({
      status: 'failed',
      attempts: 3,
      last_error: '가이드 본문이 너무 짧아요(현재 9자, 20자 이상 필요). 내용을 보완한 뒤 재실행해 주세요.',
    })

    await patchCampaign(env, cid, { guide_content: GUIDE_OK })
    const ok = await retry(env, guide.id)
    expect(ok.body.job).toMatchObject({ status: 'succeeded', attempts: 4, output_url: `demo://docs/campaign-${cid}/guide` })
  })

  it('캠페인 폴더: 이름에 / 가 있으면 폴더와 폴더를 기다리는 관리 시트가 실패하고, 이름을 고쳐 폴더부터 재실행하면 시트도 성공한다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env, { product_name: '수분크림 50ml/대용량' })
    let jobs = await jobsByType(env, cid)
    expect(jobs.folder.campaign_name).toBe('수분크림 50ml/대용량 시딩 캠페인')
    expect(jobs.folder).toMatchObject({ status: 'failed', precheck: { ok: false, field: 'name' } })
    expect(jobs.folder.last_error).toContain('폴더 이름으로 쓸 수 없는 문자')
    expect(jobs.sheet).toMatchObject({
      status: 'failed',
      last_error: '캠페인 폴더가 아직 없어요. "캠페인 폴더" 작업을 먼저 성공시킨 뒤 재실행해 주세요.',
      precheck: { ok: false, field: 'folder' },
    })

    // 폴더보다 시트를 먼저 다시 돌리면 여전히 실패합니다
    expect((await retry(env, jobs.sheet.id)).body.job).toMatchObject({ status: 'failed', attempts: 2 })

    await patchCampaign(env, cid, { name: '수분크림 50ml 대용량 시딩 캠페인' })
    jobs = await jobsByType(env, cid)
    expect(jobs.folder.precheck).toEqual({ ok: true, field: null, message: null })
    expect(jobs.sheet.precheck).toMatchObject({ ok: false, field: 'folder' }) // 폴더가 아직 성공 전

    const folder = await retry(env, jobs.folder.id)
    expect(folder.body.job).toMatchObject({ status: 'succeeded', output_url: `demo://drive/folders/campaign-${cid}` })
    expect((await jobsByType(env, cid)).sheet.precheck).toEqual({ ok: true, field: null, message: null })

    const sheet = await retry(env, jobs.sheet.id)
    expect(sheet.body.job).toMatchObject({ status: 'succeeded', attempts: 3, output_url: `demo://sheets/campaign-${cid}/participants` })
  })
})

/* ── 실행·재실행 상태 규칙 ──────────────────────────────── */

describe('053-F04 실행·재실행 상태 규칙', () => {
  it('재실행은 실패한 작업만, 실행은 대기 작업만 — 잘못 누르면 409와 이유를 돌려주고 기록은 바뀌지 않는다', async () => {
    const env = createTestEnv()
    const cid = await pendingCampaign(env)
    const jobs = await jobsByType(env, cid)
    expect(Object.values(jobs).map((j) => [j.status, j.attempts])).toEqual([
      ['pending', 0],
      ['pending', 0],
      ['pending', 0],
      ['pending', 0],
    ])
    expect(jobs.form.precheck).toMatchObject({ ok: false, field: 'recruit_deadline' }) // 대기 작업도 미리 점검

    const notFailed = await retry(env, jobs.folder.id)
    expect(notFailed.status).toBe(409)
    expect(notFailed.body.error.code).toBe('JOB_NOT_FAILED')
    expect(notFailed.body.error.message).toContain('실패한 작업만 재실행할 수 있어요')

    const first = await run(env, jobs.folder.id)
    expect(first.status).toBe(200)
    expect(first.body.job).toMatchObject({ status: 'succeeded', attempts: 1 })
    expect(first.body.runs).toHaveLength(1)
    expect(first.body.runs[0]).toMatchObject({ attempt: 1, status: 'succeeded', triggered_by: '운영자' })

    for (const call of [run, retry]) {
      const again = await call(env, jobs.folder.id)
      expect(again.status).toBe(409)
      expect(again.body.error).toMatchObject({ code: 'JOB_SUCCEEDED', message: '이미 성공한 작업이에요. 다시 실행할 필요가 없어요.' })
    }

    expect((await run(env, jobs.form.id)).body.job.status).toBe('failed')
    const notPending = await run(env, jobs.form.id)
    expect(notPending.status).toBe(409)
    expect(notPending.body.error.code).toBe('JOB_NOT_PENDING')
    expect(notPending.body.error.message).toContain('대기 중인 작업만 실행할 수 있어요')

    // 409 로 거절된 요청은 시도 횟수·기록을 늘리지 않습니다
    expect((await detail(env, jobs.folder.id)).runs).toHaveLength(1)
    expect((await detail(env, jobs.form.id)).job.attempts).toBe(1)
    expect((await retry(env, jobs.form.id)).body.job).toMatchObject({ status: 'failed', attempts: 2 })
  })

  it('실행 중인 작업은 다시 실행·재실행할 수 없고(409), 끝나면 결과가 기록된다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    await patchCampaign(env, cid, { guide_content: GUIDE_OK })
    const { guide } = await jobsByType(env, cid)

    const gated = gatedAdapter(env.ctx.automation)
    env.ctx.automation = gated.adapter
    const pending = retry(env, guide.id)
    await waitForStatus(env, guide.id, 'running')

    const during = await detail(env, guide.id)
    expect(during.job).toMatchObject({ status: 'running', attempts: 1, precheck: null })
    const running = await list(env, 'status=running')
    expect(running.body.items.map((j: AutomationJobItem) => j.id)).toEqual([guide.id])
    expect(running.body.summary.counts.running).toBe(1)

    for (const call of [retry, run]) {
      const blocked = await call(env, guide.id)
      expect(blocked.status).toBe(409)
      expect(blocked.body.error).toMatchObject({ code: 'JOB_RUNNING', message: '이미 실행 중인 작업이에요. 잠시 후 상태를 확인해 주세요.' })
    }

    gated.release()
    const done = await pending
    expect(done.status).toBe(200)
    expect(done.body.job).toMatchObject({ status: 'succeeded', attempts: 2 })
    expect(done.body.runs).toHaveLength(2)
  })

  it('캠페인 대기 작업 일괄 실행은 폴더→신청서→가이드→시트 순서로 돌고, 그사이 먼저 실행된 작업은 건너뛴다', async () => {
    const env = createTestEnv()
    const cid = await pendingCampaign(env)
    await patchCampaign(env, cid, { recruit_deadline: '2026-11-30', guide_content: GUIDE_OK })
    const jobs = await jobsByType(env, cid)

    // 폴더 실행을 붙잡아 둔 사이에 운영자가 신청서를 따로 실행합니다
    const gated = gatedAdapter(env.ctx.automation, 'folder')
    env.ctx.automation = gated.adapter
    const batch = env.call('POST', `/api/admin/campaigns/${cid}/automation/run`)
    await waitForStatus(env, jobs.folder.id, 'running')
    expect((await run(env, jobs.form.id)).body.job.status).toBe('succeeded')
    gated.release()

    const res = await batch
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.items.map((j: AutomationJobItem) => [j.type, j.status])).toEqual([
      ['folder', 'succeeded'],
      ['form', 'succeeded'],
      ['guide', 'succeeded'],
      ['sheet', 'succeeded'], // 폴더가 먼저 끝나서 시트도 성공
    ])
    // 건너뛴 신청서는 한 번만 실행됐습니다
    expect((await detail(env, jobs.form.id)).runs).toHaveLength(1)
    const order = env.ctx.db.all<{ type: JobType }>(
      'SELECT j.type FROM automation_runs r JOIN automation_jobs j ON j.id = r.job_id WHERE j.campaign_id = ? ORDER BY r.finished_at, r.id',
      [cid],
    )
    expect(order.map((r) => r.type)).toEqual(['form', 'folder', 'guide', 'sheet'])

    // 대기 작업이 없으면 아무것도 실행하지 않습니다
    const again = await env.call('POST', `/api/admin/campaigns/${cid}/automation/run`)
    expect(again.status).toBe(200)
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM automation_runs r JOIN automation_jobs j ON j.id = r.job_id WHERE j.campaign_id = ?', [cid])!.n).toBe(4)
  })

  it('화면이 보던 시도 횟수(expected_attempts)가 지금과 다르면 409 JOB_CHANGED 로 거절하고 실행 기록을 늘리지 않는다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const { form } = await jobsByType(env, cid)
    expect(form).toMatchObject({ status: 'failed', attempts: 1 })

    // 화면이 보던 횟수와 같으면 그대로 실행합니다
    const ok = await env.call('POST', `/api/admin/automation/jobs/${form.id}/retry`, { expected_attempts: 1 })
    expect(ok.status).toBe(200)
    expect(ok.body.job).toMatchObject({ status: 'failed', attempts: 2 })

    // 오래된 화면(1회차를 보던 탭)이 다시 누르면 실행하지 않고 지금 상태를 알려 줍니다
    const stale = await env.call('POST', `/api/admin/automation/jobs/${form.id}/retry`, { expected_attempts: 1 })
    expect(stale.status).toBe(409)
    expect(stale.body.error).toEqual({
      code: 'JOB_CHANGED',
      message:
        '화면을 연 뒤 다른 곳에서 이 작업이 먼저 실행됐어요(지금 2회차 · 실패). 중복 실행을 막기 위해 이번 요청은 실행하지 않았어요. 최신 기록을 확인한 뒤 필요하면 다시 재실행해 주세요.',
      details: { status: 'failed', attempts: 2 },
    })
    const d = await detail(env, form.id)
    expect(d.job.attempts).toBe(2)
    expect(d.runs).toHaveLength(2)
    expect(activity(env, form.id).map((a) => a.action)).toEqual(['job.failed', 'job.failed'])

    // 이미 성공했거나 실행 중이면 그 이유가 먼저 보입니다(횟수 비교보다 구체적)
    await patchCampaign(env, cid, { recruit_deadline: '2026-11-30' })
    expect((await env.call('POST', `/api/admin/automation/jobs/${form.id}/retry`, { expected_attempts: 2 })).body.job.status).toBe('succeeded')
    const done = await env.call('POST', `/api/admin/automation/jobs/${form.id}/retry`, { expected_attempts: 2 })
    expect(done.status).toBe(409)
    expect(done.body.error.code).toBe('JOB_SUCCEEDED')
  })

  it('더블클릭·두 탭처럼 같은 화면 상태로 두 번 보내면 작업은 정확히 한 번만 실행된다 (순서대로·동시에 모두)', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const { form, guide } = await jobsByType(env, cid)
    const runsOf = (id: number) => env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM automation_runs WHERE job_id = ?', [id])!.n

    // 순서대로: 첫 요청이 끝난 뒤(다시 실패) 두 번째 요청이 도착
    const first = await env.call('POST', `/api/admin/automation/jobs/${form.id}/retry`, { expected_attempts: 1 })
    const second = await env.call('POST', `/api/admin/automation/jobs/${form.id}/retry`, { expected_attempts: 1 })
    expect([first.status, second.status]).toEqual([200, 409])
    expect(second.body.error.code).toBe('JOB_CHANGED')
    expect(runsOf(form.id)).toBe(2)

    // 동시에: 첫 요청이 실행 중일 때 두 번째 요청이 도착
    const gated = gatedAdapter(env.ctx.automation)
    env.ctx.automation = gated.adapter
    const a = env.call('POST', `/api/admin/automation/jobs/${guide.id}/retry`, { expected_attempts: 1 })
    await waitForStatus(env, guide.id, 'running')
    const b = await env.call('POST', `/api/admin/automation/jobs/${guide.id}/retry`, { expected_attempts: 1 })
    expect(b.status).toBe(409)
    expect(b.body.error.code).toBe('JOB_RUNNING')
    gated.release()
    expect((await a).status).toBe(200)
    expect(runsOf(guide.id)).toBe(2)

    // 대기 작업 첫 실행도 같습니다(0회차를 보던 두 번째 요청은 거절)
    const pcid = await pendingCampaign(env, { company_name: '대기브랜드' })
    const pjobs = await jobsByType(env, pcid)
    const r1 = await env.call('POST', `/api/admin/automation/jobs/${pjobs.form.id}/run`, { expected_attempts: 0 })
    const r2 = await env.call('POST', `/api/admin/automation/jobs/${pjobs.form.id}/run`, { expected_attempts: 0 })
    expect(r1.body.job).toMatchObject({ status: 'failed', attempts: 1 })
    expect(r2.status).toBe(409)
    expect(r2.body.error.code).toBe('JOB_CHANGED')
    expect(r2.body.error.message).toContain('필요하면 다시 실행해 주세요')
    expect(runsOf(pjobs.form.id)).toBe(1)
  })

  it('실행·재실행 본문은 생략할 수 있고, 형식이 틀리면 한국어로 안내한다(400/422)', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const { form } = await jobsByType(env, cid)
    for (const body of [{ expected_attempts: -1 }, { expected_attempts: 1.5 }, { expected_attempts: '1' }, { expected_attempts: null }]) {
      const res = await env.call('POST', `/api/admin/automation/jobs/${form.id}/retry`, body)
      expect(res.status, JSON.stringify(body)).toBe(422)
      expect(res.body.error.message).toBe('expected_attempts 값은 0 이상의 정수여야 해요.')
    }
    for (const body of [null, [1], 'retry']) {
      const res = await env.call('POST', `/api/admin/automation/jobs/${form.id}/retry`, body)
      expect(res.status, JSON.stringify(body)).toBe(422)
      expect(res.body.error.message).toBe('요청 본문 형식이 올바르지 않아요. JSON 객체로 보내 주세요.')
    }
    const raw = await env.app.request(`/api/admin/automation/jobs/${form.id}/retry`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' })
    expect(raw.status).toBe(400)
    expect(((await raw.json()) as { error: { code: string } }).error.code).toBe('INVALID_JSON')
    // 거절된 요청은 아무것도 실행하지 않았습니다
    expect((await detail(env, form.id)).runs).toHaveLength(1)
    // 본문 없이 보내면(예전 방식) 검사 없이 실행합니다
    expect((await retry(env, form.id)).body.job.attempts).toBe(2)
  })

  it('없는 작업은 404, 잘못된 번호 형식은 400으로 안내한다', async () => {
    const env = createTestEnv()
    for (const [method, path] of [
      ['GET', '/api/admin/automation/jobs/9999'],
      ['POST', '/api/admin/automation/jobs/9999/retry'],
      ['POST', '/api/admin/automation/jobs/9999/run'],
    ] as const) {
      const res = await env.call(method, path)
      expect(res.status).toBe(404)
      expect(res.body.error).toEqual({ code: 'NOT_FOUND', message: '자동화 작업 #9999를 찾을 수 없어요.' })
    }
    const patch = await env.call('PATCH', '/api/admin/automation/jobs/9999', { simulate_failure: true })
    expect(patch.status).toBe(404)
    const bad = await env.call('GET', '/api/admin/automation/jobs/abc')
    expect(bad.status).toBe(400)
    expect(bad.body.error.code).toBe('INVALID_ID')
  })
})

/* ── 실행 기록·건수·필터 ────────────────────────────────── */

describe('053-F04 실행 기록·건수·필터', () => {
  it('실행 기록은 최신 시도부터 쌓이고, 실행 주체(시스템/운영자)·시작·끝 시각·사유·결과물이 남는다', async () => {
    const env = createTestEnv()
    const t0 = env.clock.now.toISOString()
    const cid = await approvedCampaign(env)
    const { form } = await jobsByType(env, cid)

    env.clock.advance(5 * 60_000)
    const t1 = env.clock.now.toISOString()
    await retry(env, form.id)

    env.clock.advance(10 * 60_000)
    const t2 = env.clock.now.toISOString()
    await patchCampaign(env, cid, { recruit_deadline: '2026-11-30' })
    await retry(env, form.id)

    const d = await detail(env, form.id)
    expect(d.runs.map((r) => [r.attempt, r.status, r.triggered_by, r.started_at, r.finished_at])).toEqual([
      [3, 'succeeded', '운영자', t2, t2],
      [2, 'failed', '운영자', t1, t1],
      [1, 'failed', '시스템', t0, t0],
    ])
    expect(d.runs[0]).toMatchObject({ error: null, output_url: `demo://forms/campaign-${cid}/apply` })
    expect(d.runs[1].error).toContain('모집 마감일이 없어')
    expect(d.runs[1].output_url).toBeNull()
    expect(d.job.attempts).toBe(d.runs.length)
    expect(d.job.last_run_at).toBe(d.runs[0].finished_at)

    // 서랍의 "실행 조건"에 쓰는 캠페인 정보
    expect(d.campaign).toEqual({
      id: cid,
      code: 'CMP-0001',
      name: '테스트 수분크림 시딩 캠페인',
      company_name: '테스트브랜드',
      status: 'recruiting',
      recruit_deadline: '2026-11-30',
      guide_length: 0,
      folder_status: 'succeeded',
    })
  })

  it('counts 는 전체 기준, summary 는 작업 종류·캠페인 필터 범위 기준으로 건수·시도 합계·24시간 실패·복구 건수를 담는다', async () => {
    const env = createTestEnv()
    const t0 = env.clock.now.toISOString()
    const a = await approvedCampaign(env, { company_name: '알파' })
    const b = await approvedCampaign(env, { company_name: '베타' })
    await patchCampaign(env, a, { recruit_deadline: '2026-11-30' })
    await retry(env, (await jobsByType(env, a)).form.id)

    const all = await list(env)
    expect(all.body.counts).toEqual({ pending: 0, running: 0, succeeded: 5, failed: 3 })
    expect(all.body.summary).toEqual({
      counts: { pending: 0, running: 0, succeeded: 5, failed: 3 },
      total: 8,
      attempts: 9,
      failed_runs_24h: 4,
      recovered: 1,
      failed_campaigns: 2,
      last_failure_at: t0,
    })

    const onlyA = await list(env, `campaign_id=${a}`)
    expect(onlyA.body.counts).toEqual(all.body.counts) // 전체 기준은 그대로
    expect(onlyA.body.summary).toMatchObject({ counts: { pending: 0, running: 0, succeeded: 3, failed: 1 }, total: 4, attempts: 5, recovered: 1, failed_campaigns: 1 })

    const guides = await list(env, 'type=guide')
    expect(guides.body.summary).toMatchObject({ counts: { pending: 0, running: 0, succeeded: 0, failed: 2 }, total: 2, attempts: 2, failed_runs_24h: 2 })

    // 사이드바 배지·캠페인 목록의 실패 건수도 같은 값을 씁니다
    expect((await env.call('GET', '/api/admin/nav-counts')).body.jobs_failed).toBe(3)
    const campaigns = (await env.call('GET', '/api/admin/campaigns')).body.items as Array<{ id: number; failed_jobs: number }>
    expect(campaigns.find((c) => c.id === a)?.failed_jobs).toBe(1)
    expect(campaigns.find((c) => c.id === b)?.failed_jobs).toBe(2)

    // 24시간이 지나면 '최근 24시간 실패'에서 빠지고, 새 실패만 셉니다
    env.clock.advance(25 * 60 * 60_000)
    expect((await list(env)).body.summary).toMatchObject({ failed_runs_24h: 0, last_failure_at: t0 })
    await retry(env, (await jobsByType(env, b)).guide.id)
    expect((await list(env)).body.summary).toMatchObject({ failed_runs_24h: 1, last_failure_at: env.clock.now.toISOString(), attempts: 10 })
  })

  it('limit 을 주면 화면 순서(최근 캠페인 → 폴더·신청서·가이드·시트)로 앞에서부터 잘라 주고, total 은 필터 전체 건수다', async () => {
    const env = createTestEnv()
    const a = await approvedCampaign(env, { company_name: '알파' })
    const b = await approvedCampaign(env, { company_name: '베타' })
    const c = await approvedCampaign(env, { company_name: '감마' })
    const keys = (res: { body: { items: AutomationJobItem[] } }) => res.body.items.map((j) => `${j.campaign_id}:${j.type}`)
    const order = [c, b, a].flatMap((cid) => ['folder', 'form', 'guide', 'sheet'].map((t) => `${cid}:${t}`))

    const all = await list(env, 'status=all')
    expect(keys(all)).toEqual(order)
    expect(all.body.total).toBe(12)
    const first = await list(env, 'status=all&limit=5')
    expect(keys(first)).toEqual(order.slice(0, 5))
    expect(first.body.total).toBe(12)
    expect(first.body.summary.total).toBe(12)
    expect(keys(await list(env, 'status=all&limit=10'))).toEqual(order.slice(0, 10)) // '더 보기' — 앞 페이지에 이어집니다

    const failed = await list(env, 'status=failed&limit=3')
    expect(keys(failed)).toEqual([`${c}:form`, `${c}:guide`, `${b}:form`])
    expect(failed.body.total).toBe(6)
    expect((await list(env, `status=failed&type=guide&limit=1`)).body).toMatchObject({ total: 3, items: [{ campaign_id: c, type: 'guide' }] })

    // 재실행해 최근 변경 시각이 바뀌어도 순서는 그대로입니다(행이 튀거나 페이지 사이에서 빠지지 않게)
    await retry(env, (await jobsByType(env, a)).guide.id)
    expect(keys(await list(env, 'status=all'))).toEqual(order)
    expect((await list(env, 'limit=')).body.items).toHaveLength(12) // 빈 값은 제한 없음

    for (const [qs, text] of [
      ['limit=0', '가져올 건수(limit)는 1 이상이어야 해요.'],
      ['limit=abc', '가져올 건수(limit)는 숫자로 입력해 주세요.'],
      ['limit=1.5', '가져올 건수(limit)는 정수로 입력해 주세요.'],
      ['limit=1001', '가져올 건수(limit)는 1000 이하로 입력해 주세요.'],
    ] as const) {
      const res = await list(env, qs)
      expect(res.status, qs).toBe(422)
      expect(res.body.error.message, qs).toBe(text)
    }
  })

  it('상태·작업 종류·캠페인 필터를 함께 걸 수 있고, 빈 값과 all 은 필터 없음, 잘못된 값은 한국어 안내로 거절한다', async () => {
    const env = createTestEnv()
    const a = await approvedCampaign(env, { company_name: '알파' })
    const b = await approvedCampaign(env, { company_name: '베타' })
    const ids = (res: { body: { items: AutomationJobItem[] } }) => res.body.items.map((j) => `${j.campaign_id}:${j.type}`).sort()

    expect(ids(await list(env, 'status=failed'))).toEqual([`${a}:form`, `${a}:guide`, `${b}:form`, `${b}:guide`])
    expect(ids(await list(env, 'status=failed&type=form'))).toEqual([`${a}:form`, `${b}:form`])
    expect(ids(await list(env, `status=succeeded&campaign_id=${b}&type=sheet`))).toEqual([`${b}:sheet`])
    // 캠페인으로 거르면 작업 순서(폴더→신청서→가이드→시트)대로 돌려줍니다
    expect((await list(env, `campaign_id=${b}&status=failed`)).body.items.map((j: AutomationJobItem) => j.type)).toEqual(['form', 'guide'])
    expect((await list(env, 'status=all')).body.items).toHaveLength(8)
    expect((await list(env, 'status=&type=&campaign_id=')).body.items).toHaveLength(8)

    const none = await list(env, 'campaign_id=999')
    expect(none.status).toBe(200)
    expect(none.body.items).toEqual([])
    expect(none.body.summary).toMatchObject({ total: 0, attempts: 0, counts: { pending: 0, running: 0, succeeded: 0, failed: 0 } })

    for (const [qs, text] of [
      ['status=done', '작업 상태 값이 올바르지 않아요'],
      ['type=video', '작업 종류 값이 올바르지 않아요'],
      ['campaign_id=abc', '캠페인 번호는 숫자로 입력해 주세요.'],
      ['campaign_id=0', '캠페인 번호는 1 이상이어야 해요.'],
    ] as const) {
      const res = await list(env, qs)
      expect(res.status, qs).toBe(422)
      expect(res.body.error.code).toBe('VALIDATION_ERROR')
      expect(res.body.error.message, qs).toContain(text)
    }
  })
})

/* ── 데모 장애 주입 ─────────────────────────────────────── */

describe('053-F04 데모 장애 주입 (1회용)', () => {
  it('켜면 조건이 갖춰져 있어도 다음 실행 1회만 실패하고 자동으로 꺼지며, 다시 재실행하면 성공한다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    await patchCampaign(env, cid, { recruit_deadline: '2026-11-30' })
    const { form } = await jobsByType(env, cid)

    const on = await env.call('PATCH', `/api/admin/automation/jobs/${form.id}`, { simulate_failure: true })
    expect(on.status).toBe(200)
    expect(on.body.job).toMatchObject({ simulate_failure: true, precheck: { ok: true } })

    const failed = await retry(env, form.id)
    expect(failed.body.job).toMatchObject({ status: 'failed', attempts: 2, simulate_failure: false, last_error: SIMULATED_FAILURE_ERROR })
    expect(failed.body.runs[0].error).toContain('(실패 연습)')

    expect((await retry(env, form.id)).body.job).toMatchObject({ status: 'succeeded', attempts: 3, simulate_failure: false })
    expect(activity(env, form.id).map((a) => a.action)).toEqual(['job.failed', 'job.simulate_failure', 'job.failed', 'job.succeeded'])
    expect(activity(env, form.id)[1]).toMatchObject({ actor: '운영자', message: '[테스트 수분크림 시딩 캠페인] 신청서 작업 실패 연습(데모)을 켰어요.' })
  })

  it('대기 작업의 첫 실행에도 적용되고, 켰다가 끄면 영향이 없으며, 같은 값으로 다시 보내면 기록을 남기지 않는다', async () => {
    const env = createTestEnv()
    const cid = await pendingCampaign(env)
    await patchCampaign(env, cid, { recruit_deadline: '2026-11-30' })
    const jobs = await jobsByType(env, cid)

    await env.call('PATCH', `/api/admin/automation/jobs/${jobs.folder.id}`, { simulate_failure: true })
    expect((await run(env, jobs.folder.id)).body.job).toMatchObject({ status: 'failed', last_error: SIMULATED_FAILURE_ERROR, simulate_failure: false })

    await env.call('PATCH', `/api/admin/automation/jobs/${jobs.form.id}`, { simulate_failure: true })
    await env.call('PATCH', `/api/admin/automation/jobs/${jobs.form.id}`, { simulate_failure: false })
    const same = await env.call('PATCH', `/api/admin/automation/jobs/${jobs.form.id}`, { simulate_failure: false })
    expect(same.status).toBe(200)
    expect(activity(env, jobs.form.id).filter((a) => a.action === 'job.simulate_failure').map((a) => a.message)).toEqual([
      '[테스트 수분크림 시딩 캠페인] 신청서 작업 실패 연습(데모)을 켰어요.',
      '[테스트 수분크림 시딩 캠페인] 신청서 작업 실패 연습(데모)을 껐어요.',
    ])
    expect((await run(env, jobs.form.id)).body.job.status).toBe('succeeded')
  })

  it('이미 성공한 작업에는 장애를 주입할 수 없고(409), 값이 true/false 가 아니면 422로 안내한다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const { folder } = await jobsByType(env, cid)
    const res = await env.call('PATCH', `/api/admin/automation/jobs/${folder.id}`, { simulate_failure: true })
    expect(res.status).toBe(409)
    expect(res.body.error).toEqual({ code: 'JOB_SUCCEEDED', message: '이미 성공한 작업은 다시 실행하지 않으므로 장애를 주입할 수 없어요.' })
    expect((await env.call('PATCH', `/api/admin/automation/jobs/${folder.id}`, { simulate_failure: false })).status).toBe(200)

    for (const body of [{ simulate_failure: 'yes' }, {}]) {
      const bad = await env.call('PATCH', `/api/admin/automation/jobs/${folder.id}`, body)
      expect(bad.status).toBe(422)
      expect(bad.body.error.message).toBe('simulate_failure 값은 true/false 여야 해요.')
    }
  })
})

/* ── 활동 기록·중단 복구·범위 ───────────────────────────── */

describe('053-F04 활동 기록·중단 복구·범위', () => {
  it('실행·재실행 결과는 누가·몇 회차에·무슨 사유로 했는지 활동 기록에 남는다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const { form, folder } = await jobsByType(env, cid)

    expect(activity(env, folder.id)).toEqual([
      { action: 'job.succeeded', actor: '시스템', message: '[테스트 수분크림 시딩 캠페인] 캠페인 폴더 작업 실행에 성공했어요.', meta: JSON.stringify({ campaign_id: cid, attempt: 1 }) },
    ])
    await retry(env, form.id)
    await patchCampaign(env, cid, { recruit_deadline: '2026-11-30' })
    await retry(env, form.id)
    const log = activity(env, form.id)
    expect(log.map((a) => [a.action, a.actor])).toEqual([
      ['job.failed', '시스템'],
      ['job.failed', '운영자'],
      ['job.succeeded', '운영자'],
    ])
    expect(log[0].message).toBe('[테스트 수분크림 시딩 캠페인] 신청서 작업 실행에 실패했어요: 모집 마감일이 없어 신청서를 만들 수 없어요. 캠페인 정보에서 모집 마감일을 입력한 뒤 재실행해 주세요.')
    expect(log[1].message).toContain('신청서 작업 재실행(2회차)에 실패했어요: 모집 마감일이 없어')
    expect(log[2].message).toBe('[테스트 수분크림 시딩 캠페인] 신청서 작업 재실행(3회차)에 성공했어요.')
    expect(JSON.parse(log[2].meta!)).toEqual({ campaign_id: cid, attempt: 3 })
  })

  it('서버가 실행 도중 멈춰 실행중으로 남은 작업은 재시작 때 실패로 바뀌고, 끊긴 시도도 기록에 남아 재실행할 수 있다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    await patchCampaign(env, cid, { recruit_deadline: '2026-11-30' })
    const before = await jobsByType(env, cid)

    // 신청서 재실행이 시작된 직후 서버가 꺼진 상황
    const startedAt = env.clock.now.toISOString()
    env.ctx.db.run(`UPDATE automation_jobs SET status = 'running', updated_at = ? WHERE id = ?`, [startedAt, before.form.id])
    env.clock.advance(3 * 60_000)

    expect(recoverInterruptedJobs(env.ctx)).toBe(1)
    const d = await detail(env, before.form.id)
    expect(d.job).toMatchObject({ status: 'failed', attempts: 2, last_error: INTERRUPTED_ERROR, last_run_at: env.clock.now.toISOString(), precheck: { ok: true } })
    expect(INTERRUPTED_ERROR).toBe('서버가 재시작되어 작업이 중단됐어요. 재실행해 주세요.')
    expect(d.runs[0]).toMatchObject({ attempt: 2, status: 'failed', error: INTERRUPTED_ERROR, triggered_by: '시스템', started_at: startedAt, finished_at: env.clock.now.toISOString() })
    expect(d.runs).toHaveLength(d.job.attempts)
    expect(activity(env, before.form.id).at(-1)).toMatchObject({ action: 'job.interrupted', actor: '시스템' })

    // 다른 작업은 그대로이고, 다시 불러도 복구할 작업이 없습니다
    const after = await jobsByType(env, cid)
    for (const t of ['folder', 'guide', 'sheet'] as const) expect(after[t]).toMatchObject({ status: before[t].status, attempts: before[t].attempts })
    expect(recoverInterruptedJobs(env.ctx)).toBe(0)

    expect((await run(env, before.form.id)).body.error.code).toBe('JOB_NOT_PENDING')
    expect((await retry(env, before.form.id)).body.job).toMatchObject({ status: 'succeeded', attempts: 3 })
  })

  it('자동화 실행·재실행은 메일을 보내지 않는다 (대량 발송 없음) — 결과물은 모두 demo:// 주소다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const drafts = () => env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM email_drafts')!.n
    const sends = () => env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM email_send_log')!.n
    const draftsAfterApproval = drafts() // 승인 안내 메일 '초안' 1건(발송 전)
    expect(sends()).toBe(0)

    await patchCampaign(env, cid, { recruit_deadline: '2026-11-30', guide_content: GUIDE_OK })
    const jobs = await jobsByType(env, cid)
    await retry(env, jobs.form.id)
    await retry(env, jobs.guide.id)

    expect(drafts()).toBe(draftsAfterApproval)
    expect(sends()).toBe(0)
    const outputs = Object.values(await jobsByType(env, cid)).map((j) => j.output_url)
    expect(outputs).toHaveLength(4)
    for (const url of outputs) expect(url).toMatch(/^demo:\/\//)
  })
})
