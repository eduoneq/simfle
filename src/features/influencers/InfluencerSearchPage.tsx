/**
 * /admin/influencers — 인플루언서 DB 최소 검색·필터 + 채널 분류(이름은 shared/domain 의 CHANNEL_TYPE_LABEL)
 * 구성: 머리(분류 진행 막대·시트 가져오기) → 필터 바(핵심 3개 + 필터 더보기) → 결과 머리(건수·정렬·선택) → 카드/목록 → 일괄 작업 막대 → 프로필 서랍.
 *
 * 검수 기준
 *  - F02 조건에 맞는 목록이 나오고, 없는 경우는 빈 결과가 보인다.
 *  - F03 분류값이 목록에 남고 검색·필터에 반영된다.
 *  - 1440×900 첫 화면 조작 요소 40개 이하(docs/SIMFLE_UI.md 10장 7번).
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { FileUp, RotateCcw, X } from 'lucide-react'
import { CHANNEL_TYPES, CHANNEL_TYPE_LABEL, type ChannelType } from '../../../shared/domain'
import type { InfluencerSummary } from '../../../shared/influencers'
import { INFLUENCER_SORTS, INFLUENCER_SORT_LABEL } from '../../../shared/schemas'
import type { Influencer } from '../../../shared/types'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatNumber, formatRelative } from '@/lib/format'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button, LinkButton } from '@/components/ui/button'
import { Select } from '@/components/ui/form'
import { CountUp, Swap, riseStyle } from '@/components/ui/motion'
import { Card } from '@/components/ui/surface'
import { DemoBadge, EmptyState, ErrorAlert, LoadingBlock, PageHeader, Pagination, Skeleton, Spinner } from '@/components/ui/feedback'
import { BulkActionBar } from './BulkActions'
import { FilterBar } from './FilterBar'
import { InfluencerDrawer } from './InfluencerDrawer'
import { InfluencerGrid, InfluencerTable } from './InfluencerResults'
import { describeFilters, fetchInfluencerSummary, fetchInfluencers, influencerKeys, useInfluencerFilters, type FilterKey } from './data'

/** 분류 막대 색 — 파랑 한 가지의 진하기로만(보라·청록 같은 다른 색을 섞지 않음) */
const SEGMENT_STYLE: Record<ChannelType, string> = {
  brand_collab: 'bg-brand-600',
  general_upload: 'bg-brand-300',
  unclassified: 'bg-slate-200',
}

