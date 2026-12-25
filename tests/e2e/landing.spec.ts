/**
 * 첫 페이지(랜딩)·블로그·개인정보처리방침
 * - 콘솔 오류 0, 바깥 주소(Google Fonts 등) 요청 0 — 글꼴은 저장소에서 받습니다(운영 CSP font-src 'self').
 * - 첫 화면: 1440x900 에서 왼쪽 글·입력, 오른쪽 분석 대화창(대기 중에는 '예시' 대화). 390px 은 위에서 아래로.
 * - 분석 대화: '/api/analyze' 를 가짜 응답으로 바꿔 파형(읽는 중) → 한 줄씩 → 결과 순서와,
 *   한 줄을 말하는 동안만 파형이 움직이고 줄 사이에는 가라앉는 리듬을 확인합니다.
 * - 모션 줄이기: 파형 없이 결과가 바로 보입니다.
 * - 흐름 띠(브랜드 줄): 멈추기 버튼(이름이 상태를 말함: 흐름 멈추기 ↔ 다시 흐르기) 하나의 상태로 세 줄이 함께 멈추고, 터치 화면은 처음부터 멈춤.
 *   고객 후기·실적 숫자 띠는 실제 값이 없어 숨겨져 있음(예시 후기·예시 수치 문구 0건). 후기를 채우면 띠 4개·버튼 2개로 늘어납니다.
 * - 검색 제외: index.html 의 정적 noindex 가 모든 경로에 걸림. 블로그 각주는 위첨자 링크 + 참고 자료 목록(날 각주 0건).
 * - 390px 가로 넘침 0, 12px 미만 글자 0, 공유 미리보기 메타와 이미지(1200x630).
 */
import { expect, test, type Page } from '@playwright/test'

const MATCHED = {
  matched: true,
  similar: false,
  title: '테스트 수분크림',
  keyword: '수분크림',
  matchedKeywords: ['보습크림'],
  category: '뷰티 › 스킨케어 › 수분크림',
  related: ['시카크림'],
  collectedOn: '2026-10-05',
  stats: { ads: 12, accounts: 7, collab: 3, brand: 4 },
  influencers: [{ handle: '@landing_e2e', brand: '테스트 브랜드', followers: null, keyword: '수분크림' }],
  lockedCount: 2,
}
const FIRST_LINE = '제품 페이지를 읽었습니다. 제품명은 ‘테스트 수분크림’입니다.'
const LAST_LINE = '광고 협업 경험이 있는 인플루언서를 찾았습니다.'

function watchErrors(page: Page) {
  const errors: string[] = []
  const external: string[] = []
  page.on('pageerror', (e) => errors.push(`[pageerror] ${String(e)}`))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('request', (r) => {
    const host = new URL(r.url()).hostname
    if (host !== '127.0.0.1' && host !== 'localhost') external.push(r.url())
  })
  return { errors, external }
}

async function startAnalysis(page: Page) {
  await page.getByLabel('제품 페이지 URL').fill('https://example.com/products/landing-e2e')
  await page.getByRole('button', { name: '무료 분석' }).click()
}

/** 요소 안 글자를 화면의 줄마다 모읍니다(줄바꿈 확인용). */
function lineTexts(el: Element) {
  const byTop = new Map<number, string>()
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    for (let i = 0; i < n.length; i++) {
      const r = document.createRange()
      r.setStart(n, i)
      r.setEnd(n, i + 1)
      const rect = r.getClientRects()[0]
      if (!rect) continue
      const key = Math.round(rect.top / 4)
      byTop.set(key, (byTop.get(key) ?? '') + n.data[i])
    }
  }
  return [...byTop.values()].map((t) => t.trim())
}

