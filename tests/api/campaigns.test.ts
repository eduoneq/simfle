/**
 * 캠페인 운영 API 검수 — 목록 필터·검색, 상세 응답, 정보 수정 검증, 참여자 추가·단계 규칙·삭제 규칙,
 * 활동 기록(통합 타임라인), 대기 자동화 실행, 참여 현황 CSV 내보내기.
 */
import { describe, expect, it } from 'vitest'
import { PARTICIPANT_CSV_HEADER, type CampaignDetail } from '../../shared/campaigns'
import type { ActivityEntry, Campaign, Participation } from '../../shared/types'
import { createTestEnv, insertInfluencer, sampleRequest, type TestEnv } from '../helpers'

/** 요청을 접수·승인해 캠페인을 만들고 캠페인 id 를 돌려줍니다. */
async function approvedCampaign(env: TestEnv, overrides: Record<string, unknown> = {}): Promise<number> {
  const created = await env.call('POST', '/api/public/requests', { ...sampleRequest, ...overrides })
  expect(created.status).toBe(201)
  const requestId = Number(String(created.body.code).replace('REQ-', ''))
  const approved = await env.call('POST', `/api/admin/requests/${requestId}/approve`, {})
  expect(approved.status).toBe(200)
  return approved.body.campaign_id as number
}

async function detail(env: TestEnv, id: number): Promise<CampaignDetail> {
  const res = await env.call('GET', `/api/admin/campaigns/${id}`)
  expect(res.status).toBe(200)
  return res.body as CampaignDetail
}

async function addPeople(env: TestEnv, campaignId: number, ids: number[]) {
  return env.call('POST', `/api/admin/campaigns/${campaignId}/participants`, { influencer_ids: ids })
}

const patchP = (env: TestEnv, id: number, body: Record<string, unknown>) => env.call('PATCH', `/api/admin/participations/${id}`, body)

/** 신청부터 target 직전 단계까지 순서대로 옮깁니다. */
async function moveTo(env: TestEnv, pid: number, stages: string[]) {
  for (const stage of stages) {
    const res = await patchP(env, pid, stage === 'upload_confirmed' ? { stage, content_url: `https://example.com/posts/${pid}` } : { stage })
    expect(res.status, `${stage}: ${JSON.stringify(res.body)}`).toBe(200)
  }
}

const names = (items: Campaign[]) => items.map((c) => c.name)

describe('캠페인 목록 — 상태 필터·검색', () => {
  async function threeCampaigns(env: TestEnv) {
    await approvedCampaign(env) // CMP-0001 테스트 수분크림 / 테스트브랜드
    await approvedCampaign(env, { company_name: '하루담', contact_name: '문지성', product_name: '저당 그래놀라 바', category: '푸드' }) // CMP-0002
    const c3 = await approvedCampaign(env, { company_name: '포근홈', contact_name: '배수정', product_name: '호텔식 극세사 이불', category: '리빙' }) // CMP-0003
    const moved = await env.call('PATCH', `/api/admin/campaigns/${c3}`, { status: 'in_progress' })
    expect(moved.status).toBe(200)
  }

  it('상태로 거르고, 최신 캠페인부터 보여 준다', async () => {
    const env = createTestEnv()
    await threeCampaigns(env)
    const all = await env.call('GET', '/api/admin/campaigns')
    expect(all.status).toBe(200)
    expect(all.body.items.map((c: Campaign) => c.code)).toEqual(['CMP-0003', 'CMP-0002', 'CMP-0001'])

    const recruiting = await env.call('GET', '/api/admin/campaigns?status=recruiting')
    expect(recruiting.body.items).toHaveLength(2)
    expect(recruiting.body.items.every((c: Campaign) => c.status === 'recruiting')).toBe(true)

    const inProgress = await env.call('GET', '/api/admin/campaigns?status=in_progress')
    expect(names(inProgress.body.items)).toEqual(['호텔식 극세사 이불 시딩 캠페인'])

    const empty = await env.call('GET', '/api/admin/campaigns?status=completed')
    expect(empty.body.items).toEqual([])

    const blank = await env.call('GET', '/api/admin/campaigns?status=')
    expect(blank.body.items).toHaveLength(3)

    const bad = await env.call('GET', '/api/admin/campaigns?status=archived')
    expect(bad.status).toBe(422)
    expect(bad.body.error.code).toBe('VALIDATION_ERROR')
  })

  it('이름·제품명·광고주·담당자와 CMP/REQ 코드로 찾고, 없으면 빈 목록이다', async () => {
    const env = createTestEnv()
    await threeCampaigns(env)
    const search = async (q: string) => names((await env.call('GET', `/api/admin/campaigns?q=${encodeURIComponent(q)}`)).body.items)

    expect(await search('그래놀라')).toEqual(['저당 그래놀라 바 시딩 캠페인'])
    expect(await search('포근')).toEqual(['호텔식 극세사 이불 시딩 캠페인'])
    expect(await search('문지성')).toEqual(['저당 그래놀라 바 시딩 캠페인'])
    expect(await search('시딩 캠페인')).toHaveLength(3)
    expect(await search('CMP-0003')).toEqual(['호텔식 극세사 이불 시딩 캠페인'])
    expect(await search('cmp1')).toEqual(['테스트 수분크림 시딩 캠페인'])
    expect(await search('REQ-0002')).toEqual(['저당 그래놀라 바 시딩 캠페인'])
    expect(await search('없는 캠페인')).toEqual([])
    // LIKE 와일드카드는 글자 그대로 찾습니다.
    expect(await search('%')).toEqual([])
    expect(await search('_')).toEqual([])

    const combined = await env.call('GET', `/api/admin/campaigns?status=recruiting&q=${encodeURIComponent('이불')}`)
    expect(combined.body.items).toEqual([])
  })

  it('목록 항목에 단계별 인원·참여 인원(중단 제외)·실패 작업 수가 담긴다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const a = insertInfluencer(env.ctx, { handle: '@list.one' })
    const b = insertInfluencer(env.ctx, { handle: '@list.two' })
    const add = await addPeople(env, cid, [a, b])
    await patchP(env, add.body.participants[1].id, { stage: 'dropped' })

    const [item] = (await env.call('GET', '/api/admin/campaigns')).body.items as Campaign[]
    expect(Object.keys(item.stage_counts).sort()).toEqual(
      ['applied', 'approved', 'contracted', 'shipped', 'content_review', 'upload_confirmed', 'settled', 'dropped'].sort(),
    )
    expect(item.stage_counts.applied).toBe(1)
    expect(item.stage_counts.dropped).toBe(1)
    expect(item.participant_count).toBe(1)
    expect(item.failed_jobs).toBe(2) // 모집 마감일·가이드가 없어 신청서·가이드 실패
    expect(item.advertiser).toEqual({ id: 1, company_name: '테스트브랜드', contact_name: '홍길동', email: 'owner@test-brand.example.com' })
  })
})

