/**
 * 운영 홈 (/admin) — 운영자가 처음 보는 화면.
 *  머리(오늘 날짜·기준 시각·샘플/데모 표시) → 오늘 할 일 → 핵심 지표 → 캠페인 진행 현황 → 최근 활동.
 * 넓은 화면: 왼쪽 두 칸에 할 일·캠페인, 오른쪽 한 칸에 핵심 지표·활동. 좁은 화면은 위 순서대로 쌓입니다.
 * 읽기 전용이며, 다른 화면에서 처리하면 qk.dashboard 가 무효화되어 바로 반영됩니다(1분마다 자동 새로 고침).
 */
import { Link } from 'react-router'
import { ArrowRight, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DemoBadge, ErrorAlert, LoadingBlock } from '@/components/ui/feedback'
import { riseStyle } from '@/components/ui/motion'
import { usePageTitle } from '@/lib/usePageTitle'
import { ActivityCard } from './ActivityCard'
import { CampaignProgressCard } from './CampaignProgressCard'
import { KpiRow } from './KpiRow'
import { TodoCard } from './TodoCard'
import { formatSeoulDay, formatSeoulTime, useDashboard } from './api'

export default function DashboardPage() {
  usePageTitle('홈')
  const q = useDashboard()
  const d = q.data
  const sample = d ? d.sample_data.advertisers + d.sample_data.influencers : 0

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h1 className="text-[22px] font-semibold tracking-tight text-ink">홈</h1>
            {sample > 0 && d && (
              <DemoBadge
                label="샘플 데이터 포함"
                title={`가상의 광고주 ${d.sample_data.advertisers}곳 · 인플루언서 ${d.sample_data.influencers}명이 들어 있어요. 실제 데이터가 아니에요.`}
              />
            )}
            {d && <DemoBadge label="자동화 데모" title="053ad.kr 자동화 소스·권한 확인 전이라 결과물은 데모로 만들어요. 실패 추적·재실행 기록은 실제로 저장돼요." />}
          </div>
          <p className="tabular mt-1 text-sm text-ink-2">
            {formatSeoulDay(new Date())}
            {d && <span className="text-ink-3"> · {formatSeoulTime(d.generated_at)} 기준</span>}
            {d && (
              <>
                <span className="text-ink-3"> · </span>
                <Link to="/admin/settings" className="inline-flex items-center gap-0.5 font-medium text-ink-2 hover:text-ink hover:underline pointer-coarse:min-h-10">
                  연동 상태 보기
                  <ArrowRight className="size-3.5" aria-hidden />
                </Link>
              </>
            )}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          icon={<RefreshCw className="size-4" />}
          loading={q.isFetching && !q.isLoading}
          onClick={() => void q.refetch()}
          aria-label="홈 새로 고침"
          title={d ? `${formatSeoulTime(d.generated_at)}에 불러온 현황이에요. 1분마다 자동으로 새로 고쳐요.` : undefined}
        >
          새로 고침
        </Button>
      </div>

      {q.isError && (
        <ErrorAlert
          error={q.error}
          title={d ? '최신 현황을 불러오지 못했어요. 마지막으로 불러온 내용이에요.' : '홈 현황을 불러오지 못했어요'}
          onRetry={() => void q.refetch()}
        />
      )}

      {q.isLoading ? (
        <LoadingBlock />
      ) : !d ? null : (
        // 넓은 화면 배치: 1행 = 할 일(2칸) · 핵심 지표(1칸), 2행 = 할 일 나머지 · 활동 시작, 3행 = 캠페인(2칸) · 활동 이어서.
        // 할 일과 활동이 두 행에 걸쳐(가운데 행 1fr) 오른쪽 칸이 지표 바로 아래에서 이어지게 합니다.
        <div className="grid items-start gap-6 xl:grid-cols-3 xl:grid-rows-[auto_1fr_auto]">
          <div className="sf-rise min-w-0 xl:col-span-2 xl:col-start-1 xl:row-span-2 xl:row-start-1" style={riseStyle(0)}>
            <TodoCard todo={d.todo} />
          </div>
          <div className="sf-rise min-w-0 xl:col-start-3 xl:row-start-1" style={riseStyle(1)}>
            <KpiRow kpis={d.kpis} />
          </div>
          <div className="sf-rise min-w-0 xl:col-span-2 xl:col-start-1 xl:row-start-3" style={riseStyle(2)}>
            <CampaignProgressCard items={d.campaign_progress} more={d.campaign_progress_more} />
          </div>
          <div className="sf-rise min-w-0 xl:col-start-3 xl:row-span-2 xl:row-start-2" style={riseStyle(3)}>
            <ActivityCard items={d.recent_activity} />
          </div>
        </div>
      )}
    </div>
  )
}
