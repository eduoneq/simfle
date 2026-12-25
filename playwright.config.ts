/**
 * e2e(브라우저) 테스트 — 실제 API 서버를 임시 DB(샘플 데이터 포함)로 띄워 사용자 흐름을 검증합니다.
 *
 *   npm run test:e2e                      # 개발 모드: API + Vite 개발 서버 (빌드 불필요)
 *   npm run build && E2E_DIST=1 npm run test:e2e   # 운영 모드: 빌드된 화면을 API 서버가 제공
 *
 * 여러 개를 동시에 돌릴 때는 E2E_PORT / E2E_WEB_PORT / E2E_DATA_DIR 를 서로 다르게 주세요.
 * 각 spec 은 다른 spec 이 먼저 실행됐어도 통과하도록(전역 건수에 기대지 않고 자기 데이터를 만들어) 작성합니다.
 */
import { defineConfig, devices } from '@playwright/test'

const API_PORT = Number(process.env.E2E_PORT ?? 8790)
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 5199)
const DATA = process.env.E2E_DATA_DIR ?? 'data/e2e'
const USE_DIST = process.env.E2E_DIST === '1'

const resetData = `node -e "require('fs').rmSync('${DATA}',{recursive:true,force:true})"`
const apiEnv = {
  PORT: String(API_PORT),
  DATA_DIR: DATA,
  DATABASE_PATH: `${DATA}/app.db`,
  SEED_SAMPLE_DATA: 'true',
  MAIL_MODE: 'demo',
  ADMIN_PASSWORD: '',
  // spec 들은 공개 요청 API 를 부를 때 X-Forwarded-For 를 바꿔 보내 '서로 다른 광고주'를 흉내 냅니다(요청 제한 10분 20건).
  // 서버는 기본으로 이 머리글을 믿지 않으므로(위조로 제한 회피 방지), 테스트 서버만 리버스 프록시 뒤 배포처럼 TRUST_PROXY 를 켭니다.
  TRUST_PROXY: 'true',
}

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: /.*\.spec\.ts/,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  outputDir: `${DATA}-artifacts`,
  use: {
    baseURL: USE_DIST ? `http://127.0.0.1:${API_PORT}` : `http://127.0.0.1:${WEB_PORT}`,
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    trace: 'off',
    screenshot: 'only-on-failure',
    // 한글 파일 이름(CMP-0001_참여현황_….csv 등)은 브라우저가 UTF-8 로캘이어야 그대로 저장됩니다.
    // (POSIX 로캘이면 Chromium 이 내려받은 파일 이름을 'download' 로 바꿉니다) — 모든 spec 에 같이 적용합니다.
    launchOptions: { env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } },
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } }, testIgnore: /\.mobile\.spec\.ts/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /\.mobile\.spec\.ts/ },
  ],
  webServer: USE_DIST
    ? [
        {
          command: `${resetData} && npx tsx server/index.ts`,
          url: `http://127.0.0.1:${API_PORT}/api/meta`,
          reuseExistingServer: false,
          timeout: 90_000,
          env: apiEnv,
        },
      ]
    : [
        {
          command: `${resetData} && npx tsx server/index.ts`,
          url: `http://127.0.0.1:${API_PORT}/api/meta`,
          reuseExistingServer: false,
          timeout: 90_000,
          env: apiEnv,
        },
        {
          command: `npx vite --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
          url: `http://127.0.0.1:${WEB_PORT}/`,
          reuseExistingServer: false,
          timeout: 90_000,
          env: { API_PORT: String(API_PORT), VITE_CACHE_DIR: `${DATA}-vite-cache` },
        },
      ],
})
