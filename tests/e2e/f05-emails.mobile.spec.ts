/**
 * 053-F05 메일 보내기 — 모바일(Pixel 7) 목록 ↔ 상세 전환
 * 좁은 화면에서는 목록과 상세가 번갈아 보이고(목록으로 버튼), 가로로 넘치지 않으며, 아래 고정 버튼으로 보내기 확정할 수 있어야 합니다.
 */
import { expect, test, type Page } from '@playwright/test'

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

async function noHorizontalOverflow(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

test('모바일: 검색 → 상세 → 목록으로 전환, 가로 넘침 없음, 딥 링크로 바로 열고 아래 버튼으로 보내기 확정', async ({ page }) => {
  const id = uid()
  const subject = `e2e 모바일 ${id}`
  const res = await page.request.post('/api/admin/emails', {
    data: { to_email: `mobile-${id}@example.com`, to_name: '모바일 확인', subject, body: '모바일에서 검토하는 본문입니다.' },
  })
  expect(res.status()).toBe(201)
  const draft = (await res.json()) as { id: number }

  const list = page.getByRole('region', { name: '메일 목록' })
  const review = page.getByRole('region', { name: '메일 검토' })
  await page.goto('/admin/emails?tab=draft')
  await page.getByLabel('메일 검색').fill(id)
  const item = list.getByRole('link', { name: new RegExp(subject) })
  await expect(item).toBeVisible()
  await noHorizontalOverflow(page)

  await item.click()
  await expect(review.getByRole('heading', { name: subject })).toBeVisible()
  await expect(list).toBeHidden()
  await noHorizontalOverflow(page)

  await review.getByRole('button', { name: '목록으로' }).click()
  await expect(list.getByRole('link', { name: new RegExp(subject) })).toBeVisible()
  await expect(review).toBeHidden()

  // 딥 링크로 바로 열고, 아래 고정 버튼으로 보내기 확정
  await page.goto(`/admin/emails/${draft.id}`)
  await expect(review.getByRole('heading', { name: subject })).toBeVisible()
  await review.getByRole('button', { name: '보내기 확정', exact: true }).click()
  await page.getByRole('dialog', { name: '이 메일을 보낼 내용으로 확정할까요?' }).getByRole('button', { name: '보내기 확정', exact: true }).click()
  await expect(review.getByText(/^보내기 확정 · /)).toBeVisible()
  await expect(review.getByRole('button', { name: '보내기', exact: true })).toBeVisible()
  await noHorizontalOverflow(page)
  const after = await (await page.request.get(`/api/admin/emails/${draft.id}`)).json()
  expect(after.draft.status).toBe('approved')
  expect(after.logs).toHaveLength(0) // 확정만으로는 보내지 않음
})
