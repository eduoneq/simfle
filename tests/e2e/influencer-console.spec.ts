/**
 * 인플루언서 화면 — 없는 캠페인 안내, 로그인 안내와 돌아오기, 마이페이지 라벨·저장,
 * 내 캠페인의 '지금 할 일'(배송지 입력 → 배송지 확인 → 게시물 주소 제출), 배송지 입력 링크, 신청 흐름, 로그인 실패.
 * 다른 spec 이 먼저 돌아도 통과하도록 테스트마다 새 인플루언서를 가입시켜 자기 데이터를 만듭니다(데모 계정은 읽기만).
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

// 가입·로그인은 접속 주소마다 1분에 10번까지라, 이 파일의 요청은 따로 주소를 씁니다(테스트 서버는 TRUST_PROXY 를 켬).
test.use({ extraHTTPHeaders: { 'x-forwarded-for': `10.66.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}` } })

let seq = 0

async function registerInfluencer(page: Page, label: string): Promise<string> {
  const stamp = `${Date.now()}${seq++}`
  const email = `e2e.inf.${label}.${stamp}@example.com`
  const res = await page.request.post('/api/influencer/register', {
    data: { email, password: 'password1', display_name: `테스트 ${label}`, handle: `@e2e_${label}_${stamp}` },
  })
  expect(res.status(), `가입 ${label}`).toBe(201)
  return email
}

/** 모집 중으로 열린 캠페인 하나(없으면 모집 중·마감 전 캠페인을 공개 목록에 엽니다) */
async function openCampaign(request: APIRequestContext): Promise<{ id: number; product_name: string; alcohol: number }> {
  const listed = (await (await request.get('/api/public/campaigns')).json()) as { items: Array<{ id: number; product_name: string; alcohol: number }> }
  if (listed.items?.length) return listed.items[0]
  const today = new Date().toISOString().slice(0, 10)
  const all = (await (await request.get('/api/admin/campaigns')).json()) as { items: Array<{ id: number; status: string; recruit_deadline: string | null }> }
  const pick = all.items.find((c) => ['recruiting', 'in_progress'].includes(c.status) && (!c.recruit_deadline || c.recruit_deadline >= today))
  expect(pick, '모집할 수 있는 캠페인').toBeTruthy()
  expect((await request.patch(`/api/admin/campaigns/${pick!.id}/listing`, { data: { is_open: true } })).ok()).toBeTruthy()
  const again = (await (await request.get('/api/public/campaigns')).json()) as { items: Array<{ id: number; product_name: string; alcohol: number }> }
  return again.items.find((c) => c.id === pick!.id)!
}

test('없는 캠페인은 3초 안에 안내와 모집 캠페인 버튼', async ({ page }) => {
  await page.goto('/campaigns/9999')
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { level: 1, name: '모집이 끝났거나 없는 캠페인이에요' })).toBeVisible({ timeout: 3_000 })
  await expect(page.getByText('불러오는 중', { exact: false }).filter({ visible: true })).toHaveCount(0)
  await expect(page).toHaveTitle('찾을 수 없는 캠페인 · simfle')
  await main.getByRole('link', { name: '모집 캠페인 보기' }).click()
  await page.waitForURL('**/campaigns')
  await expect(main.getByRole('heading', { level: 1, name: '모집 캠페인' })).toBeVisible()
  await expect(page).toHaveTitle('모집 캠페인 · simfle')
})

test('없는 배송지 입력 링크는 3초 안에 안내와 돌아갈 버튼', async ({ page }) => {
  await page.goto('/ship/no-such-token-0000000000')
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { level: 1, name: '배송지 입력 링크를 열 수 없어요' })).toBeVisible({ timeout: 3_000 })
  await expect(main.getByRole('link', { name: '내 캠페인 보기' })).toHaveAttribute('href', '/influencer/dashboard')
})

