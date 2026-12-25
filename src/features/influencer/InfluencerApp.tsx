/** 인플루언서 마이페이지·내 캠페인·모집 캠페인(목록·상세). */
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react'
import { PARTICIPATION_STAGES, PARTICIPATION_STAGE_LABEL } from '../../../shared/domain'
import { AD_HASHTAGS, POST_STATUS_LABEL, SHIPMENT_STATUS_LABEL, campaignHashtags, type PostStatus, type ShipmentStatus } from '../../../shared/fulfillment'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatDate, formatNumber } from '@/lib/format'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button, LinkButton } from '@/components/ui/button'
import { EmptyState, ErrorAlert, ILLUSTRATIONS, LoadingBlock, PageHeader, Skeleton } from '@/components/ui/feedback'
import { Checkbox, Field, Input } from '@/components/ui/form'
import { CountUp, DrawCheck, Swap, riseStyle, useFlash } from '@/components/ui/motion'
import { PrivacyNote } from '@/components/ui/privacy'
import { Badge, Card, type Tone } from '@/components/ui/surface'
import { STAGE_TONE } from '@/components/status'
import {
  CONSOLE_PAGE,
  FORM_COLUMN,
  InfluencerNav,
  LoginNeeded,
  PLATFORM_NAMES,
  StageProgress,
  campaignSubName,
  friendlyError,
  hasStatus,
  normalizePostUrl,
  postUrlProblem,
  stageLabel,
  useInfluencerSession,
  withNext,
} from './parts'

/* ── 데이터 모양(서버 응답 그대로) ─────────────────────────── */

interface Profile {
  id: number
  email: string
  phone: string | null
  recipient_name: string | null
  address1: string | null
  address2: string | null
  memo: string | null
  instagram: string | null
  youtube: string | null
  blog: string | null
  threads: string | null
  followers: number | null
  handle: string | null
  display_name: string | null
}

interface DashItem {
  id: number
  stage: string
  updated_at: string
  campaign_id: number
  name: string
  product_name: string
  recruit_deadline: string | null
  shipment_id: number | null
  shipment_status: string | null
  access_token: string | null
  /**
   * 가장 최근에 제출한 게시물의 검수 상태(제출됨 · 자동 확인 통과 · 자동 확인 실패 · 게시 확인 · 반려). 제출 전이면 null.
   * 이 칸을 내려 주지 않는 서버에서는 없음(undefined) — 그때는 참여 단계·배송 상태만으로 할 일을 정합니다.
   */
  post_status?: PostStatus | null
  /** 마지막 제출이 반려됐을 때의 사유 */
  post_rejection_reason?: string | null
}

interface OpenCampaign {
  id: number
  name: string
  product_name: string
  product_url: string | null
  recruit_deadline: string | null
  alcohol: number
  target_influencers: number | null
  status: string
}

interface CampaignDetail extends OpenCampaign {
  guide_content: string | null
}

const meQuery = { queryKey: ['inf-me'], queryFn: () => api<Profile>('/api/influencer/me') }
const dashQuery = { queryKey: ['inf-dash'], queryFn: () => api<{ items: DashItem[] }>('/api/influencer/dashboard') }

function shipmentText(status: string | null): string | null {
  if (!status) return null
  return status in SHIPMENT_STATUS_LABEL ? SHIPMENT_STATUS_LABEL[status as ShipmentStatus] : null
}

/* ════════════════════════════════════════════════════════════
 * 마이페이지 — 연락처 · 배송지 · 채널 세 묶음, 저장 버튼 하나
 * ════════════════════════════════════════════════════════════ */

export function InfluencerMePage() {
  const q = useQuery(meQuery)
  const loginNeeded = hasStatus(q.error, 401)
  usePageTitle(loginNeeded ? '로그인이 필요해요' : '마이페이지')
  if (loginNeeded) {
    return (
      <div className={CONSOLE_PAGE}>
        <LoginNeeded next="/influencer/me" />
      </div>
    )
  }
  const who = q.data ? [q.data.display_name, q.data.handle].filter(Boolean).join(' · ') || q.data.email : undefined
  return (
    <div className={CONSOLE_PAGE}>
      <PageHeader className="sf-rise" title="마이페이지" description={who} />
      <InfluencerNav />
      <div className={FORM_COLUMN}>
        {q.isPending ? (
          <LoadingBlock label="마이페이지를 불러오는 중…" />
        ) : q.isError ? (
          <ErrorAlert error={friendlyError(q.error)} title="마이페이지를 불러오지 못했어요" onRetry={() => void q.refetch()} />
        ) : (
          <ProfileForm profile={q.data} />
        )}
      </div>
    </div>
  )
}

