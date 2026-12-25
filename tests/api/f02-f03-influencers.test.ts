/**
 * 053-F02 기존 인플루언서 DB 최소 검색·필터 / 053-F03 채널 분류(협업 브랜드 / 일반 업로드)
 * 검수 기준:
 *  - F02 "조건에 맞는 목록이 나오고, 없는 경우는 빈 결과가 보인다"
 *  - F03 "분류값이 목록에 남고 검색·필터에 반영된다. 수행 주체(우리/상대)는 미정"
 */
import { describe, expect, it } from 'vitest'
import type { AppContext } from '../../server/context'
import { createTestEnv, insertInfluencer, type TestEnv } from '../helpers'

const BASE = '/api/admin/influencers'

interface Seed {
  handle: string
  display_name: string
  platform: string
  followers: number
  category: string
  channel_type: string
  engagement_rate: number | null
  avg_views: number | null
  region: string | null
  tags: string[]
  recent_brands: string[]
  email?: string | null
  created_at: string
}

/** 테스트용 인플루언서 — 태그·브랜드·평균 조회수까지 넣으려고 insertInfluencer 뒤에 직접 갱신합니다. */
function seed(ctx: AppContext, s: Seed): number {
  const id = insertInfluencer(ctx, {
    handle: s.handle,
    display_name: s.display_name,
    platform: s.platform,
    followers: s.followers,
    category: s.category,
    channel_type: s.channel_type,
    engagement_rate: s.engagement_rate ?? 0,
    region: s.region ?? undefined,
    email: s.email === undefined ? `${s.handle.replace(/[^a-z0-9]/gi, '')}@example.com` : s.email,
  })
  ctx.db.run(
    'UPDATE influencers SET engagement_rate = ?, avg_views = ?, region = ?, tags = ?, recent_brands = ?, created_at = ?, updated_at = ? WHERE id = ?',
    [s.engagement_rate, s.avg_views, s.region, JSON.stringify(s.tags), JSON.stringify(s.recent_brands), s.created_at, s.created_at, id],
  )
  return id
}

interface Fixture {
  env: TestEnv
  ids: Record<string, number>
}

/**
 *  key     handle            이름    플랫폼     팔로워     카테고리  분류            참여율  조회수   지역   태그              브랜드
 *  minji   @minji.skin       김민지  instagram  12,000     뷰티     brand_collab    4.2    9,000   서울   스킨케어, 릴스     루미에르랩
 *  seoyeon @glow_seoyeon     이서연  youtube    250,000    뷰티     general_upload  2.1    180,000 경기   메이크업          -
 *  jiwoo   @jiwoo_kitchen    박지우  instagram  5,400      푸드     unclassified    7.5    2,000   대구   레시피, 홈카페     -
 *  haeun   @haeun.home       최하은  blog       48,000     리빙     brand_collab    null   null    서울   인테리어          포근홈, 하우스노트
 *  sua     @fit.sua          정수아  tiktok     1,200,000  헬스     unclassified    1.1    900,000 부산   홈트, 다이어트     -
 *  yerin   @yerin_ootd       강예린  instagram  86,000     패션     general_upload  3.3    40,000  null   데일리룩          모던핏
 */
function fixture(): Fixture {
  const env = createTestEnv()
  const ctx = env.ctx
  const ids: Record<string, number> = {}
  ids.minji = seed(ctx, { handle: '@minji.skin', display_name: '김민지', platform: 'instagram', followers: 12_000, category: '뷰티', channel_type: 'brand_collab', engagement_rate: 4.2, avg_views: 9_000, region: '서울', tags: ['스킨케어', '릴스'], recent_brands: ['루미에르랩'], created_at: '2026-10-01T00:00:00.000Z' })
  ids.seoyeon = seed(ctx, { handle: '@glow_seoyeon', display_name: '이서연', platform: 'youtube', followers: 250_000, category: '뷰티', channel_type: 'general_upload', engagement_rate: 2.1, avg_views: 180_000, region: '경기', tags: ['메이크업'], recent_brands: [], created_at: '2026-10-05T00:00:00.000Z' })
  ids.jiwoo = seed(ctx, { handle: '@jiwoo_kitchen', display_name: '박지우', platform: 'instagram', followers: 5_400, category: '푸드', channel_type: 'unclassified', engagement_rate: 7.5, avg_views: 2_000, region: '대구', tags: ['레시피', '홈카페'], recent_brands: [], email: null, created_at: '2026-10-09T00:00:00.000Z' })
  ids.haeun = seed(ctx, { handle: '@haeun.home', display_name: '최하은', platform: 'blog', followers: 48_000, category: '리빙', channel_type: 'brand_collab', engagement_rate: null, avg_views: null, region: '서울', tags: ['인테리어'], recent_brands: ['포근홈', '하우스노트'], created_at: '2026-09-20T00:00:00.000Z' })
  ids.sua = seed(ctx, { handle: '@fit.sua', display_name: '정수아', platform: 'tiktok', followers: 1_200_000, category: '헬스', channel_type: 'unclassified', engagement_rate: 1.1, avg_views: 900_000, region: '부산', tags: ['홈트', '다이어트'], recent_brands: [], created_at: '2026-11-01T00:00:00.000Z' })
  ids.yerin = seed(ctx, { handle: '@yerin_ootd', display_name: '강예린', platform: 'instagram', followers: 86_000, category: '패션', channel_type: 'general_upload', engagement_rate: 3.3, avg_views: 40_000, region: null, tags: ['데일리룩'], recent_brands: ['모던핏'], created_at: '2026-10-20T00:00:00.000Z' })
  return { env, ids }
}

async function search(env: TestEnv, query: Record<string, string | number> = {}) {
  const qs = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)])).toString()
  return env.call('GET', `${BASE}${qs ? `?${qs}` : ''}`)
}

