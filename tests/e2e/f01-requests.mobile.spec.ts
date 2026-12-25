/**
 * 053-F01 모바일(Pixel 7) — 광고주 요청 폼·진행 현황과 운영자 요청 검토 카드에서 수락까지.
 * 가로 넘침 없이 쓸 수 있는지, 목록(카드)에서 처리하면 알림의 '결과 보기'로 결과를 확인할 수 있는지 봅니다.
 * 상태 이름은 shared/domain 의 REQUEST_STATUS_LABEL 을 그대로 씁니다.
 */
import { expect, test, type Page } from '@playwright/test'
import { REQUEST_STATUS_LABEL } from '../../shared/domain'

const ACCEPT = REQUEST_STATUS_LABEL.approved

const uniq = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
}

test('모바일: 요청 폼 → 진행 현황(검토 중) → 요청 검토 카드에서 수락 → 결과 보기 → 진행 현황(수락)', async ({ page }) => {
  const company = uniq('모바일브랜드')

  await page.goto('/apply')
  await expectNoHorizontalOverflow(page)
  await page.getByLabel('회사·브랜드명').fill(company)
  await page.getByLabel('담당자 이름').fill('박모바일')
  await page.getByLabel('연락처').fill('01056781234')
  await page.getByLabel('제품명').fill('모바일 검수 샴푸')
  await page.getByLabel('제품 페이지 주소').fill('https://example.com/products/mobile-shampoo')
  await page.getByLabel('가격(원)').fill('18900')
  await page.getByLabel('월 예산(원)').fill('1억 5천만원')
  await expect(page.getByLabel('월 예산(원)')).toHaveValue('150,000,000')
  await page.getByLabel('최소 인플루언서 수').fill('30')
  await page.getByLabel(/개인정보 수집·이용에 동의해요/).check()
  await page.getByRole('button', { name: '캠페인 요청 보내기' }).click()

  await expect(page).toHaveURL(/\/track\//)
  const token = page.url().split('/track/')[1]
  // 진행 현황 화면 문구는 그 화면 담당이 해요체로 옮기는 중이라 두 표현을 다 받습니다.
  await expect(page.getByRole('heading', { name: /운영팀이 검토 중입니다|운영팀이 검토하고 있어요/ })).toBeVisible()
  await expect(page.getByRole('button', { name: '링크 복사' })).toBeVisible()
  await expectNoHorizontalOverflow(page)

  // 운영자: 카드 목록에서 바로 수락
  await page.goto(`/admin/requests?q=${encodeURIComponent(company)}`)
  const card = page.getByRole('listitem').filter({ hasText: company })
  await expect(card).toHaveCount(1)
  await expectNoHorizontalOverflow(page)
  await card.getByRole('button', { name: new RegExp(`${ACCEPT}하기$`) }).click()
  await page.getByRole('dialog', { name: new RegExp(`요청을 ${ACCEPT}할까요`) }).getByRole('button', { name: `${ACCEPT}하고 캠페인 만들기` }).click()
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: `요청을 ${ACCEPT}했어요` })
  await expect(toast).toBeVisible()
  await toast.getByRole('button', { name: '결과 보기' }).click()
  const drawer = page.getByRole('dialog').filter({ hasText: company })
  await expect(drawer.getByText(`${ACCEPT}했어요`, { exact: true })).toBeVisible()
  await expect(drawer.getByText(`${ACCEPT} 결과`)).toBeVisible()
  await expectNoHorizontalOverflow(page)

  await page.goto(`/track/${token}`)
  await expect(page.getByRole('heading', { name: new RegExp(`요청이 (승인되었습니다|${ACCEPT}됐어요)`) })).toBeVisible()
  await expect(page.getByText('캠페인 참여 현황')).toBeVisible()
  await expectNoHorizontalOverflow(page)
})
