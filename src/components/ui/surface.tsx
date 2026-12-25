/** 카드·배지·아바타·표·탭 등 화면 기본 표면 컴포넌트 */
import { useRef, type HTMLAttributes, type KeyboardEvent, type ReactNode, type TdHTMLAttributes, type ThHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

/* ── Card ──────────────────────────────────────────────── */

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-2xl border border-line bg-white shadow-card', className)} {...rest} />
}

export function CardHeader({ title, description, actions, className, icon }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; className?: string; icon?: ReactNode }) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4', className)}>
      <div className="flex min-w-0 items-start gap-3">
        {icon && <div className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600">{icon}</div>}
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          {description && <p className="mt-0.5 text-[13px] text-ink-2">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function CardBody({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('px-5 py-4', className)} {...rest} />
}

/* ── Badge ─────────────────────────────────────────────── */

export type Tone = 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'violet' | 'cyan' | 'slate' | 'orange'

const toneClass: Record<Tone, string> = {
  neutral: 'bg-slate-100 text-slate-700 ring-slate-200',
  slate: 'bg-slate-50 text-slate-500 ring-slate-200',
  blue: 'bg-brand-50 text-brand-700 ring-brand-200',
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  amber: 'bg-amber-50 text-amber-700 ring-amber-200',
  orange: 'bg-orange-50 text-orange-700 ring-orange-200',
  red: 'bg-rose-50 text-rose-700 ring-rose-200',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200',
  cyan: 'bg-cyan-50 text-cyan-700 ring-cyan-200',
}

const dotClass: Record<Tone, string> = {
  neutral: 'bg-slate-400',
  slate: 'bg-slate-300',
  blue: 'bg-brand-500',
  green: 'bg-emerald-500',
  amber: 'bg-amber-500',
  orange: 'bg-orange-500',
  red: 'bg-rose-500',
  violet: 'bg-violet-500',
  cyan: 'bg-cyan-500',
}

export function Badge({ tone = 'neutral', dot = false, className, children, title }: { tone?: Tone; dot?: boolean; className?: string; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset', toneClass[tone], className)}>
      {dot && <span className={cn('size-1.5 rounded-full', dotClass[tone])} aria-hidden />}
      {children}
    </span>
  )
}

/* ── Avatar (이니셜) ───────────────────────────────────── */

// 이니셜 원은 정보가 없는 색이라 무채색 하나로(이름 해시로 무지개색을 깔지 않음)
const AVATAR_COLORS = ['bg-slate-100 text-slate-700']

function hash(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return Math.abs(h)
}

export function Avatar({ name, seed, size = 'md', className }: { name: string; seed?: string; size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'; className?: string }) {
  const clean = name.replace(/^@/, '').trim()
  // 한글 이름은 첫 글자(성), 영문 핸들은 앞 두 글자 — 053ad.kr 대시보드 표기와 같습니다.
  const hangul = clean.replace(/[^가-힣]/g, '')
  const initial = hangul ? hangul[0] : clean.replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase() || '?'
  const sizeClass = { xs: 'size-6 text-xs', sm: 'size-8 text-xs', md: 'size-10 text-sm', lg: 'size-12 text-base', xl: 'size-16 text-xl' }[size]
  return (
    <span className={cn('inline-grid shrink-0 place-items-center rounded-full font-semibold', AVATAR_COLORS[hash(seed ?? name) % AVATAR_COLORS.length], sizeClass, className)} aria-hidden>
      {initial}
    </span>
  )
}

/* ── Table ─────────────────────────────────────────────── */

/** 가로 스크롤 상자 — relative 라서 안쪽의 화면 밖 글자(sr-only 등 absolute)가 페이지 전체 가로 스크롤을 만들지 않습니다. */
export function TableWrap({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('scrollbar-thin relative overflow-x-auto', className)} {...rest} />
}

export function Table({ className, ...rest }: HTMLAttributes<HTMLTableElement>) {
  return <table className={cn('w-full border-separate border-spacing-0 text-sm', className)} {...rest} />
}

export function Th({ className, ...rest }: ThHTMLAttributes<HTMLTableCellElement>) {
  return <th className={cn('whitespace-nowrap border-b border-line bg-slate-50/80 px-4 py-2.5 text-left text-xs font-medium text-ink-2 first:pl-5 last:pr-5', className)} {...rest} />
}

export function Td({ className, ...rest }: TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn('border-b border-line px-4 py-3 align-middle text-ink first:pl-5 last:pr-5', className)} {...rest} />
}

export function Tr({ className, interactive, selected, ...rest }: HTMLAttributes<HTMLTableRowElement> & { interactive?: boolean; selected?: boolean }) {
  return <tr className={cn(interactive && 'cursor-pointer hover:bg-slate-50', selected && 'bg-brand-50/60 hover:bg-brand-50', className)} {...rest} />
}

/* ── Tabs (세그먼트) ───────────────────────────────────── */

export interface TabItem<K extends string> {
  key: K
  label: ReactNode
  count?: number
  tone?: Tone
}

export interface TabsProps<K extends string> {
  items: TabItem<K>[]
  value: K
  onChange: (k: K) => void
  className?: string
  size?: 'sm' | 'md'
  /** 좁은 화면에서 옆으로 넘기지 않고 여러 줄로 접습니다 — 모든 탭이 늘 보여야 할 때. */
  wrap?: boolean
  'aria-label'?: string
}

/**
 * 탭 — 고른 탭 하나만 Tab 키 순서에 들어가고(나머지 tabIndex -1), ←/→ 로 옆 탭, Home/End 로 처음·끝 탭으로 옮기면서 바로 고릅니다.
 * 터치 화면(pointer: coarse)에서는 누르는 높이를 40px 로 키웁니다.
 */
export function Tabs<K extends string>({ items, value, onChange, className, size = 'md', wrap = false, 'aria-label': ariaLabel }: TabsProps<K>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  const selected = items.findIndex((it) => it.key === value)
  // 고른 값이 목록에 없으면 첫 탭이 Tab 키로 들어오는 자리입니다.
  const stop = selected >= 0 ? selected : 0

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.altKey || e.ctrlKey || e.metaKey || items.length === 0) return
    // 빠르게 연달아 눌러도 맞도록, 지금 포커스가 있는 탭을 기준으로 움직입니다.
    const focused = refs.current.findIndex((el) => el !== null && el === document.activeElement)
    if (focused < 0) return
    const last = items.length - 1
    const next =
      e.key === 'ArrowRight' ? (focused === last ? 0 : focused + 1)
      : e.key === 'ArrowLeft' ? (focused === 0 ? last : focused - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : -1
    if (next < 0) return
    e.preventDefault()
    refs.current[next]?.focus()
    // 고른 값(value)은 주소·상태가 바뀐 다음 렌더에야 따라오므로, 연달아 누르면 아직 예전 값일 수 있습니다.
    // 같은지 따지지 않고 늘 알려서, 마지막으로 누른 탭이 고른 탭이 되게 합니다.
    onChange(items[next].key)
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn(
        'inline-flex max-w-full items-center gap-1 rounded-xl bg-slate-100 p-1',
        wrap ? 'flex-wrap' : 'scrollbar-thin overflow-x-auto',
        className,
      )}
    >
      {items.map((it, i) => {
        const active = i === selected
        return (
          <button
            key={it.key}
            ref={(el) => {
              refs.current[i] = el
            }}
            role="tab"
            type="button"
            aria-selected={active}
            tabIndex={i === stop ? 0 : -1}
            onClick={() => onChange(it.key)}
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 rounded-lg font-medium transition-colors pointer-coarse:h-10',
              size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-[13px]',
              active ? 'bg-white text-ink shadow-sm' : 'text-ink-2 hover:text-ink',
            )}
          >
            {it.label}
            {it.count !== undefined && (
              <span className={cn('tabular rounded-full px-1.5 text-xs leading-5', active ? 'bg-brand-600 text-white' : 'bg-white/80 text-ink-2')}>{it.count}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}

/* ── Key-Value 목록 ────────────────────────────────────── */

export function KeyValue({ items, className, cols = 2 }: { items: Array<{ label: ReactNode; value: ReactNode; full?: boolean }>; className?: string; cols?: 1 | 2 | 3 }) {
  return (
    <dl className={cn('grid gap-x-6 gap-y-3', cols === 1 ? 'grid-cols-1' : cols === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-3', className)}>
      {items.map((it, i) => (
        <div key={i} className={cn('min-w-0', it.full && 'sm:col-span-full')}>
          <dt className="text-xs text-ink-2">{it.label}</dt>
          <dd className="mt-0.5 break-words text-sm text-ink">{it.value}</dd>
        </div>
      ))}
    </dl>
  )
}

/* ── 구분선·작은 라벨 ──────────────────────────────────── */

export function Divider({ className }: { className?: string }) {
  return <hr className={cn('border-0 border-t border-line', className)} />
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line-strong bg-slate-50 px-1.5 py-0.5 font-mono text-xs text-ink-2">{children}</kbd>
}
