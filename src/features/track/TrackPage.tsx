/**
 * 광고주 진행 현황 (/track/:token, 공개 · 조회 전용)
 * 요청(검토 중) → 수락(캠페인 참여 현황) / 반려(사유 + 다시 요청)를 광고주가 링크 하나로 확인합니다.
 * 송장 입력·게시물 확인 같은 작업은 광고주 로그인 화면에서 합니다(이 링크는 아는 사람 누구나 볼 수 있으므로).
 * 내부 메모·연락처는 서버가 내려 주지 않고, 참여 인플루언서 채널은 일부만 보입니다.
 * 로그인한 광고주가 열면 '광고주 로그인' 대신 그 캠페인 화면으로 바로 갑니다.
 */
import { useRef, useState, type ReactNode } from 'react'
import { useLocation, useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowRight, Check, CheckCircle2, Clock3, Copy, ExternalLink, RefreshCw, RotateCcw, Truck, Users, XCircle } from 'lucide-react'
import { stageIndex, type ParticipationStage, type RequestStatus } from '../../../shared/domain'
import type { PublicRequestStatus } from '../../../shared/types'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatDateTime, formatFullDateTime, formatRelative } from '@/lib/format'
import { useMeta } from '@/lib/session'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button, LinkButton } from '@/components/ui/button'
import { DemoBadge, EmptyState, ErrorAlert, ILLUSTRATIONS, LoadingBlock } from '@/components/ui/feedback'
import { CountUp, riseStyle } from '@/components/ui/motion'
import { Card, CardBody, CardHeader } from '@/components/ui/surface'
import { CampaignStatusBadge, RequestStatusBadge, StageBadge, StageDistribution, StageProgress } from '@/components/status'
import { PUBLIC_SESSION_KEY } from '@/components/layout/PublicLayout'
import { ProcessSteps } from '@/features/apply/ProcessSteps'
import { clientDashKey, fetchClientDash } from '@/features/client/clientData'
import { safeHttpUrl } from '@/features/requests/parts'

type Campaign = NonNullable<PublicRequestStatus['campaign']>

