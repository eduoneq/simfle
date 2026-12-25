/**
 * 캠페인 배송·게시물 — 운영 콘솔 캠페인 상세의 '배송·게시물·성과' 탭에서만 씁니다.
 * (광고주는 광고주 캠페인 화면의 옆 패널에서, 진행 현황 링크는 보기 전용이라 이 표를 쓰지 않습니다.)
 *  - 처음에는 입력 칸을 보이지 않습니다. '송장 입력'을 누른 줄에만 입력 칸이 열립니다.
 *  - 배송 상태는 shared/fulfillment.ts 의 허용 전이(SHIPMENT_TRANSITIONS)만 고를 수 있습니다.
 *    '발송됨'은 송장을 넣어야 되므로 송장 입력으로만 바뀌고, 취소·반송은 되돌릴 수 없어 한 번 더 묻습니다.
 *  - 게시물 게시 확인·반려는 이 표 아래 '게시물 검수'(PostReview)에서 합니다. 이 표는 상태만 보여 줍니다.
 */
import { useRef, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ChevronDown, ChevronUp, Copy, ExternalLink, PackageCheck, Upload } from 'lucide-react'
import type { ParticipationStage } from '../../../shared/domain'
import {
  CARRIERS,
  POST_STATUS_LABEL,
  SHIPMENT_STATUSES,
  SHIPMENT_STATUS_LABEL,
  SHIPMENT_TRANSITIONS,
  carrierByCode,
  type ShipmentStatus,
} from '../../../shared/fulfillment'
import { josa } from '../../../shared/text'
import { api, errorMessage, fieldErrors } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatDate, formatDateTime, formatFullDateTime } from '@/lib/format'
import { safeHttpUrl } from '@/lib/url'
import { POST_TONE, PostStatusBadge, ShipmentStatusBadge } from '@/components/status'
import { Button } from '@/components/ui/button'
import { DemoBadge, EmptyState, ErrorAlert, LoadingBlock } from '@/components/ui/feedback'
import { Field, Input, Select } from '@/components/ui/form'
import { Swap, useFlash } from '@/components/ui/motion'
import { ConfirmDialog } from '@/components/ui/overlay'
import { Badge, Card, Tabs } from '@/components/ui/surface'
import { useCampaignDetail } from '@/features/campaigns/api'
import { MoreMenu, prettyUrl } from '@/features/campaigns/parts'
import { missingAutoCheck, postNoteText, shownPostStatus, type AutoCheckFlags } from '@/features/client/postView'
import { TRACKING_MESSAGE, trackingProblem } from './tracking'

interface EventItem {
  status: string
  actor: string
  created_at: string
}
interface PostItem {
  id: number
  url: string
  platform?: string | null
  status: keyof typeof POST_STATUS_LABEL
  public_confirmed: boolean
  preview_html: string | null
  check_note: string | null
  like_count: number | null
  comment_count: number | null
  caption: string | null
  rejection_reason: string | null
}
interface Item {
  id: number
  participation_id: number
  status: ShipmentStatus
  carrier: string | null
  carrier_label: string | null
  tracking_number: string | null
  tracking_url: string | null
  post_deadline: string | null
  overdue: boolean
  ship_path: string
  recipient_name: string | null
  phone: string | null
  address1: string | null
  address2: string | null
  memo: string | null
  influencer: { handle: string; display_name: string; is_sample: boolean }
  events: EventItem[]
  post: PostItem | null
  shipped_at: string | null
  delivered_at: string | null
}
interface Payload {
  tracking_label: string
  instagram: boolean
  threads?: boolean
  youtube?: boolean
  items: Item[]
}
interface CsvResult {
  shipped: number
  errors: Array<{ line: number; message: string }>
}

/** 참여 현황(보드·표)에 적힌 게시물 주소와 단계 — 게시물 칸이 참여 현황과 다른 말을 하지 않게 함께 봅니다. */
interface ParticipationPost {
  stage: ParticipationStage
  content_url: string | null
}
/** 게시 확인 이후 단계 — 운영자가 참여 현황에서 주소를 넣고 옮긴 참여자 */
const POSTED_STAGES: ReadonlySet<ParticipationStage> = new Set(['upload_confirmed', 'settled'])
/** 되돌릴 수 없는 상태 — 바꾸기 전에 한 번 더 묻습니다. */
const FINAL: ReadonlySet<ShipmentStatus> = new Set(['cancelled', 'returned'])

