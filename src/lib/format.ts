/** 표시용 포맷터 — 숫자·금액·날짜(Asia/Seoul) */

const TZ = 'Asia/Seoul'
const nf = new Intl.NumberFormat('ko-KR')

export function formatNumber(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '-'
  return nf.format(n)
}

const nfCompact = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 })

/** 큰 단위부터 — 1조 = 10,000억, 1억 = 10,000만 */
const COMPACT_TIERS = [
  { unit: 1_000_000_000_000, suffix: '조' },
  { unit: 100_000_000, suffix: '억' },
  { unit: 10_000, suffix: '만' },
] as const

/**
 * 만·억·조 단위로 줄여 씁니다. 100 미만은 소수 한 자리, 100 이상은 정수로 반올림하고 천 단위 쉼표를 넣습니다.
 *   12,345 → 1.2만 · 1,234,567 → 123만 · 11,304,000 → 1,130만 · 59,995,000 → 6,000만
 *   123,456,789 → 1.2억 · 99,999,999 → 1억(반올림해 1만 만이 되면 한 단위 올림) · 1e15 → 1,000조
 * 1만 미만은 그대로(9,999).
 */
export function formatCompact(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '-'
  const abs = Math.abs(n)
  if (abs < 10_000) return nf.format(n)
  const sign = n < 0 ? '-' : ''
  const round = (v: number) => (v < 100 ? Math.round(v * 10) / 10 : Math.round(v))
  for (let i = 0; i < COMPACT_TIERS.length; i++) {
    const { unit, suffix } = COMPACT_TIERS[i]
    if (abs < unit) continue
    const v = round(abs / unit)
    // 9,999.6만처럼 반올림해서 10,000 이 되면 한 단위 위(1억)로 씁니다.
    if (v >= 10_000 && i > 0) {
      const up = COMPACT_TIERS[i - 1]
      return `${sign}${nfCompact.format(round(abs / up.unit))}${up.suffix}`
    }
    return `${sign}${nfCompact.format(v)}${suffix}`
  }
  return nf.format(n)
}

export function formatKRW(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '-'
  return `${nf.format(Math.round(n))}원`
}

/** 3,000,000 → 300만 원 */
export function formatKRWCompact(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '-'
  return `${formatCompact(n)} 원`.replace(/(\d)\s원$/, '$1원')
}

export function formatPercent(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '-'
  return `${n.toFixed(digits)}%`
}

const dateFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
const dateTimeFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: TZ, month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const fullFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: TZ, year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const isoDateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })

/** 2026. 11. 10. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '-'
  const d = iso.length === 10 ? new Date(`${iso}T00:00:00+09:00`) : new Date(iso)
  return Number.isNaN(d.getTime()) ? '-' : dateFmt.format(d)
}

/** 11월 10일 오후 3:20 */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '-'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '-' : dateTimeFmt.format(d)
}

/** 2026년 11월 10일 오후 3:20 */
export function formatFullDateTime(iso: string | null | undefined): string {
  if (!iso) return '-'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '-' : fullFmt.format(d)
}

/** 방금 전 / 3분 전 / 2시간 전 / 어제 / 3일 전 / 날짜 */
export function formatRelative(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return '-'
  const d = new Date(iso)
  const diff = (now.getTime() - d.getTime()) / 1000
  if (Number.isNaN(diff)) return '-'
  if (diff < 0) return formatDateTime(iso)
  if (diff < 60) return '방금 전'
  if (diff < 3600) return `${Math.floor(diff / 60)}분 전`
  if (diff < 86_400) return `${Math.floor(diff / 3600)}시간 전`
  const days = Math.floor(diff / 86_400)
  if (days === 1) return '어제'
  if (days < 7) return `${days}일 전`
  return formatDate(iso)
}

/** 서울 기준 오늘 'YYYY-MM-DD' */
export function todayISO(now: Date = new Date()): string {
  return isoDateFmt.format(now)
}

/** 'YYYY-MM-DD' 까지 남은 날짜 (음수면 지남) */
export function daysUntil(date: string | null | undefined, now: Date = new Date()): number | null {
  if (!date) return null
  const today = new Date(`${todayISO(now)}T00:00:00Z`).getTime()
  const target = new Date(`${date}T00:00:00Z`).getTime()
  return Math.round((target - today) / 86_400_000)
}

/** 파일 크기 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
