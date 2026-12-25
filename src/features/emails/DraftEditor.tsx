/**
 * 메일 초안 검토·수정 패널
 *  - 받는 사람·보내는 사람·회신·제목·본문을 고쳐 저장(PATCH)합니다. 보내기 확정된 메일을 고치면 확정이 풀립니다.
 *  - 상태별로 할 수 있는 일만 보여 줍니다: 초안 → 보내기 확정 → 보내기(1건) → 결과 기록.
 *  - 보이는 입력은 받는 주소·제목·본문 셋. 이름·보내는 사람·회신 주소는 기본값으로 접어 두고 '바꾸기'로 엽니다.
 *  - 서버 오류(NOT_APPROVED, APPROVAL_STALE, PERMANENT_FAILURE, FROM_NOT_ALLOWED, ALREADY_SENT…)는 서버 문장 그대로 보여 줍니다.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowLeft, Ban, CheckCircle2, ChevronDown, PencilLine, RotateCcw, Save, Send, ShieldAlert, ShieldCheck, Trash2, Undo2 } from 'lucide-react'
import { EMAIL_STATUS_LABEL, EMAIL_TEMPLATE_LABEL, type MailMode } from '../../../shared/domain'
import { emailDraftUpdateSchema } from '../../../shared/schemas'
import type { ActivityEntry, EmailDraft, EmailSendLog } from '../../../shared/types'
import { api, ApiError, errorMessage, fieldErrors } from '@/lib/api'
import { cn } from '@/lib/cn'
import { qk } from '@/lib/queryKeys'
import { formatDateTime, formatFullDateTime, formatNumber, formatRelative } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Field, Input, Textarea } from '@/components/ui/form'
import { Badge, Card, Table, TableWrap, Tabs, Td, Th, Tr } from '@/components/ui/surface'
import { ConfirmDialog } from '@/components/ui/overlay'
import { DemoBadge, EmptyState, ErrorAlert, LoadingBlock, Notice } from '@/components/ui/feedback'
import { riseStyle, Swap, useFlash, Waveform } from '@/components/ui/motion'
import { EmailStatusBadge } from '@/components/status'
import { putDraft, refreshAfterEmailChange, useEmailDetail, type EmailDetailResponse } from './api'
import { AddressText, DeliveryModeBadge, MAIL_MODE_LABEL, RelatedChips, ServerErrorAlert, formatAddress } from './parts'

/* ── 폼 값 ─────────────────────────────────────────────── */

interface FormValues {
  to_name: string
  to_email: string
  from_name: string
  from_email: string
  reply_to: string
  subject: string
  body: string
}
type FieldKey = keyof FormValues
const FIELD_KEYS: FieldKey[] = ['to_name', 'to_email', 'from_name', 'from_email', 'reply_to', 'subject', 'body']
/** 기본값으로 접어 두는 칸(이름·보내는 사람·회신 주소) */
const FOLDED_KEYS: FieldKey[] = ['to_name', 'from_name', 'from_email', 'reply_to']
const BODY_MAX = 20_000
/** 받는·보내는 사람 이름 최대 길이(서버 스키마와 같음) — 입력란에서 막아 넘치는 값을 보내지 않습니다. */
const NAME_MAX = 50

function toForm(d: EmailDraft): FormValues {
  return {
    to_name: d.to_name ?? '',
    to_email: d.to_email,
    from_name: d.from_name ?? '',
    from_email: d.from_email,
    reply_to: d.reply_to ?? '',
    subject: d.subject,
    body: d.body,
  }
}

function changedFields(form: FormValues, base: FormValues): Partial<FormValues> {
  const out: Partial<FormValues> = {}
  for (const k of FIELD_KEYS) if (form[k] !== base[k]) out[k] = form[k]
  return out
}

/** 서버와 같은 스키마로 미리 확인합니다(필드별 한국어 메시지). */
function validatePatch(patch: Partial<FormValues>): Record<string, string> {
  const res = emailDraftUpdateSchema.safeParse(patch)
  if (res.success) return {}
  const errs: Record<string, string> = {}
  for (const issue of res.error.issues) {
    const key = String(issue.path[0] ?? '_')
    if (!errs[key]) errs[key] = issue.message
  }
  return errs
}

/* ── 상태 단계 ─────────────────────────────────────────── */

type Phase = 'draft' | 'approved' | 'sending' | 'sent' | 'failed_retry' | 'failed_reapprove' | 'failed_permanent'

function phaseOf(d: EmailDraft): Phase {
  if (d.status === 'failed') return d.error_permanent ? 'failed_permanent' : d.approved_at ? 'failed_retry' : 'failed_reapprove'
  return d.status
}

type StepState = 'done' | 'current' | 'todo' | 'error' | 'success'
const STEP_LABELS = [`${EMAIL_STATUS_LABEL.draft} 검토`, EMAIL_STATUS_LABEL.approved, '보내기 · 결과']
const STEP_PLAN: Record<Phase, [StepState, StepState, StepState]> = {
  draft: ['current', 'todo', 'todo'],
  approved: ['done', 'done', 'current'],
  sending: ['done', 'done', 'current'],
  sent: ['done', 'done', 'success'],
  failed_retry: ['done', 'done', 'error'],
  failed_reapprove: ['done', 'current', 'error'],
  failed_permanent: ['current', 'todo', 'error'],
}
const STEP_BAR: Record<Exclude<StepState, 'todo'>, string> = {
  done: 'bg-brand-600',
  current: 'bg-brand-300',
  error: 'bg-rose-500',
  success: 'bg-emerald-600',
}

