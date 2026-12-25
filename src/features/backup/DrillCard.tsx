/**
 * 복원 리허설 — 검수 기준 "샘플 데이터로 백업·복원이 한 번 재현".
 * 서버가 임시(메모리) DB 에 가상의 샘플 데이터를 넣고 백업 → 검증 → 비우기 → 복원 → 비교를 실행합니다. 운영 DB 는 그대로입니다.
 */
import { useRef } from 'react'
import { toast } from 'sonner'
import { CheckCircle2, CircleMinus, Play, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react'
import type { DrillReport, DrillStep } from '../../../shared/backup'
import { Button } from '@/components/ui/button'
import { DemoBadge, ErrorAlert, LoadingBlock } from '@/components/ui/feedback'
import { Waveform } from '@/components/ui/motion'
import { Badge, Card, CardBody } from '@/components/ui/surface'
import { errorMessage } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatDateTime, formatNumber, formatRelative } from '@/lib/format'
import { useRunDrill } from './api'
import { ChecksumText, CountsGrid } from './parts'

function StepIcon({ step }: { step: DrillStep }) {
  if (step.ok) return <CheckCircle2 className="size-[18px] text-status-success" aria-hidden />
  if (step.skipped) return <CircleMinus className="size-[18px] text-ink-3" aria-hidden />
  return <XCircle className="size-[18px] text-status-danger" aria-hidden />
}

function StepList({ steps }: { steps: DrillStep[] }) {
  return (
    <ol className="space-y-0" aria-label="리허설 단계">
      {steps.map((s, i) => (
        <li key={s.key} className="relative flex gap-3 pb-3.5 last:pb-0">
          {i < steps.length - 1 && <span className={cn('absolute left-[11px] top-7 bottom-0 w-px', s.ok ? 'bg-emerald-200' : 'bg-line')} aria-hidden />}
          <span className={cn('grid size-6 shrink-0 place-items-center rounded-full ring-1', s.ok ? 'bg-emerald-50 ring-emerald-200' : s.skipped ? 'bg-slate-50 ring-line' : 'bg-rose-50 ring-rose-200')}>
            <StepIcon step={s} />
          </span>
          <div className="min-w-0 flex-1 pt-0.5">
            <div className="flex items-baseline justify-between gap-3">
              <p className={cn('text-[13px] font-medium', s.skipped ? 'text-ink-3' : 'text-ink')}>
                <span className="tabular mr-1.5 text-ink-3">{i + 1}</span>
                {s.name}
                <span className="sr-only"> — {s.ok ? '성공' : s.skipped ? '건너뜀' : '실패'}</span>
              </p>
              {!s.skipped && <span className="tabular shrink-0 text-xs text-ink-3">{formatNumber(s.ms)}ms</span>}
            </div>
            <p className={cn('mt-0.5 break-words text-xs leading-relaxed', s.ok ? 'text-ink-2' : s.skipped ? 'text-ink-3' : 'font-medium text-status-danger')}>{s.detail}</p>
          </div>
        </li>
      ))}
    </ol>
  )
}

