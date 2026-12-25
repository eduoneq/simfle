/**
 * 운영 대시보드 · 활동 기록 · 연동 상태(설정) API
 *  - 대시보드 KPI·오늘 처리할 일·캠페인별 진행 현황은 실제 API 로 만든 상황(요청 접수·승인·거절, 자동화 실패, 메일 초안·발송)을 그대로 따라간다.
 *  - 활동 기록은 대상·번호·개수로 거를 수 있고, 잘못된 값은 한국어 사유와 함께 422 로 거절한다.
 *  - 연동 상태는 SMTP 계정·비밀번호·관리자 비밀번호·세션 비밀값을 절대 내보내지 않는다.
 */
import { describe, expect, it } from 'vitest'
import { DATA_TABLES, LATEST_SCHEMA_VERSION } from '../../server/migrations'
import { logActivity } from '../../server/services/activity'
import { submitRequest } from '../../server/services/requests'
import type { DashboardResponse, DashboardTodoKey, SettingsResponse } from '../../shared/dashboard'
import { SCOPE_DEPENDENCIES } from '../../shared/dashboard'
import {
  EMAIL_STATUS_LABEL,
  JOB_STATUS_LABEL,
  JOB_TYPES,
  JOB_TYPE_LABEL,
  OUT_OF_SCOPE,
  PARTICIPATION_STAGE_LABEL,
  REQUEST_STATUS_LABEL,
} from '../../shared/domain'
import type { ActivityEntry, Campaign, EmailDraft } from '../../shared/types'
import { createTestEnv, insertInfluencer, sampleRequest, type TestEnv } from '../helpers'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const secondRequest = {
  ...sampleRequest,
  company_name: '선케어랩',
  contact_name: '김선우',
  phone: '010-2222-3333',
  email: 'sun@suncare.example.com',
  product_name: '테스트 선크림',
}

function requestVariant(n: number) {
  return { ...sampleRequest, company_name: `브랜드${n}`, phone: `010-3000-${String(1000 + n)}`, email: `brand${n}@example.com`, product_name: `제품 ${n}` }
}

async function getDashboard(env: TestEnv): Promise<DashboardResponse> {
  const res = await env.call('GET', '/api/admin/dashboard')
  expect(res.status).toBe(200)
  return res.body as DashboardResponse
}

const todoKeys = (d: DashboardResponse): DashboardTodoKey[] => d.todo.map((t) => t.key)
const todoOf = (d: DashboardResponse, key: DashboardTodoKey) => d.todo.find((t) => t.key === key)

async function approve(env: TestEnv, requestId: number): Promise<{ campaign_id: number; email_draft_id: number | null }> {
  const res = await env.call('POST', `/api/admin/requests/${requestId}/approve`, {})
  expect(res.status).toBe(200)
  return res.body
}

async function customDraft(env: TestEnv, toEmail: string): Promise<EmailDraft> {
  const res = await env.call('POST', '/api/admin/emails', { to_email: toEmail, subject: '안내드립니다', body: '본문입니다.' })
  expect(res.status).toBe(201)
  return res.body as EmailDraft
}

/** 객체 안에 이 이름의 키가 하나라도 있으면 그 경로를 돌려줍니다. */
function findKeys(value: unknown, names: string[], path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => findKeys(v, names, `${path}[${i}]`))
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => [...(names.includes(k.toLowerCase()) ? [`${path}.${k}`] : []), ...findKeys(v, names, `${path}.${k}`)])
  }
  return []
}

