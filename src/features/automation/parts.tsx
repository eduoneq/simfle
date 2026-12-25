/**
 * 자동화 화면 조각 — 작업 아이콘·이름, 데모 결과물 주소, 실패 사유 + "무엇을 고칠지" 안내, 실행 버튼, 스위치.
 * 자동화 실패 추적 화면·실행 기록 서랍·캠페인 상세 "자동화" 탭(JobList)이 함께 씁니다.
 */
import { useId, type ReactNode } from 'react'
import { Link } from 'react-router'
import { BookOpenText, CheckCircle2, ClipboardList, Copy, FileSpreadsheet, FlaskConical, FolderPlus, PencilLine, Play, RotateCw, type LucideIcon } from 'lucide-react'
import type { AutomationJobItem, JobRequirementField } from '../../../shared/automation'
import { JOB_TYPE_LABEL, JOB_TYPES, type JobType } from '../../../shared/domain'
import type { AutomationJob } from '../../../shared/types'
import { cn } from '@/lib/cn'
import { Button, type ButtonSize } from '@/components/ui/button'
import { DemoBadge } from '@/components/ui/feedback'
import { Waveform } from '@/components/ui/motion'
import { Badge } from '@/components/ui/surface'
import { actionFor, copyText, type RunVars } from './api'

/* ── 작업 종류 ─────────────────────────────────────────── */

export const JOB_ICON: Record<JobType, LucideIcon> = {
  folder: FolderPlus,
  form: ClipboardList,
  guide: BookOpenText,
  sheet: FileSpreadsheet,
}

/** 표·목록용 짧은 설명 (무엇을 만들고 무엇이 필요한지) */
export const JOB_SHORT: Record<JobType, string> = {
  folder: '자료 공유 폴더',
  form: '모집 신청서 · 마감일 필요',
  guide: '제작 가이드 · 본문 20자 이상',
  sheet: '참여 관리 시트 · 폴더 먼저',
}

/** 실행 조건 (서랍·안내 띠) */
export const JOB_REQUIREMENT: Record<JobType, string> = {
  folder: '캠페인 이름에 \\ / : * ? " < > | 를 쓰지 않아야 해요.',
  form: '모집 마감일이 있고, 오늘(서울 기준) 이후여야 해요.',
  guide: '가이드 본문이 20자 이상이어야 해요.',
  sheet: '같은 캠페인의 ‘캠페인 폴더’ 작업이 먼저 성공해야 해요.',
}

export const FIELD_LABEL: Record<JobRequirementField, string> = {
  name: '캠페인 이름',
  recruit_deadline: '모집 마감일',
  guide_content: '가이드 본문',
  folder: '캠페인 폴더 작업',
}

/** 캠페인 정보 화면에서 고치는 항목 */
export function isCampaignField(field: JobRequirementField | null | undefined): field is Exclude<JobRequirementField, 'folder'> {
  return field === 'name' || field === 'recruit_deadline' || field === 'guide_content'
}

export function campaignInfoHref(campaignId: number, field?: JobRequirementField | null): string {
  return `/admin/campaigns/${campaignId}?tab=info${isCampaignField(field) ? `&focus=${field}` : ''}`
}

export function campaignAutomationHref(campaignId: number): string {
  return `/admin/campaigns/${campaignId}?tab=automation`
}

/** 캠페인별 작업 순서(최근 캠페인 먼저 → 폴더·신청서·가이드·시트) — 재실행해도 행 위치가 바뀌지 않습니다. */
export function sortJobs<T extends Pick<AutomationJob, 'campaign_id' | 'type'>>(jobs: T[]): T[] {
  return [...jobs].sort((a, b) => b.campaign_id - a.campaign_id || JOB_TYPES.indexOf(a.type) - JOB_TYPES.indexOf(b.type))
}

/** 작업 종류 아이콘 — 색은 상태(성공·실패)에만 쓰고, 종류는 모양으로만 구분합니다(무채색 한 벌). */
export function JobTypeIcon({ type, className }: { type: JobType; className?: string }) {
  const Icon = JOB_ICON[type]
  return (
    <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-ink-2', className)} aria-hidden>
      <Icon className="size-4" />
    </span>
  )
}

export function JobTypeCell({ type, className }: { type: JobType; className?: string }) {
  return (
    <div className={cn('flex min-w-0 items-center gap-2.5', className)}>
      <JobTypeIcon type={type} />
      <div className="min-w-0">
        <p className="whitespace-nowrap text-[13.5px] font-medium text-ink">{JOB_TYPE_LABEL[type]}</p>
        <p className="text-xs leading-snug text-ink-2">{JOB_SHORT[type]}</p>
      </div>
    </div>
  )
}

