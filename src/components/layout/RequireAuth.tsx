import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'
import { useSession } from '@/lib/session'
import { ErrorAlert, LoadingBlock } from '@/components/ui/feedback'

/** 운영자 세션이 없으면 로그인 화면으로 보냅니다. (데모 모드는 항상 통과) */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { data, isLoading, error, refetch } = useSession()
  const location = useLocation()
  if (isLoading) return <LoadingBlock className="min-h-dvh px-4 sm:px-8" label="로그인 상태를 확인하는 중…" />
  if (error)
    return (
      <main className="mx-auto max-w-lg p-8">
        <h1 className="sr-only">운영 콘솔</h1>
        <ErrorAlert error={error} title="서버에 연결하지 못했어요" onRetry={() => refetch()} />
      </main>
    )
  // 로그인하면 보던 화면(탭·검색어 같은 ?쿼리 포함)으로 돌아갑니다.
  if (!data?.authenticated) return <Navigate to="/admin/login" replace state={{ from: `${location.pathname}${location.search}` }} />
  return <>{children}</>
}
