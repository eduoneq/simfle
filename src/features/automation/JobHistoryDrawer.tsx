/**
 * 자동화 작업 실행 기록 서랍 — Refyn 상세 패널 구성.
 * 작업 요약(상태·실패 사유·고칠 곳) → 실행 조건 → 실패 연습(데모) → 실행 기록 타임라인(시도마다 성공/실패·사유·결과물·실행 주체·시각).
 * 재실행·실행 버튼은 아래 고정 영역에 있습니다.
 */
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { ArrowRight, CheckCircle2, CircleDashed, Clock3, Megaphone, XCircle } from 'lucide-react'
import type { AutomationJobCampaign, AutomationJobItem } from '../../../shared/automation'
import { JOB_STATUS_LABEL, JOB_TYPE_DESCRIPTION, JOB_TYPE_LABEL } from '../../../shared/domain'
import type { AutomationRun } from '../../../shared/types'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatDate, formatDateTime, formatFullDateTime, formatRelative } from '@/lib/format'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button, LinkButton } from '@/components/ui/button'
import { DemoBadge, EmptyState, ErrorAlert, LoadingBlock } from '@/components/ui/feedback'
import { Swap, Waveform } from '@/components/ui/motion'
import { Drawer } from '@/components/ui/overlay'
import { JobStatusBadge } from '@/components/status'
import { useJobDetail, useJobRunner, useRunningJobIds, useSimulateFailure } from './api'
import {
  ActorBadge,
  DemoOutput,
  JOB_REQUIREMENT,
  JobTypeIcon,
  PrecheckHint,
  RunButton,
  SimulateBadge,
  Switch,
  campaignAutomationHref,
  campaignInfoHref,
  formatElapsed,
  isCampaignField,
} from './parts'

export function JobHistoryDrawer({
  jobId,
  onClose,
  onJobUpdated,
}: {
  jobId: number | null
  onClose: () => void
  /** 서랍에서 실행·재실행한 결과 (목록에서 바뀐 행을 잠시 남겨 둘 때 씁니다) */
  onJobUpdated?: (job: AutomationJobItem) => void
}) {
  const detail = useJobDetail(jobId)
  const runner = useJobRunner({ onDone: (job) => onJobUpdated?.(job) })
  const runningIds = useRunningJobIds()
  const job = detail.data?.job
  const notFound = detail.error instanceof ApiError && (detail.error.status === 404 || detail.error.status === 400)
  const running = job ? runningIds.has(job.id) || job.status === 'running' : false
  // 서랍이 열려 있는 동안 탭 제목도 서랍 이름으로(닫으면 이전 제목으로 돌아갑니다).
  usePageTitle(jobId === null ? null : job ? `${JOB_TYPE_LABEL[job.type]} 작업 기록` : '작업 기록')

  return (
    <Drawer
      open={jobId !== null}
      onClose={onClose}
      width="lg"
      title={job ? `${JOB_TYPE_LABEL[job.type]} 작업 기록` : '작업 기록'}
      subtitle={
        job ? (
          <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <span className="font-medium text-ink">{job.company_name}</span>
            <span aria-hidden>·</span>
            <Link to={campaignAutomationHref(job.campaign_id)} className="hover:text-brand-700 hover:underline">
              {job.campaign_name}
            </Link>
            <span aria-hidden>·</span>
            <span className="tabular">{job.campaign_code}</span>
          </span>
        ) : undefined
      }
      headerExtra={
        job ? (
          <Swap value={job.status}>
            <JobStatusBadge status={job.status} />
          </Swap>
        ) : undefined
      }
      footer={
        job ? (
          <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row">
            <LinkButton to={campaignAutomationHref(job.campaign_id)} variant="outline" icon={<Megaphone className="size-4" />}>
              캠페인 열기
            </LinkButton>
            {(job.status === 'failed' || job.status === 'pending' || running) && (
              <RunButton job={job} running={running} onRun={(v) => runner.mutate(v)} size="md" className="sm:min-w-32" emphasize />
            )}
          </div>
        ) : undefined
      }
    >
      <div data-autofocus tabIndex={-1} className="space-y-6 px-5 py-5 outline-none">
        {detail.isLoading && <LoadingBlock label="작업 기록을 불러오는 중…" className="py-0" />}
        {detail.error &&
          (notFound ? (
            // 404 는 다시 시도하지 않으므로(main.tsx) 바로 안내와 돌아갈 버튼이 보입니다.
            <EmptyState
              compact
              illustration="paperStack"
              title="이 작업을 찾을 수 없어요"
              description="지워졌거나 주소가 잘못됐어요."
              action={
                <Button variant="outline" size="sm" onClick={onClose}>
                  목록으로 돌아가기
                </Button>
              }
            />
          ) : (
            <ErrorAlert error={detail.error} title="작업 기록을 불러오지 못했어요" onRetry={() => void detail.refetch()} />
          ))}
        {job && detail.data && (
          <>
            <StatusPanel job={job} running={running} />
            <JobMeta job={job} />
            <section>
              <SectionTitle aside={<span className="text-xs text-ink-3">최신 시도부터 · {detail.data.runs.length}건</span>}>실행 기록</SectionTitle>
              <RunTimeline runs={detail.data.runs} running={running} />
            </section>
            <Requirement job={job} campaign={detail.data.campaign} />
            <SimulateSection job={job} />
          </>
        )}
      </div>
    </Drawer>
  )
}

