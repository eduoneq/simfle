/**
 * 캠페인 진행 현황 — 053ad.kr 관리자 대시보드의 "캠페인별 진행 현황" 표현을 따릅니다.
 * 캠페인마다 참여/목표 막대 · 단계 분포 · 최근에 바뀐 참여자(이니셜 아바타 + 7칸 진행 막대 + 단계 배지)를 보여 줍니다.
 * 막대는 너비를 움직이지 않고 sf-fill(scaleX)로 한 번 채웁니다.
 * 터치 화면(pointer: coarse)에서는 글자 링크도 누르는 영역이 40px 이상이 되도록 넓힙니다.
 */
import { Link } from 'react-router'
import { ArrowRight, CalendarClock, TriangleAlert, UserPlus } from 'lucide-react'
import type { DashboardCampaignProgress } from '../../../shared/dashboard'
import { PARTICIPATION_STAGE_LABEL as STAGE } from '../../../shared/domain'
import { cn } from '@/lib/cn'
import { daysUntil, formatDate, formatNumber, formatRelative } from '@/lib/format'
import { LinkButton } from '@/components/ui/button'
import { DemoBadge, EmptyState } from '@/components/ui/feedback'
import { Avatar, Badge, Card } from '@/components/ui/surface'
import { CampaignStatusBadge, StageBadge, StageDistribution, StageProgress } from '@/components/status'
import { selectedCount } from '@/features/campaigns/parts'

/** 글자 링크의 누르는 영역 — 터치 화면에서 위아래로 넓힙니다(인라인 요소라 줄 간격은 그대로). */
const TOUCH_TEXT_LINK = 'pointer-coarse:py-3'
/** 문장 끝 글자 링크(주변에 다른 링크가 없음) — 작은 글씨라 조금 더 넓힙니다. */
const TOUCH_INLINE_LINK = 'pointer-coarse:py-3.5'

function DeadlineChip({ deadline, status }: { deadline: string | null; status: string }) {
  if (status !== 'recruiting') return null
  if (!deadline) {
    // 캠페인 화면과 같이 주의 색으로 알립니다 — 모집 마감일이 없으면 신청서 자동화가 실패합니다.
    return (
      <span className="inline-flex items-center gap-1 font-medium text-status-warning" title="모집 마감일이 없으면 신청서 자동화가 실패해요. 캠페인 정보에서 입력해 주세요.">
        <CalendarClock className="size-3.5" aria-hidden />
        마감일 미정
      </span>
    )
  }
  const d = daysUntil(deadline)
  const label = d === null ? formatDate(deadline) : d > 0 ? `모집 마감 D-${d}` : d === 0 ? '오늘 모집 마감' : '모집 마감 지남'
  return (
    <span className={cn('inline-flex items-center gap-1', d !== null && d <= 3 ? 'font-medium text-status-warning' : 'text-ink-2')} title={`모집 마감일 ${formatDate(deadline)}`}>
      <CalendarClock className="size-3.5" aria-hidden />
      {label}
    </span>
  )
}