function FormSection({ legend, description, index, children }: { legend: string; description?: string; index: number; children: ReactNode }) {
  return (
    <Card className="sf-rise p-5 sm:p-6" style={riseStyle(index)}>
      <fieldset className="min-w-0">
        <legend className="text-[15px] font-semibold text-ink">{legend}</legend>
        {description ? <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{description}</p> : null}
        <div className="mt-4 grid gap-4 sm:grid-cols-2">{children}</div>
      </fieldset>
    </Card>
  )
}

/** 입력칸 오른쪽 끝의 단위(명). 화면에만 보이고 스크린 리더는 라벨의 '(명)'을 읽습니다. */
function WithUnit({ unit, children }: { unit: string; children: ReactNode }) {
  return (
    <div className="relative">
      {children}
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-ink-3" aria-hidden>
        {unit}
      </span>
    </div>
  )
}

function ProfileForm({ profile }: { profile: Profile }) {
  const qc = useQueryClient()
  const [done, flash] = useFlash()
  const [followersError, setFollowersError] = useState<string>()
  const followersRef = useRef<HTMLInputElement>(null)
  const save = useMutation({
    mutationFn: (body: Record<string, string | number>) => api<Profile>('/api/influencer/me', { method: 'PATCH', body }),
    onSuccess: (next) => {
      qc.setQueryData(['inf-me'], next)
      flash()
    },
  })

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (save.isPending) return
    const data = new FormData(e.currentTarget)
    const text = (key: string) => String(data.get(key) ?? '')
    const followers = text('followers').replace(/[,\s명]/g, '')
    if (followers && !/^\d+$/.test(followers)) {
      setFollowersError('팔로워 수는 숫자만 입력해 주세요.')
      followersRef.current?.focus()
      return
    }
    setFollowersError(undefined)
    save.mutate({
      phone: text('phone'),
      recipient_name: text('recipient_name'),
      address1: text('address1'),
      address2: text('address2'),
      memo: text('memo'),
      instagram: text('instagram'),
      youtube: text('youtube'),
      blog: text('blog'),
      threads: text('threads'),
      followers: Number(followers || 0),
    })
  }

  return (
    <form noValidate onSubmit={onSubmit} className="space-y-4">
      <FormSection legend="연락처" description="휴대폰 번호는 배송 연락처로 써요." index={1}>
        <div className="min-w-0 space-y-1.5">
          <p className="text-[13px] font-medium text-ink">로그인 이메일</p>
          <p className="flex h-10 items-center break-all text-sm text-ink-2">{profile.email}</p>
        </div>
        <Field label="휴대폰 번호" htmlFor="me-phone">
          <Input id="me-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={20} placeholder="010-0000-0000" defaultValue={profile.phone ?? ''} />
        </Field>
      </FormSection>

      <FormSection legend="배송지" description="선정되면 이 주소가 배송지로 먼저 채워져요." index={2}>
        <Field label="받는 분" htmlFor="me-recipient">
          <Input id="me-recipient" name="recipient_name" autoComplete="name" maxLength={40} defaultValue={profile.recipient_name ?? ''} />
        </Field>
        <div className="hidden sm:block" aria-hidden />
        <Field label="주소" htmlFor="me-address1" className="sm:col-span-2">
          <Input id="me-address1" name="address1" autoComplete="address-line1" maxLength={200} placeholder="도로명 주소" defaultValue={profile.address1 ?? ''} />
        </Field>
        <Field label="상세 주소" htmlFor="me-address2">
          <Input id="me-address2" name="address2" autoComplete="address-line2" maxLength={200} placeholder="동·호수" defaultValue={profile.address2 ?? ''} />
        </Field>
        <Field label="배송 요청사항" htmlFor="me-memo">
          <Input id="me-memo" name="memo" maxLength={200} placeholder="예: 문 앞에 놓아 주세요" defaultValue={profile.memo ?? ''} />
        </Field>
      </FormSection>

      <FormSection legend="채널" index={3}>
        <Field label="인스타그램" htmlFor="me-instagram">
          <Input id="me-instagram" name="instagram" maxLength={80} placeholder="@채널 아이디" defaultValue={profile.instagram ?? ''} />
        </Field>
        <Field label="스레드" htmlFor="me-threads">
          <Input id="me-threads" name="threads" maxLength={80} placeholder="@채널 아이디" defaultValue={profile.threads ?? ''} />
        </Field>
        <Field label="유튜브" htmlFor="me-youtube">
          <Input id="me-youtube" name="youtube" inputMode="url" maxLength={200} placeholder="채널 주소" defaultValue={profile.youtube ?? ''} />
        </Field>
        <Field label="블로그" htmlFor="me-blog">
          <Input id="me-blog" name="blog" inputMode="url" maxLength={200} placeholder="블로그 주소" defaultValue={profile.blog ?? ''} />
        </Field>
        <Field
          label={
            <>
              팔로워 수<span className="sr-only"> (명)</span>
            </>
          }
          htmlFor="me-followers"
          hint="모집 캠페인에 신청할 때 이 숫자를 함께 보내요."
          error={followersError}
        >
          <WithUnit unit="명">
            <Input
              ref={followersRef}
              id="me-followers"
              name="followers"
              inputMode="numeric"
              autoComplete="off"
              className="tabular pr-10"
              invalid={!!followersError}
              defaultValue={profile.followers ? formatNumber(profile.followers) : ''}
            />
          </WithUnit>
        </Field>
      </FormSection>

      <PrivacyNote>입력한 휴대폰 번호, 배송지, 채널 정보는 캠페인 안내와 진행, 제품 발송에만 써요.</PrivacyNote>
      <ErrorAlert error={friendlyError(save.error)} title="저장하지 못했어요" />
      <div className="flex items-center justify-end gap-3">
        <span role="status" className={cn('text-[13px] text-ink-2', !done && 'sr-only')}>
          {done ? '저장했어요' : ''}
        </span>
        <Button type="submit" className="max-sm:flex-1" loading={save.isPending} success={done}>
          저장
        </Button>
      </div>
    </form>
  )
}

