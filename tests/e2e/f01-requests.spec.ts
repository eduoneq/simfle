/**
 * 053-F01 광고주 요청·검토·진행현황 — 핵심 여정 e2e (데스크톱)
 * 검수 기준: 요청이 검토 중으로 남고, 수락·반려·참여 현황이 실제로 이어진다. 오류 시 실패 사유가 화면에 보인다.
 * 상태 이름은 shared/domain 의 REQUEST_STATUS_LABEL 을 그대로 씁니다(발주처 확인 후 이름이 바뀌어도 테스트는 그대로).
 *
 * 다른 spec 이 먼저 돌아도 통과하도록 매번 고유한 회사명으로 데이터를 만들고, 전역 건수에 기대지 않습니다.
 * API 로 만드는 요청은 X-Forwarded-For 를 바꿔 보내 공개 폼 요청 제한(10분 20건)에 걸리지 않게 합니다.
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { REJECTION_REASON_PRESETS, REQUEST_STATUS_LABEL } from '../../shared/domain'

const REVIEWING = REQUEST_STATUS_LABEL.reviewing
const ACCEPT = REQUEST_STATUS_LABEL.approved
const DECLINE = REQUEST_STATUS_LABEL.rejected
/** 서버 문구는 합니다체 → 해요체로 옮기는 중이라 두 끝맺음을 다 받습니다(뜻은 같음). */
const END = '(습니다|어요)'

const uniq = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
let ipSeq = Math.floor(Math.random() * 200)
const forwardedFor = () => ({ 'x-forwarded-for': `10.${Math.floor(Math.random() * 250)}.${ipSeq++ % 250}.${Math.floor(Math.random() * 250) + 1}` })

const BASE_REQUEST = {
  contact_name: '김검수',
  phone: '010-2345-6789',
  email: 'qa-f01@example.com',
  product_name: '검수용 수분크림',
  product_url: 'https://example.com/products/qa-cream',
  price: 25000,
  monthly_budget: 3_000_000,
  min_influencers: 10,
  category: '뷰티',
  privacy_agreed: true,
}

async function createRequest(request: APIRequestContext, overrides: Record<string, unknown> = {}) {
  const res = await request.post('/api/public/requests', { data: { ...BASE_REQUEST, company_name: uniq('API브랜드'), ...overrides }, headers: forwardedFor() })
  expect(res.status(), await res.text()).toBe(201)
  const body = (await res.json()) as { code: string; tracking_token: string }
  return { ...body, id: Number(body.code.replace(/\D/g, '')) }
}

async function countRequests(request: APIRequestContext, q: string): Promise<number> {
  const res = await request.get(`/api/admin/requests?status=all&q=${encodeURIComponent(q)}`)
  return ((await res.json()) as { total: number }).total
}

async function fillApplyForm(page: Page, company: string) {
  await page.getByLabel('회사·브랜드명').fill(company)
  await page.getByLabel('담당자 이름').fill('이폼작성')
  await page.getByLabel('연락처').fill('010-3456-7890')
  await page.getByLabel('이메일').fill('apply-e2e@example.com')
  await page.getByLabel('제품명').fill('e2e 진정 세럼')
  await page.getByLabel('제품 페이지 주소').fill('https://example.com/products/e2e-serum')
  await page.getByLabel('가격(원)').fill('32,000원')
  await page.getByLabel('월 예산(원)').fill('300만원')
  await page.getByLabel('최소 인플루언서 수').fill('12')
}