describe('GET /api/admin/dashboard — KPI · 오늘 처리할 일', () => {
  it('빈 DB 에서는 KPI 가 모두 0이고, 처리할 일·진행 현황·활동이 비어 있다', async () => {
    const env = createTestEnv()
    const d = await getDashboard(env)
    expect(d.kpis).toEqual({
      requests_reviewing: 0,
      requests_submitted_7d: 0,
      campaigns_active: 0,
      campaigns_recruiting: 0,
      campaigns_in_progress: 0,
      participants_active: 0,
      uploads_confirmed: 0,
      jobs_failed: 0,
      emails_awaiting_approval: 0,
      emails_ready_to_send: 0,
      emails_failed: 0,
    })
    expect(d.todo).toEqual([])
    expect(d.campaign_progress).toEqual([])
    expect(d.campaign_progress_more).toBe(0)
    expect(d.recent_activity).toEqual([])
    expect(d.modes).toEqual({ mail: 'demo', automation: 'demo', demo_auth: true })
    expect(d.sample_data).toEqual({ advertisers: 0, influencers: 0 })
    expect(d.generated_at).toBe(env.clock.now.toISOString())
  })

  it('요청 2건 접수 → 1건 승인(자동화 실패·안내 메일 초안) → 메일 승인·발송·실패 → 거절까지 KPI 와 처리할 일이 그대로 따라간다', async () => {
    const env = createTestEnv()
    // 요청 2건: 첫 요청 접수 후 2일 1시간 뒤 두 번째 요청
    expect((await env.call('POST', '/api/public/requests', sampleRequest)).status).toBe(201)
    env.clock.advance(2 * DAY + HOUR)
    expect((await env.call('POST', '/api/public/requests', secondRequest)).status).toBe(201)

    let d = await getDashboard(env)
    expect(d.kpis.requests_reviewing).toBe(2)
    expect(d.kpis.requests_submitted_7d).toBe(2)
    expect(todoKeys(d)).toEqual(['requests_reviewing'])
    const req = todoOf(d, 'requests_reviewing')!
    expect(req).toMatchObject({ title: '검토 중 요청', count: 2, unit: '건', href: '/admin/requests', tone: 'amber' })
    expect(req.detail).toBe("가장 오래된 테스트브랜드 '테스트 수분크림' 요청이 2일째 기다리고 있어요")

    // 1건 승인 → 캠페인 개설, 자동화 실행(신청서·가이드 실패), 승인 안내 메일 초안
    const approved = await approve(env, 1)
    expect(approved.email_draft_id).toBeTypeOf('number')
    d = await getDashboard(env)
    expect(d.kpis).toMatchObject({
      requests_reviewing: 1,
      requests_submitted_7d: 2,
      campaigns_active: 1,
      participants_active: 0,
      jobs_failed: 2,
      emails_awaiting_approval: 1,
      emails_ready_to_send: 0,
      emails_failed: 0,
    })
    expect(todoKeys(d)).toEqual(['requests_reviewing', 'jobs_failed', 'emails_awaiting_approval'])
    expect(todoOf(d, 'requests_reviewing')!.detail).toBe("선케어랩 '테스트 선크림' 요청이 방금 들어왔어요")
    const jobs = todoOf(d, 'jobs_failed')!
    expect(jobs).toMatchObject({ title: '자동화 실패', count: 2, tone: 'red' })
    expect(jobs.href.startsWith('/admin/automation')).toBe(true)
    expect(jobs.detail).toBe('주요 사유는 모집 마감일 없음, 가이드 본문 없음이에요')
    expect(todoOf(d, 'emails_awaiting_approval')).toMatchObject({ count: 1, href: '/admin/emails?tab=draft', detail: '수락 안내 1건이 보내기 확정을 기다리고 있어요' })

    // 사이드바 배지(nav-counts)와 같은 기준으로 센다
    const nav = (await env.call('GET', '/api/admin/nav-counts')).body
    expect(nav.requests_reviewing).toBe(d.kpis.requests_reviewing)
    expect(nav.jobs_failed).toBe(d.kpis.jobs_failed)
    expect(nav.campaigns_active).toBe(d.kpis.campaigns_active)
    expect(nav.emails_pending).toBe(d.kpis.emails_awaiting_approval + d.kpis.emails_ready_to_send + d.kpis.emails_failed)

    // 메일 승인 → 발송 대기, 발송 → 완료
    const draftId = approved.email_draft_id!
    expect((await env.call('POST', `/api/admin/emails/${draftId}/approve`, {})).status).toBe(200)
    d = await getDashboard(env)
    expect(d.kpis.emails_awaiting_approval).toBe(0)
    expect(d.kpis.emails_ready_to_send).toBe(1)
    expect(todoOf(d, 'emails_ready_to_send')).toMatchObject({ count: 1, href: '/admin/emails?tab=approved', tone: 'blue' })
    expect(todoOf(d, 'emails_ready_to_send')!.detail).toContain('데모 발송')
    expect((await env.call('POST', `/api/admin/emails/${draftId}/send`, {})).body.draft.status).toBe('sent')

    // 수신 서버가 거부하는 주소(.invalid)는 발송 실패로 남는다
    const bounce = await customDraft(env, 'nobody@bounce.invalid')
    await env.call('POST', `/api/admin/emails/${bounce.id}/approve`, {})
    expect((await env.call('POST', `/api/admin/emails/${bounce.id}/send`, {})).body.draft.status).toBe('failed')
    d = await getDashboard(env)
    expect(d.kpis).toMatchObject({ emails_awaiting_approval: 0, emails_ready_to_send: 0, emails_failed: 1 })
    expect(todoOf(d, 'emails_failed')).toMatchObject({ title: '실패 메일', count: 1, href: '/admin/emails?tab=failed', tone: 'red' })
    expect(todoOf(d, 'emails_failed')!.detail).toBe('수신 거부 1건은 주소나 내용을 고쳐야 다시 보낼 수 있어요')

    // 남은 요청을 거절하면 검토 대기가 사라지고, 검토 결과 안내 초안이 승인 대기로 생긴다
    expect((await env.call('POST', '/api/admin/requests/2/reject', { reason: '월 예산이 부족합니다.' })).status).toBe(200)
    d = await getDashboard(env)
    expect(d.kpis.requests_reviewing).toBe(0)
    expect(todoKeys(d)).toEqual(['jobs_failed', 'emails_awaiting_approval', 'emails_failed'])
    expect(todoOf(d, 'emails_awaiting_approval')!.detail).toBe('검토 결과 안내 1건이 보내기 확정을 기다리고 있어요')

    // 하루 넘게 둔 초안은 대기 기간을 함께 알려 준다
    env.clock.advance(DAY + 2 * HOUR)
    d = await getDashboard(env)
    expect(todoOf(d, 'emails_awaiting_approval')!.detail).toBe('검토 결과 안내 1건이 보내기 확정을 기다리고 있고, 가장 오래된 초안은 1일째예요')

    // 7일이 지나면 '최근 7일 접수'에서 빠진다 (첫 요청은 접수 후 8일 3시간, 두 번째는 6일 2시간)
    env.clock.advance(4 * DAY)
    expect((await getDashboard(env)).kpis.requests_submitted_7d).toBe(1)

    // 자동화 실패를 고치면(가이드·마감일 입력 후 재실행) 처리할 일에서 빠진다
    const cid = approved.campaign_id
    await env.call('PATCH', `/api/admin/campaigns/${cid}`, {
      recruit_deadline: '2026-12-31',
      guide_content: '세안 후 사용 장면을 15초 릴스로 보여 주세요. 해시태그 필수.',
    })
    const failed = (await env.call('GET', `/api/admin/automation/jobs?status=failed&campaign_id=${cid}`)).body.items as Array<{ id: number }>
    expect(failed).toHaveLength(2)
    for (const job of failed) expect((await env.call('POST', `/api/admin/automation/jobs/${job.id}/retry`)).body.job.status).toBe('succeeded')
    d = await getDashboard(env)
    expect(d.kpis.jobs_failed).toBe(0)
    expect(todoKeys(d)).toEqual(['emails_awaiting_approval', 'emails_failed'])
  })

  it('실패 사유는 건수가 많은 순으로 최대 2가지를 보여 주고, 캠페인이 여러 개면 캠페인 수를 덧붙인다', async () => {
    const env = createTestEnv()
    for (let i = 1; i <= 3; i++) {
      await env.call('POST', '/api/public/requests', requestVariant(i))
      await approve(env, i)
    }
    // 캠페인 3개 모두 신청서·가이드 실패 → 6건. 3번 캠페인의 가이드만 짧게 채워 '가이드 본문 부족'으로 바꿉니다.
    await env.call('PATCH', '/api/admin/campaigns/3', { guide_content: '짧은 가이드' })
    const guide3 = (await env.call('GET', '/api/admin/automation/jobs?status=failed&campaign_id=3&type=guide')).body.items[0]
    await env.call('POST', `/api/admin/automation/jobs/${guide3.id}/retry`)
    const d = await getDashboard(env)
    expect(d.kpis.jobs_failed).toBe(6)
    expect(todoOf(d, 'jobs_failed')!.detail).toBe('캠페인 3개에서 실패했고, 주요 사유는 모집 마감일 없음, 가이드 본문 없음 외 1가지예요')
  })

  it('조회만으로는 활동 기록이 늘지 않는다 (읽기 전용)', async () => {
    const env = createTestEnv()
    await env.call('POST', '/api/public/requests', sampleRequest)
    const count = () => env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log')!.n
    const before = count()
    await env.call('GET', '/api/admin/dashboard')
    await env.call('GET', '/api/admin/activity')
    await env.call('GET', '/api/admin/settings')
    expect(count()).toBe(before)
  })
})

