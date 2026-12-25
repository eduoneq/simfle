/**
 * 요청 수락·반려 대화상자. (코드 키는 approve/reject 그대로, 화면 이름은 shared/domain 의 REQUEST_STATUS_LABEL)
 *  - 수락: 수락하면 이어지는 일(캠페인 만들기·자동화 실행·안내 메일 초안)을 먼저 설명하고 선택 메모를 받습니다.
 *  - 반려: 사유 필수(2자 이상). 사유는 광고주 진행 현황 화면과 안내 메일 초안에 그대로 보입니다.
 *  - 이미 처리된 요청(409)은 서버 메시지를 그대로 넘겨 화면을 새로 고치게 합니다.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { CAMPAIGN_STATUS_LABEL, REJECTION_REASON_PRESETS, REQUEST_STATUS_LABEL } from '../../../shared/domain'
import { requestApproveSchema, requestRejectSchema } from '../../../shared/schemas'
import type { CampaignRequest } from '../../../shared/types'
import { ApiError, fieldErrors } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatKRWCompact } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { DemoBadge, ErrorAlert, Notice } from '@/components/ui/feedback'
import { Field, Textarea } from '@/components/ui/form'
import { ConfirmDialog, Modal } from '@/components/ui/overlay'
import { useApproveRequest, useRejectRequest, type ApproveResponse, type RejectResponse } from './lib'

const isConflict = (err: unknown): err is ApiError => err instanceof ApiError && err.status === 409

const REASON_MAX = 500

/**
 * 자주 쓰는 사유 버튼 — 눌린(들어 있는) 사유를 다시 누르면 빼고, 아니면 채웁니다.
 * 직접 쓴 글이 없으면 사유를 바꾸고, 있으면 뒤에 덧붙입니다. 덧붙여서 500자를 넘으면 null(안내만 하고 바꾸지 않음).
 */
export function togglePreset(current: string, preset: string, max = REASON_MAX): string | null {
  const trimmed = current.trim()
  if (trimmed.includes(preset)) {
    return trimmed
      .split(preset)
      .map((part) => part.trim())
      .filter(Boolean)
      .join(' ')
  }
  if (!trimmed || (REJECTION_REASON_PRESETS as readonly string[]).includes(trimmed)) return preset
  const next = `${trimmed} ${preset}`
  return next.length > max ? null : next
}

const ACCEPT = REQUEST_STATUS_LABEL.approved
const DECLINE = REQUEST_STATUS_LABEL.rejected

/** 수락하면 이어지는 일 한 줄 — 순서 번호 + 제목 + 설명 */
function Step({ n, title, children, demo }: { n: number; title: string; children: ReactNode; demo?: boolean }) {
  return (
    <li className="flex gap-3">
      <span className="tabular mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-ink-2" aria-hidden>
        {n}
      </span>
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
          {title}
          {demo && <DemoBadge title="실제 외부 연동 없이 동작을 흉내 내는 데모 자동화예요." />}
        </p>
        <p className="mt-0.5 text-[13px] leading-relaxed text-ink-2">{children}</p>
      </div>
    </li>
  )
}

/* ── 수락 ─────────────────────────────────────────────── */

