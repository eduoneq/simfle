/** 인플루언서 가입 → 신청 → 광고주 선정 → 배송지 → 발송 → 게시 → 게시 확인 → 단계 반영 */
import { expect, test } from '@playwright/test'

test('역할 흐름', async ({ page, request }) => {
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: '로그인', level: 1 })).toBeVisible()
  await expect(page.getByRole('link', { name: /^인플루언서/ })).toHaveAttribute('href', '/influencer/login')
  await expect(page.getByRole('link', { name: /^광고주/ })).toHaveAttribute('href', '/client/login')

  const opened = await request.get('/api/public/campaigns')
  const list = await opened.json()
  test.skip(!list.items?.length, '공개 캠페인 시드 없음')
  const campaign = list.items[0]

  await page.goto('/influencer/register')
  await page.getByLabel('이름').fill('이가입')
  await page.getByLabel('이메일').fill(`e2e.${Date.now()}@example.com`)
  await page.getByLabel('비밀번호').fill('password1')
  await page.getByRole('button', { name: /^가입/ }).click()
  await page.waitForURL('**/influencer/me')
  // 가입하면 로그인된 상태 — 머리글의 '로그인' 자리에 내 캠페인과 로그아웃이 보입니다.
  const header = page.getByRole('banner')
  await expect(header.getByRole('button', { name: '로그아웃' })).toBeVisible()
  await expect(header.getByRole('link', { name: /내 캠페인/ })).toHaveAttribute('href', '/influencer/dashboard')

  await page.goto(`/campaigns/${campaign.id}`)
  await page.getByLabel(/^팔로워 수/).fill('1500')
  await page.getByLabel(/광고 표시에 동의/).check()
  if (await page.getByLabel(/만 19세 이상/).count()) await page.getByLabel(/만 19세 이상/).check()
  await page.getByRole('button', { name: /^신청(하기)?$/ }).click()
  await expect(page.getByText(/^신청했(어요|습니다\.)$/)).toBeVisible()

  const dash = await page.request.get('/api/influencer/dashboard')
  const mine = (await dash.json()).items[0]
  const selected = await page.request.patch(`/api/admin/participations/${mine.id}`, { data: { stage: 'approved' } })
  expect(selected.ok()).toBeTruthy()
  const board = await page.request.get(`/api/admin/campaigns/${campaign.id}/fulfillment`)
  const ship = (await board.json()).items.find((item: { participation_id: number }) => item.participation_id === mine.id)
  const token = String(ship.ship_path).split('/').pop()
  const address = await page.request.patch(`/api/public/ship/${token}/address`, { data: { recipient_name: '이가입', phone: '010-2222-3333', address1: '서울시 중구 세종대로 1' } })
  expect(address.ok()).toBeTruthy()
  const shipped = await page.request.post(`/api/admin/shipments/${ship.id}/ship`, { data: { carrier: 'cj', tracking_number: '123456789012' } })
  expect(shipped.ok()).toBeTruthy()
  const posted = await page.request.post(`/api/public/ship/${token}/posts`, { data: { url: 'https://www.tiktok.com/@e2e.role/video/7300000000000000044' } })
  expect(posted.ok()).toBeTruthy()
  const postId = (await posted.json()).post.id
  const review = await page.request.post(`/api/admin/posts/${postId}/review`, { data: { decision: 'approved' } })
  expect(review.ok()).toBeTruthy()
  const after = await page.request.get('/api/influencer/dashboard')
  expect((await after.json()).items[0].stage).toBe('upload_confirmed')
})
