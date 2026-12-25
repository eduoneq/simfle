/**
 * 인플루언서 선택 모달 (담당: 인플루언서 기능) — 캠페인 "인플루언서 추가"에서 씁니다.
 * 검색어·카테고리·채널 분류로 좁혀 여러 명을 고르고, 확인하면 onConfirm(ids) 를 부릅니다.
 * 이미 참여 중인 사람(excludeIds)은 "참여 중"으로 보여 주되 고를 수 없습니다.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { CHANNEL_TYPES, CHANNEL_TYPE_LABEL, INFLUENCER_CATEGORIES } from '../../../shared/domain'
import type { Influencer } from '../../../shared/types'
import { cn } from '@/lib/cn'
import { formatCompact, formatNumber, formatPercent } from '@/lib/format'
import { ChannelTypeBadge, PlatformLabel } from '@/components/status'
import { Button } from '@/components/ui/button'
import { Field, SearchInput, Select } from '@/components/ui/form'
import { Modal } from '@/components/ui/overlay'
import { Avatar, Badge } from '@/components/ui/surface'
import { EmptyState, ErrorAlert, LoadingBlock, Spinner } from '@/components/ui/feedback'
import { SampleBadge } from './bits'
import { fetchInfluencers, influencerKeys, isCategory, useDebouncedValue } from './data'

export interface InfluencerPickerProps {
  open: boolean
  onClose: () => void
  /** 선택 확정 시 호출 — 선택한 인플루언서 id 목록 */
  onConfirm: (ids: number[]) => void | Promise<void>
  /** 이미 참여 중이라 고를 수 없는 id */
  excludeIds?: number[]
  /** 처음 열 때 적용할 카테고리 필터 */
  defaultCategory?: string
  title?: string
  confirmLabel?: string
  loading?: boolean
}

const PICKER_PAGE_SIZE = 30
/** 캠페인 참여자 추가 API 가 한 번에 받는 최대 인원(shared/schemas participantsAddSchema) */
const MAX_PICK = 200

