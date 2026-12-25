/**
 * simfle 사용설명서 만들기 — docs/guide/simfle_사용설명서.md 한 원천에서 PDF(A4)와 화면용 HTML 을 만듭니다.
 *
 *   node scripts/guide/build.mjs [출력 PDF 경로] [--src 원고.md] [--light]
 *     기본 출력: docs/guide/build/simfle_사용설명서.pdf (+ 같은 폴더의 .html)
 *     --src: 다른 원고(예: docs/guide/quick/advertiser.md 역할별 빠른 안내)로 만듭니다. 그림 경로는 docs/guide 기준입니다.
 *     --light: 화면 그림(PNG)을 가로 1600px 이하 JPEG(품질 0.82)로 바꿔 넣어 메일에 붙이기 쉬운 크기로 만듭니다.
 *              본문 폭(178mm)에 꽉 찬 그림도 약 230dpi 라 인쇄해 읽는 데 문제없습니다. 삽화(art)는 그대로 둡니다.
 *
 * 순서: 원고(md) → 표지 HTML · 본문 HTML → Chromium(page.pdf) 1차 → pdftotext 로 장마다 시작 쪽을 찾아 차례 쪽 번호를 채움 → 2차 →
 *       표지 PDF(머리말·꼬리말 없음) + 본문 PDF(2쪽부터) 를 합침.
 *       합치기는 qpdf 가 있으면 qpdf(쪽끼리 같은 글꼴을 한 벌만 둠), 없으면 pdfseparate + pdfunite(쪽마다 글꼴이 복제돼 파일이 커짐).
 * 필요: playwright(이미 개발 의존성), poppler(pdftotext·pdfseparate·pdfunite — macOS: brew install poppler), 권장 qpdf(brew install qpdf).
 * 원고 문법은 docs/guide/README.md 에 있습니다.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const argv = process.argv.slice(2)
const srcAt = argv.indexOf('--src')
const SRC = srcAt >= 0 ? path.resolve(argv[srcAt + 1]) : path.join(ROOT, 'docs', 'guide', 'simfle_사용설명서.md')
const LIGHT = argv.includes('--light')
const positional = argv.filter((a, i) => a !== '--light' && (srcAt < 0 || (i !== srcAt && i !== srcAt + 1)))
const GUIDE = path.join(ROOT, 'docs', 'guide')
const OUT_PDF = path.resolve(positional[0] ?? path.join(GUIDE, 'build', `${path.basename(SRC, '.md')}.pdf`))
const OUT_DIR = path.dirname(OUT_PDF)
const fileUrl = (p) => pathToFileURL(p).href
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'simfle-guide-'))
// --light 일 때 화면 그림(PNG) 자리에 넣을 JPEG 경로. 실제 변환은 브라우저를 띄운 뒤(인쇄 전에) 합니다.
const lightFigs = new Map()
const figSrc = (abs) => {
  if (!LIGHT) return fileUrl(abs)
  if (!lightFigs.has(abs)) lightFigs.set(abs, path.join(tmp, 'fig', `${lightFigs.size}-${path.basename(abs, '.png')}.jpg`))
  return fileUrl(lightFigs.get(abs))
}

/* ── 원고 읽기 ─────────────────────────────────────── */
const raw = fs.readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n')
const fm = {}
let body = raw
if (raw.startsWith('---\n')) {
  const end = raw.indexOf('\n---\n', 4)
  for (const line of raw.slice(4, end).split('\n')) {
    const i = line.indexOf(':')
    if (i > 0) fm[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  body = raw.slice(end + 5)
}
const ART = path.join(GUIDE, 'art')
const PHONE = JSON.parse(fs.readFileSync(path.join(ART, 'phone-frame.json'), 'utf8'))
const ILL = Object.fromEntries((fm.ill ?? '').split(',').filter(Boolean).map((p) => p.split('=').map((s) => s.trim())))

/* ── 인라인 ─────────────────────────────────────────── */
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
// 대괄호를 버튼 모양으로 바꾸지 않는 글자: 메일 제목 머리 '[simfle]', 문의 내용 머리표 '[분석]'
const LITERAL_BRACKETS = ['simfle', '분석']
function inline(s) {
  let t = esc(s)
  // 코드 표기 안의 글자(대괄호·별표 등)는 그대로 둡니다: 먼저 빼 두었다가 끝에 되돌립니다.
  const codes = []
  t = t.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000` })
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  t = t.replace(/==([^=]+)==/g, '<span class="mark">$1</span>')
  // 상태 배지: {{green:게시 확인}} — 색은 guide.css 의 .badge.* (amber·blue·green·red·violet·slate·orange·cyan)
  t = t.replace(/\{\{(amber|blue|green|red|violet|slate|orange|cyan):([^}]+)\}\}([가-힣]{0,2})/g, (_, c, x, tail) =>
    tail ? `<span class="nw"><span class="badge ${c}">${x}</span>${tail}</span>` : `<span class="badge ${c}">${x}</span>`)
  // 링크는 주소(http·https)일 때만. '[로그인](그림의 2번)'처럼 버튼 뒤에 괄호 설명이 붙은 글은 버튼 + 괄호 글로 둡니다.
  t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
  // 줄바꿈 묶음: '제출일(2번)', '클릭(전체)를'처럼 낱말 뒤 짧은 괄호와 조사가 다음 줄 첫머리로 떨어지지 않게 묶습니다.
  t = t.replace(/([^\s\[\]()<>]+)\(([^()\s]{1,8})\)([가-힣]{0,2})/g, '\u0001$1($2)$3\u0002')
  // 닫는 따옴표·괄호 바로 뒤 조사('‘· 계정 있음’으로', '…)를')와 '#광고·#협찬'도 한 덩어리로 둡니다.
  t = t.replace(/([^\s<>‘(\u0001\u0002]+[’)])([가-힣]{1,2})/g, '\u0001$1$2\u0002')
  t = t.replace(/#광고·#협찬/g, '\u0001#광고·#협찬\u0002')
  // 버튼 표기 뒤의 '(3번)'과 조사 1~2자('[저장]을', '[로그인](3번)')도 버튼과 같은 줄에 둡니다.
  t = t.replace(/\[([^\]\n]+)\]((?:\(\d+번\))?[가-힣]{0,2})/g, (m, x, tail) => {
    if (LITERAL_BRACKETS.includes(x)) return m
    const btn = `<span class="btn">[${x}]</span>`
    return tail ? `<span class="nw">${btn}${tail}</span>` : btn
  })
  t = t.replace(/\u0001/g, '<span class="nw">').replace(/\u0002/g, '</span>')
  return t.replace(/\u0000(\d+)\u0000/g, (_, k) => `<code>${codes[Number(k)]}</code>`)
}

/* ── 블록 ───────────────────────────────────────────── */
const lines = body.split('\n')
const chapters = [] // { kind, no, title, subtitle, applink, sections:[], html:[] }
let ch = null
let pendingTableTitle = null
const out = (h) => (ch ? ch.html.push(h) : null)

// 데스크톱 그림은 1280px 화면을 2배로 찍습니다(capture.mjs). 좁게 잘라 찍은 카드가 본문 폭까지 크게 늘어나지 않도록,
// 화면 전체를 본문 폭(178mm)에 맞춘 배율의 2배까지만 키웁니다.
const DESKTOP_CSS_WIDTH = 1280
const CONTENT_MM = 178
function pngWidth(file) {
  const b = Buffer.alloc(24)
  const fd = fs.openSync(file, 'r')
  try { fs.readSync(fd, b, 0, 24, 0) } finally { fs.closeSync(fd) }
  return b.readUInt32BE(16)
}

// 그림 명세의 인쇄 크기 상한(쪽 넘김 맞춤용): 데스크톱 그림은 "maxw"(mm, 너비), 휴대폰 그림은 "maxh"(mm, 틀 높이)
const PRINT_SIZE = Object.fromEntries(
  JSON.parse(fs.readFileSync(path.join(GUIDE, 'figures.json'), 'utf8')).filter((f) => f.maxw || f.maxh).map((f) => [f.id, f]),
)
// 원고 머리의 fig_maxw(mm)·fig_maxh(mm)는 그 원고의 모든 그림에 거는 기본 상한입니다(요약본처럼 쪽 수를 줄일 때). 그림별 상한과 함께 있으면 작은 값을 씁니다.
const minDef = (...v) => { const n = v.filter((x) => Number.isFinite(x)); return n.length ? Math.min(...n) : undefined }
function figureHtml(m) {
  const [, alt, src] = m
  const spec = PRINT_SIZE[path.basename(src).replace(/(-m)?\.png$/, '')] ?? {}
  const size = { maxw: minDef(spec.maxw, Number(fm.fig_maxw)), maxh: minDef(spec.maxh, Number(fm.fig_maxh)) }
  const cap = alt.match(/^(그림 [\dA-Z]+-\d+\.)\s*(.*)$/)
  const phone = /-m\.png$/.test(src)
  const abs = path.resolve(GUIDE, src)
  if (!fs.existsSync(abs)) throw new Error(`그림 파일이 없어요: ${src}`)
  const caption = cap ? `<b>${esc(cap[1])}</b> ${inline(cap[2])}` : inline(alt)
  if (phone) {
    // 휴대폰 틀(Higgsfield) 안 화면 자리에 실제 캡처를 얹습니다 — 비율은 phone-frame.json 의 화면 사각형
    const sc = PHONE.screen
    const pct = (v, total) => `${((v / total) * 100).toFixed(3)}%`
    const r = Math.round(sc.w * PHONE.radius_ratio)
    return `<figure class="shot phone"><div class="device" style="aspect-ratio:${PHONE.width}/${PHONE.height}${size.maxh ? `;height:${size.maxh}mm` : ''}"><img class="screen" src="${figSrc(abs)}" alt="${esc(alt)}" style="left:${pct(sc.x, PHONE.width)};top:${pct(sc.y, PHONE.height)};width:${pct(sc.w, PHONE.width)};height:${pct(sc.h, PHONE.height)};border-radius:${((r / sc.w) * 100).toFixed(2)}% / ${((r / sc.h) * 100).toFixed(2)}%"><img class="frame" src="${fileUrl(path.join(ART, PHONE.file))}" alt=""></div><figcaption>${caption}</figcaption></figure>`
  }
  const maxMm = Math.min((pngWidth(abs) / 2) * (CONTENT_MM / DESKTOP_CSS_WIDTH) * 2, size.maxw ?? Infinity)
  const style = maxMm < CONTENT_MM ? ` style="max-width:${maxMm.toFixed(1)}mm"` : ''
  return `<figure class="shot"><img src="${figSrc(abs)}" alt="${esc(alt)}"${style}><figcaption>${caption}</figcaption></figure>`
}

for (let i = 0; i < lines.length; ) {
  const line = lines[i]
  const t = line.trim()
  if (!t) { i++; continue }
  let m
  if ((m = t.match(/^## (제(\d+)장|부록 ([A-Z]))\s+(.+)$/))) {
    ch = { kind: m[2] ? 'chapter' : 'appendix', no: m[2] ?? m[3], title: m[4], subtitle: '', applink: '', sections: [], html: [] }
    chapters.push(ch)
    i++
    while (i < lines.length && !lines[i].trim()) i++
    if (lines[i]?.startsWith('> ') && !/^> \*\*(팁|주의)\*\*/.test(lines[i])) { ch.subtitle = lines[i].slice(2).trim(); i++ }
    while (i < lines.length && !lines[i].trim()) i++
    if (lines[i]?.startsWith('앱에서 보기:')) { ch.applink = lines[i].trim(); i++ }
    continue
  }
  if ((m = t.match(/^### (\d+\.\d+|[A-Z]\.\d+)\s+(.+)$/))) {
    ch.sections.push({ num: m[1], title: m[2] })
    out(`<h3><span class="num">${m[1]}</span>${inline(m[2])}</h3>`)
    i++; continue
  }
  if ((m = t.match(/^#### (.+)$/))) { out(`<h4>${inline(m[1])}</h4>`); i++; continue }
  // 그림 설명 안에 '[로그인](3번)' 같은 버튼 표기가 들어가도 맨 끝 '](그림 경로)' 를 경로로 봅니다.
  if (t.startsWith('![')) {
    const group = []
    while (i < lines.length && lines[i].trim().startsWith('![')) { group.push(lines[i].trim().match(/^!\[(.*)\]\(([^)\s]+)\)$/)); i++ }
    const figs = group.map(figureHtml)
    out(figs.length === 2 ? `<div class="pair">${figs.join('')}</div>` : figs.join(''))
    continue
  }
  // 소절 삽화(Higgsfield): @art 이름 — docs/guide/art/<이름>.webp 를 본문 오른쪽에 작게 띄웁니다(소절 제목 바로 아래에 둠).
  if ((m = t.match(/^@art\s+([\w-]+)$/))) {
    const file = path.join(ART, `${m[1]}.webp`)
    if (!fs.existsSync(file)) throw new Error(`삽화 파일이 없어요: art/${m[1]}.webp`)
    out(`<img class="spot" src="${fileUrl(file)}" alt="">`)
    i++; continue
  }
  if (t.startsWith('@card ')) {
    const cards = []
    while (i < lines.length && lines[i].trim().startsWith('@card ')) {
      const [art, title, desc] = lines[i].trim().slice(6).split('|').map((x) => x.trim())
      cards.push(`<div class="card"><img src="${fileUrl(path.join(ART, `${art}.webp`))}" alt=""><h4>${inline(title)}</h4><p>${inline(desc ?? '')}</p></div>`)
      i++
    }
    out(`<div class="cards">${cards.join('')}</div>`)
    continue
  }
  // 코드 블록(```): 줄바꿈을 그대로 살려 보여 줍니다(예: CSV 파일 예).
  if (t.startsWith('```')) {
    const buf = []
    i++
    while (i < lines.length && !lines[i].trim().startsWith('```')) { buf.push(lines[i]); i++ }
    i++
    out(`<pre class="code">${esc(buf.join('\n'))}</pre>`)
    continue
  }
  // 표 제목: '**제목**' 한 줄 다음(빈 줄을 건너뛰고) 표가 오면 표 제목으로 씁니다.
  if (/^\*\*[^*]+\*\*$/.test(t)) {
    let j = i + 1
    while (j < lines.length && !lines[j].trim()) j++
    if (lines[j]?.trim().startsWith('|')) { pendingTableTitle = t.slice(2, -2); i = j; continue }
  }
  if (t.startsWith('|')) {
    const rows = []
    while (i < lines.length && lines[i].trim().startsWith('|')) { rows.push(lines[i].trim()); i++ }
    const cells = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
    const head = cells(rows[0])
    const bodyRows = rows.slice(2).map(cells)
    const pendingTitleHtml = pendingTableTitle ? inline(pendingTableTitle) : ''
    const title = pendingTitleHtml ? `<p class="table-title">${pendingTitleHtml}</p>` : ''
    pendingTableTitle = null
    // 짧은 칸(배지 하나, '운영자', '제품 발송' 같은 낱말)은 한 줄로 두고, 긴 설명 칸이 남은 폭을 씁니다.
    const plain = (c) => c.replace(/\{\{\w+:([^}]+)\}\}/g, '$1').replace(/[`*\[\]]/g, '')
    // 짧은 칸(8자 이하, 첫 칸은 화면·탭 이름이 많아 10자 이하)은 한 줄로 둡니다.
    const cell = (tag, c, i) => `<${tag}${plain(c).length <= (i === 0 ? 10 : 8) ? ' class="nw"' : ''}>${inline(c)}</${tag}>`
    // 표 제목과 표를 한 덩어리로 묶고, 10줄 이하 표는 쪽 사이에서 나누지 않습니다.
    // 긴 표는 쪽을 넘어가므로 제목을 표 머리 줄에 넣습니다(머리 줄은 쪽마다 반복되고 첫 줄과 떨어지지 않음).
    const keep = bodyRows.length <= 10
    const capRow = !keep && pendingTitleHtml ? `<tr class="cap"><th colspan="${head.length}">${pendingTitleHtml}</th></tr>` : ''
    out(`<div class="tbl${keep ? ' keep' : ''}">${keep ? title : ''}<table><thead>${capRow}<tr>${head.map((c, i) => cell('th', c, i)).join('')}</tr></thead><tbody>${bodyRows.map((r) => `<tr>${r.map((c, i) => cell('td', c, i)).join('')}</tr>`).join('')}</tbody></table></div>`)
    continue
  }
  if (t.startsWith('>')) {
    const buf = []
    while (i < lines.length && lines[i].trim().startsWith('>')) { buf.push(lines[i].trim().replace(/^>\s?/, '')); i++ }
    const text = buf.join(' ')
    const k = text.match(/^\*\*(팁|주의)\*\*\s*(.*)$/)
    const cls = k?.[1] === '주의' ? 'caution' : 'tip'
    out(`<div class="${cls}"><span class="label">${k ? k[1] : '참고'}</span>${inline(k ? k[2] : text)}</div>`)
    continue
  }
  if (/^\d+\.\s/.test(t)) {
    const items = []
    while (i < lines.length && (/^\d+\.\s/.test(lines[i].trim()) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
      const l = lines[i]
      if (/^\d+\.\s/.test(l.trim())) items.push(l.trim().replace(/^\d+\.\s+/, ''))
      else items[items.length - 1] += ' ' + l.trim()
      i++
    }
    out(`<ol class="steps">${items.map((x) => `<li>${inline(x)}</li>`).join('')}</ol>`)
    continue
  }
  if (/^[-*]\s/.test(t)) {
    const items = []
    while (i < lines.length && (/^[-*]\s/.test(lines[i].trim()) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
      const l = lines[i]
      if (/^[-*]\s/.test(l.trim())) items.push(l.trim().replace(/^[-*]\s+/, ''))
      else items[items.length - 1] += ' ' + l.trim()
      i++
    }
    out(`<ul>${items.map((x) => `<li>${inline(x)}</li>`).join('')}</ul>`)
    continue
  }
  const buf = []
  while (i < lines.length && lines[i].trim() && !/^(#|!\[|\||>|\d+\.\s|[-*]\s)/.test(lines[i].trim())) { buf.push(lines[i].trim()); i++ }
  out(`<p>${inline(buf.join(' '))}</p>`)
}

/* ── 글꼴(저장소의 Plex 를 file:// 로) ─────────────── */
const plexCss = fs.readFileSync(path.join(ROOT, 'src', 'styles', 'plex-fonts.css'), 'utf8').replaceAll('url("/fonts/plex/', `url("${fileUrl(path.join(ROOT, 'public', 'fonts', 'plex'))}/`)
const css = fs.readFileSync(path.join(ROOT, 'scripts', 'guide', 'guide.css'), 'utf8')
const head = (title) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${plexCss}\n${css}</style></head>`

/* ── 표지 ───────────────────────────────────────────── */
function coverHtml() {
  const hero = fm.cover_image ? `<img class="hero" src="${fileUrl(path.join(ART, `${fm.cover_image}.webp`))}" alt="">` : ''
  const steps = (fm.cover_steps ?? '').split('|').filter(Boolean).map((x) => `<span>${esc(x.trim())}</span>`).join('<i>→</i>')
  return `${head(fm.title)}<body><section class="cover"><div class="bar"></div>
  <div class="brand"><img class="symbol" src="${fileUrl(path.join(ROOT, 'public', 'brand', 'simfle-symbol.svg'))}" alt=""><div><img class="wm" src="${fileUrl(path.join(ROOT, 'public', 'brand', 'simfle-wordmark-ink.svg'))}" alt="simfle"><div class="owner">${esc(fm.owner ?? '')}</div></div></div>
  <div class="audience">${esc(fm.audience ?? '')}</div>
  <h1>${inline(fm.title ?? '')}</h1>
  <p class="lead">${inline(fm.lead ?? '')}</p>
  <div class="hero-wrap">${hero}<div class="steps">${steps}</div></div>
  <div class="meta"><div><b>날짜</b>${esc(fm.date ?? '')}</div><div><b>판</b>${esc(fm.edition ?? '')}</div><div><b>원천</b>${esc(fm.source ?? '')}</div></div>
  </section></body></html>`
}

/* ── 본문 ───────────────────────────────────────────── */
function tocHtml(pages) {
  const item = (c, idx) => {
    const desc = c.sections.map((s) => s.title.replace(/\*\*/g, '')).join(' · ')
    return `<li><span class="no"><span class="chip">${c.no}</span></span><span class="t">${inline(c.title)}</span><span class="p">${pages?.[idx] ?? '00'}</span><span class="d">${esc(desc)}</span></li>`
  }
  const main = chapters.map((c, i) => [c, i]).filter(([c]) => c.kind === 'chapter')
  const app = chapters.map((c, i) => [c, i]).filter(([c]) => c.kind === 'appendix')
  return `<section class="toc"><h2>차례</h2><ol>${main.map(([c, i]) => item(c, i)).join('')}</ol>${app.length ? `<div class="toc-app"><p class="group">부록</p><ol>${app.map(([c, i]) => item(c, i)).join('')}</ol></div>` : ''}${fm.toc_note ? `<p class="note">${inline(fm.toc_note)}</p>` : ''}</section>`
}
// 장 시작 쪽 번호를 찾는 표식(@@CHn@@)은 1차 조판에만 넣고, 쪽 번호를 안 뒤의 최종 조판에서는 뺍니다(PDF 글자 층에 남지 않게).
function chapterHtml(c, idx, pages) {
  const ill = ILL[c.no] ? `<img class="ill" src="${fileUrl(path.join(ART, `${ILL[c.no]}.webp`))}" alt="">` : '<span></span>'
  const kicker = c.kind === 'chapter' ? `제${c.no}장` : `부록 ${c.no}`
  const secs = c.sections.map((s) => `<li><b>${s.num}</b><span>${inline(s.title)}</span></li>`).join('')
  const headHtml = `<div class="chapter-head">${pages ? '' : `<span class="marker">@@CH${idx}@@</span>`}<div><div class="kicker"><span>${kicker}</span></div><h2>${inline(c.title)}</h2>${c.subtitle ? `<p class="subtitle">${inline(c.subtitle)}</p>` : ''}<ol class="sections">${secs}</ol></div>${ill}</div>${c.applink ? `<p class="applink">${inline(c.applink)}</p>` : ''}`
  // 요약본(layout: compact)은 장이 쪽 중간에서 시작하므로, 장 머리가 쪽 맨 아래에 혼자 남지 않게 첫 덩어리(소절 제목이면 그다음 덩어리까지)와 묶습니다.
  if (fm.layout === 'compact') {
    const n = c.html[0]?.startsWith('<h3') ? 2 : 1
    return `<section class="chapter"><div class="ch-start">${headHtml}${c.html.slice(0, n).join('\n')}</div>${c.html.slice(n).join('\n')}</section>`
  }
  return `<section class="chapter">${headHtml}${c.html.join('\n')}</section>`
}
const bodyHtml = (pages) => `${head(fm.title)}<body${fm.layout ? ` class="${esc(fm.layout)}"` : ''}><div class="dummy" style="break-after:page">&nbsp;</div>${tocHtml(pages)}${chapters.map((c, idx) => chapterHtml(c, idx, pages)).join('\n')}</body></html>`

/* ── PDF ────────────────────────────────────────────── */
const headerTemplate = `<div style="width:100%;padding:0 16mm;font-size:7.5pt;display:flex;justify-content:space-between;color:#5c5c5c;font-family:'Apple SD Gothic Neo',sans-serif;-webkit-print-color-adjust:exact"><span style="font-weight:700;color:#0f0f10;letter-spacing:-0.02em">simfle</span><span>${esc(fm.header ?? '사용설명서')} · ${esc(fm.date ?? '')}</span></div>`
const footerTemplate = `<div style="width:100%;padding:0 16mm;font-size:7.5pt;display:flex;justify-content:space-between;color:#5c5c5c;font-family:'Apple SD Gothic Neo',sans-serif"><span>${esc(fm.owner ?? '')} · simfle</span><span class="pageNumber" style="font-weight:700;color:#0f0f10"></span></div>`

fs.mkdirSync(OUT_DIR, { recursive: true })
const browser = await chromium.launch()
const page = await browser.newPage()
if (LIGHT) {
  // 같은 브라우저의 캔버스로 PNG → JPEG(흰 바탕) 변환. Chromium 은 JPEG 를 PDF 에 다시 압축하지 않고 그대로 넣습니다.
  fs.mkdirSync(path.join(tmp, 'fig'), { recursive: true })
  for (const [png, jpg] of lightFigs) {
    const b64 = await page.evaluate(async ({ data }) => {
      const img = new Image()
      img.src = `data:image/png;base64,${data}`
      await img.decode()
      const k = Math.min(1, 1600 / img.naturalWidth)
      const c = document.createElement('canvas')
      c.width = Math.round(img.naturalWidth * k)
      c.height = Math.round(img.naturalHeight * k)
      const g = c.getContext('2d')
      g.imageSmoothingQuality = 'high'
      g.fillStyle = '#fff'
      g.fillRect(0, 0, c.width, c.height)
      g.drawImage(img, 0, 0, c.width, c.height)
      return c.toDataURL('image/jpeg', 0.82).split(',')[1]
    }, { data: fs.readFileSync(png).toString('base64') })
    fs.writeFileSync(jpg, Buffer.from(b64, 'base64'))
  }
}
async function printHtml(html, file, withHeader) {
  const htmlPath = path.join(tmp, path.basename(file, '.pdf') + '.html')
  fs.writeFileSync(htmlPath, html)
  await page.goto(fileUrl(htmlPath), { waitUntil: 'load' })
  await page.evaluate(() => document.fonts.ready)
  await page.pdf({ path: file, format: 'A4', printBackground: true, preferCSSPageSize: true, displayHeaderFooter: withHeader, headerTemplate: withHeader ? headerTemplate : '<span></span>', footerTemplate: withHeader ? footerTemplate : '<span></span>' })
}
const pageCount = (f) => Number(execFileSync('pdfinfo', [f]).toString().match(/Pages:\s+(\d+)/)[1])

const coverPdf = path.join(tmp, 'cover.pdf')
await printHtml(coverHtml(), coverPdf, false)
const bodyPdf = path.join(tmp, 'body.pdf')
await printHtml(bodyHtml(null), bodyPdf, true)
const pages = {}
for (let p = 1; p <= pageCount(bodyPdf); p++) {
  const text = execFileSync('pdftotext', ['-f', String(p), '-l', String(p), bodyPdf, '-']).toString()
  for (const mm of text.matchAll(/@@CH(\d+)@@/g)) if (!(mm[1] in pages)) pages[mm[1]] = p
}
await printHtml(bodyHtml(pages), bodyPdf, true)
const n = pageCount(bodyPdf)
const hasQpdf = (() => { try { execFileSync('qpdf', ['--version'], { stdio: 'ignore' }); return true } catch { return false } })()
if (hasQpdf) {
  // 본문의 첫 쪽(빈 쪽)만 빼고 이어 붙입니다. 같은 파일 안의 쪽들은 글꼴·그림을 함께 쓰므로 한 벌만 남습니다.
  execFileSync('qpdf', ['--empty', '--pages', coverPdf, '1', bodyPdf, `2-${n}`, '--', OUT_PDF])
} else {
  execFileSync('pdfseparate', ['-f', '2', '-l', String(n), bodyPdf, path.join(tmp, 'b-%03d.pdf')])
  const parts = fs.readdirSync(tmp).filter((f) => /^b-\d+\.pdf$/.test(f)).sort().map((f) => path.join(tmp, f))
  execFileSync('pdfunite', [coverPdf, ...parts, OUT_PDF])
}
// 화면용 HTML(표지 + 본문, 같은 그림 파일을 가리킴)
const screenHtml = bodyHtml(pages).replace('<div class="dummy" style="break-after:page">&nbsp;</div>', coverHtml().replace(/^[\s\S]*<body>|<\/body><\/html>$/g, ''))
fs.writeFileSync(OUT_PDF.replace(/\.pdf$/, '.html'), screenHtml)
await browser.close()
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`만듦: ${OUT_PDF} (${pageCount(OUT_PDF)}쪽) · 장 시작 쪽: ${JSON.stringify(Object.fromEntries(chapters.map((c, i) => [c.no, pages[i]])))}`)