function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-2">
      <h3 className="text-[13px] font-semibold text-ink">{children}</h3>
      {aside}
    </div>
  )
}

/* ── 작업 정보 (한 줄 설명 + 시도·마지막 실행·실행 방식) ── */

function JobMeta({ job }: { job: AutomationJobItem }) {
  return (
    <section className="rounded-xl border border-line">
      <div className="flex items-start gap-3 border-b border-line px-4 py-3">
        <JobTypeIcon type={job.type} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-semibold text-ink">{JOB_TYPE_LABEL[job.type]}</p>
          <p className="mt-0.5 text-[12.5px] text-ink-2">{JOB_TYPE_DESCRIPTION[job.type]}</p>
        </div>
      </div>
      <dl className="grid grid-cols-3 divide-x divide-line text-center">
        <div className="px-2 py-2.5">
          <dt className="text-xs text-ink-2">시도 횟수</dt>
          <dd className="tabular mt-0.5 text-[14px] font-semibold text-ink">{job.attempts}회</dd>
        </div>
        <div className="px-2 py-2.5">
          <dt className="text-xs text-ink-2">마지막 실행</dt>
          <dd className="mt-0.5 text-[13px] font-medium text-ink" title={job.last_run_at ? formatFullDateTime(job.last_run_at) : undefined}>
            {job.last_run_at ? formatRelative(job.last_run_at) : '실행 전'}
          </dd>
        </div>
        <div className="px-2 py-2.5">
          <dt className="text-xs text-ink-2">실행 방식</dt>
          <dd className="mt-1 flex items-center justify-center">
            <DemoBadge label="데모 실행" title="외부 서비스 대신 데모 실행이 조건을 확인하고 데모 결과물을 만들어요." />
          </dd>
        </div>
      </dl>
    </section>
  )
}

/* ── 상태 요약 ─────────────────────────────────────────── */

