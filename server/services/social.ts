/**
 * Instagram Login · Threads OAuth.
 * 1차 스코프는 instagram_business_basic / threads_basic 만 씁니다.
 * 짧은 토큰은 60일 토큰으로 바꾼 뒤 암호화해서 저장합니다.
 */
import type { SocialApp } from '../config.js'
import { socialReady } from '../config.js'
import type { FetchLike } from './post-check.js'
import { encryptSecret, readState, signState } from './secret-box.js'

export interface OAuthState {
  provider: 'instagram' | 'threads'
  influencerId: number
  shipmentId: number
  exp: number
}

export function instagramAuthorizeUrl(app: SocialApp, state: string): string {
  const q = new URLSearchParams({
    client_id: app.appId ?? '',
    redirect_uri: app.redirectUri ?? '',
    response_type: 'code',
    scope: 'instagram_business_basic',
    state,
  })
  return `https://www.instagram.com/oauth/authorize?${q}`
}

export function threadsAuthorizeUrl(app: SocialApp, state: string): string {
  const q = new URLSearchParams({
    client_id: app.appId ?? '',
    redirect_uri: app.redirectUri ?? '',
    response_type: 'code',
    scope: 'threads_basic',
    state,
  })
  return `https://www.threads.net/oauth/authorize?${q}`
}

export function makeOAuthState(secret: string, payload: Omit<OAuthState, 'exp'>, now: Date): string {
  return signState(secret, { ...payload, exp: now.getTime() + 15 * 60 * 1000 })
}

export function openOAuthState(secret: string, state: string, now: Date): OAuthState | null {
  const parsed = readState<OAuthState>(secret, state)
  if (!parsed || (parsed.provider !== 'instagram' && parsed.provider !== 'threads')) return null
  if (!Number.isInteger(parsed.influencerId) || !Number.isInteger(parsed.shipmentId) || parsed.exp < now.getTime()) return null
  return parsed
}

async function postForm(url: string, body: Record<string, string>, fetchImpl: FetchLike): Promise<Record<string, unknown> | null> {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
    redirect: 'manual',
  })
  if (!res.ok) return null
  return (await res.json()) as Record<string, unknown>
}

/** 짧은 토큰 → 약 60일 토큰. 실패하면 null. */
export async function instagramLongToken(app: SocialApp, code: string, fetchImpl: FetchLike): Promise<{ token: string; userId: string; expiresAt: string } | null> {
  if (!socialReady(app)) return null
  const short = await postForm('https://api.instagram.com/oauth/access_token', {
    client_id: app.appId!,
    client_secret: app.appSecret!,
    grant_type: 'authorization_code',
    redirect_uri: app.redirectUri!,
    code,
  }, fetchImpl)
  const shortToken = typeof short?.access_token === 'string' ? short.access_token : null
  const userId = short?.user_id != null ? String(short.user_id) : null
  if (!shortToken || !userId) return null
  const exchanged = await fetchImpl(
    `https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${encodeURIComponent(app.appSecret!)}&access_token=${encodeURIComponent(shortToken)}`,
    { redirect: 'manual' },
  )
  if (!exchanged.ok) return null
  const data = (await exchanged.json()) as { access_token?: string; expires_in?: number }
  if (!data.access_token) return null
  const seconds = typeof data.expires_in === 'number' ? data.expires_in : 60 * 24 * 60 * 60
  return { token: data.access_token, userId, expiresAt: new Date(Date.now() + seconds * 1000).toISOString() }
}

export async function refreshInstagramToken(token: string, fetchImpl: FetchLike): Promise<{ token: string; expiresAt: string } | null> {
  const res = await fetchImpl(
    `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`,
    { redirect: 'manual' },
  )
  if (!res.ok) return null
  const data = (await res.json()) as { access_token?: string; expires_in?: number }
  if (!data.access_token) return null
  const seconds = typeof data.expires_in === 'number' ? data.expires_in : 60 * 24 * 60 * 60
  return { token: data.access_token, expiresAt: new Date(Date.now() + seconds * 1000).toISOString() }
}

export async function threadsLongToken(app: SocialApp, code: string, fetchImpl: FetchLike): Promise<{ token: string; userId: string; expiresAt: string } | null> {
  if (!socialReady(app)) return null
  const short = await postForm('https://graph.threads.net/oauth/access_token', {
    client_id: app.appId!,
    client_secret: app.appSecret!,
    grant_type: 'authorization_code',
    redirect_uri: app.redirectUri!,
    code,
  }, fetchImpl)
  const shortToken = typeof short?.access_token === 'string' ? short.access_token : null
  const userId = short?.user_id != null ? String(short.user_id) : null
  if (!shortToken || !userId) return null
  const exchanged = await fetchImpl(
    `https://graph.threads.net/access_token?grant_type=th_exchange_token&client_secret=${encodeURIComponent(app.appSecret!)}&access_token=${encodeURIComponent(shortToken)}`,
    { redirect: 'manual' },
  )
  if (!exchanged.ok) return null
  const data = (await exchanged.json()) as { access_token?: string; expires_in?: number }
  if (!data.access_token) return null
  const seconds = typeof data.expires_in === 'number' ? data.expires_in : 60 * 24 * 60 * 60
  return { token: data.access_token, userId, expiresAt: new Date(Date.now() + seconds * 1000).toISOString() }
}

export function sealToken(token: string, secret: string): string {
  return encryptSecret(token, secret)
}
