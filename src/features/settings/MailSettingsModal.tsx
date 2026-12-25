/**
 * 메일 발송 설정 창 — 연동 상태 › 메일 발송의 [메일 설정 바꾸기]에서 엽니다.
 * 발송 방식·발신 주소·SMTP 서버·계정을 저장하면 서버가 바로 적용합니다(서버를 다시 시작하지 않음).
 * SMTP 비밀번호는 서버에 암호화해 두고 이 화면으로 돌려받지 않습니다. 칸을 비워 저장하면 저장된 값을 그대로 씁니다.
 * 테스트 메일은 저장된 설정으로 보내므로, 고친 뒤에는 먼저 저장합니다.
 */
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Mail, RotateCcw, Save, Send } from 'lucide-react'
import type { MailSettingsInput, MailSettingsView } from '../../../shared/site-settings'
import { ApiError } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { ErrorAlert, LoadingBlock, Notice } from '@/components/ui/feedback'
import { Checkbox, Field, Input, Select } from '@/components/ui/form'
import { useFlash } from '@/components/ui/motion'
import { ConfirmDialog, Modal } from '@/components/ui/overlay'
import { useClearMailSettings, useMailSettings, useSaveMailSettings, useSendMailTest } from './api'

/** 자주 쓰는 메일 서버 — 고르면 서버·포트·보안 연결 칸을 채웁니다(업체 안내와 다르면 업체 안내를 따릅니다). */
const PRESETS = [
  { id: 'gmail', label: 'Gmail', host: 'smtp.gmail.com', port: 465, secure: true, hint: 'Google 계정에서 2단계 인증을 켜고 만든 앱 비밀번호를 넣어요.' },
  { id: 'naver', label: '네이버 메일', host: 'smtp.naver.com', port: 465, secure: true, hint: '네이버 메일 환경설정에서 POP3/SMTP 사용을 켜요. 2단계 인증을 쓰면 애플리케이션 비밀번호를 넣어요.' },
  { id: 'daum', label: '다음 메일', host: 'smtp.daum.net', port: 465, secure: true, hint: '다음 메일 환경설정에서 IMAP/SMTP 사용을 켜요.' },
] as const

interface FormState {
  mode: 'demo' | 'smtp'
  from: string
  from_name: string
  smtp_host: string
  smtp_port: string
  smtp_secure: boolean
  smtp_auth: boolean
  smtp_user: string
  smtp_pass: string
}

function fromView(v: MailSettingsView): FormState {
  return {
    mode: v.requested_mode,
    from: v.from === 'no-reply@example.com' ? '' : v.from,
    from_name: v.from_name,
    smtp_host: v.smtp_host ?? '',
    smtp_port: String(v.smtp_port || 587),
    smtp_secure: v.smtp_secure,
    // 처음 설정할 때는 계정 로그인을 켠 채로 시작합니다(대부분의 메일 서버가 요구).
    smtp_auth: v.source === 'screen' ? v.smtp_auth : true,
    smtp_user: '',
    smtp_pass: '',
  }
}

function sameAsSaved(f: FormState, v: MailSettingsView): boolean {
  const base = fromView(v)
  return (
    v.source === 'screen' &&
    f.mode === base.mode &&
    f.from.trim() === base.from &&
    f.from_name.trim() === base.from_name &&
    f.smtp_host.trim().toLowerCase() === base.smtp_host &&
    f.smtp_port === base.smtp_port &&
    f.smtp_secure === base.smtp_secure &&
    f.smtp_auth === base.smtp_auth &&
    !f.smtp_user.trim() &&
    !f.smtp_pass
  )
}

