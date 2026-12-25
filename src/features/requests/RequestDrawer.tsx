/**
 * 요청 상세 서랍 (/admin/requests/:id).
 * 검토 중이면 검토 체크리스트와 하단 고정 수락·반려 버튼, 수락했으면 결과 요약(캠페인·자동화·메일 초안), 반려했으면 사유를 보여 줍니다.
 */
import { useEffect, useRef, type ReactNode } from 'react'
import { Link } from 'react-router'
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Clock3,
  Mail,
  MailX,
  Megaphone,
  Phone,
  ShieldAlert,
  Workflow,
  X,
  XCircle,
} from 'lucide-react'
import { REQUEST_STATUS_LABEL, campaignCode, type EmailTemplate } from '../../../shared/domain'
import type { AutomationJob, CampaignRequest, EmailDraft } from '../../../shared/types'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatDateTime, formatFullDateTime, formatKRW, formatKRWCompact, formatNumber, formatRelative } from '@/lib/format'
import { Button, LinkButton } from '@/components/ui/button'
import { DemoBadge, ErrorAlert, LoadingBlock, Notice, Skeleton } from '@/components/ui/feedback'
import { Divider, KeyValue } from '@/components/ui/surface'
import { Drawer } from '@/components/ui/overlay'
import { EmailStatusBadge, JobStatusBadge, RequestStatusBadge } from '@/components/status'
import { DraftList } from '@/features/emails/DraftList'
import { formatDuration, PER_HEAD_HELP, perHeadBudget, perHeadLevel, useCampaignJobs, useRequestDetail } from './lib'
import { ActivityTimeline, PerHeadBudget, ProductLink, SampleBadge, SectionTitle } from './parts'

export type ReviewOutcome = 'approved' | 'rejected'

const ACCEPT = REQUEST_STATUS_LABEL.approved
const DECLINE = REQUEST_STATUS_LABEL.rejected

export function RequestDrawer({
  rawId,
  onClose,
  onApprove,
  onReject,
  conflictMessage,
  justReviewed,
}: {
  rawId: string | null
  onClose: () => void
  onApprove: (r: CampaignRequest) => void
  onReject: (r: CampaignRequest) => void
  conflictMessage?: string | null
  justReviewed?: ReviewOutcome | null
}) {
  const detail = useRequestDetail(rawId)
  const req = detail.data?.request
  const notFound = detail.error instanceof ApiError && (detail.error.status === 404 || detail.error.status === 400)

  return (
    <Drawer
      open={rawId !== null}
      onClose={onClose}
      width="lg"
      title={req ? req.product_name : detail.isLoading ? '요청 불러오는 중…' : '요청 상세'}
      subtitle={
        req ? (
          <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <span className="tabular font-medium text-ink">{req.code}</span>
            <span aria-hidden>·</span>
            <span>{req.advertiser.company_name}</span>
            <span aria-hidden>·</span>
            <span title={formatFullDateTime(req.created_at)}>{formatRelative(req.created_at)} 접수</span>
            <SampleBadge show={req.advertiser.is_sample} />
          </span>
        ) : undefined
      }
      headerExtra={req ? <RequestStatusBadge status={req.status} /> : undefined}
      footer={req ? <DrawerFooter req={req} drafts={detail.data?.email_drafts ?? []} onApprove={onApprove} onReject={onReject} /> : undefined}
    >
      <div data-autofocus tabIndex={-1} className="space-y-6 px-5 py-5 outline-none focus-visible:shadow-none focus-visible:outline-none">
        {detail.isLoading && <LoadingBlock label="요청을 불러오는 중…" className="py-0" />}
        {detail.error && (
          <div className="space-y-3">
            {/* 없는 요청(404): 제목을 본문에서 되풀이하지 않고, 왜 없는지만 한 줄로(문구 규칙 8-2). 잘못된 형식(400)은 서버 안내 그대로 */}
            <ErrorAlert
              error={detail.error instanceof ApiError && detail.error.status === 404 ? new Error('주소가 바뀌었거나 지워진 요청이에요.') : detail.error}
              title={notFound ? '요청을 찾을 수 없어요' : '요청을 불러오지 못했어요'}
              onRetry={notFound ? undefined : () => detail.refetch()}
            />
            {notFound && (
              <Button variant="outline" size="sm" onClick={onClose}>
                요청 목록으로 돌아가기
              </Button>
            )}
          </div>
        )}
        {req && detail.data && (
          <>
            {conflictMessage && (
              <div role="alert" className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <div className="min-w-0">
                  <p className="font-semibold">이미 처리된 요청이라 처리하지 못했어요</p>
                  <p className="mt-0.5 break-words">{conflictMessage}</p>
                  <p className="mt-1 text-xs text-amber-800">아래는 새로 불러온 최신 상태예요.</p>
                </div>
              </div>
            )}
            <ReviewSummary req={req} drafts={detail.data.email_drafts} justReviewed={justReviewed ?? null} />
            <Divider />
            <RequestInfo req={req} />
            <Divider />
            <AdvertiserInfo req={req} />
            <Divider />
            <section>
              <SectionTitle>요청 내용</SectionTitle>
              {req.message ? (
                <p className="whitespace-pre-wrap rounded-xl bg-slate-50 px-4 py-3 text-sm leading-relaxed text-ink">{req.message}</p>
              ) : (
                <p className="text-[13px] text-ink-2">광고주가 남긴 내용이 없어요.</p>
              )}
            </section>
            <Divider />
            <section>
              <SectionTitle aside={<span className="text-xs text-ink-3">최신순</span>}>활동 기록</SectionTitle>
              <ActivityTimeline items={detail.data.activity} />
            </section>
            <Divider />
            <section>
              <SectionTitle>관련 메일 초안</SectionTitle>
              <DraftList requestId={req.id} emptyText={`이 요청으로 만든 메일 초안이 없어요. ${ACCEPT}하거나 ${DECLINE}하면 안내 메일 초안이 만들어져요.`} />
            </section>
          </>
        )}
      </div>
    </Drawer>
  )
}

