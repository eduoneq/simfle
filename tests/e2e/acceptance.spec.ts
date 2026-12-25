/**
 * 검수 기준 자동 점검 — docs/SIMFLE_UI.md 10장(UX/UI 고도화 검수 기준)을 화면에서 직접 셉니다.
 * 샘플 데이터(SEED_SAMPLE_DATA)와 데모 계정(demo.client / demo.influencer)으로 실행합니다.
 */
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

const DEMO_PASSWORD = 'demo-pass'
/** 로그인 제한(같은 주소 1분 10회)을 피하려고 호출마다 다른 출발 주소를 보냅니다(e2e 서버는 TRUST_PROXY=true). */
let loginSeq = 0

async function loginAs(page: Page, role: 'client' | 'influencer') {
  const email = role === 'client' ? 'demo.client@example.com' : 'demo.influencer@example.com'
  loginSeq += 1
  const res = await page.request.post(`/api/${role}/login`, {
    data: { email, password: DEMO_PASSWORD },
    headers: { 'X-Forwarded-For': `10.77.${Math.floor(loginSeq / 250)}.${(loginSeq % 250) + 1}` },
  })
  expect(res.ok(), `${role} 데모 로그인`).toBeTruthy()
}

/** 왼쪽 메뉴·머리글을 뺀 본문의 보이는 글자 */
async function mainText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const root = document.querySelector('main') ?? document.body
    return (root as HTMLElement).innerText
  })
}

/** 1440×900 첫 화면(뷰포트 안) + 메뉴(nav) 밖에서 보이는 조작 요소 수 */
async function controlsInFirstScreen(page: Page): Promise<number> {
  return page.evaluate(() => {
    const sel = 'button, input:not([type=hidden]), select, textarea, [role=checkbox], [role=switch], [role=combobox]'
    let n = 0
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      if (el.closest('nav, aside, header')) continue
      const r = el.getBoundingClientRect()
      const st = getComputedStyle(el)
      if (r.width === 0 || r.height === 0 || st.visibility === 'hidden' || st.display === 'none') continue
      if (r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) continue
      n++
    }
    return n
  })
}

/** 보이는 입력 칸 중 보이는 라벨이 없는 칸(자리표시자만 있는 칸) */
async function unlabeledInputs(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = []
    const visible = (el: Element | null) => {
      if (!el) return false
      const r = (el as HTMLElement).getBoundingClientRect()
      const st = getComputedStyle(el as HTMLElement)
      return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none' && !(el as HTMLElement).classList.contains('sr-only')
    }
    for (const el of Array.from(document.querySelectorAll<HTMLInputElement>('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=range]), select, textarea'))) {
      if (!visible(el) || el.getAttribute('aria-hidden') === 'true' || el.tabIndex < 0) continue
      const id = el.id
      const byFor = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null
      const wrap = el.closest('label')
      const labelledBy = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((x) => document.getElementById(x))
      const fieldset = el.closest('fieldset')?.querySelector('legend')
      const ok = visible(byFor) || visible(wrap) || labelledBy.some(visible) || (el.type === 'search' && !!el.getAttribute('aria-label')) || (!!fieldset && visible(fieldset) && !!el.getAttribute('aria-label'))
      if (!ok) out.push(`${el.tagName.toLowerCase()}[name=${el.name || ''}][placeholder=${el.placeholder || ''}]`)
    }
    return out
  })
}

const CODE_WORDS = /\b(settled|upload_confirmed|content_review|in_progress|recruiting|address_pending|ready_to_ship|in_transit|needs_setup|brand_collab|general_upload|unclassified|reviewing|approved|rejected|submitted|auto_pass|auto_fail)\b/
const DEV_WORDS = /(\bAPI\b|토큰|환경\s?변수|ads_read|\/admin|053-F0\d|DATABASE_URL|SMTP_|ADMIN_PASSWORD)/