const handles = (body: { items: Array<{ handle: string }> }) => body.items.map((i) => i.handle)

describe('053-F02 검색어', () => {
  it('핸들은 @ 가 있든 없든, 대소문자와 상관없이 찾는다', async () => {
    const { env } = fixture()
    for (const q of ['minji', '@minji', 'MINJI.SKIN', '@MinJi']) {
      const res = await search(env, { q })
      expect(res.status, q).toBe(200)
      expect(handles(res.body), q).toEqual(['@minji.skin'])
    }
  })

  it('이름·태그·최근 협업 브랜드·지역으로 찾는다', async () => {
    const { env } = fixture()
    expect(handles((await search(env, { q: '서연' })).body)).toEqual(['@glow_seoyeon'])
    expect(handles((await search(env, { q: '홈카페' })).body)).toEqual(['@jiwoo_kitchen'])
    expect(handles((await search(env, { q: '하우스노트' })).body)).toEqual(['@haeun.home'])
    expect(handles((await search(env, { q: '모던' })).body)).toEqual(['@yerin_ootd'])
    expect(handles((await search(env, { q: '부산' })).body)).toEqual(['@fit.sua'])
    // 지역 '서울' 2명 (팔로워 많은 순 기본 정렬)
    expect(handles((await search(env, { q: '서울' })).body)).toEqual(['@haeun.home', '@minji.skin'])
  })

  it('띄어 쓴 단어는 모두 포함하는 사람만 찾는다', async () => {
    const { env } = fixture()
    expect(handles((await search(env, { q: '서울 인테리어' })).body)).toEqual(['@haeun.home'])
    expect(handles((await search(env, { q: '서울 다이어트' })).body)).toEqual([])
  })

  it('LIKE 특수문자(%, _)는 글자 그대로 찾는다', async () => {
    const { env } = fixture()
    expect((await search(env, { q: '%' })).body.total).toBe(0)
    // '_' 는 와일드카드가 아니라 밑줄 자체로 찾는다 → 핸들에 '_' 가 있는 3명
    expect(handles((await search(env, { q: '_' })).body).sort()).toEqual(['@glow_seoyeon', '@jiwoo_kitchen', '@yerin_ootd'])
  })

  it('조건에 맞는 사람이 없으면 404 가 아니라 빈 목록(total 0)을 돌려준다', async () => {
    const { env } = fixture()
    const res = await search(env, { q: '존재하지않는채널' })
    expect(res.status).toBe(200)
    expect(res.body.items).toEqual([])
    expect(res.body.total).toBe(0)
    expect(res.body.facets.total).toBe(0)
    const none = await search(env, { category: '테크' })
    expect(none.status).toBe(200)
    expect(none.body.items).toEqual([])
    expect(none.body.total).toBe(0)
  })
})

describe('053-F02 필터', () => {
  it('플랫폼·카테고리·채널 분류·지역 필터', async () => {
    const { env } = fixture()
    expect(handles((await search(env, { platform: 'instagram' })).body)).toEqual(['@yerin_ootd', '@minji.skin', '@jiwoo_kitchen'])
    expect(handles((await search(env, { category: '뷰티' })).body)).toEqual(['@glow_seoyeon', '@minji.skin'])
    expect(handles((await search(env, { channel_type: 'brand_collab' })).body)).toEqual(['@haeun.home', '@minji.skin'])
    expect(handles((await search(env, { channel_type: 'unclassified' })).body)).toEqual(['@fit.sua', '@jiwoo_kitchen'])
    expect(handles((await search(env, { region: '서울' })).body)).toEqual(['@haeun.home', '@minji.skin'])
  })

  it('팔로워 규모(나노/마이크로/매크로/메가)와 팔로워 범위', async () => {
    const { env } = fixture()
    expect(handles((await search(env, { tier: 'nano' })).body)).toEqual(['@jiwoo_kitchen'])
    expect(handles((await search(env, { tier: 'micro' })).body)).toEqual(['@yerin_ootd', '@haeun.home', '@minji.skin'])
    expect(handles((await search(env, { tier: 'macro' })).body)).toEqual(['@glow_seoyeon'])
    expect(handles((await search(env, { tier: 'mega' })).body)).toEqual(['@fit.sua'])
    expect(handles((await search(env, { min_followers: 40_000, max_followers: 100_000 })).body)).toEqual(['@yerin_ootd', '@haeun.home'])
    // "12,000" 처럼 쉼표가 있어도 숫자로 읽는다
    expect(handles((await search(env, { max_followers: '12,000' })).body)).toEqual(['@minji.skin', '@jiwoo_kitchen'])
  })

  it('최소 참여율 — 참여율이 없는 채널(블로그)은 빠진다', async () => {
    const { env } = fixture()
    expect(handles((await search(env, { min_er: 3.3 })).body)).toEqual(['@yerin_ootd', '@minji.skin', '@jiwoo_kitchen'])
    expect(handles((await search(env, { min_er: '4%' })).body)).toEqual(['@minji.skin', '@jiwoo_kitchen'])
  })

  it('여러 조건을 함께 걸면 모두 만족하는 사람만 나온다', async () => {
    const { env } = fixture()
    expect(handles((await search(env, { platform: 'instagram', channel_type: 'general_upload' })).body)).toEqual(['@yerin_ootd'])
    expect(handles((await search(env, { q: '서울', channel_type: 'brand_collab', tier: 'micro', min_er: 4 })).body)).toEqual(['@minji.skin'])
    const empty = await search(env, { category: '뷰티', platform: 'tiktok' })
    expect(empty.status).toBe(200)
    expect(empty.body).toMatchObject({ items: [], total: 0 })
  })

  it('잘못된 필터 값은 422 와 한국어 메시지를 돌려준다', async () => {
    const { env } = fixture()
    const cases: Array<[Record<string, string>, string, string]> = [
      [{ platform: 'facebook' }, 'platform', '플랫폼 값이 올바르지 않아요'],
      [{ category: '자동차' }, 'category', '카테고리를 목록에서 선택해 주세요'],
      [{ channel_type: 'ad' }, 'channel_type', '채널 분류 값이 올바르지 않아요'],
      [{ tier: 'giga' }, 'tier', '팔로워 규모 값이 올바르지 않아요'],
      [{ min_followers: 'abc' }, 'min_followers', '최소 팔로워 수는 숫자로 입력해 주세요'],
      [{ min_followers: '-5' }, 'min_followers', '0 이상'],
      [{ min_followers: '5000', max_followers: '100' }, 'max_followers', '최소 팔로워 수는 최대 팔로워 수보다 클 수 없어요'],
      [{ min_er: 'high' }, 'min_er', '최소 참여율은 숫자로 입력해 주세요'],
      [{ min_er: '150' }, 'min_er', '100% 이하'],
      [{ sort: 'random' }, 'sort', '정렬 기준이 올바르지 않아요'],
      [{ page: '0' }, 'page', '페이지 번호는 1 이상'],
      [{ page_size: '500' }, 'page_size', '100명까지'],
      [{ q: 'x'.repeat(101) }, 'q', '검색어는 100자 이하'],
    ]
    for (const [query, field, text] of cases) {
      const res = await search(env, query)
      expect(res.status, JSON.stringify(query)).toBe(422)
      expect(res.body.error.code).toBe('VALIDATION_ERROR')
      expect(res.body.error.fields[field], JSON.stringify(query)).toContain(text)
      expect(res.body.error.message).toMatch(/[가-힣]/)
    }
  })

  it('빈 값으로 넘긴 필터는 조건 없음으로 본다', async () => {
    const { env } = fixture()
    const res = await search(env, { q: '', platform: '', category: '', channel_type: '', tier: '', min_er: '', region: '', sort: '' })
    expect(res.status).toBe(200)
    expect(res.body.total).toBe(6)
  })
})

