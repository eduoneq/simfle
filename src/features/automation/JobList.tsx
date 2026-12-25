/**
 * 캠페인 자동화 작업 목록 — 캠페인 상세 "메일·자동화" 탭에서 씁니다.
 * 자동화 화면으로 가는 링크는 이 목록을 감싼 카드 머리('자동화 화면 열기') 하나만 둡니다.
 * 폴더 → 신청서 → 가이드 → 관리 시트 4개 작업을 순서대로 보여 주고, 실패 사유·고칠 곳·데모 결과물·재실행/실행·실행 기록 서랍을 제공합니다.
 */
import { useState } from 'react'
import { CheckCircle2, History, XCircle } from 'lucide-react'
import type { AutomationJobItem } from '../../../shared/automation'
import { JOB_STATUS_LABEL, JOB_TYPE_DESCRIPTION, JOB_TYPE_LABEL } from '../../../shared/domain'
import { cn } from '@/lib/cn'
import { formatFullDateTime, formatRelative } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { DemoBadge, EmptyState, ErrorAlert, LoadingBlock } from '@/components/ui/feedback'
import { Swap, Waveform } from '@/components/ui/motion'
import { JobStatusBadge } from '@/components/status'
import { useCampaignJobList, useJobRunner, useRunningJobIds } from './api'
import { JobHistoryDrawer } from './JobHistoryDrawer'
import { DemoLine, DemoOutput, JOB_ICON, PrecheckHint, RunButton, SimulateBadge } from './parts'

export function JobList({ campaignId }: { campaignId: number }) {
  const list = useCampaignJobList(campaignId)
  const runner = useJobRunner()
  const runningIds = useRunningJobIds()
  const [openId, setOpenId] = useState<number | null>(null)

  if (list.isPending) return <LoadingBlock label="자동화 작업을 불러오는 중…" className="py-2" />
  if (list.isError) {
    return <ErrorAlert error={list.error} title="자동화 작업을 불러오지 못했어요" onRetry={() => void list.refetch()} />
  }

  const items = list.data.items
  if (!items.length) {
    return (
      <EmptyState
        compact
        illustration="clipboardList"
        title="이 캠페인에는 자동화 작업이 없어요"
        description="광고주 요청을 수락해 만든 캠페인에는 폴더·신청서·가이드·시트 작업 4개가 저절로 생겨요."
      />
    )
  }

  const n = { succeeded: 0, failed: 0, pending: 0, running: 0 }
  for (const j of items) n[j.status]++

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-2">
          <span className="font-semibold text-ink">작업 {items.length}개</span>
          <span className="inline-flex items-center gap-1 text-emerald-700">
            <CheckCircle2 className="size-3.5" aria-hidden />
            성공 {n.succeeded}
          </span>
          {n.failed > 0 && (
            <span className="inline-flex items-center gap-1 font-medium text-rose-700">
              <XCircle className="size-3.5" aria-hidden />
              실패 {n.failed}
            </span>
          )}
          {n.pending > 0 && <span>대기 {n.pending}</span>}
          {n.running > 0 && (
            <span className="text-brand-700">
              {JOB_STATUS_LABEL.running} {n.running}
            </span>
          )}
          <DemoBadge label="데모 실행" title="결과물은 데모 실행이 만든 데모 주소예요. 실제 외부 서비스에는 만들지 않아요." />
        </p>
      </div>

      <ol className="overflow-hidden rounded-xl border border-line bg-white" aria-label="자동화 작업 순서">
        {items.map((job, i) => (
          <JobStep
            key={job.id}
            job={job}
            index={i}
            last={i === items.length - 1}
            running={runningIds.has(job.id) || job.status === 'running'}
            onRun={(v) => runner.mutate(v)}
            onOpen={() => setOpenId(job.id)}
          />
        ))}
      </ol>

      <DemoLine>결과물(폴더·신청서·가이드·시트)은 데모 주소예요. 실제 Google 문서·시트 연동은 아직 연결 전이고, 자동화는 메일·DM을 한꺼번에 보내지 않아요.</DemoLine>

      <JobHistoryDrawer jobId={openId} onClose={() => setOpenId(null)} />
    </div>
  )
}

