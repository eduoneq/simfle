/** 요청 검토 화면의 작은 표시 조각 — 인당 예산, 샘플 표시, 제품 링크, 활동 기록 */
import type { ReactNode } from 'react'
import { CheckCircle2, Circle, ExternalLink, Inbox, MailX, Megaphone, XCircle } from 'lucide-react'
import type { ActivityEntry } from '../../../shared/types'
import { cn } from '@/lib/cn'
import { formatDateTime, formatKRW, formatKRWCompact, formatRelative } from '@/lib/format'
import { Badge } from '@/components/ui/surface'
import { DemoBadge } from '@/components/ui/feedback'
import { PER_HEAD_HELP, perHeadBudget, perHeadLevel } from './lib'

/** 인당 예산 + 낮음/주의 표시 */
export function PerHeadBudget({ monthlyBudget, minInfluencers, className }: { monthlyBudget: number; minInfluencers: number; className?: string }) {
  const value = perHeadBudget(monthlyBudget, minInfluencers)
  const level = perHeadLevel(value)
  if (value === null) return <span className="text-ink-3">-</span>
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap', className)} title={`${formatKRW(value)} · ${PER_HEAD_HELP}`}>
      <span className={cn('tabular', level === 'low' ? 'font-semibold text-rose-700' : level === 'caution' ? 'font-medium text-amber-700' : 'text-ink')}>
        {formatKRWCompact(value)}
      </span>
      {level === 'low' && (
        <Badge tone="red" className="px-1.5 text-xs">
          낮음
        </Badge>
      )}
      {level === 'caution' && (
        <Badge tone="amber" className="px-1.5 text-xs">
          주의
        </Badge>
      )}
    </span>
  )
}

/** 샘플(가상 데이터) 광고주 표시 */
export function SampleBadge({ show, className }: { show: boolean; className?: string }) {
  if (!show) return null
  return <DemoBadge label="샘플" title="화면 확인용 가상 데이터예요. 실제 광고주가 아니에요." className={cn('px-1.5 py-0 text-xs leading-4', className)} />
}

export { safeHttpUrl } from '@/lib/url'
import { safeHttpUrl } from '@/lib/url'

/** 제품 페이지 새 창 링크(행 클릭과 겹치지 않게 전파를 막습니다) */
export function ProductLink({ url, children, className, iconOnly = false }: { url: string; children?: ReactNode; className?: string; iconOnly?: boolean }) {
  const href = safeHttpUrl(url)
  if (!href) {
    return (
      <span className={cn('inline-flex min-w-0 items-center gap-1 text-ink-2', className)} title={`링크로 열 수 없는 주소예요: ${url}`}>
        {!iconOnly && <span className="truncate">{children}</span>}
      </span>
    )
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      onClick={(e) => e.stopPropagation()}
      className={cn('inline-flex min-w-0 items-center gap-1 text-ink hover:text-brand-700 hover:underline pointer-coarse:min-h-10', className)}
      title={`제품 페이지 열기: ${url}`}
      aria-label={iconOnly ? '제품 페이지 새 창으로 열기' : undefined}
    >
      {!iconOnly && <span className="truncate">{children}</span>}
      <ExternalLink className="size-3.5 shrink-0 text-ink-3" aria-hidden />
    </a>
  )
}

/** 아이콘 색은 결과의 뜻(수락·반려·주의)에만 — 나머지는 무채색 */
const ACTION_ICON: Record<string, { icon: typeof Circle; tone: string }> = {
  'request.submitted': { icon: Inbox, tone: 'bg-slate-50 text-ink-2 ring-slate-100' },
  'request.approved': { icon: CheckCircle2, tone: 'bg-emerald-50 text-emerald-700 ring-emerald-100' },
  'request.rejected': { icon: XCircle, tone: 'bg-rose-50 text-rose-700 ring-rose-100' },
  'request.no_email': { icon: MailX, tone: 'bg-amber-50 text-amber-700 ring-amber-100' },
  'campaign.created': { icon: Megaphone, tone: 'bg-brand-50 text-brand-700 ring-brand-100' },
}

const ACTOR_TONE = { 광고주: 'blue', 운영자: 'neutral', 인플루언서: 'neutral', 시스템: 'neutral' } as const

/** 활동 기록 세로 타임라인 (최신순) */
export function ActivityTimeline({ items, emptyText = '활동 기록이 없어요.' }: { items: ActivityEntry[]; emptyText?: string }) {
  if (!items.length) return <p className="text-[13px] text-ink-2">{emptyText}</p>
  return (
    <ol className="relative space-y-4">
      {items.map((a, i) => {
        const meta = ACTION_ICON[a.action] ?? { icon: Circle, tone: 'bg-slate-50 text-ink-3 ring-slate-100' }
        const Icon = meta.icon
        return (
          <li key={a.id} className="relative flex gap-3">
            {i < items.length - 1 && <span className="absolute left-[13px] top-7 h-[calc(100%-4px)] w-px bg-line" aria-hidden />}
            <span className={cn('relative grid size-7 shrink-0 place-items-center rounded-full ring-4', meta.tone)}>
              <Icon className="size-3.5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1 pb-0.5">
              <p className="text-[13px] leading-relaxed text-ink">{a.message}</p>
              <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-2">
                <Badge tone={ACTOR_TONE[a.actor] ?? 'neutral'} className="px-1.5 py-0 text-xs">
                  {a.actor}
                </Badge>
                <time dateTime={a.created_at} title={formatDateTime(a.created_at)}>
                  {formatDateTime(a.created_at)} · {formatRelative(a.created_at)}
                </time>
              </p>
            </div>
          </li>
        )
      })}
    </ol>
  )
}

/** 문장(<p>) 안에도 넣을 수 있는 인라인 자리표시자 */
export function InlineSkeleton({ className }: { className?: string }) {
  return <span className={cn('sf-skeleton inline-block rounded-lg align-middle', className)} aria-hidden />
}

/** 섹션 제목 */
export function SectionTitle({ children, aside, className }: { children: ReactNode; aside?: ReactNode; className?: string }) {
  return (
    <div className={cn('mb-3 flex items-center justify-between gap-2', className)}>
      <h3 className="text-[13px] font-semibold text-ink">{children}</h3>
      {aside}
    </div>
  )
}
