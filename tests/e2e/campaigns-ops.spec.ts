/**
 * 캠페인 운영 — 참여 현황 + 배송·게시물·성과 / 메일·자동화 탭을 품는 캠페인 상세의 핵심 흐름 e2e (데스크톱 1440×900)
 *  - 캠페인 정보 저장 → 자동화 점검(precheck)이 바로 새로 읽히고, 자동화 '고치기' 링크는 그 칸으로 커서를 옮긴다
 *  - 5개 탭(참여 현황·배송·게시물·성과·메일·자동화·캠페인 정보·활동) + 예전 주소(?tab=emails·performance) 딥링크·새로 고침
 *  - 참여 단계: 완료 거절 사유 그대로, 게시 확인 URL 모달, 카드의 '다음 단계' 버튼, 더보기 메뉴로 되돌리기, 서랍에서 되돌리기,
 *    두 탭(오래된 화면) 409 + 새로 고침
 *  - 빼기 규칙(계약 단계까지 간 기록이 있으면 잠김), CSV 내보내기(엑셀용 BOM), 머리글 상태 변경(완료 확인·두 탭 409)
 *  - 목록: 검색(CMP 코드)·빈 결과·주소 유지, 표 보기가 1440 화면에서 가로로 넘치지 않음, 없는 캠페인은 바로 안내
 * 다른 spec 이 먼저 돌아도 통과하도록 이 실행(RUN)만의 캠페인을 API 로 만들고, 전역 건수에 기대지 않습니다.
 */
import { readFileSync } from 'node:fs'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

// 한글 파일 이름(CMP-0001_참여현황_….csv)이 그대로 저장되도록 브라우저 로캘(UTF-8)은 playwright.config.ts 에서 모든 spec 에 맞춥니다.

const RUN = `${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 5)}`
let ipSeq = 1
/** 공개 요청 폼의 접수 제한(같은 주소 10분 20건)에 걸리지 않게 요청마다 다른 주소로 보냅니다. */
const forwardedFor = () => ({ 'x-forwarded-for': `10.${40 + Math.floor(Math.random() * 150)}.${ipSeq++ % 250}.${Math.floor(Math.random() * 250) + 1}` })
const escapeRe = (s: string) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
/** 서울 기준 오늘 + days 일 (YYYY-MM-DD) */
const seoulDate = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + days * 86_400_000))

async function call<T = any>(request: APIRequestContext, method: string, url: string, data?: unknown): Promise<T> {
  const res = await request.fetch(url, { method, data, headers: data === undefined ? undefined : { 'content-type': 'application/json' } })
  expect(res.ok(), `${method} ${url} → ${res.status()} ${await res.text()}`).toBeTruthy()
  return (await res.json()) as T
}

interface Person {
  pid: number
  handle: string
  name: string
}

/** 요청 접수 → 승인으로 캠페인을 만듭니다(모집 마감일·가이드가 없어 신청서·가이드 자동화는 실패 상태로 시작). */
async function createCampaign(request: APIRequestContext, product: string): Promise<{ id: number; code: string; name: string }> {
  const res = await request.post('/api/public/requests', {
    headers: forwardedFor(),
    data: {
      company_name: `캠페인QA ${RUN}`,
      contact_name: '검수자',
      phone: '010-3456-7890',
      email: `qa-campaigns-${RUN}@example.com`,
      product_name: product,
      product_url: 'https://example.com/qa-campaigns',
      price: 19_000,
      monthly_budget: 1_500_000,
      min_influencers: 5,
      category: '뷰티',
      privacy_agreed: true,
    },
  })
  expect(res.status(), await res.text()).toBe(201)
  const requestId = Number(((await res.json()) as { code: string }).code.replace(/\D/g, ''))
  const approved = await call<{ campaign_id: number }>(request, 'POST', `/api/admin/requests/${requestId}/approve`, {})
  const detail = await call<{ campaign: { code: string; name: string } }>(request, 'GET', `/api/admin/campaigns/${approved.campaign_id}`)
  return { id: approved.campaign_id, code: detail.campaign.code, name: detail.campaign.name }
}