function latestDraft(drafts: EmailDraft[], template: EmailTemplate): EmailDraft | null {
  return drafts.filter((d) => d.template === template).sort((a, b) => b.id - a.id)[0] ?? null
}

function DrawerFooter({ req, drafts, onApprove, onReject }: { req: CampaignRequest; drafts: EmailDraft[]; onApprove: (r: CampaignRequest) => void; onReject: (r: CampaignRequest) => void }) {
  if (req.status === 'reviewing') {
    return (
      <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row">
        <Button variant="danger-outline" icon={<X className="size-4" />} onClick={() => onReject(req)} className="sm:min-w-28">
          {DECLINE}하기
        </Button>
        <Button variant="primary" icon={<Check className="size-4" />} onClick={() => onApprove(req)} className="sm:min-w-32">
          {ACCEPT}하기
        </Button>
      </div>
    )
  }
  const draft = latestDraft(drafts, req.status === 'approved' ? 'request_approved' : 'request_rejected')
  return (
    <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row">
      {draft && (
        <LinkButton to={`/admin/emails/${draft.id}`} variant="outline" icon={<Mail className="size-4" />}>
          {draft.status === 'draft' ? '안내 메일 검토하기' : '안내 메일 보기'}
        </LinkButton>
      )}
      {req.status === 'approved' && req.campaign_id && (
        <LinkButton to={`/admin/campaigns/${req.campaign_id}`} variant="primary" icon={<Megaphone className="size-4" />}>
          캠페인 열기
        </LinkButton>
      )}
    </div>
  )
}

/* ── 상태별 요약 패널 ─────────────────────────────────── */

function ReviewSummary({ req, drafts, justReviewed }: { req: CampaignRequest; drafts: EmailDraft[]; justReviewed: ReviewOutcome | null }) {
  if (req.status === 'reviewing') return <ReviewingPanel req={req} />
  if (req.status === 'approved') return <ApprovedPanel req={req} drafts={drafts} just={justReviewed === 'approved'} />
  return <RejectedPanel req={req} drafts={drafts} just={justReviewed === 'rejected'} />
}

type CheckState = 'ok' | 'warn' | 'bad' | 'todo'