export default function TrackPage() {
  const { token = '' } = useParams()
  const location = useLocation()
  const state = location.state as { justSubmitted?: boolean; code?: string } | null
  const justSubmitted = !!state?.justSubmitted

  const query = useQuery({
    queryKey: ['public-request', token],
    queryFn: ({ signal }) => api<PublicRequestStatus>(`/api/public/requests/${encodeURIComponent(token)}`, { signal }),
    // 진행 현황은 1분마다 새로 고칩니다. 없는 요청(404)이면 멈추고, 일시적인 오류(네트워크·서버)는 다음 주기에 다시 시도합니다.
    refetchInterval: (q) => (q.state.error instanceof ApiError && q.state.error.status === 404 ? false : 60_000),
    refetchOnWindowFocus: true,
  })
  const data = query.data
  const missing = !data && query.error instanceof ApiError && query.error.status === 404
  usePageTitle(data ? `${data.code} 진행 현황` : missing ? '요청을 찾을 수 없어요' : '진행 현황')

  if (query.isLoading) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-10">
        <LoadingBlock label="진행 현황 불러오는 중" />
      </div>
    )
  }

  if (query.error && !data) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-12 sm:px-6">
        {missing ? (
          // 없는 주소 안내는 카드 없이 한 가지 모양(찾을 수 없는 화면과 같게)
          <EmptyState
            illustration="paperStack"
            titleAs="h1"
            title="요청을 찾을 수 없어요"
            description="주소가 정확한지 확인해 주세요. 요청을 보낸 뒤 받은 진행 현황 링크로 들어올 수 있어요."
            action={
              <LinkButton to="/apply" variant="primary" icon={<ArrowRight className="size-4" />} className="flex-row-reverse">
                새 캠페인 요청하기
              </LinkButton>
            }
          />
        ) : (
          <ErrorAlert error={query.error} title="진행 현황을 불러오지 못했어요" onRetry={() => query.refetch()} />
        )}
      </div>
    )
  }
  if (!data) return null

  const progress = progressOf(data.status, data.campaign)

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 px-4 py-6 sm:px-6 sm:py-10">
      {justSubmitted && <SubmittedBanner code={state?.code ?? data.code} />}

      <header className="sf-rise flex flex-wrap items-end justify-between gap-3" style={riseStyle(0)}>
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-2">
            <span className="tabular font-medium text-ink">{data.code}</span>
            <span aria-hidden>·</span>
            <span>{data.company_name}</span>
          </p>
          <h1 className="mt-1 text-[24px] font-semibold leading-tight tracking-tight text-ink sm:text-[28px]">{data.product_name}</h1>
          {safeHttpUrl(data.product_url) ? (
            <a href={safeHttpUrl(data.product_url)!} target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex max-w-full items-center gap-1 text-[13px] font-normal text-ink-2 hover:text-ink hover:underline">
              <span className="truncate">{data.product_url}</span>
              <ExternalLink className="size-3.5 shrink-0" aria-hidden />
            </a>
          ) : (
            <p className="mt-1 truncate text-[13px] text-ink-2">{data.product_url}</p>
          )}
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => query.refetch()}
          loading={query.isFetching}
          icon={<RefreshCw className="size-3.5" />}
          title="최신 상태 다시 불러오기"
          className="max-sm:-ml-3"
        >
          {query.dataUpdatedAt ? `${formatDateTime(new Date(query.dataUpdatedAt).toISOString())} 기준` : '새로 고침'}
        </Button>
      </header>

      {query.error && <ErrorAlert error={query.error} title="최신 상태를 불러오지 못했어요" onRetry={() => query.refetch()} />}

      <StatusHero data={data} progress={progress} />

      {data.status !== 'rejected' && (
        <Card className="sf-rise p-4 sm:p-5" style={riseStyle(2)}>
          <p className="mb-3 text-[13px] font-semibold text-ink">
            진행 단계 <span className="font-normal text-ink-2">· simfle 시딩 캠페인은 이 순서로 진행돼요</span>
          </p>
          <ProcessSteps current={progress.step} complete={progress.complete} showDesc={false} />
        </Card>
      )}

      <div className="sf-rise grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]" style={riseStyle(3)}>
        <div className="min-w-0 space-y-5">
          {data.campaign ? (
            <>
              <CampaignCard campaign={data.campaign} />
              <ClientConsoleHint token={token} />
            </>
          ) : data.status === 'reviewing' ? (
            <Card>
              <EmptyState
                compact
                illustration="clipboardList"
                title="수락되면 여기에 참여 현황이 보여요"
                description="캠페인이 열리면 참여 인플루언서별 진행 단계(신청부터 완료까지)를 이 화면에서 볼 수 있어요."
              />
            </Card>
          ) : (
            <RequestFacts data={data} />
          )}
        </div>
        <aside className="min-w-0 space-y-5">
          <Timeline items={data.timeline} />
          {(data.campaign || data.status === 'reviewing') && <RequestFacts data={data} />}
        </aside>
      </div>

      <p className="text-xs leading-relaxed text-ink-3">
        {data.campaign ? '참여 인플루언서 채널은 개인정보 보호를 위해 일부만 보여요. ' : ''}이 링크를 아는 사람은 누구나 진행 현황을 볼 수 있으니 공유할 때 주의해 주세요.
      </p>
    </div>
  )
}

/* ── 현재 단계 계산 ─────────────────────────────────────── */

function reached(campaign: Campaign, stage: ParticipationStage): number {
  const min = stageIndex(stage)
  return (Object.entries(campaign.stage_counts) as Array<[ParticipationStage, number]>)
    .filter(([s]) => s !== 'dropped' && stageIndex(s) >= min)
    .reduce((sum, [, n]) => sum + n, 0)
}

interface Progress {
  /** 0: 요청(검토 중) · 1: 인플루언서 매칭 · 2: 제품 발송 · 3: 콘텐츠 검수. 광고 집행·리포트는 이 화면에서 따라가지 않습니다. */
  step: number
  /** 선정한 참여(중단 제외)가 모두 게시 확인·완료에 이르렀으면 콘텐츠 검수까지 끝난 것으로 그립니다. */
  complete: boolean
}

