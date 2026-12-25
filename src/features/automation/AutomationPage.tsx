/**
 * 자동화 실패 추적 (/admin/automation) — 메뉴가 아니라 홈 할 일·캠페인 자동화 탭에서 들어오는 화면입니다.
 * Refyn 승인 대기열·추적 표 구성: 돌아갈 곳 → 한 줄 안내 → 상단 숫자 → 상태 탭(건수) + 필터 → 표(재실행·실행·기록) → 실행 기록 서랍.
 * 주소: ?status=failed(기본)|pending|running|succeeded|all &type=folder|form|guide|sheet &campaign_id= &job=(서랍)
 * 재실행해서 상태가 바뀐 행은 탭을 옮기기 전까지 그 자리에 남겨, 바뀐 상태를 바로 확인할 수 있게 합니다.
 */
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, FilterX, History, RefreshCw } from 'lucide-react'
import type { AutomationJobItem } from '../../../shared/automation'
import { JOB_STATUS_LABEL, JOB_STATUSES, JOB_TYPE_LABEL, JOB_TYPES, type JobStatus, type JobType } from '../../../shared/domain'
import { josa } from '../../../shared/text'
import { cn } from '@/lib/cn'
import { formatFullDateTime, formatNumber, formatRelative } from '@/lib/format'
import { qk } from '@/lib/queryKeys'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button, LinkButton } from '@/components/ui/button'
import { DemoBadge, EmptyState, ErrorAlert, LoadingBlock, PageHeader, StatCard, type IllustrationKey } from '@/components/ui/feedback'
import { Select } from '@/components/ui/form'
import { CountUp, riseStyle, Swap, Waveform } from '@/components/ui/motion'
import { Avatar, Card, Table, TableWrap, Tabs, Td, Th, Tr } from '@/components/ui/surface'
import { JobStatusBadge } from '@/components/status'
import { useCampaignOptions, useJobList, useJobRunner, useRunningJobIds, type RunVars } from './api'
import { JobHistoryDrawer } from './JobHistoryDrawer'
import { DemoOutput, JobTypeCell, JobTypeIcon, PrecheckHint, RunButton, SimulateBadge, campaignAutomationHref, sortJobs } from './parts'

type Tab = JobStatus | 'all'
/** 탭 이름은 상태 이름(용어 사전)과 같습니다 — shared/domain 의 라벨을 그대로 씁니다. */
const TAB_LABEL: Record<Tab, string> = { ...JOB_STATUS_LABEL, all: '전체' }
const PAGE_SIZE = 30
const NO_RECENT = new Map<number, AutomationJobItem>()

function parseTab(v: string | null): Tab {
  return v === 'all' || (JOB_STATUSES as readonly string[]).includes(v ?? '') ? (v as Tab) : 'failed'
}
function parseType(v: string | null): JobType | undefined {
  return (JOB_TYPES as readonly string[]).includes(v ?? '') ? (v as JobType) : undefined
}
function parseId(v: string | null): number | undefined {
  const n = Number(v)
  return v && Number.isInteger(n) && n > 0 ? n : undefined
}

function stop(fn: () => void) {
  return (e: MouseEvent) => {
    e.stopPropagation()
    fn()
  }
}

