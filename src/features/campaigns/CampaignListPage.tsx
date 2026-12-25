/**
 * 캠페인 목록 (/admin/campaigns) — 파이프라인 보드.
 * 수락한 광고주 요청 1건 = 캠페인 1개. 머리글 → 상단 숫자(보기 전용) → 검색·거르기·보기 전환(보드 | 표) → 상태별 열(모집 중/진행 중/완료/일시중지).
 * 보기 방식·검색어·거르기는 주소(?view=&q=&failed=&stage=&status=)에 남겨 새로 고치거나 링크로 공유해도 그대로 보입니다.
 *  - failed=1: 자동화가 실패한 캠페인만 · stage=content_review: 콘텐츠 검수 단계 참여자가 있는 캠페인만(홈 '오늘 할 일'에서 옴)
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { ClipboardCheck, X } from 'lucide-react'
import { CAMPAIGN_STATUSES, CAMPAIGN_STATUS_LABEL, PARTICIPATION_STAGE_LABEL, type CampaignStatus } from '../../../shared/domain'
import type { Campaign } from '../../../shared/types'
import { josa } from '../../../shared/text'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button, LinkButton } from '@/components/ui/button'
import { EmptyState, ErrorAlert, LoadingBlock, PageHeader, Spinner, StatCard } from '@/components/ui/feedback'
import { SearchInput } from '@/components/ui/form'
import { CountUp, riseStyle } from '@/components/ui/motion'
import { cn } from '@/lib/cn'
import { Card, Tabs } from '@/components/ui/surface'
import { useCampaignList } from './api'
import { CampaignBoard, CampaignTable } from './CampaignListViews'
import { POSTED_LABEL, StageLegend, ViewToggle, selectedCount, type ViewMode } from './parts'

type StatusTab = 'all' | CampaignStatus
const S = CAMPAIGN_STATUS_LABEL
const LABEL = PARTICIPATION_STAGE_LABEL

function parseStatus(v: string | null): StatusTab {
  return (CAMPAIGN_STATUSES as readonly string[]).includes(v ?? '') ? (v as CampaignStatus) : 'all'
}

/** 좁은 칸에서도 '이름 숫자'가 갈라지지 않게 묶음 안은 줄바꿈하지 않는 공백으로 잇습니다. */
const pair = (label: string, n: number) => `${label}\u00a0${n}`

function summarize(items: Campaign[]) {
  const byStatus = Object.fromEntries(CAMPAIGN_STATUSES.map((s) => [s, 0])) as Record<CampaignStatus, number>
  let participants = 0
  let applicants = 0
  let posted = 0
  let done = 0
  let failedJobs = 0
  let failedCampaigns = 0
  for (const c of items) {
    byStatus[c.status]++
    participants += selectedCount(c.stage_counts)
    applicants += c.stage_counts.applied ?? 0
    posted += (c.stage_counts.upload_confirmed ?? 0) + (c.stage_counts.settled ?? 0)
    done += c.stage_counts.settled ?? 0
    failedJobs += c.failed_jobs
    if (c.failed_jobs > 0) failedCampaigns++
  }
  return { byStatus, participants, applicants, posted, done, failedJobs, failedCampaigns, total: items.length }
}