describe('053-F02 집계(facets)', () => {
  it('각 집계는 자기 필터만 빼고 센다 — 분류 탭 숫자가 다른 필터를 따라간다', async () => {
    const { env } = fixture()
    const all = await search(env)
    expect(all.body.facets.total).toBe(6)
    expect(all.body.facets.channel_type).toEqual({ brand_collab: 2, general_upload: 2, unclassified: 2 })
    expect(all.body.facets.platform).toEqual({ instagram: 3, youtube: 1, tiktok: 1, blog: 1 })
    expect(all.body.facets.category['뷰티']).toBe(2)
    expect(all.body.facets.category['테크']).toBe(0)
    expect(all.body.facets.tier).toEqual({ nano: 1, micro: 3, macro: 1, mega: 1 })
    expect(all.body.facets.region).toEqual({ 서울: 2, 경기: 1, 대구: 1, 부산: 1 })

    // 협업 브랜드 탭을 골라도 분류 집계는 다른 분류 숫자를 그대로 보여 준다(자기 필터 제외)
    const collab = await search(env, { channel_type: 'brand_collab' })
    expect(collab.body.total).toBe(2)
    expect(collab.body.facets.channel_type).toEqual({ brand_collab: 2, general_upload: 2, unclassified: 2 })
    expect(collab.body.facets.total).toBe(6)
    // 대신 플랫폼 집계는 분류 필터를 따른다
    expect(collab.body.facets.platform).toEqual({ instagram: 1, youtube: 0, tiktok: 0, blog: 1 })

    // 인스타그램을 고르면 분류 탭 숫자는 인스타그램 안에서, 플랫폼 집계는 플랫폼 필터를 뺀 전체로
    const insta = await search(env, { platform: 'instagram' })
    expect(insta.body.facets.channel_type).toEqual({ brand_collab: 1, general_upload: 1, unclassified: 1 })
    expect(insta.body.facets.total).toBe(3)
    expect(insta.body.facets.platform).toEqual({ instagram: 3, youtube: 1, tiktok: 1, blog: 1 })

    // 카테고리·팔로워 규모·지역도 같은 규칙
    const beauty = await search(env, { category: '뷰티', tier: 'micro', region: '서울' })
    expect(beauty.body.total).toBe(1)
    expect(beauty.body.facets.category['리빙']).toBe(1) // 카테고리 필터만 빼면 서울·마이크로 = 김민지(뷰티)·최하은(리빙)
    expect(beauty.body.facets.tier).toEqual({ nano: 0, micro: 1, macro: 0, mega: 0 })
    expect(beauty.body.facets.region).toEqual({ 서울: 1 })
  })
})

