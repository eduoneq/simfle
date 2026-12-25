/** 광고주 로그인·광고주 홈·계정 정보·초대 수락. 캠페인 화면은 ClientCampaignPage.tsx */
import { useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Check, Copy, FileCheck2, Plus, Truck, UserCheck, type LucideIcon } from 'lucide-react'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatDate } from '@/lib/format'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button, LinkButton } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/form'
import { EmptyState, ErrorAlert, ILLUSTRATIONS, LoadingBlock, Skeleton } from '@/components/ui/feedback'
import { CountUp, riseStyle, useFlash } from '@/components/ui/motion'
import { Badge, Card } from '@/components/ui/surface'
import { RequestStatusBadge } from '@/components/status'
import { PUBLIC_SESSION_KEY } from '@/components/layout/PublicLayout'
import { DemoLoginHint } from '@/features/auth/DemoLoginHint'
import { ClientQueryState, campaignTodos, clientCampaignKey, copyTrackLink, fetchClientCampaign, useClientDash } from './clientData'

export { ClientCampaignPage } from './ClientCampaignPage'

/** 로그인 뒤 돌아갈 광고주 화면(/client/… 안에서만 — 다른 사이트로 보내는 열린 리다이렉트 방지) */
function safeClientPath(value: unknown): string {
  if (typeof value !== 'string' || !/^\/client\/(?!login)[A-Za-z0-9/_?=&%.-]*$/.test(value) || value.startsWith('//')) return '/client/dashboard'
  return value
}

/** 실패했을 때 한 번 흔들기(같은 실패가 반복돼도 매번 다시 흔듭니다) */
function shake(el: HTMLElement | null) {
  if (!el) return
  el.classList.remove('sf-shake')
  void el.offsetWidth
  el.classList.add('sf-shake')
}

/* ── 로그인 ─────────────────────────────────────────────── */

