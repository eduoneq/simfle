/**
 * 테스트 하네스 — 메모리 DB + 고정 시계 + 데모 메일러로 실제 앱(createApp)을 호출합니다.
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp, createContext } from '../server/app'
import { testConfig, type Config } from '../server/config'
import type { AppContext } from '../server/context'
import { openDatabase } from '../server/db'
import { hashPassword } from '../server/services/passwords'

export interface TestEnv {
  ctx: AppContext
  app: ReturnType<typeof createApp>
  clock: { now: Date; advance(ms: number): void; set(d: Date | string): void }
  /** JSON API 호출. 응답 본문을 JSON 으로 파싱해 돌려줍니다. */
  call<T = any>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; body: T; headers: Headers }>
}

export function createTestEnv(overrides: Partial<Config> = {}, start = '2026-11-10T01:00:00.000Z'): TestEnv {
  const dir = mkdtempSync(join(tmpdir(), '053meta-test-'))
  const config = testConfig({ dataDir: dir, backupDir: join(dir, 'backups'), outboxDir: join(dir, 'outbox'), databasePath: ':memory:', ...overrides })
  const clock = {
    now: new Date(start),
    advance(ms: number) {
      this.now = new Date(this.now.getTime() + ms)
    },
    set(d: Date | string) {
      this.now = new Date(d)
    },
  }
  const ctx = createContext({ db: openDatabase(':memory:'), config, now: () => new Date(clock.now.getTime()) })
  const app = createApp(ctx)
  async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const init: RequestInit = { method, headers: { ...headers } }
    if (body !== undefined) {
      if (body instanceof FormData) init.body = body
      else {
        init.body = JSON.stringify(body)
        ;(init.headers as Record<string, string>)['content-type'] = 'application/json'
      }
    }
    const res = await app.request(path, init)
    const text = await res.text()
    let parsed: any = text
    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      /* 텍스트 응답 */
    }
    return { status: res.status, body: parsed, headers: res.headers }
  }
  return { ctx, app, clock, call }
}

export const sampleRequest = {
  company_name: '테스트브랜드',
  contact_name: '홍길동',
  phone: '010-1234-5678',
  email: 'owner@test-brand.example.com',
  product_name: '테스트 수분크림',
  product_url: 'https://example.com/products/cream',
  price: 25000,
  monthly_budget: 2_000_000,
  min_influencers: 10,
  category: '뷰티',
  privacy_agreed: true,
}

/** 인플루언서 1명을 직접 넣습니다. */
export function insertInfluencer(ctx: AppContext, data: Partial<{ handle: string; display_name: string; platform: string; followers: number; category: string; channel_type: string; email: string | null; engagement_rate: number; region: string }> = {}): number {
  const now = ctx.now().toISOString()
  return ctx.db.insert(
    `INSERT INTO influencers (handle, display_name, platform, followers, avg_views, engagement_rate, category, region, channel_type, recent_brands, tags, email, created_at, updated_at)
     VALUES (:handle, :display_name, :platform, :followers, NULL, :er, :category, :region, :channel_type, '[]', '[]', :email, :now, :now)`,
    {
      handle: data.handle ?? `@tester${Math.random().toString(36).slice(2, 8)}`,
      display_name: data.display_name ?? '테스터',
      platform: data.platform ?? 'instagram',
      followers: data.followers ?? 12000,
      er: data.engagement_rate ?? 3.2,
      category: data.category ?? '뷰티',
      region: data.region ?? '서울',
      channel_type: data.channel_type ?? 'unclassified',
      email: data.email === undefined ? 'tester@example.com' : data.email,
      now,
    },
  )
}

/** 응답의 Set-Cookie에서 이름이 같은 쿠키 한 개를 'name=value'로 꺼냅니다. */
export function cookieFrom(res: { headers: Headers }, name: string): string {
  const all = res.headers.getSetCookie?.() ?? []
  const line = all.find((c) => c.startsWith(`${name}=`)) ?? res.headers.get('set-cookie') ?? ''
  return line.split(';')[0]
}

/**
 * 캠페인 광고주의 광고주 계정을 만들고(없으면) 로그인한 쿠키를 돌려줍니다.
 * 진행 현황 링크가 조회 전용이 된 뒤, 광고주 쪽 쓰기(게시물 검수 등)는 이 쿠키로 부릅니다.
 */
export async function loginClientForCampaign(env: TestEnv, campaignId: number, password = 'client-pass-1'): Promise<string> {
  const row = env.ctx.db.get<{ advertiser_id: number }>(
    'SELECT advertiser_id FROM campaigns WHERE id = ?',
    [campaignId],
  )
  if (!row) throw new Error(`campaign ${campaignId} not found`)
  const email = `client${row.advertiser_id}@example.com`
  const now = env.ctx.now().toISOString()
  if (!env.ctx.db.get('SELECT 1 AS x FROM advertiser_accounts WHERE advertiser_id = ?', [row.advertiser_id])) {
    env.ctx.db.run(
      `INSERT INTO advertiser_accounts (advertiser_id, email, password_hash, company_name, active, created_at, updated_at)
       VALUES (?, ?, ?, '테스트광고주', 1, ?, ?)`,
      [row.advertiser_id, email, hashPassword(password), now, now],
    )
  }
  const login = await env.call('POST', '/api/client/login', { email, password })
  if (login.status !== 200) throw new Error(`client login failed: ${login.status} ${JSON.stringify(login.body)}`)
  return cookieFrom(login, 'meta053_client')
}
