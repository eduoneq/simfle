/** 운영 홈·활동 기록 API 훅과 표시 도우미 (활동 대상 → 이동할 화면, 할 일 배지 색) */
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { ActivityListResponse, DashboardResponse, DashboardTone } from '../../../shared/dashboard'
import { campaignCode, requestCode, type EntityType } from '../../../shared/domain'
import type { ActivityEntry } from '../../../shared/types'
import { api } from '@/lib/api'
import { qk } from '@/lib/queryKeys'
import type { Tone } from '@/components/ui/surface'

export function useDashboard() {
  return useQuery({
    queryKey: qk.dashboard,
    queryFn: ({ signal }) => api<DashboardResponse>('/api/admin/dashboard', { signal }),
    // 다른 화면에서 처리한 결과가 곧 반영되도록 1분마다 새로 고칩니다.
    refetchInterval: 60_000,
  })
}

export interface ActivityParams {
  entity_type?: EntityType
  limit?: number
}

export function useActivityList(params: ActivityParams, opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [...qk.activity, params] as const,
    queryFn: ({ signal }) => api<ActivityListResponse>('/api/admin/activity', { query: { ...params }, signal }),
    enabled: opts.enabled ?? true,
    placeholderData: keepPreviousData,
  })
}

/* ── 표시 도우미 ───────────────────────────────────────── */

export const ENTITY_LABEL: Record<EntityType, string> = {
  request: '요청',
  campaign: '캠페인',
  participation: '참여',
  influencer: '인플루언서',
  automation_job: '자동화',
  email_draft: '메일',
  performance_upload: '성과 CSV',
  backup: '백업',
  auth: '로그인',
  settings: '설정',
}

/** 오늘 할 일 건수 배지 색 — 서버가 정한 급한 정도(대기·실패·보내기 등) */
export const TONE_STYLE: Record<DashboardTone, { badge: Tone }> = {
  amber: { badge: 'amber' },
  red: { badge: 'red' },
  blue: { badge: 'blue' },
  orange: { badge: 'orange' },
  violet: { badge: 'violet' },
}

function metaNumber(a: ActivityEntry, key: string): number | null {
  const v = a.meta?.[key]
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isInteger(n) && n > 0 ? n : null
}

/** 활동 기록에서 바로 열 수 있는 화면 (없으면 null) */
export function activityLink(a: ActivityEntry): { to: string; label: string } | null {
  const id = a.entity_id
  switch (a.entity_type) {
    case 'request':
      return id ? { to: `/admin/requests/${id}`, label: requestCode(id) } : null
    case 'campaign':
      return id ? { to: `/admin/campaigns/${id}`, label: campaignCode(id) } : null
    case 'participation': {
      const cid = metaNumber(a, 'campaign_id')
      return cid ? { to: `/admin/campaigns/${cid}`, label: campaignCode(cid) } : null
    }
    case 'email_draft':
      return id ? { to: `/admin/emails/${id}`, label: `메일 #${id}` } : null
    case 'automation_job':
      // 자동화 화면에서 해당 작업의 실행 기록 서랍을 바로 엽니다. (이름도 그 서랍 이름과 같게)
      return id ? { to: `/admin/automation?job=${id}`, label: '실행 기록' } : { to: '/admin/automation', label: '자동화' }
    case 'performance_upload':
      return id ? { to: `/admin/performance/${id}`, label: `CSV #${id}` } : null
    case 'influencer':
      // 인플루언서 검색 화면의 프로필 서랍(?profile=)으로 엽니다.
      return id ? { to: `/admin/influencers?profile=${id}`, label: '프로필' } : { to: '/admin/influencers', label: '인플루언서' }
    case 'backup':
      return { to: '/admin/backup', label: '백업·복원' }
    default:
      return null
  }
}

const seoulDay = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })
const seoulTime = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' })

/** 2026년 11월 10일 화요일 */
export function formatSeoulDay(d: Date): string {
  return seoulDay.format(d)
}

/** 오후 2:08 */
export function formatSeoulTime(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '-' : seoulTime.format(d)
}
