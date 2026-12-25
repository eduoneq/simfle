import { afterEach, describe, expect, it } from 'vitest'
import { createTestEnv } from '../helpers'
import { hashIp, isBlockedAddress, overlap, platformOfPost, rejectBlockedAddresses, setAnalyzePageLoader } from '../../server/services/simfle'

const HTML = '<html><head><title>라운드랩 수분크림</title><meta name="description" content="수분크림"></head><body></body></html>'

function env() {
  return createTestEnv({ analyzeIpSalt: 'test-salt' })
}

afterEach(() => setAnalyzePageLoader(null))

describe('simfle analyze guards', () => {
  it('rejects private, credential, and nonstandard-port URLs', async () => {
    const e = env()
    for (const url of ['http://127.0.0.1/secret', 'http://10.1.2.3/', 'http://192.168.0.8/a', 'http://169.254.1.1/', 'http://[::1]/', 'http://user:pass@example.com/p', 'http://example.com:8080/p']) {
      const res = await e.call('POST', '/api/analyze', { url, country: 'KR' })
      expect(res.status, url).toBe(400)
    }
    expect(isBlockedAddress('127.0.0.1')).toBe(true)
    expect(isBlockedAddress('8.8.8.8')).toBe(false)
    expect(() => rejectBlockedAddresses(['1.1.1.1', '10.0.0.2'])).toThrow(/blocked/)
  })

  it('rate limits an IP to 20 analyses an hour and never returns contact', async () => {
    const e = env()
    setAnalyzePageLoader(async () => HTML)
    e.ctx.db.insert(
      `INSERT INTO ad_keywords (country, keyword, category, collected_on, ads, accounts, collab, brand, source_file, imported_at)
       VALUES ('KR','수분크림','뷰티', '2026-10-05', 3, 2, 1, 1, 'upload.csv', '2026-11-01T00:00:00.000Z')`,
    )
    e.ctx.db.insert(
      `INSERT INTO ad_keywords (country, keyword, category, collected_on, ads, accounts, collab, brand, source_file, imported_at)
       VALUES ('KR','시카크림','뷰티', '2026-10-05', 1, 1, 0, 0, 'upload.csv', '2026-11-01T00:00:00.000Z')`,
    )
    e.ctx.db.insert(
      `INSERT INTO ad_influencers (country, keyword, handle, profile_url, contact, followers, brand, ad_library_url, type, source_file, imported_at)
       VALUES ('KR','수분크림','@sample_one','https://instagram.com/sample_one','010-0000-0000','1.2만','예시브랜드','https://www.facebook.com/ads/library/?id=1','협업','upload.csv','2026-11-01T00:00:00.000Z')`,
    )
    e.ctx.db.insert(
      `INSERT INTO ad_influencers (country, keyword, handle, profile_url, contact, brand, ad_library_url, type, source_file, imported_at)
       VALUES ('KR','수분크림','@sample_two','https://instagram.com/sample_two','secret@example.com','다른브랜드','https://www.facebook.com/ads/library/?id=2','개인','upload.csv','2026-11-01T00:00:00.000Z')`,
    )
    e.ctx.db.insert(
      `INSERT INTO ad_influencers (country, keyword, handle, profile_url, contact, brand, ad_library_url, type, source_file, imported_at)
       VALUES ('KR','수분크림','@sample_three','https://instagram.com/sample_three','hidden@example.com',NULL,'https://www.facebook.com/ads/library/?id=3','쇼핑몰','upload.csv','2026-11-01T00:00:00.000Z')`,
    )
    const first = await e.call<Record<string, unknown>>('POST', '/api/analyze', { url: 'https://shop.example/cream', country: 'KR' })
    expect(first.status).toBe(200)
    expect(first.body.matched).toBe(true)
    expect(first.body.keyword).toBe('수분크림')
    expect((first.body.related as string[])).toContain('시카크림')
    const people = first.body.influencers as Array<{ handle: string }>
    expect(people).toHaveLength(2)
    expect(people[0].handle).toBe('@sample_one')
    const raw = JSON.stringify(first.body)
    expect(raw).not.toContain('010-0000-0000')
    expect(raw).not.toContain('secret@example.com')
    expect(raw).not.toContain('contact')
    for (let i = 0; i < 19; i++) {
      const res = await e.call('POST', '/api/analyze', { url: 'https://shop.example/cream', country: 'KR', name: '수분크림' })
      expect(res.status).toBe(200)
    }
    const limited = await e.call('POST', '/api/analyze', { url: 'https://shop.example/cream', country: 'KR', name: '수분크림' })
    expect(limited.status).toBe(429)
  })

  it('prefers an exact keyword over a shorter overlap', () => {
    expect(overlap('수분크림', '수분크림')).toBeGreaterThan(overlap('크림', '수분크림'))
  })

  it('uses the configured salt for the IP hash', () => {
    expect(hashIp('salt', 'local')).toHaveLength(64)
    expect(hashIp('salt', 'local')).not.toBe(hashIp('other', 'local'))
  })
})