test.describe('053-F01 요청 → 검토 → 승인 → 진행 현황', () => {
  test('검증 안내 → 한 번만 접수(검토 중) → 수락 결과가 서랍·자동화·진행 현황으로 이어진다', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const company = uniq('여정브랜드')

    // 1) 빈 폼: 필드별 한국어 안내(올바른 조사) + 첫 오류 칸으로 포커스
    await page.goto('/apply')
    await page.getByRole('button', { name: '캠페인 요청 보내기' }).click()
    await expect(page.getByLabel('회사·브랜드명')).toBeFocused()
    for (const message of ['회사·브랜드명을 입력해 주세요.', '제품 페이지 주소를 입력해 주세요.', '월 예산을 입력해 주세요.', '최소 인플루언서 수를 입력해 주세요.']) {
      await expect(page.getByText(message, { exact: true })).toBeVisible()
    }
    await expect(page.getByText(new RegExp(`^개인정보 수집·이용에 동의해야 요청을 보낼 수 있${END}\\.$`))).toBeVisible()

    // 2) 숫자 칸: "300만원" 은 3,000,000 으로, 붙여 넣은 소수는 몰래 자릿수를 바꾸지 않고 검증이 안내
    await fillApplyForm(page, company)
    const budget = page.getByLabel('월 예산(원)')
    await expect(budget).toHaveValue('3,000,000')
    await expect(page.getByLabel('가격(원)')).toHaveValue('32,000')
    await budget.fill('')
    await budget.focus()
    await page.evaluate(() => navigator.clipboard.writeText('1500000.50'))
    await page.keyboard.press('ControlOrMeta+V')
    await expect(budget).toHaveValue('1,500,000.5')
    await page.getByLabel('제품명').focus()
    await expect(page.getByText('월 예산은 정수로 입력해 주세요.')).toBeVisible()
    await budget.fill('3000000')
    await expect(budget).toHaveValue('3,000,000')

    // 3) 개인정보 동의 후 같은 순간에 세 번 눌러도 요청은 하나
    await page.getByLabel(/개인정보 수집·이용에 동의해요/).check()
    await page.getByRole('button', { name: '캠페인 요청 보내기' }).evaluate((b: HTMLButtonElement) => {
      b.click()
      b.click()
      b.click()
    })
    await expect(page).toHaveURL(/\/track\/[A-Za-z0-9_-]{16,}$/)
    const token = page.url().split('/track/')[1]
    // 진행 현황 화면의 문구는 그 화면 담당이 해요체로 옮기는 중이라 두 표현을 다 받습니다.
    await expect(page.getByRole('heading', { name: /요청이 접수되었습니다|요청을 받았어요/ })).toBeVisible()
    await expect(page.getByRole('heading', { name: /운영팀이 검토 중입니다|운영팀이 검토하고 있어요/ })).toBeVisible()
    await expect.poll(() => countRequests(page.request, company)).toBe(1)

    // 진행 현황 링크 복사
    await page.getByRole('button', { name: '링크 복사' }).click()
    await expect(page.getByRole('button', { name: new RegExp(`^복사했${END}$`) })).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url())

    // 4) 운영자: 요청 검토 검색 → 서랍 → 수락(확인 버튼을 두 번 눌러도 내 수락이 '이미 처리됨'으로 보이지 않음)
    await page.goto(`/admin/requests?q=${encodeURIComponent(company)}`)
    const row = page.getByRole('row').filter({ hasText: company })
    await expect(row).toHaveCount(1)
    await expect(row.getByText(REVIEWING, { exact: true })).toBeVisible()
    await row.getByRole('link', { name: /상세 보기/ }).click()
    const drawer = page.getByRole('dialog').filter({ hasText: company })
    // 검토 체크리스트(기다린 시간 + 확인 항목)
    await expect(drawer.getByText(/째 기다리는 중/)).toBeVisible()
    await drawer.getByRole('button', { name: `${ACCEPT}하기`, exact: true }).click()
    const confirm = page.getByRole('dialog', { name: new RegExp(`요청을 ${ACCEPT}할까요`) })
    await confirm.getByLabel('검토 메모 (선택)').fill('e2e 검수 메모')
    await confirm.getByRole('button', { name: `${ACCEPT}하고 캠페인 만들기` }).evaluate((b: HTMLButtonElement) => {
      b.click()
      b.click()
    })
    await expect(drawer.getByText(`${ACCEPT}했어요`, { exact: true })).toBeVisible()
    await expect(drawer.getByText('이미 처리된 요청')).toHaveCount(0)
    // 서랍에서 처리하면 결과는 서랍 안에 — 오른쪽 아래 알림이 서랍 버튼을 가리지 않음
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    await expect(drawer.getByRole('link', { name: '캠페인 열기' })).toBeVisible()
    // 활동 기록(서버 문구): 받침에 맞는 조사(을/를) — '을(를)' 이 아님
    await expect(drawer.getByText(new RegExp(`요청 REQ-\\d+(을|를) (승인|${ACCEPT})했${END}\\. 메모: e2e 검수 메모`))).toBeVisible()

    // 5) 자동화 실패 링크는 이 캠페인의 실패 목록으로 (필터 적용)
    const failLink = drawer.getByRole('link', { name: /자동화 실패 \d+건 확인/ })
    await expect(failLink).toBeVisible()
    await failLink.click()
    await expect(page).toHaveURL(/\/admin\/automation\?.*campaign_id=\d+/)
    await expect(page.getByText(company).first()).toBeVisible()
    const jobRows = page.locator('tbody tr')
    await expect(jobRows.first()).toBeVisible()
    for (const text of await jobRows.allInnerTexts()) expect(text).toContain(company)

    // 6) 참여 인플루언서를 붙이고 단계를 옮기면 광고주 진행 현황에 이어진다
    const detail = (await (await page.request.get(`/api/public/requests/${token}`)).json()) as { status: string; campaign: { code: string } | null }
    expect(detail.status).toBe('approved')
    const campaignId = Number(detail.campaign!.code.replace(/\D/g, ''))
    const influencers = (await (await page.request.get('/api/admin/influencers?page_size=3')).json()) as { items: Array<{ id: number }> }
    const add = await page.request.post(`/api/admin/campaigns/${campaignId}/participants`, { data: { influencer_ids: influencers.items.slice(0, 3).map((i) => i.id) } })
    expect(add.ok()).toBeTruthy()
    const added = (await add.json()) as { participants: Array<{ id: number }> }
    expect((await page.request.patch(`/api/admin/participations/${added.participants[0].id}`, { data: { stage: 'shipped' } })).ok()).toBeTruthy()
    expect((await page.request.patch(`/api/admin/participations/${added.participants[1].id}`, { data: { stage: 'dropped' } })).ok()).toBeTruthy()

    await page.goto(`/track/${token}`)
    await expect(page.getByRole('heading', { name: new RegExp(`요청이 (승인되었습니다|${ACCEPT}됐어요)`) })).toBeVisible()
    await expect(page.getByText('캠페인 참여 현황')).toBeVisible()
    await expect(page.getByText('참여 인플루언서 (2명 · 중단 1명 별도)')).toBeVisible()
    await expect(page.getByText(new RegExp(`인플루언서 섭외를 시작했${END}\\. \\(현재 2명 참여\\)`))).toBeVisible()
    await expect(page.locator('[aria-current=step]')).toContainText('제품 발송')
    // 내부 메모는 광고주 화면에 나오지 않는다
    await expect(page.getByText('e2e 검수 메모')).toHaveCount(0)
  })
})

