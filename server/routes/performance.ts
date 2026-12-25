/**
 * 053-F06 CSV 수동 성과 조회 API — /api/admin/performance
 *  POST   /uploads            multipart "file"(+선택 "campaign_id") → 201 { upload, summary }
 *                             형식 오류는 422 CSV_FORMAT_ERROR(details: 행·열 오류, 안내, 필요한 열) — 아무것도 저장하지 않음
 *  GET    /uploads?campaign_id → { items(최근 순 최대 200건), total }
 *  GET    /uploads/:id        → { upload, rows, summary }
 *  PATCH  /uploads/:id        { campaign_id | null, expected_campaign_id? } — 캠페인 연결·해제
 *                             expected_campaign_id(화면이 본 연결)가 서버 값과 다르면 409 LINK_CHANGED (덮어쓰지 않음)
 *  DELETE /uploads/:id
 *  GET    /template.csv       UTF-8 BOM 템플릿(한국어 머리글 + 예시 2행)
 * Meta API 자동 연동은 하지 않습니다.
 */
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { PERF_MAX_FILE_BYTES } from '../../shared/performance.js'
import type { AppContext } from '../context.js'
import { AppError, badRequest, idParam, readJson, readQuery } from '../http.js'
import {
  PERF_TEMPLATE_FILENAME,
  createPerformanceUpload,
  deletePerformanceUpload,
  fileTooLarge,
  getPerformanceUpload,
  getPerformanceUploadDetail,
  linkPerformanceUpload,
  listPerformanceUploads,
  performanceTemplateCsv,
} from '../services/performance.js'

const listQuery = z.object({
  campaign_id: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number({ error: '캠페인 번호가 올바르지 않아요.' }).int('캠페인 번호가 올바르지 않아요.').positive('캠페인 번호가 올바르지 않아요.').optional(),
  ),
})

const linkSchema = z.object({
  campaign_id: z
    .number({ error: '연결할 캠페인을 선택해 주세요. 연결을 해제하려면 null을 보내 주세요.' })
    .int('캠페인 번호가 올바르지 않아요.')
    .positive('캠페인 번호가 올바르지 않아요.')
    .nullable(),
  expected_campaign_id: z
    .number({ error: '화면에서 본 캠페인 번호가 올바르지 않아요.' })
    .int('화면에서 본 캠페인 번호가 올바르지 않아요.')
    .positive('화면에서 본 캠페인 번호가 올바르지 않아요.')
    .nullable()
    .optional(),
})

/** multipart 폼의 campaign_id: 비어 있으면 연결 없음 */
function campaignField(value: unknown): number | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new AppError(422, 'VALIDATION_ERROR', '캠페인 번호가 올바르지 않아요.', { campaign_id: '캠페인 번호가 올바르지 않아요.' })
  const s = value.trim()
  if (s === '' || s === 'null' || s === 'none') return null
  const n = Number(s)
  if (!Number.isInteger(n) || n <= 0) {
    throw new AppError(422, 'VALIDATION_ERROR', '캠페인 번호가 올바르지 않아요.', { campaign_id: '캠페인 번호가 올바르지 않아요.' })
  }
  return n
}

export function performanceRoutes(ctx: AppContext): Hono {
  const r = new Hono()

  r.get('/template.csv', (c) =>
    c.body(performanceTemplateCsv(), 200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="simfle_performance_template.csv"; filename*=UTF-8''${encodeURIComponent(PERF_TEMPLATE_FILENAME)}`,
      'cache-control': 'no-store',
    }),
  )

  r.get('/uploads', (c) => c.json(listPerformanceUploads(ctx, readQuery(c, listQuery))))

  r.post(
    '/uploads',
    // multipart 경계·필드 몫으로 여유를 조금 더 두고, 파일 크기는 아래에서 정확히 다시 봅니다.
    bodyLimit({
      maxSize: PERF_MAX_FILE_BYTES + 256 * 1024,
      onError: () => {
        throw fileTooLarge()
      },
    }),
    async (c) => {
      const contentType = (c.req.header('content-type') ?? '').toLowerCase()
      if (!contentType.includes('multipart/form-data')) {
        throw badRequest('INVALID_UPLOAD', '파일 업로드 형식(multipart/form-data)으로 보내 주세요. "file" 필드에 CSV 파일을 담아야 해요.')
      }
      let body: Record<string, unknown>
      try {
        body = (await c.req.parseBody()) as Record<string, unknown>
      } catch {
        throw badRequest('INVALID_UPLOAD', '올린 파일을 읽지 못했어요. 파일을 다시 선택해 올려 주세요.')
      }
      const file = body.file
      if (!(file instanceof File)) {
        throw new AppError(422, 'VALIDATION_ERROR', '올릴 CSV 파일을 선택해 주세요.', { file: '올릴 CSV 파일을 선택해 주세요.' })
      }
      if (file.size > PERF_MAX_FILE_BYTES) throw fileTooLarge(file.size)
      const campaignId = campaignField(body.campaign_id)
      const bytes = new Uint8Array(await file.arrayBuffer())
      return c.json(createPerformanceUpload(ctx, { filename: file.name, bytes, campaignId }, '운영자'), 201)
    },
  )

  r.get('/uploads/:id', (c) => c.json(getPerformanceUploadDetail(ctx, idParam(c))))

  r.patch('/uploads/:id', async (c) => {
    const id = idParam(c)
    getPerformanceUpload(ctx, id)
    const { campaign_id, expected_campaign_id } = await readJson(c, linkSchema)
    return c.json({ upload: linkPerformanceUpload(ctx, id, campaign_id, '운영자', { expectedCampaignId: expected_campaign_id }) })
  })

  r.delete('/uploads/:id', (c) => {
    deletePerformanceUpload(ctx, idParam(c), '운영자')
    return c.json({ ok: true })
  })

  return r
}