function progressOf(status: RequestStatus, campaign: PublicRequestStatus['campaign']): Progress {
  if (status !== 'approved' || !campaign) return { step: 0, complete: false }
  const selected = reached(campaign, 'approved')
  if (selected > 0 && reached(campaign, 'upload_confirmed') >= selected) return { step: 3, complete: true }
  if (reached(campaign, 'content_review') > 0) return { step: 3, complete: false }
  if (reached(campaign, 'shipped') > 0) return { step: 2, complete: false }
  return { step: 1, complete: false }
}

/** 수락 뒤 머리 문구 — 지금 단계(매칭 중 · 발송 중 · 검수 중 · 게시 확인 끝)에 맞춥니다. */
function approvedLine(p: Progress): string {
  if (p.complete) return '선정한 인플루언서의 게시 확인이 모두 끝났어요. 인플루언서별 결과는 아래에서 볼 수 있어요.'
  if (p.step === 3) return '인플루언서가 올린 콘텐츠를 검수하고 있어요. 참여 인플루언서의 진행 단계는 아래에서 볼 수 있어요.'
  if (p.step === 2) return '선정한 인플루언서에게 제품을 보내고 있어요. 참여 인플루언서의 진행 단계는 아래에서 볼 수 있어요.'
  return '캠페인이 열려 인플루언서를 매칭하고 있어요. 참여 인플루언서의 진행 단계는 아래에서 볼 수 있어요.'
}

/* ── 접수 완료 ─────────────────────────────────────────── */

function SubmittedBanner({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const url = typeof window !== 'undefined' ? window.location.href : ''

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      toast.success('진행 현황 링크를 복사했어요')
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      inputRef.current?.focus()
      inputRef.current?.select()
      toast.message('주소를 선택했어요. 복사(Ctrl+C 또는 길게 누르기)해 보관해 주세요.')
    }
  }

  return (
    <section role="status" className="sf-rise rounded-2xl border border-line bg-white shadow-card">
      <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:gap-6 sm:p-6">
        <img src={ILLUSTRATIONS.formDone} alt="" width={112} height={112} className="size-24 shrink-0 object-contain sm:size-28" decoding="async" />
        <div className="min-w-0 flex-1">
          <p className="tabular text-xs font-medium text-ink-2">{code} · 접수 완료</p>
          <h2 className="mt-1 text-lg font-semibold text-ink sm:text-xl">요청을 받았어요</h2>
          <p className="mt-1 text-[14px] leading-relaxed text-ink-2">이 링크로 언제든 진행 현황을 볼 수 있어요. 복사해서 보관해 주세요.</p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <label htmlFor="track-link" className="sr-only">
              진행 현황 링크
            </label>
            <input
              id="track-link"
              ref={inputRef}
              readOnly
              value={url}
              onFocus={(e) => e.currentTarget.select()}
              className="h-10 w-full min-w-0 rounded-xl border border-line-strong sm:flex-1 bg-surface px-3 text-[13px] text-ink-2 outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-500/15"
            />
            <Button onClick={copy} variant="outline" size="md" className="h-10" icon={copied ? <Check className="size-4 text-status-success" /> : <Copy className="size-4" />}>
              {copied ? '복사했어요' : '링크 복사'}
            </Button>
          </div>
        </div>
      </div>
    </section>
  )
}

/* ── 상태 머리 ───────────────────────────────────────── */

