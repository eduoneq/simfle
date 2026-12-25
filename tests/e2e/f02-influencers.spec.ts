/**
 * 053-F02 검색·필터 / 053-F03 채널 분류 — 핵심 사용자 흐름 (데스크톱)
 *
 * 검수 기준
 *  - F02 조건에 맞는 목록이 나오고, 없는 경우는 빈 결과가 보인다.
 *  - F03 분류값이 목록에 남고 검색·필터에 반영된다.
 *
 * 다른 spec 이 먼저 같은 서버를 써도 통과하도록, 샘플 인플루언서에 이 실행에서만 쓰는 태그를 붙여 "내 데이터"로 삼고
 * (인플루언서를 새로 만드는 API 는 없습니다), 캠페인은 요청 → 승인으로 직접 만듭니다. 전역 건수는 단정하지 않습니다.
 */
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { CHANNEL_TYPE_DESCRIPTION, CHANNEL_TYPE_LABEL } from '../../shared/domain'
import { SINGLE_ADDRESS_MESSAGE } from '../../shared/schemas'
import { josa } from '../../shared/text'

const RUN = Date.now().toString(36).slice(-6)
/** 채널 분류 이름은 shared/domain 의 라벨 그대로(발주처 확인 후 이름이 바뀌어도 테스트는 그대로) */
const COLLAB = CHANNEL_TYPE_LABEL.brand_collab
const GENERAL = CHANNEL_TYPE_LABEL.general_upload
const UNCLASSIFIED = CHANNEL_TYPE_LABEL.unclassified
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** 화면 문구: "'이름'으로/로" (받침에 맞춘 조사) */
const toLabel = (label: string) => josa(`'${label}'`, '으로/로')

interface Person {
  id: number
  handle: string
  display_name: string
  platform: string
  tags: string[]
  email: string | null
}

async function call<T = any>(request: APIRequestContext, method: string, url: string, data?: unknown): Promise<T> {
  const res = await request.fetch(url, { method, data, headers: data === undefined ? undefined : { 'content-type': 'application/json' } })
  expect(res.ok(), `${method} ${url} → ${res.status()} ${await res.text()}`).toBeTruthy()
  return (await res.json()) as T
}

/** 팔로워가 적은 순으로 offset 부터 n 명 — 테스트마다 다른 사람을 씁니다. */
async function pickPeople(request: APIRequestContext, n: number, offset: number): Promise<Person[]> {
  const list = await call<{ items: Person[] }>(request, 'GET', '/api/admin/influencers?sort=followers_asc&page_size=100')
  const people = list.items.slice(offset, offset + n)
  expect(people).toHaveLength(n)
  return people
}

const patch = (request: APIRequestContext, id: number, body: Record<string, unknown>) => call<Person>(request, 'PATCH', `/api/admin/influencers/${id}`, body)

async function createCampaign(request: APIRequestContext, product: string): Promise<number> {
  const req = await call<{ code: string }>(request, 'POST', '/api/public/requests', {
    company_name: `QA인플 ${RUN}`,
    contact_name: '홍길동',
    phone: '010-1234-5678',
    email: `qa-${RUN}@example.com`,
    product_name: product,
    product_url: 'https://example.com/qa-influencers',
    price: 10_000,
    monthly_budget: 1_000_000,
    min_influencers: 3,
    category: '뷰티',
    privacy_agreed: true,
  })
  const requestId = Number(req.code.replace(/\D/g, ''))
  const approved = await call<{ campaign_id: number }>(request, 'POST', `/api/admin/requests/${requestId}/approve`, {})
  expect(approved.campaign_id).toBeGreaterThan(0)
  return approved.campaign_id
}

/**
 * 오른쪽 아래 알림(토스트)이 서랍 아래쪽 버튼 위에 몇 초간 겹칠 수 있어, 그 버튼은 키보드(Enter)로 누릅니다.
 * (키보드만으로도 쓸 수 있어야 하는 흐름이기도 합니다.)
 */
