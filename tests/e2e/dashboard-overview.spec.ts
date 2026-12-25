/**
 * 운영 홈 · 설정(연동 상태) — 핵심 여정 e2e (데스크톱)
 *  - 오늘 할 일 · 메뉴 배지 숫자가 각 화면(요청 검토 탭)과 같고, 수락하면 함께 바뀐다.
 *  - 핵심 지표는 오늘 할 일과 같은 숫자를 되풀이하지 않고(캠페인·참여·게시 확인·접수), 맞는 화면으로 간다.
 *  - 메일·자동화는 메뉴에 없고, 오늘 할 일에서 그 화면으로 들어간다. 콘텐츠 검수 할 일은 검수할 캠페인만 거른 화면으로 간다.
 *  - 상태 이름은 대상 화면의 탭과 같은 말을 쓰고, 링크는 맞는 화면·탭으로 간다.
 *  - 최근 활동은 최신순이며 행 어디를 눌러도 대상 화면으로 가고, '전체 보기'는 대상별로 거른다.
 *  - 연동 상태는 실제 설정을 그대로 보여 주고, 비밀값(SMTP 계정·비밀번호 등)은 화면·API 어디에도 없다.
 *
 * 다른 spec 이 먼저 돌아도 통과하도록 고유한 이름으로 데이터를 만들고, 전역 건수 대신 "화면끼리 같은지 / 1 줄었는지"를 봅니다.
 * 공개 요청 API 는 X-Forwarded-For 를 바꿔 보내 요청 제한(10분 20건)에 걸리지 않게 합니다.
 */
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { EMAIL_STATUS_LABEL, PARTICIPATION_STAGE_LABEL, REQUEST_STATUS_LABEL } from '../../shared/domain'

/** 상태 이름은 용어 사전 라벨 상수를 그대로 씁니다(라벨이 바뀌어도 화면과 같은 말로 확인). */
const REVIEWING = REQUEST_STATUS_LABEL.reviewing
const ACCEPT = REQUEST_STATUS_LABEL.approved
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const uniq = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
let ipSeq = Math.floor(Math.random() * 200)
const forwardedFor = () => ({ 'x-forwarded-for': `10.${Math.floor(Math.random() * 250)}.${ipSeq++ % 250}.${Math.floor(Math.random() * 250) + 1}` })

async function createRequest(request: APIRequestContext, company: string) {
  const res = await request.post('/api/public/requests', {
    data: {
      company_name: company,
      contact_name: '정대시',
      phone: '010-4567-8901',
      email: 'qa-dashboard@example.com',
      product_name: `${company} 수분크림`,
      product_url: 'https://example.com/products/qa-dashboard',
      price: 19000,
      monthly_budget: 2_000_000,
      min_influencers: 8,
      category: '뷰티',
      privacy_agreed: true,
    },
    headers: forwardedFor(),
  })
  expect(res.status(), await res.text()).toBe(201)
  const body = (await res.json()) as { code: string }
  return { code: body.code, id: Number(body.code.replace(/\D/g, '')) }
}

const sidebar = (page: Page) => page.getByRole('navigation', { name: '운영자 메뉴' })

/** 왼쪽 메뉴 배지 숫자 (없으면 0) */
async function badge(page: Page, label: string): Promise<number> {
  const link = sidebar(page).getByRole('link', { name: new RegExp(`^${label}`) })
  const pill = link.locator('span.tabular')
  return (await pill.count()) ? Number(await pill.textContent()) : 0
}

/** 할 일·핵심 지표 링크의 숫자 — aria-label '검토 중 요청 4건 — …' */
async function linkValue(card: Locator): Promise<number> {
  const label = (await card.getAttribute('aria-label')) ?? ''
  const m = label.match(/ (\d[\d,]*)(건|개|명)/)
  expect(m, label).not.toBeNull()
  return Number(m![1].replace(/,/g, ''))
}

const kpiRegion = (page: Page) => page.getByRole('region', { name: '핵심 지표', exact: true })
/** 핵심 지표 링크 — '핵심 지표' 영역(이름 정확히 일치) 안에서, 이름 뒤에 바로 숫자가 오는 줄 하나만 ('모집·진행 중 캠페인 3개 — …') */
/** 오늘 할 일 줄 — 이름 뒤에 숫자, 끝에 동사('… · 검토하기', '… · 다시 실행하기') */
const todoRow = (page: Page, name: string) => page.getByRole('link', { name: new RegExp(`^${esc(name)} \\d[\\d,]*(건|명) — .* · [^·]+$`) })

const home = (page: Page) => page.getByRole('heading', { level: 1, name: '홈' })