/** 운영자 API 주소 — 쿼리 키(['fulfillment', list])는 PostReview 가 ['fulfillment'] 로 함께 새로 고칩니다. */
function paths(campaignId: number) {
  return {
    list: `/api/admin/campaigns/${campaignId}/fulfillment`,
    ship: (id: number) => `/api/admin/shipments/${id}/ship`,
    status: (id: number) => `/api/admin/shipments/${id}`,
    csv: `/api/admin/campaigns/${campaignId}/shipments/csv`,
  }
}

export function FulfillmentBoard({
  campaignId,
  emptyAction,
}: {
  campaignId: number
  /** 배송할 사람이 없을 때 보여 줄 다음 행동 버튼 */
  emptyAction?: ReactNode
}) {
  const qc = useQueryClient()
  const p = paths(campaignId)
  const q = useQuery({ queryKey: ['fulfillment', p.list], queryFn: () => api<Payload>(p.list) })
  // 캠페인 상세 화면이 이미 받아 둔 참여 정보(같은 쿼리 키) — 게시물 기록이 없을 때 참여 현황의 주소를 같이 보여 줍니다.
  const detail = useCampaignDetail(campaignId)
  const byParticipation = new Map<number, ParticipationPost>((detail.data?.participants ?? []).map((pt) => [pt.id, { stage: pt.stage, content_url: pt.content_url }]))
  const [filter, setFilter] = useState<'all' | ShipmentStatus>('all')
  const [confirm, setConfirm] = useState<{ item: Item; status: ShipmentStatus } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const reload = () => qc.invalidateQueries({ queryKey: ['fulfillment', p.list] })

  const status = useMutation({
    mutationFn: (body: { id: number; status: ShipmentStatus }) => api(p.status(body.id), { method: 'PATCH', body: { status: body.status } }),
    onSuccess: (_r, v) => {
      toast.success(`배송 상태를 ${josa(`'${SHIPMENT_STATUS_LABEL[v.status]}'`, '으로/로')} 바꿨어요`)
      setConfirm(null)
      void reload()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const csv = useMutation({
    mutationFn: (text: string) => api<CsvResult>(p.csv, { method: 'POST', body: { csv: text } }),
    onSuccess: (res) => {
      void reload()
      if (res.errors?.length) {
        toast.warning(`송장 ${res.shipped}건을 넣었고 ${res.errors.length}줄은 넣지 못했어요`, {
          description: res.errors
            .slice(0, 3)
            .map((e) => `${e.line}행: ${e.message}`)
            .join('\n'),
        })
      } else toast.success(`송장 ${res.shipped}건을 넣었어요`)
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  if (q.isPending) {
    return (
      <Card className="p-4 sm:p-5">
        <LoadingBlock label="배송 현황을 불러오는 중" className="py-0" />
      </Card>
    )
  }
  if (q.isError) {
    return <ErrorAlert error={q.error} title="배송 현황을 불러오지 못했어요" onRetry={() => void q.refetch()} />
  }

  const all = q.data.items
  const counts = new Map<ShipmentStatus, number>()
  for (const it of all) counts.set(it.status, (counts.get(it.status) ?? 0) + 1)
  const items = filter === 'all' ? all : all.filter((it) => it.status === filter)
  const autoTracking = !q.data.tracking_label.includes('필요')
  const autoFlags: AutoCheckFlags = { instagram: q.data.instagram, threads: q.data.threads, youtube: q.data.youtube }

  return (
    <Card className="p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-ink">배송·게시물</h2>
            <Badge tone={autoTracking ? 'green' : 'amber'}>{autoTracking ? '배송 자동 조회' : '배송 자동 조회 · 연동 필요'}</Badge>
          </div>
          <p className="mt-1 text-[13px] text-ink-2">
            {q.data.instagram ? '공개 게시물의 캡션·해시태그를 자동으로 확인해요.' : '인스타그램 캡션 자동 확인은 연동이 필요해요. 공개 게시물은 미리보기로만 확인해요.'}
          </p>
        </div>
        {all.length > 0 && (
          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              tabIndex={-1}
              aria-hidden
              onChange={async (e) => {
                const file = e.target.files?.[0]
                if (file) csv.mutate(await file.text())
                e.target.value = ''
              }}
            />
            <Button size="sm" variant="outline" icon={<Upload className="size-3.5" />} loading={csv.isPending} onClick={() => fileRef.current?.click()} title="첫 줄에 채널 아이디, 택배사, 송장번호 열 이름이 있어야 해요.">
              송장 CSV 올리기
            </Button>
          </div>
        )}
      </div>

      {all.length === 0 ? (
        <EmptyState compact illustration="parcel" title="아직 배송할 참여자가 없어요" description="참여자를 선정하면 여기에서 배송지와 송장을 관리해요." action={emptyAction} />
      ) : (
        <>
          <Tabs<'all' | ShipmentStatus>
            size="sm"
            className="mt-4"
            aria-label="배송 상태로 거르기"
            value={filter}
            onChange={setFilter}
            items={[
              { key: 'all', label: '전체', count: all.length },
              ...SHIPMENT_STATUSES.filter((s) => counts.get(s)).map((s) => ({ key: s, label: SHIPMENT_STATUS_LABEL[s], count: counts.get(s) })),
            ]}
          />
          <div className="mt-3 hidden grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.4fr)] gap-4 border-b border-line px-1 pb-2 text-xs font-medium text-ink-2 lg:grid" aria-hidden>
            <span>인플루언서</span>
            <span>배송</span>
            <span>송장</span>
            <span>게시물</span>
          </div>
          <ul className="divide-y divide-line" aria-label="배송·게시물 목록">
            {items.map((item) => (
              <ShipmentRow
                key={item.id}
                item={item}
                participation={byParticipation.get(item.participation_id) ?? null}
                autoFlags={autoFlags}
                pathsFor={p}
                onStatus={(s) => (FINAL.has(s) ? setConfirm({ item, status: s }) : status.mutate({ id: item.id, status: s }))}
                statusBusy={status.isPending && status.variables?.id === item.id}
                onShipped={reload}
              />
            ))}
          </ul>
        </>
      )}

      <ConfirmDialog
        open={confirm !== null}
        onClose={() => !status.isPending && setConfirm(null)}
        onConfirm={() => confirm && status.mutate({ id: confirm.item.id, status: confirm.status })}
        loading={status.isPending}
        variant="danger"
        title={confirm ? `배송을 ${josa(`'${SHIPMENT_STATUS_LABEL[confirm.status]}'`, '으로/로')} 바꿀까요?` : ''}
        description={confirm ? `${confirm.item.influencer.display_name}(${confirm.item.influencer.handle}) 님의 배송이에요. 바꾼 뒤에는 다른 상태로 되돌릴 수 없어요.` : undefined}
        confirmLabel={confirm ? `${josa(SHIPMENT_STATUS_LABEL[confirm.status], '으로/로')} 바꾸기` : '바꾸기'}
      />
    </Card>
  )
}

/** 게시물 확인 메모 — 운영자용 문장(게시 확인·반려로 끝난 게시물은 메모 없음). 영문 코드는 보이지 않게 하고, 연동이 없으면 '연동 필요'로 알립니다. */
function PostCheckNote({ post, flags }: { post: PostItem; flags: AutoCheckFlags }) {
  const view = { status: post.status, platform: post.platform, public_confirmed: post.public_confirmed, check_note: post.check_note }
  const text = postNoteText(view, flags, 'admin')
  // 광고주 화면과 같이, 자동 확인 없이 '제출됨'으로 남은 게시물에만 연동 필요를 붙입니다.
  const shown = shownPostStatus(view, flags)
  const unlinked = shown === 'submitted' ? missingAutoCheck(view, flags) : null
  const needsLink = !!unlinked || (shown === 'submitted' && post.check_note === '연동 필요')
  if (!text && !needsLink) return null
  return (
    <div className="space-y-1">
      {needsLink && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
          <Badge tone="amber">연동 필요</Badge>
          {unlinked ? `${unlinked} 자동 확인은 아직 연결 전이에요.` : '자동 확인은 아직 연결 전이에요.'}
        </p>
      )}
      {text && <p className="text-xs text-ink-2">{text}</p>}
    </div>
  )
}

function ShipmentRow({
  item,
  participation,
  autoFlags,
  pathsFor,
  onStatus,
  statusBusy,
  onShipped,
}: {
  item: Item
  participation: ParticipationPost | null
  autoFlags: AutoCheckFlags
  pathsFor: ReturnType<typeof paths>
  onStatus: (s: ShipmentStatus) => void
  statusBusy: boolean
  onShipped: () => void
}) {
  const [open, setOpen] = useState(false)
  const [shipOpen, setShipOpen] = useState(false)
  const next = SHIPMENT_TRANSITIONS[item.status].filter((s) => s !== 'shipped')
  const canShip = item.status === 'ready_to_ship' || item.status === 'shipped'
  const inf = item.influencer
  const detailsId = `ship-details-${item.id}`

  return (
    <li className="grid gap-x-4 gap-y-3 px-1 py-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.4fr)]">
      {/* 인플루언서 + 배송지 */}
      <div className="min-w-0">
        <button
          type="button"
          className="inline-flex max-w-full items-center gap-1 text-left text-sm font-semibold text-ink hover:text-brand-700 pointer-coarse:min-h-10"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="truncate">{inf.display_name}</span>
          {open ? <ChevronUp className="size-4 shrink-0 text-ink-3" aria-hidden /> : <ChevronDown className="size-4 shrink-0 text-ink-3" aria-hidden />}
        </button>
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-ink-2">
          {inf.handle}
          {inf.is_sample && <DemoBadge label="샘플" title="연습용 샘플 데이터예요. 실제 인플루언서가 아니에요." />}
        </p>
        {open && (
          <div id={detailsId} className="sf-pop mt-2 space-y-1 rounded-xl bg-slate-50 p-3 text-xs text-ink-2">
            {item.recipient_name || item.address1 ? (
              <>
                <p className="text-ink">
                  {item.recipient_name} {item.phone}
                </p>
                <p>
                  {item.address1} {item.address2}
                </p>
                {item.memo && <p>메모: {item.memo}</p>}
              </>
            ) : (
              <p>아직 배송지를 받지 못했어요.</p>
            )}
            {item.ship_path && (
              <button
                type="button"
                className="inline-flex items-center gap-1 font-medium text-link hover:underline pointer-coarse:min-h-10"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(`${location.origin}${item.ship_path}`)
                    .then(() => toast.success('배송지 입력 링크를 복사했어요'))
                    .catch(() => toast.error('링크를 복사하지 못했어요. 브라우저 권한을 확인해 주세요.'))
                }}
              >
                <Copy className="size-3.5" aria-hidden />
                배송지 입력 링크 복사
              </button>
            )}
            {item.events.length > 0 && (
              <ol className="mt-2 space-y-0.5 border-t border-line pt-2" aria-label="배송 기록">
                {item.events.map((ev, i) => (
                  <li key={`${ev.created_at}-${i}`}>
                    {SHIPMENT_STATUS_LABEL[ev.status as ShipmentStatus] ?? '상태 변경'} · {ev.actor} · <span title={formatFullDateTime(ev.created_at)}>{formatDateTime(ev.created_at)}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </div>

      {/* 배송 상태 */}
      <div className="min-w-0">
        <p className="mb-1 text-xs text-ink-2 lg:hidden">배송</p>
        <div className="flex flex-wrap items-center gap-2">
          <ShipmentStatusBadge status={item.status} />
          {next.length > 0 && (
            <MoreMenu
              label={`${inf.handle} 배송 상태 바꾸기`}
              triggerText={statusBusy ? '바꾸는 중' : '상태 바꾸기'}
              disabled={statusBusy}
              items={next.map((s) => ({ key: s, label: SHIPMENT_STATUS_LABEL[s], danger: FINAL.has(s), onSelect: () => onStatus(s) }))}
            />
          )}
        </div>
        {item.delivered_at && (
          <p className="mt-1 text-xs text-ink-2" title={formatFullDateTime(item.delivered_at)}>
            배송 완료 {formatDateTime(item.delivered_at)}
          </p>
        )}
        {item.status === 'address_pending' && <p className="mt-1 text-xs text-ink-2">배송지를 받으면 송장을 넣을 수 있어요.</p>}
      </div>

      {/* 송장 */}
      <div className="min-w-0">
        <p className="mb-1 text-xs text-ink-2 lg:hidden">송장</p>
        {item.tracking_number && !shipOpen ? (
          <div className="text-[13px]">
            <p className="text-ink">
              {item.carrier_label ?? carrierByCode(item.carrier)?.label ?? '택배사'} <span className="tabular">{item.tracking_number}</span>
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              {item.tracking_url && (
                <a className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline pointer-coarse:min-h-10" href={item.tracking_url} target="_blank" rel="noreferrer">
                  배송 조회
                  <ExternalLink className="size-3" aria-hidden />
                </a>
              )}
              {item.status === 'shipped' && (
                <Button size="xs" variant="ghost" onClick={() => setShipOpen(true)}>
                  송장 고치기
                </Button>
              )}
            </div>
          </div>
        ) : shipOpen ? (
          <ShipForm item={item} url={pathsFor.ship(item.id)} onDone={() => { setShipOpen(false); onShipped() }} onCancel={() => setShipOpen(false)} />
        ) : canShip ? (
          <Button size="sm" variant="outline" icon={<PackageCheck className="size-4" />} onClick={() => setShipOpen(true)} aria-label={`${inf.handle} 송장 입력`}>
            송장 입력
          </Button>
        ) : (
          <p className="text-[13px] text-ink-3">없음</p>
        )}
      </div>

      {/* 게시물 */}
      <div className="min-w-0">
        <p className="mb-1 text-xs text-ink-2 lg:hidden">게시물</p>
        {item.post ? (
          <div className="space-y-1 text-[13px]">
            <div className="flex flex-wrap items-center gap-2">
              {item.post.public_confirmed && item.post.status === 'submitted' ? (
                <Swap value="public_confirmed">
                  <Badge tone={POST_TONE.auto_pass}>공개 게시물 확인됨</Badge>
                </Swap>
              ) : (
                <PostStatusBadge status={item.post.status} />
              )}
              <PostLink url={item.post.url} />
            </div>
            <PostCheckNote post={item.post} flags={autoFlags} />
            {item.overdue && <p className="text-xs font-semibold text-rose-700">게시 마감 지남</p>}
            {item.post.like_count !== null && (
              <p className="tabular text-xs text-ink-2">
                좋아요 {item.post.like_count.toLocaleString('ko-KR')} · 댓글 {(item.post.comment_count ?? 0).toLocaleString('ko-KR')}
              </p>
            )}
            {item.post.preview_html && (
              <div className="max-w-xs text-xs text-ink-2" dangerouslySetInnerHTML={{ __html: item.post.preview_html.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '') }} />
            )}
            {item.post.rejection_reason && <p className="text-xs text-rose-700">반려 사유: {item.post.rejection_reason}</p>}
            {(item.post.status === 'submitted' || item.post.status === 'auto_pass' || item.post.status === 'auto_fail') && (
              <p className="text-xs text-ink-2">아래 ‘게시물 검수’에서 확인해요.</p>
            )}
            {/* 참여 현황에 다른 주소가 적혀 있으면 숨기지 않고 함께 보여 줍니다(어느 쪽이 맞는지 운영자가 고칠 수 있게). */}
            {participation?.content_url && participation.content_url !== item.post.url && (
              <p className="text-xs text-ink-2">
                참여 현황에 적힌 주소는 달라요: <PostLink url={participation.content_url} text={prettyUrl(participation.content_url)} />
              </p>
            )}
          </div>
        ) : participation?.content_url ? (
          // 인플루언서가 제출한 게시물 기록은 없지만, 운영자가 참여 현황(보드·표·서랍)에서 주소를 넣은 경우 — 같은 주소·같은 단계로 보여 줍니다.
          <div className="space-y-1 text-[13px]">
            <div className="flex flex-wrap items-center gap-2">
              {POSTED_STAGES.has(participation.stage) ? <PostStatusBadge status="approved" /> : <Badge tone="neutral">주소 등록됨</Badge>}
              <PostLink url={participation.content_url} />
            </div>
            <p className="text-xs text-ink-2">운영자가 참여 현황에서 등록한 주소예요.</p>
          </div>
        ) : (
          <p className="text-[13px] text-ink-2">
            미제출
            {item.overdue ? <span className="font-semibold text-rose-700"> · 게시 마감 지남</span> : item.post_deadline ? <span> · 마감 {formatDate(item.post_deadline)}</span> : null}
          </p>
        )}
      </div>
    </li>
  )
}

/** 게시물 주소 링크 — http(s) 주소만 링크로 엽니다. 터치 화면에서는 누르는 높이를 40px 로 넓힙니다. */
function PostLink({ url, text = '게시물 열기' }: { url: string; text?: string }) {
  const safe = safeHttpUrl(url)
  if (!safe) return <span className="break-all text-xs text-ink-2">{url}</span>
  return (
    <a className="inline-flex min-w-0 items-center gap-1 break-all text-xs font-medium text-link hover:underline pointer-coarse:min-h-10" href={safe} target="_blank" rel="noreferrer noopener" title={url}>
      {text}
      <ExternalLink className="size-3 shrink-0" aria-hidden />
    </a>
  )
}

function ShipForm({ item, url, onDone, onCancel }: { item: Item; url: string; onDone: () => void; onCancel: () => void }) {
  const [carrier, setCarrier] = useState(item.carrier ?? CARRIERS[0].code)
  const [tracking, setTracking] = useState(item.tracking_number ?? '')
  const [localError, setLocalError] = useState<string | null>(null)
  const [done, flash] = useFlash(900)
  const ship = useMutation({
    mutationFn: () => api(url, { method: 'POST', body: { carrier, tracking_number: tracking.trim() } }),
    onSuccess: () => {
      toast.success(item.status === 'ready_to_ship' ? `${item.influencer.handle} 제품을 발송했어요` : '송장을 고쳤어요')
      flash()
      window.setTimeout(onDone, 900)
    },
  })
  const fe = fieldErrors(ship.error)
  const trackingError = localError ?? (fe.tracking_number ? TRACKING_MESSAGE : undefined)
  const idBase = `ship-${item.id}`
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (ship.isPending) return
        const problem = trackingProblem(tracking)
        setLocalError(problem)
        if (problem) return
        ship.mutate()
      }}
      noValidate
    >
      {ship.isError && !trackingError && <ErrorAlert error={ship.error} title="송장을 넣지 못했어요" />}
      <Field label="택배사" htmlFor={`${idBase}-carrier`}>
        <Select id={`${idBase}-carrier`} value={carrier} onChange={(e) => setCarrier(e.target.value)}>
          {CARRIERS.map((c) => (
            <option key={c.code} value={c.code}>
              {c.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="송장번호" htmlFor={`${idBase}-no`} required error={trackingError}>
        <Input id={`${idBase}-no`} value={tracking} inputMode="text" autoComplete="off" autoFocus onChange={(e) => {
            setTracking(e.target.value)
            setLocalError(null)
          }} invalid={!!trackingError} />
      </Field>
      <div className={cn('flex flex-wrap gap-2')}>
        <Button type="submit" size="sm" loading={ship.isPending} success={done} disabled={!tracking.trim()}>
          {item.status === 'ready_to_ship' ? '발송하기' : '송장 저장하기'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={ship.isPending}>
          취소
        </Button>
      </div>
    </form>
  )
}