export function ClientLoginPage() {
  usePageTitle('광고주 로그인')
  const navigate = useNavigate()
  const location = useLocation()
  const qc = useQueryClient()
  const state = location.state as { from?: unknown; expired?: boolean } | null
  const from = safeClientPath(state?.from)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fields, setFields] = useState<{ email?: string; password?: string }>({})
  const formRef = useRef<HTMLFormElement>(null)
  // 이미 로그인한 광고주에게는 로그인 폼 대신 광고주 홈(또는 보던 화면)을 엽니다. 머리글과 같은 쿼리 키라 요청은 한 번만 나갑니다.
  const session = useQuery({
    queryKey: [...PUBLIC_SESSION_KEY, 'client'],
    queryFn: () => api<{ authenticated: boolean }>('/api/client/session'),
    staleTime: 30_000,
    // 머리글이 먼저 읽어 둔 값이 있어도 이 화면을 열 때 한 번 새로 읽습니다(아래 isFetchedAfterMount 판단용).
    refetchOnMount: 'always',
  })
  const login = useMutation({
    mutationFn: () => api('/api/client/login', { method: 'POST', body: { email, password } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: PUBLIC_SESSION_KEY })
      navigate(from, { replace: true })
    },
    onError: () => shake(formRef.current),
  })
  // 이 화면에 온 뒤 새로 읽은 세션으로만 판단합니다 — 30초 캐시에 남은 '로그인됨'으로 보냈다가 401로 되돌아오는 왕복을 막습니다.
  if (session.isFetchedAfterMount && session.data?.authenticated && !login.isPending) return <Navigate to={from} replace />

  /** 브라우저 기본 말풍선 대신 칸 아래 한국어 안내 + 첫 오류 칸으로 이동(인플루언서 로그인과 같은 방식) */
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (login.isPending) return
    const missing = {
      email: email.trim() ? undefined : '이메일을 입력해 주세요.',
      password: password ? undefined : '비밀번호를 입력해 주세요.',
    }
    setFields(missing)
    if (missing.email || missing.password) {
      login.reset()
      document.getElementById(missing.email ? 'client-login-email' : 'client-login-password')?.focus()
      shake(formRef.current)
      return
    }
    login.mutate()
  }

  return (
    <div className="mx-auto w-full max-w-sm px-4 py-10 sm:py-14">
      <img src={ILLUSTRATIONS.keyTag} alt="" width={88} height={88} className="sf-rise size-[88px] object-contain" decoding="async" />
      <h1 className="sf-rise mt-4 text-2xl font-semibold tracking-tight text-ink" style={riseStyle(1)}>
        광고주 로그인
      </h1>
      <p className="sf-rise mt-1 text-[14px] leading-relaxed text-ink-2" style={riseStyle(1)}>
        초대 메일로 만든 계정으로 들어와요. 계정이 없으면 캠페인 요청부터 보내 주세요.
      </p>
      {state?.expired && (
        <p role="status" className="mt-3 rounded-xl bg-surface px-3 py-2 text-[13px] text-ink-2">
          로그인이 필요한 화면이에요. 로그인하면 보던 화면으로 돌아가요.
        </p>
      )}
      <form ref={formRef} noValidate className="sf-rise mt-6 space-y-4" style={riseStyle(2)} onSubmit={onSubmit}>
        <Field label="이메일" htmlFor="client-login-email" error={fields.email}>
          <Input
            id="client-login-email"
            name="email"
            type="email"
            autoComplete="username"
            placeholder="name@company.com"
            invalid={!!fields.email}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              if (fields.email) setFields((f) => ({ ...f, email: undefined }))
            }}
          />
        </Field>
        <Field label="비밀번호" htmlFor="client-login-password" error={fields.password}>
          <Input
            id="client-login-password"
            name="password"
            type="password"
            autoComplete="current-password"
            invalid={!!fields.password}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value)
              if (fields.password) setFields((f) => ({ ...f, password: undefined }))
            }}
          />
        </Field>
        <ErrorAlert error={login.error} title="로그인하지 못했어요" />
        <Button type="submit" size="lg" loading={login.isPending} className="w-full">
          로그인
        </Button>
      </form>
      <div className="mt-4">
        <DemoLoginHint
          role="client"
          onFill={(d) => {
            setEmail(d.email)
            setPassword(d.password)
            setFields({})
            login.reset()
          }}
        />
      </div>
      <p className="mt-4 text-[13px] leading-relaxed text-ink-2">비밀번호를 잊었다면 운영팀에 비밀번호 재설정 링크를 요청해 주세요.</p>
      <p className="mt-6 flex flex-wrap gap-x-4 gap-y-2 text-[13px]">
        <Link to="/apply" className="inline-flex items-center font-medium text-ink no-underline hover:underline pointer-coarse:min-h-10">
          캠페인 요청하기
        </Link>
        <Link to="/login" className="inline-flex items-center text-ink-2 no-underline hover:text-ink hover:underline pointer-coarse:min-h-10">
          다른 계정으로 로그인
        </Link>
      </p>
    </div>
  )
}

/* ── 비밀번호 정하기(초대 링크·비밀번호 재설정 링크 공용) ─────────
 * 운영자가 만든 초대 링크(7일)와 재설정 링크(24시간)가 같은 화면을 씁니다(server/services/accounts.ts acceptAdvertiserInvite).
 */

export function ClientInvitePage() {
  usePageTitle('비밀번호 정하기')
  const { token = '' } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [password, setPassword] = useState('')
  const [problem, setProblem] = useState<string>()
  const accept = useMutation({
    mutationFn: () => api('/api/client/invite', { method: 'POST', body: { token, password } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: PUBLIC_SESSION_KEY })
      navigate('/client/dashboard')
    },
  })
  return (
    <div className="mx-auto w-full max-w-sm px-4 py-10 sm:py-14">
      <img src={ILLUSTRATIONS.keyTag} alt="" width={88} height={88} className="sf-rise size-[88px] object-contain" decoding="async" />
      <h1 className="mt-4 text-2xl font-semibold tracking-tight text-ink">비밀번호 정하기</h1>
      <p className="mt-1 text-[14px] leading-relaxed text-ink-2">
        광고주 계정에서 쓸 비밀번호를 정해 주세요. 초대 링크는 7일, 비밀번호 재설정 링크는 24시간 동안 한 번만 쓸 수 있어요.
      </p>
      <form
        noValidate
        className="mt-6 space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (accept.isPending) return
          if (password.length < 8) {
            setProblem(password ? '비밀번호를 8자 이상으로 입력해 주세요.' : '비밀번호를 입력해 주세요.')
            document.getElementById('client-invite-password')?.focus()
            return
          }
          setProblem(undefined)
          accept.mutate()
        }}
      >
        <Field label="새 비밀번호" htmlFor="client-invite-password" hint="8자 이상" error={problem}>
          <Input
            id="client-invite-password"
            name="password"
            type="password"
            autoComplete="new-password"
            invalid={!!problem}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value)
              if (problem) setProblem(undefined)
            }}
          />
        </Field>
        <ErrorAlert error={accept.error} title="저장하지 못했어요" />
        <Button type="submit" size="lg" loading={accept.isPending} className="w-full">
          비밀번호 저장
        </Button>
      </form>
    </div>
  )
}