/** 단계 막대 — 지난·지금 단계만 왼쪽에서 채웁니다(sf-fill, scaleX). 상태가 바뀐 막대만 다시 채웁니다. */
function StepTrack({ phase, className }: { phase: Phase; className?: string }) {
  const plan = STEP_PLAN[phase]
  return (
    <ol className={cn('grid grid-cols-3 gap-1.5', className)} aria-label="메일 처리 단계">
      {plan.map((s, i) => (
        <li key={i} className="min-w-0" aria-current={s === 'current' ? 'step' : undefined}>
          <span className="block h-1.5 overflow-hidden rounded-full bg-slate-200" aria-hidden>
            {s !== 'todo' && <span key={s} className={cn('sf-fill block h-full w-full rounded-full', STEP_BAR[s])} style={riseStyle(i)} />}
          </span>
          <span
            className={cn(
              'mt-1.5 block truncate text-xs',
              s === 'current'
                ? 'font-semibold text-brand-700'
                : s === 'error'
                  ? 'font-semibold text-rose-700'
                  : s === 'success'
                    ? 'font-semibold text-emerald-700'
                    : s === 'done'
                      ? 'text-ink-2'
                      : 'text-ink-3',
            )}
          >
            {STEP_LABELS[i]}
          </span>
        </li>
      ))}
    </ol>
  )
}

/* ── 상태 안내(한 줄, 실패만 상자) ─────────────────────── */

function approvalText(d: EmailDraft): string {
  return d.approved_at ? `${d.approved_by ?? '운영자'} · ${formatDateTime(d.approved_at)}` : '아직'
}

/** 서버 처리 기록 문장으로 '고쳐서 확정이 풀렸는지'를 봅니다(예전 문구·새 문구 모두). */
const REVOKED_BY_EDIT = /(승인|확정)이 (해제|풀)/

function StatusLine({ icon, children, className }: { icon: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-start gap-2 text-[13px] leading-relaxed text-ink-2', className)}>
      <span className="mt-0.5 shrink-0">{icon}</span>
      <p className="min-w-0">{children}</p>
    </div>
  )
}

function StatusBanner({ draft, phase, activity, onFixRecipient }: { draft: EmailDraft; phase: Phase; activity?: ActivityEntry[]; onFixRecipient: () => void }) {
  const demoResult = draft.delivery_mode === 'demo' ? <DemoBadge label="데모 결과" className="ml-1.5 align-middle" /> : null
  switch (phase) {
    case 'draft': {
      const last = activity?.[0]
      if (last?.action === 'email.edited' && REVOKED_BY_EDIT.test(last.message)) {
        return (
          <StatusLine icon={<RotateCcw className="size-4 text-amber-700" aria-hidden />}>
            <span className="font-semibold text-amber-800">내용이 바뀌어 보내기 확정이 풀렸어요</span> 다시 검토하고 보내기 확정을 눌러 주세요.
          </StatusLine>
        )
      }
      return (
        <StatusLine icon={<PencilLine className="size-4 text-ink-3" aria-hidden />}>
          내용을 확인하고 보내기 확정을 누르면 보낼 수 있어요. 확정 전에는 보내지 않아요.
        </StatusLine>
      )
    }
    case 'approved':
      return (
        <StatusLine icon={<ShieldCheck className="size-4 text-emerald-700" aria-hidden />}>
          <span className="font-semibold text-ink">
            {EMAIL_STATUS_LABEL.approved} · {approvalText(draft)}
          </span>{' '}
          보내기를 누르면 이 메일 1건만 나가요. 내용을 고치면 확정이 풀려요.
        </StatusLine>
      )
    case 'sending':
      return (
        <div role="status" className="flex items-center gap-3 rounded-xl bg-brand-50 px-4 py-3 text-[13px] text-brand-900">
          <Waveform bars={14} tone="brand" className="shrink-0" />
          <p>
            <span className="font-semibold">{EMAIL_STATUS_LABEL.sending}이에요</span> 결과가 나오면 바로 바뀌어요. 그동안은 고칠 수 없어요.
          </p>
        </div>
      )
    case 'sent':
      return (
        <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] leading-relaxed text-emerald-900">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">
              {EMAIL_STATUS_LABEL.sent} · {formatDateTime(draft.sent_at)}
              {/* 데모는 배지로만 표시합니다(같은 줄에 '데모'를 두 번 쓰지 않게). */}
              {draft.delivery_mode === 'smtp' && ` · ${MAIL_MODE_LABEL.smtp}`}
              {draft.delivery_mode === 'demo' && <DemoBadge label="데모 발송" title="실제로 보내지 않고 서버에 파일로만 남겨요." className="ml-2 align-middle" />}
            </p>
            <p className="mt-0.5">
              {draft.delivery_mode === 'demo' ? '실제로 나가지 않았어요. 서버에 파일로만 남았어요.' : '받는 메일 서버에 1건을 전달했어요.'} (확정: {approvalText(draft)})
            </p>
          </div>
        </div>
      )
    case 'failed_retry':
      return (
        <Notice tone="warn" title={`${EMAIL_STATUS_LABEL.failed} · 일시 오류`}>
          <p>
            사유: {draft.last_error ?? '-'}
            {demoResult}
          </p>
          <p className="mt-1">확정이 그대로라 잠시 뒤 다시 보낼 수 있어요. 내용을 고치면 확정이 풀려요.</p>
        </Notice>
      )
    case 'failed_reapprove':
      return (
        <Notice tone="warn" title={`${EMAIL_STATUS_LABEL.failed} · 다시 확정해야 해요`}>
          <p>
            사유: {draft.last_error ?? '-'}
            {demoResult}
          </p>
          <p className="mt-1">결과를 확인하지 못해 두 번 나가지 않도록 확정을 풀었어요. 아래 보낸 기록을 확인하고 필요하면 다시 확정해 주세요.</p>
        </Notice>
      )
    case 'failed_permanent':
      return (
        <div role="status" className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] leading-relaxed text-rose-900">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{EMAIL_STATUS_LABEL.failed} · 받는 메일 서버가 거부했어요</p>
            <p className="mt-0.5 break-words">
              사유: {draft.last_error ?? '-'}
              {demoResult}
            </p>
            <p className="mt-1.5">
              같은 주소로는 다시 보내거나 다시 확정할 수 없어요. 받는 주소(또는 내용)를 고쳐 저장하면 초안으로 돌아가고, 다시 확정한 뒤 1건 보낼 수 있어요.
            </p>
            <Button variant="danger-outline" size="xs" className="mt-2" icon={<PencilLine className="size-3.5" />} onClick={onFixRecipient}>
              받는 주소 고치기
            </Button>
          </div>
        </div>
      )
  }
}