describe('캠페인 상세 응답', () => {
  it('campaign·request·participants·jobs·email_drafts·activity 를 함께 돌려준다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env, { desired_content_count: 12, message: '릴스 위주로 부탁드립니다.' })
    const d = await detail(env, cid)
    expect(Object.keys(d).sort()).toEqual(['activity', 'campaign', 'email_drafts', 'jobs', 'locked_participation_ids', 'participants', 'request'])
    expect(d.locked_participation_ids).toEqual([])
    expect(d.campaign).toMatchObject({ id: cid, code: 'CMP-0001', request_id: 1, status: 'recruiting', failed_jobs: 2, participant_count: 0 })
    expect(d.request).toMatchObject({
      id: 1,
      code: 'REQ-0001',
      status: 'approved',
      category: '뷰티',
      price: sampleRequest.price,
      monthly_budget: sampleRequest.monthly_budget,
      min_influencers: sampleRequest.min_influencers,
      desired_content_count: 12,
      message: '릴스 위주로 부탁드립니다.',
    })
    expect(d.participants).toEqual([])
    expect(d.jobs.map((j) => j.type)).toEqual(['folder', 'form', 'guide', 'sheet'])
    expect(d.jobs.map((j) => j.status)).toEqual(['succeeded', 'failed', 'failed', 'succeeded'])
    expect(d.email_drafts).toHaveLength(1)
    expect(d.email_drafts[0]).toMatchObject({ template: 'request_approved', campaign_id: cid, status: 'draft' })

    const actions = d.activity.map((a) => a.action)
    expect(actions).toEqual(expect.arrayContaining(['request.submitted', 'request.approved', 'campaign.created', 'job.succeeded', 'job.failed', 'email.drafted']))
    // 최신 순: created_at 내림차순, 같은 시각이면 id 내림차순
    const order = d.activity.map((a) => `${a.created_at}|${String(a.id).padStart(6, '0')}`)
    expect([...order].sort().reverse()).toEqual(order)
    expect(new Set(d.activity.map((a) => a.actor))).toEqual(new Set(['광고주', '운영자', '시스템']))
  })

  it('없는 캠페인은 404, 잘못된 id 는 400 과 실패 사유를 돌려준다', async () => {
    const env = createTestEnv()
    const missing = await env.call('GET', '/api/admin/campaigns/999')
    expect(missing.status).toBe(404)
    expect(missing.body.error.code).toBe('NOT_FOUND')
    expect(missing.body.error.message).toContain('CMP-0999')
    const bad = await env.call('GET', '/api/admin/campaigns/abc')
    expect(bad.status).toBe(400)
    expect(bad.body.error.code).toBe('INVALID_ID')
  })
})

