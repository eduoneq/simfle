/** 캠페인 화면 공용 조각 — 단계 분포 막대, 모집 마감 D-day, 공개 모집 표시, 행위자 칩, 작은 선택 상자, 보기 전환, 더보기 메뉴 */
import { forwardRef, useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type SelectHTMLAttributes } from 'react'
import { AlertTriangle, Building2, CalendarClock, ChevronDown, Columns3, Cpu, Globe, MoreHorizontal, Rows3, UserRound } from 'lucide-react'
import {
  ALL_PARTICIPATION_STAGES,
  PARTICIPATION_STAGES,
  PARTICIPATION_STAGE_LABEL,
  type Actor,
  type ActiveParticipationStage,
  type CampaignStatus,
  type ParticipationStage,
} from '../../../shared/domain'
import { cn } from '@/lib/cn'
import { daysUntil, formatDate, formatRelative } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Badge, type Tone } from '@/components/ui/surface'

const LABEL = PARTICIPATION_STAGE_LABEL

/* ── 단계 색 (components/status.tsx 의 StageDistribution 과 같은 색) ── */

export const STAGE_BAR_COLOR: Record<ActiveParticipationStage, string> = {
  applied: 'bg-slate-300',
  approved: 'bg-brand-400',
  contracted: 'bg-violet-400',
  shipped: 'bg-violet-500',
  content_review: 'bg-orange-400',
  upload_confirmed: 'bg-cyan-500',
  settled: 'bg-emerald-500',
}
export const STAGE_DOT_COLOR: Record<ParticipationStage, string> = { ...STAGE_BAR_COLOR, dropped: 'bg-slate-400' }

export const CAMPAIGN_DOT: Record<CampaignStatus, string> = {
  recruiting: 'bg-brand-500',
  in_progress: 'bg-violet-500',
  completed: 'bg-emerald-500',
  paused: 'bg-slate-400',
}

/** 다음 단계 (완료·중단이면 없음) */
export function nextStage(stage: ParticipationStage): ActiveParticipationStage | null {
  if (stage === 'dropped' || stage === 'settled') return null
  return PARTICIPATION_STAGES[PARTICIPATION_STAGES.indexOf(stage) + 1] ?? null
}

/** 바로 앞 단계 (신청·중단이면 없음) */
export function prevStage(stage: ParticipationStage): ActiveParticipationStage | null {
  if (stage === 'dropped' || stage === 'applied') return null
  return PARTICIPATION_STAGES[PARTICIPATION_STAGES.indexOf(stage) - 1] ?? null
}

/**
 * '다음 단계' 버튼 이름 — 옮겨 갈 단계로 정합니다(동사로 끝나게).
 * 단계 이름은 shared/domain.ts 라벨을 따르므로, 라벨이 바뀌어도 버튼 뜻은 그대로입니다.
 */
const NEXT_ACTION: Record<Exclude<ActiveParticipationStage, 'applied'>, string> = {
  approved: '선정하기',
  contracted: '계약하기',
  shipped: '발송하기',
  content_review: '검수 시작하기',
  upload_confirmed: `${LABEL.upload_confirmed}하기`,
  settled: `${LABEL.settled}하기`,
}
export function nextActionLabel(next: ActiveParticipationStage): string {
  return next === 'applied' ? LABEL.applied : NEXT_ACTION[next]
}

/** 계약 전(신청·선정·중단)만 참여 목록에서 뺄 수 있습니다. (서버 규칙과 같음) */
export function canRemove(stage: ParticipationStage): boolean {
  return stage === 'applied' || stage === 'approved' || stage === 'dropped'
}

/* ── 단계 분포 막대 ────────────────────────────────────── */

/**
 * 단계별 인원을 한 줄로 쌓은 막대. max(목표 인원)를 주면 채워진 길이가 '목표 대비 참여'가 되고,
 * 남은 칸은 비어 있어 진행 막대와 단계 분포를 한 번에 읽을 수 있습니다. 화면에 들어올 때 왼쪽에서 채워집니다(sf-fill).
 */
