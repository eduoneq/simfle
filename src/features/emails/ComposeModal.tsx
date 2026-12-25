/**
 * 새 메일 초안 만들기
 *  - 직접 작성: 받는 사람 1명과 제목·본문을 입력합니다. 보내는 사람·회신 주소는 기본값으로 접어 둡니다.
 *  - 캠페인 제안(인플루언서): 캠페인과 참여 인플루언서를 고르면 서버 템플릿으로 초안을 만듭니다.
 * 어느 쪽이든 "초안"만 만듭니다. 검토하고 보내기 확정하기 전에는 보내지 않습니다.
 */
import { useId, useState } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ChevronDown, FilePlus2, Megaphone, PenLine } from 'lucide-react'
import { CAMPAIGN_STATUS_LABEL, EMAIL_STATUS_LABEL, type MailMode } from '../../../shared/domain'
import { emailDraftCreateSchema } from '../../../shared/schemas'
import type { Campaign, EmailDraft, Participation } from '../../../shared/types'
import { api, ApiError, errorMessage, fieldErrors } from '@/lib/api'
import { cn } from '@/lib/cn'
import { qk } from '@/lib/queryKeys'
import { formatCompact } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Field, Input, Select, Textarea } from '@/components/ui/form'
import { Avatar, Badge } from '@/components/ui/surface'
import { Modal } from '@/components/ui/overlay'
import { ErrorAlert, Skeleton } from '@/components/ui/feedback'
import { PlatformLabel, StageBadge } from '@/components/status'
import { refreshAfterEmailChange } from './api'
import { formatAddress, ServerErrorAlert } from './parts'

export type ComposeTemplate = 'custom' | 'influencer_offer'

export interface ComposeInit {
  template?: ComposeTemplate
  campaignId?: number
  influencerId?: number
}

interface CustomValues {
  to_name: string
  to_email: string
  from_name: string
  from_email: string
  reply_to: string
  subject: string
  body: string
}

interface CampaignDetailForCompose {
  campaign: Campaign
  participants: Participation[]
  email_drafts: EmailDraft[]
}

const OPTIONS: Array<{
  key: ComposeTemplate
  label: string
  desc: string
  icon: typeof PenLine
}> = [
  {
    key: 'custom',
    label: '직접 작성',
    desc: '받는 사람 1명과 제목·본문을 직접 써요.',
    icon: PenLine,
  },
  {
    key: 'influencer_offer',
    label: '캠페인 제안(인플루언서)',
    desc: '캠페인과 참여 인플루언서를 고르면 제안 메일 초안을 만들어요.',
    icon: Megaphone,
  },
]

/** 기본값으로 접어 두는 칸 — 오류가 나면 펼쳐서 보여 줍니다. */
const FOLDED_KEYS = ['from_name', 'from_email', 'reply_to'] as const

function firstErrors(issues: Array<{ path: PropertyKey[]; message: string }>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const i of issues) {
    const k = String(i.path[0] ?? '_')
    if (!out[k]) out[k] = i.message
  }
  return out
}

