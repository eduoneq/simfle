/**
 * 광고주 캠페인 요청 폼 (/apply, 공개 · 모바일 우선)
 *  - 서버와 같은 zod 스키마(requestCreateSchema)로 미리 검사하고, 서버의 필드별 오류도 그대로 보여 줍니다.
 *  - 로그인한 광고주는 계정 정보(회사·담당자·연락처·메일)로 보내는 사람 칸을 채우고 한 줄 요약으로 접습니다.
 *  - 카테고리·희망 콘텐츠 수·요청 내용은 '더 알려주기'로 접어 둡니다(오류가 있으면 저절로 펼침).
 *  - 접수되면 진행 현황 페이지(/track/:token)로 이동합니다.
 */
import { useEffect, useMemo, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Building2, ChevronDown, Lock, Package, Send, ShieldCheck, Target } from 'lucide-react'
import { INFLUENCER_CATEGORIES, type RequestStatus } from '../../../shared/domain'
import { requestCreateSchema } from '../../../shared/schemas'
import { api, ApiError, fieldErrors } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatKRW, formatKRWCompact, formatNumber } from '@/lib/format'
import { useMeta } from '@/lib/session'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button } from '@/components/ui/button'
import { Field, Input, Select, Textarea, Checkbox } from '@/components/ui/form'
import { DemoBadge, ErrorAlert, ILLUSTRATIONS, Notice } from '@/components/ui/feedback'
import { riseStyle, useFlash } from '@/components/ui/motion'
import { Card } from '@/components/ui/surface'
import { PUBLIC_SESSION_KEY } from '@/components/layout/PublicLayout'
import { PER_HEAD_CAUTION, PER_HEAD_LOW, perHeadBudget, perHeadLevel } from '@/features/requests/lib'
import { NumberInput, parseDigits } from './NumberInput'
interface SubmitResponse {
  code: string
  status: RequestStatus
  tracking_token: string
  tracking_path: string
}

type TextKey =
  | 'company_name'
  | 'contact_name'
  | 'phone'
  | 'email'
  | 'product_name'
  | 'product_url'
  | 'price'
  | 'category'
  | 'monthly_budget'
  | 'min_influencers'
  | 'desired_content_count'
  | 'message'
type FieldKey = TextKey | 'privacy_agreed'

/** 화면 순서 — 첫 오류 칸으로 이동할 때 씁니다. */
const FIELD_ORDER: FieldKey[] = [
  'company_name',
  'contact_name',
  'phone',
  'email',
  'product_name',
  'product_url',
  'price',
  'category',
  'monthly_budget',
  'min_influencers',
  'desired_content_count',
  'message',
  'privacy_agreed',
]

const EMPTY: Record<TextKey, string> = {
  company_name: '',
  contact_name: '',
  phone: '',
  email: '',
  product_name: '',
  product_url: '',
  price: '',
  category: '',
  monthly_budget: '',
  min_influencers: '',
  desired_content_count: '',
  message: '',
}

const fid = (k: FieldKey) => `apply-${k}`

function validateAll(values: Record<TextKey, string>, privacy: boolean): Record<string, string> {
  const result = requestCreateSchema.safeParse({ ...values, privacy_agreed: privacy })
  if (result.success) return {}
  const errors: Record<string, string> = {}
  for (const issue of result.error.issues) {
    const key = String(issue.path[0] ?? '_')
    if (!errors[key]) errors[key] = issue.message
  }
  return errors
}