export default function AutomationPage() {
  const [sp, setSp] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const tab = parseTab(sp.get('status'))
  const type = parseType(sp.get('type'))
  const campaignId = parseId(sp.get('campaign_id'))
  const openJobId = parseId(sp.get('job')) ?? null
  const filterId = useId()
  usePageTitle('자동화 실패 추적')

  const setParams = useCallback(
    (patch: Record<string, string | null>, push = false, state?: unknown) => {
      setSp(
        (prev) => {
          const next = new URLSearchParams(prev)
          for (const [k, v] of Object.entries(patch)) {
            if (v === null || v === '') next.delete(k)
            else next.set(k, v)
          }
          if (next.get('status') === 'failed') next.delete('status')
          return next
        },
        { replace: !push, state },
      )
    },
    [setSp],
  )
  const setTab = (t: Tab) => setParams({ status: t })
  // 목록에서 연 서랍은 뒤로 가기로 닫습니다 — 닫은 뒤 '뒤로'가 같은 목록에 한 번 더 머무르지 않게 합니다.
  // (홈 할 일 링크처럼 ?job= 으로 바로 들어온 경우는 주소에서 job 만 지웁니다)
  const openJob = (id: number) => setParams({ job: String(id) }, true, { fromList: true })
  const openedFromList = (location.state as { fromList?: boolean } | null)?.fromList === true
  const closeJob = useCallback(() => {
    if (openedFromList) navigate(-1)
    else setParams({ job: null })
  }, [openedFromList, navigate, setParams])
  const clearFilters = () => setParams({ type: null, campaign_id: null })
  const showCampaign = (id: number) => setParams({ campaign_id: String(id), status: 'all', type: null })

  /* ── 데이터 ── */
  const scope = `${tab}|${type ?? ''}|${campaignId ?? ''}`
  // 서버가 화면과 같은 순서로 앞에서부터 잘라 줍니다('더 보기'로 늘림) — 건수가 많아도 보이는 만큼만 받습니다.
  const [limit, setLimit] = useState<{ scope: string; n: number }>({
    scope,
    n: PAGE_SIZE,
  })
  const shown = limit.scope === scope ? limit.n : PAGE_SIZE
  const list = useJobList({
    status: tab === 'all' ? undefined : tab,
    type,
    campaign_id: campaignId,
    limit: shown,
  })
  const campaigns = useCampaignOptions()
  const runningIds = useRunningJobIds()
  const summary = list.data?.summary
  const total = list.data?.total ?? 0
  // '새로 고침'을 눌렀을 때만 버튼에 파형을 보여 줍니다(실행 중 자동 새로 읽기에는 버튼을 잠그지 않음).
  const [refreshing, setRefreshing] = useState(false)
  const refresh = () => {
    setRefreshing(true)
    // 사이드바·홈 배지도 같은 시점의 건수로 맞춥니다.
    void qc.invalidateQueries({ queryKey: qk.navCounts })
    void list.refetch().finally(() => setRefreshing(false))
  }

  /* ── 방금 실행·재실행한 행 (탭을 옮길 때까지 유지) ── */
  const [recent, setRecent] = useState<{
    scope: string
    jobs: Map<number, AutomationJobItem>
  }>({ scope, jobs: NO_RECENT })
  const recentJobs = recent.scope === scope ? recent.jobs : NO_RECENT
  const scopeRef = useRef(scope)
  useLayoutEffect(() => {
    scopeRef.current = scope
    // 탭·필터를 옮기면 남겨 둔 행을 비웁니다(다시 돌아와도 예전 행이 되살아나지 않게).
    setRecent((prev) => (prev.scope === scope ? prev : { scope, jobs: NO_RECENT }))
  }, [scope])
  /** 누른 시점의 탭·필터(at)가 지금과 같을 때만 남깁니다 — 결과를 기다리는 사이 탭을 옮겼다면 무시합니다. */
  const remember = useCallback((job: AutomationJobItem, at: string) => {
    if (at !== scopeRef.current) return
    setRecent((prev) => {
      const jobs = new Map(prev.scope === at ? prev.jobs : NO_RECENT)
      jobs.set(job.id, job)
      return { scope: at, jobs }
    })
  }, [])
  const runner = useJobRunner()
  const onRun = (v: RunVars) => {
    const at = scope
    runner.mutate(v, { onSuccess: (res) => remember(res.job, at) })
  }

  const rows = useMemo(() => {
    const server = list.data?.items ?? []
    const ids = new Set(server.map((j) => j.id))
    const moved = [...recentJobs.values()].filter((j) => !ids.has(j.id))
    return {
      all: sortJobs([...server, ...moved]),
      moved: new Set(moved.map((j) => j.id)),
      loaded: server.length,
    }
  }, [list.data, recentJobs])
  const visible = rows.all
  const remaining = Math.max(0, total - rows.loaded)

  const campaignOptions = campaigns.data?.items ?? []
  const selectedCampaign = campaignOptions.find((c) => c.id === campaignId)
  const filtered = !!type || !!campaignId
  const scopeLabel = [
    campaignId ? (selectedCampaign ? `${selectedCampaign.advertiser.company_name} · ${selectedCampaign.name}` : `캠페인 #${campaignId}`) : null,
    type ? JOB_TYPE_LABEL[type] : null,
  ]
    .filter(Boolean)
    .join(' · ')

  const counts = summary?.counts
  const tabs: Tab[] = ['failed', 'pending', ...((counts?.running ?? 0) > 0 || tab === 'running' ? (['running'] as Tab[]) : []), 'succeeded', 'all']
  const reasonHeader = {
    failed: '실패 사유',
    pending: '실행 전 확인',
    running: '진행',
    succeeded: '결과물',
    all: '실패 사유 · 결과',
  }[tab]

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        {/* 메뉴가 아니라 캠페인·홈에서 들어오는 화면이므로 돌아갈 곳을 머리 위에 둡니다. */}
        <Link
          to={campaignId ? campaignAutomationHref(campaignId) : '/admin'}
          className="-ml-1 inline-flex items-center gap-1 rounded-lg px-1 py-0.5 text-[13px] font-medium text-ink-2 transition-colors hover:text-ink pointer-coarse:min-h-10"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {campaignId ? '캠페인으로 돌아가기' : '홈으로 돌아가기'}
        </Link>
        <PageHeader
          title="자동화 실패 추적"
          // 데모 표시는 제목 옆에 두되 제목(h1) 이름에는 넣지 않습니다.
          titleAside={
            <DemoBadge label="데모 실행" title="외부 결과물(폴더·신청서·가이드·시트)은 데모 실행이 데모 주소로 만들어요. 실패 추적·재실행 기록은 실제로 저장돼요." />
          }
          description="수락한 요청마다 캠페인 폴더 → 신청서 → 가이드 → 관리 시트 순서로 실행해요. 결과물은 데모 주소로 만들고, 실패·재실행 기록은 실제로 저장해요."
          actions={
            <Button variant="outline" icon={<RefreshCw className="size-4" aria-hidden />} loading={refreshing} onClick={refresh}>
              새로 고침
            </Button>
          }
        />
      </div>

      {/* 숫자 (작업 종류·캠페인 필터 범위) — 요약만 보여 줍니다(거르기는 아래 상태 탭 하나로) */}
      <section aria-label="자동화 요약" className="sf-rise space-y-2" style={riseStyle(0)}>
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <StatCard
            label={JOB_STATUS_LABEL.failed}
            value={
              summary ? <CountUp value={summary.counts.failed} className={cn(summary.counts.failed > 0 && 'text-rose-700')} /> : <KpiPending failed={!!list.error} />
            }
            hint={summary ? (summary.counts.failed ? `캠페인 ${summary.failed_campaigns}개` : '실패한 작업 없음') : undefined}
          />
          <StatCard
            label={JOB_STATUS_LABEL.pending}
            value={summary ? <CountUp value={summary.counts.pending} /> : <KpiPending failed={!!list.error} />}
            hint={summary ? (summary.counts.running ? `${JOB_STATUS_LABEL.running} ${summary.counts.running}건` : '실행 전 작업') : undefined}
          />
          <StatCard
            label={JOB_STATUS_LABEL.succeeded}
            value={summary ? <CountUp value={summary.counts.succeeded} /> : <KpiPending failed={!!list.error} />}
            hint={summary ? (summary.recovered ? `재실행으로 복구 ${summary.recovered}건` : `전체 ${formatNumber(summary.total)}개 중`) : undefined}
          />
          <StatCard
            label="총 시도 횟수"
            value={summary ? <CountUp value={summary.attempts} format={(n) => `${Math.round(n).toLocaleString('ko-KR')}회`} /> : <KpiPending failed={!!list.error} />}
            hint={summary ? `최근 24시간 실패 ${formatNumber(summary.failed_runs_24h)}회` : undefined}
          />
        </div>
        {filtered && <p className="px-1 text-xs text-ink-2">필터 기준 집계: {scopeLabel}</p>}
      </section>

      <Card className="sf-rise overflow-hidden" style={riseStyle(1)}>
        {/* 탭 + 필터 */}
        <div className="flex flex-col gap-3 border-b border-line px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
          <Tabs<Tab>
            aria-label="작업 상태"
            items={tabs.map((key) => ({
              key,
              label: TAB_LABEL[key],
              count: counts ? (key === 'all' ? summary?.total : counts[key]) : undefined,
            }))}
            value={tab}
            onChange={setTab}
            className="w-full sm:w-auto"
          />
          <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
            <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
              <label htmlFor={`${filterId}-type`} className="text-xs font-medium text-ink-2">
                작업 종류
              </label>
              <Select id={`${filterId}-type`} value={type ?? ''} onChange={(e) => setParams({ type: e.target.value || null })} className="min-w-0 sm:w-36">
                <option value="">모두</option>
                {JOB_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {JOB_TYPE_LABEL[t]}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
              <label htmlFor={`${filterId}-campaign`} className="text-xs font-medium text-ink-2">
                캠페인
              </label>
              <Select
                id={`${filterId}-campaign`}
                value={campaignId ? String(campaignId) : ''}
                onChange={(e) => setParams({ campaign_id: e.target.value || null })}
                className="min-w-0 sm:w-72"
              >
                <option value="">모두</option>
                {campaignId && !selectedCampaign && <option value={String(campaignId)}>캠페인 #{campaignId}</option>}
                {campaignOptions.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.advertiser.company_name} · {c.name}
                    {c.failed_jobs ? ` (실패 ${c.failed_jobs})` : ''}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        </div>

        {filtered && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-slate-50 px-5 py-2 text-[13px] text-ink-2">
            <span>
              <b className="font-semibold text-ink">{scopeLabel}</b> · {TAB_LABEL[tab]} {formatNumber(total)}건
            </span>
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1 rounded-md font-medium text-brand-700 hover:underline pointer-coarse:min-h-10"
            >
              <FilterX className="size-3.5" aria-hidden />
              필터 지우기
            </button>
          </div>
        )}

        {list.error && !list.data ? (
          <div className="p-5">
            <ErrorAlert error={list.error} title="자동화 작업을 불러오지 못했어요" onRetry={() => void list.refetch()} />
          </div>
        ) : list.isLoading ? (
          <LoadingBlock label="자동화 작업을 불러오는 중…" className="px-5" />
        ) : rows.all.length === 0 ? (
          <ListEmpty tab={tab} filtered={filtered} onClear={clearFilters} onShowAll={() => setTab('all')} />
        ) : (
          <div className={cn('transition-opacity', list.isPlaceholderData && 'opacity-60')}>
            {list.error && (
              <div className="px-5 pt-4">
                <ErrorAlert error={list.error} title="목록을 새로 고치지 못했어요" onRetry={() => void list.refetch()} />
              </div>
            )}
            {/* 데스크톱: 표 */}
            <TableWrap className="hidden md:block">
              <Table className="min-w-[980px] table-fixed">
                <thead>
                  <tr>
                    <Th className="w-[184px] px-3">캠페인</Th>
                    <Th className="w-[172px] px-3">작업</Th>
                    <Th className="w-[104px] px-3">상태</Th>
                    <Th className="w-[52px] px-3 text-right">시도</Th>
                    <Th className="px-3">{reasonHeader}</Th>
                    <Th className="w-[80px] px-3">마지막 실행</Th>
                    <Th className="w-[176px] px-3 text-right">
                      <span className="sr-only">처리</span>
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((job, i) => (
                    <JobRow
                      key={job.id}
                      job={job}
                      groupStart={i === 0 || visible[i - 1].campaign_id !== job.campaign_id}
                      groupEnd={i === visible.length - 1 || visible[i + 1].campaign_id !== job.campaign_id}
                      running={runningIds.has(job.id) || job.status === 'running'}
                      recent={recentJobs.has(job.id) ? (rows.moved.has(job.id) ? 'moved' : 'changed') : null}
                      selected={openJobId === job.id}
                      onOpen={() => openJob(job.id)}
                      onRun={onRun}
                      onShowCampaign={() => showCampaign(job.campaign_id)}
                    />
                  ))}
                </tbody>
              </Table>
            </TableWrap>
            {/* 모바일: 카드 */}
            <ul className="divide-y divide-line md:hidden" aria-label="자동화 작업 목록">
              {visible.map((job) => (
                <JobCard
                  key={job.id}
                  job={job}
                  running={runningIds.has(job.id) || job.status === 'running'}
                  recent={recentJobs.has(job.id) ? (rows.moved.has(job.id) ? 'moved' : 'changed') : null}
                  selected={openJobId === job.id}
                  onOpen={() => openJob(job.id)}
                  onRun={onRun}
                  onShowCampaign={() => showCampaign(job.campaign_id)}
                />
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3 text-[13px] text-ink-2">
              <p className="tabular">{formatNumber(total)}건 · 최근 캠페인부터, 캠페인 안에서는 작업 순서대로 보여요.</p>
              {remaining > 0 && (
                <Button variant="outline" size="sm" loading={list.isFetching && list.isPlaceholderData} onClick={() => setLimit({ scope, n: shown + PAGE_SIZE })}>
                  더 보기 ({formatNumber(remaining)}건 남음)
                </Button>
              )}
            </div>
          </div>
        )}
      </Card>

      <JobHistoryDrawer jobId={openJobId} onClose={closeJob} onJobUpdated={(job) => remember(job, scope)} />
    </div>
  )
}

/* ── 행 / 카드 ─────────────────────────────────────────── */

type RecentState = 'moved' | 'changed' | null

interface RowProps {
  job: AutomationJobItem
  /** 같은 캠페인 묶음의 첫 행이면 캠페인 칸을 보여 줍니다(이어지는 행은 비워 묶음으로 읽히게). */
  groupStart?: boolean
  groupEnd?: boolean
  running: boolean
  recent: RecentState
  selected: boolean
  onOpen: () => void
  onRun: (v: RunVars) => void
  onShowCampaign: () => void
}

function recentTone(job: AutomationJobItem, recent: RecentState): string | undefined {
  if (!recent) return undefined
  return job.status === 'succeeded' ? 'bg-emerald-50 hover:bg-emerald-50' : job.status === 'failed' ? 'bg-rose-50/50 hover:bg-rose-50' : 'bg-brand-50/50'
}

/** 실행 중 표시 — 상태 배지 자리에 작은 파형(콘솔 파랑) */
function RunningPill() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 ring-1 ring-inset ring-brand-200">
      <Waveform bars={5} tone="brand" className="h-3" />
      {JOB_STATUS_LABEL.running}
    </span>
  )
}

