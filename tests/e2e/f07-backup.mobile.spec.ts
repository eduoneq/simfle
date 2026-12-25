/**
 * 053-F07 백업·복원 — 모바일(좁은 화면) e2e
 * 배너에서 백업 → 카드 목록의 '복원' → 미리 보기 → '복원' 입력 → 결과 → 되돌리기, 복원 리허설.
 * 모든 단계에서 가로 스크롤이 생기지 않는지 확인합니다. 다른 spec 이 먼저 돌아도 통과하도록 고유한 메모를 씁니다.
 */
import { expect, test, type Page } from '@playwright/test'

const uniq = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

async function noHorizontalOverflow(page: Page, label: string) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }))
  expect(scrollWidth, `${label}: 가로 스크롤 없음`).toBeLessThanOrEqual(clientWidth + 1)
}

test('모바일에서 백업 → 복원 → 되돌리기 → 리허설을 가로 스크롤 없이 쓸 수 있다', async ({ page }) => {
  const note = uniq('모바일 ')
  await page.goto('/admin/backup')
  await expect(page.getByRole('heading', { level: 1, name: '설정' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: '설정 메뉴' }).getByRole('link', { name: '백업·복원' })).toHaveAttribute('aria-current', 'page')
  await noHorizontalOverflow(page, '처음')

  await page.getByLabel('백업 메모 (선택)').fill(note)
  await page.getByRole('button', { name: '지금 백업' }).first().click()
  await expect(page.getByText('백업을 만들었어요')).toBeVisible()
  let name = ''
  await expect
    .poll(async () => {
      const list = (await (await page.request.get('/api/admin/backups')).json()) as { items: Array<{ name: string; note: string | null }> }
      name = list.items.find((i) => i.note === note)?.name ?? ''
      return name
    })
    .not.toBe('')

  // 좁은 화면에서는 표 대신 카드 목록 — 보이는 '복원' 버튼은 하나
  const restoreButton = page.getByRole('button', { name: `${name} 백업으로 복원` })
  await expect(restoreButton).toHaveCount(1)
  await restoreButton.click()
  await expect(page.getByText('검증 통과')).toBeVisible()
  await noHorizontalOverflow(page, '미리 보기')
  const confirmInput = page.getByLabel('확인을 위해 복원을 입력해 주세요')
  await confirmInput.scrollIntoViewIfNeeded()
  await confirmInput.fill('복원')
  await page.getByRole('button', { name: '이 백업으로 복원' }).click()
  await expect(page.getByText('복원했어요', { exact: true })).toBeVisible()
  await noHorizontalOverflow(page, '복원 결과')

  // 되돌리기
  await page.getByRole('button', { name: '이 백업으로 되돌리기' }).click()
  await expect(page.getByText('검증 통과')).toBeVisible()
  await page.getByLabel('확인을 위해 복원을 입력해 주세요').fill('복원')
  await page.getByRole('button', { name: '이 백업으로 복원' }).click()
  await expect(page.getByText('복원했어요', { exact: true })).toBeVisible()

  // 리허설
  await page.getByRole('button', { name: /^(리허설 실행|다시 실행)$/ }).first().click()
  await expect(page.getByText('방금 실행')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('list', { name: '리허설 단계' }).getByRole('listitem')).toHaveCount(7)
  await noHorizontalOverflow(page, '리허설 결과')
})
