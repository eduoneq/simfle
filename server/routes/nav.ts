/** 사이드바 배지용 대기 건수 — 승인·목록 관리 대기열의 할 일 수 */
import { Hono } from 'hono'
import type { AppContext } from '../context.js'

export interface NavCounts {
  requests_reviewing: number
  emails_pending: number
  jobs_failed: number
  campaigns_active: number
}

export function navRoutes(ctx: AppContext): Hono {
  const r = new Hono()
  r.get('/nav-counts', (c) => {
    const row = ctx.db.get<NavCounts>(`
      SELECT
        (SELECT COUNT(*) FROM campaign_requests WHERE status = 'reviewing') AS requests_reviewing,
        (SELECT COUNT(*) FROM email_drafts WHERE status IN ('draft','approved','failed')) AS emails_pending,
        (SELECT COUNT(*) FROM automation_jobs WHERE status = 'failed') AS jobs_failed,
        (SELECT COUNT(*) FROM campaigns WHERE status IN ('recruiting','in_progress')) AS campaigns_active`)!
    return c.json({ ...row })
  })
  return r
}