export function ApproveDialog({
  request,
  onClose,
  onApproved,
  onConflict,
}: {
  request: CampaignRequest | null
  onClose: () => void
  onApproved: (request: CampaignRequest, result: ApproveResponse) => void
  onConflict: (request: CampaignRequest, message: string) => void
}) {
  const [note, setNote] = useState('')
  const [noteError, setNoteError] = useState<string>()
  const approve = useApproveRequest()
  const { reset } = approve
  // 확인 버튼을 같은 순간에 두 번 눌러도 한 번만 보냅니다. 두 번째 요청이 409 로 돌아와
  // "이미 처리된 요청" 오류가 내 승인 결과를 덮어쓰는 일을 막습니다. (isPending 은 다음 렌더에야 바뀝니다)
  const inFlight = useRef(false)

  useEffect(() => {
    setNote('')
    setNoteError(undefined)
    inFlight.current = false
    reset()
  }, [request?.id, reset])

  const pending = approve.isPending
  const close = useCallback(() => {
    if (!pending) onClose()
  }, [pending, onClose])

  if (!request) return null
  const req = request
  const email = req.advertiser.email

  function confirm() {
    if (inFlight.current) return
    const parsed = requestApproveSchema.safeParse({ note })
    if (!parsed.success) {
      setNoteError(parsed.error.issues[0]?.message ?? '검토 메모를 확인해 주세요')
      return
    }
    setNoteError(undefined)
    inFlight.current = true
    approve.mutate(
      { id: req.id, note: parsed.data.note },
      {
        onSuccess: (res) => onApproved(req, res),
        onError: (err) => {
          inFlight.current = false
          if (isConflict(err)) onConflict(req, err.message)
          else if (fieldErrors(err).note) setNoteError(fieldErrors(err).note)
        },
      },
    )
  }

  const otherError = approve.error && !isConflict(approve.error) && !fieldErrors(approve.error).note ? approve.error : null

  return (
    <ConfirmDialog
      open
      onClose={close}
      onConfirm={confirm}
      title={`${req.code} 요청을 ${ACCEPT}할까요?`}
      description={`${req.advertiser.company_name} · ${req.product_name}`}
      confirmLabel={`${ACCEPT}하고 캠페인 만들기`}
      variant="primary"
      loading={pending}
    >
      <div className="space-y-4">
        <p className="text-[13px] text-ink-2">{ACCEPT}하면 아래 일이 바로 이어져요.</p>
        <ol className="space-y-3">
          <Step n={1} title="캠페인 만들기">
            ‘{req.product_name} 시딩 캠페인’을 {CAMPAIGN_STATUS_LABEL.recruiting} 상태로 만들어요. (목표 {req.min_influencers}명 · 예산 {formatKRWCompact(req.monthly_budget)})
          </Step>
          <Step n={2} title="자동화 실행" demo>
            폴더·신청서·가이드·시트를 만들어요. 모집 마감일이나 가이드가 없으면 신청서·가이드는 실패로 남고, 자동화 실패 추적에서 보완해 다시 실행해요.
          </Step>
          <Step n={3} title="안내 메일 초안">
            {email ? (
              <>
                {/* 주소 뒤 조사(으로/로)는 끝 글자 읽기에 따라 달라져서, 조사 없이 '받는 주소'로 보여 줍니다. */}
                {ACCEPT} 안내 메일을 <b className="font-semibold text-ink">초안으로만</b> 만들어요(받는 주소 <span className="font-medium text-ink">{email}</span>). 메일 화면에서 보내기를 확정해야 나가요.
              </>
            ) : (
              <>광고주 이메일이 없어 메일 초안은 만들지 않아요. 연락처({req.advertiser.phone})로 직접 안내해 주세요.</>
            )}
          </Step>
          <Step n={4} title="광고주 진행 현황에 반영">
            광고주 화면에 ‘{ACCEPT}’ 상태와 캠페인 참여 현황이 보여요.
          </Step>
        </ol>
        <Field label="검토 메모 (선택)" htmlFor="approve-note" hint="운영팀만 보는 메모예요. 광고주에게는 보이지 않아요." error={noteError}>
          <Textarea
            id="approve-note"
            rows={3}
            maxLength={500}
            value={note}
            invalid={!!noteError}
            onChange={(e) => setNote(e.target.value)}
            placeholder="예: 뷰티 카테고리 우수 채널 위주로 선정"
          />
        </Field>
        <ErrorAlert error={otherError} title={`${ACCEPT}하지 못했어요`} />
      </div>
    </ConfirmDialog>
  )
}

/* ── 반려 ─────────────────────────────────────────────── */

