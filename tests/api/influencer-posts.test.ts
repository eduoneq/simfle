/**
 * 인플루언서 콘솔의 게시물 제출 → 운영자·광고주 검수 → 인플루언서 대시보드 상태.
 *  - 검수(POST /api/admin/posts/:id/review, 광고주 로그인의 POST /api/client/posts/:id/review)는 status 와 review_state 를 같은 결정으로 맞춥니다.
 *  - 게시 확인이 끝난 뒤에는 인플루언서 콘솔에서 게시물 주소를 다시 낼 수 없습니다(409 POST_CONFIRMED).
 *  - GET /api/influencer/dashboard 의 캠페인 행에는 최근 게시물 상태(post_status)와 반려 사유(post_rejection_reason)가 붙습니다.
 *  - 인플루언서에게 보이는 서버 문장은 해요체입니다.
 */
import { describe, expect, it } from 'vitest'
import { POST_CONFIRMED_MESSAGE } from '../../server/services/fulfillment'
import { createTestEnv, loginClientForCampaign, sampleRequest, type TestEnv } from '../helpers'

function cookieOf(res: { headers: Headers }, name: string) {
  const all = res.headers.getSetCookie?.() ?? []
  const line = all.find((c) => c.startsWith(`${name}=`)) ?? res.headers.get('set-cookie') ?? ''
  return line.split(';')[0]
}

/** 요청 접수·수락으로 캠페인을 열고(모집 공개), 인플루언서 1명이 가입해 신청까지 합니다. */
async function appliedInfluencer(env: TestEnv) {
  const created = await env.call('POST', '/api/public/requests', sampleRequest)
  expect(created.status).toBe(201)
  const requestId = Number(String(created.body.code).replace('REQ-', ''))
  const approved = await env.call('POST', `/api/admin/requests/${requestId}/approve`, {})
  expect(approved.status).toBe(200)
  const campaignId = approved.body.campaign_id as number
  expect((await env.call('PATCH', `/api/admin/campaigns/${campaignId}/listing`, { is_open: true })).status).toBe(200)
  const reg = await env.call('POST', '/api/influencer/register', { email: 'post.inf@example.com', password: 'password1', handle: 'postinf', display_name: '게시테스터' })
  expect(reg.status).toBe(201)
  const cookie = cookieOf(reg, 'meta053_influencer')
  const applied = await env.call('POST', `/api/influencer/campaigns/${campaignId}/apply`, { followers: 1200, ad_consent: true }, { cookie })
  expect(applied.status).toBe(201)
  return { campaignId, cookie, participationId: applied.body.id as number, track: created.body.tracking_token as string }
}

type DashboardRow = { id: number; campaign_id: number; post_status: string | null; post_rejection_reason: string | null; stage: string }

async function dashboardRow(env: TestEnv, cookie: string, participationId: number): Promise<DashboardRow> {
  const res = await env.call<{ items: DashboardRow[] }>('GET', '/api/influencer/dashboard', undefined, { cookie })
  expect(res.status).toBe(200)
  const row = res.body.items.find((r) => r.id === participationId)
  expect(row).toBeDefined()
  return row!
}

function postRow(env: TestEnv, id: number) {
  return env.ctx.db.get<{ status: string; review_state: string; rejection_reason: string | null }>(
    'SELECT status, review_state, rejection_reason FROM post_submissions WHERE id = ?',
    [id],
  )!
}

