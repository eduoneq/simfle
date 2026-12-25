/**
 * 캠페인 상세 (/admin/campaigns/:id) — 탭 5개: 참여 현황 · 배송·게시물·성과 · 메일·자동화 · 캠페인 정보 · 활동.
 * 탭은 주소(?tab=participants|fulfillment|automation|info|activity)에, 참여 현황 보기 방식은 ?view=board|table 에 남깁니다.
 * 예전 주소도 그대로 열립니다: ?tab=emails → 메일·자동화의 메일 구역, ?tab=performance → 배송·게시물·성과의 성과 구역.
 * ?tab=info&focus=<칸>(name|recruit_deadline|guide_content 등)으로 들어오면 캠페인 정보 탭이 그 칸으로 커서를 옮깁니다(자동화 '고치기' 링크).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowRight, ChevronLeft } from 'lucide-react'
import type { AutomationJobItem } from '../../../shared/automation'
import { CAMPAIGN_FIELD_LABEL, type CampaignField } from '../../../shared/campaigns'
import { ALL_PARTICIPATION_STAGES, CAMPAIGN_STATUS_LABEL, JOB_TYPE_LABEL, PARTICIPATION_STAGE_LABEL, type CampaignStatus } from '../../../shared/domain'
import { josa } from '../../../shared/text'
import { ApiError, errorMessage } from '@/lib/api'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button, LinkButton } from '@/components/ui/button'
import { EmptyState, ErrorAlert, LoadingBlock, Notice } from '@/components/ui/feedback'
import { riseStyle } from '@/components/ui/motion'
import { ConfirmDialog } from '@/components/ui/overlay'
import { Card, Tabs } from '@/components/ui/surface'
import { InfluencerPicker } from '@/features/influencers/InfluencerPicker'
import { FulfillmentBoard } from '@/features/fulfillment/FulfillmentBoard'
import { addParticipants, patchCampaign, refreshCampaignData, useCampaignDetail, useCampaignJobs } from './api'
import { DetailHeader } from './DetailHeader'
import { InfoTab } from './InfoTab'
import { ActivityTab, CommsTab, PerformanceSection } from './OtherTabs'
import { ParticipantsTab } from './ParticipantsTab'
import { PostReview } from './PostReview'
import type { ViewMode } from './parts'
import { jobReadiness } from './readiness'

const TABS = ['participants', 'fulfillment', 'automation', 'info', 'activity'] as const
type TabKey = (typeof TABS)[number]
/** 합쳐진 예전 탭 → 지금 탭과 그 안의 구역 */
const ALIASES: Record<string, { tab: TabKey; anchor: string }> = {
  emails: { tab: 'automation', anchor: 'campaign-emails' },
  performance: { tab: 'fulfillment', anchor: 'campaign-performance' },
}

function parseTab(v: string | null): TabKey {
  if (v && v in ALIASES) return ALIASES[v].tab
  return (TABS as readonly string[]).includes(v ?? '') ? (v as TabKey) : 'participants'
}

function parseId(raw: string | undefined): number | null {
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? n : null
}

