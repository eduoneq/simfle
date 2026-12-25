/**
 * 요청 검토 (/admin/requests, /admin/requests/:id)
 * 구성: 상단 숫자(검토 중·수락·반려·평균 대기) → 상태 탭(건수) + 검색 → 표(빠른 수락·반려) → 상세 서랍.
 * 상태 이름은 shared/domain 의 REQUEST_STATUS_LABEL(코드 키 reviewing·approved·rejected 는 그대로).
 * 탭·검색어·페이지는 주소(?status=&q=&page=)에 남겨, 서랍을 열고 닫아도 목록 위치가 유지됩니다.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { Check, ExternalLink, RefreshCw, ShieldAlert, X } from 'lucide-react'
import { REQUEST_STATUS_LABEL, campaignCode } from '../../../shared/domain'
import type { CampaignRequest, RequestCounts } from '../../../shared/types'
import { cn } from '@/lib/cn'
import { formatFullDateTime, formatKRW, formatKRWCompact, formatNumber, formatRelative } from '@/lib/format'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button, LinkButton } from '@/components/ui/button'
import { EmptyState, ErrorAlert, LoadingBlock, PageHeader, Pagination, StatCard } from '@/components/ui/feedback'
import { SearchInput } from '@/components/ui/form'
import { CountUp, riseStyle } from '@/components/ui/motion'
import { Avatar, Card, Table, TableWrap, Tabs, Td, Th, Tr } from '@/components/ui/surface'
import { RequestStatusBadge } from '@/components/status'
import { REQUEST_TABS, formatDuration, isSameSeoulDay, useRequestList, useReviewingSnapshot, type ApproveResponse, type RejectResponse, type RequestTab } from './lib'
import { InlineSkeleton, PerHeadBudget, ProductLink, SampleBadge } from './parts'
import { ApproveDialog, RejectDialog } from './ReviewDialogs'
import { RequestDrawer, type ReviewOutcome } from './RequestDrawer'

const TAB_LABEL: Record<RequestTab, string> = { ...REQUEST_STATUS_LABEL, all: '전체' }
const ACCEPT = REQUEST_STATUS_LABEL.approved
const DECLINE = REQUEST_STATUS_LABEL.rejected
const DEFAULT_PAGE_SIZE = 20

/** '율/률' — 받침이 없거나 ㄴ 받침이면 '율'(승인율·반려율), 그 밖의 받침이면 '률'(수락률) */
function rateWord(label: string): string {
  const code = label.charCodeAt(label.length - 1) - 0xac00
  const jong = code >= 0 && code < 11172 ? code % 28 : 0
  return `${label}${jong === 0 || jong === 4 ? '율' : '률'}`
}

function parseTab(v: string | null): RequestTab {
  return (REQUEST_TABS as string[]).includes(v ?? '') ? (v as RequestTab) : 'reviewing'
}

type DialogState = { kind: 'approve' | 'reject'; request: CampaignRequest; source: 'row' | 'drawer' } | null

