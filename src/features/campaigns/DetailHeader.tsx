/** 캠페인 상세 머리글 — 이름·코드·상태(바꾸기)·광고주·제품·원본 요청 + 예산·기간·모집 마감 + 참여 진행(목표 대비) */
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Building2, ClipboardCheck, ExternalLink, Package, UserPlus } from 'lucide-react'
import { CAMPAIGN_STATUSES, CAMPAIGN_STATUS_LABEL, PARTICIPATION_STAGE_LABEL, requestCode, type CampaignStatus } from '../../../shared/domain'
import type { CampaignDetail } from '../../../shared/campaigns'
import { formatDate, formatKRW, formatKRWCompact, formatNumber } from '@/lib/format'
import { CampaignStatusBadge } from '@/components/status'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/form'
import { CountUp, Swap } from '@/components/ui/motion'
import { Card } from '@/components/ui/surface'
import { DeadlineChip, FailedJobsChip, IN_FLIGHT_LABEL, ListingChip, POSTED_LABEL, PeriodText, StageMiniBar, goalPercent, selectedCount, withoutApplied } from './parts'
import { safeHttpUrl } from '@/lib/url'

const LABEL = PARTICIPATION_STAGE_LABEL

function Stat({ label, children, sub }: { label: string; children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-2">{label}</dt>
      <dd className="mt-1 text-sm font-semibold text-ink">{children}</dd>
      {sub && <dd className="mt-1">{sub}</dd>}
    </div>
  )
}

