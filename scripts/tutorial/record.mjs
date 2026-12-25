/**
 * 도움말 창 안내 영상(public/tutorial.webm·mp4)을 다시 만듭니다 — 샘플 데이터로 세 콘솔을 한 번에 훑는 약 70초 영상.
 *
 *   1) 빌드본 서버를 샘플 데이터로 띄웁니다(새 DB):
 *        npm run build
 *        PORT=8871 DATA_DIR=data/tutorial DATABASE_PATH=data/tutorial/app.db SEED_SAMPLE_DATA=true MAIL_MODE=demo ADMIN_PASSWORD= npx tsx server/index.ts
 *   2) 녹화:  node scripts/tutorial/record.mjs http://127.0.0.1:8871 data/tutorial-video
 *   3) 변환:  sh scripts/tutorial/encode.sh data/tutorial-video/raw.webm
 *
 * 화면 아래 자막과 커서 표시는 녹화 때만 페이지에 덧붙입니다(앱 코드에는 없음).
 * 첫 페이지 무료 분석은 서버 설정 없이도 흐름이 보이도록 /api/analyze 응답을 첫 페이지의 예시 결과로 바꿔 보여 줍니다(자막에 '샘플' 표시).
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const [base = 'http://127.0.0.1:8871', outDir = 'data/tutorial-video'] = process.argv.slice(2)
fs.mkdirSync(outDir, { recursive: true })
/* 시작·마무리 카드의 바탕 — 공유 미리보기 원본(배포하지 않는 파일). 서버의 /og/og-template.html 요청에 이 파일을 대신 돌려줘
   글꼴·워드마크(상대 주소 ../fonts, ../brand)는 서버의 public/ 에서 그대로 읽습니다. */
const OG_TEMPLATE = fileURLToPath(new URL('../og/og-template.html', import.meta.url))
/* 카드를 꾸미기 전 원본(공유 미리보기 문구·예시 숫자)이 녹화에 비치지 않게 처음엔 감춰 두고, 꾸민 뒤 보이게 합니다. 커서는 카드에서 늘 감춥니다. */
const CARD_HTML = fs.readFileSync(OG_TEMPLATE, 'utf8').replace(
  '</head>',
  '<style>.card{visibility:hidden} #__tut_cur{display:none!important}</style></head>',
)
/* 템플릿은 자기 문구에 든 글자 조각만 불러오므로, 카드 문구가 다른 글꼴로 섞이지 않게 앱의 글꼴 정의 전체를 덧붙입니다. */
const FONT_CSS = fs.readFileSync(fileURLToPath(new URL('../../src/styles/plex-fonts.css', import.meta.url)), 'utf8')
const W = 1280
const H = 720