export default function RequestQueuePage() {
  usePageTitle('요청 검토')
  const { id: rawId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()

  const status = parseTab(searchParams.get('status'))
  const q = (searchParams.get('q') ?? '').trim()
  const page = Math.max(1, Math.floor(Number(searchParams.get('page'))) || 1)
  const pageSize = Math.min(100, Math.max(5, Math.floor(Number(searchParams.get('size'))) || DEFAULT_PAGE_SIZE))
  const selected = rawId ?? null

  /* ── 주소 상태 갱신 ── */
  /** push: 탭·페이지 이동은 방문 기록에 남겨 뒤로/앞으로 가기로 오갈 수 있게, 검색어 입력·자동 보정은 바꿔치기(replace) */
  const updateParams = useCallback(
    (patch: Record<string, string | null>, push = false) => {
      setSearchParams(
        () => {
          // setSearchParams 의 prev 는 마지막으로 그린 화면 기준이라, 탭을 빠르게 연달아 바꾸면 앞의 변경을 되돌립니다.
          // 주소창의 최신 값에서 시작합니다.
          const next = new URLSearchParams(window.location.search)
          for (const [k, v] of Object.entries(patch)) {
            if (v === null || v === '') next.delete(k)
            else next.set(k, v)
          }
          if (next.get('status') === 'reviewing') next.delete('status')
          if (next.get('page') === '1') next.delete('page')
          return next
        },
        { replace: !push },
      )
    },
    [setSearchParams],
  )

  const setTab = (tab: RequestTab) => {
    // 화면의 status 는 이동이 그려지기 전까지 예전 값이라, 주소창의 최신 값과 비교합니다(탭 화살표 연타).
    if (tab !== parseTab(new URLSearchParams(window.location.search).get('status'))) updateParams({ status: tab, page: null }, true)
  }

  /* ── 검색(입력 후 0.3초 뒤 반영) ── */
  const [term, setTerm] = useState(q)
  useEffect(() => setTerm(q), [q])
  useEffect(() => {
    const t = term.trim()
    if (t === q) return
    const timer = window.setTimeout(() => updateParams({ q: t || null, page: null }), 300)
    return () => window.clearTimeout(timer)
  }, [term, q, updateParams])

  /* ── 데이터 ── */
  const list = useRequestList({ status, q: q || undefined, page, page_size: pageSize })
  const snapshot = useReviewingSnapshot()
  const searchMiss = !!q && status !== 'all' && list.data?.total === 0 && !list.isPlaceholderData
  const elsewhere = useRequestList({ status: 'all', q: q || undefined, page: 1, page_size: 1 }, searchMiss)

  const counts: RequestCounts | undefined = list.data?.counts ?? snapshot.data?.counts
  const total = list.data?.total ?? 0

  // 처리 후 마지막 페이지가 비면 앞 페이지로
  useEffect(() => {
    if (!list.data || list.isPlaceholderData) return
    const pages = Math.max(1, Math.ceil(list.data.total / pageSize))
    if (page > pages) updateParams({ page: pages > 1 ? String(pages) : null })
  }, [list.data, list.isPlaceholderData, page, pageSize, updateParams])

  /* ── 서랍 ── */
  const [recent, setRecent] = useState<{ id: number; outcome: ReviewOutcome } | null>(null)
  const [conflict, setConflict] = useState<{ id: number; code: string; message: string } | null>(null)
  const drawerOpen = selected !== null
  const openDrawer = useCallback(
    // 서랍이 이미 열려 있으면(예: 알림의 '결과 보기') 바꿔치기해서, 닫을 때 앞 서랍이 아니라 목록으로 돌아가게 합니다.
    (id: number) => navigate({ pathname: `/admin/requests/${id}`, search: location.search }, { replace: drawerOpen, state: { fromList: true } }),
    [navigate, location.search, drawerOpen],
  )
  const openedFromList = (location.state as { fromList?: boolean } | null)?.fromList === true
  const dialogOpenRef = useRef(false)
  const closeDrawer = useCallback(() => {
    // 서랍 위에 대화상자가 열려 있으면 Esc 가 서랍까지 닫지 않게 합니다.
    if (dialogOpenRef.current) return
    setRecent(null)
    setConflict((c) => (c && c.id === Number(rawId) ? null : c))
    // 목록에서 연 서랍은 뒤로 가기로 닫아, 닫은 뒤 '뒤로'를 눌러도 서랍이 다시 열리지 않게 합니다.
    if (openedFromList) navigate(-1)
    else navigate({ pathname: '/admin/requests', search: location.search }, { replace: true })
  }, [navigate, location.search, rawId, openedFromList])

  // /admin/requests/REQ-0005 처럼 코드로 들어오면 번호 주소로 바꿔 줍니다.
  const codeMatch = selected !== null ? /^REQ[\s_\-–—]*0*(\d{1,9})$/i.exec(selected) : null
  const codeId = codeMatch ? Number(codeMatch[1]) : null
  useEffect(() => {
    if (codeId) navigate({ pathname: `/admin/requests/${codeId}`, search: location.search }, { replace: true, state: location.state })
  }, [codeId, navigate, location.search, location.state])

  /* ── 수락·반려 ── */
  const [dialog, setDialog] = useState<DialogState>(null)
  dialogOpenRef.current = dialog !== null

  const closeDialog = useCallback(() => setDialog(null), [])
  const askApprove = useCallback((request: CampaignRequest, source: 'row' | 'drawer') => {
    setConflict(null)
    setDialog({ kind: 'approve', request, source })
  }, [])
  const askReject = useCallback((request: CampaignRequest, source: 'row' | 'drawer') => {
    setConflict(null)
    setDialog({ kind: 'reject', request, source })
  }, [])

  const fromRow = dialog?.source === 'row'

  // 목록 행에서 수락·반려하면 그 행(버튼)이 목록에서 사라져 포커스가 문서 맨 앞으로 빠졌습니다.
  // 새 목록이 오면 같은 자리의 다음 행(없으면 앞 행) 처리 버튼으로, 남은 행이 없으면 지금 탭으로 포커스를 옮깁니다.
  const itemsRef = useRef<CampaignRequest[]>([])
  const [refocus, setRefocus] = useState<{ id: number; index: number } | null>(null)
  const rememberRow = useCallback((request: CampaignRequest) => {
    setRefocus({ id: request.id, index: Math.max(0, itemsRef.current.findIndex((r) => r.id === request.id)) })
  }, [])
  // 서랍에서 처리하면 결과를 서랍 안(완료 안내 + 결과 요약)에 보여 주므로 알림(토스트)을 띄우지 않습니다.
  // (오른쪽 아래 토스트가 서랍 아래쪽의 '안내 메일 검토'·'캠페인 열기' 버튼을 가렸습니다)
  const onApproved = useCallback(
    (request: CampaignRequest, res: ApproveResponse) => {
      setDialog(null)
      setRecent({ id: request.id, outcome: 'approved' })
      if (!fromRow) return
      rememberRow(request)
      toast.success(`${request.code} 요청을 ${ACCEPT}했어요`, {
        description: res.email_draft_id
          ? '캠페인을 만들고 자동화를 실행했어요. 안내 메일은 초안으로만 만들었으니 메일 화면에서 검토한 뒤 보내 주세요.'
          : '캠페인을 만들고 자동화를 실행했어요. 광고주 이메일이 없어 메일 초안은 만들지 않았어요.',
        action: { label: '결과 보기', onClick: () => openDrawer(request.id) },
      })
    },
    [fromRow, openDrawer, rememberRow],
  )
  const onRejected = useCallback(
    (request: CampaignRequest, res: RejectResponse) => {
      setDialog(null)
      setRecent({ id: request.id, outcome: 'rejected' })
      if (!fromRow) return
      rememberRow(request)
      toast.success(`${request.code} 요청을 ${DECLINE}했어요`, {
        description: res.email_draft_id
          ? '사유가 광고주 진행 현황에 보여요. 안내 메일은 초안으로 만들었으니 메일 화면에서 검토한 뒤 보내 주세요.'
          : '사유가 광고주 진행 현황에 보여요. 광고주 이메일이 없어 메일 초안은 만들지 않았어요.',
        action: { label: '결과 보기', onClick: () => openDrawer(request.id) },
      })
    },
    [fromRow, openDrawer, rememberRow],
  )
  const onConflict = useCallback(
    (request: CampaignRequest, message: string) => {
      setDialog(null)
      setConflict({ id: request.id, code: request.code, message })
      // 서랍에서는 서랍 맨 위 안내로 충분합니다. 목록에서 처리했다면 위쪽 안내가 화면 밖일 수 있어 알림도 띄웁니다.
      if (fromRow) toast.error(`${request.code} 처리하지 못했어요`, { description: message })
    },
    [fromRow],
  )

  const drawerRawId = codeId ? String(codeId) : selected
  const drawerId = drawerRawId !== null && /^\d+$/.test(drawerRawId) ? Number(drawerRawId) : null
  const conflictInDrawer = conflict && drawerId === conflict.id ? conflict.message : null
  const conflictInList = conflict && drawerId !== conflict.id ? conflict : null

  /* ── KPI ── */
  const kpi = useMemo(() => {
    const items = snapshot.data?.items ?? []
    const now = Date.now()
    const waits = items.map((r) => now - new Date(r.created_at).getTime()).filter((n) => Number.isFinite(n))
    const avg = waits.length ? waits.reduce((s, n) => s + n, 0) / waits.length : null
    const oldest = items[0] ?? null
    return {
      avg,
      oldest,
      oldestWait: oldest ? now - new Date(oldest.created_at).getTime() : null,
      today: items.filter((r) => isSameSeoulDay(r.created_at)).length,
      truncated: (snapshot.data?.counts.reviewing ?? 0) > items.length,
    }
  }, [snapshot.data])
  const processed = (counts?.approved ?? 0) + (counts?.rejected ?? 0)
  const approvalRate = processed ? Math.round(((counts?.approved ?? 0) / processed) * 100) : null
  // 불러오는 중에는 자리표시, 불러오지 못했으면 '-' — "처리한 요청 없음·대기 중인 요청이 없어요"처럼 사실이 아닌 안내를 보이지 않습니다.
  const countsFailed = !counts && (!!list.error || !!snapshot.error)
  const snapshotFailed = !snapshot.data && !!snapshot.error
  const kpiValue = (n: number | undefined, w = 'w-10') => (counts ? <CountUp value={n ?? 0} /> : countsFailed ? '-' : <InlineSkeleton className={cn('h-7', w)} />)

  const items = list.data?.items ?? []
  itemsRef.current = items

  useEffect(() => {
    if (!refocus || !list.data || list.isPlaceholderData) return
    // 처리한 요청이 아직 검토 중으로 남아 있으면 새 목록을 기다립니다.
    if (items.some((r) => r.id === refocus.id && r.status === 'reviewing')) return
    setRefocus(null)
    const visible = (el: Element) => el.getClientRects().length > 0
    const target = items[refocus.index] ?? items[refocus.index - 1] ?? items[items.length - 1]
    const row = target ? Array.from(document.querySelectorAll(`[data-request-row="${target.id}"]`)).find(visible) : undefined
    const next =
      row?.querySelector<HTMLElement>('[data-quick-action]') ??
      row?.querySelector<HTMLElement>('a[href], button') ??
      document.querySelector<HTMLElement>('[data-request-queue] [role="tab"][aria-selected="true"]')
    next?.focus()
  }, [refocus, items, list.data, list.isPlaceholderData])

  return (
    <div className="space-y-6">
      <PageHeader
        className="sf-rise"
        title="요청 검토"
        description="광고주가 보낸 캠페인 요청을 먼저 들어온 순서대로 검토해요."
        actions={
          <LinkButton to="/apply" target="_blank" rel="noreferrer" variant="outline" icon={<ExternalLink className="size-4" />}>
            광고주 요청 폼
          </LinkButton>
        }
      />

      {/* 숫자 카드 — 요약만 보여 줍니다(거르기는 아래 상태 탭 하나로). 아이콘 없이 이름·숫자·비교만 */}
      <div className="sf-rise grid grid-cols-2 gap-3 xl:grid-cols-4" style={riseStyle(1)}>
        <StatCard
          label={REQUEST_STATUS_LABEL.reviewing}
          value={kpiValue(counts?.reviewing)}
          hint={
            !counts || !snapshot.data
              ? countsFailed
                ? '불러오지 못했어요'
                : undefined
              : kpi.truncated
                ? '100건이 넘게 기다리고 있어요. 오래된 요청부터 봐 주세요'
                : kpi.today
                  ? `그중 오늘 들어온 요청 ${kpi.today}건`
                  : '오늘 들어온 요청 없음'
          }
        />
        <StatCard
          label={ACCEPT}
          value={kpiValue(counts?.approved)}
          hint={!counts ? (countsFailed ? '불러오지 못했어요' : undefined) : approvalRate === null ? '처리한 요청 없음' : `${rateWord(ACCEPT)} ${approvalRate}% · 처리 ${formatNumber(processed)}건`}
        />
        <StatCard
          label={DECLINE}
          value={kpiValue(counts?.rejected)}
          hint="사유가 광고주 화면에 보여요"
        />
        <StatCard
          label="평균 대기 시간"
          value={snapshot.data ? (kpi.avg === null ? '없음' : formatDuration(kpi.avg)) : snapshotFailed ? '-' : <InlineSkeleton className="h-7 w-16" />}
          hint={
            !snapshot.data
              ? snapshotFailed
                ? '불러오지 못했어요'
                : undefined
              : kpi.oldest && kpi.oldestWait !== null
                ? (
                    <>
                      {/* 'REQ-0005' 가 붙임표에서 줄바꿈되지 않게 묶습니다. */}
                      가장 오래 기다린 <span className="whitespace-nowrap">{kpi.oldest.code}</span> · {formatDuration(kpi.oldestWait)}
                      {kpi.truncated ? ' (오래된 100건 기준)' : ''}
                    </>
                  )
                : '기다리는 요청이 없어요'
          }
        />
      </div>

      {conflictInList && (
        <div role="alert" className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{conflictInList.code} 처리하지 못했어요</p>
            <p className="mt-0.5 break-words">{conflictInList.message}</p>
            <p className="mt-1 text-xs text-amber-800">목록을 최신 상태로 새로 불러왔어요.</p>
          </div>
          <Button variant="ghost" size="icon-sm" aria-label="안내 닫기" onClick={() => setConflict(null)} className="text-amber-900 hover:bg-amber-100">
            <X className="size-4" />
          </Button>
        </div>
      )}

      <Card className="sf-rise overflow-hidden" style={riseStyle(2)} data-request-queue="">
        {/* 탭 + 검색 */}
        <div className="flex flex-col gap-3 border-b border-line px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
          <Tabs<RequestTab>
            aria-label="요청 상태"
            items={REQUEST_TABS.map((key) => ({ key, label: TAB_LABEL[key], count: counts?.[key] }))}
            value={status}
            onChange={setTab}
            className="w-full sm:w-auto"
          />
          <div className="flex items-center gap-2">
            <SearchInput
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="회사·제품·담당자·REQ 코드"
              aria-label="요청 검색 (회사·제품·담당자·REQ 코드)"
              className="min-w-0 flex-1 lg:w-80 lg:flex-none"
            />
            {/* 새로 고치는 동안에는 아이콘 자리에 파형(Button loading) — 회전 표시는 쓰지 않습니다. */}
            <Button
              variant="outline"
              size="icon"
              aria-label="목록 새로 고침"
              title="목록 새로 고침"
              loading={list.isFetching && !list.isLoading}
              icon={<RefreshCw className="size-4" />}
              onClick={() => {
                list.refetch()
                snapshot.refetch()
              }}
            />
          </div>
        </div>

        {q && list.data && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-slate-50 px-5 py-2 text-[13px] text-ink-2">
            <span>
              ‘<b className="font-semibold text-ink">{q}</b>’ 검색 결과 <b className="tabular font-semibold text-ink">{formatNumber(total)}</b>건 · {TAB_LABEL[status]}
            </span>
            <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => setTerm('')}>
              검색 지우기
            </button>
          </div>
        )}

        {list.error && !list.data ? (
          <div className="p-5">
            <ErrorAlert error={list.error} title="요청 목록을 불러오지 못했어요" onRetry={() => list.refetch()} />
          </div>
        ) : list.isLoading ? (
          <LoadingBlock label="요청 목록을 불러오는 중…" className="px-5" />
        ) : items.length === 0 ? (
          <QueueEmpty
            status={status}
            q={q}
            elsewhere={searchMiss && !elsewhere.isPlaceholderData ? elsewhere.data?.total ?? null : null}
            onShowAll={() => setTab('all')}
            onShowReviewing={() => setTab('reviewing')}
            onClear={() => setTerm('')}
          />
        ) : (
          <div className={cn('transition-opacity', list.isPlaceholderData && 'opacity-60')}>
            {list.error && (
              <div className="px-5 pt-4">
                <ErrorAlert error={list.error} title="목록을 새로 고치지 못했어요" onRetry={() => list.refetch()} />
              </div>
            )}
            {/* 데스크톱: 표 */}
            {/* 1280 화면(본문 약 970px)에서 가로 스크롤 없이 '처리' 버튼까지 보이도록: 접수 시각은 코드 아래에 두고, 금액은 한 줄로 둡니다. */}
            <TableWrap className="hidden md:block">
              <Table className="min-w-[900px]">
                <thead>
                  <tr>
                    <Th className="w-[92px] px-3">코드 · 접수</Th>
                    <Th className="px-3">광고주</Th>
                    <Th className="px-3">제품</Th>
                    <Th className="px-3 text-right">월 예산</Th>
                    <Th className="px-3 text-right">최소 인원</Th>
                    <Th className="px-3 text-right" title="월 예산 ÷ 최소 인플루언서 수">
                      인당 예산
                    </Th>
                    <Th className="px-3">상태</Th>
                    <Th className="px-3 text-right">처리</Th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((r) => (
                    <RequestRow
                      key={r.id}
                      r={r}
                      selected={drawerId === r.id}
                      onOpen={() => openDrawer(r.id)}
                      onApprove={() => askApprove(r, 'row')}
                      onReject={() => askReject(r, 'row')}
                    />
                  ))}
                </tbody>
              </Table>
            </TableWrap>
            {/* 모바일: 카드 */}
            <ul className="divide-y divide-line md:hidden">
              {items.map((r) => (
                <RequestCard
                  key={r.id}
                  r={r}
                  selected={drawerId === r.id}
                  onOpen={() => openDrawer(r.id)}
                  onApprove={() => askApprove(r, 'row')}
                  onReject={() => askReject(r, 'row')}
                />
              ))}
            </ul>
            <div className="border-t border-line">
              {total > pageSize ? (
                <Pagination page={page} pageSize={pageSize} total={total} onChange={(p) => updateParams({ page: String(p) }, true)} />
              ) : (
                <p className="tabular px-5 py-3 text-[13px] text-ink-2">
                  {status === 'reviewing' ? '먼저 들어온 요청부터' : '최근 처리한 순서'} · 총 {formatNumber(total)}건
                </p>
              )}
            </div>
          </div>
        )}
      </Card>

      <RequestDrawer
        rawId={drawerRawId}
        onClose={closeDrawer}
        onApprove={(r) => askApprove(r, 'drawer')}
        onReject={(r) => askReject(r, 'drawer')}
        conflictMessage={conflictInDrawer}
        justReviewed={recent && drawerId === recent.id ? recent.outcome : null}
      />

      <ApproveDialog request={dialog?.kind === 'approve' ? dialog.request : null} onClose={closeDialog} onApproved={onApproved} onConflict={onConflict} />
      <RejectDialog request={dialog?.kind === 'reject' ? dialog.request : null} onClose={closeDialog} onRejected={onRejected} onConflict={onConflict} />
    </div>
  )
}

