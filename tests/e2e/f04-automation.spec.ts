/**
 * 053-F04 캠페인 자동화 실패 추적·재실행 — 핵심 여정 e2e (데스크톱)
 * 검수 기준: 실패 상태와 사유가 보이고, 재실행 후 상태가 바뀌는지 확인된다. (대량 발송 없음)
 *
 * 다른 spec 이 먼저 돌아도 통과하도록 매번 고유한 회사명으로 요청을 넣고 승인해 내 캠페인을 만들고, 전역 건수에 기대지 않습니다.
 * 승인하면 자동화 4개 작업이 바로 실행되고, 마감일·가이드가 없는 신청서·가이드 작업은 사유와 함께 실패로 남습니다.
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

const uniq = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
let ipSeq = Math.floor(Math.random() * 200)
const forwardedFor = () => ({ 'x-forwarded-for': `10.44.${ipSeq++ % 250}.${Math.floor(Math.random() * 250) + 1}` })

// 서버(데모 어댑터)가 남기는 실패 사유 원문 — server/services/automation-adapters.ts
const FORM_ERROR = '모집 마감일이 없어 신청서를 만들 수 없어요. 캠페인 정보에서 모집 마감일을 입력한 뒤 재실행해 주세요.'
const GUIDE_ERROR = '가이드 본문이 비어 있어 가이드 문서를 만들 수 없어요. 캠페인 정보에서 가이드를 작성한 뒤 재실행해 주세요.'

interface Job {
  id: number
  type: 'folder' | 'form' | 'guide' | 'sheet'
  status: string
  attempts: number
  last_error: string | null
  output_url: string | null
}

/** 고유한 광고주 요청을 넣고 승인합니다 → 캠페인 1곳 + 자동화 4개 작업(신청서·가이드 실패) */
async function failedCampaign(request: APIRequestContext) {
  const company = uniq('자동화검수')
  const sub = await request.post('/api/public/requests', {
    headers: forwardedFor(),
    data: {
      company_name: company,
      contact_name: '박검수',
      phone: '010-4400-0000',
      email: 'qa-f04@example.com',
      product_name: `${company} 저당 쿠키`,
      product_url: 'https://example.com/products/qa-f04',
      price: 15000,
      monthly_budget: 1_000_000,
      min_influencers: 5,
      category: '푸드',
      privacy_agreed: true,
    },
  })
  expect(sub.status(), await sub.text()).toBe(201)
  const requestId = Number(((await sub.json()) as { code: string }).code.replace(/\D/g, ''))
  const ap = await request.post(`/api/admin/requests/${requestId}/approve`, { data: {} })
  expect(ap.status(), await ap.text()).toBe(200)
  const campaignId = ((await ap.json()) as { campaign_id: number }).campaign_id
  return { company, campaignId, jobs: await jobsOf(request, campaignId) }
}

async function jobsOf(request: APIRequestContext, campaignId: number): Promise<Record<Job['type'], Job>> {
  const res = await request.get(`/api/admin/automation/jobs?campaign_id=${campaignId}`)
  const items = ((await res.json()) as { items: Job[] }).items
  return Object.fromEntries(items.map((j) => [j.type, j])) as Record<Job['type'], Job>
}

async function runsOf(request: APIRequestContext, jobId: number) {
  const res = await request.get(`/api/admin/automation/jobs/${jobId}`)
  return ((await res.json()) as { runs: Array<{ attempt: number; status: string }> }).runs
}

/** 서버의 자동화 실패 건수(홈 할 일·메뉴 배지가 쓰는 값) — 자동화는 메뉴에 없고 홈·캠페인에서 들어옵니다. */
async function serverFailedCount(page: Page): Promise<number> {
  return ((await (await page.request.get('/api/admin/nav-counts')).json()) as { jobs_failed: number }).jobs_failed
}