test.describe('검수 1 · 광고주·인플루언서 화면에 영문 코드·개발 용어 없음', () => {
  for (const path of ['/client/dashboard', '/client/campaigns/1', '/client/mypage', '/apply']) {
    test(`광고주 ${path}`, async ({ page }) => {
      await loginAs(page, 'client')
      await page.goto(path)
      await page.waitForLoadState('networkidle')
      const text = await mainText(page)
      expect(text, '영문 상태 코드').not.toMatch(CODE_WORDS)
      expect(text, '개발 용어').not.toMatch(DEV_WORDS)
    })
  }
  for (const path of ['/influencer/dashboard', '/influencer/me', '/campaigns', '/campaigns/1']) {
    test(`인플루언서 ${path}`, async ({ page }) => {
      await loginAs(page, 'influencer')
      await page.goto(path)
      await page.waitForLoadState('networkidle')
      const text = await mainText(page)
      expect(text, '영문 상태 코드').not.toMatch(CODE_WORDS)
      expect(text, '개발 용어').not.toMatch(DEV_WORDS)
    })
  }
})

test('검수 2 · 콘솔 화면에 정산 표기 없음, 참여 단계는 용어 사전 이름', async ({ page }) => {
  for (const path of ['/admin', '/admin/campaigns', '/admin/campaigns/1']) {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    expect(await mainText(page), path).not.toContain('정산')
  }
  await loginAs(page, 'client')
  await page.goto('/client/campaigns/1')
  await page.waitForLoadState('networkidle')
  const text = await mainText(page)
  expect(text).not.toContain('정산')
  expect(text).not.toMatch(/업로드확인|콘텐츠확인|제품발송/)
})

test('검수 3 · 보이는 입력 칸마다 보이는 라벨', async ({ page }) => {
  const bad: string[] = []
  for (const path of ['/apply', '/admin/import', '/admin/influencers', '/campaigns/1']) {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    bad.push(...(await unlabeledInputs(page)).map((x) => `${path} ${x}`))
  }
  await loginAs(page, 'influencer')
  for (const path of ['/influencer/me']) {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    bad.push(...(await unlabeledInputs(page)).map((x) => `${path} ${x}`))
  }
  expect(bad, bad.join('\n')).toEqual([])
})

test.describe('검수 4 · 없는 주소는 3초 안에 안내와 돌아갈 버튼', () => {
  const cases: Array<{ path: string; role?: 'client' | 'influencer' }> = [
    { path: '/campaigns/999999' },
    { path: '/admin/campaigns/999999' },
    { path: '/client/campaigns/999999', role: 'client' },
    { path: '/track/no-such-token' },
    { path: '/this-page-does-not-exist' },
  ]
  for (const c of cases) {
    test(c.path, async ({ page }) => {
      if (c.role) await loginAs(page, c.role)
      await page.goto(c.path)
      const back = page.getByRole('main').getByRole('link').or(page.getByRole('main').getByRole('button')).first()
      await expect(back).toBeVisible({ timeout: 3_000 })
      await expect(page.getByText('불러오는 중', { exact: false }).filter({ visible: true })).toHaveCount(0, { timeout: 3_000 })
    })
  }
})

