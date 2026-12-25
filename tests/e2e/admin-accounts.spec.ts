/**
 * 설정 › 광고주 계정 › 운영자 계정 — 직원 운영자 계정을 화면에서 만들고 사용 중지·다시 사용합니다.
 * e2e 서버는 인증 없는 데모 모드라 '지금 로그인한 계정'(이메일 운영자 세션)이 없으므로 모든 행에 켜기·끄기 버튼이 보입니다.
 * 계정은 지우는 기능이 없어 테스트마다 다른 이메일을 씁니다.
 */
import { expect, test } from '@playwright/test'

test('운영자 추가 → 목록에 사용 중 → 사용 중지 → 다시 사용', async ({ page }) => {
  const email = `ops.${Date.now()}@example.com`
  await page.goto('/admin/advertisers')
  const form = page.getByRole('form', { name: '운영자 추가' })
  await expect(form).toBeVisible()

  const submit = form.getByRole('button', { name: '운영자 추가' })
  await form.getByLabel('이름').fill('김직원')
  await form.getByLabel('이메일').fill(email)
  await form.getByLabel('비밀번호').fill('short')
  await expect(form.getByText('비밀번호를 8자 이상으로 입력해 주세요.')).toBeVisible()
  await expect(submit).toBeDisabled()

  await form.getByLabel('비밀번호').fill('staff-pass-123')
  await expect(submit).toBeEnabled()
  await submit.click()
  await expect(page.getByText('김직원 운영자 계정을 만들었어요')).toBeVisible()
  await expect(form.getByLabel('이름')).toHaveValue('')

  const row = page.getByRole('main').getByRole('listitem').filter({ hasText: email })
  await expect(row.getByText('사용 중', { exact: true })).toBeVisible()
  await row.scrollIntoViewIfNeeded()
  await page.screenshot({ path: process.env.E2E_SHOT ?? 'data/e2e-artifacts/admin-accounts.png', fullPage: true })

  await row.getByRole('button', { name: '김직원 사용 중지하기' }).click()
  await expect(row.getByText('사용 중지', { exact: true })).toBeVisible()
  await row.getByRole('button', { name: '김직원 다시 사용하기' }).click()
  await expect(row.getByText('사용 중', { exact: true })).toBeVisible()

  // 같은 이메일로 다시 만들면 서버 안내가 그대로 보인다
  await form.getByLabel('이름').fill('중복')
  await form.getByLabel('이메일').fill(email)
  await form.getByLabel('비밀번호').fill('staff-pass-123')
  await submit.click()
  await expect(form.getByText('이미 있는 운영자 이메일이에요.')).toBeVisible()
})
