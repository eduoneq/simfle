/**
 * 캠페인 상세 > 메일·자동화 · 성과 · 활동 (목록 자체는 각 기능 담당 컴포넌트를 그대로 씁니다)
 *  - 메일·자동화: 이 캠페인의 메일 초안·자동화 작업 요약 + 이 캠페인만 걸러 연 메일 화면·자동화 화면으로 가는 길.
 *    (메일 화면은 ?tab=all&q=CMP-000N&campaign_id=N, 자동화 화면은 ?status=all&campaign_id=N — 두 화면 머리의 '캠페인으로 돌아가기'가 이 탭으로 돌아옵니다)
 *  - 성과: 배송·게시물 탭 아래쪽 구역으로 들어갑니다(CSV 수동 조회).
 */
import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowUpRight, Play } from 'lucide-react'
import type { CampaignDetail } from '../../../shared/campaigns'
import { campaignCode } from '../../../shared/domain'
import type { ActivityEntry, AutomationJob } from '../../../shared/types'
import { errorMessage } from '@/lib/api'
import { Button, LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/feedback'
import { riseStyle, useFlash } from '@/components/ui/motion'
import { Card, CardBody, CardHeader, Tabs } from '@/components/ui/surface'
import { JobList } from '@/features/automation/JobList'
import { DraftList } from '@/features/emails/DraftList'
import { UploadList } from '@/features/performance/UploadList'
import { ActivityTimeline } from './ActivityTimeline'
import { refreshCampaignData, runPendingJobs } from './api'

/* ── 메일·자동화 ───────────────────────────────────────── */

export function CommsTab({ campaignId, jobs }: { campaignId: number; jobs: AutomationJob[] }) {
  const qc = useQueryClient()
  const [running, setRunning] = useState(false)
  const [ran, flashRan] = useFlash()
  const pending = jobs.filter((j) => j.status === 'pending')

  async function run() {
    setRunning(true)
    try {
      const res = await runPendingJobs(campaignId)
      const done = res.items.filter((j) => pending.some((p) => p.id === j.id))
      const ok = done.filter((j) => j.status === 'succeeded').length
      const bad = done.length - ok
      refreshCampaignData(qc, { jobs: true })
      if (bad > 0) toast.warning(`대기 작업 ${done.length}건 실행: 성공 ${ok} · 실패 ${bad}`, { description: '아래 목록에서 실패 사유를 확인하고, 고친 뒤 다시 실행해 주세요.' })
      else {
        toast.success(`대기 작업 ${done.length}건을 실행했어요`, { description: '모두 성공했어요. 만들어진 결과물은 데모 주소예요.' })
        flashRan()
      }
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="space-y-4">
      <Card id="campaign-emails" className="sf-rise scroll-mt-4" style={riseStyle(0)}>
        <CardHeader
          title="메일"
          description="이 캠페인의 광고주 안내·인플루언서 제안 메일이에요. 보내기는 메일 화면에서 확정해요."
          actions={
            <LinkButton to={`/admin/emails?tab=all&q=${campaignCode(campaignId)}&campaign_id=${campaignId}`} size="sm" variant="outline" icon={<ArrowUpRight className="size-3.5" aria-hidden />}>
              메일 화면 열기
            </LinkButton>
          }
        />
        <CardBody className="space-y-3">
          <DraftList campaignId={campaignId} emptyText="이 캠페인에 연결된 메일이 없어요. 참여자 상세에서 사람별 제안 메일 초안을 만들 수 있어요." />
          <p className="text-xs text-ink-2">제안 메일은 1명씩 만들어요. 대량 보내기와 인스타그램 DM은 지원하지 않아요.</p>
        </CardBody>
      </Card>

      <Card id="campaign-automation" className="sf-rise scroll-mt-4" style={riseStyle(1)}>
        <CardHeader
          title="자동화 작업"
          description="캠페인을 만들면 폴더 → 신청서 → 가이드 → 관리 시트 순서로 실행돼요. 실패한 작업은 사유를 고친 뒤 다시 실행할 수 있어요."
          actions={
            <>
              {pending.length > 0 && (
                <Button size="sm" variant="secondary" icon={<Play className="size-3.5" />} onClick={() => void run()} loading={running} success={ran}>
                  대기 작업 실행 ({pending.length})
                </Button>
              )}
              <LinkButton to={`/admin/automation?status=all&campaign_id=${campaignId}`} size="sm" variant="outline" icon={<ArrowUpRight className="size-3.5" aria-hidden />}>
                자동화 화면 열기
              </LinkButton>
            </>
          }
        />
        <CardBody>
          <JobList campaignId={campaignId} />
        </CardBody>
      </Card>
    </div>
  )
}

/* ── 성과 (배송·게시물 탭 아래쪽) ──────────────────────── */

export function PerformanceSection({ campaignId }: { campaignId: number }) {
  return (
    <Card id="campaign-performance" className="scroll-mt-4">
      <CardHeader
        title="성과 (CSV 수동 조회)"
        description="Meta 광고 관리자·시딩 시트에서 내보낸 CSV를 올릴 때 이 캠페인을 연결하면 여기에 모여요. 자동 연동 값이 아니에요."
        actions={
          <LinkButton to="/admin/performance" size="sm" variant="outline" icon={<ArrowUpRight className="size-3.5" aria-hidden />}>
            성과 화면 열기
          </LinkButton>
        }
      />
      <CardBody>
        <UploadList campaignId={campaignId} />
      </CardBody>
    </Card>
  )
}

/* ── 활동 ──────────────────────────────────────────────── */

type ActivityFilter = 'all' | 'participation' | 'automation' | 'email' | 'campaign'

const FILTER_LABEL: Record<ActivityFilter, string> = {
  all: '전체',
  participation: '참여',
  automation: '자동화',
  email: '메일·성과',
  campaign: '요청·캠페인',
}

function groupOf(a: ActivityEntry): Exclude<ActivityFilter, 'all'> {
  if (a.entity_type === 'participation' || a.action.startsWith('participants.')) return 'participation'
  if (a.entity_type === 'automation_job' || a.action === 'campaign.automation_error') return 'automation'
  if (a.entity_type === 'email_draft' || a.entity_type === 'performance_upload') return 'email'
  return 'campaign'
}

export function ActivityTab({ detail }: { detail: CampaignDetail }) {
  const [filter, setFilter] = useState<ActivityFilter>('all')
  const counts = useMemo(() => {
    const m: Record<ActivityFilter, number> = { all: detail.activity.length, participation: 0, automation: 0, email: 0, campaign: 0 }
    for (const a of detail.activity) m[groupOf(a)]++
    return m
  }, [detail.activity])
  const items = filter === 'all' ? detail.activity : detail.activity.filter((a) => groupOf(a) === filter)
  const keys = (Object.keys(FILTER_LABEL) as ActivityFilter[]).filter((k) => k === 'all' || counts[k] > 0)

  return (
    <Card className="sf-rise" style={riseStyle(0)}>
      <CardHeader title="활동 기록" description="요청 접수부터 단계 변경·자동화·메일까지 이 캠페인에서 있었던 일을 최신 순으로 보여 줘요." />
      <div className="border-b border-line px-5 py-3">
        <Tabs<ActivityFilter> size="sm" value={filter} onChange={setFilter} aria-label="활동 종류" items={keys.map((k) => ({ key: k, label: FILTER_LABEL[k], count: counts[k] }))} />
      </div>
      <CardBody>
        {items.length ? (
          <ActivityTimeline items={items} />
        ) : (
          <EmptyState compact illustration="paperStack" title="아직 기록이 없어요" description="단계를 옮기거나 정보를 고치면 여기에 남아요." />
        )}
        {detail.activity.length >= 100 && <p className="mt-4 text-xs text-ink-3">최근 100건까지 보여 줘요.</p>}
      </CardBody>
    </Card>
  )
}
