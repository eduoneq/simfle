/**
 * 검색 결과 — 카드(그리드) / 목록(표) 두 가지 보기.
 * 카드의 선택 상자는 마우스를 올리거나 키보드로 들어왔을 때, 또는 이미 누군가를 고른 동안(선택 모드)·터치 화면에서만 보입니다.
 * (카드마다 늘 보이던 선택 상자가 첫 화면 조작 요소의 절반을 차지했습니다. 여러 명은 '이 페이지 n명 선택'으로도 고릅니다.)
 */
import type { MouseEvent, ReactNode } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, MapPin } from 'lucide-react'
import { followerTier } from '../../../shared/domain'
import type { InfluencerSort } from '../../../shared/influencers'
import type { Influencer } from '../../../shared/types'
import { cn } from '@/lib/cn'
import { formatCompact, formatNumber, formatPercent } from '@/lib/format'
import { ChannelTypeBadge, PlatformLabel } from '@/components/status'
import { Avatar, Card, Table, TableWrap, Td, Th, Tr } from '@/components/ui/surface'
import { CategoryChip, SampleBadge, StatCell, TagChip, brandSummary } from './bits'

/**
 * 체크박스는 카드·행 클릭(프로필 열기)과 따로 동작합니다.
 * 상자 둘레 40×40 을 누르는 자리(label)로 두고, 카드 전체를 덮는 '프로필 열기' 영역(::after)보다 위(z-10)에 올려
 * 상자 언저리를 눌러도 프로필이 열리지 않고 선택이 됩니다. 바깥 여백(-m-3)으로 줄 높이는 그대로입니다.
 */
function SelectBox({ checked, onToggle, label, className }: { checked: boolean; onToggle: () => void; label: string; className?: string }) {
  return (
    <label className={cn('relative z-10 -m-3 grid size-10 shrink-0 cursor-pointer place-items-center', className)} onClick={(e: MouseEvent) => e.stopPropagation()}>
      <input
        type="checkbox"
        checked={checked}
        onChange={onToggle}
        aria-label={label}
        className="size-4 cursor-pointer rounded border-line-strong accent-brand-600 pointer-coarse:size-5"
      />
    </label>
  )
}

/* ── 카드 ──────────────────────────────────────────────── */

export function InfluencerCard({
  influencer: inf,
  selected,
  selecting,
  onToggle,
  onOpen,
}: {
  influencer: Influencer
  selected: boolean
  /** 누군가를 고른 동안 — 모든 카드의 선택 상자를 보여 줍니다 */
  selecting: boolean
  onToggle: () => void
  onOpen: () => void
}) {
  const brands = brandSummary(inf)
  const tier = followerTier(inf.followers)
  return (
    <article
      className={cn(
        'group relative flex w-full min-w-0 flex-col rounded-2xl border bg-white p-4 shadow-card transition-colors',
        'has-[.open-btn:focus-visible]:outline-2 has-[.open-btn:focus-visible]:outline-offset-2 has-[.open-btn:focus-visible]:outline-brand-600',
        selected ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600' : 'border-line hover:border-line-strong',
      )}
    >
      <div className="flex-1">
      <div className="flex items-start gap-3">
        <Avatar name={inf.display_name} seed={inf.handle} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onOpen}
              title={inf.display_name}
              className="open-btn min-w-0 truncate text-left text-[15px] font-semibold text-ink outline-none after:absolute after:inset-0 after:rounded-2xl after:content-['']"
            >
              {inf.display_name}
            </button>
            {inf.is_sample && <SampleBadge className="shrink-0" />}
          </div>
          <p className="truncate text-[13px] text-ink-2" title={inf.handle}>
            {inf.handle}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
            <PlatformLabel platform={inf.platform} />
            {inf.region && (
              <span className="inline-flex items-center gap-0.5 text-xs text-ink-3">
                <MapPin className="size-3" aria-hidden />
                {inf.region}
              </span>
            )}
          </div>
        </div>
        <SelectBox
          checked={selected}
          onToggle={onToggle}
          label={`${inf.display_name} 선택`}
          className={cn('-mt-2', !(selected || selecting) && 'invisible group-hover:visible group-focus-within:visible pointer-coarse:visible')}
        />
      </div>

      <div className="mt-4 grid grid-cols-3 divide-x divide-line rounded-xl bg-slate-50 py-2.5">
        <StatCell label="팔로워" value={formatCompact(inf.followers)} hint={tier.label} />
        <StatCell label="참여율" value={formatPercent(inf.engagement_rate)} />
        <StatCell label="평균 조회수" value={formatCompact(inf.avg_views)} />
      </div>

      <div className="mt-3 flex min-w-0 flex-wrap items-center gap-1.5">
        <CategoryChip>{inf.category}</CategoryChip>
        {inf.tags.slice(0, 3).map((t) => (
          <TagChip key={t}>{t}</TagChip>
        ))}
        {inf.tags.length > 3 && <span className="text-xs text-ink-3">+{inf.tags.length - 3}</span>}
      </div>
      </div>

      <div className="mt-4 flex min-w-0 items-center justify-between gap-2 border-t border-line pt-3">
        <ChannelTypeBadge type={inf.channel_type} />
        <span className="min-w-0 truncate text-xs text-ink-2" title={inf.recent_brands.join(', ') || undefined}>
          {brands ? (
            <>
              <span className="text-ink-3">최근 광고 </span>
              <span className="font-medium text-ink">{brands}</span>
            </>
          ) : (
            <span className="text-ink-3">광고 이력 없음</span>
          )}
        </span>
      </div>
    </article>
  )
}

