/**
 * 성과 (CSV 수동 조회) — /admin/performance, /admin/performance/:id
 * 광고 관리자·시딩 시트에서 내보낸 CSV 를 직접 올려 캠페인별 핵심 성과 열을 봅니다. Meta 광고 계정과 자동으로 잇지 않습니다.
 * 넣는 방법은 두 가지 — 'CSV 올리기 | 직접 입력'(주소 ?input=manual). 직접 입력은 하루치 숫자를 손으로 넣습니다.
 * 상세 화면(차트 포함)은 따로 불러와 목록 화면을 가볍게 둡니다.
 */
import { lazy, Suspense } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { Download } from 'lucide-react'
import { usePageTitle } from '@/lib/usePageTitle'
import { buttonClass, LinkButton } from '@/components/ui/button'
import { EmptyState, LoadingBlock, PageHeader } from '@/components/ui/feedback'
import { riseStyle } from '@/components/ui/motion'
import { Tabs } from '@/components/ui/surface'
import { TEMPLATE_URL } from './api'
import { ManualMetricForm } from './ManualMetricForm'
import { UploadHistory } from './UploadHistory'
import { UploadPanel } from './UploadPanel'

const UploadDetail = lazy(() => import('./UploadDetail'))

type InputMode = 'csv' | 'manual'

function PerformanceHome() {
  usePageTitle('성과')
  const [params, setParams] = useSearchParams()
  const raw = Number(params.get('campaign_id'))
  const initialCampaignId = Number.isInteger(raw) && raw > 0 ? raw : undefined
  const input: InputMode = params.get('input') === 'manual' ? 'manual' : 'csv'
  const setInput = (next: InputMode) =>
    setParams(
      () => {
        const p = new URLSearchParams(window.location.search)
        if (next === 'manual') p.set('input', 'manual')
        else p.delete('input')
        return p
      },
      { replace: true },
    )
  return (
    <div className="space-y-6">
      <PageHeader
        className="sf-rise"
        title="성과"
        description="Meta 광고 계정과 자동으로 연결돼 있지 않아요. 광고 관리자나 시딩 시트에서 내보낸 CSV를 올리거나, 숫자를 직접 넣어 주세요."
        actions={
          <a href={TEMPLATE_URL} download className={buttonClass('outline', 'md')}>
            <Download className="size-4" aria-hidden />
            템플릿 받기
          </a>
        }
      />
      <section aria-label="성과 넣기" className="sf-rise space-y-3" style={riseStyle(1)}>
        <Tabs<InputMode>
          aria-label="성과 넣는 방법"
          value={input}
          onChange={setInput}
          items={[
            { key: 'csv', label: 'CSV 올리기' },
            { key: 'manual', label: '직접 입력' },
          ]}
        />
        {input === 'csv' ? (
          <UploadPanel key={initialCampaignId ?? 'none'} initialCampaignId={initialCampaignId} />
        ) : (
          <ManualMetricForm initialCampaignId={initialCampaignId} />
        )}
      </section>
      <div className="sf-rise" style={riseStyle(2)}>
        <UploadHistory />
      </div>
    </div>
  )
}

function BadAddress() {
  usePageTitle('성과 업로드')
  return (
    <EmptyState
      titleAs="h1"
      illustration="paperStack"
      title="잘못된 주소예요"
      description="성과 업로드 번호가 올바르지 않아요. 목록에서 다시 골라 주세요."
      action={<LinkButton to="/admin/performance">성과로 돌아가기</LinkButton>}
    />
  )
}

export default function PerformancePage() {
  const { id } = useParams()
  if (id === undefined) return <PerformanceHome />
  const uploadId = Number(id)
  if (!Number.isInteger(uploadId) || uploadId <= 0) return <BadAddress />
  return (
    <Suspense fallback={<LoadingBlock label="성과 CSV를 불러오는 중…" />}>
      <UploadDetail key={uploadId} id={uploadId} />
    </Suspense>
  )
}