function CheckRow({ state, children }: { state: CheckState; children: ReactNode }) {
  const tone = { ok: 'bg-emerald-100 text-emerald-700', warn: 'bg-amber-100 text-amber-800', bad: 'bg-rose-100 text-rose-700', todo: 'bg-white text-ink-3 ring-1 ring-line-strong' }[state]
  const label = { ok: '확인됨', warn: '주의', bad: '문제', todo: '확인 필요' }[state]
  return (
    <li className="flex items-start gap-2 text-[13px] leading-relaxed">
      <span className={cn('mt-0.5 grid size-5 shrink-0 place-items-center rounded-full', tone)} title={label}>
        {state === 'ok' ? <Check className="size-3" aria-hidden /> : state === 'todo' ? <span className="size-1.5 rounded-full bg-current" aria-hidden /> : <span className="text-xs font-semibold leading-none" aria-hidden>!</span>}
        <span className="sr-only">{label}</span>
      </span>
      <span className="min-w-0 text-ink">{children}</span>
    </li>
  )
}

function ReviewingPanel({ req }: { req: CampaignRequest }) {
  const waited = Date.now() - new Date(req.created_at).getTime()
  const perHead = perHeadBudget(req.monthly_budget, req.min_influencers)
  const level = perHeadLevel(perHead)
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-amber-900">
          <Clock3 className="size-4" aria-hidden />
          {REQUEST_STATUS_LABEL.reviewing} · {formatDuration(waited)}째 기다리는 중
        </p>
        <span className="text-xs text-amber-800">먼저 들어온 요청부터 봐 주세요</span>
      </div>
      <ul className="mt-3 space-y-1.5">
        <CheckRow state={level === 'ok' ? 'ok' : level === 'caution' ? 'warn' : 'bad'}>
          인당 예산 <b className="tabular font-semibold">{perHead === null ? '-' : formatKRWCompact(perHead)}</b>
          {level === 'low' && ` · 섭외하기 어려운 수준이에요. 인원 조정을 제안하거나 ${DECLINE} 사유로 안내해 주세요.`}
          {level === 'caution' && ' · 낮은 편이에요. 제품 가격과 함께 확인해 주세요.'}
          {level === 'ok' && ' · 일반적인 수준이에요.'}
        </CheckRow>
        <CheckRow state={req.category ? 'todo' : 'warn'}>
          {req.category ? (
            <>
              카테고리 <b className="font-semibold">{req.category}</b> · 운영 중인 카테고리인지 확인해 주세요.
            </>
          ) : (
            '카테고리를 고르지 않은 요청이에요. 제품 페이지에서 품목을 확인해 주세요.'
          )}
        </CheckRow>
        <CheckRow state="todo">
          제품 정보 확인 ·{' '}
          <ProductLink url={req.product_url} className="font-medium text-brand-700">
            제품 페이지 열기
          </ProductLink>{' '}
          · 가격 <span title={formatKRW(req.price)}>{formatKRWCompact(req.price)}</span>
        </CheckRow>
        <CheckRow state={req.advertiser.email ? 'ok' : 'warn'}>
          {req.advertiser.email
            ? `이메일이 있어 ${ACCEPT}·${DECLINE} 안내 메일 초안이 만들어져요. 메일 화면에서 보내기를 확정해야 나가요.`
            : '이메일이 없어 안내 메일 초안을 만들 수 없어요. 처리한 뒤 연락처로 직접 안내해 주세요.'}
        </CheckRow>
      </ul>
    </section>
  )
}

function ResultRow({ icon, label, children, action }: { icon: ReactNode; label: string; children: ReactNode; action?: ReactNode }) {
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:gap-3">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-white text-ink-2 ring-1 ring-line" aria-hidden>
          {icon}
        </span>
        <div className="min-w-0">
          <p className="text-xs text-ink-2">{label}</p>
          <div className="mt-0.5 text-sm text-ink">{children}</div>
        </div>
      </div>
      {action && <div className="shrink-0 pl-11 sm:pl-0">{action}</div>}
    </li>
  )
}

