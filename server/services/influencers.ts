/**
 * 053-F02 인플루언서 DB 최소 검색·필터 / 053-F03 채널 분류(협업 브랜드 / 일반 업로드)
 *
 *  - 검색어는 핸들(@ 유무 무관)·이름·태그·최근 협업 브랜드·지역·카테고리·플랫폼·채널 분류 이름에서 찾습니다
 *    (대소문자 무시, 띄어쓴 단어는 모두 포함 — 단어를 버리지 않습니다). '협업 브랜드'·'미분류'로 검색하면 그 분류의 채널이 나옵니다.
 *  - 지역 필터는 지역 값과 정확히 같은 사람만 고릅니다(지역 목록의 숫자 = 고른 뒤 목록 수).
 *  - 조건에 맞는 사람이 없으면 404 가 아니라 빈 목록(items: [], total: 0)을 돌려줍니다. (검수: 빈 결과가 보인다)
 *  - 집계(facets)는 "그 집계의 자기 필터만 뺀" 현재 조건으로 셉니다. 그래서 분류 탭·플랫폼 칩의 숫자가 항상 의미가 있습니다.
 *  - 채널 분류를 바꾸면 분류 시각·분류한 사람을 함께 저장하고 활동 기록을 남깁니다. 분류값은 목록·검색·필터에 바로 반영됩니다.
 *    수행 주체(우리/상대)는 미정이므로, 누가 분류하든 같은 API·화면으로 저장합니다.
 *  - 수정 요청에 화면이 본 값(expected)을 함께 보내면, 그사이 다른 곳에서 바뀐 값을 모르고 덮어쓰지 않게 409 로 알려 줍니다.
 */
import {
  CHANNEL_TYPES,
  CHANNEL_TYPE_LABEL,
  CHANNEL_TYPE_LABEL_ALIASES,
  FOLLOWER_TIERS,
  INFLUENCER_CATEGORIES,
  PLATFORMS,
  PLATFORM_LABEL,
  campaignCode,
  type CampaignStatus,
  type ChannelType,
  type FollowerTier,
  type ParticipationStage,
  type Platform,
} from '../../shared/domain.js'
import {
  MAX_TAGS,
  normalizeTags,
  type ChannelTypeBulkResult,
  type InfluencerDetail,
  type InfluencerParticipation,
  type InfluencerSearchFacets,
  type InfluencerSearchResult,
  type InfluencerSummary,
} from '../../shared/influencers.js'
import type { InfluencerQuery } from '../../shared/schemas.js'
import type { Influencer } from '../../shared/types.js'
import type { Actor, AppContext } from '../context.js'
import { bool, parseJson } from '../db.js'
import { AppError, conflict, notFound, pageOffset } from '../http.js'
import { logActivity, mapActivity } from './activity.js'
import { josa } from '../../shared/text.js'

/* ── 행 → DTO ──────────────────────────────────────────── */

interface InfluencerRow {
  id: number
  handle: string
  display_name: string
  platform: Platform
  followers: number
  avg_views: number | null
  engagement_rate: number | null
  category: string
  region: string | null
  channel_type: ChannelType
  channel_type_updated_at: string | null
  channel_type_updated_by: string | null
  recent_brands: string
  tags: string
  email: string | null
  note: string | null
  profile_url: string | null
  is_sample: number
  created_at: string
  updated_at: string
}

function stringList(value: unknown): string[] {
  const parsed = parseJson<unknown>(value, [])
  return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
}

