/** 비밀번호는 scrypt 로만 저장합니다. 원문은 로그·응답에 넣지 않습니다. */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('base64url')
  const hash = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 }).toString('base64url')
  return `scrypt$${salt}$${hash}`
}

export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (!stored) return false
  const [algo, salt, hash] = stored.split('$')
  if (algo !== 'scrypt' || !salt || !hash) return false
  const got = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 })
  const expect = Buffer.from(hash, 'base64url')
  return got.length === expect.length && timingSafeEqual(got, expect)
}

export function newToken(): string {
  return randomBytes(18).toString('base64url')
}