test('첫 페이지가 콘솔 오류·바깥 글꼴 요청 없이 열리고, 브랜드 줄 글꼴을 저장소에서 받는다', async ({ page }) => {
  const { errors, external } = watchErrors(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('광고 중인 인플루언서')
  await expect(page).toHaveTitle('simfle — 제품 URL로 광고 중인 인플루언서 찾기')
  // 머리글 로고는 텍스트가 아닌 워드마크(SVG) 링크
  const home = page.getByRole('banner').getByRole('link', { name: 'simfle 홈' })
  await expect(home).toHaveAttribute('href', '/')
  await expect(home.locator('svg[aria-label="simfle"]')).toBeVisible()
  await expect(page.getByRole('contentinfo').locator('svg[aria-label="simfle"]')).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expect
    .poll(() =>
      page.evaluate(async () => {
        await document.fonts.ready
        return [...document.fonts].filter((f) => f.family.replace(/['"]/g, '') === 'Black Han Sans').map((f) => f.status)
      }),
    )
    .toContain('loaded')
  expect(external, external.join('\n')).toEqual([])
  expect(errors, errors.join('\n')).toEqual([])
})

test('첫 화면(1440x900): 왼쪽 글·입력, 오른쪽 분석 대화창이 한 화면에 — 대기 중에는 멈춘 예시 대화, 390px 은 위에서 아래로', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => document.fonts.ready)
  const h1 = page.getByRole('heading', { level: 1 })
  const log = page.getByRole('log', { name: 'simfle 분석 대화' })
  await expect(log).toBeVisible()
  const hb = (await h1.boundingBox())!
  const lb = (await log.boundingBox())!
  expect(lb.x, '대화창은 제목 오른쪽 열').toBeGreaterThan(hb.x + hb.width)
  expect(lb.y + lb.height, '대화창이 첫 화면(900) 안').toBeLessThanOrEqual(900)
  // 제목은 고른 줄바꿈 — 마지막 줄에 '찾습니다'만 남지 않음
  const lines = await h1.evaluate(lineTexts)
  expect(lines.length, lines.join(' / ')).toBeLessThanOrEqual(3)
  expect(lines.at(-1), lines.join(' / ')).not.toBe('찾습니다')
  // 대기: '예시' 배지를 단 예시 대화(아래 예시 결과와 같은 값), 파형은 멈춘 모양(움직임 표시 없음)
  const example = log.locator('[data-example]')
  await expect(example.getByText('예시', { exact: true })).toBeVisible()
  await expect(example.getByText('분석 완료')).toBeVisible()
  await expect(example).toContainText('한국에서 ‘수분크림’ Meta 광고를 집행한 계정 171개를 확인했습니다.')
  await expect(log.locator('[data-active]')).toHaveCount(0)

  // 390px: 위에서 아래로 — 입력 아래에 대화창, 무료 분석 버튼은 URL 칸과 오른쪽 끝이 맞음
  await page.setViewportSize({ width: 390, height: 844 })
  const form = page.locator('main form').first()
  const fb = (await form.boundingBox())!
  expect((await log.boundingBox())!.y).toBeGreaterThan(fb.y + fb.height)
  const urlBox = (await page.getByLabel('제품 페이지 URL').boundingBox())!
  const btnBox = (await page.getByRole('button', { name: '무료 분석' }).boundingBox())!
  expect(Math.abs(urlBox.x + urlBox.width - (btnBox.x + btnBox.width))).toBeLessThanOrEqual(1)
  // 머리글은 한 줄(블로그·요금은 바닥글로)
  expect((await page.getByRole('banner').boundingBox())!.height).toBeLessThanOrEqual(80)
})

test('무료 분석: 읽는 동안 파형이 움직이고, 응답 뒤 한 줄씩 말한 다음 결과를 보여 준다', async ({ page }) => {
  const { errors } = watchErrors(page)
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  let body: { url?: string; country?: string } = {}
  await page.route('**/api/analyze', async (route) => {
    body = route.request().postDataJSON()
    await gate
    await route.fulfill({ status: 200, json: MATCHED })
  })
  await page.goto('/')
  await startAnalysis(page)

  const log = page.getByRole('log', { name: 'simfle 분석 대화' })
  // 분석을 시작하면 예시 대화는 새 대화로 바뀝니다.
  await expect(log.locator('[data-example]')).toHaveCount(0)
  // 읽는 중: 대화창 안 simfle 말풍선에 움직이는 파형 + 상태 문구, 버튼은 잠기고 '분석 중'
  await expect(log).toHaveAttribute('data-phase', 'reading')
  await expect(log.getByText('제품 페이지를 읽는 중')).toBeVisible()
  await expect(log.locator('[data-wave] [data-active]')).toHaveCount(1)
  const busyButton = page.getByRole('button', { name: /분석 중/ })
  await expect(busyButton).toBeDisabled()
  await expect(busyButton).toHaveAttribute('aria-busy', 'true')
  expect(body).toMatchObject({ url: 'https://example.com/products/landing-e2e', country: 'KR' })

  release()
  // 한 줄씩: 첫 줄이 보일 때 마지막 줄은 아직 없음
  await expect(log.getByText(FIRST_LINE)).toBeVisible()
  await expect(log.getByText(LAST_LINE)).toHaveCount(0)
  await expect(log.getByText(LAST_LINE)).toBeVisible()

  // 끝: 파형은 가라앉아 멈추고, 결과(실제 응답 값) 영역이 LIVE 표시와 함께 나옵니다.
  await expect(log).toHaveAttribute('data-phase', 'done')
  await expect(log.getByText('분석 완료')).toBeVisible()
  await expect(log.locator('[data-wave] [data-active]')).toHaveCount(0)
  const result = page.locator('#result')
  await expect(result.getByRole('heading', { name: '테스트 수분크림 분석 결과' })).toBeVisible()
  await expect(result.getByText('LIVE')).toBeVisible()
  await expect(result.getByRole('rowheader', { name: '@landing_e2e' })).toBeVisible()
  await expect(page.getByRole('button', { name: '무료 분석' })).toBeEnabled()
  expect(errors, errors.join('\n')).toEqual([])
})

test('무료 분석: 한 줄을 말하는 동안 파형이 움직이고, 줄 사이에는 가라앉는다(말하는 리듬)', async ({ page }) => {
  await page.route('**/api/analyze', (route) => route.fulfill({ status: 200, json: MATCHED }))
  await page.goto('/')
  const log = page.getByRole('log', { name: 'simfle 분석 대화' })
  await expect(log).toBeVisible()
  // 대화창의 (나온 줄 수, 파형 움직임) 바뀜을 차례로 기록합니다.
  await page.evaluate(() => {
    const w = window as unknown as { __rhythm: Array<[number, boolean]> }
    w.__rhythm = []
    const log = document.querySelector('[role="log"]')!
    new MutationObserver(() => {
      const lines = log.querySelectorAll('[data-line]').length
      const active = !!log.querySelector('[data-wave] [data-active]')
      const last = w.__rhythm.at(-1)
      if (!last || last[0] !== lines || last[1] !== active) w.__rhythm.push([lines, active])
    }).observe(log, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-active'] })
  })
  await startAnalysis(page)
  await expect(log).toHaveAttribute('data-phase', 'done')
  await expect(log.getByText('분석 완료')).toBeVisible()
  const seq = await page.evaluate(() => (window as unknown as { __rhythm: Array<[number, boolean]> }).__rhythm)
  // 읽는 중(0줄, 움직임) → 줄 k 가 나오며 움직임 → 줄 k 를 다 말하면 가라앉음 → 다음 줄 … → 마지막 줄 뒤 가라앉은 채 '분석 완료'
  const expected: Array<[number, boolean]> = [[0, true]]
  for (let k = 1; k <= 4; k++) expected.push([k, true], [k, false])
  expect(seq).toEqual(expected)
})

test('무료 분석: 서버 설정이 없을 때(setup) 설정 안내 대신 방문자용 문구와 상담 신청 링크를 보여 준다', async ({ page }) => {
  await page.route('**/api/analyze', (route) =>
    route.fulfill({ status: 503, json: { error: '연동 필요. 무료 분석은 서버에 ANALYZE_IP_SALT가 있어야 요청을 기록합니다.', setup: true } }),
  )
  await page.goto('/')
  await startAnalysis(page)
  const log = page.getByRole('log', { name: 'simfle 분석 대화' })
  // 첫 페이지 대화창은 원본 카피와 같은 합니다체
  await expect(log.getByText('지금은 무료 분석을 쓸 수 없습니다. 상담을 신청하시면 분석해 드립니다.')).toBeVisible()
  await expect(log.getByRole('link', { name: '상담 신청' })).toHaveAttribute('href', '#contact')
  await expect(log).not.toContainText('ANALYZE_IP_SALT')
  await expect(page.getByRole('button', { name: '무료 분석' })).toBeEnabled()
})

test.describe('모션 줄이기', () => {
  test('파형 없이 결과 문장과 결과 영역이 바로 보인다', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.route('**/api/analyze', (route) => route.fulfill({ status: 200, json: MATCHED }))
    await page.goto('/')
    await startAnalysis(page)
    const log = page.getByRole('log', { name: 'simfle 분석 대화' })
    // 한 줄씩 기다리지 않음: 1.2초 리듬이면 4줄에 3.9초가 걸리므로 짧은 제한 시간으로 확인합니다.
    await expect(log.getByText(LAST_LINE)).toBeVisible({ timeout: 1500 })
    await expect(log.getByText(FIRST_LINE)).toBeVisible()
    await expect(log.locator('[data-wave]')).toHaveCount(0)
    await expect(page.locator('#result').getByRole('heading', { name: '테스트 수분크림 분석 결과' })).toBeVisible({ timeout: 1500 })
  })
})

test('상담 신청: 보내는 중 파형 → 접수되면 체크와 완료 문구(실제 API 저장)', async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  let posted: Record<string, unknown> = {}
  await page.route('**/api/consultation', async (route) => {
    posted = route.request().postDataJSON()
    await gate
    await route.continue()
  })
  await page.goto('/')
  const contact = page.locator('#contact')
  await contact.getByLabel(/회사·브랜드명/).fill('랜딩 e2e 브랜드')
  await contact.getByLabel(/담당자 이름/).fill('랜딩 담당')
  await contact.getByLabel(/연락처/).fill('010-1234-5678')
  await contact.getByRole('checkbox').check()
  const formHeight = (await contact.locator('form').boundingBox())!.height
  const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight)
  await contact.getByRole('button', { name: '상담 신청하고 전체 리스트 받기' }).click()
  const sending = contact.getByRole('button', { name: /보내는 중/ })
  await expect(sending).toBeDisabled()
  await expect(sending).toHaveAttribute('aria-busy', 'true')
  release()
  const done = contact.getByRole('status').filter({ hasText: '신청이 접수되었습니다' })
  await expect(done).toBeVisible()
  await expect(contact.getByRole('status').locator('svg path')).toHaveCount(1)
  // 완료 안내는 폼이 차지하던 높이를 그대로 써서 페이지 길이가 줄지 않습니다(위쪽 내용이 끌려 내려오지 않게).
  expect(Math.abs((await done.boundingBox())!.height - formHeight)).toBeLessThanOrEqual(1)
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(pageHeight)
  await expect(done).toBeFocused()
  expect(posted).toMatchObject({ company_name: '랜딩 e2e 브랜드', contact_name: '랜딩 담당', phone: '010-1234-5678', privacy_agreed: true })
})

