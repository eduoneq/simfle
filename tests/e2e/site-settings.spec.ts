/**
 * 설정 화면에서 바꾸는 값 — 메일 발송 설정 창과 개인정보처리방침 탭.
 * e2e 서버는 인증 없는 데모 모드라 SMTP 를 골라도 데모 발송으로 남고 테스트 메일도 막힌다는 안내가 보여야 합니다.
 * 같은 DB 를 다른 테스트와 함께 쓰므로 끝에 저장한 값을 지워 되돌립니다.
 */
import { expect, test } from '@playwright/test'

test('메일 발송 설정: 저장 → 출처 표시 → 환경 변수 값으로 되돌리기', async ({ page }) => {
  await page.goto('/admin/settings')
  const mail = page.locator('#mail')
  await expect(mail.getByText('서버 환경 변수의 메일 설정을 쓰고 있어요.')).toBeVisible()
  await mail.getByRole('button', { name: '메일 설정 바꾸기' }).click()
  const dialog = page.getByRole('dialog', { name: '메일 발송 설정' })
  await expect(dialog.getByText('운영자 비밀번호 로그인이 꺼져 있어요')).toBeVisible()

  // 빈 칸으로 SMTP 저장 → 칸별 오류가 한 번에
  await dialog.getByLabel('SMTP 실제 발송').check()
  await dialog.locator('#mail-from').fill('')
  await dialog.getByRole('button', { name: '저장' }).click()
  await expect(dialog.getByText('발신 주소를 넣어 주세요.').first()).toBeVisible()
  await expect(dialog.getByText('실제 발송을 쓰려면 SMTP 서버 주소를 넣어 주세요.').first()).toBeVisible()

  await dialog.locator('#mail-from').fill('hello@simfle.example.com')
  await dialog.locator('#mail-host').fill('smtp.example.com')
  await dialog.locator('#mail-user').fill('hello@simfle.example.com')
  await dialog.locator('#mail-pass').fill('e2e-pass-123')
  await dialog.getByRole('button', { name: '저장' }).click()
  await expect(dialog.getByText('저장돼 있어요 · 바꿀 때만 넣어요.')).toBeVisible()
  await expect(dialog.locator('#mail-pass')).toHaveValue('')
  await expect(dialog.getByText('운영자 비밀번호 로그인이 켜진 배포에서만 보낼 수 있어요.')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '테스트 메일 보내기' })).toBeDisabled()
  await dialog.getByRole('button', { name: '닫기' }).last().click()

  await expect(mail.getByText('이 화면에서 저장한 메일 설정을 쓰고 있어요.')).toBeVisible()
  await expect(mail.getByText('설정 필요', { exact: true })).toBeVisible()

  // 되돌리기
  await mail.getByRole('button', { name: '메일 설정 바꾸기' }).click()
  await dialog.getByRole('button', { name: '환경 변수 값으로 되돌리기' }).click()
  await page.getByRole('dialog', { name: '화면에서 저장한 메일 설정을 지울까요?' }).getByRole('button', { name: '지우고 되돌리기' }).click()
  await expect(dialog.getByRole('button', { name: '환경 변수 값으로 되돌리기' })).toHaveCount(0)
  await dialog.getByRole('button', { name: '닫기' }).last().click()
  await expect(mail.getByText('서버 환경 변수의 메일 설정을 쓰고 있어요.')).toBeVisible()
})

test('개인정보처리방침 값: 저장하면 공개 화면에 보이고, 비우면 확정 시 교체 예정으로 돌아간다', async ({ page }) => {
  await page.goto('/admin/privacy-policy')
  await expect(page.getByRole('link', { name: '개인정보처리방침', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByText('빈 칸 7')).toBeVisible()
  await page.locator('#pv-officer-name').fill('김담당')
  await page.locator('#pv-officer-email').fill('privacy@simfle.example.com')
  await page.locator('#pv-date').fill('2027-01-01')
  await page.getByRole('button', { name: '저장' }).click()
  await expect(page.getByText('빈 칸 4')).toBeVisible()

  await page.goto('/privacy')
  await expect(page.getByText('김담당')).toBeVisible()
  await expect(page.getByText('privacy@simfle.example.com')).toBeVisible()
  await expect(page.getByText('2027년 1월 1일')).toBeVisible()
  await expect(page.getByText('확정 시 교체 예정')).toHaveCount(4)

  // 되돌리기
  await page.goto('/admin/privacy-policy')
  for (const id of ['#pv-officer-name', '#pv-officer-email', '#pv-date']) await page.locator(id).fill('')
  await page.getByRole('button', { name: '저장' }).click()
  await expect(page.getByText('빈 칸 7')).toBeVisible()
  await page.goto('/privacy')
  await expect(page.getByText('확정 시 교체 예정')).toHaveCount(7)
})
