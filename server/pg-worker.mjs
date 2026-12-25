/**
 * Postgres 연결을 전담하는 워커.
 * 서비스 코드는 SQLite 처럼 동기 호출을 쓰므로, 메인 스레드는 Atomics.wait 로 기다리고
 * 네트워크 I/O 는 이 워커의 이벤트 루프에서만 돕니다. (메인에서 await 를 막으면 응답을 받을 수 없습니다)
 *
 * DATABASE_URL 은 부모 프로세스 환경에서 상속합니다. 쿼리 메시지에는 접속 문자열을 넣지 않습니다.
 *
 * 연결이 끊겨도 멈추지 않게(서버리스 동결·Neon 일시 중지·NAT 유휴 정리):
 *  - 서버가 닫은 연결(onclose)과 마지막 사용 뒤 IDLE_RECONNECT_MS 넘게 쉰 연결은 쓰기 전에 버리고 새로 엽니다.
 *    닫힌 예약 연결에 쿼리를 보내면 드라이버가 오류 없이 멈추고, 동결 동안 끊긴 소켓도 응답 없이 멈춥니다.
 *  - 메시지 하나(연결 + 쿼리)는 queryTimeoutMs 안에 답합니다. 넘으면 그 연결을 버리고 ETIMEDOUT 을 돌려줍니다.
 *    결과를 모르는 문장은 다시 보내지 않습니다(쓰기 중복 방지).
 *  - 다시 보내기는 예전과 같이 '트랜잭션 밖 + 연결 오류' 일 때 한 번만 합니다.
 *  - 트랜잭션 중에는 연결을 바꾸지 않습니다. 트랜잭션 중 연결을 잃으면 ROLLBACK 이 올 때까지 다른 문장을 거절합니다
 *    (새 연결에서 나머지 문장이 따로 커밋되지 않게).
 */
import { parentPort, workerData } from 'node:worker_threads'
import postgres from 'postgres'

const url = workerData?.url
if (!url || typeof url !== 'string') throw new Error('DATABASE_URL 이 없습니다.')
if (!parentPort) throw new Error('DB 워커는 메인 스레드에서 직접 실행하지 않습니다.')

/** 이보다 오래 쉰 연결은 쓰기 전에 새로 엽니다. */
const IDLE_RECONNECT_MS = 30_000
/** 메시지 하나의 응답 시한. 메인 스레드의 대기 시간보다 짧아야 합니다(pg-db.ts 가 넘겨 줌). */
const QUERY_TIMEOUT_MS = Number(workerData?.queryTimeoutMs) > 0 ? Number(workerData.queryTimeoutMs) : 20_000

function sslOf(u) {
  if (/sslmode=disable/i.test(u)) return false
  if (/localhost|127\.0\.0\.1/i.test(u) && !/sslmode=require/i.test(u)) return false
  return 'require'
}

function connect(state) {
  return postgres(url, {
    max: 1,
    prepare: false,
    idle_timeout: 0,
    max_lifetime: 60 * 30,
    connect_timeout: 10,
    ssl: sslOf(url),
    connection: { application_name: '053meta' },
    onnotice: () => undefined,
    // 서버·네트워크가 연결을 닫으면 표시해 두고, 다음 문장 전에 새 연결로 바꿉니다.
    onclose: () => {
      state.closed = true
    },
    types: {
      int8: {
        to: 20,
        from: [20],
        serialize: (x) => String(x),
        parse: (x) => {
          const n = Number(x)
          return Number.isSafeInteger(n) ? n : x
        },
      },
    },
  })
}

/** 지금 쓰는 연결 { sql, reserved, lastUsed, closed } */
let conn = null
let inTx = false
/** 트랜잭션 중에 연결을 잃음 — ROLLBACK 전까지 다른 문장을 거절합니다. */
let txLost = false
/** 지금 처리 중인 메시지의 답장(한 번만 보냄)과 그 문장의 트랜잭션 종류 */
let current = null
let currentKind = null

function openConn() {
  const state = { sql: null, reserved: null, lastUsed: Date.now(), closed: false }
  state.sql = connect(state)
  return state
}

/** 지금 연결을 버립니다. 끊긴 소켓의 정리는 기다리지 않습니다. */
function discard() {
  const old = conn
  conn = null
  if (!old) return
  old.closed = true
  old.sql.end({ timeout: 0 }).catch(() => undefined)
}

/** 연결을 잃었을 때 트랜잭션 상태를 정리합니다. kind 는 그때 보내던 문장의 종류입니다. */
function loseConnection(kind) {
  discard()
  if (!inTx) return
  if (kind === 'rollback' || kind === 'end') {
    // 연결이 끊기면 서버가 트랜잭션을 끝냅니다. COMMIT 의 결과는 알 수 없으므로 오류로 알립니다.
    inTx = false
    txLost = false
  } else {
    txLost = true
  }
}

function txKind(text) {
  const t = String(text).trim().toLowerCase()
  if (/^(begin|start\s+transaction)\b/.test(t)) return 'begin'
  if (/^rollback\b(\s+(work|transaction))?\s+to\b/.test(t)) return null // ROLLBACK TO SAVEPOINT 는 트랜잭션 안
  if (/^(rollback|abort)\b/.test(t)) return 'rollback'
  if (/^(commit|end)\b/.test(t)) return 'end'
  return null
}

function trackTx(kind) {
  if (kind === 'begin') inTx = true
  else if (kind === 'rollback' || kind === 'end') inTx = false
}

const CONN_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'CONNECTION_CLOSED', 'CONNECTION_DESTROYED', 'CONNECTION_ENDED', '57P01', '57P02', '57P03'])