export default function CampaignListPage() {
  usePageTitle('캠페인')
  const [searchParams, setSearchParams] = useSearchParams()
  const view: ViewMode = searchParams.get('view') === 'table' ? 'table' : 'board'
  const q = (searchParams.get('q') ?? '').trim()
  const failedOnly = searchParams.get('failed') === '1'
  const reviewOnly = searchParams.get('stage') === 'content_review'
  const statusTab = parseStatus(searchParams.get('status'))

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
          if (next.get('view') === 'board') next.delete('view')
          if (next.get('status') === 'all') next.delete('status')
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  /* ── 검색(입력 후 0.3초 뒤 주소에 반영) ── */
  const [term, setTerm] = useState(q)
  useEffect(() => setTerm(q), [q])
  useEffect(() => {
    const t = term.trim()
    if (t === q) return
    const timer = window.setTimeout(() => updateParams({ q: t || null }), 300)
    return () => window.clearTimeout(timer)
  }, [term, q, updateParams])

  /* ── 데이터: 숫자 카드는 전체 기준, 목록은 검색 결과 기준 ── */
  const all = useCampaignList('')
  const searched = useCampaignList(q, { enabled: q !== '' })
  const source = q ? searched : all
  const allItems = useMemo(() => all.data?.items ?? [], [all.data])
  const kpi = useMemo(() => summarize(allItems), [allItems])

  const matched = useMemo(
    () => (source.data?.items ?? []).filter((c) => (!failedOnly || c.failed_jobs > 0) && (!reviewOnly || (c.stage_counts.content_review ?? 0) > 0)),
    [source.data, failedOnly, reviewOnly],
  )
  const tabCounts = useMemo(() => summarize(matched).byStatus, [matched])
  const visible = view === 'table' && statusTab !== 'all' ? matched.filter((c) => c.status === statusTab) : matched

  const hasFilters = !!q || failedOnly || reviewOnly
  const resetFilters = () => {
    setTerm('')
    updateParams({ q: null, failed: null, stage: null, status: null })
  }

  return (
    <div className="space-y-6">
      {/* ── 머리글 — 다른 화면(요청 검토 등)과 같은 맨바탕 머리글 ── */}
      <PageHeader
        className="sf-rise"
        title="캠페인"
        description="수락한 요청마다 캠페인이 하나씩 열려요. 카드를 누르면 참여자·배송·메일을 한 화면에서 봐요."
        actions={
          <LinkButton to="/admin/requests" variant="outline" icon={<ClipboardCheck className="size-4" />}>
            캠페인 요청 보기
          </LinkButton>
        }
      />

      {all.isError ? (
        <ErrorAlert error={all.error} title="캠페인 목록을 불러오지 못했어요" onRetry={() => void all.refetch()} />
      ) : all.isPending ? (
        <LoadingBlock label="캠페인 목록을 불러오는 중" />
      ) : allItems.length === 0 ? (
        <Card className="sf-rise" style={riseStyle(1)}>
          <EmptyState
            illustration="clipboardList"
            title="아직 캠페인이 없어요"
            description="광고주 요청을 수락하면 캠페인이 만들어지고 자동화 작업 4개가 함께 실행돼요."
            action={
              <LinkButton to="/admin/requests" variant="primary" icon={<ClipboardCheck className="size-4" />}>
                캠페인 요청 보기
              </LinkButton>
            }
          />
        </Card>
      ) : (
        <>
          {/* ── 숫자 — 요약만 보여 줍니다(거르기는 아래 검색 줄의 버튼으로). 아이콘·색 타일 없이 이름·숫자·풀이 ── */}
          <div className="sf-rise grid grid-cols-2 gap-3 lg:grid-cols-4" style={riseStyle(1)}>
            {/* 사이드바 배지·홈 '모집·진행 중 캠페인'과 같은 기준과 이름 (모집 중 + 진행 중) */}
            <StatCard
              label="모집·진행 중 캠페인"
              value={
                <>
                  <CountUp value={kpi.byStatus.recruiting + kpi.byStatus.in_progress} />개
                </>
              }
              hint={[pair(S.recruiting, kpi.byStatus.recruiting), pair(S.in_progress, kpi.byStatus.in_progress), pair(S.paused, kpi.byStatus.paused), pair(S.completed, kpi.byStatus.completed)].join(' · ')}
            />
            <StatCard
              label="참여 인플루언서"
              value={
                <>
                  <CountUp value={kpi.participants} />명
                </>
              }
              hint={`${LABEL.approved} 이후 · ${kpi.applicants ? `${pair(LABEL.applied, kpi.applicants)}명은 따로` : `${LABEL.dropped} 제외`}`}
            />
            <StatCard
              label={POSTED_LABEL}
              value={
                <>
                  <CountUp value={kpi.posted} />건
                </>
              }
              hint={`${pair(LABEL.upload_confirmed, kpi.posted - kpi.done)} · ${pair(LABEL.settled, kpi.done)}`}
            />
            <StatCard
              label="자동화 실패 캠페인"
              value={
                <>
                  <CountUp value={kpi.failedCampaigns} className={cn(kpi.failedCampaigns > 0 && 'text-rose-700')} />개
                </>
              }
              hint={kpi.failedJobs ? `실패 작업 ${kpi.failedJobs}건` : '실패한 작업이 없어요'}
            />
          </div>

          {/* ── 목록 ── */}
          <section aria-label="캠페인 목록" className="sf-rise space-y-3" style={riseStyle(2)}>
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-full sm:w-80">
                <label htmlFor="campaign-search" className="sr-only">
                  캠페인 검색
                </label>
                <SearchInput id="campaign-search" aria-label="캠페인 검색" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="캠페인·제품·광고주·코드" autoComplete="off" />
              </div>
              {(kpi.failedCampaigns > 0 || failedOnly) && (
                <FilterToggle pressed={failedOnly} onClick={() => updateParams({ failed: failedOnly ? null : '1' })} tone="danger">
                  자동화 실패만
                </FilterToggle>
              )}
              {(reviewOnly || allItems.some((c) => (c.stage_counts.content_review ?? 0) > 0)) && (
                <FilterToggle pressed={reviewOnly} onClick={() => updateParams({ stage: reviewOnly ? null : 'content_review' })}>
                  {LABEL.content_review} 대기만
                </FilterToggle>
              )}
              <div className="ml-auto flex items-center gap-3">
                <p className="text-[13px] text-ink-2" aria-live="polite">
                  {source.data ? (
                    <>
                      {hasFilters ? '조건에 맞는 캠페인 ' : '전체 '}
                      <strong className="tabular font-semibold text-ink">{matched.length}</strong>개
                    </>
                  ) : (
                    '찾는 중'
                  )}
                  {source.isFetching && source.data && <Spinner className="ml-2 align-middle" />}
                </p>
                <ViewToggle value={view} onChange={(v) => updateParams({ view: v })} />
              </div>
            </div>

            {/* 카드·표의 막대 색 = 참여 단계 */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-xs text-ink-2">막대 색</span>
              <StageLegend />
            </div>

            {source.isError && !source.data ? (
              // 전체 목록 오류는 위에서 이미 보여 줍니다. 검색 오류만 여기서 보여 줍니다.
              q ? <ErrorAlert error={source.error} title="검색하지 못했어요" onRetry={() => void source.refetch()} /> : null
            ) : !source.data ? (
              <LoadingBlock label="검색하는 중" />
            ) : matched.length === 0 ? (
              <Card>
                <EmptyState
                  compact
                  illustration="clipboardList"
                  title="조건에 맞는 캠페인이 없어요"
                  description={
                    q
                      ? `${josa(`'${q}'`, '으로/로')} 찾은 캠페인이 없어요. 이름·제품명·광고주·캠페인 코드로 다시 찾아보세요.`
                      : reviewOnly
                        ? `${LABEL.content_review}할 참여자가 있는 캠페인이 없어요.`
                        : '자동화가 실패한 캠페인이 없어요.'
                  }
                  action={
                    <Button size="sm" variant="outline" onClick={resetFilters}>
                      조건 지우기
                    </Button>
                  }
                />
              </Card>
            ) : view === 'board' ? (
              <CampaignBoard items={matched} />
            ) : (
              <Card className="overflow-hidden">
                <div className="border-b border-line px-4 py-3">
                  <Tabs<StatusTab>
                    size="sm"
                    value={statusTab}
                    onChange={(k) => updateParams({ status: k })}
                    aria-label="캠페인 상태"
                    items={[
                      { key: 'all', label: '전체', count: matched.length },
                      ...CAMPAIGN_STATUSES.map((s) => ({ key: s as StatusTab, label: S[s], count: tabCounts[s] })),
                    ]}
                  />
                </div>
                {visible.length ? (
                  <CampaignTable items={visible} />
                ) : (
                  <EmptyState compact illustration="clipboardList" title={`${S[statusTab as CampaignStatus]} 캠페인이 없어요`} />
                )}
              </Card>
            )}
          </section>
        </>
      )}
    </div>
  )
}

/** 목록 거르기 버튼 — 누르면 켜지고(aria-pressed), 다시 누르면 꺼집니다. */
function FilterToggle({ pressed, onClick, tone = 'neutral', children }: { pressed: boolean; onClick: () => void; tone?: 'neutral' | 'danger'; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium ring-1 ring-inset transition-colors pointer-coarse:h-10',
        pressed
          ? tone === 'danger'
            ? 'bg-rose-50 text-rose-700 ring-rose-200 hover:bg-rose-100'
            : 'bg-brand-50 text-brand-700 ring-brand-200 hover:bg-brand-100'
          : 'bg-white text-ink-2 ring-line-strong hover:bg-slate-50 hover:text-ink',
      )}
    >
      {children}
      {pressed && <X className="size-3.5" aria-hidden />}
    </button>
  )
}
