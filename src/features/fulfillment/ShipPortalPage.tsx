/**
 * 배송지 입력 링크 — 선정된 인플루언서가 링크 하나로 배송지를 적고 게시물 주소를 제출합니다. 링크를 가진 사람만 자기 정보를 고칩니다.
 * 화면은 지금 배송 상태를 따릅니다: 보내기 전에는 배송지가 할 일, 보낸 뒤에는 주소를 잠그고 게시물이 할 일.
 * 배송·게시물 상태 색은 공용 SHIPMENT_TONE · POST_TONE(src/components/status.tsx)만 씁니다.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink } from 'lucide-react'
import { SHIPMENT_STATUS_LABEL, type PostStatus, type ShipmentStatus } from '../../../shared/fulfillment'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatFullDateTime } from '@/lib/format'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button, LinkButton } from '@/components/ui/button'
import { DemoBadge, EmptyState, ErrorAlert, LoadingBlock, Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'
import { Swap, riseStyle, useFlash } from '@/components/ui/motion'
import { PrivacyNote } from '@/components/ui/privacy'
import { Badge, Card } from '@/components/ui/surface'
import { POST_TONE, ShipmentStatusBadge } from '@/components/status'
import { friendlyError, hasStatus, normalizePostUrl, postUrlProblem } from '@/features/influencer/parts'
import { deadlineState, missingAutoCheck, postNoteText, postStatusText, shownPostStatus, type AutoCheckFlags } from '@/features/client/postView'

interface PortalNotification {
  id: number
  /** 서버가 내려 주면(address · post_deadline …) 이것으로, 없으면 제목으로 종류를 가립니다. */
  kind?: string | null
  title: string
  body: string
  read_at: string | null
  mail_mode: string | null
}

interface Portal {
  product_name: string
  status: ShipmentStatus
  is_sample: boolean
  recipient_name: string | null
  phone: string | null
  address1: string | null
  address2: string | null
  memo: string | null
  carrier_label: string | null
  tracking_number: string | null
  tracking_url: string | null
  post_deadline: string | null
  overdue: boolean
  events: Array<{ status: string; created_at: string }>
  post: {
    id: number
    url: string
    platform?: string | null
    status: PostStatus
    public_confirmed: boolean
    preview_html: string | null
    check_note: string | null
    rejection_reason: string | null
    submitted_at?: string | null
  } | null
  integrations: { instagram: string; threads: string; youtube: string }
  personal_account_hint: string
  notifications: PortalNotification[]
}

type AddressForm = { recipient_name: string; phone: string; address1: string; address2: string; memo: string }
type AddressKey = keyof AddressForm

/** 바깥 폭은 머리글과 같게(왼쪽 기준선 통일), 안쪽 열만 좁게 */
const PAGE = 'mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-10'
const COLUMN = 'max-w-2xl space-y-4'

/** 보낸 뒤(발송됨·배송 중·배송 완료)에는 주소를 잠급니다 — 이미 보낸 택배와 주소가 달라지지 않게. */
const SENT: ReadonlySet<ShipmentStatus> = new Set<ShipmentStatus>(['shipped', 'in_transit', 'delivered'])
/** 이미 낸 게시물이 확인을 기다리는 상태 — 제출 칸을 접어 둡니다(다시 내라는 뜻으로 읽히지 않게). 게시 확인(approved)은 따로 다룹니다(다시 내기 없음). */
const POST_SETTLED: ReadonlySet<PostStatus> = new Set<PostStatus>(['submitted', 'auto_pass'])

function fromPortal(d: Portal): AddressForm {
  return { recipient_name: d.recipient_name ?? '', phone: d.phone ?? '', address1: d.address1 ?? '', address2: d.address2 ?? '', memo: d.memo ?? '' }
}

