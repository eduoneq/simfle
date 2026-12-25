/**
 * 인플루언서 검색 화면의 데이터 계층 — API 호출, 쿼리 키, URL 검색 조건.
 * 검색 조건은 모두 URL 쿼리에 두어 링크로 공유할 수 있고, 뒤로/앞으로 가기도 그대로 동작합니다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import type { QueryClient } from '@tanstack/react-query'
import {
  CHANNEL_TYPES,
  CHANNEL_TYPE_LABEL,
  FOLLOWER_TIERS,
  INFLUENCER_CATEGORIES,
  PLATFORMS,
  PLATFORM_LABEL,
  type ChannelType,
  type FollowerTier,
  type Platform,
} from '../../../shared/domain'
import {
  DEFAULT_INFLUENCER_PAGE_SIZE,
  DEFAULT_INFLUENCER_SORT,
  type ChannelTypeBulkResult,
  type InfluencerDetail,
  type InfluencerSearchResult,
  type InfluencerSort,
  type InfluencerSummary,
} from '../../../shared/influencers'
import { INFLUENCER_SORTS } from '../../../shared/schemas'
import type { EmailDraft, Influencer, Participation } from '../../../shared/types'
import { ApiError, api, type QueryParams } from '@/lib/api'
import { formatCompact } from '@/lib/format'
import { qk } from '@/lib/queryKeys'

/* ── API ───────────────────────────────────────────────── */

export const influencerKeys = {
  list: (query: QueryParams) => [...qk.influencers, 'list', query] as const,
  picker: (query: QueryParams) => [...qk.influencers, 'picker', query] as const,
  summary: [...qk.influencers, 'summary'] as const,
  detail: (id: number) => qk.influencer(id),
}

export const fetchInfluencers = (query: QueryParams, signal?: AbortSignal) =>
  api<InfluencerSearchResult>('/api/admin/influencers', { query, signal })

export const fetchInfluencerSummary = () => api<InfluencerSummary>('/api/admin/influencers/summary')

export const fetchInfluencerDetail = (id: number, signal?: AbortSignal) => api<InfluencerDetail>(`/api/admin/influencers/${id}`, { signal })

export interface InfluencerPatchBody {
  channel_type?: ChannelType
  /** 태그 전체 목록 */
  tags?: string[]
  /** 서버의 지금 태그에 더할 태그 — 다른 탭에서 붙인 태그를 지우지 않습니다 */
  add_tags?: string[]
  /** 서버의 지금 태그에서 뺄 태그 */
  remove_tags?: string[]
  note?: string
  email?: string | null
  /** 화면이 마지막으로 본 값 — 그사이 다른 곳에서 바뀌었으면 서버가 409 로 알려 줍니다 */
  expected?: { channel_type?: ChannelType; note?: string | null; email?: string | null }
}

export const patchInfluencer = (id: number, body: InfluencerPatchBody) =>
  api<Influencer>(`/api/admin/influencers/${id}`, { method: 'PATCH', body })

/**
 * 페이지를 떠나는 중(새로고침·탭 닫기)에도 끝까지 보내는 수정 요청. 응답은 기다리지 않습니다.
 * (fetch keepalive — 화면이 사라져도 브라우저가 요청을 마저 보냅니다)
 */
export function patchInfluencerOnUnload(id: number, body: InfluencerPatchBody): void {
  try {
    void fetch(`/api/admin/influencers/${id}`, {
      method: 'PATCH',
      keepalive: true,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => undefined)
  } catch {
    // 페이지를 떠나는 중이라 알릴 곳이 없습니다.
  }
}

/** 409(그사이 다른 곳에서 바뀜) 응답에 담긴 최신 인플루언서 */
export function staleInfluencer(err: unknown): Influencer | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null
  const inf = (err.details as { influencer?: Influencer } | undefined)?.influencer
  return inf && typeof inf.id === 'number' ? inf : null
}

export const bulkSetChannelType = (ids: number[], channel_type: ChannelType) =>
  api<ChannelTypeBulkResult>('/api/admin/influencers/channel-type', { method: 'POST', body: { ids, channel_type } })

export const addParticipantsToCampaign = (campaignId: number, influencerIds: number[]) =>
  api<{ added: number; skipped: number; participants: Participation[] }>(`/api/admin/campaigns/${campaignId}/participants`, {
    method: 'POST',
    body: { influencer_ids: influencerIds },
  })

/** 제안 메일 초안 1건 (1명 대상). 발송은 메일 화면에서 승인한 뒤에만 됩니다. */
export const createOfferDraft = (campaignId: number, influencerId: number) =>
  api<EmailDraft>('/api/admin/emails', { method: 'POST', body: { template: 'influencer_offer', campaign_id: campaignId, influencer_id: influencerId } })

