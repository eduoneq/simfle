/**
 * 게시물 URL 확인.
 * 인스타그램 로그인 우회·쿠키·비공개 스크레이퍼는 쓰지 않습니다.
 * 계정 연동이 있으면 Graph API 캡션으로만 해시태그를 보고, 없으면 oEmbed 의 html 미리보기만 받습니다.
 * oEmbed JSON 은 분석용으로 저장하지 않고, 캡션을 파싱하지 않습니다.
 */
import { campaignHashtags, hasAdDisclosure, missingHashtags } from '../../shared/fulfillment.js'

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

const IG_MEDIA_FIELDS = 'id,caption,permalink,timestamp,like_count,comments_count,media_type,media_url,username,shortcode'

export function instagramShortcode(raw: string): string | null {
  try {
    const url = new URL(raw)
    const host = url.hostname.replace(/^www\./, '')
    if (host !== 'instagram.com' && host !== 'instagr.am') return null
    const m = url.pathname.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/)
    return m?.[1] ?? null
  } catch {
    return null
  }
}

export function threadsShortcode(raw: string): string | null {
  try {
    const url = new URL(raw)
    const host = url.hostname.replace(/^www\./, '')
    // threads.com 은 threads.net 의 새 주소입니다(같은 게시물).
    if (host !== 'threads.net' && !host.endsWith('.threads.net') && host !== 'threads.com' && !host.endsWith('.threads.com')) return null
    const m = url.pathname.match(/\/(?:post|t)\/([A-Za-z0-9_-]+)/)
    return m?.[1] ?? null
  } catch {
    return null
  }
}

export function youtubeVideoId(raw: string): string | null {
  try {
    const url = new URL(raw)
    const host = url.hostname.replace(/^www\./, '')
    if (host === 'youtu.be') return url.pathname.split('/').filter(Boolean)[0] ?? null
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      if (url.searchParams.get('v')) return url.searchParams.get('v')
      const m = url.pathname.match(/\/(?:shorts|embed|live)\/([A-Za-z0-9_-]+)/)
      return m?.[1] ?? null
    }
    return null
  } catch {
    return null
  }
}

export function platformOf(raw: string): 'instagram' | 'threads' | 'youtube' | 'naver_blog' | 'other' {
  if (instagramShortcode(raw)) return 'instagram'
  if (threadsShortcode(raw)) return 'threads'
  if (youtubeVideoId(raw)) return 'youtube'
  try {
    const host = new URL(raw).hostname.replace(/^www\./, '')
    if (host === 'blog.naver.com' || host === 'm.blog.naver.com') return 'naver_blog'
  } catch {
    /* ignore */
  }
  return 'other'
}

export function isPublicHttpUrl(raw: string): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  if (url.username || url.password) return false
  const host = url.hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false
  if (host === '0.0.0.0' || host === '::1' || host === '[::1]') return false
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host)
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])]
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return false
  }
  return true
}

/** oEmbed 성공 시 html 만 돌려줍니다. title·author·caption 은 읽지 않습니다. */
export async function instagramOembed(url: string, fetchImpl: FetchLike): Promise<string | null> {
  const endpoint = `https://graph.facebook.com/v27.0/instagram_oembed?url=${encodeURIComponent(url)}&omitscript=true`
  const res = await fetchImpl(endpoint, { redirect: 'manual' })
  if (!res.ok) return null
  const data = (await res.json()) as { html?: unknown }
  return typeof data.html === 'string' && data.html.trim() ? data.html : null
}

export interface IgMedia {
  id: string
  caption: string
  permalink: string
  shortcode: string
  like_count: number | null
  comments_count: number | null
  username: string | null
}

export async function instagramMedia(
  igUserId: string,
  accessToken: string,
  fetchImpl: FetchLike,
): Promise<{ ok: true; items: IgMedia[] } | { ok: false; personal: boolean }> {
  const endpoint = `https://graph.instagram.com/v27.0/${encodeURIComponent(igUserId)}/media?fields=${IG_MEDIA_FIELDS}&access_token=${encodeURIComponent(accessToken)}`
  const res = await fetchImpl(endpoint, { redirect: 'manual' })
  const data = (await res.json().catch(() => null)) as { data?: unknown; error?: { message?: string; code?: number } } | null
  if (!res.ok || data?.error) {
    const message = data?.error?.message ?? ''
    const personal = /professional|business account|creator|개인/i.test(message)
    return { ok: false, personal }
  }
  const rows = Array.isArray(data?.data) ? data.data : []
  const items: IgMedia[] = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const rec = row as Record<string, unknown>
    const permalink = typeof rec.permalink === 'string' ? rec.permalink : ''
    const shortcode = typeof rec.shortcode === 'string' ? rec.shortcode : instagramShortcode(permalink) ?? ''
    if (!shortcode) continue
    items.push({
      id: String(rec.id ?? ''),
      caption: typeof rec.caption === 'string' ? rec.caption : '',
      permalink,
      shortcode,
      like_count: typeof rec.like_count === 'number' ? rec.like_count : null,
      comments_count: typeof rec.comments_count === 'number' ? rec.comments_count : null,
      username: typeof rec.username === 'string' ? rec.username : null,
    })
  }
  return { ok: true, items }
}

