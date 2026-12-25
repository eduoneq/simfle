/**
 * 053-F05 이메일 초안 검토(보내기 확정 후 보내기) — 핵심 흐름 e2e (데스크톱)
 * 검수 기준: "승인(보내기 확정) 전에는 발송되지 않고, 확정 후 결과(성공/실패)가 남는다. 차단 우회는 하지 않는다."
 * 화면 용어: 초안 · 보내기 확정 · 보내는 중 · 보냄 · 실패 (docs/SIMFLE_UI.md 용어 사전). API 경로·코드 키(approve/send)는 그대로입니다.
 * 다른 spec 이 먼저 돌아도 통과하도록 고유한 제목·주소로 자기 데이터를 만들고, 전역 건수 대신 서버 값과 화면 값을 비교합니다.
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

interface DraftDto {
  id: number
  status: string
  subject: string
  updated_at: string
}

async function createDraft(request: APIRequestContext, data: Record<string, unknown>): Promise<DraftDto> {
  const res = await request.post('/api/admin/emails', { data })
  expect(res.status(), await res.text()).toBe(201)
  return res.json()
}

async function detail(request: APIRequestContext, id: number): Promise<{ draft: DraftDto; logs: Array<{ result: string; mode: string }> }> {
  const res = await request.get(`/api/admin/emails/${id}`)
  expect(res.ok()).toBe(true)
  return res.json()
}

const editor = (page: Page) => page.getByRole('region', { name: '메일 검토' })
const sendDialog = (page: Page) => page.getByRole('dialog', { name: '메일 1건을 보낼까요?' })
const approveDialog = (page: Page) => page.getByRole('dialog', { name: '이 메일을 보낼 내용으로 확정할까요?' })

/** 메일 상태 탭의 건수(탭 이름 '초안 12' 의 숫자) */
async function tabCount(page: Page, label: string): Promise<number> {
  const text = await page.getByRole('tablist', { name: '메일 상태' }).getByRole('tab', { name: new RegExp(`^${label}`) }).innerText()
  return Number(text.match(/\d+/)?.[0] ?? 0)
}

