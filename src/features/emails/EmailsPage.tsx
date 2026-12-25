/**
 * 메일 보내기 — /admin/emails, /admin/emails/:id
 * 레퍼런스: Refyn 승인 대기열(상태 탭 + 건수, 목록 + 상세 패널, 명시적 확정 단계) + Collab CRM 커뮤니케이션.
 *  - 보내기 확정 전에는 보내지 않습니다. 확정 뒤 내용을 고치면 확정이 풀립니다. 1건씩 보내고 결과를 기록합니다.
 *  - 대량 발송·DM 은 지원하지 않습니다(과업명세 제외 항목).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useBlocker, useNavigate, useParams, useSearchParams, type BlockerFunction } from 'react-router'
import { ArrowLeft, Plus } from 'lucide-react'
import { EMAIL_STATUS_LABEL, EMAIL_STATUSES, EMAIL_TEMPLATE_LABEL, type EmailStatus } from '../../../shared/domain'
import type { EmailDraft } from '../../../shared/types'
import { josa } from '../../../shared/text'
import { cn } from '@/lib/cn'
import { formatFullDateTime, formatNumber, formatRelative } from '@/lib/format'
import { useMeta } from '@/lib/session'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button } from '@/components/ui/button'
import { SearchInput } from '@/components/ui/form'
import { Avatar, Badge, Card, Tabs } from '@/components/ui/surface'
import { ConfirmDialog } from '@/components/ui/overlay'
import { DemoBadge, EmptyState, ErrorAlert, LoadingBlock, PageHeader } from '@/components/ui/feedback'
import { riseStyle } from '@/components/ui/motion'
import { EmailStatusBadge } from '@/components/status'
import { EMAIL_LIST_MAX, EMAIL_PAGE_SIZE, EMAIL_TABS, parseTab, useEmailList, type EmailListResponse, type EmailTab } from './api'
import { ComposeModal, type ComposeInit } from './ComposeModal'
import { DraftEditor } from './DraftEditor'
import { MailModeChip, RelatedChips } from './parts'

/** 탭 이름은 상태 이름(용어 사전)과 같습니다 — shared/domain 의 라벨을 그대로 씁니다. */
const TAB_LABEL: Record<EmailTab, string> = {
  draft: EMAIL_STATUS_LABEL.draft,
  approved: EMAIL_STATUS_LABEL.approved,
  failed: EMAIL_STATUS_LABEL.failed,
  sent: EMAIL_STATUS_LABEL.sent,
  all: '전체',
}

const EMPTY: Record<EmailTab, { title: string; description: string }> = {
  draft: {
    title: '검토할 초안이 없어요',
    description: '요청을 수락하거나 반려하면 안내 메일 초안이 생겨요.',
  },
  approved: {
    title: '보낼 차례인 메일이 없어요',
    description: '초안을 검토하고 보내기 확정을 누르면 여기로 옮겨져요.',
  },
  failed: {
    title: '실패한 메일이 없어요',
    description: '보내지 못한 메일은 사유와 함께 여기에 남아요.',
  },
  sent: {
    title: '아직 보낸 메일이 없어요',
    description: '보내기 확정한 메일을 보내면 결과가 여기에 남아요.',
  },
  all: {
    title: '메일이 없어요',
    description: '새 메일을 쓰거나 요청을 수락·반려하면 초안이 생겨요.',
  },
}

/* ── 상태 탭(건수 포함) — 다른 화면과 같은 알약 탭(공용 Tabs). 좁은 목록 칸에서는 두 줄로 접어 모든 탭이 보이게 합니다 ── */

function QueueTabs({ value, onChange, counts, total }: { value: EmailTab; onChange: (t: EmailTab) => void; counts?: Record<EmailStatus, number>; total?: number }) {
  return (
    <Tabs<EmailTab>
      size="sm"
      wrap
      aria-label="메일 상태"
      value={value}
      onChange={onChange}
      className="w-full"
      items={EMAIL_TABS.map((t) => ({ key: t, label: TAB_LABEL[t], count: counts ? (t === 'all' ? total : counts[t]) : undefined }))}
    />
  )
}