export interface ThreadsPost {
  id: string
  text: string
  permalink: string
  shortcode: string
}

export async function threadsPosts(accessToken: string, fetchImpl: FetchLike): Promise<ThreadsPost[] | null> {
  const endpoint = `https://graph.threads.com/v1.0/me/threads?fields=id,permalink,text,timestamp,username,shortcode&access_token=${encodeURIComponent(accessToken)}`
  const res = await fetchImpl(endpoint, { redirect: 'manual' })
  if (!res.ok) return null
  const data = (await res.json()) as { data?: unknown }
  if (!Array.isArray(data.data)) return []
  return data.data.flatMap((row) => {
    if (!row || typeof row !== 'object') return []
    const rec = row as Record<string, unknown>
    const permalink = typeof rec.permalink === 'string' ? rec.permalink : ''
    const shortcode = typeof rec.shortcode === 'string' ? rec.shortcode : threadsShortcode(permalink) ?? ''
    if (!shortcode && !permalink) return []
    return [{ id: String(rec.id ?? ''), text: typeof rec.text === 'string' ? rec.text : '', permalink, shortcode }]
  })
}

export interface YoutubeVideo {
  title: string
  description: string
  likeCount: number | null
  commentCount: number | null
  privacy: string | null
}

export async function youtubeVideo(id: string, apiKey: string, fetchImpl: FetchLike): Promise<YoutubeVideo | null> {
  const endpoint = `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,status&id=${encodeURIComponent(id)}&key=${encodeURIComponent(apiKey)}`
  const res = await fetchImpl(endpoint, { redirect: 'manual' })
  if (!res.ok) return null
  const data = (await res.json()) as { items?: Array<Record<string, unknown>> }
  const item = data.items?.[0]
  if (!item) return null
  const snippet = (item.snippet ?? {}) as Record<string, unknown>
  const statistics = (item.statistics ?? {}) as Record<string, unknown>
  const status = (item.status ?? {}) as Record<string, unknown>
  const num = (v: unknown) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null)
  return {
    title: typeof snippet.title === 'string' ? snippet.title : '',
    description: typeof snippet.description === 'string' ? snippet.description : '',
    likeCount: num(statistics.likeCount),
    commentCount: num(statistics.commentCount),
    privacy: typeof status.privacyStatus === 'string' ? status.privacyStatus : null,
  }
}

function og(html: string, key: string): string {
  const a = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']*)["']`, 'i').exec(html)
  const b = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${key}["']`, 'i').exec(html)
  return (a?.[1] ?? b?.[1] ?? '').trim()
}

function naverHost(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.replace(/^www\./, '')
    return host === 'blog.naver.com' || host === 'm.blog.naver.com' || host === 'post.naver.com'
  } catch {
    return false
  }
}

async function readHtml(url: string, fetchImpl: FetchLike): Promise<string | null> {
  if (!isPublicHttpUrl(url) || !naverHost(url)) return null
  const res = await fetchImpl(url, { redirect: 'follow', headers: { accept: 'text/html' } })
  if (!res.ok) return null
  const text = await res.text()
  return text.slice(0, 500_000)
}

/** 네이버 블로그. PC 화면은 iframe 안쪽에 본문이 있습니다. 막히면 수동 확인입니다. */
export async function naverBlogOg(url: string, fetchImpl: FetchLike): Promise<{ title: string; description: string } | null> {
  const first = await readHtml(url, fetchImpl)
  if (!first) return null
  let html = first
  const frame = /<iframe[^>]+id=["']mainFrame["'][^>]*src=["']([^"']+)["']/i.exec(html) ?? /<iframe[^>]+src=["']([^"']+)["'][^>]*id=["']mainFrame["']/i.exec(html)
  if (frame?.[1]) {
    const src = new URL(frame[1], url).toString()
    const inner = await readHtml(src, fetchImpl)
    if (inner) html = inner
  }
  const title = og(html, 'og:title')
  const description = og(html, 'og:description')
  if (!title && !description) return null
  return { title, description }
}

export interface CaptionVerdict {
  hashtagsOk: boolean
  disclosureOk: boolean
  missing: string[]
  note: string
  passed: boolean
}

export function judgeCaption(caption: string, required: string[]): CaptionVerdict {
  const missing = missingHashtags(caption, required)
  const disclosureOk = hasAdDisclosure(caption)
  const hashtagsOk = missing.length === 0
  const parts: string[] = []
  if (!hashtagsOk) parts.push(`해시태그 없음: ${missing.map((t) => `#${t}`).join(' ')}`)
  if (!disclosureOk) parts.push('#광고 또는 #협찬 없음')
  return { hashtagsOk, disclosureOk, missing, note: parts.join(' · '), passed: hashtagsOk && disclosureOk }
}

export function requiredTags(guide: string | null, extra: string | null): string[] {
  return campaignHashtags(guide, extra)
}
