/** 광고주 화면 공통 — 응답 모양, 캠페인 데이터 읽기, '지금 하실 일' 계산, 로그인 풀림 처리, 진행 현황 링크 복사. */
import { Navigate, useLocation } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import type { ParticipationStage, RequestStatus } from '../../../shared/domain'
import type { PostStatus, ShipmentStatus } from '../../../shared/fulfillment'
import { ApiError, api } from '@/lib/api'
import { ErrorAlert } from '@/components/ui/feedback'

export interface ClientRequestRow {
  id: number
  product_name: string
  status: RequestStatus
  rejection_reason: string | null
  campaign_id: number | null
  tracking_token: string
  created_at?: string
}

export interface ShipmentEvent {
  status: string
  actor: string
  created_at: string
  note?: string | null
}

export interface ShipmentPost {
  id: number
  url: string
  /** instagram · threads · youtube · naver_blog · other (자동 확인 연동이 필요한 채널인지 가릴 때 씁니다) */
  platform?: string | null
  status: PostStatus
  public_confirmed: boolean
  check_note: string | null
  like_count: number | null
  comment_count: number | null
  caption: string | null
  rejection_reason: string | null
  submitted_at?: string | null
}

export interface ShipmentItem {
  id: number
  participation_id: number
  status: ShipmentStatus
  carrier: string | null
  carrier_label: string | null
  tracking_number: string | null
  tracking_url: string | null
  post_deadline: string | null
  overdue: boolean
  recipient_name: string | null
  phone: string | null
  address1: string | null
  address2: string | null
  memo: string | null
  influencer: { id?: number; handle: string; display_name: string; is_sample: boolean }
  events: ShipmentEvent[]
  post: ShipmentPost | null
  shipped_at: string | null
  delivered_at: string | null
}

export interface Applicant {
  id: number
  handle: string
  display_name: string
  stage: ParticipationStage
  is_sample: number
  apply_followers?: number | null
}

export interface ClientCampaignData {
  tracking_sync?: 'sweettracker' | 'manual'
  tracking_label: string
  instagram: boolean
  threads?: boolean
  youtube?: boolean
  items: ShipmentItem[]
  applicants: Applicant[]
}

export const clientDashKey = ['client-dash'] as const
export const clientCampaignKey = (id: number) => ['client-camp', id] as const

export function fetchClientDash() {
  return api<{ requests: ClientRequestRow[] }>('/api/client/dashboard')
}

export function fetchClientCampaign(id: number) {
  return api<ClientCampaignData>(`/api/client/campaigns/${id}`)
}

export function useClientDash() {
  return useQuery({ queryKey: clientDashKey, queryFn: fetchClientDash })
}

/** 아직 게시 확인·반려를 하지 않은 게시물 상태 */
export const REVIEWABLE_POST: ReadonlySet<PostStatus> = new Set<PostStatus>(['submitted', 'auto_pass', 'auto_fail'])

/** 캠페인 하나에서 광고주가 지금 할 일 건수 — 이미 받은 데이터에서만 셉니다. */
export function campaignTodos(d: ClientCampaignData | undefined) {
  if (!d) return { select: 0, ship: 0, posts: 0 }
  return {
    select: d.applicants.filter((a) => a.stage === 'applied').length,
    ship: d.items.filter((i) => i.status === 'ready_to_ship').length,
    posts: d.items.filter((i) => i.post && REVIEWABLE_POST.has(i.post.status)).length,
  }
}

export function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404
}

/** 로그인이 풀렸으면(401) 로그인 화면으로 보내고, 그 밖의 실패는 다시 시도할 수 있게 보여 줍니다. */
export function ClientQueryState({ error, onRetry, title = '불러오지 못했어요' }: { error: unknown; onRetry: () => void; title?: string }) {
  const location = useLocation()
  if (!error) return null
  if (error instanceof ApiError && error.status === 401) {
    return <Navigate to="/client/login" replace state={{ from: `${location.pathname}${location.search}`, expired: true }} />
  }
  return <ErrorAlert error={error} title={title} onRetry={onRetry} />
}

/**
 * 진행 현황 링크(로그인 없이 보는 조회 전용 주소)를 복사합니다 — 광고주가 다른 사람과 나눌 때 씁니다.
 * 클립보드를 쓸 수 없는 브라우저면 주소를 알림에 그대로 보여 줍니다.
 */
export async function copyTrackLink(token: string): Promise<boolean> {
  const url = `${window.location.origin}/track/${token}`
  try {
    await navigator.clipboard.writeText(url)
    toast.success('진행 현황 링크를 복사했어요', { description: '로그인 없이 진행 단계만 볼 수 있는 링크예요.' })
    return true
  } catch {
    toast.message('아래 주소를 복사해 주세요', { description: url })
    return false
  }
}
