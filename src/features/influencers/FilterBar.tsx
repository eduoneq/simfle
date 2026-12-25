/**
 * 인플루언서 검색·필터 바 — 늘 보이는 핵심 조건 3개(분류 탭·플랫폼·팔로워 규모) + 검색어,
 * 나머지(카테고리·지역·최소 참여율)는 '필터 더보기'로 접습니다. 접힌 동안 적용 중인 조건 수를 버튼에 보여 줍니다.
 * 모든 값은 URL 쿼리에 저장됩니다(useInfluencerFilters). 정렬은 결과 머리(InfluencerSearchPage)에 있습니다.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, RotateCcw } from 'lucide-react'
import { CHANNEL_TYPES, CHANNEL_TYPE_LABEL, FOLLOWER_TIERS, INFLUENCER_CATEGORIES, PLATFORMS, PLATFORM_LABEL, type ChannelType } from '../../../shared/domain'
import type { InfluencerSearchFacets, InfluencerSort } from '../../../shared/influencers'
import { cn } from '@/lib/cn'
import { formatCompact } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Field, Input, SearchInput, Select } from '@/components/ui/form'
import { Card, Tabs } from '@/components/ui/surface'
import { FilterChip, ViewToggle } from './bits'
import { TIER_RANGE_LABEL, isChannelType, useDebouncedField, type FilterKey, type FilterValues, type ViewMode } from './data'

/** '필터 더보기' 안에 있는 조건 */
const MORE_KEYS = ['category', 'region', 'min_er'] as const

export interface FilterBarProps {
  values: FilterValues
  sort: InfluencerSort
  facets?: InfluencerSearchFacets
  hasFilters: boolean
  view: ViewMode
  onChange: (changes: Partial<Record<FilterKey | 'sort', string | null>>, opts?: { replace?: boolean }) => void
  onReset: () => void
  onView: (v: ViewMode) => void
}

