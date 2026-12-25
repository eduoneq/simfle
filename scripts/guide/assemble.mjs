/**
 * 사용설명서 원고 합치기 — docs/guide/parts/ 의 장별 조각을 한 원고와 한 그림 명세로 묶습니다.
 *
 *   node scripts/guide/assemble.mjs
 *
 * 입력: docs/guide/skeleton.md 의 머리(front matter) + docs/guide/parts/{01..10,A,B,C}.md
 *       docs/guide/parts/{같은 키}.figures.json (없으면 그 장은 그림 명세 없음)
 * 출력: docs/guide/simfle_사용설명서.md (build.mjs 의 원천), docs/guide/figures.json (capture.mjs 의 명세, 장 순서)
 * 장을 고칠 때는 parts/ 의 조각을 고치고 이 스크립트를 다시 돌립니다. 합친 원고를 직접 고치지 않습니다.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const GUIDE = path.join(ROOT, 'docs', 'guide')
const PARTS = path.join(GUIDE, 'parts')
const ORDER = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', 'A', 'B', 'C']

const skeleton = fs.readFileSync(path.join(GUIDE, 'skeleton.md'), 'utf8').replace(/\r\n/g, '\n')
if (!skeleton.startsWith('---\n')) throw new Error('skeleton.md 에 머리(---)가 없습니다')
const front = skeleton.slice(0, skeleton.indexOf('\n---\n', 4) + 5)

const missing = []
const bodies = []
const figures = []
const ids = new Set()
for (const key of ORDER) {
  const md = path.join(PARTS, `${key}.md`)
  if (!fs.existsSync(md)) { missing.push(`${key}.md`); continue }
  const text = fs.readFileSync(md, 'utf8').replace(/\r\n/g, '\n').trim()
  if (!/^## (제\d+장|부록 [A-Z]) /.test(text)) throw new Error(`${key}.md 는 '## 제N장 …' 또는 '## 부록 X …' 머리로 시작해야 합니다`)
  bodies.push(text)
  const fj = path.join(PARTS, `${key}.figures.json`)
  if (fs.existsSync(fj)) {
    const parsed = JSON.parse(fs.readFileSync(fj, 'utf8'))
    for (const f of Array.isArray(parsed) ? parsed : parsed.figures ?? []) {
      const fid = `${f.id}${f.device === 'mobile' ? '-m' : ''}`
      if (ids.has(fid)) throw new Error(`그림 id 가 겹칩니다: ${fid}`)
      ids.add(fid)
      figures.push(f)
    }
  }
}
if (missing.length) throw new Error(`없는 조각: ${missing.join(', ')}`)

// 원고가 가리키는 그림이 명세에 모두 있는지 확인합니다.
const refs = [...bodies.join('\n').matchAll(/!\[.*?\]\(figures\/([^)\s]+)\.png\)/g)].map((m) => m[1])
const unspecified = refs.filter((r) => !ids.has(r))
if (unspecified.length) throw new Error(`명세 없는 그림: ${unspecified.join(', ')}`)
const unused = [...ids].filter((i) => !refs.includes(i))

fs.writeFileSync(path.join(GUIDE, 'simfle_사용설명서.md'), `${front}\n${bodies.join('\n\n')}\n`)
// 데이터를 바꾸는 그림("mutates": true)은 맨 뒤로 보내, 다른 그림의 건수·상태가 샘플 그대로 찍히게 합니다(장 순서는 유지).
const ordered = [...figures.filter((f) => !f.mutates), ...figures.filter((f) => f.mutates)]
fs.writeFileSync(path.join(GUIDE, 'figures.json'), JSON.stringify(ordered, null, 2) + '\n')
console.log(`원고 ${ORDER.length}장, 그림 명세 ${figures.length}개(데이터 바꾸는 그림 ${figures.length - ordered.filter((f) => !f.mutates).length}개는 맨 뒤), 원고가 쓰는 그림 ${refs.length}개${unused.length ? `, 쓰지 않는 명세: ${unused.join(', ')}` : ''}`)
