/**
 * 053-F02 인플루언서 DB 검색·필터 / 053-F03 채널 분류 — 기능 전용 스키마·타입.
 *
 * 공용 계약(shared/schemas.ts 의 influencerQuerySchema·influencerPatchSchema, shared/types.ts 의 Influencer·InfluencerFacets)을
 * 그대로 따르되, 잘못된 필터 값에도 화면에 그대로 보여 줄 한국어 문장이 나오도록 메시지를 붙였습니다.
 * (공용 스키마의 enum·숫자 필드는 zod 기본 영어 메시지를 냅니다.)
 */
import { z } from 'zod'
import {
  CHANNEL_TYPE_LABEL,
  CHANNEL_TYPES,
  FOLLOWER_TIERS,
  INFLUENCER_CATEGORIES,
  PLATFORMS,
  type CampaignStatus,
  type ChannelType,
  type FollowerTier,
  type ParticipationStage,
} from './domain.js'
import { INFLUENCER_SORTS, influencerPatchSchema, optionalText, type InfluencerQuery } from './schemas.js'
import { josa } from './text.js'
import type { ActivityEntry, Influencer, InfluencerFacets, Paginated } from './types.js'

export type InfluencerSort = (typeof INFLUENCER_SORTS)[number]
export const DEFAULT_INFLUENCER_SORT: InfluencerSort = 'followers_desc'
export const DEFAULT_INFLUENCER_PAGE_SIZE = 24
export const MAX_INFLUENCER_PAGE_SIZE = 100

const TIER_KEYS = FOLLOWER_TIERS.map((t) => t.key) as [FollowerTier, ...FollowerTier[]]

/** '', null → undefined (빈 필터는 조건 없음) */
const emptyToUndef = (v: unknown) => (v === '' || v === null ? undefined : v)

/** "12,000", " 3.5% " 같은 입력을 숫자 문자열로 다듬습니다. */
const numberish = (v: unknown) => (typeof v === 'string' ? emptyToUndef(v.replace(/[,\s%명]/g, '')) : emptyToUndef(v))

/** 참여율은 100 이하라 천 단위 쉼표가 없으므로, "3,5" 처럼 쉼표를 소수점으로 쓴 입력은 3.5 로 읽습니다(35% 로 잘못 읽지 않게). */
const percentish = (v: unknown) => (typeof v === 'string' && /^\s*\d+,\d+\s*%?\s*$/.test(v) ? numberish(v.replace(',', '.')) : numberish(v))

/** 태그 한 개 최대 글자 수 — 이모지·한글도 한 글자로 셉니다(zod 와 같은 코드 포인트 기준). */
export const MAX_TAG_LENGTH = 20
/** 한 사람에게 붙일 수 있는 태그 수 */
export const MAX_TAGS = 20
export const tagLength = (tag: string) => [...tag].length

function countFilter(label: string) {
  return z.preprocess(
    numberish,
    z.coerce
      .number({ error: `${josa(label, '은/는')} 숫자로 입력해 주세요.` })
      .int(`${josa(label, '은/는')} 정수로 입력해 주세요.`)
      .min(0, `${josa(label, '은/는')} 0 이상이어야 해요.`)
      .max(1_000_000_000, `${josa(label, '이/가')} 너무 커요.`)
      .optional(),
  )
}

/**
 * 목록 조회 쿼리(GET /api/admin/influencers). 결과 타입은 공용 InfluencerQuery 와 같습니다.
 * 잘못된 값은 422 + 한국어 메시지로 돌려줍니다.
 */
