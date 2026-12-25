/**
 * 공용 화면 부품 — 키보드·알림 위치 e2e (데스크톱 1440×900)
 *  - 서랍·대화상자: Tab/Shift+Tab 이 맨 위 한 겹 안에서만 돌고, Esc 는 맨 위 한 겹만 닫고, 닫으면 연 버튼으로 돌아간다.
 *    확인 대화상자의 첫 포커스는 확인 버튼(되돌릴 수 없는 작업이면 '취소' 쪽).
 *  - 탭: 고른 탭만 Tab 순서에 들어가고(tabindex 0/-1), ←/→/Home/End 로 옮기면서 바로 고른다.
 *  - 메일: 저장하지 않은 수정은 브라우저 뒤로 가기에서도 확인한다(데이터 라우터 useBlocker).
 *  - 알림(토스트): 넓은 화면에서는 왼쪽 아래 — 오른쪽 서랍의 아래쪽 버튼을 가리지 않는다. 이름은 한국어('알림', '알림 닫기').
 * 다른 spec 이 먼저 돌아도 통과하도록 고유한 이름으로 자기 데이터를 만들고, 전역 건수에 기대지 않습니다.
 */
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { REQUEST_STATUS_LABEL } from '../../shared/domain'

/** 요청 화면의 버튼·탭 이름은 용어 사전 라벨 상수로 만듭니다(라벨이 바뀌어도 화면과 같은 말). */
const REVIEWING = REQUEST_STATUS_LABEL.reviewing
const ACCEPT = REQUEST_STATUS_LABEL.approved
const DECLINE = REQUEST_STATUS_LABEL.rejected
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const startsWith = (label: string) => new RegExp(`^${esc(label)}`)

const uniq = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
let ipSeq = Math.floor(Math.random() * 200)
const forwardedFor = () => ({ 'x-forwarded-for': `10.61.${ipSeq++ % 250}.${Math.floor(Math.random() * 250) + 1}` })

async function createRequest(request: APIRequestContext, company: string): Promise<number> {
  const res = await request.post('/api/public/requests', {
    headers: forwardedFor(),
    data: {
      company_name: company,
      contact_name: '김키보',
      phone: '010-6100-0000',
      email: 'qa-keyboard@example.com',
      product_name: `${company} 핸드크림`,
      product_url: 'https://example.com/products/qa-keyboard',
      price: 12000,
      monthly_budget: 1_200_000,
      min_influencers: 4,
      category: '뷰티',
      privacy_agreed: true,
    },
  })
  expect(res.status(), await res.text()).toBe(201)
  return Number(((await res.json()) as { code: string }).code.replace(/\D/g, ''))
}

/** 지금 포커스가 이 영역 안에 있는지 */
const hasFocus = (scope: Locator) => scope.evaluate((el) => el.contains(document.activeElement))

/** 두 상자가 겹치는지 */
function overlaps(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): boolean {
  return !(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y)
}

async function pressMany(page: Page, key: string, times: number, scope: Locator): Promise<number> {
  let outside = 0
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key)
    if (!(await hasFocus(scope))) outside++
  }
  return outside
}

test('서랍·확인 대화상자: Tab 은 맨 위 한 겹 안에서만 돌고, Esc 는 한 겹만 닫고, 연 버튼으로 돌아간다', async ({ page, request }) => {
  const id = await createRequest(request, uniq('포커스QA'))
  await page.goto(`/admin/requests/${id}`)
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('button', { name: `${ACCEPT}하기`, exact: true })).toBeVisible()
  await expect.poll(() => hasFocus(drawer)).toBe(true)

  expect(await pressMany(page, 'Tab', 30, drawer), 'Tab 으로 서랍 밖에 나간 횟수').toBe(0)
  expect(await pressMany(page, 'Shift+Tab', 30, drawer), 'Shift+Tab 으로 서랍 밖에 나간 횟수').toBe(0)

  // 서랍 위에 확인 대화상자 — 첫 포커스는 확인 버튼, Tab 은 대화상자 안에서만
  const approveInDrawer = drawer.getByRole('button', { name: `${ACCEPT}하기`, exact: true })
  await approveInDrawer.click()
  const confirm = page.getByRole('dialog', { name: new RegExp(`요청을 ${esc(ACCEPT)}할까요`) })
  await expect(confirm.getByRole('button', { name: `${ACCEPT}하고 캠페인 만들기` })).toBeFocused()
  expect(await pressMany(page, 'Tab', 12, confirm), 'Tab 으로 확인 대화상자 밖에 나간 횟수').toBe(0)
  expect(await pressMany(page, 'Shift+Tab', 12, confirm), 'Shift+Tab 으로 확인 대화상자 밖에 나간 횟수').toBe(0)

  await page.keyboard.press('Escape')
  await expect(confirm).toBeHidden()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await expect(approveInDrawer).toBeFocused()
})

