/**
 * 소셜 액세스 토큰·SMTP 비밀번호를 저장하기 전에 암호화합니다.
 * AES-256-GCM. 키는 SESSION_SECRET 에서만 만들고, 쓰임(purpose)마다 다른 키를 씁니다. 원문은 DB·로그에 남기지 않습니다.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/** 쓰임별 키 이름 — 소셜 토큰 키로 SMTP 비밀번호를 풀 수 없게 나눕니다. */
export type SecretPurpose = 'social-token' | 'smtp-pass'

function key(secret: string, purpose: SecretPurpose): Buffer {
  return createHash('sha256').update(`053meta-${purpose}:${secret}`).digest()
}

export function encryptSecret(plain: string, secret: string, purpose: SecretPurpose = 'social-token'): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(secret, purpose), iv)
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1.${Buffer.concat([iv, tag, enc]).toString('base64url')}`
}

export function decryptSecret(stored: string, secret: string, purpose: SecretPurpose = 'social-token'): string {
  if (!stored.startsWith('v1.')) throw new Error('token format')
  const buf = Buffer.from(stored.slice(3), 'base64url')
  const iv = buf.subarray(0, 12)
  const tag = buf.subarray(12, 28)
  const enc = buf.subarray(28)
  const decipher = createDecipheriv('aes-256-gcm', key(secret, purpose), iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8')
}

export function signState(secret: string, payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const mac = createHash('sha256').update(`${secret}.${body}`).digest('base64url')
  return `${body}.${mac}`
}

export function readState<T>(secret: string, state: string): T | null {
  const dot = state.lastIndexOf('.')
  if (dot <= 0) return null
  const body = state.slice(0, dot)
  const mac = state.slice(dot + 1)
  const expect = createHash('sha256').update(`${secret}.${body}`).digest('base64url')
  const a = Buffer.from(mac)
  const b = Buffer.from(expect)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T
  } catch {
    return null
  }
}
