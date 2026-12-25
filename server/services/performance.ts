/**
 * 053-F06 CSV 수동 성과 조회 — 파일 읽기·검증·저장·요약
 *
 * 흐름: 파일 바이트 → 형식 확인(엑셀·빈 파일·바이너리는 거절) → 인코딩 판별(UTF-8 / UTF-8 BOM / UTF-16 / CP949)
 *       → 구분자 자동 판별(쉼표·탭·세미콜론) → 머리글을 표준 열로 맞춤(shared/performance.ts 사전)
 *       → 값 검증(숫자·날짜) → 오류가 하나라도 있으면 422 CSV_FORMAT_ERROR (아무것도 저장하지 않음)
 *       → 경고(인식하지 못한 열 등)는 업로드와 함께 저장해 화면에 보여 줍니다.
 * Meta API 자동 연동은 하지 않습니다. 운영자가 광고 관리자·시딩 시트에서 내보낸 CSV 만 읽습니다.
 */
import Papa from 'papaparse'
import {
  PERF_COLUMN,
  PERF_COLUMNS,
  PERF_DELIMITER_LABEL,
  PERF_EXPECTED_COLUMNS,
  PERF_LIST_LIMIT,
  PERF_MAX_CELL_VALUE,
  PERF_MAX_ERRORS,
  PERF_MAX_FILE_BYTES,
  PERF_MAX_ROWS,
  PERF_METRIC_KEYS,
  PERF_TEMPLATE_HEADERS,
  cleanHeader,
  computeMetrics,
  formatUploadSize,
  matchHeader,
  summarizeRows,
  type CsvFormatErrorDetails,
  type CsvFormatIssue,
  type PerfColumnKey,
  type PerfDateRange,
  type PerfRow,
  type PerfRowData,
  type PerfTotals,
  type PerformanceUploadDetail,
  type PerformanceUploadList,
  type PerformanceUploadListItem,
  type PerformanceUploadResult,
} from '../../shared/performance.js'
import { josa } from '../../shared/text.js'
import type { PerformanceUpload } from '../../shared/types.js'
import type { Actor, AppContext } from '../context.js'
import { parseJson } from '../db.js'
import { AppError, conflict } from '../http.js'
import { logActivity } from './activity.js'
import { addDays, seoulDateString } from './time.js'

/* ── 오류 ──────────────────────────────────────────────── */

export const EXCEL_MESSAGE = "엑셀 파일은 올릴 수 없어요. 엑셀에서 'CSV UTF-8(쉼표로 분리)'로 저장해 올려 주세요."

const TEMPLATE_TIP = "'템플릿 받기'로 받은 파일의 머리글을 그대로 쓰면 가장 확실해요."
const BASE_GUIDANCE = [
  '첫 줄은 머리글(열 이름), 둘째 줄부터 한 줄에 성과 1건씩 적어 주세요.',
  "필수 열은 '캠페인 이름'이고, 노출·클릭·지출 금액 같은 성과 숫자 열이 1개 이상 있어야 해요.",
  "엑셀에서는 [파일] → [다른 이름으로 저장] → 'CSV UTF-8(쉼표로 분리)'로 저장해 올려 주세요.",
  TEMPLATE_TIP,
]
/** 엑셀·바이너리 파일용 — 머리글·값 안내(BASE)는 붙이지 않습니다(파일을 읽기 전 단계라 관계없음). */
const EXCEL_GUIDANCE = [
  "엑셀에서 파일을 연 뒤 [파일] → [다른 이름으로 저장] → 파일 형식 'CSV UTF-8(쉼표로 분리)(*.csv)'를 고르세요.",
  "Meta 광고 관리자에서는 [보고서] → [내보내기]에서 'CSV' 형식으로 내려받으면 바로 올릴 수 있어요.",
  TEMPLATE_TIP,
]
const NUMBER_GUIDANCE =
  "숫자 칸에는 0 이상의 숫자만 적어 주세요. 쉼표(,)·원·₩·만/억 표기는 괜찮고, 값이 없으면 비워 두거나 '-'로 적어 주세요."
const PROBLEM_GUIDANCE: Record<Exclude<NumberCellProblem, 'format'>, string> = {
  percent: '노출·클릭·지출 같은 성과 숫자 열에는 횟수·금액만 적어 주세요. CTR·전환율 같은 비율(%) 열은 올리지 않아도 화면에서 계산해요.',
  negative: '성과 숫자(노출·클릭·지출 금액 등)는 0 이상이어야 해요. 음수 값은 지우거나 바로잡은 뒤 다시 올려 주세요.',
  too_large: '1,000조 이상인 값은 읽지 않아요. 단위(원·회)가 맞는지, 지수 표기(1E+20 등)로 잘못 저장되지 않았는지 확인해 주세요.',
}

export function fileTooLarge(bytes?: number): AppError {
  const size = bytes ? ` (올린 파일 ${formatUploadSize(bytes)})` : ''
  return new AppError(413, 'FILE_TOO_LARGE', `파일이 너무 커요${size}. 5MB 이하의 CSV만 올릴 수 있어요. 기간이나 캠페인을 나눠 내보낸 뒤 올려 주세요.`)
}

function formatError(
  message: string,
  opts: {
    errors?: CsvFormatIssue[]
    errorCount?: number
    guidance?: string[]
    /** false 면 공통 안내(BASE_GUIDANCE)를 붙이지 않습니다. */
    base?: boolean
    detected?: CsvFormatErrorDetails['detected']
  } = {},
): AppError {
  const all = opts.errors ?? []
  const count = Math.max(opts.errorCount ?? all.length, all.length)
  const errors = all.slice(0, PERF_MAX_ERRORS)
  const details: CsvFormatErrorDetails = {
    errors,
    error_count: count,
    more: Math.max(0, count - errors.length),
    guidance: [...new Set([...(opts.guidance ?? []), ...(opts.base === false ? [] : BASE_GUIDANCE)])],
    expected_columns: { required: [...PERF_EXPECTED_COLUMNS.required], metrics: [...PERF_EXPECTED_COLUMNS.metrics] },
  }
  if (opts.detected) details.detected = opts.detected
  return new AppError(422, 'CSV_FORMAT_ERROR', message, undefined, details)
}

/* ── 형식·인코딩 판별 ──────────────────────────────────── */

function startsWith(bytes: Uint8Array, sig: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + sig.length) return false
  return sig.every((v, i) => bytes[offset + i] === v)
}

/** 엑셀(xlsx=ZIP, xls=OLE) · 그 밖의 바이너리(PDF·이미지) 서명 */
function sniffBinary(bytes: Uint8Array): 'excel' | 'binary' | null {
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) return 'excel'
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'excel'
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return 'binary' // %PDF
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'binary' // PNG
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'binary' // JPEG
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return 'binary' // GIF
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'binary' // WEBP
  if (startsWith(bytes, [0x1f, 0x8b])) return 'binary' // gzip
  return null
}

/*
 * CP949(한글 Windows 엑셀의 기본 "CSV(쉼표로 분리)") 디코더.
 * Node 의 TextDecoder('euc-kr') 는 KS X 1001(완성형 2,350자)만 알고, CP949 확장 영역(UHC)의 8,822자
 * (예: 똠·햏·뷁)는 오류 없이 엉뚱한 글자로 바꿔 버립니다. 그래서 표를 직접 만듭니다:
 *  - A1–FE × A1–FE: KS X 1001 → ICU 디코더로 한 글자씩 풀어 채움 (+ CP949 가 더한 € ®)
 *  - 81–C6 × 41–5A·61–7A·81–FE(A1 이상 리드는 81–A0까지): KS X 1001 에 없는 한글 음절을 유니코드 순서대로 배치
 * (Python cp949 코덱과 2바이트 17,048자 전부 같은 결과인지 확인했습니다.)
 */
let cp949Table: Uint16Array | null = null

function cp949Index(lead: number, trail: number): number {
  return (lead - 0x81) * 190 + (trail - 0x41)
}

