/**
 * 사용설명서 그림 자산 손질 — Higgsfield 원본 PNG 폴더 → docs/guide/art/
 *   - 장 머리·역할·소절 삽화·표지 그림: 투명 여백을 잘라 WebP(정사각 640px, 표지 1800px 가로)
 *   - 역할별 빠른 안내 표지(cover-operator·cover-advertiser·cover-influencer): 1k 원본이라 늘리지 않고 잘라 낸 크기 그대로
 *   - 휴대폰 틀: 초록 화면(크로마키)을 투명하게 뚫고 화면 사각형 위치를 phone-frame.json 에 기록
 *   node scripts/guide/prepare-art.mjs <원본 PNG 폴더>
 *   폴더에 있는 <이름>.png 만 처리합니다(소절 삽화만 다시 만들 때는 spot-*.png 만 두면 됩니다).
 * 원본 생성 기록(job id·프롬프트 요지)은 docs/guide/art/manifest.json.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = path.resolve(process.argv[2] ?? '.')
const OUT = path.join(ROOT, 'docs', 'guide', 'art')
fs.mkdirSync(OUT, { recursive: true })
const SQUARE = ['ch1-roles-keyring', 'ch2-product-search', 'ch3-stamp-review', 'ch4-board-cards', 'ch5-profile-fan', 'ch6-mail-run', 'ch7-report-strip', 'ch8-switch-backup', 'ch9-parcel-clipboard', 'ch10-phone-parcel', 'appA-tent-note', 'appB-binder-tabs', 'appC-route-map', 'role-operator', 'role-advertiser', 'role-influencer',
  'spot-chat', 'spot-swatches', 'spot-label-strip', 'spot-sheet-stack', 'spot-csv-strip', 'spot-archive-boxes', 'spot-labels-sheet', 'spot-chain-tag',
  'qs-op-day', 'qs-ad-start', 'qs-inf-start']
const QUICK_COVERS = ['cover-operator', 'cover-advertiser', 'cover-influencer']
const has = (n) => fs.existsSync(path.join(SRC, `${n}.png`))

const b = await chromium.launch()
const p = await b.newPage()
await p.setContent('<html><body></body></html>')
const load = (n) => 'data:image/png;base64,' + fs.readFileSync(path.join(SRC, `${n}.png`)).toString('base64')

async function cropWebp(name, size, square) {
  const url = await p.evaluate(async ({ data, size, square }) => {
    const img = new Image(); img.src = data; await img.decode()
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
    const x = c.getContext('2d'); x.drawImage(img, 0, 0)
    const d = x.getImageData(0, 0, c.width, c.height).data
    let a = c.width, bb = c.height, r = 0, t = 0
    for (let y = 0; y < c.height; y++) for (let i = 0; i < c.width; i++) if (d[(y * c.width + i) * 4 + 3] > 8) { if (i < a) a = i; if (i > r) r = i; if (y < bb) bb = y; if (y > t) t = y }
    const w = r - a, h = t - bb
    const o = document.createElement('canvas')
    if (square) {
      const side = Math.max(w, h) * 1.08
      o.width = size; o.height = size
      o.getContext('2d').drawImage(img, a + w / 2 - side / 2, bb + h / 2 - side / 2, side, side, 0, 0, size, size)
    } else {
      const pad = 0.04, sw = w * (1 + pad * 2), sh = h * (1 + pad * 2)
      const outW = size > 0 ? size : Math.round(sw) // size 0: 잘라 낸 크기 그대로(늘리지 않음)
      o.width = outW; o.height = Math.round((outW * sh) / sw)
      o.getContext('2d').drawImage(img, a - w * pad, bb - h * pad, sw, sh, 0, 0, o.width, o.height)
    }
    return o.toDataURL('image/webp', 0.88)
  }, { data: load(name), size, square })
  const buf = Buffer.from(url.split(',')[1], 'base64')
  fs.writeFileSync(path.join(OUT, `${name}.webp`), buf)
  return buf.length
}

for (const n of SQUARE.filter(has)) console.log(n, await cropWebp(n, 640, true))
if (has('cover')) console.log('cover', await cropWebp('cover', 1800, false))
for (const n of QUICK_COVERS.filter(has)) console.log(n, await cropWebp(n, 0, false))

// 휴대폰 틀: 초록을 투명으로, 화면 사각형 측정
if (has('phone-frame')) {
const frame = await p.evaluate(async (data) => {
  const img = new Image(); img.src = data; await img.decode()
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
  const x = c.getContext('2d'); x.drawImage(img, 0, 0)
  const id = x.getImageData(0, 0, c.width, c.height); const d = id.data
  let a = c.width, bb = c.height, r = 0, t = 0
  for (let i = 0; i < d.length; i += 4) {
    const g = d[i + 1], rr = d[i], bl = d[i + 2]
    if (g > 150 && rr < 120 && bl < 120) { // 초록 화면
      d[i + 3] = 0
      const px = (i / 4) % c.width, py = Math.floor(i / 4 / c.width)
      if (px < a) a = px; if (px > r) r = px; if (py < bb) bb = py; if (py > t) t = py
    }
  }
  // 기기 아래쪽에 생성된 흐린 그림자는 지웁니다(디자인 규칙: 흐림·발광 금지). 반투명 픽셀 가운데 1px 안에 불투명 몸체가 없는 것만 지워 가장자리 부드러움은 남깁니다.
  const W = c.width, H = c.height
  const a0 = new Uint8ClampedArray(W * H); for (let k = 0; k < W * H; k++) a0[k] = d[k * 4 + 3]
  for (let y = Math.floor(H * 0.85); y < H; y++) for (let px = 0; px < W; px++) {
    const k = y * W + px, al = a0[k]
    if (al === 0 || al >= 230) continue
    let near = false
    for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = y + dy, xx = px + dx
      if (yy >= 0 && yy < H && xx >= 0 && xx < W && a0[yy * W + xx] >= 230) { near = true; break }
    }
    if (!near) d[k * 4 + 3] = 0
  }
  // 화면 구멍 가장자리에 남은 초록 번짐은 회색으로 중화합니다(초록 값을 빨강·파랑 가운데 큰 값으로 낮춤).
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0) { const m = Math.max(d[i], d[i + 2]); if (d[i + 1] > m) d[i + 1] = m }
  x.putImageData(id, 0, 0)
  // 물체 전체 경계(투명 아닌 픽셀)로 다시 잘라 여백 제거
  let fa = c.width, fb = c.height, fr = 0, ft = 0
  for (let y = 0; y < c.height; y++) for (let i = 0; i < c.width; i++) if (d[(y * c.width + i) * 4 + 3] > 8 || (i >= a && i <= r && y >= bb && y <= t)) { if (i < fa) fa = i; if (i > fr) fr = i; if (y < fb) fb = y; if (y > ft) ft = y }
  const o = document.createElement('canvas'); o.width = fr - fa + 1; o.height = ft - fb + 1
  o.getContext('2d').drawImage(c, fa, fb, o.width, o.height, 0, 0, o.width, o.height)
  return { url: o.toDataURL('image/png'), width: o.width, height: o.height, screen: { x: a - fa, y: bb - fb, w: r - a + 1, h: t - bb + 1 } }
}, load('phone-frame'))
// 인쇄 해상도(세로 1600px) WebP 로 줄이고 화면 사각형도 같은 비율로(cwebp 필요: brew install webp)
const pngPath = path.join(OUT, 'phone-frame.png')
fs.writeFileSync(pngPath, Buffer.from(frame.url.split(',')[1], 'base64'))
const { execFileSync } = await import('node:child_process')
execFileSync('cwebp', ['-quiet', '-q', '90', '-alpha_q', '100', '-resize', '0', '1600', pngPath, '-o', path.join(OUT, 'phone-frame.webp')])
fs.rmSync(pngPath)
const s = 1600 / frame.height
const scaled = Object.fromEntries(Object.entries(frame.screen).map(([k, v]) => [k, Math.round(v * s)]))
fs.writeFileSync(path.join(OUT, 'phone-frame.json'), JSON.stringify({ file: 'phone-frame.webp', width: Math.round(frame.width * s), height: 1600, screen: scaled, radius_ratio: 0.11 }, null, 2) + '\n')
console.log('phone-frame', frame.width, frame.height, JSON.stringify(frame.screen))
}
await b.close()
