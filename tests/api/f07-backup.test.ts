/**
 * 053-F07 백업·복원 검수 — "샘플 데이터로 백업·복원이 한 번 재현되고, 절차가 문서로 남는다"
 * 백업 만들기·목록·내려받기 / 복원 왕복(체크섬·행 수) / 변조·구조 버전·모르는 열 거부 / 확인 문구 /
 * 복원 전 자동 백업 / 보관 개수 정리 / 경로 조작 차단 / 복원 리허설 / CLI
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BACKUP_MAX_UPLOAD_BYTES } from '../../shared/backup'
import { openDatabase } from '../../server/db'
import { DATA_TABLES, LATEST_SCHEMA_VERSION } from '../../server/migrations'
import { seedAll } from '../../server/seed'
import { countTables, readTables, tablesChecksum, type Row } from '../../server/services/backup'
import { createTestEnv, insertInfluencer, type TestEnv } from '../helpers'

async function seededEnv(overrides: Parameters<typeof createTestEnv>[0] = {}): Promise<TestEnv> {
  const env = createTestEnv(overrides)
  await seedAll(env.ctx)
  return env
}

const dirOf = (env: TestEnv) => env.ctx.config.backupDir
const backupFiles = (env: TestEnv) => (existsSync(dirOf(env)) ? readdirSync(dirOf(env)).filter((n) => n.endsWith('.json') && n !== 'last-drill.json').sort() : [])
const liveChecksum = (env: TestEnv) => tablesChecksum(readTables(env.ctx.db))

async function makeBackup(env: TestEnv, note?: string) {
  const res = await env.call('POST', '/api/admin/backups', note ? { note } : {})
  expect(res.status).toBe(201)
  return res.body as { name: string; checksum: string; counts: Record<string, number>; pruned: string[]; kind: string; note: string | null }
}

/** 백업 파일을 읽어 고친 뒤 다른 이름으로 저장합니다. */
function tamper(env: TestEnv, name: string, fn: (doc: any) => void, newName = 'tampered.json'): string {
  const doc = JSON.parse(readFileSync(join(dirOf(env), name), 'utf8'))
  fn(doc)
  writeFileSync(join(dirOf(env), newName), JSON.stringify(doc))
  return newName
}

