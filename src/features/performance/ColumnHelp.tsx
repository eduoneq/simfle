/** "인식하는 열 이름" 도움말 — shared/performance.ts 의 표준 열 사전을 그대로 보여 줍니다. */
import { ChevronDown, ListChecks } from 'lucide-react'
import { PERF_COLUMNS, type PerfColumnDef } from '../../../shared/performance'
import { cn } from '@/lib/cn'

const GROUPS: Array<{ title: string; note: string; filter: (c: PerfColumnDef) => boolean }> = [
  { title: '필수', note: '없으면 올릴 수 없어요', filter: (c) => !!c.required },
  { title: '묶음 정보', note: '선택 · 차트와 표를 이 기준으로 나눠 볼 수 있어요', filter: (c) => c.kind === 'text' && !c.required },
  { title: '날짜', note: '선택 · YYYY-MM-DD로 맞춰 보여 줘요', filter: (c) => c.kind === 'date' },
  { title: '성과 숫자', note: '1개 이상 필요 · 0 이상의 횟수·금액 · 쉼표·원·₩·만/억 표기 가능(비율·% 값은 제외)', filter: (c) => c.kind === 'count' || c.kind === 'money' },
]

export function ColumnHelp({ className }: { className?: string }) {
  return (
    <details className={cn('group rounded-xl border border-line bg-slate-50 [&>summary::-webkit-details-marker]:hidden', className)}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 text-[13px] font-medium text-ink transition-colors hover:bg-slate-100">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <ListChecks className="size-4 shrink-0 text-ink-3" aria-hidden />
          인식하는 열 이름
          <span className="font-normal text-ink-3">{PERF_COLUMNS.length}개 항목 · 공백·대소문자·전각 문자는 구분하지 않아요</span>
        </span>
        <ChevronDown className="size-4 shrink-0 text-ink-3 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-4 border-t border-line bg-white px-4 py-4 sm:rounded-b-xl">
        {GROUPS.map((g) => (
          <div key={g.title}>
            <p className="text-xs font-semibold text-ink">
              {g.title} <span className="font-normal text-ink-3">· {g.note}</span>
            </p>
            <ul className="mt-1.5 divide-y divide-line rounded-lg border border-line">
              {PERF_COLUMNS.filter(g.filter).map((col) => (
                <li key={col.key} className="grid gap-1.5 px-3 py-2.5 sm:grid-cols-[120px_1fr] sm:gap-4">
                  <span className="text-[13px] font-medium text-ink">{col.label}</span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap gap-1">
                      {col.aliases.map((a, i) => (
                        <code
                          key={a}
                          className={cn(
                            'rounded-md px-1.5 py-0.5 font-sans text-xs',
                            i === 0 ? 'bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-200' : 'bg-slate-100 text-ink-2',
                          )}
                        >
                          {a}
                        </code>
                      ))}
                    </div>
                    {col.note && <p className="mt-1 text-xs text-ink-3">{col.note}</p>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p className="text-xs text-ink-3">
          파란색 이름이 템플릿 머리글이에요. 같은 항목으로 읽히는 열이 여러 개면 앞쪽 이름의 열을 쓰고, 인식하지 못한 열은 경고로 알려 드려요.
        </p>
      </div>
    </details>
  )
}