describe('GET /api/admin/dashboard — 캠페인별 진행 현황 · 최근 활동', () => {
  it('모집중·진행중 캠페인마다 최근에 바뀐 참여자 4명을 단계와 함께 보여 주고, 참여·업로드 KPI 와 콘텐츠 확인 할 일을 센다', async () => {
    const env = createTestEnv()
    await env.call('POST', '/api/public/requests', sampleRequest)
    const { campaign_id: cid } = await approve(env, 1)
    const names = ['김하나', '이두리', '박세나', '최네오', '정다섯']
    const infIds = names.map((display_name, i) => insertInfluencer(env.ctx, { handle: `@creator.${i + 1}`, display_name }))
    const added = await env.call('POST', `/api/admin/campaigns/${cid}/participants`, { influencer_ids: infIds })
    expect(added.body.added).toBe(5)
    const pid = (handle: string) => (added.body.participants as Array<{ id: number; influencer: { handle: string } }>).find((p) => p.influencer.handle === handle)!.id

    // 1분 간격으로 단계 변경 → 최근 변경 순서가 분명해집니다.
    const moves: Array<[string, Record<string, unknown>]> = [
      ['@creator.1', { stage: 'approved' }],
      ['@creator.2', { stage: 'contracted' }],
      ['@creator.3', { stage: 'content_review' }],
      ['@creator.4', { stage: 'upload_confirmed', content_url: 'https://example.com/posts/4' }],
      ['@creator.5', { stage: 'dropped' }],
      ['@creator.2', { stage: 'shipped' }],
    ]
    for (const [handle, patch] of moves) {
      env.clock.advance(MINUTE)
      expect((await env.call('PATCH', `/api/admin/participations/${pid(handle)}`, patch)).status).toBe(200)
    }

    const d = await getDashboard(env)
    expect(d.campaign_progress).toHaveLength(1)
    const block = d.campaign_progress[0]
    expect(block.is_sample).toBe(false)
    expect(block.campaign).toMatchObject({ id: cid, code: 'CMP-0001', status: 'recruiting', target_influencers: 10, participant_count: 4, failed_jobs: 2 })
    expect(block.campaign.advertiser.company_name).toBe('테스트브랜드')
    expect(block.campaign.stage_counts).toMatchObject({ applied: 0, approved: 1, shipped: 1, content_review: 1, upload_confirmed: 1, dropped: 1 })
    expect(block.recent_participants.map((p) => [p.handle, p.stage])).toEqual([
      ['@creator.2', 'shipped'],
      ['@creator.5', 'dropped'],
      ['@creator.4', 'upload_confirmed'],
      ['@creator.3', 'content_review'],
    ])
    expect(block.recent_participants[0]).toMatchObject({ id: pid('@creator.2'), influencer_id: infIds[1], display_name: '이두리', platform: 'instagram' })
    expect(block.recent_participants[0].updated_at).toBe(env.clock.now.toISOString())

    expect(d.kpis.participants_active).toBe(4)
    expect(d.kpis.uploads_confirmed).toBe(1)
    expect(todoOf(d, 'participants_content_review')).toMatchObject({
      title: '콘텐츠 검수 단계 참여자',
      count: 1,
      unit: '명',
      href: `/admin/campaigns/${cid}`,
      tone: 'orange',
    })
    expect(todoOf(d, 'participants_content_review')!.detail).toContain('테스트브랜드 1명')

    // 최근 활동: 최신순 15건 (시각이 같으면 나중 기록 먼저)
    expect(d.recent_activity).toHaveLength(15)
    const order = d.recent_activity.map((a) => `${a.created_at}#${String(a.id).padStart(6, '0')}`)
    expect([...order].sort().reverse()).toEqual(order)
    expect(d.recent_activity[0]).toMatchObject({ entity_type: 'participation', entity_id: pid('@creator.2'), actor: '운영자' })
    expect(d.recent_activity[0].message).toContain('제품 발송')

    // 보류로 바꾸면 진행 현황·참여 KPI·콘텐츠 확인 할 일에서 빠진다
    await env.call('PATCH', `/api/admin/campaigns/${cid}`, { status: 'paused' })
    const paused = await getDashboard(env)
    expect(paused.campaign_progress).toEqual([])
    expect(paused.kpis).toMatchObject({ campaigns_active: 0, participants_active: 0, uploads_confirmed: 0 })
    expect(todoOf(paused, 'participants_content_review')).toBeUndefined()
  })

  it('진행중 캠페인이 먼저 오고, 샘플 광고주 캠페인은 표시되며, 최대 6개까지만 싣는다', async () => {
    const env = createTestEnv()
    // 1번: 샘플 광고주(가상) 요청
    submitRequest(env.ctx, { ...requestVariant(1), category: '뷰티', privacy_agreed: true }, { isSample: true })
    for (let i = 2; i <= 7; i++) await env.call('POST', '/api/public/requests', requestVariant(i))
    for (let i = 1; i <= 7; i++) {
      env.clock.advance(MINUTE)
      await approve(env, i)
    }
    await env.call('PATCH', '/api/admin/campaigns/1', { status: 'in_progress' })
    await env.call('PATCH', '/api/admin/campaigns/2', { status: 'completed' })

    const d = await getDashboard(env)
    expect(d.kpis.campaigns_active).toBe(6)
    // 진행중(1번) → 모집중은 최근 개설 순(7, 6, 5, 4, 3)
    expect(d.campaign_progress.map((b) => b.campaign.id)).toEqual([1, 7, 6, 5, 4, 3])
    expect(d.campaign_progress_more).toBe(0)
    expect(d.campaign_progress[0].is_sample).toBe(true)
    expect(d.campaign_progress.slice(1).every((b) => !b.is_sample)).toBe(true)
    expect(d.sample_data.advertisers).toBe(1)
    expect(d.campaign_progress.every((b) => b.recent_participants.length === 0)).toBe(true)

    // 7번째 활성 캠페인은 싣지 않고 남은 개수로 알려 준다
    await env.call('PATCH', '/api/admin/campaigns/2', { status: 'recruiting' })
    const more = await getDashboard(env)
    expect(more.kpis.campaigns_active).toBe(7)
    expect(more.campaign_progress).toHaveLength(6)
    expect(more.campaign_progress_more).toBe(1)
  })
})

