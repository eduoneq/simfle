/** 앱 정보(데모 여부·메일 모드)와 운영자 세션 훅 */
import { useQuery } from '@tanstack/react-query'
import type { AppMeta, SessionInfo } from '../../shared/types'
import { api } from './api'

export const queryKeys = {
  meta: ['meta'] as const,
  session: ['session'] as const,
  navCounts: ['nav-counts'] as const,
}

export function useMeta() {
  return useQuery({ queryKey: queryKeys.meta, queryFn: () => api<AppMeta>('/api/meta'), staleTime: 60_000 })
}

export function useSession() {
  return useQuery({ queryKey: queryKeys.session, queryFn: () => api<SessionInfo>('/api/auth/session'), staleTime: 30_000 })
}

export interface NavCounts {
  requests_reviewing: number
  emails_pending: number
  jobs_failed: number
  campaigns_active: number
}

export function useNavCounts() {
  return useQuery({ queryKey: queryKeys.navCounts, queryFn: () => api<NavCounts>('/api/admin/nav-counts'), refetchInterval: 30_000 })
}