export function InfluencerGrid({
  items,
  isSelected,
  selecting,
  onToggle,
  onOpen,
}: {
  items: Influencer[]
  isSelected: (id: number) => boolean
  selecting: boolean
  onToggle: (inf: Influencer) => void
  onOpen: (inf: Influencer) => void
}) {
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 min-[1680px]:grid-cols-4" aria-label="인플루언서 목록">
      {items.map((inf) => (
        <li key={inf.id} className="flex min-w-0">
          <InfluencerCard influencer={inf} selected={isSelected(inf.id)} selecting={selecting} onToggle={() => onToggle(inf)} onOpen={() => onOpen(inf)} />
        </li>
      ))}
    </ul>
  )
}

/* ── 목록(표) ──────────────────────────────────────────── */

type SortColumn = 'name' | 'followers' | 'er' | 'views'

/** 머리글을 누르면 정렬이 바뀝니다. 팔로워는 많은 순 ↔ 적은 순을 오갑니다. */
const COLUMN_SORTS: Record<SortColumn, InfluencerSort[]> = {
  name: ['name'],
  followers: ['followers_desc', 'followers_asc'],
  er: ['er_desc'],
  views: ['views_desc'],
}

function SortHeader({ column, sort, onSort, children, align = 'left', className }: { column: SortColumn; sort: InfluencerSort; onSort: (s: InfluencerSort) => void; children: ReactNode; align?: 'left' | 'right'; className?: string }) {
  const options = COLUMN_SORTS[column]
  const activeIndex = options.indexOf(sort)
  const active = activeIndex >= 0
  const next = active ? options[(activeIndex + 1) % options.length] : options[0]
  const ascending = sort === 'followers_asc' || sort === 'name'
  const Icon = !active ? ArrowUpDown : ascending ? ArrowUp : ArrowDown
  const direction = ascending ? 'ascending' : 'descending'
  return (
    <Th aria-sort={active ? direction : 'none'} className={cn(align === 'right' && 'text-right', className)}>
      <button
        type="button"
        onClick={() => onSort(next)}
        className={cn('inline-flex items-center gap-1 rounded hover:text-ink', active && 'font-semibold text-ink', align === 'right' && 'flex-row-reverse')}
      >
        {children}
        <Icon className={cn('size-3.5', active ? 'text-brand-600' : 'text-ink-3')} aria-hidden />
      </button>
    </Th>
  )
}

