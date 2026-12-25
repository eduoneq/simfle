/**
 * 공용 화면 부품 — 휴대폰(390×844 터치) e2e
 *  - 알림(토스트)은 위쪽 가운데 — 서랍 아래쪽 버튼을 가리지 않는다.
 *  - 캠페인 상세 탭(5개)은 한 줄로 옆으로 넘기고(고른 탭은 늘 화면 안), '참여 현황'에는 참여자 수가 붙는다.
 *  - 좁은 화면의 메뉴는 공용 서랍: Esc 로 닫히고, 포커스가 서랍 안에 갇히며, 닫으면 '메뉴 열기'로 돌아온다.
 *  - 터치 화면의 누르는 영역: 상단 메뉴 버튼·로고, 탭, 작은 버튼(xs·sm)이 40px 이상.
 */
import { expect, test, type APIRequestContext } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 } })

const uniq = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
const forwardedFor = () => ({ 'x-forwarded-for': `10.62.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}` })

async function approvedCampaign(request: APIRequestContext, company: string): Promise<number> {
  const res = await request.post('/api/public/requests', {
    headers: forwardedFor(),
    data: {
      company_name: company,
      contact_name: '이터치',
      phone: '010-6200-0000',
      email: 'qa-touch-ui@example.com',
      product_name: `${company} 선크림`,
      product_url: 'https://example.com/products/qa-touch-ui',
      price: 18000,
      monthly_budget: 1_000_000,
      min_influencers: 4,
      category: '뷰티',
      privacy_agreed: true,
    },
  })
  expect(res.status(), await res.text()).toBe(201)
  const id = Number(((await res.json()) as { code: string }).code.replace(/\D/g, ''))
  const ap = await request.post(`/api/admin/requests/${id}/approve`, { data: {} })
  expect(ap.status(), await ap.text()).toBe(200)
  return ((await ap.json()) as { campaign_id: number }).campaign_id
}

test('알림은 위쪽 가운데에 떠서 서랍 아래쪽 버튼을 가리지 않는다', async ({ page, request }) => {
  const campaignId = await approvedCampaign(request, uniq('모바일알림'))
  const jobs = (await (await request.get(`/api/admin/automation/jobs?campaign_id=${campaignId}`)).json()) as { items: Array<{ id: number; type: string; status: string }> }
  const form = jobs.items.find((j) => j.type === 'form')!
  expect(form.status).toBe('failed')

  await page.goto(`/admin/automation?job=${form.id}`)
  const drawer = page.getByRole('dialog')
  const run = drawer.getByRole('button', { name: /작업 재실행$/ }).last()
  await run.tap()
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: /다시 실패했/ })
  await expect(toast).toBeVisible()
  await expect.poll(async () => (await toast.boundingBox())?.y ?? 9999).toBeLessThan(80)
  const t = (await toast.boundingBox())!
  for (const target of [run, drawer.getByRole('link', { name: '캠페인 열기' })]) {
    const b = (await target.boundingBox())!
    expect(t.y + t.height <= b.y || b.y + b.height <= t.y, '알림이 서랍 아래쪽 버튼을 가림').toBe(true)
  }
})