export default function CampaignDetailPage() {
  const { id: rawId } = useParams()
  const id = parseId(rawId)
  const [searchParams, setSearchParams] = useSearchParams()
  const rawTab = searchParams.get('tab')
  const tab = parseTab(rawTab)
  const view: ViewMode = searchParams.get('view') === 'table' ? 'table' : 'board'
  const qc = useQueryClient()

  const updateParams = useCallback(
    (patch: Record<string, string | null>) => {
      setSearchParams(
        () => {
          // setSearchParams 의 prev 는 마지막으로 그린 화면 기준이라, 연달아 바꾸면(조건 지우기 → 바로 보기 전환) 지운 값이 되살아납니다.
          // 주소창의 최신 값에서 시작합니다.
          const next = new URLSearchParams(window.location.search)
          for (const [k, v] of Object.entries(patch)) {
            if (v === null || v === '') next.delete(k)
            else next.set(k, v)
          }
          if (next.get('tab') === 'participants') next.delete('tab')
          if (next.get('view') === 'board') next.delete('view')
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  /**
   * 탭 안의 구역으로 바로 내려갑니다(예전 주소 ?tab=emails·performance, 실패 안내의 '자동화 작업 보기').
   * ?stage=<단계>(홈 '오늘 할 일'의 콘텐츠 검수 등)로 들어오면 참여 현황 보드의 그 단계 열로 내려갑니다.
   */
  const [anchor, setAnchor] = useState<string | null>(() => {
    if (rawTab && rawTab in ALIASES) return ALIASES[rawTab].anchor
    const stage = searchParams.get('stage')
    return stage && (ALL_PARTICIPATION_STAGES as readonly string[]).includes(stage) && tab === 'participants' && view === 'board' ? `stage-col-${stage}` : null
  })
  /** 탭 이동. focus 를 주면 캠페인 정보 탭에서 그 칸으로 커서를 옮깁니다(스크롤도 그 칸으로). */
  const goTab = useCallback(
    (t: TabKey, focus?: CampaignField, toAnchor?: string) => {
      updateParams({ tab: t, focus: focus ?? null })
      if (toAnchor) setAnchor(toAnchor)
      else if (!focus) window.scrollTo({ top: 0, behavior: 'smooth' })
    },
    [updateParams],
  )
  const focusParam = searchParams.get('focus')
  const focusField = focusParam && focusParam in CAMPAIGN_FIELD_LABEL ? (focusParam as CampaignField) : null
  const clearFocus = useCallback(() => updateParams({ focus: null }), [updateParams])

  const detail = useCampaignDetail(id)
  const jobsQuery = useCampaignJobs(id)
  const jobs = jobsQuery.data?.items ?? detail.data?.jobs ?? []
  const failed = jobs.filter((j) => j.status === 'failed')

  const notFound = id === null || (detail.error instanceof ApiError && detail.error.status === 404)
  usePageTitle(notFound ? '찾을 수 없는 캠페인' : (detail.data?.campaign.name ?? '캠페인'))

  // 구역으로 내려가기: 탭 안의 목록을 모두 받아 높이가 정해진 다음 한 번
  const fetching = useIsFetching()
  useEffect(() => {
    if (!anchor || !detail.data || fetching > 0) return
    const raf = window.requestAnimationFrame(() => {
      document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      setAnchor(null)
    })
    return () => window.cancelAnimationFrame(raf)
  }, [anchor, detail.data, tab, fetching])

  /* ── 탭 줄: 좁은 화면에서는 한 줄로 옆으로 넘깁니다. 고른 탭이 줄 밖에 있으면 탭 줄만 옮겨 보이게 합니다(페이지는 그대로). ── */
  const tabsRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const list = tabsRef.current?.querySelector<HTMLElement>('[role=tablist]')
    const active = list?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')
    if (!list || !active) return
    const left = active.getBoundingClientRect().left - list.getBoundingClientRect().left + list.scrollLeft
    const right = left + active.offsetWidth
    if (left < list.scrollLeft) list.scrollLeft = Math.max(0, left - 8)
    else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth + 8
  }, [tab, detail.data])

  /* ── 상태 변경 (완료는 확인 후) ── */
  const [statusPending, setStatusPending] = useState(false)
  const [confirmStatus, setConfirmStatus] = useState<CampaignStatus | null>(null)
  async function changeStatus(status: CampaignStatus) {
    if (!id || !detail.data) return
    setStatusPending(true)
    try {
      // 화면이 보고 있던 상태를 함께 보내, 다른 탭에서 먼저 바꾼 상태를 덮어쓰지 않습니다(다르면 409).
      await patchCampaign(id, { status }, { status: detail.data.campaign.status })
      // 자동화 작업 상세의 캠페인 정보(상태)도 함께 새로 읽습니다.
      refreshCampaignData(qc, { requests: true, jobs: true })
      toast.success(`캠페인 상태를 ${josa(CAMPAIGN_STATUS_LABEL[status], '으로/로')} 바꿨어요`)
      setConfirmStatus(null)
    } catch (err) {
      if (err instanceof ApiError && (err.status === 409 || err.status === 404)) {
        refreshCampaignData(qc, { jobs: true })
        setConfirmStatus(null)
      }
      toast.error(errorMessage(err))
    } finally {
      setStatusPending(false)
    }
  }
  const closeConfirm = useCallback(() => setConfirmStatus(null), [])

  /* ── 인플루언서 추가 ── */
  const [pickerOpen, setPickerOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const closePicker = useCallback(() => setPickerOpen(false), [])
  async function addPeople(ids: number[]) {
    if (!id) return
    setAdding(true)
    try {
      const res = await addParticipants(id, ids)
      refreshCampaignData(qc, { influencers: true, requests: true })
      if (res.added > 0) {
        toast.success(`${res.added}명 추가, ${res.skipped}명 중복 제외`, { description: `추가한 인플루언서는 '${PARTICIPATION_STAGE_LABEL.applied}' 단계부터 시작해요.` })
      } else {
        toast.info(`추가된 사람이 없어요 (${res.skipped}명 중복 제외)`, { description: '고른 인플루언서가 모두 이미 참여 중이에요.' })
      }
      setPickerOpen(false)
      if (tab !== 'participants') updateParams({ tab: null })
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setAdding(false)
    }
  }

  if (notFound) return <NotFound />
  if (detail.isPending) {
    return (
      <div className="space-y-4">
        <BackLink />
        <LoadingBlock label="캠페인을 불러오는 중" />
      </div>
    )
  }
  if (detail.isError) {
    return (
      <div className="space-y-4">
        <BackLink />
        <ErrorAlert error={detail.error} title="캠페인을 불러오지 못했어요" onRetry={() => void detail.refetch()} />
      </div>
    )
  }

  const d = detail.data
  const c = d.campaign
  const addDisabledReason = c.status === 'completed' ? '완료된 캠페인에는 인플루언서를 추가할 수 없어요. 먼저 상태를 바꿔 주세요.' : null
  // 실패한 작업 중 지금 캠페인 값으로도 아직 조건이 안 맞는 것 (맞으면 다시 실행만 하면 됩니다)
  const ready = jobReadiness({ name: c.name, recruit_deadline: c.recruit_deadline, guide_content: c.guide_content }, jobs)
  const unresolved = failed.filter((j) => !ready[j.type].ok)
  const allReady = failed.length > 0 && unresolved.length === 0
  const missing = [
    unresolved.some((j) => j.type === 'guide') && '가이드 본문',
    unresolved.some((j) => j.type === 'form') && '모집 마감일',
    unresolved.some((j) => j.type === 'folder') && '캠페인 이름',
  ].filter(Boolean) as string[]
  // '캠페인 정보 입력하기'를 누르면 고칠 칸(폼 순서상 첫 칸)으로 바로 커서를 옮깁니다.
  const firstMissing: CampaignField | undefined = unresolved.some((j) => j.type === 'folder')
    ? 'name'
    : unresolved.some((j) => j.type === 'form')
      ? 'recruit_deadline'
      : unresolved.some((j) => j.type === 'guide')
        ? 'guide_content'
        : undefined

  return (
    <div className="space-y-5">
      <BackLink name={c.name} />

      <div className="sf-rise" style={riseStyle(0)}>
        <DetailHeader
          detail={d}
          failedCount={failed.length}
          statusPending={statusPending}
          onStatusChange={(s) => {
            if (s === c.status) return
            if (s === 'completed') setConfirmStatus(s)
            else void changeStatus(s)
          }}
          onAdd={() => setPickerOpen(true)}
          addDisabledReason={addDisabledReason}
          addPrimary={tab === 'participants'}
        />
      </div>

      {/* 메일·자동화 탭에서는 작업 목록(JobList)이 실패 사유·고칠 곳·다시 실행을 모두 보여 주므로 같은 안내를 겹쳐 띄우지 않습니다. */}
      {failed.length > 0 && tab !== 'automation' && (
        <Notice
          tone="warn"
          // 제목은 건수만 — 작업마다 원인이 달라 한 문장으로 묶으면 사실과 달라질 수 있어, 원인은 아래에 작업별로 적습니다.
          title={allReady ? `입력은 준비됐어요. 실패한 자동화 ${failed.length}건을 다시 실행해 주세요` : `자동화 ${failed.length}건이 실패했어요`}
        >
          <ul className="mt-1 space-y-0.5">
            {failed.map((j) => {
              const lastError = j.last_error ?? '실패 사유가 남지 않았어요.'
              // 지난 실패 뒤 캠페인 값이 바뀌어 사유가 달라졌으면(예: 마감일을 넣었지만 이미 지남) 지금 사유를 보여 줍니다.
              const pc = (j as Partial<AutomationJobItem>).precheck
              const now = pc && !pc.ok && pc.message && pc.message !== j.last_error ? pc.message : null
              return (
                <li key={j.id}>
                  <span className="font-semibold">{JOB_TYPE_LABEL[j.type]}</span>
                  {allReady || ready[j.type].ok ? ` — 지난 실패 사유: ${lastError}` : now ? ` — 지금 상태: ${now}` : ` — ${lastError}`}
                </li>
              )
            })}
          </ul>
          <p className="mt-1.5">
            {allReady
              ? '실패한 작업은 저절로 다시 실행되지 않아요. 메일·자동화 탭에서 다시 실행해 주세요.'
              : missing.length
                ? '캠페인 정보에서 입력한 뒤 메일·자동화 탭에서 다시 실행해 주세요.'
                : '메일·자동화 탭에서 사유를 확인하고 다시 실행해 주세요.'}
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {missing.length > 0 && (
              <Button size="xs" variant="outline" icon={<ArrowRight className="size-3.5" />} onClick={() => goTab('info', firstMissing)}>
                캠페인 정보 입력하기
              </Button>
            )}
            <Button size="xs" variant="outline" onClick={() => goTab('automation', undefined, 'campaign-automation')}>
              자동화 작업 보기
            </Button>
          </div>
        </Notice>
      )}

      {/* 좁은 화면에서는 탭 줄을 두 줄로 접지 않고 한 줄로 옆으로 넘깁니다(고른 탭은 늘 보이게 위에서 옮김). */}
      <div ref={tabsRef} className="sf-rise" style={riseStyle(1)}>
        <Tabs<TabKey>
          value={tab}
          onChange={(t) => updateParams({ tab: t, focus: null })}
          aria-label="캠페인 상세"
          className="w-full sm:w-auto"
          items={[
            // 머리글·목록과 같은 기준(중단 제외)으로 셉니다.
            { key: 'participants', label: '참여 현황', count: c.participant_count },
            { key: 'fulfillment', label: '배송·게시물·성과' },
            {
              key: 'automation',
              label: (
                <span className="inline-flex items-center gap-1.5">
                  메일·자동화
                  {failed.length > 0 && (
                    <span className="rounded-full bg-rose-100 px-1.5 text-xs font-semibold leading-5 text-rose-700" aria-label={`자동화 실패 ${failed.length}건`}>
                      실패 {failed.length}
                    </span>
                  )}
                </span>
              ),
            },
            { key: 'info', label: '캠페인 정보' },
            { key: 'activity', label: '활동' },
          ]}
        />
      </div>

      <div role="tabpanel" aria-label="캠페인 상세 내용" className="sf-rise" style={riseStyle(2)}>
        {tab === 'participants' && (
          <ParticipantsTab detail={d} view={view} onView={(v) => updateParams({ view: v })} onAdd={() => setPickerOpen(true)} addDisabledReason={addDisabledReason} />
        )}
        {tab === 'fulfillment' && (
          <div className="space-y-4">
            <FulfillmentBoard
              campaignId={c.id}
              emptyAction={
                <Button size="sm" variant="outline" onClick={() => goTab('participants')}>
                  참여 현황 보기
                </Button>
              }
            />
            <PostReview campaignId={c.id} />
            <PerformanceSection campaignId={c.id} />
          </div>
        )}
        {tab === 'automation' && <CommsTab campaignId={c.id} jobs={jobs} />}
        {tab === 'info' && <InfoTab detail={d} jobs={jobs} onGoAutomation={() => goTab('automation', undefined, 'campaign-automation')} focusField={focusField} onFocused={clearFocus} />}
        {tab === 'activity' && <ActivityTab detail={d} />}
      </div>

      <InfluencerPicker
        open={pickerOpen}
        onClose={closePicker}
        onConfirm={addPeople}
        excludeIds={d.participants.map((p) => p.influencer.id)}
        defaultCategory={d.request?.category ?? undefined}
        title={`'${c.name}'에 인플루언서 추가`}
        confirmLabel="추가"
        loading={adding}
      />

      <ConfirmDialog
        open={confirmStatus !== null}
        onClose={closeConfirm}
        onConfirm={() => confirmStatus && void changeStatus(confirmStatus)}
        loading={statusPending}
        title="캠페인을 완료로 바꿀까요?"
        description="완료된 캠페인에는 인플루언서를 더 추가할 수 없어요. 참여 현황·기록은 그대로 남고, 상태는 언제든 다시 바꿀 수 있어요."
        confirmLabel="완료로 바꾸기"
      />
    </div>
  )
}

function BackLink({ name }: { name?: string }) {
  return (
    <nav aria-label="위치" className="flex min-w-0 items-center gap-1 text-[13px] text-ink-2">
      <Link to="/admin/campaigns" className="inline-flex shrink-0 items-center gap-0.5 font-medium hover:text-brand-700 pointer-coarse:min-h-10">
        <ChevronLeft className="size-4" aria-hidden />
        캠페인
      </Link>
      {name && (
        <>
          <span className="text-ink-3" aria-hidden>
            /
          </span>
          <span className="truncate text-ink">{name}</span>
        </>
      )}
    </nav>
  )
}

function NotFound() {
  return (
    <div className="space-y-4">
      <BackLink />
      <Card>
        <EmptyState
          titleAs="h1"
          illustration="paperStack"
          title="캠페인을 찾을 수 없어요"
          description="주소가 잘못됐거나 삭제된 캠페인이에요."
          action={
            <LinkButton to="/admin/campaigns" variant="primary">
              캠페인 목록 보기
            </LinkButton>
          }
        />
      </Card>
    </div>
  )
}