function StatusPanel({ job, running }: { job: AutomationJobItem; running: boolean }) {
  if (running) {
    return (
      <div className="flex items-center gap-4 rounded-2xl border border-brand-200 bg-brand-50 p-4">
        <Waveform bars={14} tone="brand" className="h-6 shrink-0" label={JOB_STATUS_LABEL.running} />
        <div>
          <p className="text-sm font-semibold text-brand-900">{JOB_STATUS_LABEL.running}이에요</p>
          <p className="mt-0.5 text-[13px] text-brand-900">결과가 나오면 상태와 실행 기록이 바로 바뀌어요.</p>
        </div>
      </div>
    )
  }
  if (job.status === 'failed') {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-semibold text-rose-900">
            <XCircle className="size-4" aria-hidden />
            마지막 실패 사유
          </p>
          <span className="flex items-center gap-1.5 text-xs text-rose-800">
            {job.simulate_failure && <SimulateBadge />}
            {job.attempts}회차 · {formatRelative(job.last_run_at)}
          </span>
        </div>
        <p className="mt-2 text-[14px] leading-relaxed text-rose-900">{job.last_error ?? '사유가 기록되지 않았어요.'}</p>
        <PrecheckHint job={job} className="mt-3 rounded-xl bg-white px-3 py-2.5" />
      </div>
    )
  }
  if (job.status === 'succeeded') {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
        <p className="flex items-center gap-2 text-sm font-semibold text-emerald-900">
          <CheckCircle2 className="size-4" aria-hidden />
          {job.attempts > 1 ? `재실행으로 성공했어요 (${job.attempts}회차)` : '성공했어요'}
        </p>
        {job.output_url && <DemoOutput url={job.output_url} className="mt-2.5" />}
        <p className="mt-2 text-[13px] leading-relaxed text-emerald-900">
          결과물은 데모 주소예요. 실제 Google 문서·시트 연동은 아직 연결 전이에요. 성공한 작업은 다시 실행하지 않아요.
        </p>
      </div>
    )
  }
  return (
    <div className="rounded-2xl border border-line bg-slate-50 p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-ink">
        <CircleDashed className="size-4 text-ink-3" aria-hidden />
        아직 실행하지 않은 작업이에요
        {job.simulate_failure && <SimulateBadge />}
      </p>
      <p className="mt-1 text-[13px] text-ink-2">‘실행’을 누르면 조건을 확인해 결과물을 만들고 기록을 남겨요.</p>
      <PrecheckHint job={job} className="mt-3" />
    </div>
  )
}

/* ── 실행 조건 ─────────────────────────────────────────── */

function Requirement({ job, campaign }: { job: AutomationJobItem; campaign: AutomationJobCampaign }) {
  const current: ReactNode = {
    folder: <span className="break-all">{campaign.name}</span>,
    form: campaign.recruit_deadline ? formatDate(campaign.recruit_deadline) : <span className="text-rose-700">없음</span>,
    guide: <span className={cn('tabular', campaign.guide_length < 20 && 'text-rose-700')}>{campaign.guide_length}자</span>,
    sheet: campaign.folder_status ? (
      <span className="inline-flex items-center gap-1.5">
        캠페인 폴더 <JobStatusBadge status={campaign.folder_status} />
      </span>
    ) : (
      '-'
    ),
  }[job.type]
  const currentLabel = {
    folder: '지금 캠페인 이름',
    form: '지금 모집 마감일',
    guide: '지금 가이드 본문',
    sheet: '지금 폴더 작업',
  }[job.type]
  const state: 'ok' | 'bad' | 'done' | 'wait' = job.status === 'succeeded' ? 'done' : job.status === 'running' || !job.precheck ? 'wait' : job.precheck.ok ? 'ok' : 'bad'
  const stateLabel = {
    ok: '조건 충족',
    bad: '조건 미충족',
    done: '통과(성공)',
    wait: '확인 중',
  }[state]
  const stateTone = {
    ok: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    bad: 'bg-rose-50 text-rose-700 ring-rose-200',
    done: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    wait: 'bg-slate-50 text-ink-2 ring-line',
  }[state]
  const fixField = job.precheck && !job.precheck.ok ? job.precheck.field : null
  return (
    <section>
      <SectionTitle
        aside={
          <span className={cn('inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset', stateTone)}>
            {state === 'bad' ? <XCircle className="size-3" aria-hidden /> : <CheckCircle2 className="size-3" aria-hidden />}
            {stateLabel}
          </span>
        }
      >
        실행 조건
      </SectionTitle>
      <div className="rounded-xl border border-line">
        <div className="border-b border-line px-4 py-3 text-[13px] text-ink">{JOB_REQUIREMENT[job.type]}</div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
          <div className="min-w-0 text-[13px]">
            <span className="mr-2 text-xs text-ink-2">{currentLabel}</span>
            <span className="text-ink">{current}</span>
          </div>
          {isCampaignField(fixField) || (job.type !== 'sheet' && job.status !== 'succeeded') ? (
            <Link
              to={campaignInfoHref(job.campaign_id, fixField)}
              className={cn(
                'inline-flex items-center gap-1 text-[13px] font-semibold hover:underline pointer-coarse:min-h-10',
                isCampaignField(fixField) ? 'text-brand-700' : 'text-ink-2',
              )}
            >
              {isCampaignField(fixField) ? '캠페인 정보 고치기' : '캠페인 정보 보기'}
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          ) : null}
        </div>
      </div>
    </section>
  )
}