function StatusCell({ job, running, recent }: { job: AutomationJobItem; running: boolean; recent: RecentState }) {
  return (
    <div className="flex flex-col items-start gap-1">
      <Swap value={running ? 'running' : job.status}>{running ? <RunningPill /> : <JobStatusBadge status={job.status} />}</Swap>
      {job.simulate_failure && <SimulateBadge short />}
      {recent && !running && (
        <span className={cn('text-xs font-medium', job.status === 'succeeded' ? 'text-emerald-700' : 'text-rose-700')}>
          {job.status === 'failed' && recent === 'changed' ? '방금 다시 실패' : `방금 ${josa(JOB_STATUS_LABEL[job.status], '으로/로')}`}
        </span>
      )}
    </div>
  )
}

function DetailCell({ job, running, onShowCampaign }: { job: AutomationJobItem; running: boolean; onShowCampaign: () => void }) {
  if (running) {
    return (
      <p className="flex items-center gap-2 text-[13px] font-medium text-brand-700">
        <Waveform bars={12} tone="brand" label="실행 중" />
        실행 중이에요. 결과가 나오면 상태가 바뀌어요.
      </p>
    )
  }
  if (job.status === 'failed') {
    return (
      <div className="space-y-1.5">
        <p className="text-[13px] leading-relaxed text-rose-700">{job.last_error ?? '사유가 기록되지 않았어요.'}</p>
        <PrecheckHint job={job} onShowCampaignJobs={onShowCampaign} />
      </div>
    )
  }
  if (job.status === 'succeeded') {
    return (
      <div className="space-y-1">
        {job.output_url ? <DemoOutput url={job.output_url} /> : <span className="text-[13px] text-ink-2">결과물 주소 없음</span>}
        {job.attempts > 1 && <p className="text-xs font-medium text-emerald-700">재실행으로 복구 · {job.attempts}회차에 성공</p>}
      </div>
    )
  }
  return (
    <div className="space-y-1.5">
      <p className="text-[13px] text-ink-2">아직 실행하지 않았어요.</p>
      <PrecheckHint job={job} onShowCampaignJobs={onShowCampaign} />
    </div>
  )
}