describe('캠페인 정보 수정(PATCH) 검증', () => {
  it('종료일이 시작일보다 빠르면 422 와 end_date 필드 오류 (저장된 시작일과도 비교)', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const both = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { start_date: '2026-12-10', end_date: '2026-12-01' })
    expect(both.status).toBe(422)
    expect(both.body.error.code).toBe('VALIDATION_ERROR')
    expect(both.body.error.fields.end_date).toBe('종료일은 시작일보다 빠를 수 없어요.')

    expect((await env.call('PATCH', `/api/admin/campaigns/${cid}`, { start_date: '2026-12-10' })).status).toBe(200)
    const later = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { end_date: '2026-12-01' })
    expect(later.status).toBe(422)
    expect(later.body.error.fields.end_date).toContain('종료일')
    expect((await detail(env, cid)).campaign.end_date).toBeNull()

    const same = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { end_date: '2026-12-10' })
    expect(same.status).toBe(200)
    expect(same.body.end_date).toBe('2026-12-10')
  })

  it('날짜 형식이 틀리거나 없는 날짜면 422 와 필드별 한국어 메시지', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const slash = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { recruit_deadline: '2026/12/01' })
    expect(slash.status).toBe(422)
    expect(slash.body.error.fields.recruit_deadline).toBe('모집 마감일은 YYYY-MM-DD 형식으로 입력해 주세요.')

    const month13 = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { start_date: '2026-13-01' })
    expect(month13.status).toBe(422)
    expect(month13.body.error.fields.start_date).toContain('올바른 날짜가 아니에요')

    const feb30 = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { end_date: '2026-02-30' })
    expect(feb30.status).toBe(422)
    expect(feb30.body.error.fields.end_date).toContain('종료일이 올바른 날짜가 아니에요')

    const name = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { name: '가' })
    expect(name.status).toBe(422)
    expect(name.body.error.fields.name).toBe('캠페인 이름은 2자 이상 입력해 주세요.')

    const status = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { status: 'archived' })
    expect(status.status).toBe(422)
    expect(status.body.error.fields.status).toBe('캠페인 상태 값이 올바르지 않아요.')

    const guide = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { guide_content: '가'.repeat(5001) })
    expect(guide.status).toBe(422)
    expect(guide.body.error.fields.guide_content).toContain('5000자')

    const multi = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { name: '가', recruit_deadline: 'tomorrow' })
    expect(multi.status).toBe(422)
    expect(multi.body.error.message).toMatch(/^입력값 2곳을 확인해 주세요/)

    // 실패한 수정은 아무것도 바꾸지 않습니다.
    const after = await detail(env, cid)
    expect(after.campaign).toMatchObject({ name: '테스트 수분크림 시딩 캠페인', recruit_deadline: null, start_date: null, end_date: null })

    const missing = await env.call('PATCH', '/api/admin/campaigns/999', { name: '새 이름' })
    expect(missing.status).toBe(404)
  })

  it('빈 문자열은 값 삭제(null)이고, 실제로 바뀐 항목만 활동 기록에 남긴다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const guide = '세안 후 첫 단계 사용 장면을 15초 릴스로 보여 주세요. #테스트'
    const saved = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { recruit_deadline: '2026-12-01', guide_content: `  ${guide}  `, name: '겨울 보습 캠페인' })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({ recruit_deadline: '2026-12-01', guide_content: guide, name: '겨울 보습 캠페인' })

    const countUpdates = async () => (await detail(env, cid)).activity.filter((a) => a.action === 'campaign.updated')
    const first = await countUpdates()
    expect(first).toHaveLength(1)
    expect(first[0].message).toContain('모집 마감일 2026-12-01')
    expect(first[0].message).toContain('가이드 본문 수정')
    // 받침에 맞는 조사 — '(으)로' 가 아님
    expect(first[0].message).toContain("이름을 '겨울 보습 캠페인'으로 변경")

    // 같은 값으로 다시 저장하면 기록이 늘지 않습니다.
    await env.call('PATCH', `/api/admin/campaigns/${cid}`, { recruit_deadline: '2026-12-01', guide_content: guide })
    expect(await countUpdates()).toHaveLength(1)

    const cleared = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { recruit_deadline: '', guide_content: '' })
    expect(cleared.body.recruit_deadline).toBeNull()
    expect(cleared.body.guide_content).toBeNull()
    const updates = await countUpdates()
    expect(updates).toHaveLength(2)
    expect(updates[0].message).toContain('모집 마감일 삭제')
    expect(updates[0].message).toContain('가이드 본문 삭제')
  })

  it('상태 변경은 운영자 기록으로 남는다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const res = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { status: 'paused' })
    expect(res.body.status).toBe('paused')
    const entry = (await detail(env, cid)).activity.find((a) => a.action === 'campaign.updated')!
    expect(entry.actor).toBe('운영자')
    expect(entry.message).toContain("상태를 '일시중지'로 변경")
  })
})

describe('참여 인플루언서 추가', () => {
  it('같은 사람은 한 번만 추가하고, 이미 참여 중인 사람은 건너뛴 수로 알려 준다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const a = insertInfluencer(env.ctx, { handle: '@dup.one' })
    const b = insertInfluencer(env.ctx, { handle: '@dup.two' })
    const c = insertInfluencer(env.ctx, { handle: '@dup.three' })

    const first = await addPeople(env, cid, [a, a, b])
    expect(first.status).toBe(200)
    expect(first.body).toMatchObject({ added: 2, skipped: 0 })
    expect(first.body.participants.map((p: Participation) => p.influencer.handle)).toEqual(['@dup.one', '@dup.two'])
    expect(first.body.participants.every((p: Participation) => p.stage === 'applied')).toBe(true)

    const second = await addPeople(env, cid, [a, c])
    expect(second.body).toMatchObject({ added: 1, skipped: 1 })
    expect(second.body.participants).toHaveLength(3)

    const none = await addPeople(env, cid, [a, b])
    expect(none.body).toMatchObject({ added: 0, skipped: 2 })

    const added = (await detail(env, cid)).activity.filter((x) => x.action === 'participants.added')
    expect(added.map((x) => x.message)).toEqual(['인플루언서 1명을 캠페인에 추가했어요(신청 단계)', '인플루언서 2명을 캠페인에 추가했어요(신청 단계)'])
  })

  it('없는 인플루언서가 섞이면 404 이고 아무도 추가되지 않는다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const a = insertInfluencer(env.ctx, { handle: '@real.one' })
    const res = await addPeople(env, cid, [a, 9999])
    expect(res.status).toBe(404)
    expect(res.body.error.code).toBe('NOT_FOUND')
    expect(res.body.error.message).toContain('#9999')
    expect((await detail(env, cid)).participants).toEqual([])
  })

  it('완료된 캠페인에는 추가할 수 없다 (409 CAMPAIGN_CLOSED)', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    await env.call('PATCH', `/api/admin/campaigns/${cid}`, { status: 'completed' })
    const a = insertInfluencer(env.ctx)
    const res = await addPeople(env, cid, [a])
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('CAMPAIGN_CLOSED')
    expect(res.body.error.message).toBe('완료된 캠페인에는 인플루언서를 추가할 수 없어요.')

    // 보류는 추가할 수 있습니다.
    await env.call('PATCH', `/api/admin/campaigns/${cid}`, { status: 'paused' })
    expect((await addPeople(env, cid, [a])).body.added).toBe(1)
  })

  it('빈 목록·잘못된 값·없는 캠페인은 실패 사유와 함께 거절한다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const empty = await addPeople(env, cid, [])
    expect(empty.status).toBe(422)
    expect(empty.body.error.fields.influencer_ids).toBe('인플루언서를 1개 이상 선택해 주세요.')
    const wrong = await env.call('POST', `/api/admin/campaigns/${cid}/participants`, { influencer_ids: ['x'] })
    expect(wrong.status).toBe(422)
    const missingBody = await env.call('POST', `/api/admin/campaigns/${cid}/participants`, {})
    expect(missingBody.status).toBe(422)
    const noCampaign = await addPeople(env, 999, [insertInfluencer(env.ctx)])
    expect(noCampaign.status).toBe(404)
  })
})