export const influencerSearchQuerySchema = z
  .object({
    q: optionalText('검색어', 100),
    platform: z.preprocess(
      emptyToUndef,
      z.enum(PLATFORMS, { error: '플랫폼 값이 올바르지 않아요. 인스타그램·유튜브·틱톡·블로그 중에서 골라 주세요.' }).optional(),
    ),
    category: z.preprocess(emptyToUndef, z.enum(INFLUENCER_CATEGORIES, { error: '카테고리를 목록에서 선택해 주세요.' }).optional()),
    channel_type: z.preprocess(
      emptyToUndef,
      z.enum(CHANNEL_TYPES, { error: `채널 분류 값이 올바르지 않아요. ${CHANNEL_TYPES.map((t) => CHANNEL_TYPE_LABEL[t]).join('·')} 중에서 골라 주세요.` }).optional(),
    ),
    tier: z.preprocess(
      emptyToUndef,
      z.enum(TIER_KEYS, { error: '팔로워 규모 값이 올바르지 않아요. 나노·마이크로·매크로·메가 중에서 골라 주세요.' }).optional(),
    ),
    min_followers: countFilter('최소 팔로워 수'),
    max_followers: countFilter('최대 팔로워 수'),
    min_er: z.preprocess(
      percentish,
      z.coerce
        .number({ error: '최소 참여율은 숫자로 입력해 주세요. (예: 3.5)' })
        .min(0, '최소 참여율은 0% 이상이어야 해요.')
        .max(100, '최소 참여율은 100% 이하여야 해요.')
        .optional(),
    ),
    region: optionalText('지역', 20),
    sort: z.preprocess(emptyToUndef, z.enum(INFLUENCER_SORTS, { error: '정렬 기준이 올바르지 않아요. 목록에서 골라 주세요.' }).default(DEFAULT_INFLUENCER_SORT)),
    page: z.preprocess(
      emptyToUndef,
      z.coerce
        .number({ error: '페이지 번호는 숫자여야 해요.' })
        .int('페이지 번호는 정수여야 해요.')
        .min(1, '페이지 번호는 1 이상이어야 해요.')
        .max(100_000, '페이지 번호가 너무 커요.')
        .default(1),
    ),
    page_size: z.preprocess(
      emptyToUndef,
      z.coerce
        .number({ error: '한 페이지 인원 수는 숫자여야 해요.' })
        .int('한 페이지 인원 수는 정수여야 해요.')
        .min(1, '한 페이지 인원 수는 1 이상이어야 해요.')
        .max(MAX_INFLUENCER_PAGE_SIZE, `한 번에 ${MAX_INFLUENCER_PAGE_SIZE}명까지 볼 수 있어요.`)
        .default(DEFAULT_INFLUENCER_PAGE_SIZE),
    ),
  })
  .refine((v) => v.min_followers === undefined || v.max_followers === undefined || v.min_followers <= v.max_followers, {
    message: '최소 팔로워 수는 최대 팔로워 수보다 클 수 없어요.',
    path: ['max_followers'],
  })

export type InfluencerSearchQuery = z.output<typeof influencerSearchQuerySchema>
// 공용 계약과 같은 모양인지 컴파일 시점에 확인합니다.
const _queryCompat: InfluencerQuery = {} as InfluencerSearchQuery
void _queryCompat

