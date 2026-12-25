/**
 * 운영 대시보드 요약 · 활동 기록 · 연동 상태(설정) API — /api/admin 아래에 붙습니다(읽기 전용).
 *   GET /api/admin/dashboard                               KPI · 오늘 처리할 일 · 캠페인별 진행 현황 · 최근 활동
 *   GET /api/admin/activity?entity_type&entity_id&limit    활동 기록 (일어난 시각 최신순)
 *   GET /api/admin/settings                                연동 상태 — 비밀값(SMTP 계정·비밀번호 등)은 담지 않습니다.
 * (사이드바 배지 건수 /nav-counts 는 routes/nav.ts 에 있습니다)
 */
import { Hono } from 'hono'
import { z } from 'zod'
import { ACTIVITY_LIMIT_DEFAULT, ACTIVITY_LIMIT_MAX, type ActivityListResponse } from '../../shared/dashboard.js'
import { ENTITY_TYPES } from '../../shared/domain.js'
import type { AppContext } from '../context.js'
import { readQuery } from '../http.js'
import { getDashboard, getSettings, listRecentActivity } from '../services/dashboard.js'
import { APP_VERSION } from './public.js'

const emptyToUndef = (v: unknown) => (v === '' || v === null ? undefined : v)

export const activityQuerySchema = z
  .object({
    entity_type: z.preprocess(
      emptyToUndef,
      z
        .enum(ENTITY_TYPES, { error: `활동 대상(entity_type)은 ${ENTITY_TYPES.join(', ')} 중 하나여야 해요.` })
        .optional(),
    ),
    entity_id: z.preprocess(
      emptyToUndef,
      z.coerce
        .number({ error: '대상 번호(entity_id)는 숫자로 입력해 주세요.' })
        .int('대상 번호(entity_id)는 정수로 입력해 주세요.')
        .positive('대상 번호(entity_id)는 1 이상이어야 해요.')
        .optional(),
    ),
    limit: z.preprocess(
      emptyToUndef,
      z.coerce
        .number({ error: '가져올 개수(limit)는 숫자로 입력해 주세요.' })
        .int('가져올 개수(limit)는 정수로 입력해 주세요.')
        .min(1, '가져올 개수(limit)는 1 이상이어야 해요.')
        .max(ACTIVITY_LIMIT_MAX, `가져올 개수(limit)는 ${ACTIVITY_LIMIT_MAX} 이하여야 해요.`)
        .default(ACTIVITY_LIMIT_DEFAULT),
    ),
  })
  .refine((q) => q.entity_id === undefined || q.entity_type !== undefined, {
    message: '대상 번호(entity_id)로 찾으려면 활동 대상(entity_type)도 함께 지정해 주세요.',
    path: ['entity_id'],
  })

export function dashboardRoutes(ctx: AppContext): Hono {
  const r = new Hono()

  r.get('/dashboard', (c) => c.json(getDashboard(ctx)))

  r.get('/activity', (c) => {
    const q = readQuery(c, activityQuerySchema)
    const body: ActivityListResponse = {
      items: listRecentActivity(ctx, { entityType: q.entity_type, entityId: q.entity_id, limit: q.limit }),
    }
    return c.json(body)
  })

  r.get('/settings', (c) => c.json(getSettings(ctx, { version: APP_VERSION })))

  return r
}