function buildCp949Table(): Uint16Array {
  const table = new Uint16Array(126 * 190)
  const ks = new TextDecoder('euc-kr')
  const pair = new Uint8Array(2)
  for (let lead = 0xa1; lead <= 0xfe; lead++) {
    for (let trail = 0xa1; trail <= 0xfe; trail++) {
      pair[0] = lead
      pair[1] = trail
      const s = ks.decode(pair)
      if (s.length === 1 && s !== '�') table[cp949Index(lead, trail)] = s.charCodeAt(0)
    }
  }
  table[cp949Index(0xa2, 0xe6)] = 0x20ac // €
  table[cp949Index(0xa2, 0xe7)] = 0x00ae // ®
  const inKs = new Set<number>()
  for (let lead = 0xb0; lead <= 0xc8; lead++) {
    for (let trail = 0xa1; trail <= 0xfe; trail++) inKs.add(table[cp949Index(lead, trail)])
  }
  let cp = 0xac00
  const nextSyllable = (): number => {
    while (cp <= 0xd7a3 && inKs.has(cp)) cp++
    return cp <= 0xd7a3 ? cp++ : 0
  }
  for (let lead = 0x81; lead <= 0xc6; lead++) {
    const lastTrail = lead <= 0xa0 ? 0xfe : 0xa0
    for (let trail = 0x41; trail <= lastTrail; trail++) {
      if ((trail > 0x5a && trail < 0x61) || (trail > 0x7a && trail < 0x81)) continue
      const c = nextSyllable()
      if (!c) return table
      table[cp949Index(lead, trail)] = c
    }
  }
  return table
}

/** CP949 바이트 → 문자열. 읽을 수 없는 바이트는 U+FFFD 로 바꾸고 개수를 셉니다. */
export function decodeCp949(bytes: Uint8Array): { text: string; invalid: number } {
  const table = (cp949Table ??= buildCp949Table())
  const out: string[] = []
  const buf = new Uint16Array(8192)
  let n = 0
  let invalid = 0
  const push = (c: number) => {
    buf[n++] = c
    if (n === buf.length) {
      out.push(String.fromCharCode(...buf))
      n = 0
    }
  }
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]
    if (b < 0x80) {
      push(b)
      continue
    }
    if (b >= 0x81 && b <= 0xfe && i + 1 < bytes.length) {
      const t = bytes[i + 1]
      if (t >= 0x41 && t <= 0xfe) {
        const c = table[cp949Index(b, t)]
        if (c) {
          push(c)
          i++
          continue
        }
      }
    }
    invalid++
    push(0xfffd)
  }
  if (n) out.push(String.fromCharCode(...buf.subarray(0, n)))
  return { text: out.join(''), invalid }
}

const utf8Strict = new TextDecoder('utf-8', { fatal: true })
const utf8Loose = new TextDecoder('utf-8')

function countReplacement(text: string): number {
  let n = 0
  for (const ch of text) if (ch === '�') n++
  return n
}

/**
 * BOM 없는 UTF-16 판별 — 영문·숫자·구분자는 UTF-16 에서 0x00 바이트와 짝을 이룹니다.
 * 짝수(LE)·홀수(BE) 자리 중 한쪽에만 0x00 이 자주 나오면 UTF-16 으로 봅니다. (UTF-8·CP949 텍스트에는 0x00 이 없음)
 */
function sniffUtf16(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  const n = Math.min(bytes.length, 8192) & ~1
  if (n < 4) return null
  let evenZero = 0
  let oddZero = 0
  for (let i = 0; i < n; i += 2) {
    if (bytes[i] === 0) evenZero++
    if (bytes[i + 1] === 0) oddZero++
  }
  const pairs = n / 2
  if (oddZero >= pairs * 0.2 && evenZero <= pairs * 0.02) return 'utf-16le'
  if (evenZero >= pairs * 0.2 && oddZero <= pairs * 0.02) return 'utf-16be'
  return null
}

/** 인코딩 판별: BOM → (BOM 없는) UTF-16 → UTF-8(엄격) → 안 되면 CP949(한글 엑셀 기본) */
function decodeBytes(bytes: Uint8Array): { text: string; encoding: string; invalid: number } {
  if (startsWith(bytes, [0xef, 0xbb, 0xbf])) {
    const body = bytes.subarray(3)
    try {
      return { text: utf8Strict.decode(body), encoding: 'utf-8-bom', invalid: 0 }
    } catch {
      const text = utf8Loose.decode(body)
      return { text, encoding: 'utf-8-bom', invalid: countReplacement(text) }
    }
  }
  // 엑셀 "유니코드 텍스트(*.txt)"·구글 광고 내보내기는 UTF-16(보통 LE, BOM 포함) + 탭 구분입니다.
  const utf16 = (encoding: 'utf-16le' | 'utf-16be', body: Uint8Array) => {
    const text = new TextDecoder(encoding).decode(body)
    return { text, encoding, invalid: countReplacement(text) }
  }
  if (startsWith(bytes, [0xff, 0xfe])) return utf16('utf-16le', bytes.subarray(2))
  if (startsWith(bytes, [0xfe, 0xff])) return utf16('utf-16be', bytes.subarray(2))
  const sniffed = sniffUtf16(bytes)
  if (sniffed) return utf16(sniffed, bytes)
  try {
    return { text: utf8Strict.decode(bytes), encoding: 'utf-8', invalid: 0 }
  } catch {
    const { text, invalid } = decodeCp949(bytes)
    return { text, encoding: 'cp949', invalid }
  }
}

/* ── 값 읽기 ───────────────────────────────────────────── */

const NULL_TOKENS = new Set(['-', '–', '—', 'n/a', 'na', '#n/a', 'null', 'none', '없음'])
const MAGNITUDE: Record<string, number> = { 천: 1e3, 만: 1e4, 억: 1e8, k: 1e3, m: 1e6 }
const NUMBER_RE = /^[-+]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:e[-+]?\d+)?$/i

/** 숫자 칸을 읽지 못한 이유 — format: 숫자 아님 · percent: 퍼센트 값 · negative: 음수 · too_large: 1,000조 이상 */
export type NumberCellProblem = 'format' | 'percent' | 'negative' | 'too_large'

const NUMBER_MESSAGE: Record<NumberCellProblem, (value: string) => string> = {
  format: (v) => `숫자로 읽을 수 없는 값이에요: '${v}'`,
  percent: (v) => `퍼센트(%) 값은 이 열에 넣을 수 없어요: '${v}'`,
  negative: (v) => `음수는 넣을 수 없어요: '${v}'`,
  too_large: (v) => `값이 너무 커요: '${v}'`,
}

/**
 * 숫자 칸 읽기 — "1,234", "₩12,000", "12,000원", "1.2만", "1,234회", "1.23E+05" 같은 표기를 받습니다.
 * 빈 칸·"-"·N/A 는 값 없음(null). 쉼표가 천 단위 자리에 있지 않으면("1,5") 숫자가 아닌 것으로 봅니다.
 * 성과 숫자(노출·클릭·지출·매출 등)는 0 이상의 횟수·금액이므로 퍼센트(%) 값·음수·1,000조 이상은 받지 않습니다.
 * — 다른 열(CTR 등)을 잘못 옮겼거나 내보내기가 잘못된 값이라, 조용히 더하면 합계와 CTR·CPC·ROAS 가 틀어집니다.
 */
export function parseNumberCell(raw: string): { ok: true; value: number | null } | { ok: false; problem: NumberCellProblem } {
  let s = raw.normalize('NFKC').trim().replace(/^−/, '-')
  if (s === '' || NULL_TOKENS.has(s.toLowerCase())) return { ok: true, value: null }
  const percent = s.endsWith('%')
  s = s.replace(/^(?:₩|krw)\s*/i, '').replace(/\s*(?:원|회|건|명|개|번|%|krw)$/i, '').trim()
  let multiplier = 1
  const mag = /^(.*\d)\s*(천|만|억|k|m)$/i.exec(s)
  if (mag) {
    multiplier = MAGNITUDE[mag[2].toLowerCase()]
    s = mag[1]
  }
  s = s.replace(/\s+/g, '')
  if (!NUMBER_RE.test(s)) return { ok: false, problem: 'format' }
  const n = Number(s.replace(/,/g, '')) * multiplier
  if (percent) return { ok: false, problem: 'percent' }
  if (!Number.isFinite(n) || Math.abs(n) >= PERF_MAX_CELL_VALUE) return { ok: false, problem: 'too_large' }
  if (n < 0) return { ok: false, problem: 'negative' }
  return { ok: true, value: Math.round(n * 10_000) / 10_000 + 0 } // + 0: -0 → 0
}

