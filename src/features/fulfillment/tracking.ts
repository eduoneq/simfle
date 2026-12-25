/**
 * 송장번호 형식 — 서버(server/routes/fulfillment.ts shipSchema)와 같은 규칙: 영문·숫자·하이픈 8~40자.
 * 운영자 발송 보드와 광고주 캠페인 화면이 제출 전에 같은 문장으로 먼저 알려 줍니다.
 */
export const TRACKING_RE = /^[A-Za-z0-9-]{8,40}$/
export const TRACKING_MESSAGE = '송장번호는 영문·숫자 8자 이상으로 넣어 주세요.'

export function trackingProblem(raw: string): string | null {
  return TRACKING_RE.test(raw.trim()) ? null : TRACKING_MESSAGE
}