function CampaignCell({ job }: { job: AutomationJobItem }) {
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <Avatar name={job.company_name || job.campaign_name} size="sm" />
      <div className="min-w-0">
        <Link
          to={campaignAutomationHref(job.campaign_id)}
          onClick={(e) => e.stopPropagation()}
          className="line-clamp-2 text-[13.5px] font-medium leading-snug text-ink hover:text-brand-700 hover:underline"
          title={`${job.campaign_name} — 캠페인 상세의 자동화 탭 열기`}
        >
          {job.campaign_name}
        </Link>
        <p className="mt-0.5 truncate text-xs text-ink-2" title={`${job.company_name} · ${job.campaign_code}`}>
          {job.company_name} · <span className="tabular">{job.campaign_code}</span>
        </p>
      </div>
    </div>
  )
}

function LastRun({ iso }: { iso: string | null }) {
  if (!iso) return <span className="text-ink-3">실행 전</span>
  return (
    <time dateTime={iso} title={formatFullDateTime(iso)}>
      {formatRelative(iso)}
    </time>
  )
}

function HistoryButton({
  job,
  onOpen,
  className,
  size = 'sm',
  variant = 'ghost',
}: {
  job: AutomationJobItem
  onOpen: () => void
  className?: string
  size?: 'xs' | 'sm' | 'md'
  variant?: 'ghost' | 'outline'
}) {
  return (
    <Button
      variant={variant}
      size={size}
      icon={<History className="size-3.5" aria-hidden />}
      onClick={stop(onOpen)}
      className={className}
      aria-label={`${job.company_name} ${JOB_TYPE_LABEL[job.type]} 작업 실행 기록 보기`}
    >
      기록
    </Button>
  )
}