describe('GET /api/admin/activity', () => {
  async function scenario(): Promise<TestEnv> {
    const env = createTestEnv()
    await env.call('POST', '/api/public/requests', sampleRequest)
    await env.call('POST', '/api/public/requests', secondRequest)
    await approve(env, 1)
    await env.call('POST', '/api/admin/requests/2/reject', { reason: '월 예산이 부족합니다.' })
    return env
  }

  it('기본은 전체 기록을 최신순으로 돌려준다', async () => {
    const env = await scenario()
    const res = await env.call('GET', '/api/admin/activity')
    expect(res.status).toBe(200)
    const items = res.body.items as ActivityEntry[]
    const total = env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log')!.n
    expect(items).toHaveLength(Math.min(total, 50))
    expect(items.map((a) => a.id)).toEqual([...items.map((a) => a.id)].sort((a, b) => b - a))
    expect(items[0].action).toBe('email.drafted')
    expect(new Set(items.map((a) => a.entity_type))).toEqual(new Set(['request', 'campaign', 'automation_job', 'email_draft']))
  })

  it('대상(entity_type)·번호(entity_id)·개수(limit)로 거를 수 있다', async () => {
    const env = await scenario()
    const requests = (await env.call('GET', '/api/admin/activity?entity_type=request')).body.items as ActivityEntry[]
    expect(requests.length).toBeGreaterThan(0)
    expect(requests.every((a) => a.entity_type === 'request')).toBe(true)

    const second = (await env.call('GET', '/api/admin/activity?entity_type=request&entity_id=2')).body.items as ActivityEntry[]
    expect(second.map((a) => a.action)).toEqual(['request.rejected', 'request.submitted'])
    expect(second.every((a) => a.entity_id === 2)).toBe(true)
    expect(second[0].actor).toBe('운영자')
    expect(second[1].actor).toBe('광고주')

    const jobs = (await env.call('GET', '/api/admin/activity?entity_type=automation_job')).body.items as ActivityEntry[]
    expect(jobs.every((a) => a.entity_type === 'automation_job')).toBe(true)
    expect(jobs.filter((a) => a.action === 'job.failed')).toHaveLength(2)
    expect(jobs.filter((a) => a.action === 'job.succeeded')).toHaveLength(2)

    const limited = (await env.call('GET', '/api/admin/activity?limit=3')).body.items as ActivityEntry[]
    expect(limited).toHaveLength(3)

    // 빈 값은 지정하지 않은 것으로 봅니다.
    const blank = await env.call('GET', '/api/admin/activity?entity_type=&entity_id=&limit=')
    expect(blank.status).toBe(200)
    expect(blank.body.items.length).toBeGreaterThan(3)

    const none = await env.call('GET', '/api/admin/activity?entity_type=backup')
    expect(none.status).toBe(200)
    expect(none.body.items).toEqual([])
  })

  it('과거 시각으로 남긴 기록(샘플 데이터 등)이 섞여도 일어난 시각 최신순으로 보여 준다', async () => {
    const env = createTestEnv()
    const at = (iso: string) => ({ db: env.ctx.db, now: () => new Date(iso) })
    logActivity(at('2026-11-09T00:00:00.000Z'), { entityType: 'campaign', entityId: 1, action: 'test.yesterday', actor: '운영자', message: '어제 기록' })
    logActivity(at('2026-11-01T00:00:00.000Z'), { entityType: 'campaign', entityId: 1, action: 'test.last_week', actor: '시스템', message: '지난주 기록(나중에 넣음)' })
    logActivity(at('2026-11-09T00:00:00.000Z'), { entityType: 'request', entityId: 1, action: 'test.same_time_later', actor: '광고주', message: '어제 같은 시각, 나중에 넣은 기록' })
    const expected = ['test.same_time_later', 'test.yesterday', 'test.last_week']
    const items = (await env.call('GET', '/api/admin/activity')).body.items as ActivityEntry[]
    expect(items.map((a) => a.action)).toEqual(expected)
    expect((await getDashboard(env)).recent_activity.map((a) => a.action)).toEqual(expected)
    const campaignOnly = (await env.call('GET', '/api/admin/activity?entity_type=campaign&entity_id=1')).body.items as ActivityEntry[]
    expect(campaignOnly.map((a) => a.action)).toEqual(['test.yesterday', 'test.last_week'])
  })

  it('잘못된 값은 한국어 사유와 함께 422 로 거절한다', async () => {
    const env = await scenario()
    const badType = await env.call('GET', '/api/admin/activity?entity_type=payments')
    expect(badType.status).toBe(422)
    expect(badType.body.error.code).toBe('VALIDATION_ERROR')
    expect(badType.body.error.fields.entity_type).toContain('활동 대상(entity_type)은')
    expect(badType.body.error.message).toContain('request')

    const idOnly = await env.call('GET', '/api/admin/activity?entity_id=2')
    expect(idOnly.status).toBe(422)
    expect(idOnly.body.error.fields.entity_id).toBe('대상 번호(entity_id)로 찾으려면 활동 대상(entity_type)도 함께 지정해 주세요.')

    for (const [query, field] of [
      ['entity_type=request&entity_id=abc', 'entity_id'],
      ['entity_type=request&entity_id=0', 'entity_id'],
      ['limit=0', 'limit'],
      ['limit=201', 'limit'],
      ['limit=ten', 'limit'],
      ['limit=2.5', 'limit'],
    ] as const) {
      const res = await env.call('GET', `/api/admin/activity?${query}`)
      expect(res.status, query).toBe(422)
      expect(res.body.error.fields[field], query).toMatch(/[가-힣]/)
    }
  })
})

