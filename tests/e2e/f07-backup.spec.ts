/**
 * 053-F07 백업·복원 — 핵심 여정 e2e (데스크톱). 화면은 설정 › 백업·복원(/admin/backup).
 * 검수 기준: 샘플 데이터로 백업·복원이 한 번 재현되고, 절차가 문서로 남는다.
 *
 * 다른 spec 이 먼저 돌아도 통과하도록, 매번 고유한 회사명·메모로 자기 데이터를 만들고 전역 건수에 기대지 않습니다.
 * 복원은 이 spec 이 만든 백업(이 spec 안에서 만든 시점)으로만 하고, 끝에 복원 전 자동 백업으로 되돌려 둡니다.
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { REQUEST_STATUS_LABEL } from '../../shared/domain'

/** 요청 서랍의 버튼 이름은 용어 사전 라벨 상수로 만듭니다(라벨이 바뀌어도 화면과 같은 말). */
const ACCEPT = REQUEST_STATUS_LABEL.approved
const DECLINE = REQUEST_STATUS_LABEL.rejected
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const uniq = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
let ipSeq = Math.floor(Math.random() * 200)
// 공개 요청 폼의 요청 제한(10분 20건)에 걸리지 않게 API 로 만드는 요청마다 다른 주소로 보냅니다.
const forwardedFor = () => ({ 'x-forwarded-for': `10.${Math.floor(Math.random() * 250)}.${ipSeq++ % 250}.${Math.floor(Math.random() * 250) + 1}` })

interface BackupItem {
  name: string
  note: string | null
  error: string | null
}

async function createRequest(request: APIRequestContext, company: string) {
  const res = await request.post('/api/public/requests', {
    headers: forwardedFor(),
    data: {
      company_name: company,
      contact_name: '백검수',
      phone: '010-2345-6789',
      email: 'qa-f07@example.com',
      product_name: `${company} 수분크림`,
      product_url: 'https://example.com/products/qa-f07',
      price: 25000,
      monthly_budget: 3_000_000,
      min_influencers: 10,
      category: '뷰티',
      privacy_agreed: true,
    },
  })
  expect(res.status(), await res.text()).toBe(201)
  const body = (await res.json()) as { code: string }
  return { code: body.code, id: Number(body.code.replace(/\D/g, '')) }
}

async function requestStatus(request: APIRequestContext, id: number): Promise<string> {
  const body = (await (await request.get(`/api/admin/requests/${id}`)).json()) as { status?: string; request?: { status: string } }
  return body.status ?? body.request?.status ?? ''
}

async function backups(request: APIRequestContext) {
  return (await (await request.get('/api/admin/backups')).json()) as { items: BackupItem[]; current_counts: Record<string, number> }
}

async function backupWithNote(request: APIRequestContext, note: string): Promise<BackupItem> {
  let found: BackupItem | undefined
  await expect.poll(async () => (found = (await backups(request)).items.find((i) => i.note === note))?.name ?? '').not.toBe('')
  return found!
}

/** 요청 검토 서랍 — 같은 이름의 버튼(목록 탭 등)과 헷갈리지 않게 서랍 안으로 범위를 좁힙니다. */
function requestDrawer(page: Page, company: string) {
  return page.getByRole('dialog').filter({ hasText: company })
}

async function openBackupPage(page: Page) {
  await page.goto('/admin/backup')
  await expect(page.getByRole('heading', { level: 1, name: '설정' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: '설정 메뉴' }).getByRole('link', { name: '백업·복원' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { name: '백업 목록' })).toBeVisible()
}

/** 미리 보기 → '복원' 입력 → 복원 → 결과. double 이면 빠르게 두 번 누릅니다(요청은 한 번만 가야 함). */
async function confirmRestore(page: Page, { double = false } = {}) {
  await expect(page.getByText('검증 통과')).toBeVisible()
  const button = page.getByRole('button', { name: '이 백업으로 복원' })
  await expect(button).toBeDisabled()
  await page.getByLabel('확인을 위해 복원을 입력해 주세요').fill('복원')
  await expect(button).toBeEnabled()
  if (double) await button.dblclick()
  else await button.click()
  await expect(page.getByText('복원했어요', { exact: true })).toBeVisible()
}

/** 이 페이지에서 보낸 POST 요청 수(경로 끝 기준) */
function countPosts(page: Page, suffix: string) {
  const counter = { n: 0 }
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname.endsWith(suffix)) counter.n++
  })
  return counter
}

