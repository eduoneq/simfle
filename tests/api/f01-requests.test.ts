/**
 * 053-F01 광고주 요청·검토·진행현황 — 승인 대기열 API 추가 검수
 * (목록 필터·검색·건수·페이지, 없는 요청, 승인 → 캠페인·자동화·메일 초안 연결, 거절 사유, 공개 조회의 정보 보호, 진행 기록 순서)
 */
import { describe, expect, it } from 'vitest'
import { REJECTION_REASON_PRESETS } from '../../shared/domain'
import { requestCreateSchema, type RequestCreate } from '../../shared/schemas'
import { clientKey, isPrivateAddress } from '../../server/routes/public'
import { submitRequest } from '../../server/services/requests'
import { normalizeAmountText, parseDigits, parseKoreanAmount } from '../../src/features/apply/NumberInput'
import { togglePreset } from '../../src/features/requests/ReviewDialogs'
import { createTestEnv, insertInfluencer, sampleRequest, type TestEnv } from '../helpers'

type Overrides = Partial<Record<keyof typeof sampleRequest | 'desired_content_count' | 'message', unknown>>

async function submit(env: TestEnv, overrides: Overrides = {}): Promise<{ code: string; tracking_token: string }> {
  const res = await env.call('POST', '/api/public/requests', { ...sampleRequest, ...overrides })
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  return res.body
}

const codes = (body: { items: Array<{ code: string }> }) => body.items.map((r) => r.code)

async function list(env: TestEnv, query: Record<string, string | number | undefined>) {
  const qs = new URLSearchParams(Object.entries(query).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]]))).toString()
  return env.call('GET', `/api/admin/requests?${qs}`)
}

/** 회사 3곳 요청 (1분 간격) */
async function seedThree(env: TestEnv) {
  await submit(env, { company_name: '알파코스', contact_name: '김알파', product_name: '알파 진정 세럼', email: 'alpha@example.com', phone: '010-1111-0001' })
  env.clock.advance(60_000)
  await submit(env, { company_name: '베타푸드', contact_name: '이베타', product_name: '베타 그래놀라', email: 'beta@example.com', phone: '010-1111-0002' })
  env.clock.advance(60_000)
  await submit(env, { company_name: '감마리빙', contact_name: '박감마', product_name: '감마 극세사 이불', email: 'gamma@example.com', phone: '010-1111-0003' })
  env.clock.advance(60_000)
}

describe('053-F01 승인 대기열 — 목록 필터·검색·건수·페이지', () => {
  it('회사·제품·담당자·이메일로 검색하고, 상태 탭으로 거른다', async () => {
    const env = createTestEnv()
    await seedThree(env)

    expect(codes((await list(env, { status: 'all', q: '베타' })).body)).toEqual(['REQ-0002'])
    expect(codes((await list(env, { status: 'all', q: '이불' })).body)).toEqual(['REQ-0003'])
    expect(codes((await list(env, { status: 'all', q: '김알파' })).body)).toEqual(['REQ-0001'])
    expect(codes((await list(env, { status: 'all', q: 'gamma@' })).body)).toEqual(['REQ-0003'])
    expect((await list(env, { status: 'all', q: '없는회사' })).body).toMatchObject({ items: [], total: 0 })

    // 승인한 요청은 검토중 탭에서 빠지고 승인 탭에 나온다
    await env.call('POST', '/api/admin/requests/1/approve', {})
    expect((await list(env, { status: 'reviewing', q: '알파' })).body.total).toBe(0)
    expect(codes((await list(env, { status: 'approved', q: '알파' })).body)).toEqual(['REQ-0001'])
    expect(codes((await list(env, { status: 'all', q: '알파' })).body)).toEqual(['REQ-0001'])
  })

  it('REQ 코드는 REQ-0003 · req-3 · REQ3 · 0003 어느 형식으로도 찾는다', async () => {
    const env = createTestEnv()
    await seedThree(env)
    for (const q of ['REQ-0003', 'req-3', 'REQ3', '0003', 'Req-003']) {
      const res = await list(env, { status: 'all', q })
      expect(codes(res.body), q).toEqual(['REQ-0003'])
    }
  })

  it('검색어의 % 와 _ 는 와일드카드가 아니라 글자 그대로 찾는다', async () => {
    const env = createTestEnv()
    await submit(env, { company_name: '순면공방', product_name: '100% 순면 이불', phone: '010-2222-0001' })
    await submit(env, { company_name: '샘플상회', product_name: '1000원 샘플 키트', phone: '010-2222-0002' })
    await submit(env, { company_name: 'glow_lab', product_name: '광채 크림', phone: '010-2222-0003' })

    expect(codes((await list(env, { status: 'all', q: '100%' })).body)).toEqual(['REQ-0001'])
    expect(codes((await list(env, { status: 'all', q: '_' })).body)).toEqual(['REQ-0003'])
    expect((await list(env, { status: 'all', q: '%' })).body.total).toBe(1)
  })

  it('상태별 건수(counts)는 탭·검색어와 상관없이 전체 기준이다', async () => {
    const env = createTestEnv()
    await seedThree(env)
    await env.call('POST', '/api/admin/requests/1/approve', {})
    await env.call('POST', '/api/admin/requests/2/reject', { reason: '현재 운영 중인 카테고리와 맞지 않습니다.' })

    const expected = { reviewing: 1, approved: 1, rejected: 1, all: 3 }
    for (const query of [{ status: 'reviewing' }, { status: 'rejected' }, { status: 'all', q: '감마' }, { status: 'approved', q: '없는회사' }]) {
      const res = await list(env, query)
      expect(res.status).toBe(200)
      expect(res.body.counts, JSON.stringify(query)).toEqual(expected)
    }
    // 사이드바 배지(nav-counts)와도 같은 값
    const nav = await env.call('GET', '/api/admin/nav-counts')
    expect(nav.body.requests_reviewing).toBe(1)
  })

  it('검토중은 먼저 들어온 순(FIFO)으로 나누어 보여 주고, 범위를 넘으면 빈 페이지를 돌려준다', async () => {
    const env = createTestEnv()
    for (let i = 1; i <= 5; i++) {
      await submit(env, { company_name: `페이지브랜드${i}`, phone: `010-3333-000${i}` })
      env.clock.advance(60_000)
    }
    const p1 = await list(env, { status: 'reviewing', page: 1, page_size: 2 })
    expect(p1.body).toMatchObject({ total: 5, page: 1, page_size: 2 })
    expect(codes(p1.body)).toEqual(['REQ-0001', 'REQ-0002'])
    expect(codes((await list(env, { status: 'reviewing', page: 2, page_size: 2 })).body)).toEqual(['REQ-0003', 'REQ-0004'])
    expect(codes((await list(env, { status: 'reviewing', page: 3, page_size: 2 })).body)).toEqual(['REQ-0005'])
    const beyond = await list(env, { status: 'reviewing', page: 4, page_size: 2 })
    expect(beyond.body).toMatchObject({ items: [], total: 5, page: 4 })

    // 기본 탭은 검토중, 기본 페이지 크기 20
    const def = await env.call('GET', '/api/admin/requests')
    expect(def.body).toMatchObject({ total: 5, page: 1, page_size: 20 })

    // 처리된 요청(전체 탭)은 최근 처리한 순서
    env.clock.advance(60_000)
    await env.call('POST', '/api/admin/requests/2/approve', {})
    expect(codes((await list(env, { status: 'all', page_size: 2 })).body)).toEqual(['REQ-0002', 'REQ-0005'])
  })

  it('잘못된 목록 조건은 한국어 안내와 함께 422', async () => {
    const env = createTestEnv()
    const tooBig = await list(env, { page_size: 101 })
    expect(tooBig.status).toBe(422)
    expect(tooBig.body.error.code).toBe('VALIDATION_ERROR')
    const badStatus = await list(env, { status: 'deleted' })
    expect(badStatus.status).toBe(422)
    expect(badStatus.body.error.fields.status).toBeTruthy()
  })
})