/** 태그 정리: 앞의 '#' 제거, 공백 정리, 빈 값·중복(대소문자 무시) 제거 */
export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of tags) {
    const t = raw.replace(/^[#＃]+/, '').replace(/\s+/g, ' ').trim()
    if (!t) continue
    const key = t.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(t)
  }
  return out
}

/** 태그 목록 입력 — 정리(normalizeTags) 뒤 글자 수·개수를 확인합니다. */
function tagList(maxCount: number) {
  return z.preprocess(
    (v) => (Array.isArray(v) && v.every((t) => typeof t === 'string') ? normalizeTags(v as string[]) : v),
    z
      .array(z.string({ error: '태그는 글자로 입력해 주세요.' }).max(MAX_TAG_LENGTH, `태그는 ${MAX_TAG_LENGTH}자 이하로 입력해 주세요.`), {
        error: '태그 목록 형식이 올바르지 않아요.',
      })
      .max(maxCount, `태그는 ${MAX_TAGS}개까지 붙일 수 있어요.`)
      .optional(),
  )
}

/**
 * 화면이 마지막으로 본 값 — 보내면, 그사이 다른 곳(다른 탭·다른 운영자)에서 바뀐 값을 모르고 덮어쓰지 않도록
 * 서버의 현재 값과 다를 때 409 로 알려 줍니다. 보내지 않으면 예전처럼 그대로 저장합니다.
 */
const expectedSchema = z
  .object(
    {
      channel_type: z.enum(CHANNEL_TYPES, { error: '채널 분류 값이 올바르지 않아요.' }).optional(),
      note: z.string({ error: '메모 형식이 올바르지 않아요.' }).max(5000, '메모 형식이 올바르지 않아요.').nullable().optional(),
      email: z.string({ error: '이메일 형식이 올바르지 않아요.' }).max(320, '이메일 형식이 올바르지 않아요.').nullable().optional(),
    },
    { error: '화면에서 본 값(expected) 형식이 올바르지 않아요. 화면을 새로 고친 뒤 다시 저장해 주세요.' },
  )
  .optional()

/**
 * PATCH /api/admin/influencers/:id — 공용 influencerPatchSchema 에 태그 정리·한국어 메시지를 더했습니다.
 *  - tags: 태그 전체 목록으로 바꿉니다.
 *  - add_tags / remove_tags: 서버의 현재 태그에 더하거나 뺍니다(두 탭에서 동시에 고쳐도 서로의 태그를 지우지 않음).
 *  - expected: 화면이 본 값(분류·메모·이메일). 그사이 바뀌었으면 409.
 */
export const influencerUpdateSchema = influencerPatchSchema
  .extend({
    tags: tagList(MAX_TAGS),
    add_tags: tagList(MAX_TAGS),
    remove_tags: tagList(500),
    expected: expectedSchema,
  })
  .refine((v) => v.tags === undefined || (v.add_tags === undefined && v.remove_tags === undefined), {
    message: '태그는 전체 목록(tags) 또는 추가·삭제(add_tags·remove_tags) 중 한 가지 방식으로만 보내 주세요.',
    path: ['tags'],
  })
export type InfluencerUpdate = z.output<typeof influencerUpdateSchema>

/** POST /api/admin/influencers/channel-type — 공용 channelTypeBulkSchema 와 같은 모양, 모든 오류 메시지를 한국어로 */
export const channelTypeBulkUpdateSchema = z.object({
  ids: z
    .array(
      z
        .number({ error: '인플루언서 id는 숫자여야 해요.' })
        .int('인플루언서 id는 정수여야 해요.')
        .positive('인플루언서 id가 올바르지 않아요.'),
      { error: '인플루언서를 선택해 주세요.' },
    )
    .min(1, '인플루언서를 1명 이상 선택해 주세요.')
    .max(500, '한 번에 500명까지만 처리할 수 있어요.'),
  channel_type: z.enum(CHANNEL_TYPES, { error: '채널 분류 값을 선택해 주세요.' }),
})

/* ── 응답 DTO ──────────────────────────────────────────── */

/** 공용 InfluencerFacets + 팔로워 규모·지역 집계. 각 집계는 "자기 필터만 뺀" 현재 조건으로 셉니다. */
export interface InfluencerSearchFacets extends InfluencerFacets {
  tier: Record<FollowerTier, number>
  region: Record<string, number>
}

/** GET /api/admin/influencers */
export interface InfluencerSearchResult extends Paginated<Influencer> {
  facets: InfluencerSearchFacets
}

/** 인플루언서 상세의 참여 캠페인 한 줄 */
export interface InfluencerParticipation {
  /** participation id */
  id: number
  stage: ParticipationStage
  content_url: string | null
  created_at: string
  updated_at: string
  campaign: { id: number; code: string; name: string; status: CampaignStatus; product_name: string }
}

/** GET /api/admin/influencers/:id */
export interface InfluencerDetail {
  influencer: Influencer
  participations: InfluencerParticipation[]
  activity: ActivityEntry[]
}

/** POST /api/admin/influencers/channel-type */
export interface ChannelTypeBulkResult {
  /** 분류값이 실제로 바뀐 인원 */
  updated: number
  /** 이미 같은 분류라 그대로 둔 인원 */
  unchanged: number
  items: Influencer[]
}

/** GET /api/admin/influencers/summary — DB 전체 채널 분류 현황(필터와 무관) */
export interface InfluencerSummary {
  total: number
  /** 샘플(가상) 데이터 인원 */
  sample: number
  /** 협업 브랜드 + 일반 업로드 */
  classified: number
  channel_type: Record<ChannelType, number>
  last_classified_at: string | null
}