function parseId(raw: string | undefined): number | null {
  if (!raw) return null
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? n : null
}

/* ── 규칙 한 줄 (보내기 방식 + 확정 규칙) ─────────────────── */

function RulesLine({ mailMode, defaultFrom }: { mailMode: 'demo' | 'smtp' | null; defaultFrom: { email: string } | null }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-relaxed text-ink-2">
      {mailMode && <MailModeChip mode={mailMode} />}
      <span>
        {mailMode === 'demo'
          ? '실제로 보내지 않고 서버에 파일로만 남겨요.'
          : mailMode === 'smtp'
            ? `실제 메일로 보내요${defaultFrom ? ` · 보내는 주소는 ${defaultFrom.email}만 쓸 수 있어요` : ''}.`
            : null}{' '}
        보내기 확정한 메일만 1건씩 보내고, 확정 뒤 내용을 고치면 확정이 풀려요.
      </span>
    </p>
  )
}

/* ── 목록 항목 ─────────────────────────────────────────── */

function QueueItem({ d, selected, href }: { d: EmailDraft; selected: boolean; href: string }) {
  return (
    <li>
      <Link
        to={href}
        aria-current={selected ? 'true' : undefined}
        data-draft-id={d.id}
        className={cn('flex gap-3 px-4 py-3.5 transition-colors focus-visible:-outline-offset-2', selected ? 'bg-brand-50' : 'hover:bg-slate-50')}
      >
        <Avatar name={d.to_name || d.to_email} seed={d.to_email} size="sm" className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <EmailStatusBadge status={d.status} />
            {d.status === 'failed' && d.error_permanent && <Badge tone="red">수신 거부</Badge>}
            {d.status === 'sent' && d.delivery_mode === 'demo' && <DemoBadge label="데모" title="데모로 처리했어요. 실제 메일은 나가지 않았어요." />}
            <span className="tabular ml-auto shrink-0 text-xs text-ink-3" title={formatFullDateTime(d.updated_at)}>
              {formatRelative(d.updated_at)}
            </span>
          </div>
          <p className={cn('mt-1.5 line-clamp-2 text-[14px] font-semibold leading-snug', selected ? 'text-brand-900' : 'text-ink')}>{d.subject}</p>
          <p className="mt-0.5 truncate text-[13px] text-ink-2">
            {d.to_name ? (
              <>
                {d.to_name} <span className="text-ink-3">&lt;{d.to_email}&gt;</span>
              </>
            ) : (
              d.to_email
            )}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-ink-3">{EMAIL_TEMPLATE_LABEL[d.template]}</span>
            <RelatedChips draft={d} />
          </div>
          {d.status === 'failed' && d.last_error && <p className="mt-1.5 line-clamp-2 text-xs leading-snug text-rose-700">{d.last_error}</p>}
        </div>
      </Link>
    </li>
  )
}

/* ── 페이지 ────────────────────────────────────────────── */