export function mapInfluencer(row: InfluencerRow): Influencer {
  return {
    id: row.id,
    handle: row.handle,
    display_name: row.display_name,
    platform: row.platform,
    followers: row.followers,
    avg_views: row.avg_views,
    engagement_rate: row.engagement_rate,
    category: row.category,
    region: row.region,
    channel_type: row.channel_type,
    channel_type_updated_at: row.channel_type_updated_at,
    channel_type_updated_by: row.channel_type_updated_by,
    recent_brands: stringList(row.recent_brands),
    tags: stringList(row.tags),
    email: row.email,
    note: row.note,
    profile_url: row.profile_url,
    is_sample: bool(row.is_sample),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export function getInfluencer(ctx: Pick<AppContext, 'db'>, id: number): Influencer {
  const row = ctx.db.get<InfluencerRow>('SELECT * FROM influencers WHERE id = ?', [id])
  if (!row) throw notFound(`인플루언서 #${id}`)
  return mapInfluencer(row)
}

function listByIds(ctx: Pick<AppContext, 'db'>, ids: number[]): Influencer[] {
  if (!ids.length) return []
  const rows = ctx.db.all<InfluencerRow>(`SELECT * FROM influencers WHERE id IN (${ids.map(() => '?').join(',')})`, ids)
  const byId = new Map(rows.map((r) => [r.id, mapInfluencer(r)]))
  return ids.map((id) => byId.get(id)).filter((v): v is Influencer => v !== undefined)
}

/* ── 검색 조건 ─────────────────────────────────────────── */

/** 집계에서 "자기 필터만 빼기" 위해 조건마다 어느 필터에서 왔는지 표시합니다. */
type FilterKey = 'q' | 'platform' | 'category' | 'channel_type' | 'tier' | 'followers' | 'min_er' | 'region'

interface Condition {
  key: FilterKey
  sql: string
  params: Record<string, string | number>
}

/** LIKE 특수문자(%, _, \)를 그대로 찾도록 이스케이프하고 부분 일치 패턴으로 감쌉니다. */
export function likeContains(term: string): string {
  return `%${term.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`
}

/**
 * 검색어를 단어로 나눕니다. 핸들 앞의 @ 는 떼고 비교합니다(@ 유무 무관). 같은 단어는 한 번만 씁니다.
 * 단어 수를 자르지 않습니다 — 단어를 버리면 "조건에 맞지 않는" 사람이 결과에 섞입니다. (검색어 100자 제한이 상한)
 */
export function searchTerms(q: string | undefined): string[] {
  if (!q) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of q.split(/\s+/)) {
    const t = raw.replace(/^[@＠]+/, '').trim()
    if (!t || seen.has(t.toLowerCase())) continue
    seen.add(t.toLowerCase())
    out.push(t)
  }
  return out
}

const jsonArrayLike = (column: string, param: string) =>
  `EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(${column}) THEN ${column} ELSE '[]' END) je WHERE je.value LIKE :${param} ESCAPE '\\')`

const sqlText = (s: string) => `'${s.replace(/'/g, "''")}'`
/** 채널 분류 검색용 이름 — 지금 라벨 + 바꾸기 전 라벨(옛 이름으로 검색해도 찾도록) */
const CHANNEL_TYPE_SEARCH_TEXT: Record<string, string> = Object.fromEntries(
  Object.entries(CHANNEL_TYPE_LABEL).map(([k, v]) => [k, [v, ...CHANNEL_TYPE_LABEL_ALIASES[k as ChannelType]].join(' ')]),
)
/** 코드값 → 화면 이름 (검색어가 '광고 이력 있음'·'유튜브' 같은 화면 이름이어도 찾도록) */
const labelCase = (column: string, labels: Record<string, string>) =>
  `(CASE ${column} ${Object.entries(labels)
    .map(([k, v]) => `WHEN ${sqlText(k)} THEN ${sqlText(v)}`)
    .join(' ')} ELSE '' END)`

function buildConditions(query: InfluencerQuery): Condition[] {
  const conds: Condition[] = []
  searchTerms(query.q).forEach((term, i) => {
    const p = `q${i}`
    conds.push({
      key: 'q',
      sql: `(i.handle LIKE :${p} ESCAPE '\\'
          OR i.display_name LIKE :${p} ESCAPE '\\'
          OR COALESCE(i.region, '') LIKE :${p} ESCAPE '\\'
          OR i.category LIKE :${p} ESCAPE '\\'
          OR i.platform LIKE :${p} ESCAPE '\\'
          OR ${labelCase('i.platform', PLATFORM_LABEL)} LIKE :${p} ESCAPE '\\'
          OR ${labelCase('i.channel_type', CHANNEL_TYPE_SEARCH_TEXT)} LIKE :${p} ESCAPE '\\'
          OR ${jsonArrayLike('i.tags', p)}
          OR ${jsonArrayLike('i.recent_brands', p)})`,
      params: { [p]: likeContains(term) },
    })
  })
  if (query.platform) conds.push({ key: 'platform', sql: 'i.platform = :platform', params: { platform: query.platform } })
  if (query.category) conds.push({ key: 'category', sql: 'i.category = :category', params: { category: query.category } })
  if (query.channel_type) conds.push({ key: 'channel_type', sql: 'i.channel_type = :channel_type', params: { channel_type: query.channel_type } })
  if (query.tier) {
    const tier = FOLLOWER_TIERS.find((t) => t.key === query.tier)
    if (tier) {
      const bounded = tier.max < Number.MAX_SAFE_INTEGER
      conds.push({
        key: 'tier',
        sql: bounded ? 'i.followers BETWEEN :tier_min AND :tier_max' : 'i.followers >= :tier_min',
        params: bounded ? { tier_min: tier.min, tier_max: tier.max } : { tier_min: tier.min },
      })
    }
  }
  if (query.min_followers !== undefined) conds.push({ key: 'followers', sql: 'i.followers >= :min_followers', params: { min_followers: query.min_followers } })
  if (query.max_followers !== undefined) conds.push({ key: 'followers', sql: 'i.followers <= :max_followers', params: { max_followers: query.max_followers } })
  if (query.min_er !== undefined) conds.push({ key: 'min_er', sql: 'i.engagement_rate >= :min_er', params: { min_er: query.min_er } })
  // 지역 집계(facets.region)와 같은 기준(앞뒤 공백을 뺀 값이 정확히 같음)으로 거릅니다.
  // 부분 일치로 거르면 '서울'을 골랐을 때 '서울 강남구'까지 섞여, 지역 목록의 숫자와 결과 수가 달라집니다.
  if (query.region) conds.push({ key: 'region', sql: "trim(COALESCE(i.region, '')) = :region", params: { region: query.region.trim() } })
  return conds
}

/** 조건 묶음 → WHERE 절과 그 절에서 쓰는 파라미터만 (node:sqlite 는 쓰지 않는 이름 파라미터를 거부합니다) */
function whereOf(conds: Condition[], exclude?: FilterKey): { sql: string; params: Record<string, string | number> } {
  const used = exclude ? conds.filter((c) => c.key !== exclude) : conds
  const params: Record<string, string | number> = {}
  for (const c of used) Object.assign(params, c.params)
  return { sql: used.length ? `WHERE ${used.map((c) => c.sql).join(' AND ')}` : '', params }
}

const ORDER_BY: Record<InfluencerQuery['sort'], string> = {
  followers_desc: 'i.followers DESC, i.id ASC',
  followers_asc: 'i.followers ASC, i.id ASC',
  er_desc: 'i.engagement_rate IS NULL, i.engagement_rate DESC, i.followers DESC, i.id ASC',
  views_desc: 'i.avg_views IS NULL, i.avg_views DESC, i.followers DESC, i.id ASC',
  recent: 'i.created_at DESC, i.id DESC',
  name: 'i.display_name ASC, i.handle ASC, i.id ASC',
}

function zeroRecord<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>
}