function validYmd(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return null
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  if (d > last) return null
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

/** 'Nov' · 'November' · 'Sept' → 11 · 11 · 9 */
function monthOf(name: string): number | null {
  const k = name.toLowerCase()
  if (k.length < 3) return null
  const index = MONTH_NAMES.findIndex((m) => m.startsWith(k))
  return index < 0 ? null : index + 1
}

/**
 * 날짜 칸 읽기 → 'YYYY-MM-DD'. 2026-11-01 · 2026/11/01 · 2026. 11. 1. · 2026년 11월 1일 · 20261101 · 11/1/2026 ·
 * 엑셀 일련번호 · 영어 월 이름(Nov 1, 2026 · 1-Nov-26 · 1 November 2026)
 */
export function parseDateCell(raw: string): string | null {
  const s = raw.normalize('NFKC').trim()
  if (!s) return null
  let m = /^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*(?:일|\.)?\s*(?:\([^)]*\))?(?:[ T]\d{1,2}:\d{2}(?::\d{2})?.*)?$/.exec(s)
  if (m) return validYmd(Number(m[1]), Number(m[2]), Number(m[3]))
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s)
  if (m) return validYmd(Number(m[1]), Number(m[2]), Number(m[3]))
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s)
  if (m) {
    const a = Number(m[1])
    const b = Number(m[2])
    return a > 12 ? validYmd(Number(m[3]), b, a) : validYmd(Number(m[3]), a, b)
  }
  m = /^(\d{5})(?:\.\d+)?$/.exec(s)
  if (m) {
    const serial = Number(m[1])
    if (serial < 20_000 || serial > 80_000) return null
    const d = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000)
    return validYmd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
  }
  m = /^([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/i.exec(s)
  if (m) {
    const month = monthOf(m[1])
    return month ? validYmd(Number(m[3]), month, Number(m[2])) : null
  }
  m = /^(\d{1,2})[\s-]([a-z]{3,9})\.?,?[\s-](\d{4}|\d{2})$/i.exec(s)
  if (m) {
    const month = monthOf(m[2])
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
    return month ? validYmd(year, month, Number(m[1])) : null
  }
  return null
}

function cleanText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, 300)
}