function StatusHero({ data, progress }: { data: PublicRequestStatus; progress: Progress }) {
  const { data: meta } = useMeta()
  if (data.status === 'reviewing') {
    return (
      <HeroShell tone="amber" icon={<Clock3 className="size-5" />} status={data.status} title="운영팀이 검토하고 있어요">
        보내 주신 제품 정보와 예산·인원을 확인하고 있어요. 검토가 끝나면 이 화면에 결과가 바로 보여요.
        {meta?.mail_mode === 'smtp' && ' 이메일을 남기셨다면 안내 메일도 보내 드려요.'}
        {meta?.mail_mode === 'demo' && (
          // 메일이 데모 발송이면 '메일을 보내 드린다'고 약속하지 않습니다. (과업명세: 모형 기능은 '데모'로 표시)
          <span className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-ink-2">
            <DemoBadge label="메일 데모" title="메일 발송이 데모 모드예요. 실제 메일은 가지 않고 기록만 남아요." />
            지금은 안내 메일이 실제로 가지 않아요. 결과는 이 화면에서 확인해 주세요.
          </span>
        )}
        <span className="mt-2 block text-xs text-ink-2">
          접수 {formatFullDateTime(data.submitted_at)} · {formatRelative(data.submitted_at)}
        </span>
      </HeroShell>
    )
  }
  if (data.status === 'approved') {
    return (
      <HeroShell tone="green" icon={<CheckCircle2 className="size-5" />} status={data.status} title="요청이 수락됐어요">
        {approvedLine(progress)}
        <span className="mt-2 block text-xs text-ink-2">수락 {formatFullDateTime(data.reviewed_at)}</span>
      </HeroShell>
    )
  }
  return (
    <HeroShell tone="red" icon={<XCircle className="size-5" />} status={data.status} title="이번 요청은 진행하기 어려워요">
      운영팀이 검토한 결과예요. 아래 사유를 참고해 조건을 조정해 주시면 다시 검토해 드려요.
      <div className="mt-4 rounded-xl border border-rose-200 bg-white px-4 py-3">
        <p className="text-xs font-semibold text-rose-700">반려 사유</p>
        <p className="mt-1 whitespace-pre-wrap text-[14px] leading-relaxed text-ink">{data.rejection_reason ?? '사유가 적혀 있지 않아요.'}</p>
        {data.reviewed_at && <p className="mt-2 text-xs text-ink-3">검토 {formatFullDateTime(data.reviewed_at)}</p>}
      </div>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        <LinkButton to="/apply" variant="primary" size="lg" icon={<RotateCcw className="size-4" />}>
          조건을 조정해 다시 요청하기
        </LinkButton>
        <span className="text-xs text-ink-2">새 요청으로 접수되고, 이 요청 기록은 그대로 남아요.</span>
      </div>
    </HeroShell>
  )
}

function HeroShell({ tone, icon, status, title, children }: { tone: 'amber' | 'green' | 'red'; icon: ReactNode; status: RequestStatus; title: string; children: ReactNode }) {
  const t = {
    amber: { box: 'border-amber-200 bg-amber-50', icon: 'bg-amber-100 text-amber-800', title: 'text-amber-950' },
    green: { box: 'border-emerald-200 bg-emerald-50', icon: 'bg-emerald-100 text-emerald-800', title: 'text-emerald-950' },
    red: { box: 'border-rose-200 bg-rose-50', icon: 'bg-rose-100 text-rose-800', title: 'text-rose-950' },
  }[tone]
  return (
    <section className={cn('sf-rise rounded-2xl border p-5 sm:p-6', t.box)} style={riseStyle(1)} aria-live="polite">
      <div className="flex items-start gap-4">
        <span className={cn('hidden size-11 shrink-0 place-items-center rounded-xl sm:grid', t.icon)} aria-hidden>
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className={cn('grid size-7 shrink-0 place-items-center rounded-lg sm:hidden [&_svg]:size-4', t.icon)} aria-hidden>
              {icon}
            </span>
            <span className="text-xs font-medium text-ink-2">지금 상태</span>
            <RequestStatusBadge status={status} />
          </div>
          <h2 className={cn('mt-1 text-[19px] font-semibold tracking-tight sm:text-[21px]', t.title)}>{title}</h2>
          <div className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-ink-2">{children}</div>
        </div>
      </div>
    </section>
  )
}

/* ── 캠페인 참여 현황 ─────────────────────────────────── */