function addressProblems(f: AddressForm): Partial<Record<AddressKey, string>> {
  const out: Partial<Record<AddressKey, string>> = {}
  if (!f.recipient_name.trim()) out.recipient_name = '받는 분 이름을 입력해 주세요.'
  if (f.phone.trim().length < 8) out.phone = '휴대폰 번호를 입력해 주세요. 예: 010-1234-5678'
  if (f.address1.trim().length < 5) out.address1 = '주소를 5자 이상 입력해 주세요.'
  return out
}

/** 알림 종류 — 서버의 kind 가 있으면 그대로, 없으면 제목으로 */
function noteKind(n: PortalNotification): 'address' | 'post_deadline' | 'other' {
  if (n.kind === 'address' || n.title === '배송지 입력') return 'address'
  if (n.kind === 'post_deadline' || n.title === '배송이 완료됐어요') return 'post_deadline'
  return 'other'
}

/** 지금 상태와 맞는 알림인지 — 배송지를 이미 넣었는데 '배송지를 입력해 주세요'가 남지 않게. */
function noteMatches(n: PortalNotification, d: Portal): boolean {
  const kind = noteKind(n)
  if (kind === 'address') return d.status === 'address_pending'
  if (kind === 'post_deadline') return d.status === 'delivered' && !d.post
  return true
}