test('390px: 첫 페이지·블로그·개인정보처리방침이 가로로 넘치지 않고 12px 미만 글자가 없다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  for (const path of ['/', '/blog', '/blog/what-is-simfle', '/privacy']) {
    await page.goto(path)
    await expect(page.locator('h1').first()).toBeVisible()
    await page.waitForLoadState('networkidle')
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow, `${path}: 가로 넘침(px)`).toBeLessThanOrEqual(1)
    // 개인정보처리방침은 공용 레이아웃(머리글·바닥글) 안에 있으므로 본문(article)만 잽니다.
    const scope = path === '/privacy' ? 'main article' : 'body'
    const tiny = await page.evaluate((root) =>
      [...document.querySelectorAll<HTMLElement>(`${root} *`)]
        .filter((el) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()))
        .filter((el) => el.getClientRects().length && parseFloat(getComputedStyle(el).fontSize) < 12)
        .map((el) => el.textContent?.trim().slice(0, 20)),
      scope,
    )
    expect(tiny, `${path}: 12px 미만 글자`).toEqual([])
  }
})

test('탭 제목: 블로그 목록·글·없는 글·개인정보처리방침이 서로 다르다', async ({ page }) => {
  await page.goto('/blog')
  await expect(page).toHaveTitle('블로그 · simfle')
  await page.getByRole('link', { name: /simfle은 어떤 서비스인가요/ }).click()
  await expect(page).toHaveTitle(/^simfle은 어떤 서비스인가요\?.* · simfle$/)
  await expect(page.locator('.sf-prose ol').first()).toBeVisible()
  await page.goto('/blog/no-such-post')
  await expect(page.getByRole('heading', { level: 1, name: '글을 찾지 못했어요' })).toBeVisible()
  await expect(page.getByRole('link', { name: '블로그 목록 보기' })).toHaveAttribute('href', '/blog')
  await expect(page).toHaveTitle('글을 찾지 못했어요 · simfle')
  await page.goto('/privacy')
  await expect(page).toHaveTitle('개인정보처리방침 · simfle')
})