export function StageMiniBar({
  counts,
  max,
  className,
  thick = false,
}: {
  counts: Record<ParticipationStage, number>
  max?: number
  className?: string
  thick?: boolean
}) {
  const sum = PARTICIPATION_STAGES.reduce((s, k) => s + (counts[k] ?? 0), 0)
  const base = Math.max(sum, max ?? 0)
  const summary = sum
    ? PARTICIPATION_STAGES.filter((s) => counts[s]).map((s) => `${LABEL[s]} ${counts[s]}명`).join(', ')
    : '참여 인원 없음'
  const label = max ? `목표 ${max}명 중 ${sum}명 참여 — ${summary}` : `단계 분포: ${summary}`
  return (
    <div className={cn('w-full overflow-hidden rounded-full bg-slate-100', thick ? 'h-2' : 'h-1.5', className)} role="img" aria-label={label} title={summary}>
      {sum > 0 && (
        <div className="sf-fill flex h-full gap-px">
          {PARTICIPATION_STAGES.map((s) =>
            counts[s] ? <span key={s} className={cn('h-full', STAGE_BAR_COLOR[s])} style={{ width: `${(counts[s] / base) * 100}%` }} /> : null,
          )}
        </div>
      )}
    </div>
  )
}

/** 7단계 순서 범례 (신청 › 선정 › … › 완료) */
export function StageLegend({ className }: { className?: string }) {
  return (
    <ol className={cn('flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-ink-2', className)} aria-label="참여 단계 순서">
      {PARTICIPATION_STAGES.map((s, i) => (
        <li key={s} className="inline-flex items-center gap-1.5">
          {i > 0 && (
            <span className="select-none text-ink-3" aria-hidden>
              ›
            </span>
          )}
          <span className={cn('size-2 rounded-full', STAGE_BAR_COLOR[s])} aria-hidden />
          {LABEL[s]}
        </li>
      ))}
    </ol>
  )
}

/**
 * 목표 인원과 견주는 수 — 선정 이후 단계(중단 제외)만 셉니다. 선정 전 사람은 '신청자'라 목표를 채운 것으로 보지 않습니다(용어 사전).
 * 신청자 수는 counts.applied 로 따로 보여 주세요.
 */
export function selectedCount(counts: Record<ParticipationStage, number>): number {
  return PARTICIPATION_STAGES.reduce((s, k) => (k === 'applied' ? s : s + (counts[k] ?? 0)), 0)
}

/** 목표 대비 막대용 — 신청자를 뺀 단계 분포 */
export function withoutApplied(counts: Record<ParticipationStage, number>): Record<ParticipationStage, number> {
  return { ...counts, applied: 0 }
}

/** 합친 숫자의 이름 — 단계 범례와 같은 말로, 무엇을 더했는지 보이게 씁니다. */
export const POSTED_LABEL = `${LABEL.upload_confirmed}·${LABEL.settled}`
export const IN_FLIGHT_LABEL = `${LABEL.contracted}~${LABEL.content_review}`

/** 목표 대비 참여율(%) — 목표가 없으면 0 */
export function goalPercent(value: number, max: number): number {
  return max > 0 ? Math.round((value / max) * 100) : 0
}

/* ── 모집 마감 D-day ───────────────────────────────────── */

export function deadlineInfo(date: string | null, status: CampaignStatus, now = new Date()): { label: string; tone: Tone; title: string } {
  if (!date) {
    return status === 'recruiting'
      ? { label: '마감일 미정', tone: 'amber', title: '모집 마감일이 없으면 신청서 자동화가 실패해요.' }
      : { label: '마감일 없음', tone: 'slate', title: '모집 마감일이 없어요.' }
  }
  const d = daysUntil(date, now) ?? 0
  const label = d > 0 ? `D-${d}` : d === 0 ? 'D-Day' : `마감 ${-d}일 지남`
  const title = `모집 마감 ${formatDate(date)}`
  if (status !== 'recruiting') return { label, tone: 'slate', title }
  const tone: Tone = d < 0 ? 'red' : d <= 3 ? 'orange' : d <= 7 ? 'amber' : 'blue'
  return { label, tone, title }
}

export function DeadlineChip({ date, status, prefix = false, className }: { date: string | null; status: CampaignStatus; prefix?: boolean; className?: string }) {
  const info = deadlineInfo(date, status)
  return (
    <Badge tone={info.tone} title={info.title} className={cn('gap-1', className)}>
      <CalendarClock className="size-3" aria-hidden />
      {prefix && date ? `모집 마감 ${info.label}` : info.label}
    </Badge>
  )
}

