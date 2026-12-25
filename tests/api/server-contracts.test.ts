/**
 * 서버 계약 — 화면이 그대로 믿고 쓰는 응답·문장을 고정합니다.
 *  - 진행 현황 링크(/track/:token)는 조회 전용입니다. 예전 쓰기 API 5개는 없습니다.
 *  - 게시물 주소는 shared checkPostUrl 하나로 검사하고, 게시 확인이 끝난 뒤에는 다시 낼 수 없습니다(409).
 *  - 배송 완료 후 게시 마감은 서울 날짜 기준이고, 안내 메일은 무엇을·언제까지·어디서 내는지 적습니다.
 *  - 광고주 성과 카드는 (캠페인 이름, 날짜)마다 한 단위만 세고 ROAS·단가를 지출 가중으로 모읍니다(직접 입력 + 성과 화면 CSV).
 *  - 광고주·인플루언서 로그인은 이메일마다 10분 동안 10번 실패하면 잠시 막습니다(DB 기준).
 */
import { describe, expect, it } from 'vitest'
import { PARTICIPANT_CSV_HEADER } from '../../shared/campaigns'
import { POST_CHANNEL_NAMES, POST_URL_CHANNEL_MESSAGE, POST_URL_FORMAT_MESSAGE, checkPostUrl } from '../../shared/fulfillment'
import type { MailMessage } from '../../server/context'
import { POST_CONFIRMED_MESSAGE, deadlineFor, deliveredMail } from '../../server/services/fulfillment'
import { hashPassword } from '../../server/services/passwords'
import { metricSummary } from '../../server/services/simfle'
import { setupNeeded } from '../../server/routes/public'
import { cookieFrom, createTestEnv, insertInfluencer, sampleRequest, type TestEnv } from '../helpers'

/** 요청 접수·수락 → 인플루언서 1명 선정까지. 배송 행과 배송지 입력 링크 토큰을 돌려줍니다. */
async function selected(env: TestEnv, handle = 'kst.tester') {
  const created = await env.call('POST', '/api/public/requests', sampleRequest)
  expect(created.status).toBe(201)
  const requestId = Number(String(created.body.code).replace('REQ-', ''))
  const approved = await env.call('POST', `/api/admin/requests/${requestId}/approve`, {})
  expect(approved.status).toBe(200)
  const campaignId = approved.body.campaign_id as number
  const inf = insertInfluencer(env.ctx, { handle, display_name: '마감테스터', email: 'kst@example.com' })
  const added = await env.call('POST', `/api/admin/campaigns/${campaignId}/participants`, { influencer_ids: [inf] })
  const participation = added.body.participants.find((p: { influencer: { id: number } }) => p.influencer.id === inf)
  expect((await env.call('PATCH', `/api/admin/participations/${participation.id}`, { stage: 'approved' })).status).toBe(200)
  const item = (await env.call('GET', `/api/admin/campaigns/${campaignId}/fulfillment`)).body.items[0]
  const advertiserId = env.ctx.db.get<{ advertiser_id: number }>('SELECT advertiser_id FROM campaigns WHERE id = ?', [campaignId])!.advertiser_id
  return { campaignId, advertiserId, inf, item, token: String(item.ship_path).split('/').pop()!, track: created.body.tracking_token as string }
}

async function deliveredBox(env: TestEnv) {
  const box = await selected(env)
  await env.call('PATCH', `/api/public/ship/${box.token}/address`, { recipient_name: '김수령', phone: '010-1111-2222', address1: '서울시 강남구 테헤란로 1' })
  expect((await env.call('POST', `/api/admin/shipments/${box.item.id}/ship`, { carrier: 'cj', tracking_number: '123456789012' })).status).toBe(200)
  expect((await env.call('PATCH', `/api/admin/shipments/${box.item.id}`, { status: 'delivered' })).status).toBe(200)
  return box
}

/** 광고주 계정을 직접 만들고 로그인한 쿠키 */
async function clientCookie(env: TestEnv, advertiserId?: number, email = 'contract.client@example.com', password = 'client-pass-1') {
  const now = env.ctx.now().toISOString()
  const adv =
    advertiserId ??
    env.ctx.db.insert(`INSERT INTO advertisers (company_name, contact_name, phone, email, created_at) VALUES ('계약광고주', '담당', '010-0000-0000', ?, ?)`, [email, now])
  env.ctx.db.run(
    `INSERT INTO advertiser_accounts (advertiser_id, email, password_hash, company_name, active, created_at, updated_at) VALUES (?, ?, ?, '계약광고주', 1, ?, ?)`,
    [adv, email, hashPassword(password), now, now],
  )
  const login = await env.call('POST', '/api/client/login', { email, password })
  expect(login.status).toBe(200)
  return { cookie: cookieFrom(login, 'meta053_client'), advertiserId: adv }
}

