/** 활동 타임라인 — 날짜별로 묶고, 누가(광고주·운영자·시스템) 언제 무엇을 했는지 보여 줍니다. */
import type { ComponentType } from 'react'
import { AlertTriangle, BarChart3, CheckCircle2, ClipboardCheck, DatabaseBackup, KeyRound, Mail, Megaphone, Settings2, UserRound, Users, Workflow } from 'lucide-react'
import type { EntityType } from '../../../shared/domain'
import type { ActivityEntry } from '../../../shared/types'
import { cn } from '@/lib/cn'
import { formatFullDateTime, formatRelative, todayISO } from '@/lib/format'
import { ActorChip } from './parts'

/**
 * 종류는 아이콘 모양으로만 구분하고 원은 무채색 하나로 둡니다(보라·청록을 나란히 쓰지 않음 — docs/SIMFLE_UI.md 2장).
 * 색은 의미가 있는 두 가지만: 실패(빨강)·자동화 성공(초록).
 */
const NEUTRAL = 'bg-slate-50 text-ink-3 ring-line'
const ENTITY: Record<EntityType, { icon: ComponentType<{ className?: string }>; cls: string; label: string }> = {
  request: { icon: ClipboardCheck, cls: NEUTRAL, label: '요청' },
  campaign: { icon: Megaphone, cls: NEUTRAL, label: '캠페인' },
  participation: { icon: UserRound, cls: NEUTRAL, label: '참여' },
  influencer: { icon: Users, cls: NEUTRAL, label: '인플루언서' },
  automation_job: { icon: Workflow, cls: NEUTRAL, label: '자동화' },
  email_draft: { icon: Mail, cls: NEUTRAL, label: '메일' },
  performance_upload: { icon: BarChart3, cls: NEUTRAL, label: '성과' },
  backup: { icon: DatabaseBackup, cls: NEUTRAL, label: '백업' },
  auth: { icon: KeyRound, cls: NEUTRAL, label: '로그인' },
  settings: { icon: Settings2, cls: NEUTRAL, label: '설정' },
}

function visual(entry: ActivityEntry) {
  if (entry.action === 'job.failed' || entry.action === 'campaign.automation_error' || entry.action === 'email.failed') {
    return { icon: AlertTriangle, cls: 'bg-rose-50 text-rose-600 ring-rose-100', label: ENTITY[entry.entity_type]?.label ?? '' }
  }
  if (entry.action === 'job.succeeded') return { icon: CheckCircle2, cls: 'bg-emerald-50 text-emerald-600 ring-emerald-100', label: '자동화' }
  if (entry.action.startsWith('participants.')) return { ...ENTITY.participation, icon: Users }
  return ENTITY[entry.entity_type] ?? ENTITY.campaign
}

const dayFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short' })

function dayLabel(key: string, iso: string, now: Date): string {
  const today = todayISO(now)
  const yesterday = todayISO(new Date(now.getTime() - 86_400_000))
  const base = dayFmt.format(new Date(iso))
  if (key === today) return `오늘 · ${base}`
  if (key === yesterday) return `어제 · ${base}`
  return base
}

export function ActivityTimeline({ items, compact = false, className }: { items: ActivityEntry[]; compact?: boolean; className?: string }) {
  const now = new Date()
  // 시간 역순으로 정렬한 뒤 서울 날짜별로 묶습니다.
  const sorted = [...items].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
  const groups: Array<{ key: string; label: string; items: ActivityEntry[] }> = []
  for (const entry of sorted) {
    const key = todayISO(new Date(entry.created_at))
    const last = groups[groups.length - 1]
    if (last && last.key === key) last.items.push(entry)
    else groups.push({ key, label: dayLabel(key, entry.created_at, now), items: [entry] })
  }
  return (
    <div className={cn('space-y-5', className)}>
      {groups.map((g, gi) => (
        <section key={`${g.key}-${gi}`} aria-label={g.label}>
          <h3 className="mb-2.5 text-xs font-semibold text-ink-2">{g.label}</h3>
          <ol className="space-y-0">
            {g.items.map((entry, i) => {
              const v = visual(entry)
              const Icon = v.icon
              const last = i === g.items.length - 1
              return (
                <li key={entry.id} className={cn('relative flex gap-3', last ? 'pb-0' : compact ? 'pb-3' : 'pb-4')}>
                  {!last && <span className={cn('absolute bottom-0 w-px bg-line', compact ? 'left-[13px] top-7' : 'left-[15px] top-8')} aria-hidden />}
                  <span className={cn('relative grid shrink-0 place-items-center rounded-full ring-1 ring-inset', compact ? 'size-7' : 'size-8', v.cls)} aria-hidden>
                    <Icon className={compact ? 'size-3.5' : 'size-4'} />
                  </span>
                  <div className={cn('min-w-0 flex-1', compact ? 'pt-0.5' : 'pt-1')}>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <ActorChip actor={entry.actor} />
                      {!compact && <span className="text-xs font-medium text-ink-3">{v.label}</span>}
                      <time dateTime={entry.created_at} title={formatFullDateTime(entry.created_at)} className="tabular ml-auto text-xs text-ink-3">
                        {formatRelative(entry.created_at, now)}
                      </time>
                    </div>
                    <p className={cn('mt-1 break-words leading-relaxed text-ink', compact ? 'text-[12.5px]' : 'text-[13.5px]')}>{entry.message}</p>
                  </div>
                </li>
              )
            })}
          </ol>
        </section>
      ))}
    </div>
  )
}
