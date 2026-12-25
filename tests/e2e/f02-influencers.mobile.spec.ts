/**
 * 053-F02/F03 — 휴대폰(Pixel 7)에서 필터 바·카드·일괄 작업 바·프로필 서랍을 쓸 수 있는지.
 * 가로로 넘치지 않고(페이지가 옆으로 밀리지 않음), 주요 버튼이 화면 안에 보여야 합니다.
 * 다른 spec 과 섞이지 않도록 이 실행에서만 쓰는 태그를 붙인 사람만 다룹니다.
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { CHANNEL_TYPE_DESCRIPTION, CHANNEL_TYPE_LABEL } from '../../shared/domain'
import { josa } from '../../shared/text'

const RUN = Date.now().toString(36).slice(-6)
const COLLAB = CHANNEL_TYPE_LABEL.brand_collab
const UNCLASSIFIED = CHANNEL_TYPE_LABEL.unclassified
const toLabel = (label: string) => josa(`'${label}'`, '으로/로')

async function call<T = any>(request: APIRequestContext, method: string, url: string, data?: unknown): Promise<T> {
  const res = await request.fetch(url, { method, data, headers: data === undefined ? undefined : { 'content-type': 'application/json' } })
  expect(res.ok(), `${method} ${url} → ${res.status()} ${await res.text()}`).toBeTruthy()
  return (await res.json()) as T
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
}

test('휴대폰: 핵심 필터는 한 줄씩 밀어 보고, 필터 더보기를 펼쳐 거르고, 일괄 분류·프로필 서랍을 가로 넘침 없이 쓴다', async ({ page, request }) => {
  const list = await call<{ items: Array<{ id: number; display_name: string }> }>(request, 'GET', '/api/admin/influencers?sort=followers_asc&page_size=100')
  const people = list.items.slice(26, 28)
  const tag = `qa${RUN}m`
  for (const p of people) await call(request, 'PATCH', `/api/admin/influencers/${p.id}`, { add_tags: [tag], channel_type: 'unclassified' })

  await page.goto('/admin/influencers')
  await expect(page.getByRole('heading', { name: '인플루언서 검색' })).toBeVisible()
  await expectNoHorizontalOverflow(page)

  // 핵심 필터(플랫폼·규모)는 늘 보이고, 카테고리·지역·최소 참여율은 '필터 더보기'를 눌러야 보인다
  await expect(page.getByRole('button', { name: /^인스타그램/ })).toBeVisible()
  await expect(page.getByLabel('정렬')).toBeVisible()
  const category = page.getByLabel('카테고리')
  await expect(category).toBeHidden()
  await page.getByRole('button', { name: /^필터 더보기/ }).click()
  await expect(category).toBeVisible()
  await expectNoHorizontalOverflow(page)

  await page.getByRole('searchbox', { name: '검색어' }).fill(tag)
  const results = page.getByRole('list', { name: '인플루언서 목록' }).getByRole('listitem')
  await expect(results).toHaveCount(2)
  // 탭 줄이 옆으로 넘쳐도 '미분류' 탭을 고를 수 있다
  const unclassified = page.getByRole('tab', { name: new RegExp(`^${UNCLASSIFIED}`) })
  await unclassified.click()
  await expect(unclassified).toHaveAttribute('aria-selected', 'true')
  await expect(unclassified).toHaveText(new RegExp(`^${UNCLASSIFIED}\\s*2$`))
  await expectNoHorizontalOverflow(page)

  await page.getByRole('button', { name: '이 페이지 2명 선택' }).click()
  const bar = page.getByRole('region', { name: '선택한 인플루언서 일괄 작업' })
  await expect(bar).toBeInViewport()
  await bar.getByRole('button', { name: '채널 분류 변경' }).click()
  const modal = page.getByRole('dialog', { name: '채널 분류 일괄 변경' })
  await modal.getByText(CHANNEL_TYPE_DESCRIPTION.brand_collab).click()
  const confirm = modal.getByRole('button', { name: `2명을 ${toLabel(COLLAB)} 바꾸기` })
  await expect(confirm).toBeInViewport()
  await confirm.click()
  await expect(page.getByText(`2명의 채널 분류를 ${toLabel(COLLAB)} 바꿨어요`)).toBeVisible()
  // 미분류 탭에서 둘 다 빠졌다 → 빈 결과, 광고 이력 있음 탭 숫자 2
  await expect(page.getByText('조건에 맞는 인플루언서가 없어요')).toBeVisible()
  const collab = page.getByRole('tab', { name: new RegExp(`^${COLLAB}`) })
  await expect(collab).toHaveText(new RegExp(`^${COLLAB}\\s*2$`))
  await expectNoHorizontalOverflow(page)

  await collab.click()
  await expect(results).toHaveCount(2)
  await results.first().locator('button.open-btn').click()
  const drawer = page.getByRole('dialog', { name: /인플루언서 프로필/ })
  await expect(drawer).toBeVisible()
  await expect(drawer.getByRole('radio', { name: new RegExp(COLLAB) })).toBeChecked()
  await expect(drawer.getByRole('button', { name: '제안 메일 초안 만들기' })).toBeInViewport()
  await expect(drawer.getByRole('button', { name: '닫기' })).toBeInViewport()
  await expectNoHorizontalOverflow(page)
})
