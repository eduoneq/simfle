/**
 * 배송 상태와 게시물 확인.
 * 인스타그램은 공식 oEmbed·Graph API 만 쓰고, oEmbed 본문은 캡션으로 저장하지 않습니다.
 */
import { describe, expect, it } from 'vitest'
import { hasAdDisclosure, missingHashtags } from '../../shared/fulfillment'
import { encryptSecret, decryptSecret } from '../../server/services/secret-box'
import { instagramShortcode, youtubeVideoId, judgeCaption } from '../../server/services/post-check'
import { POST_URL_CHANNEL_MESSAGE, POST_URL_FORMAT_MESSAGE } from '../../shared/fulfillment'
import { createTestEnv, insertInfluencer, loginClientForCampaign, sampleRequest, type TestEnv } from '../helpers'

async function campaign(env: TestEnv) {
  const created = await env.call('POST', '/api/public/requests', sampleRequest)
  expect(created.status).toBe(201)
  const requestId = Number(String(created.body.code).replace('REQ-', ''))
  const approved = await env.call('POST', `/api/admin/requests/${requestId}/approve`, {})
  expect(approved.status).toBe(200)
  const inf = insertInfluencer(env.ctx, { handle: 'ship.tester', display_name: '배송테스터', email: 'ship@example.com' })
  const added = await env.call('POST', `/api/admin/campaigns/${approved.body.campaign_id}/participants`, { influencer_ids: [inf] })
  expect(added.status).toBe(200)
  const participation = added.body.participants.find((p: { influencer: { id: number } }) => p.influencer.id === inf)
  const selected = await env.call('PATCH', `/api/admin/participations/${participation.id}`, { stage: 'approved' })
  expect(selected.status).toBe(200)
  const list = await env.call('GET', `/api/admin/campaigns/${approved.body.campaign_id}/fulfillment`)
  expect(list.status).toBe(200)
  const item = list.body.items[0]
  return { env, campaignId: approved.body.campaign_id as number, inf, item, token: String(item.ship_path).split('/').pop()!, track: created.body.tracking_token as string }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('배송', () => {
  it('인플루언서가 배송지를 저장하면 발송 대기가 되고, 광고주·운영자만 주소를 본다', async () => {
    const env = createTestEnv()
    const box = await campaign(env)
    const address = await env.call('PATCH', `/api/public/ship/${box.token}/address`, {
      recipient_name: '김수령', phone: '010-1111-2222', address1: '서울시 강남구 테헤란로 1', address2: '2층', memo: '경비실',
    })
    expect(address.status).toBe(200)
    expect(address.body.status).toBe('ready_to_ship')
    expect(address.body.recipient_name).toBe('김수령')
    expect((await env.call('GET', '/api/public/ship/not-a-real-token-value')).status).toBe(404)
    const status = await env.call('GET', `/api/public/requests/${box.track}`)
    expect(JSON.stringify(status.body)).not.toContain('010-1111-2222')
    // 진행 현황 링크는 조회 전용(GET /api/public/requests/:token)만 남고, 배송 목록 API는 없습니다
    expect((await env.call('GET', `/api/public/track/${box.track}/fulfillment`)).status).toBe(404)
    const admin = await env.call('GET', `/api/admin/campaigns/${box.campaignId}/fulfillment`)
    expect(admin.body.items.find((row: { id: number }) => row.id === box.item.id).address1).toContain('테헤란로')
  })

  it('송장 입력 후 발송하고, 수동으로 배송완료까지 바꾸면 알림이 생긴다', async () => {
    const env = createTestEnv()
    const box = await campaign(env)
    await env.call('PATCH', `/api/public/ship/${box.token}/address`, {
      recipient_name: '김수령', phone: '010-1111-2222', address1: '서울시 강남구 테헤란로 1',
    })
    const shipped = await env.call('POST', `/api/admin/shipments/${box.item.id}/ship`, { carrier: 'cj', tracking_number: '123456789012' })
    expect(shipped.status).toBe(200)
    const mid = await env.call('GET', `/api/admin/campaigns/${box.campaignId}/fulfillment`)
    expect(mid.body.items[0].status).toBe('shipped')
    expect(mid.body.items[0].tracking_url).toContain('123456789012')
    expect((await env.call('PATCH', `/api/admin/shipments/${box.item.id}`, { status: 'in_transit' })).body.item.status).toBe('in_transit')
    const done = await env.call('PATCH', `/api/admin/shipments/${box.item.id}`, { status: 'delivered' })
    expect(done.body.item.status).toBe('delivered')
    const portal = await env.call('GET', `/api/public/ship/${box.token}`)
    expect(portal.body.notifications[0].title).toContain('배송이 완료')
    expect(portal.body.notifications[0].mail_mode).toBe('demo')
    expect(portal.body.events.map((e: { status: string }) => e.status)).toContain('delivered')
  })

  it('송장 CSV 는 발송 대기만 발송하고, 키가 없으면 자동조회 연동 필요', async () => {
    const env = createTestEnv()
    const box = await campaign(env)
    await env.call('PATCH', `/api/public/ship/${box.token}/address`, {
      recipient_name: '김수령', phone: '010-1111-2222', address1: '서울시 강남구 테헤란로 1',
    })
    const csv = await env.call('POST', `/api/admin/campaigns/${box.campaignId}/shipments/csv`, {
      csv: '핸들,택배사,송장번호\nship.tester,CJ대한통운,123456789012\n없는사람,cj,123456789012\n',
    })
    expect(csv.status).toBe(200)
    expect(csv.body.shipped).toBe(1)
    expect(csv.body.errors).toHaveLength(1)
    const flags = await env.call('GET', `/api/admin/campaigns/${box.campaignId}/fulfillment`)
    expect(flags.body.tracking_label).toBe('자동조회 연동 필요')
  })

  it('CRON_SECRET 이 없으면 503, 틀리면 401, 스윗트래커 키가 있으면 배송완료로 갱신', async () => {
    const closed = await createTestEnv().call('GET', '/api/cron/fulfillment')
    expect(closed.status).toBe(503)
    const env = createTestEnv({ cronSecret: 'cron-secret', sweettrackerApiKey: 'sweet-key' })
    expect((await env.call('GET', '/api/cron/fulfillment', undefined, { authorization: 'Bearer no' })).status).toBe(401)
    const box = await campaign(env)
    await env.call('PATCH', `/api/public/ship/${box.token}/address`, {
      recipient_name: '김수령', phone: '010-1111-2222', address1: '서울시 강남구 테헤란로 1',
    })
    await env.call('POST', `/api/admin/shipments/${box.item.id}/ship`, { carrier: 'cj', tracking_number: '123456789012' })
    env.ctx.fetch = async () => json({ result: 'Y', level: 6, complete: true })
    const cron = await env.call('GET', '/api/cron/fulfillment', undefined, { authorization: 'Bearer cron-secret' })
    expect(cron.status).toBe(200)
    expect(cron.body.tracking.mode).toBe('sweettracker')
    expect(cron.body.tracking.updated).toBe(1)
    const after = await env.call('GET', `/api/admin/campaigns/${box.campaignId}/fulfillment`)
    expect(after.body.items[0].status).toBe('delivered')
    expect(after.body.tracking_label).toBe('자동조회')
  })
})

describe('게시물 확인', () => {
  it('토큰 없는 인스타 oEmbed 는 공개 확인과 html 만 남기고 캡션은 저장하지 않는다', async () => {
    const env = createTestEnv()
    const box = await campaign(env)
    env.ctx.fetch = async (url) => {
      expect(String(url)).toContain('instagram_oembed')
      expect(String(url)).not.toContain('access_token')
      return json({ html: '<blockquote class="instagram-media">preview</blockquote>', title: '#광고 비밀캡션' })
    }
    const posted = await env.call('POST', `/api/public/ship/${box.token}/posts`, { url: 'https://www.instagram.com/p/AbCdEfGhIjK/' })
    expect(posted.status).toBe(200)
    expect(posted.body.post.public_confirmed).toBe(true)
    expect(posted.body.post.caption).toBeNull()
    expect(posted.body.post.preview_html).toContain('blockquote')
    expect(posted.body.post.check_note).toBe('공개 게시물 확인됨')
    expect(posted.body.post.status).toBe('submitted')
    const rejected = await env.call('POST', `/api/admin/posts/${posted.body.post.id}/review`, { decision: 'rejected' })
    expect(rejected.status).toBe(422)
    const client = await loginClientForCampaign(env, box.campaignId)
    const ok = await env.call('POST', `/api/client/posts/${posted.body.post.id}/review`, { decision: 'approved' }, { cookie: client })
    expect(ok.status).toBe(200)
  })

  it('연결된 인스타 미디어의 캡션으로 해시태그와 #광고 를 판정한다', async () => {
    const env = createTestEnv({
      instagram: { appId: 'app', appSecret: 'secret', redirectUri: 'https://example.com/api/public/oauth/instagram/callback' },
    })
    const box = await campaign(env)
    env.ctx.db.run(`UPDATE campaigns SET required_hashtags = ? WHERE id = ?`, ['브랜드', box.campaignId])
    const { saveSocialConnection } = await import('../../server/services/fulfillment')
    saveSocialConnection(env.ctx, box.inf, 'instagram', 'long-token', '1789', '2099-01-01T00:00:00.000Z')
    env.ctx.fetch = async (url) => {
      expect(String(url)).toContain('/v27.0/1789/media')
      return json({ data: [{ id: 'm1', caption: '리뷰 #브랜드 #광고', permalink: 'https://www.instagram.com/p/AbCdEfGhIjK/', shortcode: 'AbCdEfGhIjK', like_count: 9, comments_count: 2, username: 'ship.tester' }] })
    }
    const posted = await env.call('POST', `/api/public/ship/${box.token}/posts`, { url: 'https://www.instagram.com/p/AbCdEfGhIjK/' })
    expect(posted.body.post.status).toBe('auto_pass')
    expect(posted.body.post.caption).toContain('#광고')
    expect(posted.body.post.like_count).toBe(9)
    expect(posted.body.integrations.instagram).toBe('ready')
  })

  it('개인 계정 오류는 전환 안내, YouTube 키는 없으면 연동 필요', async () => {
    const env = createTestEnv({
      instagram: { appId: 'app', appSecret: 'secret', redirectUri: 'https://example.com/cb' },
    })
    const box = await campaign(env)
    const { saveSocialConnection } = await import('../../server/services/fulfillment')
    saveSocialConnection(env.ctx, box.inf, 'instagram', 'long-token', '1789', '2099-01-01T00:00:00.000Z')
    env.ctx.fetch = async () => json({ error: { message: 'Only professional accounts are supported', code: 10 } }, 400)
    const posted = await env.call('POST', `/api/public/ship/${box.token}/posts`, { url: 'https://www.instagram.com/reel/AbCdEfGhIjK/' })
    expect(posted.body.post.check_note).toBe('비즈니스/크리에이터 전환 후 연동')
    const yt = await env.call('POST', `/api/public/ship/${box.token}/posts`, { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' })
    expect(yt.body.post.check_note).toBe('연동 필요')
  })
})

describe('도우미', () => {
  it('토큰 암호, 숏코드, 광고 표기', () => {
    const stored = encryptSecret('token-value', 'test-secret')
    expect(stored.startsWith('v1.')).toBe(true)
    expect(decryptSecret(stored, 'test-secret')).toBe('token-value')
    expect(instagramShortcode('https://www.instagram.com/reel/AbCdEf/')).toBe('AbCdEf')
    expect(youtubeVideoId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(hasAdDisclosure('오늘 #협찬')).toBe(true)
    expect(missingHashtags('#브랜드 만', ['브랜드', '세럼'])).toEqual(['세럼'])
    expect(judgeCaption('#브랜드 #광고', ['브랜드']).passed).toBe(true)
  })
})

describe('배송지 입력 링크 — 인플루언서에게 보이는 문장', () => {
  it('공개 주소가 아니면 해요체로 거절하고, 자동 확인 메모는 한국어 이름(유튜브·블로그)으로 남는다', async () => {
    const env = createTestEnv({ youtubeApiKey: 'yt-test-key' })
    const box = await campaign(env)
    env.ctx.db.run('UPDATE campaigns SET guide_content = NULL, required_hashtags = NULL WHERE id = ?', [box.campaignId])

    const local = await env.call('POST', `/api/public/ship/${box.token}/posts`, { url: 'http://localhost/p/abc' })
    expect(local.status).toBe(422)
    expect(local.body.error.message).toBe(POST_URL_CHANNEL_MESSAGE)
    const broken = await env.call('POST', `/api/public/ship/${box.token}/posts`, { url: 'instagram 게시물' })
    expect(broken.status).toBe(422)
    expect(broken.body.error.message).toBe(POST_URL_FORMAT_MESSAGE)
    // 프로필 주소는 채널을 알려 주고 게시물 주소 예를 보여 준다
    const profile = await env.call('POST', `/api/public/ship/${box.token}/posts`, { url: 'https://www.instagram.com/ship.tester/' })
    expect(profile.status).toBe(422)
    expect(profile.body.error.message).toBe('인스타그램 프로필이나 첫 화면이 아니라 게시물 하나의 주소를 넣어 주세요. 예: https://www.instagram.com/p/…')

    env.ctx.fetch = async (url) => {
      const u = String(url)
      if (u.includes('googleapis.com/youtube')) {
        return json({ items: [{ snippet: { title: '리뷰 영상', description: '사용 후기 #광고' }, statistics: { likeCount: '3', commentCount: '1' }, status: { privacyStatus: 'public' } }] })
      }
      return new Response('<html><head><meta property="og:title" content="블로그 후기"><meta property="og:description" content="솔직 후기 #협찬"></head></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      })
    }
    const yt = await env.call('POST', `/api/public/ship/${box.token}/posts`, { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' })
    expect(yt.status).toBe(200)
    expect(yt.body.post.status).toBe('auto_pass')
    expect(yt.body.post.check_note).toBe('유튜브 동영상 확인')

    const blog = await env.call('POST', `/api/public/ship/${box.token}/posts`, { url: 'https://blog.naver.com/someone/223000000001' })
    expect(blog.status).toBe(200)
    expect(blog.body.post.check_note).toBe('블로그 글 확인')

    const messages = env.ctx.db
      .all<{ message: string }>(`SELECT message FROM activity_log WHERE action = 'post.submitted' ORDER BY id`)
      .map((a) => a.message)
    expect(messages).toEqual(['게시물 주소를 제출했어요.', '게시물 주소를 제출했어요.'])
  })

  it('배송 상태 변경 활동 기록은 상태 이름(라벨)으로 남고 영문 코드가 보이지 않는다', async () => {
    const env = createTestEnv()
    const box = await campaign(env)
    await env.call('PATCH', `/api/public/ship/${box.token}/address`, { recipient_name: '김수령', phone: '010-1111-2222', address1: '서울시 강남구 테헤란로 1' })
    expect((await env.call('POST', `/api/admin/shipments/${box.item.id}/ship`, { carrier: 'cj', tracking_number: '123456789012' })).status).toBe(200)
    expect((await env.call('PATCH', `/api/admin/shipments/${box.item.id}`, { status: 'in_transit' })).status).toBe(200)
    expect((await env.call('PATCH', `/api/admin/shipments/${box.item.id}`, { status: 'delivered' })).status).toBe(200)
    const messages = env.ctx.db
      .all<{ message: string }>(`SELECT message FROM activity_log WHERE action = 'shipment.status' ORDER BY id`)
      .map((a) => a.message)
    expect(messages).toEqual(["배송 상태를 '발송됨'으로 바꿨어요.", "배송 상태를 '배송 중'으로 바꿨어요.", '배송이 완료됐어요.'])
    for (const m of messages) expect(m).not.toMatch(/shipped|in_transit|delivered/)
  })
})

describe('선정 안내 메일 초안 (배송지 입력 요청)', () => {
  const HAEYO = /(해요|어요|아요|예요|이에요|돼요|게요)[.!?]?$/m

  it('선정하면 받는 사람 이름·캠페인·할 일·로그인 없이 열리는 배송지 입력 링크를 갖춘 합니다체 편지 초안이 생긴다', async () => {
    const env = createTestEnv()
    const box = await campaign(env)
    const draft = env.ctx.db.get<{ subject: string; body: string; to_email: string; to_name: string; status: string; campaign_id: number }>(
      'SELECT subject, body, to_email, to_name, status, campaign_id FROM email_drafts WHERE influencer_id = ? ORDER BY id DESC LIMIT 1',
      [box.inf],
    )!
    expect(draft).toMatchObject({ to_email: 'ship@example.com', to_name: '배송테스터', status: 'draft', campaign_id: box.campaignId })
    expect(draft.subject).toBe("[simfle] '테스트 수분크림 시딩 캠페인'에 선정되셨습니다 · 배송지를 입력해 주세요")
    expect(draft.body.split('\n')[0]).toBe('배송테스터님, 안녕하세요. simfle 운영팀입니다.')
    expect(draft.body).toContain("'테스트 수분크림 시딩 캠페인'에 선정되셨습니다.")
    expect(draft.body).toContain("'테스트 수분크림' 제품을 보내 드리려면 받으실 배송지가 필요합니다.")
    expect(draft.body).toContain('받는 분 이름·연락처·주소를 남겨 주세요. 로그인 없이 바로 열립니다.')
    expect(draft.body).toContain(`▶ 배송지 입력: ${env.ctx.config.publicBaseUrl}${box.item.ship_path}`)
    expect(draft.body).not.toContain('/influencer/dashboard')
    expect(draft.body).not.toMatch(HAEYO)
    expect(draft.body.trimEnd().endsWith('simfle 운영팀 드림')).toBe(true)
    // 메일의 링크는 로그인 없이 열린다
    const portal = await env.call('GET', `/api/public/ship/${box.token}`)
    expect(portal.status).toBe(200)
    expect(portal.body.status).toBe('address_pending')
  })

  it('계정에 배송지가 있으면(발송 준비) 입력 대신 확인을 부탁하고, 캠페인 이름이 캠페인으로 끝나지 않아도 자연스럽다', async () => {
    const env = createTestEnv()
    const created = await env.call('POST', '/api/public/requests', sampleRequest)
    const requestId = Number(String(created.body.code).replace('REQ-', ''))
    const campaignId = (await env.call('POST', `/api/admin/requests/${requestId}/approve`, {})).body.campaign_id as number
    env.ctx.db.run('UPDATE campaigns SET name = ? WHERE id = ?', ['겨울 보습 체험단', campaignId])
    const inf = insertInfluencer(env.ctx, { handle: 'has.address', display_name: '주소있음', email: 'addr@example.com' })
    const now = env.ctx.now().toISOString()
    env.ctx.db.run(
      `INSERT INTO influencer_accounts (influencer_id, email, password_hash, phone, recipient_name, address1, created_at, updated_at)
       VALUES (?, 'addr@example.com', 'x', '010-0000-3001', '주소있음', '서울시 중구 세종대로 1', ?, ?)`,
      [inf, now, now],
    )
    const added = await env.call('POST', `/api/admin/campaigns/${campaignId}/participants`, { influencer_ids: [inf] })
    const pid = added.body.participants[0].id
    expect((await env.call('PATCH', `/api/admin/participations/${pid}`, { stage: 'approved' })).status).toBe(200)
    const draft = env.ctx.db.get<{ subject: string; body: string }>('SELECT subject, body FROM email_drafts WHERE influencer_id = ?', [inf])!
    expect(draft.subject).toBe("[simfle] '겨울 보습 체험단' 캠페인에 선정되셨습니다 · 배송지를 확인해 주세요")
    expect(draft.body).toContain("'겨울 보습 체험단' 캠페인에 선정되셨습니다.")
    expect(draft.body).toContain("계정에 등록해 두신 배송지로 '테스트 수분크림' 제품을 보내 드릴 예정입니다.")
    expect(draft.body).toMatch(/▶ 배송지 입력: .+\/ship\/[A-Za-z0-9_-]{16,}$/m)
    expect(draft.body).not.toMatch(HAEYO)
  })
})

describe('참여 단계의 게시 확인 ↔ 게시물 기록', () => {
  async function delivered(env: TestEnv) {
    const box = await campaign(env)
    await env.call('PATCH', `/api/public/ship/${box.token}/address`, { recipient_name: '김수령', phone: '010-1111-2222', address1: '서울시 강남구 테헤란로 1' })
    await env.call('POST', `/api/admin/shipments/${box.item.id}/ship`, { carrier: 'cj', tracking_number: '123456789012' })
    await env.call('PATCH', `/api/admin/shipments/${box.item.id}`, { status: 'delivered' })
    return box
  }
  const postOf = async (env: TestEnv, box: { campaignId: number; item: { id: number } }) =>
    (await env.call('GET', `/api/admin/campaigns/${box.campaignId}/fulfillment`)).body.items.find((i: { id: number }) => i.id === box.item.id).post

  it('운영자가 URL 을 적어 게시 확인으로 옮기면 같은 주소의 게시 확인 게시물이 생기고, 완료·주소 수정도 따라간다', async () => {
    const env = createTestEnv()
    const box = await delivered(env)
    const pid = box.item.participation_id
    expect(await postOf(env, box)).toBeNull()
    const url = 'https://www.instagram.com/p/OperatorAdded1/'
    expect((await env.call('PATCH', `/api/admin/participations/${pid}`, { stage: 'upload_confirmed', content_url: url })).status).toBe(200)
    const post = await postOf(env, box)
    expect(post).toMatchObject({ url, status: 'approved', check_note: '운영자가 게시 확인하며 등록한 주소예요.' })
    const row = env.ctx.db.get<{ review_state: string; reviewed_by: string }>('SELECT review_state, reviewed_by FROM post_submissions WHERE id = ?', [post.id])!
    expect(row).toEqual({ review_state: 'approved', reviewed_by: '운영자' })
    // 광고주 화면(광고주 로그인)도 같은 게시물을 본다
    const client = await loginClientForCampaign(env, box.campaignId)
    const seen = await env.call('GET', `/api/client/campaigns/${box.campaignId}`, undefined, { cookie: client })
    expect(seen.status).toBe(200)
    expect(seen.body.items[0].post).toMatchObject({ url, status: 'approved' })

    // 완료로 옮겨도 게시물은 하나 그대로
    await env.call('PATCH', `/api/admin/participations/${pid}`, { stage: 'settled' })
    const fixed = 'https://www.instagram.com/p/OperatorFixed2/'
    await env.call('PATCH', `/api/admin/participations/${pid}`, { content_url: fixed })
    const after = await postOf(env, box)
    expect(after).toMatchObject({ id: post.id, url: fixed, status: 'approved' })
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM post_submissions WHERE participation_id = ?', [pid])!.n).toBe(1)
  })

  it('검수 전 게시물이 있으면 같은 주소는 그 게시물을 게시 확인하고, 되돌리면 다시 검수 대기가 된다', async () => {
    const env = createTestEnv()
    const box = await delivered(env)
    const pid = box.item.participation_id
    const url = 'https://www.tiktok.com/@ship.tester/video/7300000000000000001'
    const submitted = await env.call('POST', `/api/public/ship/${box.token}/posts`, { url })
    expect(submitted.body.post.status).toBe('submitted')
    await env.call('PATCH', `/api/admin/participations/${pid}`, { stage: 'content_review' })
    await env.call('PATCH', `/api/admin/participations/${pid}`, { stage: 'upload_confirmed', content_url: url })
    const confirmed = await postOf(env, box)
    expect(confirmed).toMatchObject({ id: submitted.body.post.id, url, status: 'approved', check_note: '수동 확인 필요' })
    // 검수 대기 목록에 같은 사람이 다시 뜨지 않는다
    const posts = await env.call('GET', `/api/admin/campaigns/${box.campaignId}/posts`)
    expect(posts.body.items.filter((p: { status: string }) => p.status !== 'approved')).toEqual([])

    await env.call('PATCH', `/api/admin/participations/${pid}`, { stage: 'content_review' })
    expect(await postOf(env, box)).toMatchObject({ id: submitted.body.post.id, status: 'submitted' })
  })

  it('검수 전 게시물과 다른 주소로 게시 확인하면 그 기록을 새 주소로 고치고 옛 주소의 자동 확인 결과는 지운다', async () => {
    const env = createTestEnv()
    const box = await delivered(env)
    const pid = box.item.participation_id
    const submitted = await env.call('POST', `/api/public/ship/${box.token}/posts`, { url: 'https://www.tiktok.com/@ship.tester/video/7300000000000000002' })
    env.ctx.db.run(`UPDATE post_submissions SET like_count = 5, caption = '옛 캡션' WHERE id = ?`, [submitted.body.post.id])
    const url = 'https://www.tiktok.com/@ship.tester/video/7300000000000000003'
    await env.call('PATCH', `/api/admin/participations/${pid}`, { stage: 'upload_confirmed', content_url: url })
    const post = await postOf(env, box)
    expect(post).toMatchObject({ id: submitted.body.post.id, url, status: 'approved', like_count: null, caption: null })
  })
})

describe('샘플 데이터 — 참여 단계와 배송·게시물이 서로 맞는다', () => {
  it('모든 샘플 캠페인에서 단계별 배송·게시물 규칙을 지키고, 연동 없는 자동 확인 결과가 없다', async () => {
    const { seedAll } = await import('../../server/seed')
    const env = createTestEnv()
    await seedAll(env.ctx)
    const rank: Record<string, number> = { address_pending: 0, ready_to_ship: 1, shipped: 2, in_transit: 3, delivered: 4 }
    const campaigns = (await env.call('GET', '/api/admin/campaigns')).body.items as Array<{ id: number }>
    expect(campaigns.length).toBeGreaterThanOrEqual(3)
    let checked = 0
    for (const c of campaigns) {
      const detail = await env.call('GET', `/api/admin/campaigns/${c.id}`)
      const ful = await env.call('GET', `/api/admin/campaigns/${c.id}/fulfillment`)
      for (const p of detail.body.participants as Array<{ id: number; stage: string; content_url: string | null; influencer: { handle: string } }>) {
        const item = ful.body.items.find((i: { participation_id: number }) => i.participation_id === p.id)
        const who = `${p.influencer.handle} ${p.stage}`
        if (p.stage === 'applied') {
          expect(item, who).toBeUndefined()
          continue
        }
        checked++
        expect(item, who).toBeTruthy()
        if (['approved', 'contracted'].includes(p.stage)) expect(rank[item.status], who).toBeLessThanOrEqual(1)
        if (p.stage === 'shipped') expect(['shipped', 'in_transit'], who).toContain(item.status)
        if (['content_review', 'upload_confirmed', 'settled'].includes(p.stage)) expect(item.status, who).toBe('delivered')
        if (['approved', 'contracted', 'shipped'].includes(p.stage)) expect(item.post, who).toBeNull()
        if (p.stage === 'content_review') {
          expect(item.post, who).toMatchObject({ status: 'submitted', check_note: 'URL 형식만 확인했어요. 게시물 내용은 가져오지 않아요.' })
          expect(p.content_url, who).toBeNull()
        }
        if (['upload_confirmed', 'settled'].includes(p.stage)) expect(item.post, who).toMatchObject({ status: 'approved', url: p.content_url })
        expect(item.overdue, who).toBe(false)
      }
    }
    expect(checked).toBeGreaterThanOrEqual(15)
    const auto = env.ctx.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM post_submissions WHERE status IN ('auto_pass', 'auto_fail') OR check_note IN ('계정 미디어와 일치', '스레드 글과 일치', '유튜브 동영상 확인', '블로그 글 확인')`,
    )!.n
    expect(auto).toBe(0)
    // 선정 안내 초안도 배송지 입력 링크를 담은 편지다
    const drafts = env.ctx.db.all<{ body: string }>(`SELECT body FROM email_drafts WHERE subject LIKE '%선정되셨습니다%'`)
    expect(drafts.length).toBeGreaterThan(0)
    for (const d of drafts) expect(d.body).toMatch(/▶ 배송지 입력: .+\/ship\/[A-Za-z0-9_-]{16,}$/m)
  })
})
