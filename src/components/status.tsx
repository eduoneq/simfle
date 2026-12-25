/** 도메인 상태 → 배지 색·라벨. 모든 화면이 같은 색 규칙을 쓰도록 여기서만 정의합니다. */
import {
  CAMPAIGN_STATUS_LABEL,
  CHANNEL_TYPE_DESCRIPTION,
  CHANNEL_TYPE_LABEL,
  EMAIL_STATUS_LABEL,
  JOB_STATUS_LABEL,
  PARTICIPATION_STAGES,
  PARTICIPATION_STAGE_LABEL,
  PLATFORM_LABEL,
  REQUEST_STATUS_LABEL,
  stageIndex,
  type CampaignStatus,
  type ChannelType,
  type EmailStatus,
  type JobStatus,
  type ParticipationStage,
  type Platform,
  type RequestStatus,
} from '../../shared/domain'
import { POST_STATUS_LABEL, SHIPMENT_STATUS_LABEL, type PostStatus, type ShipmentStatus } from '../../shared/fulfillment'
import { cn } from '@/lib/cn'
import { Badge, type Tone } from './ui/surface'
import { Swap } from './ui/motion'

export const REQUEST_TONE: Record<RequestStatus, Tone> = { reviewing: 'amber', approved: 'green', rejected: 'red' }
export const CAMPAIGN_TONE: Record<CampaignStatus, Tone> = { recruiting: 'blue', in_progress: 'violet', completed: 'green', paused: 'slate' }
export const JOB_TONE: Record<JobStatus, Tone> = { pending: 'slate', running: 'blue', succeeded: 'green', failed: 'red' }
export const EMAIL_TONE: Record<EmailStatus, Tone> = { draft: 'amber', approved: 'blue', sending: 'cyan', sent: 'green', failed: 'red' }
// 광고 이력 있음 = 콘솔 파랑(인플루언서 검색 분류 막대와 같은 색), 일반 채널 = 무채색. 보라·청록 조합은 쓰지 않습니다.
export const CHANNEL_TONE: Record<ChannelType, Tone> = { brand_collab: 'blue', general_upload: 'neutral', unclassified: 'slate' }
export const STAGE_TONE: Record<ParticipationStage, Tone> = {
  applied: 'slate',
  approved: 'blue',
  contracted: 'violet',
  shipped: 'violet',
  content_review: 'orange',
  upload_confirmed: 'cyan',
  settled: 'green',
  dropped: 'neutral',
}

/** 배송·게시물 상태 색 — 광고주·인플루언서·운영자 화면이 같은 색을 쓰도록 여기서만 정합니다. */
export const SHIPMENT_TONE: Record<ShipmentStatus, Tone> = {
  address_pending: 'amber',
  ready_to_ship: 'blue',
  shipped: 'blue',
  in_transit: 'blue',
  delivered: 'green',
  cancelled: 'slate',
  returned: 'red',
}
export const POST_TONE: Record<PostStatus, Tone> = { submitted: 'amber', auto_pass: 'blue', auto_fail: 'orange', approved: 'green', rejected: 'red' }

export function ShipmentStatusBadge({ status }: { status: ShipmentStatus }) {
  return (
    <Swap value={status}>
      <Badge tone={SHIPMENT_TONE[status]} dot>{SHIPMENT_STATUS_LABEL[status]}</Badge>
    </Swap>
  )
}

export function PostStatusBadge({ status }: { status: PostStatus }) {
  return (
    <Swap value={status}>
      <Badge tone={POST_TONE[status]}>{POST_STATUS_LABEL[status]}</Badge>
    </Swap>
  )
}

export function RequestStatusBadge({ status }: { status: RequestStatus }) {
  return (
    <Badge tone={REQUEST_TONE[status]} dot>
      {REQUEST_STATUS_LABEL[status]}
    </Badge>
  )
}

export function CampaignStatusBadge({ status }: { status: CampaignStatus }) {
  return (
    <Badge tone={CAMPAIGN_TONE[status]} dot>
      {CAMPAIGN_STATUS_LABEL[status]}
    </Badge>
  )
}

