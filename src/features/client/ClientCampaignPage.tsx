/**
 * 광고주 캠페인 화면 (/client/campaigns/:id)
 *  - 참여자 한 목록: 참여 단계 · 배송 · 게시물. 선정 전 신청자는 그 줄에서 바로 선정합니다.
 *  - 배송이 있는 줄을 누르면 옆 패널(Drawer)에서 송장 입력 · 배송 상태 · 게시물 확인을 합니다(패널을 열기 전 보이는 입력 칸 0).
 *  - 여러 건은 송장 파일(엑셀에서 CSV로 저장한 파일)로 한 번에 넣습니다.
 *  - 배송·게시물 상태 색은 공용 SHIPMENT_TONE · POST_TONE(src/components/status.tsx)만 씁니다.
 */
import { useRef, useState, type ReactNode } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, ChevronRight, Copy, ExternalLink, Upload } from 'lucide-react'
import { PARTICIPATION_STAGE_LABEL, type ParticipationStage } from '../../../shared/domain'
import { CARRIERS, SHIPMENT_STATUS_LABEL, SHIPMENT_TRANSITIONS, type PostStatus, type ShipmentStatus } from '../../../shared/fulfillment'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatDate, formatFullDateTime } from '@/lib/format'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button, LinkButton } from '@/components/ui/button'
import { Field, Input, Select, Textarea } from '@/components/ui/form'
import { DemoBadge, EmptyState, ErrorAlert, LoadingBlock, Notice } from '@/components/ui/feedback'
import { CountUp, Swap, riseStyle, useFlash } from '@/components/ui/motion'
import { Drawer } from '@/components/ui/overlay'
import { Badge, Card, Tabs, type Tone } from '@/components/ui/surface'
import { POST_TONE, ShipmentStatusBadge, StageBadge } from '@/components/status'
import {
  ClientQueryState,
  REVIEWABLE_POST,
  campaignTodos,
  clientCampaignKey,
  clientDashKey,
  copyTrackLink,
  fetchClientCampaign,
  isNotFound,
  useClientDash,
  type ClientCampaignData,
  type ShipmentItem,
} from './clientData'
import { trackingProblem } from '@/features/fulfillment/tracking'
import { daysSince, deadlineState, missingAutoCheck, postNoteText, postStatusText, shownPostStatus, type AutoCheckFlags } from './postView'

type View = 'all' | 'select' | 'ship' | 'posts'
const VIEWS: View[] = ['all', 'select', 'ship', 'posts']

/** 다른 경로(인플루언서 화면)로 제출된 게시물의 검수 상태 → 같은 이름·색(게시물 검수 용어 사전) */
const REVIEW_STATE: Record<string, { label: string; status: PostStatus }> = {
  submitted: { label: '제출됨', status: 'submitted' },
  reviewing: { label: '제출됨', status: 'submitted' },
  approved: { label: '게시 확인', status: 'approved' },
  rejected: { label: '반려', status: 'rejected' },
}

/** 가상 인플루언서 표시 — 용어 사전: 가상의 데이터는 '샘플' */
const SAMPLE_TITLE = '가상의 인플루언서예요. 실제 사람이 아니에요.'

interface Row {
  pid: number
  name: string
  handle: string
  sample: boolean
  stage: ParticipationStage
  ship: ShipmentItem | null
  postLabel: string | null
  postTone: Tone
  /** 게시 확인까지 끝난 게시물(요약 '게시 확인' 숫자의 기준) */
  postApproved: boolean
}

