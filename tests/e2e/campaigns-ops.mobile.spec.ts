/**
 * 캠페인 운영 — 휴대폰(Pixel 7)에서 캠페인 상세 5개 탭·참여 단계 이동(다음 단계 버튼·서랍)·게시 확인 모달·자동화 고치기 이동을 쓸 수 있는지.
 * 페이지가 옆으로 밀리지 않고(가로 넘침 없음), 주요 버튼·입력이 화면 안에 보여야 합니다.
 * 이 실행(RUN)에서 만든 캠페인만 다룹니다.
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

const RUN = `${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 5)}`
let ipSeq = 1
const forwardedFor = () => ({ 'x-forwarded-for': `10.${200 + Math.floor(Math.random() * 50)}.${ipSeq++ % 250}.${Math.floor(Math.random() * 250) + 1}` })

async function call<T = any>(request: APIRequestContext, method: string, url: string, data?: unknown): Promise<T> {
  const res = await request.fetch(url, { method, data, headers: data === undefined ? undefined : { 'content-type': 'application/json' } })
  expect(res.ok(), `${method} ${url} → ${res.status()} ${await res.text()}`).toBeTruthy()
  return (await res.json()) as T
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
}

async function inViewport(page: Page, selector: ReturnType<Page['locator']>) {
  const box = await selector.boundingBox()
  const vp = page.viewportSize()!
  expect(box, 'element has a box').not.toBeNull()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 1)
  expect(box!.y).toBeGreaterThanOrEqual(0)
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height + 1)
}

test('휴대폰: 5개 탭을 가로 넘침 없이 보고, 카드에서 단계를 옮기고, 게시 확인 모달·자동화 고치기 이동을 쓴다', async ({ page, request }) => {
  const res = await request.post('/api/public/requests', {
    headers: forwardedFor(),
    data: {
      company_name: `캠페인QA모바일 ${RUN}`,
      contact_name: '검수자',
      phone: '010-3456-7890',
      email: `qa-campaigns-m-${RUN}@example.com`,
      product_name: `e2e 모바일 ${RUN}`,
      product_url: 'https://example.com/qa-campaigns-mobile',
      price: 12_000,
      monthly_budget: 900_000,
      min_influencers: 4,
      category: '푸드',
      privacy_agreed: true,
    },
  })
  expect(res.status(), await res.text()).toBe(201)
  const requestId = Number(((await res.json()) as { code: string }).code.replace(/\D/g, ''))
  const { campaign_id: id } = await call<{ campaign_id: number }>(request, 'POST', `/api/admin/requests/${requestId}/approve`, {})
  const list = await call<{ items: Array<{ id: number }> }>(request, 'GET', '/api/admin/influencers?sort=followers_desc&page_size=100')
  const added = await call<{ participants: Array<{ id: number; influencer: { handle: string } }> }>(request, 'POST', `/api/admin/campaigns/${id}/participants`, {
    influencer_ids: list.items.slice(20, 22).map((i) => i.id),
  })
  const [a, b] = added.participants.map((p) => p.influencer.handle)

  // 보드(1열): 카드의 '다음 단계' 버튼
  await page.goto(`/admin/campaigns/${id}`)
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`e2e 모바일 ${RUN}`)
  await expectNoHorizontalOverflow(page)
  await page.getByRole('button', { name: `${a} 선정하기`, exact: true }).click()
  await expect(page.getByRole('region', { name: '2. 선정' }).getByRole('article', { name: new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })).toBeVisible()

  // 카드를 눌러 서랍 → '게시 확인' 단계 → URL 모달이 화면 안에 들어오고, 저장하면 게시 확인 열로 옮겨진다
  const cardB = page.getByRole('region', { name: '1. 신청' }).getByRole('article', { name: new RegExp(b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })
  await cardB.getByText(b, { exact: true }).tap()
  const drawer = page.getByRole('dialog', { name: new RegExp(b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })
  await drawer.getByRole('button', { name: /^게시 확인/ }).tap()
  const modal = page.getByRole('dialog', { name: /게시 확인 — 게시물 주소/ })
  const url = modal.getByRole('textbox', { name: /게시물 주소/ })
  await expect(url).toBeFocused()
  await url.fill(`https://m.youtube.com/shorts/e2e${RUN}`)
  const submit = modal.getByRole('button', { name: '게시 확인으로 바꾸기' })
  await inViewport(page, submit)
  await submit.click()
  await expect(modal).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
  await expect(page.getByRole('region', { name: '6. 게시 확인' }).getByRole('article', { name: new RegExp(b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })).toBeVisible()
  await expectNoHorizontalOverflow(page)

  // 실패 안내의 '캠페인 정보 입력하기' → 모집 마감일 칸에 커서(화면 안)
  await page.getByRole('button', { name: '캠페인 정보 입력하기' }).click()
  const deadline = page.getByLabel('모집 마감일')
  await expect(deadline).toBeFocused()
  await inViewport(page, deadline)
  await expectNoHorizontalOverflow(page)

  // 나머지 탭과 예전 주소: 가로 넘침 없음 (탭 줄은 두 줄로 접힙니다)
  for (const [key, name] of [
    ['fulfillment', /^배송·게시물·성과/],
    ['performance', /^배송·게시물·성과/],
    ['automation', /^메일·자동화/],
    ['emails', /^메일·자동화/],
    ['activity', /^활동/],
    ['participants', /^참여 현황/],
  ] as const) {
    await page.goto(`/admin/campaigns/${id}?tab=${key}${key === 'participants' ? '&view=table' : ''}`)
    await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true')
    await page.waitForLoadState('networkidle')
    await expectNoHorizontalOverflow(page)
  }
  // 메일·자동화 탭에는 위쪽 실패 안내를 겹쳐 띄우지 않고 작업 목록만 보인다
  await page.goto(`/admin/campaigns/${id}?tab=automation`)
  await expect(page.getByText(/^작업 4개/)).toBeVisible()
  await expect(page.getByText(/자동화 \d+건이 실패했어요|실패한 자동화가 \d+건/)).toHaveCount(0)

  // 배송 표: 처음에는 입력 칸이 없고, 송장 입력을 누른 줄에만 라벨 있는 칸이 열린다
  await page.goto(`/admin/campaigns/${id}?tab=fulfillment`)
  await expect(page.getByRole('list', { name: '배송·게시물 목록' })).toBeVisible()
  await expect(page.getByRole('list', { name: '배송·게시물 목록' }).locator('input, select, textarea')).toHaveCount(0)
  await expectNoHorizontalOverflow(page)

  // 목록도 가로로 넘치지 않는다
  await page.goto('/admin/campaigns')
  await expect(page.getByRole('heading', { name: '캠페인', exact: true })).toBeVisible()
  await expectNoHorizontalOverflow(page)
})