describe('진행 현황 링크는 조회 전용', () => {
  it('예전 공개 쓰기·목록 API 5개는 404이고, 조회(GET /api/public/requests/:token)는 그대로다', async () => {
    const env = createTestEnv()
    const box = await selected(env)
    const t = box.track
    const calls: Array<[string, string, unknown]> = [
      ['GET', `/api/public/track/${t}/fulfillment`, undefined],
      ['POST', `/api/public/track/${t}/shipments/${box.item.id}/ship`, { carrier: 'cj', tracking_number: '123456789012' }],
      ['PATCH', `/api/public/track/${t}/shipments/${box.item.id}`, { status: 'delivered' }],
      ['POST', `/api/public/track/${t}/shipments/csv`, { csv: '채널 아이디,택배사,송장번호\nkst.tester,cj,123456789012' }],
      ['POST', `/api/public/track/${t}/posts/1/review`, { decision: 'approved' }],
    ]
    for (const [method, path, body] of calls) {
      const res = await env.call(method, path, body)
      expect(res.status, `${method} ${path}`).toBe(404)
    }
    // 배송 상태는 바뀌지 않았다
    const after = env.ctx.db.get<{ status: string }>('SELECT status FROM shipments WHERE id = ?', [box.item.id])!
    expect(after.status).toBe('address_pending')
    expect((await env.call('GET', `/api/public/requests/${t}`)).status).toBe(200)
  })
})

describe('게시물 주소 검사(shared checkPostUrl)', () => {
  it('채널의 게시물 하나 주소만 받고, 프로필·첫 화면·다른 사이트는 이유별 문장으로 거절한다', () => {
    const ok = [
      ['https://www.instagram.com/p/AbCdEfGhIjK/', 'instagram'],
      ['https://instagram.com/reel/AbCdEf', 'instagram'],
      ['https://www.instagram.com/ship.tester/p/AbCdEf/', 'instagram'],
      ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube'],
      ['https://youtube.com/shorts/dQw4w9WgXcQ', 'youtube'],
      ['https://youtu.be/dQw4w9WgXcQ', 'youtube'],
      ['https://www.tiktok.com/@creator/video/7300000000000000001', 'tiktok'],
      ['https://vt.tiktok.com/ZSabc123/', 'tiktok'],
      ['https://www.threads.net/@creator/post/C1a2b3', 'threads'],
      ['https://www.threads.com/@creator/post/C1a2b3', 'threads'],
      ['https://blog.naver.com/creator/223000000001', 'naver_blog'],
      ['https://m.blog.naver.com/PostView.naver?blogId=creator&logNo=223000000001', 'naver_blog'],
    ] as const
    for (const [url, channel] of ok) expect(checkPostUrl(url), url).toEqual({ ok: true, channel })

    expect(checkPostUrl('게시물 주소')).toMatchObject({ ok: false, reason: 'format', message: POST_URL_FORMAT_MESSAGE })
    // 화면은 앞에 https:// 를 붙여 검사합니다. 브라우저가 받아 주는 이런 글도 서버와 같이 형식 오류여야 합니다.
    for (const s of ['https://게시물 주소', 'https://게시물 주소/p/1', 'https://www.instagram.com/p/a b']) expect(checkPostUrl(s), s).toMatchObject({ ok: false, reason: 'format' })
    // 주소 꼴은 맞지만 받는 채널이 아니면 채널 안내(형식 오류 아님)
    expect(checkPostUrl('https://localhost/p/abc')).toMatchObject({ ok: false, reason: 'channel' })
    expect(checkPostUrl('https://user:pw@instagram.com/p/abc')).toMatchObject({ ok: false, reason: 'format' })
    expect(checkPostUrl('https://example.com/posts/1')).toMatchObject({ ok: false, reason: 'channel', message: POST_URL_CHANNEL_MESSAGE })
    expect(checkPostUrl('https://evil.example/instagram.com/p/abc')).toMatchObject({ ok: false, reason: 'channel' })
    expect(POST_URL_CHANNEL_MESSAGE).toBe(`${POST_CHANNEL_NAMES} 게시물 주소만 제출할 수 있어요.`)
    for (const profile of [
      'https://www.instagram.com/creator/',
      'https://www.youtube.com/@creator',
      'https://www.tiktok.com/@creator',
      'https://www.threads.net/@creator',
      'https://blog.naver.com/creator',
      'https://www.instagram.com/',
    ]) {
      const r = checkPostUrl(profile)
      expect(r, profile).toMatchObject({ ok: false, reason: 'path' })
      if (!r.ok) expect(r.message, profile).toContain('프로필이나 첫 화면이 아니라 게시물 하나의 주소를 넣어 주세요.')
    }
  })

  it('배송지 입력 링크도 게시 확인이 끝나면 409로 막는다(게시물 기록은 그대로)', async () => {
    const env = createTestEnv()
    const box = await deliveredBox(env)
    const first = await env.call('POST', `/api/public/ship/${box.token}/posts`, { url: 'https://www.tiktok.com/@kst.tester/video/7300000000000000010' })
    expect(first.status).toBe(200)
    expect((await env.call('POST', `/api/admin/posts/${first.body.post.id}/review`, { decision: 'approved' })).status).toBe(200)
    const again = await env.call('POST', `/api/public/ship/${box.token}/posts`, { url: 'https://www.tiktok.com/@kst.tester/video/7300000000000000011' })
    expect(again.status).toBe(409)
    expect(again.body.error).toMatchObject({ code: 'POST_CONFIRMED', message: POST_CONFIRMED_MESSAGE })
    expect(POST_CONFIRMED_MESSAGE).toBe('게시 확인이 끝난 게시물이에요. 바꿀 일이 있으면 운영팀에 문의해 주세요.')
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM post_submissions WHERE participation_id = ?', [box.item.participation_id])!.n).toBe(1)
  })

  it('운영자가 완료(settled)로 옮긴 참여도 게시물을 다시 낼 수 없다', async () => {
    const env = createTestEnv()
    const box = await deliveredBox(env)
    const pid = box.item.participation_id
    expect((await env.call('PATCH', `/api/admin/participations/${pid}`, { stage: 'upload_confirmed', content_url: 'https://www.instagram.com/p/OperatorAdded1/' })).status).toBe(200)
    expect((await env.call('PATCH', `/api/admin/participations/${pid}`, { stage: 'settled' })).status).toBe(200)
    const late = await env.call('POST', `/api/public/ship/${box.token}/posts`, { url: 'https://www.instagram.com/p/LateSubmit1/' })
    expect(late.status).toBe(409)
    expect(late.body.error.code).toBe('POST_CONFIRMED')
  })
})