describe('053-F02 정렬·페이지', () => {
  it('정렬 기준마다 순서가 바뀐다', async () => {
    const { env } = fixture()
    const order = async (sort: string) => handles((await search(env, { sort })).body)
    expect(await order('followers_desc')).toEqual(['@fit.sua', '@glow_seoyeon', '@yerin_ootd', '@haeun.home', '@minji.skin', '@jiwoo_kitchen'])
    expect(await order('followers_asc')).toEqual(['@jiwoo_kitchen', '@minji.skin', '@haeun.home', '@yerin_ootd', '@glow_seoyeon', '@fit.sua'])
    // 참여율이 없는 블로그 채널은 맨 뒤
    expect(await order('er_desc')).toEqual(['@jiwoo_kitchen', '@minji.skin', '@yerin_ootd', '@glow_seoyeon', '@fit.sua', '@haeun.home'])
    expect(await order('views_desc')).toEqual(['@fit.sua', '@glow_seoyeon', '@yerin_ootd', '@minji.skin', '@jiwoo_kitchen', '@haeun.home'])
    expect(await order('recent')).toEqual(['@fit.sua', '@yerin_ootd', '@jiwoo_kitchen', '@glow_seoyeon', '@minji.skin', '@haeun.home'])
    // 이름 가나다순: 강예린 김민지 박지우 이서연 정수아 최하은
    expect(await order('name')).toEqual(['@yerin_ootd', '@minji.skin', '@jiwoo_kitchen', '@glow_seoyeon', '@fit.sua', '@haeun.home'])
  })

  it('페이지를 나눠도 전체 건수는 그대로이고, 마지막 페이지 뒤는 빈 목록', async () => {
    const { env } = fixture()
    const p1 = await search(env, { page_size: 4 })
    expect(p1.body).toMatchObject({ total: 6, page: 1, page_size: 4 })
    expect(p1.body.items).toHaveLength(4)
    const p2 = await search(env, { page_size: 4, page: 2 })
    expect(handles(p2.body)).toEqual(['@minji.skin', '@jiwoo_kitchen'])
    const p3 = await search(env, { page_size: 4, page: 3 })
    expect(p3.status).toBe(200)
    expect(p3.body.items).toEqual([])
    expect(p3.body.total).toBe(6)
    const def = await search(env)
    expect(def.body.page_size).toBe(24)
  })

  it('DTO 모양 — 태그·브랜드는 배열, 샘플 여부는 boolean', async () => {
    const { env, ids } = fixture()
    const res = await search(env, { q: 'haeun' })
    const item = res.body.items[0]
    expect(item.id).toBe(ids.haeun)
    expect(item.recent_brands).toEqual(['포근홈', '하우스노트'])
    expect(item.tags).toEqual(['인테리어'])
    expect(item.is_sample).toBe(false)
    expect(item.engagement_rate).toBeNull()
    expect(item.avg_views).toBeNull()
  })
})

