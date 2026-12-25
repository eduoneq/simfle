/**
 * 전 화면 모바일 스모크 (390×844 터치) — 모든 화면과 주요 상태(서랍·탭·상세)가
 *  1) 가로로 넘치지 않고(페이지 전체 가로 스크롤 없음)  2) 제목(h1)이 보이며  3) 콘솔 오류·페이지 오류가 없는지.
 *
 * 다른 spec 이 먼저 돌아도 통과하도록, 상세 주소에 쓸 데이터(요청·캠페인·메일)는 여기서 API 로 만들고
 * 나머지 id(인플루언서·자동화 작업·성과 CSV)는 목록 API 에서 고릅니다. 전역 건수에는 기대지 않습니다.
 */
import { expect, test, type APIRequestContext } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 } })

const uniq = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
const forwardedFor = () => ({ 'x-forwarded-for': `10.77.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}` })

interface Fixture {
  trackPath: string
  requestId: number
  campaignId: number
  draftId: number
  influencerId: number | null
  jobId: number | null
  uploadId: number | null
}

async function prepare(request: APIRequestContext): Promise<Fixture> {
  const company = uniq('모바일QA')
  const res = await request.post('/api/public/requests', {
    data: {
      company_name: company,
      contact_name: '한모바',
      phone: '010-5678-9012',
      email: 'qa-mobile@example.com',
      product_name: `${company} 선크림 (아주 긴 제품 이름으로 줄바꿈 확인 — Very long product name for wrapping)`,
      product_url: 'https://example.com/products/qa-mobile',
      price: 23000,
      monthly_budget: 2_500_000,
      min_influencers: 6,
      category: '뷰티',
      privacy_agreed: true,
    },
    headers: forwardedFor(),
  })
  expect(res.status(), await res.text()).toBe(201)
  const created = (await res.json()) as { code: string; tracking_path: string }
  const requestId = Number(created.code.replace(/\D/g, ''))
  const approved = await request.post(`/api/admin/requests/${requestId}/approve`, { data: {} })
  expect(approved.status(), await approved.text()).toBe(200)
  const { campaign_id: campaignId, email_draft_id } = (await approved.json()) as { campaign_id: number; email_draft_id: number | null }
  let draftId = email_draft_id
  if (!draftId) {
    const d = await request.post('/api/admin/emails', { data: { to_email: 'qa-mobile-draft@example.com', subject: uniq('모바일 확인 '), body: '본문입니다.' } })
    expect(d.status(), await d.text()).toBe(201)
    draftId = ((await d.json()) as { id: number }).id
  }
  const infl = (await (await request.get('/api/admin/influencers?page_size=1')).json()) as { items?: Array<{ id: number }> }
  const jobs = (await (await request.get(`/api/admin/automation/jobs?status=all&campaign_id=${campaignId}`)).json()) as { items?: Array<{ id: number }> }
  const uploads = (await (await request.get('/api/admin/performance/uploads')).json()) as { items?: Array<{ id: number }> }
  return {
    trackPath: created.tracking_path,
    requestId,
    campaignId,
    draftId,
    influencerId: infl.items?.[0]?.id ?? null,
    jobId: jobs.items?.[0]?.id ?? null,
    uploadId: uploads.items?.[0]?.id ?? null,
  }
}

function pages(f: Fixture): string[] {
  return [
    '/',
    '/apply',
    f.trackPath,
    '/admin',
    '/admin/requests',
    `/admin/requests/${f.requestId}`,
    '/admin/requests?status=all',
    '/admin/influencers',
    ...(f.influencerId ? [`/admin/influencers?profile=${f.influencerId}`] : []),
    '/admin/campaigns',
    '/admin/campaigns?view=table',
    `/admin/campaigns/${f.campaignId}`,
    ...['info', 'automation', 'emails', 'performance', 'activity'].map((t) => `/admin/campaigns/${f.campaignId}?tab=${t}`),
    '/admin/automation',
    '/admin/automation?status=all',
    ...(f.jobId ? [`/admin/automation?job=${f.jobId}`] : []),
    '/admin/emails',
    `/admin/emails/${f.draftId}`,
    '/admin/performance',
    ...(f.uploadId ? [`/admin/performance/${f.uploadId}`] : []),
    '/admin/backup',
    '/admin/advertisers',
    '/admin/settings',
    '/admin/import',
    '/admin/no-such-screen',
    '/no-such-page',
  ]
}

test('모든 화면이 390px 에서 가로로 넘치지 않고, 제목이 보이며, 콘솔 오류가 없다', async ({ page, request }) => {
  test.setTimeout(120_000)
  const f = await prepare(request)
  const problems: string[] = []
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(`[pageerror] ${String(e)}`))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })

  for (const path of pages(f)) {
    errors.length = 0
    await page.goto(path)
    const h1 = page.locator('h1').first()
    await expect(h1, `${path}: h1`).toBeVisible()
    await page.waitForLoadState('networkidle')
    // 늦게 그려지는 목록·차트까지 기다린 뒤 잽니다.
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: `${path}: 가로 넘침(px)` })
      .toBeLessThanOrEqual(1)
    const box = await h1.boundingBox()
    if (!box || box.x < 0 || box.x + box.width > 391) problems.push(`${path}: h1 이 화면 밖 (${JSON.stringify(box)})`)
    if (errors.length) problems.push(`${path}: 콘솔 오류 ${errors.join(' | ')}`)
  }
  expect(problems, problems.join('\n')).toEqual([])
})
