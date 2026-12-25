/**
 * 설정 허브 머리 — 제목 '설정' + 하위 탭 막대(연동 상태 · 개인정보처리방침 · 광고주 계정 · 백업·복원).
 * 화면마다 주소가 따로 있어(/admin/settings · /admin/privacy-policy · /admin/advertisers · /admin/backup) 탭은 링크이고, 지금 화면에 aria-current 를 붙입니다.
 */
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { cn } from '@/lib/cn'
import { usePageTitle } from '@/lib/usePageTitle'

export const SETTINGS_TABS = [
  { to: '/admin/settings', label: '연동 상태' },
  { to: '/admin/privacy-policy', label: '개인정보처리방침' },
  { to: '/admin/advertisers', label: '광고주 계정' },
  { to: '/admin/backup', label: '백업·복원' },
] as const

export function SettingsHeader({ actions }: { actions?: ReactNode }) {
  const { pathname } = useLocation()
  const current = SETTINGS_TABS.find((t) => pathname === t.to || pathname.startsWith(`${t.to}/`))
  usePageTitle(current?.label ?? '설정')
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-[22px] font-semibold tracking-tight text-ink">설정</h1>
        {actions}
      </div>
      {/* 다른 화면의 탭(공용 Tabs)과 같은 알약 모양 — 세 화면은 주소가 따로라 탭 대신 링크(aria-current)로 둡니다. */}
      <nav aria-label="설정 메뉴">
        <ul className="scrollbar-thin inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1">
          {SETTINGS_TABS.map((t) => {
            const active = t === current
            return (
              <li key={t.to} className="shrink-0">
                <Link
                  to={t.to}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'inline-flex h-8 items-center rounded-lg px-3 text-[13px] font-medium transition-colors pointer-coarse:h-10',
                    active ? 'bg-white text-ink shadow-sm' : 'text-ink-2 hover:text-ink',
                  )}
                >
                  {t.label}
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>
    </div>
  )
}