describe('053-F03 채널 분류', () => {
  it('PATCH 로 분류를 바꾸면 분류 시각·분류자와 활동 기록이 남고, 목록 필터·검색에 바로 반영된다', async () => {
    const { env, ids } = fixture()
    env.clock.set('2026-11-10T03:00:00.000Z')
    const res = await env.call('PATCH', `${BASE}/${ids.jiwoo}`, { channel_type: 'brand_collab' })
    expect(res.status).toBe(200)
    expect(res.body.channel_type).toBe('brand_collab')
    expect(res.body.channel_type_updated_at).toBe('2026-11-10T03:00:00.000Z')
    expect(res.body.channel_type_updated_by).toBe('운영자')

    // 분류값이 목록에 남는다 (다시 읽어도 유지)
    const detail = await env.call('GET', `${BASE}/${ids.jiwoo}`)
    expect(detail.body.influencer.channel_type).toBe('brand_collab')
    expect(detail.body.activity[0].action).toBe('influencer.channel_type_changed')
    expect(detail.body.activity[0].message).toContain("채널 분류를 '미분류' → '광고 이력 있음'으로 변경했어요")
    expect(detail.body.activity[0].actor).toBe('운영자')

    // 필터에 반영
    const collab = await search(env, { channel_type: 'brand_collab' })
    expect(handles(collab.body)).toContain('@jiwoo_kitchen')
    expect(collab.body.facets.channel_type).toEqual({ brand_collab: 3, general_upload: 2, unclassified: 1 })
    const unclassified = await search(env, { channel_type: 'unclassified' })
    expect(handles(unclassified.body)).toEqual(['@fit.sua'])
    // 검색어 + 분류 필터 조합에도 반영
    expect(handles((await search(env, { q: '레시피', channel_type: 'brand_collab' })).body)).toEqual(['@jiwoo_kitchen'])

    // 같은 값으로 다시 저장하면 바뀐 것이 없으므로 기록을 늘리지 않는다
    env.clock.advance(60_000)
    const same = await env.call('PATCH', `${BASE}/${ids.jiwoo}`, { channel_type: 'brand_collab' })
    expect(same.body.channel_type_updated_at).toBe('2026-11-10T03:00:00.000Z')
    const after = await env.call('GET', `${BASE}/${ids.jiwoo}`)
    expect(after.body.activity.filter((a: { action: string }) => a.action === 'influencer.channel_type_changed')).toHaveLength(1)
  })

  it('태그·메모·이메일 수정도 저장되고 기록이 남는다', async () => {
    const { env, ids } = fixture()
    const res = await env.call('PATCH', `${BASE}/${ids.minji}`, { tags: ['#스킨케어', '민감성', ' 민감성 ', ''], note: '릴스 반응 좋음', email: 'minji@example.com' })
    expect(res.status).toBe(200)
    expect(res.body.tags).toEqual(['스킨케어', '민감성'])
    expect(res.body.note).toBe('릴스 반응 좋음')
    expect(res.body.email).toBe('minji@example.com')
    const detail = await env.call('GET', `${BASE}/${ids.minji}`)
    const entry = detail.body.activity.find((a: { action: string }) => a.action === 'influencer.updated')
    expect(entry.message).toContain('태그 +민감성 −릴스')
    expect(entry.message).toContain('메모 등록')
    expect(entry.message).toContain('이메일 변경')
    // 새 태그로 검색된다
    expect(handles((await search(env, { q: '민감성' })).body)).toEqual(['@minji.skin'])

    // 메모 비우기 · 이메일 삭제
    const cleared = await env.call('PATCH', `${BASE}/${ids.minji}`, { note: '', email: '' })
    expect(cleared.body.note).toBeNull()
    expect(cleared.body.email).toBeNull()
  })

  it('수정 값이 잘못되면 422 와 필드별 한국어 메시지', async () => {
    const { env, ids } = fixture()
    const badType = await env.call('PATCH', `${BASE}/${ids.minji}`, { channel_type: 'sponsored' })
    expect(badType.status).toBe(422)
    expect(badType.body.error.fields.channel_type).toBe('채널 분류 값을 선택해 주세요.')
    const badEmail = await env.call('PATCH', `${BASE}/${ids.minji}`, { email: 'not-an-email' })
    expect(badEmail.status).toBe(422)
    expect(badEmail.body.error.fields.email).toContain('이메일')
    const tooLong = await env.call('PATCH', `${BASE}/${ids.minji}`, { tags: ['가'.repeat(21)] })
    expect(tooLong.status).toBe(422)
    expect(tooLong.body.error.fields['tags.0']).toBe('태그는 20자 이하로 입력해 주세요.')
    const missing = await env.call('PATCH', `${BASE}/9999`, { channel_type: 'brand_collab' })
    expect(missing.status).toBe(404)
    expect(missing.body.error.message).toContain('찾을 수 없어요')
  })

  it('일괄 변경은 한 번에 저장하고 요약 기록 1건을 남긴다', async () => {
    const { env, ids } = fixture()
    const before = env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log')!.n
    const res = await env.call('POST', `${BASE}/channel-type`, { ids: [ids.jiwoo, ids.sua, ids.minji], channel_type: 'general_upload' })
    expect(res.status).toBe(200)
    expect(res.body.updated).toBe(3)
    expect(res.body.unchanged).toBe(0)
    expect(res.body.items.map((i: { id: number }) => i.id)).toEqual([ids.jiwoo, ids.sua, ids.minji])
    expect(res.body.items.every((i: { channel_type: string; channel_type_updated_by: string }) => i.channel_type === 'general_upload' && i.channel_type_updated_by === '운영자')).toBe(true)
    const after = env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log')!.n
    expect(after - before).toBe(1)
    const log = env.ctx.db.get<{ message: string; action: string }>('SELECT message, action FROM activity_log ORDER BY id DESC LIMIT 1')!
    expect(log.action).toBe('influencer.channel_type_bulk')
    expect(log.message).toContain("3명의 채널 분류를 '일반 채널'로 일괄 변경했어요")
    expect(log.message).toContain('미분류 2명')
    expect(log.message).toContain('광고 이력 있음 1명')

    // 개인 상세의 활동 기록에도 일괄 변경이 보인다
    const detail = await env.call('GET', `${BASE}/${ids.sua}`)
    expect(detail.body.activity[0].action).toBe('influencer.channel_type_bulk')

    // 목록·필터에 반영
    const general = await search(env, { channel_type: 'general_upload' })
    expect(general.body.total).toBe(5)
    expect(general.body.facets.channel_type).toEqual({ brand_collab: 1, general_upload: 5, unclassified: 0 })

    // 이미 같은 분류인 사람은 그대로 둔다
    const again = await env.call('POST', `${BASE}/channel-type`, { ids: [ids.jiwoo, ids.haeun], channel_type: 'general_upload' })
    expect(again.body).toMatchObject({ updated: 1, unchanged: 1 })
  })

  it('없는 id 가 섞이면 404 와 없는 id 목록을 돌려주고 아무것도 바꾸지 않는다', async () => {
    const { env, ids } = fixture()
    const res = await env.call('POST', `${BASE}/channel-type`, { ids: [ids.jiwoo, 777, 888], channel_type: 'brand_collab' })
    expect(res.status).toBe(404)
    expect(res.body.error.code).toBe('NOT_FOUND')
    expect(res.body.error.details.missing_ids).toEqual([777, 888])
    expect(res.body.error.message).toContain('#777, #888')
    const jiwoo = await env.call('GET', `${BASE}/${ids.jiwoo}`)
    expect(jiwoo.body.influencer.channel_type).toBe('unclassified')
  })

  it('일괄 변경 입력 검증 — 빈 선택·잘못된 분류값은 422', async () => {
    const { env, ids } = fixture()
    const empty = await env.call('POST', `${BASE}/channel-type`, { ids: [], channel_type: 'brand_collab' })
    expect(empty.status).toBe(422)
    expect(empty.body.error.fields.ids).toContain('1명 이상')
    const bad = await env.call('POST', `${BASE}/channel-type`, { ids: [ids.minji], channel_type: 'ad' })
    expect(bad.status).toBe(422)
    expect(bad.body.error.fields.channel_type).toBe('채널 분류 값을 선택해 주세요.')
  })

  it('DB 전체 분류 현황(summary)은 필터와 무관하게 센다', async () => {
    const { env, ids } = fixture()
    const s0 = await env.call('GET', `${BASE}/summary`)
    expect(s0.body).toMatchObject({ total: 6, sample: 0, classified: 4, channel_type: { brand_collab: 2, general_upload: 2, unclassified: 2 } })
    await env.call('PATCH', `${BASE}/${ids.sua}`, { channel_type: 'brand_collab' })
    const s1 = await env.call('GET', `${BASE}/summary`)
    expect(s1.body.classified).toBe(5)
    expect(s1.body.last_classified_at).toBe(env.clock.now.toISOString())
  })
})

describe('인플루언서 상세', () => {
  it('참여 캠페인(코드·이름·상태·단계)과 활동 기록을 함께 돌려준다', async () => {
    const { env, ids } = fixture()
    await env.call('POST', '/api/public/requests', {
      company_name: '테스트브랜드', contact_name: '홍길동', phone: '010-1234-5678', email: 'owner@test-brand.example.com',
      product_name: '테스트 수분크림', product_url: 'https://example.com/products/cream', price: 25000, monthly_budget: 2_000_000,
      min_influencers: 10, category: '뷰티', privacy_agreed: true,
    })
    const approve = await env.call('POST', '/api/admin/requests/1/approve', {})
    const campaignId = approve.body.campaign_id
    const add = await env.call('POST', `/api/admin/campaigns/${campaignId}/participants`, { influencer_ids: [ids.minji] })
    const pid = add.body.participants[0].id
    await env.call('PATCH', `/api/admin/participations/${pid}`, { stage: 'approved' })

    const res = await env.call('GET', `${BASE}/${ids.minji}`)
    expect(res.status).toBe(200)
    expect(res.body.influencer.handle).toBe('@minji.skin')
    expect(res.body.participations).toHaveLength(1)
    expect(res.body.participations[0]).toMatchObject({
      id: pid,
      stage: 'approved',
      campaign: { id: campaignId, code: `CMP-${String(campaignId).padStart(4, '0')}`, name: '테스트 수분크림 시딩 캠페인', status: 'recruiting' },
    })
    expect(res.body.activity.some((a: { action: string }) => a.action === 'participation.stage_changed')).toBe(true)

    const missing = await env.call('GET', `${BASE}/4242`)
    expect(missing.status).toBe(404)
    const badId = await env.call('GET', `${BASE}/abc`)
    expect(badId.status).toBe(400)
  })
})