/* ── 광고주 홈 ──────────────────────────────────────────── */

interface MetricCard {
  key: string
  label: string
  value: number | null
}
interface MetricsResponse {
  has_data: boolean
  message?: string
  cards: MetricCard[]
  sources?: string[]
  /** 집계한 날짜 범위(YYYY-MM-DD). 서버가 내려 주지 않으면 기간 표시를 숨깁니다. */
  period?: { from: string; to: string } | null
  meta: string
  cafe24: string
}

/** 출처 배지 — 성과 화면의 넣는 방법 이름과 같게('CSV 올리기 | 직접 입력') */
const SOURCE_LABEL: Record<string, string> = { csv: 'CSV', manual: '직접 입력', meta_api: 'Meta' }
const METRIC_LABEL: Record<string, string> = { spend: '지출', roas: 'ROAS', cpc: '클릭당 비용', cost_per_result: '결과당 비용', purchases: '구매 수' }

/** 카드별 단위 — 금액은 원(정수로 반올림), ROAS는 배(소수 둘째 자리까지), 구매 수는 건 */
const METRIC_UNIT: Record<string, 'won' | 'times' | 'count'> = { spend: 'won', cpc: 'won', cost_per_result: 'won', roas: 'times', purchases: 'count' }
const UNIT_TEXT = { won: '원', times: '배', count: '건' } as const

const formatMetric = (key: string) => (n: number) =>
  METRIC_UNIT[key] === 'times' ? n.toLocaleString('ko-KR', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) : Math.round(n).toLocaleString('ko-KR')

/** 'YYYY-MM-DD' 두 개를 'YYYY.MM.DD~MM.DD 기준'으로(해가 다르면 뒤에도 연도, 하루면 한 날짜만). 형식이 다르면 숨깁니다. */
function periodText(period: MetricsResponse['period']): string | null {
  const parse = (s: string | undefined) => /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? '')
  const from = parse(period?.from)
  const to = parse(period?.to)
  if (!from || !to) return null
  const start = `${from[1]}.${from[2]}.${from[3]}`
  if (period!.from === period!.to) return `${start} 기준`
  const end = from[1] === to[1] ? `${to[2]}.${to[3]}` : `${to[1]}.${to[2]}.${to[3]}`
  return `${start}~${end} 기준`
}

interface TodoRow {
  key: string
  icon: LucideIcon
  label: string
  count: number
  unit: string
  campaign: string
  to: string
  action: string
}