async function addPeople(request: APIRequestContext, campaignId: number, n: number, offset: number): Promise<Person[]> {
  const list = await call<{ items: Array<{ id: number }> }>(request, 'GET', '/api/admin/influencers?sort=followers_desc&page_size=100')
  const ids = list.items.slice(offset, offset + n).map((i) => i.id)
  expect(ids).toHaveLength(n)
  const res = await call<{ participants: Array<{ id: number; influencer: { id: number; handle: string; display_name: string } }> }>(
    request,
    'POST',
    `/api/admin/campaigns/${campaignId}/participants`,
    { influencer_ids: ids },
  )
  return ids.map((iid) => {
    const p = res.participants.find((x) => x.influencer.id === iid)!
    return { pid: p.id, handle: p.influencer.handle, name: p.influencer.display_name }
  })
}

async function stageOf(request: APIRequestContext, campaignId: number, pid: number): Promise<string> {
  const d = await call<{ participants: Array<{ id: number; stage: string }> }>(request, 'GET', `/api/admin/campaigns/${campaignId}`)
  return d.participants.find((p) => p.id === pid)!.stage
}

const stageSelect = (page: Page, p: Person) => page.getByLabel(`${p.handle} 단계 변경`, { exact: true })
const tab = (page: Page, name: RegExp) => page.getByRole('tab', { name })
/** 보드 열(region) 안의 참여자 카드 */
const cardIn = (page: Page, column: string, p: Person) => page.getByRole('region', { name: column }).getByRole('article', { name: escapeRe(p.handle) })