/* ── QA 회귀 테스트 (053-F02/F03) ───────────────────────────────────────── */

describe('QA 회귀 — 검색이 조건을 버리지 않는다 (F02 "조건에 맞는 목록")', () => {
  it('6단어 이상이어도 모든 단어를 조건으로 쓴다 — 맞지 않는 단어가 섞이면 빈 결과', async () => {
    const { env } = fixture()
    // 예전에는 앞 5단어만 써서, 6번째 단어가 맞지 않아도 김민지가 나왔다.
    const res = await search(env, { q: '민지 skin 스킨케어 릴스 서울 존재하지않는말' })
    expect(res.status).toBe(200)
    expect(res.body.total).toBe(0)
    expect(handles((await search(env, { q: '민지 skin 스킨케어 릴스 서울 루미에르' })).body)).toEqual(['@minji.skin'])
    // 같은 단어를 여러 번 써도 결과는 같다
    expect(handles((await search(env, { q: '서울 서울 인테리어 서울' })).body)).toEqual(handles((await search(env, { q: '서울 인테리어' })).body))
    expect(handles((await search(env, { q: '서울 서울 인테리어' })).body)).toEqual(['@haeun.home'])
  })

  it("채널 분류·플랫폼 이름으로도 찾는다 — '광고 이력 있음'으로 검색하면 광고 이력 채널, 옛 이름('협업 브랜드')도 받는다 (F03 검색 반영)", async () => {
    const { env, ids } = fixture()
    const collab = await search(env, { q: '광고 이력 있음' })
    expect(handles(collab.body)).toEqual(['@haeun.home', '@minji.skin'])
    expect(collab.body.facets.channel_type).toEqual({ brand_collab: 2, general_upload: 0, unclassified: 0 })
    expect(handles((await search(env, { q: '일반 채널' })).body)).toEqual(['@glow_seoyeon', '@yerin_ootd'])
    // 라벨을 바꾸기 전 이름으로 검색해도 같은 채널을 찾는다 (CHANNEL_TYPE_LABEL_ALIASES)
    const oldCollab = await search(env, { q: '협업 브랜드' })
    expect(handles(oldCollab.body)).toEqual(['@haeun.home', '@minji.skin'])
    expect(oldCollab.body.facets.channel_type).toEqual({ brand_collab: 2, general_upload: 0, unclassified: 0 })
    expect(handles((await search(env, { q: '일반 업로드' })).body)).toEqual(['@glow_seoyeon', '@yerin_ootd'])
    expect(handles((await search(env, { q: '미분류' })).body)).toEqual(['@fit.sua', '@jiwoo_kitchen'])
    expect(handles((await search(env, { q: '유튜브' })).body)).toEqual(['@glow_seoyeon'])
    expect(handles((await search(env, { q: 'tiktok' })).body)).toEqual(['@fit.sua'])

    // 분류를 바꾸면 분류 이름 검색 결과도 바로 바뀐다
    await env.call('PATCH', `${BASE}/${ids.jiwoo}`, { channel_type: 'brand_collab' })
    expect(handles((await search(env, { q: '광고 이력 있음' })).body)).toEqual(['@haeun.home', '@minji.skin', '@jiwoo_kitchen'])
    expect(handles((await search(env, { q: '협업 브랜드' })).body)).toEqual(['@haeun.home', '@minji.skin', '@jiwoo_kitchen'])
    expect(handles((await search(env, { q: '미분류' })).body)).toEqual(['@fit.sua'])
  })

  it('최소 참여율 "3,5" 는 3.5% 로 읽는다 (35% 로 잘못 읽어 빈 결과가 나오지 않게)', async () => {
    const { env } = fixture()
    expect(handles((await search(env, { min_er: '3,5' })).body)).toEqual(handles((await search(env, { min_er: '3.5' })).body))
    expect(handles((await search(env, { min_er: '3,5%' })).body)).toEqual(['@minji.skin', '@jiwoo_kitchen'])
  })
})

describe('QA 회귀 — 지역 칩 숫자와 결과 수가 같다', () => {
  it("'서울'을 고르면 '서울 강남구'는 섞이지 않는다 — facets.region[지역] === total", async () => {
    const { env } = fixture()
    seed(env.ctx, { handle: '@gangnam.cafe', display_name: '남궁카페', platform: 'instagram', followers: 30_000, category: '푸드', channel_type: 'unclassified', engagement_rate: 2, avg_views: 1_000, region: '서울 강남구', tags: [], recent_brands: [], created_at: '2026-10-02T00:00:00.000Z' })
    seed(env.ctx, { handle: '@space.seoul', display_name: '공백서울', platform: 'blog', followers: 3_000, category: '리빙', channel_type: 'unclassified', engagement_rate: null, avg_views: null, region: ' 서울 ', tags: [], recent_brands: [], created_at: '2026-10-03T00:00:00.000Z' })
    const all = await search(env)
    expect(all.body.facets.region).toMatchObject({ 서울: 3, '서울 강남구': 1 })
    for (const region of Object.keys(all.body.facets.region)) {
      const res = await search(env, { region })
      expect(res.body.total, region).toBe(all.body.facets.region[region])
      expect(res.body.facets.region[region], region).toBe(res.body.total)
    }
    expect(handles((await search(env, { region: '서울' })).body)).toEqual(['@haeun.home', '@minji.skin', '@space.seoul'])
    // 검색어(q)는 여전히 부분 일치 — '서울' 검색은 '서울 강남구'도 찾는다
    expect(handles((await search(env, { q: '강남' })).body)).toEqual(['@gangnam.cafe'])
  })
})