function clip(raw: string, max = 30): string {
  const s = raw.replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max)}…` : s
}

function columnLetter(index: number): string {
  let n = index + 1
  let s = ''
  while (n > 0) {
    const r = (n - 1) % 26
    s = String.fromCharCode(65 + r) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

/** "쉼표(,)"처럼 괄호 설명이 붙은 말에 조사를 붙입니다 — 괄호 앞 글자의 받침으로 고릅니다. */
function withParticle(word: string, pair: '이/가' | '을/를'): string {
  const base = word.replace(/\s*\([^)]*\)\s*$/, '') || word
  return word + josa(base, pair).slice(base.length)
}

/** 이미 따옴표 등으로 꾸민 항목을 앞쪽 max 개만 나열하고 나머지는 "외 N개" */
function listItems(items: string[], max = 8): string {
  const shown = items.slice(0, max).join(', ')
  return items.length > max ? `${shown} 외 ${items.length - max}개` : shown
}

/* ── CSV 읽기 ──────────────────────────────────────────── */

export interface ParsedPerformanceCsv {
  encoding: string
  delimiter: string
  /** 원본 머리글(정리된 표시용) */
  headers: string[]
  /** 원본 머리글 → 표준 열 (실제로 읽은 열만) */
  header_map: Record<string, PerfColumnKey>
  /** 읽은 표준 열 (사전 순서) */
  columns: PerfColumnKey[]
  rows: PerfRow[]
  warnings: string[]
}

const TOTAL_WORD = String.raw`(?:합\s?계|총\s?합\s?계|총\s?계|총합|전체\s?합계|소계|부분합|요약|계|total|totals|grand\s?total|sub-?\s?total|summary)`
/** 합계·요약 행 이름: 합계 · 총합계(엑셀 피벗) · 계 · 소계 · Total · "합계 (4건)" · "합계: 캠페인 2개" */
const TOTAL_LABEL = new RegExp(String.raw`^${TOTAL_WORD}(?:\s*[:：].*|\s*\([^()]*\))?$`, 'i')
/** Meta 광고 관리자 요약 행 이름: "캠페인 2개의 결과" · "Results from 2 campaigns" */
const RESULTS_LABEL = /^(?:(?:캠페인|광고\s?세트|광고)\s*[\d,]+\s*개(?:의)?\s*결과|results?\s+from\s+[\d,]+\s+(?:campaigns?|ad\s?sets?|ads?))$/i
/** 엑셀 부분합·피벗의 묶음 합계: "<묶음 이름> 요약" · "<묶음 이름> 합계" · "<name> Total" (같은 열에 <묶음 이름> 행이 있을 때만) */
const SUBTOTAL_LABEL = /^(.*\S)\s+(?:요약|합계|소계|총계|total|sub-?\s?total|summary)$/i

/** 합계·요약 행에 쓰는 이름인지 */
export function isSummaryLabel(value: string): boolean {
  const s = value.normalize('NFKC').replace(/\s+/g, ' ').trim()
  return s !== '' && (TOTAL_LABEL.test(s) || RESULTS_LABEL.test(s))
}

function isBlank(row: readonly string[]): boolean {
  return row.every((c) => c.trim() === '')
}

const DELIMITERS = [',', '\t', ';'] as const
/** 머리글을 찾을 때 보는 위쪽 줄 수(빈 줄 제외) — 시트 제목·메모 줄을 건너뜁니다. */
const HEADER_SCAN_ROWS = 30
/** 합계·요약 행을 빼기 전 행 수 한도의 여유분 — 1만 행 + 합계 행 파일도 받되, 아주 큰 파일은 일찍 거절합니다. */
const ROW_LIMIT_SLACK = 1_000

function headerScore(row: readonly unknown[]): { campaign: boolean; recognized: number } {
  let campaign = false
  let recognized = 0
  for (const cell of row) {
    if (typeof cell !== 'string') continue
    const m = matchHeader(cell)
    if (!m.key) continue
    recognized++
    if (m.key === 'campaign') campaign = true
  }
  return { campaign, recognized }
}

/**
 * 머리글 행 찾기 — 위쪽 30줄(빈 줄 제외) 안에서
 *  ① 캠페인 열 + 인식한 열 2개 이상인 첫 줄 → ② 캠페인 열이 있는 첫 줄 → ③ 인식한 열이 가장 많은 줄 → ④ 첫 줄.
 * ①을 먼저 보므로 "캠페인,전체" 같은 메모 줄이 위에 있어도 진짜 머리글을 고릅니다.
 */
function findHeaderRow(data: readonly string[][]): number {
  const seen: Array<{ idx: number; campaign: boolean; recognized: number }> = []
  for (let i = 0; i < data.length && seen.length < HEADER_SCAN_ROWS; i++) {
    if (!isBlank(data[i])) seen.push({ idx: i, ...headerScore(data[i]) })
  }
  if (!seen.length) return -1
  const pick =
    seen.find((r) => r.campaign && r.recognized >= 2) ??
    seen.find((r) => r.campaign) ??
    seen.reduce((best, r) => (r.recognized > best.recognized ? r : best))
  return pick.idx
}

/**
 * 구분자 판별 — 쉼표·탭·세미콜론으로 각각 앞부분을 읽어 머리글(캠페인 열·인식한 열)이 가장 잘 맞는 구분자를 고릅니다.
 * papaparse 자동 판별은 줄마다 칸 수가 고른지만 보므로, 엑셀 '유니코드 텍스트'처럼 탭으로 나눈 파일에 "1,310" 같은
 * 쉼표 숫자가 따옴표 없이 들어 있으면 쉼표로 잘못 고릅니다. 머리글로 가릴 수 없을 때만 papaparse 판별을 따릅니다.
 */
function chooseDelimiter(text: string): string {
  const scores = DELIMITERS.map((delimiter) => {
    const preview = Papa.parse<unknown[]>(text, { delimiter, preview: HEADER_SCAN_ROWS + 10, skipEmptyLines: 'greedy', header: false })
    let score = 0
    for (const row of preview.data.slice(0, HEADER_SCAN_ROWS)) {
      if (!Array.isArray(row)) continue
      const s = headerScore(row)
      score = Math.max(score, (s.campaign ? 100 : 0) + s.recognized)
    }
    return { delimiter, score }
  })
  const best = Math.max(...scores.map((s) => s.score))
  const tied = scores.filter((s) => s.score === best).map((s) => s.delimiter as string)
  if (best > 0 && tied.length === 1) return tied[0]
  const guess = Papa.parse<unknown[]>(text, { delimitersToGuess: [...DELIMITERS], preview: HEADER_SCAN_ROWS + 10, skipEmptyLines: 'greedy', header: false }).meta.delimiter
  if (best > 0) return tied.includes(guess) ? guess : tied[0]
  return (DELIMITERS as readonly string[]).includes(guess) ? guess : ','
}

/**
 * CSV 바이트를 읽어 표준 열로 맞춥니다. 형식 오류가 있으면 422 CSV_FORMAT_ERROR 를 던집니다.
 * 저장은 하지 않습니다(createPerformanceUpload 가 저장).
 */
export function parsePerformanceCsv(bytes: Uint8Array): ParsedPerformanceCsv {
  const emptyGuidance = ['머리글과 성과 행이 들어 있는지 확인한 뒤 다시 저장해 주세요.']
  if (bytes.length === 0) throw formatError('빈 파일이에요. 내용이 있는 CSV 파일을 올려 주세요.', { guidance: emptyGuidance })

  const binary = sniffBinary(bytes)
  if (binary === 'excel') throw formatError(EXCEL_MESSAGE, { guidance: EXCEL_GUIDANCE, base: false })
  if (binary === 'binary') throw formatError('CSV 텍스트 파일이 아니에요. 이미지·PDF·압축 파일은 올릴 수 없어요.', { guidance: EXCEL_GUIDANCE, base: false })

  const decoded = decodeBytes(bytes)
  let text = decoded.text
  if (text.includes('\u0000')) throw formatError('CSV 텍스트 파일이 아니에요. 파일 형식을 확인해 주세요.', { guidance: EXCEL_GUIDANCE, base: false })
  if (decoded.invalid > Math.max(8, text.length * 0.02)) {
    throw formatError("파일의 글자 인코딩을 알 수 없어요. 엑셀에서 'CSV UTF-8(쉼표로 분리)'로 다시 저장해 올려 주세요.", {
      guidance: ['UTF-8, UTF-16(엑셀 유니코드 텍스트), 한글 엑셀 기본(CP949) 인코딩을 읽을 수 있어요.'],
    })
  }
  if (/^\s*<(?:!doctype\s+html|html[\s>]|table[\s>]|\?xml)/i.test(text)) throw formatError(EXCEL_MESSAGE, { guidance: EXCEL_GUIDANCE, base: false })
  if (/^\s*[[{]/.test(text)) {
    let json = false
    try {
      JSON.parse(text)
      json = true
    } catch {
      /* JSON 이 아니면 CSV 로 읽어 봅니다 */
    }
    if (json) throw formatError('JSON 파일은 올릴 수 없어요. 광고 관리자·시딩 시트에서 CSV 형식으로 내보내 올려 주세요.', { guidance: EXCEL_GUIDANCE, base: false })
  }

  // 엑셀이 붙이는 첫 줄 "sep=;" 지시어
  let forcedDelimiter: string | undefined
  const sep = /^sep=([,;\t|])[ \t]*(?:\r\n|\n|\r)/i.exec(text)
  if (sep) {
    forcedDelimiter = sep[1]
    text = text.slice(sep[0].length)
  }
  if (text.trim() === '') throw formatError('빈 파일이에요. 내용이 있는 CSV 파일을 올려 주세요.', { guidance: emptyGuidance })

  const delimiter = forcedDelimiter ?? chooseDelimiter(text)
  const parsed = Papa.parse<string[]>(text, { delimiter, skipEmptyLines: false, header: false })
  const delimiterName = PERF_DELIMITER_LABEL[delimiter] ?? `'${delimiter}'`
  const data = parsed.data.map((r) => (Array.isArray(r) ? r.map((c) => (typeof c === 'string' ? c : '')) : []))

  const quoteErrors = parsed.errors.filter((e) => e.type === 'Quotes')
  if (quoteErrors.length) {
    throw formatError('따옴표(")가 제대로 닫히지 않은 값이 있어 파일을 끝까지 읽지 못했어요.', {
      errors: quoteErrors.map((e) => ({
        ...(typeof e.row === 'number' ? { row: e.row + 1 } : {}),
        message: e.code === 'MissingQuotes' ? '따옴표(")로 시작한 값이 닫히지 않았어요.' : '따옴표(") 뒤에 구분자가 아닌 글자가 있어요.',
      })),
      guidance: ['따옴표로 시작한 값은 따옴표로 닫아 주세요. 값 안의 따옴표는 두 번("")으로 적어요.'],
      detected: { encoding: decoded.encoding, delimiter },
    })
  }

  const headerIdx = findHeaderRow(data)
  if (headerIdx < 0) throw formatError('빈 파일이에요. 내용이 있는 CSV 파일을 올려 주세요.', { guidance: emptyGuidance })
  const header = data[headerIdx]
  const headers = header.map(cleanHeader)
  const dataIdx: number[] = []
  for (let i = headerIdx + 1; i < data.length; i++) if (!isBlank(data[i])) dataIdx.push(i)
  const detected = {
    encoding: decoded.encoding,
    delimiter,
    headers: headers.filter(Boolean).slice(0, 40),
    data_rows: dataIdx.length,
    header_row: headerIdx + 1,
  }

  // 머리글 → 표준 열. 같은 이름의 열이 여럿이면 안내에 열 문자(B열)를 붙여 구분합니다.
  const nameCount = new Map<string, number>()
  for (const h of headers) if (h) nameCount.set(h, (nameCount.get(h) ?? 0) + 1)
  const ref = (name: string, index: number) => ((nameCount.get(name) ?? 0) > 1 ? `'${name}'(${columnLetter(index)}열)` : `'${name}'`)
  const chipName = (name: string, index: number) => ((nameCount.get(name) ?? 0) > 1 ? `${name} (${columnLetter(index)}열)` : name)
  const candidates = new Map<PerfColumnKey, Array<{ index: number; name: string; rank: number }>>()
  const unknown: string[] = []
  const nonKrw: string[] = []
  headers.forEach((name, index) => {
    if (!name) {
      if (dataIdx.some((i) => (data[i][index] ?? '').trim() !== '')) unknown.push(`'(이름 없는 ${columnLetter(index)}열)'`)
      return
    }
    const m = matchHeader(name)
    if (m.key) {
      const list = candidates.get(m.key) ?? []
      list.push({ index, name, rank: m.rank })
      candidates.set(m.key, list)
    } else if ('currency' in m) nonKrw.push(ref(name, index))
    else unknown.push(ref(name, index))
  })
  const used: Array<{ key: PerfColumnKey; index: number; name: string }> = []
  const duplicates: string[] = []
  for (const col of PERF_COLUMNS) {
    const list = candidates.get(col.key)
    if (!list) continue
    list.sort((a, b) => a.rank - b.rank || a.index - b.index)
    used.push({ key: col.key, index: list[0].index, name: list[0].name })
    if (list.length > 1) {
      duplicates.push(
        `같은 항목(${col.label})으로 읽히는 열이 ${list.length}개라 ${ref(list[0].name, list[0].index)} 열을 쓰고 ${listItems(list.slice(1).map((c) => ref(c.name, c.index)))} 열은 뺐어요.`,
      )
    }
  }

  const campaignCol = used.find((c) => c.key === 'campaign')
  const metricCols = used.filter((c) => PERF_COLUMN[c.key].kind === 'count' || PERF_COLUMN[c.key].kind === 'money')
  const currencyGuidance = nonKrw.length ? [`원화(KRW)가 아닌 금액 열(${listItems(nonKrw)})은 읽지 않아요. 광고 계정 통화를 원화로 두고 내보내 주세요.`] : []
  const headerGuidance = [
    `파일에서 읽은 머리글(${headerIdx + 1}행): ${headers.filter(Boolean).slice(0, 12).join(', ') || '(없음)'}`,
    "머리글 이름은 '인식하는 열 이름' 표의 이름 중 하나로 바꿔 주세요.",
  ]
  if (!campaignCol && !metricCols.length) {
    throw formatError("필수 열을 찾지 못했어요. '캠페인 이름' 열과 성과 숫자 열(노출·클릭·지출 금액 등)이 필요해요.", {
      errors: [
        { column: '캠페인 이름', message: "필수 열이 없어요. 머리글을 '캠페인 이름'(또는 Campaign name)으로 적어 주세요." },
        { message: '성과 숫자 열(노출·도달·클릭·지출 금액·구매·구매 전환값·조회수 등)이 하나도 없어요.' },
      ],
      guidance: [...headerGuidance, ...currencyGuidance],
      detected,
    })
  }
  if (!campaignCol) {
    throw formatError("'캠페인 이름' 열을 찾지 못했어요. 머리글에 '캠페인 이름'(또는 Campaign name) 열이 있어야 해요.", {
      errors: [{ column: '캠페인 이름', message: "필수 열이 없어요. 캠페인 이름이 든 열의 머리글을 '캠페인 이름'으로 바꿔 주세요." }],
      guidance: ["행을 캠페인별로 묶으려면 '캠페인 이름' 열이 꼭 있어야 해요.", ...headerGuidance],
      detected,
    })
  }
  if (!metricCols.length) {
    throw formatError('성과 숫자 열을 찾지 못했어요. 노출·클릭·지출 금액 같은 성과 열이 1개 이상 있어야 해요.', {
      errors: [{ message: '성과 숫자 열(노출·도달·클릭·지출 금액·구매·구매 전환값·조회수·좋아요·댓글·저장·공유)이 하나도 없어요.' }],
      guidance: [...currencyGuidance, ...headerGuidance],
      detected,
    })
  }
  if (!dataIdx.length) {
    throw formatError('데이터 행이 없어요. 머리글 아래에 성과를 1행 이상 넣어 주세요.', {
      guidance: ['머리글만 있는 파일은 올릴 수 없어요. 내보낼 때 기간·캠페인 필터에 결과가 있는지 확인해 주세요.'],
      detected,
    })
  }
  const tooManyRows = (count: number) =>
    formatError(`데이터 행이 너무 많아요(${count.toLocaleString('ko-KR')}행). 한 번에 ${PERF_MAX_ROWS.toLocaleString('ko-KR')}행까지 올릴 수 있어요.`, {
      guidance: ['기간이나 캠페인을 나눠 1만 행 이하로 여러 번 올려 주세요. 합계(요약) 행은 행 수에 넣지 않아요.'],
      detected,
    })
  if (dataIdx.length > PERF_MAX_ROWS + ROW_LIMIT_SLACK) throw tooManyRows(dataIdx.length)

  // 행 읽기 — 오류·날짜 경고는 행마다 모아 두었다가, 합계(요약) 행을 뺀 뒤 남은 행 것만 알립니다.
  interface Parsed {
    rowNo: number
    cells: string[]
    data: Record<string, string | number>
    /** 칸 수가 맞아 값을 읽었는지 */
    read: boolean
    /** 숫자 오류가 없는지 */
    ok: boolean
    issues: CsvFormatIssue[]
    problems: Set<NumberCellProblem | 'fields'>
    dateFails: Array<{ key: PerfColumnKey; sample: string }>
  }
  const rows: Parsed[] = []
  for (const i of dataIdx) {
    const cells = data[i]
    const rowNo = i + 1
    const row: Parsed = { rowNo, cells, data: {}, read: true, ok: true, issues: [], problems: new Set(), dateFails: [] }
    rows.push(row)
    if (cells.length > header.length && cells.slice(header.length).some((c) => c.trim() !== '')) {
      const filled = cells.length - [...cells].reverse().findIndex((c) => c.trim() !== '')
      row.read = false
      row.ok = false
      row.problems.add('fields')
      row.issues.push({ row: rowNo, message: `값이 ${filled}칸으로 머리글(${header.length}칸)보다 많아요. 값 안에 ${withParticle(delimiterName, '이/가')} 들어가 칸이 밀렸을 수 있어요.` })
      continue
    }
    for (const col of used) {
      const raw = (cells[col.index] ?? '').trim()
      const kind = PERF_COLUMN[col.key].kind
      if (kind === 'text') {
        const v = cleanText(raw)
        if (v) row.data[col.key] = v
      } else if (kind === 'date') {
        if (!raw) continue
        const d = parseDateCell(raw)
        if (d) row.data[col.key] = d
        else {
          row.data[col.key] = cleanText(raw)
          row.dateFails.push({ key: col.key, sample: clip(raw, 20) })
        }
      } else {
        const r = parseNumberCell(raw)
        if (!r.ok) {
          row.ok = false
          row.problems.add(r.problem)
          row.issues.push({ row: rowNo, column: chipName(col.name, col.index), message: NUMBER_MESSAGE[r.problem](clip(raw)) })
        } else if (r.value !== null) row.data[col.key] = r.value
      }
    }
  }

  // 합계(요약) 행 빼기 — 중복 합산을 막습니다.
  //  ① 캠페인·광고 세트·광고·인플루언서 칸이 '합계'·'총합계'·'캠페인 2개의 결과' 같은 이름이거나, 캠페인 칸이 빈 행의 어느 칸이 그런 이름
  //  ② 엑셀 부분합의 '<묶음 이름> 요약' (같은 열에 <묶음 이름> 행이 있을 때)
  //  ③ 캠페인·묶음 칸이 빈 맨 위·맨 아래 행이 다른 행의 합과 같을 때 (Meta 내보내기의 요약 행)
  const summaryIdx = new Set<number>()
  const textKeys = used.filter((c) => PERF_COLUMN[c.key].kind === 'text').map((c) => c.key)
  rows.forEach((r, idx) => {
    const texts = textKeys.map((k) => r.data[k]).filter((v): v is string => typeof v === 'string')
    if (texts.some(isSummaryLabel) || (!r.data.campaign && r.cells.some(isSummaryLabel))) summaryIdx.add(idx)
  })
  for (const key of textKeys) {
    const values = new Set<string>()
    rows.forEach((r, idx) => {
      const v = r.data[key]
      if (!summaryIdx.has(idx) && typeof v === 'string') values.add(v)
    })
    rows.forEach((r, idx) => {
      const v = r.data[key]
      if (summaryIdx.has(idx) || typeof v !== 'string') return
      const m = SUBTOTAL_LABEL.exec(v)
      // 부분합 행은 묶은 열 말고 다른 글자 열(캠페인·광고 세트·광고·인플루언서)이 비어 있습니다.
      // (캠페인이 채워진 '겨울 이불 요약' 같은 실제 광고 이름은 빼지 않습니다.)
      const othersEmpty = textKeys.every((k) => k === key || !r.data[k])
      if (m && othersEmpty && values.has(m[1])) summaryIdx.add(idx)
    })
  }
  for (const idx of new Set([0, rows.length - 1])) {
    const r = rows[idx]
    if (!r || !r.read || !r.ok || r.data.campaign || summaryIdx.has(idx)) continue
    if (r.data.adset || r.data.ad || r.data.influencer) continue
    const others = rows.filter((o, j) => j !== idx && !summaryIdx.has(j) && o.read && o.ok)
    const keys = PERF_METRIC_KEYS.filter((k) => k !== 'reach' && typeof r.data[k] === 'number')
    if (!others.length || !keys.length) continue
    const matches = keys.every((k) => {
      const sum = others.reduce((s, o) => s + (typeof o.data[k] === 'number' ? (o.data[k] as number) : 0), 0)
      return Math.abs((r.data[k] as number) - sum) <= Math.max(1, Math.abs(sum) * 0.005)
    })
    if (matches) summaryIdx.add(idx)
  }

  const kept = rows.filter((_, idx) => !summaryIdx.has(idx))
  if (!kept.length) {
    throw formatError('데이터 행이 없어요. 합계(요약) 행만 있는 파일이에요.', { guidance: ['캠페인별·광고별 행이 들어가도록 다시 내보내 주세요.'], detected })
  }
  if (kept.length > PERF_MAX_ROWS) throw tooManyRows(kept.length)

  const issues: CsvFormatIssue[] = []
  let issueCount = 0
  const problems = new Set<NumberCellProblem | 'fields'>()
  let emptyCampaign = false
  for (const r of kept) {
    for (const issue of r.issues) {
      issueCount++
      if (issues.length < PERF_MAX_ERRORS) issues.push(issue)
    }
    for (const p of r.problems) problems.add(p)
    if (r.read && !r.data.campaign) {
      emptyCampaign = true
      issueCount++
      if (issues.length < PERF_MAX_ERRORS) issues.push({ row: r.rowNo, column: chipName(campaignCol.name, campaignCol.index), message: '캠페인 이름이 비어 있어요.' })
    }
  }

  if (issueCount) {
    const guidance: string[] = []
    if (problems.has('format')) guidance.push(NUMBER_GUIDANCE)
    for (const p of ['percent', 'negative', 'too_large'] as const) if (problems.has(p)) guidance.push(PROBLEM_GUIDANCE[p])
    if (problems.has('fields')) guidance.push(`값 안에 ${withParticle(delimiterName, '이/가')} 있으면 큰따옴표("…")로 감싸 주세요. 엑셀에서 CSV로 저장하면 자동으로 감싸 줘요.`)
    if (emptyCampaign) guidance.push('모든 행에 캠페인 이름을 채워 주세요. 맨 위·아래의 합계(요약) 행은 지워도 돼요.')
    const more = issueCount > PERF_MAX_ERRORS ? ` 처음 ${PERF_MAX_ERRORS}건만 보여 드려요(외 ${(issueCount - PERF_MAX_ERRORS).toLocaleString('ko-KR')}건).` : ''
    throw formatError(`형식 오류 ${issueCount.toLocaleString('ko-KR')}건이 있어 파일을 저장하지 않았어요. 표시된 행·열을 고친 뒤 다시 올려 주세요.${more}`, {
      errors: issues,
      errorCount: issueCount,
      guidance,
      detected,
    })
  }

  // 경고 (저장하고 화면에 보여 줌)
  const warnings: string[] = []
  const skipped = data.slice(0, headerIdx).filter((r) => !isBlank(r)).length
  if (skipped) warnings.push(`머리글 위의 ${skipped}줄(제목·메모 등)은 건너뛰고 ${headerIdx + 1}행을 머리글로 읽었어요.`)
  if (unknown.length) warnings.push(`인식하지 못한 열 ${unknown.length}개는 조회에서 뺐어요: ${listItems(unknown)}`)
  if (nonKrw.length) warnings.push(`원화(KRW)가 아닌 금액 열 ${nonKrw.length}개는 조회에서 뺐어요: ${listItems(nonKrw)}`)
  warnings.push(...duplicates)
  const summaryRowNos = [...summaryIdx].sort((a, b) => a - b).map((idx) => rows[idx].rowNo)
  if (summaryRowNos.length > 10) {
    warnings.push(`요약(합계) 행으로 보이는 ${summaryRowNos.length}개 행(${summaryRowNos.slice(0, 10).join(', ')}행 등)은 중복 합산을 막으려고 뺐어요.`)
  } else if (summaryRowNos.length) {
    warnings.push(`요약(합계) 행으로 보이는 ${summaryRowNos.join(', ')}행은 중복 합산을 막으려고 뺐어요.`)
  }
  const unparsedDates = new Map<PerfColumnKey, { count: number; row: number; sample: string }>()
  for (const r of kept) {
    for (const f of r.dateFails) {
      const u = unparsedDates.get(f.key)
      if (u) u.count++
      else unparsedDates.set(f.key, { count: 1, row: r.rowNo, sample: f.sample })
    }
  }
  for (const [key, u] of unparsedDates) {
    warnings.push(`'${PERF_COLUMN[key].label}' 열에서 날짜로 읽지 못한 값 ${u.count}개는 원문 그대로 두었어요. (예: ${u.row}행 '${u.sample}')`)
  }
  const emptyMetrics = metricCols.filter((c) => !kept.some((r) => typeof r.data[c.key] === 'number')).map((c) => ref(c.name, c.index))
  if (emptyMetrics.length) warnings.push(`값이 모두 비어 있는 열: ${listItems(emptyMetrics)}`)
  if (decoded.invalid) warnings.push(`읽을 수 없는 글자 ${decoded.invalid}개는 '�'로 바꿔 두었어요. 원본 파일의 인코딩을 확인해 주세요.`)

  const header_map: Record<string, PerfColumnKey> = {}
  for (const c of used) header_map[c.name] = c.key
  return {
    encoding: decoded.encoding,
    delimiter,
    headers,
    header_map,
    columns: used.map((c) => c.key),
    rows: kept.map((r) => ({ row_index: r.rowNo, campaign_name: String(r.data.campaign), data: r.data as PerfRowData })),
    warnings,
  }
}

/* ── 저장·조회 ─────────────────────────────────────────── */

interface UploadRowDb {
  id: number
  campaign_id: number | null
  filename: string
  encoding: string
  row_count: number
  columns: string
  header_map: string
  warnings: string
  uploaded_at: string
  uploaded_by: string
  /** 합계·기간 요약(JSON, StoredSummary) — 이전 버전에서 올린 업로드·옛 백업 복원 데이터는 NULL */
  summary?: string | null
  c_name: string | null
}

/** performance_uploads.summary 에 저장하는 요약 — 목록의 업로드별 미니 합계 */
interface StoredSummary {
  v: 1
  totals: PerfTotals
  date_range: PerfDateRange
}

function parseStoredSummary(raw: string | null | undefined): StoredSummary | null {
  const s = parseJson<StoredSummary | null>(raw, null)
  if (!s || s.v !== 1 || typeof s.totals !== 'object' || s.totals === null || typeof s.date_range !== 'object' || s.date_range === null) return null
  return s
}

const UPLOAD_SELECT = /* sql */ `
  SELECT u.*, c.name AS c_name
    FROM performance_uploads u
    LEFT JOIN campaigns c ON c.id = u.campaign_id`

function mapUpload(row: UploadRowDb): PerformanceUpload {
  return {
    id: row.id,
    campaign_id: row.campaign_id,
    campaign_name: row.c_name,
    filename: row.filename,
    encoding: row.encoding,
    row_count: row.row_count,
    columns: parseJson<string[]>(row.columns, []),
    header_map: parseJson<Record<string, string>>(row.header_map, {}),
    warnings: parseJson<string[]>(row.warnings, []),
    uploaded_at: row.uploaded_at,
    uploaded_by: row.uploaded_by,
  }
}

function uploadNotFound(): AppError {
  return new AppError(404, 'NOT_FOUND', '성과 업로드를 찾을 수 없어요. 이미 지워졌을 수 있어요.')
}

export function getPerformanceUpload(ctx: Pick<AppContext, 'db'>, id: number): PerformanceUpload {
  const row = ctx.db.get<UploadRowDb>(`${UPLOAD_SELECT} WHERE u.id = ?`, [id])
  if (!row) throw uploadNotFound()
  return mapUpload(row)
}

function requireCampaign(ctx: Pick<AppContext, 'db'>, campaignId: number): { id: number; name: string } {
  const row = ctx.db.get<{ id: number; name: string }>('SELECT id, name FROM campaigns WHERE id = ?', [campaignId])
  if (!row) {
    const message = '선택한 캠페인을 찾을 수 없어요. 목록을 새로 고친 뒤 다시 선택해 주세요.'
    throw new AppError(422, 'VALIDATION_ERROR', message, { campaign_id: message })
  }
  return row
}

function cleanFilename(name: string): string {
  const base = (name || '').normalize('NFC').split(/[\\/]/).pop() ?? ''
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200)
  return cleaned || 'performance.csv'
}

/** '파일.csv'를 — 따옴표로 감싼 이름 뒤에 알맞은 조사 */
function quoted(word: string, pair: '을/를' | '은/는' | '이/가'): string {
  return `'${word}'${josa(word, pair).slice(word.length)}`
}

/** CSV 를 읽어 검증하고, 문제가 없으면 업로드 1건 + 행을 한 트랜잭션으로 저장합니다. */
export function createPerformanceUpload(
  ctx: Pick<AppContext, 'db' | 'now'>,
  input: { filename: string; bytes: Uint8Array; campaignId?: number | null },
  actor: Actor,
): PerformanceUploadResult {
  if (input.bytes.length > PERF_MAX_FILE_BYTES) throw fileTooLarge(input.bytes.length)
  const filename = cleanFilename(input.filename)
  const campaign = input.campaignId ? requireCampaign(ctx, input.campaignId) : null
  const parsed = parsePerformanceCsv(input.bytes)
  const id = ctx.db.transaction(() => {
    const uploadId = ctx.db.insert(
      `INSERT INTO performance_uploads (campaign_id, filename, encoding, row_count, columns, header_map, warnings, uploaded_at, uploaded_by)
       VALUES (:campaign_id, :filename, :encoding, :row_count, :columns, :header_map, :warnings, :uploaded_at, :uploaded_by)`,
      {
        campaign_id: campaign?.id ?? null,
        filename,
        encoding: parsed.encoding,
        row_count: parsed.rows.length,
        columns: JSON.stringify(parsed.columns),
        header_map: JSON.stringify(parsed.header_map),
        warnings: JSON.stringify(parsed.warnings),
        uploaded_at: ctx.now().toISOString(),
        uploaded_by: actor,
      },
    )
    const stmt = ctx.db.prepare('INSERT INTO performance_rows (upload_id, row_index, campaign_name, data) VALUES (?, ?, ?, ?)')
    for (const row of parsed.rows) stmt.run(uploadId, row.row_index, row.campaign_name, JSON.stringify(row.data))
    // 목록의 미니 합계를 올릴 때 한 번 계산해 둡니다(목록을 열 때마다 모든 행을 다시 더하지 않게). 계산은 목록과 같은 SQL 집계입니다.
    const [summary] = aggregateUploads(ctx, [uploadId]).values()
    if (summary) ctx.db.run('UPDATE performance_uploads SET summary = ? WHERE id = ?', [JSON.stringify(summary), uploadId])
    logActivity(ctx, {
      entityType: 'performance_upload',
      entityId: uploadId,
      action: 'performance.uploaded',
      actor,
      message: `성과 CSV ${quoted(filename, '을/를')} 올렸어요(${parsed.rows.length.toLocaleString('ko-KR')}행${campaign ? `, 캠페인 '${campaign.name}' 연결` : ''})`,
      meta: {
        filename,
        row_count: parsed.rows.length,
        encoding: parsed.encoding,
        delimiter: parsed.delimiter,
        columns: parsed.columns,
        warnings: parsed.warnings.length,
        campaign_id: campaign?.id ?? null,
      },
    })
    return uploadId
  })
  return { upload: getPerformanceUpload(ctx, id), summary: summarizeRows(parsed.rows) }
}

const ISO_GLOB = "'[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'"
/** 실제 있는 날짜만 기간에 넣습니다 — date(x) = x 가 '2026-13-01'(NULL)·'2026-02-29'(03-01 로 바뀜)를 걸러 냅니다. */
const dateExpr = (key: string) => {
  const v = `json_extract(data, '$.${key}')`
  return `CASE WHEN ${v} GLOB ${ISO_GLOB} AND date(${v}) = ${v} THEN ${v} END`
}
/** TOTAL(): SUM() 과 달리 정수 합이 64비트를 넘어도 오류(integer overflow) 없이 실수로 더합니다. */
const AGG_SELECT = [
  ...PERF_METRIC_KEYS.map((k) => `TOTAL(json_extract(data, '$.${k}')) AS s_${k}, COUNT(json_extract(data, '$.${k}')) AS n_${k}`),
  `MIN(${dateExpr('date_start')}) AS min_start`,
  `MIN(${dateExpr('date_end')}) AS min_end`,
  `MAX(${dateExpr('date_start')}) AS max_start`,
  `MAX(${dateExpr('date_end')}) AS max_end`,
].join(',\n         ')

/** 업로드 목록(최근 순, 최대 PERF_LIST_LIMIT 건) + 업로드별 미니 합계 + 전체 건수. campaign_id 로 걸러 볼 수 있습니다. */
export function listPerformanceUploads(ctx: Pick<AppContext, 'db'>, filter: { campaign_id?: number } = {}): PerformanceUploadList {
  const where = filter.campaign_id ? 'WHERE u.campaign_id = :campaign_id' : ''
  const params = filter.campaign_id ? { campaign_id: filter.campaign_id } : undefined
  const total = ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM performance_uploads u ${where}`, params)?.n ?? 0
  const rows = ctx.db.all<UploadRowDb>(`${UPLOAD_SELECT} ${where} ORDER BY u.uploaded_at DESC, u.id DESC LIMIT ${PERF_LIST_LIMIT}`, params)
  return { items: summarizeUploadRows(ctx, rows), total: Number(total) }
}