function ArrowLink({ to, children, tone = 'brand' }: { to: string; children: ReactNode; tone?: 'brand' | 'red' }) {
  return (
    <Link
      to={to}
      className={cn(
        'inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[13px] font-medium',
        tone === 'red' ? 'text-rose-700 hover:bg-rose-50' : 'text-brand-700 hover:bg-brand-50',
      )}
    >
      {children}
      <ArrowRight className="size-3.5" aria-hidden />
    </Link>
  )
}

function jobSummary(jobs: AutomationJob[]) {
  const by = { succeeded: 0, failed: 0, pending: 0, running: 0 }
  for (const j of jobs) by[j.status]++
  return by
}

/** 방금 처리한 결과 안내로 포커스를 옮깁니다. (대화상자를 닫으면 돌아갈 '수락·반려' 버튼이 사라져 포커스가 문서 맨 앞으로 빠지므로) */
function useFocusWhen(active: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!active) return
    const t = window.setTimeout(() => ref.current?.focus({ preventScroll: false }), 0)
    return () => window.clearTimeout(t)
  }, [active])
  return ref
}

function ApprovedPanel({ req, drafts, just }: { req: CampaignRequest; drafts: EmailDraft[]; just: boolean }) {
  const noticeRef = useFocusWhen(just)
  const jobs = useCampaignJobs(req.campaign_id)
  const draft = latestDraft(drafts, 'request_approved')
  const s = jobSummary(jobs.data?.items ?? [])
  return (
    <section className="space-y-3">
      {just && (
        // 서랍에서 처리하면 알림(토스트) 대신 이 안내가 결과를 알려 줍니다. (화면 읽기 프로그램에도 읽히게 status)
        <div role="status" ref={noticeRef} tabIndex={-1} className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-emerald-300">
          <Notice tone="success" title={`${ACCEPT}했어요`}>
            캠페인을 만들고 자동화를 실행했어요.
            {s.failed > 0 && ` 자동화 ${s.failed}건이 실패해 보완한 뒤 다시 실행해야 해요.`}{' '}
            {draft
              ? '안내 메일은 아직 보내지 않았어요. 아래 초안을 검토한 뒤 보내 주세요.'
              : `광고주 이메일이 없어 안내 메일 초안은 만들지 않았어요. 연락처(${req.advertiser.phone})로 직접 안내해 주세요.`}
          </Notice>
        </div>
      )}
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-semibold text-emerald-900">
            <CheckCircle2 className="size-4" aria-hidden />
            {ACCEPT} 결과
          </p>
          <span className="text-xs text-emerald-800" title={formatFullDateTime(req.reviewed_at)}>
            {formatDateTime(req.reviewed_at)} · {req.reviewed_by ?? '운영자'}
          </span>
        </div>
        {req.review_note && (
          <p className="mt-2 rounded-lg bg-white px-3 py-2 text-[13px] text-ink">
            <span className="mr-1.5 text-xs font-medium text-ink-2">검토 메모</span>
            {req.review_note}
          </p>
        )}
        <ul className="mt-3 divide-y divide-emerald-100">
          <ResultRow
            icon={<Megaphone className="size-4" />}
            label="캠페인"
            action={req.campaign_id ? <ArrowLink to={`/admin/campaigns/${req.campaign_id}`}>캠페인 보기</ArrowLink> : undefined}
          >
            {req.campaign_id ? (
              <span>
                <span className="tabular mr-1.5 font-medium">{campaignCode(req.campaign_id)}</span>
                {req.product_name} 시딩 캠페인
              </span>
            ) : (
              <span className="text-ink-2">연결된 캠페인이 없어요.</span>
            )}
          </ResultRow>
          <ResultRow
            icon={<Workflow className="size-4" />}
            label="자동화 (폴더·신청서·가이드·시트)"
            action={
              s.failed > 0 ? (
                <ArrowLink to={`/admin/automation?status=failed&campaign_id=${req.campaign_id}`} tone="red">
                  자동화 실패 {s.failed}건 확인
                </ArrowLink>
              ) : jobs.data?.items.length ? (
                // 이 캠페인의 작업만(전체 상태) — 필터 없이 열면 다른 캠페인의 실패 목록이 보입니다.
                <ArrowLink to={`/admin/automation?status=all&campaign_id=${req.campaign_id}`}>자동화 보기</ArrowLink>
              ) : undefined
            }
          >
            {jobs.isLoading ? (
              <Skeleton className="h-4 w-40" />
            ) : jobs.error ? (
              <span className="text-rose-700">자동화 상태를 불러오지 못했어요.</span>
            ) : jobs.data?.items.length ? (
              <span className="flex flex-wrap items-center gap-1.5">
                {s.succeeded > 0 && <JobChip status="succeeded" n={s.succeeded} />}
                {s.failed > 0 && <JobChip status="failed" n={s.failed} />}
                {s.pending > 0 && <JobChip status="pending" n={s.pending} />}
                {s.running > 0 && <JobChip status="running" n={s.running} />}
                <DemoBadge title="결과물은 데모 주소로만 남는 데모 자동화예요. 실제 외부 서비스에 만들지 않아요." />
              </span>
            ) : (
              <span className="text-ink-2">자동화 작업이 없어요.</span>
            )}
          </ResultRow>
          <MailResultRow req={req} draft={draft} label={`${ACCEPT} 안내 메일`} />
        </ul>
      </div>
    </section>
  )
}

