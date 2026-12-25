/** 올린 파일 목록 — 파일·캠페인·행·기간·핵심 지표·인코딩·올린 시각·경고 */
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ChevronRight, FileSpreadsheet, TriangleAlert } from 'lucide-react'
import { encodingLabel, isSampleUpload, type PerformanceUploadListItem } from '../../../shared/performance'
import { Button } from '@/components/ui/button'
import { DemoBadge, EmptyState, ErrorAlert, LoadingBlock } from '@/components/ui/feedback'
import { Badge, Card, CardHeader, Table, TableWrap, Tabs, Td, Th, Tr } from '@/components/ui/surface'
import { formatDateTime, formatNumber, formatRelative } from '@/lib/format'
import { usePerformanceUploads } from './api'
import { formatRange, formatStat, presentValues, shortLabel, valueOf, type ValueKey } from './metrics'

type Filter = 'all' | 'linked' | 'unlinked'

/** 목록에 보여 줄 핵심 지표 2개 */
export function keyFigures(item: Pick<PerformanceUploadListItem, 'totals' | 'computed'>, max = 2): Array<{ key: ValueKey; label: string; value: string }> {
  const present = presentValues(item.totals, item.computed)
  const order: ValueKey[] = present.has('spend') ? ['spend', 'roas', 'revenue', 'impressions', 'ctr'] : ['impressions', 'clicks', 'ctr', 'views', 'engagements', 'reach', 'purchases']
  return order
    .filter((k) => present.has(k))
    .slice(0, max)
    .map((k) => ({ key: k, label: shortLabel(k), value: formatStat(k, valueOf(k, item.totals, item.computed)).text }))
}

/** 기간 칸 — 시작일과 종료일을 두 줄로 나눠 표가 1280 화면(본문 약 970px)에 들어가게 합니다. */
function PeriodCell({ range }: { range: PerformanceUploadListItem['date_range'] }) {
  const text = formatRange(range)
  if (!text) return <>-</>
  const [from, to] = text.split(' ~ ')
  if (!to) return <>{text}</>
  return (
    <>
      <span className="block">{from} ~</span>
      <span className="block">{to}</span>
    </>
  )
}

function SampleBadge() {
  return <DemoBadge label="샘플" title="화면 확인용 가상 데이터예요. 실제 광고 계정 값이 아니에요." />
}