describe('배송 완료 후 게시 마감(서울 날짜)과 안내 메일', () => {
  it('KST 아침(UTC 전날 밤)에 배송 완료돼도 마감은 서울 날짜 + 7일 23:59이고, 알림·메일이 같은 날짜를 쓴다', async () => {
    const env = createTestEnv()
    const box = await selected(env)
    env.ctx.db.run('UPDATE campaigns SET content_deadline = NULL WHERE id = ?', [box.campaignId])
    const sent: MailMessage[] = []
    const real = env.ctx.mailer
    env.ctx.mailer = { mode: real.mode, send: async (m) => { sent.push(m); return real.send(m) } }
    await env.call('PATCH', `/api/public/ship/${box.token}/address`, { recipient_name: '김수령', phone: '010-1111-2222', address1: '서울시 강남구 테헤란로 1' })
    await env.call('POST', `/api/admin/shipments/${box.item.id}/ship`, { carrier: 'cj', tracking_number: '123456789012' })
    env.clock.set('2026-12-12T23:00:00.000Z') // 서울 12월 13일 08:00
    expect((await env.call('PATCH', `/api/admin/shipments/${box.item.id}`, { status: 'delivered' })).status).toBe(200)

    const row = env.ctx.db.get<{ post_deadline: string }>('SELECT post_deadline FROM shipments WHERE id = ?', [box.item.id])!
    expect(row.post_deadline).toBe('2026-12-20T14:59:59.000Z') // 서울 12월 20일 23:59:59
    const portal = await env.call('GET', `/api/public/ship/${box.token}`)
    expect(portal.body.notifications[0]).toMatchObject({ title: '배송이 완료됐어요', body: '테스트 수분크림 게시물 주소를 12월 20일까지 제출해 주세요.' })

    const mail = sent.find((m) => m.subject.includes('배송 완료'))!
    expect(mail.subject).toBe("[simfle] '테스트 수분크림' 배송 완료 · 12월 20일까지 게시물 주소를 제출해 주세요")
    expect(mail.text.split('\n')[0]).toBe('마감테스터님, 안녕하세요. simfle 운영팀입니다.')
    expect(mail.text).toContain(`■ 제출할 것: 올리신 게시물 하나의 주소(${POST_CHANNEL_NAMES} 게시물 링크)`)
    expect(mail.text).toContain('■ 제출 기한: 12월 20일까지')
    expect(mail.text).toContain(`▶ ${env.ctx.config.publicBaseUrl}/ship/${box.token}`)
    expect(mail.text).not.toMatch(/URL|\d{4}-\d{2}-\d{2}/)
    expect(mail.text.trimEnd().endsWith('simfle 운영팀 드림')).toBe(true)
  })

  it('캠페인 콘텐츠 마감이 날짜만 있으면 그날 23:59 KST, 필수 해시태그가 있으면 메일에 적는다', () => {
    const now = () => new Date('2026-12-12T23:00:00.000Z')
    expect(deadlineFor({ now }, { content_deadline: '2026-12-25' })).toBe('2026-12-25T14:59:59.000Z')
    expect(deadlineFor({ now }, { content_deadline: null })).toBe('2026-12-20T14:59:59.000Z')
    expect(deadlineFor({ now: () => new Date('2026-12-13T15:30:00.000Z') }, { content_deadline: null })).toBe('2026-12-21T14:59:59.000Z')
    const mail = deliveredMail({ displayName: '가', campaignName: '겨울 체험단', productName: '크림', deadline: '2026-12-25T14:59:59.000Z', shipUrl: 'https://simfle.ai/ship/x', requiredTags: ['브랜드', '크림'] })
    expect(mail.body).toContain('게시물에는 필수 해시태그 #브랜드 #크림과 광고 표기(#광고 또는 #협찬)를 꼭 넣어 주세요.')
    expect(mail.body).toContain('■ 제출 기한: 12월 25일까지')
  })
})