export function ComposeModal({
  onClose,
  onCreated,
  defaultFrom,
  mailMode,
  init,
}: {
  onClose: () => void
  onCreated: (draft: EmailDraft) => void
  defaultFrom: { email: string; name: string } | null
  mailMode: MailMode | null
  init?: ComposeInit
}) {
  const qc = useQueryClient()
  const foldId = useId()
  const [template, setTemplate] = useState<ComposeTemplate>(init?.template ?? 'custom')
  const [custom, setCustom] = useState<CustomValues>({
    to_name: '',
    to_email: '',
    from_name: defaultFrom?.name ?? '',
    from_email: defaultFrom?.email ?? '',
    reply_to: '',
    subject: '',
    body: '',
  })
  const [foldOpen, setFoldOpen] = useState(false)
  const [campaignId, setCampaignId] = useState<number | null>(init?.campaignId ?? null)
  const [influencerId, setInfluencerId] = useState<number | null>(init?.influencerId ?? null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [serverError, setServerError] = useState<unknown>(null)

  const campaigns = useQuery({
    queryKey: [...qk.campaigns, 'list', 'email-compose'],
    queryFn: ({ signal }) => api<{ items: Campaign[] }>('/api/admin/campaigns', { signal }),
    enabled: template === 'influencer_offer',
  })
  const campaignDetail = useQuery({
    queryKey: [...qk.campaign(campaignId ?? 0), 'email-compose'],
    queryFn: ({ signal }) =>
      api<CampaignDetailForCompose>(`/api/admin/campaigns/${campaignId}`, {
        signal,
      }),
    enabled: template === 'influencer_offer' && campaignId !== null,
  })

  function showErrors(errs: Record<string, string>) {
    setErrors(errs)
    if (FOLDED_KEYS.some((k) => errs[k])) setFoldOpen(true)
  }

  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<EmailDraft>('/api/admin/emails', { method: 'POST', body }),
    onSuccess: (draft) => {
      refreshAfterEmailChange(qc)
      toast.success('메일 초안을 만들었어요', {
        description: '내용을 검토하고 보내기 확정을 눌러 주세요. 확정 전에는 나가지 않아요.',
      })
      onCreated(draft)
    },
    onError: (err) => {
      const fe = fieldErrors(err)
      showErrors(fe)
      if (!(err instanceof ApiError && err.status === 422 && Object.keys(fe).length)) setServerError(err)
      toast.error('초안을 만들지 못했어요', { description: errorMessage(err) })
    },
  })

  function setField(k: keyof CustomValues, v: string) {
    setCustom((c) => ({ ...c, [k]: v }))
    if (errors[k]) setErrors(({ [k]: _drop, ...rest }) => rest)
  }

  function submit() {
    setServerError(null)
    if (template === 'custom') {
      const payload = { ...custom }
      const parsed = emailDraftCreateSchema.safeParse(payload)
      if (!parsed.success) {
        showErrors(firstErrors(parsed.error.issues))
        return
      }
      create.mutate(payload)
      return
    }
    const errs: Record<string, string> = {}
    if (!campaignId) errs.campaign_id = '캠페인을 골라 주세요.'
    if (!influencerId) errs.influencer_id = '제안 메일을 받을 인플루언서를 골라 주세요.'
    if (Object.keys(errs).length) {
      setErrors(errs)
      return
    }
    create.mutate({
      template: 'influencer_offer',
      campaign_id: campaignId,
      influencer_id: influencerId,
    })
  }

  const activeCampaigns = (campaigns.data?.items ?? []).filter((c) => c.status !== 'completed' || c.id === campaignId)
  const participants = (campaignDetail.data?.participants ?? []).filter((p) => p.stage !== 'dropped')
  const existingOffer = (influencer: number) => campaignDetail.data?.email_drafts.find((d) => d.template === 'influencer_offer' && d.influencer_id === influencer)

  return (
    <Modal
      open
      onClose={() => !create.isPending && onClose()}
      size="lg"
      title="새 메일 초안"
      description="초안만 만들어요. 받는 사람은 1명이고, 보내기 확정 전에는 나가지 않아요."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={create.isPending}>
            취소
          </Button>
          <Button icon={<FilePlus2 className="size-4" />} loading={create.isPending} onClick={submit}>
            초안 만들기
          </Button>
        </>
      }
    >
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
        noValidate
      >
        <fieldset>
          <legend className="mb-2 text-[13px] font-medium text-ink">메일 종류</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {OPTIONS.map((o) => {
              const checked = template === o.key
              return (
                <label
                  key={o.key}
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors',
                    checked ? 'border-brand-500 bg-brand-50' : 'border-line-strong hover:bg-slate-50',
                  )}
                >
                  <input
                    type="radio"
                    name="compose-template"
                    value={o.key}
                    checked={checked}
                    onChange={() => {
                      setTemplate(o.key)
                      setErrors({})
                      setServerError(null)
                    }}
                    className="mt-1 size-4 shrink-0 accent-brand-600"
                  />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 text-[13.5px] font-semibold text-ink">
                      <o.icon className={cn('size-4', checked ? 'text-brand-600' : 'text-ink-3')} aria-hidden />
                      {o.label}
                    </span>
                    <span className="mt-0.5 block text-xs leading-snug text-ink-2">{o.desc}</span>
                  </span>
                </label>
              )
            })}
          </div>
        </fieldset>

        {template === 'custom' ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <Field label="받는 사람 이름" htmlFor="compose-to-name" error={errors.to_name}>
                <Input
                  id="compose-to-name"
                  value={custom.to_name}
                  onChange={(e) => setField('to_name', e.target.value)}
                  invalid={!!errors.to_name}
                  autoComplete="off"
                  maxLength={50}
                />
              </Field>
              <Field label="받는 주소" htmlFor="compose-to-email" required error={errors.to_email} hint="1명만 입력할 수 있어요.">
                <Input
                  id="compose-to-email"
                  type="email"
                  inputMode="email"
                  value={custom.to_email}
                  onChange={(e) => setField('to_email', e.target.value)}
                  invalid={!!errors.to_email}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="name@example.com"
                />
              </Field>
            </div>
            <Field label="제목" htmlFor="compose-subject" required error={errors.subject}>
              <Input id="compose-subject" value={custom.subject} onChange={(e) => setField('subject', e.target.value)} invalid={!!errors.subject} maxLength={200} />
            </Field>
            <Field label="본문" htmlFor="compose-body" required error={errors.body}>
              <Textarea id="compose-body" rows={8} value={custom.body} onChange={(e) => setField('body', e.target.value)} invalid={!!errors.body} className="resize-y" />
            </Field>

            <div className="rounded-xl border border-line">
              <button
                type="button"
                aria-expanded={foldOpen}
                aria-controls={`${foldId}-panel`}
                onClick={() => setFoldOpen((o) => !o)}
                className="flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600 pointer-coarse:min-h-12"
              >
                <span className="min-w-0 truncate text-[13px] text-ink-2">
                  <span className="text-ink-3">보내는 사람</span> <span className="text-ink">{formatAddress(custom.from_email || '-', custom.from_name)}</span>
                  <span className="text-ink-3"> · 회신 주소</span> <span className="text-ink">{custom.reply_to || '보내는 주소로'}</span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold text-brand-700">
                  {foldOpen ? '접기' : '바꾸기'}
                  <ChevronDown className={cn('size-4 transition-transform', foldOpen && 'rotate-180')} aria-hidden />
                </span>
              </button>
              {foldOpen && (
                <div id={`${foldId}-panel`} className="sf-pop grid gap-3 border-t border-line p-3.5 sm:grid-cols-2">
                  <Field label="보내는 사람 이름" htmlFor="compose-from-name" error={errors.from_name}>
                    <Input
                      id="compose-from-name"
                      value={custom.from_name}
                      onChange={(e) => setField('from_name', e.target.value)}
                      invalid={!!errors.from_name}
                      autoComplete="off"
                      maxLength={50}
                    />
                  </Field>
                  <Field
                    label="보내는 주소"
                    htmlFor="compose-from-email"
                    error={errors.from_email}
                    hint={defaultFrom ? (mailMode === 'smtp' ? `실제 메일은 ${defaultFrom.email}만 쓸 수 있어요.` : `기본값 ${defaultFrom.email}`) : undefined}
                  >
                    <Input
                      id="compose-from-email"
                      type="email"
                      inputMode="email"
                      value={custom.from_email}
                      onChange={(e) => setField('from_email', e.target.value)}
                      invalid={!!errors.from_email}
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </Field>
                  <Field label="회신 주소" htmlFor="compose-reply-to" error={errors.reply_to} hint="비워 두면 보내는 주소로 회신돼요." className="sm:col-span-2">
                    <Input
                      id="compose-reply-to"
                      type="email"
                      inputMode="email"
                      value={custom.reply_to}
                      onChange={(e) => setField('reply_to', e.target.value)}
                      invalid={!!errors.reply_to}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="예: help@example.com"
                    />
                  </Field>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <Field label="캠페인" htmlFor="compose-campaign" required error={errors.campaign_id}>
              {campaigns.isPending ? (
                <Skeleton className="h-10" />
              ) : campaigns.isError ? (
                <ErrorAlert error={campaigns.error} title="캠페인 목록을 불러오지 못했어요" onRetry={() => void campaigns.refetch()} />
              ) : (
                <Select
                  id="compose-campaign"
                  value={campaignId ?? ''}
                  invalid={!!errors.campaign_id}
                  onChange={(e) => {
                    setCampaignId(e.target.value ? Number(e.target.value) : null)
                    setInfluencerId(null)
                    setErrors({})
                    setServerError(null)
                  }}
                >
                  <option value="">캠페인 고르기</option>
                  {activeCampaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} · {c.name} ({CAMPAIGN_STATUS_LABEL[c.status]})
                    </option>
                  ))}
                </Select>
              )}
            </Field>

            {campaignId !== null && (
              <fieldset>
                <legend className="mb-1.5 text-[13px] font-medium text-ink">
                  인플루언서
                  <span className="ml-0.5 text-rose-600" aria-hidden="true">
                    *
                  </span>
                  <span className="sr-only"> (필수)</span>
                </legend>
                {campaignDetail.isPending ? (
                  <div className="space-y-2">
                    <Skeleton className="h-12" />
                    <Skeleton className="h-12" />
                  </div>
                ) : campaignDetail.isError ? (
                  <ErrorAlert error={campaignDetail.error} title="참여 인플루언서를 불러오지 못했어요" onRetry={() => void campaignDetail.refetch()} />
                ) : participants.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-line-strong px-4 py-5 text-center text-[13px] text-ink-2">
                    이 캠페인에 참여 중인 인플루언서가 없어요.{' '}
                    <Link to={`/admin/campaigns/${campaignId}`} className="font-medium text-brand-700 hover:underline">
                      캠페인 상세
                    </Link>
                    에서 인플루언서를 먼저 추가해 주세요.
                  </div>
                ) : (
                  <ul
                    className="scrollbar-thin max-h-72 divide-y divide-line overflow-y-auto rounded-xl border border-line"
                    aria-invalid={!!errors.influencer_id || undefined}
                  >
                    {participants.map((p) => {
                      const checked = influencerId === p.influencer.id
                      const existing = existingOffer(p.influencer.id)
                      return (
                        <li key={p.id}>
                          <label className={cn('flex cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors', checked ? 'bg-brand-50' : 'hover:bg-slate-50')}>
                            <input
                              type="radio"
                              name="compose-influencer"
                              value={p.influencer.id}
                              checked={checked}
                              onChange={() => {
                                setInfluencerId(p.influencer.id)
                                setErrors(({ influencer_id: _drop, ...rest }) => rest)
                                setServerError(null)
                              }}
                              className="size-4 shrink-0 accent-brand-600"
                            />
                            <Avatar name={p.influencer.display_name} seed={p.influencer.handle} size="sm" />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[13.5px] font-medium text-ink">
                                {p.influencer.display_name} <span className="font-normal text-ink-2">{p.influencer.handle}</span>
                              </span>
                              <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ink-2">
                                <PlatformLabel platform={p.influencer.platform} />
                                <span>팔로워 {formatCompact(p.influencer.followers)}</span>
                              </span>
                            </span>
                            <span className="flex shrink-0 flex-col items-end gap-1">
                              <StageBadge stage={p.stage} />
                              {existing && (
                                <Badge tone="amber" title="이 캠페인으로 만든 제안 메일 초안이 이미 있어요.">
                                  제안 초안 있음 · {EMAIL_STATUS_LABEL[existing.status]}
                                </Badge>
                              )}
                            </span>
                          </label>
                        </li>
                      )
                    })}
                  </ul>
                )}
                {errors.influencer_id && (
                  <p className="mt-1.5 text-xs font-medium text-rose-600" role="alert">
                    {errors.influencer_id}
                  </p>
                )}
              </fieldset>
            )}

            <p className="text-xs leading-relaxed text-ink-2">
              캠페인 이름·제품 정보·모집 마감일로 초안을 만들어요. 인플루언서 이메일이 없으면 만들 수 없고, 만든 뒤에 고칠 수 있어요.
            </p>
          </div>
        )}

        {serverError != null && <ServerErrorAlert title="초안을 만들지 못했어요" error={serverError} onDismiss={() => setServerError(null)} />}
      </form>
    </Modal>
  )
}
