/**
 * 인플루언서 가입·로그인·비밀번호 찾기·비밀번호 재설정.
 * 재설정 링크 유효 시간: 비밀번호 찾기로 받은 링크 1시간, 운영팀이 만든 링크 24시간(server/services/accounts.ts 의 *_TTL_MS).
 */
import { useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError, api } from '@/lib/api'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button, LinkButton } from '@/components/ui/button'
import { ErrorAlert, ILLUSTRATIONS, Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'
import { DrawCheck } from '@/components/ui/motion'
import { PrivacyNote } from '@/components/ui/privacy'
import { Card } from '@/components/ui/surface'
import { DemoLoginHint } from '@/features/auth/DemoLoginHint'
import { friendlyError, resetInfluencerCache, safeNext, useInfluencerSession, useShake, withNext } from './parts'

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function AuthCard({
  title,
  purpose,
  onSubmit,
  shakeRef,
  children,
  footer,
}: {
  title: string
  purpose: string
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void
  shakeRef: RefObject<HTMLDivElement | null>
  children: ReactNode
  footer?: ReactNode
}) {
  const inner = (
    <>
      <img src={ILLUSTRATIONS.keyTag} alt="" width={72} height={72} className="size-[72px] object-contain" decoding="async" />
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-ink">{title}</h1>
        <p className="mt-1 text-sm leading-relaxed text-ink-2">{purpose}</p>
      </div>
      {children}
    </>
  )
  return (
    <div className="mx-auto w-full max-w-md px-4 py-10 sm:py-14">
      <div ref={shakeRef}>
        <Card className="sf-rise">
          {onSubmit ? (
            <form noValidate onSubmit={onSubmit} className="space-y-4 p-6">
              {inner}
            </form>
          ) : (
            <div className="space-y-4 p-6">{inner}</div>
          )}
        </Card>
      </div>
      {footer ? <div className="mt-4 text-center text-[13px] leading-relaxed text-ink-2">{footer}</div> : null}
    </div>
  )
}

const footLink = 'font-medium text-link hover:underline pointer-coarse:inline-block pointer-coarse:py-2'

/* ── 로그인 ──────────────────────────────────────────────── */

export function InfluencerLoginPage() {
  usePageTitle('인플루언서 로그인')
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const [shakeRef, shake] = useShake<HTMLDivElement>()
  const [error, setError] = useState<unknown>(null)
  const [fields, setFields] = useState<{ email?: string; password?: string }>({})
  const [pending, setPending] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const busy = useRef(false)
  // 이미 로그인한 인플루언서에게는 로그인 폼 대신 가려던 화면(없으면 내 캠페인)을 엽니다.
  const session = useInfluencerSession({ fresh: true })
  // 이 화면에 온 뒤 새로 읽은 세션으로만 판단합니다(캐시에 남은 '로그인됨'으로 로그인 안내와 왕복하지 않게).
  if (session.isFetchedAfterMount && session.data?.authenticated && !pending) return <Navigate to={next ?? '/influencer/dashboard'} replace />

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy.current) return
    const missing = {
      email: email.trim() ? undefined : '이메일을 입력해 주세요.',
      password: password ? undefined : '비밀번호를 입력해 주세요.',
    }
    setFields(missing)
    if (missing.email || missing.password) {
      setError(null)
      shake()
      return
    }
    busy.current = true
    setPending(true)
    setError(null)
    try {
      await api('/api/influencer/login', { method: 'POST', body: { email, password } })
      resetInfluencerCache(qc, true)
      navigate(next ?? '/influencer/dashboard')
    } catch (err) {
      setError(friendlyError(err))
      shake()
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  return (
    <AuthCard
      title="인플루언서 로그인"
      purpose="신청한 캠페인의 진행 단계와 할 일을 볼 수 있어요."
      onSubmit={onSubmit}
      shakeRef={shakeRef}
      footer={
        <>
          <Link to={withNext('/influencer/register', next)} className={footLink}>
            처음이라면 가입하기
          </Link>
          <span aria-hidden> · </span>
          <Link to="/login" className={footLink}>
            다른 역할로 로그인
          </Link>
        </>
      }
    >
      <Field label="이메일" htmlFor="inf-login-email" error={fields.email}>
        <Input id="inf-login-email" name="email" type="email" autoComplete="email" invalid={!!fields.email} value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field
        label="비밀번호"
        htmlFor="inf-login-password"
        error={fields.password}
        aside={
          <Link to="/influencer/forgot" className="text-[13px] font-medium text-link hover:underline pointer-coarse:inline-block pointer-coarse:py-1">
            비밀번호를 잊었어요
          </Link>
        }
      >
        <Input id="inf-login-password" name="password" type="password" autoComplete="current-password" invalid={!!fields.password} value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <ErrorAlert error={error} title="로그인하지 못했어요" />
      <Button type="submit" className="w-full" loading={pending}>
        로그인
      </Button>
      <DemoLoginHint
        role="influencer"
        onFill={(d) => {
          setEmail(d.email)
          setPassword(d.password)
          setFields({})
          setError(null)
        }}
      />
    </AuthCard>
  )
}

/* ── 가입 ────────────────────────────────────────────────── */

export function InfluencerRegisterPage() {
  usePageTitle('인플루언서 가입')
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const [shakeRef, shake] = useShake<HTMLDivElement>()
  const [error, setError] = useState<unknown>(null)
  const [fields, setFields] = useState<{ email?: string; password?: string }>({})
  const [pending, setPending] = useState(false)
  const busy = useRef(false)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy.current) return
    const data = new FormData(e.currentTarget)
    const email = String(data.get('email') ?? '').trim()
    const password = String(data.get('password') ?? '')
    const problems = {
      email: !email ? '이메일을 입력해 주세요.' : EMAIL_SHAPE.test(email) ? undefined : '이메일 형식을 확인해 주세요. 예: name@example.com',
      password: password.length >= 8 ? undefined : '비밀번호를 8자 이상으로 입력해 주세요.',
    }
    setFields(problems)
    if (problems.email || problems.password) {
      setError(null)
      shake()
      return
    }
    busy.current = true
    setPending(true)
    setError(null)
    try {
      await api('/api/influencer/register', {
        method: 'POST',
        body: { email: data.get('email'), password, handle: data.get('handle'), display_name: data.get('display_name') },
      })
      resetInfluencerCache(qc, true)
      navigate(next ?? '/influencer/me')
    } catch (err) {
      setError(friendlyError(err))
      shake()
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  return (
    <AuthCard
      title="인플루언서 가입"
      purpose="가입하면 모집 캠페인에 신청할 수 있어요."
      onSubmit={onSubmit}
      shakeRef={shakeRef}
      footer={
        <Link to={withNext('/influencer/login', next)} className={footLink}>
          이미 계정이 있으면 로그인
        </Link>
      }
    >
      <Field label="이름" htmlFor="inf-register-name">
        <Input id="inf-register-name" name="display_name" autoComplete="name" maxLength={50} />
      </Field>
      <Field label="채널 아이디" htmlFor="inf-register-handle" hint="@를 붙여 적어 주세요. 예: @simfle.kr">
        <Input id="inf-register-handle" name="handle" autoComplete="username" maxLength={80} />
      </Field>
      <Field label="이메일" htmlFor="inf-register-email" required error={fields.email}>
        <Input id="inf-register-email" name="email" type="email" autoComplete="email" invalid={!!fields.email} />
      </Field>
      <Field label="비밀번호" htmlFor="inf-register-password" required hint="8자 이상" error={fields.password}>
        <Input id="inf-register-password" name="password" type="password" autoComplete="new-password" invalid={!!fields.password} />
      </Field>
      <PrivacyNote>입력한 이름, 채널 아이디, 이메일은 캠페인 안내와 진행에만 써요.</PrivacyNote>
      <ErrorAlert error={error} title="가입하지 못했어요" />
      <Button type="submit" className="w-full" loading={pending}>
        가입하기
      </Button>
    </AuthCard>
  )
}

/* ── 비밀번호 재설정 ─────────────────────────────────────── */

const RESET_EXPIRED_MESSAGE = '재설정 링크가 만료됐거나 이미 썼어요. 비밀번호 찾기에서 새 링크를 받거나 운영팀에 요청해 주세요.'

export function InfluencerResetPage() {
  usePageTitle('비밀번호 재설정')
  const { token = '' } = useParams()
  const [shakeRef, shake] = useShake<HTMLDivElement>()
  const [done, setDone] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [expired, setExpired] = useState(false)
  const [problem, setProblem] = useState<string>()
  const [pending, setPending] = useState(false)
  const busy = useRef(false)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy.current) return
    const password = String(new FormData(e.currentTarget).get('password') ?? '')
    if (password.length < 8) {
      setProblem('비밀번호를 8자 이상으로 입력해 주세요.')
      setError(null)
      shake()
      return
    }
    setProblem(undefined)
    busy.current = true
    setPending(true)
    setError(null)
    try {
      await api('/api/influencer/password/reset', { method: 'POST', body: { token, password } })
      setDone(true)
    } catch (err) {
      setExpired(err instanceof ApiError && err.code === 'RESET_EXPIRED')
      setError(friendlyError(err, { RESET_EXPIRED: RESET_EXPIRED_MESSAGE }))
      shake()
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  if (done) {
    return (
      <AuthCard title="비밀번호 재설정" purpose="새 비밀번호로 로그인할 수 있어요." shakeRef={shakeRef}>
        <p role="status" className="inline-flex items-center gap-1.5 text-sm font-medium text-ink">
          <DrawCheck className="text-status-success" />
          비밀번호를 바꿨어요
        </p>
        <LinkButton variant="primary" to="/influencer/login" className="w-full">
          로그인
        </LinkButton>
      </AuthCard>
    )
  }

  return (
    <AuthCard
      title="비밀번호 재설정"
      purpose="새 비밀번호를 정해 주세요. 재설정 링크는 비밀번호 찾기로 받았으면 1시간, 운영팀에게 받았으면 24시간 동안 한 번만 쓸 수 있어요."
      onSubmit={onSubmit}
      shakeRef={shakeRef}
    >
      <Field label="새 비밀번호" htmlFor="inf-reset-password" hint="8자 이상" error={problem}>
        <Input id="inf-reset-password" name="password" type="password" autoComplete="new-password" invalid={!!problem} />
      </Field>
      <ErrorAlert error={error} title="비밀번호를 바꾸지 못했어요" />
      {/* 만료·사용한 링크는 다시 눌러도 바뀌지 않으므로 저장 버튼 대신 새 링크 받기를 둡니다. */}
      {expired ? (
        <LinkButton variant="primary" to="/influencer/forgot" className="w-full">
          비밀번호 찾기에서 새 링크 받기
        </LinkButton>
      ) : (
        <Button type="submit" className="w-full" loading={pending}>
          비밀번호 바꾸기
        </Button>
      )}
    </AuthCard>
  )
}

/* ── 비밀번호 찾기 ───────────────────────────────────────── */

/**
 * 이메일을 받아 재설정 링크(1시간)를 보냅니다. 결과 문구는 가입 여부를 드러내지 않습니다(서버 응답도 계정 유무와 관계없이 같음).
 * 메일이 데모 모드(mail_mode: demo)면 서버는 링크를 만들어 데모 발송함에만 남기고 실제로 보내지 않으므로, 그 사실과 다른 방법(운영팀 요청)을 안내합니다.
 */
export function InfluencerForgotPage() {
  usePageTitle('비밀번호 찾기')
  const [shakeRef, shake] = useShake<HTMLDivElement>()
  const [sent, setSent] = useState<{ mail_mode: 'demo' | 'smtp' } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [problem, setProblem] = useState<string>()
  const [pending, setPending] = useState(false)
  const busy = useRef(false)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy.current) return
    const email = String(new FormData(e.currentTarget).get('email') ?? '').trim()
    const issue = !email ? '이메일을 입력해 주세요.' : EMAIL_SHAPE.test(email) ? undefined : '이메일 형식을 확인해 주세요. 예: name@example.com'
    setProblem(issue)
    if (issue) {
      setError(null)
      shake()
      return
    }
    busy.current = true
    setPending(true)
    setError(null)
    try {
      setSent(await api<{ mail_mode: 'demo' | 'smtp' }>('/api/influencer/password/forgot', { method: 'POST', body: { email } }))
    } catch (err) {
      setError(friendlyError(err))
      shake()
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  const backToLogin = (
    <Link to="/influencer/login" className={footLink}>
      로그인으로 돌아가기
    </Link>
  )

  if (sent) {
    const demo = sent.mail_mode !== 'smtp'
    return (
      <AuthCard title="비밀번호 찾기" purpose="재설정 링크는 1시간 동안 한 번만 쓸 수 있어요." shakeRef={shakeRef} footer={backToLogin}>
        <p role="status" className="inline-flex items-center gap-1.5 text-sm font-medium text-ink">
          <DrawCheck className="text-status-success" />
          {demo ? '가입한 이메일이면 재설정 링크를 만들었어요.' : '가입한 이메일이면 재설정 링크를 보냈어요.'}
        </p>
        {demo ? (
          <Notice tone="demo" title="지금은 메일이 실제로 나가지 않아요">
            메일 데모 모드라 링크가 담긴 메일은 서버의 데모 발송함에만 남아요. 운영팀에 비밀번호 재설정 링크를 요청해 주세요.
          </Notice>
        ) : (
          <p className="text-[13px] leading-relaxed text-ink-2">메일이 오지 않으면 스팸함을 확인하거나, 운영팀에 비밀번호 재설정 링크를 요청해 주세요.</p>
        )}
      </AuthCard>
    )
  }

  return (
    <AuthCard
      title="비밀번호 찾기"
      purpose="가입한 이메일을 적으면 비밀번호 재설정 링크를 보내 드려요."
      onSubmit={onSubmit}
      shakeRef={shakeRef}
      footer={backToLogin}
    >
      <Field label="이메일" htmlFor="inf-forgot-email" error={problem}>
        <Input id="inf-forgot-email" name="email" type="email" autoComplete="email" invalid={!!problem} />
      </Field>
      <ErrorAlert error={error} title="재설정 링크를 보내지 못했어요" />
      <Button type="submit" className="w-full" loading={pending}>
        재설정 링크 받기
      </Button>
    </AuthCard>
  )
}