describe('QA 회귀 — 두 탭에서 같은 사람을 고칠 때 (expected → 409)', () => {
  it('메모: 화면이 본 값과 서버 값이 다르면 409 NOTE_CHANGED + 최신 값, 덮어쓰지 않는다', async () => {
    const { env, ids } = fixture()
    await env.call('PATCH', `${BASE}/${ids.minji}`, { note: '원래 메모' })
    // 탭 B 가 먼저 저장
    const b = await env.call('PATCH', `${BASE}/${ids.minji}`, { note: 'B 메모', expected: { note: '원래 메모' } })
    expect(b.status).toBe(200)
    // 탭 A 는 '원래 메모'를 보고 고쳤다 → 409
    const a = await env.call('PATCH', `${BASE}/${ids.minji}`, { note: 'A 메모', expected: { note: '원래 메모' } })
    expect(a.status).toBe(409)
    expect(a.body.error.code).toBe('NOTE_CHANGED')
    expect(a.body.error.message).toContain('다른 곳에서 메모가 먼저 수정됐어요')
    expect(a.body.error.details.influencer.note).toBe('B 메모')
    expect((await env.call('GET', `${BASE}/${ids.minji}`)).body.influencer.note).toBe('B 메모')
    // 최신 값을 본 뒤 다시 저장하면 된다
    const again = await env.call('PATCH', `${BASE}/${ids.minji}`, { note: 'A 메모', expected: { note: 'B 메모' } })
    expect(again.status).toBe(200)
    expect(again.body.note).toBe('A 메모')
    // 바꾸려는 값이 이미 서버 값과 같으면 충돌이 아니다
    expect((await env.call('PATCH', `${BASE}/${ids.minji}`, { note: 'A 메모', expected: { note: '옛날 값' } })).status).toBe(200)
    // expected 를 보내지 않으면 예전처럼 그대로 저장(하위 호환)
    expect((await env.call('PATCH', `${BASE}/${ids.minji}`, { note: '그냥 저장' })).body.note).toBe('그냥 저장')
  })

  it('채널 분류·이메일도 같은 규칙 — 409 동안 아무것도 바뀌지 않고 활동 기록도 늘지 않는다', async () => {
    const { env, ids } = fixture()
    await env.call('PATCH', `${BASE}/${ids.jiwoo}`, { channel_type: 'general_upload', expected: { channel_type: 'unclassified' } })
    const before = env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log')!.n
    const stale = await env.call('PATCH', `${BASE}/${ids.jiwoo}`, { channel_type: 'brand_collab', expected: { channel_type: 'unclassified' } })
    expect(stale.status).toBe(409)
    expect(stale.body.error.code).toBe('CHANNEL_TYPE_CHANGED')
    expect(stale.body.error.message).toContain("'일반 채널'(으)로 바뀌었어요")
    expect(stale.body.error.details.influencer.channel_type).toBe('general_upload')
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log')!.n).toBe(before)
    // 같은 값을 고르면 충돌 아님
    expect((await env.call('PATCH', `${BASE}/${ids.jiwoo}`, { channel_type: 'general_upload', expected: { channel_type: 'unclassified' } })).status).toBe(200)

    await env.call('PATCH', `${BASE}/${ids.minji}`, { email: 'new@example.com' })
    const email = await env.call('PATCH', `${BASE}/${ids.minji}`, { email: 'mine@example.com', expected: { email: 'minjiskin@example.com' } })
    expect(email.status).toBe(409)
    expect(email.body.error.code).toBe('EMAIL_CHANGED')
    expect(email.body.error.message).toContain("'new@example.com'")
    expect((await env.call('GET', `${BASE}/${ids.minji}`)).body.influencer.email).toBe('new@example.com')
  })

  it('태그 더하기·빼기(add_tags/remove_tags)는 서버의 지금 태그 기준 — 다른 탭에서 붙인 태그를 지우지 않는다', async () => {
    const { env, ids } = fixture()
    // 두 탭이 모두 ['스킨케어','릴스'] 를 보고 각각 하나씩 붙인다
    expect((await env.call('PATCH', `${BASE}/${ids.minji}`, { add_tags: ['#민감성'] })).body.tags).toEqual(['스킨케어', '릴스', '민감성'])
    expect((await env.call('PATCH', `${BASE}/${ids.minji}`, { add_tags: ['수분'] })).body.tags).toEqual(['스킨케어', '릴스', '민감성', '수분'])
    // 빼기는 대소문자·# 무시, 없는 태그를 빼도 오류가 아니다
    expect((await env.call('PATCH', `${BASE}/${ids.minji}`, { remove_tags: ['#릴스', '없는태그'] })).body.tags).toEqual(['스킨케어', '민감성', '수분'])
    // 이미 있는 태그를 더하면 그대로(기록도 늘지 않음)
    const before = env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log')!.n
    expect((await env.call('PATCH', `${BASE}/${ids.minji}`, { add_tags: ['스킨케어'] })).body.tags).toEqual(['스킨케어', '민감성', '수분'])
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log')!.n).toBe(before)
    const log = (await env.call('GET', `${BASE}/${ids.minji}`)).body.activity.find((a: { action: string }) => a.action === 'influencer.updated')
    expect(log.message).toContain('태그 −릴스')
    expect(log.meta.fields).toEqual(['tags'])

    // 20개를 넘기면 422, 아무것도 바뀌지 않는다
    const many = Array.from({ length: 18 }, (_, i) => `t${i}`)
    const over = await env.call('PATCH', `${BASE}/${ids.minji}`, { add_tags: many })
    expect(over.status).toBe(422)
    expect(over.body.error.message).toContain('태그는 20개까지')
    expect((await env.call('GET', `${BASE}/${ids.minji}`)).body.influencer.tags).toHaveLength(3)
    // 한 태그 20자 — 이모지·한글도 한 글자로 센다
    expect((await env.call('PATCH', `${BASE}/${ids.minji}`, { add_tags: ['😀'.repeat(20)] })).status).toBe(200)
    expect((await env.call('PATCH', `${BASE}/${ids.minji}`, { add_tags: ['😀'.repeat(21)] })).body.error.fields['add_tags.0']).toBe('태그는 20자 이하로 입력해 주세요.')
    // 전체 목록과 더하기·빼기를 함께 보내면 422
    const both = await env.call('PATCH', `${BASE}/${ids.minji}`, { tags: ['a'], add_tags: ['b'] })
    expect(both.status).toBe(422)
    expect(both.body.error.fields.tags).toContain('한 가지 방식')
  })
})

