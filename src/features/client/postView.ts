/**
 * 게시물·마감 표시 규칙 — 광고주 캠페인 화면(옆 패널)과 인플루언서 배송지 입력 링크가 같은 기준을 씁니다.
 *  - 마감 전에 낸 게시물은 어디에도 '마감 지남'으로 보이지 않습니다(기다리는 쪽이 광고주면 광고주 화면에 '확인 대기').
 *  - 자동 확인 연동이 없는 채널인데 자동 확인 결과가 붙어 있으면(샘플 데이터) 그 결과를 보여 주지 않고 '제출됨'으로 둡니다(가짜 완료 없음).
 * 데이터(DB 값)는 바꾸지 않고 화면에 보이는 이름만 정합니다.
 */
import { POST_STATUS_LABEL, type PostStatus } from '../../../shared/fulfillment'
import { josa } from '../../../shared/text'

export interface PostLike {
  status: PostStatus
  submitted_at?: string | null
  platform?: string | null
  public_confirmed?: boolean
  check_note?: string | null
}

/** 채널별 자동 확인 연동 여부. 값이 없으면 연동되지 않은 것으로 봅니다. */
export interface AutoCheckFlags {
  instagram?: boolean
  threads?: boolean
  youtube?: boolean
}

const CHANNEL_NAME: Record<string, string> = { instagram: '인스타그램', threads: '스레드', youtube: '유튜브' }

/** 이 게시물의 채널이 연동이 있어야 자동 확인되는 채널인데 연동이 없으면 그 채널 이름, 아니면 null */
export function missingAutoCheck(post: Pick<PostLike, 'platform'>, flags: AutoCheckFlags): string | null {
  const p = post.platform ?? ''
  if (!(p in CHANNEL_NAME)) return null
  return flags[p as keyof AutoCheckFlags] ? null : CHANNEL_NAME[p]
}

/** 화면에 보일 게시물 상태. 연동 없이 붙은 자동 확인 결과는 '제출됨'으로 보여 줍니다. */
export function shownPostStatus(post: PostLike, flags: AutoCheckFlags): PostStatus {
  if ((post.status === 'auto_pass' || post.status === 'auto_fail') && missingAutoCheck(post, flags)) return 'submitted'
  return post.status
}

/** 상태 배지 글자 — 연동 없이도 공개 게시물임을 확인한 경우만 따로 부릅니다. */
export function postStatusText(post: PostLike, flags: AutoCheckFlags): string {
  const status = shownPostStatus(post, flags)
  return post.public_confirmed && status === 'submitted' ? '공개 게시물 확인됨' : POST_STATUS_LABEL[status]
}

/** 자동 확인 메모를 화면 말투로. null 이면 숨김(연동 필요는 따로 한 줄로 알립니다). 손으로 확인할 일은 보는 사람에 따라 말을 바꿉니다. */
const MANUAL_NOTE = new Set(['수동 확인 필요', 'URL 형식만 확인했습니다. 게시물 내용은 가져오지 않습니다.', 'URL 형식만 확인했어요. 게시물 내용은 가져오지 않아요.'])
const NOTE_TEXT: Record<string, string | null> = {
  '연동 필요': null,
  '공개 게시물 확인됨': '공개 게시물인 것을 확인했어요.',
  '비즈니스/크리에이터 전환 후 연동': '인스타그램을 비즈니스 또는 크리에이터 계정으로 바꾸면 자동으로 확인할 수 있어요.',
  '계정 미디어와 일치': '연결한 인스타그램 채널의 게시물인 것을 확인했어요.',
  'Threads 글과 일치': '연결한 스레드 채널의 글인 것을 확인했어요.',
  '스레드 글과 일치': '연결한 스레드 채널의 글인 것을 확인했어요.',
  'YouTube 동영상 확인': '유튜브 동영상을 확인했어요.',
  '유튜브 동영상 확인': '유튜브 동영상을 확인했어요.',
  '블로그 og 확인': '블로그 글을 확인했어요.',
  '블로그 글 확인': '블로그 글을 확인했어요.',
}