function DrillResult({ report, fresh }: { report: DrillReport; fresh: boolean }) {
  const match = !!report.checksum_before && report.checksum_before === report.checksum_after
  return (
    <div className="space-y-4">
      <div className={cn('flex items-start gap-3 rounded-xl px-4 py-3 ring-1', report.ok ? 'bg-emerald-50 ring-emerald-200' : 'bg-rose-50 ring-rose-200')} role="status">
        {report.ok ? <ShieldCheck className="mt-0.5 size-5 shrink-0 text-status-success" aria-hidden /> : <ShieldAlert className="mt-0.5 size-5 shrink-0 text-status-danger" aria-hidden />}
        <div className="min-w-0">
          <p className={cn('text-sm font-semibold', report.ok ? 'text-emerald-900' : 'text-rose-900')}>
            {report.ok ? '리허설 성공 — 백업 파일에서 샘플 데이터를 그대로 되살렸어요' : '리허설 실패 — 실패한 단계의 사유를 확인해 주세요'}
          </p>
          <p className={cn('tabular mt-0.5 text-xs', report.ok ? 'text-emerald-800' : 'text-rose-800')}>
            {fresh ? '방금 실행' : '마지막 리허설'} · {formatDateTime(report.ran_at)} ({formatRelative(report.ran_at)}) · {formatNumber(report.total_rows)}행 · {formatNumber(report.duration_ms)}ms
          </p>
        </div>
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <StepList steps={report.steps} />
        <div className="space-y-3">
          <div className="rounded-xl border border-line px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-medium text-ink-2">체크섬 비교 (SHA-256)</p>
              <Badge tone={match ? 'green' : 'red'} dot>
                {match ? '일치' : report.checksum_after ? '불일치' : '비교 못 함'}
              </Badge>
            </div>
            <dl className="mt-2 space-y-1">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-[13px] text-ink-2">복원 전</dt>
                <dd className="min-w-0">
                  <ChecksumText value={report.checksum_before} />
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-[13px] text-ink-2">복원 후</dt>
                <dd className="min-w-0">
                  <ChecksumText value={report.checksum_after} />
                </dd>
              </div>
            </dl>
          </div>
          {Object.keys(report.counts).length > 0 && <CountsGrid counts={report.counts} title="샘플 데이터 테이블별 행 수 (복원 전 = 복원 후)" />}
        </div>
      </div>
    </div>
  )
}

export function DrillCard({ lastDrill, loading }: { lastDrill: DrillReport | null | undefined; loading: boolean }) {
  const drill = useRunDrill()
  const report = drill.data ?? lastDrill ?? null
  const running = useRef(false)

  function run() {
    if (running.current) return
    running.current = true
    drill.mutate(undefined, {
      onSettled: () => {
        running.current = false
      },
      onSuccess: (r) => {
        if (r.ok) toast.success('복원 리허설을 통과했어요', { description: `${r.steps.length}단계 모두 통과 · 샘플 ${formatNumber(r.total_rows)}행 · ${formatNumber(r.duration_ms)}ms` })
        else toast.error('복원 리허설에서 문제를 찾았어요', { description: r.steps.find((s) => !s.ok && !s.skipped)?.detail })
      },
      onError: (err) => toast.error(errorMessage(err)),
    })
  }

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-ink">
            복원 리허설
            <DemoBadge label="데모" title="가상의 데모 데이터를 임시(메모리) DB에 넣어 실행해요. 운영 데이터는 건드리지 않아요." />
          </h2>
          <p className="mt-0.5 text-[13px] text-ink-2">임시 DB에서 백업 → 검증 → 비우기 → 복원 → 비교를 한 번에 재현해요. 운영 데이터와 백업 목록은 그대로예요.</p>
        </div>
        {report && !drill.isPending && (
          <Button variant="outline" size="sm" onClick={run} icon={<Play className="size-4" />}>
            다시 실행
          </Button>
        )}
      </div>
      <CardBody>
        {drill.error && <ErrorAlert error={drill.error} title="리허설을 실행하지 못했어요" onRetry={run} className="mb-4" />}
        {drill.isPending ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-xl bg-slate-50 px-4 py-10 text-center">
            <Waveform bars={16} tone="brand" label="복원 리허설을 실행하는 중" />
            <p className="text-[13px] text-ink-2">임시 DB에 샘플 데이터를 넣고 백업·복원을 재현하고 있어요</p>
          </div>
        ) : loading ? (
          <LoadingBlock className="py-0" />
        ) : report ? (
          <DrillResult report={report} fresh={!!drill.data} />
        ) : (
          // 기록이 없을 때는 큰 빈 상태 대신 한 줄 안내 + 실행 버튼(빈 상태가 화면에 여러 개 쌓이지 않게)
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-1 text-[13px] text-ink-2">아직 리허설 기록이 없어요. 1초 안팎으로 7단계 결과가 나오고, 모두 통과하면 백업 파일로 데이터를 그대로 되살릴 수 있다는 뜻이에요.</p>
            <Button variant="outline" size="sm" onClick={run} icon={<Play className="size-4" />}>
              리허설 실행
            </Button>
          </div>
        )}
      </CardBody>
    </Card>
  )
}
