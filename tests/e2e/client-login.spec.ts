/**
 * 광고주 로그인 화면 — 실패가 화면에 보이고, 데모 계정 안내로 바로 들어갈 수 있다.
 * (운영에서 실패 응답이 화면에 안 보여 반복 클릭 → 요청 제한까지 걸린 사례의 회귀 방지)
 * 로그인하면 머리글의 '로그인' 자리에 광고주 홈과 로그아웃이 보이고, 로그아웃하면 다시 '로그인'으로 돌아온다.
 * 빈 칸은 브라우저 말풍선이 아니라 칸 아래 한국어 안내로, 로그인한 광고주가 로그인 화면을 열면 광고주 홈으로 보낸다.
 */
import { expect, test } from '@playwright/test'

test('광고주 로그인: 틀린 비밀번호는 오류를 보여 주고, 데모 계정 입력으로 로그인된다', async ({ page }) => {
  await page.goto('/client/login')
  await expect(page.getByRole('heading', { name: '광고주 로그인' })).toBeVisible()

  // 빈 칸으로 보내면 칸 아래 한국어 안내 + 첫 오류 칸으로 이동(브라우저 기본 말풍선 없음)
  await page.getByRole('button', { name: '로그인' }).click()
  await expect(page.getByText('이메일을 입력해 주세요.')).toBeVisible()
  await expect(page.getByText('비밀번호를 입력해 주세요.')).toBeVisible()
  await expect(page.getByLabel('이메일')).toBeFocused()
  await expect(page.getByLabel('이메일')).toHaveAttribute('aria-invalid', 'true')
  expect(await page.getByRole('main').locator('form').evaluate((f: HTMLFormElement) => f.noValidate)).toBe(true)

  await page.getByLabel('이메일').fill('demo.client@example.com')
  await page.getByLabel('비밀번호').fill('wrong-pass-1')
  await page.getByRole('button', { name: '로그인' }).click()
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('로그인하지 못했어요')
  // 서버 문장(합니다체 → 해요체 전환 중)과 관계없이 '무엇이 틀렸는지'가 보이는지 확인합니다.
  await expect(alert).toContainText(/이메일 또는 비밀번호가 올바르지 않/)
  await expect(page).toHaveURL(/\/client\/login$/)

  // e2e 서버는 샘플 데이터를 넣고 시작합니다(playwright.config.ts SEED_SAMPLE_DATA=true).
  await expect(page.getByText('데모 광고주 계정')).toBeVisible()
  await expect(page.getByTestId('demo-email')).toHaveText('demo.client@example.com')
  await page.getByRole('button', { name: '데모 계정 입력' }).click()
  await expect(page.getByLabel('비밀번호')).toHaveValue('demo-pass')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('button', { name: '로그인' }).click()
  await page.waitForURL('**/client/dashboard')
  await expect(page.getByRole('heading', { name: '광고주 홈', level: 1 })).toBeVisible()
  await expect(page).toHaveTitle('광고주 홈 · simfle')

  // 로그인한 채로 로그인 화면을 열면 로그인 폼 대신 광고주 홈
  await page.goto('/client/login')
  await page.waitForURL('**/client/dashboard')
  await expect(page.getByRole('heading', { name: '광고주 홈', level: 1 })).toBeVisible()

  // 머리글: 로그인한 광고주 → 광고주 홈 + 로그아웃
  const header = page.getByRole('banner')
  await expect(header.getByRole('link', { name: /광고주 홈/ })).toBeVisible()
  await expect(header.getByRole('link', { name: /광고주 홈/ })).toHaveAttribute('aria-current', 'page')
  await expect(header.getByRole('link', { name: '로그인', exact: true })).toHaveCount(0)
  await header.getByRole('button', { name: '로그아웃' }).click()
  await page.waitForURL('**/login')
  await expect(header.getByRole('link', { name: '로그인', exact: true })).toBeVisible()
  // 로그아웃 뒤에는 광고주 화면이 다시 로그인을 요구합니다.
  await page.goto('/client/dashboard')
  await page.waitForURL('**/client/login')
})

test('광고주 화면: 로그인하지 않고 들어오면 로그인 화면으로 보낸다', async ({ page }) => {
  await page.goto('/client/mypage')
  await page.waitForURL('**/client/login')
  await expect(page.getByRole('heading', { name: '광고주 로그인' })).toBeVisible()
})

test('인플루언서 로그인: 데모 계정 안내로 로그인된다', async ({ page }) => {
  await page.goto('/influencer/login')
  await expect(page.getByRole('heading', { name: '인플루언서 로그인' })).toBeVisible()
  await expect(page.getByText('데모 인플루언서 계정')).toBeVisible()
  await page.getByRole('button', { name: '데모 계정 입력' }).click()
  await page.getByRole('button', { name: '로그인' }).click()
  await page.waitForURL('**/influencer/dashboard')
})