/** 업로드별 합계·기간 — performance_rows 를 SQL 로 모아 셉니다. (행이 없는 업로드는 결과에 없음) */
function aggregateUploads(ctx: Pick<AppContext, 'db'>, ids: number[]): Map<number, StoredSummary> {
  const out = new Map<number, StoredSummary>()
  if (!ids.length) return out
  const aggs = ctx.db.all<Record<string, number | string | null>>(
    `SELECT upload_id,
         ${AGG_SELECT}
       FROM performance_rows
      WHERE upload_id IN (${ids.map(() => '?').join(',')})
      GROUP BY upload_id`,
    ids,
  )
  for (const agg of aggs) {
    const totals: PerfTotals = {}
    for (const k of PERF_METRIC_KEYS) {
      if (Number(agg[`n_${k}`]) > 0) totals[k] = Math.round(Number(agg[`s_${k}`]) * 100) / 100
    }
    const pick = (vals: Array<number | string | null>, fn: 'min' | 'max') => {
      const list = vals.filter((v): v is string => typeof v === 'string').sort()
      return list.length ? (fn === 'min' ? list[0] : list[list.length - 1]) : null
    }
    out.set(Number(agg.upload_id), {
      v: 1,
      totals,
      date_range: { start: pick([agg.min_start, agg.min_end], 'min'), end: pick([agg.max_start, agg.max_end], 'max') },
    })
  }
  return out
}

