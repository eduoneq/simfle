/**
 * 인플루언서 화면 공용 조각 — 메뉴, 로그인 안내, 해요체 오류 문장, 게시물 주소 검사, 실패 흔들림, 참여 단계 막대.
 * 화면 규칙은 docs/SIMFLE_UI.md(용어 사전·문구·상태 화면·모션)를 따릅니다.
 */
import { useRef } from 'react'
import { NavLink } from 'react-router'
import { useQuery, type QueryClient } from '@tanstack/react-query'
import { PARTICIPATION_STAGES, PARTICIPATION_STAGE_LABEL, stageIndex, type ParticipationStage } from '../../../shared/domain'
import { POST_URL_MAX, POST_URL_TOO_LONG_MESSAGE, checkPostUrl } from '../../../shared/fulfillment'
import { ApiError, api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/feedback'
import { PUBLIC_SESSION_KEY } from '@/components/layout/PublicLayout'
import { riseStyle } from '@/components/ui/motion'

/**
 * 로그인한 인플루언서 화면(내 캠페인·마이페이지·모집 캠페인 목록)의 본문 폭 — 머리글과 같은 max-w-5xl 로 두어
 * 로고·제목의 왼쪽 기준선이 화면을 옮겨도 같은 자리에 있게 합니다. 폼만 있는 화면은 안쪽 열만 좁힙니다(FORM_COLUMN).
 */
export const CONSOLE_PAGE = 'mx-auto w-full max-w-5xl space-y-6 px-4 py-8 sm:px-6 sm:py-10'
/** 폼 화면의 안쪽 열 폭(바깥 기준선은 CONSOLE_PAGE 와 같음) */
export const FORM_COLUMN = 'max-w-3xl'

/* ── 로그인 상태 ──────────────────────────────────────────── */

/** 머리글(PublicLayout)과 같은 쿼리 키 — 요청이 한 번만 나가고, 로그인·로그아웃 결과가 머리글과 본문에 같이 보입니다. */
const SESSION_KEY = [...PUBLIC_SESSION_KEY, 'influencer'] as const

/** fresh: 화면을 열 때마다 한 번 새로 읽습니다(로그인 화면에서 '이미 로그인됨'을 판단할 때). */
export function useInfluencerSession({ fresh = false }: { fresh?: boolean } = {}) {
  return useQuery({
    queryKey: SESSION_KEY,
    queryFn: () => api<{ authenticated: boolean }>('/api/influencer/session'),
    staleTime: 30_000,
    refetchOnMount: fresh ? 'always' : true,
  })
}

/** 로그인·가입·로그아웃 직후 — 이전 사람의 화면 데이터를 지우고 로그인 상태를 바로 맞춥니다. */
export function resetInfluencerCache(qc: QueryClient, authenticated: boolean) {
  qc.removeQueries({ predicate: (q) => typeof q.queryKey[0] === 'string' && q.queryKey[0].startsWith('inf-') })
  qc.setQueryData(SESSION_KEY, { authenticated })
  void qc.invalidateQueries({ queryKey: PUBLIC_SESSION_KEY })
}

/** 캠페인 이름이 제품 이름을 그대로 담고 있으면(예: '호텔식 극세사 이불 시딩 캠페인') 제품 이름 아래에 반복하지 않습니다. */
export function campaignSubName(name: string, productName: string): string | null {
  return name && !name.includes(productName) ? name : null
}

/** 로그인 뒤 돌아갈 곳 — 같은 사이트의 인플루언서 화면(모집 캠페인·내 캠페인·마이페이지)만 받습니다. */
export function safeNext(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return null
  return /^\/(campaigns|influencer\/(dashboard|me))(\/|\?|$)/.test(raw) ? raw : null
}

export function withNext(path: string, next: string | null | undefined): string {
  return next ? `${path}?next=${encodeURIComponent(next)}` : path
}

export function hasStatus(err: unknown, status: number): boolean {
  return err instanceof ApiError && err.status === status
}

/* ── 해요체 오류 문장 ─────────────────────────────────────────
 * 서버 오류 코드 중 인플루언서가 자주 만나는 것만 화면 말투로 바꿉니다. 나머지는 서버 문장을 그대로 보여 줍니다.
 */
const MESSAGE_BY_CODE: Record<string, string> = {
  INVALID_PASSWORD: '이메일 또는 비밀번호가 맞지 않아요. 다시 확인해 주세요.',
  RATE_LIMITED: '시도가 많아 잠시 막혔어요. 조금 뒤에 다시 해 주세요.',
  EMAIL: '이메일 형식을 확인해 주세요.',
  PASSWORD: '비밀번호를 8자 이상으로 입력해 주세요.',
  EMAIL_TAKEN: '이미 가입한 이메일이에요. 로그인해 주세요.',
  ACCOUNT_LINKED: '이 채널은 이미 계정이 있어요. 로그인해 주세요.',
  RESET_EXPIRED: '재설정 링크가 만료됐어요. 운영팀에 새 링크를 요청해 주세요.',
  UNAUTHORIZED: '로그인이 풀렸어요. 다시 로그인해 주세요.',
  PROFILE: '마이페이지에서 프로필을 먼저 저장해 주세요.',
  RECRUIT_CLOSED: '모집이 끝난 캠페인이에요.',
  AGE_CONFIRM: '주류 캠페인은 만 19세 이상만 신청할 수 있어요.',
  ALREADY_APPLIED: '이미 신청한 캠페인이에요.',
  SHIPMENT_CLOSED: '취소되거나 반송된 배송이라 주소를 바꿀 수 없어요.',
  NETWORK_ERROR: '서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.',
}

export function friendlyError(err: unknown, overrides: Record<string, string> = {}): unknown {
  if (err instanceof ApiError) {
    const text = overrides[err.code] ?? MESSAGE_BY_CODE[err.code]
    if (text) return new Error(text)
  }
  return err
}

/* ── 게시물 주소 검사 ─────────────────────────────────────────
 * 브라우저 기본 검사 문구는 브라우저 언어를 따라가므로, 폼은 noValidate 로 두고 여기 한국어 문장을 씁니다.
 * 규칙은 서버와 같은 shared checkPostUrl 입니다(채널 주소인지, 프로필이 아니라 게시물 하나인지).
 */
export { POST_CHANNEL_NAMES as PLATFORM_NAMES } from '../../../shared/fulfillment'

/** 'instagram.com/p/…' 처럼 앞부분을 빼고 붙여 넣어도 https:// 를 붙여 받습니다. */
export function normalizePostUrl(raw: string): string {
  const v = raw.trim()
  if (!v) return v
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`
}

export function postUrlProblem(raw: string): string | null {
  const v = normalizePostUrl(raw)
  if (!v) return '게시물 주소를 입력해 주세요.'
  if (v.length > POST_URL_MAX) return POST_URL_TOO_LONG_MESSAGE
  const check = checkPostUrl(v)
  return check.ok ? null : check.message
}

/* ── 실패 흔들림(sf-shake, 한 번) ─────────────────────────── */

export function useShake<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  function shake() {
    const el = ref.current
    if (!el) return
    el.classList.remove('sf-shake')
    void el.offsetWidth // 같은 클래스를 다시 붙여도 처음부터 움직이게 합니다.
    el.classList.add('sf-shake')
  }
  return [ref, shake] as const
}

/* ── 인플루언서 메뉴 ──────────────────────────────────────── */

const MENU = [
  { to: '/influencer/dashboard', label: '내 캠페인' },
  { to: '/influencer/me', label: '마이페이지' },
  { to: '/campaigns', label: '모집 캠페인' },
] as const

/** 로그인한 인플루언서 화면 사이를 오가는 탭 메뉴 — 화면 제목(H1) 아래에 둡니다. 로그아웃은 머리글(PublicLayout)에 있습니다. */
export function InfluencerNav() {
  return (
    <nav aria-label="인플루언서 메뉴" className="inline-flex max-w-full items-center gap-1 rounded-xl bg-slate-100 p-1">
      {MENU.map((m) => (
        <NavLink
          key={m.to}
          to={m.to}
          end
          className={({ isActive }) =>
            cn(
              'inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-[13px] font-medium transition-colors pointer-coarse:h-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600',
              isActive ? 'bg-white text-ink shadow-sm' : 'text-ink-2 hover:text-ink',
            )
          }
        >
          {m.label}
        </NavLink>
      ))}
    </nav>
  )
}

/** 로그인이 풀렸거나 하지 않은 채 들어왔을 때 — 무엇이 필요한지 + 로그인 버튼 하나. 로그인 뒤 이 화면으로 돌아옵니다. */
export function LoginNeeded({ next }: { next: string }) {
  return (
    <EmptyState
      titleAs="h1"
      illustration="keyTag"
      title="로그인이 필요해요"
      description="인플루언서 계정으로 로그인하면 이어서 볼 수 있어요."
      action={
        <LinkButton variant="primary" to={withNext('/influencer/login', next)}>
          로그인
        </LinkButton>
      }
    />
  )
}

/* ── 참여 단계 막대 ───────────────────────────────────────────
 * 신청 → 선정 → 계약 → 제품 발송 → 콘텐츠 검수 → 게시 확인 → 완료. 지난 단계 막대만 왼쪽부터 차례로 채웁니다(sf-fill).
 */
export function stageLabel(stage: string): string {
  return stage in PARTICIPATION_STAGE_LABEL ? PARTICIPATION_STAGE_LABEL[stage as ParticipationStage] : '확인 중'
}

export function StageProgress({ stage }: { stage: string }) {
  const known = stage in PARTICIPATION_STAGE_LABEL
  const dropped = stage === 'dropped'
  const idx = known && !dropped ? stageIndex(stage as ParticipationStage) : -1
  const total = PARTICIPATION_STAGES.length
  const summary = dropped ? '참여 중단' : `${total}단계 중 ${idx + 1}단계`
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs text-ink-2">
        <span>참여 단계</span>
        <span className="tabular">{summary}</span>
      </div>
      <div className="mt-2 grid grid-cols-7 gap-1" role="img" aria-label={`참여 단계 ${summary}, 지금 ${stageLabel(stage)}`}>
        {PARTICIPATION_STAGES.map((s, n) => (
          <span key={s} className="h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
            {n <= idx ? <span className="sf-fill block h-full rounded-full bg-brand-600" style={riseStyle(n)} /> : null}
          </span>
        ))}
      </div>
      <div className="mt-1.5 hidden grid-cols-7 gap-1 sm:grid" aria-hidden>
        {PARTICIPATION_STAGES.map((s, n) => (
          <span key={s} className={cn('truncate text-xs', n === idx ? 'font-medium text-ink' : 'text-ink-3')}>
            {PARTICIPATION_STAGE_LABEL[s]}
          </span>
        ))}
      </div>
    </div>
  )
}
