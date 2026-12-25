/**
 * 인계용 샘플 제거 CLI(scripts/handover/strip-samples.ts)
 * 샘플 + 실제 같은 행이 섞인 DB 의 백업 → 샘플·데모 계정만 제거 → 고아 행 0 · 검증 통과 · 빈 DB 에 복원 → 실제 계정 로그인
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openDatabase } from '../../server/db'
import { DATA_TABLES, type DataTable } from '../../server/migrations'
import { seedAll } from '../../server/seed'
import { addParticipants } from '../../server/services/campaigns'
import { applyTables, buildBackup, restoreBackup, tablesChecksum, validateBackupDocument, type Row, type Tables } from '../../server/services/backup'
import { DEMO_EMAILS, readForeignKeys, stripSamples } from '../../scripts/handover/strip-samples'
import { createTestEnv, sampleRequest, type TestEnv } from '../helpers'

const ADMIN_PASSWORD = 'admin-pass-strip-1'

function cookieOf(res: { headers: Headers }, name: string) {
  const all = res.headers.getSetCookie?.() ?? []
  const line = all.find((c) => c.startsWith(`${name}=`)) ?? res.headers.get('set-cookie') ?? ''
  return line.split(';')[0]
}

/** 샘플 시드 + 실제 운영에서 생길 행(공개 폼 요청, 실제 광고주 캠페인, 가입 인플루언서, 운영자 계정)을 섞은 DB */
async function mixedEnv(): Promise<{ env: TestEnv; ids: Record<string, number>; sampleHandle: string }> {
  const env = createTestEnv({ adminPassword: ADMIN_PASSWORD })
  await seedAll(env.ctx)
  const admin = cookieOf(await env.call('POST', '/api/auth/login', { password: ADMIN_PASSWORD }), 'meta053_session')

  // 실제 광고주 요청 → 수락 → 캠페인
  const real = await env.call('POST', '/api/public/requests', { ...sampleRequest, company_name: '실제브랜드', email: 'ceo@realbrand.co.kr' })
  expect(real.status).toBe(201)
  const realRequestId = Number(String(real.body.code).replace('REQ-', ''))
  const approved = await env.call('POST', `/api/admin/requests/${realRequestId}/approve`, {}, { cookie: admin })
  expect(approved.status).toBe(200)
  const realCampaignId = approved.body.campaign_id as number

  // 공개 폼 요청(검토 대기) — 예약 도메인 이메일이지만 샘플 표시가 없으므로 남기고 경고만
  const waiting = await env.call('POST', '/api/public/requests', { ...sampleRequest, company_name: '대기브랜드' })
  expect(waiting.status).toBe(201)

  // 실제 인플루언서 가입(새 채널)
  const reg = await env.call('POST', '/api/influencer/register', { email: 'creator@realmail.kr', password: 'password1', handle: 'real.creator', display_name: '실제크리에이터' })
  expect(reg.status).toBe(201)
  const realInfluencerId = reg.body.influencer_id as number
  const infCookie = cookieOf(reg, 'meta053_influencer')

  // 샘플 인플루언서와 같은 핸들로 가입한 실제 사람 → 그 샘플 행에 연결됨(지켜야 함)
  const sample = env.ctx.db.get<{ id: number; handle: string }>(
    `SELECT id, handle FROM influencers WHERE is_sample = 1 AND id NOT IN (SELECT influencer_id FROM influencer_accounts WHERE influencer_id IS NOT NULL) ORDER BY id LIMIT 1`,
  )!
  const linked = await env.call('POST', '/api/influencer/register', { email: 'linked@realmail.kr', password: 'password1', handle: sample.handle.replace(/^@/, '') })
  expect(linked.status).toBe(201)
  expect(linked.body.influencer_id).toBe(sample.id)

  // 실제 캠페인에 실제 인플루언서 + 샘플 인플루언서 1명
  const otherSample = env.ctx.db.get<{ id: number }>('SELECT id FROM influencers WHERE is_sample = 1 AND id <> ? ORDER BY id DESC LIMIT 1', [sample.id])!.id
  addParticipants(env.ctx, realCampaignId, [realInfluencerId, otherSample], '운영자')

  // 실제 인플루언서가 샘플 공개 캠페인에 신청
  const open = env.ctx.db.get<{ id: number }>('SELECT id FROM campaigns WHERE is_open = 1 ORDER BY id LIMIT 1')!.id
  const applied = await env.call('POST', `/api/influencer/campaigns/${open}/apply`, { followers: 1200, ad_consent: true }, { cookie: infCookie })
  expect(applied.status).toBe(201)

  // 실제 운영자 이메일 계정
  const made = await env.call('POST', '/api/admin/admins', { email: 'ops@realbrand.co.kr', name: '실제운영자', password: 'password1' }, { cookie: admin })
  expect(made.status).toBe(201)

  return { env, ids: { realRequestId, realCampaignId, realInfluencerId, linkedInfluencerId: sample.id, otherSample, openSampleCampaign: open }, sampleHandle: sample.handle }
}