describe('053-F07 백업 만들기 · 목록 · 내려받기', () => {
  it('백업을 만들면 파일이 생기고 목록에 보이며, 내려받은 내용이 유효한 백업이다', async () => {
    const env = await seededEnv()
    const countsBefore = countTables(env.ctx.db)
    const checksumBefore = liveChecksum(env)

    const item = await makeBackup(env, '첫 백업')
    // 2026-11-10T01:00Z = 서울 10:00:00
    expect(item.name).toBe('simfle-backup-20261110-100000.json')
    expect(item.kind).toBe('manual')
    expect(item.note).toBe('첫 백업')
    expect(item.counts).toEqual(countsBefore)
    expect(item.checksum).toBe(checksumBefore)
    expect(existsSync(join(dirOf(env), item.name))).toBe(true)

    // 만들기 자체도 활동 기록에 남는다(백업 내용에는 들어가지 않음)
    const log = readTables(env.ctx.db).activity_log.at(-1)!
    expect(log.entity_type).toBe('backup')
    expect(log.action).toBe('backup.create')
    expect(log.message).toContain(item.name)

    const list = await env.call('GET', '/api/admin/backups')
    expect(list.status).toBe(200)
    expect(list.body.items.map((i: any) => i.name)).toEqual([item.name])
    expect(list.body.items[0]).toMatchObject({ kind: 'manual', note: '첫 백업', schema_version: LATEST_SCHEMA_VERSION, total_rows: Object.values(countsBefore).reduce((a, b) => a + b, 0), error: null })
    expect(list.body.dir).toBe(resolve(dirOf(env)))
    expect(list.body.keep).toBe(30)
    expect(list.body.last_drill).toBeNull()
    expect(list.body.tables).toEqual([...DATA_TABLES])
    expect(list.body.current_counts.influencers).toBe(96)

    const res = await env.app.request(`/api/admin/backups/${item.name}/download`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="${item.name}"`)
    const doc = JSON.parse(await res.text())
    expect(doc).toMatchObject({ format: '053meta-backup', version: 1, schema_version: LATEST_SCHEMA_VERSION, app: { name: '053meta' }, kind: 'manual', note: '첫 백업' })
    expect(doc.created_at).toBe('2026-11-10T01:00:00.000Z')
    expect(Object.keys(doc.tables)).toEqual([...DATA_TABLES])
    expect(doc.checksum).toBe(tablesChecksum(doc.tables))
    for (const t of DATA_TABLES) expect(doc.tables[t]).toHaveLength(countsBefore[t])
  })

  it('같은 초에 여러 번 만들어도 이름이 겹치지 않고, 삭제하면 목록에서 빠진다', async () => {
    const env = createTestEnv()
    insertInfluencer(env.ctx)
    const a = await makeBackup(env)
    const b = await makeBackup(env)
    expect(a.name).toBe('simfle-backup-20261110-100000.json')
    expect(b.name).toBe('simfle-backup-20261110-100000-2.json')

    const del = await env.call('DELETE', `/api/admin/backups/${a.name}`)
    expect(del.status).toBe(200)
    expect(backupFiles(env)).toEqual([b.name])
    expect(readTables(env.ctx.db).activity_log.at(-1)!.action).toBe('backup.delete')
    const again = await env.call('DELETE', `/api/admin/backups/${a.name}`)
    expect(again.status).toBe(404)
    expect(again.body.error.code).toBe('BACKUP_NOT_FOUND')
  })
})

describe('053-F07 복원', () => {
  it('샘플 데이터 백업 → 행 삭제·추가·수정 → 복원하면 체크섬과 행 수가 원래와 같다', async () => {
    const env = await seededEnv()
    const before = readTables(env.ctx.db)
    const checksumBefore = tablesChecksum(before)
    const countsBefore = countTables(env.ctx.db)
    const backup = await makeBackup(env)
    expect(backup.checksum).toBe(checksumBefore)

    // 데이터 바꾸기: 삭제 · 추가 · 수정 (API 와 직접 SQL 모두)
    env.clock.advance(60_000)
    const db = env.ctx.db
    db.run('DELETE FROM participations WHERE id IN (SELECT id FROM participations ORDER BY id LIMIT 3)')
    db.run(`UPDATE influencers SET display_name = '바뀐 이름', followers = 1 WHERE id = 1`)
    db.run(`INSERT INTO advertisers (company_name, contact_name, phone, created_at) VALUES ('새 광고주', '담당자', '010-0000-0000', '2026-11-10T01:01:00.000Z')`)
    const reviewing = db.get<{ id: number }>(`SELECT id FROM campaign_requests WHERE status = 'reviewing' ORDER BY id LIMIT 1`)!
    expect((await env.call('POST', `/api/admin/requests/${reviewing.id}/reject`, { reason: '테스트로 거절합니다.' })).status).toBe(200)
    expect(liveChecksum(env)).not.toBe(checksumBefore)
    const mutatedCounts = countTables(db)

    env.clock.advance(60_000)
    const res = await env.call('POST', '/api/admin/backups/restore', { name: backup.name, confirm: '복원' })
    expect(res.status).toBe(200)
    expect(res.body.restored_from).toBe(backup.name)
    expect(res.body.source).toBe('stored')
    expect(res.body.checksum).toBe(checksumBefore)
    expect(res.body.counts).toEqual(countsBefore)
    expect(res.body.recovered).toEqual({ jobs: 0, sends: 0 })

    // 지금 데이터 = 백업 + 복원 기록 1건
    const after = readTables(db)
    const restoreLog = after.activity_log.at(-1)!
    expect(restoreLog.action).toBe('backup.restore')
    expect(restoreLog.message).toBe(`백업 ${backup.name}에서 복원했어요(복원 전 자동 백업: ${res.body.pre_restore_backup})`)
    const maxLogId = Math.max(...before.activity_log.map((r) => r.id as number))
    expect(restoreLog.id).toBe(maxLogId + 1)
    expect(tablesChecksum({ ...after, activity_log: after.activity_log.filter((r) => (r.id as number) <= maxLogId) })).toBe(checksumBefore)
    const countsAfter = countTables(db)
    for (const t of DATA_TABLES) expect(countsAfter[t]).toBe(t === 'activity_log' ? countsBefore[t] + 1 : countsBefore[t])
    expect(db.get<{ display_name: string }>('SELECT display_name FROM influencers WHERE id = 1')!.display_name).toBe(before.influencers[0].display_name)

    // 일련번호(sqlite_sequence)도 백업 시점 기준이라, 새 광고주는 백업의 최대 id 다음 번호를 받는다
    const maxAdvertiser = Math.max(...before.advertisers.map((r) => r.id as number))
    const nextId = db.insert(`INSERT INTO advertisers (company_name, contact_name, phone, created_at) VALUES ('다음', '담당', '010-1111-1111', '2026-11-10T01:03:00.000Z')`)
    expect(nextId).toBe(maxAdvertiser + 1)

    // 복원 전 자동 백업 = 바꾼 뒤의 상태, 목록에 '복원 전 자동' 으로 보인다
    expect(res.body.pre_restore_backup).toBe('simfle-backup-20261110-100200-pre-restore.json')
    const pre = JSON.parse(readFileSync(join(dirOf(env), res.body.pre_restore_backup), 'utf8'))
    expect(pre.kind).toBe('pre-restore')
    expect(pre.counts).toEqual(mutatedCounts)
    expect(pre.tables.influencers.find((r: Row) => r.id === 1).display_name).toBe('바뀐 이름')
    const list = await env.call('GET', '/api/admin/backups')
    expect(list.body.items.find((i: any) => i.name === res.body.pre_restore_backup)).toMatchObject({ kind: 'pre-restore' })
  })

  it('복원 전 자동 백업으로 다시 복원하면 복원 직전 상태로 되돌아간다', async () => {
    const env = await seededEnv()
    const backup = await makeBackup(env)
    env.ctx.db.run(`UPDATE advertisers SET company_name = '되돌릴 이름' WHERE id = 1`)
    const mutated = tablesChecksum(readTables(env.ctx.db))
    env.clock.advance(1000)
    const first = await env.call('POST', '/api/admin/backups/restore', { name: backup.name, confirm: '복원' })
    expect(first.status).toBe(200)
    expect(env.ctx.db.get<{ n: string }>('SELECT company_name AS n FROM advertisers WHERE id = 1')!.n).not.toBe('되돌릴 이름')

    env.clock.advance(1000)
    const undo = await env.call('POST', '/api/admin/backups/restore', { name: first.body.pre_restore_backup, confirm: '복원' })
    expect(undo.status).toBe(200)
    expect(undo.body.checksum).toBe(mutated)
    expect(env.ctx.db.get<{ n: string }>('SELECT company_name AS n FROM advertisers WHERE id = 1')!.n).toBe('되돌릴 이름')
  })

  it('파일을 올려 미리 보고 복원할 수 있다 (multipart)', async () => {
    const env = await seededEnv()
    const backup = await makeBackup(env)
    const text = readFileSync(join(dirOf(env), backup.name), 'utf8')
    env.ctx.db.run('DELETE FROM email_send_log')
    const form = (confirm?: string) => {
      const f = new FormData()
      f.append('file', new Blob([text], { type: 'application/json' }), 'my-backup.json')
      if (confirm !== undefined) f.append('confirm', confirm)
      return f
    }

    const pv = await env.call('POST', '/api/admin/backups/preview', form())
    expect(pv.status).toBe(200)
    expect(pv.body.ok).toBe(true)
    expect(pv.body.source).toBe('upload')
    expect(pv.body.problems).toEqual([])
    expect(pv.body.item).toMatchObject({ name: 'my-backup.json', kind: 'manual', checksum: backup.checksum })
    expect(pv.body.counts_backup.email_send_log).toBe(2)
    expect(pv.body.counts_current.email_send_log).toBe(0)

    const ok = await env.call('POST', '/api/admin/backups/restore', form('복원'))
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ restored_from: 'my-backup.json', source: 'upload', checksum: backup.checksum })
    expect(countTables(env.ctx.db).email_send_log).toBe(2)
    expect(readTables(env.ctx.db).activity_log.at(-1)!.message).toBe(
      `백업 my-backup.json(업로드한 파일)에서 복원했어요(복원 전 자동 백업: ${ok.body.pre_restore_backup})`,
    )
  })

  it("확인 문구('복원')가 없거나 다르면 422 이고, 아무것도 바뀌지 않는다", async () => {
    const env = await seededEnv()
    const backup = await makeBackup(env)
    env.ctx.db.run('DELETE FROM performance_rows')
    const checksum = liveChecksum(env)

    for (const body of [{ name: backup.name }, { name: backup.name, confirm: '' }, { name: backup.name, confirm: '복원해' }, { name: backup.name, confirm: 'restore' }]) {
      const res = await env.call('POST', '/api/admin/backups/restore', body)
      expect(res.status).toBe(422)
      expect(res.body.error.code).toBe('VALIDATION_ERROR')
      expect(res.body.error.fields.confirm).toContain("'복원'")
    }
    const f = new FormData()
    f.append('file', new Blob([readFileSync(join(dirOf(env), backup.name))]), 'x.json')
    const noConfirm = await env.call('POST', '/api/admin/backups/restore', f)
    expect(noConfirm.status).toBe(422)
    expect(noConfirm.body.error.fields.confirm).toBeTruthy()

    expect(liveChecksum(env)).toBe(checksum)
    expect(backupFiles(env)).toEqual([backup.name]) // 복원 전 자동 백업도 만들지 않음
    // 앞뒤 공백은 허용
    const ok = await env.call('POST', '/api/admin/backups/restore', { name: backup.name, confirm: ' 복원 ' })
    expect(ok.status).toBe(200)
  })

  it('체크섬이 맞지 않는(변조된) 파일은 거부하고 데이터는 그대로다', async () => {
    const env = await seededEnv()
    const backup = await makeBackup(env)
    const bad = tamper(env, backup.name, (d) => {
      d.tables.advertisers[0].company_name = '몰래 바꾼 이름'
    })
    const checksum = liveChecksum(env)

    const pv = await env.call('POST', '/api/admin/backups/preview', { name: bad })
    expect(pv.status).toBe(200)
    expect(pv.body.ok).toBe(false)
    expect(pv.body.problems.map((p: any) => p.code)).toEqual(['BACKUP_CHECKSUM_MISMATCH'])

    const res = await env.call('POST', '/api/admin/backups/restore', { name: bad, confirm: '복원' })
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('BACKUP_CHECKSUM_MISMATCH')
    expect(res.body.error.message).toContain('체크섬')
    expect(res.body.error.details.problems).toHaveLength(1)
    expect(liveChecksum(env)).toBe(checksum)
    expect(backupFiles(env).some((n) => n.includes('pre-restore'))).toBe(false)
  })

  it('DB 구조 버전이 다른 백업은 분명한 한국어 오류로 거부한다', async () => {
    const env = await seededEnv()
    const backup = await makeBackup(env)
    const newer = tamper(env, backup.name, (d) => {
      d.schema_version = LATEST_SCHEMA_VERSION + 1
    })
    const res = await env.call('POST', '/api/admin/backups/restore', { name: newer, confirm: '복원' })
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('BACKUP_SCHEMA_MISMATCH')
    expect(res.body.error.message).toContain(`v${LATEST_SCHEMA_VERSION + 1}`)
    expect(res.body.error.message).toContain(`v${LATEST_SCHEMA_VERSION})`)
    expect(res.body.error.message).toContain('복원할 수 없어요')

    const older = tamper(env, backup.name, (d) => {
      d.schema_version = 0
    }, 'older.json')
    const pv = await env.call('POST', '/api/admin/backups/preview', { name: older })
    expect(pv.body.ok).toBe(false)
    expect(pv.body.problems[0].code).toBe('BACKUP_SCHEMA_MISMATCH')
    expect(pv.body.problems[0].message).toContain('이전 버전')
    expect(pv.body.item.schema_version).toBe(0)
  })

  it('현재 DB 에 없는 열이 있으면 체크섬을 다시 맞춰도 거부한다', async () => {
    const env = await seededEnv()
    const backup = await makeBackup(env)
    const bad = tamper(env, backup.name, (d) => {
      d.tables.influencers[0].secret_column = 'x'
      d.checksum = tablesChecksum(d.tables)
    })
    const checksum = liveChecksum(env)
    const res = await env.call('POST', '/api/admin/backups/restore', { name: bad, confirm: '복원' })
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('BACKUP_UNKNOWN_COLUMN')
    expect(res.body.error.message).toContain('secret_column')
    expect(res.body.error.message).toContain('인플루언서')
    expect(liveChecksum(env)).toBe(checksum)
  })

  it('형식이 아닌 파일(JSON 아님 · 다른 JSON · 빠진 테이블 · 잘못된 값)은 미리 보기에서 사유를 보여 주고 복원을 거부한다', async () => {
    const env = await seededEnv()
    const backup = await makeBackup(env)
    writeFileSync(join(dirOf(env), 'broken.json'), '{"format":"053meta-backup", "tables": {')
    writeFileSync(join(dirOf(env), 'other.json'), JSON.stringify({ hello: 'world' }))
    const missing = tamper(env, backup.name, (d) => {
      delete d.tables.campaigns
    }, 'missing.json')
    const badValue = tamper(env, backup.name, (d) => {
      d.tables.campaigns[0].name = { nested: true }
      d.checksum = tablesChecksum(d.tables)
    }, 'bad-value.json')
    const dupId = tamper(env, backup.name, (d) => {
      d.tables.advertisers.push({ ...d.tables.advertisers[0] })
      d.counts.advertisers += 1
      d.checksum = tablesChecksum(d.tables)
    }, 'dup-id.json')

    const expectations: Array<[string, string]> = [
      ['broken.json', 'BACKUP_NOT_JSON'],
      ['other.json', 'BACKUP_FORMAT_INVALID'],
      [missing, 'BACKUP_TABLE_MISSING'],
      [badValue, 'BACKUP_VALUE_INVALID'],
      [dupId, 'BACKUP_ID_DUPLICATE'],
    ]
    for (const [name, code] of expectations) {
      const pv = await env.call('POST', '/api/admin/backups/preview', { name })
      expect(pv.status, name).toBe(200)
      expect(pv.body.ok, name).toBe(false)
      expect(pv.body.problems[0].code, name).toBe(code)
      const res = await env.call('POST', '/api/admin/backups/restore', { name, confirm: '복원' })
      expect(res.status, name).toBe(422)
      expect(res.body.error.code, name).toBe(code)
    }
    // 목록에는 보이지만 읽을 수 없다고 표시
    const list = await env.call('GET', '/api/admin/backups')
    expect(list.body.items.find((i: any) => i.name === 'other.json')).toMatchObject({ kind: 'unknown', error: 'simfle 백업 파일 형식이 아니에요.' })
    expect(list.body.items.find((i: any) => i.name === 'broken.json').error).toBeTruthy()
  })

  it('외래 키가 맞지 않는 백업은 미리 보기에서 사유가 나오고, 복원은 복원 전 자동 백업도 만들지 않고 거부한다', async () => {
    const env = await seededEnv()
    const backup = await makeBackup(env)
    const bad = tamper(env, backup.name, (d) => {
      d.tables.participations[0].campaign_id = 9999
      d.checksum = tablesChecksum(d.tables)
    }, 'orphan.json')
    const checksum = liveChecksum(env)
    const counts = countTables(env.ctx.db)

    // 체크섬은 맞아도 임시 DB 에 넣어 보면 걸린다 → '검증 통과' 라고 하지 않는다
    const pv = await env.call('POST', '/api/admin/backups/preview', { name: bad })
    expect(pv.body.ok).toBe(false)
    expect(pv.body.problems[0].code).toBe('RESTORE_FK_VIOLATION')
    expect(pv.body.problems[0].message).toContain('참여 현황')

    const res = await env.call('POST', '/api/admin/backups/restore', { name: bad, confirm: '복원' })
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('RESTORE_FK_VIOLATION')
    expect(res.body.error.message).toContain('현재 데이터는 바뀌지 않았어요')
    expect(res.body.error.details.violations[0]).toMatchObject({ table: 'participations', parent: 'campaigns' })
    expect(liveChecksum(env)).toBe(checksum)
    expect(countTables(env.ctx.db)).toEqual(counts)
    expect(res.body.error.details.pre_restore_backup).toBeUndefined()
    expect(backupFiles(env).some((n) => n.includes('pre-restore'))).toBe(false)
    // 외래 키 검사는 그대로 켜져 있어야 한다
    expect(() => env.ctx.db.run('INSERT INTO participations (campaign_id, influencer_id, created_at, updated_at) VALUES (9999, 1, ?, ?)', ['x', 'x'])).toThrow(/FOREIGN KEY/)
  })

  it('실제 복원 트랜잭션에서 실패하면 모두 되돌리고, 복원 전 자동 백업 이름을 알려 준다', async () => {
    const env = await seededEnv()
    const backup = await makeBackup(env)
    // 임시 DB(같은 스키마)에서는 통과하지만 운영 DB 에서만 실패하도록, 운영 DB 에만 트리거를 겁니다.
    env.ctx.db.exec(`CREATE TRIGGER qa_reject BEFORE INSERT ON advertisers WHEN NEW.company_name = '실패시킬 회사' BEGIN SELECT RAISE(ABORT, 'qa trigger'); END`)
    const bad = tamper(env, backup.name, (d) => {
      d.tables.advertisers[0].company_name = '실패시킬 회사'
      d.checksum = tablesChecksum(d.tables)
    }, 'trigger.json')
    expect((await env.call('POST', '/api/admin/backups/preview', { name: bad })).body.ok).toBe(true)
    const checksum = liveChecksum(env)
    env.clock.advance(1000)
    const res = await env.call('POST', '/api/admin/backups/restore', { name: bad, confirm: '복원' })
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('RESTORE_ROW_REJECTED')
    expect(res.body.error.message).toContain('모두 되돌렸어요')
    expect(res.body.error.message).toContain('현재 데이터는 바뀌지 않았어요')
    expect(liveChecksum(env)).toBe(checksum)
    const pre = res.body.error.details.pre_restore_backup
    expect(pre).toMatch(/-pre-restore\.json$/)
    expect(res.body.error.message).toContain(pre)
    expect(existsSync(join(dirOf(env), pre))).toBe(true)
  })

  it('50MB 를 넘는 파일은 413 과 한국어 안내로 거부한다', async () => {
    const env = createTestEnv()
    const f = new FormData()
    f.append('file', new Blob([new Uint8Array(BACKUP_MAX_UPLOAD_BYTES + 1)]), 'big.json')
    f.append('confirm', '복원')
    const res = await env.call('POST', '/api/admin/backups/restore', f)
    expect(res.status).toBe(413)
    expect(res.body.error.code).toBe('FILE_TOO_LARGE')
    expect(res.body.error.message).toContain('50MB')
  })
})

describe('053-F07 보관 개수 정리', () => {
  it('보관 개수를 넘으면 오래된 백업부터 지우고, 직접 넣은 파일은 지우지 않는다', async () => {
    const env = createTestEnv({ backupKeep: 3 })
    insertInfluencer(env.ctx)
    const names: string[] = []
    const pruned: string[][] = []
    for (let i = 0; i < 5; i++) {
      env.clock.advance(1000)
      const b = await makeBackup(env)
      names.push(b.name)
      pruned.push(b.pruned)
      if (i === 0) writeFileSync(join(dirOf(env), 'my-copy.json'), readFileSync(join(dirOf(env), b.name)))
    }
    expect(pruned[3]).toEqual([names[0]])
    expect(pruned[4]).toEqual([names[1]])
    const list = await env.call('GET', '/api/admin/backups')
    expect(list.body.keep).toBe(3)
    const listed = list.body.items.map((i: any) => i.name)
    expect(listed.filter((n: string) => n.startsWith('simfle-backup-'))).toEqual(names.slice(2).reverse())
    expect(listed).toContain('my-copy.json')
    expect(readTables(env.ctx.db).activity_log.some((r) => r.action === 'backup.prune')).toBe(true)
  })

  it('예전 이름(053meta-backup-…)으로 만든 백업도 목록·복원에 그대로 쓰고, 보관 개수 정리 대상이다', async () => {
    const env = createTestEnv({ backupKeep: 2 })
    insertInfluencer(env.ctx, { display_name: '예전 이름' })
    const first = await makeBackup(env)
    // 이름만 예전 규칙으로 바꾼 파일 = 이름을 바꾸기 전 버전이 만든 백업
    const legacy = '053meta-backup-20261109-090000.json'
    writeFileSync(join(dirOf(env), legacy), readFileSync(join(dirOf(env), first.name)))
    rmSync(join(dirOf(env), first.name))

    const list = await env.call('GET', '/api/admin/backups')
    expect(list.body.items.find((i: any) => i.name === legacy)).toMatchObject({ kind: 'manual', error: null })

    env.ctx.db.run(`UPDATE influencers SET display_name = '바뀐 이름'`)
    env.clock.advance(1000)
    const restored = await env.call('POST', '/api/admin/backups/restore', { name: legacy, confirm: '복원' })
    expect(restored.status).toBe(200)
    expect(restored.body.pre_restore_backup).toMatch(/^simfle-backup-\d{8}-\d{6}-pre-restore\.json$/)
    expect(env.ctx.db.get<{ display_name: string }>('SELECT display_name FROM influencers LIMIT 1')!.display_name).toBe('예전 이름')

    // 새 이름 백업이 쌓이면 예전 이름 백업도 오래된 순서대로 정리된다(보관 2개)
    for (let i = 0; i < 2; i++) {
      env.clock.advance(1000)
      await makeBackup(env)
    }
    expect(backupFiles(env)).not.toContain(legacy)
    expect(backupFiles(env).every((n) => n.startsWith('simfle-backup-'))).toBe(true)
  })

  it('복원할 때 만든 복원 전 자동 백업과 복원 원본은 그 정리에서 지우지 않는다', async () => {
    const env = createTestEnv({ backupKeep: 1 })
    insertInfluencer(env.ctx)
    const a = await makeBackup(env)
    env.clock.advance(1000)
    const b = await makeBackup(env)
    expect(b.pruned).toEqual([a.name])
    env.clock.advance(1000)
    const res = await env.call('POST', '/api/admin/backups/restore', { name: b.name, confirm: '복원' })
    expect(res.status).toBe(200)
    expect(backupFiles(env)).toEqual([b.name, res.body.pre_restore_backup].sort())
  })
})

describe('053-F07 경로 조작 차단', () => {
  it('파일 이름으로 백업 폴더 밖을 가리키는 요청은 400/404 로 막고 파일을 건드리지 않는다', async () => {
    const env = createTestEnv()
    insertInfluencer(env.ctx)
    await makeBackup(env)
    const secret = join(env.ctx.config.dataDir, 'secret.json')
    writeFileSync(secret, '{"secret":true}')

    const attempts: Array<[string, string]> = [
      ['GET', '/api/admin/backups/..%2Fsecret.json/download'],
      ['GET', '/api/admin/backups/%2E%2E%2Fsecret.json/download'],
      ['GET', '/api/admin/backups/..%5Csecret.json/download'],
      ['GET', '/api/admin/backups/%2Fetc%2Fpasswd/download'],
      ['GET', '/api/admin/backups/..%2F..%2F..%2Fetc%2Fpasswd/download'],
      ['GET', '/api/admin/backups/../secret.json/download'],
      ['GET', '/api/admin/backups/%2E%2E/download'],
      ['GET', '/api/admin/backups/.hidden.json/download'],
      ['GET', '/api/admin/backups/last-drill.json/download'],
      ['GET', '/api/admin/backups/secret.db/download'],
      ['DELETE', '/api/admin/backups/..%2Fsecret.json'],
      ['DELETE', '/api/admin/backups/last-drill.json'],
    ]
    for (const [method, path] of attempts) {
      const res = await env.call(method, path)
      expect([400, 404], `${method} ${path}`).toContain(res.status)
      expect(res.body?.error?.message, path).toBeTruthy()
    }
    for (const name of ['../secret.json', '..\\secret.json', '/etc/passwd', 'sub/x.json', '../../053meta.db', 'x.db']) {
      const pv = await env.call('POST', '/api/admin/backups/preview', { name })
      expect(pv.status, name).toBe(400)
      expect(pv.body.error.code).toBe('INVALID_BACKUP_NAME')
      const rs = await env.call('POST', '/api/admin/backups/restore', { name, confirm: '복원' })
      expect(rs.status, name).toBe(400)
    }
    expect(existsSync(secret)).toBe(true)
    const missing = await env.call('GET', '/api/admin/backups/053meta-backup-20000101-000000.json/download')
    expect(missing.status).toBe(404)
    expect(missing.body.error.code).toBe('BACKUP_NOT_FOUND')
  })
})

describe('053-F07 복원 리허설 (샘플 데이터로 백업·복원 재현)', () => {
  it('모든 단계가 성공하고, 운영 DB 와 백업 목록은 그대로이며, 결과가 last-drill.json 으로 남는다', async () => {
    const env = createTestEnv()
    insertInfluencer(env.ctx, { handle: '@live.only' })
    const counts = countTables(env.ctx.db)
    const checksum = liveChecksum(env)

    const res = await env.call('POST', '/api/admin/backups/drill')
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(res.body.steps.map((s: any) => s.key)).toEqual(['open', 'seed', 'backup', 'validate', 'wipe', 'restore', 'compare'])
    for (const s of res.body.steps) {
      expect(s.ok, s.name).toBe(true)
      expect(s.detail, s.name).toBeTruthy()
      expect(s.ms).toBeGreaterThanOrEqual(0)
    }
    expect(res.body.checksum_before).toMatch(/^[0-9a-f]{64}$/)
    expect(res.body.checksum_after).toBe(res.body.checksum_before)
    expect(res.body.counts.influencers).toBe(96)
    expect(res.body.counts.campaigns).toBe(3)
    expect(res.body.total_rows).toBeGreaterThan(200)
    expect(res.body.backup_bytes).toBeGreaterThan(10_000)
    expect(res.body.ran_at).toBe('2026-11-10T01:00:00.000Z')

    // 운영 DB 는 그대로(샘플이 섞이지 않음), 데모 발송함도 그대로
    expect(countTables(env.ctx.db)).toEqual(counts)
    expect(liveChecksum(env)).toBe(checksum)
    expect(existsSync(env.ctx.config.outboxDir)).toBe(false)

    const list = await env.call('GET', '/api/admin/backups')
    expect(list.body.items).toEqual([])
    expect(list.body.last_drill).toMatchObject({ ok: true, ran_at: res.body.ran_at, checksum_after: res.body.checksum_after })
    expect(readdirSync(dirOf(env))).toEqual(['last-drill.json'])
  })
})

describe('053-F07 QA 회귀 — 검증 · 진행 중 작업 · 오래된 미리 보기', () => {
  it('제약 조건(NOT NULL·CHECK·UNIQUE)에 어긋난 백업은 미리 보기에서 사유가 나오고, 몇 번을 시도해도 옛 백업이 정리되지 않는다', async () => {
    const env = await seededEnv({ backupKeep: 2 })
    const a = await makeBackup(env)
    env.clock.advance(1000)
    const b = await makeBackup(env)
    const variants: Array<[string, (d: any) => void, string]> = [
      ['not-null.json', (d) => delete d.tables.advertisers[0].created_at, 'NOT NULL'],
      ['check.json', (d) => (d.tables.campaign_requests[0].status = 'bogus'), 'CHECK'],
      ['unique.json', (d) => (d.tables.influencers[1].handle = d.tables.influencers[0].handle), 'UNIQUE'],
    ]
    const checksum = liveChecksum(env)
    for (const [name, fn, hint] of variants) {
      tamper(env, b.name, (d) => {
        fn(d)
        d.checksum = tablesChecksum(d.tables)
      }, name)
      const pv = await env.call('POST', '/api/admin/backups/preview', { name })
      expect(pv.body.ok, name).toBe(false)
      expect(pv.body.problems[0].code, name).toBe('RESTORE_ROW_REJECTED')
      expect(pv.body.problems[0].message, name).toContain(hint)
      for (let i = 0; i < 2; i++) {
        env.clock.advance(1000)
        const res = await env.call('POST', '/api/admin/backups/restore', { name, confirm: '복원' })
        expect(res.status, name).toBe(422)
        expect(res.body.error.message, name).toContain('이 파일로는 복원하지 않았어요')
      }
    }
    // 실패한 시도는 복원 전 자동 백업을 남기지 않으므로, 보관 개수(2) 정리로 a·b 가 밀려나지 않는다
    expect(backupFiles(env).filter((n) => n.startsWith('simfle-backup-'))).toEqual([a.name, b.name])
    expect(liveChecksum(env)).toBe(checksum)
  })

  it('아주 깊게 중첩된 값·id 가 든 파일도 서버 오류(500)가 아니라 한국어 사유로 거부한다', async () => {
    const env = await seededEnv()
    const backup = await makeBackup(env)
    const deep = `${'['.repeat(100_000)}${']'.repeat(100_000)}`
    const text = readFileSync(join(dirOf(env), backup.name), 'utf8')
    const first = JSON.parse(text).tables.advertisers[0]
    const rowStart = `{"id":${first.id},"company_name":${JSON.stringify(first.company_name)}`
    expect(text).toContain(rowStart)
    writeFileSync(join(dirOf(env), 'deep-value.json'), text.replace(rowStart, `{"id":${first.id},"company_name":${deep}`))
    writeFileSync(join(dirOf(env), 'deep-id.json'), text.replace(rowStart, `{"id":${deep},"company_name":${JSON.stringify(first.company_name)}`))
    for (const [name, code] of [['deep-value.json', 'BACKUP_VALUE_INVALID'], ['deep-id.json', 'BACKUP_ID_INVALID']]) {
      const pv = await env.call('POST', '/api/admin/backups/preview', { name })
      expect(pv.status, name).toBe(200)
      expect(pv.body.ok, name).toBe(false)
      expect(pv.body.problems[0].code, name).toBe(code)
      const res = await env.call('POST', '/api/admin/backups/restore', { name, confirm: '복원' })
      expect(res.status, name).toBe(422)
      expect(res.body.error.code, name).toBe(code)
    }
  })

  it('끝이 잘린 파일은 목록에서 바로 표시되어 복원 대상에서 빠지고, 읽기 오류는 한국어로 보인다', async () => {
    const env = createTestEnv()
    insertInfluencer(env.ctx)
    const backup = await makeBackup(env)
    const text = readFileSync(join(dirOf(env), backup.name), 'utf8')
    writeFileSync(join(dirOf(env), 'half.json'), text.slice(0, Math.floor(text.length / 2)))
    writeFileSync(join(dirOf(env), 'cut-end.json'), text.slice(0, -6))
    writeFileSync(join(dirOf(env), 'empty.json'), '')
    const list = await env.call('GET', '/api/admin/backups')
    const by = Object.fromEntries(list.body.items.map((i: any) => [i.name, i]))
    expect(by[backup.name].error).toBeNull()
    for (const name of ['half.json', 'cut-end.json']) {
      expect(by[name].kind, name).toBe('manual') // 머리글은 멀쩡하지만
      expect(by[name].error, name).toContain('파일 끝이 잘려')
    }
    expect(by['empty.json'].error).toBe('파일을 읽지 못했어요: JSON 형식이 아니거나 파일이 잘렸어요.')
  })

  it("'발송중' 메일·'실행중' 자동화가 있으면 복원을 409 로 거부하고 아무것도 바꾸지 않는다", async () => {
    const env = await seededEnv()
    const backup = await makeBackup(env)
    const db = env.ctx.db
    const draft = db.get<{ id: number }>(`SELECT id FROM email_drafts WHERE status = 'approved' ORDER BY id LIMIT 1`)!
    db.run(`UPDATE email_drafts SET status = 'sending' WHERE id = ?`, [draft.id])
    const checksum = liveChecksum(env)
    const res = await env.call('POST', '/api/admin/backups/restore', { name: backup.name, confirm: '복원' })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('RESTORE_BUSY')
    expect(res.body.error.message).toContain('메일 발송 중 1건')
    expect(res.body.error.details).toEqual({ sending: 1, running: 0 })
    expect(liveChecksum(env)).toBe(checksum)
    expect(backupFiles(env)).toEqual([backup.name])

    db.run(`UPDATE email_drafts SET status = 'approved' WHERE id = ?`, [draft.id])
    const job = db.get<{ id: number }>(`SELECT id FROM automation_jobs WHERE status = 'failed' ORDER BY id LIMIT 1`)!
    db.run(`UPDATE automation_jobs SET status = 'running' WHERE id = ?`, [job.id])
    const res2 = await env.call('POST', '/api/admin/backups/restore', { name: backup.name, confirm: '복원' })
    expect(res2.status).toBe(409)
    expect(res2.body.error.message).toContain('자동화 실행 중 1건')
    db.run(`UPDATE automation_jobs SET status = 'failed' WHERE id = ?`, [job.id])
    expect((await env.call('POST', '/api/admin/backups/restore', { name: backup.name, confirm: '복원' })).status).toBe(200)
  })

  it('발송이 끝나기를 기다리는 동안의 복원은 거부되고, 발송 결과(성공·기록)는 그대로 남는다', async () => {
    const env = await seededEnv()
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    env.ctx.mailer = {
      mode: 'demo',
      send: async () => {
        await gate
        return { ok: true, mode: 'demo', messageId: '<qa-race@053meta.test>' }
      },
    }
    const backup = await makeBackup(env)
    const draft = env.ctx.db.get<{ id: number }>(`SELECT id FROM email_drafts WHERE status = 'draft' ORDER BY id LIMIT 1`)!
    expect((await env.call('POST', `/api/admin/emails/${draft.id}/approve`, {})).status).toBe(200)
    const sending = env.call('POST', `/api/admin/emails/${draft.id}/send`, {})
    await expect.poll(() => env.ctx.db.get<{ s: string }>('SELECT status AS s FROM email_drafts WHERE id = ?', [draft.id])!.s).toBe('sending')

    const blocked = await env.call('POST', '/api/admin/backups/restore', { name: backup.name, confirm: '복원' })
    expect(blocked.status).toBe(409)
    expect(blocked.body.error.code).toBe('RESTORE_BUSY')

    release()
    const sent = await sending
    expect(sent.status).toBe(200)
    const row = env.ctx.db.get<{ status: string }>('SELECT status FROM email_drafts WHERE id = ?', [draft.id])!
    expect(row.status).toBe('sent')
    expect(env.ctx.db.all('SELECT id FROM email_send_log WHERE draft_id = ? AND result = ?', [draft.id, 'success'])).toHaveLength(1)
    // 발송이 끝난 뒤에는 복원할 수 있다
    expect((await env.call('POST', '/api/admin/backups/restore', { name: backup.name, confirm: '복원' })).status).toBe(200)
  })

  it('미리 본 뒤 데이터가 바뀌었으면(다른 탭) expected_checksum 으로 409 를 돌려주고, 같으면 복원한다', async () => {
    const env = await seededEnv()
    const backup = await makeBackup(env)
    const pv = await env.call('POST', '/api/admin/backups/preview', { name: backup.name })
    expect(pv.body.current_checksum).toBe(liveChecksum(env))

    // 다른 탭에서 요청 거절
    const reviewing = env.ctx.db.get<{ id: number }>(`SELECT id FROM campaign_requests WHERE status = 'reviewing' ORDER BY id LIMIT 1`)!
    expect((await env.call('POST', `/api/admin/requests/${reviewing.id}/reject`, { reason: '다른 탭에서 거절합니다.' })).status).toBe(200)
    const changed = liveChecksum(env)

    const stale = await env.call('POST', '/api/admin/backups/restore', { name: backup.name, confirm: '복원', expected_checksum: pv.body.current_checksum })
    expect(stale.status).toBe(409)
    expect(stale.body.error.code).toBe('RESTORE_STALE')
    expect(stale.body.error.message).toContain('미리 본 뒤 현재 데이터가 바뀌었어요')
    expect(liveChecksum(env)).toBe(changed)
    expect(backupFiles(env)).toEqual([backup.name])

    // multipart(파일 올리기)도 같은 규칙
    const f = new FormData()
    f.append('file', new Blob([readFileSync(join(dirOf(env), backup.name))]), 'up.json')
    f.append('confirm', '복원')
    f.append('expected_checksum', pv.body.current_checksum)
    expect((await env.call('POST', '/api/admin/backups/restore', f)).body.error.code).toBe('RESTORE_STALE')

    const bad = await env.call('POST', '/api/admin/backups/restore', { name: backup.name, confirm: '복원', expected_checksum: 'not-a-checksum' })
    expect(bad.status).toBe(422)
    expect(bad.body.error.fields.expected_checksum).toContain('미리 보기')

    const fresh = await env.call('POST', '/api/admin/backups/preview', { name: backup.name })
    const ok = await env.call('POST', '/api/admin/backups/restore', { name: backup.name, confirm: '복원', expected_checksum: fresh.body.current_checksum })
    expect(ok.status).toBe(200)
  })

  it("확인 문구는 자모가 나뉘어 들어온 '복원'(NFD)도 받아들이고, 복원 결과에 보관 개수 정리로 지운 백업을 알려 준다", async () => {
    const env = createTestEnv({ backupKeep: 2 })
    insertInfluencer(env.ctx)
    const a = await makeBackup(env)
    env.clock.advance(1000)
    const b = await makeBackup(env)
    env.clock.advance(1000)
    const res = await env.call('POST', '/api/admin/backups/restore', { name: b.name, confirm: '복원'.normalize('NFD') })
    expect(res.status).toBe(200)
    expect(res.body.pruned).toEqual([a.name])
    const log = readTables(env.ctx.db).activity_log.at(-1)!
    expect(log.action).toBe('backup.restore')
    expect(log.message).toContain('보관 개수 정리로 오래된 백업 1개 삭제')
    expect(JSON.parse(String(log.meta)).pruned).toEqual([a.name])
  })
})

describe('053-F07 CLI (npm run backup / restore)', () => {
  const tsx = resolve('node_modules/.bin/tsx')
  const script = resolve('scripts/backup.ts')

  it('백업 만들기 · 목록 · --yes 없는 복원 거부 · 복원 · 리허설', { timeout: 90_000 }, () => {
    const data = mkdtempSync(join(tmpdir(), '053meta-cli-'))
    const run = (...args: string[]) => {
      const r = spawnSync(tsx, [script, ...args], {
        cwd: data,
        encoding: 'utf8',
        env: { ...process.env, DATA_DIR: data, DATABASE_PATH: join(data, 'app.db'), BACKUP_DIR: '', BACKUP_KEEP: '' },
      })
      return { code: r.status, out: `${r.stdout}${r.stderr}` }
    }

    const created = run('create', '--note', 'CLI 테스트')
    expect(created.code, created.out).toBe(0)
    const name = /백업을 만들었습니다: (\S+)/.exec(created.out)?.[1] ?? ''
    expect(name).toMatch(/^simfle-backup-\d{8}-\d{6}-cli\.json$/)
    expect(existsSync(join(data, 'backups', name))).toBe(true)

    const listed = run('list')
    expect(listed.code).toBe(0)
    expect(listed.out).toContain(name)
    expect(listed.out).toContain('[CLI]')

    const refused = run('restore', name)
    expect(refused.code).toBe(1)
    expect(refused.out).toContain('--yes')
    expect(readdirSync(join(data, 'backups')).some((n) => n.includes('pre-restore'))).toBe(false)

    const restored = run('restore', name, '--yes')
    expect(restored.code, restored.out).toBe(0)
    expect(restored.out).toMatch(/복원 전 자동 백업\s+simfle-backup-\d{8}-\d{6}-pre-restore\.json/)

    const drill = run('drill')
    expect(drill.code, drill.out).toBe(0)
    expect(drill.out).toContain('결과: 성공')
    expect(existsSync(join(data, 'backups', 'last-drill.json'))).toBe(true)

    const unknown = run('restore', 'no-such-backup.json', '--yes')
    expect(unknown.code).toBe(1)
    expect(unknown.out).toContain('찾을 수 없습니다')
    expect(unknown.out).toContain('npx tsx scripts/backup.ts list')
  })

  it('db:seed --force 는 샘플이 이미 있으면 분명히 거부하고, db:reset 은 손상된 DB 파일을 지우지 않고 옮겨 둔 뒤 새로 만든다', { timeout: 120_000 }, () => {
    const data = mkdtempSync(join(tmpdir(), '053meta-cli-db-'))
    const dbFile = join(data, 'app.db')
    // PORT 는 아무도 듣지 않는 포트로 — 다른 053meta 서버가 떠 있어도 '서버 실행 중' 판단에 걸리지 않게
    const env = { ...process.env, DATA_DIR: data, DATABASE_PATH: dbFile, BACKUP_DIR: '', BACKUP_KEEP: '', PORT: '9' }
    const spawn = (file: string, args: string[]) => {
      const r = spawnSync(tsx, [file, ...args], { cwd: data, encoding: 'utf8', env })
      return { code: r.status, out: `${r.stdout}${r.stderr}` }
    }
    const dbCli = (...args: string[]) => spawn(resolve('scripts/db.ts'), args)
    const backupCli = (...args: string[]) => spawn(script, args)
    const backupsNow = () => (existsSync(join(data, 'backups')) ? readdirSync(join(data, 'backups')) : [])

    const seeded = dbCli('seed')
    expect(seeded.code, seeded.out).toBe(0)
    const again = dbCli('seed', '--force')
    expect(again.code).toBe(1)
    expect(again.out).toContain('샘플 데이터가 이미 들어 있어')
    expect(again.out).toContain('npm run db:reset -- --yes')
    expect(again.out).not.toContain('UNIQUE')
    expect(backupsNow()).toEqual([]) // 쓸데없는 자동 백업도 만들지 않음

    // 손상된 DB: 백업 CLI 는 할 일을 알려 주고, 초기화는 파일을 옮겨 둔 뒤 새로 만든다
    for (const suffix of ['-wal', '-shm']) rmSync(`${dbFile}${suffix}`, { force: true })
    writeFileSync(dbFile, Buffer.alloc(8192, 0x5a))
    const broken = backupCli('list')
    expect(broken.code).toBe(1)
    expect(broken.out).toContain('DB 파일을 열 수 없습니다')
    expect(broken.out).toContain('npm run db:reset -- --yes --no-seed')
    const reset = dbCli('reset', '--yes', '--no-seed')
    expect(reset.code, reset.out).toBe(0)
    expect(reset.out).toContain('옮겨 두었습니다')
    const aside = readdirSync(data).filter((n) => n.startsWith('app.db.broken-'))
    expect(aside).toHaveLength(1)
    expect(readFileSync(join(data, aside[0]))).toEqual(Buffer.alloc(8192, 0x5a))
    const listed = backupCli('list')
    expect(listed.code, listed.out).toBe(0)

    // 서버가 멈춘 채 남은 '발송중' 표시: 서버가 응답하지 않으면 중단된 작업으로 보고 복원한다
    const created = backupCli('create')
    expect(created.code, created.out).toBe(0)
    const name = /백업을 만들었습니다: (\S+)/.exec(created.out)?.[1] ?? ''
    const db = openDatabase(dbFile)
    const now = new Date().toISOString()
    db.run(
      `INSERT INTO email_drafts (to_email, from_email, subject, body, status, approved_by, approved_at, approved_hash, created_at, updated_at)
       VALUES ('qa@example.com', 'no-reply@example.com', '중단된 발송', '본문', 'sending', '운영자', ?, 'x', ?, ?)`,
      [now, now, now],
    )
    db.close()
    const restored = backupCli('restore', name, '--yes')
    expect(restored.code, restored.out).toBe(0)
    expect(restored.out).toContain('중단된 작업으로 보고 복원합니다')
  })
})