const DOT: Record<AutomationJobItem['status'], string> = {
  succeeded: 'bg-emerald-500 text-white',
  failed: 'bg-rose-500 text-white',
  pending: 'bg-white text-ink-2 ring-1 ring-inset ring-line-strong',
  running: 'bg-brand-600 text-white',
}

function JobStep({
  job,
  index,
  last,
  running,
  onRun,
  onOpen,
}: {
  job: AutomationJobItem
  index: number
  last: boolean
  running: boolean
  onRun: Parameters<typeof RunButton>[0]['onRun']
  onOpen: () => void
}) {
  const Icon = JOB_ICON[job.type]
  return (
    <li className={cn('relative flex gap-3 px-4 py-4', !last && 'border-b border-line', job.status === 'failed' && !running && 'bg-rose-50/30')}>
      {/* 순서 표시 + 다음 작업으로 잇는 선 */}
      <div className="relative flex w-8 shrink-0 flex-col items-center">
        <span className={cn('relative z-10 grid size-8 place-items-center rounded-full text-[13px] font-semibold', running ? DOT.running : DOT[job.status])} aria-hidden>
          {running ? (
            <Waveform bars={4} tone="inverse" className="h-3.5" />
          ) : job.status === 'succeeded' ? (
            <CheckCircle2 className="size-4" />
          ) : job.status === 'failed' ? (
            <XCircle className="size-4" />
          ) : (
            index + 1
          )}
        </span>
      </div>
      {!last && <span className="absolute bottom-0 left-[31px] top-12 w-px bg-line" aria-hidden />}

      <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Icon className="size-4 text-ink-3" aria-hidden />
            <p className="text-[14px] font-semibold text-ink">
              <span className="sr-only">{index + 1}단계 </span>
              {JOB_TYPE_LABEL[job.type]}
            </p>
            <Swap value={running ? 'running' : job.status}>
              <JobStatusBadge status={running ? 'running' : job.status} />
            </Swap>
            {job.simulate_failure && <SimulateBadge />}
            <span className="tabular text-xs text-ink-3">
              시도 {job.attempts}회
              {job.last_run_at && (
                <>
                  {' · '}
                  <time dateTime={job.last_run_at} title={formatFullDateTime(job.last_run_at)}>
                    {formatRelative(job.last_run_at)}
                  </time>
                </>
              )}
            </span>
          </div>
          <p className="mt-0.5 text-[12.5px] text-ink-2">{JOB_TYPE_DESCRIPTION[job.type]}</p>

          {running ? (
            <p className="mt-2 flex items-center gap-2 text-[13px] font-medium text-brand-700">
              <Waveform bars={12} tone="brand" label={JOB_STATUS_LABEL.running} />
              실행 중이에요. 결과가 나오면 바로 바뀌어요.
            </p>
          ) : job.status === 'failed' ? (
            <div className="mt-2 space-y-2 rounded-lg border border-rose-200 bg-white px-3 py-2.5">
              <p className="text-[13px] leading-relaxed text-rose-700">
                <span className="mr-1 font-semibold">실패 사유</span>
                {job.last_error ?? '사유가 기록되지 않았어요.'}
              </p>
              <PrecheckHint job={job} />
            </div>
          ) : job.status === 'succeeded' && job.output_url ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-xs text-ink-2">결과물</span>
              <DemoOutput url={job.output_url} />
              {job.attempts > 1 && <span className="text-xs font-medium text-emerald-700">재실행으로 복구</span>}
            </div>
          ) : job.status === 'pending' ? (
            <PrecheckHint job={job} className="mt-2" />
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:pt-0.5">
          <RunButton job={job} running={running} onRun={onRun} />
          <Button
            variant="outline"
            size="sm"
            icon={<History className="size-3.5" aria-hidden />}
            onClick={onOpen}
            aria-label={`${JOB_TYPE_LABEL[job.type]} 작업 실행 기록 보기`}
          >
            기록
          </Button>
        </div>
      </div>
    </li>
  )
}