export function InfluencerPicker({
  open,
  onClose,
  onConfirm,
  excludeIds,
  defaultCategory,
  title = '인플루언서 선택',
  confirmLabel = '선택 완료',
  loading = false,
}: InfluencerPickerProps) {
  const ids = { q: useId(), category: useId(), channel: useId() }
  const initialCategory = defaultCategory && isCategory(defaultCategory) ? defaultCategory : ''
  const [q, setQ] = useState('')
  const [category, setCategory] = useState(initialCategory)
  const [channelType, setChannelType] = useState('')
  const [selected, setSelected] = useState<Map<number, Influencer>>(() => new Map())
  const debouncedQ = useDebouncedValue(q.trim(), 300)
  const excluded = useMemo(() => new Set(excludeIds ?? []), [excludeIds])

  // 열 때마다 처음 상태로
  useEffect(() => {
    if (open) {
      setQ('')
      setCategory(initialCategory)
      setChannelType('')
      setSelected(new Map())
    }
  }, [open, initialCategory])

  const query = { q: debouncedQ, category, channel_type: channelType, sort: 'followers_desc', page_size: PICKER_PAGE_SIZE }
  const list = useInfiniteQuery({
    queryKey: influencerKeys.picker(query),
    queryFn: ({ pageParam, signal }) => fetchInfluencers({ ...query, page: pageParam }, signal),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.page_size < last.total ? last.page + 1 : undefined),
    enabled: open,
  })

  const items = list.data?.pages.flatMap((p) => p.items) ?? []
  const total = list.data?.pages[0]?.total ?? 0
  const selectable = items.filter((i) => !excluded.has(i.id))
  const allVisibleSelected = selectable.length > 0 && selectable.every((i) => selected.has(i.id))

  function toggle(inf: Influencer) {
    if (excluded.has(inf.id)) return
    setSelected((prev) => {
      const next = new Map(prev)
      if (next.has(inf.id)) next.delete(inf.id)
      else next.set(inf.id, inf)
      return next
    })
  }

  function toggleVisible() {
    setSelected((prev) => {
      const next = new Map(prev)
      for (const i of selectable) {
        if (allVisibleSelected) next.delete(i.id)
        else next.set(i.id, i)
      }
      return next
    })
  }

  const count = selected.size

  /** 확인을 빠르게 두 번 눌러도 onConfirm 은 한 번만 부릅니다(부모의 loading 은 다음 렌더에야 반영됩니다). */
  const confirming = useRef(false)
  async function confirm() {
    if (confirming.current || count === 0 || count > MAX_PICK || loading) return
    confirming.current = true
    try {
      await onConfirm([...selected.keys()])
    } catch {
      // 실패 사유는 부른 화면이 보여 줍니다.
    } finally {
      confirming.current = false
    }
  }

  // 부모가 매번 새 onClose 를 넘겨도 Modal 에는 같은 함수를 넘깁니다(포커스가 튀지 않게).
  const loadingRef = useRef(loading)
  loadingRef.current = loading
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const close = useCallback(() => {
    if (!loadingRef.current) onCloseRef.current()
  }, [])

  return (
    <Modal
      open={open}
      onClose={close}
      size="lg"
      title={title}
      description="검색어·카테고리·채널 분류로 좁혀 여러 명을 고를 수 있어요. 이미 참여 중인 사람은 고를 수 없어요."
      footer={
        <>
          <div className="mr-auto flex min-w-0 items-center gap-2 text-[13px] text-ink-2" aria-live="polite">
            <span>
              <strong className="tabular font-semibold text-ink">{count}</strong>명 선택
            </span>
            {count > MAX_PICK && <span className="font-medium text-rose-700">한 번에 {MAX_PICK}명까지 추가할 수 있어요</span>}
            {count > 0 && (
              <button type="button" onClick={() => setSelected(new Map())} className="text-xs font-medium text-brand-700 hover:underline">
                선택 해제
              </button>
            )}
          </div>
          <Button variant="outline" onClick={onClose} disabled={loading}>
            취소
          </Button>
          <Button onClick={() => void confirm()} disabled={count === 0 || count > MAX_PICK} loading={loading}>
            {count > 0 ? `${confirmLabel} (${count}명)` : confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_10rem]">
          <Field label="검색어" htmlFor={ids.q} className="col-span-2 sm:col-span-1">
            <SearchInput id={ids.q} value={q} onChange={(e) => setQ(e.target.value)} placeholder="채널 아이디·이름·태그·브랜드" autoComplete="off" data-autofocus />
          </Field>
          <Field label="카테고리" htmlFor={ids.category}>
            <Select id={ids.category} value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">전체</option>
              {INFLUENCER_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="채널 분류" htmlFor={ids.channel}>
            <Select id={ids.channel} value={channelType} onChange={(e) => setChannelType(e.target.value)}>
              <option value="">전체</option>
              {CHANNEL_TYPES.map((t) => (
                <option key={t} value={t}>
                  {CHANNEL_TYPE_LABEL[t]}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="flex items-center justify-between gap-2 text-xs text-ink-2">
          <span className="inline-flex items-center gap-2">
            {list.data ? (
              <span>
                조건에 맞는 <strong className="tabular text-ink">{formatNumber(total)}</strong>명
              </span>
            ) : (
              <span className="sr-only">불러오는 중</span>
            )}
            {list.isFetching && list.data && <Spinner />}
          </span>
          {selectable.length > 0 && (
            <button type="button" onClick={toggleVisible} className="font-medium text-brand-700 hover:underline">
              {allVisibleSelected ? '보이는 사람 선택 해제' : `보이는 ${selectable.length}명 모두 선택`}
            </button>
          )}
        </div>

        {list.isError ? (
          <ErrorAlert error={list.error} title="인플루언서 목록을 불러오지 못했어요" onRetry={() => list.refetch()} />
        ) : !list.data ? (
          <LoadingBlock label="인플루언서 목록을 불러오는 중…" className="py-0" />
        ) : items.length === 0 ? (
          <EmptyState
            compact
            illustration="magnifierCards"
            title="조건에 맞는 인플루언서가 없어요"
            description="검색어를 줄이거나 카테고리·분류를 바꿔 보세요."
            action={
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setQ('')
                  setCategory('')
                  setChannelType('')
                }}
              >
                조건 지우기
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line" aria-label="선택할 인플루언서">
            {items.map((inf) => {
              const isExcluded = excluded.has(inf.id)
              const checked = selected.has(inf.id)
              return (
                <li key={inf.id}>
                  <label
                    className={cn(
                      'flex items-center gap-3 px-3 py-2.5 transition-colors',
                      isExcluded ? 'cursor-not-allowed bg-slate-50/70' : 'cursor-pointer hover:bg-slate-50',
                      checked && 'bg-brand-50 hover:bg-brand-50',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked || isExcluded}
                      disabled={isExcluded}
                      onChange={() => toggle(inf)}
                      className="size-4 shrink-0 cursor-pointer rounded border-line-strong accent-brand-600 disabled:cursor-not-allowed"
                      aria-label={`${inf.display_name} ${inf.handle}${isExcluded ? ' (참여 중)' : ''}`}
                    />
                    <Avatar name={inf.display_name} seed={inf.handle} size="sm" />
                    <div className={cn('min-w-0 flex-1', isExcluded && 'opacity-60')}>
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-ink">{inf.display_name}</span>
                        {inf.is_sample && <SampleBadge />}
                      </div>
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-ink-2">
                        <span className="truncate">{inf.handle}</span>
                        <PlatformLabel platform={inf.platform} className="text-xs" />
                        <span className="text-ink-3">{inf.category}</span>
                      </div>
                    </div>
                    <div className={cn('hidden shrink-0 text-right sm:block', isExcluded && 'opacity-60')}>
                      <p className="tabular text-[13px] font-semibold text-ink">{formatCompact(inf.followers)}</p>
                      <p className="tabular text-xs text-ink-3">참여율 {formatPercent(inf.engagement_rate)}</p>
                    </div>
                    <div className="shrink-0">{isExcluded ? <Badge tone="neutral">참여 중</Badge> : <ChannelTypeBadge type={inf.channel_type} />}</div>
                  </label>
                </li>
              )
            })}
          </ul>
        )}

        {list.hasNextPage && (
          <div className="flex justify-center">
            <Button variant="outline" size="sm" onClick={() => list.fetchNextPage()} loading={list.isFetchingNextPage}>
              더 보기 ({formatNumber(total - items.length)}명 남음)
            </Button>
          </div>
        )}
      </div>
    </Modal>
  )
}