function groupCounts(ctx: Pick<AppContext, 'db'>, column: string, conds: Condition[], exclude: FilterKey): Array<{ k: string; n: number }> {
  const w = whereOf(conds, exclude)
  return ctx.db.all<{ k: string; n: number }>(`SELECT ${column} AS k, COUNT(*) AS n FROM influencers i ${w.sql} GROUP BY 1`, w.params)
}

function buildFacets(ctx: Pick<AppContext, 'db'>, conds: Condition[]): InfluencerSearchFacets {
  const channel = zeroRecord(CHANNEL_TYPES)
  let total = 0
  for (const r of groupCounts(ctx, 'i.channel_type', conds, 'channel_type')) {
    channel[r.k as ChannelType] = r.n
    total += r.n
  }

  const platform = zeroRecord(PLATFORMS)
  for (const r of groupCounts(ctx, 'i.platform', conds, 'platform')) platform[r.k as Platform] = r.n

  const category: Record<string, number> = zeroRecord(INFLUENCER_CATEGORIES)
  for (const r of groupCounts(ctx, 'i.category', conds, 'category')) category[r.k] = r.n

  // 지역: 많은 순. 지역이 비어 있는 사람은 지역 칩으로 고를 수 없으므로 집계에서 뺍니다.
  const region: Record<string, number> = {}
  for (const r of groupCounts(ctx, "COALESCE(trim(i.region), '')", conds, 'region')
    .filter((r) => r.k !== '')
    .sort((a, b) => b.n - a.n || a.k.localeCompare(b.k, 'ko'))) {
    region[r.k] = r.n
  }

  // 팔로워 규모: 구간 경계는 상수이므로 SQL 에 그대로 씁니다.
  const tierCols = FOLLOWER_TIERS.map((t) =>
    t.max < Number.MAX_SAFE_INTEGER
      ? `COALESCE(SUM(CASE WHEN i.followers BETWEEN ${t.min} AND ${t.max} THEN 1 ELSE 0 END), 0) AS ${t.key}`
      : `COALESCE(SUM(CASE WHEN i.followers >= ${t.min} THEN 1 ELSE 0 END), 0) AS ${t.key}`,
  ).join(', ')
  const tw = whereOf(conds, 'tier')
  const tierRow = ctx.db.get<Record<FollowerTier, number>>(`SELECT ${tierCols} FROM influencers i ${tw.sql}`, tw.params)
  const tier = zeroRecord(FOLLOWER_TIERS.map((t) => t.key))
  for (const t of FOLLOWER_TIERS) tier[t.key] = Number(tierRow?.[t.key] ?? 0)

  return { total, channel_type: channel, platform, category, region, tier }
}