describe('053-F01 없는 요청 · 잘못된 주소', () => {
  it('없는 요청 id 는 404, 형식이 틀린 id 는 400 이고 사유가 한국어로 온다', async () => {
    const env = createTestEnv()
    const detail = await env.call('GET', '/api/admin/requests/999')
    expect(detail.status).toBe(404)
    expect(detail.body.error.code).toBe('NOT_FOUND')
    expect(detail.body.error.message).toContain('REQ-0999')

    expect((await env.call('POST', '/api/admin/requests/999/approve', {})).status).toBe(404)
    expect((await env.call('POST', '/api/admin/requests/999/reject', { reason: '사유를 적었습니다.' })).status).toBe(404)

    const bad = await env.call('GET', '/api/admin/requests/abc')
    expect(bad.status).toBe(400)
    expect(bad.body.error.code).toBe('INVALID_ID')
    expect(bad.body.error.message).toContain('잘못된 주소')
  })

  it('없는 조회 토큰·형식이 틀린 토큰은 404', async () => {
    const env = createTestEnv()
    await submit(env)
    const unknown = await env.call('GET', '/api/public/requests/AAAAAAAAAAAAAAAAAAAAAAAA')
    expect(unknown.status).toBe(404)
    expect(unknown.body.error.message).toContain('찾을 수 없어요')
    expect((await env.call('GET', '/api/public/requests/short')).status).toBe(404)
    expect((await env.call('GET', `/api/public/requests/${encodeURIComponent("x' OR 1=1 --xxxxxxxx")}`)).status).toBe(404)
  })
})

