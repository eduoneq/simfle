/**
 * 서버·Vercel 함수가 같이 쓰는 기동 순서.
 * 설정 오류는 프로세스를 죽이지 않고 SetupError 로 돌려, 서버리스에서는 JSON 으로 보여 줍니다.
 */
import { resolve } from 'node:path'
import type { AppContext } from './context.js'
import { loadConfig, startupCheck, type Config } from './config.js'
import { createContext } from './app.js'
import { databaseOpenHelp } from './db.js'
import { pruneRevokedSessions } from './auth.js'
import { recoverInterruptedJobs } from './services/automation.js'
import { recoverInterruptedSends } from './services/emails.js'
import { seedOnStartup } from './seed.js'
import { syncMailSettings } from './services/site-settings.js'

export class SetupError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SetupError'
  }
}

function redact(text: string): string {
  return text.replace(/postgres(?:ql)?:\/\/\S+/gi, 'postgres://***')
}

export function connectFailureMessage(config: Config, err: unknown): string {
  if (!config.databaseUrl) {
    return databaseOpenHelp(config.databasePath === ':memory:' ? ':memory:' : resolve(config.databasePath), err)
  }
  const raw = err instanceof Error ? err.message : String(err)
  return [
    '[053meta] PostgreSQL 에 연결하지 못해 시작하지 못했습니다.',
    '  설정 필요: DATABASE_URL (Neon·Supabase·Vercel Postgres 접속 문자열). 비밀번호가 들어 있으므로 이 로그에는 남기지 않습니다.',
    `  원인: ${redact(raw).split('\n')[0].slice(0, 300)}`,
  ].join('\n')
}

/** 설정 점검 → DB → 중단 작업 정리 → 샘플 데이터 정책. 실패하면 SetupError */
export async function prepareContext(config: Config = loadConfig()): Promise<AppContext> {
  const check = startupCheck(config)
  for (const w of check.warnings) console.warn(`[053meta] 주의: ${w}`)
  if (check.error) throw new SetupError(check.error)
  let ctx: AppContext
  try {
    ctx = createContext({ config })
  } catch (err) {
    throw new SetupError(connectFailureMessage(config, err))
  }
  try {
    const recoveredJobs = recoverInterruptedJobs(ctx)
    const recoveredSends = recoverInterruptedSends(ctx)
    if (recoveredJobs || recoveredSends) {
      console.log(`[053meta] 중단된 작업 복구: 자동화 ${recoveredJobs}건, 메일 ${recoveredSends}건`)
    }
    pruneRevokedSessions(ctx)
    // 설정 화면에서 저장한 메일 설정이 있으면 시작할 때 바로 적용합니다(시작 로그·첫 요청부터 같은 값).
    syncMailSettings(ctx, { force: true })
    const seed = await seedOnStartup(ctx)
    if (seed.seeded) console.log('[053meta] 새 DB 에 샘플 데이터를 넣었습니다 (가상의 이름 · 화면에 "데모" 표시 · seed_state=seeded)')
    else if (seed.reason === 'disabled_by_config') console.log('[053meta] SEED_SAMPLE_DATA=false — 샘플 데이터를 넣지 않았습니다 (seed_state=disabled)')
    return ctx
  } catch (err) {
    try {
      ctx.db.close()
    } catch {
      /* 이미 닫힘 */
    }
    throw new SetupError(connectFailureMessage(config, err))
  }
}