export default function EmailsPage() {
  const params = useParams()
  const navigate = useNavigate()
  const [sp, setSp] = useSearchParams()
  const hasId = params.id !== undefined
  const selectedId = parseId(params.id)
  // 다른 화면에서 /admin/emails/:id 로 바로 들어오면 그 메일이 보이도록 '전체' 탭을 기본으로 씁니다.
  const tab: EmailTab = parseTab(sp.get('tab')) ?? (hasId ? 'all' : 'draft')
  const q = sp.get('q') ?? ''
  // 캠페인 상세 '메일 화면 열기'로 들어왔으면(campaign_id 또는 검색어가 캠페인 코드) 그 캠페인으로 돌아갑니다 — 자동화 화면과 같은 규칙.
  const backCampaignId = (() => {
    const raw = Number(sp.get('campaign_id'))
    if (Number.isInteger(raw) && raw > 0) return raw
    const m = /^CMP-(\d+)$/i.exec(q.trim())
    return m ? Number(m[1]) : null
  })()
  const [qInput, setQInput] = useState(q)
  usePageTitle(selectedId !== null ? `메일 #${selectedId}` : '메일 보내기')

  // 목록은 최근 변경 순으로 100건씩 불러옵니다. 탭이나 검색어가 바뀌면 처음 100건부터 다시 봅니다.
  const listKey = `${tab}|${q}`
  const [more, setMore] = useState({ key: listKey, limit: EMAIL_PAGE_SIZE })
  const limit = more.key === listKey ? more.limit : EMAIL_PAGE_SIZE

  const meta = useMeta()
  const list = useEmailList({
    status: tab === 'all' ? undefined : tab,
    q,
    limit,
  })
  const lastInfo = useRef<EmailListResponse | null>(null)
  if (list.data) lastInfo.current = list.data
  const info = list.data ?? lastInfo.current
  const mailMode = info?.mail_mode ?? meta.data?.mail_mode ?? null
  const defaultFrom = info?.default_from ?? null
  const counts = info?.counts
  const total = counts ? EMAIL_STATUSES.reduce((s, k) => s + (counts[k] ?? 0), 0) : undefined

  // 검색어는 잠깐 멈췄을 때 주소(?q=)에 반영합니다.
  useEffect(() => {
    if (qInput.trim() === q.trim()) return
    const t = window.setTimeout(() => {
      setSp(
        (prev) => {
          const n = new URLSearchParams(prev)
          n.set('tab', tab)
          if (qInput.trim()) n.set('q', qInput.trim())
          else n.delete('q')
          return n
        },
        { replace: true },
      )
    }, 250)
    return () => window.clearTimeout(t)
  }, [qInput, q, tab, setSp])

  // 다른 화면에서 ?compose=custom|influencer_offer&campaign_id=&influencer_id= 로 새 메일 창을 열 수 있습니다.
  const [compose, setCompose] = useState<ComposeInit | null>(null)
  useEffect(() => {
    const c = sp.get('compose')
    if (!c) return
    const num = (v: string | null) => (v && Number(v) > 0 ? Number(v) : undefined)
    setCompose({
      template: c === 'influencer_offer' || c === 'offer' ? 'influencer_offer' : 'custom',
      campaignId: num(sp.get('campaign_id')),
      influencerId: num(sp.get('influencer_id')),
    })
    setSp(
      (prev) => {
        const n = new URLSearchParams(prev)
        for (const k of ['compose', 'campaign_id', 'influencer_id']) n.delete(k)
        return n
      },
      { replace: true },
    )
  }, [sp, setSp])

  // 저장하지 않은 편집 내용이 있으면 다른 메일·다른 화면으로 옮기기 전에 확인합니다.
  // 목록 항목·사이드바·요청/캠페인 칩 같은 화면 안 링크, 브라우저 뒤로/앞으로 가기, 코드에서 하는 이동(목록으로 등)을 모두 라우터가 멈춥니다(useBlocker).
  // 탭·검색어처럼 주소의 ?쿼리만 바뀌면 편집 중인 메일이 그대로 남으므로 막지 않습니다. 새로 고침·창 닫기는 DraftEditor 의 beforeunload 가 확인합니다.
  // 편집 여부는 ref 로도 들고 있어, 초안을 지운 직후처럼 같은 순간에 '변경 없음'으로 바꾸고 이동해도 막히지 않습니다.
  const editorDirty = useRef(false)
  const onDirtyChange = useCallback((dirty: boolean) => {
    editorDirty.current = dirty
  }, [])
  const shouldBlock = useCallback<BlockerFunction>(({ currentLocation, nextLocation }) => editorDirty.current && currentLocation.pathname !== nextLocation.pathname, [])
  const blocker = useBlocker(shouldBlock)

  const searchFor = (t: EmailTab = tab) => {
    const n = new URLSearchParams()
    n.set('tab', t)
    if (q) n.set('q', q)
    return `?${n.toString()}`
  }
  const listHref = `/admin/emails${searchFor()}`

  function changeTab(t: EmailTab) {
    setSp(
      (prev) => {
        const n = new URLSearchParams(prev)
        n.set('tab', t)
        return n
      },
      { replace: true },
    )
  }

  const items = list.data?.items ?? []
  const listTotal = list.data?.total ?? items.length
  const empty = EMPTY[tab]
  const openCompose = () => setCompose({})

  // 다른 화면에서 특정 메일로 들어오면, 목록 칸 안에서 그 항목이 보이도록 목록만 스크롤합니다(페이지는 그대로).
  const listScrollRef = useRef<HTMLDivElement>(null)
  const listReady = items.length > 0
  useEffect(() => {
    const box = listScrollRef.current
    if (!box || selectedId === null || !listReady) return
    const el = box.querySelector<HTMLElement>(`[data-draft-id="${selectedId}"]`)
    if (!el) return
    const top = el.offsetTop // 목록 칸(relative)을 기준으로 한 위치
    if (top < box.scrollTop || top + el.offsetHeight > box.scrollTop + box.clientHeight) {
      box.scrollTop = Math.max(0, top - 8)
    }
  }, [selectedId, listReady])

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        {/* 메뉴가 아니라 홈 할 일·캠페인 메일 탭에서 들어오는 화면이므로 돌아갈 곳을 머리 위에 둡니다(휴대폰에서 메일을 연 동안은 '목록으로'만). */}
        <Link
          to={backCampaignId ? `/admin/campaigns/${backCampaignId}?tab=emails` : '/admin'}
          className={cn(
            '-ml-1 inline-flex items-center gap-1 rounded-lg px-1 py-0.5 text-[13px] font-medium text-ink-2 transition-colors hover:text-ink pointer-coarse:min-h-10',
            selectedId !== null && 'hidden xl:inline-flex',
          )}
        >
          <ArrowLeft className="size-4" aria-hidden />
          {backCampaignId ? '캠페인으로 돌아가기' : '홈으로 돌아가기'}
        </Link>
        <PageHeader
          title="메일 보내기"
          actions={
            // 메일을 열어 검토 중일 때는 편집기의 버튼(보내기 확정·보내기)이 이 화면의 주 버튼입니다.
            <Button variant={selectedId === null ? 'primary' : 'outline'} icon={<Plus className="size-4" />} onClick={openCompose}>
              새 메일 쓰기
            </Button>
          }
        />
      </div>

      <div className={cn('sf-rise', selectedId !== null && 'hidden xl:block')} style={riseStyle(0)}>
        <RulesLine mailMode={mailMode} defaultFrom={defaultFrom} />
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section aria-label="메일 목록" className={cn('sf-rise min-w-0 xl:sticky xl:top-20', selectedId !== null && 'hidden xl:block')} style={riseStyle(1)}>
          <Card className="flex flex-col overflow-hidden xl:max-h-[calc(100dvh-6.5rem)]">
            <div className="space-y-3 border-b border-line p-3 sm:p-4">
              <QueueTabs value={tab} onChange={changeTab} counts={counts} total={total} />
              <SearchInput value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="제목·받는 사람·REQ/CMP 코드" aria-label="메일 검색" />
            </div>
            <div ref={listScrollRef} className={cn('scrollbar-thin relative min-h-0 flex-1 overflow-y-auto transition-opacity', list.isPlaceholderData && 'opacity-60')}>
              {list.isPending ? (
                <LoadingBlock label="메일 목록을 불러오는 중…" className="px-4" />
              ) : list.isError ? (
                <div className="p-4">
                  <ErrorAlert error={list.error} title="메일 목록을 불러오지 못했어요" onRetry={() => void list.refetch()} />
                </div>
              ) : items.length === 0 ? (
                q ? (
                  <EmptyState
                    compact
                    title={`${josa(`‘${q}’`, '과/와')} 맞는 ${tab === 'all' ? '' : `${TAB_LABEL[tab]} `}메일이 없어요`}
                    description="다른 검색어로 찾거나 ‘전체’ 탭에서 찾아보세요."
                    action={
                      <Button variant="outline" size="sm" onClick={() => setQInput('')}>
                        검색어 지우기
                      </Button>
                    }
                  />
                ) : (
                  <EmptyState
                    compact
                    illustration="envelopeCheck"
                    title={empty.title}
                    description={empty.description}
                    action={
                      tab === 'draft' || tab === 'all' ? (
                        <Button variant="outline" size="sm" icon={<Plus className="size-4" />} onClick={openCompose}>
                          새 메일 쓰기
                        </Button>
                      ) : (
                        <Button variant="outline" size="sm" onClick={() => changeTab('all')}>
                          전체 메일 보기
                        </Button>
                      )
                    }
                  />
                )
              ) : (
                <ul className="divide-y divide-line">
                  {items.map((d) => {
                    const href = `/admin/emails/${d.id}${searchFor()}`
                    return <QueueItem key={d.id} d={d} selected={d.id === selectedId} href={href} />
                  })}
                </ul>
              )}
            </div>
            {items.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-line px-4 py-2.5 text-xs text-ink-3">
                <span>
                  {q ? `‘${q}’ 검색 결과 ` : ''}
                  {listTotal > items.length ? (
                    <>
                      전체 <span className="tabular font-medium text-ink-2">{formatNumber(listTotal)}건</span> 중 최근{' '}
                      <span className="tabular font-medium text-ink-2">{formatNumber(items.length)}건</span>
                    </>
                  ) : (
                    <span className="tabular font-medium text-ink-2">{formatNumber(items.length)}건</span>
                  )}{' '}
                  · 최근 변경 순
                </span>
                {listTotal > items.length &&
                  (limit < EMAIL_LIST_MAX ? (
                    <Button
                      variant="outline"
                      size="xs"
                      loading={list.isFetching && list.isPlaceholderData}
                      onClick={() =>
                        setMore({
                          key: listKey,
                          limit: Math.min(limit + EMAIL_PAGE_SIZE, EMAIL_LIST_MAX),
                        })
                      }
                    >
                      {formatNumber(Math.min(EMAIL_PAGE_SIZE, listTotal - items.length))}건 더 보기
                    </Button>
                  ) : (
                    <span>더 오래된 메일은 제목·받는 사람·REQ/CMP 코드로 검색해 주세요.</span>
                  ))}
              </div>
            )}
          </Card>
        </section>

        <section aria-label="메일 검토" className={cn('sf-rise min-w-0', selectedId === null && hasId === false && 'hidden xl:block')} style={riseStyle(2)}>
          {hasId ? (
            selectedId !== null ? (
              <DraftEditor
                key={selectedId}
                id={selectedId}
                mailMode={mailMode}
                defaultFrom={defaultFrom}
                onDeleted={() => navigate(listHref)}
                onBack={() => navigate(listHref)}
                onDirtyChange={onDirtyChange}
              />
            ) : (
              <Card>
                <EmptyState
                  illustration="paperStack"
                  title="메일을 찾을 수 없어요"
                  description="주소가 잘못됐어요. 목록에서 메일을 다시 골라 주세요."
                  action={
                    <Button variant="outline" size="sm" onClick={() => navigate(listHref)}>
                      목록으로 돌아가기
                    </Button>
                  }
                />
              </Card>
            )
          ) : (
            <Card className="flex min-h-[480px] items-center justify-center">
              <EmptyState
                // 목록 칸이 비어 그쪽에 같은 그림이 있으면 여기서는 그림을 빼 두 장이 나란히 보이지 않게 합니다.
                illustration={items.length > 0 ? 'envelopeCheck' : undefined}
                title="왼쪽 목록에서 메일을 골라 주세요"
                description="받는 사람·제목·본문을 확인하고 고친 뒤, 보내기 확정한 메일만 1건씩 보내요."
              />
            </Card>
          )}
        </section>
      </div>

      {compose && (
        <ComposeModal
          init={compose}
          defaultFrom={defaultFrom}
          mailMode={mailMode}
          onClose={() => setCompose(null)}
          onCreated={(d) => {
            setCompose(null)
            navigate(`/admin/emails/${d.id}?tab=draft`)
          }}
        />
      )}

      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onClose={() => blocker.reset?.()}
        onConfirm={() => blocker.proceed?.()}
        variant="danger"
        title="저장하지 않은 변경 사항이 있어요"
        confirmLabel="버리고 나가기"
        cancelLabel="계속 고치기"
      >
        <p className="text-[13px] leading-relaxed text-ink-2">나가면 고친 내용이 사라져요. 저장하려면 ‘계속 고치기’를 누른 뒤 저장해 주세요.</p>
      </ConfirmDialog>
    </div>
  )
}
