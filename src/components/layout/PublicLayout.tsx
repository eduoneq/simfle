/**
 * 공개 화면 레이아웃 — 캠페인 요청·진행 현황·로그인·광고주 화면·인플루언서 화면이 같이 씁니다.
 * 머리글은 로그인 상태를 읽어(광고주·인플루언서 세션 조회) '로그인' 자리에 내 화면 링크와 로그아웃을 보여 줍니다.
 */
import { useEffect } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { SetupBanner } from '@/components/ui/feedback'
import { HelpButton } from './HelpButton'
import { Logo } from './Logo'

/** 머리글이 읽는 세션 조회의 쿼리 키 — 로그인·로그아웃 직후 이 키를 무효화하면 머리글이 바로 바뀝니다. */
export const PUBLIC_SESSION_KEY = ['public-session'] as const

type Role = 'client' | 'influencer'
interface Account {
  role: Role
  name: string
  home: string
  homeLabel: string
}

function pickName(...values: Array<unknown>): string {
  for (const v of values) if (typeof v === 'string' && v.trim()) return v.trim()
  return ''
}

/** 로그인한 광고주·인플루언서 계정(둘 다면 광고주 화면 주소에서는 광고주, 그 밖에는 인플루언서를 먼저) */
function usePublicAccount(pathname: string): { account: Account | null; ready: boolean } {
  const client = useQuery({
    queryKey: [...PUBLIC_SESSION_KEY, 'client'],
    queryFn: () => api<{ authenticated: boolean }>('/api/client/session'),
    staleTime: 30_000,
  })
  const influencer = useQuery({
    queryKey: [...PUBLIC_SESSION_KEY, 'influencer'],
    queryFn: () => api<{ authenticated: boolean }>('/api/influencer/session'),
    staleTime: 30_000,
  })
  const clientIn = !!client.data?.authenticated
  const influencerIn = !!influencer.data?.authenticated
  // 이름은 각 화면이 쓰는 것과 같은 쿼리 키로 읽어, 마이페이지에서 고친 이름이 머리글에도 이어집니다.
  const clientMe = useQuery({
    queryKey: ['client-me'],
    queryFn: () => api<Record<string, string | null>>('/api/client/me'),
    enabled: clientIn,
    staleTime: 60_000,
  })
  const influencerMe = useQuery({
    queryKey: ['inf-me'],
    queryFn: () => api<Record<string, string | number | null>>('/api/influencer/me'),
    enabled: influencerIn,
    staleTime: 60_000,
  })
  const ready = !client.isLoading && !influencer.isLoading
  const preferInfluencer = influencerIn && (!clientIn || pathname.startsWith('/influencer') || pathname.startsWith('/campaigns'))
  if (preferInfluencer) {
    const me = influencerMe.data
    return {
      ready,
      account: { role: 'influencer', name: pickName(me?.display_name, me?.handle, me?.email), home: '/influencer/dashboard', homeLabel: '내 캠페인' },
    }
  }
  if (clientIn) {
    const me = clientMe.data
    return {
      ready,
      // 인플루언서의 '내 캠페인'과 구분되게 광고주는 '광고주 홈'(화면 제목·탭 제목과 같은 이름)
      account: { role: 'client', name: pickName(me?.company_name, me?.contact_name, me?.email), home: '/client/dashboard', homeLabel: '광고주 홈' },
    }
  }
  return { ready, account: null }
}

const navLink = 'inline-flex items-center whitespace-nowrap rounded-lg px-2 py-2 text-[13px] font-medium text-ink-2 no-underline transition-colors hover:bg-slate-100 hover:text-ink pointer-coarse:min-h-10 sm:px-3'

/** 계정 링크(광고주 홈·내 캠페인)가 가리키는 화면 묶음(홈과 그 아래 캠페인·배송 화면) — 그 안에 있을 때만 진하게 보입니다. 계정 정보·마이페이지는 빼 둡니다. */
function inAccountArea(role: Role, pathname: string): boolean {
  if (role === 'client') return pathname === '/client/dashboard' || pathname.startsWith('/client/campaigns/')
  return pathname === '/influencer/dashboard' || pathname.startsWith('/ship/')
}