/* ── 데모 표시 ─────────────────────────────────────────── */

/** 데모 실행이 만든 결과물 주소 — 실제 파일이 아니므로 링크로 열지 않고, 복사만 할 수 있습니다. */
/** size 는 예전 호출을 위해 남겨 둡니다 — 12px 미만 글자를 쓰지 않으므로 크기는 하나입니다. */
export function DemoOutput({ url, className }: { url: string; className?: string; size?: 'sm' | 'md' }) {
  return (
    <span className={cn('inline-flex max-w-full items-center gap-1.5', className)}>
      <code
        className="min-w-0 truncate rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-ink-2"
        title={`${url} — 데모 실행이 만든 주소예요. 실제 Google 서비스에 만든 파일이 아니에요.`}
      >
        {url}
      </code>
      <DemoBadge title="데모 실행이 만든 주소예요. 실제 외부 서비스에는 아무것도 만들지 않았어요." />
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          void copyText(url)
        }}
        className="grid size-7 shrink-0 place-items-center rounded-md text-ink-3 transition-colors hover:bg-slate-100 hover:text-ink pointer-coarse:size-10"
        aria-label="결과물 주소 복사"
        title="주소 복사"
      >
        <Copy className="size-3.5" aria-hidden />
      </button>
    </span>
  )
}

/** 다음 실행이 실패 연습(데모)으로 실패할 예정임을 표시 */
export function SimulateBadge({ className, short }: { className?: string; short?: boolean }) {
  return <DemoBadge label={short ? '실패 연습' : '실패 연습 켜짐'} title="실패 연습(데모): 다음 실행 1회는 일부러 실패하고 저절로 꺼져요." className={className} />
}

/* ── 실패 사유 · 고칠 곳 안내 ───────────────────────────── */

/**
 * "지금 다시 실행하면?" 안내 — 캠페인 정보에서 고칠 것이면 '캠페인 정보 고치기' 링크,
 * 조건이 이미 갖춰졌으면 재실행해도 된다는 안내를 보여 줍니다.
 */
export function PrecheckHint({
  job,
  onShowCampaignJobs,
  className,
}: {
  job: AutomationJobItem
  /** 시트가 폴더를 기다릴 때 같은 캠페인 작업을 보여 주는 동작 (없으면 캠페인 자동화 탭으로 이동) */
  onShowCampaignJobs?: () => void
  className?: string
}) {
  const p = job.precheck
  if (!p || job.status === 'running' || job.status === 'succeeded') return null
  const differs = !!p.message && p.message !== job.last_error
  // 아직 한 번도 실행하지 않은 작업은 버튼이 '실행'이므로 안내도 '실행'으로 맞춥니다(실패 사유 문장은 '재실행' 기준).
  const message = job.status === 'pending' ? p.message?.replace(/재실행해 주세요/g, '실행해 주세요') : p.message
  if (p.ok) {
    return (
      <p className={cn('flex items-start gap-1.5 text-[12.5px] font-medium leading-snug text-emerald-700', className)}>
        <CheckCircle2 className="mt-px size-3.5 shrink-0" aria-hidden />
        <span>
          {job.status === 'failed' ? '필요한 정보가 갖춰졌어요. 재실행하면 성공할 수 있어요.' : '실행 조건을 모두 갖췄어요.'}
          {job.simulate_failure && <span className="font-normal text-status-warning"> 단, 실패 연습(데모)이 켜져 있어 다음 실행은 실패해요.</span>}
        </span>
      </p>
    )
  }
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1', className)}>
      {(differs || job.status === 'pending') && (
        <p className="basis-full text-[12.5px] leading-snug text-amber-800">
          <span className="font-semibold">{job.status === 'pending' ? '실행 전 확인' : '지금 상태'}:</span> {message}
        </p>
      )}
      {isCampaignField(p.field) ? (
        <Link
          to={campaignInfoHref(job.campaign_id, p.field)}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-brand-700 hover:underline pointer-coarse:min-h-10"
        >
          <PencilLine className="size-3.5" aria-hidden />
          캠페인 정보 고치기
          <span className="font-normal text-ink-2">({FIELD_LABEL[p.field]})</span>
        </Link>
      ) : p.field === 'folder' ? (
        onShowCampaignJobs ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onShowCampaignJobs()
            }}
            className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-brand-700 hover:underline pointer-coarse:min-h-10"
          >
            <FolderPlus className="size-3.5" aria-hidden />
            ‘캠페인 폴더’ 작업 먼저 보기
          </button>
        ) : (
          <span className="inline-flex items-center gap-1 text-[12.5px] font-medium text-ink-2">
            <FolderPlus className="size-3.5" aria-hidden />
            ‘캠페인 폴더’ 작업을 먼저 성공시켜 주세요
          </span>
        )
      ) : null}
    </div>
  )
}