/** 목록 항목 — 저장해 둔 요약(summary)이 있으면 그것을, 없으면(이전 버전 데이터) 행에서 다시 계산합니다. */
function summarizeUploadRows(ctx: Pick<AppContext, 'db'>, rows: UploadRowDb[]): PerformanceUploadListItem[] {
  if (!rows.length) return []
  const stored = new Map<number, StoredSummary>()
  for (const r of rows) {
    const s = parseStoredSummary(r.summary)
    if (s) stored.set(r.id, s)
  }
  const computed = aggregateUploads(
    ctx,
    rows.filter((r) => !stored.has(r.id)).map((r) => r.id),
  )
  return rows.map((row) => {
    const s = stored.get(row.id) ?? computed.get(row.id)
    const totals: PerfTotals = s ? { ...s.totals } : {}
    const range: PerfDateRange = s ? { start: s.date_range.start ?? null, end: s.date_range.end ?? null } : { start: null, end: null }
    return { ...mapUpload(row), totals, computed: computeMetrics(totals), date_range: range }
  })
}

/** 업로드 상세 — 행 전체(행 번호 순) + 요약 */
export function getPerformanceUploadDetail(ctx: Pick<AppContext, 'db'>, id: number): PerformanceUploadDetail {
  const upload = getPerformanceUpload(ctx, id)
  const rows: PerfRow[] = ctx.db
    .all<{ row_index: number; campaign_name: string; data: string }>(
      'SELECT row_index, campaign_name, data FROM performance_rows WHERE upload_id = ? ORDER BY row_index, id',
      [id],
    )
    .map((r) => ({ row_index: r.row_index, campaign_name: r.campaign_name, data: parseJson<PerfRowData>(r.data, {}) }))
  return { upload, rows, summary: summarizeRows(rows) }
}

