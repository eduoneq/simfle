/**
 * simfle 시딩 캠페인 진행 순서 6단계 — 광고주 진행 현황에서 지금 단계를 보여 줍니다.
 * 단계 이름은 용어 사전(docs/SIMFLE_UI.md 7장)을 따릅니다.
 */
import { Check } from 'lucide-react'
import { cn } from '@/lib/cn'

export const PROCESS_STEPS = [
  { no: '01', title: '캠페인 요청', desc: '제품·예산·인원 접수' },
  { no: '02', title: '인플루언서 매칭', desc: '조건에 맞는 채널 섭외' },
  { no: '03', title: '제품 발송', desc: '선정한 인플루언서에게 발송' },
  { no: '04', title: '콘텐츠 검수', desc: '가이드·게시 확인' },
  { no: '05', title: 'Meta 광고 집행', desc: '반응 좋은 콘텐츠로 광고' },
  { no: '06', title: '성과 리포트', desc: '캠페인 결과 정리' },
] as const

/**
 * current: 지금 단계(0부터). 없으면 소개용(모두 같은 모양).
 * complete: current 단계까지 끝났다는 뜻 — 그 단계도 '끝남'으로 그리고, 다음 단계는 '지금 단계'로 올리지 않습니다(이 화면이 따라가지 않는 단계).
 */
export function ProcessSteps({ current, complete = false, className, showDesc = true }: { current?: number; complete?: boolean; className?: string; showDesc?: boolean }) {
  return (
    <ol className={cn('grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6', className)} aria-label="진행 단계">
      {PROCESS_STEPS.map((s, i) => {
        const state = current === undefined ? 'intro' : i < current || (complete && i === current) ? 'done' : i === current ? 'current' : 'todo'
        return (
          <li
            key={s.no}
            aria-current={state === 'current' ? 'step' : undefined}
            className={cn(
              'relative flex min-w-0 items-start gap-2.5 rounded-xl px-3 py-2.5 ring-1 ring-inset',
              state === 'current' ? 'bg-brand-50 ring-brand-200' : state === 'todo' ? 'bg-slate-50 ring-line' : 'bg-white ring-line',
            )}
          >
            <span
              className={cn(
                'tabular grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold',
                state === 'done' || state === 'current' ? 'bg-brand-600 text-white' : state === 'todo' ? 'bg-slate-200 text-ink-2' : 'bg-surface text-ink-2',
              )}
              aria-hidden
            >
              {state === 'done' ? <Check className="size-3.5" /> : i + 1}
            </span>
            <span className="min-w-0">
              <span className={cn('block text-[13px] font-semibold leading-tight', state === 'todo' ? 'text-ink-2' : 'text-ink')}>
                {s.title}
                {state === 'current' && <span className="sr-only"> (지금 단계)</span>}
                {state === 'done' && <span className="sr-only"> (끝남)</span>}
              </span>
              {showDesc && <span className="mt-0.5 block text-xs leading-snug text-ink-2">{s.desc}</span>}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