/** 로그인하지 않은 채 인플루언서 쪽 화면(모집 캠페인·배송지 입력·인플루언서 로그인)에 있으면 머리글 입구도 인플루언서용으로 */
function influencerSide(pathname: string): boolean {
  return pathname === '/campaigns' || pathname.startsWith('/campaigns/') || pathname.startsWith('/ship/') || pathname.startsWith('/influencer/')
}

export function PublicLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { account, ready } = usePublicAccount(location.pathname)

  // 화면을 옮길 때마다 로그인 상태를 다시 읽습니다(다른 화면에서 로그인·로그아웃한 결과가 머리글에 바로 보이게).
  useEffect(() => {
    void qc.invalidateQueries({ queryKey: PUBLIC_SESSION_KEY })
  }, [location.pathname, qc])

  const logout = useMutation({
    mutationFn: (role: Role) => api(`/api/${role}/logout`, { method: 'POST' }),
    onSettled: () => {
      navigate('/login', { replace: true })
      // 화면을 옮긴 뒤 이 계정으로 읽어 둔 데이터를 지우고 로그인 상태를 새로 읽습니다.
      window.setTimeout(() => {
        qc.removeQueries({ predicate: (q) => typeof q.queryKey[0] === 'string' && /^(client-|inf-|influencer-)/.test(q.queryKey[0] as string) })
        void qc.invalidateQueries({ queryKey: PUBLIC_SESSION_KEY })
      }, 0)
    },
  })

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          {/* 아주 좁은 화면(폭 420px 미만)에서는 보조 배지를 숨겨 머리글이 한 줄을 지키게 합니다. */}
          <Logo to="/" sub="시딩 플랫폼" className="pointer-coarse:min-h-10" subClassName="max-[419px]:hidden" />
          <nav aria-label="계정" className={cn('flex min-w-0 items-center gap-1 transition-opacity', !ready && 'opacity-0')}>
            {account ? (
              <>
                {/* 인플루언서의 '모집 캠페인'은 본문 메뉴(내 캠페인 · 마이페이지 · 모집 캠페인)에 있어 머리글에서는 빼 둡니다(같은 입구 두 번 없음). */}
                {account.role === 'client' && (
                  <NavLink to="/apply" className={({ isActive }) => cn(navLink, 'max-sm:hidden', isActive && 'text-ink')}>
                    캠페인 요청
                  </NavLink>
                )}
                {/* 지금 있는 화면 묶음일 때만 진하게(캠페인 요청과 둘 다 진하게 보이지 않게) */}
                <Link
                  to={account.home}
                  aria-current={inAccountArea(account.role, location.pathname) ? 'page' : undefined}
                  className={cn(navLink, 'min-w-0 gap-1.5', inAccountArea(account.role, location.pathname) && 'text-ink')}
                  title={account.name ? `${account.name} · ${account.homeLabel}` : account.homeLabel}
                >
                  {account.name && <span className="max-w-[10rem] truncate text-ink-3 max-sm:hidden">{account.name}</span>}
                  <span>{account.homeLabel}</span>
                </Link>
                <button type="button" className={cn(navLink, 'cursor-pointer disabled:opacity-60')} disabled={logout.isPending} onClick={() => logout.mutate(account.role)}>
                  로그아웃
                </button>
              </>
            ) : (
              <>
                {influencerSide(location.pathname) ? (
                  <NavLink to="/campaigns" className={({ isActive }) => cn(navLink, isActive && 'text-ink')}>
                    모집 캠페인
                  </NavLink>
                ) : (
                  <NavLink to="/apply" className={({ isActive }) => cn(navLink, isActive && 'text-ink')}>
                    캠페인 요청
                  </NavLink>
                )}
                <NavLink to="/login" className={({ isActive }) => cn(navLink, isActive && 'text-ink')}>
                  로그인
                </NavLink>
              </>
            )}
            <HelpButton />
          </nav>
        </div>
      </header>
      {/* 공개용 안내 띠 — 환경 변수 이름이 든 설명은 운영 콘솔에만 보입니다 */}
      <SetupBanner audience="public" />
      <main className="flex-1">
        <Outlet />
      </main>
      <footer className="border-t border-line bg-white">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-6 text-xs text-ink-3 sm:px-6">
          <span>© 2026 simfle</span>
          <Link to="/privacy" className="inline-flex min-h-10 items-center text-ink-3 no-underline hover:text-ink">
            개인정보처리방침
          </Link>
        </div>
      </footer>
    </div>
  )
}
