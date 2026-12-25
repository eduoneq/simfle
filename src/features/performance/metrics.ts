/** 성과 지표 표시 규칙 — 이름·단위·포맷(한국어) */
import {
  PERF_COLUMN,
  PERF_METRIC_KEYS,
  isIsoDate,
  type PerfComputed,
  type PerfMetricKey,
  type PerfTotals,
} from '../../../shared/performance'
import { formatCompact, formatDate, formatKRW, formatKRWCompact, formatNumber, formatPercent } from '@/lib/format'

/** 화면에서 다루는 값: 원본 지표 + 파생 지표 */
export type ValueKey = PerfMetricKey | 'ctr' | 'cpc' | 'roas' | 'engagements'

export const VALUE_LABEL: Record<ValueKey, string> = {
  ...(Object.fromEntries(PERF_METRIC_KEYS.map((k) => [k, PERF_COLUMN[k].label])) as Record<PerfMetricKey, string>),
  ctr: 'CTR',
  cpc: 'CPC',
  roas: 'ROAS',
  engagements: '참여',
}

export const VALUE_HINT: Partial<Record<ValueKey, string>> = {
  ctr: '클릭 ÷ 노출',
  cpc: '지출 ÷ 클릭',
  roas: '매출 ÷ 지출',
  engagements: '좋아요 + 댓글 + 저장 + 공유',
  reach: '행 단순 합계(중복 도달 포함)',
}

const MONEY = new Set<ValueKey>(['spend', 'revenue', 'cpc'])

export function isMoney(key: ValueKey): boolean {
  return MONEY.has(key)
}

export function valueOf(key: ValueKey, totals: PerfTotals, computed: PerfComputed): number | null {
  if (key === 'ctr' || key === 'cpc' || key === 'roas' || key === 'engagements') return computed[key]
  return totals[key] ?? null
}

/** full: 표·툴팁용 정확한 값 · compact: 카드·축용 짧은 값 */
export function formatValue(key: ValueKey, value: number | null | undefined, mode: 'full' | 'compact' = 'full'): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '-'
  if (key === 'ctr') return formatPercent(value * 100, 2)
  if (key === 'roas') return formatPercent(value * 100, 0)
  if (isMoney(key)) return mode === 'compact' ? formatKRWCompact(value) : formatKRW(value)
  return mode === 'compact' ? formatCompact(value) : formatNumber(Math.round(value * 100) / 100)
}

/**
 * 카드·요약용 값: 횟수는 10만 미만, 금액은 100만 원 미만이면 정확한 값, 그 이상은 줄인 값.
 * compacted 가 true 면 힌트 등에 정확한 값을 함께 보여 주세요.
 */
export function formatStat(key: ValueKey, value: number | null | undefined): { text: string; compacted: boolean } {
  if (value === null || value === undefined || Number.isNaN(value)) return { text: '-', compacted: false }
  if (key === 'ctr' || key === 'roas' || key === 'cpc') return { text: formatValue(key, value), compacted: false }
  const limit = isMoney(key) ? 1_000_000 : 100_000
  return Math.abs(value) < limit ? { text: formatValue(key, value), compacted: false } : { text: formatValue(key, value, 'compact'), compacted: true }
}

/** 축 눈금용 — 짧게 */
export function formatTick(key: ValueKey, value: number): string {
  if (key === 'ctr') return formatPercent(value * 100, value * 100 < 10 ? 1 : 0)
  if (key === 'roas') return formatPercent(value * 100, 0)
  if (isMoney(key)) return formatKRWCompact(value)
  return formatCompact(value)
}

/** 짧은 이름(카드·목록용) */
export function shortLabel(key: ValueKey): string {
  return key === 'spend' ? '지출' : VALUE_LABEL[key]
}

/**
 * 기간 표시: 2026-10-26 ~ 2026-11-08 → "2026. 10. 26. ~ 2026. 11. 08." — 다른 화면(캠페인 기간 등)과 같은 날짜 형식·같은 구분자(~).
 * 날짜로 읽지 못한 원문(예: '11월 첫째 주', 없는 날짜 '2026-13-01')은 고치지 않고 그대로 보여 줍니다.
 */
export function formatPeriod(start: unknown, end: unknown): string | null {
  const s = typeof start === 'string' ? start : ''
  const e = typeof end === 'string' ? end : ''
  const day = (v: string) => (isIsoDate(v) ? formatDate(v) : v)
  if (s && e && s !== e) return `${day(s)} ~ ${day(e)}`
  return day(s || e) || null
}

export function formatRange(range: { start: string | null; end: string | null }): string | null {
  return formatPeriod(range.start, range.end)
}

/** 어떤 값이 이 데이터에 있는지 (카드·차트·표 열을 "있는 것만" 보여 주기 위해) */
export function presentValues(totals: PerfTotals, computed: PerfComputed): Set<ValueKey> {
  const set = new Set<ValueKey>()
  for (const k of PERF_METRIC_KEYS) if (totals[k] !== undefined) set.add(k)
  for (const k of ['ctr', 'cpc', 'roas', 'engagements'] as const) if (computed[k] !== null) set.add(k)
  return set
}
