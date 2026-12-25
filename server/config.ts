import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import type { MailMode } from '../shared/domain.js'

export interface SmtpConfig {
  host: string
  port: number
  secure: boolean
  user?: string
  pass?: string
}

export interface Config {
  port: number
  /**
   * 서버가 연결을 받을 주소(HOST). 지정하지 않으면 운영자 비밀번호가 있을 때만 모든 주소(0.0.0.0)에서 받고,
   * 비밀번호가 없으면(데모 모드 — 인증 없음) 이 컴퓨터(127.0.0.1)에서만 받습니다.
   */
  host: string
  /** NODE_ENV (없으면 'development') */
  nodeEnv: string
  /** 운영 모드(NODE_ENV=production)에서도 비밀번호 없이(데모 모드) 시작하도록 허용 — ALLOW_DEMO_AUTH=true. 권장하지 않습니다. */
  allowDemoAuth: boolean
  /**
   * 리버스 프록시(Nginx 등) 뒤에서 실행할 때만 true(TRUST_PROXY=true). 이때만 X-Forwarded-For(맨 끝 값)·X-Real-IP·X-Forwarded-Host 를 믿습니다.
   * 기본은 false — 누구나 꾸며 보낼 수 있는 머리글로 요청 제한을 피하지 못하게 소켓 주소를 씁니다.
   */
  trustProxy: boolean
  /**
   * 화면을 iframe 으로 넣을 수 있는 출처(CSP frame-ancestors). 기본 ["'none'"] — 어디에도 넣을 수 없음(클릭재킹 방지).
   * FRAME_ANCESTORS="https://portal.example.com" 처럼 지정하면 그 출처만 허용합니다. ('*' 는 모든 출처 — 미리보기 전용)
   */
  frameAncestors: string[]
  databasePath: string
  /**
   * Postgres 접속 문자열(DATABASE_URL). 있으면 SQLite 파일 대신 이 데이터베이스를 씁니다.
   * 비밀번호가 들어 있으므로 로그·API 응답에 넣지 않습니다.
   */
  databaseUrl: string | null
  /** SESSION_SECRET 환경 변수를 직접 줬는지. 없으면 시작할 때마다 임시 키를 만듭니다. */
  sessionSecretProvided: boolean
  /** Vercel 서버리스에서 실행 중(VERCEL=1). 디스크가 유지되지 않습니다. */
  vercel: boolean
  dataDir: string
  backupDir: string
  outboxDir: string
  /** 설정되어 있으면 운영자 콘솔 로그인이 필요합니다. 없으면 데모 모드(인증 없음). */
  adminPassword: string | null
  sessionSecret: string
  publicBaseUrl: string
  /** PUBLIC_BASE_URL 을 직접 줬는지. 없으면 Vercel 배포 주소(VERCEL_URL)나 localhost 를 씁니다(설정 점검이 알려 줌). */
  publicBaseUrlSet?: boolean
  /**
   * 빈 DB 를 처음 만들 때 샘플 데이터(가상 광고주·인플루언서·데모 계정)를 넣을지(SEED_SAMPLE_DATA).
   * 명시하지 않으면 개발(로컬)에서만 켜고, Vercel·production 에서는 끕니다 — 실사용 DB 에 샘플이 섞이지 않게.
   */
  seedSampleData: boolean
  /**
   * 로그인 화면에 데모 광고주·인플루언서 계정(비밀번호 포함)을 안내할지(DEMO_LOGIN_HINT).
   * 명시하지 않으면 개발(로컬)에서만 켜고, Vercel·production 에서는 끕니다 — 공개 시연 배포에서만 true 로 켭니다.
   */
  demoLoginHint: boolean
  backupKeep: number
  mail: {
    /** 실제로 쓰는 발송 방식 */
    mode: MailMode
    /**
     * 설정(MAIL_MODE)이 요청한 발송 방식. mode 와 다르면 그 이유(SMTP_HOST 없음·운영자 인증 꺼짐)를 연동 상태 화면에서 알려 줍니다.
     * (테스트처럼 설정을 직접 만든 경우 없을 수 있습니다 → mode 와 같다고 봅니다)
     */
    requestedMode?: MailMode
    from: string
    fromName: string
    smtp: SmtpConfig | null
  }
  automation: {
    mode: 'demo'
  }
  /** 스마트택배(스윗트래커) 조회 키. 없으면 배송 상태는 수동입니다. */
  sweettrackerApiKey: string | null
  /** Vercel Cron 의 Authorization: Bearer. 없으면 크론 경로는 열리지 않습니다. */
  cronSecret: string | null
  instagram: SocialApp
  threads: SocialApp
  youtubeApiKey: string | null
  naver: { clientId: string | null; clientSecret: string | null }
  /** 무료 분석 요청의 IP 해시 소금. 없으면 분석을 열지 않습니다(원문 IP 를 저장하지 않기 위해). */
  analyzeIpSalt: string | null
}

export interface SocialApp {
  appId: string | null
  appSecret: string | null
  redirectUri: string | null
}

