/**
 * 사용자·외부 데이터에서 온 주소를 링크로 만들 때 쓰는 검사.
 * 서버가 접수 때 http(s) 만 받지만, 복원·직접 수정된 데이터의 javascript: 같은 주소가 눌리지 않게 화면에서도 한 번 더 막습니다.
 */
export function safeHttpUrl(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null
  } catch {
    return null
  }
}

/** 입력 칸 검사 — 서버 httpUrl(shared/schemas.ts)과 같은 규칙: http(s) 이고 호스트에 점이 있는 주소 */
export function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim())
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.')
  } catch {
    return false
  }
}

export const HTTP_URL_MESSAGE = 'http:// 또는 https:// 로 시작하는 주소로 입력해 주세요.'

/** 로그인 뒤 돌아갈 주소 — 콘솔 안 주소(/admin…)만 허용합니다(다른 사이트로 보내는 열린 리다이렉트 방지). */
export function safeAdminPath(path: unknown, fallback = '/admin'): string {
  if (typeof path !== 'string') return fallback
  if (!path.startsWith('/admin') || path.startsWith('//') || path.includes('\\')) return fallback
  if (path.startsWith('/admin/login')) return fallback
  return path
}