/* ── 행 / 카드 ─────────────────────────────────────────── */

interface RowProps {
  r: CampaignRequest
  selected: boolean
  onOpen: () => void
  onApprove: () => void
  onReject: () => void
}

function stop(fn: () => void) {
  return (e: MouseEvent) => {
    e.stopPropagation()
    fn()
  }
}

/** 행마다 반복되는 버튼이라 조용한 색(테두리·옅은 파랑)으로 — 화면의 주 버튼은 서랍의 '수락하기' 하나입니다. */
function QuickActions({ onApprove, onReject, r, full = false }: { onApprove: () => void; onReject: () => void; r: CampaignRequest; full?: boolean }) {
  return (
    // 표 안에서는 칸이 좁아지면 버튼을 두 줄로 내립니다(오른쪽 끝에서 잘리지 않게).
    <div className={cn('flex items-center gap-1.5', full ? 'grid grid-cols-2' : 'flex-wrap justify-end')}>
      <Button
        variant="outline"
        size={full ? 'sm' : 'xs'}
        icon={<X className="size-3.5" />}
        onClick={stop(onReject)}
        aria-label={`${r.code} ${DECLINE}하기`}
        data-quick-action=""
        className={full ? 'w-full' : undefined}
      >
        {DECLINE}하기
      </Button>
      <Button
        variant="secondary"
        size={full ? 'sm' : 'xs'}
        icon={<Check className="size-3.5" />}
        onClick={stop(onApprove)}
        aria-label={`${r.code} ${ACCEPT}하기`}
        data-quick-action=""
        className={full ? 'w-full' : undefined}
      >
        {ACCEPT}하기
      </Button>
    </div>
  )
}