function JobRow({ job, groupStart = true, groupEnd = true, running, recent, selected, onOpen, onRun, onShowCampaign }: RowProps) {
  return (
    <Tr interactive selected={selected} onClick={onOpen} className={cn(!selected && recentTone(job, recent))}>
      <Td className={cn('px-3 align-top', !groupEnd && 'border-b-transparent')}>
        {groupStart ? (
          <CampaignCell job={job} />
        ) : (
          <span className="sr-only">
            {job.campaign_name} · {job.company_name} · {job.campaign_code}
          </span>
        )}
      </Td>
      <Td className="px-3 align-top">
        <JobTypeCell type={job.type} />
      </Td>
      <Td className="px-3 align-top">
        <div className="pt-1">
          <StatusCell job={job} running={running} recent={recent} />
        </div>
      </Td>
      <Td className="tabular px-3 pt-4 text-right align-top text-[13px]">{job.attempts}회</Td>
      <Td className="px-3 pt-3.5 align-top">
        <DetailCell job={job} running={running} onShowCampaign={onShowCampaign} />
      </Td>
      <Td className="whitespace-nowrap px-3 pt-4 align-top text-[13px] text-ink-2">
        <LastRun iso={job.last_run_at} />
      </Td>
      <Td className="px-3 pt-3 align-top">
        <div className="flex items-center justify-end gap-1">
          <RunButton job={job} running={running} onRun={onRun} size="xs" />
          <HistoryButton job={job} onOpen={onOpen} size="xs" />
        </div>
      </Td>
    </Tr>
  )
}