export function FailedJobsChip({ count, className }: { count: number; className?: string }) {
  if (!count) return null
  return (
    <Badge tone="red" className={cn('gap-1 font-semibold', className)} title="실패한 자동화 작업이 있어요. 사유를 확인하고 다시 실행해 주세요.">
      <AlertTriangle className="size-3" aria-hidden />
      자동화 실패 {count}
    </Badge>
  )
}

/** 공개 모집 표시 — 인플루언서 모집 목록(/campaigns)에 내놓은 캠페인. 목록에 실제로 보이는지는 상태·모집 마감일에 따라 달라요(캠페인 정보 탭). */
export function ListingChip({ open, className }: { open: boolean; className?: string }) {
  if (!open) return null
  return (
    <Badge tone="neutral" className={cn('gap-1', className)} title="인플루언서 모집 목록에 내놓은 캠페인이에요. 상태가 모집 중·진행 중이고 모집 마감 전일 때 목록에 보여요.">
      <Globe className="size-3" aria-hidden />
      공개 모집
    </Badge>
  )
}

/* ── 행위자 칩 ─────────────────────────────────────────── */

const ACTOR_STYLE: Record<Actor, { tone: Tone; icon: typeof UserRound }> = {
  광고주: { tone: 'amber', icon: Building2 },
  운영자: { tone: 'blue', icon: UserRound },
  인플루언서: { tone: 'neutral', icon: UserRound },
  시스템: { tone: 'slate', icon: Cpu },
}

export function ActorChip({ actor }: { actor: Actor }) {
  const s = ACTOR_STYLE[actor] ?? ACTOR_STYLE['시스템']
  return (
    <Badge tone={s.tone} className="gap-1">
      <s.icon className="size-3" aria-hidden />
      {actor}
    </Badge>
  )
}

/* ── 작은 선택 상자 (표 안에서 쓰는 h-8) ─────────────── */

export const CompactSelect = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function CompactSelect({ className, children, ...rest }, ref) {
  return (
    <div className={cn('relative min-w-0', className)}>
      <select
        ref={ref}
        className="h-8 w-full min-w-0 cursor-pointer appearance-none truncate rounded-lg border border-line-strong bg-white pl-2.5 pr-7 text-[13px] text-ink transition-colors hover:border-slate-300 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-500/15 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-ink-3 pointer-coarse:h-10"
        {...rest}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" aria-hidden />
    </div>
  )
})

export function StageOptions() {
  return (
    <>
      {ALL_PARTICIPATION_STAGES.map((s, i) => (
        <option key={s} value={s}>
          {s === 'dropped' ? LABEL.dropped : `${i + 1}. ${LABEL[s]}`}
        </option>
      ))}
    </>
  )
}

/* ── 보기 전환 (보드 | 표) ─────────────────────────────── */

export type ViewMode = 'board' | 'table'

export function ViewToggle({ value, onChange, className }: { value: ViewMode; onChange: (v: ViewMode) => void; className?: string }) {
  const items: Array<{ key: ViewMode; label: string; icon: ReactNode }> = [
    { key: 'board', label: '보드', icon: <Columns3 className="size-4" aria-hidden /> },
    { key: 'table', label: '표', icon: <Rows3 className="size-4" aria-hidden /> },
  ]
  return (
    <div role="group" aria-label="보기 방식" className={cn('inline-flex shrink-0 items-center gap-1 rounded-xl bg-slate-100 p-1', className)}>
      {items.map((it) => {
        const active = it.key === value
        return (
          <button
            key={it.key}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(it.key)}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-colors pointer-coarse:h-10',
              active ? 'bg-white text-ink shadow-sm' : 'text-ink-2 hover:text-ink',
            )}
          >
            {it.icon}
            {it.label}
          </button>
        )
      })}
    </div>
  )
}

/* ── 더보기 메뉴 ───────────────────────────────────────── */

export interface MenuItem {
  key: string
  label: ReactNode
  onSelect: () => void
  danger?: boolean
  disabled?: boolean
  icon?: ReactNode
}