test('새 메일: 여러 주소는 거절 → 확정 전 보내기 불가 → 확정·보내기(더블클릭해도 1번) → 데모 결과(성공) 1건, 건수 일치', async ({ page }) => {
  const id = uid()
  const subject = `e2e 작성 ${id}`
  const actions: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/api\/admin\/emails\/\d+\/(approve|send)$/.test(r.url())) actions.push(r.url().split('/').pop()!)
  })

  await page.goto('/admin/emails')
  await page.getByRole('button', { name: '새 메일 쓰기' }).first().click()
  const compose = page.getByRole('dialog', { name: '새 메일 초안' })
  await compose.getByRole('textbox', { name: /^받는 주소/ }).fill(`a-${id}@example.com, b-${id}@example.com`)
  await compose.getByRole('textbox', { name: /^제목/ }).fill(subject)
  await compose.getByRole('textbox', { name: /^본문/ }).fill('e2e 본문입니다.\n둘째 줄')
  await compose.getByRole('button', { name: '초안 만들기' }).click()
  // 거절 문구는 shared/schemas 의 SINGLE_ADDRESS_MESSAGE(문체 변경과 무관하게 앞부분으로 확인)
  await expect(compose.getByText(/^주소는 1개만 입력할 수 있/)).toBeVisible()
  await compose.getByRole('textbox', { name: /^받는 주소/ }).fill(`reader-${id}@example.com`)
  await compose.getByRole('button', { name: '초안 만들기' }).click()
  await expect(page).toHaveURL(/\/admin\/emails\/\d+\?tab=draft$/)
  const draftId = Number(new URL(page.url()).pathname.split('/').pop())

  const ed = editor(page)
  await expect(ed.getByRole('heading', { name: subject })).toBeVisible()
  await expect(ed.getByRole('button', { name: '보내기', exact: true })).toHaveCount(0)
  // 화면을 거치지 않고 바로 보내도 서버가 막는다
  const direct = await page.request.post(`/api/admin/emails/${draftId}/send`, { data: {} })
  expect(direct.status()).toBe(409)
  expect((await direct.json()).error.code).toBe('NOT_APPROVED')

  await ed.getByRole('button', { name: '보내기 확정', exact: true }).click()
  await approveDialog(page).getByRole('button', { name: '보내기 확정', exact: true }).dblclick()
  await expect(ed.getByText(/^보내기 확정 · /)).toBeVisible()

  await ed.getByRole('button', { name: '보내기', exact: true }).click()
  await expect(sendDialog(page).getByText('데모: 실제로 나가지 않아요')).toBeVisible()
  await sendDialog(page).getByRole('button', { name: '데모로 보내기' }).dblclick()
  await expect(ed.getByText(/^보냄 · /)).toBeVisible()
  await expect(ed.getByText('데모 발송').first()).toBeVisible()
  const success = ed.getByRole('row').filter({ hasText: '성공' })
  await expect(success).toHaveCount(1)
  await expect(success.getByText('데모')).toBeVisible()

  expect(actions).toEqual(['approve', 'send'])
  await expect(page.getByText(/보내지 못했어요|확정하지 못했어요/)).toHaveCount(0)
  const after = await detail(page.request, draftId)
  expect(after.draft.status).toBe('sent')
  expect(after.logs.map((l) => [l.result, l.mode])).toEqual([['success', 'demo']])

  // 메일은 메뉴에 없고 홈 할 일·캠페인 탭에서 들어옵니다 — 화면의 처리할 건수(초안 + 보내기 확정 + 실패) = 서버의 처리 대기 건수
  await expect
    .poll(async () => {
      const counts = await (await page.request.get('/api/admin/nav-counts')).json()
      const shown = (await tabCount(page, '초안')) + (await tabCount(page, '보내기 확정')) + (await tabCount(page, '실패'))
      return shown === counts.emails_pending
    })
    .toBe(true)
})

test('두 탭: A 에서 확정한 뒤 B 에서 고치면, A 의 예전 화면에서는 보내지 않고 이유가 보인다', async ({ page, context }) => {
  const id = uid()
  const d = await createDraft(page.request, { to_email: `twotab-${id}@example.com`, subject: `e2e 두 탭 ${id}`, body: '원래 본문' })
  expect((await page.request.post(`/api/admin/emails/${d.id}/approve`, { data: { expected_updated_at: d.updated_at } })).status()).toBe(200)

  await page.goto(`/admin/emails/${d.id}`)
  const a = editor(page)
  await expect(a.getByRole('button', { name: '보내기', exact: true })).toBeVisible()

  const pageB = await context.newPage()
  await pageB.goto(`/admin/emails/${d.id}`)
  const b = editor(pageB)
  await b.getByRole('textbox', { name: /^제목/ }).fill(`e2e 두 탭 ${id} B 수정`)
  await b.getByRole('button', { name: '저장', exact: true }).click()
  await expect(b.getByText('내용이 바뀌어 보내기 확정이 풀렸어요')).toBeVisible()

  await a.getByRole('button', { name: '보내기', exact: true }).click()
  await sendDialog(page).getByRole('button', { name: '데모로 보내기' }).click()
  const alert = a.getByRole('alert').filter({ hasText: '보내지 못했어요' })
  // 영문 오류 코드는 화면 글자가 아니라 data-error-code 로만 남깁니다(문구 원칙 4).
  await expect(alert).toHaveAttribute('data-error-code', 'DRAFT_CHANGED')
  await expect(alert).toContainText('다른 곳에서 메일이 바뀌었')
  await expect(alert).not.toContainText('DRAFT_CHANGED')
  // 최신 내용으로 다시 맞추고, 확정 전 상태이므로 보내기 버튼이 없다
  await expect(a.getByRole('textbox', { name: /^제목/ })).toHaveValue(`e2e 두 탭 ${id} B 수정`)
  await expect(a.getByRole('button', { name: '보내기', exact: true })).toHaveCount(0)
  await expect(a.getByRole('button', { name: '보내기 확정', exact: true })).toBeVisible()
  const now = await detail(page.request, d.id)
  expect(now.draft.status).toBe('draft')
  expect(now.logs).toHaveLength(0)
  await pageB.close()
})