/* ════════════════════════════════════════════════════════════
 * 내 캠페인 — 캠페인마다 '지금 할 일' 하나
 * ════════════════════════════════════════════════════════════ */

/** live: 방금 바뀐 결과(예: 제출 → 검수 중)를 화면 읽기 프로그램에 알리는 줄. resubmit: 반려 뒤 다시 제출 */
type NextStep =
  | { kind: 'link'; todo: true; title: string; detail?: string; action: string; to: string }
  | { kind: 'post'; todo: true; title: string; detail?: string; shipTo: string | null; resubmit?: boolean }
  | { kind: 'view'; todo: false; title: string; detail?: string; action: string; to: string; live?: boolean }
  | { kind: 'none'; todo: false; title: string; detail?: string; live?: boolean }

const IN_REVIEW: ReadonlySet<string> = new Set<PostStatus>(['submitted', 'auto_pass', 'auto_fail'])

/** 제출한 게시물이 있으면 그 검수 결과가 할 일을 정합니다(서버가 post_status 를 내려 줄 때만). */
function postStep(item: DashItem, ship: string | null): NextStep | null {
  const status = item.post_status
  if (!status) return null
  if (status === 'rejected') {
    const reason = item.post_rejection_reason?.trim()
    return {
      kind: 'post',
      todo: true,
      title: `게시물이 ${POST_STATUS_LABEL.rejected}됐어요`,
      // 사유가 문장부호로 끝나면 마침표를 덧붙이지 않습니다('…빠졌어요.' + '.' 겹침 방지).
      detail: reason ? `사유: ${reason}${/[.!?]$/.test(reason) ? '' : '.'} 게시물을 고친 뒤 다시 제출해 주세요.` : '게시물을 고친 뒤 다시 제출해 주세요.',
      shipTo: ship,
      resubmit: true,
    }
  }
  if (status === 'approved') {
    return ship ? { kind: 'view', todo: false, title: '게시를 확인했어요', action: '제출한 게시물 보기', to: ship } : { kind: 'none', todo: false, title: '게시를 확인했어요' }
  }
  if (IN_REVIEW.has(status)) {
    const detail = '게시물 주소를 제출했어요. 광고주나 운영팀이 확인하면 결과가 여기에 보여요.'
    return ship
      ? { kind: 'view', todo: false, title: '제출했어요 · 검수 중', detail, action: '검수 상태 보기', to: ship, live: true }
      : { kind: 'none', todo: false, title: '제출했어요 · 검수 중', detail, live: true }
  }
  return null
}

