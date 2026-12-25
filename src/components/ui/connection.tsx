/**
 * 아직 연결되지 않은 외부 연동. 배지만 두지 않고, 무엇이 열리고 오늘은 무엇을 할 수 있는지 보여 줍니다.
 * 완료처럼 보이지 않게 상태 문구는 호출하는 쪽이 정합니다.
 */
import type { ReactNode } from 'react'

export function ConnectionGuide({
  title,
  unlocks,
  today,
  steps,
  action,
  status = '연동 필요',
}: {
  title: string
  unlocks: string
  today: string
  steps: Array<{ label: string; detail: string }>
  action?: ReactNode
  status?: string
}) {
  return (
    <section className="rounded-2xl border border-line bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-lg font-bold tracking-tight text-ink">{title}</h2>
        <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[12px] font-bold text-amber-800">{status}</span>
      </div>
      <p className="mt-3 max-w-[62ch] text-[14px] leading-relaxed text-ink-2">{unlocks}</p>
      <p className="mt-3 max-w-[62ch] text-[14px] leading-relaxed text-ink">
        <span className="font-bold">오늘은 </span>
        {today}
      </p>
      <ol className="mt-5 space-y-3">
        {steps.map((step, index) => (
          <li key={step.label} className="grid grid-cols-[1.75rem_1fr] gap-3">
            <span className="grid size-7 place-items-center rounded-full bg-surface font-mono text-[12px] font-medium text-ink" aria-hidden>
              {index + 1}
            </span>
            <span>
              <span className="block text-[14px] font-bold text-ink">{step.label}</span>
              <span className="mt-0.5 block text-[13px] leading-relaxed text-ink-2">{step.detail}</span>
            </span>
          </li>
        ))}
      </ol>
      {action && <div className="mt-5">{action}</div>}
    </section>
  )
}