/** 안내 메일(초안) 결과 줄 — 데모로 보낸 메일은 실제로 나간 것처럼 보이지 않게 '데모'로 표시합니다. */
function MailResultRow({ req, draft, label }: { req: CampaignRequest; draft: EmailDraft | null; label: string }) {
  return (
    <ResultRow
      icon={draft ? <Mail className="size-4" /> : <MailX className="size-4" />}
      label={label}
      action={draft ? <ArrowLink to={`/admin/emails/${draft.id}`}>{draft.status === 'draft' ? '검토하고 보내기' : '메일 보기'}</ArrowLink> : undefined}
    >
      {draft ? (
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="tabular">{draft.status === 'draft' ? '초안' : '메일'} #{draft.id}</span>
          <EmailStatusBadge status={draft.status} />
          {draft.status === 'sent' && draft.delivery_mode === 'demo' && <DemoBadge label="데모" title="실제 메일이 아니라 데모로 보낸 기록만 남겼어요." />}
          {draft.status === 'draft' && <span className="text-xs text-ink-2">아직 보내지 않았어요</span>}
          {draft.status === 'failed' && draft.last_error && <span className="basis-full text-xs text-rose-700">{draft.last_error}</span>}
        </span>
      ) : (
        <span className="text-ink-2">광고주 이메일이 없어 초안을 만들지 않았어요. 연락처({req.advertiser.phone})로 직접 안내해 주세요.</span>
      )}
    </ResultRow>
  )
}

function JobChip({ status, n }: { status: AutomationJob['status']; n: number }) {
  return (
    <span className="inline-flex items-center gap-1">
      <JobStatusBadge status={status} />
      <span className="tabular text-[13px] font-semibold text-ink">{n}</span>
    </span>
  )
}

function RejectedPanel({ req, drafts, just }: { req: CampaignRequest; drafts: EmailDraft[]; just: boolean }) {
  const noticeRef = useFocusWhen(just)
  const draft = latestDraft(drafts, 'request_rejected')
  return (
    <section className="space-y-3">
      {just && (
        <div role="status" ref={noticeRef} tabIndex={-1} className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-emerald-300">
          <Notice tone="success" title={`${DECLINE}했어요`}>
            사유가 광고주 진행 현황에 보여요.{' '}
            {draft
              ? '검토 결과 안내 메일은 초안으로만 만들었어요. 메일 화면에서 검토한 뒤 보내 주세요.'
              : `광고주 이메일이 없어 안내 메일 초안은 만들지 않았어요. 연락처(${req.advertiser.phone})로 직접 안내해 주세요.`}
          </Notice>
        </div>
      )}
      <div className="rounded-2xl border border-rose-200 bg-rose-50/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-semibold text-rose-900">
            <XCircle className="size-4" aria-hidden />
            {DECLINE} 사유
            <span className="font-normal text-rose-800">(광고주 화면에 그대로 보여요)</span>
          </p>
          <span className="text-xs text-rose-800" title={formatFullDateTime(req.reviewed_at)}>
            {formatDateTime(req.reviewed_at)} · {req.reviewed_by ?? '운영자'}
          </span>
        </div>
        <blockquote className="mt-2 whitespace-pre-wrap rounded-lg border border-rose-200 bg-white px-3 py-2 text-sm leading-relaxed text-ink">
          {req.rejection_reason}
        </blockquote>
        <ul className="mt-3">
          <MailResultRow req={req} draft={draft} label="검토 결과 안내 메일" />
        </ul>
      </div>
    </section>
  )
}