export function UploadHistory() {
  const navigate = useNavigate()
  const q = usePerformanceUploads()
  const [filter, setFilter] = useState<Filter>('all')
  const items = q.data?.items ?? []
  const total = q.data?.total ?? items.length
  const linked = items.filter((u) => u.campaign_id !== null).length
  const shown = items.filter((u) => (filter === 'all' ? true : filter === 'linked' ? u.campaign_id !== null : u.campaign_id === null))

  return (
    <Card>
      <CardHeader
        title="올린 파일"
        description={
          total > items.length
            ? `최근에 올린 ${formatNumber(items.length)}건만 보여요(전체 ${formatNumber(total)}건). 필요 없는 파일을 지우면 이전 파일이 다시 보여요.`
            : '최근에 올린 순서예요. 파일을 누르면 캠페인별 성과를 자세히 봐요.'
        }
        actions={
          items.length > 0 ? (
            <Tabs<Filter>
              size="sm"
              value={filter}
              onChange={setFilter}
              items={[
                { key: 'all', label: '전체', count: items.length },
                { key: 'linked', label: '캠페인 연결', count: linked },
                { key: 'unlinked', label: '연결 안 함', count: items.length - linked },
              ]}
            />
          ) : undefined
        }
      />
      {q.isLoading ? (
        <LoadingBlock label="올린 파일 목록을 불러오는 중…" className="px-5" />
      ) : q.error ? (
        <div className="p-5">
          <ErrorAlert error={q.error} title="올린 파일 목록을 불러오지 못했어요" onRetry={() => void q.refetch()} />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          illustration="chartSheet"
          title="아직 올린 CSV가 없어요"
          description="올린 파일은 여기에 쌓여요."
          action={
            // 파일 고르기는 바로 위 올리기 카드의 파일 칸(#perf-file)을 엽니다.
            <Button variant="outline" size="sm" onClick={() => document.getElementById('perf-file')?.click()}>
              파일 고르기
            </Button>
          }
        />
      ) : shown.length === 0 ? (
        <EmptyState
          compact
          title={filter === 'linked' ? '캠페인에 연결된 파일이 없어요' : '연결하지 않은 파일이 없어요'}
          action={
            <Button variant="outline" size="sm" onClick={() => setFilter('all')}>
              전체 보기
            </Button>
          }
        />
      ) : (
        <>
          {/* 모바일: 카드 목록 */}
          <ul className="divide-y divide-line sm:hidden">
            {shown.map((u) => (
              <li key={u.id}>
                <Link to={`/admin/performance/${u.id}`} className="flex items-start gap-3 px-4 py-3.5 active:bg-slate-50">
                  <FileSpreadsheet className="mt-0.5 size-5 shrink-0 text-ink-3" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-ink">{u.filename}</span>
                      {isSampleUpload(u) && <SampleBadge />}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-ink-2">{u.campaign_name ?? '캠페인 연결 안 함'}</p>
                    <p className="mt-0.5 text-xs text-ink-3">
                      {formatNumber(u.row_count)}행 · {encodingLabel(u.encoding)} · {formatRelative(u.uploaded_at)}
                    </p>
                    <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-ink-2">
                      {keyFigures(u).map((f) => (
                        <span key={f.key}>
                          {f.label} <span className="tabular font-semibold text-ink">{f.value}</span>
                        </span>
                      ))}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-2">
                    {u.warnings.length > 0 && (
                      <Badge tone="amber">
                        <TriangleAlert className="size-3" aria-hidden />
                        {u.warnings.length}
                      </Badge>
                    )}
                    <ChevronRight className="size-4 text-ink-3" aria-hidden />
                  </div>
                </Link>
              </li>
            ))}
          </ul>

          {/* 태블릿·데스크톱: 표 */}
          <TableWrap className="hidden sm:block">
            <Table>
              <thead>
                <tr>
                  <Th>파일 · 인코딩</Th>
                  <Th>캠페인</Th>
                  <Th>기간</Th>
                  <Th className="text-right">행</Th>
                  <Th>핵심 지표</Th>
                  <Th>올린 시각</Th>
                  <Th className="text-right">경고</Th>
                </tr>
              </thead>
              <tbody>
                {shown.map((u) => (
                  <Tr key={u.id} interactive onClick={() => navigate(`/admin/performance/${u.id}`)}>
                    <Td className="max-w-[300px]">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <FileSpreadsheet className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
                        <div className="min-w-0">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <Link
                              to={`/admin/performance/${u.id}`}
                              onClick={(e) => e.stopPropagation()}
                              className="truncate font-medium text-ink hover:text-brand-700 hover:underline"
                              title={u.filename}
                            >
                              {u.filename}
                            </Link>
                            {isSampleUpload(u) && <SampleBadge />}
                          </div>
                          <p className="mt-0.5 text-xs text-ink-3">{encodingLabel(u.encoding)}</p>
                        </div>
                      </div>
                    </Td>
                    <Td className="max-w-[200px]">
                      {u.campaign_name ? (
                        <span className="line-clamp-2 leading-snug" title={u.campaign_name}>
                          {u.campaign_name}
                        </span>
                      ) : (
                        <span className="whitespace-nowrap text-ink-3">연결 안 함</span>
                      )}
                    </Td>
                    <Td className="tabular whitespace-nowrap text-[13px] text-ink-2">
                      <PeriodCell range={u.date_range} />
                    </Td>
                    <Td className="tabular whitespace-nowrap text-right">{formatNumber(u.row_count)}</Td>
                    <Td className="whitespace-nowrap text-[13px]">
                      <div className="flex flex-col gap-0.5">
                        {keyFigures(u).map((f) => (
                          <span key={f.key} className="text-ink-2">
                            {f.label} <span className="tabular font-semibold text-ink">{f.value}</span>
                          </span>
                        ))}
                      </div>
                    </Td>
                    <Td className="whitespace-nowrap text-[13px] text-ink-2">
                      {formatDateTime(u.uploaded_at)}
                      <span className="block text-xs text-ink-3">{u.uploaded_by}</span>
                    </Td>
                    <Td className="whitespace-nowrap text-right">
                      {u.warnings.length > 0 ? (
                        <Badge tone="amber" title={u.warnings.join('\n')}>
                          <TriangleAlert className="size-3" aria-hidden />
                          {u.warnings.length}건
                        </Badge>
                      ) : (
                        <span className="text-xs text-ink-3">없음</span>
                      )}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableWrap>
        </>
      )}
    </Card>
  )
}