describe('송장 CSV 머리글', () => {
  it('채널 아이디·핸들·handle(괄호 설명 포함)을 모두 받고, 참여자 내보내기 머리글(채널 아이디)도 그대로 받는다', async () => {
    expect(PARTICIPANT_CSV_HEADER).toContain('채널 아이디')
    expect(PARTICIPANT_CSV_HEADER).not.toContain('핸들')
    for (const head of ['채널 아이디,택배사,송장번호', '채널아이디(필수),택배사,송장번호', '핸들,택배사,송장번호', 'handle,택배사,송장 번호', '"채널 아이디",택배사(한글),송장번호']) {
      const env = createTestEnv()
      const box = await selected(env)
      await env.call('PATCH', `/api/public/ship/${box.token}/address`, { recipient_name: '김수령', phone: '010-1111-2222', address1: '서울시 강남구 테헤란로 1' })
      const res = await env.call('POST', `/api/admin/campaigns/${box.campaignId}/shipments/csv`, { csv: `${head}\nkst.tester,CJ대한통운,123456789012\n` })
      expect(res.status, head).toBe(200)
      expect(res.body.shipped, head).toBe(1)
    }
    // 참여자 CSV를 내려받아 택배사·송장번호 열만 붙여 올린 파일
    const env = createTestEnv()
    const box = await selected(env)
    await env.call('PATCH', `/api/public/ship/${box.token}/address`, { recipient_name: '김수령', phone: '010-1111-2222', address1: '서울시 강남구 테헤란로 1' })
    const header = [...PARTICIPANT_CSV_HEADER, '택배사', '송장번호'].join(',')
    const row = ['1', '마감테스터', 'kst.tester', '인스타그램', '12000', '뷰티', '미분류', '선정', '', '', '2026-11-10 10:00', '2026-11-10 10:00', 'cj', '123456789012'].join(',')
    const res = await env.call('POST', `/api/admin/campaigns/${box.campaignId}/shipments/csv`, { csv: `﻿${header}\n${row}\n` })
    expect(res.status).toBe(200)
    expect(res.body.shipped).toBe(1)

    const bad = await env.call('POST', `/api/admin/campaigns/${box.campaignId}/shipments/csv`, { csv: '이름,택배사,송장번호\na,cj,123456789012' })
    expect(bad.status).toBe(422)
    expect(bad.body.error.message).toBe('첫 줄에 채널 아이디, 택배사, 송장번호 열 이름이 있어야 해요.')
  })
})

