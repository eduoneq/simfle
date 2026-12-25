/**
 * 핵심 흐름 검수 — 053-F01(요청·검토·승인/거절·참여 현황) + 053-F04(실패 추적·재실행) + 053-F05(승인 후 발송)
 * 과업·기능명세의 검수 기준 문장을 테스트 이름에 그대로 옮겼습니다.
 */
import { describe, expect, it } from 'vitest'
import { createTestEnv, insertInfluencer, sampleRequest } from '../helpers'

describe('053-F01 광고주 요청·검토·진행현황', () => {
  it('요청이 저장되면 검토중으로 남고, 조회 링크로 상태를 볼 수 있다', async () => {
    const env = createTestEnv()
    const res = await env.call('POST', '/api/public/requests', sampleRequest)
    expect(res.status).toBe(201)
    expect(res.body.status).toBe('reviewing')
    expect(res.body.code).toBe('REQ-0001')
    const track = await env.call('GET', `/api/public/requests/${res.body.tracking_token}`)
    expect(track.status).toBe(200)
    expect(track.body.status).toBe('reviewing')
    expect(track.body.campaign).toBeNull()
    const list = await env.call('GET', '/api/admin/requests?status=reviewing')
    expect(list.body.total).toBe(1)
    expect(list.body.counts.reviewing).toBe(1)
  })

  it('필수 항목이 빠지면 실패 사유가 필드별 한국어 메시지로 돌아온다', async () => {
    const env = createTestEnv()
    const res = await env.call('POST', '/api/public/requests', { ...sampleRequest, product_name: '', product_url: 'not-a-url', min_influencers: 0, privacy_agreed: false })
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('VALIDATION_ERROR')
    expect(res.body.error.fields.product_name).toBe('제품명을 입력해 주세요.')
    expect(res.body.error.fields.product_url).toContain('http')
    expect(res.body.error.fields.min_influencers).toContain('최소 인플루언서 수는 1 이상')
    expect(res.body.error.fields.privacy_agreed).toContain('동의')
  })

  it('승인하면 캠페인이 개설되고 참여 현황까지 이어진다', async () => {
    const env = createTestEnv()
    const { body: created } = await env.call('POST', '/api/public/requests', sampleRequest)
    const approve = await env.call('POST', '/api/admin/requests/1/approve', { note: '좋은 제품' })
    expect(approve.status).toBe(200)
    expect(approve.body.request.status).toBe('approved')
    const campaignId = approve.body.campaign_id
    expect(campaignId).toBeTypeOf('number')
    expect(approve.body.email_draft_id).toBeTypeOf('number')

    const inf = insertInfluencer(env.ctx, { handle: '@daily.cream' })
    const add = await env.call('POST', `/api/admin/campaigns/${campaignId}/participants`, { influencer_ids: [inf] })
    expect(add.body.added).toBe(1)
    const pid = add.body.participants[0].id
    const moved = await env.call('PATCH', `/api/admin/participations/${pid}`, { stage: 'approved' })
    expect(moved.body.stage).toBe('approved')

    const track = await env.call('GET', `/api/public/requests/${created.tracking_token}`)
    expect(track.body.status).toBe('approved')
    expect(track.body.campaign.stage_counts.approved).toBe(1)
    expect(track.body.campaign.participants[0].alias).toBe('@da******')
  })

  it('거절은 사유가 있어야 하고, 사유가 광고주 조회 화면에 보인다', async () => {
    const env = createTestEnv()
    const { body: created } = await env.call('POST', '/api/public/requests', sampleRequest)
    const noReason = await env.call('POST', '/api/admin/requests/1/reject', { reason: '' })
    expect(noReason.status).toBe(422)
    expect(noReason.body.error.message).toContain('반려 사유')
    const ok = await env.call('POST', '/api/admin/requests/1/reject', { reason: '예산이 부족합니다.' })
    expect(ok.body.request.status).toBe('rejected')
    const track = await env.call('GET', `/api/public/requests/${created.tracking_token}`)
    expect(track.body.rejection_reason).toBe('예산이 부족합니다.')
  })

  it('이미 처리된 요청을 다시 승인·거절하면 409와 실패 사유를 돌려준다', async () => {
    const env = createTestEnv()
    await env.call('POST', '/api/public/requests', sampleRequest)
    await env.call('POST', '/api/admin/requests/1/reject', { reason: '중복 요청' })
    const again = await env.call('POST', '/api/admin/requests/1/approve', {})
    expect(again.status).toBe(409)
    expect(again.body.error.code).toBe('INVALID_TRANSITION')
    expect(again.body.error.message).toContain("이미 '반려' 처리된 요청")
  })
})