export function ClientCampaignPage() {
  const { id = '' } = useParams()
  const campaignId = /^\d{1,9}$/.test(id) ? Number(id) : NaN
  const valid = Number.isInteger(campaignId) && campaignId > 0
  const qc = useQueryClient()
  const dash = useClientDash()
  const request = dash.data?.requests.find((r) => r.campaign_id === campaignId)
  const q = useQuery({ queryKey: clientCampaignKey(campaignId), queryFn: () => fetchClientCampaign(campaignId), enabled: valid })
  const notFound = !valid || isNotFound(q.error)
  usePageTitle(notFound ? '찾을 수 없는 캠페인' : request?.product_name ? `${request.product_name} 캠페인` : '캠페인')
  const posts = useQuery({
    queryKey: ['client-posts', campaignId],
    queryFn: () => api<{ items: Array<{ id: number; handle: string; review_state: string }> }>(`/api/client/campaigns/${campaignId}/posts`),
    enabled: valid && q.isSuccess,
  })
  const [params, setParams] = useSearchParams()
  const viewParam = params.get('view') as View | null
  const view: View = viewParam && VIEWS.includes(viewParam) ? viewParam : 'all'
  const [openId, setOpenId] = useState<number | null>(null)
  const [picked, setPicked] = useState<{ name: string; ready: boolean } | null>(null)
  const [copied, setCopied] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const setView = (k: View) => {
    const next = new URLSearchParams(params)
    if (k === 'all') next.delete('view')
    else next.set('view', k)
    setParams(next, { replace: true })
  }
  const reload = () => {
    void qc.invalidateQueries({ queryKey: clientCampaignKey(campaignId) })
    void qc.invalidateQueries({ queryKey: ['client-posts', campaignId] })
  }
  const select = useMutation({
    mutationFn: (v: { pid: number; name: string }) => api(`/api/client/participations/${v.pid}/select`, { method: 'POST' }),
    onMutate: () => setPicked(null),
    onSuccess: async (_res, v) => {
      void qc.invalidateQueries({ queryKey: clientDashKey })
      void qc.invalidateQueries({ queryKey: ['client-posts', campaignId] })
      // 새 목록을 받은 뒤에 결과를 알립니다 — 배송지가 바로 채워졌는지(송장 입력 가능), 남은 신청자가 있는지.
      await qc.invalidateQueries({ queryKey: clientCampaignKey(campaignId) })
      const next = qc.getQueryData<ClientCampaignData>(clientCampaignKey(campaignId))
      const ready = next?.items.find((i) => i.participation_id === v.pid)?.status === 'ready_to_ship'
      setPicked({ name: v.name, ready })
      const left = next?.applicants.filter((a) => a.stage === 'applied').length ?? 0
      if (left === 0 && view === 'select') setView(ready ? 'ship' : 'all')
    },
  })
  const csv = useMutation({
    mutationFn: (text: string) => api<{ shipped: number; errors: Array<{ line: number; message: string }> }>(`/api/client/campaigns/${campaignId}/shipments/csv`, { method: 'POST', body: { csv: text } }),
    onSuccess: reload,
  })

  if (notFound) return <CampaignNotFound />
  if (q.error) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <ClientQueryState error={q.error} onRetry={() => q.refetch()} title="캠페인을 불러오지 못했어요" />
      </div>
    )
  }
  if (!q.data) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <LoadingBlock />
      </div>
    )
  }

  const data = q.data
  const flags: AutoCheckFlags = { instagram: data.instagram, threads: data.threads, youtube: data.youtube }
  const fallbackPost = new Map<string, string>()
  for (const p of posts.data?.items ?? []) if (!fallbackPost.has(p.handle)) fallbackPost.set(p.handle, p.review_state)

  const postCell = (ship: ShipmentItem | null, handle: string): Pick<Row, 'postLabel' | 'postTone' | 'postApproved'> => {
    const post = ship?.post
    if (post) return { postLabel: postStatusText(post, flags), postTone: POST_TONE[shownPostStatus(post, flags)], postApproved: post.status === 'approved' }
    const fb = REVIEW_STATE[fallbackPost.get(handle) ?? '']
    return fb ? { postLabel: fb.label, postTone: POST_TONE[fb.status], postApproved: fb.status === 'approved' } : { postLabel: null, postTone: 'neutral', postApproved: false }
  }

  const shipByPid = new Map(data.items.map((i) => [i.participation_id, i]))
  const rows: Row[] = data.applicants.map((a) => {
    const ship = shipByPid.get(a.id) ?? null
    return { pid: a.id, name: a.display_name, handle: a.handle, sample: !!a.is_sample, stage: a.stage, ship, ...postCell(ship, a.handle) }
  })
  // 신청자 목록에 없는 배송(드묾)도 빠뜨리지 않습니다.
  for (const item of data.items) {
    if (rows.some((r) => r.pid === item.participation_id)) continue
    rows.push({
      pid: item.participation_id,
      name: item.influencer.display_name,
      handle: item.influencer.handle,
      sample: item.influencer.is_sample,
      stage: 'approved',
      ship: item,
      ...postCell(item, item.influencer.handle),
    })
  }

  const todos = campaignTodos(data)
  const matches = (r: Row) =>
    view === 'select' ? r.stage === 'applied' : view === 'ship' ? r.ship?.status === 'ready_to_ship' : view === 'posts' ? !!r.ship?.post && REVIEWABLE_POST.has(r.ship.post.status) : true
  const shown = rows.filter(matches)
  const tabs = (
    [
      { key: 'all', label: '전체', count: rows.length },
      { key: 'select', label: '선정할 신청자', count: todos.select },
      { key: 'ship', label: '송장 입력', count: todos.ship },
      { key: 'posts', label: '게시물 확인', count: todos.posts },
    ] as Array<{ key: View; label: string; count: number }>
  ).filter((t) => t.key === 'all' || t.count > 0 || t.key === view)

  // 요약 숫자는 아래 목록과 같은 기록으로 셉니다: 참여 = 선정 뒤 단계(중단 제외), 배송 완료 = 배송 기록, 게시 확인 = 게시 확인한 게시물.
  const joined = rows.filter((r) => r.stage !== 'applied' && r.stage !== 'dropped').length
  const delivered = data.items.filter((i) => i.status === 'delivered').length
  const confirmed = rows.filter((r) => r.postApproved).length
  const open = openId != null ? data.items.find((i) => i.id === openId) ?? null : null
  const manualTracking = data.tracking_sync ? data.tracking_sync === 'manual' : data.tracking_label.includes('필요')

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8 sm:px-6 sm:py-10">
      <header className="sf-rise space-y-2" style={riseStyle(0)}>
        <LinkButton to="/client/dashboard" variant="ghost" size="sm" icon={<ArrowLeft className="size-3.5" />} className="-ml-2">
          광고주 홈
        </LinkButton>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[26px] font-semibold tracking-tight text-ink">{request?.product_name ?? '캠페인'}</h1>
            <p className="mt-1 text-[14px] text-ink-2">참여자를 누르면 배송지·송장·게시물을 한 번에 볼 수 있어요.</p>
          </div>
          {request && (
            <Button
              variant="ghost"
              size="sm"
              className="max-sm:-ml-3 sm:mt-1"
              title="로그인 없이 진행 단계만 볼 수 있는 링크예요. 함께 일하는 분께 보낼 때 써요."
              icon={copied ? <Check className="size-3.5 text-status-success" /> : <Copy className="size-3.5" />}
              onClick={async () => {
                if (await copyTrackLink(request.tracking_token)) {
                  setCopied(true)
                  window.setTimeout(() => setCopied(false), 2000)
                }
              }}
            >
              {copied ? '복사했어요' : '진행 현황 링크 복사'}
            </Button>
          )}
        </div>
      </header>

      <dl className="sf-rise grid grid-cols-3 gap-px overflow-hidden rounded-2xl border border-line bg-line" style={riseStyle(1)}>
        <Stat label="참여 인원" value={joined} unit="명" />
        <Stat label="배송 완료" value={delivered} unit="건" />
        <Stat label="게시 확인" value={confirmed} unit="건" />
      </dl>

      <Card className="sf-rise" style={riseStyle(2)}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
          <Tabs aria-label="참여자 보기" items={tabs} value={view} wrap onChange={setView} />
          <div className="flex flex-wrap items-center gap-2">
            {manualTracking && (
              <span className="flex items-center gap-1.5 text-[13px] text-ink-2">
                배송 자동 조회 <Badge tone="amber">연동 필요</Badge>
              </span>
            )}
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              tabIndex={-1}
              aria-hidden
              onChange={async (e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) csv.mutate(await file.text())
              }}
            />
            <Button variant="outline" size="sm" icon={<Upload className="size-3.5" />} loading={csv.isPending} onClick={() => fileRef.current?.click()} title="엑셀에서 CSV로 저장한 파일 — 첫 줄에 채널 아이디, 택배사, 송장번호 열 이름이 있어야 해요.">
              송장 파일 올리기
            </Button>
          </div>
        </div>

        {(csv.data || csv.error) && (
          <div className="border-b border-line px-4 py-3 sm:px-5">
            <ErrorAlert error={csv.error} title="송장 파일을 읽지 못했어요" />
            {csv.data && (
              <Notice tone={csv.data.errors.length ? 'warn' : 'success'} title={`${csv.data.shipped}건을 발송됨으로 바꿨어요`}>
                {csv.data.errors.length > 0 && (
                  <ul className="mt-1 space-y-0.5">
                    {csv.data.errors.slice(0, 8).map((err) => (
                      <li key={err.line}>
                        {err.line}번째 줄 · {err.message}
                      </li>
                    ))}
                  </ul>
                )}
              </Notice>
            )}
          </div>
        )}
        {(select.error || picked) && (
          <div className="border-b border-line px-4 py-3 sm:px-5">
            <ErrorAlert error={select.error} title="선정하지 못했어요" />
            {picked && (
              <div role="status">
                <Notice tone="success" title={`${picked.name}님을 선정했어요`}>
                  {picked.ready ? (
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      마이페이지 배송지가 있어 바로 송장을 넣을 수 있어요.
                      {view !== 'ship' && (
                        <button type="button" className="inline-flex cursor-pointer items-center font-medium text-link hover:underline pointer-coarse:min-h-10" onClick={() => setView('ship')}>
                          송장 입력 보기
                        </button>
                      )}
                    </span>
                  ) : (
                    '인플루언서가 배송지를 넣으면 송장 입력에 보여요.'
                  )}
                </Notice>
              </div>
            )}
          </div>
        )}

        {rows.length === 0 ? (
          <EmptyState compact illustration="clipboardList" title="아직 신청자가 없어요" description="모집이 시작되면 신청한 인플루언서가 여기에 보여요." action={<LinkButton to="/client/dashboard" variant="outline">광고주 홈으로</LinkButton>} />
        ) : (
          <>
            <div className="hidden grid-cols-[minmax(0,1.4fr)_104px_minmax(0,1.1fr)_minmax(0,1fr)_112px] gap-x-4 border-b border-line bg-slate-50/80 px-5 py-2.5 text-xs font-medium text-ink-2 md:grid">
              <span>인플루언서</span>
              <span>참여 단계</span>
              <span>배송</span>
              <span>게시물</span>
              <span className="sr-only">할 일</span>
            </div>
            {shown.length === 0 ? (
              <div className="flex flex-col items-center gap-3 px-5 py-8 text-center">
                <p className="text-[14px] text-ink-2">이 보기에 해당하는 참여자가 없어요.</p>
                <Button variant="outline" size="sm" onClick={() => setView('all')}>
                  전체 보기
                </Button>
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {shown.map((r) => (
                  <ParticipantRow
                    key={r.pid}
                    row={r}
                    onOpen={r.ship ? () => setOpenId(r.ship!.id) : undefined}
                    selecting={select.isPending && select.variables?.pid === r.pid}
                    selectDisabled={select.isPending}
                    onSelect={() => select.mutate({ pid: r.pid, name: r.name })}
                  />
                ))}
              </ul>
            )}
          </>
        )}
      </Card>

      <p className="text-xs leading-relaxed text-ink-3">
        송장이 여러 건이면 엑셀에서 CSV로 저장한 파일로 한 번에 넣을 수 있어요. 첫 줄에 채널 아이디, 택배사, 송장번호 열 이름이 있어야 해요. 샘플 표시는 가상의 인플루언서예요.
      </p>

      <Drawer
        open={!!open}
        onClose={() => setOpenId(null)}
        width="md"
        title={open ? open.influencer.display_name : ''}
        subtitle={
          open ? (
            <span className="flex flex-wrap items-center gap-2">
              <span>{open.influencer.handle}</span>
              {open.influencer.is_sample && <DemoBadge label="샘플" title={SAMPLE_TITLE} />}
            </span>
          ) : null
        }
      >
        {open && <ShipmentPanel key={open.id} item={open} campaignId={campaignId} flags={flags} onChanged={reload} />}
      </Drawer>
    </div>
  )
}

