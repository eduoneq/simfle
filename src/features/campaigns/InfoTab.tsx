/**
 * 캠페인 상세 > 캠페인 정보 — 이름·상태·모집 마감일·기간·가이드 본문 수정.
 * 가이드 본문(20자 이상)과 모집 마감일은 자동화(가이드·신청서) 성공 조건이라, 입력하는 동안 준비 상태를 함께 보여 줍니다.
 *  - 저장하면 자동화 작업(qk.jobs)도 새로 읽습니다 — 작업의 "지금 다시 실행하면?" 점검·실패 안내가 캠페인 값으로 계산되기 때문입니다.
 *  - focusField(?focus=)를 받으면 그 칸으로 스크롤하고 커서를 옮깁니다(자동화 화면의 '캠페인 정보 고치기' 링크).
 *  - 저장할 때 수정을 시작한 시점의 값(expected)을 함께 보내, 다른 탭에서 먼저 바꾼 칸을 덮어쓰지 않습니다(409 → 최신 값 안내).
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AlertTriangle, ArrowRight, CheckCircle2, CircleDashed, ExternalLink, RotateCcw, Save } from 'lucide-react'
import { CAMPAIGN_STATUSES, CAMPAIGN_STATUS_LABEL, JOB_TYPES, JOB_TYPE_LABEL, type CampaignStatus } from '../../../shared/domain'
import type { CampaignDetail, CampaignExpected, CampaignField } from '../../../shared/campaigns'
import type { AutomationJob, Campaign } from '../../../shared/types'
import { ApiError, fieldErrors } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatKRW, formatKRWCompact, formatNumber } from '@/lib/format'
import { JobStatusBadge } from '@/components/status'
import { Button } from '@/components/ui/button'
import { ErrorAlert, Notice } from '@/components/ui/feedback'
import { riseStyle, useFlash } from '@/components/ui/motion'
import { Field, Input, Select, Textarea } from '@/components/ui/form'
import { Card, CardBody, CardHeader, KeyValue } from '@/components/ui/surface'
import { patchCampaign, refreshCampaignData, type CampaignPatchBody } from './api'
import { GUIDE_MIN, jobReadiness } from './readiness'
import { ListingCard } from './ListingCard'
import { safeHttpUrl } from '@/lib/url'

const GUIDE_MAX = 5000

interface FormState {
  name: string
  status: CampaignStatus
  recruit_deadline: string
  start_date: string
  end_date: string
  guide_content: string
}

function toForm(c: Campaign): FormState {
  return {
    name: c.name,
    status: c.status,
    recruit_deadline: c.recruit_deadline ?? '',
    start_date: c.start_date ?? '',
    end_date: c.end_date ?? '',
    guide_content: c.guide_content ?? '',
  }
}

/** 폼 값 → 서버에 보낼 값 (이름·가이드는 앞뒤 공백 제거, 빈 날짜·가이드는 null) */
function toPatchValue<K extends keyof FormState>(k: K, v: FormState[K]): string | null {
  if (k === 'name') return v.trim()
  if (k === 'status') return v
  if (k === 'guide_content') return v.trim() || null
  return v || null
}

const FORM_KEYS: Array<keyof FormState> = ['name', 'status', 'recruit_deadline', 'start_date', 'end_date', 'guide_content']

/** 서버 값과 다른 항목만 보냅니다. */
function diff(form: FormState, c: Campaign): CampaignPatchBody {
  const body: Record<string, string | null> = {}
  for (const k of FORM_KEYS) {
    const v = toPatchValue(k, form[k])
    if (v !== (c[k] ?? null)) body[k] = v
  }
  return body as CampaignPatchBody
}

/** ?focus= 칸 → 입력 id */
const FIELD_INPUT_ID: Record<CampaignField, string> = {
  name: 'info-name',
  status: 'info-status',
  recruit_deadline: 'info-deadline',
  start_date: 'info-start',
  end_date: 'info-end',
  guide_content: 'info-guide',
}

