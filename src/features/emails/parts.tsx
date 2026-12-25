/** 메일 화면 공통 조각 — 주소 표기, 보내기 방식 표시, 관련 요청·캠페인 칩, 서버 오류 상자 */
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { AlertTriangle, X } from 'lucide-react'
import { campaignCode, requestCode, type MailMode } from '../../../shared/domain'
import type { EmailDraft } from '../../../shared/types'
import { ApiError, errorMessage } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Badge } from '@/components/ui/surface'
import { DemoBadge } from '@/components/ui/feedback'

/** "이름 <주소>" — 이름이 없으면 주소만 */
export function formatAddress(email: string, name?: string | null): string {
  return name ? `${name} <${email}>` : email
}

/** 주소 표기. stacked 이면 이름 아래 줄에 주소를 둡니다(좁은 대화상자에서 주소가 중간에 끊기지 않게). */
export function AddressText({ email, name, className, stacked = false }: { email: string; name?: string | null; className?: string; stacked?: boolean }) {
  if (!name) return <span className={className}>{email}</span>
  if (stacked) {
    return (
      <span className={className}>
        <span className="block font-medium text-ink">{name}</span>
        <span className="block text-ink-2">{email}</span>
      </span>
    )
  }
  return (
    <span className={className}>
      <span className="font-medium text-ink">{name}</span> <span className="text-ink-2">&lt;{email}&gt;</span>
    </span>
  )
}

/** 보내기 방식 이름 — 데모는 실제로 나가지 않고, 실제 메일은 메일 서버로 1건 나갑니다. */
export const MAIL_MODE_LABEL: Record<MailMode, string> = {
  demo: '데모',
  smtp: '실제 메일',
}

/** 데모 보내기에서 일부러 실패하는 주소 — 실패 경로를 확인할 때 씁니다(배지 설명에만). */
const DEMO_HINT = '실제로 보내지 않고 서버에 파일로만 남겨요. .invalid 주소는 실패, tempfail@ 주소는 일시 실패로 처리해요.'

/** 화면 안의 보내기 방식 표시 — 데모는 데모 배지, 실제 메일은 초록 배지 */
export function MailModeChip({ mode, className }: { mode: MailMode; className?: string }) {
  if (mode === 'demo') return <DemoBadge label="데모 발송" title={DEMO_HINT} className={className} />
  return (
    <Badge tone="green" className={className} title="보내기 확정한 메일을 메일 서버로 실제로 보내요.">
      실제 메일
    </Badge>
  )
}

/** 보낸 기록의 방식 표시 — 데모로 보낸 것은 반드시 데모로 표시합니다. */
export function DeliveryModeBadge({ mode }: { mode: MailMode }) {
  return mode === 'demo' ? <DemoBadge label="데모" title="데모로 처리했어요. 실제 메일은 나가지 않았어요." /> : <Badge tone="green">실제 메일</Badge>
}

const chipClass = 'tabular inline-flex items-center rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-semibold leading-4 text-ink-2'

/** 관련 요청(REQ)·캠페인(CMP) 코드. linked 이면 해당 화면으로 가는 링크로 그립니다. */
export function RelatedChips({ draft, linked = false }: { draft: Pick<EmailDraft, 'request_id' | 'campaign_id'>; linked?: boolean }) {
  const chips: ReactNode[] = []
  if (draft.request_id) {
    const code = requestCode(draft.request_id)
    chips.push(
      linked ? (
        <Link
          key="req"
          to={`/admin/requests/${draft.request_id}`}
          className={cn(chipClass, 'transition-colors hover:bg-brand-50 hover:text-brand-700')}
          title="관련 광고주 요청 보기"
        >
          {code}
        </Link>
      ) : (
        <span key="req" className={chipClass}>
          {code}
        </span>
      ),
    )
  }
  if (draft.campaign_id) {
    const code = campaignCode(draft.campaign_id)
    chips.push(
      linked ? (
        <Link
          key="cmp"
          to={`/admin/campaigns/${draft.campaign_id}`}
          className={cn(chipClass, 'transition-colors hover:bg-brand-50 hover:text-brand-700')}
          title="관련 캠페인 보기"
        >
          {code}
        </Link>
      ) : (
        <span key="cmp" className={chipClass}>
          {code}
        </span>
      ),
    )
  }
  return chips.length ? <>{chips}</> : null
}

/**
 * 서버 오류를 그대로 보여 줍니다(서버가 보낸 문장 원문).
 * 영문 오류 코드는 화면 글자로 쓰지 않고 data-error-code 에만 남깁니다(문구 원칙 4 · 테스트·문의 대응용).
 */
export function ServerErrorAlert({ title, error, onDismiss, className }: { title: string; error: unknown; onDismiss?: () => void; className?: string }) {
  if (!error) return null
  const code = error instanceof ApiError ? error.code : undefined
  return (
    <div
      role="alert"
      data-error-code={code}
      className={cn('flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800', className)}
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{title}</p>
        <p className="mt-0.5 break-words">{errorMessage(error)}</p>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="-mr-1 grid size-7 shrink-0 place-items-center rounded-lg text-rose-600 transition-colors hover:bg-rose-100 hover:text-rose-800 pointer-coarse:size-10"
          aria-label="오류 닫기"
        >
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  )
}