test.describe('053-F01 반려 · 두 탭 충돌', () => {
  test('한 탭에서 반려한 요청을 다른 탭에서 수락하면 서버의 409 사유가 보이고 최신 상태로 바뀐다', async ({ page, context }) => {
    const req = await createRequest(page.request, { company_name: uniq('두탭브랜드') })
    const other = await context.newPage()
    await page.goto(`/admin/requests/${req.id}`)
    await other.goto(`/admin/requests/${req.id}`)
    const drawerA = page.getByRole('dialog')
    const drawerB = other.getByRole('dialog')
    await expect(drawerA.getByRole('button', { name: `${DECLINE}하기`, exact: true })).toBeVisible()
    await expect(drawerB.getByRole('button', { name: `${ACCEPT}하기`, exact: true })).toBeVisible()

    // A: 빠른 선택 사유 + 직접 입력, 눌린 사유를 다시 누르면 빠진다
    await drawerA.getByRole('button', { name: `${DECLINE}하기`, exact: true }).click()
    const reject = page.getByRole('dialog', { name: new RegExp(`요청 ${DECLINE}`) })
    const reason = reject.getByLabel(`${DECLINE} 사유`)
    await reject.getByRole('button', { name: `${DECLINE}하기` }).click()
    await expect(reject.getByText(/(거절|반려) 사유는 2자 이상 입력해 주세요\./)).toBeVisible()
    await expect(reason).toBeFocused()
    await reason.fill('인원을 5명 내외로 조정해 주세요.')
    const presetText = REJECTION_REASON_PRESETS[2]
    const preset = reject.getByRole('button', { name: presetText })
    await preset.click()
    await expect(preset).toHaveAttribute('aria-pressed', 'true')
    await expect(reason).toHaveValue(`인원을 5명 내외로 조정해 주세요. ${presetText}`)
    await preset.click()
    await expect(preset).toHaveAttribute('aria-pressed', 'false')
    await expect(reason).toHaveValue('인원을 5명 내외로 조정해 주세요.')
    await preset.click()
    await reject.getByRole('button', { name: `${DECLINE}하기` }).click()
    await expect(drawerA.getByText(`${DECLINE}했어요`, { exact: true })).toBeVisible()
    // 사라진 '반려하기' 버튼 대신 결과 안내로 포커스가 옮겨진다(키보드 사용자가 위치를 잃지 않게)
    await expect(drawerA.getByRole('status').filter({ hasText: `${DECLINE}했어요` })).toBeFocused()

    // B(오래된 화면): 수락 시도 → 409 사유를 서랍 안에 보여 주고 최신 상태(반려)로 새로 고침
    await drawerB.getByRole('button', { name: `${ACCEPT}하기`, exact: true }).click()
    await other.getByRole('dialog', { name: new RegExp(`요청을 ${ACCEPT}할까요`) }).getByRole('button', { name: `${ACCEPT}하고 캠페인 만들기` }).click()
    await expect(drawerB.getByText(new RegExp(`이미 '${DECLINE}' 처리된 요청이라 (승인|${ACCEPT})할 수 없`))).toBeVisible()
    await expect(drawerB.getByText('아래는 새로 불러온 최신 상태예요.')).toBeVisible()
    await expect(drawerB.getByText(`인원을 5명 내외로 조정해 주세요. ${presetText}`, { exact: true })).toBeVisible()
    await expect(drawerB.getByRole('button', { name: `${ACCEPT}하기`, exact: true })).toHaveCount(0)

    // 광고주 진행 현황에 사유 그대로 (진행 현황 화면의 제목 문구는 그 화면 담당 — 여기서는 사유와 다시 요청 링크만 봅니다)
    await page.goto(`/track/${req.tracking_token}`)
    await expect(page.getByText(`인원을 5명 내외로 조정해 주세요. ${presetText}`, { exact: true })).toBeVisible()
    await expect(page.getByRole('main').locator('a[href="/apply"]').first()).toBeVisible()
  })

  test('겹친 대화상자에서 Esc 는 맨 위 한 겹만 닫는다', async ({ page }) => {
    const req = await createRequest(page.request, { company_name: uniq('ESC브랜드') })
    await page.goto(`/admin/requests/${req.id}`)
    const drawer = page.getByRole('dialog')
    await drawer.getByRole('button', { name: `${DECLINE}하기`, exact: true }).click()
    await expect(page.getByRole('dialog', { name: new RegExp(`요청 ${DECLINE}`) })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: new RegExp(`요청 ${DECLINE}`) })).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await expect(page.getByRole('button', { name: `${DECLINE}하기`, exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page).toHaveURL(/\/admin\/requests$/)
  })
})