/** 053-F02 목록 검색 — 결과가 없으면 빈 목록 */
export function searchInfluencers(ctx: Pick<AppContext, 'db'>, query: InfluencerQuery): InfluencerSearchResult {
  const conds = buildConditions(query)
  const w = whereOf(conds)
  const total = ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM influencers i ${w.sql}`, w.params)!.n
  const rows = ctx.db.all<InfluencerRow>(`SELECT i.* FROM influencers i ${w.sql} ORDER BY ${ORDER_BY[query.sort]} LIMIT :limit OFFSET :offset`, {
    ...w.params,
    limit: query.page_size,
    offset: pageOffset(query.page, query.page_size),
  })
  return {
    items: rows.map(mapInfluencer),
    total,
    page: query.page,
    page_size: query.page_size,
    facets: buildFacets(ctx, conds),
  }
}

/** DB 전체 채널 분류 현황 (필터와 무관) */
export function influencerSummary(ctx: Pick<AppContext, 'db'>): InfluencerSummary {
  const channel = zeroRecord(CHANNEL_TYPES)
  let total = 0
  for (const r of ctx.db.all<{ k: ChannelType; n: number }>('SELECT channel_type AS k, COUNT(*) AS n FROM influencers GROUP BY channel_type')) {
    channel[r.k] = r.n
    total += r.n
  }
  const row = ctx.db.get<{ sample: number | null; last: string | null }>(
    'SELECT SUM(CASE WHEN is_sample = 1 THEN 1 ELSE 0 END) AS sample, MAX(channel_type_updated_at) AS last FROM influencers',
  )
  return {
    total,
    sample: Number(row?.sample ?? 0),
    classified: channel.brand_collab + channel.general_upload,
    channel_type: channel,
    last_classified_at: row?.last ?? null,
  }
}

/* ── 상세 ──────────────────────────────────────────────── */

interface ParticipationJoinRow {
  id: number
  stage: ParticipationStage
  content_url: string | null
  created_at: string
  updated_at: string
  c_id: number
  c_name: string
  c_status: CampaignStatus
  c_product_name: string
}

export function listInfluencerParticipations(ctx: Pick<AppContext, 'db'>, influencerId: number): InfluencerParticipation[] {
  return ctx.db
    .all<ParticipationJoinRow>(
      `SELECT p.id, p.stage, p.content_url, p.created_at, p.updated_at,
              c.id AS c_id, c.name AS c_name, c.status AS c_status, c.product_name AS c_product_name
         FROM participations p
         JOIN campaigns c ON c.id = p.campaign_id
        WHERE p.influencer_id = ?
        ORDER BY p.updated_at DESC, p.id DESC`,
      [influencerId],
    )
    .map((r) => ({
      id: r.id,
      stage: r.stage,
      content_url: r.content_url,
      created_at: r.created_at,
      updated_at: r.updated_at,
      campaign: { id: r.c_id, code: campaignCode(r.c_id), name: r.c_name, status: r.c_status, product_name: r.c_product_name },
    }))
}

const safeMeta = "CASE WHEN json_valid(a.meta) THEN a.meta ELSE '{}' END"
/** meta 안의 id 배열에 이 사람이 들어 있는지 (일괄 분류의 $.ids, 캠페인 추가의 $.influencer_ids) */
const metaIdsHave = (pathSql: string) => `EXISTS (SELECT 1 FROM json_each(${safeMeta}, ${pathSql}) j WHERE j.value = :id)`
/** 캠페인 추가 기록: 실제로 추가된 사람 목록($.added_ids)이 있으면 그것으로, 없으면 요청한 사람 목록($.influencer_ids)으로 */
const addedIdsPath = `(CASE WHEN json_type(${safeMeta}, '$.added_ids') = 'array' THEN '$.added_ids' ELSE '$.influencer_ids' END)`

/**
 * 이 인플루언서의 활동: 개별 수정 + 이 사람이 포함된 일괄 분류 + 캠페인에 추가 + 참여 단계 변경 + 이 사람에게 보낼 메일(초안·승인·발송).
 * 캠페인·메일 기록에는 어느 캠페인인지 보이도록 meta.campaign_id 를 채워 돌려줍니다.
 */
export function listInfluencerActivity(ctx: Pick<AppContext, 'db'>, influencerId: number, limit = 50) {
  const rows = ctx.db.all<Parameters<typeof mapActivity>[0]>(
    `SELECT a.* FROM activity_log a
      WHERE (a.entity_type = 'influencer' AND a.entity_id = :id)
         OR (a.entity_type = 'influencer' AND a.entity_id IS NULL AND a.action = 'influencer.channel_type_bulk' AND ${metaIdsHave("'$.ids'")})
         OR (a.entity_type = 'campaign' AND a.action = 'participants.added' AND ${metaIdsHave(addedIdsPath)})
         OR (a.entity_type = 'participation' AND a.entity_id IN (SELECT p.id FROM participations p WHERE p.influencer_id = :id))
         OR (a.entity_type = 'email_draft' AND a.entity_id IN (SELECT d.id FROM email_drafts d WHERE d.influencer_id = :id))
      ORDER BY a.id DESC
      LIMIT :limit`,
    { id: influencerId, limit },
  )
  const draftCampaign = new Map(
    ctx.db
      .all<{ id: number; campaign_id: number | null }>('SELECT id, campaign_id FROM email_drafts WHERE influencer_id = ?', [influencerId])
      .map((d) => [d.id, d.campaign_id]),
  )
  const entries = rows.map((row) => {
    const entry = mapActivity(row)
    const fromMeta = entry.meta?.campaign_id
    const campaignId =
      typeof fromMeta === 'number'
        ? fromMeta
        : entry.entity_type === 'campaign'
          ? entry.entity_id
          : entry.entity_type === 'email_draft' && entry.entity_id !== null
            ? (draftCampaign.get(entry.entity_id) ?? null)
            : null
    return { entry, campaignId }
  })
  const ids = [...new Set(entries.map((e) => e.campaignId).filter((v): v is number => typeof v === 'number'))]
  const names = new Map(
    ids.length
      ? ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM campaigns WHERE id IN (${ids.map(() => '?').join(',')})`, ids).map((c) => [c.id, c.name])
      : [],
  )
  return entries.map(({ entry, campaignId }) =>
    campaignId ? { ...entry, meta: { ...(entry.meta ?? {}), campaign_id: campaignId, campaign_name: names.get(campaignId) ?? null } } : entry,
  )
}