test('캠페인 정보 저장 → 자동화 점검이 바로 새로 읽히고, 고치기 링크는 그 칸으로 커서를 옮긴다 · 5개 탭과 예전 주소 딥링크·새로 고침', async ({ page, request }) => {
  const c = await createCampaign(request, `e2e 정보 ${RUN}`)
  const jobGets: number[] = []
  let patchAt = Number.POSITIVE_INFINITY
  page.on('request', (r) => {
    if (r.method() === 'GET' && r.url().includes('/api/admin/automation/jobs?') && r.url().includes(`campaign_id=${c.id}`)) jobGets.push(Date.now())
    if (r.method() === 'PATCH' && r.url().endsWith(`/api/admin/campaigns/${c.id}`)) patchAt = Date.now()
  })

  await expect((await page.goto(`/admin/campaigns/${c.id}`))?.ok()).toBeTruthy()
  await expect(page).toHaveTitle(`${c.name} · simfle`)

  // 메일·자동화 탭: 실패 사유·고칠 곳은 작업 목록(JobList)에만 — 위쪽 안내와 단계 설명을 겹쳐 보여 주지 않는다
  await page.goto(`/admin/campaigns/${c.id}?tab=automation`)
  await expect(tab(page, /^메일·자동화/)).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByText(/^작업 4개/)).toBeVisible()
  await expect(page.getByText(/자동화 \d+건이 실패했어요|실패한 자동화가 \d+건/)).toHaveCount(0)
  await expect(page.getByRole('list', { name: '자동화 작업 순서' })).toHaveCount(1)
  // 운영 메뉴에서 빠진 메일·자동화 화면으로 가는 길 — 둘 다 이 캠페인만 걸러서 열고, 자동화로 가는 링크는 카드 머리 하나뿐
  await expect(page.getByRole('link', { name: '메일 화면 열기' })).toHaveAttribute('href', `/admin/emails?tab=all&q=${c.code}&campaign_id=${c.id}`)
  await expect(page.getByRole('link', { name: '자동화 화면 열기' })).toHaveAttribute('href', `/admin/automation?status=all&campaign_id=${c.id}`)
  await expect(page.getByRole('main').locator('a[href^="/admin/automation"]')).toHaveCount(1)

  // 자동화 화면: 이 캠페인 범위로 열리고, 머리의 '캠페인으로 돌아가기'가 이 탭으로 돌아온다
  await page.getByRole('link', { name: '자동화 화면 열기' }).click()
  await expect(page).toHaveURL(new RegExp(`/admin/automation\\?status=all&campaign_id=${c.id}$`))
  await expect(page.getByRole('heading', { level: 1, name: '자동화 실패 추적', exact: true })).toBeVisible()
  await expect(page.getByText(`필터 기준 집계: 캠페인QA ${RUN} · ${c.name}`)).toBeVisible()
  await page.getByRole('link', { name: '캠페인으로 돌아가기' }).click()
  await expect(page).toHaveURL(new RegExp(`/admin/campaigns/${c.id}\\?tab=automation$`))
  await expect(tab(page, /^메일·자동화/)).toHaveAttribute('aria-selected', 'true')

  // 메일 화면: 이 캠페인 코드로 검색한 '전체' 탭 — 머리의 '캠페인으로 돌아가기'가 이 캠페인의 메일 구역으로 돌아온다(자동화 화면과 같은 규칙)
  await page.getByRole('link', { name: '메일 화면 열기' }).click()
  await expect(page).toHaveURL(new RegExp(`/admin/emails\\?tab=all&q=${c.code}&campaign_id=${c.id}$`))
  await expect(page.getByRole('heading', { level: 1, name: '메일 보내기', exact: true })).toBeVisible()
  await expect(page.getByRole('searchbox', { name: '메일 검색' })).toHaveValue(c.code)
  await expect(page.getByRole('tab', { selected: true })).toContainText('전체')
  await expect(page.getByRole('link', { name: '캠페인으로 돌아가기' })).toHaveAttribute('href', `/admin/campaigns/${c.id}?tab=emails`)
  await page.goBack()
  await expect(tab(page, /^메일·자동화/)).toHaveAttribute('aria-selected', 'true')

  // '캠페인 정보 고치기 (모집 마감일)' → 캠페인 정보 탭의 모집 마감일 칸에 커서
  await page.getByRole('link', { name: /캠페인 정보 고치기.*모집 마감일/ }).click()
  await expect(tab(page, /^캠페인 정보/)).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByLabel('모집 마감일')).toBeFocused()
  await expect(page).toHaveURL(new RegExp(`/admin/campaigns/${c.id}\\?tab=info$`))

  await page.getByLabel('모집 마감일').fill(seoulDate(30))
  await page.getByLabel('가이드 본문').fill(`e2e 가이드 ${RUN}: 하루 동안 쓰는 장면을 15초 릴스로 보여 주세요.`)
  await page.getByRole('button', { name: '저장' }).click()
  await expect(page.getByText('캠페인 정보를 저장했어요')).toBeVisible()
  // 저장 직후 자동화 작업(qk.jobs)을 다시 읽는다 — 자동화 탭을 열기 전, 캠페인 정보 탭에 머무는 동안
  await expect.poll(() => jobGets.filter((t) => t >= patchAt).length).toBeGreaterThan(0)

  await tab(page, /^메일·자동화/).click()
  await expect(page.getByText(/필요한 정보가 갖춰졌/)).toHaveCount(2)
  await page.getByRole('button', { name: /신청서 작업 재실행/ }).click()
  await expect(page.getByText(/자동화 실패 1/).first()).toBeVisible()

  // 5개 탭 + 예전 주소 딥링크 + 새로 고침
  const checks: Array<[string, RegExp, () => Promise<void>]> = [
    ['participants', /^참여 현황/, () => expect(page.getByText('아직 참여자가 없어요')).toBeVisible()],
    [
      'fulfillment',
      /^배송·게시물·성과/,
      async () => {
        await expect(page.getByText('아직 배송할 참여자가 없어요')).toBeVisible()
        await expect(page.getByText('제출된 게시물이 없어요')).toBeVisible()
        await expect(page.getByText('성과 (CSV 수동 조회)')).toBeVisible()
      },
    ],
    ['performance', /^배송·게시물·성과/, () => expect(page.getByText(/이 캠페인에 연결된 성과 CSV가 없/)).toBeVisible()],
    ['automation', /^메일·자동화/, () => expect(page.getByText(/^작업 4개/)).toBeVisible()],
    ['emails', /^메일·자동화/, () => expect(page.getByRole('tabpanel').getByText(/캠페인 요청이 (승인|수락)/).first()).toBeVisible()],
    ['info', /^캠페인 정보/, () => expect(page.getByLabel('캠페인 이름')).toHaveValue(c.name)],
    ['activity', /^활동/, () => expect(page.getByRole('tabpanel').getByText(/캠페인 정보를 수정했/).first()).toBeVisible()],
  ]
  await expect(page.getByRole('tablist', { name: '캠페인 상세' }).getByRole('tab')).toHaveCount(5)
  for (const [key, name, check] of checks) {
    await page.goto(`/admin/campaigns/${c.id}?tab=${key}`)
    await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true')
    await check()
    await page.reload()
    await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true')
    await check()
  }
})

