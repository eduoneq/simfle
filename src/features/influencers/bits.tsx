/** 인플루언서 화면 전용 작은 부품 — 필터 칩, 지표 칸, 태그, 샘플 표시, 보기 전환 */
import type { ReactNode } from 'react'
import { Check, LayoutGrid, List } from 'lucide-react'
import type { Influencer } from '../../../shared/types'
import { cn } from '@/lib/cn'
import { DemoBadge } from '@/components/ui/feedback'
import type { ViewMode } from './data'

/** 단일 선택 필터 칩 (다시 누르면 해제) */
export function FilterChip({
  active,
  onClick,
  children,
  count,
  title,
  disabled,
}: {
  active: boolean
  onClick: () => void
  children: ReactNode
  count?: number
  title?: string
  disabled?: boolean
}) {
  const empty = count === 0 && !active
  return (
    <button
      type="button"
      aria-pressed={active}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors disabled:opacity-50',
        // 터치 화면에서는 누르는 높이 40px
        'pointer-coarse:h-10',
        active ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line-strong bg-white text-ink-2 hover:border-slate-300 hover:text-ink',
        empty && 'text-ink-3',
      )}
    >
      {active && <Check className="size-3.5" aria-hidden />}
      {children}
      {count !== undefined && <span className={cn('tabular text-xs font-normal', active ? 'text-brand-700' : 'text-ink-3')}>{count.toLocaleString('ko-KR')}</span>}
    </button>
  )
}

/** 카드·서랍의 작은 지표 칸 */
export function StatCell({ label, value, hint, className }: { label: string; value: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0 px-2 text-center', className)}>
      <p className="truncate text-xs text-ink-3">{label}</p>
      <p className="tabular mt-0.5 truncate text-sm font-semibold text-ink">{value}</p>
      {hint && <p className="truncate text-xs text-ink-3">{hint}</p>}
    </div>
  )
}

export function TagChip({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('inline-flex max-w-full items-center truncate rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-ink-2', className)}>#{children}</span>
}

/** 카테고리 — 카드마다 나오는 표시라 무채색(파랑은 선택·주 버튼에만) */
export function CategoryChip({ children }: { children: ReactNode }) {
  return <span className="inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-xs font-medium text-ink ring-1 ring-inset ring-line-strong">{children}</span>
}

/** 샘플(가상) 데이터 표시 — 가상의 데이터는 '샘플' (docs/SIMFLE_UI.md 1장) */
export function SampleBadge({ className }: { className?: string }) {
  return <DemoBadge label="샘플" title="화면 확인용 가상 인플루언서예요. 실제 사람이 아니에요." className={className} />
}

export function ViewToggle({ view, onChange }: { view: ViewMode; onChange: (v: ViewMode) => void }) {
  const item = (v: ViewMode, label: string, Icon: typeof LayoutGrid) => (
    <button
      type="button"
      aria-pressed={view === v}
      aria-label={label}
      title={label}
      onClick={() => onChange(v)}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors pointer-coarse:h-10',
        view === v ? 'bg-white text-ink shadow-sm' : 'text-ink-2 hover:text-ink',
      )}
    >
      <Icon className="size-4" aria-hidden />
      <span className="hidden sm:inline">{v === 'grid' ? '카드' : '목록'}</span>
    </button>
  )
  return (
    <div className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-slate-100 p-1" role="group" aria-label="보기 방식">
      {item('grid', '카드로 보기', LayoutGrid)}
      {item('list', '목록으로 보기', List)}
    </div>
  )
}

export function SectionTitle({ children, aside, id }: { children: ReactNode; aside?: ReactNode; id?: string }) {
  return (
    <div className="mb-2.5 flex items-baseline justify-between gap-3">
      <h3 id={id} className="text-[13px] font-semibold text-ink">
        {children}
      </h3>
      {aside && <div className="min-w-0 truncate text-xs text-ink-2">{aside}</div>}
    </div>
  )
}

/** "루미에르랩 외 1곳" */
export function brandSummary(inf: Pick<Influencer, 'recent_brands'>): string | null {
  const b = inf.recent_brands
  if (!b.length) return null
  return b.length === 1 ? b[0] : `${b[0]} 외 ${b.length - 1}곳`
}