/** 지금 단계(참여 단계 + 배송 상태)에서 인플루언서가 할 일. 화면 라벨만 정하고 데이터는 바꾸지 않습니다. */
function nextStep(item: DashItem): NextStep {
  const ship = item.access_token ? `/ship/${item.access_token}` : null
  switch (item.stage) {
    case 'applied':
      return { kind: 'none', todo: false, title: '선정 결과를 기다리고 있어요' }
    case 'dropped':
      return { kind: 'none', todo: false, title: '참여가 중단됐어요' }
    case 'settled':
      return { kind: 'none', todo: false, title: '캠페인을 마쳤어요' }
    case 'upload_confirmed':
      return ship
        ? { kind: 'view', todo: false, title: '게시를 확인했어요', action: '제출한 게시물 보기', to: ship }
        : { kind: 'none', todo: false, title: '게시를 확인했어요' }
  }
  const post = postStep(item, ship)
  if (post) return post
  if (item.stage === 'content_review') {
    return ship
      ? { kind: 'view', todo: false, title: '게시물을 검수하고 있어요', detail: '반려되면 사유를 보고 다시 제출할 수 있어요.', action: '검수 상태 보기', to: ship }
      : { kind: 'none', todo: false, title: '게시물을 검수하고 있어요' }
  }
  switch (item.shipment_status) {
    case 'address_pending':
      return ship
        ? { kind: 'link', todo: true, title: '배송지를 입력해 주세요', detail: '제품을 받을 주소가 필요해요.', action: '배송지 입력', to: ship }
        : { kind: 'none', todo: false, title: '배송 준비를 기다리고 있어요' }
    case 'ready_to_ship':
      return ship
        ? { kind: 'link', todo: true, title: '배송지를 확인해 주세요', detail: '제품을 보낼 주소가 맞는지 봐 주세요.', action: '배송지 확인', to: ship }
        : { kind: 'none', todo: false, title: '발송을 준비하고 있어요' }
    case 'shipped':
    case 'in_transit':
      return { kind: 'post', todo: true, title: '제품이 가고 있어요', detail: '받은 뒤 게시물을 올리고 주소를 제출해 주세요.', shipTo: ship }
    case 'delivered':
      return { kind: 'post', todo: true, title: '게시물 주소를 제출해 주세요', detail: '받은 제품으로 게시물을 올린 뒤 주소를 붙여 넣어 주세요.', shipTo: ship }
    case 'cancelled':
      return { kind: 'none', todo: false, title: '배송이 취소됐어요' }
    case 'returned':
      return { kind: 'none', todo: false, title: '제품이 반송됐어요' }
    default:
      return { kind: 'none', todo: false, title: '배송 준비를 기다리고 있어요' }
  }
}

// 참여 단계 색은 운영 콘솔·광고주 화면과 같은 표(STAGE_TONE)를 씁니다.
function stageTone(stage: string): Tone {
  return (STAGE_TONE as Record<string, Tone>)[stage] ?? 'neutral'
}

