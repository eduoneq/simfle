/** 활동 기록 — 상태 변화마다 누가·언제·무엇을 했는지 남깁니다. (진행 현황·인계 근거) */
import type { Actor, EntityType } from '../../shared/domain.js'
import type { ActivityEntry } from '../../shared/types.js'
import type { AppContext } from '../context.js'
import { parseJson } from '../db.js'

export interface ActivityInput {
  entityType: EntityType
  entityId?: number | null
  action: string
  actor: Actor
  message: string
  meta?: Record<string, unknown>
}

export function logActivity(ctx: Pick<AppContext, 'db' | 'now'>, input: ActivityInput): number {
  return ctx.db.insert(
    `INSERT INTO activity_log (entity_type, entity_id, action, actor, message, meta, created_at)
     VALUES (:entity_type, :entity_id, :action, :actor, :message, :meta, :created_at)`,
    {
      entity_type: input.entityType,
      entity_id: input.entityId ?? null,
      action: input.action,
      actor: input.actor,
      message: input.message,
      meta: input.meta ? JSON.stringify(input.meta) : null,
      created_at: ctx.now().toISOString(),
    },
  )
}

interface ActivityRow {
  id: number
  entity_type: string
  entity_id: number | null
  action: string
  actor: string
  message: string
  meta: string | null
  created_at: string
}

export function mapActivity(row: ActivityRow): ActivityEntry {
  return {
    id: row.id,
    entity_type: row.entity_type as ActivityEntry['entity_type'],
    entity_id: row.entity_id,
    action: row.action,
    actor: row.actor as Actor,
    message: row.message,
    meta: parseJson<Record<string, unknown> | null>(row.meta, null),
    created_at: row.created_at,
  }
}

export function listActivity(
  ctx: Pick<AppContext, 'db'>,
  filter: { entityType?: EntityType; entityId?: number; limit?: number } = {},
): ActivityEntry[] {
  const where: string[] = []
  const params: Record<string, string | number> = {}
  if (filter.entityType) {
    where.push('entity_type = :entity_type')
    params.entity_type = filter.entityType
  }
  if (filter.entityId !== undefined) {
    where.push('entity_id = :entity_id')
    params.entity_id = filter.entityId
  }
  params.limit = Math.min(Math.max(filter.limit ?? 50, 1), 500)
  const rows = ctx.db.all<ActivityRow>(
    `SELECT * FROM activity_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT :limit`,
    params,
  )
  return rows.map(mapActivity)
}
