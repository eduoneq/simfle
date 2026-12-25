/**
 * 설정 · 광고주 계정 (/admin/advertisers) — 광고주 초대·다시 초대·비밀번호 재설정 링크·사용 중지와 운영자 이메일 계정 추가·사용 중지.
 * 초대하면 서버가 기존 광고주(공개 폼으로 요청을 보낸 회사)를 찾아 계정을 잇고, 초대 링크와 초대 메일 초안을 만듭니다(보내기는 메일 화면에서 확정).
 * 링크 유효 시간: 초대 7일, 운영자가 만든 재설정 링크 24시간(server/services/accounts.ts 의 *_TTL_MS 와 같게 적습니다).
 */
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { KeyRound, RefreshCw, UserPlus } from 'lucide-react'
import { ApiError, api } from '@/lib/api'
import { formatDateTime, formatNumber } from '@/lib/format'
import { qk } from '@/lib/queryKeys'
import { Button } from '@/components/ui/button'
import { EmptyState, ErrorAlert, LoadingBlock, Notice } from '@/components/ui/feedback'
import { Field, Input, Select } from '@/components/ui/form'
import { riseStyle, useFlash } from '@/components/ui/motion'
import { Badge, Card, CardHeader } from '@/components/ui/surface'
import { CopyButton } from '@/features/backup/parts'
import { SettingsHeader } from '@/features/settings/SettingsNav'

interface AdvertiserAccount {
  id: number
  email: string
  company_name: string | null
  active: number
  password_set: number
  advertiser_id: number | null
  requests: number
  campaigns: number
}
interface AdvertiserCompany {
  id: number
  company_name: string
  contact_name: string
  email: string | null
  requests: number
  campaigns: number
  has_account: number
}
interface AdminAccount {
  id: number
  email: string
  name: string
  active: number
}
interface InviteResult {
  id: number
  path: string
  expires_at: string
  draft_id: number
  reinvited: boolean
  company_name: string
  linked: { advertiser_id: number; company_name: string; requests: number; campaigns: number } | null
}
interface ResetResult {
  path: string
  expires_at: string
  draft_id: number
}

/** 계정 목록·연결할 광고주 목록을 한 번에 새로 읽도록 같은 접두 키를 씁니다. */
const ADV_KEY = ['adv-accounts'] as const
const COMPANIES_KEY = ['adv-accounts', 'companies'] as const
const ADMINS_KEY = ['admin-accounts'] as const

function useInvalidateAccounts() {
  const qc = useQueryClient()
  return () => {
    void qc.invalidateQueries({ queryKey: ADV_KEY })
    void qc.invalidateQueries({ queryKey: qk.emails })
    void qc.invalidateQueries({ queryKey: qk.navCounts })
  }
}

const absoluteUrl = (path: string) => `${window.location.origin}${path}`

/** 기존 광고주와 이은 결과 한 줄 — 새 초대: '기존 요청 n건, 캠페인 n개와 연결했어요.' / '새 광고주로 만들었어요.' */
function linkSentence(res: InviteResult): string | null {
  const l = res.linked
  if (!res.reinvited) return l ? `기존 요청 ${formatNumber(l.requests)}건, 캠페인 ${formatNumber(l.campaigns)}개와 연결했어요.` : '새 광고주로 만들었어요.'
  return l && (l.requests || l.campaigns) ? `기존 요청 ${formatNumber(l.requests)}건, 캠페인 ${formatNumber(l.campaigns)}개와 연결돼 있어요.` : null
}

/** 만든 링크 + 복사 + 만료 시각 + 메일 초안 바로가기. kind: 초대 | 재설정 (복사 버튼·초안 문장에 씀) */
function LinkNotice({ title, path, expiresAt, draftId, kind, children }: { title: string; path: string; expiresAt: string; draftId: number; kind: '초대' | '재설정'; children?: ReactNode }) {
  const url = absoluteUrl(path)
  return (
    <Notice tone="success" title={title}>
      <span className="mt-1 flex items-start gap-1">
        <code className="min-w-0 flex-1 break-all font-mono text-xs leading-7">{url}</code>
        <CopyButton text={url} label={`${kind} 링크`} />
      </span>
      {children}
      <span className="mt-1 block">링크는 {formatDateTime(expiresAt)}까지 열려요.</span>
      <span className="mt-1 block">
        {kind} 메일은 초안으로 만들어 두었어요.{' '}
        <Link to={`/admin/emails/${draftId}`} className="font-medium text-link hover:underline">
          초안 메일 보기
        </Link>
      </span>
    </Notice>
  )
}

