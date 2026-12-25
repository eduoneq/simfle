/**
 * 운영자 로그인 (/admin/login) — 공용 운영 비밀번호 또는 운영자 계정(이메일)으로 들어갑니다.
 * 실패하면 카드가 한 번 흔들리고(sf-shake) 무엇이 안 됐는지 바로 아래에 보입니다.
 */
import { useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { LogIn } from 'lucide-react'
import type { SessionInfo } from '../../../shared/types'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { safeAdminPath } from '@/lib/url'
import { queryKeys, useSession } from '@/lib/session'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/form'
import { ErrorAlert, ILLUSTRATIONS, LoadingBlock } from '@/components/ui/feedback'
import { HelpButton } from '@/components/layout/HelpButton'
import { Logo } from '@/components/layout/Logo'

export default function LoginPage() {
  usePageTitle('운영자 로그인')
  // 기본은 공용 운영 비밀번호(예전과 같음). "운영자 계정으로 로그인"을 누르면 이메일 칸이 생깁니다.
  const [useAccount, setUseAccount] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [shake, setShake] = useState(false)
  const { data: session, isLoading } = useSession()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()
  // 콘솔 안 주소(/admin…)로만 돌아갑니다 — 다른 사이트로 보내는 열린 리다이렉트를 막습니다.
  const from = safeAdminPath((location.state as { from?: unknown } | null)?.from)

  const login = useMutation({
    mutationFn: async (): Promise<SessionInfo> => {
      if (!useAccount) return api<SessionInfo>('/api/auth/login', { body: { password } })
      await api('/api/auth/admin', { body: { email: email.trim(), password } })
      return api<SessionInfo>('/api/auth/session')
    },
    onSuccess: async (info) => {
      qc.setQueryData(queryKeys.session, info)
      navigate(from, { replace: true })
    },
    onError: () => setShake(true),
  })

  if (isLoading) return <LoadingBlock className="min-h-dvh px-4" label="로그인 상태를 확인하는 중…" />
  if (session?.authenticated) return <Navigate to={from} replace />

  function submit(e: FormEvent) {
    e.preventDefault()
    if (password && (!useAccount || email.trim()) && !login.isPending) login.mutate()
  }

  function switchMode() {
    setUseAccount((v) => !v)
    setEmail('')
    login.reset()
  }

  return (
    <div className="relative grid min-h-dvh place-items-center bg-surface px-4 py-10">
      <div className="absolute right-4 top-4">
        <HelpButton />
      </div>
      <main className="w-full max-w-sm">
        <div className="mb-6 flex justify-center">
          <Logo to="/" sub="운영 콘솔" subClassName="text-xs" />
        </div>
        <div
          className={cn('rounded-2xl border border-line bg-white shadow-card', shake && 'sf-shake')}
          onAnimationEnd={(e) => {
            if (e.animationName === 'sf-shake') setShake(false)
          }}
        >
          <form onSubmit={submit} className="space-y-4 p-6">
            <div className="flex items-center gap-4">
              <img src={ILLUSTRATIONS.keyTag} alt="" width={64} height={64} className="size-16 shrink-0 object-contain" />
              <h1 className="text-lg font-semibold text-ink">운영자 로그인</h1>
            </div>
            {useAccount && (
              <Field label="이메일" htmlFor="email" required>
                <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
              </Field>
            )}
            <Field label={useAccount ? '비밀번호' : '공용 운영자 비밀번호'} htmlFor="password" required>
              <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus={!useAccount} />
            </Field>
            <ErrorAlert error={login.error} title="로그인하지 못했어요" />
            <Button type="submit" className="w-full" size="lg" loading={login.isPending} disabled={!password || (useAccount && !email.trim())} icon={<LogIn className="size-4" />}>
              로그인
            </Button>
            <button
              type="button"
              onClick={switchMode}
              className="w-full rounded-md text-center text-[13px] text-link hover:underline pointer-coarse:min-h-10"
            >
              {useAccount ? '공용 운영자 비밀번호로 로그인' : '운영자 계정(이메일)으로 로그인'}
            </button>
          </form>
        </div>
      </main>
    </div>
  )
}