/**
 * 캡션 검사 메모(server/services/post-check.ts judgeCaption)는 '해시태그 없음: #a #b · #광고 또는 #협찬 없음'처럼 명사 조각이라
 * 화면 말투(해요체) 문장으로 바꿉니다. 이미 문장으로 저장된 메모는 그대로 둡니다.
 */
function captionNoteText(note: string): string | null {
  const parts = note.split(' · ').map((part) => {
    if (part === '#광고 또는 #협찬 없음') return '게시물에 #광고나 #협찬이 없어요.'
    const tags = /^해시태그 없음: (.+)$/.exec(part)?.[1]?.trim()
    return tags ? `필수 해시태그 ${josa(tags, '이/가')} 빠졌어요.` : null
  })
  return parts.every((p): p is string => p !== null) ? parts.join(' ') : null
}

/** 자동 확인 메모. 자동 확인 결과를 숨긴 게시물(연동 없음)이면 메모도 숨깁니다. 게시 확인·반려로 끝난 게시물은 메모를 내지 않습니다(반려 사유는 따로 보여 줌). */
const MANUAL_NOTE_TEXT = {
  client: '자동으로 확인하지 못한 게시물이에요. 열어서 확인해 주세요.',
  admin: '자동 확인이 꺼져 있어요. 게시물을 열어 보고 게시 확인을 눌러 주세요.',
  influencer: '광고주나 운영팀이 게시물을 열어 확인해요.',
} as const

/** viewer: 보는 사람 — 광고주(client) · 운영자(admin, 캠페인 상세 배송·게시물 탭) · 인플루언서(influencer) */
export function postNoteText(post: PostLike, flags: AutoCheckFlags, viewer: keyof typeof MANUAL_NOTE_TEXT): string | null {
  if (post.status === 'approved' || post.status === 'rejected') return null
  if (shownPostStatus(post, flags) !== post.status) return null
  const note = post.check_note
  if (!note) return null
  if (MANUAL_NOTE.has(note)) return MANUAL_NOTE_TEXT[viewer]
  if (note in NOTE_TEXT) return NOTE_TEXT[note]
  const caption = captionNoteText(note)
  if (caption) return caption
  // 한글 문장은 그대로 보여주고, 영문 상태 코드·개발 메모는 화면에 내지 않습니다.
  return /[가-힣]/.test(note) ? note : null
}

const REVIEWABLE: ReadonlySet<PostStatus> = new Set<PostStatus>(['submitted', 'auto_pass', 'auto_fail'])

export type DeadlineState =
  /** 마감이 지났고 인플루언서가 낼 게시물이 없거나(반려·자동 확인 실패 포함) 마감 뒤에 냈어요 */
  | 'late'
  /** 마감 전에 냈고 광고주 확인을 기다리는 중인데 마감일이 지났어요 */
  | 'awaiting_review'
  | null

/**
 * 마감 상태. 서버의 overdue 는 '마감이 지났고 게시 확인 전'이라 제때 낸 게시물도 지연으로 셀 수 있어,
 * 제출 시각(submitted_at)이 마감 전이면 인플루언서 쪽 지연으로 보지 않습니다.
 */
export function deadlineState(item: { post_deadline: string | null; overdue: boolean; post: PostLike | null }, now: number = Date.now()): DeadlineState {
  const post = item.post
  if (post?.status === 'approved') return null
  const deadline = item.post_deadline ? Date.parse(item.post_deadline) : NaN
  const passed = Number.isFinite(deadline) && deadline < now
  const submitted = post?.submitted_at ? Date.parse(post.submitted_at) : NaN
  // 제출 시각을 모르는 게시물은 제때 낸 것으로 봅니다(근거 없이 지연으로 다그치지 않음).
  const onTime = !!post && post.status !== 'rejected' && post.status !== 'auto_fail' && (!Number.isFinite(submitted) || !Number.isFinite(deadline) || submitted <= deadline)
  if (onTime) return passed && REVIEWABLE.has(post.status) ? 'awaiting_review' : null
  return item.overdue || passed ? 'late' : null
}

/** 제출한 지 며칠 지났는지(확인 대기 n일). 제출 시각을 모르면 null */
export function daysSince(iso: string | null | undefined, now: number = Date.now()): number | null {
  const t = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return null
  return Math.max(0, Math.floor((now - t) / 86_400_000))
}
