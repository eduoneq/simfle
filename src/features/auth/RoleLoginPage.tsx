/** 로그인 입구(/login). 광고주·인플루언서·운영자가 각자 로그인 화면으로 들어갑니다. */
import { Link } from 'react-router'
import { Building2, ChevronRight, LayoutDashboard, UserRound, type LucideIcon } from 'lucide-react'
import { usePageTitle } from '@/lib/usePageTitle'
import { ILLUSTRATIONS } from '@/components/ui/feedback'
import { riseStyle } from '@/components/ui/motion'

const ROLES: Array<{ title: string; body: string; to: string; icon: LucideIcon }> = [
  { title: '광고주', body: '요청한 캠페인의 진행을 보고 신청자 선정과 송장 입력을 해요.', to: '/client/login', icon: Building2 },
  { title: '인플루언서', body: '모집 캠페인에 신청하고, 선정되면 배송지와 게시물을 보내요.', to: '/influencer/login', icon: UserRound },
  { title: '운영자', body: '요청을 검토하고 캠페인과 참여자를 관리해요.', to: '/admin/login', icon: LayoutDashboard },
]

export default function RoleLoginPage() {
  usePageTitle('로그인')
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-10 sm:py-14">
      <img src={ILLUSTRATIONS.keyTag} alt="" width={80} height={80} className="sf-rise size-20 object-contain" decoding="async" />
      <h1 className="sf-rise mt-4 text-[26px] font-semibold tracking-tight text-ink" style={riseStyle(1)}>
        로그인
      </h1>
      <p className="sf-rise mt-1 text-[15px] leading-relaxed text-ink-2" style={riseStyle(1)}>
        어떤 계정으로 들어갈지 골라 주세요.
      </p>
      <ul className="mt-6 space-y-3">
        {ROLES.map((role, i) => (
          <li key={role.to} className="sf-rise" style={riseStyle(i + 2)}>
            <Link
              to={role.to}
              className="group flex items-center gap-4 rounded-2xl border border-line bg-white px-4 py-4 no-underline shadow-card transition-colors hover:border-line-strong hover:bg-slate-50 sm:px-5"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface text-ink-2" aria-hidden>
                <role.icon className="size-[18px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-semibold text-ink">{role.title}</span>
                <span className="mt-0.5 block text-[14px] font-normal leading-relaxed text-ink-2">{role.body}</span>
              </span>
              <ChevronRight className="size-5 shrink-0 text-ink-3 transition-colors group-hover:text-ink" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-[14px] text-ink-2">
        캠페인 요청은 로그인 없이 보낼 수 있어요.{' '}
        <Link to="/apply" className="font-medium text-ink underline-offset-4 hover:underline">
          캠페인 요청하기
        </Link>
      </p>
    </div>
  )
}
