#!/usr/bin/env node
/**
 * 실사용 전환 점검기 — 운영 주소를 바깥에서 읽어 보고 PASS/FAIL/INFO 표를 냅니다. FAIL 이 하나라도 있으면 종료 코드 1.
 *
 *   사용: node scripts/handover/verify-live.mjs <기준 URL> [--redirect-from simfle.kr,www.simfle.kr,www.simfle.ai] [--no-login]
 *   예)  node scripts/handover/verify-live.mjs https://simfle.ai --redirect-from simfle.kr,www.simfle.kr,www.simfle.ai
 *
 * 데이터를 바꾸는 요청은 보내지 않습니다. 예외: 데모 광고주·인플루언서 계정 로그인 시도 각 1회(막혀 있어야 정상).
 * 로그인이 열려 있으면 받은 세션을 바로 로그아웃하고 FAIL 로 적습니다. 로그인 시도는 활동 기록·실패 횟수에 남습니다.
 * 같은 주소의 로그인은 1분에 10번까지라 이 점검은 계정마다 1번만 시도합니다. --no-login 이면 건너뜁니다.
 *
 * 검사
 *   a. GET /api/meta — 200, setup_needed·demo_logins 빈 배열, demo_auth false, mail_mode·automation_mode 표시
 *   b. 첫 화면 보안 머리글 — Content-Security-Policy, X-Frame-Options, X-Content-Type-Options: nosniff, Referrer-Policy
 *   c. /, /campaigns, /privacy, /apply 200 + GET /api/public/privacy 의 빈 칸('확정 시 교체 예정') 개수
 *   d. --redirect-from 도메인이 기준 도메인으로 301/308 되는지
 *   e. HTTPS 인증서 만료일
 *   f. 데모 계정(demo.client@example.com, demo.influencer@example.com) 로그인이 막혔는지
 *   g. /api/cron/fulfillment 를 인증 없이 부르면 거부되는지
 *   h. index.html 의 robots noindex (정보)
 */
import tls from 'node:tls'

const DEMO_PASSWORD = 'demo-pass' // server/services/accounts.ts DEMO_ACCOUNT_PASSWORD
const DEMO_ACCOUNTS = [
  { role: '광고주', email: 'demo.client@example.com', login: '/api/client/login', logout: '/api/client/logout' },
  { role: '인플루언서', email: 'demo.influencer@example.com', login: '/api/influencer/login', logout: '/api/influencer/logout' },
]
const PAGES = ['/', '/campaigns', '/privacy', '/apply']
const PRIVACY_FIELDS = ['officer_name', 'officer_email', 'officer_phone', 'effective_date', 'analyze_retention', 'entrust', 'overseas'] // shared/site-settings.ts
const TIMEOUT_MS = 15_000
const CERT_FAIL_DAYS = 7

function usage(msg) {
  if (msg) console.error(`중단: ${msg}`)
  console.error('사용: node scripts/handover/verify-live.mjs <기준 URL> [--redirect-from a.kr,www.a.kr] [--no-login]')
  process.exit(2)
}

const args = process.argv.slice(2)
let baseArg = null
let redirectFrom = []
let doLogin = true
for (let i = 0; i < args.length; i++) {
  const a = args[i]
  if (a === '--redirect-from') redirectFrom = (args[++i] ?? usage('--redirect-from 값이 없습니다.')).split(',').map((s) => s.trim()).filter(Boolean)
  else if (a === '--no-login') doLogin = false
  else if (a === '-h' || a === '--help') usage()
  else if (a.startsWith('-')) usage(`모르는 옵션 ${a}`)
  else if (baseArg === null) baseArg = a
  else usage('기준 URL 은 하나만 줍니다.')
}
if (!baseArg) usage('기준 URL 이 없습니다.')
let base
try {
  base = new URL(baseArg)
} catch {
  usage(`'${baseArg}' 가 주소 형식이 아닙니다.`)
}
const origin = base.origin

const results = []
const add = (status, item, detail) => results.push({ status, item, detail })

async function req(path, init = {}) {
  const url = path.startsWith('http') ? path : `${origin}${path}`
  return fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'user-agent': 'simfle-verify-live/1', ...(init.headers ?? {}) }, ...init })
}
async function readJson(res) {
  const text = await res.text()
  try {
    return { json: JSON.parse(text), text }
  } catch {
    return { json: null, text }
  }
}
const errText = (e) => (e?.cause?.code ? `${e.cause.code}` : e?.name === 'TimeoutError' ? `시간 초과 ${TIMEOUT_MS / 1000}초` : String(e?.message ?? e))