export default function ShipPortalPage() {
  const { token = '' } = useParams()
  const qc = useQueryClient()
  const path = `/api/public/ship/${encodeURIComponent(token)}`
  const q = useQuery({ queryKey: ['ship', token], queryFn: () => api<Portal>(path) })
  const missing = hasStatus(q.error, 404)
  usePageTitle(missing ? '배송지 입력 링크를 열 수 없어요' : '배송지 입력')
  const [draft, setDraft] = useState<AddressForm | null>(null)
  const [problems, setProblems] = useState<Partial<Record<AddressKey, string>>>({})
  const [url, setUrl] = useState('')
  const [postProblem, setPostProblem] = useState<string>()
  const [postOpen, setPostOpen] = useState(false)
  const [savedFlash, flashSaved] = useFlash()
  const [postedFlash, flashPosted] = useFlash()
  const postRef = useRef<HTMLInputElement>(null)
  // 이번에 화면을 열 때 보인 알림 — 읽음으로 남기되, 보는 동안에는 그대로 둡니다.
  const [noteIds, setNoteIds] = useState<number[] | null>(null)
  const save = useMutation({
    mutationFn: (body: AddressForm) => api<Portal>(path + '/address', { method: 'PATCH', body }),
    onSuccess: (next) => {
      qc.setQueryData(['ship', token], next)
      setDraft(null)
      flashSaved()
    },
  })
  const post = useMutation({
    mutationFn: (value: string) => api<Portal>(path + '/posts', { method: 'POST', body: { url: value } }),
    onSuccess: (next) => {
      qc.setQueryData(['ship', token], next)
      setUrl('')
      setPostOpen(false)
      flashPosted()
    },
  })
  const connect = useMutation({
    mutationFn: (provider: 'instagram' | 'threads') => api<{ url: string }>(`${path}/connect/${provider}`),
    onSuccess: (res) => {
      window.location.href = res.url
    },
  })

  const data = q.data
  useEffect(() => {
    if (!data || noteIds !== null) return
    // 읽지 않았고 지금 상태와 맞는 알림만 보여 주고, 연 순간 읽음으로 남깁니다.
    const ids = data.notifications.filter((n) => !n.read_at && noteMatches(n, data)).map((n) => n.id)
    setNoteIds(ids)
    for (const id of ids) void api(`${path}/notifications/${id}/read`, { method: 'POST' }).catch(() => undefined)
  }, [data, noteIds, path])

  if (q.isPending) {
    return (
      <div className={PAGE}>
        <LoadingBlock label="배송지 입력 화면을 불러오는 중…" />
      </div>
    )
  }
  if (missing) {
    // 없는 주소 안내는 카드 없이 한 가지 모양(찾을 수 없는 화면과 같게)
    return (
      <div className={PAGE}>
        <EmptyState
          titleAs="h1"
          illustration="paperStack"
          title="배송지 입력 링크를 열 수 없어요"
          description="링크가 잘못 복사됐거나 더는 쓰지 않는 링크예요. 받은 안내 메일의 링크를 다시 열어 주세요."
          action={
            <LinkButton variant="primary" to="/influencer/dashboard">
              내 캠페인 보기
            </LinkButton>
          }
        />
      </div>
    )
  }
  if (q.isError) {
    return (
      <div className={PAGE}>
        <div className={COLUMN}>
          <ErrorAlert error={friendlyError(q.error)} title="배송지 입력 화면을 불러오지 못했어요" onRetry={() => void q.refetch()} />
          <LinkButton to="/influencer/dashboard">내 캠페인 보기</LinkButton>
        </div>
      </div>
    )
  }

  const d = q.data
  const values = draft ?? fromPortal(d)
  const closed = d.status === 'cancelled' || d.status === 'returned'
  const sent = SENT.has(d.status)
  const locked = closed || sent
  const hasAddress = !!(d.recipient_name || d.address1)
  // 주 버튼은 하나 — 배송 전에는 배송지 저장, 보낸 뒤에는 게시물 주소 제출이 지금 할 일입니다.
  const addressFirst = d.status === 'address_pending' || d.status === 'ready_to_ship'
  const set = (k: AddressKey, v: string) => {
    setDraft({ ...values, [k]: v })
    if (problems[k]) setProblems({ ...problems, [k]: undefined })
  }
  const flags: AutoCheckFlags = { instagram: d.integrations.instagram === 'ready', threads: d.integrations.threads === 'ready', youtube: d.integrations.youtube === 'ready' }
  const missingLinks = (
    [
      ['instagram', '인스타그램'],
      ['threads', '스레드'],
      ['youtube', '유튜브'],
    ] as const
  )
    .filter(([k]) => d.integrations[k] !== 'ready')
    .map(([, label]) => label)
  const shownStatus = d.post ? shownPostStatus(d.post, flags) : null
  const note = d.post ? postNoteText(d.post, flags, 'influencer') : null
  const unlinked = d.post && shownStatus === 'submitted' ? missingAutoCheck(d.post, flags) : null
  const deadline = deadlineState(d)
  // 게시 확인이 끝난 게시물은 다시 낼 수 없습니다(서버도 409로 막음) — 제출 칸과 '다시 내기'를 모두 숨깁니다.
  const postDone = d.post?.status === 'approved'
  // 이미 낸 게시물이 확인을 기다리면 제출 칸을 접고, 다른 주소로 다시 낼 때만 엽니다.
  const postCollapsed = !!d.post && POST_SETTLED.has(d.post.status) && !postOpen
  // 이번에 연 화면에서 보인 알림은 읽음으로 바뀌어도 보는 동안 남기고, 상태가 바뀌면(배송지 저장 등) 바로 내립니다.
  const notes = d.notifications.filter((n) => (noteIds ? noteIds.includes(n.id) : !n.read_at) && noteMatches(n, d))
  // 배송 기록에 지금 상태가 아직 없으면(예: 마이페이지 주소로 바로 채워져 '발송 준비'가 된 경우) 마지막 줄로 지금 상태를 보여 줍니다.
  const lastEvent = d.events[d.events.length - 1]
  const steps: Array<{ status: string; created_at: string | null }> = lastEvent?.status === d.status ? d.events : [...d.events, { status: d.status, created_at: null }]

  function onSaveAddress(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (save.isPending || locked) return
    const found = addressProblems(values)
    setProblems(found)
    const first = (Object.keys(found) as AddressKey[])[0]
    if (first) {
      document.getElementById(`ship-${first}`)?.focus()
      return
    }
    save.mutate(values)
  }

  function onSubmitPost(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (post.isPending) return
    const found = postUrlProblem(url)
    setPostProblem(found ?? undefined)
    if (found) {
      postRef.current?.focus()
      return
    }
    post.mutate(normalizePostUrl(url))
  }

  return (
    <div className={PAGE}>
      <div className={COLUMN}>
        <header className="sf-rise space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-tight text-ink">{d.product_name}</h1>
            {d.is_sample ? <DemoBadge label="샘플" title="가상의 샘플 데이터예요. 실제로 배송되지 않아요." /> : null}
          </div>
          <p className="flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
            배송 상태
            <ShipmentStatusBadge status={d.status} />
          </p>
        </header>

        {notes.map((n) => (
          <Notice key={n.id} tone="info" title={n.title} className="sf-rise">
            {n.body}
            {n.mail_mode === 'demo' ? ' 메일 보내기가 데모라 실제 메일은 보내지 않았어요.' : ''}
          </Notice>
        ))}

        <Card className="sf-rise p-5 sm:p-6" style={riseStyle(1)}>
          {locked ? (
            <section aria-labelledby="ship-address-title">
              <h2 id="ship-address-title" className="text-[15px] font-semibold text-ink">
                배송지
              </h2>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
                {closed ? '취소되거나 반송된 배송이라 주소를 바꿀 수 없어요.' : '이 주소로 보냈어요. 발송된 뒤에는 운영팀에 문의해 주세요.'}
              </p>
              {hasAddress ? (
                <dl className="mt-4 grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[14px]">
                  <dt className="text-ink-2">받는 분</dt>
                  <dd className="text-ink">{d.recipient_name ?? '—'}</dd>
                  <dt className="text-ink-2">휴대폰 번호</dt>
                  <dd className="tabular text-ink">{d.phone ?? '—'}</dd>
                  <dt className="text-ink-2">주소</dt>
                  <dd className="break-keep text-ink">{[d.address1, d.address2].filter(Boolean).join(' ') || '—'}</dd>
                  {d.memo ? (
                    <>
                      <dt className="text-ink-2">요청사항</dt>
                      <dd className="text-ink">{d.memo}</dd>
                    </>
                  ) : null}
                </dl>
              ) : null}
            </section>
          ) : (
            <form noValidate onSubmit={onSaveAddress}>
              <fieldset className="min-w-0">
                <legend className="text-[15px] font-semibold text-ink">배송지</legend>
                <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
                  {d.status === 'ready_to_ship' ? '이 주소로 보낼 예정이에요. 맞는지 확인해 주세요.' : '제품을 받을 주소를 적어 주세요.'}
                </p>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <Field label="받는 분" htmlFor="ship-recipient_name" required error={problems.recipient_name}>
                    <Input id="ship-recipient_name" autoComplete="name" maxLength={40} value={values.recipient_name} invalid={!!problems.recipient_name} onChange={(e) => set('recipient_name', e.target.value)} />
                  </Field>
                  <Field label="휴대폰 번호" htmlFor="ship-phone" required error={problems.phone}>
                    <Input id="ship-phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={20} placeholder="010-0000-0000" value={values.phone} invalid={!!problems.phone} onChange={(e) => set('phone', e.target.value)} />
                  </Field>
                  <Field label="주소" htmlFor="ship-address1" required error={problems.address1} className="sm:col-span-2">
                    <Input id="ship-address1" autoComplete="address-line1" maxLength={200} placeholder="도로명 주소" value={values.address1} invalid={!!problems.address1} onChange={(e) => set('address1', e.target.value)} />
                  </Field>
                  <Field label="상세 주소" htmlFor="ship-address2">
                    <Input id="ship-address2" autoComplete="address-line2" maxLength={200} placeholder="동·호수" value={values.address2} onChange={(e) => set('address2', e.target.value)} />
                  </Field>
                  <Field label="배송 요청사항" htmlFor="ship-memo">
                    <Input id="ship-memo" maxLength={200} placeholder="예: 문 앞에 놓아 주세요" value={values.memo} onChange={(e) => set('memo', e.target.value)} />
                  </Field>
                </div>
                <PrivacyNote className="mt-4">받는 분, 연락처, 주소는 이 캠페인의 제품 발송에만 써요.</PrivacyNote>
                <div className="mt-3 flex flex-wrap items-center justify-end gap-3">
                  <span role="status" className={cn('text-[13px] text-ink-2', !savedFlash && 'sr-only')}>
                    {savedFlash ? '배송지를 저장했어요' : ''}
                  </span>
                  <Button type="submit" variant={addressFirst ? 'primary' : 'outline'} className="max-sm:w-full" loading={save.isPending} success={savedFlash}>
                    배송지 저장
                  </Button>
                </div>
              </fieldset>
              <ErrorAlert error={friendlyError(save.error)} title="배송지를 저장하지 못했어요" className="mt-3" />
            </form>
          )}
        </Card>

        <Card className="sf-rise p-5 sm:p-6" style={riseStyle(2)}>
          <h2 className="text-[15px] font-semibold text-ink">배송 단계</h2>
          <ol className="mt-3 space-y-3">
            {steps.map((ev, i) => (
              <li key={i} className="flex items-start gap-3">
                <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', i === steps.length - 1 ? 'bg-brand-600' : 'bg-slate-300')} aria-hidden />
                <div className="min-w-0">
                  <p className="text-sm text-ink">{SHIPMENT_STATUS_LABEL[ev.status as ShipmentStatus] ?? '상태 바뀜'}</p>
                  <p className="tabular text-xs text-ink-2">{ev.created_at ? formatFullDateTime(ev.created_at) : '지금 상태'}</p>
                </div>
              </li>
            ))}
          </ol>
          {d.carrier_label && d.tracking_number ? (
            <p className="tabular mt-4 text-[13px] text-ink-2">
              {d.carrier_label} · 송장번호 {d.tracking_number}
            </p>
          ) : null}
          {d.tracking_url ? (
            <a className="mt-1 inline-flex items-center gap-1 text-[13px] font-medium text-link hover:underline pointer-coarse:min-h-10" href={d.tracking_url} target="_blank" rel="noreferrer noopener">
              배송 조회
              <ExternalLink className="size-3.5" aria-hidden />
              <span className="sr-only">(새 창)</span>
            </a>
          ) : null}
        </Card>

        <Card className="sf-rise p-5 sm:p-6" style={riseStyle(3)}>
          <h2 className="text-[15px] font-semibold text-ink">게시물</h2>
          {d.post_deadline ? (
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
              <span className="tabular">게시 마감 {formatFullDateTime(d.post_deadline)}</span>
              {/* 마감 전에 낸 게시물은 확인을 기다리는 중일 뿐, 늦은 것이 아닙니다 */}
              {deadline === 'late' ? <Badge tone="amber">마감일이 지났어요</Badge> : null}
              {deadline === 'awaiting_review' ? <span className="text-ink-3">마감 전에 냈어요</span> : null}
            </p>
          ) : null}

          {d.post && shownStatus ? (
            <div className="mt-4 space-y-2 rounded-xl border border-line p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Swap value={`${d.post.id}-${shownStatus}`}>
                  <Badge tone={POST_TONE[shownStatus]}>{postStatusText(d.post, flags)}</Badge>
                </Swap>
                <a href={d.post.url} target="_blank" rel="noreferrer noopener" className="min-w-0 break-all text-[13px] text-link hover:underline">
                  {d.post.url}
                </a>
              </div>
              {note ? <p className="text-[13px] leading-relaxed text-ink-2">{note}</p> : null}
              {d.post.preview_html ? <div className="max-w-full overflow-hidden" dangerouslySetInnerHTML={{ __html: d.post.preview_html.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '') }} /> : null}
              {d.post.rejection_reason ? (
                <Notice tone="warn" title="반려 사유">
                  {d.post.rejection_reason}
                  <span className="mt-1 block">게시물을 고친 뒤 주소를 다시 제출해 주세요.</span>
                </Notice>
              ) : null}
            </div>
          ) : null}

          {postDone ? (
            <p className="mt-4 text-[13px] leading-relaxed text-ink-2">게시 확인이 끝난 게시물이에요. 바꿀 일이 있으면 운영팀에 문의해 주세요.</p>
          ) : postCollapsed ? (
            <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
              <span role="status" className={cn('text-[13px] text-ink-2', !postedFlash && 'sr-only')}>
                {postedFlash ? '게시물 주소를 제출했어요' : ''}
              </span>
              <Button
                variant="outline"
                className="max-sm:w-full"
                aria-expanded={false}
                aria-controls="ship-post-form"
                onClick={() => {
                  setPostOpen(true)
                  window.setTimeout(() => postRef.current?.focus(), 0)
                }}
              >
                다른 주소로 다시 내기
              </Button>
            </div>
          ) : (
            <form id="ship-post-form" noValidate onSubmit={onSubmitPost} className="mt-4 space-y-3">
              <Field label="게시물 주소" htmlFor="ship-post-url" hint="공개로 올린 게시물의 주소를 붙여 넣어 주세요." error={postProblem}>
                <Input
                  ref={postRef}
                  id="ship-post-url"
                  type="url"
                  inputMode="url"
                  autoComplete="url"
                  placeholder="https://"
                  value={url}
                  invalid={!!postProblem}
                  onChange={(e) => {
                    setUrl(e.target.value)
                    if (postProblem) setPostProblem(undefined)
                  }}
                />
              </Field>
              <div className="flex flex-wrap items-center justify-end gap-3">
                <span role="status" className={cn('text-[13px] text-ink-2', !postedFlash && 'sr-only')}>
                  {postedFlash ? '게시물 주소를 제출했어요' : ''}
                </span>
                {postOpen ? (
                  <Button variant="ghost" onClick={() => setPostOpen(false)} disabled={post.isPending}>
                    취소
                  </Button>
                ) : null}
                <Button type="submit" variant={addressFirst ? 'outline' : 'primary'} className="max-sm:w-full" loading={post.isPending} success={postedFlash}>
                  {d.post ? '다시 제출' : '게시물 주소 제출'}
                </Button>
              </div>
              <ErrorAlert error={friendlyError(post.error)} title="게시물 주소를 제출하지 못했어요" />
            </form>
          )}

          <div className="mt-5 space-y-2 border-t border-line pt-4">
            {d.integrations.instagram === 'ready' || d.integrations.threads === 'ready' ? (
              <div className="flex flex-wrap gap-2">
                {d.integrations.instagram === 'ready' ? (
                  <Button variant="outline" size="sm" loading={connect.isPending && connect.variables === 'instagram'} onClick={() => connect.mutate('instagram')}>
                    인스타그램 연결
                  </Button>
                ) : null}
                {d.integrations.threads === 'ready' ? (
                  <Button variant="outline" size="sm" loading={connect.isPending && connect.variables === 'threads'} onClick={() => connect.mutate('threads')}>
                    스레드 연결
                  </Button>
                ) : null}
              </div>
            ) : null}
            {d.integrations.instagram === 'ready' ? <p className="text-[13px] leading-relaxed text-ink-2">{d.personal_account_hint}</p> : null}
            {missingLinks.length > 0 ? (
              <p className="flex flex-wrap items-center gap-2 text-[13px] leading-relaxed text-ink-2">
                <Badge tone="amber">연동 필요</Badge>
                {unlinked ? `${unlinked} 자동 확인은` : `${missingLinks.join('·')} 자동 확인은`} 운영팀이 연결 중이에요. 제출한 주소는 광고주나 운영팀이 직접 확인해요.
              </p>
            ) : null}
            <ErrorAlert error={friendlyError(connect.error)} title="채널을 연결하지 못했어요" />
          </div>
        </Card>
      </div>
    </div>
  )
}
