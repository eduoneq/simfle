/**
 * 053-F06 성과(CSV 수동 조회) — 모바일(Pixel 7) e2e
 * 올리기 → 상세(카드·차트·표 전환) → 형식 오류 안내가 가로 넘침 없이 보이는지 확인합니다.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const fixture = (name: string) => readFileSync(resolve('tests/fixtures', name))
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

async function expectNoHorizontalOverflow(page: Page) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: '가로 스크롤이 생기면 안 됩니다' })
    .toBeLessThanOrEqual(0)
}

test('모바일: CSV 를 올리면 카드·차트·표가 화면 안에 보이고, 형식 오류 안내도 넘치지 않는다', async ({ page }) => {
  const name = `mobile-${uid()}.csv`
  await page.goto('/admin/performance')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('성과')
  await expect(page).toHaveTitle('성과 · simfle')
  await expectNoHorizontalOverflow(page)

  await page.locator('#perf-file').setInputFiles({ name, mimeType: 'text/csv', buffer: fixture('f06-meta-ko-full.csv') })
  await page.getByRole('button', { name: '올리기' }).click()
  await expect(page).toHaveURL(/\/admin\/performance\/\d+$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
  await expect(page.getByText('738,000원').first()).toBeVisible()
  await expect(page.getByText('2.63%').first()).toBeVisible()
  await expectNoHorizontalOverflow(page)

  // 차트: 광고 기준으로 바꾸면 광고 이름이 막대 위에 보입니다 → 표 보기로 바꾸면 같은 값을 표로 봅니다.
  await page.getByRole('tab', { name: '광고', exact: true }).click()
  await expect(page.getByRole('heading', { name: '광고별 지출 · 매출' })).toBeVisible()
  await expect(page.locator('svg text').filter({ hasText: '@a.home 릴스 · 침실' }).first()).toBeVisible()
  await page.getByRole('tab', { name: '표', exact: true }).click()
  await expect(page.getByRole('cell', { name: '@b.home 피드 · 세탁' }).first()).toBeVisible()
  await expect(page.getByRole('cell', { name: '300,000원' }).first()).toBeVisible()
  await expectNoHorizontalOverflow(page)

  // 형식 오류 안내
  await page.goto('/admin/performance')
  await page.locator('#perf-file').setInputFiles({ name: `bad-${uid()}.csv`, mimeType: 'text/csv', buffer: fixture('f06-bad-number.csv') })
  await page.getByRole('button', { name: '올리기' }).click()
  const panel = page.getByRole('alert').filter({ hasText: '형식 오류가 있어 파일을 저장하지 않았어요' })
  await expect(panel).toBeVisible()
  await expect(panel).toContainText(/숫자로 읽을 수 없는 값(입니다|이에요): '약 3천'/)
  await expect(panel).toContainText('이렇게 고쳐 주세요')
  await expectNoHorizontalOverflow(page)
})