test.describe('053-F07 백업 → 복원 → 되돌리기', () => {
  test(`화면에서 백업하고, 그 뒤에 ${ACCEPT}한 요청이 복원으로 검토 중으로 돌아오며, 복원 전 자동 백업으로 되돌린다`, async ({ page, context }) => {
    const company = uniq('백업여정')
    const req = await createRequest(page.request, company)
    const note = uniq('e2e 기준점 ')

    const creates = countPosts(page, '/api/admin/backups')
    const restores = countPosts(page, '/api/admin/backups/restore')

    // 1) 지금 백업 (메모) — 빠르게 두 번 눌러도 백업은 하나
    await openBackupPage(page)
    await page.getByLabel('백업 메모 (선택)').fill(note)
    await page.getByRole('button', { name: '지금 백업' }).first().dblclick()
    await expect(page.getByText('백업을 만들었어요').first()).toBeVisible()
    const backup = await backupWithNote(page.request, note)
    expect(creates.n).toBe(1)
    expect((await backups(page.request)).items.filter((i) => i.note === note)).toHaveLength(1)
    // 넓은 화면은 표(좁은 화면용 카드 목록은 숨김)
    await expect(page.getByRole('table').getByText(note)).toBeVisible()

    // 2) 데이터 바꾸기 — 화면에서 요청 수락(캠페인 만들기)
    await page.goto(`/admin/requests/${req.id}`)
    await requestDrawer(page, company).getByRole('button', { name: `${ACCEPT}하기`, exact: true }).click()
    await page.getByRole('dialog', { name: new RegExp(`요청을 ${esc(ACCEPT)}할까요`) }).getByRole('button', { name: `${ACCEPT}하고 캠페인 만들기` }).click()
    await expect.poll(() => requestStatus(page.request, req.id)).toBe('approved')

    // 3) 목록의 '복원' → 미리 보기 → '복원' 입력 → 복원
    await openBackupPage(page)
    await page.getByRole('button', { name: `${backup.name} 백업으로 복원` }).click()
    await expect(page.getByLabel('복원할 백업')).toHaveValue(backup.name)
    await confirmRestore(page, { double: true })
    expect(restores.n).toBe(1)
    await expect(page.getByText('미리 본 뒤 현재 데이터가 바뀌었어요')).toHaveCount(0)
    const result = page.getByRole('status').filter({ hasText: '복원했어요' })
    await expect(result).toContainText(backup.name)
    // 결과 카드의 '복원 전 자동 백업 (되돌리기용)' 바로 아래 줄이 파일 이름입니다(목록 표에도 같은 이름이 있어 범위를 좁힘).
    const preName = (await page.getByText('복원 전 자동 백업 (되돌리기용)').locator('xpath=following-sibling::p[1]').innerText()).trim()
    expect(preName).toMatch(/^simfle-backup-\d{8}-\d{6}-pre-restore(-\d+)?\.json$/)

    // 4) 다른 화면으로 확인 — 요청은 다시 검토 중(수락·반려 버튼), 목록에는 복원 전 자동 백업
    const check = await context.newPage()
    await check.goto(`/admin/requests/${req.id}`)
    await expect(requestDrawer(check, company).getByRole('button', { name: `${ACCEPT}하기`, exact: true })).toBeVisible()
    expect(await requestStatus(page.request, req.id)).toBe('reviewing')
    await expect(page.getByRole('button', { name: `${preName} 백업으로 복원` })).toBeVisible()

    // 5) 되돌리기 — 결과의 '이 백업으로 되돌리기' → 같은 절차로 복원 → 수락 상태로 돌아온다
    await page.getByRole('button', { name: '이 백업으로 되돌리기' }).click()
    await expect(page.getByLabel('복원할 백업')).toHaveValue(preName)
    await confirmRestore(page)
    await expect.poll(() => requestStatus(page.request, req.id)).toBe('approved')
    await check.reload()
    await expect(requestDrawer(check, company)).toContainText(ACCEPT)
    await expect(requestDrawer(check, company).getByRole('button', { name: `${ACCEPT}하기`, exact: true })).toHaveCount(0)
    await check.close()
  })

  test('복원 리허설은 7단계를 모두 통과하고 운영 데이터는 그대로다', async ({ page }) => {
    const before = (await backups(page.request)).current_counts
    await openBackupPage(page)
    await page.getByRole('button', { name: /^(리허설 실행|다시 실행)$/ }).first().click()
    await expect(page.getByText('방금 실행')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('리허설 성공 — 백업 파일에서 샘플 데이터를 그대로 되살렸어요')).toBeVisible()
    const steps = page.getByRole('list', { name: '리허설 단계' }).getByRole('listitem')
    await expect(steps).toHaveCount(7)
    for (let i = 0; i < 7; i++) await expect(steps.nth(i)).toContainText('성공')
    await expect(page.getByText('데모', { exact: true }).first()).toBeVisible()
    expect((await backups(page.request)).current_counts).toEqual(before)
  })
})