function bool(v: string | undefined, fallback: boolean): boolean {
  if (v === undefined || v === '') return fallback
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const vercel = bool(env.VERCEL, false)
  // 배포된 서버(Vercel 또는 NODE_ENV=production): 샘플 데이터·데모 계정 안내의 기본값을 끕니다.
  const deployed = vercel || (env.NODE_ENV?.trim() || '').toLowerCase() === 'production'
  const dataDir = env.DATA_DIR || (vercel ? '/tmp/053meta' : 'data')
  const adminPassword = env.ADMIN_PASSWORD ? env.ADMIN_PASSWORD : null
  const databaseUrl = env.DATABASE_URL?.trim() || null
  const smtpHost = env.SMTP_HOST?.trim()
  const requestedMode: MailMode = (env.MAIL_MODE || 'demo').trim().toLowerCase() === 'smtp' ? 'smtp' : 'demo'
  const smtp: SmtpConfig | null = smtpHost
    ? {
        host: smtpHost,
        port: Number(env.SMTP_PORT || 587),
        secure: bool(env.SMTP_SECURE, false),
        user: env.SMTP_USER || undefined,
        pass: env.SMTP_PASS || undefined,
      }
    : null
  return {
    port: Number(env.PORT || 8787),
    // 비밀번호가 없는(인증 없는) 콘솔은 같은 네트워크의 다른 기기에 열지 않습니다. 열려면 HOST 를 직접 지정합니다.
    host: env.HOST?.trim() || (adminPassword ? '0.0.0.0' : '127.0.0.1'),
    nodeEnv: env.NODE_ENV?.trim() || 'development',
    allowDemoAuth: bool(env.ALLOW_DEMO_AUTH, false),
    // Vercel 은 프록시 뒤에서 동작합니다. TRUST_PROXY 를 명시하면 그 값을 따릅니다.
    trustProxy: env.TRUST_PROXY === undefined || env.TRUST_PROXY === '' ? vercel : bool(env.TRUST_PROXY, false),
    frameAncestors: parseFrameAncestors(env.FRAME_ANCESTORS),
    databaseUrl,
    sessionSecretProvided: Boolean(env.SESSION_SECRET?.trim()),
    vercel,
    // 접속 문자열(비밀번호 포함)은 경로 자리에 넣지 않습니다.
    databasePath: databaseUrl ? 'postgres' : env.DATABASE_PATH || join(dataDir, '053meta.db'),
    dataDir,
    backupDir: env.BACKUP_DIR || join(dataDir, 'backups'),
    outboxDir: join(dataDir, 'outbox'),
    adminPassword,
    sessionSecret: env.SESSION_SECRET || randomBytes(32).toString('hex'),
    publicBaseUrl: (env.PUBLIC_BASE_URL || (env.VERCEL_URL ? `https://${env.VERCEL_URL}` : 'http://localhost:5173')).replace(/\/$/, ''),
    publicBaseUrlSet: Boolean(env.PUBLIC_BASE_URL?.trim()),
    seedSampleData: bool(env.SEED_SAMPLE_DATA, !deployed),
    demoLoginHint: bool(env.DEMO_LOGIN_HINT, !deployed),
    backupKeep: Number(env.BACKUP_KEEP || 30),
    mail: {
      // 실제 발송(SMTP)은 SMTP_HOST 가 있고, 운영자 비밀번호(로그인)가 설정되어 있을 때만 켭니다.
      // 인증 없는 데모 콘솔에서는 누구나 승인·발송을 누를 수 있으므로 MAIL_MODE=smtp 여도 데모 발송으로 남깁니다.
      mode: requestedMode === 'smtp' && smtp && adminPassword ? 'smtp' : 'demo',
      requestedMode,
      from: env.MAIL_FROM || 'no-reply@example.com',
      fromName: env.MAIL_FROM_NAME || 'simfle',
      smtp,
    },
    automation: { mode: 'demo' },
    sweettrackerApiKey: env.SWEETTRACKER_API_KEY?.trim() || null,
    cronSecret: env.CRON_SECRET?.trim() || null,
    instagram: socialApp(env, 'INSTAGRAM'),
    threads: socialApp(env, 'THREADS'),
    youtubeApiKey: env.YOUTUBE_API_KEY?.trim() || null,
    analyzeIpSalt: env.ANALYZE_IP_SALT?.trim() || null,
    naver: {
      clientId: env.NAVER_CLIENT_ID?.trim() || null,
      clientSecret: env.NAVER_CLIENT_SECRET?.trim() || null,
    },
  }
}

function socialApp(env: NodeJS.ProcessEnv, prefix: 'INSTAGRAM' | 'THREADS'): SocialApp {
  return {
    appId: env[`${prefix}_APP_ID`]?.trim() || null,
    appSecret: env[`${prefix}_APP_SECRET`]?.trim() || null,
    redirectUri: env[`${prefix}_REDIRECT_URI`]?.trim() || null,
  }
}

export function socialReady(app: SocialApp): boolean {
  return !!(app.appId && app.appSecret && app.redirectUri)
}

