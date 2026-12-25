/** 행별 데이터 표 — 인식한 열만, 숫자 포맷, 합계 행, 머리글·첫 열 고정, 가로 스크롤, 정렬, 페이지 */
import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import {
  PERF_COLUMN,
  computeMetrics,
  rowComputed,
  sumMetrics,
  type PerfColumnKey,
  type PerfRow,
  type PerfTextKey,
} from '../../../shared/performance'
import { Pagination } from '@/components/ui/feedback'
import { Card, CardHeader } from '@/components/ui/surface'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/format'
import { formatPeriod, formatValue, VALUE_HINT, VALUE_LABEL, type ValueKey } from './metrics'

const PAGE_SIZE = 50

type ColKind = 'row' | 'text' | 'period' | 'value'
interface Col {
  id: string
  label: string
  kind: ColKind
  hint?: string
  sortValue: (r: PerfRow) => string | number | null
  render: (r: PerfRow) => string
  total?: string
}

export function PerfTableCard({ rows, columns, filterLabel }: { rows: readonly PerfRow[]; columns: readonly string[]; filterLabel?: string }) {
  const [sort, setSort] = useState<{ id: string; dir: 'asc' | 'desc' } | null>(null)
  const [page, setPage] = useState(1)

  const cols = useMemo<Col[]>(() => {
    const has = (k: PerfColumnKey) => columns.includes(k)
    const list: Col[] = [{ id: 'row', label: '행', kind: 'row', sortValue: (r) => r.row_index, render: (r) => String(r.row_index) }]
    for (const k of ['campaign', 'adset', 'ad', 'influencer'] as PerfTextKey[]) {
      if (!has(k)) continue
      list.push({
        id: k,
        label: PERF_COLUMN[k].label,
        kind: 'text',
        sortValue: (r) => (k === 'campaign' ? r.campaign_name : (r.data[k] ?? null)),
        render: (r) => (k === 'campaign' ? r.campaign_name : (r.data[k] ?? '-')),
      })
    }
    if (has('date_start') || has('date_end')) {
      list.push({
        id: 'period',
        label: '기간',
        kind: 'period',
        sortValue: (r) => r.data.date_start ?? r.data.date_end ?? null,
        render: (r) => formatPeriod(r.data.date_start, r.data.date_end) ?? '-',
      })
    }
    const totals = sumMetrics(rows)
    const tc = computeMetrics(totals)
    const metricKeys = (['impressions', 'reach', 'clicks', 'spend', 'purchases', 'revenue', 'views', 'likes', 'comments', 'saves', 'shares'] as const).filter((k) => has(k))
    for (const k of metricKeys) {
      list.push({
        id: k,
        label: VALUE_LABEL[k],
        kind: 'value',
        hint: VALUE_HINT[k],
        sortValue: (r) => r.data[k] ?? null,
        render: (r) => formatValue(k, r.data[k] ?? null),
        total: formatValue(k, totals[k] ?? null),
      })
    }
    const derived: Array<[ValueKey, boolean]> = [
      ['ctr', has('clicks') && has('impressions')],
      ['cpc', has('spend') && has('clicks')],
      ['roas', has('revenue') && has('spend')],
    ]
    for (const [k, ok] of derived) {
      if (!ok) continue
      const key = k as 'ctr' | 'cpc' | 'roas'
      list.push({
        id: key,
        label: VALUE_LABEL[key],
        kind: 'value',
        hint: VALUE_HINT[key],
        sortValue: (r) => rowComputed(r.data)[key],
        render: (r) => formatValue(key, rowComputed(r.data)[key]),
        total: formatValue(key, tc[key]),
      })
    }
    return list
  }, [rows, columns])

  const sorted = useMemo(() => {
    if (!sort) return rows
    const col = cols.find((c) => c.id === sort.id)
    if (!col) return rows
    const dir = sort.dir === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
      const va = col.sortValue(a)
      const vb = col.sortValue(b)
      if (va === null && vb === null) return a.row_index - b.row_index
      if (va === null) return 1 // 빈 값은 항상 아래로
      if (vb === null) return -1
      const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'ko')
      return cmp === 0 ? a.row_index - b.row_index : cmp * dir
    })
  }, [rows, cols, sort])

  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE))
  const current = Math.min(page, pages)
  const pageRows = sorted.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE)

  function toggleSort(col: Col) {
    setPage(1)
    setSort((s) => {
      const first: 'asc' | 'desc' = col.kind === 'value' ? 'desc' : 'asc'
      if (!s || s.id !== col.id) return { id: col.id, dir: first }
      if (s.dir === first) return { id: col.id, dir: first === 'asc' ? 'desc' : 'asc' }
      return null // 세 번째 누르면 원래 순서(행 번호)
    })
  }

  const stickyId = cols.find((c) => c.id === 'campaign') ? 'campaign' : null

  return (
    <Card>
      <CardHeader
        title="행별 데이터"
        description={`인식한 열만 보여 줘요. ${filterLabel ? `${filterLabel} · ` : ''}${formatNumber(rows.length)}행 · 머리글을 누르면 정렬해요.`}
      />
      <div className="scrollbar-thin max-h-[640px] overflow-auto" tabIndex={0} aria-label="행별 성과 데이터 표 (가로·세로로 스크롤할 수 있어요)">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              {cols.map((c) => {
                const active = sort?.id === c.id
                const Icon = !active ? ArrowUpDown : sort!.dir === 'asc' ? ArrowUp : ArrowDown
                const right = c.kind === 'value' || c.kind === 'row'
                return (
                  <th
                    key={c.id}
                    scope="col"
                    aria-sort={active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                    className={cn(
                      'sticky top-0 z-20 whitespace-nowrap border-b border-line bg-slate-50 px-3 py-2 text-xs font-medium text-ink-2 first:pl-5 last:pr-5',
                      right ? 'text-right' : 'text-left',
                      c.id === stickyId && 'left-0 z-30 shadow-[1px_0_0_0_var(--color-line)]',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort(c)}
                      title={c.hint}
                      className={cn('inline-flex items-center gap-1 rounded hover:text-ink', right && 'flex-row-reverse', active && 'text-ink')}
                    >
                      {c.label}
                      <Icon className={cn('size-3', active ? 'text-brand-600' : 'text-ink-3')} aria-hidden />
                    </button>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {pageRows.map((r) => (
              <tr key={r.row_index} className="group">
                {cols.map((c) => {
                  const text = c.render(r)
                  return (
                    <td
                      key={c.id}
                      title={c.kind === 'text' ? text : undefined}
                      className={cn(
                        'border-b border-line bg-white px-3 py-2.5 align-middle first:pl-5 last:pr-5 group-hover:bg-slate-50',
                        c.kind === 'value' && 'tabular whitespace-nowrap text-right text-ink',
                        c.kind === 'row' && 'tabular whitespace-nowrap text-right text-xs text-ink-3',
                        c.kind === 'period' && 'tabular whitespace-nowrap text-[13px] text-ink-2',
                        c.kind === 'text' && 'text-ink',
                        c.id === stickyId && 'sticky left-0 z-10 font-medium shadow-[1px_0_0_0_var(--color-line)]',
                        text === '-' && 'text-ink-3',
                      )}
                    >
                      {c.kind === 'text' ? (
                        // 긴 이름은 두 줄까지 — 앞부분이 같은 캠페인 이름도 끝까지 구분되게
                        <span className={cn('line-clamp-2 min-w-24 whitespace-normal leading-snug', c.id === stickyId ? 'w-32 sm:w-56 xl:w-64' : 'w-40 sm:w-56 xl:w-64')}>{text}</span>
                      ) : (
                        text
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              {cols.map((c, i) => (
                <td
                  key={c.id}
                  className={cn(
                    'sticky bottom-0 z-20 whitespace-nowrap border-t border-line-strong bg-slate-50 px-3 py-2.5 text-[13px] font-semibold text-ink first:pl-5 last:pr-5',
                    c.kind === 'value' && 'tabular text-right',
                    c.id === stickyId && 'left-0 z-30 shadow-[1px_0_0_0_var(--color-line)]',
                  )}
                >
                  {c.kind === 'value'
                    ? c.total
                    : c.id === stickyId || (!stickyId && i === 1)
                      ? `합계 · ${formatNumber(rows.length)}행`
                      : ''}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      <Pagination page={current} pageSize={PAGE_SIZE} total={sorted.length} onChange={setPage} />
    </Card>
  )
}
