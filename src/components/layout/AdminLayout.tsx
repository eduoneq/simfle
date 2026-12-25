/**
 * 운영자 콘솔 레이아웃 — 왼쪽 메뉴 + 상단 바.
 * 메뉴는 여섯 개: 홈 · 요청 · 캠페인 · 인플루언서 · 성과 · 설정.
 *  - 메일·자동화는 메뉴에 두지 않고 홈 '오늘 할 일'과 캠페인 상세 탭에서 들어갑니다(주소 /admin/emails, /admin/automation 은 그대로).
 *  - 시트 가져오기(/admin/import)는 '인플루언서' 아래, 개인정보처리방침·광고주 계정·백업·복원은 '설정' 아래에 있어 그 메뉴가 켜집니다.
 *  - 좁은 화면(lg 미만)의 메뉴는 공용 서랍(Drawer)으로 엽니다 — Esc 닫기·포커스 가두기·서랍 모션(sf-sheet)·닫으면 '메뉴 열기'로 포커스 되돌림.
 *  - 맨 앞에 '본문으로 건너뛰기' 링크(키보드로 Tab 을 누르면 처음 보임)를 둡니다.
 */
import { useCallback, useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ChartColumn, ClipboardCheck, ExternalLink, FlaskConical, House, LogOut, MailCheck, Megaphone, Menu, Settings, Users } from 'lucide-react'
import { REQUEST_STATUS_LABEL } from '../../../shared/domain'
import { cn } from '@/lib/cn'
import { api } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { queryKeys, useMeta, useNavCounts, useSession, type NavCounts } from '@/lib/session'
import { Button } from '@/components/ui/button'
import { SetupBanner } from '@/components/ui/feedback'
import { Drawer } from '@/components/ui/overlay'
import { HelpButton } from './HelpButton'
import { Logo } from './Logo'

interface NavItem {
  to: string
  label: string
  icon: ComponentType<{ className?: string }>
  /** 이 메뉴가 켜지는 주소(앞부분). 없으면 to 로 시작하는 주소 */
  match?: string[]
  /** 정확히 이 주소일 때만 켜짐(홈 — 다른 메뉴가 모두 /admin 아래라서) */
  end?: boolean
  count?: (c: NavCounts) => number
  /** 배지 숫자가 무엇을 센 것인지 — 마우스를 올리면 보이고, 스크린 리더는 메뉴 이름 뒤에 읽습니다. */
  countLabel?: (n: number) => string
}

const NAV: NavItem[] = [
  { to: '/admin', label: '홈', icon: House, end: true },
  {
    to: '/admin/requests',
    label: '요청',
    icon: ClipboardCheck,
    count: (c) => c.requests_reviewing,
    countLabel: (n) => `${REQUEST_STATUS_LABEL.reviewing} 요청 ${formatNumber(n)}건`,
  },
  {
    to: '/admin/campaigns',
    label: '캠페인',
    icon: Megaphone,
    // 메일·자동화는 캠페인 상세 탭에서 들어가는 화면이라 '캠페인'이 켜집니다.
    match: ['/admin/campaigns', '/admin/emails', '/admin/automation'],
    count: (c) => c.campaigns_active,
    countLabel: (n) => `모집·진행 중 캠페인 ${formatNumber(n)}개`,
  },
  { to: '/admin/influencers', label: '인플루언서', icon: Users, match: ['/admin/influencers', '/admin/import'] },
  { to: '/admin/performance', label: '성과', icon: ChartColumn },
  { to: '/admin/settings', label: '설정', icon: Settings, match: ['/admin/settings', '/admin/privacy-policy', '/admin/advertisers', '/admin/backup'] },
]