describe('053-F01 승인 → 캠페인 · 자동화 · 안내 메일 초안 연결', () => {
  it('승인하면 캠페인이 개설되고, 자동화 4종이 실행되며, 메일은 초안으로만 만들어진다', async () => {
    const env = createTestEnv()
    const created = await submit(env)
    env.clock.advance(30 * 60_000)
    const approve = await env.call('POST', '/api/admin/requests/1/approve', { note: '뷰티 우수 채널 위주로 선정' })
    expect(approve.status).toBe(200)
    const { request, campaign_id, email_draft_id } = approve.body
    expect(request).toMatchObject({
      status: 'approved',
      campaign_id,
      review_note: '뷰티 우수 채널 위주로 선정',
      reviewed_by: '운영자',
      reviewed_at: '2026-11-10T01:30:00.000Z',
      rejection_reason: null,
    })

    // 캠페인: 요청 조건이 그대로 옮겨진다
    const camp = await env.call('GET', `/api/admin/campaigns/${campaign_id}`)
    expect(camp.status).toBe(200)
    expect(camp.body.campaign).toMatchObject({
      code: 'CMP-0001',
      request_id: 1,
      status: 'recruiting',
      name: `${sampleRequest.product_name} 시딩 캠페인`,
      product_url: sampleRequest.product_url,
      target_influencers: sampleRequest.min_influencers,
      budget: sampleRequest.monthly_budget,
      failed_jobs: 2,
    })

    // 자동화: 폴더·시트는 성공, 마감일·가이드가 없는 신청서·가이드는 사유와 함께 실패
    const jobs = await env.call('GET', `/api/admin/automation/jobs?campaign_id=${campaign_id}`)
    const byType = Object.fromEntries(jobs.body.items.map((j: { type: string }) => [j.type, j]))
    expect(Object.keys(byType).sort()).toEqual(['folder', 'form', 'guide', 'sheet'])
    expect(byType.folder).toMatchObject({ status: 'succeeded', attempts: 1 })
    expect(byType.sheet).toMatchObject({ status: 'succeeded' })
    expect(byType.form.status).toBe('failed')
    expect(byType.form.last_error).toContain('모집 마감일')
    expect(byType.guide.status).toBe('failed')
    expect(byType.guide.last_error).toContain('가이드 본문')
    expect(byType.folder.output_url).toMatch(/^demo:\/\//)

    // 메일: 승인 안내 초안(검토 대기) — 발송 기록 없음, 조회 링크 포함
    expect(email_draft_id).toBeTypeOf('number')
    const mail = await env.call('GET', `/api/admin/emails/${email_draft_id}`)
    expect(mail.body.draft).toMatchObject({
      template: 'request_approved',
      status: 'draft',
      request_id: 1,
      campaign_id,
      to_email: sampleRequest.email,
      to_name: sampleRequest.contact_name,
      sent_at: null,
    })
    expect(mail.body.draft.body).toContain(`/track/${created.tracking_token}`)
    expect(mail.body.logs).toHaveLength(0)

    // 상세: 캠페인·메일 초안·활동 기록이 요청에 묶여 있다
    const detail = await env.call('GET', '/api/admin/requests/1')
    expect(detail.body.request.campaign_id).toBe(campaign_id)
    expect(detail.body.email_drafts.map((d: { id: number }) => d.id)).toEqual([email_draft_id])
    const actions = detail.body.activity.map((a: { action: string }) => a.action)
    expect(actions).toEqual(['request.approved', 'request.submitted'])
    expect(detail.body.activity[0].message).toContain('뷰티 우수 채널 위주로 선정')

    // 광고주 조회 화면에도 캠페인이 이어진다
    const track = await env.call('GET', `/api/public/requests/${created.tracking_token}`)
    expect(track.body).toMatchObject({ status: 'approved', reviewed_at: '2026-11-10T01:30:00.000Z' })
    expect(track.body.campaign).toMatchObject({ code: 'CMP-0001', status: 'recruiting', target_influencers: sampleRequest.min_influencers, participants: [] })
  })

  it('광고주 이메일이 없으면 승인·거절 안내 초안 없이 처리되고, 그 사실이 활동 기록에 남는다', async () => {
    const env = createTestEnv()
    await submit(env, { email: '', company_name: '전화만브랜드', phone: '010-4444-0001' })
    await submit(env, { email: '', company_name: '전화만브랜드2', phone: '010-4444-0002' })

    const approve = await env.call('POST', '/api/admin/requests/1/approve', {})
    expect(approve.status).toBe(200)
    expect(approve.body.email_draft_id).toBeNull()
    expect(approve.body.campaign_id).toBeTypeOf('number')
    const detail = await env.call('GET', '/api/admin/requests/1')
    expect(detail.body.email_drafts).toEqual([])
    expect(detail.body.activity.map((a: { action: string }) => a.action)).toContain('request.no_email')

    const reject = await env.call('POST', '/api/admin/requests/2/reject', { reason: '광고 심의상 집행이 어려운 품목입니다.' })
    expect(reject.status).toBe(200)
    expect(reject.body.email_draft_id).toBeNull()
  })

  it('승인 직후 자동화 실행이 예외로 끝나도 승인 결과는 200 으로 돌려주고, 작업은 대기로 남는다', async () => {
    const env = createTestEnv()
    await submit(env)
    // 승인 커밋 뒤 "대기 작업 조회" 단계에서 DB 장애가 난 상황을 흉내 냅니다.
    const db = env.ctx.db
    const original = db.all.bind(db)
    db.all = ((sql: string, params?: Parameters<typeof db.all>[1]) => {
      if (sql.includes('FROM automation_jobs j') && (params as Record<string, unknown> | undefined)?.status === 'pending') {
        throw new Error('database is locked')
      }
      return original(sql, params)
    }) as typeof db.all
    const res = await env.call('POST', '/api/admin/requests/1/approve', {})
    db.all = original

    expect(res.status).toBe(200)
    expect(res.body.request.status).toBe('approved')
    const camp = await env.call('GET', `/api/admin/campaigns/${res.body.campaign_id}`)
    expect(camp.body.jobs.map((j: { status: string }) => j.status)).toEqual(['pending', 'pending', 'pending', 'pending'])
    expect(camp.body.activity.map((a: { action: string }) => a.action)).toContain('campaign.automation_error')
    // 다시 승인하면 이미 처리된 요청이라는 409
    const again = await env.call('POST', '/api/admin/requests/1/approve', {})
    expect(again.status).toBe(409)
  })
})

describe('053-F01 거절 사유', () => {
  it('거절 사유는 2자 이상 500자 이하이고, 공백만 있으면 안 된다', async () => {
    const env = createTestEnv()
    await submit(env)
    for (const reason of ['', 'a', '   ', ' 가 ']) {
      const res = await env.call('POST', '/api/admin/requests/1/reject', { reason })
      expect(res.status, JSON.stringify(reason)).toBe(422)
      expect(res.body.error.fields.reason).toContain('반려 사유')
    }
    const tooLong = await env.call('POST', '/api/admin/requests/1/reject', { reason: '가'.repeat(501) })
    expect(tooLong.status).toBe(422)
    expect(tooLong.body.error.fields.reason).toContain('500자')
    const missing = await env.call('POST', '/api/admin/requests/1/reject', {})
    expect(missing.status).toBe(422)

    // 실패한 시도는 상태를 바꾸지 않는다
    expect((await env.call('GET', '/api/admin/requests/1')).body.request.status).toBe('reviewing')

    const ok = await env.call('POST', '/api/admin/requests/1/reject', { reason: '  예산 부족  ' })
    expect(ok.status).toBe(200)
    expect(ok.body.request).toMatchObject({ status: 'rejected', rejection_reason: '예산 부족', campaign_id: null })
  })

  it('거절 사유는 안내 메일 초안과 광고주 조회 화면에 그대로 들어가고, 다시 처리하면 409', async () => {
    const env = createTestEnv()
    const created = await submit(env)
    const reason = '월 예산 대비 최소 인플루언서 수가 많아 진행이 어렵습니다. 인원을 5명 내외로 조정해 주세요.'
    const res = await env.call('POST', '/api/admin/requests/1/reject', { reason })
    const mail = await env.call('GET', `/api/admin/emails/${res.body.email_draft_id}`)
    expect(mail.body.draft).toMatchObject({ template: 'request_rejected', status: 'draft', request_id: 1 })
    expect(mail.body.draft.body).toContain(reason)

    const track = await env.call('GET', `/api/public/requests/${created.tracking_token}`)
    expect(track.body).toMatchObject({ status: 'rejected', rejection_reason: reason, campaign: null })

    const again = await env.call('POST', '/api/admin/requests/1/reject', { reason: '다른 사유입니다.' })
    expect(again.status).toBe(409)
    expect(again.body.error.message).toContain("이미 '반려' 처리된 요청")
    const approve = await env.call('POST', '/api/admin/requests/1/approve', {})
    expect(approve.status).toBe(409)
    expect((await env.call('GET', '/api/admin/requests/1')).body.request.rejection_reason).toBe(reason)
  })
})

describe('053-F01 광고주 조회 화면(공개) — 내부 정보 보호', () => {
  it('연락처·이메일·담당자·검토 메모와 인플루언서 실명·계정은 내려 주지 않는다', async () => {
    const env = createTestEnv()
    const created = await submit(env, {
      contact_name: '비밀담당자',
      phone: '010-9876-5432',
      email: 'secret.owner@test-brand.example.com',
    })
    await env.call('POST', '/api/admin/requests/1/approve', { note: '내부 검토 메모 — 광고주 비공개' })
    const inf = insertInfluencer(env.ctx, { handle: '@secret.creator', display_name: '비공개크리에이터', email: 'creator.private@example.com' })
    const add = await env.call('POST', '/api/admin/campaigns/1/participants', { influencer_ids: [inf] })
    expect(add.status).toBe(200)

    const track = await env.call('GET', `/api/public/requests/${created.tracking_token}`)
    expect(track.status).toBe(200)
    expect(Object.keys(track.body).sort()).toEqual([
      'campaign',
      'code',
      'company_name',
      'product_name',
      'product_url',
      'rejection_reason',
      'reviewed_at',
      'status',
      'submitted_at',
      'timeline',
    ])
    expect(Object.keys(track.body.campaign.participants[0]).sort()).toEqual(['alias', 'stage', 'updated_at'])
    expect(track.body.campaign.participants[0].alias).toBe('@se******')

    const json = JSON.stringify(track.body)
    for (const secret of ['010-9876-5432', '98765432', 'secret.owner', '비밀담당자', '내부 검토 메모', 'secret.creator', '비공개크리에이터', 'creator.private', 'tracking_token']) {
      expect(json, secret).not.toContain(secret)
    }
  })
})

describe('053-F01 진행 기록(timeline) 순서', () => {
  it('접수 → 승인 → 섭외 시작 → 단계 업데이트 순으로 시간순 정렬된다', async () => {
    const env = createTestEnv()
    const created = await submit(env) // 01:00
    env.clock.advance(2 * 3_600_000) // 03:00 승인
    await env.call('POST', '/api/admin/requests/1/approve', {})
    env.clock.advance(3_600_000) // 04:00 섭외
    const a = insertInfluencer(env.ctx, { handle: '@timeline.one' })
    const b = insertInfluencer(env.ctx, { handle: '@timeline.two' })
    const add = await env.call('POST', '/api/admin/campaigns/1/participants', { influencer_ids: [a, b] })
    env.clock.advance(3_600_000) // 05:00 단계 이동
    await env.call('PATCH', `/api/admin/participations/${add.body.participants[0].id}`, { stage: 'approved' })

    const track = await env.call('GET', `/api/public/requests/${created.tracking_token}`)
    const timeline = track.body.timeline as Array<{ at: string; message: string }>
    expect(timeline.map((t) => t.at)).toEqual([
      '2026-11-10T01:00:00.000Z',
      '2026-11-10T03:00:00.000Z',
      '2026-11-10T04:00:00.000Z',
      '2026-11-10T05:00:00.000Z',
    ])
    expect(timeline.map((t) => t.message)).toEqual([
      '캠페인 요청이 접수됐어요. 운영팀이 검토 중이에요.',
      '요청이 수락되어 캠페인이 개설됐어요.',
      '인플루언서 섭외를 시작했어요. (현재 2명 참여)',
      '참여 인플루언서의 진행 단계가 업데이트되고 있어요.',
    ])
    expect(track.body.campaign.stage_counts).toMatchObject({ applied: 1, approved: 1 })
  })

  it('거절된 요청은 접수 → 거절 두 줄이고, 검토중 요청은 접수 한 줄이다', async () => {
    const env = createTestEnv()
    const r1 = await submit(env, { company_name: '거절브랜드', phone: '010-5555-0001' })
    const r2 = await submit(env, { company_name: '대기브랜드', phone: '010-5555-0002' })
    env.clock.advance(86_400_000)
    await env.call('POST', '/api/admin/requests/1/reject', { reason: '제품 정보(URL·가격)를 확인할 수 없습니다.' })

    const rejected = await env.call('GET', `/api/public/requests/${r1.tracking_token}`)
    expect(rejected.body.timeline.map((t: { at: string }) => t.at)).toEqual(['2026-11-10T01:00:00.000Z', '2026-11-11T01:00:00.000Z'])
    expect(rejected.body.timeline[1].message).toContain('반려')

    const reviewing = await env.call('GET', `/api/public/requests/${r2.tracking_token}`)
    expect(reviewing.body).toMatchObject({ status: 'reviewing', reviewed_at: null, rejection_reason: null, campaign: null })
    expect(reviewing.body.timeline).toHaveLength(1)
  })
})

/* ── QA 보완(회귀 테스트) ─────────────────────────────────── */

describe('053-F01 공개 요청이 기존 광고주 정보를 덮어쓰지 않는다', () => {
  it('같은 회사·연락처로 다른 담당자·이메일이 들어와도 이전 요청의 연락처와 안내 메일 수신 주소는 그대로다', async () => {
    const env = createTestEnv()
    const first = await submit(env, { company_name: '덮어쓰기브랜드', phone: '010-7777-1111', contact_name: '진짜담당자', email: 'owner@victim.example.com' })
    await submit(env, { company_name: '덮어쓰기브랜드', phone: '01077771111', contact_name: '다른사람', email: 'attacker@evil.example.com', product_name: '아무 제품' })

    const a = (await env.call('GET', '/api/admin/requests/1')).body.request
    const b = (await env.call('GET', '/api/admin/requests/2')).body.request
    expect(a.advertiser).toMatchObject({ contact_name: '진짜담당자', email: 'owner@victim.example.com' })
    expect(b.advertiser).toMatchObject({ contact_name: '다른사람', email: 'attacker@evil.example.com' })
    expect(b.advertiser.id).not.toBe(a.advertiser.id)

    // 1번 요청을 승인하면 안내 메일 초안은 1번 요청을 보낸 주소로 간다(조회 링크가 다른 사람에게 가지 않음)
    const approve = await env.call('POST', '/api/admin/requests/1/approve', {})
    const draft = (await env.call('GET', `/api/admin/emails/${approve.body.email_draft_id}`)).body.draft
    expect(draft.to_email).toBe('owner@victim.example.com')
    expect(draft.body).toContain(first.tracking_token)

    // 담당자·이메일까지 같으면 같은 광고주로 묶는다(하이픈·공백 차이는 무시)
    await submit(env, { company_name: '덮어쓰기브랜드', phone: '010 7777 1111', contact_name: '진짜담당자', email: 'owner@victim.example.com', product_name: '두 번째 제품' })
    expect((await env.call('GET', '/api/admin/requests/3')).body.request.advertiser.id).toBe(a.advertiser.id)
  })

  it('실제 요청이 샘플 광고주와 연락처가 같아도 샘플로 묶이지 않는다', async () => {
    const env = createTestEnv()
    submitRequest(env.ctx, { ...sampleRequest, privacy_agreed: true } as RequestCreate, { isSample: true })
    await submit(env)
    const real = (await env.call('GET', '/api/admin/requests/2')).body.request
    expect(real.advertiser.is_sample).toBe(false)
    expect((await env.call('GET', '/api/admin/requests/1')).body.request.advertiser.is_sample).toBe(true)
  })

  it('접수 기록에 개인정보 수집·이용 동의가 남는다', async () => {
    const env = createTestEnv()
    await submit(env)
    const detail = await env.call('GET', '/api/admin/requests/1')
    const submitted = detail.body.activity.find((a: { action: string }) => a.action === 'request.submitted')
    expect(submitted.meta).toMatchObject({ privacy_agreed: true })
    expect(submitted.actor).toBe('광고주')
  })
})

describe('053-F01 같은 제출을 두 번 보내도 요청은 하나만 만들어진다', () => {
  it('같은 제출 키(submission_id)와 같은 내용이면 동시에 와도 처음 요청을 돌려준다', async () => {
    const env = createTestEnv()
    const body = { ...sampleRequest, submission_id: 'form-abcdef-123456' }
    const results = await Promise.all([1, 2, 3].map(() => env.call('POST', '/api/public/requests', body)))
    expect(results.map((r) => r.status)).toEqual([201, 201, 201])
    expect(new Set(results.map((r) => r.body.tracking_token)).size).toBe(1)
    expect(new Set(results.map((r) => r.body.code))).toEqual(new Set(['REQ-0001']))
    expect((await list(env, { status: 'all' })).body.total).toBe(1)

    // 응답을 못 받고 다시 보낸 경우(같은 키·같은 내용)도 새로 만들지 않는다
    const retry = await env.call('POST', '/api/public/requests', body)
    expect(retry.body.code).toBe('REQ-0001')

    // 내용을 고쳐 보내면 새 요청, 키가 없으면 매번 새 요청
    const edited = await env.call('POST', '/api/public/requests', { ...body, product_name: '고친 제품명' })
    expect(edited.body.code).toBe('REQ-0002')
    await env.call('POST', '/api/public/requests', sampleRequest)
    await env.call('POST', '/api/public/requests', sampleRequest)
    expect((await list(env, { status: 'all' })).body.total).toBe(4)
  })

  it('Idempotency-Key 머리글도 같은 키로 쓴다', async () => {
    const env = createTestEnv()
    const h = { 'idempotency-key': 'header-key-0001' }
    const a = await env.call('POST', '/api/public/requests', sampleRequest, h)
    const b = await env.call('POST', '/api/public/requests', sampleRequest, h)
    expect(b.body.tracking_token).toBe(a.body.tracking_token)
    expect((await list(env, { status: 'all' })).body.total).toBe(1)
  })
})

describe('053-F01 공개 요청 접수 보호 — 본문 크기·요청 제한', () => {
  it('64KB 를 넘는 본문은 읽지 않고 한국어 안내와 함께 413', async () => {
    const env = createTestEnv()
    const res = await env.call('POST', '/api/public/requests', { ...sampleRequest, message: '가'.repeat(30_000) })
    expect(res.status).toBe(413)
    expect(res.body.error).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' })
    expect(res.body.error.message).toContain('너무 길어요')
    expect((await list(env, { status: 'all' })).body.total).toBe(0)
  })

  it('X-Forwarded-For 를 바꿔 보내도 인터넷에서 바로 들어온 연결은 소켓 주소로 제한한다', async () => {
    const env = createTestEnv()
    const socketEnv = { incoming: { socket: { remoteAddress: '203.0.113.9' } } }
    const statuses: number[] = []
    for (let i = 0; i < 22; i++) {
      const res = await env.app.request(
        '/api/public/requests',
        { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${i}` }, body: JSON.stringify({}) },
        socketEnv,
      )
      statuses.push(res.status)
    }
    expect(statuses.slice(0, 20).every((s) => s === 422)).toBe(true)
    expect(statuses.slice(20)).toEqual([429, 429])
  })

  it('clientKey: 기본은 소켓 주소만 쓰고, TRUST_PROXY 일 때만 X-Forwarded-For 의 맨 끝 값(없으면 X-Real-IP)을 믿는다', () => {
    const ctxOf = (remoteAddress: string | null, headers: Record<string, string>) => ({
      req: { header: (n: string) => headers[n.toLowerCase()] },
      env: remoteAddress ? { incoming: { socket: { remoteAddress } } } : undefined,
    })
    // TRUST_PROXY 없음(기본): 같은 기기·내부망에서 와도 머리글은 무시 (꾸민 X-Forwarded-For 로 제한을 피하지 못함)
    expect(clientKey(ctxOf('203.0.113.9', { 'x-forwarded-for': '1.1.1.1' }))).toBe('203.0.113.9')
    expect(clientKey(ctxOf('127.0.0.1', { 'x-forwarded-for': '6.6.6.6, 198.51.100.7' }))).toBe('127.0.0.1')
    expect(clientKey(ctxOf('::ffff:10.0.0.5', { 'x-real-ip': '198.51.100.8' }))).toBe('::ffff:10.0.0.5')
    expect(clientKey(ctxOf('192.168.0.2', {}))).toBe('192.168.0.2')
    expect(clientKey(ctxOf(null, { 'x-forwarded-for': '6.6.6.6' }))).toBe('local')
    // TRUST_PROXY=true: 프록시가 마지막에 덧붙인 값(맨 끝)만 — 앞쪽(클라이언트가 꾸민 값)은 보지 않음
    expect(clientKey(ctxOf('127.0.0.1', { 'x-forwarded-for': '6.6.6.6, 198.51.100.7' }), true)).toBe('198.51.100.7')
    expect(clientKey(ctxOf('::ffff:10.0.0.5', { 'x-real-ip': '198.51.100.8' }), true)).toBe('198.51.100.8')
    expect(clientKey(ctxOf('10.0.0.5', { 'x-forwarded-for': '198.51.100.9', 'x-real-ip': '6.6.6.6' }), true)).toBe('198.51.100.9')
    expect(clientKey(ctxOf('192.168.0.2', {}), true)).toBe('192.168.0.2')
    expect(clientKey(ctxOf(null, {}), true)).toBe('local')
    expect(isPrivateAddress('172.20.1.1')).toBe(true)
    expect(isPrivateAddress('172.32.0.1')).toBe(false)
    expect(isPrivateAddress('fd12:3456::1')).toBe(true)
    expect(isPrivateAddress('2001:db8::1')).toBe(false)
  })
})

describe('053-F01 조사·주소 형식', () => {
  it('없는 요청·처리 기록은 받침에 맞는 조사(을/를)로 안내한다', async () => {
    const env = createTestEnv()
    expect((await env.call('GET', '/api/admin/requests/12')).body.error.message).toBe('요청 REQ-0012를 찾을 수 없어요.')
    expect((await env.call('GET', '/api/admin/requests/16')).body.error.message).toBe('요청 REQ-0016을 찾을 수 없어요.')
    expect((await env.call('GET', '/api/public/requests/AAAAAAAAAAAAAAAAAAAAAAAA')).body.error.message).toBe('요청을 찾을 수 없어요.')

    await submit(env)
    await submit(env, { company_name: '둘째브랜드', phone: '010-1212-3434' })
    await env.call('POST', '/api/admin/requests/1/approve', {})
    await env.call('POST', '/api/admin/requests/2/reject', { reason: '예산이 부족합니다.' })
    const m1 = (await env.call('GET', '/api/admin/requests/1')).body.activity[0].message
    const m2 = (await env.call('GET', '/api/admin/requests/2')).body.activity[0].message
    expect(m1).toBe('요청 REQ-0001을 수락했어요.')
    expect(m2).toBe('요청 REQ-0002를 반려했어요. 사유: 예산이 부족합니다.')
    expect(`${m1}${m2}`).not.toContain('을(를)')
  })

  it('요청 번호는 숫자만 받는다 ("1e3"·"1.0"·아주 큰 수는 400)', async () => {
    const env = createTestEnv()
    await submit(env)
    for (const raw of ['1e3', '1.0', '99999999999999999999999', '0', '-1', 'REQ-0001']) {
      const res = await env.call('GET', `/api/admin/requests/${encodeURIComponent(raw)}`)
      expect(res.status, raw).toBe(400)
      expect(res.body.error.code).toBe('INVALID_ID')
    }
    expect((await env.call('GET', '/api/admin/requests/0001')).body.request.code).toBe('REQ-0001')
  })
})

describe('053-F01 승인 대기열 검색 보완', () => {
  it('REQ 코드는 띄어 쓰거나 #·밑줄로 적어도 찾고, 코드가 맞는 요청을 맨 앞에 둔다', async () => {
    const env = createTestEnv()
    await seedThree(env)
    for (const q of ['REQ 0003', '#3', 'REQ_0003', 'REQ–0003']) {
      expect(codes((await list(env, { status: 'all', q })).body), q).toEqual(['REQ-0003'])
    }
    // 회사 이름에 숫자가 있어도 번호가 정확히 맞는 요청이 먼저
    await submit(env, { company_name: '브랜드3호', phone: '010-1111-0004' })
    expect(codes((await list(env, { status: 'reviewing', q: '3' })).body)).toEqual(['REQ-0003', 'REQ-0004'])
  })

  it('연락처(하이픈 유무 무관)·띄어 쓴 여러 낱말·CMP 캠페인 코드로 찾는다', async () => {
    const env = createTestEnv()
    await seedThree(env)
    expect(codes((await list(env, { status: 'all', q: '010-1111-0002' })).body)).toEqual(['REQ-0002'])
    expect(codes((await list(env, { status: 'all', q: '01011110002' })).body)).toEqual(['REQ-0002'])
    expect(codes((await list(env, { status: 'all', q: '베타푸드 그래놀라' })).body)).toEqual(['REQ-0002'])
    expect((await list(env, { status: 'all', q: '베타푸드 이불' })).body.total).toBe(0)
    const approve = await env.call('POST', '/api/admin/requests/3/approve', {})
    const cmp = `CMP-${String(approve.body.campaign_id).padStart(4, '0')}`
    expect(codes((await list(env, { status: 'all', q: cmp })).body)).toEqual(['REQ-0003'])
    expect((await list(env, { status: 'reviewing', q: cmp })).body.total).toBe(0)
  })
})

describe('053-F01 광고주 진행 현황 — 참여 인원 기준', () => {
  it('중단한 인플루언서는 진행 기록의 "현재 n명 참여"에서 빠진다', async () => {
    const env = createTestEnv()
    const created = await submit(env)
    await env.call('POST', '/api/admin/requests/1/approve', {})
    const a = insertInfluencer(env.ctx, { handle: '@active.one' })
    const b = insertInfluencer(env.ctx, { handle: '@dropped.two' })
    const add = await env.call('POST', '/api/admin/campaigns/1/participants', { influencer_ids: [a, b] })
    await env.call('PATCH', `/api/admin/participations/${add.body.participants[1].id}`, { stage: 'dropped' })
    const track = await env.call('GET', `/api/public/requests/${created.tracking_token}`)
    expect(track.body.timeline.map((t: { message: string }) => t.message)).toContain('인플루언서 섭외를 시작했어요. (현재 1명 참여)')
  })
})

describe('053-F01 요청 폼 숫자 입력 — 붙여 넣은 금액을 몰래 다른 수로 바꾸지 않는다', () => {
  it('한글 단위·통화 기호·전각 숫자는 금액으로 바꾼다', () => {
    expect(normalizeAmountText('3,000,000원')).toBe('3,000,000')
    expect(normalizeAmountText('₩ 3,000')).toBe('3,000')
    expect(normalizeAmountText('300만원')).toBe('3,000,000')
    expect(normalizeAmountText('300만 원')).toBe('3,000,000')
    expect(normalizeAmountText('1억 5천만원')).toBe('150,000,000')
    expect(normalizeAmountText('1.5억')).toBe('150,000,000')
    expect(normalizeAmountText('3만5천')).toBe('35,000')
    expect(normalizeAmountText('１２３')).toBe('123')
    expect(normalizeAmountText('32,000.00')).toBe('32,000')
    expect(parseKoreanAmount('1.1만')).toBe(11_000)
  })

  it('소수·음수·해석할 수 없는 글자는 그대로 남겨 검증이 안내하게 한다', () => {
    expect(normalizeAmountText('1500000.50')).toBe('1,500,000.5')
    expect(normalizeAmountText('-500000')).toBe('-500,000')
    expect(normalizeAmountText('삼백만원')).toBeNull()
    expect(normalizeAmountText('3e6')).toBeNull()
    expect(normalizeAmountText('1만2억')).toBeNull()
    // 입력 중(tidy=false)에는 친 그대로 — "1." 다음에 5 를 쳐도 15 가 되지 않게
    expect(normalizeAmountText('1.', false)).toBe('1.')
    expect(normalizeAmountText('32,000.0', false)).toBe('32,000.0')
    // 폼 검증(서버와 같은 스키마)이 실패 사유를 보여 준다
    const check = (v: string) => requestCreateSchema.safeParse({ ...sampleRequest, monthly_budget: v }).error?.issues[0]?.message
    expect(check('1,500,000.5')).toBe('월 예산은 정수로 입력해 주세요.')
    expect(check('-500,000')).toBe('월 예산은 10,000 이상이어야 해요.')
    expect(check('삼백만원')).toBe('월 예산은 숫자로 입력해 주세요.')
    expect(check('3,000,000')).toBeUndefined()
    expect(parseDigits('1,500,000.5')).toBeNull()
    expect(parseDigits('0,003,000')).toBe(3000)
  })
})

describe('053-F01 거절 사유 빠른 선택', () => {
  it('눌린 사유를 다시 누르면 빠지고, 직접 쓴 글 뒤에 덧붙이며, 500자를 넘기면 바꾸지 않는다', () => {
    const [p1, p2] = REJECTION_REASON_PRESETS
    expect(togglePreset('', p1)).toBe(p1)
    expect(togglePreset(p1, p2)).toBe(p2) // 사유만 있으면 바꿔 끼움
    expect(togglePreset('인원을 조정해 주세요.', p1)).toBe(`인원을 조정해 주세요. ${p1}`)
    expect(togglePreset(`인원을 조정해 주세요. ${p1}`, p1)).toBe('인원을 조정해 주세요.')
    expect(togglePreset(p1, p1)).toBe('')
    expect(togglePreset('가'.repeat(490), p2)).toBeNull()
  })
})

describe('053-F01 수락·반려 안내 문장', () => {
  it('이미 처리한 요청의 409 는 수락·반려 라벨로 해요체 안내를 주고, 진행 현황 링크·활동 기록도 같은 용어를 쓴다', async () => {
    const env = createTestEnv()
    const a = await env.call('POST', '/api/public/requests', sampleRequest)
    const b = await env.call('POST', '/api/public/requests', { ...sampleRequest, product_name: '테스트 선크림' })
    const idA = Number(String(a.body.code).replace('REQ-', ''))
    const idB = Number(String(b.body.code).replace('REQ-', ''))
    expect((await env.call('POST', `/api/admin/requests/${idA}/approve`, {})).status).toBe(200)
    expect((await env.call('POST', `/api/admin/requests/${idB}/reject`, { reason: '이번 달 일정이 다 찼어요.' })).status).toBe(200)

    const approveAgain = await env.call('POST', `/api/admin/requests/${idA}/approve`, {})
    expect(approveAgain.status).toBe(409)
    expect(approveAgain.body.error.message).toBe("이미 '수락' 처리된 요청이라 수락할 수 없어요. 목록을 새로 고쳐 최신 상태를 확인해 주세요.")
    const rejectApproved = await env.call('POST', `/api/admin/requests/${idA}/reject`, { reason: '다시 반려해 봅니다.' })
    expect(rejectApproved.status).toBe(409)
    expect(rejectApproved.body.error.message).toBe("이미 '수락' 처리된 요청이라 반려할 수 없어요. 목록을 새로 고쳐 최신 상태를 확인해 주세요.")
    const approveRejected = await env.call('POST', `/api/admin/requests/${idB}/approve`, {})
    expect(approveRejected.body.error.message).toBe("이미 '반려' 처리된 요청이라 수락할 수 없어요. 목록을 새로 고쳐 최신 상태를 확인해 주세요.")

    const track = await env.call('GET', `/api/public/requests/${b.body.tracking_token}`)
    expect(track.body.timeline.map((t: { message: string }) => t.message)).toEqual([
      '캠페인 요청이 접수됐어요. 운영팀이 검토 중이에요.',
      '검토 결과 요청이 반려됐어요. 사유를 확인해 주세요.',
    ])
    expect(JSON.stringify(track.body.timeline)).not.toMatch(/습니다|승인|거절/)

    const submitted = env.ctx.db.get<{ message: string }>(`SELECT message FROM activity_log WHERE action = 'request.submitted' AND entity_id = ?`, [idA])!.message
    expect(submitted).toBe("테스트브랜드의 '테스트 수분크림' 캠페인 요청이 접수됐어요(검토 중)")
    const opened = env.ctx.db.get<{ message: string }>(`SELECT message FROM activity_log WHERE action = 'campaign.created' ORDER BY id DESC LIMIT 1`)
    expect(opened?.message).toMatch(/^수락된 요청으로 캠페인 '.+'(을|를) 개설했어요\(모집 중\)$/)
  })
})
