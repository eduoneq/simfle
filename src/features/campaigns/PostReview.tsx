/**
 * 게시물 검수 — 인플루언서가 제출한 게시물 URL. 내용은 가져오지 않고 검수 결과(게시 확인·반려)만 남깁니다.
 * 상태 이름은 shared/fulfillment.ts 의 POST_STATUS_LABEL(제출됨 · 자동 확인 통과 · 자동 확인 실패 · 게시 확인 · 반려)을 씁니다.
 * 반려는 사유(2자 이상)를 적어야 보낼 수 있습니다(서버 규칙과 같음).
 */
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ExternalLink } from 'lucide-react'
import { POST_STATUS_LABEL, type PostStatus } from '../../../shared/fulfillment'
import { api } from '@/lib/api'
import { formatDateTime, formatFullDateTime } from '@/lib/format'
import { PostStatusBadge } from '@/components/status'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/form'
import { EmptyState, ErrorAlert, LoadingBlock } from '@/components/ui/feedback'
import { Card, CardBody, CardHeader } from '@/components/ui/surface'
import { refreshCampaignData } from './api'

const REASON_MIN = 2

interface PostItem {
  id: number
  url: string
  platform: string
  status: PostStatus
  review_state: string
  handle: string
  display_name: string
  rejection_reason: string | null
  submitted_at: string | null
}

function httpUrl(value: string): string | null {
  try {
    const url = new URL(value)
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href
  } catch {
    return null
  }
  return null
}

function PostRow({
  item,
  open,
  reason,
  busy,
  pendingDecision,
  locked,
  onReason,
  onApprove,
  onReject,
  onCancel,
}: {
  item: PostItem
  open: boolean
  reason: string
  busy: boolean
  pendingDecision?: 'approved' | 'rejected'
  locked: boolean
  onReason: (value: string) => void
  onApprove: () => void
  onReject: () => void
  onCancel: () => void
}) {
  const reasonRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (open) reasonRef.current?.focus()
  }, [open])
  const href = httpUrl(item.url)
  const closed = item.status === 'approved' || item.status === 'rejected'
  const reasonOk = reason.trim().length >= REASON_MIN
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">
            {item.display_name} <span className="font-normal text-ink-2">{item.handle}</span>
          </p>
          {href ? (
            <a className="mt-1 inline-flex min-h-8 max-w-full items-center gap-1 break-all text-[13px] text-link hover:underline pointer-coarse:min-h-10" href={href} target="_blank" rel="noopener noreferrer">
              <span className="min-w-0 break-all">{item.url}</span>
              <ExternalLink className="size-3.5 shrink-0" aria-hidden />
            </a>
          ) : (
            <p className="mt-1 break-all text-[13px] text-ink-2">{item.url}</p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-2">
            <PostStatusBadge status={item.status} />
            {item.submitted_at && <span title={formatFullDateTime(item.submitted_at)}>제출 {formatDateTime(item.submitted_at)}</span>}
          </div>
          {item.rejection_reason && <p className="mt-1 text-[13px] text-rose-700">반려 사유: {item.rejection_reason}</p>}
        </div>
        {!closed && !open && (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" loading={busy && pendingDecision === 'approved'} disabled={locked} onClick={onApprove} aria-label={`${item.handle} ${POST_STATUS_LABEL.approved}`}>
              {POST_STATUS_LABEL.approved}
            </Button>
            <Button size="sm" variant="danger-outline" aria-expanded={false} disabled={locked} onClick={onReject} aria-label={`${item.handle} ${POST_STATUS_LABEL.rejected}`}>
              {POST_STATUS_LABEL.rejected}
            </Button>
          </div>
        )}
      </div>
      {open && (
        <form
          className="mt-3 max-w-md space-y-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (reasonOk) onReject()
          }}
        >
          <Field label="반려 사유" htmlFor={`post-reason-${item.id}`} required hint={`인플루언서에게 그대로 보여요. ${REASON_MIN}자 이상`}>
            <Input
              ref={reasonRef}
              id={`post-reason-${item.id}`}
              value={reason}
              maxLength={500}
              aria-label={`${item.handle} 반려 사유`}
              onChange={(e) => onReason(e.target.value)}
            />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" size="sm" variant="danger" loading={busy && pendingDecision === 'rejected'} disabled={locked || !reasonOk}>
              반려하기
            </Button>
            <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
              취소
            </Button>
          </div>
        </form>
      )}
    </li>
  )
}

export function PostReview({ campaignId }: { campaignId: number }) {
  const qc = useQueryClient()
  const [rejecting, setRejecting] = useState<number | null>(null)
  const [reasons, setReasons] = useState<Record<number, string>>({})
  const q = useQuery({
    queryKey: ['campaign-posts', campaignId],
    queryFn: () => api<{ items: PostItem[] }>(`/api/admin/campaigns/${campaignId}/posts`),
  })
  const review = useMutation({
    mutationFn: (body: { id: number; decision: 'approved' | 'rejected'; reason?: string }) =>
      api(`/api/admin/posts/${body.id}/review`, { method: 'POST', body: { decision: body.decision, reason: body.reason } }),
    onSuccess: (_res, vars) => {
      setRejecting(null)
      toast.success(vars.decision === 'approved' ? `${POST_STATUS_LABEL.approved}했어요` : '반려했어요')
      void q.refetch()
      // 게시 확인은 참여 단계도 바꾸므로 캠페인 상세·배송 표도 다시 읽습니다.
      void qc.invalidateQueries({ queryKey: ['fulfillment'] })
      refreshCampaignData(qc)
    },
  })
  const items = q.data?.items ?? []
  const pendingId = review.isPending ? review.variables?.id : undefined
  const pendingDecision = review.isPending ? review.variables?.decision : undefined

  return (
    <Card id="campaign-posts" className="scroll-mt-4">
      <CardHeader title="게시물 검수" description="게시물을 열어 보고 게시 확인이나 반려를 남겨요. 자동 확인 결과가 있으면 줄마다 함께 보여요." />
      <CardBody>
        {q.isPending ? (
          <LoadingBlock label="제출된 게시물을 불러오는 중" className="py-0" />
        ) : q.isError ? (
          <ErrorAlert error={q.error} title="제출된 게시물을 불러오지 못했어요" onRetry={() => void q.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState compact illustration="envelopeCheck" title="제출된 게시물이 없어요" description="인플루언서가 게시물 주소를 제출하면 여기에 보여요." />
        ) : (
          <>
            {review.isError && <ErrorAlert className="mb-3" error={review.error} title="검수 결과를 남기지 못했어요" />}
            <ul className="divide-y divide-line">
              {items.map((item) => {
                const open = rejecting === item.id
                const reason = reasons[item.id] ?? ''
                return (
                  <PostRow
                    key={item.id}
                    item={item}
                    open={open}
                    reason={reason}
                    busy={pendingId === item.id}
                    pendingDecision={pendingDecision}
                    locked={review.isPending}
                    onReason={(value) => setReasons((prev) => ({ ...prev, [item.id]: value }))}
                    onApprove={() => review.mutate({ id: item.id, decision: 'approved' })}
                    onCancel={() => setRejecting(null)}
                    onReject={() => {
                      if (!open) {
                        review.reset()
                        setRejecting(item.id)
                        return
                      }
                      const text = reason.trim()
                      if (text.length < REASON_MIN) return
                      review.mutate({ id: item.id, decision: 'rejected', reason: text })
                    }}
                  />
                )
              })}
            </ul>
          </>
        )}
      </CardBody>
    </Card>
  )
}
