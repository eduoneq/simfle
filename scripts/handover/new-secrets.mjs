#!/usr/bin/env node
/**
 * 새 운영 환경(소유 이전 뒤의 Vercel 프로젝트)에 넣을 환경 변수 파일을 만듭니다.
 *
 *   사용: node scripts/handover/new-secrets.mjs <출력 파일> [--base-url https://simfle.ai] [--owner-enters-keys]
 *   예)  node scripts/handover/new-secrets.mjs ~/handover/secrets/simfle-production.env --owner-enters-keys
 *
 * - 비밀값(ADMIN_PASSWORD, SESSION_SECRET, CRON_SECRET, ANALYZE_IP_SALT)을 새로 만들어 파일에만 씁니다.
 *   화면에는 값을 찍지 않고 변수 이름만 보여 줍니다.
 * - 파일은 권한 600 으로 만들고, 이미 있으면 덮어쓰지 않습니다. 저장소 안 경로는 거부합니다.
 * - 형식은 KEY=값 줄과 # 주석(dotenv 형식)입니다. Vercel → Project → Settings → Environment Variables 에서
 *   이 파일 내용을 붙여넣거나 파일을 가져올 때 쓰는 형식입니다.
 * - DATABASE_URL 은 비워 둡니다. Neon 에서 만든 direct 연결 문자열을 채운 뒤 넣습니다.
 * - --owner-enters-keys: DATABASE_URL·ADMIN_PASSWORD 줄을 아예 빼고 만듭니다. 소유자가 두 값을 Vercel 화면에서
 *   직접 넣는 경우에 씁니다. 이 파일을 Import .env 로 넣어도 소유자가 넣은 두 값을 덮어쓰지 않습니다.
 * - 파일은 클라우드 동기화 폴더(데스크톱·문서 등) 밖에 만들고, Vercel 에 넣은 직후 지웁니다.
 * 변수의 뜻과 필수·선택 구분은 docs/DEPLOY.md 2장과 같습니다.
 */
import { randomBytes, randomInt } from 'node:crypto'
import { chmodSync, existsSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

function usage(msg) {
  if (msg) console.error(`중단: ${msg}`)
  console.error('사용: node scripts/handover/new-secrets.mjs <출력 파일(저장소 밖)> [--base-url https://simfle.ai] [--owner-enters-keys]')
  process.exit(2)
}

const args = process.argv.slice(2)
let out = null
let baseUrl = 'https://simfle.ai'
let ownerEntersKeys = false
for (let i = 0; i < args.length; i++) {
  const a = args[i]
  if (a === '--base-url') baseUrl = args[++i] ?? usage('--base-url 값이 없습니다.')
  else if (a === '--owner-enters-keys') ownerEntersKeys = true
  else if (a === '-h' || a === '--help') usage()
  else if (a.startsWith('-')) usage(`모르는 옵션 ${a}`)
  else if (out === null) out = a
  else usage('출력 파일은 하나만 줍니다.')
}
if (!out) usage('출력 파일 경로가 없습니다.')

let base
try {
  base = new URL(baseUrl)
} catch {
  usage(`--base-url '${baseUrl}' 이 주소 형식이 아닙니다.`)
}
if (base.protocol !== 'https:' || base.pathname !== '/' || base.search || base.hash) usage('--base-url 은 https://도메인 형태(경로·끝의 / 없음)로 줍니다.')
const publicBaseUrl = `${base.protocol}//${base.host}`

// 저장소 안 경로 거부(심볼릭 링크를 따라간 실제 위치 기준)
const target = resolve(out)
const parent = dirname(target)
if (!existsSync(parent) || !statSync(parent).isDirectory()) usage(`폴더 ${parent} 가 없습니다.`)
const realParent = realpathSync(parent)
const realRepo = realpathSync(REPO_ROOT)
const rel = relative(realRepo, realParent)
if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) usage(`저장소 안에는 만들지 않습니다: ${target}`)
if (existsSync(target)) usage(`이미 있는 파일입니다(덮어쓰지 않음): ${target}`)

// 사람이 옮겨 적을 수 있는 운영자 비밀번호: 헷갈리는 글자(0 O o 1 l I i) 없이 5자 4묶음(약 110비트)
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
function readablePassword() {
  const groups = []
  for (let g = 0; g < 4; g++) {
    let s = ''
    for (let i = 0; i < 5; i++) s += ALPHABET[randomInt(ALPHABET.length)]
    groups.push(s)
  }
  return groups.join('-')
}
const hex32 = () => randomBytes(32).toString('hex')

const secrets = {
  ...(ownerEntersKeys ? {} : { ADMIN_PASSWORD: readablePassword() }),
  SESSION_SECRET: hex32(),
  CRON_SECRET: hex32(),
  ANALYZE_IP_SALT: hex32(),
}