function CampaignBlock({ block, index }: { block: DashboardCampaignProgress; index: number }) {
  const c = block.campaign
  const target = Math.max(c.target_influencers, 0)
  // 목표와 견주는 수는 선정 이후(중단 제외) — 신청자는 아래 단계 분포에 따로 보입니다.
  const selected = selectedCount(c.stage_counts)
  const applicants = c.stage_counts.applied ?? 0
  const pct = target ? Math.min(100, Math.round((selected / target) * 100)) : 0
  const headingId = `dash-campaign-${c.id}`
  return (
    <section aria-labelledby={headingId} className="px-5 py-5">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <CampaignStatusBadge status={c.status} />
            {block.is_sample && <DemoBadge label="샘플" title="데모용 가상 데이터예요. 실제 광고주의 캠페인이 아니에요." />}
            {c.failed_jobs > 0 && (
              <Link
                to={`/admin/automation?campaign_id=${c.id}`}
                className="rounded-md focus-visible:outline-offset-1 pointer-coarse:-my-2 pointer-coarse:py-2"
                title="이 캠페인의 실패한 자동화 작업 보기"
              >
                <Badge tone="red" className="hover:bg-rose-100">
                  <TriangleAlert className="size-3" aria-hidden />
                  자동화 실패 {c.failed_jobs}
                </Badge>
              </Link>
            )}
          </div>
          <h3 id={headingId} className="mt-2 text-[15px] font-semibold leading-snug text-ink pointer-coarse:mt-3">
            <Link to={`/admin/campaigns/${c.id}`} className={cn('text-ink hover:text-brand-700 hover:underline', TOUCH_TEXT_LINK)}>
              {c.name}
            </Link>
          </h3>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-ink-2">
            <span className="font-medium text-ink">{c.advertiser.company_name}</span>
            <span className="tabular text-ink-3">{c.code}</span>
            <DeadlineChip deadline={c.recruit_deadline} status={c.status} />
          </p>
        </div>
        <div className="w-full sm:w-48">
          <div className="flex items-baseline justify-between gap-2 text-[13px] text-ink-2">
            <span>{STAGE.approved} 이후 / 목표</span>
            <span>
              <span className="tabular text-lg font-semibold text-ink">{formatNumber(selected)}</span>
              <span className="tabular"> / {formatNumber(target)}명</span>
            </span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`목표 인원 대비 ${pct}%`}>
            <div
              className={cn('sf-fill h-full w-full rounded-full', pct >= 100 ? 'bg-emerald-600' : 'bg-brand-600')}
              style={{ transform: `scaleX(${pct / 100})`, ['--i' as string]: index }}
            />
          </div>
          {applicants > 0 && <p className="mt-1 text-xs text-ink-2">{STAGE.applied} {formatNumber(applicants)}명은 따로 세요</p>}
        </div>
      </div>

      <StageDistribution counts={c.stage_counts} className="mt-4" />

      {block.recent_participants.length > 0 ? (
        <div className="mt-4">
          <p className="mb-1.5 text-xs font-medium text-ink-2">최근 단계가 바뀐 참여자</p>
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
            {block.recent_participants.map((p) => (
              <li
                key={p.id}
                className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 bg-white px-3 py-2.5 sm:grid-cols-[auto_minmax(0,12rem)_minmax(0,1fr)_auto] sm:gap-x-4"
              >
                <Avatar name={p.display_name} seed={p.handle} size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-ink">{p.display_name}</p>
                  <p className="truncate text-xs text-ink-2">
                    {p.handle} · <time dateTime={p.updated_at}>{formatRelative(p.updated_at)}</time>
                  </p>
                </div>
                <StageProgress stage={p.stage} className="order-last col-span-2 col-start-2 sm:order-none sm:col-span-1 sm:col-start-auto" />
                <div className="justify-self-end">
                  <StageBadge stage={p.stage} />
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-line-strong px-4 py-3 text-[13px] text-ink-2">
          <span>아직 참여 인플루언서가 없어요</span>
          <Link to="/admin/influencers" className="inline-flex items-center gap-1 font-medium text-link hover:underline pointer-coarse:min-h-10">
            <UserPlus className="size-3.5" aria-hidden />
            인플루언서 찾기
          </Link>
        </div>
      )}

      <div className="mt-3 flex justify-end">
        <Link to={`/admin/campaigns/${c.id}`} className="inline-flex items-center gap-1 text-[13px] font-medium text-link hover:underline pointer-coarse:min-h-10">
          {c.participant_count > block.recent_participants.length ? `참여 현황 ${formatNumber(c.participant_count)}명 모두 보기` : '캠페인 열기'}
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </div>
    </section>
  )
}

export function CampaignProgressCard({ items, more }: { items: DashboardCampaignProgress[]; more?: number }) {
  return (
    <Card>
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 className="text-[15px] font-semibold text-ink">캠페인 진행 현황</h2>
        <LinkButton to="/admin/campaigns" variant="ghost" size="sm">
          전체 캠페인
        </LinkButton>
      </div>
      {items.length === 0 ? (
        <EmptyState
          compact
          illustration="clipboardList"
          title="모집 중이거나 진행 중인 캠페인이 없어요"
          description="요청을 수락하면 캠페인이 열리고, 참여자의 단계가 여기에 보여요."
          action={
            <LinkButton to="/admin/requests" variant="outline" size="sm">
              요청 보기
            </LinkButton>
          }
        />
      ) : (
        <div className="divide-y divide-line">
          {items.map((b, i) => (
            <CampaignBlock key={b.campaign.id} block={b} index={i} />
          ))}
        </div>
      )}
      {!!more && more > 0 && (
        <div className="border-t border-line px-5 py-3 text-[13px] text-ink-2">
          모집·진행 중 캠페인이 {formatNumber(more)}개 더 있어요.{' '}
          <Link to="/admin/campaigns" className={cn('font-medium text-link hover:underline', TOUCH_INLINE_LINK)}>
            모두 보기
          </Link>
        </div>
      )}
    </Card>
  )
}