/**
 * 카드 오른쪽 위 '더보기' — 자주 쓰지 않는 동작(되돌리기·중단 등)을 접어 둡니다.
 * triggerText 를 주면 아이콘 대신 글자 버튼(예: '상태 바꾸기')으로 엽니다.
 * ↑/↓ 로 항목 이동, Esc·바깥 누름으로 닫고 버튼으로 포커스를 돌려보냅니다.
 */
export function MoreMenu({
  label,
  items,
  className,
  triggerText,
  disabled,
}: {
  label: string
  items: MenuItem[]
  className?: string
  triggerText?: string
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const close = useCallback((focusTrigger = true) => {
    setOpen(false)
    if (focusTrigger) window.setTimeout(() => triggerRef.current?.focus(), 0)
  }, [])

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    const t = window.setTimeout(() => menuRef.current?.querySelector<HTMLButtonElement>('[role=menuitem]:not(:disabled)')?.focus(), 0)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.clearTimeout(t)
    }
  }, [open])

  // 키 처리는 감싼 칸에서 합니다 — 메뉴가 막 열려 포커스가 아직 버튼에 있어도 Esc·↓ 가 듣습니다.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!open) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
      return
    }
    if (e.key === 'Tab') {
      setOpen(false)
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    const list = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not(:disabled)') ?? [])
    if (!list.length) return
    const at = list.indexOf(document.activeElement as HTMLButtonElement)
    const next =
      e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : e.key === 'ArrowDown' ? (at + 1) % list.length : (at - 1 + list.length) % list.length
    list[next]?.focus()
  }

  return (
    <div ref={rootRef} className={cn('relative', className)} onClick={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
      {triggerText ? (
        <Button
          ref={triggerRef}
          variant="ghost"
          size="xs"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          disabled={disabled}
          onClick={() => setOpen((v) => !v)}
        >
          {triggerText}
          <ChevronDown className="size-3.5" aria-hidden />
        </Button>
      ) : (
        <Button
          ref={triggerRef}
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          title="더보기"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          disabled={disabled}
          onClick={() => setOpen((v) => !v)}
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </Button>
      )}
      {open && (
        <div
          ref={menuRef}
          id={id}
          role="menu"
          aria-label={label}
          className={cn('sf-pop absolute top-full z-30 mt-1 min-w-44 rounded-xl border border-line bg-white p-1 shadow-pop', triggerText ? 'left-0' : 'right-0')}
        >
          {items.map((it) => (
            <button
              key={it.key}
              type="button"
              role="menuitem"
              disabled={it.disabled}
              onClick={() => {
                close(false)
                it.onSelect()
              }}
              className={cn(
                'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-10',
                it.danger ? 'text-rose-700 hover:bg-rose-50 focus-visible:bg-rose-50' : 'text-ink hover:bg-slate-100 focus-visible:bg-slate-100',
                'focus-visible:outline-none',
              )}
            >
              {it.icon && <span className="grid size-4 shrink-0 place-items-center text-current">{it.icon}</span>}
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** 표시용 URL — 프로토콜·www 를 떼고 짧게 */
export function prettyUrl(url: string): string {
  try {
    const u = new URL(url)
    const path = `${u.pathname}${u.search}`.replace(/\/$/, '')
    return `${u.hostname.replace(/^www\./, '')}${path}`
  } catch {
    return url
  }
}

/** 좁은 칸용 날짜: 일주일 안이면 '3일 전', 그보다 오래면 다른 화면과 같은 날짜 형식('2026. 10. 22.') */
export function shortWhen(iso: string, now = new Date()): string {
  return formatRelative(iso, now)
}

/** 기간 표시: 시작일 ~ 종료일 (없으면 '미정') */
export function formatPeriod(start: string | null, end: string | null): string {
  if (!start && !end) return '미정'
  return `${start ? formatDate(start) : '미정'} ~ ${end ? formatDate(end) : '미정'}`
}

/** 기간을 날짜 중간에서 줄바꿈되지 않게 '시작 ~' / '끝' 두 덩이로 보여 줍니다. */
export function PeriodText({ start, end, className }: { start: string | null; end: string | null; className?: string }) {
  if (!start && !end) return <span className={className}>미정</span>
  return (
    <span className={className}>
      <span className="whitespace-nowrap">{start ? formatDate(start) : '미정'} ~</span> <span className="whitespace-nowrap">{end ? formatDate(end) : '미정'}</span>
    </span>
  )
}