test('로그인하지 않으면 로그인 안내, 로그인하면 보던 화면으로 돌아온다', async ({ page }) => {
  await page.goto('/influencer/dashboard')
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: '로그인이 필요해요' })).toBeVisible({ timeout: 3_000 })
  await main.getByRole('link', { name: '로그인', exact: true }).click()
  await page.waitForURL(/\/influencer\/login\?next=%2Finfluencer%2Fdashboard/)
  await expect(page).toHaveTitle('인플루언서 로그인 · simfle')

  // 빈 칸으로 보내면 칸 아래에 한국어 안내, 카드가 한 번 흔들림
  await main.getByRole('button', { name: '로그인' }).click()
  await expect(main.getByText('이메일을 입력해 주세요.')).toBeVisible()
  await expect(main.locator('.sf-shake')).toHaveCount(1)

  // 틀린 비밀번호 — 해요체 오류
  await main.getByLabel('이메일').fill('demo.influencer@example.com')
  await main.getByLabel('비밀번호').fill('wrong-password')
  await main.getByRole('button', { name: '로그인' }).click()
  await expect(main.getByRole('alert')).toContainText('이메일 또는 비밀번호가 맞지 않아요')

  await main.getByLabel('비밀번호').fill('demo-pass')
  await main.getByRole('button', { name: '로그인' }).click()
  await page.waitForURL('**/influencer/dashboard')
  await expect(main.getByRole('heading', { level: 1, name: '내 캠페인' })).toBeVisible()

  // 로그인한 채로 로그인 화면을 열면 로그인 폼 대신 내 캠페인
  await page.goto('/influencer/login')
  await page.waitForURL('**/influencer/dashboard')
  await expect(main.getByRole('heading', { level: 1, name: '내 캠페인' })).toBeVisible()
})

test('마이페이지: 연락처·배송지·채널 묶음, 모든 칸에 보이는 라벨, 저장 결과가 남는다', async ({ page }) => {
  // 데모 계정은 읽기만 — 라벨·묶음 확인
  const login = await page.request.post('/api/influencer/login', { data: { email: 'demo.influencer@example.com', password: 'demo-pass' } })
  expect(login.ok()).toBeTruthy()
  await page.goto('/influencer/me')
  const main = page.getByRole('main')
  for (const name of ['연락처', '배송지', '채널']) await expect(main.getByRole('group', { name })).toBeVisible()
  await expect(main.getByLabel('팔로워 수')).toHaveValue(/^\d{1,3}(,\d{3})*$/)
  const unlabeled = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLInputElement>('main input:not([type=hidden]):not([type=checkbox])'))
      .filter((el) => el.getBoundingClientRect().width > 0)
      .filter((el) => {
        const label = el.id ? document.querySelector<HTMLElement>(`label[for="${CSS.escape(el.id)}"]`) : null
        return !label || label.getBoundingClientRect().width === 0
      })
      .map((el) => el.name),
  )
  expect(unlabeled, '보이는 라벨이 없는 칸').toEqual([])
  await expect(page).toHaveTitle('마이페이지 · simfle')

  // 새 계정으로 저장 — 숫자가 아닌 팔로워 수는 보내지 않고, 고친 값은 다시 열어도 남음
  await page.context().clearCookies()
  await registerInfluencer(page, 'me')
  await page.goto('/influencer/me')
  await main.getByLabel('팔로워 수').fill('많음')
  await main.getByRole('button', { name: '저장' }).click()
  await expect(main.getByText('팔로워 수는 숫자만 입력해 주세요.')).toBeVisible()
  expect(((await (await page.request.get('/api/influencer/me')).json()) as { followers: number | null }).followers ?? 0).toBe(0)

  await main.getByLabel('휴대폰 번호').fill('010-1234-5678')
  await main.getByLabel('받는 분').fill('김테스트')
  await main.getByLabel('주소', { exact: true }).fill('서울시 중구 세종대로 110')
  await main.getByLabel('팔로워 수').fill('3,400')
  await main.getByRole('button', { name: '저장' }).click()
  await expect(main.getByRole('status').filter({ hasText: '저장했어요' })).toBeVisible()
  const saved = (await (await page.request.get('/api/influencer/me')).json()) as { phone: string; recipient_name: string; address1: string; followers: number }
  expect(saved).toMatchObject({ phone: '010-1234-5678', recipient_name: '김테스트', address1: '서울시 중구 세종대로 110', followers: 3400 })
  await page.reload()
  await expect(main.getByLabel('받는 분')).toHaveValue('김테스트')
  await expect(main.getByLabel('팔로워 수')).toHaveValue('3,400')
})

test('신청한 캠페인이 없으면 빈 상태와 모집 캠페인 버튼', async ({ page }) => {
  await registerInfluencer(page, 'empty')
  await page.goto('/influencer/dashboard')
  const main = page.getByRole('main')
  await expect(main.getByText('아직 신청한 캠페인이 없어요')).toBeVisible()
  await expect(main.getByRole('link', { name: '모집 캠페인 보기' })).toHaveAttribute('href', '/campaigns')
  await expect(page).toHaveTitle('내 캠페인 · simfle')
})