export function JobStatusBadge({ status }: { status: JobStatus }) {
  return (
    <Badge tone={JOB_TONE[status]} dot>
      {JOB_STATUS_LABEL[status]}
    </Badge>
  )
}

export function EmailStatusBadge({ status }: { status: EmailStatus }) {
  return (
    <Badge tone={EMAIL_TONE[status]} dot>
      {EMAIL_STATUS_LABEL[status]}
    </Badge>
  )
}

export function ChannelTypeBadge({ type }: { type: ChannelType }) {
  return (
    <Badge tone={CHANNEL_TONE[type]} title={CHANNEL_TYPE_DESCRIPTION[type]}>
      {CHANNEL_TYPE_LABEL[type]}
    </Badge>
  )
}

export function StageBadge({ stage }: { stage: ParticipationStage }) {
  // 단계가 바뀌면 이름이 짧게 교차합니다(처음 그릴 때는 그대로)
  return (
    <Swap value={stage}>
      <Badge tone={STAGE_TONE[stage]}>{PARTICIPATION_STAGE_LABEL[stage]}</Badge>
    </Swap>
  )
}

const PLATFORM_DOT: Record<Platform, string> = {
  instagram: 'bg-rose-700',
  youtube: 'bg-red-600',
  tiktok: 'bg-slate-900',
  blog: 'bg-emerald-500',
}

export function PlatformLabel({ platform, className }: { platform: Platform; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs text-ink-2', className)}>
      <span className={cn('size-2.5 rounded-full', PLATFORM_DOT[platform])} aria-hidden />
      {PLATFORM_LABEL[platform]}
    </span>
  )
}

/**
 * 참여 단계 진행 바 — 053ad.kr 대시보드처럼 7칸 중 현재 단계까지 채웁니다.
 * 중단(dropped)은 회색 줄로 표시합니다.
 */
export function StageProgress({ stage, className, showLabel = false }: { stage: ParticipationStage; className?: string; showLabel?: boolean }) {
  const idx = stageIndex(stage)
  return (
    <div className={cn('w-full', className)}>
      <div className="flex gap-1" aria-label={`진행 단계: ${PARTICIPATION_STAGE_LABEL[stage]}`} role="img">
        {PARTICIPATION_STAGES.map((s, i) => (
          <span key={s} className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200">
            {stage !== 'dropped' && i <= idx && <span className="sf-fill block h-full w-full rounded-full bg-stage" style={{ ['--i' as string]: i }} />}
          </span>
        ))}
      </div>
      {showLabel && <p className="mt-1 text-xs text-ink-2">{PARTICIPATION_STAGE_LABEL[stage]}</p>}
    </div>
  )
}

/** 캠페인 단계별 인원 분포 막대 */
export function StageDistribution({ counts, total, className }: { counts: Record<ParticipationStage, number>; total?: number; className?: string }) {
  const sum = total ?? PARTICIPATION_STAGES.reduce((s, k) => s + (counts[k] ?? 0), 0)
  const colors = ['bg-slate-300', 'bg-brand-400', 'bg-violet-400', 'bg-violet-500', 'bg-orange-400', 'bg-cyan-500', 'bg-emerald-500']
  return (
    <div className={cn('space-y-2', className)}>
      <div className="sf-fill flex h-2 overflow-hidden rounded-full bg-slate-100">
        {sum > 0 &&
          PARTICIPATION_STAGES.map((s, i) =>
            counts[s] ? <span key={s} className={colors[i]} style={{ width: `${(counts[s] / sum) * 100}%` }} title={`${PARTICIPATION_STAGE_LABEL[s]} ${counts[s]}명`} /> : null,
          )}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-2">
        {PARTICIPATION_STAGES.map((s, i) => (
          <span key={s} className="inline-flex items-center gap-1">
            <span className={cn('size-2 rounded-full', colors[i])} aria-hidden />
            {PARTICIPATION_STAGE_LABEL[s]} <span className="tabular font-medium text-ink">{counts[s] ?? 0}</span>
          </span>
        ))}
      </div>
    </div>
  )
}
