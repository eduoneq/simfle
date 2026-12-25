/**
 * 사용설명서 원고를 어디서나 읽히는 마크다운으로 내보내기 — PDF와 함께 넘기는 사본
 *   node scripts/guide/export-md.mjs <출력 폴더> [파일 이름.md] [--src 원고.md]
 *   --src: 다른 원고(예: docs/guide/quick/advertiser.md 역할별 빠른 안내)를 내보냅니다. 그림 경로는 docs/guide 기준입니다.
 * 바꾸는 것: 앞머리(YAML) → 제목·머리말, `@card` → 목록, `@art` → 지움(장식 그림),
 *   `{{색:상태}}` → 상태 이름만, `==강조==` → 굵게. 그림은 출력 폴더의 figures/ 로 복사합니다.
 * 먼저 assemble.mjs 로 docs/guide/simfle_사용설명서.md 를 만들어 둡니다.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const GUIDE = path.join(ROOT, 'docs', 'guide')
const argv = process.argv.slice(2)
const srcAt = argv.indexOf('--src')
const SRC = srcAt >= 0 ? path.resolve(argv[srcAt + 1]) : path.join(GUIDE, 'simfle_사용설명서.md')
const positional = srcAt >= 0 ? argv.filter((_, i) => i !== srcAt && i !== srcAt + 1) : argv
const outDir = path.resolve(positional[0] ?? path.join(GUIDE, 'build', 'md'))
const outName = positional[1] ?? path.basename(SRC)

let raw = fs.readFileSync(SRC, 'utf8')
const meta = {}
if (raw.startsWith('---\n')) {
  const end = raw.indexOf('\n---\n', 4)
  for (const line of raw.slice(4, end).split('\n')) {
    const k = line.indexOf(':')
    if (k > 0) meta[line.slice(0, k).trim()] = line.slice(k + 1).trim()
  }
  raw = raw.slice(end + 5)
}

const figs = new Set()
const body = raw
  .split('\n')
  .filter((l) => !/^@art\s+[\w-]+\s*$/.test(l.trim()))
  .map((l) => {
    const card = l.trim().match(/^@card\s+[\w-]+\s*\|\s*([^|]+?)\s*\|\s*(.*)$/)
    if (card) return `- **${card[1]}**: ${card[2]}`
    return l
      .replace(/\{\{(?:amber|blue|green|red|violet|slate|orange|cyan):([^}]+)\}\}/g, '$1')
      .replace(/==([^=]+)==/g, '**$1**')
      .replace(/\]\((figures\/[^)]+)\)/g, (m, f) => { figs.add(f); return m })
  })
  .join('\n')
  .replace(/\n{3,}/g, '\n\n')

const head = [
  `# ${meta.title ?? 'simfle 사용설명서'}`,
  '',
  [meta.audience, meta.edition, meta.date].filter(Boolean).join(' · '),
  '',
  meta.lead ?? '',
  '',
  meta.toc_note ? `> ${meta.toc_note}` : '',
  '',
  '## 차례',
  '',
  ...body.split('\n').filter((l) => /^## /.test(l)).map((l) => `- ${l.slice(3).trim()}`),
  '',
  '',
].join('\n')

fs.mkdirSync(path.join(outDir, 'figures'), { recursive: true })
let missing = 0
for (const f of figs) {
  const src = path.join(GUIDE, f)
  if (!fs.existsSync(src)) { console.error(`그림 없음: ${f}`); missing++; continue }
  fs.copyFileSync(src, path.join(outDir, f))
}
fs.writeFileSync(path.join(outDir, outName), head + body.trimStart())
console.log(`만듦: ${path.join(outDir, outName)} (그림 ${figs.size - missing}장 복사)`)
if (missing) process.exit(1)