function JobCard({ job, running, recent, selected, onOpen, onRun, onShowCampaign }: RowProps) {
  const canRun = running || job.status === 'failed' || job.status === 'pending'
  return (
    <li className={cn('px-4 py-4', selected ? 'bg-brand-50' : recentTone(job, recent))}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <JobTypeIcon type={job.type} />
          <div className="min-w-0">
            <p className="text-[14.5px] font-semibold text-ink">{JOB_TYPE_LABEL[job.type]}</p>
            <Link to={campaignAutomationHref(job.campaign_id)} className="block truncate text-[13px] text-ink-2 hover:text-brand-700 hover:underline">
              {job.company_name} · {job.campaign_name}
            </Link>
          </div>
        </div>
        <div className="shrink-0">
          <StatusCell job={job} running={running} recent={recent} />
        </div>
      </div>
      <div className="mt-3">
        <DetailCell job={job} running={running} onShowCampaign={onShowCampaign} />
      </div>
      <p className="tabular mt-2.5 text-xs text-ink-3">
        시도 {job.attempts}회 · 마지막 실행 <LastRun iso={job.last_run_at} /> · {job.campaign_code}
      </p>
      <div className={cn('mt-3 grid gap-2', canRun ? 'grid-cols-2' : 'grid-cols-1')}>
        {canRun && <RunButton job={job} running={running} onRun={onRun} size="md" className="w-full" />}
        <HistoryButton job={job} onOpen={onOpen} size="md" variant="outline" className="w-full" />
      </div>
    </li>
  )
}