export function InfluencerDashboardPage() {
  const q = useQuery(dashQuery)
  const loginNeeded = hasStatus(q.error, 401)
  // 로그인 안내 화면이면 탭 제목도 그 화면 이름(H1)과 같게
  usePageTitle(loginNeeded ? '로그인이 필요해요' : '내 캠페인')
  if (loginNeeded) {
    return (
      <div className={CONSOLE_PAGE}>
        <LoginNeeded next="/influencer/dashboard" />
      </div>
    )
  }
  const rows = (q.data?.items ?? []).map((item) => ({ item, step: nextStep(item) }))
  // 할 일이 있는 캠페인을 먼저, 그다음 진행 중, 끝난 것은 아래로. 같은 묶음 안에서는 서버 순서(최근 신청 먼저)를 지킵니다.
  const rank = (r: (typeof rows)[number]) => (r.step.todo ? 0 : ['settled', 'dropped'].includes(r.item.stage) ? 2 : 1)
  rows.sort((a, b) => rank(a) - rank(b))
  const todo = rows.filter((r) => r.step.todo).length
  const firstTodo = rows.find((r) => r.step.todo)?.item.id

  return (
    <div className={CONSOLE_PAGE}>
      <PageHeader
        className="sf-rise"
        title="내 캠페인"
        description={
          !q.isSuccess || rows.length === 0 ? undefined : todo > 0 ? (
            <>
              지금 할 일 <CountUp value={todo} className="font-semibold text-ink" />건이 있어요.
            </>
          ) : (
            '지금 할 일이 없어요. 선정이나 검수 결과가 나오면 여기에 보여요.'
          )
        }
      />
      <InfluencerNav />
      {q.isPending ? <LoadingBlock label="내 캠페인을 불러오는 중…" /> : null}
      {q.isError ? <ErrorAlert error={friendlyError(q.error)} title="내 캠페인을 불러오지 못했어요" onRetry={() => void q.refetch()} /> : null}
      {q.isSuccess && rows.length === 0 ? (
        <Card>
          <EmptyState
            illustration="clipboardList"
            title="아직 신청한 캠페인이 없어요"
            description="모집 캠페인에 신청하면 여기에서 진행 단계와 할 일을 볼 수 있어요."
            action={
              <LinkButton variant="primary" to="/campaigns">
                모집 캠페인 보기
              </LinkButton>
            }
          />
        </Card>
      ) : null}
      {rows.length > 0 ? (
        <ul className="space-y-4" aria-label="참여 중인 캠페인">
          {rows.map(({ item, step }, i) => (
            <li key={item.id} className="sf-rise" style={riseStyle(i + 1)}>
              <CampaignCard item={item} step={step} primary={item.id === firstTodo} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

function CampaignCard({ item, step, primary }: { item: DashItem; step: NextStep; primary: boolean }) {
  const ship = shipmentText(item.shipment_status)
  const post = item.post_status ? POST_STATUS_LABEL[item.post_status] : null
  const sub = campaignSubName(item.name, item.product_name)
  return (
    <Card className="overflow-hidden">
      <div className="space-y-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-ink">{item.product_name}</h2>
            {sub || ship || post ? (
              <p className="mt-0.5 text-[13px] text-ink-2">
                {[sub, ship ? `배송 상태 ${ship}` : null, post ? `게시물 ${post}` : null].filter(Boolean).join(' · ')}
              </p>
            ) : null}
          </div>
          <Swap value={item.stage} className="shrink-0">
            <Badge tone={stageTone(item.stage)}>{stageLabel(item.stage)}</Badge>
          </Swap>
        </div>
        <StageProgress stage={item.stage} />
      </div>
      <div className={cn('border-t border-line px-5 py-4', step.todo ? 'bg-surface' : 'bg-white')}>
        <p className="text-xs font-medium text-ink-2">{step.todo ? '지금 할 일' : '진행 상황'}</p>
        <p className="mt-0.5 text-sm font-medium text-ink">{step.title}</p>
        {step.detail ? (
          <p role={'live' in step && step.live ? 'status' : undefined} className="mt-0.5 text-[13px] leading-relaxed text-ink-2">
            {step.detail}
          </p>
        ) : null}
        {step.kind === 'link' ? (
          <LinkButton to={step.to} variant={primary ? 'primary' : 'outline'} className="mt-3 max-sm:w-full">
            {step.action}
          </LinkButton>
        ) : null}
        {step.kind === 'post' ? <PostUrlForm participationId={item.id} campaignName={item.product_name} primary={primary} shipTo={step.shipTo} resubmit={step.resubmit} /> : null}
        {step.kind === 'view' ? (
          <Link to={step.to} className="mt-2 inline-flex items-center gap-1 text-[13px] font-medium text-link hover:underline pointer-coarse:py-2">
            {step.action}
            <ChevronRight className="size-3.5" aria-hidden />
          </Link>
        ) : null}
      </div>
    </Card>
  )
}

function PostUrlForm({
  participationId,
  campaignName,
  primary,
  shipTo,
  resubmit = false,
}: {
  participationId: number
  campaignName: string
  primary: boolean
  shipTo: string | null
  /** 반려된 게시물을 고쳐 다시 내는 경우 — 버튼 이름만 '다시 제출' */
  resubmit?: boolean
}) {
  const qc = useQueryClient()
  const inputRef = useRef<HTMLInputElement>(null)
  const busy = useRef(false)
  const [problem, setProblem] = useState<string>()
  const [sent, setSent] = useState(false)
  const [done, flash] = useFlash()
  const inputId = `post-url-${participationId}`
  const submit = useMutation({
    mutationFn: (url: string) => api(`/api/influencer/participations/${participationId}/posts`, { method: 'POST', body: { url } }),
  })

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy.current) return
    const form = e.currentTarget
    const raw = String(new FormData(form).get('url') ?? '')
    const found = postUrlProblem(raw)
    setSent(false)
    if (found) {
      setProblem(found)
      inputRef.current?.focus()
      return
    }
    setProblem(undefined)
    busy.current = true
    try {
      await submit.mutateAsync(normalizePostUrl(raw))
      form.reset()
      setSent(true)
      flash()
      void qc.invalidateQueries({ queryKey: ['inf-dash'] })
    } catch {
      // 오류 문장은 아래 ErrorAlert 가 보여 줍니다.
    } finally {
      busy.current = false
    }
  }

  return (
    <form noValidate onSubmit={onSubmit} className="mt-3 space-y-3">
      <Field
        label={
          <>
            게시물 주소<span className="sr-only">, {campaignName}</span>
          </>
        }
        htmlFor={inputId}
        hint={`${PLATFORM_NAMES} 게시물 주소를 붙여 넣어 주세요.`}
        error={problem}
      >
        <Input ref={inputRef} id={inputId} name="url" type="url" inputMode="url" autoComplete="url" placeholder="https://" invalid={!!problem} />
      </Field>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="submit" variant={primary ? 'primary' : 'outline'} className="max-sm:w-full" loading={submit.isPending} success={done}>
          {resubmit ? '다시 제출' : '게시물 주소 제출'}
        </Button>
        {shipTo ? (
          <Link to={shipTo} className="text-[13px] font-medium text-link hover:underline pointer-coarse:py-2">
            배송 정보 보기
          </Link>
        ) : null}
      </div>
      <p role="status" className={cn('text-[13px] text-ink-2', !sent && 'sr-only')}>
        {sent ? '게시물 주소를 제출했어요. 광고주나 운영팀이 확인하면 결과가 여기에 보여요.' : ''}
      </p>
      <ErrorAlert
        error={friendlyError(submit.error)}
        title="게시물 주소를 제출하지 못했어요"
      />
    </form>
  )
}

/* ════════════════════════════════════════════════════════════
 * 모집 캠페인 목록
 * ════════════════════════════════════════════════════════════ */

export function PublicCampaignListPage() {
  usePageTitle('모집 캠페인')
  const session = useInfluencerSession()
  const authed = session.data?.authenticated === true
  const q = useQuery({
    queryKey: ['open-campaigns'],
    queryFn: () => api<{ items: OpenCampaign[] }>('/api/public/campaigns'),
  })
  const dash = useQuery({ ...dashQuery, enabled: authed })
  const mine = new Map((dash.data?.items ?? []).map((it) => [it.campaign_id, it.stage]))
  const items = q.data?.items ?? []

  return (
    <div className={CONSOLE_PAGE}>
      <PageHeader className="sf-rise" title="모집 캠페인" description="신청한 뒤 선정되면 제품을 받아 콘텐츠를 올려요." />
      {authed ? <InfluencerNav /> : null}
      {q.isPending ? <LoadingBlock label="모집 캠페인을 불러오는 중…" /> : null}
      {q.isError ? <ErrorAlert error={friendlyError(q.error)} title="모집 캠페인을 불러오지 못했어요" onRetry={() => void q.refetch()} /> : null}
      {q.isSuccess && items.length === 0 ? (
        <Card>
          <EmptyState
            illustration="clipboardList"
            title="지금 모집 중인 캠페인이 없어요"
            description="새 캠페인이 열리면 이 목록에 보여요."
            action={
              authed ? (
                <LinkButton variant="primary" to="/influencer/dashboard">
                  내 캠페인 보기
                </LinkButton>
              ) : (
                <LinkButton variant="primary" to="/influencer/register">
                  인플루언서 가입
                </LinkButton>
              )
            }
          />
        </Card>
      ) : null}
      {items.length > 0 ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {items.map((item, i) => {
            const stage = mine.get(item.id)
            return (
              <li key={item.id} className="sf-rise" style={riseStyle(i + 1)}>
                <Link
                  to={`/campaigns/${item.id}`}
                  className="group flex h-full items-start gap-3 rounded-2xl border border-line bg-white p-5 shadow-card transition-colors hover:border-brand-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[15px] font-semibold text-ink">{item.product_name}</h2>
                      {stage ? <Badge tone="blue">{`내 단계 ${stageLabel(stage)}`}</Badge> : null}
                      {item.alcohol ? <Badge tone="amber">만 19세 이상</Badge> : null}
                    </div>
                    {campaignSubName(item.name, item.product_name) ? <p className="mt-0.5 text-[13px] text-ink-2">{item.name}</p> : null}
                    <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
                      <div className="flex gap-1.5">
                        <dt className="text-ink-3">모집 마감</dt>
                        <dd className="tabular text-ink">{item.recruit_deadline ? formatDate(item.recruit_deadline) : '정해지지 않았어요'}</dd>
                      </div>
                      {item.target_influencers ? (
                        <div className="flex gap-1.5">
                          <dt className="text-ink-3">모집 인원</dt>
                          <dd className="tabular text-ink">{formatNumber(item.target_influencers)}명</dd>
                        </div>
                      ) : null}
                    </dl>
                  </div>
                  <ChevronRight className="mt-0.5 size-4 shrink-0 text-ink-3 transition-colors group-hover:text-ink" aria-hidden />
                </Link>
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}

/* ════════════════════════════════════════════════════════════
 * 모집 캠페인 상세 — 제공 내용·일정·가이드를 먼저, 신청은 동의 체크와 버튼 하나
 * ════════════════════════════════════════════════════════════ */

const DETAIL_PAGE = 'mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-10'

export function PublicCampaignDetailPage() {
  const { id = '' } = useParams()
  const q = useQuery({
    queryKey: ['open-campaign', id],
    queryFn: () => api<CampaignDetail>(`/api/public/campaigns/${encodeURIComponent(id)}`),
  })
  const missing = hasStatus(q.error, 404)
  usePageTitle(q.data?.product_name ?? (missing ? '찾을 수 없는 캠페인' : '캠페인 상세'))

  if (q.isPending) {
    return (
      <div className={DETAIL_PAGE}>
        <LoadingBlock label="캠페인을 불러오는 중…" />
      </div>
    )
  }
  if (missing) {
    return (
      <div className={DETAIL_PAGE}>
        <EmptyState
          titleAs="h1"
          illustration="paperStack"
          title="모집이 끝났거나 없는 캠페인이에요"
          description="지금 모집 중인 다른 캠페인을 둘러볼 수 있어요."
          action={
            <LinkButton variant="primary" to="/campaigns">
              모집 캠페인 보기
            </LinkButton>
          }
        />
      </div>
    )
  }
  if (q.isError) {
    return (
      <div className={cn(DETAIL_PAGE, 'space-y-4')}>
        <ErrorAlert error={friendlyError(q.error)} title="캠페인을 불러오지 못했어요" onRetry={() => void q.refetch()} />
        <LinkButton to="/campaigns">모집 캠페인 보기</LinkButton>
      </div>
    )
  }

  const c = q.data
  const tags = campaignHashtags(c.guide_content, null)
  return (
    <div className={DETAIL_PAGE}>
      <Link to="/campaigns" className="inline-flex items-center gap-1 rounded-lg text-[13px] font-medium text-ink-2 hover:text-ink pointer-coarse:py-2">
        <ChevronLeft className="size-4" aria-hidden />
        모집 캠페인
      </Link>
      <header className="sf-rise mt-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[22px] font-semibold tracking-tight text-ink">{c.product_name}</h1>
          {c.alcohol ? <Badge tone="amber">주류 · 만 19세 이상</Badge> : null}
        </div>
        {campaignSubName(c.name, c.product_name) ? <p className="mt-1 text-sm text-ink-2">{c.name}</p> : null}
      </header>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <Card className="sf-rise divide-y divide-line" style={riseStyle(1)}>
          <section className="p-5 sm:p-6" aria-labelledby="detail-offer">
            <h2 id="detail-offer" className="text-[15px] font-semibold text-ink">
              제공 내용
            </h2>
            <p className="mt-1 text-[13px] text-ink-2">선정되면 아래 제품을 보내 드려요.</p>
            <p className="mt-3 text-sm font-medium text-ink">{c.product_name}</p>
            {c.product_url ? (
              <a href={c.product_url} target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex items-center gap-1 text-[13px] font-medium text-link hover:underline pointer-coarse:py-2">
                제품 페이지 보기
                <ExternalLink className="size-3.5" aria-hidden />
                <span className="sr-only">(새 창)</span>
              </a>
            ) : null}
          </section>

          <section className="p-5 sm:p-6" aria-labelledby="detail-schedule">
            <h2 id="detail-schedule" className="text-[15px] font-semibold text-ink">
              일정
            </h2>
            <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
              <div>
                <dt className="text-xs text-ink-2">모집 마감</dt>
                <dd className="tabular mt-0.5 text-sm text-ink">{c.recruit_deadline ? formatDate(c.recruit_deadline) : '정해지지 않았어요'}</dd>
              </div>
              <div>
                <dt className="text-xs text-ink-2">모집 인원</dt>
                <dd className="tabular mt-0.5 text-sm text-ink">{c.target_influencers ? `${formatNumber(c.target_influencers)}명` : '정해지지 않았어요'}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs text-ink-2">진행 순서</dt>
                <dd className="mt-1">
                  <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-ink">
                    {PARTICIPATION_STAGES.map((s, n) => (
                      <li key={s} className="inline-flex items-center gap-1.5">
                        {n > 0 ? <ChevronRight className="size-3.5 text-ink-3" aria-hidden /> : null}
                        {PARTICIPATION_STAGE_LABEL[s]}
                      </li>
                    ))}
                  </ol>
                </dd>
              </div>
            </dl>
          </section>

          <section className="p-5 sm:p-6" aria-labelledby="detail-guide">
            <h2 id="detail-guide" className="text-[15px] font-semibold text-ink">
              가이드
            </h2>
            {c.guide_content ? (
              <GuideText text={c.guide_content} />
            ) : (
              <p className="mt-3 text-sm text-ink-2">아직 등록된 가이드가 없어요.</p>
            )}
            {tags.length > 0 ? (
              <div className="mt-4">
                <p className="text-xs text-ink-2">넣어야 할 해시태그</p>
                <ul className="mt-1.5 flex flex-wrap gap-1.5">
                  {tags.map((t) => (
                    <li key={t}>
                      <Badge>#{t}</Badge>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <p className="mt-4 text-[13px] text-ink-2">게시물에는 {AD_HASHTAGS.map((t) => `#${t}`).join(' 또는 ')} 표시가 꼭 들어가야 해요.</p>
          </section>
        </Card>

        <div className="sf-rise lg:sticky lg:top-6" style={riseStyle(2)}>
          <ApplyPanel campaign={c} />
        </div>
      </div>
    </div>
  )
}

/** 가이드 본문 — 그대로 따라 써야 하는 해시태그(#포근홈 등)는 줄 끝에서 '#'만 남고 갈라지지 않게 한 덩어리로 둡니다. */
function GuideText({ text }: { text: string }) {
  const parts = text.split(/(#[0-9A-Za-z가-힣_]+)/g)
  return (
    <p className="mt-3 whitespace-pre-line break-keep text-sm leading-relaxed text-ink">
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <span key={i} className="whitespace-nowrap">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </p>
  )
}

function ApplyPanel({ campaign }: { campaign: CampaignDetail }) {
  const location = useLocation()
  const here = location.pathname
  const qc = useQueryClient()
  const session = useInfluencerSession()
  const authed = session.data?.authenticated === true
  const me = useQuery({ ...meQuery, enabled: authed })
  const dash = useQuery({ ...dashQuery, enabled: authed })
  const [consent, setConsent] = useState(false)
  const [age, setAge] = useState(false)
  const [followersInput, setFollowersInput] = useState('')
  const [followersError, setFollowersError] = useState<string>()
  const apply = useMutation({
    mutationFn: (followers: number) =>
      api(`/api/influencer/campaigns/${campaign.id}/apply`, { method: 'POST', body: { followers, ad_consent: true, age_confirmed: age } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['inf-dash'] }),
  })
  const alcohol = !!campaign.alcohol
  const knownFollowers = me.data?.followers && me.data.followers > 0 ? me.data.followers : null
  const already = (dash.data?.items ?? []).find((it) => it.campaign_id === campaign.id)

  function submit() {
    if (apply.isPending) return
    let followers = knownFollowers ?? 0
    if (!knownFollowers) {
      const raw = followersInput.replace(/[,\s명]/g, '')
      if (raw && !/^\d+$/.test(raw)) {
        setFollowersError('팔로워 수는 숫자만 입력해 주세요.')
        return
      }
      setFollowersError(undefined)
      followers = Number(raw || 0)
    }
    apply.mutate(followers)
  }

  let body: ReactNode
  if (session.isPending || (authed && (me.isPending || dash.isPending))) {
    body = (
      <div className="space-y-3" aria-hidden>
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-10" />
      </div>
    )
  } else if (apply.isSuccess) {
    body = (
      <div className="space-y-3 text-center">
        <img src={ILLUSTRATIONS.formDone} alt="" width={88} height={88} className="mx-auto size-[88px] object-contain" />
        <p role="status" className="inline-flex items-center justify-center gap-1.5 text-[15px] font-semibold text-ink">
          <DrawCheck className="text-status-success" />
          신청했어요
        </p>
        <p className="text-[13px] leading-relaxed text-ink-2">선정되면 내 캠페인에 다음 할 일이 보여요.</p>
        <LinkButton variant="primary" to="/influencer/dashboard" className="w-full">
          내 캠페인 보기
        </LinkButton>
      </div>
    )
  } else if (!authed) {
    body = (
      <div className="space-y-3">
        <p className="text-[13px] leading-relaxed text-ink-2">인플루언서 계정으로 로그인하면 바로 신청할 수 있어요.</p>
        <LinkButton variant="primary" to={withNext('/influencer/login', here)} className="w-full">
          로그인하고 신청하기
        </LinkButton>
        <p className="text-center text-[13px] text-ink-2">
          처음이라면{' '}
          <Link to={withNext('/influencer/register', here)} className="font-medium text-link hover:underline">
            가입하기
          </Link>
        </p>
      </div>
    )
  } else if (already) {
    body = (
      <div className="space-y-3">
        <p className="text-sm font-medium text-ink">이미 신청했어요</p>
        <p className="text-[13px] text-ink-2">
          지금 단계 <span className="font-medium text-ink">{stageLabel(already.stage)}</span>
        </p>
        <LinkButton variant="primary" to="/influencer/dashboard" className="w-full">
          내 캠페인 보기
        </LinkButton>
      </div>
    )
  } else {
    body = (
      <div className="space-y-4">
        {knownFollowers ? (
          <p className="text-[13px] leading-relaxed text-ink-2">
            팔로워 <span className="tabular font-medium text-ink">{formatNumber(knownFollowers)}명</span>으로 신청해요.{' '}
            <Link to="/influencer/me" className="font-medium text-link hover:underline">
              마이페이지에서 바꾸기
            </Link>
          </p>
        ) : (
          <Field
            label={
              <>
                팔로워 수<span className="sr-only"> (명)</span>
              </>
            }
            htmlFor="apply-followers"
            hint="채널의 팔로워 수를 숫자로 적어 주세요."
            error={followersError}
          >
            <WithUnit unit="명">
              <Input
                id="apply-followers"
                inputMode="numeric"
                autoComplete="off"
                className="tabular pr-10"
                value={followersInput}
                invalid={!!followersError}
                onChange={(e) => setFollowersInput(e.target.value)}
              />
            </WithUnit>
          </Field>
        )}
        <div className="space-y-3">
          <Checkbox label="광고 표시에 동의해요" description="게시물에 #광고 또는 #협찬을 넣어요." checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          {alcohol ? <Checkbox label="만 19세 이상이에요" description="주류 캠페인은 만 19세 이상만 신청할 수 있어요." checked={age} onChange={(e) => setAge(e.target.checked)} /> : null}
        </div>
        <Button variant="primary" className="w-full" disabled={!consent || (alcohol && !age)} loading={apply.isPending} onClick={submit}>
          신청하기
        </Button>
        <ErrorAlert error={friendlyError(apply.error)} title="신청하지 못했어요" />
      </div>
    )
  }

  return (
    <Card className="p-5 sm:p-6">
      <h2 className="text-[15px] font-semibold text-ink">신청</h2>
      <div className="mt-3">{body}</div>
    </Card>
  )
}