test.describe('운영 홈', () => {
  test(`${REVIEWING} 요청 수가 오늘 할 일·메뉴 배지·요청 검토 탭에서 같고(핵심 지표에는 되풀이하지 않음), ${ACCEPT}하면 모두 1씩 줄어든다`, async ({ page, request }) => {
    const company = uniq('대시QA')
    const created = await createRequest(request, company)

    await page.goto('/admin')
    await expect(home(page)).toBeVisible()
    await expect(page).toHaveTitle('홈 · simfle')
    const row = todoRow(page, `${REVIEWING} 요청`)
    await expect(row).toBeVisible()
    const before = await linkValue(row)
    expect(before).toBeGreaterThan(0)
    // 같은 숫자를 두 번 보이지 않는다 — '오늘 할 일'에만 있고, 핵심 지표에는 할 일 항목(검토 중 요청·자동화 실패·메일)이 없다
    await expect(page.getByRole('link', { name: new RegExp(`^${esc(REVIEWING)} 요청 ${before}건 — `) })).toHaveCount(1)
    // 핵심 지표 카드는 요약만 보여 주고 누를 수 없습니다(들어간 화면 숫자와 달라 보이지 않게)
    await expect(kpiRegion(page).getByRole('link')).toHaveCount(0)
    for (const name of [`${REVIEWING} 요청`, '자동화 실패', `${EMAIL_STATUS_LABEL.draft} 메일`, `메일 ${EMAIL_STATUS_LABEL.draft}`]) {
      await expect(kpiRegion(page).getByText(name, { exact: false })).toHaveCount(0)
    }
    expect(await badge(page, '요청')).toBe(before)
    // 오늘 할 일 머리의 합계 = 행마다 붙은 건수의 합
    const todo = page.getByRole('heading', { level: 2, name: '오늘 할 일' }).locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]')
    const counts = await todo.locator('ul > li a').evaluateAll((els) => els.map((e) => Number((e.getAttribute('aria-label') ?? '').match(/ (\d[\d,]*)(건|명)/)?.[1]?.replace(/,/g, '') ?? 0)))
    await expect(todo.getByText(new RegExp(`모두 ${counts.reduce((a, b) => a + b, 0).toLocaleString('ko-KR')}건`))).toBeVisible()

    // 오늘 할 일 → 요청 검토 화면 '검토 중' 탭 (같은 이름·같은 수)
    await row.click()
    await expect(page).toHaveURL(/\/admin\/requests$/)
    await expect(page.getByRole('heading', { level: 1, name: '요청 검토', exact: true })).toBeVisible()
    await expect(page).toHaveTitle('요청 검토 · simfle')
    await expect(page.getByRole('tab', { name: new RegExp(`^${esc(REVIEWING)}\\s*${before}$`), selected: true })).toBeVisible()

    // 요청 검토 화면에서 내 요청을 수락
    await page.getByRole('searchbox', { name: /요청 검색/ }).fill(company)
    await page.getByRole('button', { name: `${created.code} ${ACCEPT}하기` }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: `${ACCEPT}하고 캠페인 만들기` }).click()
    await expect(dialog).toBeHidden()
    // 메뉴 배지는 화면을 옮기지 않아도 바로 줄어든다
    await expect.poll(() => badge(page, '요청')).toBe(before - 1)

    // 홈으로 돌아오면 오늘 할 일도 같은 수(0이면 줄이 사라짐), 최근 활동 맨 위에는 방금 연 캠페인 기록
    await sidebar(page).getByRole('link', { name: '홈', exact: true }).click()
    await expect(home(page)).toBeVisible()
    if (before - 1 > 0) await expect.poll(() => linkValue(todoRow(page, `${REVIEWING} 요청`))).toBe(before - 1)
    else await expect(todoRow(page, `${REVIEWING} 요청`)).toHaveCount(0)
    const feed = page.getByRole('main').locator('ol').first()
    await expect(feed.getByText(new RegExp(`요청 ${created.code}[을를] ${ACCEPT}했`))).toBeVisible()
    await expect(feed.locator('li').filter({ hasText: company }).filter({ hasText: /개설했|만들었/ }).first()).toBeVisible()
  })

  test('오늘 할 일은 맞는 화면과 탭으로 가고(핵심 지표는 누를 수 없음), 할 일 제목은 그 탭 이름과 같다', async ({ page, request }) => {
    await createRequest(request, uniq('링크QA'))
    // 검토 대기 메일 1건(직접 작성 초안)
    const draft = await request.post('/api/admin/emails', { data: { to_email: 'qa-dash-link@example.com', subject: uniq('대시 링크 확인 '), body: '본문입니다.' } })
    expect(draft.status(), await draft.text()).toBe(201)

    await page.goto('/admin')
    // 핵심 지표 카드는 링크가 아닙니다
    await expect(kpiRegion(page).getByRole('link')).toHaveCount(0)
    const S = PARTICIPATION_STAGE_LABEL

    // 오늘 할 일 '자동화 실패' → 자동화 실패 추적(실패 탭) — 메일·자동화는 메뉴에 없으므로 홈이 입구다
    await todoRow(page, '자동화 실패').click()
    await expect(page).toHaveURL(/\/admin\/automation\?status=failed$/)
    await expect(page.getByRole('heading', { level: 1, name: /^자동화 실패 추적$/ })).toBeVisible()
    await page.goBack()
    await expect(home(page)).toBeVisible()

    // 오늘 할 일 '콘텐츠 검수 단계 참여자' → 검수할 참여자가 있는 캠페인만 거른 화면(캠페인이 하나면 그 캠페인의 콘텐츠 검수 열)
    const review = todoRow(page, `${S.content_review} 단계 참여자`)
    if (await review.count()) {
      await expect(review).toHaveAttribute('href', /stage=content_review/)
      await review.click()
      if (/\/admin\/campaigns\?/.test(page.url())) {
        await expect(page.getByRole('button', { name: `${S.content_review} 대기만`, pressed: true })).toBeVisible()
      } else {
        await expect(page.getByRole('heading', { level: 3, name: `5. ${S.content_review}` })).toBeInViewport()
      }
      await page.goBack()
      await expect(home(page)).toBeVisible()
    }

    // 오늘 할 일 '초안 메일' → 메일 화면의 '초안' 탭
    const todo = page.getByRole('link', { name: new RegExp(`^${esc(EMAIL_STATUS_LABEL.draft)} 메일 \\d+건 — `) })
    await expect(todo).toBeVisible()
    await todo.click()
    await expect(page).toHaveURL(/\/admin\/emails\?tab=draft$/)
    await expect(page.getByRole('tab', { selected: true })).toContainText(EMAIL_STATUS_LABEL.draft)

    // 오늘 할 일 '검토 중 요청' → 요청 검토 화면 '검토 중' 탭
    await page.goBack()
    await page.getByRole('link', { name: new RegExp(`^${esc(REVIEWING)} 요청 \\d+건 — .* · 검토하기$`) }).click()
    await expect(page).toHaveURL(/\/admin\/requests$/)
    await expect(page.getByRole('tab', { selected: true })).toContainText(REVIEWING)

    // 연동 상태 바로가기 → 설정의 '연동 상태' 탭
    await page.goBack()
    await page.getByRole('link', { name: '연동 상태 보기' }).first().click()
    await expect(page.getByRole('heading', { level: 1, name: '설정' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: '설정 메뉴' }).getByRole('link', { name: '연동 상태' })).toHaveAttribute('aria-current', 'page')
  })

  test('최근 활동은 새 기록이 맨 위에 오고, 행 어디를 눌러도 대상 화면이 열리며, 전체 보기는 대상별로 거른다', async ({ page, request }) => {
    const company = uniq('활동QA')
    const created = await createRequest(request, company)

    await page.goto('/admin')
    const feed = page.getByRole('main').locator('ol').first()
    const first = feed.locator('li').first()
    await expect(first).toContainText(company)
    await expect(first.getByRole('link', { name: created.code })).toBeVisible()
    // 메시지 글자 부분을 눌러도(행 전체가 링크 영역) 요청 상세가 열린다
    const msg = first.locator('p').first()
    const box = (await msg.boundingBox())!
    await page.mouse.click(box.x + 20, box.y + box.height / 2)
    await expect(page).toHaveURL(new RegExp(`/admin/requests/${created.id}$`))
    await expect(page.getByRole('dialog')).toContainText(`${company} 수분크림`)

    await page.goto('/admin')
    await page.getByRole('button', { name: '전체 보기' }).click()
    const drawer = page.getByRole('dialog', { name: '활동 기록' })
    await expect(drawer).toBeVisible()
    await expect(drawer.locator('li').first()).toContainText(company)
    await drawer.getByRole('tab', { name: '요청' }).click()
    await expect(drawer.getByRole('tab', { name: '요청', selected: true })).toBeVisible()
    await expect(drawer.locator('li').first()).toContainText(company)
    // 요청 탭에는 요청 기록만 (대상 링크가 모두 REQ- 코드)
    const labels = await drawer.locator('li a').allTextContents()
    expect(labels.length).toBeGreaterThan(0)
    for (const l of labels) expect(l).toMatch(/^REQ-\d{4,}$/)
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
  })

  test('XSS 처럼 보이는 이름은 글자 그대로 보이고 실행되지 않는다', async ({ page, request }) => {
    const marker = uniq('xss')
    const company = `<img src=x onerror="window.__xss_${marker}=1">${marker}`
    await createRequest(request, company)
    let dialogs = 0
    page.on('dialog', (d) => {
      dialogs++
      void d.dismiss()
    })
    await page.goto('/admin')
    const feed = page.getByRole('main').locator('ol').first()
    await expect(feed.locator('li').first()).toContainText(`<img src=x onerror="window.__xss_${marker}=1">`)
    expect(await page.evaluate((m) => (window as unknown as Record<string, unknown>)[`__xss_${m}`], marker)).toBeUndefined()
    expect(await page.locator('main img[src="x"]').count()).toBe(0)
    expect(dialogs).toBe(0)
  })
})