export function InfluencerTable({
  items,
  sort,
  onSort,
  isSelected,
  onToggle,
  onToggleAll,
  onOpen,
}: {
  items: Influencer[]
  sort: InfluencerSort
  onSort: (s: InfluencerSort) => void
  isSelected: (id: number) => boolean
  onToggle: (inf: Influencer) => void
  onToggleAll: () => void
  onOpen: (inf: Influencer) => void
}) {
  const allSelected = items.length > 0 && items.every((i) => isSelected(i.id))
  const someSelected = !allSelected && items.some((i) => isSelected(i.id))
  return (
    <Card className="overflow-hidden">
      <TableWrap>
        <Table className="min-w-[960px]">
          <thead>
            <tr>
              <Th className="w-10">
                <input
                  type="checkbox"
                  aria-label="이 페이지 전체 선택"
                  checked={allSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = someSelected
                  }}
                  onChange={onToggleAll}
                  className="size-4 cursor-pointer rounded border-line-strong accent-brand-600"
                />
              </Th>
              <SortHeader column="name" sort={sort} onSort={onSort}>
                인플루언서
              </SortHeader>
              <Th className="px-3">플랫폼</Th>
              <SortHeader column="followers" sort={sort} onSort={onSort} align="right" className="px-3">
                팔로워
              </SortHeader>
              <SortHeader column="er" sort={sort} onSort={onSort} align="right" className="px-3">
                참여율
              </SortHeader>
              <SortHeader column="views" sort={sort} onSort={onSort} align="right" className="px-3">
                평균 조회수
              </SortHeader>
              <Th>카테고리 · 태그</Th>
              <Th>채널 분류</Th>
              <Th>최근 광고 브랜드</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((inf) => {
              const selected = isSelected(inf.id)
              return (
                <Tr key={inf.id} interactive selected={selected} onClick={() => onOpen(inf)}>
                  <Td className="w-10">
                    <SelectBox checked={selected} onToggle={() => onToggle(inf)} label={`${inf.display_name} 선택`} />
                  </Td>
                  <Td>
                    <div className="flex min-w-[200px] items-center gap-3">
                      <Avatar name={inf.display_name} seed={inf.handle} size="sm" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              onOpen(inf)
                            }}
                            className="truncate font-medium text-ink hover:text-brand-700"
                            title={inf.display_name}
                          >
                            {inf.display_name}
                          </button>
                          {inf.is_sample && <SampleBadge />}
                        </div>
                        <p className="truncate text-xs text-ink-2">
                          {inf.handle}
                          {inf.region ? ` · ${inf.region}` : ''}
                        </p>
                      </div>
                    </div>
                  </Td>
                  <Td className="whitespace-nowrap px-3">
                    <PlatformLabel platform={inf.platform} />
                  </Td>
                  <Td className="tabular whitespace-nowrap px-3 text-right" title={formatNumber(inf.followers)}>
                    <span className="font-medium">{formatCompact(inf.followers)}</span>
                    <span className="ml-1 text-xs text-ink-3">{followerTier(inf.followers).label}</span>
                  </Td>
                  <Td className="tabular whitespace-nowrap px-3 text-right">{formatPercent(inf.engagement_rate)}</Td>
                  <Td className="tabular whitespace-nowrap px-3 text-right" title={inf.avg_views === null ? undefined : formatNumber(inf.avg_views)}>
                    {formatCompact(inf.avg_views)}
                  </Td>
                  <Td>
                    <div className="flex w-[176px] items-center gap-1 overflow-hidden" title={inf.tags.length ? inf.tags.map((t) => `#${t}`).join(' ') : undefined}>
                      <CategoryChip>{inf.category}</CategoryChip>
                      {inf.tags.slice(0, 2).map((t) => (
                        <TagChip key={t} className="shrink-0">
                          {t}
                        </TagChip>
                      ))}
                      {inf.tags.length > 2 && <span className="shrink-0 text-xs text-ink-3">+{inf.tags.length - 2}</span>}
                    </div>
                  </Td>
                  <Td className="whitespace-nowrap">
                    <ChannelTypeBadge type={inf.channel_type} />
                  </Td>
                  <Td className="max-w-[160px]">
                    <span className="block truncate text-[13px] text-ink-2" title={inf.recent_brands.join(', ') || undefined}>
                      {inf.recent_brands.length ? inf.recent_brands.join(', ') : <span className="text-ink-3">-</span>}
                    </span>
                  </Td>
                </Tr>
              )
            })}
          </tbody>
        </Table>
      </TableWrap>
    </Card>
  )
}