/* ── 초대 ──────────────────────────────────────────────── */

function InviteCard() {
  const invalidate = useInvalidateAccounts()
  const [company, setCompany] = useState('')
  const [email, setEmail] = useState('')
  const [picked, setPicked] = useState('')
  const [result, setResult] = useState<{ company: string; res: InviteResult } | null>(null)
  const [done, flash] = useFlash()
  const companies = useQuery({ queryKey: COMPANIES_KEY, queryFn: () => api<{ items: AdvertiserCompany[] }>('/api/admin/advertisers/companies') })
  const options = companies.data?.items ?? []
  const pickedRow = options.find((o) => String(o.id) === picked)

  const invite = useMutation({
    mutationFn: (body: { email: string; company_name?: string; advertiser_id?: number }) => api<InviteResult>('/api/admin/advertisers', { method: 'POST', body }),
    onSuccess: (res) => {
      setResult({ company: res.company_name, res })
      setCompany('')
      setEmail('')
      setPicked('')
      flash()
      invalidate()
    },
  })

  function choose(value: string) {
    setPicked(value)
    const row = options.find((o) => String(o.id) === value)
    // 고른 광고주의 회사명·이메일로 빈 칸만 채웁니다(입력한 값은 그대로).
    if (row && !company.trim()) setCompany(row.company_name)
    if (row?.email && !email.trim()) setEmail(row.email)
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!email.trim() || (!company.trim() && !pickedRow) || invite.isPending) return
    invite.mutate({ email: email.trim(), company_name: company.trim() || undefined, advertiser_id: pickedRow?.id })
  }

  const emailTaken = invite.error instanceof ApiError && invite.error.code === 'EMAIL_TAKEN'

  return (
    <Card className="sf-rise" style={riseStyle(0)}>
      <CardHeader title="광고주 초대" description="비밀번호를 정하는 초대 링크를 만들어요. 링크는 7일 동안 열려요. 비밀번호를 정하기 전이면 같은 이메일로 다시 초대해 링크를 새로 만들 수 있어요." />
      <form onSubmit={submit} className="space-y-4 px-5 py-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="회사명" htmlFor="invite-company" required={!pickedRow}>
            <Input id="invite-company" name="company_name" value={company} onChange={(e) => setCompany(e.target.value)} maxLength={100} autoComplete="organization" required={!pickedRow} />
          </Field>
          <Field label="이메일" htmlFor="invite-email" required>
            <Input id="invite-email" name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" required />
          </Field>
        </div>
        <Field
          label="연결할 광고주"
          htmlFor="invite-advertiser"
          hint={
            pickedRow
              ? `이 광고주의 요청 ${formatNumber(pickedRow.requests)}건, 캠페인 ${formatNumber(pickedRow.campaigns)}개가 광고주 홈에 보여요.`
              : companies.isError
                ? '광고주 목록을 불러오지 못했어요. 자동으로 찾기로 초대할 수 있어요.'
                : '이메일이 같은 광고주, 없으면 회사명이 정확히 같은 광고주 한 곳에 연결해요. 찾지 못하면 새 광고주로 만들어요.'
          }
        >
          <Select id="invite-advertiser" name="advertiser_id" value={picked} onChange={(e) => choose(e.target.value)} disabled={companies.isLoading}>
            <option value="">자동으로 찾기</option>
            {options.map((o) => (
              <option key={o.id} value={o.id} disabled={!!o.has_account}>
                {o.company_name} · {o.contact_name} · 요청 {formatNumber(o.requests)}건{o.has_account ? ' · 계정 있음' : ''}
              </option>
            ))}
          </Select>
        </Field>
        <ErrorAlert error={invite.error} title="초대하지 못했어요" />
        {emailTaken && <p className="text-[13px] text-ink-2">비밀번호를 잊은 광고주라면 아래 목록에서 재설정 링크를 만들어 전달해 주세요.</p>}
        <Button
          type="submit"
          className="h-10"
          loading={invite.isPending}
          success={done}
          icon={<UserPlus className="size-4" />}
          disabled={!email.trim() || (!company.trim() && !pickedRow)}
        >
          초대하기
        </Button>
      </form>
      {result && (
        <div className="border-t border-line px-5 py-4">
          <LinkNotice
            title={result.res.reinvited ? `${result.company} 초대 링크를 새로 만들었어요` : `${result.company} 초대 링크를 만들었어요`}
            path={result.res.path}
            expiresAt={result.res.expires_at}
            draftId={result.res.draft_id}
            kind="초대"
          >
            {result.res.reinvited && <span className="mt-1 block">이전 초대 링크는 이제 열리지 않아요.</span>}
            {linkSentence(result.res) && <span className="mt-1 block">{linkSentence(result.res)}</span>}
          </LinkNotice>
        </div>
      )}
    </Card>
  )
}