/* 자막·커서 — 새 문서마다 다시 붙고, 자막은 sessionStorage 로 이어집니다 */
const OVERLAY = `(() => {
  const css = \`
  #__tut_cap{position:fixed;left:24px;bottom:24px;z-index:2147483647;max-width:760px;padding:12px 18px;border-radius:12px;
    background:#0f0f10;color:#fff;font:500 17px/1.45 "IBM Plex Sans KR","Spoqa Han Sans Neo","Apple SD Gothic Neo",sans-serif;
    letter-spacing:-0.01em;box-shadow:0 8px 24px rgba(0,0,0,.18);transition:opacity .25s cubic-bezier(.22,1,.36,1),transform .25s cubic-bezier(.22,1,.36,1)}
  #__tut_cap[data-hidden]{opacity:0;transform:translateY(8px)}
  #__tut_cap b{display:inline-block;margin-right:10px;padding:0 6px;border-radius:4px;background:#c8f031;color:#0f0f10;font-weight:700}
  #__tut_cur{position:fixed;left:0;top:0;z-index:2147483647;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;
    border:2px solid #0f0f10;background:rgba(255,255,255,.85);pointer-events:none;transition:transform .12s cubic-bezier(.22,1,.36,1)}
  #__tut_cur[data-down]{transform:scale(.7)}\`;
  const mount = () => {
    if (document.getElementById('__tut_cap')) return;
    const s = document.createElement('style'); s.textContent = css; document.documentElement.appendChild(s);
    const cap = document.createElement('div'); cap.id = '__tut_cap'; cap.setAttribute('aria-hidden', 'true');
    const cur = document.createElement('div'); cur.id = '__tut_cur'; cur.setAttribute('aria-hidden', 'true');
    document.documentElement.appendChild(cap); document.documentElement.appendChild(cur);
    const saved = sessionStorage.getItem('__tut_cap');
    if (saved) cap.innerHTML = saved; else cap.setAttribute('data-hidden', '');
    const pos = sessionStorage.getItem('__tut_pos');
    if (pos) { const [x, y] = pos.split(','); cur.style.left = x + 'px'; cur.style.top = y + 'px'; } else { cur.style.left = '640px'; cur.style.top = '420px'; }
    addEventListener('mousemove', (e) => { cur.style.left = e.clientX + 'px'; cur.style.top = e.clientY + 'px'; sessionStorage.setItem('__tut_pos', e.clientX + ',' + e.clientY); }, true);
    addEventListener('mousedown', () => cur.setAttribute('data-down', ''), true);
    addEventListener('mouseup', () => cur.removeAttribute('data-down'), true);
  };
  window.__tutCaption = (html) => {
    mount(); const cap = document.getElementById('__tut_cap');
    if (!html) { cap.setAttribute('data-hidden', ''); sessionStorage.removeItem('__tut_cap'); return; }
    cap.setAttribute('data-hidden', ''); setTimeout(() => { cap.innerHTML = html; cap.removeAttribute('data-hidden'); }, 180);
    sessionStorage.setItem('__tut_cap', html);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})()`