test('예시 후기·실적이 없는 실사용 첫 페이지: 후기 띠·실적 숫자·예시 문구가 보이지 않는다', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#brands-h')).toBeVisible()
  await expect(page.locator('#reviews')).toHaveCount(0)
  await expect(page.getByRole('region', { name: '실적' })).toHaveCount(0)
  for (const text of ['예시 후기', '예시 수치', '[브랜드명]', '[에이전시명]', '누적 캠페인']) await expect(page.getByText(text, { exact: false })).toHaveCount(0)
})

test('흐름 띠: 멈추기 버튼 하나의 상태로 브랜드 줄이 함께 멈추고, 키보드로 다시 흐른다', async ({ page }) => {
  await page.goto('/')
  const flows = page.locator('[data-flow]')
  await expect(flows).toHaveCount(3)
  const states = () => flows.evaluateAll((els) => els.map((el) => getComputedStyle(el).animationPlayState))
  await page.mouse.move(0, 0)
  expect(await states()).toEqual(['running', 'running', 'running'])
  // 띠 머리의 버튼(후기 띠가 생기면 같은 상태의 버튼이 하나 더 생김)
  const stop = page.getByRole('button', { name: '흐름 멈추기' })
  await expect(stop).toHaveCount(1)
  // 이름이 바뀌는 토글이라 aria-pressed 는 쓰지 않습니다(WAI-ARIA APG)
  await expect(stop.first()).not.toHaveAttribute('aria-pressed')
  await stop.first().click()
  await page.mouse.move(0, 0)
  const resume = page.getByRole('button', { name: '다시 흐르기' })
  await expect(resume).toHaveCount(1)
  await expect.poll(states).toEqual(['paused', 'paused', 'paused'])
  // 키보드(Enter)로 다시 흐름
  await resume.last().focus()
  await page.keyboard.press('Enter')
  await page.mouse.move(0, 0)
  await expect(page.getByRole('button', { name: '흐름 멈추기' })).toHaveCount(1)
  await expect.poll(states).toEqual(['running', 'running', 'running'])
})