describe('GET /api/admin/settings — 연동 상태', () => {
  it('데모 모드(인증 없음·데모 발송·데모 자동화)와 데이터 현황, 범위·의존을 보여 준다', async () => {
    const env = createTestEnv()
    await env.call('POST', '/api/public/requests', sampleRequest)
    const { email_draft_id } = await approve(env, 1)
    await env.call('POST', `/api/admin/emails/${email_draft_id}/approve`, {})
    await env.call('POST', `/api/admin/emails/${email_draft_id}/send`, {})
    insertInfluencer(env.ctx, { handle: '@sample.one' })
    env.ctx.db.run('UPDATE influencers SET is_sample = 1')

    const res = await env.call('GET', '/api/admin/settings')
    expect(res.status).toBe(200)
    const s = res.body as SettingsResponse
    expect(s.app).toMatchObject({ name: '053meta', version: expect.any(String) })
    expect(s.auth).toEqual({ demo: true, session_hours: 12 })
    expect(s.mail).toMatchObject({
      mode: 'demo',
      from: env.ctx.config.mail.from,
      from_name: env.ctx.config.mail.fromName,
      smtp_host: null,
      ready: false,
      outbox_dir: env.ctx.config.outboxDir,
      sent: { demo: 1, smtp: 0 },
    })
    expect(s.mail.note).toContain('MAIL_MODE=smtp')

    expect(s.automation.mode).toBe('demo')
    expect(s.automation.note).toBe('053ad.kr 자동화 소스·권한 확인 후 실제 어댑터 연결')
    expect(s.automation.jobs.map((j) => j.type)).toEqual([...JOB_TYPES])
    expect(s.automation.jobs.map((j) => j.label)).toEqual(JOB_TYPES.map((t) => JOB_TYPE_LABEL[t]))
    const byType = Object.fromEntries(s.automation.jobs.map((j) => [j.type, j.counts]))
    expect(byType.folder).toEqual({ pending: 0, running: 0, succeeded: 1, failed: 0 })
    expect(byType.form.failed).toBe(1)
    expect(byType.guide.failed).toBe(1)

    expect(s.data.database_path).toBe(':memory:')
    expect(s.data.backup_dir).toBe(env.ctx.config.backupDir)
    expect(s.data.schema_version).toBe(LATEST_SCHEMA_VERSION)
    expect(s.data.schema_latest).toBe(LATEST_SCHEMA_VERSION)
    expect(Object.keys(s.data.counts)).toEqual([...DATA_TABLES])
    expect(s.data.counts).toMatchObject({ advertisers: 1, influencers: 1, campaign_requests: 1, campaigns: 1, automation_jobs: 4, email_drafts: 1, email_send_log: 1 })
    expect(s.data.counts.activity_log).toBe(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log')!.n)
    expect(s.data.sample_rows).toEqual({ influencers: 1, advertisers: 0 })

    expect(s.scope.out_of_scope).toEqual([...OUT_OF_SCOPE])
    expect(s.scope.dependencies).toEqual([...SCOPE_DEPENDENCIES])
    expect(s.scope.dependencies).toHaveLength(2)
    // 연동 상태 화면에 그대로 보이므로 금액·예산·내부 판단 문장이 없어야 합니다.
    for (const d of s.scope.dependencies) expect(d).not.toMatch(/만 원|예산|견적|정산|미정|말한 적/)
  })

  it('SMTP 계정·비밀번호, 관리자 비밀번호, 세션 비밀값은 응답 어디에도 나오지 않는다', async () => {
    const secrets = {
      user: 'smtp-login-user-7731',
      pass: 'smtp-super-secret-pass-9!',
      admin: 'admin-password-5520',
    }
    const env = createTestEnv({
      adminPassword: secrets.admin,
      mail: {
        mode: 'smtp',
        from: 'ops@053meta.example.com',
        fromName: 'simfle 운영팀',
        smtp: { host: 'smtp.mail.example.com', port: 465, secure: true, user: secrets.user, pass: secrets.pass },
      },
    })

    // 비밀번호가 설정되면 연동 상태도 로그인 후에만 볼 수 있다
    for (const path of ['/api/admin/settings', '/api/admin/dashboard', '/api/admin/activity']) {
      const anon = await env.call('GET', path)
      expect(anon.status, path).toBe(401)
    }
    const login = await env.call('POST', '/api/auth/login', { password: secrets.admin })
    expect(login.status).toBe(200)
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0]
    expect(cookie).toMatch(/^meta053_session=/)

    const res = await env.call('GET', '/api/admin/settings', undefined, { cookie })
    expect(res.status).toBe(200)
    const s = res.body as SettingsResponse
    expect(s.auth.demo).toBe(false)
    expect(s.mail).toMatchObject({
      mode: 'smtp',
      from: 'ops@053meta.example.com',
      from_name: 'simfle 운영팀',
      smtp_host: 'smtp.mail.example.com',
      smtp_port: 465,
      smtp_secure: true,
      ready: true,
    })
    expect(s.mail.note).toContain('SMTP')

    const text = JSON.stringify(s)
    for (const secret of [secrets.user, secrets.pass, secrets.admin, env.ctx.config.sessionSecret]) {
      expect(text).not.toContain(secret)
    }
    expect(findKeys(s, ['user', 'pass', 'password', 'secret', 'auth_user', 'smtp_user', 'smtp_pass'])).toEqual([])

    // 대시보드도 실제 발송 모드를 그대로 알려 준다
    const d = (await env.call('GET', '/api/admin/dashboard', undefined, { cookie })).body as DashboardResponse
    expect(d.modes).toEqual({ mail: 'smtp', automation: 'demo', demo_auth: false })
    expect(JSON.stringify(d)).not.toContain(secrets.pass)
  })

  it('SMTP 서버 주소만 있고 MAIL_MODE 가 smtp 가 아니면 데모 발송이라고 안내한다', async () => {
    const env = createTestEnv({
      mail: { mode: 'demo', from: 'no-reply@example.com', fromName: 'simfle', smtp: { host: 'smtp.example.com', port: 587, secure: false, user: 'u-1', pass: 'p-1' } },
    })
    const s = (await env.call('GET', '/api/admin/settings')).body as SettingsResponse
    expect(s.mail).toMatchObject({ mode: 'demo', smtp_host: 'smtp.example.com', smtp_port: 587, smtp_secure: false, ready: false })
    expect(s.mail.note).toContain('MAIL_MODE가 smtp가 아니어서')
    expect(JSON.stringify(s)).not.toContain('p-1')
  })
})