test(`목록 행에서 ${ACCEPT}·${DECLINE}하면 포커스가 다음 행의 처리 버튼으로, 남은 행이 없으면 지금 탭으로 옮겨진다`, async ({ page, request }) => {
  const prefix = uniq('행포커스')
  const first = await createRequest(request, `${prefix}가`)
  const second = await createRequest(request, `${prefix}나`)
  const code = (id: number) => `REQ-${String(id).padStart(4, '0')}`
  await page.goto(`/admin/requests?q=${encodeURIComponent(prefix)}`)
  await expect(page.getByRole('button', { name: `${code(second)} ${DECLINE}하기` })).toBeVisible()

  await page.getByRole('button', { name: `${code(first)} ${ACCEPT}하기` }).click()
  await page.getByRole('dialog', { name: new RegExp(`요청을 ${esc(ACCEPT)}할까요`) }).getByRole('button', { name: `${ACCEPT}하고 캠페인 만들기` }).click()
  await expect(page.getByRole('button', { name: `${code(first)} ${ACCEPT}하기` })).toHaveCount(0)
  // 사라진 행 대신 같은 자리(다음 행)의 첫 처리 버튼
  await expect(page.getByRole('button', { name: `${code(second)} ${DECLINE}하기` })).toBeFocused()

  await page.keyboard.press('Enter')
  const reject = page.getByRole('dialog', { name: new RegExp(`요청 ${esc(DECLINE)}`) })
  await reject.getByLabel(`${DECLINE} 사유`).fill('이번 달 일정이 마감되었어요.')
  await reject.getByRole('button', { name: `${DECLINE}하기` }).click()
  await expect(page.getByRole('button', { name: `${code(second)} ${DECLINE}하기` })).toHaveCount(0)
  // 남은 행이 없으면 지금 탭으로
  await expect(page.getByRole('tablist', { name: '요청 상태' }).getByRole('tab', { selected: true })).toBeFocused()
})