function Stat({ label, value, unit }: { label: string; value: number; unit: string }) {
  return (
    <div className="bg-white px-4 py-3 sm:px-5 sm:py-4">
      <dt className="text-[13px] text-ink-2">{label}</dt>
      <dd className="mt-1 text-[22px] font-semibold leading-none tracking-tight text-ink">
        <CountUp value={value} />
        {/* 작은 단위 글자에는 음수 자간을 물려주지 않습니다(docs/SIMFLE_UI.md 3장) */}
        <span className="ml-0.5 text-[14px] font-medium tracking-normal text-ink-2">{unit}</span>
      </dd>
    </div>
  )
}

/** 게시물 칸 옆의 마감 표시 — 제때 낸 게시물은 '마감 지남'이 아니라 광고주 '확인 대기'(무채색) */
function DeadlineNote({ ship, hasPost }: { ship: ShipmentItem | null; hasPost: boolean }) {
  if (!ship) return null
  const state = deadlineState(ship)
  if (state === 'late') return hasPost ? <span className="font-medium text-status-danger">마감 지남</span> : null
  if (state === 'awaiting_review') {
    const days = daysSince(ship.post?.submitted_at)
    return <span className="text-ink-3">{days ? `확인 대기 ${days}일째` : '확인 대기'}</span>
  }
  return null
}