/** 이 폼을 한 번 보낼 때의 제출 키 — 두 번 눌러도·응답을 못 받고 다시 보내도 서버가 요청을 하나만 만듭니다. */
function newSubmissionId(): string {
  const c = globalThis.crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  const bytes = new Uint8Array(16)
  c.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function focusField(key: string) {
  const el = document.getElementById(fid(key as FieldKey))
  if (!el) return
  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  el.focus({ preventScroll: true })
}

/** 보내는 사람 칸 — 로그인한 광고주면 계정 정보로 채우고 접습니다. */
const SENDER_KEYS: FieldKey[] = ['company_name', 'contact_name', 'phone', 'email']
/** '더 알려주기'로 접어 두는 선택 칸 */
const MORE_KEYS: FieldKey[] = ['category', 'desired_content_count', 'message']

/** 로그인한 광고주의 계정 정보(세션 조회 → 계정). 로그인하지 않았으면 null */
function useClientProfile() {
  const session = useQuery({
    queryKey: [...PUBLIC_SESSION_KEY, 'client'],
    queryFn: () => api<{ authenticated: boolean }>('/api/client/session'),
    staleTime: 30_000,
  })
  const me = useQuery({
    queryKey: ['client-me'],
    queryFn: () => api<Record<string, string | null>>('/api/client/me'),
    enabled: !!session.data?.authenticated,
    staleTime: 60_000,
  })
  return session.data?.authenticated ? (me.data ?? null) : null
}

export default function ApplyPage() {
  usePageTitle('캠페인 요청')
  const navigate = useNavigate()
  const [values, setValues] = useState<Record<TextKey, string>>(EMPTY)
  const [privacy, setPrivacy] = useState(false)
  const [touched, setTouched] = useState<Partial<Record<FieldKey, boolean>>>({})
  const [submitted, setSubmitted] = useState(false)
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})
  const [moreOpen, setMoreOpen] = useState(false)
  const [senderEditing, setSenderEditing] = useState(false)
  const [prefilled, setPrefilled] = useState(false)
  const [done, flash] = useFlash(1200)
  const submissionId = useRef<string>('')
  if (!submissionId.current) submissionId.current = newSubmissionId()
  // 같은 순간에 두 번 눌러도(더블 클릭·Enter 연타) 한 번만 보내도록 막습니다. (isPending 은 다음 렌더에야 바뀝니다)
  const inFlight = useRef(false)
  const submitButton = useRef<HTMLButtonElement>(null)
  const { data: meta } = useMeta()
  const profile = useClientProfile()

  // 로그인한 광고주: 비어 있는 보내는 사람 칸만 계정 정보로 채웁니다(이미 친 글자는 덮지 않음).
  useEffect(() => {
    if (!profile || prefilled) return
    setValues((prev) => ({
      ...prev,
      company_name: prev.company_name || profile.company_name || '',
      contact_name: prev.contact_name || profile.contact_name || '',
      phone: prev.phone || profile.phone || '',
      email: prev.email || profile.email || '',
    }))
    setPrefilled(true)
  }, [profile, prefilled])

  const clientErrors = useMemo(() => validateAll(values, privacy), [values, privacy])
  const errorFor = (k: FieldKey): string | undefined => serverErrors[k] ?? (submitted || touched[k] ? clientErrors[k] : undefined)
  const shownErrorCount = FIELD_ORDER.filter((k) => errorFor(k)).length

  // 계정 정보로 채운 값이 모두 맞으면 한 줄 요약으로 접습니다. 고치기를 누르거나 오류가 있으면 펼칩니다.
  const senderReady = prefilled && !!values.company_name && !!values.contact_name && !!values.phone && !SENDER_KEYS.some((k) => clientErrors[k])
  const senderOpen = !senderReady || senderEditing || SENDER_KEYS.some((k) => errorFor(k))
  const moreShown = moreOpen || MORE_KEYS.some((k) => errorFor(k))

  /** 접혀 있는 칸이면 먼저 펼친 뒤 그 칸으로 이동합니다. */
  function revealAndFocus(key: string) {
    if (MORE_KEYS.includes(key as FieldKey)) setMoreOpen(true)
    if (SENDER_KEYS.includes(key as FieldKey)) setSenderEditing(true)
    window.setTimeout(() => focusField(key), 0)
  }

  const submit = useMutation({
    mutationFn: (body: unknown) => api<SubmitResponse>('/api/public/requests', { method: 'POST', body }),
    onSettled: (_data, error) => {
      // 성공하면 진행 현황으로 넘어가므로 잠금을 풀지 않습니다(이동 중 다시 보내지 않게).
      if (error) inFlight.current = false
    },
    onSuccess: (res) => {
      // 버튼에 체크가 그려지는 것을 잠깐 보여 준 뒤 진행 현황으로 넘어갑니다.
      flash()
      window.setTimeout(() => navigate(`/track/${res.tracking_token}`, { state: { justSubmitted: true, code: res.code } }), 480)
    },
    onError: (err) => {
      const fields = fieldErrors(err)
      if (Object.keys(fields).length) {
        setServerErrors(fields)
        const first = FIELD_ORDER.find((k) => fields[k])
        if (first) revealAndFocus(first)
      }
    },
  })

  function set(k: TextKey, v: string) {
    setValues((prev) => ({ ...prev, [k]: v }))
    if (serverErrors[k]) setServerErrors(({ [k]: _drop, ...rest }) => rest)
    if (submit.error) submit.reset()
  }
  const blur = (k: FieldKey) => () => {
    // 비어 있는 칸은 제출 전까지 다그치지 않고, 무언가 입력한 칸만 바로 확인합니다.
    if (k === 'privacy_agreed' || (values as Record<string, string>)[k]?.trim()) setTouched((t) => ({ ...t, [k]: true }))
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (inFlight.current) return
    setSubmitted(true)
    setServerErrors({})
    const result = requestCreateSchema.safeParse({ ...values, privacy_agreed: privacy })
    if (!result.success) {
      const first = FIELD_ORDER.find((k) => clientErrors[k])
      if (first) {
        if (MORE_KEYS.includes(first) || (SENDER_KEYS.includes(first) && !senderOpen)) revealAndFocus(first)
        else focusField(first)
      }
      return
    }
    inFlight.current = true
    submit.mutate({ ...result.data, submission_id: submissionId.current })
  }

  /* 실시간 안내 */
  const price = parseDigits(values.price)
  const budget = parseDigits(values.monthly_budget)
  const minInf = parseDigits(values.min_influencers)
  const desired = parseDigits(values.desired_content_count)
  const perHead = perHeadBudget(budget, minInf)
  const level = perHeadLevel(perHead)
  const moreFilled = MORE_KEYS.filter((k) => (values as Record<string, string>)[k]?.trim()).length

  const textInput = (k: TextKey, props: Partial<ComponentProps<typeof Input>> = {}) => (
    <Input id={fid(k)} name={k} value={values[k]} onChange={(e) => set(k, e.target.value)} onBlur={blur(k)} invalid={!!errorFor(k)} {...props} />
  )
  const numberInput = (k: TextKey, suffix: string, maxDigits: number, placeholder: string) => (
    <NumberInput
      id={fid(k)}
      name={k}
      value={values[k]}
      onValueChange={(v) => set(k, v)}
      onBlur={blur(k)}
      invalid={!!errorFor(k)}
      suffix={suffix}
      maxDigits={maxDigits}
      placeholder={placeholder}
    />
  )

  const serverFieldError = submit.error instanceof ApiError && submit.error.status === 422 && Object.keys(fieldErrors(submit.error)).length > 0

  // 보내기에 실패하면(필드 오류가 아닌 경우) 키보드 위치를 잃지 않게 보내기 버튼으로 포커스를 돌려줍니다.
  // (보내는 동안 버튼이 비활성화되어 포커스가 문서 맨 앞으로 빠집니다)
  const submitError = submit.error
  useEffect(() => {
    if (submitError && !serverFieldError) submitButton.current?.focus()
  }, [submitError, serverFieldError])

  return (
    <div className="pb-16">
      <section className="border-b border-line bg-white">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-6 px-4 py-6 sm:px-6 sm:py-8">
          <div className="sf-rise min-w-0">
            <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-ink sm:text-[32px]">캠페인 요청</h1>
            <p className="mt-2 max-w-[52ch] text-[14px] leading-relaxed text-ink-2 sm:text-[15px]">제품과 예산을 보내 주시면 운영팀이 검토해요. 결과는 바로 만들어지는 진행 현황 링크에서 볼 수 있어요.</p>
          </div>
          <img src={ILLUSTRATIONS.stampSheet} alt="" width={96} height={96} className="hidden size-24 shrink-0 object-contain sm:block" decoding="async" />
        </div>
      </section>

      <div className="mx-auto grid w-full max-w-5xl gap-6 px-4 pt-6 sm:px-6 sm:pt-8 lg:grid-cols-[minmax(0,1fr)_300px]">
        <form noValidate onSubmit={onSubmit} aria-label="캠페인 요청" className="sf-rise" style={riseStyle(1)}>
          <Card className="divide-y divide-line">
            <FormSection n={1} icon={<Building2 className="size-4" />} title="보내는 사람">
              {senderOpen ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="회사·브랜드명" htmlFor={fid('company_name')} required error={errorFor('company_name')}>
                    {textInput('company_name', { autoComplete: 'organization', placeholder: '예: 루미에르랩', maxLength: 100 })}
                  </Field>
                  <Field label="담당자 이름" htmlFor={fid('contact_name')} required error={errorFor('contact_name')}>
                    {textInput('contact_name', { autoComplete: 'name', placeholder: '예: 홍길동', maxLength: 50 })}
                  </Field>
                  <Field label="연락처" htmlFor={fid('phone')} required error={errorFor('phone')} hint="검토 중 확인할 내용이 있으면 연락드려요.">
                    {textInput('phone', { type: 'tel', inputMode: 'tel', autoComplete: 'tel', placeholder: '010-1234-5678', maxLength: 20 })}
                  </Field>
                  <Field
                    label="이메일"
                    htmlFor={fid('email')}
                    error={errorFor('email')}
                    hint={
                      <>
                        검토 결과 같은 진행 안내를 받을 주소예요. 비워 두면 연락처로 안내해요.
                        {meta?.mail_mode === 'demo' && (
                          <span className="mt-1 flex flex-wrap items-center gap-1.5">
                            <DemoBadge label="메일 데모" title="메일 발송이 데모 모드예요. 운영팀이 보내도 실제 메일은 가지 않고 기록만 남아요." />
                            지금은 안내 메일이 실제로 가지 않아요. 결과는 진행 현황 링크에서 확인해 주세요.
                          </span>
                        )}
                      </>
                    }
                  >
                    {textInput('email', { type: 'email', inputMode: 'email', autoComplete: 'email', placeholder: 'name@company.com', maxLength: 200 })}
                  </Field>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface px-4 py-3">
                  <div className="min-w-0 text-[14px]">
                    <p className="font-medium text-ink">
                      {values.company_name} · {values.contact_name}
                    </p>
                    <p className="tabular truncate text-[13px] text-ink-2">
                      {values.phone}
                      {values.email ? ` · ${values.email}` : ''}
                    </p>
                    <p className="mt-1 text-xs text-ink-3">광고주 계정 정보로 채웠어요</p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => revealAndFocus('company_name')}>
                    고치기
                  </Button>
                </div>
              )}
            </FormSection>

            <FormSection n={2} icon={<Package className="size-4" />} title="제품">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="제품명" htmlFor={fid('product_name')} required error={errorFor('product_name')} className="sm:col-span-2">
                  {textInput('product_name', { placeholder: '예: 시카 수분크림 50ml', maxLength: 100 })}
                </Field>
                <Field label="제품 페이지 주소" htmlFor={fid('product_url')} required error={errorFor('product_url')} hint="상세 페이지나 스토어 주소를 https:// 부터 붙여 넣어 주세요." className="sm:col-span-2">
                  {textInput('product_url', { type: 'url', inputMode: 'url', autoComplete: 'url', placeholder: 'https://', maxLength: 2000 })}
                </Field>
                <Field label="가격(원)" htmlFor={fid('price')} required error={errorFor('price')} hint={price !== null ? `${formatKRW(price)} · ${formatKRWCompact(price)}` : '판매가를 숫자로 넣어 주세요.'}>
                  {numberInput('price', '원', 10, '예: 32,000')}
                </Field>
              </div>
            </FormSection>

            <FormSection n={3} icon={<Target className="size-4" />} title="예산과 인원">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="월 예산(원)"
                  htmlFor={fid('monthly_budget')}
                  required
                  error={errorFor('monthly_budget')}
                  hint={budget !== null ? <span className="font-medium text-ink">{formatKRWCompact(budget)}</span> : '한 달 동안 쓸 캠페인 예산이에요.'}
                >
                  {numberInput('monthly_budget', '원', 12, '예: 3,000,000')}
                </Field>
                <Field
                  label="최소 인플루언서 수"
                  htmlFor={fid('min_influencers')}
                  required
                  error={errorFor('min_influencers')}
                  hint={
                    perHead !== null ? (
                      // 인당 예산 안내는 보내기를 막는 오류가 아니라 주의라서 오류색(빨강) 대신 주의색(주황)
                      <span className={cn('font-medium', level === 'low' || level === 'caution' ? 'text-status-warning' : 'text-ink')}>
                        인당 약 {formatKRWCompact(perHead)}
                        {level === 'low' && ` · ${formatKRWCompact(PER_HEAD_LOW)} 미만이면 섭외가 어려울 수 있어요`}
                        {level === 'caution' && ` · ${formatKRWCompact(PER_HEAD_CAUTION)} 미만은 섭외 폭이 좁아요`}
                      </span>
                    ) : (
                      '함께할 인플루언서의 최소 인원이에요.'
                    )
                  }
                >
                  {numberInput('min_influencers', '명', 5, '예: 12')}
                </Field>
              </div>

              <div className="mt-5">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={moreShown}
                  aria-controls="apply-more"
                  onClick={() => setMoreOpen((v) => !v)}
                  className="-ml-2"
                  icon={<ChevronDown className={cn('size-4 transition-transform', moreShown && 'rotate-180')} />}
                >
                  더 알려주기 <span className="font-normal text-ink-3">{moreFilled > 0 ? `· ${moreFilled}칸 씀` : '· 선택'}</span>
                </Button>
                {moreShown && (
                  <div id="apply-more" className="sf-rise mt-3 grid gap-4 sm:grid-cols-2">
                    <Field label="카테고리" htmlFor={fid('category')} error={errorFor('category')} hint="맞는 항목이 없으면 비워 두세요.">
                      <Select id={fid('category')} name="category" value={values.category} onChange={(e) => set('category', e.target.value)} invalid={!!errorFor('category')}>
                        <option value="">선택 안 함</option>
                        {INFLUENCER_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field
                      label="희망 콘텐츠 수"
                      htmlFor={fid('desired_content_count')}
                      error={errorFor('desired_content_count')}
                      hint={desired !== null && minInf ? `인플루언서 1명당 약 ${formatNumber(Math.round((desired / minInf) * 10) / 10)}건` : '원하는 게시물 수가 있으면 적어 주세요.'}
                    >
                      {numberInput('desired_content_count', '건', 5, '예: 12')}
                    </Field>
                    <Field label="요청 내용" htmlFor={fid('message')} error={errorFor('message')} className="sm:col-span-2" aside={<span className="tabular text-xs text-ink-3">{values.message.length}/2000</span>}>
                      <Textarea
                        id={fid('message')}
                        name="message"
                        rows={4}
                        maxLength={2000}
                        value={values.message}
                        onChange={(e) => set('message', e.target.value)}
                        onBlur={blur('message')}
                        invalid={!!errorFor('message')}
                        placeholder="타깃 고객, 원하는 콘텐츠 형식(릴스·리뷰 등), 일정처럼 참고할 내용을 적어 주세요."
                      />
                    </Field>
                  </div>
                )}
              </div>
            </FormSection>

            <FormSection n={4} icon={<ShieldCheck className="size-4" />} title="개인정보 수집·이용 동의" required>
              <div className="rounded-xl bg-slate-50 px-4 py-3 text-[13px] leading-relaxed text-ink-2 ring-1 ring-inset ring-line">
                <p>simfle은 캠페인 요청 검토와 진행 안내를 위해 아래 개인정보를 수집·이용해요.</p>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                  <dt className="font-medium text-ink">수집 항목</dt>
                  <dd>회사·브랜드명, 담당자 이름, 연락처, 이메일(선택)</dd>
                  <dt className="font-medium text-ink">이용 목적</dt>
                  <dd>캠페인 요청 검토, 검토 결과·진행 현황 안내</dd>
                  <dt className="font-medium text-ink">보유 기간</dt>
                  <dd>요청 처리 완료 후 1년 (관계 법령에 따라 보존해야 하면 그 기간)</dd>
                </dl>
                <p className="mt-2">동의하지 않을 수 있어요. 동의하지 않으면 요청을 접수할 수 없어요.</p>
              </div>
              <div className="mt-3">
                <Checkbox
                  id={fid('privacy_agreed')}
                  checked={privacy}
                  onChange={(e) => {
                    setPrivacy(e.target.checked)
                    setTouched((t) => ({ ...t, privacy_agreed: true }))
                    if (serverErrors.privacy_agreed) setServerErrors(({ privacy_agreed: _drop, ...rest }) => rest)
                  }}
                  aria-invalid={!!errorFor('privacy_agreed') || undefined}
                  aria-describedby={errorFor('privacy_agreed') ? `${fid('privacy_agreed')}-error` : undefined}
                  label={
                    <span className="font-medium">
                      위 내용을 확인했고 개인정보 수집·이용에 동의해요 <span className="text-rose-600">(필수)</span>
                    </span>
                  }
                />
                {errorFor('privacy_agreed') && (
                  <p id={`${fid('privacy_agreed')}-error`} className="mt-1.5 pl-6.5 text-xs font-medium text-rose-600">
                    {errorFor('privacy_agreed')}
                  </p>
                )}
              </div>
            </FormSection>

            <div className="space-y-3 px-5 py-5 sm:px-6">
              {submitted && shownErrorCount > 0 && !submit.error && (
                <Notice tone="warn" title={`확인이 필요한 칸이 ${shownErrorCount}곳 있어요`}>
                  빨간색으로 표시한 칸을 고친 뒤 다시 보내 주세요.
                </Notice>
              )}
              <ErrorAlert error={submit.error} title={serverFieldError ? '입력한 값을 확인해 주세요' : '요청을 보내지 못했어요'} />
              <Button ref={submitButton} type="submit" size="lg" className="w-full sm:w-auto sm:min-w-56" loading={submit.isPending} success={done} icon={<Send className="size-4" />}>
                {submit.isPending ? '보내는 중' : '캠페인 요청 보내기'}
              </Button>
              <p className="flex items-start gap-1.5 text-xs leading-relaxed text-ink-2">
                <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                요청을 보내면 &lsquo;검토 중&rsquo;으로 접수되고, 진행 현황을 볼 수 있는 링크가 바로 만들어져요. 결제는 받지 않아요.
              </p>
            </div>
          </Card>
        </form>

        <SummaryAside budget={budget} minInf={minInf} perHead={perHead} level={level} desired={desired} />
      </div>
    </div>
  )
}