export function DetailHeader({
  detail,
  failedCount,
  onStatusChange,
  statusPending,
  onAdd,
  addDisabledReason,
  addPrimary = true,
}: {
  detail: CampaignDetail
  failedCount: number
  onStatusChange: (s: CampaignStatus) => void
  statusPending: boolean
  onAdd: () => void
  addDisabledReason: string | null
  /** 참여 현황 탭에서만 주 버튼으로 보입니다(다른 탭에는 그 탭의 주 버튼이 있음). */
  addPrimary?: boolean
}) {
  const c = detail.campaign
  const r = detail.request
  const counts = c.stage_counts
  // 목표와 견주는 수는 선정 이후(중단 제외)만 — 신청자는 따로 보여 줍니다(용어 사전: 선정 전은 신청자).
  const selected = selectedCount(counts)
  const applicants = counts.applied ?? 0
  const posted = (counts.upload_confirmed ?? 0) + (counts.settled ?? 0)
  const inFlight = (counts.contracted ?? 0) + (counts.shipped ?? 0) + (counts.content_review ?? 0)

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col lg:flex-row">
        <div className="min-w-0 flex-1 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-ink-3">{c.code}</span>
                <Swap value={c.status}>
                  <CampaignStatusBadge status={c.status} />
                </Swap>
                <ListingChip open={c.is_open} />
                <FailedJobsChip count={failedCount} />
              </div>
              <h1 className="mt-2 text-[22px] font-semibold leading-tight tracking-tight text-ink">{c.name}</h1>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-ink-2">
                <span className="inline-flex items-center gap-1.5">
                  <Building2 className="size-4 text-ink-3" aria-hidden />
                  <span className="font-medium text-ink">{c.advertiser.company_name}</span>
                  <span>{c.advertiser.contact_name}</span>
                </span>
                {safeHttpUrl(c.product_url) ? (
                  <a href={safeHttpUrl(c.product_url)!} target="_blank" rel="noreferrer noopener" className="inline-flex min-w-0 items-center gap-1.5 hover:text-link" title={c.product_url}>
                    <Package className="size-4 shrink-0 text-ink-3" aria-hidden />
                    <span className="truncate">{c.product_name}</span>
                    <ExternalLink className="size-3.5 shrink-0" aria-hidden />
                  </a>
                ) : (
                  <span className="inline-flex min-w-0 items-center gap-1.5" title={`링크로 열 수 없는 주소예요: ${c.product_url}`}>
                    <Package className="size-4 shrink-0 text-ink-3" aria-hidden />
                    <span className="truncate">{c.product_name}</span>
                  </span>
                )}
                {c.request_id && (
                  <Link to={`/admin/requests/${c.request_id}`} className="inline-flex items-center gap-1.5 font-medium text-link hover:underline">
                    <ClipboardCheck className="size-4" aria-hidden />
                    원본 요청 {r?.code ?? requestCode(c.request_id)}
                  </Link>
                )}
              </div>
            </div>
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <label htmlFor="header-status" className="text-xs font-medium text-ink-2">
                상태
              </label>
              <Select id="header-status" className="w-[7.5rem]" value={c.status} onChange={(e) => onStatusChange(e.target.value as CampaignStatus)} disabled={statusPending}>
                {CAMPAIGN_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {CAMPAIGN_STATUS_LABEL[s]}
                  </option>
                ))}
              </Select>
              <span title={addDisabledReason ?? undefined} className="ml-auto sm:ml-0">
                <Button variant={addPrimary ? 'primary' : 'outline'} icon={<UserPlus className="size-4" />} onClick={onAdd} disabled={!!addDisabledReason}>
                  인플루언서 추가
                </Button>
              </span>
            </div>
          </div>

          <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-line pt-4 md:grid-cols-4">
            <Stat label="월 예산">
              <span title={formatKRW(c.budget)}>{formatKRWCompact(c.budget)}</span>
            </Stat>
            <Stat label="제품 가격" sub={r?.category ? <span className="text-xs text-ink-2">카테고리 {r.category}</span> : undefined}>
              {r ? <span title={formatKRW(r.price)}>{formatKRWCompact(r.price)}</span> : '-'}
            </Stat>
            <Stat label="기간">
              <PeriodText start={c.start_date} end={c.end_date} />
            </Stat>
            <Stat label="모집 마감" sub={<DeadlineChip date={c.recruit_deadline} status={c.status} />}>
              {c.recruit_deadline ? formatDate(c.recruit_deadline) : '미정'}
            </Stat>
          </dl>
        </div>

        {/* 참여 진행 — 목표 대비 참여(선정 이후, 중단 제외)와 단계 분포를 한 막대로. 신청자는 목표에 넣지 않고 따로 셉니다. */}
        <aside className="border-t border-line bg-slate-50 p-5 sm:p-6 lg:w-[300px] lg:shrink-0 lg:border-l lg:border-t-0" aria-label="참여 진행">
          <h2 className="text-xs font-medium text-ink-2">참여 현황</h2>
          <p className="mt-2 flex items-baseline gap-1">
            <CountUp value={selected} className="text-[28px] font-semibold leading-none tracking-tight text-ink" />
            <span className="tabular text-sm text-ink-2">/ 목표 {formatNumber(c.target_influencers)}명</span>
            <span className="tabular ml-auto shrink-0 whitespace-nowrap text-sm font-semibold text-ink">{goalPercent(selected, c.target_influencers)}%</span>
          </p>
          <StageMiniBar counts={withoutApplied(counts)} max={c.target_influencers} thick className="mt-3" />
          <p className="mt-2 text-xs text-ink-2">
            {LABEL.approved} 이후 참여자 기준 ({LABEL.dropped} 제외){applicants > 0 && <> · {LABEL.applied} {formatNumber(applicants)}명은 따로 세요</>}
          </p>
          {/* 단계 범례와 같은 이름으로 — 합친 숫자는 무엇을 더했는지 이름에 드러냅니다. */}
          <dl className="mt-4 divide-y divide-line rounded-xl bg-white ring-1 ring-inset ring-line">
            {[
              { label: LABEL.applied, value: applicants, muted: true },
              { label: LABEL.approved, value: counts.approved ?? 0 },
              { label: IN_FLIGHT_LABEL, value: inFlight, title: `${LABEL.contracted}·${LABEL.shipped}·${LABEL.content_review}` },
              { label: POSTED_LABEL, value: posted },
            ].map((s) => (
              <div key={s.label} className="flex items-center justify-between gap-3 px-3 py-1.5" title={s.title}>
                <dt className="min-w-0 text-xs text-ink-2">{s.label}</dt>
                <dd className={`tabular text-sm font-semibold ${s.muted ? 'text-ink-2' : 'text-ink'}`}>
                  <Swap value={s.value}>{s.value}</Swap>
                </dd>
              </div>
            ))}
          </dl>
        </aside>
      </div>
    </Card>
  )
}
