/**
 * 캠페인에 연결된 성과 CSV 목록 — 캠페인 상세 "성과" 탭에서 씁니다. (차트 라이브러리는 불러오지 않습니다)
 * 업로드끼리 기간이 겹칠 수 있어 합치지 않고, 가장 최근 파일의 합계를 요약으로 보여 줍니다.
 */
import { Link } from 'react-router'
import { ChevronRight, FileSpreadsheet, TriangleAlert, Upload } from 'lucide-react'
import { isSampleUpload, type PerformanceUploadListItem } from '../../../shared/performance'
import { LinkButton } from '@/components/ui/button'
import { DemoBadge, EmptyState, ErrorAlert, LoadingBlock } from '@/components/ui/feedback'
import { Badge } from '@/components/ui/surface'
import { formatNumber, formatRelative } from '@/lib/format'
import { usePerformanceUploads } from './api'
import { formatRange, formatStat, formatValue, presentValues, shortLabel, valueOf, VALUE_LABEL, type ValueKey } from './metrics'

function MiniTotals({ upload }: { upload: PerformanceUploadListItem }) {
  const present = presentValues(upload.totals, upload.computed)
  const tiles: Array<{ key: ValueKey; sub?: ValueKey }> = []
  const add = (key: ValueKey, sub?: ValueKey) => present.has(key) && tiles.length < 4 && tiles.push({ key, sub: sub && present.has(sub) ? sub : undefined })
  add('impressions', 'reach')
  add('clicks', 'ctr')
  add('spend', 'cpc')
  add('revenue', 'roas')
  add('views')
  add('engagements')
  add('purchases')
  if (!tiles.length) return null
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {tiles.map(({ key, sub }) => (
        <div key={key} className="min-w-0 rounded-xl border border-line bg-slate-50/60 px-3 py-2.5">
          <dt className="text-xs text-ink-2">{shortLabel(key)}</dt>
          <dd className="tabular mt-0.5 truncate text-lg font-semibold tracking-tight text-ink">{formatStat(key, valueOf(key, upload.totals, upload.computed)).text}</dd>
          {sub && (
            <dd className="truncate text-xs text-ink-2">
              {VALUE_LABEL[sub]} <span className="tabular font-medium text-ink">{formatValue(sub, valueOf(sub, upload.totals, upload.computed))}</span>
            </dd>
          )}
        </div>
      ))}
    </dl>
  )
}

export function UploadList({ campaignId }: { campaignId: number }) {
  const q = usePerformanceUploads(campaignId)
  const uploadHref = `/admin/performance?campaign_id=${campaignId}`

  if (q.isLoading) return <LoadingBlock label="성과 CSV 목록을 불러오는 중…" className="py-0" />
  if (q.error) return <ErrorAlert error={q.error} title="성과 CSV 목록을 불러오지 못했어요" onRetry={() => void q.refetch()} />

  const items = q.data?.items ?? []
  if (!items.length) {
    return (
      <EmptyState
        compact
        illustration="chartSheet"
        title="이 캠페인에 연결된 성과 CSV가 없어요"
        action={
          <LinkButton to={uploadHref} size="sm" variant="outline" icon={<Upload className="size-3.5" />}>
            CSV 올리기
          </LinkButton>
        }
      />
    )
  }

  const latest = items[0]
  const total = q.data?.total ?? items.length
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-[13px] text-ink-2">
          연결된 성과 CSV <span className="tabular font-semibold text-ink">{formatNumber(total)}</span>건
          {total > items.length ? ` (최근 ${formatNumber(items.length)}건 표시)` : ''} · 요약은 가장 최근 파일{' '}
          <span className="font-medium text-ink">'{latest.filename}'</span> 기준이에요.
        </p>
        <LinkButton to={uploadHref} size="sm" variant="outline" icon={<Upload className="size-3.5" />}>
          CSV 올리기
        </LinkButton>
      </div>
      <MiniTotals upload={latest} />
      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-white">
        {items.map((u) => {
          const range = formatRange(u.date_range)
          return (
            <li key={u.id}>
              <Link to={`/admin/performance/${u.id}`} className="flex items-center gap-3 px-3.5 py-3 hover:bg-slate-50">
                <FileSpreadsheet className="size-4 shrink-0 text-ink-3" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-sm font-medium text-ink">{u.filename}</span>
                    {isSampleUpload(u) && <DemoBadge label="샘플" title="화면 확인용 가상 데이터예요. 실제 광고 계정 값이 아니에요." />}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-ink-3">
                    {formatNumber(u.row_count)}행{range ? ` · ${range}` : ''} · {formatRelative(u.uploaded_at)} 올림
                  </p>
                </div>
                {u.warnings.length > 0 && (
                  <Badge tone="amber" title={u.warnings.join('\n')}>
                    <TriangleAlert className="size-3" aria-hidden />
                    <span className="sr-only sm:not-sr-only">경고</span> {u.warnings.length}
                  </Badge>
                )}
                <ChevronRight className="size-4 shrink-0 text-ink-3" aria-hidden />
              </Link>
            </li>
          )
        })}
      </ul>
      <p className="text-xs text-ink-3">Meta 광고 계정과 자동으로 잇지 않아요. 직접 올린 CSV에 적힌 값이에요.</p>
    </div>
  )
}