function isActive(item: NavItem, pathname: string): boolean {
  if (item.end) return pathname === item.to || pathname === `${item.to}/`
  return (item.match ?? [item.to]).some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

/** 메뉴 옆 건수 — 숫자만 조용히 보여 주고, 뜻은 title 과 링크 이름(aria-label)으로 알려 줍니다. */
function CountPill({ n, label, light }: { n: number; label?: string; light?: boolean }) {
  if (!n) return null
  return (
    <span
      className={cn('tabular ml-auto rounded-md px-1.5 text-xs font-medium leading-5', light ? 'bg-slate-100 text-ink-2' : 'bg-white/10 text-white/85')}
      title={label}
      aria-hidden={label ? true : undefined}
    >
      {n}
    </span>
  )
}

/**
 * 메뉴 — 넓은 화면은 왼쪽 어두운 사이드바(dark), 좁은 화면은 흰 서랍 안(light).
 * 서랍에서는 지금 화면의 메뉴에 처음 포커스가 갑니다(data-autofocus).
 */
function Sidebar({ onNavigate, light = false }: { onNavigate?: () => void; light?: boolean }) {
  const { data: counts } = useNavCounts()
  const { pathname } = useLocation()
  return (
    <nav className="flex h-full flex-col" aria-label="운영자 메뉴">
      {!light && (
        <div className="flex h-16 items-center px-5">
          <Logo to="/admin" sub="운영 콘솔" invert className="pointer-coarse:min-h-10" subClassName="text-xs" />
        </div>
      )}
      <div className={cn('scrollbar-thin flex-1 overflow-y-auto px-3 pb-6', light ? 'pt-3' : 'pt-2')}>
        <ul className="space-y-0.5">
          {NAV.map((item) => {
            const n = item.count && counts ? item.count(counts) : 0
            const countLabel = n && item.countLabel ? item.countLabel(n) : undefined
            const active = isActive(item, pathname)
            return (
              <li key={item.to}>
                <Link
                  to={item.to}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  aria-label={countLabel ? `${item.label} — ${countLabel}` : undefined}
                  data-autofocus={light && active ? true : undefined}
                  className={cn(
                    'group flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-colors pointer-coarse:h-10',
                    light
                      ? active
                        ? 'bg-brand-50 text-brand-700'
                        : 'text-ink-2 hover:bg-slate-50 hover:text-ink'
                      : active
                        ? 'bg-white/10 text-white ring-1 ring-inset ring-white/15'
                        : 'text-white/70 hover:bg-white/5 hover:text-white',
                  )}
                >
                  <item.icon
                    className={cn(
                      'size-[18px] shrink-0',
                      light ? (active ? 'text-brand-600' : 'text-ink-3 group-hover:text-ink-2') : active ? 'text-brand-300' : 'text-white/55 group-hover:text-white/80',
                    )}
                  />
                  <span className="truncate">{item.label}</span>
                  {item.count && <CountPill n={n} label={countLabel} light={light} />}
                </Link>
              </li>
            )
          })}
        </ul>
      </div>
      <div className={cn('border-t p-3', light ? 'border-line' : 'border-white/10')}>
        <a
          href="/apply"
          target="_blank"
          rel="noreferrer"
          className={cn(
            'flex h-9 items-center gap-2.5 rounded-lg px-3 text-[13px] font-medium transition-colors pointer-coarse:h-10',
            light ? 'text-ink-2 hover:bg-slate-50 hover:text-ink' : 'text-white/70 hover:bg-white/5 hover:text-white',
          )}
        >
          <ExternalLink className={cn('size-[18px] shrink-0', light ? 'text-ink-3' : 'text-white/55')} aria-hidden />
          광고주 요청 폼 열기
        </a>
      </div>
    </nav>
  )
}

/** 상단 바의 조용한 표시(데모 모드·메일 발송 방식) */
function QuietBadge({ icon, children, title, className }: { icon: ReactNode; children: ReactNode; title?: string; className?: string }) {
  return (
    <span title={title} role="status" className={cn('inline-flex h-7 items-center gap-1.5 rounded-md bg-slate-100 px-2 text-xs font-medium text-ink-2', className)}>
      {icon}
      {children}
    </span>
  )
}

export function AdminLayout() {
  const [mobileOpen, setMobileOpen] = useState(false)
  const { data: meta } = useMeta()
  const { data: session } = useSession()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()

  useEffect(() => setMobileOpen(false), [location.pathname])
  // 창을 넓혀 왼쪽 메뉴가 보이게 되면 서랍은 닫습니다.
  useEffect(() => {
    if (!mobileOpen || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(min-width: 1024px)')
    const onChange = () => mq.matches && setMobileOpen(false)
    onChange()
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [mobileOpen])
  const closeMenu = useCallback(() => setMobileOpen(false), [])

  useEffect(() => {
    const onUnauthorized = () => {
      qc.invalidateQueries({ queryKey: queryKeys.session })
      navigate('/admin/login', { replace: true, state: { from: `${location.pathname}${location.search}` } })
    }
    window.addEventListener('053meta:unauthorized', onUnauthorized)
    return () => window.removeEventListener('053meta:unauthorized', onUnauthorized)
  }, [qc, navigate, location.pathname, location.search])

  async function logout() {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => undefined)
    await qc.invalidateQueries({ queryKey: queryKeys.session })
    navigate('/admin/login', { replace: true })
  }

  return (
    <div className="min-h-dvh bg-surface lg:pl-60">
      {/* 키보드로 들어오면 처음 보이는 건너뛰기 링크 — 메뉴·머리글을 지나 본문으로 */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-ink focus:shadow-pop"
      >
        본문으로 건너뛰기
      </a>
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 border-r border-white/10 bg-panel lg:block">
        <Sidebar />
      </aside>

      <Drawer open={mobileOpen} onClose={closeMenu} width="md" title="메뉴" subtitle="simfle 운영 콘솔">
        <Sidebar light onNavigate={closeMenu} />
      </Drawer>

      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-white px-4 sm:px-6">
        <Button variant="ghost" size="icon-sm" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label="메뉴 열기">
          <Menu className="size-5" />
        </Button>
        <div className="lg:hidden">
          <Logo to="/admin" className="pointer-coarse:min-h-10" />
        </div>
        <div className="ml-auto flex items-center gap-2">
          {meta?.demo_auth && (
            <QuietBadge icon={<FlaskConical className="size-3.5" aria-hidden />} title="운영자 비밀번호를 설정하면 로그인해야 열려요.">
              <span className="sm:hidden">인증 없음</span>
              <span className="hidden sm:inline">데모 모드 · 인증 없음</span>
            </QuietBadge>
          )}
          {meta && (
            <QuietBadge
              icon={<MailCheck className="size-3.5" aria-hidden />}
              className="hidden md:inline-flex"
              title={meta.mail_mode === 'demo' ? '실제로 보내지 않고 데모 발송함에 기록만 남겨요.' : '확정한 메일은 SMTP로 1건씩 실제로 보내요. 배송 완료 안내와 비밀번호 찾기 메일은 바로 나가요.'}
            >
              메일: {meta.mail_mode === 'demo' ? '데모 발송' : 'SMTP 발송'}
            </QuietBadge>
          )}
          <HelpButton />
          {session && !session.demo_auth && (
            <Button variant="ghost" size="sm" icon={<LogOut className="size-4" />} onClick={logout}>
              로그아웃
            </Button>
          )}
        </div>
      </header>

      <SetupBanner />
      <main id="main" tabIndex={-1} className="mx-auto min-h-[calc(100dvh-3.5rem)] w-full max-w-[1400px] px-4 py-6 outline-none sm:px-6 lg:px-8 lg:py-8">
        <Outlet />
      </main>
    </div>
  )
}
