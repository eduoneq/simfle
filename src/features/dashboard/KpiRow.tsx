/**
 * 핵심 지표 4종 — 요약만 보여 주고 누를 수 없습니다(docs/SIMFLE_UI.md '숫자 카드는 요약만'). 숫자는 화면에 들어올 때 한 번 올라갑니다(CountUp).
 * 예전에는 목록으로 가는 링크였지만, 목록 화면에 같은 거르기(모집 중+진행 중, 최근 7일)가 없어 들어간 화면의 숫자가 카드와 달랐습니다.
 * 바로 옆 '오늘 할 일'(검토 중 요청·자동화 실패·메일)과 같은 숫자를 되풀이하지 않고, 할 일에 없는 흐름(캠페인·참여·게시 확인·접수)을 보여 줍니다.
 * 상태 이름은 각 화면의 탭·배지와 같은 라벨 상수를 씁니다(shared/domain.ts).
 */
import type { DashboardKpis } from '../../../shared/dashboard'
import { CAMPAIGN_STATUS_LABEL, PARTICIPATION_STAGE_LABEL as STAGE } from '../../../shared/domain'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/format'
import { CountUp } from '@/components/ui/motion'
import { Card } from '@/components/ui/surface'

interface KpiItem {
  key: string
  label: string
  value: number
  unit: string
  /** 숫자를 주의 색으로(실패가 있을 때) */
  alert?: boolean
  /** 보조 설명(줄마다 하나) */
  hint: string[]
}

/** 'A 1 · B 2' — 좁은 칸에서도 이름과 숫자가 갈라지지 않도록 묶음 안은 줄바꿈하지 않는 공백으로 잇습니다. */
function pairs(...items: Array<[string, string]>): string {
  return items.map(([label, value]) => `${label} ${value}`.replace(/ /g, ' ')).join(' · ')
}

function items(k: DashboardKpis): KpiItem[] {
  return [
    {
      // 캠페인 화면·메뉴 배지와 같은 기준(모집 중 + 진행 중)
      key: 'campaigns',
      label: '모집·진행 중 캠페인',
      value: k.campaigns_active,
      unit: '개',
      hint: [pairs([CAMPAIGN_STATUS_LABEL.recruiting, formatNumber(k.campaigns_recruiting)], [CAMPAIGN_STATUS_LABEL.in_progress, formatNumber(k.campaigns_in_progress)])],
    },
    {
      // 서버 집계는 신청자를 포함합니다(중단 제외) — 이름에 함께 적어, 선정 이후만 세는 캠페인 화면의 '참여 인플루언서'와 섞이지 않게 합니다.
      key: 'participants',
      label: `${STAGE.applied}·참여 인플루언서`,
      value: k.participants_active,
      unit: '명',
      hint: [`모집·진행 중 캠페인 · ${STAGE.dropped} 제외`],
    },
    {
      key: 'posted',
      label: `${STAGE.upload_confirmed}·${STAGE.settled}`,
      value: k.uploads_confirmed,
      unit: '건',
      hint: ['모집·진행 중 캠페인에서 게시물 주소를 확인한 참여'],
    },
    {
      key: 'requests7d',
      label: '최근 7일 접수 요청',
      value: k.requests_submitted_7d,
      unit: '건',
      hint: ['검토 결과와 상관없이 들어온 요청'],
    },
  ]
}

export function KpiRow({ kpis }: { kpis: DashboardKpis }) {
  return (
    <section aria-labelledby="kpi-title">
      <Card>
        <h2 id="kpi-title" className="border-b border-line px-5 py-4 text-[15px] font-semibold text-ink">
          핵심 지표
        </h2>
        <ul className="divide-y divide-line">
          {items(kpis).map((it) => (
            <li key={it.key}>
              <div className="flex items-start justify-between gap-4 px-5 py-3.5">
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium text-ink">{it.label}</span>
                  {it.hint.map((l) => (
                    <span key={l} className="mt-0.5 block text-xs text-ink-2">
                      {l}
                    </span>
                  ))}
                </span>
                <span className={cn('shrink-0 text-2xl font-semibold tracking-tight', it.alert ? 'text-status-danger' : 'text-ink')}>
                  <CountUp value={it.value} />
                  {/* 작은 단위 글자에는 음수 자간을 쓰지 않습니다(docs/SIMFLE_UI.md 3장) */}
                  <span className="ml-0.5 text-sm font-medium tracking-normal text-ink-2">{it.unit}</span>
                </span>
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  )
}