describe('참여 단계 규칙', () => {
  async function onePerson(env: TestEnv, handle = '@stage.tester') {
    const cid = await approvedCampaign(env)
    const inf = insertInfluencer(env.ctx, { handle })
    const add = await addPeople(env, cid, [inf])
    return { cid, pid: add.body.participants[0].id as number }
  }

  it('업로드확인은 게시물 URL 이 있어야 한다 (422 CONTENT_URL_REQUIRED)', async () => {
    const env = createTestEnv()
    const { pid } = await onePerson(env)
    await moveTo(env, pid, ['approved', 'contracted', 'shipped', 'content_review'])

    const noUrl = await patchP(env, pid, { stage: 'upload_confirmed' })
    expect(noUrl.status).toBe(422)
    expect(noUrl.body.error.code).toBe('CONTENT_URL_REQUIRED')
    expect(noUrl.body.error.message).toBe("'게시 확인' 단계로 바꾸려면 게시물 주소를 먼저 입력해 주세요.")
    expect(noUrl.body.error.fields.content_url).toBe('게시물 주소를 입력해 주세요.')

    const badUrl = await patchP(env, pid, { stage: 'upload_confirmed', content_url: 'instagram.com/p/abc' })
    expect(badUrl.status).toBe(422)
    expect(badUrl.body.error.code).toBe('VALIDATION_ERROR')
    expect(badUrl.body.error.fields.content_url).toContain('http')

    const ok = await patchP(env, pid, { stage: 'upload_confirmed', content_url: 'https://www.instagram.com/p/abc123' })
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ stage: 'upload_confirmed', content_url: 'https://www.instagram.com/p/abc123' })

    // 업로드확인 상태에서 URL 을 지우면 단계 규칙에 걸립니다.
    const clear = await patchP(env, pid, { content_url: '' })
    expect(clear.status).toBe(422)
    expect(clear.body.error.code).toBe('CONTENT_URL_REQUIRED')
  })

  it('URL 을 먼저 저장해 두면 단계만 바꿔도 업로드확인이 된다', async () => {
    const env = createTestEnv()
    const { cid, pid } = await onePerson(env)
    const url = await patchP(env, pid, { content_url: 'https://youtu.be/xyz' })
    expect(url.status).toBe(200)
    expect(url.body.stage).toBe('applied')
    const res = await patchP(env, pid, { stage: 'upload_confirmed' })
    expect(res.status).toBe(200)
    const log = (await detail(env, cid)).activity.filter((a) => a.entity_type === 'participation').map((a) => a.message)
    expect(log).toEqual(['@stage.tester: 신청 → 게시 확인', '@stage.tester: 게시물 주소를 등록했어요.'])
  })

  it('정산완료는 업로드확인을 거친 건만 가능하다 (409 SETTLE_REQUIRES_UPLOAD)', async () => {
    const env = createTestEnv()
    const { pid } = await onePerson(env)
    await moveTo(env, pid, ['approved', 'contracted', 'shipped'])
    const early = await patchP(env, pid, { stage: 'settled' })
    expect(early.status).toBe(409)
    expect(early.body.error.code).toBe('SETTLE_REQUIRES_UPLOAD')
    expect(early.body.error.message).toBe("'게시 확인' 단계를 거친 참여자만 '완료' 단계로 바꿀 수 있어요. (현재 단계: 제품 발송)")

    // URL 을 함께 보내도 업로드확인을 건너뛸 수는 없습니다.
    const skip = await patchP(env, pid, { stage: 'settled', content_url: 'https://example.com/p/1' })
    expect(skip.status).toBe(409)

    await moveTo(env, pid, ['content_review', 'upload_confirmed'])
    const settled = await patchP(env, pid, { stage: 'settled' })
    expect(settled.status).toBe(200)
    expect(settled.body.stage).toBe('settled')
  })

  it('뒤로 되돌리기와 중단은 허용되고, 되돌림이 기록에 남는다', async () => {
    const env = createTestEnv()
    const { cid, pid } = await onePerson(env)
    await moveTo(env, pid, ['approved', 'contracted', 'shipped', 'content_review', 'upload_confirmed', 'settled'])

    const back = await patchP(env, pid, { stage: 'content_review' })
    expect(back.status).toBe(200)
    expect(back.body.stage).toBe('content_review')
    expect(back.body.content_url).toBe(`https://example.com/posts/${pid}`) // 게시물 URL 은 그대로

    const drop = await patchP(env, pid, { stage: 'dropped' })
    expect(drop.body.stage).toBe('dropped')
    const revive = await patchP(env, pid, { stage: 'applied' })
    expect(revive.body.stage).toBe('applied')

    const messages = (await detail(env, cid)).activity.filter((a) => a.action === 'participation.stage_changed').map((a) => a.message)
    expect(messages).toContain('@stage.tester: 완료 → 콘텐츠 검수 (되돌림)')
    expect(messages).toContain('@stage.tester: 콘텐츠 검수 → 중단 (되돌림)')
    expect(messages).toContain('@stage.tester: 중단 → 신청')
    expect(messages).toContain('@stage.tester: 신청 → 선정')
  })

  it('메모는 500자까지 저장하고 빈 값이면 지운다', async () => {
    const env = createTestEnv()
    const { pid } = await onePerson(env)
    const saved = await patchP(env, pid, { note: '  배송지 재확인 필요  ' })
    expect(saved.body.note).toBe('배송지 재확인 필요')
    const cleared = await patchP(env, pid, { note: '' })
    expect(cleared.body.note).toBeNull()
    const long = await patchP(env, pid, { note: '가'.repeat(501) })
    expect(long.status).toBe(422)
    expect(long.body.error.fields.note).toBe('메모는 500자 이하로 입력해 주세요.')
  })

  it('없는 참여 정보는 404, 잘못된 단계 값은 422', async () => {
    const env = createTestEnv()
    const { pid } = await onePerson(env)
    const missing = await patchP(env, 999, { stage: 'approved' })
    expect(missing.status).toBe(404)
    const wrong = await patchP(env, pid, { stage: 'done' })
    expect(wrong.status).toBe(422)
    expect(wrong.body.error.fields.stage).toBe('참여 단계 값이 올바르지 않아요.')
  })
})