function FormSection({ n, icon, title, description, required, children }: { n: number; icon: ReactNode; title: string; description?: string; required?: boolean; children: ReactNode }) {
  return (
    <section className="px-5 py-5 sm:px-6 sm:py-6" aria-labelledby={`apply-section-${n}`}>
      <div className="mb-4 flex items-center gap-2.5">
        <span className="text-ink-3" aria-hidden>
          {icon}
        </span>
        <div className="min-w-0">
          <h2 id={`apply-section-${n}`} className="text-[15px] font-semibold text-ink">
            {title}
            {required && (
              <>
                <span className="ml-0.5 text-rose-600" aria-hidden="true">
                  *
                </span>
                <span className="sr-only"> (필수)</span>
              </>
            )}
          </h2>
          {description && <p className="mt-0.5 text-[13px] text-ink-2">{description}</p>}
        </div>
      </div>
      {children}
    </section>
  )
}

function SummaryAside({
  budget,
  minInf,
  perHead,
  level,
  desired,
}: {
  budget: number | null
  minInf: number | null
  perHead: number | null
  level: ReturnType<typeof perHeadLevel>
  desired: number | null
}) {
  return (
    <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">
      <Card className="p-5">
        <h2 className="text-[14px] font-semibold text-ink">요청 요약</h2>
        <dl className="mt-3 space-y-2.5 text-[13px]">
          <SummaryRow label="월 예산" value={budget !== null ? formatKRWCompact(budget) : '-'} />
          <SummaryRow label="최소 인플루언서" value={minInf !== null ? `${formatNumber(minInf)}명` : '-'} />
          <SummaryRow
            label="인당 예산"
            value={
              perHead !== null ? (
                <span className={cn('font-semibold', level === 'low' || level === 'caution' ? 'text-status-warning' : 'text-ink')}>약 {formatKRWCompact(perHead)}</span>
              ) : (
                '-'
              )
            }
          />
          <SummaryRow label="희망 콘텐츠" value={desired !== null ? `${formatNumber(desired)}건` : '-'} />
        </dl>
        <p className="mt-3 border-t border-line pt-3 text-xs leading-relaxed text-ink-2">인당 예산은 월 예산을 최소 인플루언서 수로 나눈 값이에요. {formatKRWCompact(PER_HEAD_LOW)} 미만이면 섭외가 어려워 조정을 부탁드릴 수 있어요.</p>
      </Card>
      <Card className="p-5">
        <h2 className="text-[14px] font-semibold text-ink">운영팀이 확인하는 것</h2>
        <ul className="mt-3 space-y-2 text-[13px] leading-relaxed text-ink-2">
          {['제품 페이지에서 품목·가격을 확인할 수 있는지', '월 예산에 비해 인원이 적절한지(인당 예산)', '현재 운영 중인 카테고리인지', '광고 심의상 집행할 수 있는 품목인지'].map((t) => (
            <li key={t} className="flex gap-2">
              <span className="mt-2 size-1.5 shrink-0 rounded-full bg-ink-3" aria-hidden />
              {t}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs leading-relaxed text-ink-3">진행이 어려우면 사유를 진행 현황 화면에 바로 알려 드려요. 조건을 조정해 다시 요청할 수 있어요.</p>
      </Card>
    </aside>
  )
}

function SummaryRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-ink-2">{label}</dt>
      <dd className="tabular text-right font-medium text-ink">{value}</dd>
    </div>
  )
}