describe('QA 회귀 — 프로필 활동 기록에 캠페인 추가·제안 메일이 남는다', () => {
  it('캠페인에 추가·제안 메일 초안·발송 승인이 이 사람의 활동 기록에 캠페인 이름과 함께 보인다', async () => {
    const { env, ids } = fixture()
    await env.call('POST', '/api/public/requests', {
      company_name: '테스트브랜드', contact_name: '홍길동', phone: '010-1234-5678', email: 'owner@test-brand.example.com',
      product_name: '테스트 수분크림', product_url: 'https://example.com/products/cream', price: 25000, monthly_budget: 2_000_000,
      min_influencers: 10, category: '뷰티', privacy_agreed: true,
    })
    const campaignId = (await env.call('POST', '/api/admin/requests/1/approve', {})).body.campaign_id
    // 다른 사람과 함께 일괄 추가해도 이 사람 기록에 보인다
    await env.call('POST', `/api/admin/campaigns/${campaignId}/participants`, { influencer_ids: [ids.minji, ids.seoyeon] })
    const draft = await env.call('POST', '/api/admin/emails', { template: 'influencer_offer', campaign_id: campaignId, influencer_id: ids.minji })
    expect(draft.status).toBe(201)
    await env.call('POST', `/api/admin/emails/${draft.body.id}/approve`, {})

    const act = (await env.call('GET', `${BASE}/${ids.minji}`)).body.activity as Array<{ action: string; meta: Record<string, unknown> | null }>
    const actions = act.map((a) => a.action)
    expect(actions).toEqual(expect.arrayContaining(['participants.added', 'email.drafted', 'email.approved']))
    for (const a of act.filter((x) => ['participants.added', 'email.drafted', 'email.approved'].includes(x.action))) {
      expect(a.meta?.campaign_id).toBe(campaignId)
      expect(a.meta?.campaign_name).toBe('테스트 수분크림 시딩 캠페인')
    }
    // 다른 사람의 메일·추가되지 않은 캠페인 기록은 섞이지 않는다
    const other = (await env.call('GET', `${BASE}/${ids.jiwoo}`)).body.activity as Array<{ action: string }>
    expect(other.some((a) => a.action === 'participants.added' || a.action.startsWith('email.'))).toBe(false)
    const seoyeon = (await env.call('GET', `${BASE}/${ids.seoyeon}`)).body.activity as Array<{ action: string }>
    expect(seoyeon.map((a) => a.action)).toContain('participants.added')
    expect(seoyeon.some((a) => a.action.startsWith('email.'))).toBe(false)
  })
})

describe('QA 회귀 — 일괄 분류 입력 오류도 한국어로', () => {
  it('id 가 숫자가 아니거나 0 이면 한국어 메시지', async () => {
    const { env } = fixture()
    const str = await env.call('POST', `${BASE}/channel-type`, { ids: ['1'], channel_type: 'brand_collab' })
    expect(str.status).toBe(422)
    expect(str.body.error.message).toBe('인플루언서 id는 숫자여야 해요.')
    const zero = await env.call('POST', `${BASE}/channel-type`, { ids: [0], channel_type: 'brand_collab' })
    expect(zero.body.error.message).toBe('인플루언서 id가 올바르지 않아요.')
    const tooMany = await env.call('POST', `${BASE}/channel-type`, { ids: Array.from({ length: 501 }, (_, i) => i + 1), channel_type: 'brand_collab' })
    expect(tooMany.body.error.fields.ids).toBe('한 번에 500명까지만 처리할 수 있어요.')
  })
})

describe('QA 회귀 — 캠페인 추가 기록의 대상', () => {
  it('기록에 실제로 추가된 사람(added_ids)이 있으면, 이미 참여 중이라 건너뛴 사람의 활동에는 넣지 않는다', async () => {
    const { env, ids } = fixture()
    env.ctx.db.run(
      `INSERT INTO activity_log (entity_type, entity_id, action, actor, message, meta, created_at) VALUES ('campaign', 1, 'participants.added', '운영자', '인플루언서 1명을 캠페인에 추가했습니다. (신청 단계)', ?, ?)`,
      [JSON.stringify({ influencer_ids: [ids.minji, ids.jiwoo], added_ids: [ids.minji] }), env.clock.now.toISOString()],
    )
    const minji = (await env.call('GET', `${BASE}/${ids.minji}`)).body.activity as Array<{ action: string }>
    const jiwoo = (await env.call('GET', `${BASE}/${ids.jiwoo}`)).body.activity as Array<{ action: string }>
    expect(minji.map((a) => a.action)).toContain('participants.added')
    expect(jiwoo.map((a) => a.action)).not.toContain('participants.added')
  })
})