test.describe('터치 화면', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('흐름 띠는 처음부터 멈춰 있고(옆으로 넘겨 보기), 버튼으로 흐르게 할 수 있다', async ({ page }) => {
    await page.goto('/')
    const flows = page.locator('[data-flow]')
    await expect(flows).toHaveCount(3)
    expect(await flows.evaluateAll((els) => els.map((el) => getComputedStyle(el).animationPlayState))).toEqual(['paused', 'paused', 'paused'])
    await expect(page.getByRole('button', { name: '다시 흐르기' }).first()).toBeVisible()
    // 멈춘 띠는 옆으로 스크롤할 수 있음
    expect(await flows.first().evaluate((el) => getComputedStyle(el.parentElement!).overflowX)).toBe('auto')
  })
})

test('검색 제외: index.html 의 정적 noindex 가 첫 페이지·블로그·개인정보처리방침 모두에 걸린다(JS 없이도)', async ({ page, request }) => {
  const html = await (await request.get('/')).text()
  expect(html).toMatch(/<meta name="robots" content="noindex"\s*\/?>/)
  for (const path of ['/', '/blog', '/blog/influencer-seeding', '/privacy']) {
    await page.goto(path)
    await expect(page.locator('h1').first()).toBeVisible()
    await expect(page.locator('head meta[name="robots"]'), path).toHaveCount(1)
    await expect(page.locator('head meta[name="robots"]'), path).toHaveAttribute('content', 'noindex')
  }
  // 첫 페이지를 떠나도(앱 안 이동) 그대로 남음
  await page.goto('/')
  await page.getByRole('banner').getByRole('link', { name: '블로그' }).click()
  await expect(page).toHaveURL(/\/blog$/)
  await expect(page.locator('head meta[name="robots"]')).toHaveAttribute('content', 'noindex')
})