test('수신 거부(.invalid): 사유가 보이고 다시 보내기·다시 확정 버튼이 없으며, 주소를 고쳐 저장해야 다시 확정할 수 있다', async ({ page }) => {
  const id = uid()
  const d = await createDraft(page.request, { to_email: `nobody-${id}@blocked.invalid`, subject: `e2e 수신 거부 ${id}`, body: '본문' })
  expect((await page.request.post(`/api/admin/emails/${d.id}/approve`, { data: {} })).status()).toBe(200)

  await page.goto(`/admin/emails/${d.id}`)
  const ed = editor(page)
  await ed.getByRole('button', { name: '보내기', exact: true }).click()
  await sendDialog(page).getByRole('button', { name: '데모로 보내기' }).click()
  await expect(ed.getByText('실패 · 받는 메일 서버가 거부했어요')).toBeVisible()
  await expect(ed.getByText(/사유: 수신 서버를 찾을 수 없/)).toBeVisible()
  for (const name of ['보내기', '다시 보내기', '보내기 확정', '다시 확정', '확정 취소']) {
    await expect(ed.getByRole('button', { name, exact: true })).toHaveCount(0)
  }
  await expect(ed.getByRole('row').filter({ hasText: '실패' })).toHaveCount(1)
  for (const action of ['send', 'approve', 'revoke']) {
    const r = await page.request.post(`/api/admin/emails/${d.id}/${action}`, { data: {} })
    expect((await r.json()).error.code, action).toBe('PERMANENT_FAILURE')
  }

  await ed.getByRole('button', { name: '받는 주소 고치기' }).click()
  const focused = page.locator('input:focus')
  await expect(focused).toHaveValue(`nobody-${id}@blocked.invalid`)
  await focused.fill(`fixed-${id}@example.com`)
  await ed.getByRole('button', { name: '저장', exact: true }).click()
  await expect(ed.getByRole('button', { name: '보내기 확정', exact: true })).toBeEnabled()
  expect((await detail(page.request, d.id)).draft.status).toBe('draft')
})

test('저장하지 않은 수정이 있으면 사이드바로 나가기 전에 확인하고, 계속 고치면 입력이 그대로 남는다', async ({ page }) => {
  const id = uid()
  const d = await createDraft(page.request, { to_email: `guard-${id}@example.com`, subject: `e2e 이동 확인 ${id}`, body: '본문' })
  await page.goto(`/admin/emails/${d.id}`)
  const subject = editor(page).getByRole('textbox', { name: /^제목/ })
  await subject.fill(`e2e 이동 확인 ${id} 수정 중`)

  const nav = page.getByRole('navigation', { name: '운영자 메뉴' })
  const guard = page.getByRole('dialog', { name: '저장하지 않은 변경 사항이 있어요' })
  const home = nav.getByRole('link', { name: '홈', exact: true })
  await home.click()
  await expect(guard).toBeVisible()
  await guard.getByRole('button', { name: '계속 고치기' }).click()
  await expect(page).toHaveURL(new RegExp(`/admin/emails/${d.id}$`))
  await expect(subject).toHaveValue(`e2e 이동 확인 ${id} 수정 중`)

  await home.click()
  await guard.getByRole('button', { name: '버리고 나가기' }).click()
  await expect(page).toHaveURL(/\/admin$/)
  expect((await detail(page.request, d.id)).draft.subject).toBe(`e2e 이동 확인 ${id}`)
})