const ANALYZE = {
  matched: true, title: '수분 진정 크림 50ml', keyword: '수분크림', matchedKeywords: ['시카크림'], similar: false,
  category: '뷰티 › 스킨케어 › 수분크림', related: ['세럼', '앰플', '토너패드'], collectedOn: '2026-10-05', country: 'KR',
  stats: { ads: 369, accounts: 171, collab: 72, brand: 84 },
  influencers: [{ handle: '@_xlluvia', brand: '메디큐브', followers: null }, { handle: '@uxzic_', brand: '메디큐브', followers: null }],
  lockedCount: 70,
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
let ip = 1
/* 녹화 시작(페이지를 연 순간)부터 잰 시각 — 자막마다 로그에 남겨 장면과 자막이 맞는지 프레임과 대조합니다. */
let t0 = Date.now()
const stamp = () => {
  const s = (Date.now() - t0) / 1000
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`
}

async function caption(page, step, text) {
  await page.evaluate(([s, t]) => window.__tutCaption(s ? `<b>${s}</b>${t}` : t), [step, text])
  console.log(`  [${stamp()}] 자막: ${step ? `${step} | ` : ''}${text}`)
}

/** 요소 가운데 점이 그 요소를 가리키는지 — 위에 고정된 머리띠 등에 가려 있으면 false */
const hits = (el) => el.evaluate((e) => {
  const r = e.getBoundingClientRect()
  const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
  return !!top && (top === e || e.contains(top))
})

/**
 * 커서를 요소 가운데로 천천히 옮긴 뒤(보이게) 누릅니다. 못 찾거나 가려져 누를 수 없으면 건너뜁니다.
 * before: 누르기 바로 앞에 할 일(탭을 바꿀 때 자막을 같은 순간에 바꾸려고 씁니다).
 */
async function go(page, locator, { click = true, steps = 22, after = 500, before } = {}) {
  try {
    const el = locator.first()
    await el.waitFor({ state: 'visible', timeout: 4000 })
    await el.scrollIntoViewIfNeeded()
    // 반쯤 보이면 scrollIntoViewIfNeeded 가 움직이지 않아 고정 머리띠에 가려진 채 눌릴 수 있습니다(예전 배송 탭 클릭이 빗나간 원인).
    if (!(await hits(el))) {
      await el.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'smooth' }))
      await wait(450)
      if (!(await hits(el))) throw new Error('다른 요소에 가려져 있어요')
    }
    const box = await el.boundingBox()
    if (!box) return false
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps })
    await wait(160)
    if (before) await before()
    if (click) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await wait(after)
    return true
  } catch (e) {
    console.log('  건너뜀:', String(e.message).split('\n')[0])
    return false
  }
}

async function login(page, role) {
  const res = await page.request.post(`${base}/api/${role}/login`, {
    data: { email: `demo.${role === 'client' ? 'client' : 'influencer'}@example.com`, password: 'demo-pass' },
    headers: { 'X-Forwarded-For': `10.123.0.${ip++}` },
  })
  console.log(`  ${role} 로그인`, res.status())
}

/**
 * 시작·끝 카드. 템플릿의 워드마크 그림(.wordmark)이 이미 'simfle'을 보여 주므로 제목에는 'simfle'을 다시 쓰지 않습니다
 * (예전 끝 카드는 제목까지 'simfle'이라 워드마크가 두 번 겹쳐 보였습니다). 공유 미리보기용 예시 결과 카드(.result)는 뺍니다.
 */
async function card(page, title, sub) {
  if (/simfle/i.test(title.replace(/<[^>]+>/g, ''))) throw new Error('카드 제목에 simfle 을 쓰지 마세요. 워드마크 그림이 이미 있어요')
  // 앞 장면 자막이 카드 위에 되살아나지 않게 먼저 걷습니다(자막은 sessionStorage 로 다음 문서에 이어집니다).
  await page.evaluate(() => window.__tutCaption?.('')).catch(() => {})
  await page.goto(`${base}/og/og-template.html`)
  await page.addStyleTag({ content: FONT_CSS })
  await page.evaluate(([t, s]) => {
    document.body.style.cssText = 'margin:0;width:100vw;height:100vh;overflow:hidden;background:#0f0f10'
    const c = document.querySelector('.card')
    if (!c) return
    c.querySelector('.result')?.remove()
    Object.assign(c.style, { width: '100vw', height: '100vh', padding: '0 104px', justifyContent: 'center' })
    const mark = c.querySelector('.wordmark')
    if (mark) mark.style.height = '44px'
    const h = c.querySelector('h1')
    if (h) { h.innerHTML = t; h.style.fontSize = '60px'; h.style.marginTop = '40px' }
    const p = document.createElement('p'); p.textContent = s
    p.style.cssText = 'margin:24px 0 0;font:500 22px/1.5 "IBM Plex Sans KR",sans-serif;color:#d2d2ce'
    h?.after(p)
  }, [title, sub])
  await page.evaluate(async () => {
    const text = document.querySelector('.card')?.textContent ?? ''
    await Promise.all(['500 22px', '700 60px'].map((f) => document.fonts.load(`${f} "IBM Plex Sans KR"`, text)))
    await document.fonts.ready
    document.querySelector('.card').style.visibility = 'visible'
  })
  await page.evaluate(() => window.__tutCaption(''))
}

/** 다른 장면으로 넘어갈 때 앞 장면 자막을 먼저 걷고 이동합니다(새 화면이 뜨는 동안 앞 자막이 남아 보이지 않게). */
async function scene(page, url) {
  await page.evaluate(() => window.__tutCaption('')).catch(() => {})
  await page.goto(`${base}${url}`, { waitUntil: 'networkidle' })
}

const browser = await chromium.launch()
const ctx = await browser.newContext({
  viewport: { width: W, height: H },
  deviceScaleFactor: 1,
  locale: 'ko-KR',
  timezoneId: 'Asia/Seoul',
  reducedMotion: 'no-preference',
  recordVideo: { dir: outDir, size: { width: W, height: H } },
})
await ctx.addInitScript(OVERLAY)
await ctx.route('**/og/og-template.html', (route) => route.fulfill({ body: CARD_HTML, contentType: 'text/html; charset=utf-8' }))
await ctx.route('**/api/analyze', async (route) => {
  await wait(1800) // 읽는 동안 파형이 보이도록
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ANALYZE) })
})
const page = await ctx.newPage()
t0 = Date.now()

console.log('0. 시작 카드')
await card(page, '<span class="mark">사용 안내</span>', '샘플 데이터로 찍은 화면이에요. 실제 광고주·인플루언서가 아니에요.')
await wait(2300)

console.log('1. 첫 페이지')
await page.goto(`${base}/`, { waitUntil: 'networkidle' })
await caption(page, '첫 페이지', '제품 URL을 넣으면 광고 중인 인플루언서를 찾아요')
await wait(900)
if (await go(page, page.getByLabel('제품 페이지 URL'), { after: 200 })) {
  await page.keyboard.type('https://example.com/products/moisture-cream', { delay: 28 })
  await wait(300)
}
await go(page, page.getByRole('button', { name: /무료 분석/ }), { after: 300 })
await caption(page, '첫 페이지', '읽는 동안 파형이 움직이고, 한 줄씩 알려 드려요 (샘플 결과)')
await wait(7000)
await page.evaluate(() => window.scrollBy({ top: 260, behavior: 'smooth' }))
await wait(2000)

console.log('2. 운영 홈')
await scene(page, '/admin')
await caption(page, '운영자', '홈에서 오늘 할 일부터 처리해요')
await wait(700)
await go(page, page.getByRole('main').getByRole('link', { name: /검토하기|검토 중 요청/ }), { click: false, after: 800 })
await go(page, page.getByRole('main').getByRole('link', { name: /다시 실행하기|자동화 실패/ }), { click: false, after: 900 })

console.log('3. 요청 검토')
await scene(page, '/admin/requests')
await caption(page, '운영자', '요청은 체크리스트를 보고 수락하거나 반려해요')
await wait(600)
const firstReq = await page.evaluate(() => (document.body.innerText.match(/REQ-(\d{4})/) || [])[1])
if (firstReq) {
  await page.goto(`${base}/admin/requests/${Number(firstReq)}`, { waitUntil: 'networkidle' })
  await wait(1000)
  await go(page, page.getByRole('dialog').getByRole('button', { name: /수락하기/ }), { click: false, after: 1500 })
  await page.keyboard.press('Escape')
}
await wait(300)

console.log('4. 캠페인 상세')
await scene(page, '/admin/campaigns/1')
await caption(page, '운영자', '참여자마다 다음 단계 버튼 하나로 진행해요')
await wait(1000)
// 버튼 이름은 '@채널 선정하기'처럼 참여자 채널이 앞에 붙습니다(src/features/campaigns/parts.tsx nextActionLabel).
await go(page, page.getByRole('main').getByRole('button', { name: /(선정하기|계약하기|발송하기|검수 시작하기)$/ }), { after: 1800 })
// 탭을 바꾸면 자막도 그 탭에 맞게 바꿉니다(예전에는 앞 장면 자막이 배송 탭 위에 남았습니다).
// 버튼을 누르느라 내려간 화면을 먼저 맨 위로 올려 탭이 고정 머리띠에 가리지 않게 합니다.
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }))
await wait(500)
const toFulfillment = () => caption(page, '운영자', '배송·게시물·성과 탭에서 송장과 게시물을 함께 확인해요')
if (await go(page, page.getByRole('tab', { name: /배송·게시물·성과/ }), { after: 1050, before: toFulfillment })) {
  await page.evaluate(() => window.scrollBy({ top: 200, behavior: 'smooth' }))
  await wait(1900)
}
console.log('4-1. 공개 모집')
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }))
await wait(450)
const toListing = () => caption(page, '운영자', '캠페인 정보 탭에서 공개 모집을 켜면 모집 목록에 올라가요')
if (await go(page, page.getByRole('tab', { name: /캠페인 정보/ }), { after: 150, before: toListing })) {
  await go(page, page.locator('#campaign-listing').getByRole('switch'), { click: false, after: 2000 })
}

console.log('5. 인플루언서 검색')
await scene(page, '/admin/influencers')
await caption(page, '운영자', '인플루언서는 핵심 필터 셋으로 찾고, 나머지는 더보기로')
await wait(700)
await go(page, page.getByRole('button', { name: /필터 더보기/ }), { after: 1100 })
await go(page, page.getByRole('button', { name: /^인스타그램/ }), { after: 1300 })

console.log('6. 광고주')
await login(page, 'client')
await scene(page, '/client/dashboard')
await caption(page, '광고주', '홈에서 지금 하실 일을 먼저 보여 드려요')
await wait(1700)
await go(page, page.getByRole('main').getByRole('link', { name: /송장|캠페인 보기|보기/ }), { after: 1100 })
if (!page.url().includes('/client/campaigns/')) await page.goto(`${base}/client/campaigns/1`, { waitUntil: 'networkidle' })
await caption(page, '광고주', '참여자를 누르면 옆 패널에서 송장을 넣어요')
await wait(700)
const row = page.getByRole('main').getByRole('button').filter({ hasText: /발송 준비/ })
if (await go(page, row, { after: 1000 })) {
  const carrier = page.getByRole('dialog').getByLabel(/택배사/)
  if (await carrier.count()) await carrier.first().selectOption({ index: 1 }).catch(() => {})
  if (await go(page, page.getByRole('dialog').getByLabel(/송장번호/), { after: 200 })) await page.keyboard.type('561234567890', { delay: 45 })
  await go(page, page.getByRole('dialog').getByRole('button', { name: /송장 저장/ }), { after: 1700 })
  await page.keyboard.press('Escape')
  await wait(300)
}

console.log('7. 인플루언서')
await ctx.clearCookies()
await login(page, 'influencer')
await scene(page, '/campaigns')
await caption(page, '인플루언서', '모집 캠페인을 고르고')
await wait(1300)
const open = await page.evaluate(() => [...document.querySelectorAll('a[href^="/campaigns/"]')].map((a) => a.getAttribute('href'))[0])
await page.goto(`${base}${open || '/campaigns/1'}`, { waitUntil: 'networkidle' })
await wait(600)
await caption(page, '인플루언서', '제공 내용·일정·가이드를 보고 신청 버튼 하나로 신청해요')
await go(page, page.getByLabel(/광고 표시에 동의/), { after: 500 })
const adult = page.getByLabel(/만 19세 이상/)
if (await adult.count()) await go(page, adult, { after: 400 })
const followers = page.getByLabel('팔로워 수')
if (await followers.count()) { await go(page, followers, { after: 200 }); await page.keyboard.type('12000', { delay: 40 }) }
await go(page, page.getByRole('button', { name: /^신청하기$/ }), { after: 1700 })
await scene(page, '/influencer/dashboard')
await caption(page, '인플루언서', '내 캠페인에서 단계마다 지금 할 일을 알려 드려요')
await wait(2400)

console.log('8. 끝 카드')
await card(page, '이 안내는 <span class="mark">물음표 버튼</span>에서<br />다시 볼 수 있어요', '운영자·광고주·인플루언서 화면 오른쪽 위에 있어요.')
console.log(`  [${stamp()}] 끝 카드`)
await wait(2400)

const video = page.video()
await page.close()
await ctx.close()
await browser.close()
const raw = await video.path()
const target = path.join(outDir, 'raw.webm')
fs.renameSync(raw, target)
console.log('녹화:', target)