/* ── 실행·재실행 버튼 ──────────────────────────────────── */

export function RunButton({
  job,
  running,
  onRun,
  size = 'sm',
  className,
  emphasize,
}: {
  job: AutomationJobItem
  running: boolean
  onRun: (vars: RunVars) => void
  size?: ButtonSize
  className?: string
  /** 화면의 주 버튼으로 쓸 때(서랍 아래 고정 버튼처럼 한 화면에 하나뿐일 때)만 true */
  emphasize?: boolean
}) {
  const action = actionFor(job.status)
  if (!action && !running) return null
  // 서버가 '실행 중'으로 알려 준 작업은 이전 시도가 있으면 재실행 중입니다.
  const label = action === 'retry' || (!action && job.attempts > 0) ? '재실행' : '실행'
  const ready = job.precheck?.ok ?? true
  // 목록에는 행마다 버튼이 있으므로 주 버튼(파랑 채움)을 쓰지 않습니다 — 조건이 갖춰진 것만 옅은 파랑으로 눈에 띄게.
  const variant = emphasize ? (ready ? 'primary' : 'outline') : ready ? 'secondary' : 'outline'
  return (
    <Button
      variant={variant}
      size={size}
      className={className}
      disabled={!action}
      loading={running}
      icon={action === 'retry' ? <RotateCw className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
      onClick={(e) => {
        e.stopPropagation()
        if (action) onRun({ job, action })
      }}
      aria-label={`${job.company_name ? `${job.company_name} ` : ''}${JOB_TYPE_LABEL[job.type]} 작업 ${running ? `${label} 중` : label}`}
      title={!ready && job.precheck?.message ? `아직 조건이 맞지 않아 ${job.status === 'pending' ? '' : '다시 '}실패할 수 있어요: ${job.precheck.message}` : undefined}
    >
      {running ? `${label} 중` : label}
    </Button>
  )
}

/* ── 스위치 (실패 연습) ───────────────────────────────── */

export function Switch({
  checked,
  onChange,
  disabled,
  label,
  description,
  busy,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  label: ReactNode
  description?: ReactNode
  busy?: boolean
}) {
  const id = useId()
  return (
    <div className={cn('flex items-start gap-3', disabled && 'opacity-60')}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={description ? `${id}-desc` : undefined}
        disabled={disabled || busy}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:cursor-not-allowed',
          checked ? 'bg-brand-600' : 'bg-slate-300',
        )}
      >
        <span
          className={cn('inline-grid size-5 place-items-center rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[22px]' : 'translate-x-0.5')}
        >
          {busy && <Waveform bars={3} tone="brand" className="h-3" />}
        </span>
      </button>
      <div className="min-w-0">
        <p id={`${id}-label`} className="text-[13.5px] font-semibold text-ink">
          {label}
        </p>
        {description && (
          <p id={`${id}-desc`} className="mt-0.5 text-[12.5px] leading-relaxed text-ink-2">
            {description}
          </p>
        )}
      </div>
    </div>
  )
}

/* ── 실행 주체 ─────────────────────────────────────────── */

export function ActorBadge({ actor }: { actor: string }) {
  return (
    <Badge tone={actor === '운영자' ? 'blue' : 'slate'} className="px-1.5 py-0">
      {actor}
    </Badge>
  )
}

/** 실행 시간 (ms) → "1초 미만" / "3초" / "1분 5초" */
export function formatElapsed(startIso: string, endIso: string): string {
  const ms = new Date(endIso).getTime() - new Date(startIso).getTime()
  if (!Number.isFinite(ms) || ms < 0) return '-'
  if (ms < 1000) return '1초 미만'
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}초`
  const m = Math.floor(s / 60)
  return s % 60 ? `${m}분 ${s % 60}초` : `${m}분`
}

/** 데모 실행 안내 한 줄 — 같은 목록의 데모 배지가 색을 맡으므로 글자는 무채색 */
export function DemoLine({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn('flex items-start gap-1.5 text-xs leading-relaxed text-ink-2', className)}>
      <FlaskConical className="mt-0.5 size-3.5 shrink-0 text-ink-3" aria-hidden />
      <span>{children}</span>
    </p>
  )
}