test.describe('053-F01 요청 검토 — 페이지·검색·주소', () => {
  test('30건이 넘는 요청을 나눠 보고, 코드·여러 형식으로 찾고, 없으면 안내한다', async ({ page }) => {
    const tag = uniq('페이지')
    const created: Array<{ code: string; id: number }> = []
    for (let i = 1; i <= 32; i++) created.push(await createRequest(page.request, { company_name: `${tag}-${String(i).padStart(2, '0')}` }))

    await page.goto(`/admin/requests?q=${encodeURIComponent(tag)}`)
    await expect(page.getByText('32건 중 1–20')).toBeVisible()
    await expect(page.getByRole('row').filter({ hasText: tag })).toHaveCount(20)
    // 먼저 들어온 요청부터
    await expect(page.getByRole('row').filter({ hasText: tag }).first()).toContainText(created[0].code)
    await page.getByRole('button', { name: '다음' }).click()
    await expect(page).toHaveURL(/page=2/)
    await expect(page.getByText('32건 중 21–32')).toBeVisible()
    await expect(page.getByRole('row').filter({ hasText: tag })).toHaveCount(12)
    await page.goBack()
    await expect(page.getByText('32건 중 1–20')).toBeVisible()

    // 코드 검색: 띄어 쓴 형식도 찾고, 코드가 맞는 요청 하나만
    const target = created[30]
    const search = page.getByRole('searchbox', { name: /요청 검색/ })
    await search.fill(target.code.replace('-', ' '))
    await expect(page.getByRole('row').filter({ hasText: target.code })).toHaveCount(1)
    await expect(page.getByText(/검색 결과 1건/)).toBeVisible()

    // 특수문자·없는 검색어 → 도움말과 함께 빈 결과
    await search.fill(`${tag}<img src=x onerror=alert(1)>`)
    await expect(page.getByText(new RegExp(`에 맞는 ${REVIEWING} 요청이 없어요`))).toBeVisible()
    await expect(page.getByText(/REQ 코드\(예: REQ-0003\)로 찾을 수 있어요/)).toBeVisible()
    await page.getByRole('button', { name: '검색 지우기' }).first().click()
    await expect(search).toHaveValue('')

    // 주소: 없는 번호·잘못된 형식·코드 주소 — 제목('찾을 수 없어요')을 본문에서 되풀이하지 않고 왜 없는지 한 줄
    await page.goto('/admin/requests/999999')
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('요청을 찾을 수 없어요')
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('주소가 바뀌었거나 지워진 요청이에요.')
    await expect(page.getByRole('dialog').getByText(/요청 REQ-999999를 찾을 수 없/)).toHaveCount(0)
    await page.getByRole('button', { name: '요청 목록으로 돌아가기' }).click()
    await expect(page).toHaveURL(/\/admin\/requests$/)
    await page.goto('/admin/requests/abc')
    await expect(page.getByRole('dialog').getByText(/잘못된 주소(입니다|예요)\./)).toBeVisible()
    await page.goto(`/admin/requests/${target.code}`)
    await expect(page).toHaveURL(new RegExp(`/admin/requests/${target.id}$`))
    await expect(page.getByRole('dialog')).toContainText(target.code)
  })

  test('광고주 진행 현황: 없는·잘못된 조회 주소는 새 요청 안내를 보여 준다', async ({ page }) => {
    for (const token of ['AAAAAAAAAAAAAAAAAAAAAAAA', 'short', '%3Cscript%3E']) {
      await page.goto(`/track/${token}`)
      await expect(page.getByText(new RegExp(`^요청을 찾을 수 없${END}$`)).first()).toBeVisible()
      await expect(page.getByRole('link', { name: '새 캠페인 요청하기' })).toHaveAttribute('href', '/apply')
    }
  })

  /**
   * 예전 첫 화면(053 범위 표·'요청 폼 열기'·'콘솔 열기')은 simfle 첫 페이지로 바뀌었습니다. 이제 첫 페이지의 입구는 '상담 신청'과
   * 바닥글의 '운영 콘솔'이고, 광고주 요청 폼(/apply)은 운영 콘솔(요청 검토 머리의 '광고주 요청 폼')과 진행 현황 화면에서 엽니다.
   * 그래서 '/'의 /apply 링크 대신 — 요청 폼이 따로 열리는지, 운영자가 요청 검토 화면에서 폼을 열 수 있는지, 공개 화면에 기능 번호가 없는지를 봅니다.
   */
  test('입구: 요청 폼은 따로 열리고, 요청 검토 머리에서 폼을 연다 — 공개 화면에 기능 번호 없음', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('body')).not.toContainText(/053-F0\d/)

    await page.goto('/apply')
    await expect(page.getByRole('button', { name: '캠페인 요청 보내기' })).toBeVisible()

    await page.goto('/admin/requests')
    const form = page.getByRole('main').getByRole('link', { name: '광고주 요청 폼' })
    await expect(form).toHaveAttribute('href', '/apply')
    await expect(form).toHaveAttribute('target', '_blank')
  })
})
