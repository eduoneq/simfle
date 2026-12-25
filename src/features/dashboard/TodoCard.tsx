/**
 * 오늘 할 일 — 서버가 급한 순서로 고른 대기 건수와 한 줄 설명. 누르면 처리할 화면으로 갑니다.
 * 메일·자동화는 메뉴에 없으므로 이 목록이 두 화면의 입구입니다.
 */
import type { ComponentType } from 'react'
import { Link } from 'react-router'
import { ArrowRight, ChevronRight, CircleDot, ClipboardCheck, MailQuestionMark, MailX, ScanEye, Send, Workflow } from 'lucide-react'
import type { DashboardTodo, DashboardTodoKey } from '../../../shared/dashboard'
import { formatNumber } from '@/lib/format'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/feedback'
import { Badge, Card } from '@/components/ui/surface'
import { TONE_STYLE } from './api'

const TODO_ICON: Record<DashboardTodoKey, ComponentType<{ className?: string }>> = {
  requests_reviewing: ClipboardCheck,
  jobs_failed: Workflow,
  emails_awaiting_approval: MailQuestionMark,
  emails_ready_to_send: Send,
  emails_failed: MailX,
  participants_content_review: ScanEye,
}

/** 행 오른쪽 동사 — 누르면 할 일 */
const TODO_CTA: Record<DashboardTodoKey, string> = {
  requests_reviewing: '검토하기',
  jobs_failed: '다시 실행하기',
  emails_awaiting_approval: '확인하기',
  emails_ready_to_send: '보내기',
  emails_failed: '사유 보기',
  participants_content_review: '검수하기',
}

/**
 * 할 일 줄이 여는 주소 — 다른 줄(자동화 실패·초안 메일)처럼 걸러진 화면으로 보냅니다.
 * 콘텐츠 검수 단계 참여자: 캠페인이 하나면 그 캠페인의 '콘텐츠 검수' 열로, 여럿이면 검수할 참여자가 있는 캠페인만 거른 목록으로.
 */
function todoHref(item: DashboardTodo): string {
  if (item.key !== 'participants_content_review' || item.href.includes('?')) return item.href
  if (item.href === '/admin/campaigns' || /^\/admin\/campaigns\/\d+$/.test(item.href)) return `${item.href}?stage=content_review`
  return item.href
}

function TodoRow({ item }: { item: DashboardTodo }) {
  const Icon = TODO_ICON[item.key] ?? CircleDot
  const tone = TONE_STYLE[item.tone] ?? TONE_STYLE.blue
  const cta = TODO_CTA[item.key] ?? '열기'
  const unit = item.unit ?? '건'
  return (
    <li>
      <Link
        to={todoHref(item)}
        className="group flex items-center gap-4 px-5 py-4 transition-colors hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand-600"
        aria-label={`${item.title} ${item.count}${unit}${item.detail ? ` — ${item.detail}` : ''} · ${cta}`}
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-ink-2" aria-hidden>
          <Icon className="size-[18px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-semibold text-ink">{item.title}</span>
            <Badge tone={tone.badge} dot className="tabular">
              {formatNumber(item.count)}
              {unit}
            </Badge>
          </span>
          {item.detail && <span className="mt-1 block text-[13px] leading-snug text-ink-2">{item.detail}</span>}
        </span>
        <span className="hidden shrink-0 items-center gap-1 text-[13px] font-medium text-ink-2 transition-colors group-hover:text-brand-700 sm:inline-flex">
          {cta}
          <ArrowRight className="size-3.5" aria-hidden />
        </span>
        <ChevronRight className="size-4 shrink-0 text-ink-3 sm:hidden" aria-hidden />
      </Link>
    </li>
  )
}

export function TodoCard({ todo }: { todo: DashboardTodo[] }) {
  const total = todo.reduce((s, t) => s + t.count, 0)
  return (
    <Card>
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
        <h2 className="text-[15px] font-semibold text-ink">오늘 할 일</h2>
        {total > 0 && (
          <span className="tabular text-[13px] text-ink-2">
            모두 <span className="font-semibold text-ink">{formatNumber(total)}</span>건
          </span>
        )}
      </div>
      {todo.length === 0 ? (
        <EmptyState
          compact
          illustration="stampSheet"
          title="오늘 할 일이 없어요"
          description="새 요청·실패한 작업·초안 메일이 생기면 여기에 보여요."
          action={
            <LinkButton to="/admin/campaigns" variant="outline" size="sm">
              캠페인 보기
            </LinkButton>
          }
        />
      ) : (
        <ul className="divide-y divide-line">
          {todo.map((t) => (
            <TodoRow key={t.key} item={t} />
          ))}
        </ul>
      )}
    </Card>
  )
}