/* ── QA 회귀: 대시보드 숫자·용어가 다른 화면과 어긋나지 않는다 ─────────────────── */

describe('GET /api/admin/dashboard — 다른 화면(요청·캠페인·자동화·메일·사이드바)과 같은 숫자·같은 말', () => {
  /** 요청 5건 → 3건 승인(캠페인 3개), 1건 거절, 1건 검토중 · 캠페인 1개 진행중·1개 완료 · 메일 승인·발송 실패 · 참여자 단계 변경 */
  async function busyScenario(): Promise<TestEnv> {
    const env = createTestEnv()
    for (let i = 1; i <= 5; i++) {
      env.clock.advance(MINUTE)
      expect((await env.call('POST', '/api/public/requests', requestVariant(i))).status).toBe(201)
    }
    for (const id of [1, 2, 3]) await approve(env, id)
    expect((await env.call('POST', '/api/admin/requests/4/reject', { reason: '월 예산이 부족합니다.' })).status).toBe(200)
    expect((await env.call('PATCH', '/api/admin/campaigns/1', { status: 'in_progress' })).status).toBe(200)
    // 완료 캠페인의 참여·업로드는 대시보드의 '모집·진행 중' 숫자에서 빠져야 합니다.
    const infIds = ['@kpi.one', '@kpi.two', '@kpi.three', '@kpi.four'].map((handle) => insertInfluencer(env.ctx, { handle }))
    for (const cid of [1, 2]) {
      const added = await env.call('POST', `/api/admin/campaigns/${cid}/participants`, { influencer_ids: infIds })
      expect(added.status).toBe(200)
      const [p1, p2, p3] = added.body.participants as Array<{ id: number }>
      await env.call('PATCH', `/api/admin/participations/${p1.id}`, { stage: 'content_review' })
      await env.call('PATCH', `/api/admin/participations/${p2.id}`, { stage: 'upload_confirmed', content_url: `https://example.com/posts/${cid}` })
      await env.call('PATCH', `/api/admin/participations/${p3.id}`, { stage: 'dropped' })
    }
    expect((await env.call('PATCH', '/api/admin/campaigns/2', { status: 'completed' })).status).toBe(200)
    // 메일: 승인 안내 초안 하나를 승인(발송 승인됨), 반송 주소 1건은 발송 실패
    const drafts = (await env.call('GET', '/api/admin/emails?tab=draft')).body.items as EmailDraft[]
    expect(drafts.length).toBeGreaterThan(0)
    expect((await env.call('POST', `/api/admin/emails/${drafts[0].id}/approve`, {})).status).toBe(200)
    const bounce = await customDraft(env, 'nobody@bounce.invalid')
    await env.call('POST', `/api/admin/emails/${bounce.id}/approve`, {})
    expect((await env.call('POST', `/api/admin/emails/${bounce.id}/send`, {})).body.draft.status).toBe('failed')
    return env
  }

  it('KPI·처리할 일 건수가 각 화면 API 의 건수와 같다', async () => {
    const env = await busyScenario()
    const d = await getDashboard(env)

    // 요청 승인 대기열: '검토중' 탭 건수
    const requests = (await env.call('GET', '/api/admin/requests?status=reviewing')).body
    expect(d.kpis.requests_reviewing).toBe(1)
    expect(d.kpis.requests_reviewing).toBe(requests.counts.reviewing)
    expect(d.kpis.requests_reviewing).toBe(requests.total)

    // 캠페인 화면: 상태별 수 (대시보드는 모집중 + 진행중을 '모집·진행 중'으로 함께 셉니다)
    const campaigns = (await env.call('GET', '/api/admin/campaigns')).body.items as Campaign[]
    const byStatus = (s: Campaign['status']) => campaigns.filter((c) => c.status === s)
    expect(d.kpis.campaigns_recruiting).toBe(byStatus('recruiting').length)
    expect(d.kpis.campaigns_in_progress).toBe(byStatus('in_progress').length)
    expect(d.kpis).toMatchObject({ campaigns_active: 2, campaigns_recruiting: 1, campaigns_in_progress: 1 })
    expect(d.kpis.campaigns_active).toBe(d.kpis.campaigns_recruiting + d.kpis.campaigns_in_progress)
    const active = campaigns.filter((c) => c.status === 'recruiting' || c.status === 'in_progress')
    expect(d.kpis.participants_active).toBe(active.reduce((s, c) => s + c.participant_count, 0))
    expect(d.kpis.uploads_confirmed).toBe(active.reduce((s, c) => s + c.stage_counts.upload_confirmed + c.stage_counts.settled, 0))
    // 1번(진행중) 4명 중 중단 1명 제외 = 3명, 업로드확인 1건 · 2번(완료) 캠페인의 참여·업로드는 세지 않음
    expect(d.kpis).toMatchObject({ participants_active: 3, uploads_confirmed: 1 })
    // 진행 현황 블록의 캠페인 숫자는 캠페인 화면과 똑같다
    for (const block of d.campaign_progress) {
      const same = campaigns.find((c) => c.id === block.campaign.id)!
      expect(block.campaign).toEqual(same)
    }
    expect(d.campaign_progress.map((b) => b.campaign.id).sort()).toEqual(active.map((c) => c.id).sort())

    // 자동화 실패 추적: '실패' 탭 건수
    const jobs = (await env.call('GET', '/api/admin/automation/jobs?status=failed')).body
    expect(d.kpis.jobs_failed).toBe(jobs.counts.failed)
    expect(d.kpis.jobs_failed).toBe(jobs.total)

    // 메일 검토·발송: '검토 대기'·'발송 승인됨'·'발송 실패' 탭 건수
    const emails = (await env.call('GET', '/api/admin/emails')).body
    expect(d.kpis.emails_awaiting_approval).toBe(emails.counts.draft)
    expect(d.kpis.emails_ready_to_send).toBe(emails.counts.approved)
    expect(d.kpis.emails_failed).toBe(emails.counts.failed)
    expect(d.kpis.emails_ready_to_send).toBe(1)
    expect(d.kpis.emails_failed).toBe(1)

    // 사이드바 배지
    const nav = (await env.call('GET', '/api/admin/nav-counts')).body
    expect(nav).toEqual({
      requests_reviewing: d.kpis.requests_reviewing,
      emails_pending: d.kpis.emails_awaiting_approval + d.kpis.emails_ready_to_send + d.kpis.emails_failed,
      jobs_failed: d.kpis.jobs_failed,
      campaigns_active: d.kpis.campaigns_active,
    })

    // 처리할 일 건수 = KPI 건수 (콘텐츠확인은 모집·진행 중 캠페인의 해당 단계 인원)
    const count = (key: DashboardTodoKey) => todoOf(d, key)?.count ?? 0
    expect(count('requests_reviewing')).toBe(d.kpis.requests_reviewing)
    expect(count('jobs_failed')).toBe(d.kpis.jobs_failed)
    expect(count('emails_awaiting_approval')).toBe(d.kpis.emails_awaiting_approval)
    expect(count('emails_ready_to_send')).toBe(d.kpis.emails_ready_to_send)
    expect(count('emails_failed')).toBe(d.kpis.emails_failed)
    expect(count('participants_content_review')).toBe(active.reduce((s, c) => s + c.stage_counts.content_review, 0))
    expect(count('participants_content_review')).toBe(1) // 완료된 2번 캠페인의 콘텐츠확인 1명은 빠짐
  })

  it('오늘 처리할 일 제목은 각 화면의 배지·탭과 같은 상태 이름을 쓴다', async () => {
    const env = await busyScenario()
    const d = await getDashboard(env)
    expect(todoKeys(d)).toEqual(['requests_reviewing', 'jobs_failed', 'emails_awaiting_approval', 'emails_ready_to_send', 'emails_failed', 'participants_content_review'])
    const title = (key: DashboardTodoKey) => todoOf(d, key)!.title
    expect(title('requests_reviewing')).toBe(`${REQUEST_STATUS_LABEL.reviewing} 요청`)
    expect(title('jobs_failed')).toBe(`자동화 ${JOB_STATUS_LABEL.failed}`)
    expect(title('emails_awaiting_approval')).toBe(`${EMAIL_STATUS_LABEL.draft} 메일`)
    expect(title('emails_ready_to_send')).toContain(EMAIL_STATUS_LABEL.approved.replace(/됨$/, '')) // '발송 승인됨' 탭
    expect(title('emails_failed')).toBe(`${EMAIL_STATUS_LABEL.failed} 메일`)
    expect(title('participants_content_review')).toContain(PARTICIPATION_STAGE_LABEL.content_review)
    // 예전 표현(다른 화면에 없는 상태 이름)은 쓰지 않는다
    const all = d.todo.map((t) => t.title).join(' | ')
    for (const stale of ['검토 대기 요청', '발송 승인 대기', '승인 완료', '콘텐츠 확인 대기']) expect(all).not.toContain(stale)
  })
})