describe('참여자 삭제 규칙', () => {
  it('계약 전(신청·승인)에는 뺄 수 있고, 계약 이후에는 409 와 중단 안내를 돌려준다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const ids = [insertInfluencer(env.ctx, { handle: '@del.applied' }), insertInfluencer(env.ctx, { handle: '@del.approved' }), insertInfluencer(env.ctx, { handle: '@del.contracted' })]
    const [pApplied, pApproved, pContracted] = (await addPeople(env, cid, ids)).body.participants as Participation[]
    await moveTo(env, pApproved.id, ['approved'])
    await moveTo(env, pContracted.id, ['approved', 'contracted'])

    const del1 = await env.call('DELETE', `/api/admin/participations/${pApplied.id}`)
    expect(del1.status).toBe(200)
    expect(del1.body).toEqual({ ok: true })
    const del2 = await env.call('DELETE', `/api/admin/participations/${pApproved.id}`)
    expect(del2.status).toBe(200)

    const locked = await env.call('DELETE', `/api/admin/participations/${pContracted.id}`)
    expect(locked.status).toBe(409)
    expect(locked.body.error.code).toBe('PARTICIPATION_LOCKED')
    expect(locked.body.error.message).toContain('"중단"')

    const d = await detail(env, cid)
    expect(d.participants.map((p) => p.influencer.handle)).toEqual(['@del.contracted'])
    expect(d.activity.filter((a) => a.action === 'participants.removed').map((a) => a.message)).toEqual([
      '@del.approved를 참여 목록에서 뺐어요.',
      '@del.applied를 참여 목록에서 뺐어요.',
    ])

    // 뺀 사람은 다시 추가할 수 있습니다.
    expect((await addPeople(env, cid, [ids[0]])).body.added).toBe(1)

    const missing = await env.call('DELETE', '/api/admin/participations/999')
    expect(missing.status).toBe(404)
  })
})

describe('활동 기록 — 캠페인 통합 타임라인', () => {
  it('요청·캠페인·참여·자동화·메일 기록이 이 캠페인 것만 최신 순으로 모인다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const other = await approvedCampaign(env, { company_name: '다른브랜드', product_name: '다른 제품' })
    const mine = insertInfluencer(env.ctx, { handle: '@timeline.mine', email: 'mine@example.com' })
    const theirs = insertInfluencer(env.ctx, { handle: '@timeline.theirs' })
    const p = (await addPeople(env, cid, [mine])).body.participants[0] as Participation
    const q = (await addPeople(env, other, [theirs])).body.participants[0] as Participation
    env.clock.advance(60_000)
    await moveTo(env, p.id, ['approved'])
    await moveTo(env, q.id, ['approved'])
    const offer = await env.call('POST', '/api/admin/emails', { template: 'influencer_offer', campaign_id: cid, influencer_id: mine })
    expect(offer.status).toBe(201)

    const d = await detail(env, cid)
    const actions = d.activity.map((a) => a.action)
    expect(actions[0]).toBe('email.drafted')
    expect(actions[1]).toBe('participation.stage_changed')
    expect(actions).toEqual(
      expect.arrayContaining(['participants.added', 'campaign.created', 'job.failed', 'job.succeeded', 'request.approved', 'request.submitted']),
    )
    const text = JSON.stringify(d.activity)
    expect(text).toContain('@timeline.mine: 신청 → 선정')
    expect(text).not.toContain('@timeline.theirs')
    expect(text).not.toContain('다른 제품')
    for (const entry of d.activity as ActivityEntry[]) {
      expect(['광고주', '운영자', '시스템']).toContain(entry.actor)
      expect(typeof entry.message).toBe('string')
      expect(entry.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    }
    const submitted = d.activity.find((a) => a.action === 'request.submitted')!
    expect(submitted.actor).toBe('광고주')
  })

  it('참여자를 뺀 뒤에도 그 사람의 단계 기록은 타임라인에 남는다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const inf = insertInfluencer(env.ctx, { handle: '@gone.soon' })
    const p = (await addPeople(env, cid, [inf])).body.participants[0] as Participation
    await moveTo(env, p.id, ['approved'])
    await env.call('DELETE', `/api/admin/participations/${p.id}`)
    const messages = (await detail(env, cid)).activity.map((a) => a.message)
    expect(messages).toContain('@gone.soon: 신청 → 선정')
    expect(messages).toContain('@gone.soon을 참여 목록에서 뺐어요.')
  })

  it('이메일이 없는 인플루언서에게는 제안 메일 초안을 만들 수 없고 사유를 돌려준다 (409 NO_RECIPIENT)', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const inf = insertInfluencer(env.ctx, { handle: '@no.mail', email: null })
    await addPeople(env, cid, [inf])
    const res = await env.call('POST', '/api/admin/emails', { template: 'influencer_offer', campaign_id: cid, influencer_id: inf })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('NO_RECIPIENT')
    expect(res.body.error.message).toContain('@no.mail')
  })
})

