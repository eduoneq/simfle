/**
 * 운영 홈 · 설정(연동 상태) — 모바일(390px 터치) e2e
 *  - 화면 안의 누를 수 있는 것(링크·버튼·탭)은 모두 높이 40px 이상 (행 전체로 넓힌 링크는 그 행 크기)
 *  - 최근 활동은 행 아무 곳이나 눌러도 대상 화면이 열리고, '전체 보기' 서랍의 대상 탭도 40px 이상
 *  - 가로로 넘치지 않는다
 */
import { expect, test, type Page } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 } })

const uniq = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** main(또는 지정한 영역) 안에서 누르는 영역이 40px 보다 작은 요소 */
async function smallTargets(page: Page, scope = 'main'): Promise<string[]> {
  return page.evaluate((sel) => {
    const out: string[] = []
    const root = document.querySelector(sel)
    if (!root) return ['(영역 없음)']
    for (const el of root.querySelectorAll<HTMLElement>('a[href], button, [role=tab]')) {
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue
      let h = r.height
      let w = r.width
      // 행 전체로 넓힌 링크(::after absolute)는 감싸는 행 크기로 잽니다.
      const after = getComputedStyle(el, '::after')
      if (after.position === 'absolute' && after.content !== 'none' && el.offsetParent) {
        const pr = el.offsetParent.getBoundingClientRect()
        h = Math.max(h, pr.height)
        w = Math.max(w, pr.width)
      }
      if (h < 39.5 || w < 39.5) out.push(`${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)} (${Math.round(w)}×${Math.round(h)})`)
    }
    return out
  }, scope)
}

const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

test('홈: 누르는 영역 40px 이상 · 활동 행 어디를 눌러도 이동 · 서랍 탭 40px · 가로 넘침 없음', async ({ page, request }) => {
  const company = uniq('터치QA')
  const res = await request.post('/api/public/requests', {
    data: {
      company_name: company,
      contact_name: '오터치',
      phone: '010-6789-0123',
      email: 'qa-touch@example.com',
      product_name: `${company} 립밤`,
      product_url: 'https://example.com/products/qa-touch',
      price: 9000,
      monthly_budget: 1_500_000,
      min_influencers: 5,
      category: '뷰티',
      privacy_agreed: true,
    },
    headers: { 'x-forwarded-for': `10.88.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}` },
  })
  expect(res.status(), await res.text()).toBe(201)
  const id = Number(((await res.json()) as { code: string }).code.replace(/\D/g, ''))

  await page.goto('/admin')
  await expect(page.getByRole('heading', { level: 1, name: '홈' })).toBeVisible()
  const feed = page.getByRole('main').locator('ol').first()
  await expect(feed.locator('li').first()).toContainText(company)
  await page.waitForLoadState('networkidle')
  expect(await overflowX(page)).toBeLessThanOrEqual(1)
  expect(await smallTargets(page)).toEqual([])

  // 활동 행의 메시지 부분을 손가락으로 눌러도 요청 상세가 열린다
  const msg = feed.locator('li').first().locator('p').first()
  await msg.evaluate((e) => e.scrollIntoView({ block: 'center' }))
  const box = (await msg.boundingBox())!
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page).toHaveURL(new RegExp(`/admin/requests/${id}$`))
  await page.goBack()

  await page.getByRole('button', { name: '전체 보기' }).tap()
  const drawer = page.getByRole('dialog', { name: '활동 기록' })
  await expect(drawer).toBeVisible()
  for (const h of await drawer.getByRole('tab').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(39.5)
  await drawer.getByRole('tab', { name: '요청' }).tap()
  await expect(drawer.locator('li').first()).toContainText(company)
  expect(await overflowX(page)).toBeLessThanOrEqual(1)
})

test('설정 · 연동 상태: 누르는 영역 40px 이상 · 가로 넘침 없음 · 비밀값 없음 (자세히를 모두 펼쳐도)', async ({ page }) => {
  await page.goto('/admin/settings')
  await expect(page.getByRole('heading', { level: 1, name: '설정' })).toBeVisible()
  await expect(page.locator('#data')).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(await overflowX(page)).toBeLessThanOrEqual(1)
  expect(await smallTargets(page)).toEqual([])
  // '자세히'(접힌 기술 상세)도 40px 이상이고, 모두 펼친 뒤에도 넘침·작은 누름 영역이 없다
  const summaries = page.locator('main summary')
  for (const h of await summaries.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(39.5)
  for (const s of await summaries.all()) await s.tap()
  expect(await overflowX(page)).toBeLessThanOrEqual(1)
  expect(await smallTargets(page)).toEqual([])
  const html = await page.content()
  for (const secret of ['SMTP_USER', 'SMTP_PASS', 'SESSION_SECRET'].map((k) => process.env[k]).filter((v): v is string => !!v && v.length >= 4)) {
    expect(html).not.toContain(secret)
  }
})