// a. /api/meta
try {
  const res = await req('/api/meta')
  const { json } = await readJson(res)
  if (res.status !== 200 || !json) {
    add('FAIL', 'a. /api/meta', `상태 ${res.status}${json ? '' : ', JSON 아님'}`)
  } else {
    add('PASS', 'a. /api/meta', `200, app=${json.app ?? '?'} version=${json.version ?? '?'}`)
    const setup = Array.isArray(json.setup_needed) ? json.setup_needed : null
    if (!setup) add('FAIL', 'a. setup_needed', '배열이 아님')
    else add(setup.length === 0 ? 'PASS' : 'FAIL', 'a. setup_needed', setup.length === 0 ? '빈 배열' : `설정 필요 ${setup.length}건: ${setup.map((s) => (typeof s === 'string' ? s : s?.id ?? JSON.stringify(s))).join(', ')}`)
    const demos = Array.isArray(json.demo_logins) ? json.demo_logins : null
    if (!demos) add('FAIL', 'a. demo_logins', '배열이 아님')
    else add(demos.length === 0 ? 'PASS' : 'FAIL', 'a. demo_logins', demos.length === 0 ? '빈 배열(로그인 화면에 데모 계정 안내 없음)' : `안내 ${demos.length}건: ${demos.map((d) => d.email).join(', ')}`)
    add(json.demo_auth === false ? 'PASS' : 'FAIL', 'a. demo_auth', `demo_auth=${json.demo_auth}`)
    add('INFO', 'a. mail_mode', `mail_mode=${json.mail_mode} (demo 면 메일은 기록만, 실제 발송 없음)`)
    if (json.automation_mode !== undefined) add('INFO', 'a. automation_mode', `automation_mode=${json.automation_mode}`)
  }
} catch (e) {
  add('FAIL', 'a. /api/meta', errText(e))
}

// b·c·h. 정적 화면
let indexHtml = null
for (const path of PAGES) {
  try {
    const res = await req(path)
    const body = await res.text()
    if (path === '/') {
      indexHtml = body
      const h = res.headers
      const csp = h.get('content-security-policy')
      add(csp ? 'PASS' : 'FAIL', 'b. Content-Security-Policy', csp ? (/frame-ancestors 'none'/.test(csp) ? "있음(frame-ancestors 'none')" : '있음') : '없음')
      const xfo = h.get('x-frame-options')
      add(xfo ? 'PASS' : 'FAIL', 'b. X-Frame-Options', xfo ?? '없음')
      const xcto = h.get('x-content-type-options')
      add(xcto?.toLowerCase() === 'nosniff' ? 'PASS' : 'FAIL', 'b. X-Content-Type-Options', xcto ?? '없음')
      const rp = h.get('referrer-policy')
      add(rp ? 'PASS' : 'FAIL', 'b. Referrer-Policy', rp ?? '없음')
    }
    add(res.status === 200 ? 'PASS' : 'FAIL', `c. ${path}`, res.status === 200 ? '200' : `상태 ${res.status}${res.headers.get('location') ? ` → ${res.headers.get('location')}` : ''}`)
  } catch (e) {
    add('FAIL', `c. ${path}`, errText(e))
  }
}
try {
  const res = await req('/api/public/privacy')
  const { json } = await readJson(res)
  if (res.status === 200 && json && typeof json === 'object') {
    const empty = PRIVACY_FIELDS.filter((k) => json[k] === null || json[k] === undefined || (typeof json[k] === 'string' && !json[k].trim()))
    add(empty.length === 0 ? 'PASS' : 'FAIL', 'c. 개인정보처리방침 값', empty.length === 0 ? '빈 칸 없음' : `'확정 시 교체 예정' ${empty.length}칸: ${empty.join(', ')}`)
  } else if (res.status === 404) {
    add('INFO', 'c. 개인정보처리방침 값', '해당 API 없음(/api/public/privacy 404 — 화면 설정 기능 이전 배포본). /privacy 화면을 직접 확인')
  } else {
    add('FAIL', 'c. 개인정보처리방침 값', `상태 ${res.status}`)
  }
} catch (e) {
  add('FAIL', 'c. 개인정보처리방침 값', errText(e))
}
if (indexHtml !== null) {
  const robots = indexHtml.match(/<meta\s+name=["']robots["']\s+content=["']([^"']+)["']/i)
  add('INFO', 'h. robots', robots ? `<meta name="robots" content="${robots[1]}">${/noindex/i.test(robots[1]) ? ' — 검색 노출 안 됨' : ''}` : 'robots 메타 없음 — 검색 노출 허용')
}

// d. 리다이렉트 도메인
if (redirectFrom.length === 0) add('INFO', 'd. 리다이렉트', '--redirect-from 을 주지 않아 건너뜀')
for (const host of redirectFrom) {
  try {
    const res = await req(`https://${host}/`)
    const loc = res.headers.get('location') ?? ''
    let target = null
    try {
      target = new URL(loc, `https://${host}/`)
    } catch {
      target = null
    }
    const ok = (res.status === 301 || res.status === 308) && target?.origin === origin
    add(ok ? 'PASS' : 'FAIL', `d. ${host}`, `상태 ${res.status}${loc ? ` → ${loc}` : ''}`)
  } catch (e) {
    add('FAIL', `d. ${host}`, errText(e))
  }
}

// e. 인증서
if (base.protocol === 'https:') {
  try {
    const cert = await new Promise((resolveCert, reject) => {
      const sock = tls.connect({ host: base.hostname, port: Number(base.port || 443), servername: base.hostname, timeout: TIMEOUT_MS }, () => {
        const c = sock.getPeerCertificate()
        const authorized = sock.authorized
        const authErr = sock.authorizationError
        sock.end()
        resolveCert({ c, authorized, authErr })
      })
      sock.on('timeout', () => {
        sock.destroy()
        reject(new Error(`시간 초과 ${TIMEOUT_MS / 1000}초`))
      })
      sock.on('error', reject)
    })
    const until = new Date(cert.c.valid_to)
    const days = Math.floor((until.getTime() - Date.now()) / 86_400_000)
    const ok = cert.authorized && days > CERT_FAIL_DAYS
    add(ok ? 'PASS' : 'FAIL', 'e. HTTPS 인증서', `${cert.authorized ? '유효' : `검증 실패(${cert.authErr})`}, 만료 ${until.toISOString().slice(0, 10)} (${days}일 남음), 발급 ${cert.c.issuer?.O ?? cert.c.issuer?.CN ?? '?'}`)
  } catch (e) {
    add('FAIL', 'e. HTTPS 인증서', errText(e))
  }
} else {
  add('FAIL', 'e. HTTPS 인증서', '기준 URL 이 https 가 아님')
}

// f. 데모 계정 로그인
if (!doLogin) add('INFO', 'f. 데모 계정 로그인', '--no-login 으로 건너뜀')
for (const acct of doLogin ? DEMO_ACCOUNTS : []) {
  const item = `f. 데모 ${acct.role} 로그인`
  try {
    const res = await req(acct.login, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: acct.email, password: DEMO_PASSWORD }) })
    const { json } = await readJson(res)
    if (res.status === 401 || res.status === 403) {
      add('PASS', item, `${acct.email} 막힘(${res.status}${json?.code ? ` ${json.code}` : ''})`)
    } else if (res.status === 200) {
      const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
      const cookie = cookies.map((c) => c.split(';')[0]).join('; ')
      let out = '로그아웃 쿠키 없음'
      if (cookie) {
        try {
          const lo = await req(acct.logout, { method: 'POST', headers: { cookie } })
          out = `로그아웃 ${lo.status}`
        } catch (e) {
          out = `로그아웃 실패 ${errText(e)}`
        }
      }
      add('FAIL', item, `${acct.email} 이 공개 데모 비밀번호로 로그인됨(${out}). 운영자 화면에서 계정을 막아야 함`)
    } else if (res.status === 429) {
      add('FAIL', item, `판정 불가 — 요청 제한(429${json?.code ? ` ${json.code}` : ''}). 몇 분 뒤 다시 실행`)
    } else {
      add('FAIL', item, `예상 밖 상태 ${res.status}${json?.code ? ` ${json.code}` : ''}`)
    }
  } catch (e) {
    add('FAIL', item, errText(e))
  }
}