function CampaignCard({ campaign }: { campaign: Campaign }) {
  const active = campaign.participants.filter((p) => p.stage !== 'dropped').length
  const dropped = campaign.participants.length - active
  // 참여 단계로 셉니다: '게시 확인' 단계와 그다음 '완료' 단계를 합친 인원(합친 값이라 이름도 합쳐 부릅니다)
  const confirmed = reached(campaign, 'upload_confirmed')
  const pct = campaign.target_influencers > 0 ? Math.min(100, Math.round((active / campaign.target_influencers) * 100)) : 0
  const rows = [...campaign.participants].sort((a, b) => {
    const ia = stageIndex(a.stage)
    const ib = stageIndex(b.stage)
    if (ia !== ib) return ib - ia
    return b.updated_at.localeCompare(a.updated_at)
  })
  return (
    <Card>
      <CardHeader
        icon={<Users className="size-4" />}
        title="캠페인 참여 현황"
        description={campaign.name}
        actions={<CampaignStatusBadge status={campaign.status} />}
      />
      <CardBody className="space-y-5">
        <dl className="grid grid-cols-3 gap-2 sm:gap-3">
          <Metric label="목표 인원" value={campaign.target_influencers} />
          <Metric label="참여 인원" value={active} highlight />
          <Metric label="게시 확인·완료" value={confirmed} />
        </dl>
        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs text-ink-2">
            <span>목표 대비 참여</span>
            <span className="tabular font-medium text-ink">
              {active.toLocaleString('ko-KR')} / {campaign.target_influencers.toLocaleString('ko-KR')}명 ({pct}%)
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="목표 대비 참여 인원">
            <div className="sf-fill h-full w-full rounded-full bg-brand-600" style={{ transform: `scaleX(${pct / 100})` }} />
          </div>
        </div>
        <div>
          <p className="mb-2 text-xs font-medium text-ink-2">단계별 인원</p>
          <StageDistribution counts={campaign.stage_counts} />
        </div>
        <div>
          <p className="mb-1 text-xs font-medium text-ink-2">
            참여 인플루언서 ({active.toLocaleString('ko-KR')}명{dropped > 0 && ` · 중단 ${dropped.toLocaleString('ko-KR')}명 별도`})
          </p>
          {rows.length === 0 ? (
            <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-[13px] text-ink-2">아직 섭외하고 있어요. 참여가 정해지면 여기에 보여요.</p>
          ) : (
            <>
              <div className="hidden grid-cols-[140px_minmax(0,1fr)_96px_104px] gap-x-3 border-b border-line pb-2 pt-1 text-xs font-medium text-ink-3 sm:grid">
                <span>채널</span>
                <span>진행 (신청 → 완료)</span>
                <span>지금 단계</span>
                <span className="text-right">업데이트</span>
              </div>
              <ul className="divide-y divide-line">
                {rows.map((p, i) => (
                  <li key={`${p.alias}-${i}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 py-3 sm:grid-cols-[140px_minmax(0,1fr)_96px_104px]">
                    <span className="truncate font-mono text-[13px] text-ink">{p.alias}</span>
                    <span className="order-3 col-span-2 sm:order-none sm:col-span-1">
                      <StageProgress stage={p.stage} />
                    </span>
                    <span className="justify-self-end sm:justify-self-start">
                      <StageBadge stage={p.stage} />
                    </span>
                    <span className="tabular order-4 col-span-2 whitespace-nowrap text-xs text-ink-3 sm:order-none sm:col-span-1 sm:text-right" title={formatFullDateTime(p.updated_at)}>
                      {formatRelative(p.updated_at)}
                      <span className="sm:hidden"> 업데이트</span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </CardBody>
    </Card>
  )
}

function Metric({ label, value, highlight }: { label: string; value: number; highlight?: boolean }) {
  return (
    <div className={cn('rounded-xl px-3 py-2.5 ring-1 ring-inset', highlight ? 'bg-brand-50 ring-brand-100' : 'bg-slate-50 ring-line')}>
      <dt className="text-xs text-ink-2">{label}</dt>
      <dd className={cn('mt-0.5 text-lg font-semibold tracking-tight', highlight ? 'text-brand-700' : 'text-ink')}>
        <CountUp value={value} />
        {/* 작은 단위 글자에는 음수 자간을 물려주지 않습니다(docs/SIMFLE_UI.md 3장) */}
        <span className="ml-0.5 text-[14px] font-medium tracking-normal text-ink-2">명</span>
      </dd>
    </div>
  )
}

/**
 * 진행 현황 링크는 조회 전용 — 송장 입력은 광고주 화면에서.
 * 이미 로그인한 광고주에게는 로그인 안내 대신 이 캠페인 화면으로 바로 가는 버튼을 보여 줍니다(머리글과 같은 세션 쿼리).
 */
function ClientConsoleHint({ token }: { token: string }) {
  const session = useQuery({
    queryKey: [...PUBLIC_SESSION_KEY, 'client'],
    queryFn: () => api<{ authenticated: boolean }>('/api/client/session'),
    staleTime: 30_000,
  })
  const authed = session.data?.authenticated === true
  const dash = useQuery({ queryKey: clientDashKey, queryFn: fetchClientDash, enabled: authed })
  const mine = dash.data?.requests.find((r) => r.tracking_token === token && r.campaign_id != null)
  const known = !session.isPending && (!authed || !dash.isPending)
  let text = '송장 입력과 게시물 확인은 광고주 화면에서 할 수 있어요.'
  let action: ReactNode = null
  if (known && !authed) {
    action = (
      <LinkButton to="/client/login" variant="outline" size="sm" className="self-start sm:self-auto">
        광고주 로그인
      </LinkButton>
    )
  } else if (known && mine) {
    text = '송장 입력과 게시물 확인은 캠페인 화면에서 해요.'
    action = (
      <LinkButton to={`/client/campaigns/${mine.campaign_id}`} variant="outline" size="sm" icon={<ArrowRight className="size-3.5" />} className="flex-row-reverse self-start sm:self-auto">
        캠페인 화면에서 송장 입력
      </LinkButton>
    )
  } else if (known) {
    text = '이 캠페인의 송장 입력과 게시물 확인은 요청한 광고주 계정에서 할 수 있어요.'
  }
  return (
    <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
      <p className="flex items-start gap-2.5 text-[14px] text-ink-2">
        <Truck className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
        {text}
      </p>
      {action}
    </Card>
  )
}

/* ── 진행 기록 · 요청 정보 ────────────────────────────── */

function Timeline({ items }: { items: PublicRequestStatus['timeline'] }) {
  return (
    <Card>
      <CardHeader title="진행 기록" description="오래된 순" />
      <CardBody>
        <ol className="space-y-4">
          {items.map((t, i) => {
            const last = i === items.length - 1
            return (
              <li key={`${t.at}-${i}`} className="relative flex gap-3">
                {!last && <span className="absolute left-[7px] top-5 h-[calc(100%+2px)] w-px bg-line" aria-hidden />}
                <span className={cn('relative mt-1 size-[15px] shrink-0 rounded-full ring-4', last ? 'bg-brand-600 ring-brand-100' : 'bg-slate-300 ring-slate-100')} aria-hidden />
                <div className="min-w-0">
                  <p className={cn('text-[14px] leading-relaxed', last ? 'font-medium text-ink' : 'text-ink-2')}>{t.message}</p>
                  <time dateTime={t.at} className="text-xs text-ink-3" title={formatFullDateTime(t.at)}>
                    {formatDateTime(t.at)}
                  </time>
                </div>
              </li>
            )
          })}
        </ol>
      </CardBody>
    </Card>
  )
}

function RequestFacts({ data }: { data: PublicRequestStatus }) {
  return (
    <Card>
      <CardHeader title="요청 정보" />
      <CardBody>
        <dl className="space-y-2.5 text-[13px]">
          <Fact label="요청 코드" value={<span className="tabular font-medium">{data.code}</span>} />
          <Fact label="회사·브랜드" value={data.company_name} />
          <Fact label="제품" value={data.product_name} />
          <Fact label="접수" value={formatFullDateTime(data.submitted_at)} />
          <Fact label="검토" value={data.reviewed_at ? formatFullDateTime(data.reviewed_at) : '검토 중'} />
        </dl>
      </CardBody>
    </Card>
  )
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-ink-2">{label}</dt>
      <dd className="min-w-0 text-right text-ink">{value}</dd>
    </div>
  )
}