function ProcessedCell({ r }: { r: CampaignRequest }) {
  if (r.status === 'approved' && r.campaign_id) {
    return (
      <span className="inline-flex flex-col items-end gap-0.5">
        <Link
          to={`/admin/campaigns/${r.campaign_id}`}
          onClick={(e) => e.stopPropagation()}
          className="tabular inline-flex items-center gap-1 text-[13px] font-medium text-brand-700 hover:underline"
          title="만들어진 캠페인 보기"
        >
          {campaignCode(r.campaign_id)}
          <ExternalLink className="size-3" aria-hidden />
        </Link>
        <span className="text-xs text-ink-2" title={formatFullDateTime(r.reviewed_at)}>
          {formatRelative(r.reviewed_at)}
        </span>
      </span>
    )
  }
  return (
    <span className="inline-flex flex-col items-end gap-0.5">
      <span className="text-[13px] text-ink-2" title={formatFullDateTime(r.reviewed_at)}>
        {formatRelative(r.reviewed_at)}
      </span>
      {r.rejection_reason && (
        // 한 줄로 자르면 사유 길이만큼 처리 칸이 넓어져 표가 1280 화면에서 넘칩니다. 두 줄까지 접어 보여 줍니다.
        <span className="line-clamp-2 max-w-[180px] text-right text-xs leading-snug text-rose-700" title={r.rejection_reason}>
          {r.rejection_reason}
        </span>
      )}
    </span>
  )
}

