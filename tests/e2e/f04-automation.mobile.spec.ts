/**
 * 053-F04 자동화 실패 추적 — 모바일(390×844) 카드 목록 → 재실행 → 실행 기록 서랍
 * 좁은 화면에서는 표 대신 카드로 실패 사유·고칠 곳·재실행 버튼을 보여 주고, 가로로 넘치지 않아야 합니다.
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 } })

const uniq = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
const forwardedFor = () => ({ 'x-forwarded-for': `10.45.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}` })

async function failedCampaign(request: APIRequestContext) {
  const company = uniq('모바일자동화')
  const sub = await request.post('/api/public/requests', {
    headers: forwardedFor(),
    data: {
      company_name: company,
      contact_name: '최모바일',
      phone: '010-4500-0000',
      email: 'qa-f04-mobile@example.com',
      product_name: `${company} 그래놀라`,
      product_url: 'https://example.com/products/qa-f04-mobile',
      price: 12000,
      monthly_budget: 800_000,
      min_influencers: 4,
      category: '푸드',
      privacy_agreed: true,
    },
  })
  expect(sub.status(), await sub.text()).toBe(201)
  const requestId = Number(((await sub.json()) as { code: string }).code.replace(/\D/g, ''))
  const ap = await request.post(`/api/admin/requests/${requestId}/approve`, { data: {} })
  expect(ap.status(), await ap.text()).toBe(200)
  return { company, campaignId: ((await ap.json()) as { campaign_id: number }).campaign_id }
}

async function noHorizontalOverflow(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

test('모바일: 실패 카드에 사유·고칠 곳이 보이고, 고친 뒤 재실행하면 성공으로 바뀌며 실행 기록 서랍이 화면에 맞는다', async ({ page }) => {
  const { company, campaignId } = await failedCampaign(page.request)
  await page.goto(`/admin/automation?status=failed&campaign_id=${campaignId}`)

  const cards = page.getByRole('list', { name: '자동화 작업 목록' }).getByRole('listitem').filter({ hasText: company })
  const formCard = cards.filter({ hasText: '신청서' })
  await expect(formCard).toContainText(/모집 마감일이 없어 신청서를 만들 수 없(습니다|어요)\./)
  await expect(formCard.getByRole('link', { name: /캠페인 정보 고치기/ })).toBeVisible()
  const retry = formCard.getByRole('button', { name: `${company} 신청서 작업 재실행` })
  await expect(retry).toBeVisible()
  const box = await retry.boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(36) // 손가락으로 누르기 충분한 높이
  await noHorizontalOverflow(page)

  // 캠페인 정보를 고치고(다른 화면에서 고친 것과 같음) 다시 열면 점검 결과가 바뀝니다
  const deadline = new Date(Date.now() + 9 * 3600_000 + 21 * 86_400_000).toISOString().slice(0, 10)
  const patch = await page.request.patch(`/api/admin/campaigns/${campaignId}`, { data: { recruit_deadline: deadline } })
  expect(patch.status(), await patch.text()).toBe(200)
  await page.reload()
  await expect(formCard).toContainText('필요한 정보가 갖춰졌어요. 재실행하면 성공할 수 있어요.')

  await retry.tap()
  await expect(page.getByText("재실행 성공 — 상태가 '성공'으로 바뀌었어요")).toBeVisible()
  await expect(formCard).toContainText('방금 성공으로')
  await expect(formCard).toContainText(`demo://forms/campaign-${campaignId}/apply`)

  await formCard.getByRole('button', { name: `${company} 신청서 작업 실행 기록 보기` }).tap()
  const drawer = page.getByRole('dialog')
  await expect(drawer).toContainText('재실행으로 성공했어요 (2회차)')
  const runs = drawer.getByRole('list', { name: '실행 기록' }).locator(':scope > li')
  await expect(runs).toHaveCount(2)
  await expect(runs.nth(0)).toContainText('2회차 · 성공')
  await expect(runs.nth(1)).toContainText('1회차 · 실패')
  const panel = await drawer.boundingBox()
  expect(Math.round(panel?.width ?? 0)).toBeLessThanOrEqual(390)
  await expect(drawer.getByRole('link', { name: '캠페인 열기' })).toBeVisible()
  await noHorizontalOverflow(page)

  await drawer.getByRole('button', { name: '닫기' }).tap()
  await expect(drawer).toHaveCount(0)
})