export function ClientDashboardPage() {
  // 인플루언서의 '내 캠페인'과 탭 제목이 겹치지 않게 '광고주 홈'(머리글 링크·제목도 같은 이름)
  usePageTitle('광고주 홈')
  const dash = useClientDash()
  const metrics = useQuery({ queryKey: ['client-metrics'], queryFn: () => api<MetricsResponse>('/api/client/metrics') })
  const requests = dash.data?.requests ?? []
  const campaigns = requests.filter((r): r is typeof r & { campaign_id: number } => r.campaign_id != null)
  const campaignQueries = useQueries({
    queries: campaigns.map((r) => ({ queryKey: clientCampaignKey(r.campaign_id), queryFn: () => fetchClientCampaign(r.campaign_id) })),
  })
  const todosLoading = dash.isLoading || campaignQueries.some((q) => q.isLoading)

  const todos: TodoRow[] = []
  campaigns.forEach((r, i) => {
    const t = campaignTodos(campaignQueries[i]?.data)
    const base = `/client/campaigns/${r.campaign_id}`
    if (t.select) todos.push({ key: `s${r.id}`, icon: UserCheck, label: '선정할 신청자', count: t.select, unit: '명', campaign: r.product_name, to: `${base}?view=select`, action: '선정하기' })
    if (t.ship) todos.push({ key: `t${r.id}`, icon: Truck, label: '송장을 넣을 배송', count: t.ship, unit: '건', campaign: r.product_name, to: `${base}?view=ship`, action: '송장 입력' })
    if (t.posts) todos.push({ key: `p${r.id}`, icon: FileCheck2, label: '확인할 게시물', count: t.posts, unit: '건', campaign: r.product_name, to: `${base}?view=posts`, action: '게시물 확인' })
  })

  if (dash.isLoading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <LoadingBlock />
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-5xl space-y-10 px-4 py-8 sm:px-6 sm:py-10">
      <header className="sf-rise flex flex-wrap items-end justify-between gap-4" style={riseStyle(0)}>
        <div className="min-w-0">
          <h1 className="text-[26px] font-semibold tracking-tight text-ink">광고주 홈</h1>
          <p className="mt-1 text-[14px] text-ink-2">요청한 캠페인의 진행과 광고 성과를 한곳에서 봐요.</p>
        </div>
        <div className="flex items-center gap-2">
          <LinkButton to="/client/mypage" variant="ghost">
            계정 정보
          </LinkButton>
          <LinkButton to="/apply" variant="primary" icon={<Plus className="size-4" />}>
            새 캠페인 요청
          </LinkButton>
        </div>
      </header>

      <ClientQueryState error={dash.error} onRetry={() => dash.refetch()} />

      {/* 지금 하실 일 — 0건인 줄은 숨깁니다 */}
      <section aria-labelledby="todo-title" className="sf-rise space-y-3" style={riseStyle(1)}>
        <h2 id="todo-title" className="text-[17px] font-semibold text-ink">
          지금 하실 일
        </h2>
        {todosLoading ? (
          <div className="space-y-2" aria-hidden>
            <Skeleton className="h-16 rounded-2xl" />
          </div>
        ) : todos.length > 0 ? (
          <Card>
            <ul className="divide-y divide-line">
              {todos.map((t) => (
                <li key={t.key} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface text-ink-2" aria-hidden>
                    <t.icon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-medium text-ink">
                      {t.label}{' '}
                      <span className="text-brand-700">
                        <CountUp value={t.count} />
                        {t.unit}
                      </span>
                    </p>
                    <p className="truncate text-[13px] text-ink-2">{t.campaign}</p>
                  </div>
                  <LinkButton to={t.to} size="sm" variant="secondary" icon={<ArrowRight className="size-3.5" />} className="flex-row-reverse">
                    {t.action}
                  </LinkButton>
                </li>
              ))}
            </ul>
          </Card>
        ) : (
          <p className="flex items-center gap-2 rounded-2xl border border-line bg-white px-4 py-4 text-[14px] text-ink-2 sm:px-5">
            <Check className="size-4 shrink-0 text-status-success" aria-hidden />
            {campaigns.length > 0 ? '지금 하실 일은 없어요. 신청자·송장·게시물이 생기면 여기에 보여요.' : '캠페인이 수락되면 신청자 선정과 송장 입력이 여기에 보여요.'}
          </p>
        )}
      </section>

      {/* 요청한 캠페인 */}
      <section aria-labelledby="requests-title" className="sf-rise space-y-3" style={riseStyle(2)}>
        <h2 id="requests-title" className="text-[17px] font-semibold text-ink">
          요청한 캠페인
        </h2>
        {!dash.isError && requests.length === 0 ? (
          <Card>
            <EmptyState
              compact
              illustration="clipboardList"
              title="아직 요청한 캠페인이 없어요"
              description="제품과 예산을 보내면 운영팀이 검토하고 여기에서 진행을 볼 수 있어요."
              action={
                <LinkButton to="/apply" variant="outline">
                  캠페인 요청하기
                </LinkButton>
              }
            />
          </Card>
        ) : (
          <Card>
            <ul className="divide-y divide-line">
              {requests.map((row) => (
                <li key={row.id} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-ink">{row.product_name}</p>
                      <RequestStatusBadge status={row.status} />
                    </div>
                    {row.rejection_reason && <p className="mt-1 text-[13px] leading-relaxed text-ink-2">반려 사유: {row.rejection_reason}</p>}
                    {row.created_at && <p className="mt-0.5 text-xs text-ink-3">요청 {formatDate(row.created_at)}</p>}
                  </div>
                  {/* 들어가는 곳은 하나: 캠페인이 열렸으면 캠페인 화면, 아직이면(검토 중·반려) 진행 현황. 진행 현황 링크는 남과 나눌 때 복사만 */}
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {row.campaign_id != null ? (
                      <>
                        <LinkButton to={`/client/campaigns/${row.campaign_id}`} size="sm" variant="outline">
                          캠페인 보기
                        </LinkButton>
                        <CopyTrackButton token={row.tracking_token} />
                      </>
                    ) : (
                      <LinkButton to={`/track/${row.tracking_token}`} size="sm" variant="outline">
                        진행 현황 보기
                      </LinkButton>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>

      {/* 성과 — 운영팀이 넣은 값만, 없으면 비워 둡니다 */}
      <section aria-labelledby="metrics-title" className="sf-rise space-y-3" style={riseStyle(3)}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="metrics-title" className="text-[17px] font-semibold text-ink">
            광고 성과
          </h2>
          {metrics.data?.has_data && periodText(metrics.data.period) && <span className="tabular text-[13px] text-ink-2">{periodText(metrics.data.period)}</span>}
          {metrics.data?.has_data &&
            metrics.data.sources?.map((s) => (
              <Badge key={s} tone="neutral">
                {SOURCE_LABEL[s] ?? '기타'}
              </Badge>
            ))}
        </div>
        <ClientQueryState error={metrics.error} onRetry={() => metrics.refetch()} />
        <Card>
          {metrics.isLoading ? (
            <div className="p-5" aria-hidden>
              <Skeleton className="h-16" />
            </div>
          ) : metrics.data?.has_data ? (
            // 390px 2열에서 카드 수가 홀수면 마지막 카드가 두 칸을 씁니다(오른쪽에 빈 회색 칸이 남지 않게).
            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-t-2xl bg-line sm:grid-cols-5">
              {metrics.data.cards.map((card) => (
                <div key={card.key} className="bg-white px-4 py-4 max-sm:last:odd:col-span-2 sm:px-5">
                  <dt className="text-[13px] text-ink-2">{METRIC_LABEL[card.key] ?? card.label}</dt>
                  <dd className="tabular mt-1 text-[24px] font-semibold leading-none tracking-tight text-ink">
                    {card.value == null ? (
                      <span className="text-ink-3">—</span>
                    ) : (
                      <>
                        <CountUp value={card.value} format={formatMetric(card.key)} />
                        {/* 작은 단위 글자에는 음수 자간을 물려주지 않습니다(docs/SIMFLE_UI.md 3장) */}
                        {METRIC_UNIT[card.key] && <span className="ml-0.5 text-[14px] font-medium tracking-normal text-ink-2">{UNIT_TEXT[METRIC_UNIT[card.key]]}</span>}
                      </>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          ) : metrics.data ? (
            <p className="px-4 py-5 text-[14px] text-ink-2 sm:px-5">아직 들어온 성과 숫자가 없어요.</p>
          ) : null}
          {metrics.data?.has_data && <p className="px-4 pt-3 text-xs text-ink-3 sm:px-5">운영팀이 넣은 값이에요. Meta에서 자동으로 가져온 값은 아니에요.</p>}
          <ul className={cn('divide-y divide-line', metrics.data?.has_data ? 'mt-3 border-t border-line' : 'border-t border-line')}>
            <IntegrationRow name="Meta 광고" status={metrics.data?.meta ?? '연동 필요'} />
            <IntegrationRow name="카페24 매출" status={metrics.data?.cafe24 ?? '연동 필요'} />
          </ul>
        </Card>
      </section>
    </div>
  )
}

/** 연동 줄 — 이름 + 상태 배지 + (연동 전이면) 표준 문구 한 줄(docs/SIMFLE_UI.md 9장) */
function IntegrationRow({ name, status }: { name: string; status: string }) {
  const pending = status.includes('필요')
  return (
    <li className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:gap-3 sm:px-5">
      <span className="flex shrink-0 items-center gap-2 sm:w-40">
        <span className="text-[14px] font-medium text-ink">{name}</span>
        <Badge tone={pending ? 'amber' : 'green'}>{status}</Badge>
      </span>
      {pending && <span className="text-[13px] leading-relaxed text-ink-2">운영팀이 연결 중이에요.</span>}
    </li>
  )
}

function CopyTrackButton({ token }: { token: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      size="sm"
      variant="ghost"
      title="로그인 없이 진행 단계만 볼 수 있는 링크예요. 함께 일하는 분께 보낼 때 써요."
      icon={copied ? <Check className="size-3.5 text-status-success" /> : <Copy className="size-3.5" />}
      onClick={async () => {
        if (await copyTrackLink(token)) {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 2000)
        }
      }}
    >
      {copied ? '복사했어요' : '진행 현황 링크 복사'}
    </Button>
  )
}

/* ── 계정 정보 ─────────────────────────────────────────── */

/** maxLength 는 서버 검사(server/routes/roles.ts PATCH /api/client/me 의 .max)와 같은 값 — 서버 한도 오류가 화면에 뜨지 않게 입력 단계에서 막습니다. */
const PROFILE_FIELDS = [
  { name: 'company_name', label: '회사·브랜드명', autoComplete: 'organization', maxLength: 100 },
  { name: 'contact_name', label: '담당자 이름', autoComplete: 'name', maxLength: 50 },
  { name: 'phone', label: '연락처', autoComplete: 'tel', type: 'tel', maxLength: 20 },
  { name: 'business_number', label: '사업자등록번호', autoComplete: 'off', maxLength: 20 },
  { name: 'tax_email', label: '세금계산서 받을 메일', autoComplete: 'email', type: 'email', maxLength: 200 },
] as const

export function ClientMyPage() {
  usePageTitle('계정 정보')
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['client-me'], queryFn: () => api<Record<string, string | null>>('/api/client/me') })
  const [done, flash] = useFlash()
  const save = useMutation({
    mutationFn: (body: Record<string, string>) => api<Record<string, string | null>>('/api/client/me', { method: 'PATCH', body }),
    onSuccess: (data) => {
      if (data && typeof data === 'object') qc.setQueryData(['client-me'], (prev: Record<string, string | null> | undefined) => ({ ...prev, ...data }))
      void qc.invalidateQueries({ queryKey: ['client-me'] })
      flash()
    },
  })
  if (q.error) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <ClientQueryState error={q.error} onRetry={() => q.refetch()} />
      </div>
    )
  }
  if (!q.data) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <LoadingBlock />
      </div>
    )
  }
  const d = q.data
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const body: Record<string, string> = {}
    for (const f of PROFILE_FIELDS) body[f.name] = String(data.get(f.name) ?? '')
    save.mutate(body)
  }
  return (
    // 바깥 폭은 머리글과 같게(왼쪽 기준선 통일), 폼 열만 좁게
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
      <div className="max-w-xl">
        <LinkButton to="/client/dashboard" variant="ghost" size="sm" icon={<ArrowLeft className="size-3.5" />} className="-ml-2">
          광고주 홈
        </LinkButton>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">계정 정보</h1>
        {d.email && <p className="mt-1 text-[14px] text-ink-2">로그인 메일 {d.email}</p>}
        <form noValidate className="sf-rise mt-6 space-y-4" style={riseStyle(1)} onSubmit={onSubmit}>
          <Card className="space-y-4 p-5">
            {PROFILE_FIELDS.map((f) => (
              <Field key={f.name} label={f.label} htmlFor={`client-me-${f.name}`}>
                <Input id={`client-me-${f.name}`} name={f.name} type={'type' in f ? f.type : 'text'} autoComplete={f.autoComplete} maxLength={f.maxLength} defaultValue={d[f.name] ?? ''} />
              </Field>
            ))}
          </Card>
          <ErrorAlert error={save.error} title="저장하지 못했어요" />
          <div className="flex items-center gap-3">
            <Button type="submit" loading={save.isPending} success={done}>
              저장
            </Button>
            {done && (
              <span role="status" className="text-[13px] text-ink-2">
                저장했어요
              </span>
            )}
          </div>
        </form>
      </div>
    </div>
  )
}