function RequestRow({ r, selected, onOpen, onApprove, onReject }: RowProps) {
  return (
    <Tr interactive selected={selected} onClick={onOpen} data-request-row={r.id}>
      <Td className="px-3">
        <Link
          to={`/admin/requests/${r.id}`}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onOpen()
          }}
          className="tabular whitespace-nowrap text-[13px] font-semibold text-ink hover:text-brand-700 hover:underline"
          aria-label={`${r.code} ${r.product_name} 상세 보기`}
        >
          {r.code}
        </Link>
        <span className="block whitespace-nowrap text-xs text-ink-2" title={`접수 ${formatFullDateTime(r.created_at)}`}>
          {formatRelative(r.created_at)}
        </span>
      </Td>
      <Td className="px-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <Avatar name={r.advertiser.company_name} size="sm" />
          <div className="min-w-0">
            <p className="flex items-center gap-1.5">
              <span className="max-w-[150px] truncate font-medium text-ink">{r.advertiser.company_name}</span>
              <SampleBadge show={r.advertiser.is_sample} />
            </p>
            <p className="truncate text-xs text-ink-2">{r.advertiser.contact_name}</p>
          </div>
        </div>
      </Td>
      <Td className="px-3">
        <div className="min-w-0 max-w-[230px]">
          <ProductLink url={r.product_url} className="max-w-full font-medium">
            {r.product_name}
          </ProductLink>
          <p className="truncate text-xs text-ink-2">
            {r.category ?? '카테고리 미선택'} · <span title={formatKRW(r.price)}>{formatKRWCompact(r.price)}</span>
          </p>
        </div>
      </Td>
      <Td className="tabular whitespace-nowrap px-3 text-right" title={formatKRW(r.monthly_budget)}>
        {formatKRWCompact(r.monthly_budget)}
      </Td>
      <Td className="tabular whitespace-nowrap px-3 text-right">{formatNumber(r.min_influencers)}명</Td>
      <Td className="px-3 text-right">
        <PerHeadBudget monthlyBudget={r.monthly_budget} minInfluencers={r.min_influencers} className="justify-end" />
      </Td>
      <Td className="px-3">
        <RequestStatusBadge status={r.status} />
      </Td>
      <Td className="px-3 text-right">{r.status === 'reviewing' ? <QuickActions r={r} onApprove={onApprove} onReject={onReject} /> : <ProcessedCell r={r} />}</Td>
    </Tr>
  )
}