/* ── 보낸 기록·처리 기록 ───────────────────────────────── */

function SendLogTable({ logs }: { logs: EmailSendLog[] }) {
  if (!logs.length) {
    return <p className="px-5 py-8 text-center text-[13px] text-ink-2">아직 보낸 적이 없어요. 확정한 뒤 보내기를 누르면 결과가 여기에 1건씩 남아요.</p>
  }
  return (
    <TableWrap>
      <Table>
        <thead>
          <tr>
            <Th>시각</Th>
            <Th>방식</Th>
            <Th>결과</Th>
            <Th>사유 / 메시지 ID</Th>
            <Th>처리자</Th>
          </tr>
        </thead>
        <tbody>
          {logs.map((l) => (
            <Tr key={l.id}>
              <Td className="tabular whitespace-nowrap text-[13px]" title={formatFullDateTime(l.attempted_at)}>
                {formatDateTime(l.attempted_at)}
              </Td>
              <Td>
                <DeliveryModeBadge mode={l.mode} />
              </Td>
              <Td>
                {l.result === 'success' ? (
                  <Badge tone="green" dot>
                    성공
                  </Badge>
                ) : (
                  <Badge tone="red" dot>
                    실패
                  </Badge>
                )}
              </Td>
              <Td className="min-w-[240px] text-[13px]">
                {l.result === 'failure' ? (
                  <span className="text-rose-700">{l.error ?? '-'}</span>
                ) : (
                  <code className="whitespace-nowrap font-mono text-xs text-ink-2">{l.message_id ?? '-'}</code>
                )}
              </Td>
              <Td className="whitespace-nowrap text-[13px]">{l.actor}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </TableWrap>
  )
}

function activityDot(action: string): string {
  if (action === 'email.sent') return 'bg-emerald-500'
  if (action === 'email.failed' || action === 'email.send_interrupted') return 'bg-rose-500'
  if (action === 'email.approved') return 'bg-brand-500'
  if (action === 'email.edited' || action === 'email.approval_revoked') return 'bg-amber-500'
  return 'bg-slate-300'
}

function ActivityList({ items }: { items: ActivityEntry[] }) {
  if (!items.length) return <p className="px-5 py-8 text-center text-[13px] text-ink-2">처리 기록이 없어요.</p>
  return (
    <ol className="px-5 py-4">
      {items.map((a, i) => (
        <li key={a.id} className="relative flex gap-3 pb-4 last:pb-0">
          {i < items.length - 1 && <span className="absolute bottom-0 left-[5px] top-4 w-px bg-line" aria-hidden />}
          <span className={cn('relative mt-1.5 size-[11px] shrink-0 rounded-full ring-[3px] ring-white', activityDot(a.action))} aria-hidden />
          <div className="min-w-0">
            <p className="break-words text-[13px] leading-snug text-ink">{a.message}</p>
            <p className="mt-0.5 text-xs text-ink-3" title={formatFullDateTime(a.created_at)}>
              {a.actor} · {formatDateTime(a.created_at)}
            </p>
          </div>
        </li>
      ))}
    </ol>
  )
}

function HistoryCard({ logs, activity }: { logs: EmailSendLog[]; activity?: ActivityEntry[] }) {
  const [tab, setTab] = useState<'logs' | 'activity'>('logs')
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold text-ink">{tab === 'logs' ? '보낸 기록' : '처리 기록'}</h3>
          <p className="mt-0.5 text-xs text-ink-2">
            {tab === 'logs' ? '보낼 때마다 결과(성공·실패)가 1건씩 남아요.' : '누가 언제 쓰고·고치고·확정하고·보냈는지 남아요.'}
          </p>
        </div>
        <Tabs
          size="sm"
          value={tab}
          onChange={setTab}
          aria-label="기록 종류"
          items={[
            { key: 'logs', label: '보낸 기록', count: logs.length },
            {
              key: 'activity',
              label: '처리 기록',
              count: activity?.length ?? 0,
            },
          ]}
        />
      </div>
      {tab === 'logs' ? <SendLogTable logs={logs} /> : <ActivityList items={activity ?? []} />}
    </Card>
  )
}

/* ── 읽기 전용(보냄·보내는 중) ─────────────────────────── */

function PreviewRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 px-4 py-2.5 sm:grid-cols-[88px_minmax(0,1fr)] sm:gap-3">
      <dt className="text-xs font-medium text-ink-2 sm:pt-0.5">{label}</dt>
      <dd className="min-w-0 break-words text-[13.5px] text-ink">{children}</dd>
    </div>
  )
}

function ReadOnlyMail({ draft }: { draft: EmailDraft }) {
  return (
    <div className="overflow-hidden rounded-xl border border-line">
      <dl className="divide-y divide-line">
        <PreviewRow label="보낸 사람">
          <AddressText email={draft.from_email} name={draft.from_name} />
        </PreviewRow>
        <PreviewRow label="받는 사람">
          <AddressText email={draft.to_email} name={draft.to_name} />
        </PreviewRow>
        <PreviewRow label="회신 주소">{draft.reply_to ?? <span className="text-ink-3">없음(보낸 주소로 회신)</span>}</PreviewRow>
        <PreviewRow label="제목">
          <span className="font-semibold">{draft.subject}</span>
        </PreviewRow>
      </dl>
      <div className="whitespace-pre-wrap break-words border-t border-line bg-slate-50 px-4 py-4 text-[14px] leading-relaxed text-ink">{draft.body}</div>
    </div>
  )
}

