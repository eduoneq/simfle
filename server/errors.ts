/**
 * 운영자 화면에 보여 줄 오류 사유 — Node(파일·네트워크)·SQLite 의 영어 원문 대신 한국어로 바꿉니다.
 * 원문에는 서버의 절대 경로 같은 내부 정보가 들어 있을 수 있어, 원문은 서버 로그(console.error)에만 남깁니다.
 */

const ERRNO_REASON: Record<string, string> = {
  EACCES: '권한이 없어 파일·폴더에 접근할 수 없어요',
  EPERM: '권한이 없어 파일·폴더에 접근할 수 없어요',
  ENOSPC: '디스크 공간이 부족해요',
  EDQUOT: '디스크 사용 한도를 넘었어요',
  EEXIST: '같은 이름의 파일이 이미 있어요',
  ENOTDIR: '경로 중간에 폴더가 아닌 파일이 있어요',
  EISDIR: '파일 자리에 같은 이름의 폴더가 있어요',
  ENOENT: '파일이나 폴더를 찾을 수 없어요',
  EROFS: '읽기 전용 위치라 쓸 수 없어요',
  EMFILE: '열린 파일이 너무 많아요',
  ENFILE: '열린 파일이 너무 많아요',
  EBUSY: '파일이 다른 프로그램에서 사용 중이에요',
  EIO: '디스크 읽기·쓰기 오류가 났어요',
  ENAMETOOLONG: '파일 경로가 너무 길어요',
  ECONNRESET: '연결이 중간에 끊겼어요',
  ECONNREFUSED: '상대 서버가 연결을 거부했어요',
  ETIMEDOUT: '응답 시간이 초과됐어요',
  ENOTFOUND: '서버 주소를 찾을 수 없어요',
  EAI_AGAIN: '서버 주소를 찾을 수 없어요(일시적인 DNS 오류)',
  EPIPE: '연결이 중간에 끊겼어요',
}

/** SQLite 오류 문장 → 한국어. 제약 종류(NOT NULL·CHECK·UNIQUE·FOREIGN KEY)와 열 이름은 원인을 찾을 수 있게 남깁니다. */
const SQLITE_REASONS: Array<[RegExp, (m: RegExpExecArray) => string]> = [
  [/duplicate key value violates unique constraint "([^"]+)"/i, (m) => `같은 값이 이미 있어요 (중복 — UNIQUE: ${clip(m[1])})`],
  [/null value in column "([^"]+)"/i, (m) => `꼭 있어야 하는 값이 비어 있어요 (NOT NULL: ${clip(m[1])})`],
  [/violates check constraint "([^"]+)"/i, (m) => `허용되지 않는 값이에요 (CHECK: ${clip(m[1])})`],
  [/violates foreign key constraint/i, () => '연결된 행이 없어요 (FOREIGN KEY)'],
  [/UNIQUE constraint failed: ([^\n]+)/i, (m) => `같은 값이 이미 있어요 (중복 — UNIQUE: ${clip(m[1])})`],
  [/NOT NULL constraint failed: ([^\n]+)/i, (m) => `꼭 있어야 하는 값이 비어 있어요 (NOT NULL: ${clip(m[1])})`],
  [/CHECK constraint failed: ?([^\n]*)/i, (m) => `허용되지 않는 값이에요 (CHECK${m[1] ? `: ${clip(m[1])}` : ''})`],
  [/FOREIGN KEY constraint failed/i, () => '연결된 행이 없어요 (FOREIGN KEY)'],
  [/datatype mismatch|SQLITE_MISMATCH/i, () => '값의 형식이 열과 맞지 않아요 (datatype mismatch)'],
  [/database is locked|SQLITE_BUSY/i, () => 'DB가 다른 작업으로 잠겨 있어요. 잠시 후 다시 시도해 주세요'],
  [/database or disk is full|SQLITE_FULL/i, () => '디스크 공간이 부족해요'],
  [/disk I\/O error|SQLITE_IOERR/i, () => '디스크 읽기·쓰기 오류가 났어요'],
  [/file is not a database|malformed|SQLITE_NOTADB|SQLITE_CORRUPT/i, () => 'DB 파일이 손상되었거나 SQLite 파일이 아니에요'],
  [/attempt to write a readonly database|SQLITE_READONLY/i, () => '읽기 전용 DB 라 쓸 수 없어요'],
  [/unable to open database file|SQLITE_CANTOPEN/i, () => 'DB 파일을 열 수 없어요(경로·권한 확인)'],
  [/no such table|no such column|has no column/i, () => 'DB 구조(테이블·열)가 맞지 않아요'],
  [/too many SQL variables|string or blob too big|SQLITE_TOOBIG/i, () => '값이 너무 커요'],
]

const MESSAGE_REASONS: Array<[RegExp, string]> = [
  [/socket hang up|ECONNRESET/i, '연결이 중간에 끊겼어요'],
  [/timed? ?out|ETIMEDOUT/i, '응답 시간이 초과됐어요'],
  [/ECONNREFUSED/i, '상대 서버가 연결을 거부했어요'],
  [/ENOTFOUND|getaddrinfo/i, '서버 주소를 찾을 수 없어요'],
  [/out of memory|heap/i, '서버 메모리가 부족해요'],
]

function clip(s: string, max = 80): string {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max)}…` : one
}

function rawMessage(err: unknown): string {
  if (err instanceof Error) return err.message ?? ''
  if (typeof err === 'string') return err
  return ''
}

/** errno 코드 (예: 'EACCES') — Node 파일·네트워크 오류에만 있습니다. */
export function errnoCode(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^E[A-Z_]+$/.test(code) ? code : null
}

/**
 * 오류 사유 한 구절(마침표 없음). 예: '디스크 공간이 부족합니다 (ENOSPC)', '같은 값이 이미 있습니다 (중복 — UNIQUE: influencers.handle)'
 * 알 수 없는 오류는 원문 대신 '예기치 않은 오류' 라고만 씁니다(원문은 logRawError 로 서버 로그에).
 */
export function errorReason(err: unknown): string {
  const code = errnoCode(err)
  if (code && ERRNO_REASON[code]) return `${ERRNO_REASON[code]} (${code})`
  const message = rawMessage(err)
  for (const [re, text] of SQLITE_REASONS) {
    const m = re.exec(message)
    if (m) return text(m)
  }
  for (const [re, text] of MESSAGE_REASONS) if (re.test(message)) return text
  if (code) return `예기치 않은 오류 (${code})`
  return '예기치 않은 오류'
}

/** 이미 한국어로 쓴 오류(AppError·우리 코드가 던진 문장)는 그대로, 그 밖(영어 원문)은 errorReason 으로 바꿉니다. */
export function koreanErrorText(err: unknown): string {
  const message = rawMessage(err)
  if (message && /[가-힣]/.test(message)) return message
  return errorReason(err)
}

/** 원문 오류를 서버 로그에만 남깁니다(화면·API 응답에는 errorReason 을 씁니다). */
export function logRawError(where: string, err: unknown): void {
  const detail = err instanceof Error ? (err.stack ?? `${err.name}: ${err.message}`) : String(err)
  console.error(`[053meta] ${where}: ${detail}`)
}