describe('광고주 성과 카드(metricSummary)', () => {
  function advertiser(env: TestEnv) {
    return env.ctx.db.insert(`INSERT INTO advertisers (company_name, contact_name, phone, is_sample, created_at) VALUES ('브랜드','담당','010-0000-0000',0,'2026-11-01T00:00:00.000Z')`)
  }
  async function manual(env: TestEnv, adv: number, row: Record<string, unknown>) {
    const res = await env.call('POST', '/api/admin/metrics', { advertiser_id: adv, level: 'campaign', ...row })
    expect(res.status).toBe(201)
  }
  const card = (s: ReturnType<typeof metricSummary>, key: string) => s.cards.find((c) => c.key === key)?.value

  it('2행: 지출 각 100,000원, ROAS 1과 5인 2일치는 ROAS 3이고, 단가는 Σ지출 ÷ Σ(클릭·결과)다', async () => {
    const env = createTestEnv()
    const adv = advertiser(env)
    await manual(env, adv, { campaign_ref: '겨울 캠페인', date: '2026-11-01', spend: 100000, roas: 1, cpc: 500, cost_per_result: 10000, purchases: 3 })
    await manual(env, adv, { campaign_ref: '겨울 캠페인', date: '2026-11-02', spend: 100000, roas: 5, cpc: 1000, cost_per_result: 20000, purchases: 4 })
    const s = metricSummary(env.ctx, adv)
    expect(card(s, 'spend')).toBe(200000)
    expect(card(s, 'roas')).toBe(3)
    expect(card(s, 'cpc')).toBe(667) // 200,000 ÷ (200 + 100)
    expect(card(s, 'cost_per_result')).toBe(13333) // 200,000 ÷ (10 + 5)
    expect(card(s, 'purchases')).toBe(7)
    expect(s.period).toEqual({ from: '2026-11-01', to: '2026-11-02' })
    expect(s.sources).toEqual(['manual'])
    // 기간을 주면 겹치는 행만
    const day2 = metricSummary(env.ctx, adv, '2026-11-02', '2026-11-02')
    expect(card(day2, 'roas')).toBe(5)
    expect(day2.period).toEqual({ from: '2026-11-02', to: '2026-11-02' })
  })

  it('같은 날 단위가 섞인 행: 캠페인마다 가장 위 단위 하나만 세어 같은 지출을 두 번 더하지 않는다', async () => {
    const env = createTestEnv()
    const adv = advertiser(env)
    await manual(env, adv, { campaign_ref: 'A', level: 'campaign', date: '2026-11-01', spend: 100000, roas: 2 })
    await manual(env, adv, { campaign_ref: 'A', level: 'adset', date: '2026-11-01', spend: 60000, roas: 9 })
    await manual(env, adv, { campaign_ref: 'A', level: 'ad', date: '2026-11-01', spend: 40000, roas: 9 })
    await manual(env, adv, { campaign_ref: 'B', level: 'adset', date: '2026-11-01', spend: 30000, roas: 4 })
    await manual(env, adv, { campaign_ref: 'B', level: 'adset', date: '2026-11-01', spend: 20000, roas: 4 })
    await manual(env, adv, { campaign_ref: 'B', level: 'ad', date: '2026-11-01', spend: 50000, roas: 9 })
    const s = metricSummary(env.ctx, adv)
    expect(card(s, 'spend')).toBe(150000)
    expect(card(s, 'roas')).toBe(2.67) // (100,000×2 + 50,000×4) ÷ 150,000
  })

  it('단위는 (캠페인 이름, 날짜)마다 고른다: 하루치 캠페인 단위 직접 입력이 다른 날 광고 단위 CSV 행을 빼지 않는다', async () => {
    const env = createTestEnv()
    const box = await selected(env)
    const adv = box.advertiserId
    // 11/1: 캠페인 단위 직접 입력(100,000원, ROAS 2) + 같은 날 광고 단위 CSV 2행(40,000원 + 20,000원) → 캠페인 단위만 남음
    await manual(env, adv, { campaign_ref: 'A', level: 'campaign', date: '2026-11-01', spend: 100000, roas: 2 })
    const upload = env.ctx.db.insert(
      `INSERT INTO performance_uploads (campaign_id, filename, encoding, row_count, uploaded_at, uploaded_by) VALUES (?, 'meta.csv', 'utf-8', 4, ?, '운영자')`,
      [box.campaignId, env.ctx.now().toISOString()],
    )
    const rows = [
      { ad: '광고 1', date: '2026-11-01', spend: 40000, revenue: 400000 },
      { ad: '광고 2', date: '2026-11-01', spend: 20000, revenue: 200000 },
      // 11/2·11/3: 그날 캠페인 단위 행이 없으므로 광고 단위 CSV 행을 셈(70,000 + 30,000원, 매출 300,000원 → ROAS 3)
      { ad: '광고 1', date: '2026-11-02', spend: 70000, revenue: 210000 },
      { ad: '광고 1', date: '2026-11-03', spend: 30000, revenue: 90000 },
    ]
    rows.forEach((r, i) =>
      env.ctx.db.run(`INSERT INTO performance_rows (upload_id, row_index, campaign_name, data) VALUES (?, ?, 'A', ?)`, [
        upload,
        i + 2,
        JSON.stringify({ campaign: 'A', adset: '세트 1', ad: r.ad, spend: r.spend, revenue: r.revenue, date_start: r.date, date_end: r.date }),
      ]),
    )
    const s = metricSummary(env.ctx, adv)
    expect(card(s, 'spend')).toBe(200000) // 100,000(11/1 캠페인) + 70,000 + 30,000(11/2·11/3 광고)
    expect(card(s, 'roas')).toBe(2.5) // (100,000×2 + 100,000×3) ÷ 200,000
    expect(s.period).toEqual({ from: '2026-11-01', to: '2026-11-03' })
    expect(s.sources).toEqual(['csv', 'manual'])
    // 기간을 좁혀도 같은 규칙: 11/1만이면 캠페인 단위만, 11/2만이면 광고 단위만
    expect(card(metricSummary(env.ctx, adv, '2026-11-01', '2026-11-01'), 'spend')).toBe(100000)
    expect(card(metricSummary(env.ctx, adv, '2026-11-02', '2026-11-02'), 'spend')).toBe(70000)
  })

  it('성과 화면 CSV(캠페인 연결)와 직접 입력을 함께 모으고, ROAS는 배수 하나로 맞춘다', async () => {
    const env = createTestEnv()
    const box = await selected(env)
    const adv = box.advertiserId
    await manual(env, adv, { campaign_ref: '직접 입력 캠페인', date: '2026-11-01', spend: 100000, roas: 2.35 })
    const now = env.ctx.now().toISOString()
    const upload = env.ctx.db.insert(
      `INSERT INTO performance_uploads (campaign_id, filename, encoding, row_count, uploaded_at, uploaded_by) VALUES (?, 'meta.csv', 'utf-8', 1, ?, '운영자')`,
      [box.campaignId, now],
    )
    env.ctx.db.run(`INSERT INTO performance_rows (upload_id, row_index, campaign_name, data) VALUES (?, 2, 'Meta 캠페인', ?)`, [
      upload,
      JSON.stringify({ campaign: 'Meta 캠페인', spend: 300000, revenue: 1008000, clicks: 200, purchases: 6, date_start: '2026-11-03', date_end: '2026-11-03' }),
    ])
    const s = metricSummary(env.ctx, adv)
    expect(s.sources).toEqual(['csv', 'manual'])
    expect(card(s, 'spend')).toBe(400000)
    expect(card(s, 'roas')).toBe(3.11) // (100,000×2.35 + 300,000×3.36) ÷ 400,000 — 336(%)이 아니라 3.36(배)로 섞음
    expect(card(s, 'cpc')).toBe(1500) // 클릭이 있는 CSV 행만: 300,000 ÷ 200
    expect(card(s, 'cost_per_result')).toBeNull()
    expect(card(s, 'purchases')).toBe(6)
    expect(s.period).toEqual({ from: '2026-11-01', to: '2026-11-03' })

    // 광고주 화면 응답도 같은 값
    const { cookie } = await clientCookie(env, adv)
    const res = await env.call('GET', '/api/client/metrics', undefined, { cookie })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ has_data: true, message: null, sources: ['csv', 'manual'], period: { from: '2026-11-01', to: '2026-11-03' } })
  })

  it('숫자가 없으면 has_data=false, period=null과 화면 문장을 돌려준다', () => {
    const env = createTestEnv()
    const s = metricSummary(env.ctx, advertiser(env))
    expect(s).toMatchObject({ has_data: false, period: null, sources: [], cards: [] })
    expect(s.message).toBe('아직 들어온 성과 숫자가 없어요. 운영자가 성과 화면에 파일을 올리거나 직접 입력하면 여기에 보여요.')
  })

  it('지표 CSV의 단위 칸은 화면 이름(캠페인·광고 세트·광고)도 받고, 모르는 값은 한국어로 알려 준다', async () => {
    const env = createTestEnv()
    const adv = advertiser(env)
    const csv = ['날짜,이름,단위,지출,ROAS', '2026-11-01,A,캠페인,100000,2', '2026-11-01,A,광고 세트,60000,9', '2026-11-01,B,,50000,4', '2026-11-01,C,그룹,1000,1'].join('\n')
    const res = await env.call('POST', '/api/admin/metrics/csv', { csv, advertiser_id: adv })
    expect(res.status).toBe(200)
    expect(res.body.inserted).toBe(3)
    expect(res.body.errors).toEqual([{ row: 5, message: '날짜(YYYY-MM-DD), 이름, 단위(캠페인·광고 세트·광고), 지출이 필요해요.' }])
    const levels = env.ctx.db.all<{ level: string }>('SELECT level FROM metric_snapshots ORDER BY id').map((r) => r.level)
    expect(levels).toEqual(['campaign', 'adset', 'campaign'])
    expect(card(metricSummary(env.ctx, adv), 'spend')).toBe(150000)
  })
})