export function getInfluencerDetail(ctx: Pick<AppContext, 'db'>, id: number): InfluencerDetail {
  const influencer = getInfluencer(ctx, id)
  return { influencer, participations: listInfluencerParticipations(ctx, id), activity: listInfluencerActivity(ctx, id) }
}

/* ── 수정 (053-F03 채널 분류 · 태그 · 메모 · 이메일) ────── */

export interface InfluencerPatch {
  channel_type?: ChannelType
  note?: string
  /** 태그 전체 목록 */
  tags?: string[]
  /** 지금 태그에 더할 태그 (tags 와 함께 쓰지 않음) */
  add_tags?: string[]
  /** 지금 태그에서 뺄 태그 (대소문자 무시) */
  remove_tags?: string[]
  email?: string | null
  /** 화면이 마지막으로 본 값 — 서버 값과 다르면 409 (다른 탭·다른 운영자가 먼저 바꾼 경우) */
  expected?: { channel_type?: ChannelType; note?: string | null; email?: string | null }
}

const sameText = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim() === (b ?? '').trim()

/** 그사이 다른 곳에서 바뀐 값을 모르고 덮어쓰려는지 확인합니다. 바꾸려는 값이 이미 서버 값과 같으면 충돌로 보지 않습니다. */
function assertNotStale(current: Influencer, patch: InfluencerPatch) {
  const exp = patch.expected
  if (!exp) return
  const stale = (code: string, message: string) => conflict(code, message, { influencer: current })
  if (
    exp.channel_type !== undefined &&
    patch.channel_type !== undefined &&
    patch.channel_type !== current.channel_type &&
    exp.channel_type !== current.channel_type
  ) {
    throw stale(
      'CHANNEL_TYPE_CHANGED',
      `다른 곳에서 채널 분류가 먼저 '${CHANNEL_TYPE_LABEL[current.channel_type]}'(으)로 바뀌었어요. 최신 상태를 불러왔으니 확인한 뒤 다시 골라 주세요.`,
    )
  }
  if (exp.note !== undefined && patch.note !== undefined && !sameText(patch.note, current.note) && !sameText(exp.note, current.note)) {
    throw stale('NOTE_CHANGED', '다른 곳에서 메모가 먼저 수정됐어요. 지금 저장된 메모를 확인한 뒤 다시 저장해 주세요. (입력한 내용은 그대로 남아 있어요)')
  }
  if (exp.email !== undefined && patch.email !== undefined && !sameText(patch.email, current.email) && !sameText(exp.email, current.email)) {
    throw stale(
      'EMAIL_CHANGED',
      `다른 곳에서 이메일이 먼저 ${current.email ? `'${current.email}'(으)로 바뀌었어요` : '삭제됐어요'}. 확인한 뒤 다시 저장해 주세요.`,
    )
  }
}

