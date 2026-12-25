/**
 * 묶음별 성과 차트 — 가로 막대(긴 한국어 캠페인·광고 이름이 잘 보이도록).
 *  - 축은 하나만 씁니다(단위가 다른 노출·클릭을 한 차트에 겹치지 않음). 지출·매출은 같은 원화 단위라 나란히 비교합니다.
 *  - 색: 지출·매출은 토큰 --color-spend · --color-revenue(src/index.css)만 씁니다. 마우스를 올린 묶음의 바탕은 --color-brand-50.
 *  - 툴팁은 값을 먼저, 이름을 뒤에. 같은 값은 "표" 보기로도 볼 수 있습니다.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import {
  PERF_COLUMN,
  groupRows,
  type PerfComputed,
  type PerfRow,
  type PerfTextKey,
  type PerfTotals,
} from '../../../shared/performance'
import { Select } from '@/components/ui/form'
import { Card, CardHeader, Table, TableWrap, Tabs, Td, Th, Tr } from '@/components/ui/surface'
import { formatNumber } from '@/lib/format'
import { formatTick, formatValue, valueOf, VALUE_LABEL, type ValueKey } from './metrics'

const BLUE = 'var(--color-spend)'
const ORANGE = 'var(--color-revenue)'
const GRID = 'var(--color-line)'
const INK_2 = 'var(--color-ink-2)'
const INK_3 = 'var(--color-ink-3)'
/** 차트에 그리는 최대 막대 묶음 수 — 나머지는 '표' 보기에 모두 나옵니다("그 외" 막대 하나가 다른 막대를 눌러 보이게 하지 않도록). */
const TOP_N = 10

export type ChartMetric = 'spend_revenue' | ValueKey

const METRIC_ORDER: ValueKey[] = ['impressions', 'reach', 'clicks', 'ctr', 'spend', 'cpc', 'purchases', 'revenue', 'roas', 'views', 'engagements', 'likes', 'comments', 'saves', 'shares']

export function chartMetricOptions(present: Set<ValueKey>): Array<{ key: ChartMetric; label: string }> {
  const out: Array<{ key: ChartMetric; label: string }> = []
  if (present.has('spend') && present.has('revenue')) out.push({ key: 'spend_revenue', label: '지출 · 매출 비교' })
  for (const k of METRIC_ORDER) if (present.has(k)) out.push({ key: k, label: VALUE_LABEL[k] })
  return out
}

export function defaultChartMetric(present: Set<ValueKey>): ChartMetric {
  const opts = chartMetricOptions(present)
  for (const k of ['spend_revenue', 'impressions', 'views', 'engagements'] as const) if (opts.some((o) => o.key === k)) return k
  return opts[0]?.key ?? 'impressions'
}

interface Datum {
  name: string
  row_count: number
  totals: PerfTotals
  computed: PerfComputed
  value: number | null
  spend: number | null
  revenue: number | null
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0))
    ro.observe(el)
    setWidth(el.getBoundingClientRect().width)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