/* ── 광고주 계정 목록 ───────────────────────────────────── */

function AccountStatus({ row }: { row: AdvertiserAccount }) {
  if (!row.active) return <Badge tone="slate">사용 중지</Badge>
  if (!row.password_set) return <Badge tone="amber">초대 중</Badge>
  return (
    <Badge tone="green" dot>
      사용 중
    </Badge>
  )
}

type RowLink = { id: number; kind: 'reset'; res: ResetResult } | { id: number; kind: 'reinvite'; res: InviteResult }

function AdvertiserList({ onInvite }: { onInvite: () => void }) {
  const qc = useQueryClient()
  const invalidate = useInvalidateAccounts()
  const [made, setMade] = useState<RowLink | null>(null)
  const q = useQuery({ queryKey: ADV_KEY, queryFn: () => api<{ items: AdvertiserAccount[] }>('/api/admin/advertisers') })
  const toggle = useMutation({
    mutationFn: (row: AdvertiserAccount) => api(`/api/admin/advertisers/${row.id}`, { method: 'PATCH', body: { active: !row.active } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ADV_KEY }),
  })
  // 비밀번호를 정한 계정 → 재설정 링크(24시간), 아직 정하지 않은 계정 → 초대 링크 다시 만들기(7일)
  const link = useMutation({
    mutationFn: async (row: AdvertiserAccount): Promise<RowLink> =>
      row.password_set
        ? { id: row.id, kind: 'reset', res: await api<ResetResult>(`/api/admin/advertisers/${row.id}/reset`, { method: 'POST', body: {} }) }
        : { id: row.id, kind: 'reinvite', res: await api<InviteResult>('/api/admin/advertisers', { method: 'POST', body: { email: row.email } }) },
    onSuccess: (res) => {
      setMade(res)
      invalidate()
    },
  })
  const items = q.data?.items ?? []
  const busy = toggle.isPending || link.isPending
  return (
    <Card className="sf-rise" style={riseStyle(1)}>
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            광고주 계정
            {q.data && <span className="tabular text-[13px] font-normal text-ink-2">{formatNumber(items.length)}개</span>}
          </span>
        }
        description="비밀번호를 잊은 광고주에게는 재설정 링크(24시간)를 만들어 전달해 주세요."
      />
      {q.isLoading ? (
        <LoadingBlock className="px-5" />
      ) : q.isError ? (
        <div className="p-5">
          <ErrorAlert error={q.error} title="광고주 계정을 불러오지 못했어요" onRetry={() => void q.refetch()} />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          compact
          title="아직 초대한 광고주가 없어요"
          action={
            <Button variant="outline" size="sm" onClick={onInvite}>
              광고주 초대하기
            </Button>
          }
        />
      ) : (
        <>
          {(toggle.isError || link.isError) && (
            <div className="space-y-2 px-5 pt-4">
              <ErrorAlert error={toggle.error} title="계정 상태를 바꾸지 못했어요" />
              <ErrorAlert error={link.error} title="링크를 만들지 못했어요" />
            </div>
          )}
          <ul className="divide-y divide-line">
            {items.map((row) => {
              const name = row.company_name ?? row.email
              return (
                <li key={row.id} className="px-5 py-3">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="truncate text-sm font-medium text-ink">{row.company_name ?? '회사명 없음'}</p>
                      <p className="truncate text-[13px] text-ink-2">{row.email}</p>
                      <p className="tabular text-xs text-ink-3">
                        요청 {formatNumber(row.requests)}건 · 캠페인 {formatNumber(row.campaigns)}개
                      </p>
                    </div>
                    <AccountStatus row={row} />
                    <div className="flex flex-wrap items-center gap-2">
                      {row.active ? (
                        <Button
                          size="sm"
                          variant="outline"
                          icon={row.password_set ? <KeyRound className="size-3.5" /> : <RefreshCw className="size-3.5" />}
                          loading={link.isPending && link.variables?.id === row.id}
                          disabled={busy}
                          onClick={() => link.mutate(row)}
                          aria-label={`${name} ${row.password_set ? '비밀번호 재설정 링크 만들기' : '초대 링크 다시 만들기'}`}
                        >
                          {row.password_set ? '재설정 링크 만들기' : '초대 링크 다시 만들기'}
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant={row.active ? 'ghost' : 'outline'}
                        loading={toggle.isPending && toggle.variables?.id === row.id}
                        disabled={busy}
                        onClick={() => toggle.mutate(row)}
                        aria-label={`${name} ${row.active ? '사용 중지하기' : '다시 사용하기'}`}
                      >
                        {row.active ? '사용 중지' : '다시 사용'}
                      </Button>
                    </div>
                  </div>
                  {made?.id === row.id && (
                    <div className="mt-3">
                      {made.kind === 'reset' ? (
                        <LinkNotice title={`${name} 비밀번호 재설정 링크를 만들었어요`} path={made.res.path} expiresAt={made.res.expires_at} draftId={made.res.draft_id} kind="재설정">
                          <span className="mt-1 block">링크에서 새 비밀번호를 저장하기 전까지는 지금 비밀번호도 그대로 쓸 수 있어요.</span>
                        </LinkNotice>
                      ) : (
                        <LinkNotice title={`${name} 초대 링크를 새로 만들었어요`} path={made.res.path} expiresAt={made.res.expires_at} draftId={made.res.draft_id} kind="초대">
                          <span className="mt-1 block">이전 초대 링크는 이제 열리지 않아요.</span>
                        </LinkNotice>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </Card>
  )
}

/* ── 운영자 계정 ───────────────────────────────────────── */

/** 서버 규칙과 같게 둡니다(server/routes/roles.ts 의 password: 8~100자, 데모 비밀번호 금지는 서버가 안내). */
const ADMIN_PASSWORD_MIN = 8

function AddAdminForm() {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [done, flash] = useFlash()
  const create = useMutation({
    mutationFn: (body: { name: string; email: string; password: string }) => api<{ id: number; email: string; name: string }>('/api/admin/admins', { method: 'POST', body }),
    onSuccess: (res) => {
      toast.success(`${res.name} 운영자 계정을 만들었어요`, { description: `${res.email} · 이메일과 비밀번호는 그 운영자에게 직접 전해 주세요.` })
      setName('')
      setEmail('')
      setPassword('')
      flash()
      void qc.invalidateQueries({ queryKey: ADMINS_KEY })
    },
  })
  const tooShort = password.length > 0 && password.length < ADMIN_PASSWORD_MIN
  const ready = !!name.trim() && !!email.trim() && password.length >= ADMIN_PASSWORD_MIN

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!ready || create.isPending) return
    create.mutate({ name: name.trim(), email: email.trim(), password })
  }

  return (
    <form onSubmit={submit} className="space-y-4 border-t border-line px-5 py-4" aria-label="운영자 추가">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="이름" htmlFor="admin-name" required>
          <Input id="admin-name" name="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoComplete="off" required />
        </Field>
        <Field label="이메일" htmlFor="admin-email" required>
          <Input id="admin-email" name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} autoComplete="off" required />
        </Field>
        <Field label="비밀번호" htmlFor="admin-password" required hint="8자 이상" error={tooShort ? '비밀번호를 8자 이상으로 입력해 주세요.' : undefined}>
          <Input
            id="admin-password"
            name="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            maxLength={100}
            autoComplete="new-password"
            invalid={tooShort}
            required
          />
        </Field>
      </div>
      <ErrorAlert error={create.error} title="운영자 계정을 만들지 못했어요" />
      <Button type="submit" className="h-10" loading={create.isPending} success={done} icon={<UserPlus className="size-4" />} disabled={!ready}>
        운영자 추가
      </Button>
    </form>
  )
}

function AdminList() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ADMINS_KEY, queryFn: () => api<{ items: AdminAccount[]; current: { id: number } | null }>('/api/admin/admins') })
  const toggle = useMutation({
    mutationFn: (row: AdminAccount) => api(`/api/admin/admins/${row.id}`, { method: 'PATCH', body: { active: !row.active } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ADMINS_KEY }),
  })
  const items = q.data?.items ?? []
  const currentId = q.data?.current?.id ?? null
  return (
    <Card className="sf-rise" style={riseStyle(2)}>
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            운영자 계정
            {q.data && <span className="tabular text-[13px] font-normal text-ink-2">{formatNumber(items.length)}개</span>}
          </span>
        }
        description="직원마다 이메일로 로그인하는 운영자 계정을 만들 수 있어요. 공용 운영자 비밀번호로도 로그인할 수 있어요. 사용 중지하면 그 운영자는 바로 로그아웃돼요."
      />
      {q.isLoading ? (
        <LoadingBlock className="px-5" />
      ) : q.isError ? (
        <div className="p-5">
          <ErrorAlert error={q.error} title="운영자 계정을 불러오지 못했어요" onRetry={() => void q.refetch()} />
        </div>
      ) : items.length === 0 ? (
        <p className="px-5 py-4 text-[13px] text-ink-2">이메일로 로그인하는 운영자 계정이 없어요. 아래에서 추가할 수 있어요.</p>
      ) : (
        <>
          {toggle.isError && (
            <div className="px-5 pt-4">
              <ErrorAlert error={toggle.error} title="계정 상태를 바꾸지 못했어요" />
            </div>
          )}
          <ul className="divide-y divide-line">
            {items.map((row) => {
              const isMe = row.id === currentId
              return (
                <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="truncate text-sm font-medium text-ink">{row.name}</p>
                    <p className="truncate text-[13px] text-ink-2">{row.email}</p>
                  </div>
                  {row.active ? (
                    <Badge tone="green" dot>
                      사용 중
                    </Badge>
                  ) : (
                    <Badge tone="slate">사용 중지</Badge>
                  )}
                  {isMe ? (
                    <span className="text-[13px] text-ink-2">지금 로그인한 계정</span>
                  ) : (
                    <Button
                      size="sm"
                      variant={row.active ? 'ghost' : 'outline'}
                      loading={toggle.isPending && toggle.variables?.id === row.id}
                      disabled={toggle.isPending}
                      onClick={() => toggle.mutate(row)}
                      aria-label={`${row.name} ${row.active ? '사용 중지하기' : '다시 사용하기'}`}
                    >
                      {row.active ? '사용 중지' : '다시 사용'}
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
      <AddAdminForm />
    </Card>
  )
}

export default function AdvertisersPage() {
  const formRef = useRef<HTMLDivElement>(null)
  return (
    <div className="space-y-6">
      <SettingsHeader />
      <div className="max-w-4xl space-y-6">
        <div ref={formRef}>
          <InviteCard />
        </div>
        <AdvertiserList onInvite={() => formRef.current?.querySelector<HTMLInputElement>('#invite-company')?.focus()} />
        <AdminList />
      </div>
    </div>
  )
}