test('캠페인 상세 탭은 한 줄로 옆으로 넘겨 모든 탭에 닿고, 고른 탭은 늘 화면 안에 보이며, 참여 현황 탭에 참여자 수가 붙는다', async ({ page, request }) => {
  const campaignId = await approvedCampaign(request, uniq('모바일탭'))
  await page.goto(`/admin/campaigns/${campaignId}`)
  const tablist = page.getByRole('tablist', { name: '캠페인 상세' })
  await expect(tablist).toBeVisible()
  // 방금 연 캠페인이라 참여자 0명
  await expect(tablist.getByRole('tab', { name: /^참여 현황\s*0$/ })).toBeVisible()
  await expect(tablist.getByRole('tab')).toHaveCount(5)
  // 한 줄 — 모든 탭의 세로 위치가 같고, 탭 줄 밖으로 페이지가 옆으로 밀리지 않는다(넘김은 탭 줄 안에서만)
  const tops = await tablist.getByRole('tab').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)))
  expect(new Set(tops).size, JSON.stringify(tops)).toBe(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  // 탭 줄을 넘기면 모든 탭이 화면 안에 들어오고, 누르는 높이는 40px 이상
  for (const name of [/^참여 현황/, /^배송·게시물·성과/, /^메일·자동화/, /^캠페인 정보/, /^활동/]) {
    const tab = tablist.getByRole('tab', { name })
    await tab.scrollIntoViewIfNeeded()
    const b = (await tab.boundingBox())!
    expect(b.x, String(name)).toBeGreaterThanOrEqual(0)
    expect(b.x + b.width, String(name)).toBeLessThanOrEqual(390)
    expect(b.height, `${name} 높이`).toBeGreaterThanOrEqual(39.5)
  }
  await tablist.getByRole('tab', { name: /^활동/ }).tap()
  await expect(tablist.getByRole('tab', { name: /^활동/ })).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveURL(/tab=activity/)

  // 주소로 줄 끝의 탭을 바로 열어도 그 탭이 보이게 탭 줄이 옮겨져 있다
  await page.goto(`/admin/campaigns/${campaignId}?tab=activity`)
  const act = tablist.getByRole('tab', { name: /^활동/ })
  await expect(act).toHaveAttribute('aria-selected', 'true')
  await expect
    .poll(async () => {
      const b = (await act.boundingBox())!
      return b.x >= 0 && b.x + b.width <= 390
    })
    .toBe(true)
})

test('터치 화면의 상단 메뉴 버튼·로고와 목록의 작은 버튼은 누르는 높이가 40px 이상이다', async ({ page, request }) => {
  await approvedCampaign(request, uniq('모바일버튼'))
  await page.goto('/admin/requests?status=all')
  await expect(page.getByRole('heading', { level: 1, name: '요청 검토', exact: true })).toBeVisible()
  const header = page.locator('header').first()
  for (const target of [header.getByRole('button', { name: '메뉴 열기' }), header.getByRole('link', { name: 'simfle 홈' })]) {
    const b = (await target.boundingBox())!
    expect(b.height).toBeGreaterThanOrEqual(39.5)
    expect(b.width).toBeGreaterThanOrEqual(39.5)
  }
  // 목록 새로 고침(아이콘 버튼)·탭
  const refresh = (await page.getByRole('button', { name: '목록 새로 고침' }).boundingBox())!
  expect(refresh.width).toBeGreaterThanOrEqual(39.5)
  expect(refresh.height).toBeGreaterThanOrEqual(39.5)
  for (const h of await page.getByRole('tablist', { name: '요청 상태' }).getByRole('tab').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) {
    expect(h).toBeGreaterThanOrEqual(39.5)
  }
  // 메뉴를 열면 메뉴 항목·닫기 버튼도 40px 이상
  await header.getByRole('button', { name: '메뉴 열기' }).tap()
  const sheet = page.getByRole('dialog', { name: '메뉴' })
  await expect(sheet).toBeVisible()
  const menu = sheet.getByRole('navigation', { name: '운영자 메뉴' })
  for (const h of await menu.getByRole('link').evaluateAll((els) => els.filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect().height))) {
    expect(h).toBeGreaterThanOrEqual(39.5)
  }
  const close = (await sheet.getByRole('button', { name: '닫기' }).boundingBox())!
  expect(close.height).toBeGreaterThanOrEqual(39.5)
})

test('좁은 화면의 메뉴 서랍: 열면 지금 화면 메뉴로 포커스가 가고, Tab 은 서랍 안에서만 돌며, Esc 로 닫으면 메뉴 열기 버튼으로 돌아온다', async ({ page }) => {
  await page.goto('/admin/requests')
  await expect(page.getByRole('heading', { level: 1, name: '요청 검토', exact: true })).toBeVisible()
  const open = page.locator('header').first().getByRole('button', { name: '메뉴 열기' })
  await open.tap()
  const sheet = page.getByRole('dialog', { name: '메뉴' })
  await expect(sheet).toBeVisible()
  // 서랍 모션(sf-sheet)으로 들어온다
  expect(await sheet.evaluate((el) => getComputedStyle(el).animationName)).toBe('sf-sheet')
  // 첫 포커스는 지금 화면의 메뉴('요청')
  await expect(sheet.getByRole('link', { name: /^요청/ })).toBeFocused()
  // Tab 을 여러 번 눌러도 포커스는 서랍 밖(본문)으로 나가지 않는다
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab')
    expect(await sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(open).toBeFocused()
})