export function MailSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const q = useMailSettings(open)
  const v = q.data
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="메일 발송 설정"
      description="저장하면 서버를 다시 시작하지 않아도 바로 적용돼요. SMTP 비밀번호는 서버에 암호화해 두고 이 화면에 다시 보여 주지 않아요."
    >
      {q.isError ? <ErrorAlert error={q.error} title="메일 설정을 불러오지 못했어요" onRetry={() => void q.refetch()} /> : v ? <MailForm view={v} onClose={onClose} /> : <LoadingBlock />}
    </Modal>
  )
}

function MailForm({ view, onClose }: { view: MailSettingsView; onClose: () => void }) {
  const [f, setF] = useState<FormState>(() => fromView(view))
  const [preset, setPreset] = useState('')
  const [confirmReset, setConfirmReset] = useState(false)
  const [saved, flash] = useFlash()
  const save = useSaveMailSettings()
  const clear = useClearMailSettings()
  // 저장 뒤 서버가 돌려준 값으로 칸을 맞춥니다(비밀번호 칸은 비움).
  useEffect(() => setF(fromView(view)), [view])
  const set = <K extends keyof FormState>(k: K, value: FormState[K]) => setF((prev) => ({ ...prev, [k]: value }))
  const fields = save.error instanceof ApiError ? (save.error.fields ?? {}) : {}
  const presetHint = PRESETS.find((p) => p.id === preset)?.hint
  const dirty = !sameAsSaved(f, view)
  const passSaved = view.source === 'screen' && view.smtp_pass_set && !view.smtp_pass_unreadable
  const userSaved = view.source === 'screen' && !!view.smtp_user_hint

  function choosePreset(id: string) {
    setPreset(id)
    const p = PRESETS.find((x) => x.id === id)
    if (p) setF((prev) => ({ ...prev, smtp_host: p.host, smtp_port: String(p.port), smtp_secure: p.secure, smtp_auth: true }))
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (save.isPending) return
    const body: MailSettingsInput = {
      mode: f.mode,
      from: f.from.trim(),
      from_name: f.from_name.trim(),
      smtp_host: f.smtp_host.trim() || null,
      smtp_port: Number(f.smtp_port) || 0,
      smtp_secure: f.smtp_secure,
      smtp_auth: f.smtp_auth,
      smtp_user: f.smtp_user.trim() || undefined,
      smtp_pass: f.smtp_pass || undefined,
    }
    save.mutate(body, { onSuccess: () => flash() })
  }

  return (
    <div className="space-y-6">
      <form onSubmit={submit} className="space-y-5" noValidate>
        {!view.admin_auth && (
          <Notice tone="warn" title="운영자 비밀번호 로그인이 꺼져 있어요">
            인증 없는 콘솔에서는 누구나 메일을 보낼 수 있어, SMTP 실제 발송을 골라도 데모 발송으로 남아요. 서버에 ADMIN_PASSWORD를 설정한 배포에서 쓰세요.
          </Notice>
        )}
        {view.smtp_pass_unreadable && (
          <Notice tone="warn" title="저장된 SMTP 비밀번호를 읽을 수 없어요">
            서버의 SESSION_SECRET이 바뀌어 예전에 저장한 비밀번호를 풀 수 없어요. 비밀번호를 다시 넣고 저장해 주세요.
          </Notice>
        )}

        <fieldset className="space-y-2">
          <legend className="text-[13px] font-medium text-ink">발송 방식</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {(
              [
                ['demo', '데모 발송', '보내지 않고 데모 발송함에 기록만 남겨요.'],
                ['smtp', 'SMTP 실제 발송', '확정한 메일을 아래 메일 서버로 1건씩 보내요.'],
              ] as const
            ).map(([value, label, desc]) => (
              <label
                key={value}
                className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 text-sm transition-colors ${f.mode === value ? 'border-brand-500 bg-brand-50/40' : 'border-line hover:border-slate-300'}`}
              >
                <input type="radio" name="mail-mode" value={value} checked={f.mode === value} onChange={() => set('mode', value)} className="mt-1 size-4 accent-brand-600" />
                <span>
                  <span className="font-medium text-ink">{label}</span>
                  <span className="mt-0.5 block text-xs text-ink-2">{desc}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="발신 이름" htmlFor="mail-from-name" required error={fields.from_name}>
            <Input id="mail-from-name" value={f.from_name} onChange={(e) => set('from_name', e.target.value)} maxLength={50} invalid={!!fields.from_name} />
          </Field>
          <Field label="발신 주소" htmlFor="mail-from" required error={fields.from} hint="받는 사람에게 보이는 주소예요. 보통 SMTP 계정과 같은 주소를 써요.">
            <Input id="mail-from" type="email" value={f.from} onChange={(e) => set('from', e.target.value)} placeholder="hello@simfle.ai" autoComplete="off" invalid={!!fields.from} />
          </Field>
        </div>

        <div className="space-y-4 rounded-xl border border-line px-4 py-4">
          <Field label="자주 쓰는 메일 서버" htmlFor="mail-preset" hint={presetHint ?? '회사 메일(호스팅 메일)이면 메일 업체가 알려 준 SMTP 서버를 직접 넣어요.'}>
            <Select id="mail-preset" value={preset} onChange={(e) => choosePreset(e.target.value)}>
              <option value="">직접 입력</option>
              {PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} ({p.host})
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
            <Field label="SMTP 서버" htmlFor="mail-host" required={f.mode === 'smtp'} error={fields.smtp_host}>
              <Input id="mail-host" value={f.smtp_host} onChange={(e) => set('smtp_host', e.target.value)} placeholder="smtp.example.com" autoComplete="off" spellCheck={false} invalid={!!fields.smtp_host} />
            </Field>
            <Field label="포트" htmlFor="mail-port" error={fields.smtp_port}>
              <Input
                id="mail-port"
                inputMode="numeric"
                value={f.smtp_port}
                onChange={(e) => {
                  const port = e.target.value.replace(/\D/g, '').slice(0, 5)
                  setF((prev) => ({ ...prev, smtp_port: port, smtp_secure: port === '465' ? true : port === '587' ? false : prev.smtp_secure }))
                }}
                invalid={!!fields.smtp_port}
              />
            </Field>
          </div>
          <Field label="보안 연결" htmlFor="mail-secure">
            <Select id="mail-secure" value={f.smtp_secure ? 'ssl' : 'starttls'} onChange={(e) => set('smtp_secure', e.target.value === 'ssl')}>
              <option value="ssl">SSL/TLS (보통 465 포트)</option>
              <option value="starttls">STARTTLS (보통 587 포트)</option>
            </Select>
          </Field>
          <Checkbox checked={f.smtp_auth} onChange={(e) => set('smtp_auth', e.target.checked)} label="계정으로 로그인" description="대부분의 메일 서버는 계정과 비밀번호가 있어야 보낼 수 있어요." />
          {f.smtp_auth && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="SMTP 계정" htmlFor="mail-user" required={!userSaved} error={fields.smtp_user} hint={userSaved ? `저장된 계정 ${view.smtp_user_hint} · 바꿀 때만 넣어요.` : '보통 메일 주소 전체예요.'}>
                <Input id="mail-user" value={f.smtp_user} onChange={(e) => set('smtp_user', e.target.value)} autoComplete="off" spellCheck={false} invalid={!!fields.smtp_user} />
              </Field>
              <Field label="SMTP 비밀번호" htmlFor="mail-pass" required={!passSaved} error={fields.smtp_pass} hint={passSaved ? '저장돼 있어요 · 바꿀 때만 넣어요.' : '메일 업체가 앱 비밀번호를 쓰라고 하면 그 값을 넣어요.'}>
                <Input id="mail-pass" type="password" value={f.smtp_pass} onChange={(e) => set('smtp_pass', e.target.value)} autoComplete="new-password" placeholder={passSaved ? '••••••••' : ''} invalid={!!fields.smtp_pass} />
              </Field>
            </div>
          )}
        </div>

        <ErrorAlert error={save.error} title="저장하지 못했어요" />
        {view.source === 'screen' && view.updated_at && (
          <p className="text-xs text-ink-3">
            마지막 저장 {formatDateTime(view.updated_at)} · {view.updated_by}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {view.source === 'screen' ? (
            <Button variant="ghost" size="sm" icon={<RotateCcw className="size-4" />} onClick={() => setConfirmReset(true)}>
              환경 변수 값으로 되돌리기
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              닫기
            </Button>
            <Button type="submit" loading={save.isPending} success={saved} icon={<Save className="size-4" />} disabled={!dirty && view.source === 'screen'}>
              저장
            </Button>
          </div>
        </div>
      </form>

      <MailTest view={view} dirty={dirty} />

      <ConfirmDialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        onConfirm={() => clear.mutate(undefined, { onSuccess: () => setConfirmReset(false) })}
        title="화면에서 저장한 메일 설정을 지울까요?"
        description="서버 환경 변수(MAIL_MODE·SMTP_*·MAIL_FROM)에 있는 값으로 돌아가요. 환경 변수가 없으면 데모 발송이에요."
        confirmLabel="지우고 되돌리기"
        variant="danger"
        loading={clear.isPending}
      >
        <ErrorAlert error={clear.error} title="되돌리지 못했어요" />
      </ConfirmDialog>
    </div>
  )
}

function MailTest({ view, dirty }: { view: MailSettingsView; dirty: boolean }) {
  const [to, setTo] = useState('')
  const test = useSendMailTest()
  const blocked = useMemo(() => {
    if (!view.admin_auth) return '운영자 비밀번호 로그인이 켜진 배포에서만 보낼 수 있어요.'
    if (!view.smtp_host) return 'SMTP 서버를 넣고 저장하면 보낼 수 있어요.'
    if (view.smtp_pass_unreadable) return '비밀번호를 다시 넣고 저장하면 보낼 수 있어요.'
    if (dirty) return '고친 값을 먼저 저장해 주세요. 테스트 메일은 저장된 설정으로 보내요.'
    return null
  }, [view, dirty])
  const result = test.data
  return (
    <section aria-labelledby="mail-test-title" className="space-y-3 border-t border-line pt-5">
      <div>
        <h3 id="mail-test-title" className="text-[14px] font-semibold text-ink">
          테스트 메일
        </h3>
        <p className="mt-0.5 text-[13px] text-ink-2">저장된 SMTP 설정으로 받을 주소 1곳에 확인 메일 1통을 보내요. 발송 방식이 데모 발송이어도 SMTP로 보내요. 10분에 5번까지 보낼 수 있어요.</p>
      </div>
      <form
        className="flex flex-col gap-2 sm:flex-row sm:items-start"
        onSubmit={(e) => {
          e.preventDefault()
          if (!blocked && to.trim() && !test.isPending) test.mutate(to.trim())
        }}
      >
        <Field label="받을 주소" htmlFor="mail-test-to" className="flex-1" hint={blocked ?? undefined}>
          <Input id="mail-test-to" type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="me@example.com" autoComplete="email" disabled={!!blocked} />
        </Field>
        <Button type="submit" variant="outline" className="sm:mt-[26px]" loading={test.isPending} icon={<Send className="size-4" />} disabled={!!blocked || !to.trim()}>
          테스트 메일 보내기
        </Button>
      </form>
      <ErrorAlert error={test.error} title="테스트 메일을 보내지 못했어요" />
      {result &&
        (result.ok ? (
          <Notice tone="success" title="보냈어요" icon={<Mail className="mt-0.5 size-4 shrink-0" aria-hidden />}>
            {result.message}
          </Notice>
        ) : (
          <Notice tone="warn" title="보내지 못했어요">
            {result.message}
          </Notice>
        ))}
    </section>
  )
}
