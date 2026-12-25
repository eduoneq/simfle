/**
 * 사용 안내 영상. 로컬 Postgres + 시드(데모)로 광고주 요청과 운영 콘솔을 한 번에 찍습니다.
 *   DATABASE_URL=... ADMIN_PASSWORD=demo-pass PORT=8799 npx tsx server/index.ts
 *   npx tsx scripts/record-tutorial.ts
 * 결과 원본은 /tmp/053meta-tutorial. public/tutorial.mp4 · webm 은 ffmpeg 로 만듭니다.
 */
import { chromium, type Locator } from 'playwright'

const base = process.env.TUTORIAL_BASE ?? 'http://127.0.0.1:8799'
const password = process.env.ADMIN_PASSWORD ?? 'demo-pass'
const outDir = '/tmp/053meta-tutorial'
const product = `데모 세럼 ${new Date().toISOString().slice(11, 16).replace(':', '')}`

const started = Date.now()
const mark = (label: string) => console.log(`[${((Date.now() - started) / 1000).toFixed(1)}s] ${label}`)

async function main() {
  const browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: outDir, size: { width: 1280, height: 720 } },
    locale: 'ko-KR',
  })
  await context.addInitScript(() => {
    const style = document.createElement('style')
    style.textContent = `
      #tut-cursor{position:fixed;z-index:100000;width:22px;height:22px;margin:-2px 0 0 -4px;pointer-events:none;filter:drop-shadow(0 1px 1px rgba(11,19,53,.35))}
      .tut-ring{position:fixed;z-index:100000;width:42px;height:42px;margin:-21px 0 0 -21px;border-radius:999px;border:3px solid #006fff;background:rgba(0,111,255,.16);pointer-events:none;animation:tutpop .6s ease-out forwards}
      @keyframes tutpop{from{transform:scale(.35);opacity:1}to{transform:scale(1.45);opacity:0}}
      #tutorial-caption{position:fixed;z-index:99990;left:24px;max-width:760px;background:#0b1335;color:#fff;padding:12px 16px;border-radius:10px;font:700 20px/1.45 "Spoqa Han Sans Neo",sans-serif;pointer-events:none;box-shadow:0 10px 28px rgba(11,19,53,.28)}
    `
    document.documentElement.appendChild(style)
    const boot = () => {
      if (document.getElementById('tut-cursor')) return
      const c = document.createElement('div')
      c.id = 'tut-cursor'
      c.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M5.2 3.2l13.6 8.1-6.1 1.2L10.8 19.6 5.2 3.2z" fill="#0b1335" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'
      c.style.transform = 'translate(220px, 160px)'
      document.documentElement.appendChild(c)
    }
    boot()
    document.addEventListener('DOMContentLoaded', boot)
  })

  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  const beat = (ms: number) => page.waitForTimeout(ms)

  async function caption(text: string, place: 'top' | 'bottom' = 'bottom') {
    await page.evaluate(({ text, place }) => {
      let el = document.getElementById('tutorial-caption')
      if (!el) {
        el = document.createElement('div')
        el.id = 'tutorial-caption'
        document.documentElement.appendChild(el)
      }
      el.textContent = text
      el.style.top = place === 'top' ? '76px' : 'auto'
      el.style.bottom = place === 'bottom' ? '22px' : 'auto'
    }, { text, place })
  }

  async function point(locator: Locator) {
    await locator.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }))
    await beat(380)
    const box = await locator.boundingBox()
    if (!box) throw new Error('대상을 화면에서 찾지 못했습니다')
    const x = Math.round(box.x + Math.min(Math.max(28, box.width / 2), 160))
    const y = Math.round(box.y + box.height / 2)
    await page.evaluate(async ({ x, y }) => {
      const c = document.getElementById('tut-cursor')
      if (!c) return
      const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(c.style.transform)
      const sx = m ? Number(m[1]) : 220
      const sy = m ? Number(m[2]) : 160
      const steps = 14
      for (let i = 1; i <= steps; i++) {
        const t = i / steps
        const e = t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2
        c.style.transform = `translate(${sx + (x - sx) * e}px, ${sy + (y - sy) * e}px)`
        await new Promise((r) => setTimeout(r, 16))
      }
    }, { x, y })
    return { x, y }
  }

  async function clickAt(locator: Locator) {
    const { x, y } = await point(locator)
    await page.evaluate(({ x, y }) => {
      const ring = document.createElement('div')
      ring.className = 'tut-ring'
      ring.style.left = `${x}px`
      ring.style.top = `${y}px`
      document.documentElement.appendChild(ring)
      setTimeout(() => ring.remove(), 650)
    }, { x, y })
    await beat(120)
    await locator.click()
  }

  async function typeInto(locator: Locator, text: string) {
    await clickAt(locator)
    await locator.fill('')
    await locator.pressSequentially(text, { delay: 38 })
    await beat(220)
  }

  try {
    mark('home')
    await page.goto(base, { waitUntil: 'networkidle' })
    await caption('광고주는 첫 화면에서 캠페인 요청을 시작합니다.')
    await beat(2200)
    await clickAt(page.getByRole('link', { name: '요청 폼 열기' }))
    await page.waitForURL('**/apply')

    mark('form')
    await caption('브랜드, 제품, 예산, 최소 인원을 입력합니다. 이 요청은 데모 데이터입니다.', 'top')
    await beat(900)
    await typeInto(page.getByLabel('회사·브랜드명'), '데모브랜드')
    await typeInto(page.getByLabel('담당자 이름'), '김데모')
    await typeInto(page.getByLabel('연락처'), '010-5555-1212')
    await typeInto(page.getByLabel('이메일').first(), 'demo@example.com')
    await typeInto(page.getByLabel('제품명'), product)
    await typeInto(page.getByLabel('제품 URL'), 'https://example.com/products/demo-serum')
    await typeInto(page.getByLabel('가격(원)'), '28000')
    await point(page.getByLabel('카테고리'))
    await page.getByLabel('카테고리').selectOption('뷰티')
    await beat(500)
    await typeInto(page.getByLabel('월 버짓(원)'), '2000000')
    await typeInto(page.getByLabel('최소 인플루언서 수'), '8')
    await caption('필수 동의를 확인하고 요청을 보냅니다.', 'top')
    await clickAt(page.getByRole('checkbox', { name: /개인정보 수집·이용에 동의/ }))
    await beat(700)
    await clickAt(page.getByRole('button', { name: '캠페인 요청 보내기' }))

    mark('track')
    await page.getByRole('heading', { name: '요청이 접수되었습니다' }).waitFor()
    await caption('접수가 끝났습니다. 광고주는 이 화면에서 검토중·승인·거절을 확인합니다.')
    await beat(4500)
    const trackUrl = page.url()

    mark('login')
    await page.goto(`${base}/admin/login`, { waitUntil: 'networkidle' })
    await caption('운영 콘솔은 비밀번호로 들어갑니다.')
    await beat(700)
    await typeInto(page.getByLabel('비밀번호'), password)
    await beat(400)
    await clickAt(page.getByRole('button', { name: '로그인' }))
    await page.waitForURL('**/admin')
    await page.getByRole('heading', { name: '대시보드' }).waitFor()
    await caption('로그인 뒤 오늘 처리할 일과 진행 중인 캠페인을 봅니다.')
    await beat(2800)

    mark('influencers')
    await clickAt(page.getByRole('link', { name: /인플루언서 검색/ }))
    await page.waitForURL('**/influencers')
    await caption('이름·분야로 찾고, 협업 브랜드와 플랫폼으로 좁힙니다. 배지는 데모입니다.')
    await beat(800)
    await clickAt(page.getByRole('tab', { name: /협업 브랜드/ }))
    await beat(700)
    await typeInto(page.getByPlaceholder('핸들·이름·태그·브랜드명·지역·분류로 검색'), '뷰티')
    await beat(900)
    await clickAt(page.getByRole('button', { name: /인스타그램/ }))
    await beat(3200)

    mark('approve')
    await clickAt(page.getByRole('link', { name: /요청 승인 대기열/ }))
    await page.waitForURL('**/requests')
    await caption('방금 접수한 데모 요청을 승인하면 캠페인이 만들어집니다.')
    await beat(1200)
    const requestRow = page.locator('tr, li, article').filter({ hasText: product }).first()
    await requestRow.waitFor()
    await clickAt(requestRow.getByRole('button', { name: /승인$/ }))
    const approveDialog = page.getByRole('dialog')
    await approveDialog.waitFor()
    await caption('승인하면 캠페인 개설, 데모 자동화, 안내 메일 초안이 이어집니다.')
    await beat(2200)
    await clickAt(approveDialog.getByRole('button', { name: '승인하고 캠페인 개설' }))
    await approveDialog.waitFor({ state: 'hidden' })
    await beat(1600)

    mark('status')
    await page.goto(trackUrl, { waitUntil: 'networkidle' })
    await page.getByRole('heading', { name: product }).waitFor()
    await caption('광고주 진행 현황이 승인으로 바뀌었습니다.')
    await beat(2800)

    mark('campaign')
    await page.goto(`${base}/admin/campaigns`, { waitUntil: 'networkidle' })
    await caption('만들어진 캠페인을 열어 인플루언서를 매칭합니다.')
    await beat(800)
    await clickAt(page.getByRole('link', { name: new RegExp(product) }).first())
    await page.waitForURL('**/admin/campaigns/**')
    await page.getByRole('button', { name: '인플루언서 추가' }).first().waitFor()
    await caption('캠페인 상태를 진행중으로 바꿉니다.')
    await beat(600)
    await point(page.locator('#header-status'))
    await page.locator('#header-status').selectOption({ label: '진행중' })
    await beat(1400)
    await clickAt(page.getByRole('button', { name: '인플루언서 추가' }).first())
    const picker = page.getByRole('dialog', { name: /인플루언서 추가/ })
    await picker.waitFor()
    await caption('검색 결과에서 데모 인플루언서를 골라 참여로 넣습니다.', 'top')
    await beat(700)
    const person = picker.locator('input[type="checkbox"]:not([disabled])').first()
    await person.waitFor()
    await clickAt(person)
    await beat(500)
    await clickAt(picker.getByRole('button', { name: /^추가/ }))
    await picker.waitFor({ state: 'hidden' })
    await beat(1200)
    await caption('참여 단계를 신청에서 승인으로 옮깁니다.')
    const nextStage = page.getByRole('button', { name: /다음 단계로: 승인/ }).first()
    await nextStage.waitFor()
    await clickAt(nextStage)
    await beat(2800)

    mark('performance')
    await page.goto(`${base}/admin/performance`, { waitUntil: 'networkidle' })
    await caption('성과는 Meta API 없이 CSV로 올립니다. 올린 숫자로 리포트를 봅니다.')
    await beat(900)
    await page.locator('#perf-file').setInputFiles({
      name: 'demo-report.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(`캠페인 이름,노출,클릭,지출 금액,매출\n${product} 시딩 캠페인,12000,340,150000,420000\n${product} 시딩 캠페인,8000,210,90000,260000\n`, 'utf8'),
    })
    await page.getByText('demo-report.csv').waitFor()
    await beat(800)
    await clickAt(page.getByRole('button', { name: '올리기' }))
    await page.getByText('12,000').first().waitFor()
    await beat(3200)

    mark('mail')
    await page.goto(`${base}/admin/emails`, { waitUntil: 'networkidle' })
    await caption('메일은 초안입니다. 승인한 뒤 1건만 보내며, 지금은 데모 발송입니다.')
    await beat(1600)
    const mail = page.locator('a[href^="/admin/emails/"]').filter({ hasText: product }).first()
    await mail.waitFor()
    await clickAt(mail)
    await page.getByRole('button', { name: '발송 승인' }).waitFor()
    await beat(900)
    await clickAt(page.getByRole('button', { name: '발송 승인' }))
    const mailDialog = page.getByRole('dialog')
    await mailDialog.waitFor()
    await beat(900)
    await clickAt(mailDialog.getByRole('button', { name: '발송 승인' }))
    await mailDialog.waitFor({ state: 'hidden' })
    await beat(800)
    await clickAt(page.getByRole('button', { name: '발송', exact: true }))
    const sendDialog = page.getByRole('dialog')
    await sendDialog.waitFor()
    await caption('데모 발송은 실제 메일이 나가지 않고 기록만 남습니다.')
    await beat(900)
    await clickAt(sendDialog.getByRole('button', { name: '데모 발송' }))
    await page.getByText('데모 발송').first().waitFor()
    await beat(2200)

    mark('automation')
    await page.goto(`${base}/admin/automation`, { waitUntil: 'networkidle' })
    await page.getByText('데모 어댑터').first().waitFor()
    await caption('자동화 결과물은 데모입니다. 실패 사유가 남고, 그 작업만 다시 실행합니다.')
    await beat(2200)
    const failedRow = page.locator('tr').filter({ hasText: /실패|모집|가이드/ }).first()
    if (await failedRow.count()) {
      await clickAt(failedRow)
      await beat(3000)
    } else {
      await beat(1800)
    }
    await caption('헤더의 ? 에서 이 안내를 다시 볼 수 있습니다.')
    await beat(1800)
    mark('done')
  } catch (err) {
    await page.screenshot({ path: '/tmp/053meta-tutorial/fail.png', fullPage: false }).catch(() => undefined)
    console.error('URL', page.url())
    throw err
  } finally {
    const video = page.video()
    await context.close()
    await browser.close()
    if (video) console.log('VIDEO', await video.path())
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
