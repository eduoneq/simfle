/**
 * 배송·게시물 확인 — 서버와 화면이 같은 상태 이름을 씁니다.
 * 상태 이름은 발주처 확인 후 확정 — 다른 이름으로 정해지면 이 라벨만 고친다(DB 값은 그대로).
 */

export const SHIPMENT_STATUSES = ['address_pending', 'ready_to_ship', 'shipped', 'in_transit', 'delivered', 'cancelled', 'returned'] as const
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number]
export const SHIPMENT_STATUS_LABEL: Record<ShipmentStatus, string> = {
  address_pending: '주소 대기',
  ready_to_ship: '발송 준비',
  shipped: '발송됨',
  in_transit: '배송 중',
  delivered: '배송 완료',
  cancelled: '취소',
  returned: '반송',
}

/** 광고주·운영자가 손으로 옮길 수 있는 다음 상태. 자동 조회가 없어도 이 전이를 씁니다. */
export const SHIPMENT_TRANSITIONS: Record<ShipmentStatus, ShipmentStatus[]> = {
  address_pending: ['cancelled'],
  ready_to_ship: ['shipped', 'cancelled'],
  shipped: ['in_transit', 'delivered', 'cancelled', 'returned'],
  in_transit: ['delivered', 'cancelled', 'returned'],
  delivered: ['returned'],
  cancelled: [],
  returned: [],
}

export const CARRIERS = [
  { code: 'cj', label: 'CJ대한통운', sweet: '04', trackingUrl: (n: string) => `https://www.cjlogistics.com/ko/tool/parcel/tracking?gnbInvcNo=${encodeURIComponent(n)}` },
  { code: 'hanjin', label: '한진택배', sweet: '05', trackingUrl: (n: string) => `https://www.hanjin.com/kor/CMS/DeliveryMgr/WaybillResult.do?mCode=MN038&schLang=KR&wblnumText2=${encodeURIComponent(n)}` },
  { code: 'lotte', label: '롯데택배', sweet: '08', trackingUrl: (n: string) => `https://www.lotteglogis.com/home/reservation/tracking/linkView?InvNo=${encodeURIComponent(n)}` },
  { code: 'logen', label: '로젠택배', sweet: '06', trackingUrl: (n: string) => `https://www.ilogen.com/web/personal/trace/${encodeURIComponent(n)}` },
  { code: 'epost', label: '우체국택배', sweet: '01', trackingUrl: (n: string) => `https://service.epost.go.kr/trace.RetrieveDomRigiTraceList.comm?sid1=${encodeURIComponent(n)}` },
  { code: 'kdexp', label: '경동택배', sweet: '23', trackingUrl: (n: string) => `https://kdexp.com/basicNewDelivery.kd?barcode=${encodeURIComponent(n)}` },
] as const
export type CarrierCode = (typeof CARRIERS)[number]['code']

export function carrierByCode(code: string | null | undefined) {
  return CARRIERS.find((c) => c.code === code) ?? null
}

export function carrierByLabel(label: string) {
  const t = label.trim().toLowerCase()
  return CARRIERS.find((c) => c.code === t || c.label.toLowerCase() === t || c.label.replace(/\s/g, '') === label.replace(/\s/g, '')) ?? null
}

export const POST_STATUSES = ['submitted', 'auto_pass', 'auto_fail', 'approved', 'rejected'] as const
export type PostStatus = (typeof POST_STATUSES)[number]
export const POST_STATUS_LABEL: Record<PostStatus, string> = {
  submitted: '제출됨',
  auto_pass: '자동 확인 통과',
  auto_fail: '자동 확인 실패',
  approved: '게시 확인',
  rejected: '반려',
}

export const AD_HASHTAGS = ['광고', '협찬']