export interface LinkGuard {
  /**
   * 화면이 마지막으로 본 연결 캠페인(null = 연결 없음). 서버 값과 다르면 그사이 다른 곳(다른 탭·다른 운영자)에서
   * 연결을 바꾼 것이므로 덮어쓰지 않고 409 를 돌려줍니다. 보내지 않으면(undefined) 확인하지 않습니다.
   */
  expectedCampaignId?: number | null
}

/** 캠페인 연결 / 해제(null) */
export function linkPerformanceUpload(
  ctx: Pick<AppContext, 'db' | 'now'>,
  id: number,
  campaignId: number | null,
  actor: Actor,
  guard: LinkGuard = {},
): PerformanceUpload {
  return ctx.db.transaction(() => {
    const current = getPerformanceUpload(ctx, id)
    // 이미 원하는 상태면(다른 탭에서 같은 캠페인으로 바꿨어도) 그대로 성공 — 같은 요청을 두 번 보내도 안전합니다.
    if (current.campaign_id === campaignId) return current
    if (guard.expectedCampaignId !== undefined && guard.expectedCampaignId !== current.campaign_id) {
      const now = current.campaign_name ? `캠페인 '${current.campaign_name}'에 연결됨` : '연결 없음'
      throw conflict('LINK_CHANGED', `화면을 연 뒤 다른 곳에서 캠페인 연결이 바뀌었어요(지금: ${now}). 최신 상태를 불러왔으니 확인한 뒤 다시 골라 주세요.`, {
        campaign_id: current.campaign_id,
        campaign_name: current.campaign_name,
      })
    }
    const campaign = campaignId === null ? null : requireCampaign(ctx, campaignId)
    if (current.campaign_id === (campaign?.id ?? null)) return current
    ctx.db.run('UPDATE performance_uploads SET campaign_id = ? WHERE id = ?', [campaign?.id ?? null, id])
    logActivity(ctx, {
      entityType: 'performance_upload',
      entityId: id,
      action: campaign ? 'performance.linked' : 'performance.unlinked',
      actor,
      message: campaign
        ? `성과 CSV ${quoted(current.filename, '을/를')} 캠페인 '${campaign.name}'에 연결했어요.`
        : `성과 CSV '${current.filename}'의 캠페인 연결을 해제했어요${current.campaign_name ? `(이전: '${current.campaign_name}')` : '.'}`,
      // meta.campaign_id = 이 기록이 관련된 캠페인 — 해제는 이전 캠페인이라, 그 캠페인 상세의 활동 탭에도 해제 기록이 남습니다.
      meta: { campaign_id: campaign?.id ?? current.campaign_id, linked_campaign_id: campaign?.id ?? null, previous_campaign_id: current.campaign_id },
    })
    return getPerformanceUpload(ctx, id)
  })
}

