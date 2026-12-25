/**
 * app_meta — 이 DB 자체에 대한 설정·상태(키·값). 업무 데이터가 아니므로 백업에 넣지 않고, 복원해도 그대로 남습니다.
 *  - seed_state: 'seeded'(샘플을 넣음) | 'disabled'(넣지 않기로 함 — 예: npm run db:reset -- --yes --no-seed)
 *    값이 있으면 서버를 다시 시작해도 샘플을 넣지 않습니다(빈 DB 라도). 자세한 정책: server/seed.ts
 */
import type { Sql } from '../db.js'

export type SeedState = 'seeded' | 'disabled'
export const SEED_STATE_KEY = 'seed_state'

export function getMeta(db: Sql, key: string): string | null {
  return db.get<{ value: string }>('SELECT value FROM app_meta WHERE key = ?', [key])?.value ?? null
}

export function setMeta(db: Sql, key: string, value: string, now: Date = new Date()): void {
  db.run(
    `INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value, now.toISOString()],
  )
}

export function readSeedState(db: Sql): SeedState | null {
  const v = getMeta(db, SEED_STATE_KEY)
  return v === 'seeded' || v === 'disabled' ? v : null
}

export function writeSeedState(db: Sql, state: SeedState, now: Date = new Date()): void {
  setMeta(db, SEED_STATE_KEY, state, now)
}