// g. 크론 무인증 호출
try {
  const res = await req('/api/cron/fulfillment')
  const { json } = await readJson(res)
  const code = json?.code ? ` ${json.code}` : ''
  if (res.status === 401 || res.status === 403) add('PASS', 'g. 크론 무인증 호출', `거부(${res.status}${code}) — CRON_SECRET 설정됨`)
  else if (res.status === 503) {
    add('PASS', 'g. 크론 무인증 호출', `거부(503${code})`)
    add('INFO', 'g. CRON_SECRET', 'CRON_SECRET 미설정 — 매일 크론(배송 자동 조회·게시물 지표)도 503 으로 실패')
  }
  else if (res.status === 200) add('FAIL', 'g. 크론 무인증 호출', '200 — 인증 없이 실행됨')
  else add('INFO', 'g. 크론 무인증 호출', `상태 ${res.status}${code}`)
} catch (e) {
  add('FAIL', 'g. 크론 무인증 호출', errText(e))
}

// 출력
const width = (s) => [...s].reduce((n, ch) => n + (/[ᄀ-ᇿ　-鿿가-힣＀-￯]/.test(ch) ? 2 : 1), 0)
const pad = (s, n) => s + ' '.repeat(Math.max(0, n - width(s)))
const itemW = Math.max(...results.map((r) => width(r.item)), 4)
console.log(`simfle 실사용 전환 점검 — ${origin} (${new Date().toISOString()})`)
console.log(`${pad('결과', 6)}${pad('항목', itemW + 2)}내용`)
console.log('-'.repeat(6 + itemW + 2 + 40))
for (const r of results) console.log(`${pad(r.status, 6)}${pad(r.item, itemW + 2)}${r.detail}`)
const count = (s) => results.filter((r) => r.status === s).length
console.log('-'.repeat(6 + itemW + 2 + 40))
console.log(`PASS ${count('PASS')} · FAIL ${count('FAIL')} · INFO ${count('INFO')}`)
process.exit(count('FAIL') > 0 ? 1 : 0)