export function RejectDialog({
  request,
  onClose,
  onRejected,
  onConflict,
}: {
  request: CampaignRequest | null
  onClose: () => void
  onRejected: (request: CampaignRequest, result: RejectResponse) => void
  onConflict: (request: CampaignRequest, message: string) => void
}) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string>()
  const reject = useRejectRequest()
  const { reset } = reject
  const inFlight = useRef(false)

  useEffect(() => {
    setReason('')
    setError(undefined)
    inFlight.current = false
    reset()
  }, [request?.id, reset])

  const pending = reject.isPending
  const close = useCallback(() => {
    if (!pending) onClose()
  }, [pending, onClose])

  if (!request) return null
  const req = request

  function pickPreset(preset: string) {
    const next = togglePreset(reason, preset)
    if (next === null) {
      setError(`덧붙이면 ${REASON_MAX}자를 넘어요. 직접 쓴 사유를 줄인 뒤 다시 눌러 주세요.`)
      return
    }
    setError(undefined)
    setReason(next)
  }

  function submit() {
    if (inFlight.current) return
    const parsed = requestRejectSchema.safeParse({ reason })
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? `${DECLINE} 사유를 입력해 주세요`)
      document.getElementById('reject-reason')?.focus()
      return
    }
    setError(undefined)
    inFlight.current = true
    reject.mutate(
      { id: req.id, reason: parsed.data.reason },
      {
        onSuccess: (res) => onRejected(req, res),
        onError: (err) => {
          inFlight.current = false
          if (isConflict(err)) onConflict(req, err.message)
          else if (fieldErrors(err).reason) setError(fieldErrors(err).reason)
        },
      },
    )
  }

  const otherError = reject.error && !isConflict(reject.error) && !fieldErrors(reject.error).reason ? reject.error : null
  const length = reason.trim().length

  return (
    <Modal
      open
      onClose={close}
      title={`${req.code} 요청 ${DECLINE}`}
      description={`${req.advertiser.company_name} · ${req.product_name}`}
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={pending}>
            취소
          </Button>
          <Button variant="danger" onClick={submit} loading={pending}>
            {DECLINE}하기
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field
          label={`${DECLINE} 사유`}
          htmlFor="reject-reason"
          required
          error={error}
          hint="광고주가 조건을 고쳐 다시 요청할 수 있게 구체적으로 적어 주세요."
          aside={<span className={cn('tabular text-xs', length > REASON_MAX ? 'text-rose-600' : 'text-ink-3')}>{length}/{REASON_MAX}</span>}
        >
          <Textarea
            id="reject-reason"
            rows={4}
            maxLength={REASON_MAX}
            value={reason}
            invalid={!!error}
            onChange={(e) => {
              setReason(e.target.value)
              if (error) setError(undefined)
            }}
            placeholder="예: 월 예산에 비해 최소 인플루언서 수가 많아요. 인원을 10명 안팎으로 조정해 주세요."
          />
        </Field>
        <div>
          <p className="mb-2 text-xs font-medium text-ink-2">자주 쓰는 사유 · 누르면 채워지고 다시 누르면 빠져요</p>
          <div className="flex flex-wrap gap-1.5">
            {REJECTION_REASON_PRESETS.map((p) => {
              const active = reason.includes(p)
              return (
                <button
                  key={p}
                  type="button"
                  aria-pressed={active}
                  onClick={() => pickPreset(p)}
                  className={cn(
                    'inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-left text-xs leading-snug transition-colors',
                    active ? 'border-rose-300 bg-rose-50 text-rose-800' : 'border-line-strong bg-white text-ink-2 hover:border-rose-200 hover:bg-rose-50/50 hover:text-ink',
                  )}
                >
                  {active && <Check className="size-3 shrink-0" aria-hidden />}
                  <span>{p}</span>
                </button>
              )
            })}
          </div>
        </div>
        <Notice tone="warn">
          {DECLINE} 사유는 <b>광고주 진행 현황</b>과 <b>검토 결과 안내 메일 초안</b>에 그대로 보여요. 메일은 메일 화면에서 보내기를 확정해야 나가요.
          {!req.advertiser.email && ' 이 광고주는 이메일이 없어 메일 초안을 만들지 않아요.'}
        </Notice>
        <ErrorAlert error={otherError} title={`${DECLINE}하지 못했어요`} />
      </div>
    </Modal>
  )
}