test.describe('053-F07 복원할 수 없는 파일 · 두 탭', () => {
  test('변조·잘린·백업이 아닌 파일을 올리면 사유를 보여 주고 복원 버튼을 내지 않는다', async ({ page }) => {
    const created = (await (await page.request.post('/api/admin/backups', { data: { note: uniq('e2e 업로드 ') } })).json()) as { name: string }
    const text = await (await page.request.get(`/api/admin/backups/${created.name}/download`)).text()
    const doc = JSON.parse(text) as { tables: Record<string, Array<Record<string, unknown>>> }
    doc.tables.advertisers[0].company_name = '몰래 바꾼 이름'

    await openBackupPage(page)
    await page.getByRole('tab', { name: '파일 올리기' }).click()
    const input = page.getByLabel('백업 파일', { exact: true })
    const cases: Array<[string, string, string]> = [
      // 사유 문장은 서버가 정합니다(끝맺음은 바뀔 수 있어 앞부분으로 확인)
      ['tampered.json', JSON.stringify(doc), '체크섬이 맞지 않'],
      ['cut.json', text.slice(0, Math.floor(text.length / 2)), 'JSON 형식이 아니거나 파일이 중간에 잘렸'],
      ['other.json', JSON.stringify({ hello: 'world' }), 'simfle 백업 파일이 아니'],
    ]
    for (const [name, body, reason] of cases) {
      await input.setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(body) })
      const alert = page.getByRole('alert').filter({ hasText: '이 파일로는 복원할 수 없어요' })
      await expect(alert, name).toContainText(reason)
      await expect(page.getByRole('button', { name: '이 백업으로 복원' }), name).toHaveCount(0)
    }
    // 정상 파일은 검증 통과
    await input.setInputFiles({ name: 'good.json', mimeType: 'application/json', buffer: Buffer.from(text) })
    await expect(page.getByText('검증 통과')).toBeVisible()
  })

  test('미리 본 뒤 다른 탭이 데이터를 바꾸면 미리 보기를 새로 고치고, 다른 탭이 지운 백업은 목록에 없다고 알려 준다', async ({ page, context }) => {
    const company = uniq('두탭')
    const req = await createRequest(page.request, company)
    const note = uniq('e2e 두 탭 ')
    await page.request.post('/api/admin/backups', { data: { note } })
    const backup = await backupWithNote(page.request, note)

    await openBackupPage(page)
    await page.getByRole('button', { name: `${backup.name} 백업으로 복원` }).click()
    await expect(page.getByText('검증 통과')).toBeVisible()
    await page.getByLabel('확인을 위해 복원을 입력해 주세요').fill('복원')

    // 다른 탭에서 요청 반려
    const other = await context.newPage()
    await other.goto(`/admin/requests/${req.id}`)
    await requestDrawer(other, company).getByRole('button', { name: `${DECLINE}하기`, exact: true }).click()
    const rejectDialog = other.getByRole('dialog', { name: new RegExp(`요청 ${esc(DECLINE)}`) })
    await rejectDialog.getByLabel(`${DECLINE} 사유`).fill('두 탭 e2e 확인용으로 반려해요.')
    await rejectDialog.getByRole('button', { name: `${DECLINE}하기` }).click()
    await expect.poll(() => requestStatus(page.request, req.id)).toBe('rejected')

    // 첫 탭에서 복원 → 409 → 미리 보기 새로 고침 + 확인 문구 다시 받기
    await page.getByRole('button', { name: '이 백업으로 복원' }).click()
    await expect(page.getByText('미리 본 뒤 현재 데이터가 바뀌었어요')).toBeVisible()
    await expect(page.getByLabel('확인을 위해 복원을 입력해 주세요')).toHaveValue('')
    expect(await requestStatus(page.request, req.id)).toBe('rejected')
    await confirmRestore(page)
    expect(await requestStatus(page.request, req.id)).toBe('reviewing')

    // 되돌려 두기(다른 spec 영향 없음) — 복원 전 자동 백업으로
    await page.getByRole('button', { name: '이 백업으로 되돌리기' }).click()
    await confirmRestore(page)
    expect(await requestStatus(page.request, req.id)).toBe('rejected')

    // 다른 탭에서 지운 백업
    const gone = (await (await page.request.post('/api/admin/backups', { data: { note: uniq('e2e 지울 ') } })).json()) as { name: string }
    await openBackupPage(page)
    await page.getByRole('button', { name: `${gone.name} 백업으로 복원` }).click()
    await expect(page.getByText('검증 통과')).toBeVisible()
    await other.goto('/admin/backup')
    await other.getByRole('button', { name: `${gone.name} 삭제` }).click()
    await other.getByRole('dialog').getByRole('button', { name: '삭제' }).click()
    await expect(other.getByText('백업을 삭제했어요')).toBeVisible()
    await page.getByLabel('확인을 위해 복원을 입력해 주세요').fill('복원')
    await page.getByRole('button', { name: '이 백업으로 복원' }).click()
    await expect(page.getByText('고른 백업이 목록에 없어요')).toBeVisible()
    await expect(page.getByRole('button', { name: `${gone.name} 백업으로 복원` })).toHaveCount(0)
    await other.close()
  })
})