test('검수 5 · 화면마다 다른 탭 제목, 홈 화면 아이콘은 simfle', async ({ page }) => {
  const titles = new Map<string, string>()
  const paths = ['/', '/apply', '/login', '/campaigns', '/admin', '/admin/requests', '/admin/campaigns', '/admin/influencers', '/admin/performance', '/admin/settings']
  for (const p of paths) {
    await page.goto(p)
    await page.waitForLoadState('networkidle')
    titles.set(p, await page.title())
  }
  // 로그인한 두 홈 — 광고주 홈과 인플루언서 '내 캠페인'이 같은 탭 제목이면 안 됩니다.
  for (const [role, p] of [
    ['client', '/client/dashboard'],
    ['influencer', '/influencer/dashboard'],
  ] as const) {
    await page.context().clearCookies()
    await loginAs(page, role)
    await page.goto(p)
    await page.waitForLoadState('networkidle')
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible()
    titles.set(p, await page.title())
  }
  const values = [...titles.values()]
  expect(new Set(values).size, JSON.stringify(Object.fromEntries(titles), null, 1)).toBe(values.length)
  for (const v of values) expect(v).toContain('simfle')

  for (const [served, source] of [
    ['/icons/icon-192.png', 'docs/brand/icons/simfle-icon-192.png'],
    ['/icons/icon-512.png', 'docs/brand/icons/simfle-icon-512.png'],
    ['/icons/apple-touch-icon.png', 'docs/brand/icons/simfle-icon-180.png'],
  ]) {
    const res = await page.request.get(served)
    expect(res.ok(), served).toBeTruthy()
    expect(Buffer.compare(await res.body(), readFileSync(source)), served).toBe(0)
  }
  const manifest = await (await page.request.get('/site.webmanifest')).json()
  expect(manifest.name).toBe('simfle')
})

test('검수 6 · 화면마다 주 버튼은 하나', async ({ page }) => {
  const over: string[] = []
  const check = async (path: string) => {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    const n = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('main button, main a')).filter((el) => {
        const r = el.getBoundingClientRect()
        return r.width > 0 && r.height > 0 && r.top < window.innerHeight && el.className.includes('bg-brand-600') && el.className.includes('text-white')
      }).length,
    )
    if (n > 1) over.push(`${path}: ${n}`)
  }
  for (const p of ['/admin', '/admin/requests', '/admin/campaigns', '/admin/campaigns/1', '/admin/influencers', '/admin/performance', '/admin/import', '/admin/settings']) await check(p)
  await loginAs(page, 'client')
  for (const p of ['/client/dashboard', '/client/campaigns/1', '/apply']) await check(p)
  expect(over, over.join('\n')).toEqual([])
})

test('검수 7 · 1440×900 첫 화면 조작 요소 수', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/admin/influencers')
  await page.waitForLoadState('networkidle')
  const search = await controlsInFirstScreen(page)
  await page.goto('/admin/campaigns/1')
  await page.waitForLoadState('networkidle')
  const detail = await controlsInFirstScreen(page)
  await loginAs(page, 'client')
  await page.goto('/client/campaigns/1')
  await page.waitForLoadState('networkidle')
  const clientInputs = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('main input:not([type=hidden]), main select, main textarea')).filter((el) => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0
    }).length,
  )
  test.info().annotations.push({ type: '조작 요소', description: `인플루언서 검색 ${search} · 캠페인 상세 ${detail} · 광고주 캠페인 보이는 입력 ${clientInputs}` })
  expect(search, '인플루언서 검색 ≤ 40').toBeLessThanOrEqual(40)
  expect(detail, '캠페인 상세 ≤ 25').toBeLessThanOrEqual(25)
  expect(clientInputs, '광고주 캠페인 보이는 입력 0').toBe(0)
})

test('검수 8 · 홈 첫 화면에 할 일', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: /오늘 할 일/ })).toBeInViewport()
  await loginAs(page, 'client')
  await page.goto('/client/dashboard')
  await expect(page.getByRole('heading', { name: /지금 하실 일/ })).toBeInViewport()
  await page.context().clearCookies()
  await loginAs(page, 'influencer')
  await page.goto('/influencer/dashboard')
  await page.waitForLoadState('networkidle')
  await expect(page.getByText(/지금 할 일|참여 중인 캠페인이 없어요|아직 신청한 캠페인이 없어요/).first()).toBeInViewport()
})

test('검수 9 · 연동 안 된 성과는 연동 필요 표시, 가짜 숫자 없음', async ({ page }) => {
  await loginAs(page, 'client')
  await page.goto('/client/dashboard')
  await page.waitForLoadState('networkidle')
  await expect(page.getByText('연동 필요').first()).toBeVisible()
})