test('탭: 고른 탭만 Tab 순서에 들어가고, ←/→/Home/End 로 옮기면서 바로 고른다', async ({ page }) => {
  await page.goto('/admin/requests')
  const tablist = page.getByRole('tablist', { name: '요청 상태' })
  const tab = (name: RegExp) => tablist.getByRole('tab', { name })
  const reviewing = startsWith(REVIEWING)
  const accepted = startsWith(ACCEPT)
  await expect(tab(reviewing)).toHaveAttribute('aria-selected', 'true')
  await expect(tab(reviewing)).toHaveAttribute('tabindex', '0')
  for (const name of [accepted, startsWith(DECLINE), /^전체/]) await expect(tab(name)).toHaveAttribute('tabindex', '-1')

  await tab(reviewing).focus()
  await page.keyboard.press('ArrowRight')
  await expect(tab(accepted)).toBeFocused()
  await expect(tab(accepted)).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveURL(/status=approved/)
  await expect(tab(accepted)).toHaveAttribute('tabindex', '0')
  await expect(tab(reviewing)).toHaveAttribute('tabindex', '-1')

  await page.keyboard.press('End')
  await expect(tab(/^전체/)).toBeFocused()
  await expect(page).toHaveURL(/status=all/)
  await page.keyboard.press('ArrowRight') // 끝에서 처음으로
  await expect(tab(reviewing)).toBeFocused()
  await expect(tab(reviewing)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowLeft') // 처음에서 끝으로
  await expect(tab(/^전체/)).toBeFocused()
  await page.keyboard.press('Home')
  await expect(tab(reviewing)).toBeFocused()
  await expect(page).not.toHaveURL(/status=/)

  // Tab 키는 탭 줄에서 한 번만 멈추고 다음 칸(검색)으로 넘어간다
  await page.keyboard.press('Tab')
  await expect(page.getByRole('searchbox', { name: /요청 검색/ })).toBeFocused()
})

test('메일: 저장하지 않은 수정은 브라우저 뒤로 가기에서도 확인하고, 기본 선택은 계속 고치기다', async ({ page, request }) => {
  const subject = uniq('e2e 뒤로 가기 ')
  const res = await request.post('/api/admin/emails', { data: { to_email: `back-${Date.now()}@example.com`, subject, body: '본문입니다.' } })
  expect(res.status(), await res.text()).toBe(201)
  const draftId = ((await res.json()) as { id: number }).id

  const listUrl = `/admin/emails?tab=draft&q=${encodeURIComponent(subject)}`
  await page.goto(listUrl)
  await page.getByRole('region', { name: '메일 목록' }).getByRole('link', { name: new RegExp(subject) }).click()
  await expect(page).toHaveURL(new RegExp(`/admin/emails/${draftId}\\?`))
  const field = page.getByRole('region', { name: '메일 검토' }).getByRole('textbox', { name: /^제목/ })
  await field.fill(`${subject} 수정 중`)

  const guard = page.getByRole('dialog', { name: /^저장하지 않은 변경 사항이 있/ })
  await page.evaluate(() => history.back())
  await expect(guard).toBeVisible()
  // 되돌릴 수 없는 선택('버리고 나가기')이 아니라 '계속 고치기'에 첫 포커스 — Enter 를 눌러도 편집이 남는다
  await expect(guard.getByRole('button', { name: '계속 고치기' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(guard).toBeHidden()
  await expect(page).toHaveURL(new RegExp(`/admin/emails/${draftId}\\?`))
  await expect(field).toHaveValue(`${subject} 수정 중`)

  // 탭(?tab=)만 바뀌는 이동은 막지 않는다 — 편집 중인 메일이 그대로 남는다
  await page.getByRole('tablist', { name: '메일 상태' }).getByRole('tab', { name: /전체/ }).click()
  await expect(guard).toBeHidden()
  await expect(field).toHaveValue(`${subject} 수정 중`)

  await page.evaluate(() => history.back())
  await expect(guard).toBeVisible()
  await guard.getByRole('button', { name: '버리고 나가기' }).click()
  await expect(page).toHaveURL(new RegExp(`/admin/emails\\?tab=draft&q=`))
  const saved = (await (await request.get(`/api/admin/emails/${draftId}`)).json()) as { draft: { subject: string } }
  expect(saved.draft.subject).toBe(subject)
})

test('알림: 넓은 화면에서는 왼쪽 아래에 떠서 서랍 아래쪽 버튼을 가리지 않고, 이름이 한국어다', async ({ page, request }) => {
  const id = await createRequest(request, uniq('알림QA'))
  const ap = await request.post(`/api/admin/requests/${id}/approve`, { data: {} })
  expect(ap.status(), await ap.text()).toBe(200)
  const campaignId = ((await ap.json()) as { campaign_id: number }).campaign_id
  const jobs = (await (await request.get(`/api/admin/automation/jobs?campaign_id=${campaignId}`)).json()) as { items: Array<{ id: number; type: string; status: string }> }
  const form = jobs.items.find((j) => j.type === 'form')!
  expect(form.status).toBe('failed')

  await page.goto(`/admin/automation?job=${form.id}`)
  const drawer = page.getByRole('dialog')
  const run = drawer.getByRole('button', { name: /작업 재실행$/ }).last() // 아래쪽(footer) 버튼
  const open = drawer.getByRole('link', { name: '캠페인 열기' })
  await expect(run).toBeVisible()
  await run.click()

  const toast = page.locator('[data-sonner-toast]').filter({ hasText: /다시 실패했/ })
  await expect(toast).toBeVisible()
  await expect(page.getByRole('region', { name: /^알림/ })).toBeAttached()
  await expect(toast.getByRole('button', { name: '알림 닫기' })).toBeAttached()
  // 애니메이션이 끝난 뒤 자리를 잽니다.
  await expect.poll(async () => (await toast.boundingBox())?.x ?? -1).toBeLessThan(100)
  const t = (await toast.boundingBox())!
  expect(t.y + t.height).toBeGreaterThan(900 - 160) // 아래쪽
  for (const target of [run, open]) {
    const b = (await target.boundingBox())!
    expect(overlaps(t, b), '알림이 서랍 아래쪽 버튼을 가림').toBe(false)
  }
})

test('운영 콘솔의 첫 Tab 은 본문으로 건너뛰기 링크이고, 누르면 메뉴·머리글을 건너 본문으로 간다', async ({ page }) => {
  await page.goto('/admin/requests')
  await expect(page.getByRole('heading', { level: 1, name: '요청 검토', exact: true })).toBeVisible()
  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: '본문으로 건너뛰기' })
  await expect(skip).toBeFocused()
  // 포커스를 받으면 화면에 보인다(평소에는 숨김)
  const box = (await skip.boundingBox())!
  expect(box.width).toBeGreaterThan(40)
  await page.keyboard.press('Enter')
  await expect(page.locator('main#main')).toBeFocused()
  // 다음 Tab 은 본문 안의 첫 조작 요소
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => !!document.activeElement?.closest('main'))).toBe(true)
})