/** 화면의 '실패' 탭 건수(탭 이름 '실패 2' 의 숫자) */
async function failedTabCount(page: Page): Promise<number> {
  const text = await page.getByRole('tablist', { name: '작업 상태' }).getByRole('tab', { name: /^실패/ }).innerText()
  return Number(text.match(/\d+/)?.[0] ?? 0)
}

/** 서울 기준 오늘 + n일 (YYYY-MM-DD) */
function seoulDate(daysFromNow: number): string {
  return new Date(Date.now() + 9 * 3600_000 + daysFromNow * 86_400_000).toISOString().slice(0, 10)
}

test.describe('053-F04 자동화 실패 추적·재실행', () => {
  test('실패 사유가 보이고 → 캠페인 정보를 고친 뒤 재실행하면 성공으로 바뀌고 → 실행 기록에 시도마다 남는다', async ({ page }) => {
    const { company, campaignId, jobs } = await failedCampaign(page.request)
    expect(jobs.form).toMatchObject({ status: 'failed', attempts: 1, last_error: FORM_ERROR })

    // 1) 요청 서랍의 링크와 같은 주소: 필터 컨트롤이 주소를 그대로 보여 주고, 내 캠페인의 실패 건만 나옵니다
    await page.goto(`/admin/automation?status=failed&campaign_id=${campaignId}`)
    await expect(page.getByRole('tab', { name: /실패/ })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByLabel('캠페인', { exact: true })).toHaveValue(String(campaignId))
    await expect(page.getByLabel('작업 종류', { exact: true })).toHaveValue('')
    // 메뉴가 아닌 캠페인에서 들어오는 화면 — 머리에 그 캠페인으로 돌아가는 링크
    await expect(page.getByRole('link', { name: '캠페인으로 돌아가기' })).toHaveAttribute('href', `/admin/campaigns/${campaignId}?tab=automation`)
    const rows = page.locator('table tbody tr')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toContainText('신청서')
    await expect(rows.nth(0)).toContainText(FORM_ERROR)
    await expect(rows.nth(1)).toContainText('가이드')
    await expect(rows.nth(1)).toContainText(GUIDE_ERROR)
    await expect.poll(() => failedTabCount(page)).toBe(2)
    const failedBefore = await serverFailedCount(page)
    expect(failedBefore).toBeGreaterThanOrEqual(2)

    // 2) '캠페인 정보 고치기' → 캠페인 정보 탭에서 모집 마감일 입력·저장
    await rows.nth(0).getByRole('link', { name: /캠페인 정보 고치기/ }).click()
    await expect(page).toHaveURL(new RegExp(`/admin/campaigns/${campaignId}\\?tab=info`))
    await page.getByLabel('모집 마감일').fill(seoulDate(30))
    await page.getByRole('button', { name: '저장' }).click()
    await expect(page.getByText(/^캠페인 정보를 저장했/)).toBeVisible()

    // 3) 돌아오면 "지금 다시 실행하면?" 점검이 새 정보로 바뀌어 있습니다
    await page.goBack()
    await expect(rows.nth(0)).toContainText('필요한 정보가 갖춰졌어요. 재실행하면 성공할 수 있어요.')
    await expect(rows.nth(1)).toContainText(GUIDE_ERROR) // 가이드는 아직 그대로

    // 4) 재실행 → 상태가 '성공'으로 바뀌고(행은 그 자리에 남아 바뀐 상태를 보여 줌) 실패 건수가 1 줄어듭니다
    await page.getByRole('button', { name: `${company} 신청서 작업 재실행` }).click()
    await expect(page.getByText("재실행 성공 — 상태가 '성공'으로 바뀌었어요")).toBeVisible()
    await expect(rows.nth(0)).toContainText('성공')
    await expect(rows.nth(0)).toContainText('방금 성공으로')
    await expect(rows.nth(0)).toContainText(`demo://forms/campaign-${campaignId}/apply`)
    await expect(page.getByRole('button', { name: `${company} 신청서 작업 재실행` })).toHaveCount(0)
    await expect.poll(() => failedTabCount(page)).toBe(1)
    await expect.poll(() => serverFailedCount(page)).toBe(failedBefore - 1)

    // 5) 실행 기록 서랍: 시도마다 결과·사유·실행 주체, 결과물은 '데모'로 표시
    await page.getByRole('button', { name: `${company} 신청서 작업 실행 기록 보기` }).click()
    const drawer = page.getByRole('dialog')
    await expect(drawer).toContainText('재실행으로 성공했어요 (2회차)')
    const runs = drawer.getByRole('list', { name: '실행 기록' }).locator(':scope > li')
    await expect(runs).toHaveCount(2)
    await expect(runs.nth(0)).toContainText('2회차 · 성공')
    await expect(runs.nth(0)).toContainText('운영자')
    await expect(runs.nth(0)).toContainText('데모')
    await expect(runs.nth(1)).toContainText('1회차 · 실패')
    await expect(runs.nth(1)).toContainText('시스템')
    await expect(runs.nth(1)).toContainText(FORM_ERROR)
    await expect(page).toHaveURL(new RegExp(`job=${jobs.form.id}`))

    // 닫으면 주소에서 job 이 빠지고, 뒤로 가기가 같은 목록에 한 번 더 머무르지 않습니다
    await page.keyboard.press('Escape')
    await expect(drawer).toHaveCount(0)
    await expect(page).not.toHaveURL(/job=/)
    expect(await runsOf(page.request, jobs.form.id)).toHaveLength(2)
  })

  test('더블클릭해도 한 번만 실행되고, 다른 탭의 오래된 화면은 실행하지 않고 이유를 보여 준 뒤 최신 상태로 바뀐다', async ({ page, context }) => {
    const { company, campaignId, jobs } = await failedCampaign(page.request)
    const url = `/admin/automation?status=failed&campaign_id=${campaignId}`
    const other = await context.newPage()
    await other.goto(url)
    await expect(other.getByRole('button', { name: `${company} 가이드 작업 재실행` })).toBeVisible()

    // 더블클릭 — 조건이 그대로라 다시 실패하지만, 시도는 1번만 늘어납니다
    await page.goto(url)
    await page.getByRole('button', { name: `${company} 가이드 작업 재실행` }).dblclick()
    await expect(page.getByText('재실행했지만 다시 실패했어요')).toBeVisible()
    const guideRow = page.locator('table tbody tr').filter({ hasText: '가이드' })
    await expect(guideRow).toContainText('방금 다시 실패')
    await expect(guideRow).toContainText('2회')
    await expect.poll(async () => (await runsOf(page.request, jobs.guide.id)).length).toBe(2)

    // 1회차를 보고 있던 다른 탭에서 재실행 → 409 안내, 실행하지 않음, 화면은 최신(2회)으로
    const staleRow = other.locator('table tbody tr').filter({ hasText: '가이드' })
    await expect(staleRow).toContainText('1회')
    await other.getByRole('button', { name: `${company} 가이드 작업 재실행` }).click()
    await expect(other.getByText('가이드 작업은 이미 상태가 바뀌어 재실행하지 않았어요')).toBeVisible()
    // 서버가 보낸 이유 원문(문체와 무관하게 핵심 부분으로 확인)
    await expect(other.getByText(/화면을 연 뒤 다른 곳에서 이 작업이 먼저 실행(되었습니다|됐어요)\(지금 2회차 · 실패\)/)).toBeVisible()
    await expect(staleRow).toContainText('2회')
    expect(await runsOf(other.request, jobs.guide.id)).toHaveLength(2)
    await other.close()
  })

  test('실패 연습(데모 장애 주입)은 다음 실행 1회만 실패시키고 자동으로 꺼지며, 다시 재실행하면 성공한다', async ({ page }) => {
    const { company, campaignId, jobs } = await failedCampaign(page.request)
    const patch = await page.request.patch(`/api/admin/campaigns/${campaignId}`, { data: { guide_content: '아침 대용으로 먹는 장면을 15초 릴스로 보여 주세요. 해시태그 필수.' } })
    expect(patch.status(), await patch.text()).toBe(200)

    await page.goto(`/admin/automation?job=${jobs.guide.id}`)
    const drawer = page.getByRole('dialog')
    await expect(drawer).toContainText('가이드 작업 기록')
    await expect(drawer).toContainText('필요한 정보가 갖춰졌어요')
    const sw = drawer.getByRole('switch', { name: /실패 연습\(데모\)/ })
    await expect(sw).toHaveAttribute('aria-checked', 'false')
    await sw.click()
    await expect(page.getByText('실패 연습(데모)을 켰어요')).toBeVisible()
    await expect(sw).toHaveAttribute('aria-checked', 'true')
    await expect(drawer).toContainText('단, 실패 연습(데모)이 켜져 있어 다음 실행은 실패해요.')

    const retryBtn = drawer.getByRole('button', { name: `${company} 가이드 작업 재실행` })
    await retryBtn.click()
    await expect(page.getByText('재실행했지만 다시 실패했어요')).toBeVisible()
    await expect(drawer).toContainText(/외부 서비스가 응답하지 않(습니다|아요)\(시간 초과\)\. 잠시 후 재실행해 주세요\. \((데모 장애 주입|실패 연습)\)/)
    await expect(sw).toHaveAttribute('aria-checked', 'false') // 1회용 — 자동으로 꺼짐

    // 실패 알림(9초)이 서랍 아래 버튼을 가리므로(전역 알림 위치 문제, 별도 보고) 키보드로 누릅니다.
    await retryBtn.press('Enter')
    await expect(drawer).toContainText('재실행으로 성공했어요 (3회차)')
    await expect(drawer).toContainText(`demo://docs/campaign-${campaignId}/guide`)
    await expect(sw).toBeDisabled()
    const runs = drawer.getByRole('list', { name: '실행 기록' }).locator(':scope > li')
    await expect(runs).toHaveCount(3)
    await expect(runs.nth(1)).toContainText('(실패 연습)')
  })

  test('주소의 상태·종류·캠페인 값이 필터에 반영되고, 잘못된 값은 기본(실패 탭·전체)으로 보인다', async ({ page }) => {
    const { campaignId } = await failedCampaign(page.request)

    await page.goto(`/admin/automation?status=all&type=sheet&campaign_id=${campaignId}`)
    await expect(page.getByRole('tab', { name: /전체/ })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByLabel('작업 종류', { exact: true })).toHaveValue('sheet')
    await expect(page.getByLabel('캠페인', { exact: true })).toHaveValue(String(campaignId))
    await expect(page.locator('table tbody tr')).toHaveCount(1)
    await expect(page.locator('table tbody tr')).toContainText('관리 시트')
    await expect(page.getByText(/필터 기준 집계:.*관리 시트/)).toBeVisible()

    // 필터를 바꾸면 주소도 바뀝니다
    await page.getByLabel('작업 종류', { exact: true }).selectOption('')
    await expect(page).not.toHaveURL(/type=/)
    await expect(page.locator('table tbody tr')).toHaveCount(4)

    await page.goto('/admin/automation?status=bogus&type=video&campaign_id=abc')
    await expect(page.getByRole('tab', { name: /실패/ })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByLabel('작업 종류', { exact: true })).toHaveValue('')
    await expect(page.getByLabel('캠페인', { exact: true })).toHaveValue('')
    // 캠페인 맥락이 없으면 홈으로 돌아가는 링크
    await expect(page.getByRole('link', { name: '홈으로 돌아가기' })).toHaveAttribute('href', '/admin')
  })
})