export function InfoTab({
  detail,
  jobs,
  onGoAutomation,
  focusField = null,
  onFocused,
}: {
  detail: CampaignDetail
  jobs: AutomationJob[]
  onGoAutomation: () => void
  /** 이 칸으로 커서를 옮깁니다 (주소의 ?focus=) */
  focusField?: CampaignField | null
  /** 커서를 옮긴 뒤 부릅니다 (주소에서 focus 를 지우는 데 씁니다) */
  onFocused?: () => void
}) {
  const qc = useQueryClient()
  const c = detail.campaign
  const r = detail.request
  const [form, setForm] = useState<FormState>(() => toForm(c))
  const [error, setError] = useState<unknown>(null)
  const [saving, setSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [saved, flashSaved] = useFlash()
  const body = useMemo(() => diff(form, c), [form, c])
  const dirty = Object.keys(body).length > 0

  // 다른 곳(머리글 상태 변경 등)에서 캠페인이 바뀌면, 사용자가 고치지 않은 칸만 새 값으로 맞춥니다.
  // base 는 칸마다 "수정을 시작할 때의 서버 값" — 저장할 때 expected 로 보내 그사이 다른 곳에서 바뀌었는지 서버가 확인합니다.
  const synced = useRef(toForm(c))
  const base = useRef(toForm(c))
  useEffect(() => {
    const next = toForm(c)
    setForm((cur) => {
      const merged = { ...cur }
      for (const k of FORM_KEYS) {
        const untouched = cur[k] === synced.current[k] || toPatchValue(k, cur[k]) === toPatchValue(k, next[k])
        if (untouched) {
          ;(merged as Record<string, string>)[k] = next[k]
          base.current = { ...base.current, [k]: next[k] }
        }
      }
      return merged
    })
    synced.current = next
  }, [c])

  // ?focus= 로 들어오면 그 칸으로 스크롤하고 커서를 옮깁니다.
  const onFocusedRef = useRef(onFocused)
  onFocusedRef.current = onFocused
  const [highlight, setHighlight] = useState<CampaignField | null>(null)
  useEffect(() => {
    if (!focusField) return
    const raf = window.requestAnimationFrame(() => {
      const el = document.getElementById(FIELD_INPUT_ID[focusField])
      if (el) {
        el.scrollIntoView({ block: 'center' })
        el.focus({ preventScroll: true })
        setHighlight(focusField)
      }
      onFocusedRef.current?.()
    })
    return () => window.cancelAnimationFrame(raf)
  }, [focusField])

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setJustSaved(false)
    setHighlight(null)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!dirty) return
    setSaving(true)
    setError(null)
    const expected = Object.fromEntries(Object.keys(body).map((k) => [k, toPatchValue(k as keyof FormState, base.current[k as keyof FormState])])) as CampaignExpected
    try {
      const updated = await patchCampaign(c.id, body, expected)
      const saved = toForm(updated)
      for (const k of Object.keys(body) as Array<keyof FormState>) base.current = { ...base.current, [k]: saved[k] }
      // 자동화 작업의 점검(precheck)·실패 안내·캠페인 이름이 캠페인 값으로 계산되므로 qk.jobs 도 새로 읽습니다.
      refreshCampaignData(qc, { requests: true, jobs: true })
      setJustSaved(true)
      flashSaved()
      toast.success('캠페인 정보를 저장했어요')
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CAMPAIGN_CHANGED') {
        // 다른 곳에서 먼저 바뀐 칸: 내 입력은 그대로 두고 최신 값을 불러옵니다. 확인한 뒤 다시 저장하면 그 값으로 덮어씁니다.
        const current = ((err.details as { current?: Record<string, string | null> } | undefined)?.current ?? {}) as Record<string, string | null>
        for (const [k, v] of Object.entries(current)) {
          if (k in base.current) base.current = { ...base.current, [k]: v ?? '' }
        }
        refreshCampaignData(qc, { jobs: true })
      }
      setError(err)
    } finally {
      setSaving(false)
    }
  }

  const fe = fieldErrors(error)
  const changedElsewhere = error instanceof ApiError && error.code === 'CAMPAIGN_CHANGED'
  /** ?focus= 로 옮겨 온 칸을 잠깐 강조합니다(입력을 시작하면 사라짐). */
  const hl = (f: CampaignField) => (highlight === f ? '-m-2 rounded-xl bg-amber-50 p-2 ring-1 ring-inset ring-amber-200' : undefined)
  const failed = jobs.filter((j) => j.status === 'failed')
  const ready = jobReadiness({ name: form.name, recruit_deadline: form.recruit_deadline || null, guide_content: form.guide_content }, jobs)
  const guideLen = form.guide_content.trim().length

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
      <Card className="sf-rise" style={riseStyle(0)}>
        <CardHeader title="캠페인 정보" description="가이드 본문과 모집 마감일이 있어야 가이드·신청서 자동화가 성공해요." />
        <form onSubmit={(e) => void submit(e)} noValidate>
          <CardBody className="space-y-5">
            {error && Object.keys(fe).length === 0 ? <ErrorAlert error={error} title="저장하지 못했어요" /> : null}
            {error && Object.keys(fe).length > 0 ? (
              <ErrorAlert error={error} title={changedElsewhere ? '다른 곳에서 먼저 바뀌어 저장하지 않았어요' : '입력값을 확인해 주세요'} />
            ) : null}

            {justSaved && failed.length > 0 && (
              <Notice tone="warn" title={`실패한 자동화 ${failed.length}건은 저절로 다시 실행되지 않아요`}>
                <p>메일·자동화 탭에서 다시 실행해 결과를 확인해 주세요.</p>
                <Button size="sm" variant="outline" className="mt-2" icon={<ArrowRight className="size-4" />} onClick={onGoAutomation}>
                  자동화 작업 보기
                </Button>
              </Notice>
            )}

            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_200px]">
              <Field label="캠페인 이름" htmlFor="info-name" required error={fe.name} hint="2~100자. 자동화가 만드는 폴더 이름으로도 써요." className={hl('name')}>
                <Input id="info-name" value={form.name} maxLength={100} onChange={(e) => set('name', e.target.value)} invalid={!!fe.name} />
              </Field>
              <Field label="상태" htmlFor="info-status" error={fe.status} className={hl('status')}>
                <Select id="info-status" value={form.status} onChange={(e) => set('status', e.target.value as CampaignStatus)} invalid={!!fe.status}>
                  {CAMPAIGN_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {CAMPAIGN_STATUS_LABEL[s]}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="모집 마감일" htmlFor="info-deadline" error={fe.recruit_deadline} hint="신청서 자동화에 필요해요." className={hl('recruit_deadline')}>
                <Input id="info-deadline" type="date" value={form.recruit_deadline} onChange={(e) => set('recruit_deadline', e.target.value)} invalid={!!fe.recruit_deadline} />
              </Field>
              <Field label="시작일" htmlFor="info-start" error={fe.start_date} className={hl('start_date')}>
                <Input id="info-start" type="date" value={form.start_date} onChange={(e) => set('start_date', e.target.value)} invalid={!!fe.start_date} />
              </Field>
              <Field label="종료일" htmlFor="info-end" error={fe.end_date} hint="시작일보다 빠를 수 없어요." className={hl('end_date')}>
                <Input id="info-end" type="date" value={form.end_date} onChange={(e) => set('end_date', e.target.value)} invalid={!!fe.end_date} />
              </Field>
            </div>

            <Field
              label="가이드 본문"
              htmlFor="info-guide"
              error={fe.guide_content}
              hint={`${GUIDE_MIN}자 이상이어야 가이드 자동화가 성공해요.`}
              className={hl('guide_content')}
              aside={
                <span className={cn('tabular text-xs font-medium', guideLen >= GUIDE_MIN ? 'text-emerald-600' : guideLen > 0 ? 'text-amber-600' : 'text-ink-3')} aria-live="polite">
                  {formatNumber(guideLen)} / {formatNumber(GUIDE_MAX)}자{guideLen > 0 && guideLen < GUIDE_MIN ? ` · ${GUIDE_MIN - guideLen}자 더` : ''}
                </span>
              }
            >
              <Textarea
                id="info-guide"
                rows={8}
                maxLength={GUIDE_MAX}
                value={form.guide_content}
                onChange={(e) => set('guide_content', e.target.value)}
                invalid={!!fe.guide_content}
                placeholder="예) 세안 후 첫 단계 사용 장면을 15초 릴스로. 흡수감·마무리감을 보여 주고, 필수 해시태그 #브랜드 #제품명 을 넣어 주세요."
              />
            </Field>
          </CardBody>
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-slate-50/60 px-5 py-3 sm:rounded-b-2xl">
            {dirty && <span className="mr-auto text-xs text-ink-2">저장하지 않은 변경 {Object.keys(body).length}건</span>}
            {dirty && (
              <Button
                variant="ghost"
                icon={<RotateCcw className="size-4" />}
                onClick={() => {
                  setForm(toForm(c))
                  base.current = toForm(c)
                  setError(null)
                }}
                disabled={saving}
              >
                되돌리기
              </Button>
            )}
            <Button type="submit" icon={<Save className="size-4" />} loading={saving} success={saved} disabled={!dirty && !saved}>
              저장
            </Button>
          </div>
        </form>
      </Card>

      <div className="sf-rise space-y-5" style={riseStyle(1)}>
        <ListingCard campaign={c} />

        <Card className="overflow-hidden">
          <CardHeader title="자동화 준비 상태" description="지금 입력값으로 작업 4개가 성공할 수 있는지 보여 줘요." />
          <ul className="divide-y divide-line">
            {JOB_TYPES.map((t) => {
              const job = jobs.find((j) => j.type === t)
              const rd = ready[t]
              return (
                <li key={t} className="flex items-start gap-3 px-5 py-3">
                  {rd.ok ? (
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-label="준비됨" />
                  ) : job?.status === 'succeeded' ? (
                    <CircleDashed className="mt-0.5 size-4 shrink-0 text-ink-3" aria-label="이미 성공" />
                  ) : (
                    <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" aria-label="보완 필요" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[13px] font-semibold text-ink">{JOB_TYPE_LABEL[t]}</p>
                      {job && <JobStatusBadge status={job.status} />}
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-ink-2">{rd.text}</p>
                  </div>
                </li>
              )
            })}
          </ul>
          {failed.length > 0 && (
            <div className="border-t border-line bg-slate-50/60 px-5 py-3">
              <Button size="sm" variant="secondary" icon={<ArrowRight className="size-4" />} onClick={onGoAutomation}>
                자동화 작업 보기
              </Button>
            </div>
          )}
        </Card>

        <Card>
          <CardHeader title="광고주 요청에서 온 정보" description="요청을 수락할 때 옮겨 온 값이에요. 여기서는 바꾸지 않아요." />
          <CardBody>
            <KeyValue
              cols={2}
              items={[
                { label: '광고주', value: c.advertiser.company_name },
                { label: '담당자', value: c.advertiser.contact_name },
                { label: '이메일', value: c.advertiser.email ?? '없음', full: true },
                { label: '카테고리', value: r?.category ?? '-' },
                { label: '원본 요청', value: r ? r.code : '-' },
                {
                  label: '제품',
                  full: true,
                  value: (
                    safeHttpUrl(c.product_url) ? (
                      <a href={safeHttpUrl(c.product_url)!} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-link hover:underline">
                        {c.product_name}
                        <ExternalLink className="size-3.5" aria-hidden />
                      </a>
                    ) : (
                      <span title={`링크로 열 수 없는 주소예요: ${c.product_url}`}>{c.product_name}</span>
                    )
                  ),
                },
                { label: '제품 가격', value: r ? <span title={formatKRW(r.price)}>{formatKRWCompact(r.price)}</span> : '-' },
                { label: '월 예산', value: <span title={formatKRW(c.budget)}>{formatKRWCompact(c.budget)}</span> },
                { label: '목표 인원', value: `${formatNumber(c.target_influencers)}명` },
                { label: '희망 콘텐츠 수', value: r?.desired_content_count ? `${r.desired_content_count}건` : '-' },
                ...(r?.message ? [{ label: '요청 내용', value: r.message, full: true }] : []),
              ]}
            />
          </CardBody>
        </Card>
      </div>
    </div>
  )
}