describe('공개 모집(is_open)', () => {
  it('캠페인 응답에 is_open이 있고, PATCH listing으로 켜면 상세·목록·공개 모집 목록이 함께 바뀐다', async () => {
    const env = createTestEnv()
    const box = await selected(env)
    const detail = async () => (await env.call('GET', `/api/admin/campaigns/${box.campaignId}`)).body.campaign
    expect((await detail()).is_open).toBe(false)
    expect((await env.call('GET', '/api/public/campaigns')).body.items).toEqual([])
    expect((await env.call('PATCH', `/api/admin/campaigns/${box.campaignId}/listing`, { is_open: true })).status).toBe(200)
    expect((await detail()).is_open).toBe(true)
    const list = (await env.call('GET', '/api/admin/campaigns')).body.items as Array<{ id: number; is_open: boolean }>
    expect(list.find((c) => c.id === box.campaignId)?.is_open).toBe(true)
    expect((await env.call('GET', '/api/public/campaigns')).body.items.map((c: { id: number }) => c.id)).toEqual([box.campaignId])
    expect((await env.call('PATCH', `/api/admin/campaigns/${box.campaignId}/listing`, { is_open: false })).status).toBe(200)
    expect((await detail()).is_open).toBe(false)
  })

  it('모집 마감일은 서울 날짜로 끝난다: 마감 다음 날 새벽(UTC로는 아직 마감일)에는 목록에서 빠진다', async () => {
    const env = createTestEnv()
    const box = await selected(env)
    env.ctx.db.run("UPDATE campaigns SET recruit_deadline = '2026-12-18', status = 'recruiting' WHERE id = ?", [box.campaignId])
    expect((await env.call('PATCH', `/api/admin/campaigns/${box.campaignId}/listing`, { is_open: true })).status).toBe(200)
    const listed = async () => (await env.call('GET', '/api/public/campaigns')).body.items.map((c: { id: number }) => c.id)
    env.clock.set('2026-12-18T14:59:00.000Z') // 서울 12월 18일 23:59
    expect(await listed()).toEqual([box.campaignId])
    env.clock.set('2026-12-18T15:30:00.000Z') // 서울 12월 19일 00:30, UTC 로는 아직 18일
    expect(await listed()).toEqual([])
  })
})

