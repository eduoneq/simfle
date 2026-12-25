/**
 * 053-F06 CSV 수동 성과 조회 — 핵심 흐름 e2e (데스크톱)
 * 검수 기준: "지정한 파일을 올리면 핵심 열이 조회되고, 형식 오류는 안내가 보인다" · Meta API 자동 연동 없음
 *
 * 다른 spec 이 먼저 돌아도 통과하도록 파일 이름에 고유 접미사를 붙이고, 전역 건수에 기대지 않습니다.
 * 서버가 만드는 안내 문장은 합니다체 → 해요체로 옮기는 중이라 두 끝맺음을 다 받습니다(뜻·숫자는 그대로 확인).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const API = '/api/admin/performance'
const fixture = (name: string) => readFileSync(resolve('tests/fixtures', name))
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

interface CampaignLite {
  id: number
  name: string
}

async function campaigns(page: Page): Promise<CampaignLite[]> {
  const res = await page.request.get('/api/admin/campaigns')
  expect(res.ok()).toBe(true)
  const items = (await res.json()).items as CampaignLite[]
  expect(items.length, '샘플 데이터에 캠페인이 있어야 합니다').toBeGreaterThanOrEqual(2)
  return items
}

async function apiUpload(page: Page, name: string, content: string | Buffer): Promise<{ id: number; filename: string }> {
  const res = await page.request.post(`${API}/uploads`, { multipart: { file: { name, mimeType: 'text/csv', buffer: Buffer.from(content) } } })
  expect(res.status(), await res.text()).toBe(201)
  return (await res.json()).upload
}

async function uploadedNamed(page: Page, name: string): Promise<number> {
  const items = (await (await page.request.get(`${API}/uploads`)).json()).items as Array<{ filename: string }>
  return items.filter((u) => u.filename === name).length
}

test('한국어 Meta 내보내기를 올리면 핵심 열·합계·CTR·CPC·ROAS 가 보이고, 캠페인 성과 탭에서 연결·해제가 반영된다', async ({ page }) => {
  const [campaign] = await campaigns(page)
  const name = `meta-ko-${uid()}.csv`

  // 캠페인 상세의 "CSV 올리기"처럼 ?campaign_id 로 들어오면 연결할 캠페인이 미리 골라져 있습니다.
  await page.goto(`/admin/performance?campaign_id=${campaign.id}`)
  await expect(page.locator('#perf-campaign')).toHaveValue(String(campaign.id))
  await page.locator('#perf-file').setInputFiles({ name, mimeType: 'text/csv', buffer: fixture('f06-meta-ko-full.csv') })
  await expect(page.getByText('올릴 준비가 됐어요')).toBeVisible()
  await page.getByRole('button', { name: '올리기' }).click()

  await expect(page).toHaveURL(/\/admin\/performance\/\d+$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
  // 손 계산: 노출 120,200 · 클릭 3,164 · 지출 738,000원 · 매출 2,225,000원 → CTR 2.63% · CPC 233원 · ROAS 301%
  await expect(page.getByText('120,200회')).toBeVisible()
  await expect(page.getByText('3,164', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('CPC 233원')).toBeVisible()
  await expect(page.getByText('2.63%').first()).toBeVisible()
  await expect(page.getByText('738,000원').first()).toBeVisible()
  await expect(page.getByText('301%').first()).toBeVisible()
  await expect(page.getByText('구매 25건 · 2,225,000원')).toBeVisible()
  // 결과 유형·결과당 비용 같은 열은 경고로 알리고, 맨 위 요약 행은 빼서 두 번 더하지 않습니다.
  await expect(page.getByText(/읽으면서 확인한 점 \d+건 · 저장은 됐어요/)).toBeVisible()
  await expect(page.getByText(/요약\(합계\) 행으로 보이는 2행은 중복 합산을 막으려고 뺐(습니다|어요)\./)).toBeVisible()
  await expect(page.getByText('합계 · 4행')).toBeVisible()
  await expect(page.getByText('Meta 광고 계정에서 자동으로 받은 값이 아니에요', { exact: false })).toBeVisible()
  await expect(page.locator('#perf-link')).toHaveValue(String(campaign.id))
  const detailUrl = page.url()

  // 캠페인 상세 → 성과 탭에 연결된 파일이 보입니다.
  await page.goto(`/admin/campaigns/${campaign.id}?tab=performance`)
  const fileLink = page.getByRole('link', { name: new RegExp(name.replace(/[.]/g, '\\.')) })
  await expect(fileLink).toBeVisible()
  await fileLink.click()
  await expect(page).toHaveURL(detailUrl)

  // 연결 해제(고른 뒤 '연결 해제'로 확정) → 캠페인 성과 탭에서 빠집니다.
  await page.locator('#perf-link').selectOption('')
  await page.getByRole('button', { name: '연결 해제' }).click()
  await expect(page.getByText('캠페인 연결을 해제했어요')).toBeVisible()
  await page.goto(`/admin/campaigns/${campaign.id}?tab=performance`)
  await expect(page.getByRole('tab', { name: '성과', selected: true })).toBeVisible()
  await expect(page.getByText('성과 (CSV 수동 조회)')).toBeVisible()
  await expect(page.getByRole('link', { name: new RegExp(name.replace(/[.]/g, '\\.')) })).toHaveCount(0)
})

test('엑셀 "유니코드 텍스트"(UTF-16·탭 구분) 파일을 끌어다 놓아도 그대로 읽는다', async ({ page }) => {
  const name = `unicode-${uid()}.txt`
  await page.goto('/admin/performance')
  const zone = page.getByRole('group', { name: 'CSV 파일 끌어다 놓기' })
  const dataTransfer = await page.evaluateHandle(
    ({ bytes, fileName }) => {
      const dt = new DataTransfer()
      dt.items.add(new File([new Uint8Array(bytes)], fileName, { type: 'text/plain' }))
      return dt
    },
    { bytes: [...fixture('f06-unicode-text-utf16le.txt')], fileName: name },
  )
  await zone.dispatchEvent('dragenter', { dataTransfer })
  await expect(page.getByText('여기에 놓으면 이 파일을 골라요')).toBeVisible()
  await zone.dispatchEvent('drop', { dataTransfer })
  await expect(page.getByText(name)).toBeVisible()
  await page.getByRole('button', { name: '올리기' }).click()

  await expect(page).toHaveURL(/\/admin\/performance\/\d+$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
  await expect(page.getByText(/^UTF-16 \(유니코드 텍스트\) · .*운영자/)).toBeVisible()
  await expect(page.getByText('738,000원').first()).toBeVisible()
  await expect(page.getByText('120,200회')).toBeVisible()
})

test('형식 오류는 행·열·고치는 방법·필요한 열과 함께 안내하고 아무것도 저장하지 않는다', async ({ page }) => {
  const name = `bad-${uid()}.csv`
  await page.goto('/admin/performance')
  const csv = '053 성과 보고서\n\n캠페인 이름,노출,클릭,지출 금액\nA,1000,-10,"-50,000"\nB,2000,2.5%,12%\nC,약 3천,1,1\n'
  await page.locator('#perf-file').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await page.getByRole('button', { name: '올리기' }).click()

  const panel = page.getByRole('alert').filter({ hasText: '형식 오류가 있어 파일을 저장하지 않았어요' })
  await expect(panel).toBeVisible()
  await expect(panel).toContainText(/형식 오류 5건이 있어 파일을 저장하지 않았(습니다|어요)/)
  await expect(panel).toContainText('머리글 = 3행')
  await expect(panel).toContainText(/음수는 넣을 수 없(습니다|어요): '-10'/)
  await expect(panel).toContainText(/퍼센트\(%\) 값은 이 열에 넣을 수 없(습니다|어요): '2\.5%'/)
  await expect(panel).toContainText(/숫자로 읽을 수 없는 값(입니다|이에요): '약 3천'/)
  await expect(panel.getByText('6행')).toBeVisible()
  await expect(panel).toContainText('이렇게 고쳐 주세요')
  await expect(panel).toContainText('필수 열')
  await expect(panel).toContainText('지출 금액 (KRW)')
  expect(await uploadedNamed(page, name)).toBe(0)

  // 확장자만 .csv 인 엑셀 파일
  await page.locator('#perf-file').setInputFiles({ name: `renamed-${uid()}.csv`, mimeType: 'text/csv', buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, ...new Array(64).fill(0)]) })
  await page.getByRole('button', { name: '올리기' }).click()
  const excel = page.getByRole('alert').filter({ hasText: /엑셀 파일은 올릴 수 없(습니다|어요)/ })
  await expect(excel).toBeVisible()
  await expect(excel).toContainText('[다른 이름으로 저장]')

  // 5MB 를 넘으면 올리기 전에 막습니다(한도를 1바이트만 넘어도 5.01MB 로 보임).
  await page.locator('#perf-file').setInputFiles({ name: 'too-big.csv', mimeType: 'text/csv', buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 0x61) })
  await expect(page.getByRole('alert').filter({ hasText: '파일이 너무 커요 (5.01MB)' })).toBeVisible()
  await expect(page.getByRole('button', { name: '올리기' })).toBeDisabled()
})

test('없는 캠페인 주소(?campaign_id)로 들어와도 보이는 대로 "연결하지 않음"으로 올라가고, 다른 캠페인을 고를 수 있다', async ({ page }) => {
  const [campaign] = await campaigns(page)
  await page.goto('/admin/performance?campaign_id=999999')
  const missing = page.getByText('주소에 있는 캠페인을 찾을 수 없어요', { exact: false })
  await expect(missing).toBeVisible()
  const select = page.locator('#perf-campaign')
  await expect(select).toHaveValue('')
  const name = `deeplink-${uid()}.csv`
  await page.locator('#perf-file').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from('캠페인 이름,노출\nA,1\n') })
  await page.getByRole('button', { name: '올리기' }).click()
  await expect(page).toHaveURL(/\/admin\/performance\/\d+$/)
  await expect(page.locator('#perf-link')).toHaveValue('')

  // 다시 같은 주소로 와서 다른 캠페인을 고르면 선택 상자에 그대로 보이고 안내가 사라집니다.
  await page.goto('/admin/performance?campaign_id=999999')
  await expect(missing).toBeVisible()
  await select.selectOption(String(campaign.id))
  await expect(select).toHaveValue(String(campaign.id))
  await expect(missing).toHaveCount(0)
})

test('올리기를 빠르게 두 번 눌러도 한 번만 올라간다', async ({ page }) => {
  const name = `double-${uid()}.csv`
  await page.goto('/admin/performance')
  await page.locator('#perf-file').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from('캠페인 이름,노출\nA,1\n') })
  await page.getByRole('button', { name: '올리기' }).dblclick()
  await expect(page).toHaveURL(/\/admin\/performance\/\d+$/)
  await page.waitForLoadState('networkidle')
  expect(await uploadedNamed(page, name)).toBe(1)
})

test('다른 탭에서 연결을 바꾼 뒤 낡은 탭에서 바꾸면 409 안내 후 최신 연결로 맞춘다 · 지워진 업로드는 찾을 수 없음으로 바뀐다', async ({ page, context }) => {
  const [first, second] = await campaigns(page)
  const up = await apiUpload(page, `two-tabs-${uid()}.csv`, '캠페인 이름,노출\nA,1\n')
  const stale = await context.newPage()
  await page.goto(`/admin/performance/${up.id}`)
  await stale.goto(`/admin/performance/${up.id}`)
  await expect(stale.locator('#perf-link')).toHaveValue('')

  await page.locator('#perf-link').selectOption(String(first.id))
  await page.getByRole('button', { name: '연결', exact: true }).click()
  await expect(page.getByText(`캠페인 '${first.name}'에 연결했어요`)).toBeVisible()

  await stale.locator('#perf-link').selectOption(String(second.id))
  await stale.getByRole('button', { name: '연결', exact: true }).click()
  await expect(stale.getByText(/다른 곳에서 캠페인 연결이 바뀌었/)).toBeVisible()
  await expect(stale.locator('#perf-link')).toHaveValue(String(first.id))
  const detail = await (await page.request.get(`${API}/uploads/${up.id}`)).json()
  expect(detail.upload.campaign_id).toBe(first.id)

  // 탭 A 에서 지우면, 낡은 탭에서 연결을 바꾸려 할 때 "찾을 수 없습니다" 화면으로 바뀝니다.
  await page.getByRole('button', { name: '삭제' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '지우기' }).click()
  await expect(page).toHaveURL(/\/admin\/performance$/)
  await stale.locator('#perf-link').selectOption('')
  await stale.getByRole('button', { name: '연결 해제' }).click()
  await expect(stale.getByText(/성과 업로드를 찾을 수 없(습니다|어요)/).first()).toBeVisible()
  await stale.close()
})

test('키보드로 캠페인 연결을 고를 때 화살표만으로는 저장되지 않고, 연결 버튼으로 확정한다', async ({ page }) => {
  const up = await apiUpload(page, `keyboard-${uid()}.csv`, '캠페인 이름,노출\nA,1\n')
  await page.goto(`/admin/performance/${up.id}`)
  let patches = 0
  page.on('request', (r) => {
    if (r.method() === 'PATCH') patches++
  })
  const select = page.locator('#perf-link')
  // 캠페인 목록을 불러오는 동안에는 선택 상자가 잠겨 있으므로, 옵션이 채워진 뒤 포커스합니다.
  await expect(select).toBeEnabled()
  await expect.poll(() => select.locator('option').count()).toBeGreaterThan(1)
  await select.focus()
  await expect(select).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  if ((await select.inputValue()) === '') {
    // macOS Chromium(헤드리스)은 닫힌 선택 상자에서 ↓ 로 값을 바꾸지 않습니다(목록을 펼치는 키인데 헤드리스에는 펼칠 목록이 없음).
    // Windows·Linux 와 같은 '두 칸 내려 고르기'를 선택 이벤트로 대신하고, 아래 확인(고르기만으로는 저장 안 됨 · Tab→Enter 로 확정)은 그대로 합니다.
    const options = select.locator('option')
    await select.selectOption((await options.nth(Math.min(2, (await options.count()) - 1)).getAttribute('value')) ?? '')
    await select.focus()
  }
  await expect(select).toBeFocused()
  const chosen = await select.inputValue()
  expect(chosen).not.toBe('')
  expect(patches).toBe(0)
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: '연결', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByText('에 연결했어요', { exact: false })).toBeVisible()
  expect(patches).toBe(1)
  await expect.poll(async () => (await (await page.request.get(`${API}/uploads/${up.id}`)).json()).upload.campaign_id).toBe(Number(chosen))
})

test('수식·스크립트처럼 보이는 값과 파일 이름은 글자 그대로 보이고 실행되지 않는다', async ({ page }) => {
  const dialogs: string[] = []
  page.on('dialog', (d) => {
    dialogs.push(d.message())
    void d.dismiss()
  })
  const name = `<img src=x onerror=alert(1)>-${uid()}.csv`
  const csv = [
    '캠페인 이름,광고 이름,인플루언서,노출,클릭',
    '"=HYPERLINK(""https://evil.example"",""클릭"")",javascript:alert(1),@SUM(1+1),100,1',
    '<img src=x onerror=alert(1)>,<script>alert(1)</script>,+cmd,200,2',
  ].join('\n')
  const up = await apiUpload(page, name, csv)
  await page.goto(`/admin/performance/${up.id}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
  await expect(page.getByRole('cell', { name: '=HYPERLINK("https://evil.example","클릭")' })).toBeVisible()
  await expect(page.getByRole('cell', { name: '<img src=x onerror=alert(1)>' })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'javascript:alert(1)' })).toBeVisible()
  await expect(page.locator('img[src="x"]')).toHaveCount(0)
  await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0)
  expect(dialogs).toEqual([])
})

test('성과 직접 입력은 성과 화면의 "직접 입력"에서 하고(보이는 입력 5칸), 고른 캠페인의 광고주 앞으로 저장된다 · 시트 가져오기에는 없다', async ({ page }) => {
  const [first] = await campaigns(page)
  const detail = (await (await page.request.get(`/api/admin/campaigns/${first.id}`)).json()) as { campaign: { advertiser: { id: number } } }

  // 시트 가져오기: 시트 올리기 + 가져온 목록만(성과 입력 칸 없음), 성과 화면으로 가는 길 하나
  await page.goto('/admin/import')
  await expect(page.getByRole('heading', { level: 1, name: '시트 가져오기' })).toBeVisible()
  await expect(page.getByLabel('지출(원)')).toHaveCount(0)
  await expect(page.getByLabel('올릴 시트의 국가')).toBeVisible()
  await page.getByRole('link', { name: '성과 화면의 직접 입력' }).click()
  await expect(page).toHaveURL(/\/admin\/performance\?input=manual$/)

  const form = page.getByRole('form', { name: '성과 직접 입력' })
  await expect(page.getByRole('tab', { name: '직접 입력', selected: true })).toBeVisible()
  const visibleInputs = await form.locator('input, select, textarea').evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null && e.checkVisibility?.() !== false).length)
  expect(visibleInputs).toBeLessThanOrEqual(7)

  let sent: Record<string, unknown> | null = null
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/admin/metrics')) sent = r.postDataJSON()
  })
  await form.getByLabel('캠페인').selectOption(String(first.id))
  await form.getByLabel('날짜').fill('2026-11-20')
  await form.getByLabel('지출(원)').fill('120000')
  await form.getByLabel('ROAS').fill('2.5')
  await form.getByRole('button', { name: '성과 저장하기' }).click()
  await expect(form.getByRole('status').filter({ hasText: "출처는 '직접 입력'" })).toBeVisible()
  expect(sent).toMatchObject({ advertiser_id: detail.campaign.advertiser.id, campaign_ref: first.name, date: '2026-11-20', spend: 120000, roas: 2.5, level: 'campaign' })

  // CSV 올리기로 돌아가면 올리기 칸이 보인다(주소에서 input 이 빠짐)
  await page.getByRole('tab', { name: 'CSV 올리기' }).click()
  await expect(page).toHaveURL(/\/admin\/performance$/)
  await expect(page.getByLabel('성과 CSV 파일')).toBeAttached()
})