test('캠페인 상세: 로그인 전 로그인 버튼, 로그인 뒤 동의 체크와 신청 버튼 하나', async ({ page, request }) => {
  const campaign = await openCampaign(request)
  await page.goto(`/campaigns/${campaign.id}`)
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { level: 1, name: campaign.product_name })).toBeVisible()
  for (const name of ['제공 내용', '일정', '가이드', '신청']) await expect(main.getByRole('heading', { level: 2, name, exact: true })).toBeVisible()
  await expect(main.getByRole('link', { name: '로그인하고 신청하기' })).toHaveAttribute('href', `/influencer/login?next=${encodeURIComponent(`/campaigns/${campaign.id}`)}`)
  await expect(main.locator('input:visible')).toHaveCount(0)

  await registerInfluencer(page, 'apply')
  await page.reload()
  const applyButton = main.getByRole('button', { name: '신청하기' })
  await expect(applyButton).toBeDisabled()
  await main.getByLabel('팔로워 수').fill('1,500')
  await main.getByLabel('광고 표시에 동의해요').check()
  if (campaign.alcohol) await main.getByLabel('만 19세 이상이에요').check()
  await expect(applyButton).toBeEnabled()
  // 화면에 주 버튼(파란 바탕)은 하나
  await expect(main.locator('button.bg-brand-600, a.bg-brand-600')).toHaveCount(1)
  await applyButton.click()
  await expect(main.getByRole('status').filter({ hasText: '신청했어요' })).toBeVisible()
  await expect(main.getByRole('link', { name: '내 캠페인 보기' })).toBeVisible()

  const dash = (await (await page.request.get('/api/influencer/dashboard')).json()) as { items: Array<{ campaign_id: number; stage: string }> }
  expect(dash.items.find((it) => it.campaign_id === campaign.id)?.stage).toBe('applied')
  await page.reload()
  await expect(main.getByText('이미 신청했어요')).toBeVisible()
  await expect(main.getByRole('button', { name: '신청하기' })).toHaveCount(0)
})