/* ── 정보 섹션 ────────────────────────────────────────── */

function RequestInfo({ req }: { req: CampaignRequest }) {
  return (
    <section>
      <SectionTitle>요청 정보</SectionTitle>
      <KeyValue
        items={[
          { label: '제품명', value: req.product_name },
          { label: '카테고리', value: req.category ?? <span className="text-ink-3">선택 안 함</span> },
          {
            label: '제품 URL',
            full: true,
            value: (
              <ProductLink url={req.product_url} className="max-w-full text-brand-700">
                {req.product_url}
              </ProductLink>
            ),
          },
          { label: '가격', value: <span className="tabular" title={formatKRW(req.price)}>{formatKRWCompact(req.price)}</span> },
          { label: '희망 콘텐츠 수', value: req.desired_content_count === null ? <span className="text-ink-3">미입력</span> : <span className="tabular">{formatNumber(req.desired_content_count)}건</span> },
          {
            label: '월 예산',
            value: (
              <span className="tabular" title={formatKRW(req.monthly_budget)}>
                {formatKRWCompact(req.monthly_budget)}
              </span>
            ),
          },
          { label: '최소 인플루언서 수', value: <span className="tabular">{formatNumber(req.min_influencers)}명</span> },
          {
            // 식과 기준은 아래 설명에서 한 번만 말합니다(라벨에 같은 식을 되풀이하지 않게)
            label: '인당 예산',
            full: true,
            value: (
              <span className="flex flex-col gap-0.5">
                <PerHeadBudget monthlyBudget={req.monthly_budget} minInfluencers={req.min_influencers} />
                <span className="text-xs text-ink-2">{PER_HEAD_HELP}</span>
              </span>
            ),
          },
          { label: '접수', value: <span title={`${formatFullDateTime(req.created_at)} · ${formatRelative(req.created_at)}`}>{formatDateTime(req.created_at)}</span> },
          { label: '처리', value: req.reviewed_at ? <span title={formatFullDateTime(req.reviewed_at)}>{`${formatDateTime(req.reviewed_at)} · ${req.reviewed_by ?? '운영자'}`}</span> : <span className="text-ink-3">아직 처리하지 않았어요</span> },
        ]}
      />
    </section>
  )
}

function AdvertiserInfo({ req }: { req: CampaignRequest }) {
  const a = req.advertiser
  return (
    <section>
      <SectionTitle aside={a.is_sample ? <SampleBadge show /> : undefined}>광고주 연락처</SectionTitle>
      <KeyValue
        items={[
          { label: '회사·브랜드명', value: a.company_name },
          { label: '담당자', value: a.contact_name },
          {
            label: '연락처',
            value: (
              <a href={`tel:${a.phone.replace(/[^0-9+]/g, '')}`} className="tabular inline-flex items-center gap-1.5 text-brand-700 hover:underline">
                <Phone className="size-3.5" aria-hidden />
                {a.phone}
              </a>
            ),
          },
          {
            label: '이메일 (진행 안내용)',
            value: a.email ? (
              <a href={`mailto:${a.email}`} className="inline-flex items-center gap-1.5 break-all text-brand-700 hover:underline">
                <Mail className="size-3.5 shrink-0" aria-hidden />
                {a.email}
              </a>
            ) : (
              <span className="text-amber-800">없음 · 안내 메일을 보낼 수 없어요</span>
            ),
          },
        ]}
      />
    </section>
  )
}