test('참여 단계: 완료 사유 그대로 · 게시 확인 URL 모달 · 다음 단계 버튼 · 더보기 되돌리기 · 두 탭 409 · 서랍 되돌리기 · 빼기 잠금 · CSV', async ({ page, request }) => {
  const c = await createCampaign(request, `e2e 참여 ${RUN}`)
  const [a, b, d] = await addPeople(request, c.id, 3, 10)

  // 표 보기: 단계 선택으로 바로 옮기기
  await page.goto(`/admin/campaigns/${c.id}?view=table`)
  await expect(tab(page, /^참여 현황/)).toContainText('3')

  // 완료는 게시 확인 뒤에만 — 서버 사유를 그대로 그 줄에
  await stageSelect(page, a).selectOption('settled')
  await expect(page.getByRole('alert').filter({ hasText: '(현재 단계: 신청)' })).toBeVisible()
  await expect(stageSelect(page, a)).toHaveValue('applied')

  // 게시 확인 → 게시물 URL 모달 (빈 값·스크립트 주소는 거절)
  await stageSelect(page, a).selectOption('upload_confirmed')
  const modal = page.getByRole('dialog', { name: /게시 확인/ })
  const submitUrl = modal.getByRole('button', { name: '게시 확인으로 바꾸기' })
  await submitUrl.click()
  await expect(modal.getByText('게시물 주소를 입력해 주세요.')).toBeVisible()
  await modal.getByRole('textbox', { name: /게시물 주소/ }).fill('javascript:alert(1)')
  await submitUrl.click()
  await expect(modal.getByText(/http:\/\/ 또는 https:\/\//)).toBeVisible()
  await modal.getByRole('textbox', { name: /게시물 주소/ }).fill(`https://www.instagram.com/p/e2e${RUN}/`)
  await submitUrl.click()
  await expect(modal).toBeHidden()
  await expect(stageSelect(page, a)).toHaveValue('upload_confirmed')

  // 보드: 카드에는 단계 선택 상자가 없고 '다음 단계' 버튼 하나
  await page.getByRole('group', { name: '보기 방식' }).getByRole('button', { name: '보드' }).click()
  await expect(cardIn(page, '6. 게시 확인', a)).toBeVisible()
  await expect(page.getByRole('article').getByRole('combobox')).toHaveCount(0)
  await page.getByRole('button', { name: `${b.handle} 선정하기`, exact: true }).click()
  await expect(cardIn(page, '2. 선정', b)).toBeVisible()

  // 끌어다 놓기: 신청 → 선정 열
  await cardIn(page, '1. 신청', d).dragTo(page.getByRole('region', { name: '2. 선정' }))
  await expect(cardIn(page, '2. 선정', d)).toBeVisible()
  expect(await stageOf(request, c.id, d.pid)).toBe('approved')

  // 더보기 메뉴: 한 단계 되돌리기 (선정 → 신청) — Esc 로 닫으면 메뉴 버튼으로 포커스가 돌아온다
  const moreD = page.getByRole('button', { name: `${d.handle} 더보기`, exact: true })
  await moreD.click()
  await expect(page.getByRole('menu', { name: `${d.handle} 더보기` })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(moreD).toBeFocused()
  await moreD.click()
  await page.getByRole('menuitem', { name: '신청 단계로 되돌리기' }).click()
  await expect(cardIn(page, '1. 신청', d)).toBeVisible()
  expect(await stageOf(request, c.id, d.pid)).toBe('applied')

  // 다른 탭에서 먼저 제품 발송으로 옮김 → 이 화면(선정으로 보는 중)의 '계약하기'는 409 로 거절되고 최신 단계로 다시 그려진다
  await call(request, 'PATCH', `/api/admin/participations/${b.pid}`, { stage: 'shipped', expected_stage: 'approved' })
  await page.getByRole('button', { name: `${b.handle} 계약하기`, exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: `다른 곳에서 ${b.handle}의 단계가 먼저 '제품 발송'` })).toBeVisible()
  await expect(cardIn(page, '4. 제품 발송', b)).toBeVisible()
  expect(await stageOf(request, c.id, b.pid)).toBe('shipped')

  // 카드를 누르면 상세 서랍 — 서랍의 단계 버튼으로 되돌리기 → 기록에 (되돌림)
  await cardIn(page, '4. 제품 발송', b).getByText(b.name, { exact: true }).click()
  const drawer = page.getByRole('dialog', { name: escapeRe(b.handle) })
  await drawer.getByRole('button', { name: /^선정/ }).click()
  await expect(drawer.getByText(`${b.handle}: 제품 발송 → 선정 (되돌림)`)).toBeVisible()
  await expect(cardIn(page, '2. 선정', b)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()

  // 표 보기: 신청 단계는 뺄 수 있고, 계약 이후까지 갔다가 되돌린 사람은 잠긴다(서버도 409)
  await page.getByRole('group', { name: '보기 방식' }).getByRole('button', { name: '표' }).click()
  await expect(page).toHaveURL(/view=table/)
  const removeB = page.getByRole('button', { name: `${b.handle} 참여 목록에서 빼기`, exact: true })
  await expect(removeB).toBeDisabled()
  expect((await request.delete(`/api/admin/participations/${b.pid}`)).status()).toBe(409)
  await page.getByRole('button', { name: `${d.handle} 참여 목록에서 빼기`, exact: true }).click()
  const confirm = page.getByRole('dialog', { name: '참여 목록에서 뺄까요?' })
  await confirm.getByRole('button', { name: '참여 목록에서 빼기' }).click()
  await expect(confirm).toBeHidden()
  await expect(page.getByRole('button', { name: `${d.handle} 참여 목록에서 빼기`, exact: true })).toHaveCount(0)
  await expect(tab(page, /^참여 현황/)).toContainText('2')

  // CSV 내보내기: 엑셀용 UTF-8 BOM + 파일 이름
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'CSV 내보내기' }).click()])
  expect(download.suggestedFilename()).toBe(`${c.code}_참여현황_${seoulDate(0)}.csv`)
  const bytes = readFileSync((await download.path())!)
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
  const csv = bytes.subarray(3).toString('utf8')
  expect(csv.split('\r\n')[0]).toBe('번호,이름,채널 아이디,플랫폼,팔로워,카테고리,채널 분류,참여 단계,게시물 주소,메모,추가일,최근 변경')
  expect(csv).toContain(`https://www.instagram.com/p/e2e${RUN}/`)
  expect(csv).not.toContain(`,${d.handle.replace(/^@/, '')},`)

  // 활동 탭: 단계 변경 기록
  await tab(page, /^활동/).click()
  await expect(page.getByRole('tabpanel').getByText(`${a.handle}: 신청 → 게시 확인`)).toBeVisible()
})