describe('시트 반영 미리보기(dry_run)', () => {
  it('dry_run=true는 같은 모양의 결과만 돌려주고 아무것도 저장하지 않는다', async () => {
    const env = createTestEnv()
    const csv = [
      '검색어,인플루언서,인스타그램 링크,연락처,팔로워,브랜드,메타광고링크,랜딩링크,유형,수집일',
      '세럼,@alpha,https://instagram.com/alpha,alpha@example.com,1000,브랜드A,https://facebook.com/ads/library/?id=9,https://brand.example,협업,2026-10-05',
      '세럼,@bad,not-a-url,bad@example.com,1,브랜드B,person@example.com,,,2026-10-05',
    ].join('\n')
    const activityBefore = env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log')!.n
    const preview = await env.call('POST', '/api/admin/sheet-import', { csv, country: 'KR', dry_run: true })
    expect(preview.status).toBe(200)
    expect(preview.body).toMatchObject({ inserted: 1, dry_run: true })
    expect(preview.body.errors.length).toBeGreaterThan(0)
    expect((await env.call('GET', '/api/admin/ad-influencers?country=KR')).body.items).toHaveLength(0)
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log')!.n).toBe(activityBefore)

    const real = await env.call('POST', '/api/admin/sheet-import', { csv, country: 'KR' })
    expect(real.body).toMatchObject({ inserted: 1, dry_run: false })
    expect(Object.keys(real.body).sort()).toEqual(Object.keys(preview.body).sort())
    expect((await env.call('GET', '/api/admin/ad-influencers?country=KR')).body.items).toHaveLength(1)
  })
})

describe('광고주 정보 수정(PATCH /api/client/me) 칸별 한국어 안내', () => {
  it('최대 길이를 넘기면 어느 칸인지와 몇 자까지인지 해요체로 알려 준다', async () => {
    const env = createTestEnv()
    const { cookie } = await clientCookie(env)
    const phone = await env.call('PATCH', '/api/client/me', { phone: '010-1234-5678 (내선 1234)' }, { cookie })
    expect(phone.status).toBe(422)
    expect(phone.body.error.message).toBe('연락처는 20자까지 넣을 수 있어요.')
    expect(phone.body.error.fields).toEqual({ phone: '연락처는 20자까지 넣을 수 있어요.' })
    const many = await env.call('PATCH', '/api/client/me', { company_name: 'a'.repeat(101), business_number: '1'.repeat(21), contact_name: 'a'.repeat(51), tax_email: `${'a'.repeat(195)}@ex.com` }, { cookie })
    expect(many.status).toBe(422)
    expect(many.body.error.fields).toEqual({
      company_name: '회사·브랜드명은 100자까지 넣을 수 있어요.',
      business_number: '사업자등록번호는 20자까지 넣을 수 있어요.',
      contact_name: '담당자 이름은 50자까지 넣을 수 있어요.',
      tax_email: '세금계산서 받을 메일은 200자까지 넣을 수 있어요.',
    })
    const typed = await env.call('PATCH', '/api/client/me', { contact_name: 3 }, { cookie })
    expect(typed.body.error.fields.contact_name).toBe('담당자 이름을 글자로 입력해 주세요.')
    for (const m of Object.values(many.body.error.fields as Record<string, string>)) expect(m).not.toMatch(/string|문자 이하|큽니다/)
    expect((await env.call('PATCH', '/api/client/me', { phone: '010-1234-5678', tax_email: '' }, { cookie })).status).toBe(200)
  })
})