/** 설정 항목의 '자세히'(접힌 기술 상세)를 펼칩니다. */
async function openDetails(page: Page, id: string) {
  const details = page.locator(`#${id} details`).first()
  if (!(await details.evaluate((el) => (el as HTMLDetailsElement).open))) await details.locator('summary').click()
  await expect(details).toHaveAttribute('open', '')
}

test.describe('설정 · 연동 상태', () => {
  /** 이 실행의 서버에 넣었을 수 있는 비밀값 (넣지 않았으면 빈 목록) */
  const secrets = ['SMTP_USER', 'SMTP_PASS', 'ADMIN_PASSWORD', 'SESSION_SECRET'].map((k) => process.env[k]).filter((v): v is string => !!v && v.length >= 4)

  test('실제 설정(데모 발송·데모 어댑터·DB 구조)을 그대로 보여 주고, 비밀값은 화면·API 어디에도 없다', async ({ page, request }) => {
    const api = await request.get('/api/admin/settings')
    expect(api.status()).toBe(200)
    const text = await api.text()
    const s = JSON.parse(text)
    // 값 대신 설정 여부만 — 키 이름에도 계정·비밀번호가 없다
    const keys: string[] = []
    const walk = (v: unknown) => {
      if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) (keys.push(k.toLowerCase()), walk(x))
    }
    walk(s)
    for (const bad of ['user', 'pass', 'password', 'secret', 'smtp_user', 'smtp_pass']) expect(keys).not.toContain(bad)
    for (const secret of secrets) expect(text).not.toContain(secret)

    await page.goto('/admin/settings')
    await expect(page.getByRole('heading', { level: 1, name: '설정' })).toBeVisible()
    await expect(page).toHaveTitle('연동 상태 · simfle')
    const mail = page.locator('#mail')
    if (s.mail.mode === 'smtp') await expect(mail.getByText('SMTP 발송').first()).toBeVisible()
    else await expect(mail.getByText('데모 발송').first()).toBeVisible()
    // 기술 상세(환경 변수·주소)는 '자세히'에 접혀 있다가 펼치면 보인다
    await expect(mail.getByText('PUBLIC_BASE_URL').first()).toBeHidden()
    await openDetails(page, 'mail')
    await expect(mail.getByText('PUBLIC_BASE_URL').first()).toBeVisible()
    await expect(mail.getByText(s.app.public_base_url).first()).toBeVisible()
    // SMTP 계정은 값 없이 '설정됨/없음'만
    if (s.mail.smtp_auth !== null) await expect(mail.getByText(s.mail.smtp_auth ? /^설정됨 · / : /^없음 · /).first()).toBeVisible()
    // 자동화는 데모 어댑터로 표시, 데이터 버전은 백업 화면과 같은 'DB 구조' 표기
    await expect(page.locator('#automation').getByText('데모 어댑터').first()).toBeVisible()
    await expect(page.locator('#data').getByText(new RegExp(`DB 구조 v${s.data.schema_version}`)).first()).toBeVisible()
    const html = await page.content()
    for (const secret of secrets) expect(html).not.toContain(secret)
  })

  test('다른 화면에서 처리한 결과(행 수)가 다시 열 때 바로 반영된다', async ({ page, request }) => {
    await page.goto('/admin/settings')
    await openDetails(page, 'data')
    const row = page.locator('#data tr').filter({ hasText: 'campaign_requests' })
    await expect(row).toBeVisible()
    const before = Number((await row.locator('td').last().textContent())!.replace(/,/g, ''))
    await createRequest(request, uniq('행수QA'))
    // 다른 화면에 다녀오면(같은 탭) 캐시가 남아 있어도 새로 읽습니다.
    await sidebar(page).getByRole('link', { name: '홈', exact: true }).click()
    await expect(home(page)).toBeVisible()
    await sidebar(page).getByRole('link', { name: '설정', exact: true }).click()
    await openDetails(page, 'data')
    await expect.poll(async () => Number((await row.locator('td').last().textContent())!.replace(/,/g, ''))).toBe(before + 1)
  })
})