function ParticipantRow({
  row,
  onOpen,
  onSelect,
  selecting,
  selectDisabled,
}: {
  row: Row
  onOpen?: () => void
  onSelect: () => void
  selecting: boolean
  selectDisabled: boolean
}) {
  const ship = row.ship
  const late = !!ship && deadlineState(ship) === 'late'
  const cue =
    ship?.status === 'ready_to_ship' ? '송장 입력' : ship?.post && REVIEWABLE_POST.has(ship.post.status) ? '게시물 확인' : null
  const cells = (
    <>
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium text-ink">{row.name}</span>
          {row.sample && <DemoBadge label="샘플" title={SAMPLE_TITLE} />}
        </span>
        <span className="block truncate text-[13px] text-ink-3">{row.handle}</span>
      </span>
      <span className="flex items-center">
        <StageBadge stage={row.stage} />
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-2">
        <span className="text-xs text-ink-3 md:hidden">배송</span>
        {ship ? (
          <>
            <ShipmentStatusBadge status={ship.status} />
            {ship.tracking_number && (
              // 좁은 화면에서는 택배사와 송장번호 사이에서 줄을 바꿔 번호를 끝자리까지 한 덩어리로 보이게, 넓은 화면에서만 한 줄로 자릅니다.
              <span className="tabular min-w-0 text-ink-3 md:truncate" title={`${ship.carrier_label ?? ''} ${ship.tracking_number}`.trim()}>
                {ship.carrier_label ? <span className="whitespace-nowrap">{ship.carrier_label}</span> : null} <span className="whitespace-nowrap">{ship.tracking_number}</span>
              </span>
            )}
          </>
        ) : (
          <span className="text-ink-3">{row.stage === 'applied' ? '선정하면 배송이 열려요' : '—'}</span>
        )}
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
        <span className="text-xs text-ink-3 md:hidden">게시물</span>
        {row.postLabel ? (
          <>
            <Swap value={row.postLabel}>
              <Badge tone={row.postTone}>{row.postLabel}</Badge>
            </Swap>
            <DeadlineNote ship={ship} hasPost />
          </>
        ) : (
          <span className={cn(late ? 'font-medium text-status-danger' : 'text-ink-3')}>{late ? '마감 지남 · 아직 없음' : '아직 없음'}</span>
        )}
      </span>
    </>
  )
  const grid = 'grid grid-cols-2 items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5 md:grid-cols-[minmax(0,1.4fr)_104px_minmax(0,1.1fr)_minmax(0,1fr)_112px] md:py-3.5 [&>*:first-child]:col-span-2 md:[&>*:first-child]:col-span-1'
  if (onOpen) {
    return (
      <li>
        <button
          type="button"
          data-ship-row
          onClick={onOpen}
          aria-label={`${row.name} 배송·게시물 열기`}
          className={cn(grid, 'w-full cursor-pointer text-left transition-colors hover:bg-slate-50 focus-visible:bg-brand-50 focus-visible:outline-none')}
        >
          {cells}
          <span className="flex items-center justify-end gap-1 text-[13px] font-medium">
            {cue && <span className="text-brand-700">{cue}</span>}
            <ChevronRight className="size-4 text-ink-3" aria-hidden />
          </span>
        </button>
      </li>
    )
  }
  return (
    <li className={grid}>
      {cells}
      <span className="flex justify-end">
        {row.stage === 'applied' && (
          <Button size="sm" variant="secondary" loading={selecting} disabled={selectDisabled} onClick={onSelect}>
            선정하기
          </Button>
        )}
      </span>
    </li>
  )
}