describe('GET /api/admin/settings — SMTP 계정은 "설정됨" 여부만', () => {
  it('계정이 있으면 smtp_auth=true, 없으면 false, SMTP 서버가 없으면 null — 값은 어디에도 없다', async () => {
    const withUser = createTestEnv({
      mail: { mode: 'demo', from: 'no-reply@example.com', fromName: 'simfle', smtp: { host: 'smtp.example.com', port: 587, secure: false, user: 'qa-user-9911', pass: 'qa-pass-9911!' } },
    })
    const a = (await withUser.call('GET', '/api/admin/settings')).body as SettingsResponse
    expect(a.mail.smtp_auth).toBe(true)
    expect(JSON.stringify(a)).not.toMatch(/qa-user-9911|qa-pass-9911/)

    const noUser = createTestEnv({
      mail: { mode: 'smtp', from: 'no-reply@example.com', fromName: 'simfle', smtp: { host: 'smtp.example.com', port: 25, secure: false } },
    })
    const b = (await noUser.call('GET', '/api/admin/settings')).body as SettingsResponse
    expect(b.mail).toMatchObject({ mode: 'smtp', smtp_auth: false, ready: true })

    const none = (await createTestEnv().call('GET', '/api/admin/settings')).body as SettingsResponse
    expect(none.mail).toMatchObject({ smtp_host: null, smtp_auth: null })
    // 메일 속 진행 현황 링크 주소(PUBLIC_BASE_URL)는 화면에서 점검할 수 있게 그대로 알려 준다
    expect(none.app.public_base_url).toMatch(/^https?:\/\//)
  })
})

describe('GET /api/admin/dashboard — 캠페인이 아주 많을 때', () => {
  it('진행 현황은 보여 줄 6개만 같은 순서로 싣고, 설명 속 숫자는 천 단위 쉼표로 쓴다', async () => {
    const env = createTestEnv()
    const db = env.ctx.db
    const base = env.clock.now.getTime()
    db.run('BEGIN')
    for (let i = 0; i < 1200; i++) {
      const at = new Date(base - (1200 - i) * MINUTE).toISOString()
      const adv = db.insert(`INSERT INTO advertisers (company_name, contact_name, phone, email, is_sample, created_at) VALUES (?, '대량', '010-0000-0000', NULL, 0, ?)`, [`대량${i}`, at])
      const status = i % 3 === 0 ? 'in_progress' : i % 3 === 1 ? 'recruiting' : 'completed'
      const cid = db.insert(
        `INSERT INTO campaigns (advertiser_id, name, status, product_name, product_url, target_influencers, budget, created_at, updated_at)
         VALUES (?, ?, ?, '대량 제품', 'https://example.com/p', 10, 1000000, ?, ?)`,
        [adv, `대량 캠페인 ${i}`, status, at, at],
      )
      db.run(
        `INSERT INTO automation_jobs (campaign_id, type, status, attempts, last_error, created_at, updated_at) VALUES (?, 'form', 'failed', 1, '모집 마감일이 없어 신청서를 만들 수 없습니다.', ?, ?)`,
        [cid, at, at],
      )
    }
    db.run('COMMIT')

    const d = await getDashboard(env)
    expect(d.kpis).toMatchObject({ campaigns_active: 800, campaigns_in_progress: 400, campaigns_recruiting: 400, jobs_failed: 1200 })
    expect(d.campaign_progress).toHaveLength(6)
    expect(d.campaign_progress_more).toBe(794)
    // 진행중 먼저, 같은 상태는 최근 개설 순 — 캠페인 화면 목록에서 진행중만 골라 앞 6개와 같다
    const inProgress = ((await env.call('GET', '/api/admin/campaigns?status=in_progress')).body.items as Campaign[]).slice(0, 6)
    expect(d.campaign_progress.map((b) => b.campaign)).toEqual(inProgress)
    expect(todoOf(d, 'jobs_failed')!.detail).toBe('캠페인 1,200개에서 실패했고, 주요 사유는 모집 마감일 없음이에요')
  })
})
