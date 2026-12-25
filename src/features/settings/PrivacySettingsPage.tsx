/**
 * 설정 · 개인정보처리방침 (/admin/privacy-policy) — 공개 화면(/privacy)에서 '확정 시 교체 예정'으로 보이는 값을 채웁니다.
 * 보호책임자·시행일·무료 분석 기록 보관 기간·처리 위탁·국외 이전은 발주처(개인정보처리자)가 정하는 값입니다.
 * 비운 칸은 공개 화면에 계속 '확정 시 교체 예정'으로 보입니다. 저장하면 바로 공개 화면에 반영됩니다.
 */
import { useEffect, useState, type FormEvent } from 'react'
import { ExternalLink, Save } from 'lucide-react'
import { PRIVACY_FIELD_LABEL, PRIVACY_FIELDS, privacyMissing, type PrivacySettings, type PrivacySettingsView } from '../../../shared/site-settings'
import { ApiError } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { ErrorAlert, LoadingBlock, Notice } from '@/components/ui/feedback'
import { Field, Input, Textarea } from '@/components/ui/form'
import { riseStyle, useFlash } from '@/components/ui/motion'
import { Badge, Card, CardHeader } from '@/components/ui/surface'
import { usePrivacySettings, useSavePrivacySettings } from './api'
import { SettingsHeader } from './SettingsNav'

type FormState = Record<keyof PrivacySettings, string>

function fromView(v: PrivacySettingsView): FormState {
  return Object.fromEntries(PRIVACY_FIELDS.map((k) => [k, v[k] ?? ''])) as FormState
}

export default function PrivacySettingsPage() {
  const q = usePrivacySettings()
  return (
    <div className="space-y-6">
      <SettingsHeader />
      {q.isError && <ErrorAlert error={q.error} title="개인정보처리방침 값을 불러오지 못했어요" onRetry={() => void q.refetch()} />}
      {q.data ? <PrivacyForm view={q.data} /> : !q.isError ? <LoadingBlock className="max-w-3xl" /> : null}
    </div>
  )
}

function PrivacyForm({ view }: { view: PrivacySettingsView }) {
  const [f, setF] = useState<FormState>(() => fromView(view))
  const [saved, flash] = useFlash()
  const save = useSavePrivacySettings()
  useEffect(() => setF(fromView(view)), [view])
  const set = (k: keyof PrivacySettings, value: string) => setF((prev) => ({ ...prev, [k]: value }))
  const fields = save.error instanceof ApiError ? (save.error.fields ?? {}) : {}
  const missing = privacyMissing(view)
  const dirty = PRIVACY_FIELDS.some((k) => f[k].trim() !== (view[k] ?? ''))

  function submit(e: FormEvent) {
    e.preventDefault()
    if (save.isPending) return
    const body = Object.fromEntries(PRIVACY_FIELDS.map((k) => [k, f[k].trim() || null])) as unknown as PrivacySettings
    save.mutate(body, { onSuccess: () => flash() })
  }

  return (
    <Card className="sf-rise max-w-3xl" style={riseStyle(0)}>
      <CardHeader
        title="개인정보처리방침 값"
        description="공개 화면에서 ‘확정 시 교체 예정’으로 보이는 칸이에요. 발주처(개인정보처리자)가 정한 값을 넣으면 저장하는 즉시 공개 화면에 보여요. 비운 칸은 계속 ‘확정 시 교체 예정’으로 보여요."
        actions={
          missing.length ? (
            <Badge tone="amber">빈 칸 {missing.length}</Badge>
          ) : (
            <Badge tone="green" dot>
              모두 채움
            </Badge>
          )
        }
      />
      <form onSubmit={submit} className="space-y-5 px-5 py-4" noValidate>
        <fieldset className="space-y-4">
          <legend className="mb-1 text-[13px] font-semibold text-ink">개인정보 보호책임자</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="성명" htmlFor="pv-officer-name" error={fields.officer_name}>
              <Input id="pv-officer-name" value={f.officer_name} onChange={(e) => set('officer_name', e.target.value)} maxLength={50} invalid={!!fields.officer_name} />
            </Field>
            <Field label="이메일" htmlFor="pv-officer-email" error={fields.officer_email}>
              <Input id="pv-officer-email" type="email" value={f.officer_email} onChange={(e) => set('officer_email', e.target.value)} autoComplete="off" invalid={!!fields.officer_email} />
            </Field>
            <Field label="전화" htmlFor="pv-officer-phone" error={fields.officer_phone}>
              <Input id="pv-officer-phone" inputMode="tel" value={f.officer_phone} onChange={(e) => set('officer_phone', e.target.value)} placeholder="053-000-0000" invalid={!!fields.officer_phone} />
            </Field>
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={PRIVACY_FIELD_LABEL.effective_date} htmlFor="pv-date" error={fields.effective_date} hint="이 방침을 적용하기 시작하는 날이에요.">
            <Input id="pv-date" type="date" value={f.effective_date} onChange={(e) => set('effective_date', e.target.value)} invalid={!!fields.effective_date} />
          </Field>
          <Field label={PRIVACY_FIELD_LABEL.analyze_retention} htmlFor="pv-retention" error={fields.analyze_retention} hint="첫 페이지 무료 분석 기록(IP 해시값 등)을 보관하는 기간이에요. 예: 요청일로부터 30일">
            <Input id="pv-retention" value={f.analyze_retention} onChange={(e) => set('analyze_retention', e.target.value)} maxLength={200} invalid={!!fields.analyze_retention} />
          </Field>
        </div>
        <Field label="처리 위탁 — 위탁받는 업체와 맡기는 일" htmlFor="pv-entrust" error={fields.entrust} hint="맡기는 곳이 없으면 ‘없음’이라고 적어요. 여러 곳이면 줄을 바꿔 적어요.">
          <Textarea id="pv-entrust" rows={3} value={f.entrust} onChange={(e) => set('entrust', e.target.value)} maxLength={1000} invalid={!!fields.entrust} />
        </Field>
        <Field label="국외 이전 — 받는 곳·국가·항목·시기와 방법·보유 기간" htmlFor="pv-overseas" error={fields.overseas} hint="국외로 옮기지 않으면 ‘없음’이라고 적어요. 서버·데이터베이스가 국외에 있으면 그 업체와 국가를 적어요.">
          <Textarea id="pv-overseas" rows={4} value={f.overseas} onChange={(e) => set('overseas', e.target.value)} maxLength={1000} invalid={!!fields.overseas} />
        </Field>

        <Notice tone="info">이 값은 법적 고지 문서에 그대로 실려요. 발주처가 확인한 값만 넣어 주세요.</Notice>
        <ErrorAlert error={save.error} title="저장하지 못했어요" />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-ink-3">{view.updated_at ? `마지막 저장 ${formatDateTime(view.updated_at)} · ${view.updated_by}` : '아직 저장한 값이 없어요.'}</p>
          <div className="flex gap-2">
            <a href="/privacy" target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-ink-2 transition-colors hover:bg-slate-100 hover:text-ink">
              <ExternalLink className="size-4" aria-hidden />
              공개 화면 보기
            </a>
            <Button type="submit" loading={save.isPending} success={saved} icon={<Save className="size-4" />} disabled={!dirty}>
              저장
            </Button>
          </div>
        </div>
      </form>
    </Card>
  )
}