test("내 캠페인: 단계마다 '지금 할 일' 하나 — 배송지 입력 → 배송지 확인 → 게시물 주소 제출", async ({ page, request }) => {
  const campaign = await openCampaign(request)
  await registerInfluencer(page, 'todo')
  const applied = await page.request.post(`/api/influencer/campaigns/${campaign.id}/apply`, { data: { followers: 2000, ad_consent: true, age_confirmed: true } })
  expect(applied.status()).toBe(201)
  const participationId = ((await applied.json()) as { id: number }).id

  const main = page.getByRole('main')
  const card = () => main.getByRole('listitem').filter({ has: page.getByRole('heading', { name: campaign.product_name }) })

  // 신청만 한 단계: 할 일 버튼 없이 진행 상황만
  await page.goto('/influencer/dashboard')
  await expect(card().getByText('선정 결과를 기다리고 있어요')).toBeVisible()
  await expect(card().getByRole('link')).toHaveCount(0)
  await expect(card().getByRole('button')).toHaveCount(0)

  // 선정 → 배송지가 비어 있으니 '배송지 입력'
  expect((await request.patch(`/api/admin/participations/${participationId}`, { data: { stage: 'approved' } })).ok()).toBeTruthy()
  await page.reload()
  await expect(main.getByText(/지금 할 일/).first()).toBeInViewport()
  await expect(card().getByText('배송지를 입력해 주세요')).toBeVisible()
  const toShip = card().getByRole('link', { name: '배송지 입력' })
  await expect(toShip).toHaveAttribute('href', /^\/ship\/[A-Za-z0-9_-]{16,}$/)
  await expect(main.locator('a.bg-brand-600, button.bg-brand-600')).toHaveCount(1)

  // 배송지 입력 링크: 빈 칸은 한국어 안내, 채우면 저장
  await toShip.click()
  await page.waitForURL(/\/ship\//)
  const token = page.url().split('/ship/')[1]
  await expect(page).toHaveTitle('배송지 입력 · simfle')
  await expect(main.getByRole('heading', { level: 1, name: campaign.product_name })).toBeVisible()
  await main.getByRole('button', { name: '배송지 저장' }).click()
  await expect(main.getByText('받는 분 이름을 입력해 주세요.')).toBeVisible()
  await main.getByLabel('받는 분').fill('이배송')
  await main.getByLabel('휴대폰 번호').fill('010-3333-4444')
  await main.getByLabel(/^주소/).fill('부산시 해운대구 센텀로 1')
  await main.getByRole('button', { name: '배송지 저장' }).click()
  await expect(main.getByRole('status').filter({ hasText: '배송지를 저장했어요' })).toBeVisible()
  const portal = (await (await page.request.get(`/api/public/ship/${token}`)).json()) as { status: string; recipient_name: string; address1: string }
  expect(portal).toMatchObject({ status: 'ready_to_ship', recipient_name: '이배송', address1: '부산시 해운대구 센텀로 1' })

  // 주소가 있으면 '배송지 확인'
  await page.goto('/influencer/dashboard')
  await expect(card().getByRole('link', { name: '배송지 확인' })).toBeVisible()

  // 발송 → 게시물 주소 제출 폼. 형식 오류·허용되지 않는 주소는 한국어로, 보내지 않음
  const dash = (await (await page.request.get('/api/influencer/dashboard')).json()) as { items: Array<{ id: number; shipment_id: number }> }
  const shipmentId = dash.items.find((it) => it.id === participationId)!.shipment_id
  expect((await request.post(`/api/admin/shipments/${shipmentId}/ship`, { data: { carrier: 'cj', tracking_number: '123456789012' } })).ok()).toBeTruthy()
  await page.reload()
  const url = card().getByLabel(/게시물 주소/)
  const submit = card().getByRole('button', { name: '게시물 주소 제출' })
  await url.fill('게시물 주소')
  await submit.click()
  await expect(card().getByText('공개된 게시물 주소(https://로 시작)만 제출할 수 있어요.', { exact: false })).toBeVisible()
  await expect(url).toHaveAttribute('aria-invalid', 'true')
  await url.fill('https://example.com/posts/1')
  await submit.click()
  await expect(card().getByText('인스타그램·유튜브·틱톡·스레드·네이버 블로그 게시물 주소만 제출할 수 있어요.')).toBeVisible()
  const before = (await (await request.get(`/api/admin/campaigns/${campaign.id}/fulfillment`)).json()) as { items: Array<{ participation_id: number; post: { url: string } | null }> }
  expect(before.items.find((it) => it.participation_id === participationId)?.post ?? null).toBeNull()

  // 앞부분(https://) 없이 붙여 넣어도 받아서 제출
  await url.fill('instagram.com/p/e2eInfluencerConsole')
  await submit.click()
  await expect(card().getByRole('status').filter({ hasText: '게시물 주소를 제출했어요' })).toBeVisible()
  const after = (await (await request.get(`/api/admin/campaigns/${campaign.id}/fulfillment`)).json()) as { items: Array<{ participation_id: number; post: { id: number; url: string } | null }> }
  const post = after.items.find((it) => it.participation_id === participationId)?.post
  expect(post?.url).toBe('https://instagram.com/p/e2eInfluencerConsole')

  // 새로 고침해도 제출한 상태가 남는다(서버의 post_status) — 제출 폼 대신 '제출했어요 · 검수 중'
  await page.reload()
  await expect(card().getByText('제출했어요 · 검수 중')).toBeVisible()
  await expect(card().getByRole('button', { name: '게시물 주소 제출' })).toHaveCount(0)

  // 배송지 입력 링크: 보낸 뒤에는 주소를 잠그고, 이미 낸 게시물은 제출 칸을 접어 '다시 내기'만 둡니다
  await page.goto(`/ship/${token}`)
  await expect(main.getByText('발송된 뒤에는 운영팀에 문의해 주세요', { exact: false })).toBeVisible()
  await expect(main.getByLabel('받는 분')).toHaveCount(0)
  await expect(main.getByRole('button', { name: '배송지 저장' })).toHaveCount(0)
  await expect(main.getByLabel('게시물 주소')).toHaveCount(0)
  await main.getByRole('button', { name: '다른 주소로 다시 내기' }).click()
  await expect(main.getByLabel('게시물 주소')).toBeFocused()
  await page.goto('/influencer/dashboard')

  // 반려되면 사유와 함께 다시 제출할 수 있다
  const reason = '광고 표시 해시태그가 빠졌어요'
  expect((await request.post(`/api/admin/posts/${post!.id}/review`, { data: { decision: 'rejected', reason } })).ok()).toBeTruthy()
  await page.reload()
  await expect(card().getByText('게시물이 반려됐어요')).toBeVisible()
  await expect(card().getByText(reason, { exact: false })).toBeVisible()
  await card().getByLabel(/게시물 주소/).fill('instagram.com/p/e2eInfluencerConsole2')
  await card().getByRole('button', { name: '다시 제출' }).click()
  await expect(card().getByText('제출했어요 · 검수 중')).toBeVisible()
  await expect(card().getByText(reason, { exact: false })).toHaveCount(0)
})
