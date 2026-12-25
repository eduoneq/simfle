/** 053-F01 운영자용 요청 검토 API — 목록(대기열)·상세·승인·거절 */
import { Hono, type Context } from 'hono'
import { requestApproveSchema, requestListQuerySchema, requestRejectSchema } from '../../shared/schemas.js'
import type { AppContext } from '../context.js'
import { badRequest, readJson, readQuery } from '../http.js'
import { listActivity } from '../services/activity.js'
import { listDrafts } from '../services/emails.js'
import { approveRequest, getRequest, listRequests, rejectRequest } from '../services/requests.js'

/** 주소의 요청 번호 — 숫자만 받습니다. ("1e3"·"1.0"·아주 큰 수는 형식 오류) */
function requestIdParam(c: Context): number {
  const raw = c.req.param('id') ?? ''
  const id = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN
  if (!Number.isInteger(id) || id <= 0) throw badRequest('INVALID_ID', '잘못된 주소예요. (id 형식 오류)')
  return id
}

export function requestRoutes(ctx: AppContext): Hono {
  const r = new Hono()

  r.get('/', (c) => c.json(listRequests(ctx, readQuery(c, requestListQuerySchema))))

  r.get('/:id', (c) => {
    const id = requestIdParam(c)
    const request = getRequest(ctx, id)
    return c.json({
      request,
      activity: listActivity(ctx, { entityType: 'request', entityId: id, limit: 50 }),
      email_drafts: listDrafts(ctx, { request_id: id }),
    })
  })

  r.post('/:id/approve', async (c) => {
    const id = requestIdParam(c)
    const input = await readJson(c, requestApproveSchema)
    return c.json(await approveRequest(ctx, id, input, '운영자'))
  })

  r.post('/:id/reject', async (c) => {
    const id = requestIdParam(c)
    const input = await readJson(c, requestRejectSchema)
    return c.json(rejectRequest(ctx, id, input, '운영자'))
  })

  return r
}