describe('053-F04 캠페인 자동화 실패 추적·재실행', () => {
  it('실패 상태와 사유가 보이고, 재실행 후 상태가 바뀐다', async () => {
    const env = createTestEnv()
    await env.call('POST', '/api/public/requests', sampleRequest)
    const { body } = await env.call('POST', '/api/admin/requests/1/approve', {})
    const cid = body.campaign_id
    const failed = await env.call('GET', `/api/admin/automation/jobs?status=failed&campaign_id=${cid}`)
    const types = failed.body.items.map((j: any) => j.type).sort()
    expect(types).toEqual(['form', 'guide'])
    const guide = failed.body.items.find((j: any) => j.type === 'guide')
    expect(guide.last_error).toContain('가이드 본문')

    // 같은 조건으로 재실행하면 여전히 실패(시도 횟수 증가)
    const retry1 = await env.call('POST', `/api/admin/automation/jobs/${guide.id}/retry`)
    expect(retry1.body.job.status).toBe('failed')
    expect(retry1.body.job.attempts).toBe(2)

    // 가이드를 채우고 재실행하면 성공으로 바뀐다
    await env.call('PATCH', `/api/admin/campaigns/${cid}`, { guide_content: '세안 후 사용 장면을 15초 릴스로 보여 주세요. 해시태그 필수.' })
    const retry2 = await env.call('POST', `/api/admin/automation/jobs/${guide.id}/retry`)
    expect(retry2.body.job.status).toBe('succeeded')
    expect(retry2.body.job.output_url).toMatch(/^demo:\/\//)
    expect(retry2.body.runs).toHaveLength(3)
    expect(retry2.body.runs[0].status).toBe('succeeded')

    // 성공한 작업은 다시 실행하지 않는다
    const again = await env.call('POST', `/api/admin/automation/jobs/${guide.id}/retry`)
    expect(again.status).toBe(409)
  })

  it('데모 장애 주입은 1회만 실패시키고, 재실행하면 성공한다', async () => {
    const env = createTestEnv()
    await env.call('POST', '/api/public/requests', sampleRequest)
    const { body } = await env.call('POST', '/api/admin/requests/1/approve', {})
    await env.call('PATCH', `/api/admin/campaigns/${body.campaign_id}`, { recruit_deadline: '2026-12-01' })
    const jobs = await env.call('GET', `/api/admin/automation/jobs?campaign_id=${body.campaign_id}`)
    const form = jobs.body.items.find((j: any) => j.type === 'form')
    await env.call('PATCH', `/api/admin/automation/jobs/${form.id}`, { simulate_failure: true })
    const r1 = await env.call('POST', `/api/admin/automation/jobs/${form.id}/retry`)
    expect(r1.body.job.status).toBe('failed')
    expect(r1.body.job.last_error).toContain('실패 연습')
    expect(r1.body.job.simulate_failure).toBe(false)
    const r2 = await env.call('POST', `/api/admin/automation/jobs/${form.id}/retry`)
    expect(r2.body.job.status).toBe('succeeded')
  })
})

describe('053-F05 이메일 초안 검토(승인 후 발송)', () => {
  it('승인 전에는 발송되지 않고, 승인 후 결과(성공)가 남는다', async () => {
    const env = createTestEnv()
    await env.call('POST', '/api/public/requests', sampleRequest)
    const { body } = await env.call('POST', '/api/admin/requests/1/approve', {})
    const id = body.email_draft_id
    const early = await env.call('POST', `/api/admin/emails/${id}/send`)
    expect(early.status).toBe(409)
    expect(early.body.error.code).toBe('NOT_APPROVED')
    const log0 = await env.call('GET', `/api/admin/emails/${id}`)
    expect(log0.body.logs).toHaveLength(0)

    await env.call('POST', `/api/admin/emails/${id}/approve`)
    const sent = await env.call('POST', `/api/admin/emails/${id}/send`)
    expect(sent.body.draft.status).toBe('sent')
    expect(sent.body.draft.delivery_mode).toBe('demo')
    expect(sent.body.logs[0].result).toBe('success')

    const twice = await env.call('POST', `/api/admin/emails/${id}/send`)
    expect(twice.status).toBe(409)
  })

  it('승인 후 내용을 고치면 승인이 해제되어 다시 승인해야 한다', async () => {
    const env = createTestEnv()
    const draft = await env.call('POST', '/api/admin/emails', { to_email: 'a@example.com', subject: '안내', body: '본문입니다' })
    expect(draft.status).toBe(201)
    await env.call('POST', `/api/admin/emails/${draft.body.id}/approve`)
    const edited = await env.call('PATCH', `/api/admin/emails/${draft.body.id}`, { body: '수정된 본문' })
    expect(edited.body.status).toBe('draft')
    const send = await env.call('POST', `/api/admin/emails/${draft.body.id}/send`)
    expect(send.status).toBe(409)
  })

  it('수신자는 1명만 허용한다(대량 발송 없음)', async () => {
    const env = createTestEnv()
    const res = await env.call('POST', '/api/admin/emails', { to_email: 'a@example.com, b@example.com', subject: '안내', body: '본문' })
    expect(res.status).toBe(422)
    expect(res.body.error.fields.to_email).toContain('1개')
  })

  it('발송 실패는 사유와 함께 남고, 수신 거부(영구 오류)는 우회 재발송을 막는다', async () => {
    const env = createTestEnv()
    const draft = await env.call('POST', '/api/admin/emails', { to_email: 'nobody@blocked.invalid', subject: '안내', body: '본문' })
    await env.call('POST', `/api/admin/emails/${draft.body.id}/approve`)
    const sent = await env.call('POST', `/api/admin/emails/${draft.body.id}/send`)
    expect(sent.body.draft.status).toBe('failed')
    expect(sent.body.draft.error_permanent).toBe(true)
    expect(sent.body.logs[0].result).toBe('failure')
    const retry = await env.call('POST', `/api/admin/emails/${draft.body.id}/send`)
    expect(retry.status).toBe(409)
    expect(retry.body.error.code).toBe('PERMANENT_FAILURE')
    const reapprove = await env.call('POST', `/api/admin/emails/${draft.body.id}/approve`)
    expect(reapprove.status).toBe(409)
  })
})

describe('인증', () => {
  it('ADMIN_PASSWORD 가 있으면 로그인 전 운영자 API 는 401', async () => {
    const env = createTestEnv({ adminPassword: 'secret-pass' })
    const res = await env.call('GET', '/api/admin/requests')
    expect(res.status).toBe(401)
    const bad = await env.call('POST', '/api/auth/login', { password: 'wrong' })
    expect(bad.status).toBe(401)
    const ok = await env.call('POST', '/api/auth/login', { password: 'secret-pass' })
    expect(ok.status).toBe(200)
    const cookie = ok.headers.get('set-cookie')!.split(';')[0]
    const authed = await env.call('GET', '/api/admin/requests', undefined, { cookie })
    expect(authed.status).toBe(200)
  })
})