/* ── 접어 둔 칸: 이름·보내는 사람·회신 주소 ─────────────── */

function FoldedSummary({ form, defaultFrom }: { form: FormValues; defaultFrom: { email: string; name: string } | null }) {
  const fromName = form.from_name || defaultFrom?.name || ''
  const fromEmail = form.from_email || '-'
  // 좁은 화면에서 주소가 가운데(no-|reply)에서 끊기지 않게, 주소·짝(이름표+값)은 한 덩어리로 줄을 넘기고 넘치면 말줄임(전체는 title)으로 둡니다.
  const unit = 'inline-block max-w-full truncate align-bottom'
  return (
    <span className="min-w-0 space-y-0.5 text-[13px] leading-relaxed text-ink-2">
      <span className="block sm:truncate" title={formatAddress(fromEmail, fromName)}>
        <span className="text-ink-3">보내는 사람</span> {fromName ? <span className="text-ink">{fromName}</span> : null}{' '}
        <span className={cn(unit, 'text-ink')}>{fromName ? `<${fromEmail}>` : fromEmail}</span>
      </span>
      <span className="block sm:truncate">
        <span className={unit}>
          <span className="text-ink-3">받는 사람 이름</span> <span className="text-ink">{form.to_name || '없음'}</span>
        </span>
        <span className="text-ink-3"> · </span>
        <span className={unit} title={form.reply_to || undefined}>
          <span className="text-ink-3">회신 주소</span> <span className="text-ink">{form.reply_to || '보내는 주소로'}</span>
        </span>
      </span>
    </span>
  )
}

/* ── 편집 패널 ─────────────────────────────────────────── */

interface EditorBodyProps {
  detail: EmailDetailResponse
  mailMode: MailMode | null
  defaultFrom: { email: string; name: string } | null
  onDeleted: () => void
  onBack?: () => void
  onDirtyChange?: (dirty: boolean) => void
}

type DialogKind = 'approve' | 'send' | 'delete' | null