test('머리글 상태: 완료는 확인 후 바뀌고 추가가 막힌다 · 다른 탭이 먼저 바꾼 상태는 덮어쓰지 않는다(409)', async ({ page, request }) => {
  const c = await createCampaign(request, `e2e 상태 ${RUN}`)
  await page.goto(`/admin/campaigns/${c.id}`)
  const status = page.locator('#header-status')
  await status.selectOption('completed')
  const confirm = page.getByRole('dialog', { name: '캠페인을 완료로 바꿀까요?' })
  await confirm.getByRole('button', { name: '완료로 바꾸기' }).click()
  await expect(page.getByText('캠페인 상태를 완료로 바꿨어요')).toBeVisible()
  await expect(page.getByRole('button', { name: '인플루언서 추가' }).first()).toBeDisabled()

  // 다른 탭에서 먼저 일시중지로 바꿈 → 이 화면(완료로 보는 중)에서 진행 중으로 바꾸면 409 사유 + 최신 상태
  await call(request, 'PATCH', `/api/admin/campaigns/${c.id}`, { status: 'paused', expected: { status: 'completed' } })
  await status.selectOption('in_progress')
  await expect(page.getByText(/다른 곳에서 상태가 먼저 '일시중지'로 바뀌었/)).toBeVisible()
  await expect(status).toHaveValue('paused')
  expect((await call<{ campaign: { status: string } }>(request, 'GET', `/api/admin/campaigns/${c.id}`)).campaign.status).toBe('paused')
})