export function normalizeTag(raw: string): string {
  return raw.replace(/^#/, '').trim().toLowerCase()
}

/** 가이드 본문과 required_hashtags 칸에서 #태그 를 모읍니다. */
export function campaignHashtags(guide: string | null | undefined, extra: string | null | undefined): string[] {
  const found = new Set<string>()
  const blob = `${guide ?? ''}\n${extra ?? ''}`
  for (const m of blob.matchAll(/#([0-9A-Za-z가-힣_]+)/g)) found.add(normalizeTag(m[1]))
  for (const part of (extra ?? '').split(/[,\s]+/)) {
    const tag = normalizeTag(part)
    if (tag) found.add(tag)
  }
  for (const ad of AD_HASHTAGS) found.delete(ad)
  return [...found]
}

export function tagsInText(text: string): Set<string> {
  const found = new Set<string>()
  for (const m of text.matchAll(/#([0-9A-Za-z가-힣_]+)/g)) found.add(normalizeTag(m[1]))
  return found
}

/** #광고 또는 #협찬 이 캡션에 있는지. */
export function hasAdDisclosure(text: string): boolean {
  const tags = tagsInText(text)
  return AD_HASHTAGS.some((tag) => tags.has(tag))
}

export function missingHashtags(text: string, required: string[]): string[] {
  const tags = tagsInText(text)
  return required.filter((tag) => !tags.has(normalizeTag(tag)))
}

/* ── 게시물 주소 검사 ─────────────────────────────────────────
 * 인플루언서가 게시물 주소를 내는 두 곳(내 캠페인, 배송지 입력 링크)이 같은 규칙을 씁니다.
 * 채널 도메인만 보지 않고, 게시물 하나를 가리키는 경로인지까지 봅니다(프로필·첫 화면 주소는 받지 않음).
 */
export type PostChannel = 'instagram' | 'youtube' | 'tiktok' | 'threads' | 'naver_blog'

export const POST_CHANNEL_LABEL: Record<PostChannel, string> = {
  instagram: '인스타그램',
  youtube: '유튜브',
  tiktok: '틱톡',
  threads: '스레드',
  naver_blog: '네이버 블로그',
}

/** 받는 채널 이름 목록(안내 문장용) */
export const POST_CHANNEL_NAMES = '인스타그램·유튜브·틱톡·스레드·네이버 블로그'

/** 채널별 게시물 주소 예시(안내 문장용) */
export const POST_URL_EXAMPLE: Record<PostChannel, string> = {
  instagram: 'https://www.instagram.com/p/…',
  youtube: 'https://www.youtube.com/shorts/…',
  tiktok: 'https://www.tiktok.com/@아이디/video/…',
  threads: 'https://www.threads.net/@아이디/post/…',
  naver_blog: 'https://blog.naver.com/아이디/글번호',
}

export type PostUrlCheck =
  | { ok: true; channel: PostChannel }
  | { ok: false; reason: 'format' | 'channel' | 'path'; channel: PostChannel | null; message: string }

export const POST_URL_FORMAT_MESSAGE = '공개된 게시물 주소(https://로 시작)만 제출할 수 있어요.'
export const POST_URL_CHANNEL_MESSAGE = `${POST_CHANNEL_NAMES} 게시물 주소만 제출할 수 있어요.`
/** 게시물 주소 최대 길이(배송지 입력 링크·인플루언서 콘솔 공통) */
export const POST_URL_MAX = 2000
export const POST_URL_TOO_LONG_MESSAGE = `게시물 주소는 ${POST_URL_MAX}자까지 넣을 수 있어요.`

function channelOfHost(host: string): PostChannel | null {
  if (host === 'instagram.com' || host === 'instagr.am') return 'instagram'
  if (host === 'youtube.com' || host === 'youtu.be' || host === 'music.youtube.com') return 'youtube'
  if (host === 'tiktok.com' || host === 'vm.tiktok.com' || host === 'vt.tiktok.com') return 'tiktok'
  if (host === 'threads.net' || host === 'threads.com') return 'threads'
  if (host === 'blog.naver.com') return 'naver_blog'
  return null
}

function isPostPath(channel: PostChannel, host: string, u: URL): boolean {
  const path = u.pathname
  switch (channel) {
    case 'instagram':
      // /p/코드, /reel/코드 (앞에 /아이디/ 가 붙은 새 형식 포함)
      return /^\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels|tv)\/[A-Za-z0-9_-]+\/?$/.test(path)
    case 'youtube':
      if (host === 'youtu.be') return /^\/[A-Za-z0-9_-]+\/?$/.test(path)
      if (/^\/watch\/?$/.test(path)) return /^[A-Za-z0-9_-]+$/.test(u.searchParams.get('v') ?? '')
      return /^\/(?:shorts|live)\/[A-Za-z0-9_-]+\/?$/.test(path)
    case 'tiktok':
      // 공유하기로 받은 짧은 주소(vm.·vt.tiktok.com/코드)도 영상 하나를 가리킵니다.
      if (host !== 'tiktok.com') return /^\/[A-Za-z0-9]+\/?$/.test(path)
      return /^\/@[^/]+\/(?:video|photo)\/\d+\/?$/.test(path)
    case 'threads':
      return /^\/@[^/]+\/post\/[A-Za-z0-9_-]+\/?$/.test(path) || /^\/t\/[A-Za-z0-9_-]+\/?$/.test(path)
    case 'naver_blog':
      if (/^\/PostView\.(?:naver|nhn)$/i.test(path)) return !!u.searchParams.get('blogId') && /^\d+$/.test(u.searchParams.get('logNo') ?? '')
      return /^\/[A-Za-z0-9._-]+\/\d+\/?$/.test(path)
  }
}

/**
 * 게시물 주소 검사. 통과하면 채널을, 아니면 화면에 그대로 보여 줄 해요체 문장을 돌려줍니다.
 *  - format: 주소 형식이 아님(http·https 가 아니거나 계정 정보·포트가 붙음)
 *  - channel: 받는 채널(인스타그램·유튜브·틱톡·스레드·네이버 블로그)의 주소가 아님
 *  - path: 채널 주소지만 게시물 하나가 아님(프로필·첫 화면 등)
 */
export function checkPostUrl(raw: string): PostUrlCheck {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return { ok: false, reason: 'format', channel: null, message: POST_URL_FORMAT_MESSAGE }
  }
  // 브라우저(Chromium)는 'https://게시물 주소'처럼 주소가 아닌 글도 URL 로 받아 주지만 서버(Node)는 거절합니다.
  // 화면과 서버가 같은 안내를 내도록 공백이 든 글과 인코딩된(%) 호스트는 형식 오류로 봅니다.
  const rawHost = u.hostname
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || u.port || /\s/.test(raw.trim()) || rawHost.includes('%')) {
    return { ok: false, reason: 'format', channel: null, message: POST_URL_FORMAT_MESSAGE }
  }
  const host = u.hostname.toLowerCase().replace(/^(?:www|m)\./, '')
  const channel = channelOfHost(host)
  if (!channel) return { ok: false, reason: 'channel', channel: null, message: POST_URL_CHANNEL_MESSAGE }
  if (u.pathname.length <= 1 || !isPostPath(channel, host, u)) {
    return {
      ok: false,
      reason: 'path',
      channel,
      message: `${POST_CHANNEL_LABEL[channel]} 프로필이나 첫 화면이 아니라 게시물 하나의 주소를 넣어 주세요. 예: ${POST_URL_EXAMPLE[channel]}`,
    }
  }
  return { ok: true, channel }
}
