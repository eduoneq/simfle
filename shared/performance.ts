/**
 * 053-F06 CSV 수동 성과 조회 — 서버·화면 공용 정의
 *  - 표준 열 사전: Meta 광고 관리자 내보내기 + 시딩 시트의 한국어·영어 머리글 별칭
 *  - 업로드·조회 응답 타입, 형식 오류 상세(details) 타입
 *  - 합계·파생 지표(CTR·CPC·ROAS) 계산 — 서버 요약과 화면의 캠페인 필터가 같은 계산을 씁니다.
 * Meta API 자동 연동은 하지 않습니다(과업명세 제외 항목). 운영자가 내보낸 CSV 를 직접 올립니다.
 */
import type { PerformanceUpload } from './types.js'

/* ── 한도 ──────────────────────────────────────────────── */

/** 올릴 수 있는 파일 크기 (5MB) */
export const PERF_MAX_FILE_BYTES = 5 * 1024 * 1024
/** 데이터 행 최대 개수 (머리글 제외) */
export const PERF_MAX_ROWS = 10_000
/** 형식 오류는 이만큼만 자세히 보여 주고 나머지는 "외 N건"으로 셉니다. */
export const PERF_MAX_ERRORS = 20
/** 업로드 목록은 최근 순으로 이만큼만 돌려줍니다(전체 건수는 total). */
export const PERF_LIST_LIMIT = 200
/**
 * 성과 숫자 칸의 최댓값(절댓값, 1,000조). 이보다 큰 값은 내보내기 오류로 보고 형식 오류로 알려 줍니다.
 * (합계가 정밀도·SQLite 정수 범위를 넘지 않게 하는 안전장치이기도 합니다.)
 */
export const PERF_MAX_CELL_VALUE = 1e15

/** 크기 안내용 MB — 올림해서 한도(5MB)를 1바이트만 넘어도 "5.00MB"가 아니라 "5.01MB"로 넘었다는 게 보이게 합니다. */
export function formatUploadSize(bytes: number): string {
  return `${(Math.ceil((bytes / 1024 / 1024) * 100) / 100).toFixed(2)}MB`
}

/* ── 표준 열 ───────────────────────────────────────────── */

export const PERF_TEXT_KEYS = ['campaign', 'adset', 'ad', 'influencer'] as const
export const PERF_DATE_KEYS = ['date_start', 'date_end'] as const
export const PERF_METRIC_KEYS = [
  'impressions',
  'reach',
  'clicks',
  'spend',
  'purchases',
  'revenue',
  'views',
  'likes',
  'comments',
  'saves',
  'shares',
] as const
export type PerfTextKey = (typeof PERF_TEXT_KEYS)[number]
export type PerfDateKey = (typeof PERF_DATE_KEYS)[number]
export type PerfMetricKey = (typeof PERF_METRIC_KEYS)[number]
export type PerfColumnKey = PerfTextKey | PerfDateKey | PerfMetricKey

/** text: 글자 · date: 날짜(YYYY-MM-DD 로 맞춤) · count: 횟수 · money: 원화 금액 */
export type PerfColumnKind = 'text' | 'date' | 'count' | 'money'

export interface PerfColumnDef {
  key: PerfColumnKey
  /** 화면 표시 이름 */
  label: string
  kind: PerfColumnKind
  required?: boolean
  /**
   * 인식하는 머리글. 앞쪽일수록 우선합니다 — 같은 항목으로 읽히는 열이 여러 개면 앞쪽 별칭의 열을 씁니다.
   * 첫 번째 별칭이 템플릿 머리글입니다. 비교할 때 공백·대소문자·전각 문자 차이는 무시합니다.
   */
  aliases: readonly string[]
  /** 도움말 한 줄 */
  note?: string
}