/** 채널 분류 현황 — DB 전체 기준(필터와 무관). 고르는 것은 아래 분류 탭이 합니다(같은 버튼을 두 번 두지 않음). */
function ClassificationOverview({ summary, error, onRetry }: { summary?: InfluencerSummary; error?: unknown; onRetry: () => void }) {
  if (!summary && error) return <ErrorAlert error={error} title="채널 분류 현황을 불러오지 못했어요" onRetry={onRetry} className="max-w-2xl" />
  if (!summary) {
    return (
      <div className="max-w-xl space-y-2" aria-hidden>
        <Skeleton className="h-4 w-64" />
        <Skeleton className="h-2 w-full rounded-full" />
      </div>
    )
  }
  const pct = summary.total ? Math.round((summary.classified / summary.total) * 100) : 0
  const segments = CHANNEL_TYPES.filter((t) => summary.channel_type[t] > 0)
  return (
    <div className="max-w-xl">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-[13px] text-ink-2">
          채널 분류 <CountUp value={pct} format={(n) => `${Math.round(n)}%`} className="font-semibold text-ink" />
          <span className="ml-1.5">
            · {formatNumber(summary.total)}명 중 <Swap value={summary.classified}>{formatNumber(summary.classified)}</Swap>명 분류
          </span>
        </p>
        {summary.last_classified_at && <p className="text-xs text-ink-3">마지막 분류 {formatRelative(summary.last_classified_at)}</p>}
      </div>
      <div
        className="mt-2 flex h-2 gap-0.5 overflow-hidden rounded-full bg-slate-100"
        role="img"
        aria-label={CHANNEL_TYPES.map((t) => `${CHANNEL_TYPE_LABEL[t]} ${summary.channel_type[t]}명`).join(', ')}
      >
        {/* 막대는 너비를 정해 두고 scaleX 로만 채웁니다(sf-fill, 너비 애니메이션 없음). */}
        {summary.total > 0 &&
          segments.map((t, i) => (
            <span key={t} className={cn('sf-fill h-full', SEGMENT_STYLE[t])} style={{ width: `${(summary.channel_type[t] / summary.total) * 100}%`, ['--i' as string]: i }} />
          ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
        {CHANNEL_TYPES.map((t) => (
          <li key={t} className="inline-flex items-center gap-1.5">
            <span className={cn('size-2 rounded-full', SEGMENT_STYLE[t])} aria-hidden />
            {CHANNEL_TYPE_LABEL[t]}
            <span className="tabular font-medium text-ink">{formatNumber(summary.channel_type[t])}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function InfluencerSearchPage() {
  usePageTitle('인플루언서 검색')
  const sortId = useId()
  const f = useInfluencerFilters()
  const resultsRef = useRef<HTMLElement>(null)

  const list = useQuery({
    queryKey: influencerKeys.list(f.apiQuery),
    queryFn: ({ signal }) => fetchInfluencers(f.apiQuery, signal),
    placeholderData: keepPreviousData,
  })
  const summary = useQuery({ queryKey: influencerKeys.summary, queryFn: fetchInfluencerSummary })

  /* 선택 — 페이지·필터를 넘나들며 유지하고, 선택할 때의 정보를 함께 기억합니다(일괄 분류 안내용). */
  const [selection, setSelection] = useState<Map<number, Influencer>>(() => new Map())
  const items = useMemo(() => list.data?.items ?? [], [list.data])
  const isSelected = useCallback((id: number) => selection.has(id), [selection])
  const toggle = useCallback((inf: Influencer) => {
    setSelection((prev) => {
      const next = new Map(prev)
      if (next.has(inf.id)) next.delete(inf.id)
      else next.set(inf.id, inf)
      return next
    })
  }, [])
  const allOnPage = items.length > 0 && items.every((i) => selection.has(i.id))
  const toggleAllOnPage = useCallback(() => {
    setSelection((prev) => {
      const next = new Map(prev)
      const every = items.length > 0 && items.every((i) => next.has(i.id))
      for (const i of items) {
        if (every) next.delete(i.id)
        else next.set(i.id, i)
      }
      return next
    })
  }, [items])
  // 목록이 새로 오면 선택해 둔 사람의 정보도 최신으로 맞춥니다.
  useEffect(() => {
    setSelection((prev) => {
      if (!prev.size) return prev
      let changed = false
      const next = new Map(prev)
      for (const i of items) {
        if (next.has(i.id) && next.get(i.id) !== i) {
          next.set(i.id, i)
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [items])
  const selected = useMemo(() => [...selection.values()], [selection])
  const hiddenCount = selected.filter((s) => !items.some((i) => i.id === s.id)).length

  /* 페이지가 줄어 현재 페이지가 비면 마지막 페이지로 */
  const data = list.data
  const { page, setPage } = f
  useEffect(() => {
    if (!data || list.isPlaceholderData || data.page !== page) return
    const last = Math.max(1, Math.ceil(data.total / data.page_size))
    if (data.items.length === 0 && data.total > 0 && page > last) setPage(last, { replace: true })
  }, [data, list.isPlaceholderData, page, setPage])

  const goPage = (p: number) => {
    f.setPage(p)
    resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const chips = describeFilters(f.values)
  const removeChip = (key: FilterKey | 'followers') =>
    key === 'followers' ? f.setFilters({ min_followers: null, max_followers: null }) : f.setFilters({ [key]: null })

  const validationError = list.error instanceof ApiError && list.error.status === 422
  const profileInitial = f.profileId ? (items.find((i) => i.id === f.profileId) ?? selection.get(f.profileId)) : undefined

  return (
    <div className={cn('space-y-5', selected.length > 0 && 'pb-24')}>
      {/* 머리글 + 분류 현황. 시트 가져오기는 메뉴에서 빠져 이 화면 머리에서 엽니다. */}
      <div className="sf-rise space-y-4">
        <PageHeader
          title="인플루언서 검색"
          actions={
            <LinkButton to="/admin/import" variant="outline" icon={<FileUp className="size-4" />}>
              시트 가져오기
            </LinkButton>
          }
        />
        <ClassificationOverview summary={summary.data} error={summary.error} onRetry={() => summary.refetch()} />
        {summary.data && summary.data.sample > 0 && (
          <p className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
            <DemoBadge label="샘플" title="화면 확인용 가상 인플루언서예요. 실제 사람이 아니에요." />
            <span>{formatNumber(summary.data.sample)}명은 화면 확인용 샘플이에요. 검색·필터·분류 저장은 실제로 동작해요.</span>
          </p>
        )}
      </div>

      <div className="sf-rise" style={riseStyle(1)}>
        <FilterBar
          values={f.values}
          sort={f.sort}
          facets={list.data?.facets}
          hasFilters={f.hasFilters}
          view={f.view}
          onChange={f.setFilters}
          onReset={f.reset}
          onView={f.setView}
        />
      </div>

      <section ref={resultsRef} aria-label="검색 결과" className="sf-rise scroll-mt-20 space-y-3" style={riseStyle(2)}>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <p className="text-sm text-ink-2" aria-live="polite">
              {list.data ? (
                <>
                  {f.hasFilters ? '조건에 맞는 인플루언서 ' : '전체 인플루언서 '}
                  <strong className="tabular font-semibold text-ink">{formatNumber(list.data.total)}</strong>명
                </>
              ) : list.isError ? (
                '목록을 불러오지 못했어요'
              ) : (
                <span className="sr-only">불러오는 중</span>
              )}
            </p>
            {list.isFetching && list.data && <Spinner className="text-xs" />}
            {chips.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => removeChip(c.key)}
                className="inline-flex max-w-[16rem] items-center gap-1 rounded-full border border-line bg-white py-0.5 pl-2.5 pr-1.5 text-xs text-ink-2 hover:border-line-strong hover:text-ink"
                aria-label={`${c.label} 조건 지우기`}
              >
                <span className="truncate">{c.label}</span>
                <X className="size-3 shrink-0 text-ink-3" aria-hidden />
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor={sortId} className="text-xs font-medium text-ink-2">
              정렬
            </label>
            <Select id={sortId} value={f.sort} onChange={(e) => f.setFilters({ sort: e.target.value })} className="w-40">
              {INFLUENCER_SORTS.map((s) => (
                <option key={s} value={s}>
                  {INFLUENCER_SORT_LABEL[s]}
                </option>
              ))}
            </Select>
            {items.length > 0 && (
              <Button variant="ghost" size="sm" onClick={toggleAllOnPage}>
                {allOnPage ? '이 페이지 선택 해제' : `이 페이지 ${items.length}명 선택`}
              </Button>
            )}
          </div>
        </div>

        {list.isError && !list.data ? (
          <Card className="p-5">
            <ErrorAlert error={list.error} title={validationError ? '검색 조건을 확인해 주세요' : '인플루언서 목록을 불러오지 못했어요'} onRetry={validationError ? undefined : () => list.refetch()} />
            {validationError && (
              <div className="mt-3 flex justify-end">
                <Button variant="outline" size="sm" icon={<RotateCcw className="size-3.5" />} onClick={f.reset}>
                  필터 초기화
                </Button>
              </div>
            )}
          </Card>
        ) : !list.data ? (
          <LoadingBlock label="인플루언서 목록을 불러오는 중…" className="py-0" />
        ) : list.data.items.length === 0 ? (
          <Card>
            <EmptyState
              illustration="magnifierCards"
              title="조건에 맞는 인플루언서가 없어요"
              description={f.hasFilters ? '검색어를 줄이거나 필터를 바꿔 보세요. 분류 탭과 필터 옆 숫자로 다른 조건의 인원을 미리 볼 수 있어요.' : '시트로 인플루언서를 가져오면 여기에 보여요.'}
              action={
                f.hasFilters ? (
                  <Button variant="outline" icon={<RotateCcw className="size-4" />} onClick={f.reset}>
                    필터 초기화
                  </Button>
                ) : (
                  <LinkButton to="/admin/import" variant="outline" icon={<FileUp className="size-4" />}>
                    시트 가져오기
                  </LinkButton>
                )
              }
            />
          </Card>
        ) : (
          <div className={cn('transition-opacity', list.isPlaceholderData && 'opacity-60')}>
            {list.isError && <ErrorAlert error={list.error} className="mb-3" onRetry={() => list.refetch()} title="최신 목록을 불러오지 못했어요" />}
            {f.view === 'list' ? (
              <InfluencerTable
                items={list.data.items}
                sort={f.sort}
                onSort={(s) => f.setFilters({ sort: s })}
                isSelected={isSelected}
                onToggle={toggle}
                onToggleAll={toggleAllOnPage}
                onOpen={(inf) => f.setProfile(inf.id)}
              />
            ) : (
              <InfluencerGrid items={list.data.items} isSelected={isSelected} selecting={selected.length > 0} onToggle={toggle} onOpen={(inf) => f.setProfile(inf.id)} />
            )}
          </div>
        )}

        {list.data && list.data.total > list.data.page_size && (
          <div className="rounded-2xl border border-line bg-white shadow-card">
            <Pagination page={list.data.page} pageSize={list.data.page_size} total={list.data.total} onChange={goPage} />
          </div>
        )}
      </section>

      <BulkActionBar
        selected={selected}
        hiddenCount={hiddenCount}
        onClear={() => setSelection(new Map())}
        onDeselect={(ids) =>
          setSelection((prev) => {
            const next = new Map(prev)
            for (const id of ids) next.delete(id)
            return next
          })
        }
      />

      <InfluencerDrawer id={f.profileId} initial={profileInitial} onClose={() => f.setProfile(null)} />
    </div>
  )
}