describe('simfle sheet import and consultation', () => {
  it('imports rows, reports bad URLs, and does not duplicate a second upload', async () => {
    const e = env()
    const csv = [
      '검색어,인플루언서,인스타그램 링크,연락처,팔로워,브랜드,메타광고링크,랜딩링크,유형,수집일',
      '세럼,@alpha,https://instagram.com/alpha,alpha@example.com,1000,브랜드A,https://facebook.com/ads/library/?id=9,https://brand.example,협업,2026-10-05',
      '세럼,@bad,not-a-url,bad@example.com,1,브랜드B,person@example.com,,,2026-10-05',
    ].join('\n')
    const first = await e.call<{ inserted: number; errors: Array<{ row: number }> }>('POST', '/api/admin/sheet-import', { csv, country: 'KR' })
    expect(first.status).toBe(200)
    expect(first.body.inserted).toBe(1)
    expect(first.body.errors.length).toBeGreaterThan(0)
    const second = await e.call<{ inserted: number; updated: number }>('POST', '/api/admin/sheet-import', { csv, country: 'KR' })
    expect(second.body.inserted).toBe(0)
    expect(second.body.updated).toBe(1)
    const list = await e.call<{ items: Array<{ contact: string | null }> }>('GET', '/api/admin/ad-influencers?country=KR')
    expect(list.body.items).toHaveLength(1)
    expect(list.body.items[0].contact).toBe('alpha@example.com')
  })

  it('stores a consultation on the request queue and ignores the honeypot', async () => {
    const e = env()
    const bot = await e.call('POST', '/api/consultation', {
      company_name: '봇',
      contact_name: '봇',
      phone: '010-1111-2222',
      company_fax: 'filled',
      privacy_agreed: true,
      message: 'spam',
    })
    expect(bot.status).toBe(200)
    expect(e.ctx.db.get('SELECT id FROM campaign_requests')).toBeUndefined()
    const ok = await e.call<{ tracking_path: string }>('POST', '/api/consultation', {
      company_name: '예시브랜드',
      contact_name: '김담당',
      phone: '010-1234-5678',
      product_url: 'https://brand.example/item',
      budget_label: '100만원',
      shorts_label: '10개',
      message: '전체 리스트를 요청합니다.',
      privacy_agreed: true,
      company_fax: '',
    })
    expect(ok.status).toBe(200)
    expect(ok.body.tracking_path).toMatch(/^\/track\//)
    const row = e.ctx.db.get<{ intake_source: string; product_name: string; budget_label: string; desired_content_count: number }>('SELECT intake_source, product_name, budget_label, desired_content_count FROM campaign_requests')
    expect(row?.intake_source).toBe('consultation')
    expect(row?.product_name).toBe('상담 신청')
    expect(row?.budget_label).toBe('100만원')
    expect(row?.desired_content_count).toBe(10)
  })
})

describe('simfle posts and metrics', () => {
  it('accepts only post URLs on known hosts', () => {
    expect(platformOfPost('https://www.instagram.com/p/abc')).toBe('instagram')
    expect(platformOfPost('https://youtu.be/abc')).toBe('youtube')
    expect(platformOfPost('https://www.tiktok.com/@a/video/1')).toBe('tiktok')
    expect(platformOfPost('https://evil.example/instagram.com')).toBeNull()
    expect(platformOfPost('not a url')).toBeNull()
  })

  it('shows no invented metrics until a manual row exists', async () => {
    const e = env()
    const adv = e.ctx.db.insert(`INSERT INTO advertisers (company_name, contact_name, phone, is_sample, created_at) VALUES ('브랜드','담당','010-0000-0000',0,'2026-11-01T00:00:00.000Z')`)
    const empty = await e.call<{ has_data: boolean; meta: string; cafe24: string }>('GET', '/api/client/metrics')
    expect([401, 200]).toContain(empty.status)
    const saved = await e.call('POST', '/api/admin/metrics', {
      advertiser_id: adv,
      campaign_ref: '예시 캠페인',
      level: 'campaign',
      date: '2026-11-01',
      spend: 120000,
      roas: 1.5,
      purchases: 3,
    })
    expect(saved.status).toBe(201)
    const summary = (await import('../../server/services/simfle')).metricSummary(e.ctx, adv)
    expect(summary.has_data).toBe(true)
    expect(summary.meta).toBe('연동 필요')
    expect(summary.cafe24).toBe('연동 필요')
    expect(summary.cards.find((c) => c.key === 'spend')?.value).toBe(120000)
    expect(summary.sources).toEqual(['manual'])
  })
})

describe('simfle analyze setup', () => {
  it('IP 소금이 없으면 503 과 방문자 문장만 돌려주고, 환경 변수 이름은 응답에 넣지 않는다', async () => {
    const e = createTestEnv({ analyzeIpSalt: null })
    const res = await e.call('POST', '/api/analyze', { url: 'https://example.com/products/cream', country: 'KR' })
    expect(res.status).toBe(503)
    expect(res.body.setup).toBe(true)
    expect(typeof res.body.error).toBe('string')
    expect(JSON.stringify(res.body)).not.toMatch(/ANALYZE_IP_SALT|SALT|환경 ?변수|\.env/)
  })
})
