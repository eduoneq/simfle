/** 캠페인 목록 — 파이프라인 보드(상태별 열)와 표 보기 */
import type { MouseEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { CheckCircle2 } from 'lucide-react'
import { CAMPAIGN_STATUSES, CAMPAIGN_STATUS_LABEL, PARTICIPATION_STAGE_LABEL, type CampaignStatus } from '../../../shared/domain'
import type { Campaign } from '../../../shared/types'
import { cn } from '@/lib/cn'
import { formatDateTime, formatKRW, formatKRWCompact, formatNumber, formatRelative } from '@/lib/format'
import { CampaignStatusBadge } from '@/components/status'
import { Table, TableWrap, Td, Th, Tr } from '@/components/ui/surface'
import { CAMPAIGN_DOT, DeadlineChip, FailedJobsChip, ListingChip, POSTED_LABEL, PeriodText, StageMiniBar, goalPercent, selectedCount, withoutApplied } from './parts'

const LABEL = PARTICIPATION_STAGE_LABEL

const COLUMN_HINT: Record<CampaignStatus, string> = {
  recruiting: '인플루언서를 모으는 중',
  in_progress: '제품 발송·콘텐츠 진행 중',
  completed: '마무리한 캠페인',
  paused: '잠시 멈춘 캠페인',
}

/** 게시 확인·완료 합계 */
const postedOf = (c: Campaign) => (c.stage_counts.upload_confirmed ?? 0) + (c.stage_counts.settled ?? 0)

/** 목표와 견주는 참여(선정 이후) + 따로 세는 신청자 — 신청자로 목표를 채운 것처럼 보이지 않게 합니다. */
function GoalLine({ c, className }: { c: Campaign; className?: string }) {
  const selected = selectedCount(c.stage_counts)
  const applicants = c.stage_counts.applied ?? 0
  return (
    <p className={cn('flex items-baseline justify-between gap-2 text-xs text-ink-2', className)}>
      <span className="min-w-0">
        {LABEL.approved} 이후 <span className="tabular font-semibold text-ink">{formatNumber(selected)}</span>
        <span className="text-ink-3"> / </span>목표 <span className="tabular">{formatNumber(c.target_influencers)}</span>명
        {applicants > 0 && (
          <span className="text-ink-3">
            {' · '}
            {LABEL.applied} <span className="tabular">{formatNumber(applicants)}</span>
          </span>
        )}
      </span>
      {/* 좁은 카드에서도 숫자와 %를 한 덩어리로(본문의 overflow-wrap: anywhere 가 '10 / %'로 꺾지 않게) */}
      <span className="tabular shrink-0 whitespace-nowrap font-semibold text-ink">{goalPercent(selected, c.target_influencers)}%</span>
    </p>
  )
}

/* ── 보드 ──────────────────────────────────────────────── */

export function CampaignBoard({ items }: { items: Campaign[] }) {
  const byStatus = new Map<CampaignStatus, Campaign[]>(CAMPAIGN_STATUSES.map((s) => [s, []]))
  for (const c of items) byStatus.get(c.status)?.push(c)
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4" aria-label="캠페인 파이프라인 보드">
      {CAMPAIGN_STATUSES.map((status) => {
        const list = byStatus.get(status) ?? []
        return (
          <section key={status} aria-labelledby={`col-${status}`} className="flex min-w-0 flex-col rounded-2xl border border-line bg-slate-50/80 p-2">
            <header className="flex items-center gap-2 px-2 pb-2 pt-1">
              <span className={cn('size-2 shrink-0 rounded-full', CAMPAIGN_DOT[status])} aria-hidden />
              <h2 id={`col-${status}`} className="text-[13px] font-semibold text-ink">
                {CAMPAIGN_STATUS_LABEL[status]}
              </h2>
              <span className="tabular rounded-full bg-white px-1.5 text-xs font-semibold leading-5 text-ink-2 ring-1 ring-inset ring-line">{list.length}</span>
              <span className="ml-auto hidden truncate text-xs text-ink-3 2xl:inline">{COLUMN_HINT[status]}</span>
            </header>
            {list.length ? (
              <ul className="space-y-2">
                {list.map((c) => (
                  <li key={c.id}>
                    <CampaignCard campaign={c} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-lg border border-dashed border-line-strong px-3 py-6 text-center text-xs text-ink-3">{CAMPAIGN_STATUS_LABEL[status]} 캠페인이 없어요</p>
            )}
          </section>
        )
      })}
    </div>
  )
}

export function CampaignCard({ campaign: c }: { campaign: Campaign }) {
  const posted = postedOf(c)
  return (
    <Link
      to={`/admin/campaigns/${c.id}`}
      className={cn(
        'group block rounded-lg border bg-white p-4 shadow-card transition-colors focus-visible:outline-offset-2',
        c.failed_jobs > 0 ? 'border-rose-200 hover:border-rose-300' : 'border-line hover:border-brand-200',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-xs text-ink-3">{c.code}</span>
        <FailedJobsChip count={c.failed_jobs} />
      </div>
      <h3 className="mt-1 line-clamp-2 text-sm font-semibold leading-snug text-ink group-hover:text-brand-700">{c.name}</h3>
      <p className="mt-0.5 truncate text-xs text-ink-2">
        {c.advertiser.company_name} <span className="text-ink-3">·</span> {c.product_name}
      </p>

      <div className="mt-3">
        <GoalLine c={c} />
        <StageMiniBar counts={withoutApplied(c.stage_counts)} max={c.target_influencers} className="mt-2" />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <DeadlineChip date={c.recruit_deadline} status={c.status} prefix />
        <ListingChip open={c.is_open} />
        {posted > 0 && (
          <span className="inline-flex items-center gap-1 text-xs text-ink-2">
            <CheckCircle2 className="size-3.5 text-ink-3" aria-hidden />
            {POSTED_LABEL} <span className="tabular font-medium text-ink">{posted}</span>
          </span>
        )}
        <span className="tabular ml-auto text-xs text-ink-2" title={`월 예산 ${formatKRW(c.budget)}`}>
          {formatKRWCompact(c.budget)}
        </span>
      </div>
    </Link>
  )
}

/* ── 표 ────────────────────────────────────────────────── */

export function CampaignTable({ items }: { items: Campaign[] }) {
  const navigate = useNavigate()
  const open = (e: MouseEvent, id: number) => {
    if ((e.target as HTMLElement).closest('a,button')) return
    navigate(`/admin/campaigns/${id}`)
  }
  // 1280 화면(사이드바 제외 약 970px)에서도 가로 스크롤 없이 보이도록: 마감·기간은 '일정' 한 칸(기간은 좁으면 '시작 ~' / '끝' 두 줄), 최근 변경은 캠페인 코드 옆에 둡니다.
  return (
    <TableWrap>
      <Table className="min-w-[920px]">
        <thead>
          <tr>
            <Th>캠페인</Th>
            <Th>광고주</Th>
            <Th>상태</Th>
            <Th>자동화</Th>
            <Th className="w-44">{LABEL.approved} 이후 / 목표</Th>
            <Th>모집 마감 · 기간</Th>
            <Th className="text-right">월 예산</Th>
          </tr>
        </thead>
        <tbody>
          {items.map((c) => (
            <Tr key={c.id} interactive onClick={(e) => open(e, c.id)}>
              <Td className="max-w-[260px]">
                <Link to={`/admin/campaigns/${c.id}`} className="block truncate font-medium text-ink hover:text-brand-700">
                  {c.name}
                </Link>
                <span className="whitespace-nowrap text-xs text-ink-3">
                  <span className="font-mono">{c.code}</span>
                  <span title={`최근 변경 ${formatDateTime(c.updated_at)}`}> · {formatRelative(c.updated_at)} 변경</span>
                </span>
              </Td>
              <Td className="max-w-[160px]" title={`${c.advertiser.company_name} · ${c.advertiser.contact_name}`}>
                <p className="truncate text-ink">{c.advertiser.company_name}</p>
                <p className="truncate text-xs text-ink-2">{c.advertiser.contact_name}</p>
              </Td>
              <Td>
                <div className="flex flex-col items-start gap-1">
                  <CampaignStatusBadge status={c.status} />
                  <ListingChip open={c.is_open} />
                </div>
              </Td>
              <Td>{c.failed_jobs > 0 ? <FailedJobsChip count={c.failed_jobs} /> : <span className="whitespace-nowrap text-xs text-ink-3">정상</span>}</Td>
              <Td className="min-w-[160px]">
                <p className="tabular whitespace-nowrap text-[13px]">
                  <span className="font-semibold">{formatNumber(selectedCount(c.stage_counts))}</span>
                  <span className="text-ink-3"> / {formatNumber(c.target_influencers)}명</span>
                  <span className="ml-2 text-xs text-ink-2">{goalPercent(selectedCount(c.stage_counts), c.target_influencers)}%</span>
                </p>
                <StageMiniBar counts={withoutApplied(c.stage_counts)} max={c.target_influencers} className="mt-1.5" />
                {(c.stage_counts.applied ?? 0) > 0 && <p className="mt-1 whitespace-nowrap text-xs text-ink-3">{LABEL.applied} {formatNumber(c.stage_counts.applied)}명 따로</p>}
              </Td>
              <Td>
                <DeadlineChip date={c.recruit_deadline} status={c.status} />
                <p className="mt-1 text-xs text-ink-2" title="기간 (시작일 ~ 종료일)">
                  <PeriodText start={c.start_date} end={c.end_date} />
                </p>
              </Td>
              <Td className="tabular whitespace-nowrap text-right" title={formatKRW(c.budget)}>
                {formatKRWCompact(c.budget)}
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </TableWrap>
  )
}
