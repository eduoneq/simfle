/**
 * 찾을 수 없는 화면 — 무엇이 안 됐는지 한 줄 + 돌아갈 곳 하나.
 * 운영자 콘솔 안(/admin…)이면 콘솔 홈으로, 밖이면 첫 페이지로 돌려보냅니다.
 * standalone: 레이아웃 밖(맨 바깥 주소)에서 열릴 때 — 본문(main)과 로고를 스스로 그립니다.
 */
import { useLocation } from 'react-router'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/feedback'
import { Logo } from '@/components/layout/Logo'
import { usePageTitle } from '@/lib/usePageTitle'

export default function NotFoundPage({ standalone = false }: { standalone?: boolean }) {
  usePageTitle('찾을 수 없는 화면')
  const { pathname } = useLocation()
  const inAdmin = pathname === '/admin' || pathname.startsWith('/admin/')
  const body = (
    <div className="grid min-h-[60vh] place-items-center px-4">
      <EmptyState
        illustration="paperStack"
        titleAs="h1"
        title="페이지를 찾을 수 없어요"
        description="주소가 바뀌었거나 없어진 화면이에요."
        action={
          inAdmin ? (
            <LinkButton to="/admin" variant="primary">
              홈으로 돌아가기
            </LinkButton>
          ) : (
            // 첫 페이지 쪽 화면은 콘솔 파랑 대신 브랜드 잉크색(docs/SIMFLE_UI.md 2장)
            <LinkButton to="/" variant="primary" className="bg-sf-ink hover:bg-sf-body active:bg-sf-body">
              첫 페이지로
            </LinkButton>
          )
        }
      />
    </div>
  )
  if (!standalone) return body
  return (
    <div className="min-h-dvh bg-canvas">
      <header className="flex h-14 items-center border-b border-line bg-white px-4 sm:px-6">
        <Logo to="/" className="pointer-coarse:min-h-10" />
      </header>
      <main>{body}</main>
    </div>
  )
}