function EditorBody({ detail, mailMode, defaultFrom, onDeleted, onBack, onDirtyChange }: EditorBodyProps) {
  const { draft, logs, activity } = detail
  const qc = useQueryClient()
  const phase = phaseOf(draft)
  const editable = draft.status !== 'sent' && draft.status !== 'sending'
  // 보낸 기록이 있는 초안은 서버가 기록 보존을 위해 지우지 않습니다(SEND_LOG_EXISTS) — 버튼을 아예 보이지 않게 합니다.
  const canDelete = editable && logs.length === 0
  // 보내기 방식을 아직 모르면(null) '데모라서 안 나간다'고 가정하지 않습니다 — 보내기 버튼을 잠시 막습니다.
  const mode: MailMode | null = phase === 'sent' && draft.delivery_mode ? draft.delivery_mode : mailMode

  const [base, setBase] = useState(() => ({
    values: toForm(draft),
    updatedAt: draft.updated_at,
  }))
  const [form, setForm] = useState<FormValues>(base.values)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [actionError, setActionError] = useState<{
    title: string
    error: unknown
  } | null>(null)
  const [dialog, setDialog] = useState<DialogKind>(null)
  const [foldOpen, setFoldOpen] = useState(false)
  const [saved, flashSaved] = useFlash()
  const toEmailRef = useRef<HTMLInputElement>(null)
  const fromEmailRef = useRef<HTMLInputElement>(null)
  const focusFromAfterOpen = useRef(false)
  const foldId = useId()

  const patch = changedFields(form, base.values)
  // 보냈거나 보내는 중이면 입력란이 사라지므로, 남은 편집 값은 '저장 안 한 변경'으로 치지 않습니다.
  const dirty = editable && Object.keys(patch).length > 0
  const serverChanged = dirty && draft.updated_at !== base.updatedAt
  const approvalAtRisk = draft.status === 'approved' || (draft.status === 'failed' && !!draft.approved_at)

  const fromMismatch = mailMode === 'smtp' && !!defaultFrom && form.from_email.trim().toLowerCase() !== defaultFrom.email.trim().toLowerCase()
  // 접어 둔 칸에 오류가 있거나 보내는 주소가 맞지 않으면 펼쳐서 보여 줍니다.
  const foldNeedsAttention = fromMismatch || FOLDED_KEYS.some((k) => !!errors[k])
  useEffect(() => {
    if (foldNeedsAttention) setFoldOpen(true)
  }, [foldNeedsAttention])
  useEffect(() => {
    if (foldOpen && focusFromAfterOpen.current) {
      focusFromAfterOpen.current = false
      fromEmailRef.current?.focus()
      fromEmailRef.current?.select()
    }
  }, [foldOpen])

  // 서버 쪽 최신 내용으로 맞춤 — 고치는 중이 아니면 바로 반영합니다.
  useEffect(() => {
    if (draft.updated_at === base.updatedAt || dirty) return
    const v = toForm(draft)
    setBase({ values: v, updatedAt: draft.updated_at })
    setForm(v)
  }, [draft, base.updatedAt, dirty])

  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

  // 저장하지 않은 채 창을 닫거나 새로 고치면 브라우저가 확인합니다.
  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  function setField(k: FieldKey, v: string) {
    setForm((f) => ({ ...f, [k]: v }))
    if (errors[k]) setErrors(({ [k]: _drop, ...rest }) => rest)
  }

  function resetForm() {
    const v = toForm(draft)
    setBase({ values: v, updatedAt: draft.updated_at })
    setForm(v)
    setErrors({})
  }

  function fail(title: string, err: unknown) {
    setDialog(null)
    setActionError({ title, error: err })
    toast.error(title, { description: errorMessage(err) })
    // 다른 곳에서 바뀌었거나 이미 처리된 경우가 많으므로 최신 상태로 다시 맞춥니다.
    void qc.invalidateQueries({ queryKey: qk.emails })
    void qc.invalidateQueries({ queryKey: qk.navCounts })
  }

  const save = useMutation({
    mutationFn: (vars: { payload: Partial<FormValues>; hadApproval: boolean }) =>
      api<EmailDraft>(`/api/admin/emails/${draft.id}`, {
        method: 'PATCH',
        body: vars.payload,
      }),
    onSuccess: (next, vars) => {
      const v = toForm(next)
      setBase({ values: v, updatedAt: next.updated_at })
      setForm(v)
      setErrors({})
      putDraft(qc, next)
      refreshAfterEmailChange(qc)
      flashSaved()
      if (vars.hadApproval && next.status === 'draft') {
        toast.success('저장했어요. 내용이 바뀌어 보내기 확정이 풀렸어요', {
          description: '다시 검토하고 보내기 확정을 눌러 주세요.',
        })
      } else {
        toast.success('메일을 저장했어요')
      }
    },
    onError: (err) => {
      const fe = fieldErrors(err)
      setErrors(fe)
      if (err instanceof ApiError && err.status === 422 && Object.keys(fe).length) {
        toast.error(errorMessage(err))
      } else {
        fail('저장하지 못했어요', err)
      }
    },
  })

  const approve = useMutation({
    mutationFn: () =>
      api<EmailDraft>(`/api/admin/emails/${draft.id}/approve`, {
        method: 'POST',
        body: { expected_updated_at: draft.updated_at },
      }),
    onSuccess: (next) => {
      setDialog(null)
      putDraft(qc, next)
      refreshAfterEmailChange(qc)
      toast.success('보내기 확정했어요', {
        description: '이제 보내기를 누르면 1건이 나가요.',
      })
    },
    onError: (err) => fail('확정하지 못했어요', err),
  })

  const send = useMutation({
    mutationFn: () =>
      api<EmailDetailResponse>(`/api/admin/emails/${draft.id}/send`, {
        method: 'POST',
        body: { expected_updated_at: draft.updated_at },
      }),
    onSuccess: (res) => {
      setDialog(null)
      putDraft(qc, res.draft, { logs: res.logs, activity: res.activity })
      refreshAfterEmailChange(qc)
      if (res.draft.status === 'sent') {
        if (res.draft.delivery_mode === 'demo') {
          toast.success('데모로 처리했어요. 실제로 나가지 않았어요', {
            description: '서버에 파일로만 남았어요.',
          })
        } else {
          toast.success('메일 1건을 보냈어요', {
            description: formatAddress(res.draft.to_email, res.draft.to_name),
          })
        }
      } else {
        toast.error('메일이 나가지 않았어요', {
          description: res.draft.last_error ?? undefined,
        })
      }
    },
    onError: (err) => fail('보내지 못했어요', err),
  })

  const revoke = useMutation({
    mutationFn: () =>
      api<EmailDraft>(`/api/admin/emails/${draft.id}/revoke`, {
        method: 'POST',
      }),
    onSuccess: (next) => {
      putDraft(qc, next)
      refreshAfterEmailChange(qc)
      toast.success('보내기 확정을 취소했어요', {
        description: '초안으로 돌아갔어요.',
      })
    },
    onError: (err) => fail('확정을 취소하지 못했어요', err),
  })

  const remove = useMutation({
    mutationFn: () => api<{ ok: true }>(`/api/admin/emails/${draft.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDialog(null)
      onDirtyChange?.(false)
      onDeleted()
      refreshAfterEmailChange(qc, { deletedId: draft.id })
      toast.success('초안을 지웠어요')
    },
    onError: (err) => fail('지우지 못했어요', err),
  })

  const busy = save.isPending || approve.isPending || send.isPending || revoke.isPending || remove.isPending

  // 더블클릭·Enter 연타로 같은 요청이 두 번 나가지 않게 합니다. isPending 은 다음 렌더에야 바뀌므로 ref 로 바로 막습니다.
  // (두 번째 요청이 409 로 거절되면 성공한 뒤에도 '보내지 못했어요' 같은 엇갈린 안내가 떴습니다)
  const inFlight = useRef(false)
  function runOnce(run: () => Promise<unknown>) {
    if (inFlight.current) return
    inFlight.current = true
    run()
      .catch(() => {}) // 오류 안내는 각 mutation 의 onError 가 합니다.
      .finally(() => {
        inFlight.current = false
      })
  }

  function onSave() {
    if (!dirty || busy) return
    setActionError(null)
    const errs = validatePatch(patch)
    if (Object.keys(errs).length) {
      setErrors(errs)
      toast.error('입력값을 확인해 주세요', {
        description: Object.values(errs)[0],
      })
      return
    }
    runOnce(() => save.mutateAsync({ payload: patch, hadApproval: approvalAtRisk }))
  }

  function onRevoke() {
    setActionError(null)
    runOnce(() => revoke.mutateAsync())
  }

  function openDialog(kind: Exclude<DialogKind, null>) {
    setActionError(null)
    setDialog(kind)
  }

  function fixRecipient() {
    toEmailRef.current?.focus()
    toEmailRef.current?.select()
  }

  function fixFrom() {
    if (foldOpen) {
      fromEmailRef.current?.focus()
      fromEmailRef.current?.select()
    } else {
      focusFromAfterOpen.current = true
      setFoldOpen(true)
    }
  }

  const fieldId = (k: string) => `email-${draft.id}-${k}`
  const retry = phase === 'failed_retry'
  const showSave = dirty || save.isPending || saved

  return (
    <div className="space-y-4">
      {onBack && (
        <Button variant="ghost" size="sm" icon={<ArrowLeft className="size-4" />} onClick={onBack} className="-ml-2 xl:hidden">
          목록으로
        </Button>
      )}

      <Card>
        <header className="border-b border-line px-5 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <Swap value={draft.status}>
              <EmailStatusBadge status={draft.status} />
            </Swap>
            {phase === 'failed_permanent' && <Badge tone="red">수신 거부</Badge>}
            <span className="text-xs text-ink-2">{EMAIL_TEMPLATE_LABEL[draft.template]}</span>
            <RelatedChips draft={draft} linked />
            {canDelete && (
              <Button
                variant="ghost"
                size="xs"
                className="ml-auto text-ink-3 hover:text-rose-700"
                icon={<Trash2 className="size-3.5" />}
                onClick={() => openDialog('delete')}
                disabled={busy}
              >
                지우기
              </Button>
            )}
          </div>
          <h2 className="mt-2 break-words text-[17px] font-semibold leading-snug text-ink">{draft.subject}</h2>
          <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
            <div className="flex gap-1">
              <dt className="text-ink-3">초안</dt>
              <dd className="tabular">#{draft.id}</dd>
            </div>
            <div className="flex gap-1">
              <dt className="text-ink-3">확정</dt>
              <dd className={cn(draft.approved_at && 'font-medium text-ink')}>{approvalText(draft)}</dd>
            </div>
            {draft.sent_at && (
              <div className="flex gap-1">
                <dt className="text-ink-3">보냄</dt>
                <dd className="font-medium text-ink">{formatDateTime(draft.sent_at)}</dd>
              </div>
            )}
            <div className="flex gap-1">
              <dt className="text-ink-3">최근 변경</dt>
              <dd title={formatFullDateTime(draft.updated_at)}>{formatRelative(draft.updated_at)}</dd>
            </div>
          </dl>
          <StepTrack phase={phase} className="mt-4" />
        </header>

        <div className="space-y-5 px-5 py-5">
          <StatusBanner draft={draft} phase={phase} activity={activity} onFixRecipient={fixRecipient} />

          {serverChanged && (
            <Notice tone="warn" title="화면을 연 뒤 다른 곳에서 이 메일이 바뀌었어요">
              <p>저장하면 내가 고친 항목으로 덮어써요. 최신 내용을 먼저 보려면 고친 내용을 버리고 다시 불러오세요.</p>
              <Button variant="outline" size="xs" className="mt-2" icon={<RotateCcw className="size-3.5" />} onClick={resetForm}>
                최신 내용 불러오기
              </Button>
            </Notice>
          )}

          {editable ? (
            <div
              // 아래쪽 고정 버튼 줄에 입력란이 가리지 않도록 스크롤 여백을 둡니다.
              className="space-y-4 [&_input]:scroll-mb-40 [&_textarea]:scroll-mb-40"
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                  e.preventDefault()
                  onSave()
                }
              }}
            >
              <Field label="받는 주소" htmlFor={fieldId('to_email')} required error={errors.to_email} hint="1명에게만 보내요. 여러 주소·대량 발송은 지원하지 않아요.">
                <Input
                  ref={toEmailRef}
                  id={fieldId('to_email')}
                  type="email"
                  inputMode="email"
                  value={form.to_email}
                  onChange={(e) => setField('to_email', e.target.value)}
                  invalid={!!errors.to_email}
                  autoComplete="off"
                  spellCheck={false}
                />
              </Field>

              <div className="rounded-xl border border-line">
                <button
                  type="button"
                  aria-expanded={foldOpen}
                  aria-controls={`${foldId}-panel`}
                  onClick={() => setFoldOpen((o) => !o)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600 pointer-coarse:min-h-12"
                >
                  <FoldedSummary form={form} defaultFrom={defaultFrom} />
                  <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold text-brand-700">
                    {foldOpen ? '접기' : '바꾸기'}
                    <ChevronDown className={cn('size-4 transition-transform', foldOpen && 'rotate-180')} aria-hidden />
                  </span>
                </button>
                {foldOpen && (
                  <div id={`${foldId}-panel`} className="sf-pop space-y-3 border-t border-line p-3.5">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="받는 사람 이름" htmlFor={fieldId('to_name')} error={errors.to_name}>
                        <Input
                          id={fieldId('to_name')}
                          value={form.to_name}
                          onChange={(e) => setField('to_name', e.target.value)}
                          invalid={!!errors.to_name}
                          autoComplete="off"
                          maxLength={NAME_MAX}
                        />
                      </Field>
                      <Field label="보내는 사람 이름" htmlFor={fieldId('from_name')} error={errors.from_name}>
                        <Input
                          id={fieldId('from_name')}
                          value={form.from_name}
                          onChange={(e) => setField('from_name', e.target.value)}
                          invalid={!!errors.from_name}
                          placeholder={defaultFrom?.name || undefined}
                          autoComplete="off"
                          maxLength={NAME_MAX}
                        />
                      </Field>
                      <Field
                        label="보내는 주소"
                        htmlFor={fieldId('from_email')}
                        required
                        error={errors.from_email}
                        hint={defaultFrom ? (mailMode === 'smtp' ? `실제 메일은 ${defaultFrom.email}만 쓸 수 있어요.` : `기본값 ${defaultFrom.email}`) : undefined}
                      >
                        <Input
                          ref={fromEmailRef}
                          id={fieldId('from_email')}
                          type="email"
                          inputMode="email"
                          value={form.from_email}
                          onChange={(e) => setField('from_email', e.target.value)}
                          invalid={!!errors.from_email || fromMismatch}
                          autoComplete="off"
                          spellCheck={false}
                        />
                      </Field>
                      <Field label="회신 주소" htmlFor={fieldId('reply_to')} error={errors.reply_to} hint="비워 두면 보내는 주소로 회신돼요.">
                        <Input
                          id={fieldId('reply_to')}
                          type="email"
                          inputMode="email"
                          value={form.reply_to}
                          onChange={(e) => setField('reply_to', e.target.value)}
                          invalid={!!errors.reply_to}
                          placeholder="예: help@example.com"
                          autoComplete="off"
                          spellCheck={false}
                        />
                      </Field>
                    </div>
                    {fromMismatch && defaultFrom && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-amber-50 px-3 py-2.5 text-[13px] text-amber-900" role="alert">
                        <Ban className="size-4 shrink-0" aria-hidden />
                        <span className="min-w-0 flex-1">
                          보내는 주소가 서버에 설정된 주소({defaultFrom.email}
                          )와 달라 이대로는 확정하거나 보낼 수 없어요.
                        </span>
                        <Button variant="outline" size="xs" onClick={() => setField('from_email', defaultFrom.email)}>
                          설정된 주소로 바꾸기
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <Field label="제목" htmlFor={fieldId('subject')} required error={errors.subject}>
                <Input id={fieldId('subject')} value={form.subject} onChange={(e) => setField('subject', e.target.value)} invalid={!!errors.subject} maxLength={200} />
              </Field>

              <Field
                label="본문"
                htmlFor={fieldId('body')}
                required
                error={errors.body}
                aside={
                  <span className={cn('tabular text-xs', form.body.length > BODY_MAX ? 'font-semibold text-rose-600' : 'text-ink-3')}>
                    {formatNumber(form.body.length)} / {formatNumber(BODY_MAX)}자
                  </span>
                }
              >
                <Textarea
                  id={fieldId('body')}
                  value={form.body}
                  onChange={(e) => setField('body', e.target.value)}
                  invalid={!!errors.body}
                  rows={16}
                  className="min-h-[340px] resize-y text-[14px] leading-[1.7]"
                />
              </Field>
            </div>
          ) : (
            <ReadOnlyMail draft={draft} />
          )}
        </div>

        {editable ? (
          // 고정 바: 단색 흰 바탕 + 위 선(반투명·흐림·그림자 없음)
          <div className="sticky bottom-0 z-10 space-y-3 rounded-b-2xl border-t border-line bg-white px-5 py-3">
            {actionError && <ServerErrorAlert title={actionError.title} error={actionError.error} onDismiss={() => setActionError(null)} />}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {showSave ? (
                  <>
                    <Button
                      size="sm"
                      variant={dirty ? 'primary' : 'outline'}
                      icon={<Save className="size-4" />}
                      loading={save.isPending}
                      success={saved && !dirty}
                      disabled={busy && !save.isPending}
                      onClick={onSave}
                      title="저장 (Ctrl+S)"
                    >
                      {saved && !dirty ? '저장했어요' : '저장'}
                    </Button>
                    {dirty && (
                      <>
                        <Button variant="ghost" size="sm" icon={<Undo2 className="size-4" />} onClick={resetForm} disabled={busy}>
                          되돌리기
                        </Button>
                        <span className={cn('text-xs font-medium', approvalAtRisk ? 'text-amber-700' : 'text-ink-2')}>
                          {phase === 'failed_permanent'
                            ? '저장하면 초안으로 돌아가 다시 확정할 수 있어요'
                            : approvalAtRisk
                              ? '저장하면 보내기 확정이 풀려요'
                              : '저장하지 않은 변경 사항이 있어요'}
                        </span>
                      </>
                    )}
                  </>
                ) : (
                  <span className="text-xs text-ink-3">변경 사항 없음</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {phase === 'draft' && (
                  <Button
                    variant={dirty ? 'outline' : 'primary'}
                    icon={<ShieldCheck className="size-4" />}
                    disabled={dirty || busy || fromMismatch}
                    title={dirty ? '고친 내용을 먼저 저장해 주세요.' : undefined}
                    onClick={() => openDialog('approve')}
                  >
                    {EMAIL_STATUS_LABEL.approved}
                  </Button>
                )}
                {(phase === 'approved' || phase === 'failed_retry') && (
                  <>
                    <Button variant="outline" icon={<RotateCcw className="size-4" />} loading={revoke.isPending} disabled={busy && !revoke.isPending} onClick={onRevoke}>
                      확정 취소
                    </Button>
                    <Button
                      variant={dirty ? 'outline' : 'primary'}
                      icon={<Send className="size-4" />}
                      disabled={dirty || busy || fromMismatch || mode === null}
                      title={dirty ? '고친 내용을 저장하거나 되돌린 뒤 보낼 수 있어요.' : mode === null ? '보내기 방식을 확인하는 중이에요.' : undefined}
                      onClick={() => openDialog('send')}
                    >
                      {retry ? '다시 보내기' : '보내기'}
                    </Button>
                  </>
                )}
                {phase === 'failed_reapprove' && (
                  <>
                    <Button variant="outline" icon={<RotateCcw className="size-4" />} loading={revoke.isPending} disabled={busy && !revoke.isPending} onClick={onRevoke}>
                      초안으로 되돌리기
                    </Button>
                    <Button
                      variant={dirty ? 'outline' : 'primary'}
                      icon={<ShieldCheck className="size-4" />}
                      disabled={dirty || busy || fromMismatch}
                      onClick={() => openDialog('approve')}
                    >
                      다시 확정
                    </Button>
                  </>
                )}
                {phase === 'failed_permanent' && !dirty && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700">
                    <Ban className="size-3.5" aria-hidden />
                    다시 보낼 수 없어요. 받는 주소나 내용을 고쳐 저장해 주세요
                  </span>
                )}
              </div>
            </div>
            {fromMismatch && !dirty && phase !== 'failed_permanent' && (
              <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 text-xs font-medium text-amber-700">
                <Ban className="size-3.5 shrink-0" aria-hidden />
                <span>
                  실제 메일은 서버에 설정된 보내는 주소
                  {defaultFrom ? `(${defaultFrom.email})` : ''}로만 확정하고 보낼 수 있어요.
                </span>
                <Button variant="ghost" size="xs" onClick={fixFrom}>
                  보내는 주소 고치기
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-b-2xl border-t border-line bg-slate-50 px-5 py-3 text-xs text-ink-2">
            {phase === 'sending'
              ? '보낸 결과를 기다리는 중이에요.'
              : '보낸 메일은 기록으로 남아 고치거나 지울 수 없어요. 다시 보내려면 새 메일을 써서 검토·확정해 주세요.'}
          </div>
        )}
      </Card>

      <HistoryCard logs={logs} activity={activity} />

      <ConfirmDialog
        open={dialog === 'approve'}
        onClose={() => !approve.isPending && setDialog(null)}
        onConfirm={() => runOnce(() => approve.mutateAsync())}
        loading={approve.isPending}
        title="이 메일을 보낼 내용으로 확정할까요?"
        description="확정한 뒤 내용을 고치면 확정이 풀려요."
        confirmLabel={phase === 'failed_reapprove' ? '다시 확정' : EMAIL_STATUS_LABEL.approved}
      >
        <MailSummary draft={draft} />
        <p className="mt-3 text-[13px] leading-relaxed text-ink-2">
          {mode === 'demo'
            ? '확정해도 바로 나가지 않아요. 이어서 보내기를 누르면 데모로 처리돼요(실제로 나가지 않음).'
            : mode === 'smtp'
              ? '확정해도 바로 나가지 않아요. 이어서 보내기를 누르면 실제 메일 1건이 나가요.'
              : '확정해도 바로 나가지 않아요. 이어서 보내기를 눌러야 1건이 나가요.'}
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'send'}
        onClose={() => !send.isPending && setDialog(null)}
        onConfirm={() => runOnce(() => send.mutateAsync())}
        loading={send.isPending}
        title={retry ? '이 메일을 다시 보낼까요?' : '메일 1건을 보낼까요?'}
        confirmLabel={mode === 'demo' ? (retry ? '데모로 다시 보내기' : '데모로 보내기') : retry ? '다시 보내기' : '보내기'}
      >
        <MailSummary draft={draft} showMode={mode ?? undefined} />
        {mode === 'demo' ? (
          <Notice tone="demo" title="데모: 실제로 나가지 않아요" className="mt-3">
            서버에 파일로만 남고, 보낸 기록에 ‘데모’로 표시돼요.
          </Notice>
        ) : (
          <Notice tone="warn" title="실제 메일 1건이 나가요" className="mt-3">
            보낸 메일은 되돌릴 수 없어요. 받는 사람과 제목을 한 번 더 확인해 주세요.
          </Notice>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'delete'}
        onClose={() => !remove.isPending && setDialog(null)}
        onConfirm={() => runOnce(() => remove.mutateAsync())}
        loading={remove.isPending}
        variant="danger"
        title="이 초안을 지울까요?"
        description="지우면 되돌릴 수 없어요. 처리 기록에는 지운 사실이 남아요."
        confirmLabel="지우기"
      >
        <MailSummary draft={draft} />
      </ConfirmDialog>
    </div>
  )
}

function MailSummary({ draft, showMode }: { draft: EmailDraft; showMode?: MailMode }) {
  return (
    <dl className="divide-y divide-line overflow-hidden rounded-xl border border-line text-[13px]">
      <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-2 px-3 py-2">
        <dt className="text-ink-2">받는 사람</dt>
        <dd className="min-w-0 break-words">
          <AddressText email={draft.to_email} name={draft.to_name} stacked />
        </dd>
      </div>
      <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-2 px-3 py-2">
        <dt className="text-ink-2">제목</dt>
        <dd className="min-w-0 break-words font-medium text-ink">{draft.subject}</dd>
      </div>
      <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-2 px-3 py-2">
        <dt className="text-ink-2">보내는 사람</dt>
        <dd className="min-w-0 break-words">
          <AddressText email={draft.from_email} name={draft.from_name} stacked />
        </dd>
      </div>
      {showMode && (
        <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-2 px-3 py-2">
          <dt className="text-ink-2">방식</dt>
          <dd className="flex flex-wrap items-center gap-1.5">
            {showMode === 'demo' ? (
              <>
                <DemoBadge label="데모" />
                <span className="text-ink-2">실제로 나가지 않음</span>
              </>
            ) : (
              <>
                <Badge tone="green">실제 메일</Badge>
                <span className="text-ink-2">1건</span>
              </>
            )}
          </dd>
        </div>
      )}
    </dl>
  )
}

/* ── 바깥 껍데기: 불러오기·오류 ────────────────────────── */

export interface DraftEditorProps {
  id: number
  mailMode: MailMode | null
  defaultFrom: { email: string; name: string } | null
  onDeleted: () => void
  onBack?: () => void
  onDirtyChange?: (dirty: boolean) => void
}

export function DraftEditor({ id, mailMode, defaultFrom, onDeleted, onBack, onDirtyChange }: DraftEditorProps) {
  const detail = useEmailDetail(id)

  if (detail.isPending) {
    return (
      <Card className="px-5">
        <LoadingBlock label="메일을 불러오는 중…" />
      </Card>
    )
  }

  if (detail.isError) {
    // 4xx 는 다시 시도하지 않으므로(main.tsx) 없는 메일은 바로 안내 화면이 보입니다.
    const notFound = detail.error instanceof ApiError && (detail.error.status === 404 || detail.error.status === 400)
    return (
      <div className="space-y-4">
        {onBack && (
          <Button variant="ghost" size="sm" icon={<ArrowLeft className="size-4" />} onClick={onBack} className="-ml-2 xl:hidden">
            목록으로
          </Button>
        )}
        <Card>
          {notFound ? (
            <EmptyState
              illustration="paperStack"
              title="메일을 찾을 수 없어요"
              description="이미 지워졌거나 주소가 잘못됐어요."
              action={
                onBack ? (
                  <Button variant="outline" size="sm" onClick={onBack}>
                    목록으로 돌아가기
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="p-5">
              <ErrorAlert error={detail.error} title="메일을 불러오지 못했어요" onRetry={() => void detail.refetch()} />
            </div>
          )}
        </Card>
      </div>
    )
  }

  return (
    <EditorBody
      key={detail.data.draft.id}
      detail={detail.data}
      mailMode={mailMode}
      defaultFrom={defaultFrom}
      onDeleted={onDeleted}
      onBack={onBack}
      onDirtyChange={onDirtyChange}
    />
  )
}