function RequestCard({ r, selected, onOpen, onApprove, onReject }: RowProps) {
  return (
    <li className={cn('px-4 py-4', selected && 'bg-brand-50')} data-request-row={r.id}>
      <button type="button" onClick={onOpen} className="block w-full text-left" aria-label={`${r.code} ${r.product_name} 상세 보기`}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-ink-2">
              <span className="tabular font-semibold text-ink">{r.code}</span>
              <span aria-hidden>·</span>
              <span title={formatFullDateTime(r.created_at)}>{formatRelative(r.created_at)} 접수</span>
              <SampleBadge show={r.advertiser.is_sample} />
            </p>
            <p className="mt-1 truncate text-[15px] font-semibold text-ink">{r.product_name}</p>
            <p className="mt-0.5 truncate text-[13px] text-ink-2">
              {r.advertiser.company_name} · {r.advertiser.contact_name}
            </p>
          </div>
          <RequestStatusBadge status={r.status} />
        </div>
        <dl className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-slate-50 px-3 py-2.5">
          <div className="min-w-0">
            <dt className="text-xs text-ink-2">월 예산</dt>
            <dd className="tabular mt-0.5 truncate text-[13px] font-semibold text-ink">{formatKRWCompact(r.monthly_budget)}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-ink-2">최소 인원</dt>
            <dd className="tabular mt-0.5 text-[13px] font-semibold text-ink">{formatNumber(r.min_influencers)}명</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-ink-2">인당 예산</dt>
            <dd className="mt-0.5 text-[13px]">
              <PerHeadBudget monthlyBudget={r.monthly_budget} minInfluencers={r.min_influencers} className="gap-1" />
            </dd>
          </div>
        </dl>
        {r.status === 'rejected' && r.rejection_reason && (
          <p className="mt-2 line-clamp-2 text-xs text-rose-700">사유: {r.rejection_reason}</p>
        )}
      </button>
      <div className="mt-3 flex items-center gap-2">
        <ProductLink url={r.product_url} className="text-xs text-ink-2">
          제품 페이지
        </ProductLink>
        {r.status === 'approved' && r.campaign_id && (
          <Link to={`/admin/campaigns/${r.campaign_id}`} className="tabular ml-auto text-xs font-medium text-brand-700 hover:underline">
            {campaignCode(r.campaign_id)} 캠페인 보기
          </Link>
        )}
      </div>
      {r.status === 'reviewing' && (
        <div className="mt-3">
          <QuickActions r={r} onApprove={onApprove} onReject={onReject} full />
        </div>
      )}
    </li>
  )
}