/* ── 옆 패널: 송장 · 배송지 · 배송 상태 · 게시물 · 기록 ──────── */

function PanelSection({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="space-y-3 px-5 py-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[14px] font-semibold text-ink">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

function ShipmentPanel({ item, campaignId, flags, onChanged }: { item: ShipmentItem; campaignId: number; flags: AutoCheckFlags; onChanged: () => void }) {
  const qc = useQueryClient()
  const [carrier, setCarrier] = useState(item.carrier ?? CARRIERS[0].code)
  const [tracking, setTracking] = useState(item.tracking_number ?? '')
  const [trackingError, setTrackingError] = useState<string | null>(null)
  const [shipDone, flashShip] = useFlash()
  const nextStatuses = SHIPMENT_TRANSITIONS[item.status].filter((s) => s !== 'shipped')
  const [nextStatus, setNextStatus] = useState<ShipmentStatus | ''>('')
  const [statusDone, flashStatus] = useFlash()
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')

  const changed = () => {
    onChanged()
    void qc.invalidateQueries({ queryKey: clientCampaignKey(campaignId) })
  }
  const ship = useMutation({
    mutationFn: () => api(`/api/client/shipments/${item.id}/ship`, { method: 'POST', body: { carrier, tracking_number: tracking.trim() } }),
    onSuccess: () => {
      flashShip()
      changed()
    },
  })
  const status = useMutation({
    mutationFn: (s: ShipmentStatus) => api(`/api/client/shipments/${item.id}`, { method: 'PATCH', body: { status: s } }),
    onSuccess: () => {
      flashStatus()
      setNextStatus('')
      changed()
    },
  })
  const review = useMutation({
    mutationFn: (body: { decision: 'approved' | 'rejected'; reason?: string }) => api(`/api/client/posts/${item.post!.id}/review`, { method: 'POST', body }),
    onSuccess: () => {
      setRejecting(false)
      changed()
    },
  })

  const canShip = item.status === 'ready_to_ship' || item.status === 'shipped'
  const post = item.post
  const address = [item.address1, item.address2].filter(Boolean).join(' ')
  const deadline = deadlineState(item)
  const shownStatus = post ? shownPostStatus(post, flags) : null
  const note = post ? postNoteText(post, flags, 'client') : null
  // 연동 필요 안내는 자동 확인 없이 '제출됨'으로 남은 게시물에만 — '자동 확인 통과'와 같은 화면에 두지 않습니다.
  const unlinked = post && shownStatus === 'submitted' ? missingAutoCheck(post, flags) : null

  return (
    <div className="divide-y divide-line">
      <PanelSection title="송장" aside={<ShipmentStatusBadge status={item.status} />}>
        {canShip ? (
          <form
            className="space-y-3"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              if (ship.isPending) return
              const problem = trackingProblem(tracking)
              if (problem) {
                setTrackingError(problem)
                return
              }
              setTrackingError(null)
              ship.mutate()
            }}
          >
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
              <Field label="택배사" htmlFor={`ship-carrier-${item.id}`}>
                <Select id={`ship-carrier-${item.id}`} value={carrier} onChange={(e) => setCarrier(e.target.value)}>
                  {CARRIERS.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="송장번호" htmlFor={`ship-tracking-${item.id}`} error={trackingError ?? undefined}>
                <Input
                  id={`ship-tracking-${item.id}`}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="예: 123456789012"
                  value={tracking}
                  invalid={!!trackingError}
                  onChange={(e) => {
                    setTracking(e.target.value)
                    if (trackingError) setTrackingError(null)
                  }}
                />
              </Field>
            </div>
            <ErrorAlert error={ship.error} title="송장을 저장하지 못했어요" />
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" loading={ship.isPending} success={shipDone}>
                송장 저장
              </Button>
              <span className="text-[13px] text-ink-2">{shipDone ? '저장했어요' : item.status === 'ready_to_ship' ? '저장하면 발송됨으로 바뀌어요' : '고친 번호로 다시 저장해요'}</span>
            </div>
          </form>
        ) : item.status === 'address_pending' ? (
          <p className="text-[14px] text-ink-2">인플루언서가 배송지를 넣으면 송장을 입력할 수 있어요.</p>
        ) : item.tracking_number ? (
          <p className="tabular text-[14px] text-ink">
            {item.carrier_label} {item.tracking_number}
          </p>
        ) : (
          <p className="text-[14px] text-ink-2">넣은 송장이 없어요.</p>
        )}
        {item.tracking_url && (
          <a href={item.tracking_url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-[13px] pointer-coarse:min-h-10">
            택배사에서 배송 조회 <ExternalLink className="size-3.5" aria-hidden />
            <span className="sr-only">(새 창)</span>
          </a>
        )}
      </PanelSection>

      <PanelSection title="배송지">
        {item.recipient_name || address ? (
          <dl className="grid grid-cols-[72px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[14px]">
            <dt className="text-ink-2">받는 분</dt>
            <dd className="text-ink">{item.recipient_name ?? '—'}</dd>
            <dt className="text-ink-2">연락처</dt>
            <dd className="tabular text-ink">{item.phone ?? '—'}</dd>
            <dt className="text-ink-2">주소</dt>
            <dd className="text-ink">{address || '—'}</dd>
            {item.memo && (
              <>
                <dt className="text-ink-2">메모</dt>
                <dd className="text-ink">{item.memo}</dd>
              </>
            )}
          </dl>
        ) : (
          <p className="text-[14px] text-ink-2">아직 받은 배송지가 없어요.</p>
        )}
      </PanelSection>

      {nextStatuses.length > 0 && (
        <PanelSection title="배송 상태 바꾸기">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="다음 상태" htmlFor={`ship-status-${item.id}`} className="min-w-40 flex-1">
              <Select id={`ship-status-${item.id}`} value={nextStatus} onChange={(e) => setNextStatus(e.target.value as ShipmentStatus | '')}>
                <option value="">고르기</option>
                {nextStatuses.map((s) => (
                  <option key={s} value={s}>
                    {SHIPMENT_STATUS_LABEL[s]}
                  </option>
                ))}
              </Select>
            </Field>
            <Button variant="outline" loading={status.isPending} success={statusDone} disabled={!nextStatus} onClick={() => nextStatus && status.mutate(nextStatus)}>
              상태 바꾸기
            </Button>
          </div>
          <ErrorAlert error={status.error} title="상태를 바꾸지 못했어요" />
        </PanelSection>
      )}

      <PanelSection
        title="게시물"
        aside={
          post && shownStatus ? (
            <Swap value={`${post.id}-${shownStatus}`}>
              <Badge tone={POST_TONE[shownStatus]}>{postStatusText(post, flags)}</Badge>
            </Swap>
          ) : null
        }
      >
        {post ? (
          <div className="space-y-3 text-[14px]">
            <a href={post.url} target="_blank" rel="noreferrer noopener" className="inline-flex max-w-full items-center gap-1 pointer-coarse:min-h-10">
              <span className="truncate">게시물 열기</span>
              <ExternalLink className="size-3.5 shrink-0" aria-hidden />
              <span className="sr-only">(새 창)</span>
            </a>
            {item.post_deadline && (
              <p className="tabular text-[13px] text-ink-2">
                마감 {formatDate(item.post_deadline)}
                {post.submitted_at && <> · 제출 {formatDate(post.submitted_at)}</>}
                {deadline === 'awaiting_review' && <span className="text-ink-3"> · 마감 전에 냈어요</span>}
                {deadline === 'late' && <span className="font-medium text-status-danger"> · 마감 지남</span>}
              </p>
            )}
            {note && <p className="text-[13px] leading-relaxed text-ink-2">{note}</p>}
            {post.like_count !== null && shownStatus === post.status && (
              <p className="tabular text-[13px] text-ink-2">
                좋아요 {post.like_count.toLocaleString('ko-KR')} · 댓글 {(post.comment_count ?? 0).toLocaleString('ko-KR')}
              </p>
            )}
            {unlinked && (
              <p className="flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
                <Badge tone="amber">연동 필요</Badge>
                {unlinked} 자동 확인은 운영팀이 연결 중이에요. 게시물을 열어 직접 확인해 주세요.
              </p>
            )}
            {post.rejection_reason && <p className="text-[13px] text-status-danger">반려 사유: {post.rejection_reason}</p>}
            {REVIEWABLE_POST.has(post.status) &&
              (rejecting ? (
                <div className="space-y-2">
                  <Field label="반려 사유" htmlFor={`post-reason-${post.id}`} hint="인플루언서에게 그대로 보여요">
                    <Textarea id={`post-reason-${post.id}`} rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
                  </Field>
                  <div className="flex gap-2">
                    <Button variant="danger-outline" loading={review.isPending} onClick={() => review.mutate({ decision: 'rejected', reason })}>
                      반려 보내기
                    </Button>
                    <Button variant="ghost" onClick={() => setRejecting(false)} disabled={review.isPending}>
                      취소
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex gap-2">
                  <Button variant="secondary" loading={review.isPending} onClick={() => review.mutate({ decision: 'approved' })}>
                    게시 확인
                  </Button>
                  <Button variant="outline" onClick={() => setRejecting(true)} disabled={review.isPending}>
                    반려하기
                  </Button>
                </div>
              ))}
            <ErrorAlert error={review.error} title="게시물 결과를 남기지 못했어요" />
          </div>
        ) : (
          <p className="text-[14px] text-ink-2">
            아직 받은 게시물이 없어요.
            {item.post_deadline && <span className={cn('ml-1', deadline === 'late' && 'font-medium text-status-danger')}>마감 {formatDate(item.post_deadline)}{deadline === 'late' ? ' · 마감 지남' : ''}</span>}
          </p>
        )}
      </PanelSection>

      {item.events.length > 0 && (
        <PanelSection title="배송 기록">
          <ol className="space-y-1.5 text-[13px]">
            {item.events.map((ev, i) => (
              <li key={`${ev.created_at}-${i}`} className="flex justify-between gap-3">
                <span className="text-ink">{SHIPMENT_STATUS_LABEL[ev.status as ShipmentStatus] ?? PARTICIPATION_STAGE_LABEL[ev.status as ParticipationStage] ?? '상태 변경'}</span>
                <time dateTime={ev.created_at} className="tabular shrink-0 text-ink-3">
                  {formatFullDateTime(ev.created_at)}
                </time>
              </li>
            ))}
          </ol>
        </PanelSection>
      )}
    </div>
  )
}

function CampaignNotFound() {
  // 없는 주소 안내는 카드 없이 한 가지 모양(찾을 수 없는 화면과 같게)
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-12 sm:px-6">
      <EmptyState
        titleAs="h1"
        illustration="paperStack"
        title="없는 캠페인이에요"
        description="주소가 바뀌었거나 이 계정에서 볼 수 없는 캠페인이에요."
        action={
          <LinkButton to="/client/dashboard" variant="primary">
            광고주 홈으로
          </LinkButton>
        }
      />
    </div>
  )
}
