/**
 * 캠페인 선택 모달 (담당: 캠페인 기능) — 인플루언서 "캠페인에 추가", "제안 메일"에서 씁니다.
 * 검색어·상태로 좁혀 캠페인 1개를 고르고, 확인하면 onConfirm(campaignId) 를 부릅니다. 창은 부모가 닫습니다.
 * activeOnly(기본 true)면 완료된 캠페인은 보이지 않습니다.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { ClipboardCheck } from 'lucide-react'
import { CAMPAIGN_STATUSES, CAMPAIGN_STATUS_LABEL, type CampaignStatus } from '../../../shared/domain'
import type { Campaign } from '../../../shared/types'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/format'
import { CampaignStatusBadge } from '@/components/status'
import { Button, LinkButton } from '@/components/ui/button'
import { EmptyState, ErrorAlert, LoadingBlock } from '@/components/ui/feedback'
import { SearchInput } from '@/components/ui/form'
import { Modal } from '@/components/ui/overlay'
import { Tabs } from '@/components/ui/surface'
import { useCampaignList } from './api'
import { DeadlineChip, FailedJobsChip, StageMiniBar, selectedCount, withoutApplied } from './parts'

export interface CampaignPickerProps {
  open: boolean
  onClose: () => void
  onConfirm: (campaignId: number) => void | Promise<void>
  title?: string
  description?: string
  confirmLabel?: string
  loading?: boolean
  /** 완료된 캠페인 제외 (기본 true) */
  activeOnly?: boolean
}

type StatusFilter = 'all' | CampaignStatus

/** 이름·제품·광고주·담당자·코드에서 찾습니다. 'cmp3'·'CMP-0003' 같은 코드 입력도 받습니다. (목록 API 검색과 같은 규칙) */
function matches(c: Campaign, term: string): boolean {
  const t = term.trim().toLowerCase()
  if (!t) return true
  const code = t.match(/^cmp-?0*(\d{1,9})$/)
  if (code && Number(code[1]) === c.id) return true
  return [c.name, c.product_name, c.advertiser.company_name, c.advertiser.contact_name, c.code].some((v) => v.toLowerCase().includes(t))
}