/** 저장 뒤: 목록·상세의 같은 사람을 바로 바꾸고, 집계·다른 화면은 새로 읽습니다. */
export function applyInfluencerUpdate(qc: QueryClient, updated: Influencer[]) {
  const byId = new Map(updated.map((i) => [i.id, i]))
  qc.setQueriesData<InfluencerSearchResult>({ queryKey: [...qk.influencers, 'list'] }, (old) =>
    old ? { ...old, items: old.items.map((i) => byId.get(i.id) ?? i) } : old,
  )
  for (const inf of updated) {
    qc.setQueryData<InfluencerDetail>(influencerKeys.detail(inf.id), (old) => (old ? { ...old, influencer: inf } : old))
  }
}

export function invalidateAfterInfluencerChange(qc: QueryClient, opts: { campaigns?: boolean; emails?: boolean } = {}) {
  qc.invalidateQueries({ queryKey: qk.influencers })
  qc.invalidateQueries({ queryKey: qk.navCounts })
  qc.invalidateQueries({ queryKey: qk.dashboard })
  qc.invalidateQueries({ queryKey: qk.activity })
  if (opts.campaigns !== false) qc.invalidateQueries({ queryKey: qk.campaigns })
  if (opts.emails) qc.invalidateQueries({ queryKey: qk.emails })
}

/* ── 라벨·표시 ─────────────────────────────────────────── */

export const TIER_RANGE_LABEL: Record<FollowerTier, string> = Object.fromEntries(
  FOLLOWER_TIERS.map((t) => [
    t.key,
    t.max >= Number.MAX_SAFE_INTEGER ? `${formatCompact(t.min)} 이상` : t.min === 0 ? `${formatCompact(t.max + 1)} 미만` : `${formatCompact(t.min)}~${formatCompact(t.max + 1)}`,
  ]),
) as Record<FollowerTier, string>

export const TIER_LABEL: Record<FollowerTier, string> = Object.fromEntries(FOLLOWER_TIERS.map((t) => [t.key, t.label])) as Record<FollowerTier, string>

export function isPlatform(v: string): v is Platform {
  return (PLATFORMS as readonly string[]).includes(v)
}
export function isChannelType(v: string): v is ChannelType {
  return (CHANNEL_TYPES as readonly string[]).includes(v)
}
export function isTier(v: string): v is FollowerTier {
  return FOLLOWER_TIERS.some((t) => t.key === v)
}
export function isCategory(v: string): boolean {
  return (INFLUENCER_CATEGORIES as readonly string[]).includes(v)
}
export function isSort(v: string): v is InfluencerSort {
  return (INFLUENCER_SORTS as readonly string[]).includes(v)
}

/* ── URL 검색 조건 ─────────────────────────────────────── */

export const FILTER_KEYS = ['q', 'channel_type', 'platform', 'category', 'tier', 'min_followers', 'max_followers', 'min_er', 'region'] as const
export type FilterKey = (typeof FILTER_KEYS)[number]
export type FilterValues = Record<FilterKey, string>
export type ViewMode = 'grid' | 'list'

export const PAGE_SIZE = DEFAULT_INFLUENCER_PAGE_SIZE

/** 켜진 필터를 사람이 읽는 조각으로 (분류 탭은 탭 자체가 보여 주므로 뺍니다) */
export function describeFilters(v: FilterValues): Array<{ key: FilterKey | 'followers'; label: string }> {
  const out: Array<{ key: FilterKey | 'followers'; label: string }> = []
  if (v.q) out.push({ key: 'q', label: `검색어 “${v.q}”` })
  if (v.platform) out.push({ key: 'platform', label: isPlatform(v.platform) ? PLATFORM_LABEL[v.platform] : v.platform })
  if (v.category) out.push({ key: 'category', label: v.category })
  if (v.tier) out.push({ key: 'tier', label: isTier(v.tier) ? `${TIER_LABEL[v.tier]} (${TIER_RANGE_LABEL[v.tier]})` : v.tier })
  if (v.min_followers || v.max_followers) {
    const min = v.min_followers ? formatCompact(Number(v.min_followers)) : ''
    const max = v.max_followers ? formatCompact(Number(v.max_followers)) : ''
    out.push({ key: 'followers', label: `팔로워 ${min || '0'}~${max}` })
  }
  if (v.min_er) out.push({ key: 'min_er', label: `참여율 ${v.min_er}% 이상` })
  if (v.region) out.push({ key: 'region', label: `지역 ${v.region}` })
  return out
}