describe('인플루언서 대시보드 — 최근 게시물 상태', () => {
  it('제출 전에는 null, 제출·반려·재제출·게시 확인을 거치며 최근 게시물의 상태와 반려 사유를 돌려준다', async () => {
    const env = createTestEnv()
    const { campaignId, cookie, participationId } = await appliedInfluencer(env)

    const before = await dashboardRow(env, cookie, participationId)
    expect(before.campaign_id).toBe(campaignId)
    expect(before).toHaveProperty('post_status', null)
    expect(before).toHaveProperty('post_rejection_reason', null)

    const first = await env.call('POST', `/api/influencer/participations/${participationId}/posts`, { url: 'https://www.instagram.com/p/FirstPost01/' }, { cookie })
    expect(first.status).toBe(201)
    expect(first.body.review_state).toBe('submitted')
    expect(await dashboardRow(env, cookie, participationId)).toMatchObject({ post_status: 'submitted', post_rejection_reason: null })

    // 광고주가 광고주 화면에서 반려 — status 와 review_state 가 함께 'rejected'
    const client = await loginClientForCampaign(env, campaignId)
    const rejected = await env.call('POST', `/api/client/posts/${first.body.id}/review`, { decision: 'rejected', reason: '광고 표기가 빠졌어요.' }, { cookie: client })
    expect(rejected.status).toBe(200)
    expect(postRow(env, first.body.id)).toEqual({ status: 'rejected', review_state: 'rejected', rejection_reason: '광고 표기가 빠졌어요.' })
    expect(await dashboardRow(env, cookie, participationId)).toMatchObject({ post_status: 'rejected', post_rejection_reason: '광고 표기가 빠졌어요.' })

    // 다시 제출하면 최근 게시물 기준이라 이전 반려 사유는 보이지 않습니다.
    const second = await env.call('POST', `/api/influencer/participations/${participationId}/posts`, { url: 'https://www.instagram.com/p/SecondPost2/' }, { cookie })
    expect(second.status).toBe(201)
    expect(await dashboardRow(env, cookie, participationId)).toMatchObject({ post_status: 'submitted', post_rejection_reason: null })

    // 운영자 게시 확인 — status 와 review_state 가 함께 'approved', 참여 단계는 게시 확인
    const ok = await env.call('POST', `/api/admin/posts/${second.body.id}/review`, { decision: 'approved' })
    expect(ok.status).toBe(200)
    expect(postRow(env, second.body.id)).toEqual({ status: 'approved', review_state: 'approved', rejection_reason: null })
    const after = await dashboardRow(env, cookie, participationId)
    expect(after).toMatchObject({ post_status: 'approved', post_rejection_reason: null, stage: 'upload_confirmed' })

    // 게시 확인이 끝나면 새 주소를 내도 409이고, 게시물 기록은 그대로입니다.
    const late = await env.call('POST', `/api/influencer/participations/${participationId}/posts`, { url: 'https://www.instagram.com/p/ThirdPost03/' }, { cookie })
    expect(late.status).toBe(409)
    expect(late.body.error).toMatchObject({ code: 'POST_CONFIRMED', message: POST_CONFIRMED_MESSAGE })
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM post_submissions WHERE participation_id = ?', [participationId])!.n).toBe(2)
    // 채널 게시물이 아닌 주소는 422로 막습니다.
    const notPost = await env.call('POST', `/api/influencer/participations/${participationId}/posts`, { url: 'https://example.com/posts/1' }, { cookie })
    expect(notPost.status).toBe(422)

    // 운영자 캠페인 게시물 목록(review_state 를 그대로 싣는 응답)도 같은 결정을 보여 줍니다.
    const listed = await env.call<{ items: Array<{ id: number; review_state: string; status: string }> }>('GET', `/api/admin/campaigns/${campaignId}/posts`)
    expect(listed.body.items.map((p) => [p.id, p.status, p.review_state])).toEqual([
      [second.body.id, 'approved', 'approved'],
      [first.body.id, 'rejected', 'rejected'],
    ])

    // 활동 기록은 해요체 + 새 용어
    const log = env.ctx.db
      .all<{ action: string; message: string }>(
        `SELECT action, message FROM activity_log WHERE entity_type = 'participation' AND entity_id = ? AND action LIKE 'post.%' ORDER BY id`,
        [participationId],
      )
      .map((a) => [a.action, a.message])
    expect(log).toEqual([
      ['post.submitted', '게시물 주소를 제출했어요.'],
      ['post.rejected', '게시물을 반려했어요. 사유: 광고 표기가 빠졌어요.'],
      ['post.submitted', '게시물 주소를 제출했어요.'],
      ['post.approved', '게시 확인했어요.'],
    ])
  })

  it('게시물 검수 주소는 하나만 남아 있어 게시 확인·반려 외의 결정(reviewing)은 받지 않는다', async () => {
    const env = createTestEnv()
    const { cookie, participationId } = await appliedInfluencer(env)
    const post = await env.call('POST', `/api/influencer/participations/${participationId}/posts`, { url: 'https://www.instagram.com/p/OnlyRoute01/' }, { cookie })
    expect(post.status).toBe(201)
    const res = await env.call('POST', `/api/admin/posts/${post.body.id}/review`, { decision: 'reviewing' })
    expect(res.status).toBe(422)
    expect(postRow(env, post.body.id)).toMatchObject({ status: 'submitted', review_state: 'submitted' })
  })
})