test('블로그: 각주는 위첨자 링크와 글 끝 참고 자료 목록으로(날 각주 텍스트 0건), 머리글 메뉴·글 끝 상담 신청·이전/다음 글', async ({ page }) => {
  for (const slug of ['seeding-platform-vs-agency', 'meta-ad-library-influencer-search', 'find-influencers-by-product-url', 'influencer-seeding']) {
    await page.goto(`/blog/${slug}`)
    const prose = page.locator('.sf-prose')
    await expect(prose).toBeVisible()
    // 정의 줄 '[n]: https://… "제목"' 이 글자로 보이지 않음
    await expect(prose, slug).not.toContainText(/\[\d+\]:/)
    // 문단·목록에 날 '[n]' 이 남지 않음(위첨자 링크 안의 표시는 제외)
    const raw = await prose.evaluate((el) =>
      [...el.querySelectorAll('p, li')]
        .map((n) => {
          const c = n.cloneNode(true) as HTMLElement
          c.querySelectorAll('sup').forEach((s) => s.remove())
          return c.textContent ?? ''
        })
        .filter((t) => /\[\d+\]/.test(t)).length,
    )
    expect(raw, slug).toBe(0)
    // 위첨자마다 같은 번호의 참고 자료가 있고, 참고 자료는 새 탭 링크
    expect(await prose.locator('sup a[href^="#ref-"]').count(), slug).toBeGreaterThan(0)
    const broken = await prose.evaluate((el) => [...el.querySelectorAll('sup a')].filter((a) => !document.getElementById(a.getAttribute('href')!.slice(1))).length)
    expect(broken, slug).toBe(0)
    const refs = page.getByRole('list', { name: '참고 자료' }).getByRole('link')
    expect(await refs.count(), slug).toBeGreaterThan(0)
    await expect(refs.first()).toHaveAttribute('target', '_blank')
    await expect(refs.first()).toHaveAttribute('rel', /noopener/)
  }
  // 머리글: 첫 페이지와 같은 메뉴(요금·상담 신청은 첫 페이지의 그 자리로)
  const nav = page.getByRole('banner').getByRole('navigation', { name: '주요 메뉴' })
  await expect(nav.getByRole('link', { name: '요금' })).toHaveAttribute('href', '/#pricing')
  await expect(nav.getByRole('link', { name: '상담 신청' })).toHaveAttribute('href', '/#contact')
  // 가장 오래된 글: 이전 글 없이 다음 글만
  const postNav = page.getByRole('navigation', { name: '이전 글과 다음 글' })
  await expect(postNav.getByRole('link')).toHaveCount(1)
  await expect(postNav.getByRole('link')).toContainText('다음 글')
  // 글 끝 상담 신청 → 첫 페이지 상담 폼 자리
  await page.locator('article').getByRole('link', { name: '상담 신청' }).click()
  await expect(page).toHaveURL(/\/#contact$/)
  await expect(page.locator('#contact')).toBeInViewport()
})

test('개인정보처리방침: 상담 신청·무료 분석 항목, 파기·권리·보호책임자·시행일 — 정해지지 않은 값은 확정 시 교체 예정으로 표시', async ({ page }) => {
  await page.goto('/privacy')
  const doc = page.locator('main article')
  await expect(doc.getByText('첫 페이지 상담 신청')).toBeVisible()
  for (const item of ['월 예산', '희망 쇼츠 광고 개수', '문의 내용', '요청 IP 주소의 해시값']) await expect(doc).toContainText(item)
  for (const h of ['파기 절차와 방법', '정보주체의 권리와 행사 방법', '개인정보 보호책임자', '시행일']) await expect(doc.getByRole('heading', { name: h })).toBeVisible()
  // 보호책임자 성명·이메일·전화, 시행일, 무료 분석 기록 보관 기간, 처리 위탁·국외 이전(수탁사·국가)
  await expect(doc.getByText('확정 시 교체 예정')).toHaveCount(7)
})

test('공유 미리보기: og·twitter 메타와 1200x630 이미지, 홈 화면 아이콘', async ({ page, request }) => {
  await page.goto('/')
  const meta = (sel: string) => page.locator(`head meta[${sel}]`)
  await expect(meta('property="og:title"')).toHaveAttribute('content', /simfle/)
  await expect(meta('property="og:description"')).toHaveAttribute('content', /인플루언서/)
  await expect(meta('property="og:image"')).toHaveAttribute('content', 'https://simfle.ai/og/simfle-og.png')
  await expect(meta('property="og:url"')).toHaveAttribute('content', 'https://simfle.ai/')
  await expect(meta('property="og:image:width"')).toHaveAttribute('content', '1200')
  await expect(meta('property="og:image:height"')).toHaveAttribute('content', '630')
  await expect(meta('property="og:locale"')).toHaveAttribute('content', 'ko_KR')
  await expect(meta('property="og:site_name"')).toHaveAttribute('content', 'simfle')
  await expect(meta('name="twitter:card"')).toHaveAttribute('content', 'summary_large_image')
  await expect(page.locator('head link[rel="apple-touch-icon"]')).toHaveAttribute('href', '/icons/apple-touch-icon.png')
  await expect(page.locator('head link[rel="icon"][sizes="32x32"]')).toHaveAttribute('href', '/icons/favicon-32.png')

  const img = await request.get('/og/simfle-og.png')
  expect(img.status()).toBe(200)
  expect(img.headers()['content-type']).toContain('image/png')
  const png = await img.body()
  // PNG 머리(IHDR)의 가로·세로
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630])
})