/** 대략적인 글자 폭(12px 기준)으로 잘라 말줄임표를 붙입니다. */
function truncateToWidth(text: string, maxPx: number): string {
  const w = (ch: string) => (/[ᄀ-ᇿ㄰-㆏가-힣　-鿿＀-￯]/.test(ch) ? 12 : /\s/.test(ch) ? 3.5 : /[A-Z@%#&]/.test(ch) ? 8 : 6.6)
  let total = 0
  const chars = [...text]
  for (let i = 0; i < chars.length; i++) {
    total += w(chars[i])
    if (total > maxPx) return `${chars.slice(0, Math.max(1, i - 1)).join('').trimEnd()}…`
  }
  return text
}

interface TickProps {
  x?: number | string
  y?: number | string
  payload?: { value?: unknown }
}

function ChartTooltip({ active, payload, metric }: { active?: boolean; payload?: ReadonlyArray<{ payload?: Datum }>; metric: ChartMetric }) {
  const d = payload?.[0]?.payload
  if (!active || !d) return null
  const row = (color: string, label: string, value: string) => (
    <div className="flex items-center gap-2">
      <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
      <span className="tabular font-semibold text-ink">{value}</span>
      <span className="text-ink-2">{label}</span>
    </div>
  )
  return (
    <div className="max-w-[280px] rounded-xl border border-line bg-white px-3 py-2.5 text-xs shadow-pop">
      <p className="mb-1.5 break-words text-xs font-medium text-ink-2">{d.name}</p>
      <div className="space-y-1">
        {metric === 'spend_revenue' ? (
          <>
            {row(BLUE, '지출', formatValue('spend', d.spend))}
            {row(ORANGE, '매출', formatValue('revenue', d.revenue))}
            <p className="pt-0.5 text-ink-2">
              ROAS <span className="tabular font-semibold text-ink">{formatValue('roas', d.computed.roas)}</span>
            </p>
          </>
        ) : (
          row(BLUE, VALUE_LABEL[metric], formatValue(metric, d.value))
        )}
      </div>
      <p className="mt-1.5 text-xs text-ink-3">{formatNumber(d.row_count)}행</p>
    </div>
  )
}

const DIM_LABEL: Record<PerfTextKey, string> = { campaign: '캠페인', adset: '광고 세트', ad: '광고', influencer: '인플루언서' }

export function PerfChartCard({
  rows,
  dims,
  dim,
  onDimChange,
  metric,
  onMetricChange,
  present,
}: {
  rows: readonly PerfRow[]
  /** 이 파일에 있는 묶음 열 */
  dims: PerfTextKey[]
  dim: PerfTextKey
  onDimChange: (d: PerfTextKey) => void
  metric: ChartMetric
  onMetricChange: (m: ChartMetric) => void
  present: Set<ValueKey>
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const [wrapRef, width] = useWidth<HTMLDivElement>()
  const options = chartMetricOptions(present)
  const sortKey: ValueKey = metric === 'spend_revenue' ? 'spend' : metric

  const all = useMemo<Datum[]>(() => {
    return groupRows(rows, dim)
      .map((g) => ({ ...g, sortValue: valueOf(sortKey, g.totals, g.computed) ?? -Infinity }))
      .sort((a, b) => b.sortValue - a.sortValue)
      .map((g) => ({
        name: g.name,
        row_count: g.row_count,
        totals: g.totals,
        computed: g.computed,
        value: metric === 'spend_revenue' ? null : valueOf(metric, g.totals, g.computed),
        spend: g.totals.spend ?? null,
        revenue: g.totals.revenue ?? null,
      }))
  }, [rows, dim, metric, sortKey])
  const data = all.slice(0, TOP_N)
  const hidden = all.length - data.length

  const pair = metric === 'spend_revenue'
  const axisKey: ValueKey = pair ? 'spend' : metric
  // 좁은 화면: 이름을 막대 위에 한 줄로(앞부분이 같은 긴 이름도 구분되게), 넓은 화면: 왼쪽 축에.
  const narrow = width > 0 && width < 560
  const yWidth = narrow ? 0 : Math.round(Math.min(220, Math.max(92, width * 0.3)))
  const band = narrow ? (pair ? 64 : 50) : pair ? 44 : 32
  const height = Math.max(150, data.length * band + 36)
  const nameLabel = (props: { x?: number | string; y?: number | string; index?: number }) => {
    const d = data[Number(props.index)]
    if (!d) return <g />
    return (
      <text x={Number(props.x ?? 0)} y={Number(props.y ?? 0) - 6} fill={INK_2} fontSize={12}>
        <title>{d.name}</title>
        {truncateToWidth(d.name, Math.max(80, width - 48))}
      </text>
    )
  }
  const title = `${DIM_LABEL[dim]}별 ${pair ? '지출 · 매출' : VALUE_LABEL[metric]}`

  return (
    <Card>
      <CardHeader
        title={title}
        description={
          hidden > 0
            ? `${pair ? '지출' : VALUE_LABEL[metric]} 큰 순서로 상위 ${TOP_N}개만 그렸어요. 전체 ${formatNumber(all.length)}개는 '표'에서 볼 수 있어요.`
            : pair
              ? '지출 큰 순서예요. 막대에 마우스를 올리면 ROAS도 보여요.'
              : `${VALUE_LABEL[metric]} 큰 순서예요.`
        }
        actions={
          <Tabs<'chart' | 'table'>
            size="sm"
            value={view}
            onChange={setView}
            items={[
              { key: 'chart', label: '차트' },
              { key: 'table', label: '표' },
            ]}
          />
        }
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-line px-5 py-3">
        {dims.length > 1 && (
          <div className="flex min-w-0 items-center gap-2">
            <span className="text-xs font-medium text-ink-2">기준</span>
            <Tabs<PerfTextKey> size="sm" value={dim} onChange={onDimChange} items={dims.map((d) => ({ key: d, label: DIM_LABEL[d] }))} />
          </div>
        )}
        <div className="flex min-w-0 items-center gap-2">
          <label htmlFor="perf-chart-metric" className="text-xs font-medium text-ink-2">
            지표
          </label>
          <Select id="perf-chart-metric" className="w-44" value={metric} onChange={(e) => onMetricChange(e.target.value as ChartMetric)}>
            {options.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
        {pair && view === 'chart' && (
          <div className="flex items-center gap-3 text-xs text-ink-2 sm:ml-auto" aria-label="범례">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ background: BLUE }} aria-hidden />
              지출
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ background: ORANGE }} aria-hidden />
              매출
            </span>
          </div>
        )}
      </div>

      {view === 'chart' ? (
        <div ref={wrapRef} className="px-2 pb-3 pt-4 sm:px-4">
          <p className="sr-only">
            {title} 차트. 같은 값을 표로 보려면 위의 표 보기를 눌러 주세요.
          </p>
          {width > 0 && (
            <ResponsiveContainer width="100%" height={height}>
              <BarChart data={data} layout="vertical" margin={{ top: 0, right: narrow ? 16 : 20, bottom: 0, left: narrow ? 14 : 4 }} barCategoryGap={pair ? 10 : 8} barGap={2}>
                <CartesianGrid horizontal={false} stroke={GRID} />
                <XAxis
                  type="number"
                  tickFormatter={(v: number) => formatTick(axisKey, v)}
                  tick={{ fill: INK_3, fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                  tickCount={5}
                  domain={[0, 'auto']}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  hide={narrow}
                  width={yWidth}
                  interval={0}
                  axisLine={false}
                  tickLine={false}
                  tick={(props: TickProps) => {
                    const label = String(props.payload?.value ?? '')
                    return (
                      <g transform={`translate(${props.x ?? 0},${props.y ?? 0})`}>
                        <title>{label}</title>
                        <text x={-8} y={0} dy={4} textAnchor="end" fill={INK_2} fontSize={12}>
                          {truncateToWidth(label, yWidth - 14)}
                        </text>
                      </g>
                    )
                  }}
                />
                <Tooltip cursor={{ fill: 'var(--color-brand-50)', fillOpacity: 0.6 }} content={(p) => <ChartTooltip active={p.active} payload={p.payload as ReadonlyArray<{ payload?: Datum }>} metric={metric} />} />
                {pair ? (
                  <>
                    <Bar dataKey="spend" name="지출" fill={BLUE} radius={[0, 4, 4, 0]} barSize={12} isAnimationActive={false} label={narrow ? nameLabel : undefined} />
                    <Bar dataKey="revenue" name="매출" fill={ORANGE} radius={[0, 4, 4, 0]} barSize={12} isAnimationActive={false} />
                  </>
                ) : (
                  <Bar dataKey="value" name={VALUE_LABEL[metric]} fill={BLUE} radius={[0, 4, 4, 0]} barSize={16} isAnimationActive={false} label={narrow ? nameLabel : undefined} />
                )}
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      ) : (
        <TableWrap>
          <Table>
            <thead>
              <tr>
                <Th>{DIM_LABEL[dim]}</Th>
                <Th className="text-right">행</Th>
                {pair ? (
                  <>
                    <Th className="text-right">지출</Th>
                    <Th className="text-right">매출</Th>
                    <Th className="text-right">ROAS</Th>
                  </>
                ) : (
                  <Th className="text-right">{VALUE_LABEL[metric]}</Th>
                )}
              </tr>
            </thead>
            <tbody>
              {all.map((d) => (
                <Tr key={d.name}>
                  <Td className="max-w-[360px]">
                    <span className="block truncate" title={d.name}>
                      {d.name}
                    </span>
                  </Td>
                  <Td className="tabular text-right text-ink-2">{formatNumber(d.row_count)}</Td>
                  {pair ? (
                    <>
                      <Td className="tabular whitespace-nowrap text-right">{formatValue('spend', d.spend)}</Td>
                      <Td className="tabular whitespace-nowrap text-right">{formatValue('revenue', d.revenue)}</Td>
                      <Td className="tabular whitespace-nowrap text-right">{formatValue('roas', d.computed.roas)}</Td>
                    </>
                  ) : (
                    <Td className="tabular whitespace-nowrap text-right">{formatValue(metric, d.value)}</Td>
                  )}
                </Tr>
              ))}
            </tbody>
          </Table>
        </TableWrap>
      )}
      <p className="border-t border-line px-5 py-2.5 text-xs text-ink-3">'{PERF_COLUMN[dim].label}' 열로 묶어 CSV에 적힌 값을 더했어요 · Meta 광고 계정에서 자동으로 받은 값이 아니에요.</p>
    </Card>
  )
}