/**
 * 연결 오류인지. SQLSTATE(5자리)가 있는 서버 오류는 코드로만 판단합니다 —
 * 'social_connections' 처럼 메시지에 connection 이 들어간 제약 위반을 연결 오류로 오해하지 않게.
 */
function isConn(err) {
  const code = typeof err?.code === 'string' ? err.code : ''
  if (CONN_CODES.has(code) || /^08[0-9A-Z]{3}$/.test(code)) return true
  if (/^[0-9A-Z]{5}$/.test(code)) return false
  return /connection|terminated/i.test(err?.message ?? '')
}

function connLost(message) {
  const err = new Error(message)
  err.code = '08006'
  return err
}

function redact(s) {
  return String(s).replace(/postgres(?:ql)?:\/\/\S+/gi, 'postgres://***')
}

async function client() {
  if (conn && (conn.closed || Date.now() - conn.lastUsed > IDLE_RECONNECT_MS)) {
    if (!inTx) discard()
    else if (conn.closed) throw connLost('DB 연결이 끊겼습니다')
  }
  if (!conn) conn = openConn()
  const c = conn
  if (!c.reserved) c.reserved = await c.sql.reserve()
  return c
}

/** 한 번 보내 봅니다. 실패하면 { err, c } 로 어느 연결에서 실패했는지 함께 돌려줍니다. */
async function attempt(msg, kind) {
  let c = null
  try {
    c = await client()
    const result = await c.reserved.unsafe(msg.text, msg.values ?? [])
    if (conn === c) {
      c.lastUsed = Date.now()
      trackTx(kind)
    }
    return { result }
  } catch (err) {
    if (c && conn === c) c.lastUsed = Date.now()
    return { err, c }
  }
}

/** live(): 이 메시지에 아직 답하지 않았는지. 시간 초과로 이미 답한 메시지는 상태를 바꾸거나 다시 보내지 않습니다. */
async function runQuery(msg, live) {
  const kind = txKind(msg.text)
  if (txLost) {
    if (kind === 'rollback') {
      inTx = false
      txLost = false
      return { rows: [], count: 0 }
    }
    if (kind === 'begin') {
      // 메인은 트랜잭션 밖(depth 0)에서만 BEGIN 을 보냅니다. 끊긴 트랜잭션을 정리하지 못한 채 새 트랜잭션이
      // 시작되는 것이므로 상태를 풀고 진행합니다(그 인스턴스의 모든 DB 호출이 계속 거절되지 않게).
      inTx = false
      txLost = false
    } else {
      throw connLost('DB 연결이 끊겨 진행 중이던 작업을 취소했습니다. 다시 시도해 주세요.')
    }
  }
  let out = await attempt(msg, kind)
  if (out.err) {
    if (!live() || !isConn(out.err) || (out.c && conn !== out.c)) throw out.err
    const wasInTx = inTx
    loseConnection(kind)
    if (wasInTx) throw out.err
    out = await attempt(msg, kind)
    if (out.err) {
      if (live() && isConn(out.err) && (!out.c || conn === out.c)) loseConnection(kind)
      throw out.err
    }
  }
  const result = out.result
  const rows = Array.isArray(result) ? result.map((row) => ({ ...row })) : []
  return { rows, count: typeof result?.count === 'number' ? result.count : rows.length }
}

async function closeAll() {
  const c = conn
  conn = null
  inTx = false
  txLost = false
  if (!c) return
  if (!c.closed) {
    try {
      c.reserved?.release()
    } catch {
      /* 이미 닫힘 */
    }
  }
  await c.sql.end({ timeout: 2 }).catch(() => undefined)
}

// 드라이버 내부 오류(끊긴 소켓에 쓰기 등)로 워커가 죽으면 메인이 시한까지 기다립니다. 연결만 버리고 계속 돕니다.
process.on('uncaughtException', (err) => {
  // 처리 중이던 문장의 종류를 넘겨, ROLLBACK·COMMIT 도중 예외여도 트랜잭션 상태가 남지 않게 합니다.
  loseConnection(currentKind)
  current?.({ ok: false, message: redact(err?.message ?? err), code: '08006' })
})
process.on('unhandledRejection', () => undefined)

parentPort.on('message', (msg) => {
  const flag = new Int32Array(msg.sab)
  let done = false
  let timer = null
  const reply = (payload) => {
    if (done) return
    done = true
    if (timer) clearTimeout(timer)
    if (current === reply) {
      current = null
      currentKind = null
    }
    try {
      msg.port.postMessage(payload)
    } finally {
      Atomics.add(flag, 0, 1)
      Atomics.notify(flag, 0)
    }
  }
  current = reply
  currentKind = msg.op === 'close' ? null : txKind(msg.text)
  if (msg.op !== 'close') {
    timer = setTimeout(() => {
      // 결과를 모르는 문장은 다시 보내지 않고, 연결만 버려 다음 문장이 새 연결을 쓰게 합니다.
      loseConnection(txKind(msg.text))
      reply({ ok: false, message: `DB 응답 시간이 초과되었습니다 (${Math.round(QUERY_TIMEOUT_MS / 1000)}초)`, code: 'ETIMEDOUT' })
    }, QUERY_TIMEOUT_MS)
  }
  const work = msg.op === 'close' ? closeAll().then(() => ({ rows: [], count: 0 })) : runQuery(msg, () => !done)
  work.then(
    (data) => reply({ ok: true, rows: data.rows, count: data.count }),
    (err) => reply({ ok: false, message: redact(err?.message ?? err), code: typeof err?.code === 'string' ? err.code : null }),
  )
})