export const PERF_COLUMNS: readonly PerfColumnDef[] = [
  {
    key: 'campaign',
    label: '캠페인 이름',
    kind: 'text',
    required: true,
    aliases: ['캠페인 이름', '캠페인명', '캠페인', 'Campaign name', 'Campaign'],
    note: '필수. 같은 이름끼리 묶어 합계를 내요.',
  },
  { key: 'adset', label: '광고 세트', kind: 'text', aliases: ['광고 세트 이름', '광고 세트', '광고세트명', 'Ad set name', 'Ad set'] },
  { key: 'ad', label: '광고', kind: 'text', aliases: ['광고 이름', '광고명', 'Ad name'] },
  {
    key: 'influencer',
    label: '인플루언서',
    kind: 'text',
    aliases: ['인플루언서', '인플루언서 계정', '계정', '채널', '크리에이터', 'Instagram account', 'Influencer', 'Creator'],
    note: '시딩 시트의 계정·채널 열',
  },
  { key: 'date_start', label: '시작일', kind: 'date', aliases: ['보고 시작', '시작일', '게시일', '날짜', '일자', '업로드일', 'Reporting starts', 'Date'] },
  { key: 'date_end', label: '종료일', kind: 'date', aliases: ['보고 종료', '종료일', 'Reporting ends'] },
  { key: 'impressions', label: '노출', kind: 'count', aliases: ['노출', '노출수', 'Impressions'] },
  { key: 'reach', label: '도달', kind: 'count', aliases: ['도달', '도달수', 'Reach'], note: '행을 단순 합산해요(중복 도달 포함).' },
  {
    key: 'clicks',
    label: '클릭',
    kind: 'count',
    aliases: ['클릭(전체)', '링크 클릭', '클릭', '클릭수', 'Clicks (all)', 'Link clicks', 'Clicks'],
    note: '클릭(전체)와 링크 클릭이 함께 있으면 클릭(전체)를 써요.',
  },
  {
    key: 'spend',
    label: '지출 금액',
    kind: 'money',
    aliases: ['지출 금액 (KRW)', '지출 금액', '광고비', '비용', '지출', 'Amount spent (KRW)', 'Amount spent', 'Spend'],
    note: '원화(KRW) 기준',
  },
  { key: 'purchases', label: '구매', kind: 'count', aliases: ['구매', '구매수', '구매 건수', 'Purchases'] },
  {
    key: 'revenue',
    label: '매출',
    kind: 'money',
    aliases: ['구매 전환값', '매출', '매출액', '전환값', 'Purchases conversion value', 'Revenue'],
    note: '구매 전환값(원화)',
  },
  {
    key: 'views',
    label: '조회수',
    kind: 'count',
    aliases: ['조회수', '동영상 재생', '재생수', '조회', '동영상 3초 이상 재생', 'Video plays', 'Views', '3-second video plays'],
  },
  { key: 'likes', label: '좋아요', kind: 'count', aliases: ['좋아요', '게시물 반응', 'Likes', 'Post reactions'] },
  { key: 'comments', label: '댓글', kind: 'count', aliases: ['댓글', '게시물 댓글', 'Comments', 'Post comments'] },
  { key: 'saves', label: '저장', kind: 'count', aliases: ['저장', '게시물 저장', 'Saves', 'Post saves'] },
  { key: 'shares', label: '공유', kind: 'count', aliases: ['공유', '게시물 공유', 'Shares', 'Post shares'] },
]

export const PERF_COLUMN: Record<PerfColumnKey, PerfColumnDef> = Object.fromEntries(PERF_COLUMNS.map((c) => [c.key, c])) as Record<
  PerfColumnKey,
  PerfColumnDef
>

export function isMetricKey(key: string): key is PerfMetricKey {
  return (PERF_METRIC_KEYS as readonly string[]).includes(key)
}

/** 템플릿 머리글 = 각 열의 첫 번째 별칭 */
export const PERF_TEMPLATE_HEADERS: readonly string[] = PERF_COLUMNS.map((c) => c.aliases[0])

/** 형식 오류 안내의 "필요한 열" 목록 */
export const PERF_EXPECTED_COLUMNS = {
  required: PERF_COLUMNS.filter((c) => c.required).map((c) => c.aliases[0]),
  metrics: PERF_COLUMNS.filter((c) => isMetricKey(c.key)).map((c) => c.aliases[0]),
}

/* ── 머리글 비교 ───────────────────────────────────────── */