describe('광고주·인플루언서 로그인 실패 한도(이메일별, DB 기준)', () => {
  it('여러 주소에서 나눠 시도해도 한 이메일이 10분에 10번 실패하면 429, 다른 이메일은 그대로, 10분 뒤 풀린다', async () => {
    const env = createTestEnv({ trustProxy: true })
    await clientCookie(env, undefined, 'victim@example.com', 'right-pass-1')
    for (let i = 0; i < 10; i++) {
      const res = await env.call('POST', '/api/client/login', { email: 'victim@example.com', password: `wrong-${i}` }, { 'x-forwarded-for': `203.0.113.${i + 1}` })
      expect(res.status, `try ${i + 1}`).toBe(401)
    }
    const locked = await env.call('POST', '/api/client/login', { email: 'Victim@Example.com', password: 'right-pass-1' }, { 'x-forwarded-for': '198.51.100.7' })
    expect(locked.status).toBe(429)
    expect(locked.body.error.code).toBe('LOGIN_LOCKED')
    expect(locked.body.error.message).toBe('로그인 실패가 너무 많아 잠시 막았어요. 약 10분 뒤 다시 시도해 주세요.')
    expect(locked.body.error.details.retry_after_seconds).toBe(600)
    // 막힌 동안의 시도는 실패로 세지 않는다
    expect(env.ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM activity_log WHERE action = 'auth.failed'`)!.n).toBe(10)

    // 다른 이메일·다른 역할은 막히지 않는다
    const other = await env.call('POST', '/api/client/login', { email: 'someone@example.com', password: 'x-pass-123' }, { 'x-forwarded-for': '198.51.100.8' })
    expect(other.status).toBe(401)
    const inf = await env.call('POST', '/api/influencer/login', { email: 'victim@example.com', password: 'x-pass-123' }, { 'x-forwarded-for': '198.51.100.9' })
    expect(inf.status).toBe(401)

    env.clock.advance(10 * 60 * 1000 + 1000)
    const ok = await env.call('POST', '/api/client/login', { email: 'victim@example.com', password: 'right-pass-1' }, { 'x-forwarded-for': '198.51.100.10' })
    expect(ok.status).toBe(200)
  })
})

describe('설정 필요(public-url)', () => {
  it('Vercel에서 PUBLIC_BASE_URL을 넣지 않았으면 운영자용 안내를 띄우고, 공개 화면용 문장은 없다', async () => {
    const env = createTestEnv({ vercel: true, publicBaseUrlSet: false, publicBaseUrl: 'https://simfle-abc123.vercel.app' })
    const item = setupNeeded(env.ctx).find((i) => i.id === 'public-url')
    expect(item).toEqual({
      id: 'public-url',
      label: '설정 필요',
      detail:
        'PUBLIC_BASE_URL이 없어 메일 링크가 배포 주소(*.vercel.app)로 나가요. 받는 사람에게 Vercel 로그인 화면이 열릴 수 있으니 운영 주소(예: https://simfle.ai)를 넣어 주세요.',
      public_detail: null,
    })
    const meta = await env.call('GET', '/api/meta')
    expect(meta.body.setup_needed.map((i: { id: string }) => i.id)).toContain('public-url')
    // 직접 넣었으면 뜨지 않는다
    expect(setupNeeded(createTestEnv({ vercel: true, publicBaseUrlSet: true, publicBaseUrl: 'https://simfle.ai' }).ctx).find((i) => i.id === 'public-url')).toBeUndefined()
    // Vercel이 아니면 뜨지 않는다
    expect(setupNeeded(createTestEnv({ publicBaseUrlSet: false }).ctx).find((i) => i.id === 'public-url')).toBeUndefined()
  })
})

describe('샘플 데이터 — 게시물 주소와 선정 안내 초안', () => {
  it('샘플 게시물 주소는 모두 checkPostUrl을 통과하고, 선정 다음 단계로 간 참여에는 선정 안내 초안이 남지 않는다', async () => {
    const { seedAll } = await import('../../server/seed')
    const env = createTestEnv()
    await seedAll(env.ctx)
    const urls = [
      ...env.ctx.db.all<{ url: string }>('SELECT url FROM post_submissions').map((r) => r.url),
      ...env.ctx.db.all<{ url: string }>('SELECT content_url AS url FROM participations WHERE content_url IS NOT NULL').map((r) => r.url),
    ]
    expect(urls.length).toBeGreaterThan(0)
    for (const url of urls) expect(checkPostUrl(url).ok, url).toBe(true)

    const stale = env.ctx.db.all<{ stage: string; handle: string }>(
      `SELECT p.stage, i.handle FROM email_drafts d
         JOIN participations p ON p.campaign_id = d.campaign_id AND p.influencer_id = d.influencer_id
         JOIN influencers i ON i.id = p.influencer_id
        WHERE d.status = 'draft' AND d.subject LIKE '%선정되셨습니다%' AND p.stage NOT IN ('applied', 'approved')`,
    )
    expect(stale).toEqual([])
    // 검사할 대상이 실제로 있다(선정 다음 단계 참여, 선정 단계의 초안)
    expect(env.ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM participations WHERE stage NOT IN ('applied', 'approved')`)!.n).toBeGreaterThan(0)
    expect(env.ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM email_drafts WHERE status = 'draft' AND subject LIKE '%선정되셨습니다%'`)!.n).toBeGreaterThan(0)
  })
})
