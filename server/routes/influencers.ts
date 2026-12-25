/**
 * 053-F02 인플루언서 DB 검색·필터 / 053-F03 채널 분류 API (/api/admin/influencers)
 *
 *  GET    /                 목록 검색 — Paginated<Influencer> & { facets } (결과가 없으면 빈 목록, 잘못된 필터 값은 422)
 *  GET    /summary          DB 전체 채널 분류 현황
 *  POST   /channel-type     채널 분류 일괄 변경 { ids, channel_type } — 한 트랜잭션, 없는 id 는 404
 *  GET    /:id              상세 — { influencer, participations, activity }
 *  PATCH  /:id              채널 분류·태그(전체 또는 add_tags/remove_tags)·메모·이메일 수정 → Influencer
 *                            expected(화면이 본 값)를 보내면, 그사이 다른 곳에서 바뀐 경우 409 + details.influencer(최신 값)
 */
import { Hono } from 'hono'
import { channelTypeBulkUpdateSchema, influencerSearchQuerySchema, influencerUpdateSchema } from '../../shared/influencers.js'
import type { AppContext } from '../context.js'
import { idParam, readJson, readQuery } from '../http.js'
import {
  bulkSetChannelType,
  getInfluencerDetail,
  influencerSummary,
  searchInfluencers,
  updateInfluencer,
} from '../services/influencers.js'

export function influencerRoutes(ctx: AppContext): Hono {
  const r = new Hono()

  r.get('/', (c) => c.json(searchInfluencers(ctx, readQuery(c, influencerSearchQuerySchema))))

  r.get('/summary', (c) => c.json(influencerSummary(ctx)))

  r.post('/channel-type', async (c) => {
    const { ids, channel_type } = await readJson(c, channelTypeBulkUpdateSchema)
    return c.json(bulkSetChannelType(ctx, ids, channel_type, '운영자'))
  })

  r.get('/:id', (c) => c.json(getInfluencerDetail(ctx, idParam(c))))

  r.patch('/:id', async (c) => {
    const id = idParam(c)
    const patch = await readJson(c, influencerUpdateSchema)
    return c.json(updateInfluencer(ctx, id, patch, '운영자'))
  })

  return r
}
