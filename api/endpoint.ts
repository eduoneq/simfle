/** Vercel 이 실제로 호출하는 한 구간 함수. 중첩 `/api/*` 는 vercel.json 이 여기로 보냅니다. */
export { config, default, missingSetupMessage } from './[...path].js'