const ownerKeysBlock = ownerEntersKeys
  ? `# DATABASE_URL·ADMIN_PASSWORD 는 소유자가 Vercel 화면에서 직접 넣습니다(--owner-enters-keys). 이 파일에는 없습니다.`
  : `# Neon → Connect → 연결 문자열. 호스트에 -pooler 가 없는 direct 연결을 씁니다(이 앱은 한 연결에서 트랜잭션을 유지).
# 형태: postgresql://USER:PASSWORD@HOST/DB?sslmode=require  — 값을 채운 뒤 넣습니다(빈 값은 넣지 않음).
DATABASE_URL=
# 운영자 콘솔 공용 비밀번호(이메일 칸을 비우고 이 비밀번호로 로그인). 바꾸면 모든 로그인 세션이 무효가 됩니다.
ADMIN_PASSWORD=${secrets.ADMIN_PASSWORD}`

const created = new Date().toISOString()
const body = `# simfle 운영 환경 변수 — 만든 시각 ${created}
# 이 파일에는 비밀값이 들어 있습니다. git·메신저·메일에 올리지 말고, Vercel 에 넣은 직후 지웁니다(비밀값은 Sensitive 로 넣음).
# 넣는 곳: Vercel → Project → Settings → Environment Variables (환경: Production)
# Preview 에는 이 값을 그대로 쓰지 않습니다. 특히 DATABASE_URL 은 Production 과 다른 DB(또는 Neon branch)를 씁니다.

# ── 1. 필수 ───────────────────────────────────────────
${ownerKeysBlock}
# 세션 서명·채널 토큰 암호화 키. 운영 중에 바꾸면 모든 로그인이 풀리고, 저장된 Instagram·Threads 연결과 화면에서 저장한 SMTP 비밀번호를 다시 넣어야 합니다.
SESSION_SECRET=${secrets.SESSION_SECRET}
# 메일 속 링크와 같은 출처 판정에 쓰는 실도메인(끝에 / 없음)
PUBLIC_BASE_URL=${publicBaseUrl}

# ── 2. 첫 배포 전에 반드시 ─────────────────────────────
# 빈 DB 에 샘플(가상 광고주·인플루언서·데모 계정)을 넣지 않습니다. 첫 배포 뒤에 바꿔도 이미 기록된 DB 에는 영향이 없습니다.
SEED_SAMPLE_DATA=false

# ── 3. 선택(값을 새로 만들어 둠) ───────────────────────
# Vercel Cron 이 /api/cron/fulfillment 를 부를 때 쓰는 Bearer 값(배송 자동 조회·게시물 지표 갱신). 없으면 크론은 503.
CRON_SECRET=${secrets.CRON_SECRET}
# 첫 페이지 무료 분석(POST /api/analyze)이 요청 IP 를 해시할 때 쓰는 소금. 없으면 분석이 꺼집니다(연동 필요).
ANALYZE_IP_SALT=${secrets.ANALYZE_IP_SALT}

# ── 4. 고정값 ─────────────────────────────────────────
# 메일은 처음에는 데모(기록만, 실제 발송 없음). 실제 발송은 운영자 화면 설정 › 연동 상태 › 메일 발송에서 값을 넣고 테스트한 뒤 켭니다.
MAIL_MODE=demo
MAIL_FROM_NAME=simfle

# ── 넣지 않는 변수 ───────────────────────────────────
# DEMO_LOGIN_HINT  : 운영에는 넣지 않음(Vercel 기본 꺼짐). 켜면 로그인 화면에 데모 계정·비밀번호가 보입니다.
# ALLOW_DEMO_AUTH  : 운영에는 넣지 않음. true 면 비밀번호 없이 콘솔이 열립니다.
# TRUST_PROXY      : 넣지 않음. Vercel(VERCEL=1)에서는 비워 두면 true 입니다.
# NODE_ENV, PORT, HOST, DATABASE_PATH, DATA_DIR, BACKUP_DIR : Vercel 이 정하거나 Vercel 에서는 쓰지 않습니다.
# 메일 SMTP_* · MAIL_FROM, 외부 연동 키(SWEETTRACKER_API_KEY, INSTAGRAM_*, THREADS_*, YOUTUBE_API_KEY, NAVER_*)는
# 계정·키가 준비된 뒤에 docs/DEPLOY.md 2장을 보고 넣습니다.
`

writeFileSync(target, body, { mode: 0o600, flag: 'wx' })
chmodSync(target, 0o600)
const mode = (statSync(target).mode & 0o777).toString(8)

console.log(`만들었습니다: ${target} (권한 ${mode})`)
console.log(`새로 만든 비밀값: ${Object.keys(secrets).join(', ')} — 값은 파일에만 있습니다.`)
console.log(ownerEntersKeys ? '빠진 값: DATABASE_URL, ADMIN_PASSWORD — 소유자가 Vercel 화면에서 직접 넣습니다.' : '채울 값: DATABASE_URL (Neon direct 연결 문자열)')
console.log(`고정값: PUBLIC_BASE_URL=${publicBaseUrl}, SEED_SAMPLE_DATA=false, MAIL_MODE=demo, MAIL_FROM_NAME=simfle`)