export function CampaignPicker({
  open,
  onClose,
  onConfirm,
  title = '캠페인 선택',
  description,
  confirmLabel = '선택',
  loading = false,
  activeOnly = true,
}: CampaignPickerProps) {
  const [term, setTerm] = useState('')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [selected, setSelected] = useState<number | null>(null)
  const list = useCampaignList('', { enabled: open })

  // 열 때마다 처음 상태로 — 그리는 도중에 비웁니다(렌더 중 상태 조정).
  // 예전에는 열린 뒤 useEffect([open])에서 비워서, 다시 연 첫 화면에 지난 검색어·선택이 잠깐 보이거나
  // 열자마자 입력한 글자가 effect 에 지워졌습니다. 이제 열린 첫 화면부터 빈 상태로 그립니다.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setTerm('')
      setStatus('all')
      setSelected(null)
    }
  }

  const pool = useMemo(() => (list.data?.items ?? []).filter((c) => !activeOnly || c.status !== 'completed'), [list.data, activeOnly])
  const statuses = CAMPAIGN_STATUSES.filter((s) => !activeOnly || s !== 'completed')
  const counts = useMemo(() => {
    const m = Object.fromEntries(statuses.map((s) => [s, 0])) as Record<CampaignStatus, number>
    for (const c of pool) if (c.status in m) m[c.status]++
    return m
  }, [pool, statuses])
  const visible = pool.filter((c) => (status === 'all' || c.status === status) && matches(c, term))
  const chosen = pool.find((c) => c.id === selected) ?? null

  // 부모가 매번 새 onClose 를 넘겨도 Modal 에는 같은 함수를 넘깁니다(열려 있는 동안 포커스가 튀지 않게).
  const loadingRef = useRef(loading)
  loadingRef.current = loading
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const close = useCallback(() => {
    if (!loadingRef.current) onCloseRef.current()
  }, [])

  // 더블클릭·Enter 연타로 onConfirm 이 두 번 불리지 않게 막습니다. loading 은 다음 렌더에야 바뀌므로 ref 로 바로 잠급니다.
  const inFlight = useRef(false)
  async function confirm() {
    if (!chosen || loading || inFlight.current) return
    inFlight.current = true
    try {
      await onConfirm(chosen.id)
    } catch {
      // 실패 사유는 호출한 화면이 보여 줍니다.
    } finally {
      inFlight.current = false
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      size="lg"
      title={title}
      description={description ?? (activeOnly ? `완료되지 않은 캠페인(${statuses.map((s) => CAMPAIGN_STATUS_LABEL[s]).join('·')}) 중 1개를 골라 주세요.` : '캠페인 1개를 골라 주세요.')}
      footer={
        <>
          <p className="mr-auto min-w-0 truncate text-[13px] text-ink-2" aria-live="polite">
            {chosen ? (
              <>
                선택: <span className="font-medium text-ink">{chosen.name}</span>
              </>
            ) : (
              '캠페인을 골라 주세요'
            )}
          </p>
          <Button variant="outline" onClick={close} disabled={loading}>
            취소
          </Button>
          <Button onClick={() => void confirm()} disabled={!chosen} loading={loading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div>
          <label htmlFor="campaign-picker-search" className="sr-only">
            캠페인 검색
          </label>
          <SearchInput
            id="campaign-picker-search"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="캠페인·제품·광고주·코드"
            aria-label="캠페인 검색"
            autoComplete="off"
            data-autofocus
          />
        </div>
        <Tabs<StatusFilter>
          size="sm"
          value={status}
          onChange={setStatus}
          items={[{ key: 'all', label: '전체', count: pool.length }, ...statuses.map((s) => ({ key: s as StatusFilter, label: CAMPAIGN_STATUS_LABEL[s], count: counts[s] }))]}
        />

        {list.isError ? (
          <ErrorAlert error={list.error} title="캠페인 목록을 불러오지 못했어요" onRetry={() => void list.refetch()} />
        ) : !list.data ? (
          <LoadingBlock label="캠페인 목록을 불러오는 중" className="py-2" />
        ) : pool.length === 0 ? (
          <EmptyState
            compact
            illustration="clipboardList"
            title="고를 수 있는 캠페인이 없어요"
            description="광고주 요청을 수락하면 캠페인이 만들어져요."
            action={
              <LinkButton to="/admin/requests" size="sm" icon={<ClipboardCheck className="size-4" />} onClick={close}>
                캠페인 요청 보기
              </LinkButton>
            }
          />
        ) : visible.length === 0 ? (
          <EmptyState
            compact
            illustration="clipboardList"
            title="조건에 맞는 캠페인이 없어요"
            description="검색어를 줄이거나 상태를 바꿔 보세요."
            action={
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setTerm('')
                  setStatus('all')
                }}
              >
                조건 지우기
              </Button>
            }
          />
        ) : (
          <fieldset>
            <legend className="sr-only">캠페인</legend>
            <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
              {visible.map((c) => {
                // 목록 화면과 같은 숫자 — 목표와 견주는 건 선정 이후 인원만, 신청자는 '신청 n'으로 따로(용어 사전)
                const selectedN = selectedCount(c.stage_counts)
                const applicants = c.stage_counts.applied ?? 0
                const checked = selected === c.id
                return (
                  <li key={c.id}>
                    <label className={cn('flex cursor-pointer items-center gap-3 px-3.5 py-3 transition-colors', checked ? 'bg-brand-50/70' : 'hover:bg-slate-50')}>
                      <input
                        type="radio"
                        name="campaign-picker"
                        value={c.id}
                        checked={checked}
                        onChange={() => setSelected(c.id)}
                        className="size-4 shrink-0 cursor-pointer accent-brand-600"
                        aria-label={`${c.name} (${c.code})`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-ink">{c.name}</span>
                          <CampaignStatusBadge status={c.status} />
                          <FailedJobsChip count={c.failed_jobs} />
                        </div>
                        <p className="mt-0.5 truncate text-xs text-ink-2">
                          <span className="font-mono text-ink-3">{c.code}</span> · {c.advertiser.company_name} · {c.product_name}
                        </p>
                      </div>
                      <div className="hidden shrink-0 items-center gap-2.5 sm:flex">
                        <DeadlineChip date={c.recruit_deadline} status={c.status} />
                        <div className="flex w-28 flex-col gap-1" title={`선정 이후 ${selectedN}명 / 목표 ${c.target_influencers}명${applicants > 0 ? ` · 신청 ${applicants}명` : ''}`}>
                          <span className="tabular text-right text-[13px]">
                            <span className="font-semibold text-ink">{formatNumber(selectedN)}</span>
                            <span className="text-ink-3"> / {formatNumber(c.target_influencers)}명</span>
                          </span>
                          <StageMiniBar counts={withoutApplied(c.stage_counts)} max={c.target_influencers} />
                          {applicants > 0 && <span className="tabular text-right text-xs text-ink-3">신청 {formatNumber(applicants)}</span>}
                        </div>
                      </div>
                      <span className="tabular shrink-0 text-right text-xs text-ink-2 sm:hidden">
                        {selectedN}/{c.target_influencers}명
                        {applicants > 0 && <span className="block text-ink-3">신청 {formatNumber(applicants)}</span>}
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </fieldset>
        )}
      </div>
    </Modal>
  )
}
