/**
 * 스모크 — 주요 화면이 오류 없이 열리는지 (콘솔 오류·페이지 오류 없음), 화면마다 다른 탭 제목('… · simfle').
 * 운영자 화면의 h1 은 메뉴 이름(홈 · 요청 · 캠페인 · 인플루언서 · 성과 · 설정)을 담습니다.
 * 화면 이름은 용어 사전대로: 요청 검토('승인' 쓰지 않음) · 메일 보내기 · 자동화 실패 추적 · 성과.
 * 메일·자동화는 메뉴에서 빠졌지만 주소는 그대로 열립니다(홈 '오늘 할 일'·캠페인 상세 탭에서 들어감).
 */
import { expect, test } from '@playwright/test'

/** title: 정확한 탭 제목(이름이 바뀐 화면만 적음) */
const PAGES: Array<{ path: string; text: string; title?: string }> = [
  { path: '/', text: '제품 URL 하나로' },
  { path: '/apply', text: '캠페인 요청', title: '캠페인 요청 · simfle' },
  { path: '/admin', text: '홈' },
  { path: '/admin/requests', text: '요청 검토', title: '요청 검토 · simfle' },
  { path: '/admin/influencers', text: '인플루언서' },
  { path: '/admin/campaigns', text: '캠페인' },
  { path: '/admin/automation', text: '자동화 실패 추적', title: '자동화 실패 추적 · simfle' },
  { path: '/admin/emails', text: '메일 보내기', title: '메일 보내기 · simfle' },
  { path: '/admin/performance', text: '성과', title: '성과 · simfle' },
  { path: '/admin/backup', text: '설정' },
  { path: '/admin/advertisers', text: '설정' },
  { path: '/admin/settings', text: '설정' },
]

for (const p of PAGES) {
  test(`열림: ${p.path}`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await page.goto(p.path)
    await expect(page.locator('h1').first()).toContainText(p.text)
    await page.waitForLoadState('networkidle')
    // 운영자 화면은 화면마다 '{화면 이름} · simfle'
    if (p.path.startsWith('/admin')) await expect(page).toHaveTitle(/^.+ · simfle$/)
    if (p.title) await expect(page).toHaveTitle(p.title)
    expect(errors, errors.join('\n')).toEqual([])
  })
}

test('설정 탭: 연동 상태 · 광고주 계정 · 백업·복원을 오가고, 지금 탭에 표시가 붙는다', async ({ page }) => {
  await page.goto('/admin/settings')
  const tabs = page.getByRole('navigation', { name: '설정 메뉴' })
  for (const [name, url, title] of [
    ['광고주 계정', /\/admin\/advertisers$/, '광고주 계정 · simfle'],
    ['백업·복원', /\/admin\/backup$/, '백업·복원 · simfle'],
    ['연동 상태', /\/admin\/settings$/, '연동 상태 · simfle'],
  ] as const) {
    await tabs.getByRole('link', { name }).click()
    await expect(page).toHaveURL(url)
    await expect(tabs.getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('heading', { level: 1, name: '설정' })).toBeVisible()
    await expect(page).toHaveTitle(title)
  }
  // 하위 화면에서도 왼쪽 메뉴는 '설정'이 켜져 있다
  await expect(page.getByRole('navigation', { name: '운영자 메뉴' }).getByRole('link', { name: '설정', exact: true })).toHaveAttribute('aria-current', 'page')
})

test('메뉴는 여섯 개이고, 시트 가져오기·메일·자동화 화면에서는 상위 메뉴가 켜진다', async ({ page }) => {
  await page.goto('/admin')
  const nav = page.getByRole('navigation', { name: '운영자 메뉴' })
  // 메뉴 목록의 글자(건수 배지 숫자는 뒤에 붙음) — 로고와 바깥 링크 '광고주 요청 폼 열기'는 목록 밖입니다.
  await expect(nav.locator('ul > li > a')).toHaveCount(6)
  const names = await nav.locator('ul > li > a').evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim().replace(/\d+$/, '')))
  expect(names).toEqual(['홈', '요청', '캠페인', '인플루언서', '성과', '설정'])
  for (const [path, menu] of [
    ['/admin/import', '인플루언서'],
    ['/admin/emails', '캠페인'],
    ['/admin/automation', '캠페인'],
    ['/admin/backup', '설정'],
  ] as const) {
    await page.goto(path)
    await expect(nav.locator('a[aria-current="page"]')).toHaveCount(1)
    await expect(nav.locator('a[aria-current="page"]')).toContainText(menu)
  }
})

test('없는 주소는 3초 안에 안내와 돌아갈 버튼이 보인다 (콘솔 안·밖)', async ({ page }) => {
  await page.goto('/admin/no-such-screen')
  await expect(page.getByRole('heading', { level: 1, name: '페이지를 찾을 수 없어요' })).toBeVisible({ timeout: 3_000 })
  await page.getByRole('main').getByRole('link', { name: '홈으로 돌아가기' }).click()
  await expect(page).toHaveURL(/\/admin$/)

  await page.goto('/no-such-page')
  await expect(page.getByRole('heading', { level: 1, name: '페이지를 찾을 수 없어요' })).toBeVisible({ timeout: 3_000 })
  await expect(page.getByRole('main').getByRole('link', { name: '첫 페이지로' })).toHaveAttribute('href', '/')
  await expect(page).toHaveTitle('찾을 수 없는 화면 · simfle')
})