/* ── 빈 상태·로딩 ─────────────────────────────────────── */

const EMPTY: Record<Tab, { illustration?: IllustrationKey; title: string; description: string }> = {
  failed: {
    illustration: 'keycapRun',
    title: '실패한 자동화가 없어요',
    description: '실패하면 사유와 함께 여기에 쌓이고, 원인을 고친 뒤 같은 작업을 재실행할 수 있어요.',
  },
  pending: {
    title: '대기 중인 작업이 없어요',
    description: '요청을 수락하면 작업이 생기고 곧바로 실행돼요. 실행 전에 서버가 멈춘 경우에만 여기에 남아요.',
  },
  running: {
    title: '실행 중인 작업이 없어요',
    description: '실행·재실행을 누르면 결과가 나올 때까지 여기에 잠시 보여요.',
  },
  succeeded: {
    title: '아직 성공한 작업이 없어요',
    description: '작업이 성공하면 데모 결과물 주소와 함께 여기에 보여요.',
  },
  all: {
    illustration: 'clipboardList',
    title: '자동화 작업이 없어요',
    description: '광고주 요청을 수락하면 캠페인마다 작업 4개가 생겨요.',
  },
}

function ListEmpty({ tab, filtered, onClear, onShowAll }: { tab: Tab; filtered: boolean; onClear: () => void; onShowAll: () => void }) {
  const e = EMPTY[tab]
  const action: ReactNode = filtered ? (
    <Button variant="outline" size="sm" icon={<FilterX className="size-3.5" />} onClick={onClear}>
      필터 지우기
    </Button>
  ) : tab !== 'all' ? (
    <Button variant="outline" size="sm" onClick={onShowAll}>
      전체 작업 보기
    </Button>
  ) : (
    <LinkButton to="/admin/requests" variant="outline" size="sm">
      요청 보러 가기
    </LinkButton>
  )
  return (
    <EmptyState
      compact={tab !== 'failed'}
      illustration={filtered ? undefined : e.illustration}
      title={filtered ? `조건에 맞는 ${tab === 'all' ? '' : `${TAB_LABEL[tab]} `}작업이 없어요` : e.title}
      description={filtered ? '작업 종류·캠페인 필터를 바꾸거나 지워 보세요.' : e.description}
      action={action}
    />
  )
}

/** 숫자 자리 — 불러오는 중이면 뼈대, 불러오지 못했으면 '–' */
function KpiPending({ failed }: { failed: boolean }) {
  if (failed)
    return (
      <span className="text-ink-3" title="불러오지 못했어요">
        –
      </span>
    )
  // 숫자 자리(<p>) 안이라 div 인 Skeleton 대신 같은 숨쉬기 유틸을 쓴 span 을 둡니다.
  return <span className="sf-skeleton inline-block h-7 w-12 rounded-lg align-middle" aria-hidden />
}