describe('인플루언서에게 보이는 서버 문장', () => {
  it('신청 거절 사유(없음·마감·주류·중복)와 선정 전 배송지 안내를 해요체로 돌려준다', async () => {
    const env = createTestEnv()
    const { campaignId, cookie, participationId } = await appliedInfluencer(env)

    expect(env.ctx.db.get<{ message: string }>(`SELECT message FROM activity_log WHERE action = 'participation.applied' AND entity_id = ?`, [participationId])?.message).toBe(
      '캠페인에 신청했어요.',
    )

    const again = await env.call('POST', `/api/influencer/campaigns/${campaignId}/apply`, { followers: 1200, ad_consent: true }, { cookie })
    expect(again.status).toBe(409)
    expect(again.body.error.message).toBe('이미 신청한 캠페인이에요.')

    const detail = await env.call('GET', `/api/influencer/participations/${participationId}`, undefined, { cookie })
    expect(detail.status).toBe(409)
    expect(detail.body.error.message).toBe('선정된 뒤에 배송지를 입력할 수 있어요.')

    const missing = await env.call('POST', '/api/influencer/campaigns/99999/apply', { followers: 1200, ad_consent: true }, { cookie })
    expect(missing.status).toBe(404)
    expect(missing.body.error.message).toBe('모집이 끝났거나 없는 캠페인이에요.')
    const publicMissing = await env.call('GET', '/api/public/campaigns/99999')
    expect(publicMissing.status).toBe(404)
    expect(publicMissing.body.error.message).toBe('모집이 끝났거나 없는 캠페인이에요.')

    // 두 번째 캠페인으로 마감·주류 규칙을 봅니다(이미 신청한 캠페인은 중복 안내가 먼저 나올 수 있어서).
    const created = await env.call('POST', '/api/public/requests', { ...sampleRequest, product_name: '테스트 막걸리' })
    const requestId = Number(String(created.body.code).replace('REQ-', ''))
    const second = (await env.call('POST', `/api/admin/requests/${requestId}/approve`, {})).body.campaign_id as number
    await env.call('PATCH', `/api/admin/campaigns/${second}/listing`, { is_open: true, alcohol: true })
    env.ctx.db.run('UPDATE campaigns SET recruit_deadline = NULL WHERE id = ?', [second])
    const underage = await env.call('POST', `/api/influencer/campaigns/${second}/apply`, { followers: 1200, ad_consent: true }, { cookie })
    expect(underage.status).toBe(422)
    expect(underage.body.error.message).toBe('주류 캠페인은 만 19세 이상만 신청할 수 있어요.')

    env.ctx.db.run('UPDATE campaigns SET recruit_deadline = ? WHERE id = ?', ['2026-11-01', second])
    const closed = await env.call('POST', `/api/influencer/campaigns/${second}/apply`, { followers: 1200, ad_consent: true, age_confirmed: true }, { cookie })
    expect(closed.status).toBe(409)
    expect(closed.body.error.message).toBe('모집이 끝난 캠페인이에요.')
  })
})