describe('대기 자동화 실행 (POST /campaigns/:id/automation/run)', () => {
  it('대기 작업만 실행하고, 실패 작업은 건드리지 않는다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    env.ctx.db.run(`UPDATE automation_jobs SET status = 'pending' WHERE campaign_id = ? AND type = 'form'`, [cid])
    await env.call('PATCH', `/api/admin/campaigns/${cid}`, { recruit_deadline: '2026-12-01' })

    const res = await env.call('POST', `/api/admin/campaigns/${cid}/automation/run`)
    expect(res.status).toBe(200)
    const byType = Object.fromEntries(res.body.items.map((j: { type: string }) => [j.type, j]))
    expect(byType.form).toMatchObject({ status: 'succeeded', attempts: 2 })
    expect(byType.form.output_url).toMatch(/^demo:\/\//)
    expect(byType.guide).toMatchObject({ status: 'failed', attempts: 1 })

    const again = await env.call('POST', `/api/admin/campaigns/${cid}/automation/run`)
    expect(again.status).toBe(200)
    expect(again.body.items.find((j: { type: string }) => j.type === 'guide').attempts).toBe(1)
    expect((await detail(env, cid)).campaign.failed_jobs).toBe(1)

    const missing = await env.call('POST', '/api/admin/campaigns/999/automation/run')
    expect(missing.status).toBe(404)
  })
})

describe('참여 현황 CSV 내보내기', () => {
  it('엑셀용 BOM·머리글·참여자 행을 내려 주고, 수식으로 읽힐 값은 막는다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const a = insertInfluencer(env.ctx, { handle: '@csv.first', display_name: '김첫째', followers: 12345 })
    const b = insertInfluencer(env.ctx, { handle: '@csv.second', display_name: '=HYPERLINK("x")', platform: 'youtube', channel_type: 'brand_collab' })
    const [pa] = (await addPeople(env, cid, [a, b])).body.participants as Participation[]
    await patchP(env, pa.id, { note: '배송 완료, "택배" 확인\n다음 주 촬영', content_url: 'https://example.com/p/1' })

    // Response.text() 는 BOM 을 떼어 내므로 바이트로 읽습니다.
    const res = await env.app.request(`/api/admin/campaigns/${cid}/participants.csv`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    const disposition = res.headers.get('content-disposition')!
    expect(disposition).toContain('attachment;')
    expect(disposition).toContain(`filename*=UTF-8''${encodeURIComponent('CMP-0001_참여현황_2026-11-10.csv')}`)

    const bytes = new Uint8Array(await res.arrayBuffer())
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
    expect(text.startsWith('﻿')).toBe(true)
    const lines = text.slice(1).split('\r\n')
    expect(lines[0]).toBe(PARTICIPANT_CSV_HEADER.join(','))
    // 메모 안 줄바꿈(\n)은 따옴표 안에 그대로 남고, 행 구분은 \r\n 입니다.
    expect(lines[1]).toBe('1,김첫째,csv.first,인스타그램,12345,뷰티,미분류,신청,https://example.com/p/1,"배송 완료, ""택배"" 확인\n다음 주 촬영",2026-11-10 10:00,2026-11-10 10:00')
    expect(lines[2]).toBe(`2,"'=HYPERLINK(""x"")",csv.second,유튜브,12000,뷰티,광고 이력 있음,신청,,,2026-11-10 10:00,2026-11-10 10:00`)
    expect(lines).toHaveLength(4)
    expect(lines[3]).toBe('')

    const missing = await env.call('GET', '/api/admin/campaigns/999/participants.csv')
    expect(missing.status).toBe(404)
    expect(missing.body.error.code).toBe('NOT_FOUND')
  })
})

/* ── QA 회귀 테스트: 오래된 화면(두 탭)·정산 URL·삭제 잠금·빈 수정 ───────────────── */

describe('두 탭에서 같은 참여자를 옮길 때 (expected_stage)', () => {
  async function person(env: TestEnv, handle: string) {
    const cid = await approvedCampaign(env)
    const add = await addPeople(env, cid, [insertInfluencer(env.ctx, { handle })])
    return { cid, pid: add.body.participants[0].id as number }
  }

  it('화면이 보던 단계와 지금 단계가 다르면 409 STAGE_CHANGED 이고 단계를 되돌리지 않는다', async () => {
    const env = createTestEnv()
    const { cid, pid } = await person(env, '@two.tabs')
    // 탭 A: 신청 → 승인 → 계약 → 제품발송
    await moveTo(env, pid, ['approved', 'contracted', 'shipped'])
    // 탭 B(아직 '승인'으로 보고 있음)가 '다음 단계(계약)'를 누름
    const stale = await patchP(env, pid, { stage: 'contracted', expected_stage: 'approved' })
    expect(stale.status).toBe(409)
    expect(stale.body.error.code).toBe('STAGE_CHANGED')
    expect(stale.body.error.message).toBe(
      "다른 곳에서 @two.tabs의 단계가 먼저 '제품 발송'으로 바뀌었어요. 최신 상태를 다시 불러왔으니 확인한 뒤 다시 옮겨 주세요.",
    )
    expect(stale.body.error.details).toEqual({ current_stage: 'shipped' })
    const d = await detail(env, cid)
    expect(d.participants[0].stage).toBe('shipped')
    expect(d.activity.filter((a) => a.action === 'participation.stage_changed')).toHaveLength(3)

    // 최신 단계를 보고 다시 옮기면 됩니다.
    const fresh = await patchP(env, pid, { stage: 'content_review', expected_stage: 'shipped' })
    expect(fresh.status).toBe(200)
    expect(fresh.body.stage).toBe('content_review')
    // expected_stage 없이 보내던 기존 호출도 그대로 동작합니다.
    expect((await patchP(env, pid, { note: '메모만 수정' })).status).toBe(200)

    const bad = await patchP(env, pid, { stage: 'approved', expected_stage: 'nope' })
    expect(bad.status).toBe(422)
    expect(bad.body.error.fields.expected_stage).toBe('참여 단계 값이 올바르지 않아요.')
  })

  it('업로드확인 모달처럼 URL 과 함께 옮길 때도 단계가 바뀌었으면 아무것도 저장하지 않는다', async () => {
    const env = createTestEnv()
    const { pid } = await person(env, '@two.tabs.url')
    await moveTo(env, pid, ['approved', 'dropped'])
    const res = await patchP(env, pid, { stage: 'upload_confirmed', content_url: 'https://example.com/p/9', expected_stage: 'approved' })
    expect(res.status).toBe(409)
    expect(res.body.error.message).toContain("'중단'으로 바뀌었어요")
    const after = await patchP(env, pid, {})
    expect(after.body).toMatchObject({ stage: 'dropped', content_url: null })
  })
})