const pressButton = (scope: Locator, name: string) => scope.getByRole('button', { name }).press('Enter')

const results = (page: Page) => page.getByRole('list', { name: '인플루언서 목록' }).getByRole('listitem')
const emptyResult = (page: Page) => page.getByText('조건에 맞는 인플루언서가 없어요')
const tab = (page: Page, label: string) => page.getByRole('tab', { name: new RegExp(`^${esc(label)}`) })
const tabCount = (label: string, n: number | string) => new RegExp(`^${esc(label)}\\s*${n}$`)
const drawerOf = (page: Page) => page.getByRole('dialog', { name: /인플루언서 프로필/ })

test.describe('053-F02/F03 인플루언서 검색·채널 분류', () => {
  test('검색·필터: 조건에 맞는 목록, 없으면 빈 결과와 초기화 — URL 공유·뒤로·새로고침, 숫자는 API 와 같다', async ({ page, request }) => {
    const [p] = await pickPeople(request, 1, 3)
    const tag = `qa${RUN}s`
    await patch(request, p.id, { add_tags: [tag] })

    await page.goto('/admin/influencers')
    const search = page.getByRole('searchbox', { name: '검색어' })
    await search.fill(tag)
    await expect(page).toHaveURL(new RegExp(`[?&]q=${tag}`))
    await expect(results(page)).toHaveCount(1)
    await expect(results(page).first()).toContainText(p.display_name)
    await expect(page.getByText(/조건에 맞는 인플루언서\s*1\s*명/)).toBeVisible()
    await expect(tab(page, '전체')).toHaveText(/^전체\s*1$/)

    // 맞지 않는 플랫폼을 더하면 빈 결과 (404 가 아니라 빈 목록)
    const other = p.platform === 'youtube' ? '틱톡' : '유튜브'
    await page.getByRole('button', { name: new RegExp(`^${other}`) }).click()
    await expect(emptyResult(page)).toBeVisible()
    await expect(page).toHaveURL(/platform=/)
    await expect(tab(page, '전체')).toHaveText(/^전체\s*0$/)

    // 뒤로·앞으로·새로고침 — URL 이 조건을 그대로 들고 있다
    await page.goBack()
    await expect(results(page)).toHaveCount(1)
    await expect(search).toHaveValue(tag)
    await page.goForward()
    await expect(emptyResult(page)).toBeVisible()
    await page.reload()
    await expect(emptyResult(page)).toBeVisible()
    await expect(search).toHaveValue(tag)

    // 빈 결과 안의 "필터 초기화"
    await page.getByRole('button', { name: '필터 초기화' }).last().click()
    await expect(page).not.toHaveURL(/[?&](q|platform)=/)
    await expect(search).toHaveValue('')
    await expect(results(page).first()).toBeVisible()

    // 공유한 링크로 열어도 같은 결과
    await page.goto(`/admin/influencers?q=${tag}`)
    await expect(results(page)).toHaveCount(1)

    // 분류 탭·결과 수는 같은 조건의 API 값과 같다 (자기 필터만 뺀 집계)
    const api = await call<{ total: number; facets: { total: number; channel_type: Record<string, number> } }>(
      request,
      'GET',
      '/api/admin/influencers?platform=instagram&page_size=1',
    )
    await page.goto('/admin/influencers?platform=instagram')
    await expect(page.getByText(new RegExp(`조건에 맞는 인플루언서\\s*${api.total.toLocaleString('ko-KR')}\\s*명`))).toBeVisible()
    await expect(tab(page, '전체')).toHaveText(new RegExp(`^전체\\s*${api.facets.total}$`))
    await expect(tab(page, COLLAB)).toHaveText(tabCount(COLLAB, api.facets.channel_type.brand_collab))
    await expect(tab(page, GENERAL)).toHaveText(tabCount(GENERAL, api.facets.channel_type.general_upload))
    await expect(tab(page, UNCLASSIFIED)).toHaveText(tabCount(UNCLASSIFIED, api.facets.channel_type.unclassified))
  })

  test('첫 화면: 핵심 필터 3개만 보이고 나머지는 "필터 더보기"로 — 적용 중인 수를 버튼에, 1440×900 조작 요소 40개 이하', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/admin/influencers')
    await expect(results(page).first()).toBeVisible()
    // 늘 보이는 것: 분류 탭 · 플랫폼 · 팔로워 규모
    await expect(tab(page, UNCLASSIFIED)).toBeVisible()
    await expect(page.getByRole('group', { name: '플랫폼' })).toBeVisible()
    await expect(page.getByRole('group', { name: '팔로워 규모' })).toBeVisible()
    // 접힌 것: 카테고리 · 지역 · 최소 참여율
    const more = page.getByRole('button', { name: /^필터 더보기/ })
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByLabel('카테고리')).toBeHidden()
    await more.click()
    await page.getByLabel('카테고리').selectOption('뷰티')
    await expect(page).toHaveURL(/category=/)
    await more.click()
    await expect(page.getByLabel('카테고리')).toBeHidden()
    await expect(more).toContainText('1')
    // 시트 가져오기는 이 화면 머리에서 연다(메뉴에서 빠짐)
    await expect(page.getByRole('main').getByRole('link', { name: '시트 가져오기' })).toHaveAttribute('href', '/admin/import')

    // 1440×900 첫 화면 조작 요소(왼쪽 메뉴·머리글 제외) — docs/SIMFLE_UI.md 10장 7번
    await page.goto('/admin/influencers')
    await expect(results(page).first()).toBeVisible()
    const controls = await page.evaluate(() => {
      const sel = 'button, input:not([type=hidden]), select, textarea, [role=checkbox], [role=switch], [role=combobox]'
      return Array.from(document.querySelectorAll<HTMLElement>(sel)).filter((el) => {
        if (el.closest('nav, aside, header')) return false
        const r = el.getBoundingClientRect()
        const st = getComputedStyle(el)
        if (r.width === 0 || r.height === 0 || st.visibility === 'hidden' || st.display === 'none') return false
        return r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth
      }).length
    })
    expect(controls).toBeLessThanOrEqual(40)
  })

  test('채널 분류: 서랍에서 1명 분류 → 카드·탭 숫자·필터·분류 이름 검색·새로고침·활동 기록에 반영', async ({ page, request }) => {
    const [p] = await pickPeople(request, 1, 6)
    const tag = `qa${RUN}c`
    await patch(request, p.id, { add_tags: [tag], channel_type: 'unclassified' })

    await page.goto(`/admin/influencers?q=${tag}`)
    await expect(tab(page, UNCLASSIFIED)).toHaveText(tabCount(UNCLASSIFIED, 1))
    await results(page).first().getByRole('button', { name: p.display_name }).click()
    const drawer = drawerOf(page)
    await expect(drawer).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`profile=${p.id}`))

    await drawer.getByRole('radiogroup', { name: '채널 분류' }).getByText(CHANNEL_TYPE_DESCRIPTION.brand_collab).click()
    await expect(page.getByText(`채널 분류를 ${toLabel(COLLAB)} 저장했어요`)).toBeVisible()
    await expect(drawer.getByRole('radio', { name: new RegExp(esc(COLLAB)) })).toBeChecked()
    // 활동 기록(서버 문구)
    await expect(drawer.getByText(new RegExp(`채널 분류를 '${esc(UNCLASSIFIED)}' → '${esc(COLLAB)}'(\\(으\\)로|으로|로) 변경했`))).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
    // 목록에 남는다 + 탭 숫자 즉시 반영
    await expect(results(page).first()).toContainText(COLLAB)
    await expect(tab(page, COLLAB)).toHaveText(tabCount(COLLAB, 1))
    await expect(tab(page, UNCLASSIFIED)).toHaveText(tabCount(UNCLASSIFIED, 0))
    // 새로고침해도 그대로
    await page.reload()
    await expect(results(page).first()).toContainText(COLLAB)
    await expect(tab(page, COLLAB)).toHaveText(tabCount(COLLAB, 1))
    // 필터에 반영
    await tab(page, COLLAB).click()
    await expect(results(page)).toHaveCount(1)
    await tab(page, UNCLASSIFIED).click()
    await expect(emptyResult(page)).toBeVisible()
    // 검색에 반영 — 분류 이름으로 찾는다
    await page.goto(`/admin/influencers?q=${encodeURIComponent(`${tag} ${COLLAB}`)}`)
    await expect(results(page)).toHaveCount(1)
    await page.goto(`/admin/influencers?q=${encodeURIComponent(`${tag} ${UNCLASSIFIED}`)}`)
    await expect(emptyResult(page)).toBeVisible()
  })

  test('채널 분류 일괄 변경: 2명 → 빠르게 두 번 눌러도 한 번만 저장, 탭 숫자·각자의 활동 기록에 반영', async ({ page, request }) => {
    const people = await pickPeople(request, 2, 10)
    const tag = `qa${RUN}b`
    for (const p of people) await patch(request, p.id, { add_tags: [tag], channel_type: 'unclassified' })

    await page.goto(`/admin/influencers?q=${tag}`)
    await expect(results(page)).toHaveCount(2)
    await page.getByRole('button', { name: '이 페이지 2명 선택' }).click()
    const bar = page.getByRole('region', { name: '선택한 인플루언서 일괄 작업' })
    await expect(bar).toContainText('2')
    await bar.getByRole('button', { name: '채널 분류 변경' }).click()
    const modal = page.getByRole('dialog', { name: '채널 분류 일괄 변경' })
    await expect(modal.getByText('고른 사람 중 2명이 지금 이 분류')).toBeVisible()
    await modal.getByText(CHANNEL_TYPE_DESCRIPTION.general_upload).click()

    const posts: string[] = []
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().includes('/api/admin/influencers/channel-type')) posts.push(r.url())
    })
    await modal.getByRole('button', { name: `2명을 ${toLabel(GENERAL)} 바꾸기` }).dblclick()
    await expect(page.getByText(`2명의 채널 분류를 ${toLabel(GENERAL)} 바꿨어요`)).toBeVisible()
    await expect(modal).toBeHidden()
    await expect(bar).toBeHidden()
    expect(posts).toHaveLength(1)
    await expect(page.getByText(`이미 '${GENERAL}' 분류예요`)).toHaveCount(0)
    await expect(tab(page, GENERAL)).toHaveText(tabCount(GENERAL, 2))
    await expect(tab(page, UNCLASSIFIED)).toHaveText(tabCount(UNCLASSIFIED, 0))

    for (const p of people) {
      const d = await call<{ influencer: Person & { channel_type: string }; activity: Array<{ message: string }> }>(request, 'GET', `/api/admin/influencers/${p.id}`)
      expect(d.influencer.channel_type).toBe('general_upload')
      expect(d.activity[0].message).toMatch(new RegExp(`2명의 채널 분류를 '${esc(GENERAL)}'(\\(으\\)로|으로|로) 일괄 변경`))
    }
    // 서랍의 활동 기록에도 보인다
    await results(page).first().locator('button.open-btn').click()
    await expect(drawerOf(page).getByText(new RegExp(`2명의 채널 분류를 '${esc(GENERAL)}'(\\(으\\)로|으로|로) 일괄 변경`))).toBeVisible()
  })

  test('메모는 Esc 로 바로 닫아도 저장되고, 태그 편집기는 #·중복·20자·이모지를 안내한다', async ({ page, request }) => {
    const [p] = await pickPeople(request, 1, 14)
    const tag = `qa${RUN}n`
    const start = await patch(request, p.id, { add_tags: [tag], note: '' })

    await page.goto(`/admin/influencers?profile=${p.id}`)
    const drawer = drawerOf(page)
    const memo = `QA 메모 ${RUN} — 칸을 벗어나지 않고 Esc`
    await drawer.getByLabel('메모').fill(memo)
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
    await expect.poll(async () => (await call<{ influencer: { note: string | null } }>(request, 'GET', `/api/admin/influencers/${p.id}`)).influencer.note).toBe(memo)
    await page.goto(`/admin/influencers?profile=${p.id}`)
    await expect(drawer.getByLabel('메모')).toHaveValue(memo)

    const input = drawer.getByLabel('태그 추가')
    await input.fill('#해시')
    await input.press('Enter')
    await expect(drawer.getByRole('button', { name: '태그 해시 삭제' })).toBeVisible()
    await input.fill('해시')
    await input.press('Enter')
    await expect(drawer.getByText('이미 있는 태그예요: #해시')).toBeVisible()
    await input.fill('가'.repeat(21))
    await input.press('Enter')
    await expect(drawer.getByText(/태그는 20자 이하로 입력해 주세요/)).toBeVisible()
    await expect(input).toHaveValue('가'.repeat(21)) // 입력한 글자를 지우지 않는다
    const emoji = '😀'.repeat(20)
    await input.fill(emoji)
    await input.press('Enter')
    await expect(drawer.getByRole('button', { name: `태그 ${emoji} 삭제` })).toBeVisible()
    await expect
      .poll(async () => (await call<{ influencer: { tags: string[] } }>(request, 'GET', `/api/admin/influencers/${p.id}`)).influencer.tags)
      .toEqual([...start.tags, '해시', emoji])
  })

  test('캠페인에 추가·제안 메일 초안 — 실제 CampaignPicker, 초안은 1건만, 메일 화면에서 보이고, 이메일이 없으면 버튼을 막고 등록으로 안내', async ({ page, request }) => {
    const product = `QA인플 제품 ${RUN}`
    const campaignName = `${product} 시딩 캠페인`
    const campaignId = await createCampaign(request, product)
    const [withEmail, noEmail] = await pickPeople(request, 2, 18)
    await patch(request, withEmail.id, { email: `qa.${RUN}@example.com` })
    await patch(request, noEmail.id, { email: null })

    await page.goto(`/admin/influencers?profile=${withEmail.id}`)
    const drawer = drawerOf(page)
    await drawer.getByRole('button', { name: '캠페인에 추가' }).last().click()
    const picker = page.getByRole('dialog', { name: '캠페인에 추가' })
    await picker.getByLabel('캠페인 검색').fill(product)
    await picker.getByRole('radio', { name: new RegExp(campaignName) }).check()
    await picker.getByRole('button', { name: '추가하기', exact: true }).click()
    await expect(page.getByText('캠페인에 추가했어요 (신청 단계)', { exact: true })).toBeVisible()
    await expect(picker).toBeHidden()
    await expect(drawer.getByRole('link', { name: campaignName })).toBeVisible()
    // 활동 기록 문장은 서버가 만듭니다(합니다체 → 해요체로 바뀌는 중이라 두 형태를 모두 받되, 인원 수·단계는 그대로 확인)
    await expect(drawer.getByText(/인플루언서 1명을 캠페인에 추가했(?:습니다\. ?|어요 ?)\(신청 단계\)/)).toBeVisible()
    const campaign = await call<{ participants: Array<{ influencer: { id: number }; stage: string }> }>(request, 'GET', `/api/admin/campaigns/${campaignId}`)
    expect(campaign.participants.find((x) => x.influencer.id === withEmail.id)?.stage).toBe('applied')

    await pressButton(drawer, '제안 메일 초안 만들기')
    const offerPicker = page.getByRole('dialog', { name: '제안할 캠페인 선택' })
    await offerPicker.getByLabel('캠페인 검색').fill(product)
    await offerPicker.getByRole('radio', { name: new RegExp(campaignName) }).check()
    await offerPicker.getByRole('button', { name: '초안 만들기' }).dblclick()
    await expect(drawer.getByText(/제안 메일 초안 #\d+(을|를) 만들었어요/)).toBeVisible()
    const drafts = (await call<{ items: Array<{ id: number; influencer_id: number | null; campaign_id: number | null; status: string }> }>(request, 'GET', '/api/admin/emails')).items.filter(
      (e) => e.influencer_id === withEmail.id && e.campaign_id === campaignId,
    )
    expect(drafts).toHaveLength(1) // 두 번 눌러도 초안은 1건
    expect(drafts[0].status).toBe('draft') // 승인 전에는 발송되지 않는다
    await drawer.getByRole('link', { name: /초안 검토하기/ }).click()
    await expect(page).toHaveURL(new RegExp(`/admin/emails/${drafts[0].id}$`))
    await expect(page.getByText(`[simfle] '${product}' 제품 협찬 캠페인을 제안드립니다`).first()).toBeVisible()

    // 이메일이 없는 사람 — 제안 메일 버튼은 미리 막혀 있고(누를 수 없음, 이유가 보임), 주 버튼 '이메일 등록하기'로 바로 등록한다
    await page.goto(`/admin/influencers?profile=${noEmail.id}`)
    await expect(drawer.getByRole('button', { name: '제안 메일 초안 만들기' })).toBeDisabled()
    await expect(drawer.getByText('이메일이 없어 제안 메일 초안을 만들 수 없어요. 이메일을 먼저 등록해 주세요.')).toBeVisible()
    await expect(page.getByRole('dialog', { name: '제안할 캠페인 선택' })).toHaveCount(0)
    await drawer.getByRole('button', { name: '이메일 등록하기' }).click()
    const email = drawer.getByLabel('이메일')
    await expect(email).toBeFocused()
    await email.fill('a@example.com, b@example.com')
    await drawer.getByRole('button', { name: '저장', exact: true }).click()
    await expect(drawer.getByText(SINGLE_ADDRESS_MESSAGE)).toBeVisible()
    await email.fill(`qa.no.${RUN}@example.com`)
    await drawer.getByRole('button', { name: '저장', exact: true }).click()
    await expect(drawer.getByText(`qa.no.${RUN}@example.com`)).toBeVisible()
    await pressButton(drawer, '제안 메일 초안 만들기')
    await offerPicker.getByLabel('캠페인 검색').fill(product)
    await offerPicker.getByRole('radio', { name: new RegExp(campaignName) }).check()
    await offerPicker.getByRole('button', { name: '초안 만들기' }).click()
    await expect(drawer.getByText(/제안 메일 초안 #\d+(을|를) 만들었어요/)).toBeVisible()
  })

  test('캠페인 상세 "인플루언서 추가" — InfluencerPicker: 참여 중인 사람은 고를 수 없고, 고른 사람은 참여 현황에 들어간다', async ({ page, request }) => {
    const product = `QA인플 피커 ${RUN}`
    const campaignId = await createCampaign(request, product)
    const [already, fresh] = await pickPeople(request, 2, 22)
    await call(request, 'POST', `/api/admin/campaigns/${campaignId}/participants`, { influencer_ids: [already.id] })

    await page.goto(`/admin/campaigns/${campaignId}`)
    await page.getByRole('button', { name: /인플루언서 추가/ }).first().click()
    const ip = page.getByRole('dialog', { name: /에 인플루언서 추가/ })
    await expect(ip).toBeVisible()
    await ip.getByLabel('카테고리').selectOption('')
    await ip.getByLabel('검색어').fill(already.handle)
    await expect(ip.getByRole('checkbox', { name: `${already.display_name} ${already.handle} (참여 중)`, exact: true })).toBeDisabled()
    await ip.getByLabel('검색어').fill(fresh.handle)
    await ip.getByRole('checkbox', { name: `${fresh.display_name} ${fresh.handle}`, exact: true }).check()
    await ip.getByRole('button', { name: '추가 (1명)' }).click()
    await expect(ip).toBeHidden()
    await expect
      .poll(async () => (await call<{ participants: Array<{ influencer: { id: number } }> }>(request, 'GET', `/api/admin/campaigns/${campaignId}`)).participants.map((x) => x.influencer.id).sort())
      .toEqual([already.id, fresh.id].sort())
    await expect(page.getByText(fresh.handle).first()).toBeVisible()
  })
})