/** FRAME_ANCESTORS 해석 — 쉼표·공백으로 나눈 출처 목록. 형식이 맞지 않는 값은 버리고, 비면 'none' */
export function parseFrameAncestors(raw: string | undefined): string[] {
  const tokens = (raw ?? '')
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => (t === 'self' || t === 'none' ? `'${t}'` : t))
    .filter((t) => t === "'self'" || t === "'none'" || t === '*' || /^https?:\/\/(\*\.)?[a-z0-9.-]+(:\d{1,5})?$/i.test(t))
  if (!tokens.length || tokens.includes("'none'")) return ["'none'"]
  return [...new Set(tokens)]
}

/** 모든 네트워크 주소에서 연결을 받는 바인드 주소인지 */
export function isWildcardHost(host: string): boolean {
  return host === '0.0.0.0' || host === '::' || host === '[::]' || host === ''
}

/** 이 컴퓨터에서만 연결을 받는 바인드 주소인지 */
export function isLoopbackHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase()
  return h === 'localhost' || h === '::1' || /^127\./.test(h)
}

/** 같은 컴퓨터에서 이 서버에 접속할 때 쓸 주소 (CLI 의 "서버 실행 중?" 확인, 시작 로그) */
export function localConnectHost(host: string): string {
  if (isWildcardHost(host)) return '127.0.0.1'
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
}

export interface StartupCheck {
  /** 있으면 서버를 시작하지 않습니다(종료 코드 1). */
  error: string | null
  warnings: string[]
}

/**
 * 시작 전 설정 점검. 운영 모드(NODE_ENV=production)에서 운영자 비밀번호가 없으면 시작하지 않습니다
 * (인증 없이 개인정보·백업 내려받기·복원·메일 발송이 열리는 것을 막음). ALLOW_DEMO_AUTH=true 로만 일부러 열 수 있습니다.
 */
export function startupCheck(config: Config): StartupCheck {
  const warnings: string[] = []
  const production = config.nodeEnv.toLowerCase() === 'production'
  if (!config.adminPassword) {
    if (production && !config.allowDemoAuth) {
      return {
        error:
          '운영 모드에서는 ADMIN_PASSWORD 가 필요합니다. 운영자 비밀번호 없이 시작하면 누구나 인증 없이 개인정보·백업 내려받기·복원·메일 발송을 할 수 있습니다. ' +
          '.env 나 환경 변수에 ADMIN_PASSWORD(와 고정된 SESSION_SECRET)를 설정한 뒤 다시 시작해 주세요. ' +
          '(시연용으로 일부러 인증 없이 열려면 ALLOW_DEMO_AUTH=true — 권장하지 않습니다)' +
          (config.vercel ? ' Vercel 이라면 DATABASE_URL(Postgres)과 SESSION_SECRET 도 함께 필요합니다.' : ''),
        warnings,
      }
    }
    if (production) warnings.push('ALLOW_DEMO_AUTH=true — 운영 모드인데 운영자 비밀번호 없이(데모 모드) 시작합니다. 실제 데이터를 넣기 전에 ADMIN_PASSWORD 를 설정해 주세요.')
    if (!isLoopbackHost(config.host)) {
      warnings.push(
        `운영자 비밀번호(ADMIN_PASSWORD)가 없는데 HOST=${config.host} 로 시작합니다. 같은 네트워크의 누구나 인증 없이 운영자 콘솔을 열 수 있습니다.`,
      )
    }
    if (config.mail.requestedMode === 'smtp' && config.mail.smtp) {
      warnings.push('MAIL_MODE=smtp 이지만 운영자 비밀번호(ADMIN_PASSWORD)가 없어(인증이 꺼져 있어) 데모 발송으로 동작합니다. 실제로 보내려면 ADMIN_PASSWORD 를 설정해 주세요.')
    }
  }
  if (config.mail.requestedMode === 'smtp' && !config.mail.smtp) {
    warnings.push('MAIL_MODE=smtp 이지만 SMTP_HOST 가 없어 데모 발송으로 동작합니다.')
  }
  if (config.vercel && !config.databaseUrl) {
    return {
      error:
        '설정 필요: Vercel 에서는 파일 데이터베이스를 쓸 수 없습니다(디스크가 유지되지 않음). ' +
        'Neon·Supabase·Vercel Postgres 접속 문자열을 DATABASE_URL 에 넣은 뒤 다시 배포해 주세요. 비밀번호가 들어 있는 문자열은 로그에 남기지 마세요.',
      warnings,
    }
  }
  if (config.vercel && !config.sessionSecretProvided) {
    return {
      error:
        '설정 필요: Vercel 에서는 SESSION_SECRET 이 필요합니다. 비우면 인스턴스가 바뀔 때마다 로그인이 풀립니다. ' +
        'node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))" 로 만든 값을 환경 변수에 넣어 주세요.',
      warnings,
    }
  }
  return { error: null, warnings }
}

/** 테스트용 설정 — 임시 폴더를 쓰고 데모 모드로 동작합니다. */
export function testConfig(overrides: Partial<Config> = {}): Config {
  const base = loadConfig({ DATA_DIR: join('data', 'test-tmp'), SEED_SAMPLE_DATA: 'false' } as NodeJS.ProcessEnv)
  return { ...base, sessionSecret: 'test-secret', ...overrides }
}