/* ── 빈 상태·로딩 ─────────────────────────────────────── */

/** 빈 상태 — 무엇이 없는지 한 줄 + 다음 행동 하나 */
function QueueEmpty({
  status,
  q,
  elsewhere,
  onShowAll,
  onShowReviewing,
  onClear,
}: {
  status: RequestTab
  q: string
  elsewhere: number | null
  onShowAll: () => void
  onShowReviewing: () => void
  onClear: () => void
}) {
  if (q) {
    return (
      <EmptyState
        illustration="stampSheet"
        title={`‘${q}’에 맞는 ${status === 'all' ? '' : `${TAB_LABEL[status]} `}요청이 없어요`}
        description={
          elsewhere
            ? `다른 상태에서 ${formatNumber(elsewhere)}건을 찾았어요.`
            : (
                <>
                  회사·브랜드명, 제품명, 담당자 이름, 이메일, <span className="whitespace-nowrap">REQ 코드(예: REQ-0003)로</span> 찾을 수 있어요.
                </>
              )
        }
        action={
          elsewhere ? (
            <Button variant="outline" size="sm" onClick={onShowAll}>
              전체 탭에서 보기
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={onClear}>
              검색 지우기
            </Button>
          )
        }
      />
    )
  }
  if (status === 'reviewing') {
    return (
      <EmptyState
        illustration="stampSheet"
        title="검토할 요청이 없어요"
        description={`새 요청이 들어오면 먼저 들어온 순서대로 여기에 쌓여요. 처리한 요청은 ${ACCEPT}·${DECLINE} 탭에 있어요.`}
        action={
          <LinkButton to="/apply" target="_blank" rel="noreferrer" variant="outline" size="sm" icon={<ExternalLink className="size-3.5" />}>
            광고주 요청 폼 열기
          </LinkButton>
        }
      />
    )
  }
  const text = { approved: `아직 ${ACCEPT}한 요청이 없어요`, rejected: `아직 ${DECLINE}한 요청이 없어요`, all: '아직 들어온 요청이 없어요' }[status]
  return (
    <EmptyState
      compact
      illustration="stampSheet"
      title={text}
      action={
        <Button variant="outline" size="sm" onClick={onShowReviewing}>
          {REQUEST_STATUS_LABEL.reviewing} 탭 보기
        </Button>
      }
    />
  )
}