function backupJson(env: TestEnv): string {
  return buildBackup(env.ctx.db, { kind: 'manual', note: '인계 전', createdAt: env.ctx.now().toISOString() }).json
}

function idsOf(rows: Row[]): Set<number> {
  return new Set(rows.map((r) => Number(r.id)))
}

describe('인계용 샘플 제거', () => {
  it('샘플·데모 계정만 걷어내고 실제 행은 남기며, 고아 행 없이 검증을 통과한다', async () => {
    const { env, ids } = await mixedEnv()
    const json = backupJson(env)
    const raw = JSON.parse(json)
    const before = JSON.stringify(raw)

    const result = stripSamples(raw)
    expect(JSON.stringify(raw)).toBe(before) // 입력 객체를 바꾸지 않음
    const out = result.doc.tables

    // 샘플 광고주 0, 샘플 인플루언서는 실제 계정이 연결된 1행만
    expect(out.advertisers.filter((r) => Number(r.is_sample) === 1)).toHaveLength(0)
    expect(out.advertisers.map((r) => r.company_name).sort()).toEqual(['대기브랜드', '실제브랜드'])
    expect(out.influencers.map((r) => Number(r.id)).sort((a, b) => a - b)).toEqual([ids.linkedInfluencerId, ids.realInfluencerId].sort((a, b) => a - b))
    expect(result.warnings.some((w) => w.includes(`id ${ids.linkedInfluencerId}`) && w.includes('linked@realmail.kr'))).toBe(true)

    // 데모 계정 0, 실제 계정은 남음
    for (const t of ['admin_accounts', 'advertiser_accounts', 'influencer_accounts'] as const) {
      expect(out[t].filter((r) => DEMO_EMAILS.has(String(r.email)))).toHaveLength(0)
    }
    expect(out.influencer_accounts.map((r) => r.email).sort()).toEqual(['creator@realmail.kr', 'linked@realmail.kr'])
    expect(out.admin_accounts.map((r) => r.email)).toEqual(['ops@realbrand.co.kr'])
    expect(out.advertiser_accounts).toHaveLength(0)

    // 캠페인·참여: 실제 캠페인 1, 그 안의 실제 인플루언서 참여 1
    expect(out.campaigns.map((r) => Number(r.id))).toEqual([ids.realCampaignId])
    expect(out.participations.map((r) => [Number(r.campaign_id), Number(r.influencer_id)])).toEqual([[ids.realCampaignId, ids.realInfluencerId]])
    expect(result.notes.some((n) => n.includes('샘플 인플루언서 참여 1건'))).toBe(true)
    expect(result.notes.some((n) => n.includes('샘플 캠페인에 신청한 참여 1건'))).toBe(true)
    expect(out.performance_uploads).toHaveLength(0)
    expect(out.campaign_requests.map((r) => r.status).sort()).toEqual(['approved', 'reviewing'])

    // 예약 도메인 이메일이 남은 실제 행은 지우지 않고 경고
    expect(result.warnings.some((w) => w.includes('advertisers') && w.includes('owner@test-brand.example.com'))).toBe(true)

    // 고아 행 0 — 모든 외래 키가 남은 부모를 가리킴
    const db = openDatabase(':memory:')
    const fks = readForeignKeys(db)
    db.close()
    for (const fk of fks) {
      const parents = idsOf(out[fk.parent])
      const orphans = out[fk.table].filter((r) => r[fk.column] !== null && r[fk.column] !== undefined && !parents.has(Number(r[fk.column])))
      expect(orphans, `${fk.table}.${fk.column} → ${fk.parent}`).toHaveLength(0)
    }

    // 활동 기록: 제거된 대상을 가리키는 기록 0
    const entityTable: Record<string, DataTable> = {
      request: 'campaign_requests',
      campaign: 'campaigns',
      participation: 'participations',
      influencer: 'influencers',
      automation_job: 'automation_jobs',
      email_draft: 'email_drafts',
      performance_upload: 'performance_uploads',
    }
    const inputTables = raw.tables as Tables
    for (const r of out.activity_log) {
      const t = entityTable[String(r.entity_type)]
      if (!t || r.entity_id === null) continue
      const existedBefore = idsOf(inputTables[t]).has(Number(r.entity_id))
      if (existedBefore) expect(idsOf(out[t]).has(Number(r.entity_id)), `activity ${r.id} → ${t} ${r.entity_id}`).toBe(true)
    }

    // 머리글·체크섬·검증
    expect(result.doc.note).toBe('인계 전 · samples stripped')
    expect(result.doc.checksum).toBe(tablesChecksum(out))
    for (const t of DATA_TABLES) expect(result.doc.counts[t]).toBe(out[t].length)
    const check = openDatabase(':memory:')
    const v = validateBackupDocument(check, JSON.parse(result.json))
    expect(v.problems).toEqual([])
    const applied = check.transaction(() => applyTables(check, v.tables!, v.checksum!))
    expect(applied.checksum).toBe(result.doc.checksum)
    check.close()
  })

  it('걷어낸 파일을 빈 새 DB 에 올려 복원하면 실제 계정은 로그인되고 데모 계정은 없다', async () => {
    const { env } = await mixedEnv()
    const result = stripSamples(JSON.parse(backupJson(env)))

    const fresh = createTestEnv({ adminPassword: ADMIN_PASSWORD })
    const restored = restoreBackup(fresh.ctx, { type: 'upload', filename: 'stripped.json', bytes: new TextEncoder().encode(result.json) }, '운영자')
    expect(restored.checksum).toBe(result.doc.checksum)

    const real = await fresh.call('POST', '/api/influencer/login', { email: 'creator@realmail.kr', password: 'password1' })
    expect(real.status).toBe(200)
    const demo = await fresh.call('POST', '/api/client/login', { email: 'demo.client@example.com', password: 'demo-pass' })
    expect(demo.status).toBe(401)
    const ops = await fresh.call('POST', '/api/auth/admin', { email: 'ops@realbrand.co.kr', password: 'password1' })
    expect(ops.status).toBe(200)
  })

  it('CLI: 저장 · --dry-run · 같은 경로 거부 · 덮어쓰기 거부', { timeout: 90_000 }, async () => {
    const { env } = await mixedEnv()
    const dir = mkdtempSync(join(tmpdir(), 'simfle-strip-'))
    const input = join(dir, 'in.json')
    const output = join(dir, 'out.json')
    const json = backupJson(env)
    writeFileSync(input, json)
    const tsx = resolve('node_modules/.bin/tsx')
    const script = resolve('scripts/handover/strip-samples.ts')
    const run = (...args: string[]) => {
      const r = spawnSync(tsx, [script, ...args], { cwd: dir, encoding: 'utf8' })
      return { code: r.status, out: `${r.stdout}${r.stderr}` }
    }

    const dry = run(input, output, '--dry-run')
    expect(dry.code, dry.out).toBe(0)
    expect(dry.out).toContain('광고주 (advertisers)')
    expect(existsSync(output)).toBe(false)

    const saved = run(input, output)
    expect(saved.code, saved.out).toBe(0)
    const doc = JSON.parse(readFileSync(output, 'utf8'))
    expect(doc.checksum).toBe(stripSamples(JSON.parse(json)).doc.checksum)
    expect(readFileSync(input, 'utf8')).toBe(json)

    expect(run(input, input).code).toBe(2)
    expect(run(input, output).code).toBe(2)
    expect(run(input, output, '--force').code).toBe(0)
    writeFileSync(join(dir, 'broken.json'), '{"format":"other"}')
    const broken = run(join(dir, 'broken.json'), join(dir, 'x.json'))
    expect(broken.code).toBe(1)
    expect(existsSync(join(dir, 'x.json'))).toBe(false)
  })
})
