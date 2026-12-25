/**
 * Vercel Node 함수가 DATABASE_URL 이 있을 때 server/ 를 실제로 불러오는지 확인합니다.
 *
 * 1) api/[...path].ts 가 server/boot.js · server/app.js 를 정적으로 import 하는지
 * 2) @vercel/nft (Vercel 과 같은 트레이서)가 boot·app·마이그레이션·시드·postgres 를 넣는지
 * 3) vercel.json includeFiles 가 server/pg-worker.mjs 를 포함하는지
 * 4) tsc 로 뽑은 ESM 을 Node 로 기동해, 닫힌 포트의 Postgres 에 연결을 시도하는지
 *    (모듈을 못 찾으면 실패. 접속 문자열·비밀번호는 출력하지 않습니다. 실제 DB 에는 접속하지 않습니다.)
 */
import { spawn } from 'node:child_process'
import { globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, '.tmp-vercel-fn')
const require = createRequire(import.meta.url)

function fail(message) {
  console.error(`[check:vercel] ${message}`)
  process.exit(1)
}

const entry = readFileSync(join(root, 'api/[...path].ts'), 'utf8')
const endpoint = readFileSync(join(root, 'api/endpoint.ts'), 'utf8')
if (!endpoint.includes("from './[...path].js'")) fail('api/endpoint.ts 가 핸들러를 다시 export 해야 합니다.')
if (!entry.includes("from '../server/boot.js'") || !entry.includes("from '../server/app.js'")) {
  fail('api/[...path].ts 가 server/boot.js 와 server/app.js 를 정적으로 import 해야 합니다.')
}
if (/import\(\s*['"]\.\.\/server\/boot['"]\s*\)/.test(entry) || /import\(\s*['"]\.\.\/server\/app['"]\s*\)/.test(entry)) {
  fail('확장자 없는 server/boot · server/app 동적 import 가 남아 있습니다.')
}

const vercel = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'))
const include = vercel.functions?.['api/**/*.ts']?.includeFiles
const patterns = Array.isArray(include) ? include : include ? [include] : []
if (!patterns.length) fail('vercel.json functions includeFiles 가 없습니다.')
const included = new Set(patterns.flatMap((pattern) => globSync(pattern, { cwd: root })))
for (const rel of ['server/pg-worker.mjs', 'server/boot.ts', 'server/app.ts', 'server/migrations.ts', 'server/seed.ts']) {
  if (!included.has(rel)) fail(`includeFiles 가 ${rel} 을 포함하지 않습니다.`)
}

const ts = require('typescript')
const { nodeFileTrace } = require('@vercel/nft')
// Vercel Node 빌더는 트레이스 전에 TypeScript 를 JS 로 바꾼 뒤 의존성을 따라갑니다.
const traced = await nodeFileTrace([join(root, 'api/endpoint.ts')], {
  base: root,
  processCwd: root,
  ts: true,
  mixedModules: true,
  async readFile(fsPath) {
    const buf = await readFile(fsPath)
    if (fsPath.endsWith('.ts') && !fsPath.endsWith('.d.ts')) {
      return ts.transpileModule(buf.toString(), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        fileName: fsPath,
      }).outputText
    }
    return buf
  },
})
const files = new Set([...traced.fileList].map((f) => f.split('\\').join('/')))
for (const rel of [
  'server/boot.ts',
  'server/app.ts',
  'server/migrations.ts',
  'server/seed.ts',
  'server/routes/roles.ts',
  'server/pg-db.ts',
  'server/pg-worker.mjs',
]) {
  if (!files.has(rel)) fail(`함수 트레이스에 ${rel} 이 없습니다.`)
}
if (![...files].some((f) => f.startsWith('node_modules/postgres/'))) {
  fail('함수 트레이스에 postgres 패키지가 없습니다. 워커가 DB 드라이버를 찾지 못합니다.')
}
const badWarnings = [...traced.warnings].filter((w) => /server\/(boot|app|migrations|seed)/.test(w.message))
if (badWarnings.length) fail(badWarnings.map((w) => w.message).join('\n'))

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })
const tsc = join(root, 'node_modules/typescript/lib/tsc.js')
const compile = await new Promise((resolve) => {
  const child = spawn(process.execPath, [tsc, '-p', 'tsconfig.vercel-fn.json', '--pretty', 'false'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
  let err = ''
  child.stderr.on('data', (buf) => {
    err += buf.toString()
  })
  child.stdout.on('data', (buf) => {
    err += buf.toString()
  })
  child.on('close', (code) => resolve({ code, err }))
})
if (compile.code !== 0) fail(`서버리스 산출물 컴파일에 실패했습니다.\n${compile.err.slice(0, 2000)}`)

const emittedRoot = join(outDir, 'server')
mkdirSync(emittedRoot, { recursive: true })
writeFileSync(join(emittedRoot, 'pg-worker.mjs'), readFileSync(join(root, 'server/pg-worker.mjs')))

const specifier = /(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g
function walk(dir) {
  return globSync('**/*.js', { cwd: dir }).map((rel) => join(dir, rel))
}
for (const file of [...walk(join(outDir, 'server')), ...walk(join(outDir, 'shared')), join(outDir, 'api/[...path].js')]) {
  const src = readFileSync(file, 'utf8')
  for (const match of src.matchAll(specifier)) {
    const spec = match[1]
    if (/\.(js|mjs|cjs|json)$/.test(spec)) continue
    fail(`${relative(root, file)} 의 상대 import 에 확장자가 없습니다: ${spec}`)
  }
}

const probe = join(outDir, 'probe.mjs')
writeFileSync(
  probe,
  `const mod = await import(new URL('./api/[...path].js', import.meta.url).href)
const res = await mod.default(new Request('https://example.test/api/health'))
const text = await res.text()
const redacted = text.replace(/postgres(?:ql)?:\\/\\/\\S+/gi, 'postgres://***')
process.stdout.write(JSON.stringify({ status: res.status, body: redacted.slice(0, 500) }))
process.exit(0)
`,
)

const probeResult = await new Promise((resolve) => {
  const child = spawn(process.execPath, [probe], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH ?? '',
      HOME: process.env.HOME ?? '',
      NODE_ENV: 'production',
      VERCEL: '1',
      ADMIN_PASSWORD: 'check-only',
      SESSION_SECRET: 'check-only-secret',
      // 닫힌 로컬 포트. 실제 DATABASE_URL 은 쓰지 않습니다.
      DATABASE_URL: 'postgres://check:check@127.0.0.1:1/none?sslmode=disable',
      SEED_SAMPLE_DATA: 'true',
    },
  })
  let out = ''
  let err = ''
  child.stdout.on('data', (buf) => {
    out += buf.toString()
  })
  child.stderr.on('data', (buf) => {
    err += buf.toString()
  })
  const timer = setTimeout(() => {
    child.kill('SIGKILL')
    resolve({ code: 124, out, err: `${err}\n시간 초과` })
  }, 20_000)
  child.on('close', (code) => {
    clearTimeout(timer)
    resolve({ code, out, err })
  })
})

const combined = `${probeResult.out}\n${probeResult.err}`
if (/postgres(?:ql)?:\/\/\S+/i.test(combined) || combined.includes('check:check')) {
  fail('기동 확인 출력에 접속 문자열 또는 비밀번호가 포함되어 있습니다.')
}
if (probeResult.code !== 0) {
  const redacted = combined.replace(/postgres(?:ql)?:\/\/\S+/gi, 'postgres://***').slice(0, 1500)
  fail(`기동 프로세스가 실패했습니다 (code ${probeResult.code}).\n${redacted}`)
}
let parsed
try {
  parsed = JSON.parse(probeResult.out)
} catch {
  fail('기동 확인 응답을 읽지 못했습니다.')
}
if (parsed.body?.includes('Cannot find module') || /server\/boot/.test(parsed.body ?? '')) {
  fail(`함수가 server 모듈을 찾지 못했습니다. ${parsed.body}`)
}
if (parsed.status !== 503) fail(`닫힌 DB 포트에는 503 이 나와야 합니다. status=${parsed.status}`)
if (!/PostgreSQL|연결|ECONNREFUSED|워커/.test(parsed.body ?? '')) {
  fail('DB 연결을 시도한 흔적이 없습니다. 모듈만 없고 설정 필요로 끝난 것일 수 있습니다.')
}

rmSync(outDir, { recursive: true, force: true })
console.log('[check:vercel] vercel function ok — trace includes server and postgres; startup reached the database')