test('목록: CMP 코드로 찾고 새로 고쳐도 검색어가 남으며, 결과가 없으면 빈 상태 · 표 보기는 1440 화면에서 가로로 넘치지 않는다 · 없는 캠페인은 바로 안내', async ({ page, request }) => {
  const c = await createCampaign(request, `e2e 목록 ${RUN}`)
  await page.goto('/admin/campaigns')
  await expect(page).toHaveTitle('캠페인 · simfle')
  // 대시보드·사이드바와 같은 이름·같은 기준(모집 중 + 진행 중)
  await expect(page.getByText('모집·진행 중 캠페인', { exact: true })).toBeVisible()
  await expect(page.getByText(/053-F0\d/)).toHaveCount(0)
  await page.getByLabel('캠페인 검색').fill(c.code)
  await expect(page).toHaveURL(new RegExp(`q=${c.code}`))
  const card = page.getByRole('link', { name: escapeRe(c.name) })
  await expect(card).toHaveCount(1)
  await page.reload()
  await expect(page.getByLabel('캠페인 검색')).toHaveValue(c.code)
  await expect(card).toHaveCount(1)

  await page.getByLabel('캠페인 검색').fill(`없는캠페인-${RUN}`)
  await expect(page.getByText('조건에 맞는 캠페인이 없어요')).toBeVisible()
  await page.getByRole('button', { name: '조건 지우기' }).click()
  await expect(page).not.toHaveURL(/q=/)

  await page.getByRole('group', { name: '보기 방식' }).getByRole('button', { name: '표' }).click()
  await expect(page).toHaveURL(/view=table/)
  const row = page.getByRole('row', { name: escapeRe(c.name) })
  await expect(row).toBeVisible()
  await expect(row.getByText('자동화 실패 2')).toBeVisible()
  const overflow = await page.locator('table').first().evaluate((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)

  await row.getByRole('link', { name: escapeRe(c.name) }).click()
  await expect(page).toHaveURL(new RegExp(`/admin/campaigns/${c.id}$`))
  await page.goBack()
  await expect(page).toHaveURL(/view=table/)

  // 없는 캠페인: 무한 '불러오는 중' 없이 안내 + 목록으로 돌아가는 버튼
  await page.goto('/admin/campaigns/999999')
  await expect(page.getByRole('heading', { level: 1, name: '캠페인을 찾을 수 없어요' })).toBeVisible({ timeout: 3_000 })
  await expect(page.getByRole('link', { name: '캠페인 목록 보기' })).toHaveAttribute('href', '/admin/campaigns')
  await expect(page).toHaveTitle('찾을 수 없는 캠페인 · simfle')
})

test('같은 참여자는 탭마다 같은 진실: 참여 현황에서 게시 확인으로 옮긴 주소가 배송·게시물 탭에도 같은 주소·게시 확인으로 보이고, 머리 숫자는 단계 범례와 같은 이름이다', async ({ page, request }) => {
  const c = await createCampaign(request, `QA 한진실 ${RUN}`)
  const [a, b] = await addPeople(request, c.id, 2, 30)
  // a: 선정 → 게시 확인(주소와 함께) · b: 신청자로 남김(목표 숫자에 넣지 않음)
  await call(request, 'PATCH', `/api/admin/participations/${a.pid}`, { stage: 'approved', expected_stage: 'applied' })
  const url = `https://www.instagram.com/p/qa${RUN}/`
  await call(request, 'PATCH', `/api/admin/participations/${a.pid}`, { stage: 'upload_confirmed', content_url: url, expected_stage: 'approved' })

  // 참여 현황(표)에 적힌 주소
  await page.goto(`/admin/campaigns/${c.id}?view=table`)
  await expect(page.getByRole('link', { name: new RegExp(`qa${RUN}`) }).first()).toHaveAttribute('href', url)

  // 머리 '참여 현황': 목표와 견주는 수는 선정 이후(1), 신청자(1)는 따로 · 합친 숫자는 '게시 확인·완료'
  const aside = page.getByRole('complementary', { name: '참여 진행' })
  await expect(aside).toContainText('선정 이후 참여자 기준')
  await expect(aside).toContainText('신청 1명은 따로 세요')
  await expect(aside.locator('div').filter({ hasText: /^게시 확인·완료/ }).getByRole('definition')).toHaveText('1')
  await expect(aside).not.toContainText('진행 중')

  // 배송·게시물 탭: 같은 사람 줄의 게시물 칸이 '미제출'이 아니라 같은 주소의 '게시 확인'
  await page.goto(`/admin/campaigns/${c.id}?tab=fulfillment`)
  const row = page.getByRole('list', { name: '배송·게시물 목록' }).locator(':scope > li').filter({ hasText: a.handle })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('게시 확인')
  await expect(row).not.toContainText('미제출')
  await expect(row.getByRole('link', { name: '게시물 열기' })).toHaveAttribute('href', url)
  // 신청자는 배송 대상이 아니다
  await expect(page.getByRole('list', { name: '배송·게시물 목록' }).locator(':scope > li').filter({ hasText: b.handle })).toHaveCount(0)
})