/* ── 실패 연습(데모) ─────────────────────────────────── */

function SimulateSection({ job }: { job: AutomationJobItem }) {
  const sim = useSimulateFailure()
  const blocked = job.status === 'succeeded' && !job.simulate_failure
  return (
    <section className="rounded-2xl border border-line p-4">
      <div className="flex items-start justify-between gap-3">
        <Switch
          checked={job.simulate_failure}
          busy={sim.isPending}
          disabled={blocked}
          onChange={(value) => sim.mutate({ id: job.id, value })}
          label="실패 연습(데모) — 다음 실행 1회 실패시키기"
          description="외부 서비스가 잠시 응답하지 않는 상황을 흉내 내 실패 → 재실행 흐름을 확인해요. 다음 실행 1회만 실패하고 저절로 꺼지며, 실제 외부 서비스·데이터에는 영향이 없어요."
        />
        <DemoBadge className="mt-0.5" />
      </div>
      {blocked && <p className="mt-2 pl-14 text-xs text-ink-2">이미 성공한 작업은 다시 실행하지 않아 실패 연습을 켤 수 없어요.</p>}
    </section>
  )
}

/* ── 실행 기록 타임라인 ────────────────────────────────── */

function RunTimeline({ runs, running }: { runs: AutomationRun[]; running: boolean }) {
  if (!runs.length && !running) {
    return (
      <p className="flex items-center gap-2 rounded-xl border border-dashed border-line-strong px-4 py-4 text-[13px] text-ink-2">
        <Clock3 className="size-4 text-ink-3" aria-hidden />
        아직 실행 기록이 없어요. 실행하면 시도마다 결과가 여기에 쌓여요.
      </p>
    )
  }
  return (
    <ol className="relative space-y-4" aria-label="실행 기록">
      {running && (
        <li className="relative flex gap-3">
          {runs.length > 0 && <span className="absolute left-[13px] top-7 h-[calc(100%-4px)] w-px bg-line" aria-hidden />}
          <span className="relative grid size-7 shrink-0 place-items-center rounded-full bg-brand-50 ring-4 ring-brand-100">
            <Waveform bars={4} tone="brand" className="h-3" />
          </span>
          <p className="pt-1 text-[13px] font-semibold text-brand-800">
            {(runs[0]?.attempt ?? 0) + 1}회차 · {JOB_STATUS_LABEL.running}
          </p>
        </li>
      )}
      {runs.map((r, i) => {
        const ok = r.status === 'succeeded'
        return (
          <li key={r.id} className="relative flex gap-3">
            {i < runs.length - 1 && <span className="absolute left-[13px] top-7 h-[calc(100%-4px)] w-px bg-line" aria-hidden />}
            <span
              className={cn(
                'relative grid size-7 shrink-0 place-items-center rounded-full ring-4',
                ok ? 'bg-emerald-50 text-emerald-600 ring-emerald-100' : 'bg-rose-50 text-rose-600 ring-rose-100',
              )}
            >
              {ok ? <CheckCircle2 className="size-3.5" aria-hidden /> : <XCircle className="size-3.5" aria-hidden />}
            </span>
            <div className="min-w-0 flex-1 pb-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className={cn('text-[13.5px] font-semibold', ok ? 'text-emerald-800' : 'text-rose-800')}>
                  <span className="tabular">{r.attempt}회차</span> · {JOB_STATUS_LABEL[r.status]}
                </p>
                <ActorBadge actor={r.triggered_by} />
                {i === 0 && !running && <span className="text-xs font-medium text-ink-3">최근</span>}
              </div>
              <p className="mt-0.5 text-xs text-ink-2">
                <time dateTime={r.started_at} title={`시작 ${formatFullDateTime(r.started_at)} · 끝 ${formatFullDateTime(r.finished_at)}`}>
                  {formatDateTime(r.started_at)}
                </time>{' '}
                · {formatRelative(r.finished_at)} · 걸린 시간 {formatElapsed(r.started_at, r.finished_at)}
              </p>
              {r.error && <p className="mt-1.5 rounded-lg bg-rose-50 px-3 py-2 text-[13px] leading-relaxed text-rose-800">{r.error}</p>}
              {r.output_url && <DemoOutput url={r.output_url} size="sm" className="mt-1.5" />}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
