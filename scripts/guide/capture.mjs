/**
 * 사용설명서 그림 찍기 — docs/guide/figures.json 의 명세대로 화면을 열고, 짚을 곳에 번호 표시를 얹어 docs/guide/figures/<id>.png 로 저장합니다.
 *
 *   서버: 샘플 데이터 + 운영자 비밀번호로 빌드본을 띄웁니다(데모 계정 안내는 끔, 메일 링크는 운영 주소 모양).
 *     npm run build
 *     PORT=8890 DATA_DIR=data/guide DATABASE_PATH=data/guide/app.db SEED_SAMPLE_DATA=true MAIL_MODE=demo DEMO_LOGIN_HINT=false \
 *       PUBLIC_BASE_URL=https://simfle.ai ADMIN_PASSWORD=guide-capture-pass SESSION_SECRET=guide-capture-secret-0123456789abcdef npx tsx server/index.ts
 *   찍기: GUIDE_ADMIN_PASSWORD=guide-capture-pass node scripts/guide/capture.mjs http://127.0.0.1:8890 [--only 3-1,3-2]
 *
 *   명세: 기본 docs/guide/figures.json(assemble.mjs 가 parts/*.figures.json 을 합친 배열). --spec <파일> 로 바꿀 수 있습니다.
 * 그림 명세 항목: { id, path, as: 'guest'|'admin'|'client'|'influencer', device: 'desktop'|'mobile', viewport?: { height }, steps: [...], clip, pad?, full?, callouts: [{ n, target, place }] }
 *   steps: click · hover · fill · press · wait · scrollTo · goto · css(그림에만 얹는 스타일, 예: 영상 재생 막대 숨기기)
 *   target/clip: { role, name } | { text } | { label } | { css } (첫 번째 일치). clip 이 없으면 화면(뷰포트) 전체.
 *   steps: { click: target } | { fill: { label, value } } | { press: 'Escape' } | { wait: ms } | { scrollTo: target, block?: 'start', offset?: px } | { goto: path } | { hover: target }
 *   callouts: [{ n, target, place: 'tl'|'tr'|'bl'|'br', pad?: 강조 테두리 여백 px(입력 칸 3, 그 밖은 위아래 글자에 닿지 않게 6→2px 자동) }]
 * 화면은 모두 샘플 데이터(가상의 이름)입니다.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SPEC = path.join(ROOT, 'docs', 'guide', 'figures.json')
const OUT = path.join(ROOT, 'docs', 'guide', 'figures')
const base = process.argv[2] ?? 'http://127.0.0.1:8890'
const PUBLIC = (process.env.GUIDE_PUBLIC_BASE ?? 'https://simfle.ai').replace(/\/$/, '')
const onlyArg = process.argv.indexOf('--only')
const only = onlyArg > 0 ? new Set(process.argv[onlyArg + 1].split(',')) : null
const specArg = process.argv.indexOf('--spec')
const specFile = specArg > 0 ? path.resolve(process.argv[specArg + 1]) : SPEC
const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'))
const figures = Array.isArray(spec) ? spec : spec.figures
fs.mkdirSync(OUT, { recursive: true })

const DEVICES = {
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 },
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
}
const ANALYZE = {
  matched: true, title: '수분 진정 크림 50ml', keyword: '수분크림', matchedKeywords: ['시카크림'], similar: false,
  category: '뷰티 › 스킨케어 › 수분크림', related: ['세럼', '앰플', '토너패드'], collectedOn: '2026-10-05', country: 'KR',
  stats: { ads: 369, accounts: 171, collab: 72, brand: 84 },
  influencers: [{ handle: '@_xlluvia', brand: '메디큐브', followers: null }, { handle: '@uxzic_', brand: '메디큐브', followers: null }],
  lockedCount: 70,
}

let ip = 10
function locate(page, t) {
  if (t.role) return page.getByRole(t.role, t.name ? { name: t.name, exact: t.exact ?? false } : {}).first()
  if (t.label) return page.getByLabel(t.label, { exact: t.exact ?? false }).first()
  if (t.text) return page.getByText(t.text, { exact: t.exact ?? false }).first()
  return page.locator(t.css).first()
}
// 역할마다 한 번만 로그인하고 쿠키를 다음 그림에 다시 씁니다(로그인 시도 제한에 걸리지 않게).
const sessions = {}
async function sessionFor(as) {
  if (as === 'guest') return undefined
  if (sessions[as]) return sessions[as]
  const url = { admin: '/api/auth/login', client: '/api/client/login', influencer: '/api/influencer/login' }[as]
  const data = as === 'admin' ? { password: process.env.GUIDE_ADMIN_PASSWORD } : { email: `demo.${as}@example.com`, password: 'demo-pass' }
  const ctx = await browser.newContext()
  const r = await ctx.request.post(base + url, { data, headers: { 'X-Forwarded-For': `10.250.0.${ip++}` } })
  if (!r.ok()) { await ctx.close(); throw new Error(`${as} 로그인 실패 ${r.status()}`) }
  sessions[as] = await ctx.storageState()
  await ctx.close()
  return sessions[as]
}
async function drawCallouts(page, items) {
  const boxes = []
  for (const c of items) {
    const el = locate(page, c.target)
    await el.waitFor({ state: 'visible', timeout: 5000 })
    const b = await el.boundingBox()
    // 입력 칸(label 대상)은 칸 안에 여백이 있어 테두리를 바짝(3px) 두고, 글자 대상은 6px 띄웁니다. c.pad 로 바꿀 수 있습니다.
    boxes.push({ n: c.n, place: c.place ?? 'tl', b, P: c.pad ?? (c.target.label ? 3 : null) })
  }
  await page.evaluate((boxes) => {
    // 글자 대상의 테두리 여백은 6px에서 시작해, 대상 위아래 줄의 글자에 테두리가 닿으면 2px까지 줄입니다.
    const lines = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (!t.nodeValue.trim()) continue
      const range = document.createRange(); range.selectNodeContents(t)
      for (const r of range.getClientRects()) if (r.width && r.height) {
        const shave = r.height * 0.18 // 줄 상자 위아래 여백을 빼 글자 높이에 가깝게
        lines.push({ l: r.left + window.scrollX, r: r.right + window.scrollX, t: r.top + window.scrollY + shave, b: r.bottom + window.scrollY - shave })
      }
    }
    const fitPad = (x, y, b) => {
      for (const P of [6, 5, 4, 3]) {
        const o = { l: x - P - 2, r: x + b.width + P + 2, t: y - P - 2, b: y + b.height + P + 2 } // 흰 테 2px 포함
        const clash = lines.some((g) => {
          const mid = (g.t + g.b) / 2
          if (mid >= y && mid <= y + b.height) return false // 대상과 같은 줄(대상 글자·옆 글자)은 보지 않음
          return g.l < o.r && g.r > o.l && g.t < o.b && g.b > o.t
        })
        if (!clash) return P
      }
      return 2
    }
    for (const { n, place, b, P: fixed } of boxes) {
      const x = b.x + window.scrollX, y = b.y + window.scrollY
      const P = fixed ?? fitPad(x, y, b)
      const ring = document.createElement('div')
      ring.setAttribute('data-guide', '')
      Object.assign(ring.style, { position: 'absolute', left: `${x - P}px`, top: `${y - P}px`, width: `${b.width + P * 2}px`, height: `${b.height + P * 2}px`, border: '2px solid #0f0f10', borderRadius: '8px', boxShadow: '0 0 0 2px #ffffff', zIndex: 2147483646, pointerEvents: 'none' })
      const dot = document.createElement('div')
      dot.setAttribute('data-guide', '')
      dot.textContent = String(n)
      const left = place.includes('r') ? x + b.width + P - 6 : x - P - 10
      const top = place.includes('b') ? y + b.height + P - 6 : y - P - 10
      Object.assign(dot.style, { position: 'absolute', left: `${left}px`, top: `${top}px`, width: '24px', height: '24px', borderRadius: '50%', background: '#0f0f10', color: '#fff', font: '700 13px/24px "IBM Plex Mono", ui-monospace, monospace', textAlign: 'center', boxShadow: '0 0 0 2px #c8f031', zIndex: 2147483647, pointerEvents: 'none' })
      document.body.append(ring, dot)
    }
  }, boxes)
}

// 화면이 지금 주소(window.location)로 만드는 링크와 촬영용 데이터 폴더가 그림에 그대로 찍히지 않게,
// 촬영 서버 주소(http://127.0.0.1:포트)는 운영 주소로, 촬영용 폴더 data/guide/ 는 기본 폴더 data/ 로 바꿔 보여 줍니다.
async function showPublicValues(page) {
  await page.evaluate(([from, to]) => {
    const fix = (v) => v.split(from).join(to).split('data/guide/').join('data/')
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue.includes(from) || n.nodeValue.includes('data/guide/')) n.nodeValue = fix(n.nodeValue)
    for (const el of document.querySelectorAll('input, textarea')) if (el.value.includes(from) || el.value.includes('data/guide/')) el.value = fix(el.value)
  }, [base.replace(/\/$/, ''), PUBLIC])
}

// 날짜 칸 등 브라우저 기본 표기를 한국어로(헤드리스는 --lang 이 없으면 mm/dd/yyyy)
// channel 'chromium': 기본 헤드리스 셸은 날짜 칸을 'yyyy.mm.dd'로 찍고, 정식 Chromium 은 '연도. 월. 일.'로 찍습니다.
const browser = await chromium.launch({ channel: 'chromium', args: ['--lang=ko-KR'], env: { ...process.env, LANG: 'ko_KR.UTF-8' } })
const results = []
for (const f of figures) {
  if (only && !only.has(f.id)) continue
  let storageState
  try { storageState = await sessionFor(f.as ?? 'guest') } catch (e) { results.push(`${f.id} 실패: ${e.message}`); continue }
  // f.viewport: { height } 처럼 그림 하나만 화면 크기를 바꿀 때(긴 설정 화면을 사이드바까지 한 번에 찍기 등)
  const dev = DEVICES[f.device ?? 'desktop']
  const ctx = await browser.newContext({ ...dev, viewport: { ...dev.viewport, ...(f.viewport ?? {}) }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', reducedMotion: 'reduce', storageState })
  // 서버를 PUBLIC_BASE_URL=https://simfle.ai 로 띄우면 메일·링크가 실제 주소로 보입니다. 그 주소로 가는 요청은 로컬 서버로 돌려 운영에 닿지 않게 합니다.
  await ctx.route(`${PUBLIC}/**`, async (route) => route.fulfill({ response: await route.fetch({ url: route.request().url().replace(PUBLIC, base) }) }))
  await ctx.route('**/api/analyze', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ANALYZE) }))
  const page = await ctx.newPage()
  try {
    await page.goto(base + f.path, { waitUntil: 'networkidle' })
    await page.waitForTimeout(500)
    for (const s of f.steps ?? []) {
      if (s.click) { await locate(page, s.click).click(); await page.waitForTimeout(450) }
      else if (s.hover) { await locate(page, s.hover).hover(); await page.waitForTimeout(250) }
      else if (s.fill) { await page.getByLabel(s.fill.label, { exact: s.fill.exact ?? false }).first().fill(s.fill.value) }
      else if (s.press) { await page.keyboard.press(s.press); await page.waitForTimeout(300) }
      else if (s.wait) await page.waitForTimeout(s.wait)
      else if (s.scrollTo) {
        const el = locate(page, s.scrollTo)
        // block: 'start' 이면 대상을 스크롤 영역 맨 위에 맞추고 offset(px)만큼 위 여백을 둡니다(반쯤 잘린 줄이 위에 남지 않게).
        if (s.block) await el.evaluate((e, { block, offset }) => {
          e.scrollIntoView({ block })
          let p = e.parentElement
          while (p && !(p.scrollHeight > p.clientHeight && /(auto|scroll)/.test(getComputedStyle(p).overflowY))) p = p.parentElement
          if (offset) (p ?? document.scrollingElement).scrollBy(0, -offset)
        }, { block: s.block, offset: s.offset ?? 0 })
        else await el.scrollIntoViewIfNeeded()
        await page.waitForTimeout(300)
      }
      else if (s.goto) { await page.goto(base + s.goto, { waitUntil: 'networkidle' }); await page.waitForTimeout(400) }
      else if (s.css) { await page.addStyleTag({ content: s.css }); await page.waitForTimeout(150) }
    }
    await page.waitForLoadState('networkidle')
    await showPublicValues(page)
    if (f.callouts?.length) await drawCallouts(page, f.callouts)
    const file = path.join(OUT, `${f.id}${f.device === 'mobile' ? '-m' : ''}.png`)
    if (f.clip) {
      const el = locate(page, f.clip)
      await el.scrollIntoViewIfNeeded()
      const vb = await el.boundingBox()
      const sc = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }))
      const b = { x: vb.x + sc.x, y: vb.y + sc.y, width: vb.width, height: vb.height } // 페이지 좌표(fullPage 기준)
      const pad = f.pad ?? 16
      const vp = page.viewportSize()
      const x0 = Math.max(0, b.x - pad), y0 = Math.max(0, b.y - pad)
      const clip = { x: x0, y: y0, width: Math.min(vp.width - x0, b.width + pad * 2), height: b.height + pad * 2 }
      await page.screenshot({ path: file, clip, fullPage: true })
    } else {
      await page.screenshot({ path: file, fullPage: !!f.full })
    }
    results.push(`${f.id} 저장`)
  } catch (e) {
    results.push(`${f.id} 실패: ${String(e.message).split('\n')[0]}`)
  }
  await ctx.close()
}
await browser.close()
console.log(results.join('\n'))
if (results.some((r) => r.includes('실패'))) process.exit(1)