describe('업로드확인·정산완료의 게시물 URL', () => {
  it('정산완료된 참여자의 게시물 URL 은 지울 수 없고(422), 새 주소로 바꾸는 것은 된다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const pid = (await addPeople(env, cid, [insertInfluencer(env.ctx, { handle: '@settled.url' })])).body.participants[0].id as number
    await moveTo(env, pid, ['approved', 'contracted', 'shipped', 'content_review', 'upload_confirmed', 'settled'])

    for (const value of [null, '']) {
      const clear = await patchP(env, pid, { content_url: value })
      expect(clear.status).toBe(422)
      expect(clear.body.error.code).toBe('CONTENT_URL_REQUIRED')
      expect(clear.body.error.message).toBe('완료 단계에서는 게시물 주소를 지울 수 없어요. 주소를 바꾸려면 새 주소를 입력하고, 지우려면 먼저 단계를 되돌려 주세요.')
      expect(clear.body.error.fields.content_url).toBe('완료 단계에서는 게시물 주소가 있어야 해요.')
    }
    const moved = await patchP(env, pid, { content_url: 'https://www.instagram.com/p/new123/' })
    expect(moved.status).toBe(200)
    expect(moved.body).toMatchObject({ stage: 'settled', content_url: 'https://www.instagram.com/p/new123/' })

    // 업로드확인으로 되돌린 뒤 URL 을 지우며 정산완료로 옮기는 것도 막습니다.
    await patchP(env, pid, { stage: 'upload_confirmed' })
    const sneaky = await patchP(env, pid, { stage: 'settled', content_url: null })
    expect(sneaky.status).toBe(422)
    expect(sneaky.body.error.message).toBe("'완료' 단계로 바꾸려면 게시물 주소가 있어야 해요.")

    // 콘텐츠확인으로 되돌리면 URL 을 지울 수 있습니다.
    await patchP(env, pid, { stage: 'content_review' })
    expect((await patchP(env, pid, { content_url: null })).body.content_url).toBeNull()
  })

  it('업로드확인 상태에서 URL 을 지우려 하면 지금 단계 기준으로 안내한다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const pid = (await addPeople(env, cid, [insertInfluencer(env.ctx, { handle: '@uc.url' })])).body.participants[0].id as number
    await moveTo(env, pid, ['upload_confirmed'])
    const clear = await patchP(env, pid, { content_url: '' })
    expect(clear.status).toBe(422)
    expect(clear.body.error.message).toContain('게시 확인 단계에서는 게시물 주소를 지울 수 없어요.')
  })
})

describe('바뀌는 값이 없는 수정', () => {
  it('같은 값으로 다시 저장하면 최근 변경 시각과 기록이 그대로다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const pid = (await addPeople(env, cid, [insertInfluencer(env.ctx, { handle: '@noop.one' })])).body.participants[0].id as number
    const first = await patchP(env, pid, { note: '배송지 확인', stage: 'approved' })
    env.clock.advance(5 * 60_000)
    const empty = await patchP(env, pid, {})
    expect(empty.status).toBe(200)
    expect(empty.body.updated_at).toBe(first.body.updated_at)
    const same = await patchP(env, pid, { note: ' 배송지 확인 ', stage: 'approved' })
    expect(same.body.updated_at).toBe(first.body.updated_at)
    const changes = (await detail(env, cid)).activity.filter((a) => a.entity_type === 'participation')
    expect(changes).toHaveLength(1)
  })
})