export function deletePerformanceUpload(ctx: Pick<AppContext, 'db' | 'now'>, id: number, actor: Actor): void {
  ctx.db.transaction(() => {
    const current = getPerformanceUpload(ctx, id)
    ctx.db.run('DELETE FROM performance_rows WHERE upload_id = ?', [id])
    ctx.db.run('DELETE FROM performance_uploads WHERE id = ?', [id])
    logActivity(ctx, {
      entityType: 'performance_upload',
      entityId: id,
      action: 'performance.deleted',
      actor,
      message: `성과 CSV ${quoted(current.filename, '을/를')} 지웠어요(${current.row_count.toLocaleString('ko-KR')}행)`,
      meta: { filename: current.filename, row_count: current.row_count, campaign_id: current.campaign_id },
    })
  })
}

/* ── 템플릿 ────────────────────────────────────────────── */

export const PERF_TEMPLATE_FILENAME = 'simfle_성과_템플릿.csv'

function csvCell(value: string | number): string {
  const s = String(value)
  return /[",\r\n;\t]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function toCsv(rows: ReadonlyArray<ReadonlyArray<string | number>>): string {
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

/** 템플릿 CSV — UTF-8 BOM(엑셀에서 한글이 깨지지 않게) + 한국어 머리글 + 예시 2행 */
export function performanceTemplateCsv(): string {
  const example: Record<string, Array<string | number>> = {
    '캠페인 이름': ['(예시) 호텔식 극세사 이불 시딩 캠페인', '(예시) 호텔식 극세사 이불 시딩 캠페인'],
    '광고 세트 이름': ['인플루언서 화이트리스트 · 25-44 여성', '리타기팅 · 사이트 방문 30일'],
    '광고 이름': ['@living.sample 릴스 · 침실 연출', '@home.sample 피드 · 세탁 후기'],
    인플루언서: ['@living.sample', '@home.sample'],
    '보고 시작': ['2026-11-01', '2026-11-01'],
    '보고 종료': ['2026-11-07', '2026-11-07'],
    노출: [48200, 26500],
    도달: [35100, 19800],
    '클릭(전체)': [1120, 640],
    '지출 금액 (KRW)': [320000, 180000],
    구매: [14, 9],
    '구매 전환값': [1246000, 801000],
    조회수: [21400, 11900],
    좋아요: [860, 410],
    댓글: [42, 18],
    저장: [130, 75],
    공유: [25, 12],
  }
  const rows = [0, 1].map((i) => PERF_TEMPLATE_HEADERS.map((h) => example[h]?.[i] ?? ''))
  return `﻿${toCsv([PERF_TEMPLATE_HEADERS, ...rows])}`
}

/* ── 샘플 데이터 ───────────────────────────────────────── */

/**
 * 샘플 성과 업로드 1건 — 포근홈 캠페인에 연결된 "Meta 광고 관리자 내보내기" 모양의 가상 데이터.
 * 실제 CSV 업로드와 같은 읽기·검증 경로로 저장하고, 파일 이름을 '샘플_'로 시작해 화면에 샘플(데모)로 표시됩니다.
 */
export function seedPerformanceSample(ctx: AppContext): number | null {
  const campaign = ctx.db.get<{ id: number; name: string }>(
    `SELECT c.id, c.name FROM campaigns c JOIN advertisers a ON a.id = c.advertiser_id
      WHERE a.company_name = '포근홈' ORDER BY c.id LIMIT 1`,
  )
  if (!campaign) return null
  if (ctx.db.get('SELECT 1 FROM performance_uploads WHERE filename = ?', ['샘플_메타광고_성과.csv'])) return null

  const handles = ctx.db
    .all<{ handle: string }>(
      `SELECT i.handle FROM participations p JOIN influencers i ON i.id = p.influencer_id
        WHERE p.campaign_id = ? AND p.stage <> 'dropped'
        ORDER BY CASE p.stage WHEN 'settled' THEN 0 WHEN 'upload_confirmed' THEN 1 WHEN 'content_review' THEN 2 ELSE 3 END, p.id
        LIMIT 4`,
      [campaign.id],
    )
    .map((r) => r.handle)
  while (handles.length < 4) handles.push(`@pogeun.sample${handles.length + 1}`)

  const today = seoulDateString(ctx.now())
  const weeks = [
    { start: addDays(today, -15), end: addDays(today, -9), factor: 1 },
    { start: addDays(today, -8), end: addDays(today, -2), factor: 1.18 },
  ]
  const price = 89_000
  const creatives = ['릴스 · 침실 연출', '릴스 · 촉감 클로즈업', '피드 · 세탁 후기', '스토리 · 거실 연출']
  const main = [
    { impressions: 52_400, spend: 412_000, ctrAll: 0.027, purchases: 18 },
    { impressions: 41_800, spend: 338_000, ctrAll: 0.024, purchases: 11 },
    { impressions: 36_900, spend: 297_000, ctrAll: 0.022, purchases: 9 },
    { impressions: 28_700, spend: 231_000, ctrAll: 0.019, purchases: 5 },
  ]
  const retarget = [
    { impressions: 14_800, spend: 146_000, ctrAll: 0.034, purchases: 9 },
    { impressions: 11_200, spend: 118_000, ctrAll: 0.031, purchases: 6 },
  ]
  const headers = [
    '보고 시작', '보고 종료', '캠페인 이름', '광고 세트 이름', '광고 이름', '결과', '결과 표시 도구', '도달', '노출', '지출 금액 (KRW)',
    '링크 클릭', '클릭(전체)', '구매', '구매 전환값', '동영상 재생', '게시물 반응', '게시물 댓글', '게시물 저장', '게시물 공유',
  ]
  const line = (week: (typeof weeks)[number], campaignName: string, adset: string, ad: string, base: (typeof main)[number]) => {
    const f = week.factor
    const impressions = Math.round(base.impressions * f)
    const clicksAll = Math.round(impressions * base.ctrAll)
    const purchases = Math.round(base.purchases * f)
    return [
      week.start, week.end, campaignName, adset, ad, purchases, 'actions:offsite_conversion.fb_pixel_purchase',
      Math.round(impressions * 0.71), impressions, Math.round(base.spend * f), Math.round(clicksAll * 0.56), clicksAll, purchases,
      purchases * price, Math.round(impressions * 0.46), Math.round(impressions * 0.016), Math.round(impressions * 0.0012),
      Math.round(impressions * 0.0041), Math.round(impressions * 0.0014),
    ]
  }
  const body: Array<Array<string | number>> = []
  for (const week of weeks) {
    main.forEach((base, i) =>
      body.push(line(week, '호텔식 극세사 이불 시딩 캠페인', '인플루언서 화이트리스트 · 25-44 여성', `${handles[i]} ${creatives[i]}`, base)),
    )
    retarget.forEach((base, i) =>
      body.push(line(week, '호텔식 극세사 이불 리타기팅', '리타기팅 · 사이트 방문 30일', `${handles[i]} ${creatives[i]} (재활용)`, base)),
    )
  }
  const bytes = new TextEncoder().encode(`﻿${toCsv([headers, ...body])}`)
  const uploadedAt = new Date(ctx.now().getTime() - 26 * 3_600_000)
  const result = createPerformanceUpload(
    { db: ctx.db, now: () => uploadedAt },
    { filename: '샘플_메타광고_성과.csv', bytes, campaignId: campaign.id },
    '시스템',
  )
  return result.upload.id
}
