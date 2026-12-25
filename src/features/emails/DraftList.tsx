/**
 * 관련 메일 목록 — 요청 상세(서랍)·캠페인 상세 탭에서 씁니다.
 * 항목을 누르면 메일 보내기 화면(/admin/emails/:id)으로 이동해 검토·확정·보내기를 합니다.
 */
import { Link } from 'react-router'
import { ChevronRight } from 'lucide-react'
import { campaignCode, requestCode } from '../../../shared/domain'
import { Badge } from '@/components/ui/surface'
import { DemoBadge, ErrorAlert, LoadingBlock } from '@/components/ui/feedback'
import { EmailStatusBadge } from '@/components/status'
import { formatFullDateTime, formatRelative } from '@/lib/format'
import { useEmailList } from './api'
import { formatAddress } from './parts'

export function DraftList(props: { campaignId?: number; requestId?: number; emptyText?: string }) {
  // 바깥이 grid 여도 내용 높이만 차지하도록 감쌉니다(옆 칸 높이에 맞춰 빈 테두리 상자가 늘어나지 않게).
  return (
    <div className="min-w-0 self-start">
      <DraftListBody {...props} />
    </div>
  )
}

function DraftListBody({ campaignId, requestId, emptyText }: { campaignId?: number; requestId?: number; emptyText?: string }) {
  const list = useEmailList({ campaign_id: campaignId, request_id: requestId })

  if (list.isPending) return <LoadingBlock label="관련 메일을 불러오는 중…" className="py-2" />
  if (list.isError) {
    return <ErrorAlert error={list.error} title="관련 메일을 불러오지 못했어요" onRetry={() => void list.refetch()} />
  }
  const items = list.data.items
  if (!items.length) {
    return <p className="text-[13px] leading-relaxed text-ink-2">{emptyText ?? '관련 메일이 없어요.'}</p>
  }
  const more = list.data.total - items.length
  return (
    <>
      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-white">
        {items.map((d) => (
          <li key={d.id}>
            <Link
              to={`/admin/emails/${d.id}`}
              className="group flex items-start gap-3 px-3.5 py-3 transition-colors hover:bg-slate-50 focus-visible:-outline-offset-2"
              title="메일 보내기 화면에서 열기"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <EmailStatusBadge status={d.status} />
                  {d.status === 'sent' && d.delivery_mode === 'demo' && <DemoBadge label="데모" title="데모로 처리했어요. 실제 메일은 나가지 않았어요." />}
                  {d.status === 'failed' && d.error_permanent && <Badge tone="red">수신 거부</Badge>}
                  <span className="tabular ml-auto text-xs text-ink-3" title={formatFullDateTime(d.updated_at)}>
                    {formatRelative(d.updated_at)}
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 text-[13.5px] font-medium leading-snug text-ink transition-colors group-hover:text-brand-700">{d.subject}</p>
                <p className="mt-0.5 truncate text-xs text-ink-2">{formatAddress(d.to_email, d.to_name)}</p>
                {d.status === 'failed' && d.last_error && <p className="mt-1 line-clamp-1 text-xs text-rose-700">{d.last_error}</p>}
              </div>
              <ChevronRight className="mt-1 size-4 shrink-0 text-ink-3 transition-colors group-hover:text-brand-600" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
      {more > 0 && (
        <p className="mt-2 text-xs text-ink-3">
          최근 {items.length}건만 보여요. 나머지 {more}건은{' '}
          <Link
            to={`/admin/emails?tab=all&q=${encodeURIComponent(requestId ? requestCode(requestId) : campaignId ? campaignCode(campaignId) : '')}`}
            className="font-medium text-brand-700 hover:underline"
          >
            메일 보내기 화면
          </Link>
          에서 볼 수 있어요.
        </p>
      )}
    </>
  )
}