describe('참여자 삭제 잠금 — 계약 단계까지 간 기록', () => {
  it('계약 이후로 옮겼다가 신청으로 되돌리거나 중단으로 바꿔도 삭제할 수 없다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const ids = [
      insertInfluencer(env.ctx, { handle: '@lock.back' }),
      insertInfluencer(env.ctx, { handle: '@lock.dropped' }),
      insertInfluencer(env.ctx, { handle: '@free.dropped' }),
      insertInfluencer(env.ctx, { handle: '@free.approved' }),
    ]
    const [back, dropped, freeDropped, freeApproved] = (await addPeople(env, cid, ids)).body.participants as Participation[]
    await moveTo(env, back.id, ['approved', 'contracted', 'applied'])
    await moveTo(env, dropped.id, ['approved', 'contracted', 'shipped', 'dropped'])
    await moveTo(env, freeDropped.id, ['approved', 'dropped'])
    await moveTo(env, freeApproved.id, ['approved'])

    const d = await detail(env, cid)
    expect(d.locked_participation_ids).toEqual([back.id, dropped.id])

    const delBack = await env.call('DELETE', `/api/admin/participations/${back.id}`)
    expect(delBack.status).toBe(409)
    expect(delBack.body.error.code).toBe('PARTICIPATION_LOCKED')
    expect(delBack.body.error.message).toBe('계약 단계까지 진행한 기록이 있는 참여자는 삭제할 수 없어요. 빼려면 단계를 "중단"으로 바꿔 주세요.')
    const delDropped = await env.call('DELETE', `/api/admin/participations/${dropped.id}`)
    expect(delDropped.status).toBe(409)
    expect(delDropped.body.error.message).toBe('계약 단계까지 진행한 기록이 있는 참여자는 삭제할 수 없어요. 지금처럼 "중단"으로 남겨 기록을 보관해요.')

    expect((await env.call('DELETE', `/api/admin/participations/${freeDropped.id}`)).status).toBe(200)
    expect((await env.call('DELETE', `/api/admin/participations/${freeApproved.id}`)).status).toBe(200)
    const after = await detail(env, cid)
    expect(after.participants.map((p) => p.influencer.handle)).toEqual(['@lock.back', '@lock.dropped'])
    expect(after.locked_participation_ids).toEqual([back.id, dropped.id])
  })

  it('처음부터 계약 이후 단계로 들어온 참여(시드·이관 데이터)도 신청으로 되돌린 뒤 지울 수 없다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    const inf = insertInfluencer(env.ctx, { handle: '@seeded.shipped' })
    const now = env.ctx.now().toISOString()
    const pid = env.ctx.db.insert(
      `INSERT INTO participations (campaign_id, influencer_id, stage, created_at, updated_at) VALUES (?, ?, 'shipped', ?, ?)`,
      [cid, inf, now, now],
    )
    expect((await patchP(env, pid, { stage: 'applied' })).body.stage).toBe('applied')
    expect((await detail(env, cid)).locked_participation_ids).toEqual([pid])
    const del = await env.call('DELETE', `/api/admin/participations/${pid}`)
    expect(del.status).toBe(409)
    expect(del.body.error.code).toBe('PARTICIPATION_LOCKED')
  })
})

describe('두 탭에서 같은 캠페인을 고칠 때 (expected)', () => {
  it('보던 값과 지금 값이 다르면 409 CAMPAIGN_CHANGED — 덮어쓰지 않고 지금 값을 알려 준다', async () => {
    const env = createTestEnv()
    const cid = await approvedCampaign(env)
    // 탭 A 가 상태를 완료로 바꿈
    expect((await env.call('PATCH', `/api/admin/campaigns/${cid}`, { status: 'completed', expected: { status: 'recruiting' } })).status).toBe(200)
    // 탭 B(아직 모집중으로 보고 있음)가 진행중으로 바꾸려 함
    const stale = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { status: 'in_progress', expected: { status: 'recruiting' } })
    expect(stale.status).toBe(409)
    expect(stale.body.error.code).toBe('CAMPAIGN_CHANGED')
    expect(stale.body.error.message).toBe("다른 곳에서 상태가 먼저 '완료'로 바뀌었어요. 최신 값을 불러왔으니 확인한 뒤 다시 저장해 주세요.")
    expect(stale.body.error.fields.status).toBe('다른 곳에서 먼저 바뀌었어요. 지금 저장된 값: 완료')
    expect(stale.body.error.details).toEqual({ current: { status: 'completed' } })
    expect((await detail(env, cid)).campaign.status).toBe('completed')

    // 가이드·이름을 함께 바꿀 때 — 다른 곳에서 바뀐 칸만 알려 주고, 아무것도 저장하지 않습니다.
    await env.call('PATCH', `/api/admin/campaigns/${cid}`, { name: '탭 A 이름', guide_content: '탭 A 가 먼저 쓴 가이드 본문입니다. 스무 자 넘게.' })
    const both = await env.call('PATCH', `/api/admin/campaigns/${cid}`, {
      name: '탭 B 이름',
      guide_content: '탭 B 가 쓴 가이드',
      recruit_deadline: '2026-12-01',
      expected: { name: '테스트 수분크림 시딩 캠페인', guide_content: null, recruit_deadline: null },
    })
    expect(both.status).toBe(409)
    expect(both.body.error.message).toBe('다른 곳에서 캠페인 이름·가이드 본문이 먼저 바뀌었어요. 최신 값을 불러왔으니 확인한 뒤 다시 저장해 주세요.')
    expect(Object.keys(both.body.error.fields).sort()).toEqual(['guide_content', 'name'])
    expect((await detail(env, cid)).campaign).toMatchObject({ name: '탭 A 이름', recruit_deadline: null })

    // 지금 값을 보고(expected 갱신) 다시 저장하면 그대로 저장됩니다. 다른 칸만 바뀐 경우는 충돌이 아닙니다.
    const retry = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { name: '탭 B 이름', expected: { name: '탭 A 이름' } })
    expect(retry.status).toBe(200)
    expect(retry.body.name).toBe('탭 B 이름')
    const other = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { recruit_deadline: '2026-12-01', expected: { recruit_deadline: null } })
    expect(other.status).toBe(200)
    // 두 탭이 같은 값으로 바꾼 경우도 충돌로 보지 않습니다.
    const sameValue = await env.call('PATCH', `/api/admin/campaigns/${cid}`, { recruit_deadline: '2026-12-01', expected: { recruit_deadline: null } })
    expect(sameValue.status).toBe(200)
    // expected 없이 보내던 기존 호출도 그대로 동작합니다.
    expect((await env.call('PATCH', `/api/admin/campaigns/${cid}`, { status: 'paused' })).status).toBe(200)
  })
})