/** tags(전체 목록) 또는 add_tags/remove_tags(현재 값 기준 더하기·빼기)로 다음 태그 목록을 만듭니다. */
function nextTags(current: readonly string[], patch: InfluencerPatch): string[] | undefined {
  if (patch.tags !== undefined) return patch.tags
  if (patch.add_tags === undefined && patch.remove_tags === undefined) return undefined
  const remove = new Set((patch.remove_tags ?? []).map((t) => t.toLowerCase()))
  const next = normalizeTags([...current.filter((t) => !remove.has(t.toLowerCase())), ...(patch.add_tags ?? [])])
  if (next.length > MAX_TAGS && next.length > current.length) {
    throw new AppError(422, 'VALIDATION_ERROR', `태그는 ${MAX_TAGS}개까지 붙일 수 있어요. (지금 ${current.length}개)`, {
      tags: `태그는 ${MAX_TAGS}개까지 붙일 수 있어요.`,
    })
  }
  return next
}

function channelChangeMessage(handle: string, from: ChannelType, to: ChannelType): string {
  return `${handle}: 채널 분류를 '${CHANNEL_TYPE_LABEL[from]}' → ${josa(`'${CHANNEL_TYPE_LABEL[to]}'`, '으로/로')} 변경했어요.`
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

function describeTagChange(before: readonly string[], after: readonly string[]): string {
  const added = after.filter((t) => !before.includes(t))
  const removed = before.filter((t) => !after.includes(t))
  const parts = [...added.map((t) => `+${t}`), ...removed.map((t) => `−${t}`)]
  return parts.length ? `태그 ${parts.join(' ')}` : '태그 순서 변경'
}

export function updateInfluencer(ctx: AppContext, id: number, patch: InfluencerPatch, actor: Actor = '운영자'): Influencer {
  return ctx.db.transaction(() => {
    const current = getInfluencer(ctx, id)
    assertNotStale(current, patch)
    const now = ctx.now().toISOString()
    const sets: string[] = []
    const params: Record<string, string | number | null> = { id, now }
    const changes: string[] = []
    const fields: string[] = []

    const channelChanged = patch.channel_type !== undefined && patch.channel_type !== current.channel_type
    if (channelChanged) {
      sets.push('channel_type = :channel_type', 'channel_type_updated_at = :now', 'channel_type_updated_by = :actor')
      params.channel_type = patch.channel_type!
      params.actor = actor
    }
    const tags = nextTags(current.tags, patch)
    if (tags !== undefined && !sameList(tags, current.tags)) {
      sets.push('tags = :tags')
      params.tags = JSON.stringify(tags)
      changes.push(describeTagChange(current.tags, tags))
      fields.push('tags')
    }
    if (patch.note !== undefined) {
      const next = patch.note.trim() === '' ? null : patch.note
      if (next !== current.note) {
        sets.push('note = :note')
        params.note = next
        changes.push(next === null ? '메모 삭제' : current.note ? '메모 수정' : '메모 등록')
        fields.push('note')
      }
    }
    if (patch.email !== undefined) {
      const next = patch.email ? patch.email.trim() : null
      if (next !== current.email) {
        sets.push('email = :email')
        params.email = next
        changes.push(next === null ? '이메일 삭제' : current.email ? '이메일 변경' : '이메일 등록')
        fields.push('email')
      }
    }
    if (!sets.length) return current

    ctx.db.run(`UPDATE influencers SET ${sets.join(', ')}, updated_at = :now WHERE id = :id`, params)
    if (channelChanged) {
      logActivity(ctx, {
        entityType: 'influencer',
        entityId: id,
        action: 'influencer.channel_type_changed',
        actor,
        message: channelChangeMessage(current.handle, current.channel_type, patch.channel_type!),
        meta: { from: current.channel_type, to: patch.channel_type },
      })
    }
    if (changes.length) {
      logActivity(ctx, {
        entityType: 'influencer',
        entityId: id,
        action: 'influencer.updated',
        actor,
        message: `${current.handle}: 정보를 수정했어요 — ${changes.join(', ')}`,
        meta: { fields },
      })
    }
    return getInfluencer(ctx, id)
  })
}

/** 053-F03 채널 분류 일괄 변경 — 한 트랜잭션. 없는 id 가 하나라도 있으면 아무것도 바꾸지 않고 404. */
export function bulkSetChannelType(ctx: AppContext, ids: number[], channelType: ChannelType, actor: Actor = '운영자'): ChannelTypeBulkResult {
  return ctx.db.transaction(() => {
    const unique = [...new Set(ids)]
    const rows = ctx.db.all<{ id: number; channel_type: ChannelType }>(
      `SELECT id, channel_type FROM influencers WHERE id IN (${unique.map(() => '?').join(',')})`,
      unique,
    )
    if (rows.length !== unique.length) {
      const found = new Set(rows.map((r) => r.id))
      const missing = unique.filter((id) => !found.has(id))
      throw new AppError(
        404,
        'NOT_FOUND',
        `찾을 수 없는 인플루언서가 있어요(#${missing.join(', #')}). 목록을 새로고침한 뒤 다시 선택해 주세요.`,
        undefined,
        { missing_ids: missing },
      )
    }
    const toChange = rows.filter((r) => r.channel_type !== channelType)
    if (toChange.length) {
      const now = ctx.now().toISOString()
      const changeIds = toChange.map((r) => r.id)
      ctx.db.run(
        `UPDATE influencers SET channel_type = ?, channel_type_updated_at = ?, channel_type_updated_by = ?, updated_at = ?
          WHERE id IN (${changeIds.map(() => '?').join(',')})`,
        [channelType, now, actor, now, ...changeIds],
      )
      const from = zeroRecord(CHANNEL_TYPES)
      for (const r of toChange) from[r.channel_type]++
      const fromText = CHANNEL_TYPES.filter((t) => from[t] > 0)
        .map((t) => `${CHANNEL_TYPE_LABEL[t]} ${from[t]}명`)
        .join(' · ')
      const unchanged = unique.length - toChange.length
      logActivity(ctx, {
        entityType: 'influencer',
        entityId: null,
        action: 'influencer.channel_type_bulk',
        actor,
        message: `인플루언서 ${toChange.length}명의 채널 분류를 ${josa(`'${CHANNEL_TYPE_LABEL[channelType]}'`, '으로/로')} 일괄 변경했어요(이전: ${fromText}${unchanged ? ` · 이미 같은 분류 ${unchanged}명은 그대로` : ''})`,
        meta: { ids: changeIds, to: channelType, from, unchanged },
      })
    }
    return { updated: toChange.length, unchanged: unique.length - toChange.length, items: listByIds(ctx, unique) }
  })
}