export function FilterBar({ values, sort, facets, hasFilters, view, onChange, onReset, onView }: FilterBarProps) {
  const ids = { q: useId(), category: useId(), er: useId(), region: useId(), more: useId() }
  const moreCount = MORE_KEYS.filter((k) => values[k] !== '').length
  // 링크로 들어왔을 때 접힌 조건이 걸려 있으면 펼친 채로 시작합니다(걸린 조건이 안 보이는 일이 없게).
  const [moreOpen, setMoreOpen] = useState(() => moreCount > 0)

  // 입력하는 동안 연속 반영은 방문 기록 1개로 묶습니다(뒤로 가기가 글자마다 멈추지 않게).
  const lastQCommit = useRef(0)
  const [qText, setQText, flushQ] = useDebouncedField(
    values.q,
    (v) => {
      const now = Date.now()
      onChange({ q: v || null }, { replace: now - lastQCommit.current < 1500 })
      lastQCommit.current = now
    },
    300,
  )
  const [erText, setErText, flushEr] = useDebouncedField(values.min_er, (v) => onChange({ min_er: v || null }, { replace: true }), 450)

  const channelValue: ChannelType | 'all' = isChannelType(values.channel_type) ? values.channel_type : 'all'

  // 좁은 화면에서 분류 탭이 가로로 넘치면, 고른 탭이 보이도록 탭 줄만 옆으로 밉니다(페이지는 움직이지 않음).
  const tabsRef = useRef<HTMLDivElement>(null)
  const countsReady = facets !== undefined
  useEffect(() => {
    const list = tabsRef.current?.querySelector<HTMLElement>('[role=tablist]')
    const active = list?.querySelector<HTMLElement>('[aria-selected=true]')
    if (!list || !active || list.scrollWidth <= list.clientWidth) return
    const lr = list.getBoundingClientRect()
    const ar = active.getBoundingClientRect()
    if (ar.left < lr.left || ar.right > lr.right) {
      list.scrollBy({ left: ar.right > lr.right ? ar.right - lr.right + 8 : ar.left - lr.left - 8, behavior: 'smooth' })
    }
  }, [channelValue, countsReady])
  const tabItems = [
    { key: 'all' as const, label: '전체', count: facets?.total },
    ...CHANNEL_TYPES.map((t) => ({ key: t, label: CHANNEL_TYPE_LABEL[t], count: facets?.channel_type[t] })),
  ]

  const regions = Object.entries(facets?.region ?? {})
  if (values.region && !regions.some(([r]) => r === values.region)) regions.unshift([values.region, 0])

  const resetDisabled = !hasFilters && sort === 'followers_desc'

  return (
    <Card className="space-y-4 p-4">
      {/* 1. 채널 분류 탭 + 보기 방식(넓은 화면) */}
      <div ref={tabsRef} className="flex items-center justify-between gap-3">
        <Tabs
          aria-label="채널 분류"
          items={tabItems}
          value={channelValue}
          onChange={(k) => onChange({ channel_type: k === 'all' ? null : k })}
          className="min-w-0"
        />
        <span className="hidden shrink-0 sm:inline-flex">
          <ViewToggle view={view} onChange={onView} />
        </span>
      </div>

      {/* 2. 검색어 + 접힌 조건 펼치기 + 초기화 */}
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          id={ids.q}
          aria-label="검색어"
          value={qText}
          onChange={(e) => setQText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') flushQ()
          }}
          placeholder="채널 아이디·이름·태그·브랜드·지역"
          autoComplete="off"
          enterKeyHint="search"
          className="w-full min-w-0 sm:w-auto sm:flex-1 lg:max-w-md"
        />
        <Button
          variant="outline"
          aria-expanded={moreOpen}
          aria-controls={ids.more}
          onClick={() => setMoreOpen((v) => !v)}
          className={cn(moreOpen && 'bg-slate-50')}
        >
          필터 더보기
          {moreCount > 0 && (
            <span className="tabular grid min-w-5 place-items-center rounded-full bg-brand-50 px-1.5 text-xs font-semibold text-brand-700" aria-label={`${moreCount}개 적용 중`}>
              {moreCount}
            </span>
          )}
          <ChevronDown className={cn('size-4 text-ink-3 transition-transform', moreOpen && 'rotate-180')} aria-hidden />
        </Button>
        {/* 좁은 화면에서는 아이콘만(이름은 그대로 '필터 초기화') */}
        <Button variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={onReset} disabled={resetDisabled} aria-label="필터 초기화" className="max-sm:px-2.5">
          <span className="hidden sm:inline">필터 초기화</span>
        </Button>
        {/* 좁은 화면: 보기 방식은 이 줄 끝에(탭 줄이 넘치므로) */}
        <span className="ml-auto sm:hidden">
          <ViewToggle view={view} onChange={onView} />
        </span>
      </div>

      {/* 3. 핵심 조건: 플랫폼 · 팔로워 규모 (다시 누르면 해제). 좁은 화면에서는 한 줄씩 옆으로 밀어 봅니다(페이지는 움직이지 않음). */}
      <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center lg:gap-x-8">
        <fieldset className="scrollbar-thin flex min-w-0 items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0">
          <legend className="float-left mr-2 shrink-0 text-xs font-medium text-ink-2">플랫폼</legend>
          <FilterChip active={!values.platform} onClick={() => onChange({ platform: null })}>
            전체
          </FilterChip>
          {PLATFORMS.map((p) => (
            <FilterChip key={p} active={values.platform === p} count={facets?.platform[p]} onClick={() => onChange({ platform: values.platform === p ? null : p })}>
              {PLATFORM_LABEL[p]}
            </FilterChip>
          ))}
        </fieldset>

        <fieldset className="scrollbar-thin flex min-w-0 items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0">
          <legend className="float-left mr-2 shrink-0 text-xs font-medium text-ink-2">팔로워 규모</legend>
          {FOLLOWER_TIERS.map((t) => (
            <FilterChip
              key={t.key}
              active={values.tier === t.key}
              count={facets?.tier[t.key]}
              title={`팔로워 ${TIER_RANGE_LABEL[t.key]}`}
              onClick={() => onChange({ tier: values.tier === t.key ? null : t.key })}
            >
              {t.label}
            </FilterChip>
          ))}
          {(values.min_followers || values.max_followers) && (
            <FilterChip active onClick={() => onChange({ min_followers: null, max_followers: null })} title="직접 지정한 팔로워 범위예요. 누르면 해제돼요">
              범위 {values.min_followers ? formatCompact(Number(values.min_followers)) : '0'}~{values.max_followers ? formatCompact(Number(values.max_followers)) : ''}
            </FilterChip>
          )}
        </fieldset>
      </div>

      {/* 4. 접힌 조건: 카테고리 · 지역 · 최소 참여율 */}
      <div id={ids.more} hidden={!moreOpen} className="grid gap-3 border-t border-line pt-4 sm:grid-cols-3 lg:max-w-3xl">
        <Field label="카테고리" htmlFor={ids.category}>
          <Select id={ids.category} value={values.category} onChange={(e) => onChange({ category: e.target.value || null })}>
            <option value="">전체</option>
            {INFLUENCER_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
                {facets ? ` · ${facets.category[c] ?? 0}` : ''}
              </option>
            ))}
            {values.category && !(INFLUENCER_CATEGORIES as readonly string[]).includes(values.category) && <option value={values.category}>{values.category}</option>}
          </Select>
        </Field>
        <Field label="지역" htmlFor={ids.region}>
          <Select id={ids.region} value={values.region} onChange={(e) => onChange({ region: e.target.value || null })}>
            <option value="">전체</option>
            {regions.map(([r, n]) => (
              <option key={r} value={r}>
                {r} · {n}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="최소 참여율" htmlFor={ids.er}>
          <div className="relative">
            <Input
              id={ids.er}
              value={erText}
              onChange={(e) => setErText(e.target.value)}
              onBlur={flushEr}
              onKeyDown={(e) => {
                if (e.key === 'Enter') flushEr()
              }}
              inputMode="decimal"
              placeholder="0"
              className="tabular pr-8 text-right"
              aria-describedby={`${ids.er}-unit`}
            />
            <span id={`${ids.er}-unit`} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-ink-3">
              %
            </span>
          </div>
        </Field>
      </div>
    </Card>
  )
}
