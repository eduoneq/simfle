import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig, loadEnv, normalizePath } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const root = fileURLToPath(new URL('.', import.meta.url))

function absDir(dir: string): string {
  return normalizePath(isAbsolute(dir) ? dir : resolve(root, dir))
}

/**
 * 데이터 폴더(data/, DATA_DIR) 안의 백업·데모 발송함 폴더를 막는 패턴(절대 경로 glob).
 * 데이터 폴더 전체를 막지 않는 것은, e2e 처럼 Vite 의존성 캐시(VITE_CACHE_DIR)를 data/ 아래에 두는 경우가 있어서입니다.
 * (DB 파일은 아래의 *.db 패턴이 어디에 있든 막습니다)
 */
function denyDataDir(dir: string | undefined): string[] {
  if (!dir) return []
  const d = absDir(dir)
  return ['backups', 'outbox'].flatMap((sub) => [`${d}/${sub}`, `${d}/${sub}/**`, `${d}/**/${sub}`, `${d}/**/${sub}/**`])
}

function denyDir(dir: string | undefined): string[] {
  if (!dir) return []
  const d = absDir(dir)
  return [d, `${d}/**`]
}

export default defineConfig(({ mode }) => {
  // .env 도 읽습니다(이미 설정된 환경 변수가 우선) — API 서버(server/index.ts)와 같은 PORT 를 프록시 대상으로 씁니다.
  const env = loadEnv(mode, root, '')
  const apiPort = env.API_PORT || env.PORT || '8787'
  const apiTarget = `http://127.0.0.1:${apiPort}`

  return {
    plugins: [react(), tailwindcss()],
    // 여러 개발 서버를 동시에 띄울 때 의존성 캐시가 겹치지 않도록 경로를 바꿀 수 있습니다.
    cacheDir: env.VITE_CACHE_DIR || 'node_modules/.vite',
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      port: 5173,
      fs: {
        // 개발 서버가 DB·백업(개인정보)·데모 발송함·비밀값 파일을 내주지 않게 막습니다.
        // (배열은 기본값을 덮어쓰므로 Vite 기본 목록도 함께 적습니다)
        deny: [
          '.env',
          '.env.*',
          '.env*',
          '*.{crt,pem,key,p12,pfx,cer,der}',
          '.npmrc',
          '.yarnrc.yml',
          '**/.git/**',
          '**/*.db',
          '**/*.db-*',
          '**/*.db.*',
          '**/*.sqlite*',
          '**/*.eml',
          '**/053meta-backup-*.json',
          '**/simfle-backup-*.json',
          '**/last-drill.json',
          ...denyDataDir('data'),
          ...denyDataDir(env.DATA_DIR),
          ...denyDir(env.BACKUP_DIR),
        ],
      },
      proxy: {
        '/api': { target: apiTarget, changeOrigin: false },
      },
    },
    preview: {
      port: 4173,
      proxy: {
        '/api': { target: apiTarget, changeOrigin: false },
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: false,
      chunkSizeWarningLimit: 900,
    },
  }
})