/** 화면에 보여 줄 머리글: BOM·앞뒤 따옴표를 빼고 공백을 하나로 줄입니다. */
export function cleanHeader(raw: string): string {
  return raw
    .replace(/^﻿/, '')
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 비교용 머리글: 전각→반각(NFKC), 소문자, 공백 제거 */
export function compactHeader(raw: string): string {
  return cleanHeader(raw.normalize('NFKC')).toLowerCase().replace(/\s+/g, '')
}

const ALIAS_INDEX = new Map<string, { key: PerfColumnKey; rank: number }>()
for (const col of PERF_COLUMNS) {
  col.aliases.forEach((alias, rank) => {
    const k = compactHeader(alias)
    if (!ALIAS_INDEX.has(k)) ALIAS_INDEX.set(k, { key: col.key, rank })
  })
}

const KRW_SUFFIX = new Set(['krw', '원', '₩'])
const COUNT_SUFFIX = new Set(['회', '건', '명', '개', '수'])

export type HeaderMatch =
  | { key: PerfColumnKey; rank: number }
  /** 원화가 아닌 금액 열(예: Amount spent (USD)) — 합산하면 단위가 섞이므로 읽지 않습니다. */
  | { key: null; currency: string; wouldBe: PerfColumnKey }
  | { key: null }

/** 머리글 → 표준 열. "노출(회)", "지출 금액(원)"처럼 단위를 붙인 머리글도 알아봅니다. */
export function matchHeader(raw: string): HeaderMatch {
  const compact = compactHeader(raw)
  if (!compact) return { key: null }
  const exact = ALIAS_INDEX.get(compact)
  if (exact) return exact
  const m = /^(.+?)\(([^()]+)\)$/.exec(compact)
  if (m) {
    const base = ALIAS_INDEX.get(m[1])
    const unit = m[2]
    if (base) {
      const kind = PERF_COLUMN[base.key].kind
      if (kind === 'money' && KRW_SUFFIX.has(unit)) return base
      if (kind === 'count' && COUNT_SUFFIX.has(unit)) return base
      if (kind === 'money' && /^[a-z]{3}$/.test(unit)) return { key: null, currency: unit.toUpperCase(), wouldBe: base.key }
    }
  }
  return { key: null }
}

/* ── 인코딩·구분자 표시 ────────────────────────────────── */

export const PERF_ENCODING_LABEL: Record<string, string> = {
  'utf-8': 'UTF-8',
  'utf-8-bom': 'UTF-8 (BOM)',
  cp949: 'CP949 (한글 엑셀)',
  'utf-16le': 'UTF-16 (유니코드 텍스트)',
  'utf-16be': 'UTF-16 (유니코드 텍스트)',
}
export function encodingLabel(encoding: string): string {
  return PERF_ENCODING_LABEL[encoding] ?? encoding
}

export const PERF_DELIMITER_LABEL: Record<string, string> = { ',': '쉼표(,)', '\t': '탭', ';': '세미콜론(;)' }

/**
 * 샘플 데이터 업로드인지 — 화면에 "샘플" 데모 배지를 붙입니다.
 * 시스템이 시드로 만든 업로드(올린 사람 '시스템', 파일 이름 '샘플_…')만 샘플입니다. 운영자가 올린 파일은
 * 이름이 '샘플'로 시작해도(예: "샘플 신청 캠페인 성과.csv") 실제 데이터이므로 데모로 표시하지 않습니다.
 */
export function isSampleUpload(upload: Pick<PerformanceUpload, 'filename' | 'uploaded_by'>): boolean {
  return upload.uploaded_by === '시스템' && upload.filename.startsWith('샘플_')
}

/* ── 응답 타입 ─────────────────────────────────────────── */

/** 한 행의 값. 표준 열 중 값이 있는 것만 담습니다(빈 값은 키 없음). 날짜는 읽을 수 있으면 YYYY-MM-DD. */
export type PerfRowData = {
  [K in PerfColumnKey]?: K extends PerfMetricKey ? number | null : string | null
}

export interface PerfRow {
  /** 원본 CSV 의 행 번호(머리글 = 1, 엑셀 행 번호와 같음) */
  row_index: number
  campaign_name: string
  data: PerfRowData
}

/** 지표 합계 — 값이 하나라도 있는 지표만 키가 있습니다. */
export type PerfTotals = Partial<Record<PerfMetricKey, number>>

export interface PerfComputed {
  /** 클릭 ÷ 노출 (비율: 0.0123 = 1.23%) */
  ctr: number | null
  /** 지출 ÷ 클릭 (원) */
  cpc: number | null
  /** 매출 ÷ 지출 (배수: 3.2 = 320%) */
  roas: number | null
  /** 좋아요 + 댓글 + 저장 + 공유 */
  engagements: number | null
}

export interface PerfGroupSummary {
  name: string
  row_count: number
  totals: PerfTotals
  computed: PerfComputed
}

export interface PerfDateRange {
  start: string | null
  end: string | null
}

export interface PerfSummary {
  row_count: number
  totals: PerfTotals
  computed: PerfComputed
  date_range: PerfDateRange
  by_campaign: PerfGroupSummary[]
}

/** 목록용 — 업로드 정보 + 미니 합계 */
export interface PerformanceUploadListItem extends PerformanceUpload {
  totals: PerfTotals
  computed: PerfComputed
  date_range: PerfDateRange
}

/** GET /uploads 응답 — items 는 최근 순 최대 PERF_LIST_LIMIT 건, total 은 조건에 맞는 전체 건수 */
export interface PerformanceUploadList {
  items: PerformanceUploadListItem[]
  total: number
}

export interface PerformanceUploadResult {
  upload: PerformanceUpload
  summary: PerfSummary
}

export interface PerformanceUploadDetail {
  upload: PerformanceUpload
  rows: PerfRow[]
  summary: PerfSummary
}

/** 형식 오류 1건. row 는 원본 CSV 행 번호(머리글 포함, 엑셀 행 번호와 같음), column 은 원본 머리글. */
export interface CsvFormatIssue {
  row?: number
  column?: string
  message: string
}

/** 422 CSV_FORMAT_ERROR 의 error.details */
export interface CsvFormatErrorDetails {
  errors: CsvFormatIssue[]
  /** 전체 오류 수 (errors 는 앞쪽 PERF_MAX_ERRORS 건만) */
  error_count: number
  /** 목록에 싣지 못한 나머지 수 ("외 N건") */
  more: number
  guidance: string[]
  expected_columns: { required: string[]; metrics: string[] }
  /** 서버가 읽어 낸 정보 (읽기 전 단계에서 실패하면 없음). header_row 는 머리글로 읽은 행 번호(엑셀 행 번호) */
  detected?: { encoding?: string; delimiter?: string; headers?: string[]; data_rows?: number; header_row?: number }
}

export function isCsvFormatErrorDetails(value: unknown): value is CsvFormatErrorDetails {
  if (!value || typeof value !== 'object') return false
  const v = value as Partial<CsvFormatErrorDetails>
  return Array.isArray(v.errors) && Array.isArray(v.guidance) && !!v.expected_columns
}

/* ── 합계·파생 지표 ────────────────────────────────────── */

const round2 = (n: number) => Math.round(n * 100) / 100

export function sumMetrics(rows: Iterable<{ data: PerfRowData }>): PerfTotals {
  const totals: PerfTotals = {}
  for (const row of rows) {
    for (const key of PERF_METRIC_KEYS) {
      const v = row.data[key]
      if (typeof v === 'number' && Number.isFinite(v)) totals[key] = (totals[key] ?? 0) + v
    }
  }
  for (const key of Object.keys(totals) as PerfMetricKey[]) totals[key] = round2(totals[key]!)
  return totals
}

export function addTotals(a: PerfTotals, b: PerfTotals): PerfTotals {
  const out: PerfTotals = { ...a }
  for (const key of Object.keys(b) as PerfMetricKey[]) out[key] = round2((out[key] ?? 0) + b[key]!)
  return out
}

/** 파생 지표 — 계산에 필요한 열이 있을 때만 값이 있습니다(분모가 0 이면 null). */
export function computeMetrics(t: PerfTotals): PerfComputed {
  const ratio = (a: number | undefined, b: number | undefined) => (a !== undefined && b !== undefined && b > 0 ? a / b : null)
  const parts = [t.likes, t.comments, t.saves, t.shares].filter((v): v is number => v !== undefined)
  return {
    ctr: ratio(t.clicks, t.impressions),
    cpc: ratio(t.spend, t.clicks),
    roas: ratio(t.revenue, t.spend),
    engagements: parts.length ? round2(parts.reduce((s, v) => s + v, 0)) : null,
  }
}

/** 행 하나의 파생 지표 (표의 행별 CTR·CPC·ROAS) */
export function rowComputed(data: PerfRowData): PerfComputed {
  const t: PerfTotals = {}
  for (const key of PERF_METRIC_KEYS) {
    const v = data[key]
    if (typeof v === 'number') t[key] = v
  }
  return computeMetrics(t)
}

export const PERF_EMPTY_GROUP = '(값 없음)'

/** 텍스트 열 기준으로 묶습니다. 순서는 파일에 처음 나온 순서입니다. */
export function groupRows(rows: readonly PerfRow[], key: PerfTextKey = 'campaign'): PerfGroupSummary[] {
  const groups = new Map<string, PerfRow[]>()
  for (const row of rows) {
    const raw = key === 'campaign' ? row.campaign_name : row.data[key]
    const name = typeof raw === 'string' && raw.trim() ? raw : PERF_EMPTY_GROUP
    const list = groups.get(name)
    if (list) list.push(row)
    else groups.set(name, [row])
  }
  return [...groups].map(([name, list]) => {
    const totals = sumMetrics(list)
    return { name, row_count: list.length, totals, computed: computeMetrics(totals) }
  })
}

/**
 * 실제로 있는 날짜의 'YYYY-MM-DD' 인지. 날짜로 읽지 못한 칸은 원문 그대로 저장되므로
 * '2026-13-01'·'2026-02-29'처럼 모양만 같은 값은 기간 계산·표시에서 빼야 합니다.
 */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  if (m < 1 || m > 12 || d < 1) return false
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate()
}

export function dateRange(rows: Iterable<{ data: PerfRowData }>): PerfDateRange {
  let start: string | null = null
  let end: string | null = null
  for (const row of rows) {
    for (const v of [row.data.date_start, row.data.date_end]) {
      if (!isIsoDate(v)) continue
      if (start === null || v < start) start = v
      if (end === null || v > end) end = v
    }
  }
  return { start, end }
}

export function summarizeRows(rows: readonly PerfRow[]): PerfSummary {
  const totals = sumMetrics(rows)
  return {
    row_count: rows.length,
    totals,
    computed: computeMetrics(totals),
    date_range: dateRange(rows),
    by_campaign: groupRows(rows, 'campaign'),
  }
}