export function channelTabLabel(key: ChannelType | 'all'): string {
  return key === 'all' ? '전체' : CHANNEL_TYPE_LABEL[key]
}

export function useInfluencerFilters() {
  const [params, setParams] = useSearchParams()

  const values = useMemo(
    () => Object.fromEntries(FILTER_KEYS.map((k) => [k, (params.get(k) ?? '').trim()])) as FilterValues,
    [params],
  )
  const rawSort = params.get('sort') ?? ''
  const sort: InfluencerSort = isSort(rawSort) ? rawSort : DEFAULT_INFLUENCER_SORT
  const page = Math.max(1, Math.floor(Number(params.get('page')) || 1))
  const view: ViewMode = params.get('view') === 'list' ? 'list' : 'grid'
  const profileId = Number(params.get('profile')) || null
  const hasFilters = FILTER_KEYS.some((k) => values[k] !== '')

  /**
   * 서버로 보내는 조회 조건 — 필터 값은 URL 값을 그대로 넘겨 잘못된 값은 서버가 한국어로 알려 줍니다.
   * 정렬·페이지는 화면이 이미 기본값으로 읽은 값(정렬 선택칸·페이지 표시와 같은 값)을 보냅니다.
   * (손으로 고친 ?page=abc · ?sort=xyz 링크가 "검색 조건 오류"로 목록 전체를 가리지 않게)
   */
  const apiQuery = useMemo<QueryParams>(
    () => ({ ...values, sort: sort === DEFAULT_INFLUENCER_SORT ? undefined : sort, page: page > 1 ? page : undefined, page_size: PAGE_SIZE }),
    [values, sort, page],
  )

  const setFilters = useCallback(
    (changes: Partial<Record<FilterKey | 'sort', string | null>>, opts: { replace?: boolean } = {}) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          for (const [k, v] of Object.entries(changes)) {
            if (v === null || v === undefined || v === '' || (k === 'sort' && v === DEFAULT_INFLUENCER_SORT)) next.delete(k)
            else next.set(k, v)
          }
          next.delete('page')
          return next
        },
        { replace: opts.replace },
      )
    },
    [setParams],
  )

  const setPage = useCallback(
    (p: number, opts: { replace?: boolean } = {}) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (p <= 1) next.delete('page')
          else next.set('page', String(p))
          return next
        },
        { replace: opts.replace },
      ),
    [setParams],
  )

  const setView = useCallback(
    (v: ViewMode) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (v === 'grid') next.delete('view')
          else next.set('view', v)
          return next
        },
        { replace: true },
      ),
    [setParams],
  )

  /** 프로필 서랍 — 링크로 공유할 수 있게 URL 에 두되, 방문 기록은 늘리지 않습니다. */
  const setProfile = useCallback(
    (id: number | null) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (id) next.set('profile', String(id))
          else next.delete('profile')
          return next
        },
        { replace: true },
      ),
    [setParams],
  )

  /** 필터 초기화 — 보기 방식만 남기고 모두 지웁니다. */
  const reset = useCallback(
    () =>
      setParams((prev) => {
        const next = new URLSearchParams()
        const v = prev.get('view')
        if (v) next.set('view', v)
        return next
      }),
    [setParams],
  )

  return { values, sort, page, view, profileId, hasFilters, apiQuery, setFilters, setPage, setView, setProfile, reset }
}

/**
 * 입력창 ↔ URL 값 동기화 + 지연 반영(디바운스).
 * URL 이 밖에서 바뀌면(뒤로 가기·초기화) 입력창도 따라 바뀌고, 입력은 delay 뒤에 commit 합니다.
 */
export function useDebouncedField(value: string, commit: (v: string) => void, delay = 300) {
  const [text, setText] = useState(value)
  const committed = useRef(value)
  const commitRef = useRef(commit)
  commitRef.current = commit

  useEffect(() => {
    if (value !== committed.current) {
      committed.current = value
      setText(value)
    }
  }, [value])

  useEffect(() => {
    const v = text.trim()
    if (v === committed.current) return
    const t = window.setTimeout(() => {
      committed.current = v
      commitRef.current(v)
    }, delay)
    return () => window.clearTimeout(t)
  }, [text, delay])

  const flush = useCallback(() => {
    const v = text.trim()
    if (v === committed.current) return
    committed.current = v
    commitRef.current(v)
  }, [text])

  return [text, setText, flush] as const
}

/** 단순 지연 값 (모달 안 검색 등 URL 과 무관한 곳) */
export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), delay)
    return () => window.clearTimeout(t)
  }, [value, delay])
  return v
}
