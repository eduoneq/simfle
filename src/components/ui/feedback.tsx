/** 빈 상태·오류·로딩·데모 표시·KPI 카드·페이지 머리글 */
import type { ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, FlaskConical, Info, RefreshCw } from 'lucide-react'
import { cn } from '@/lib/cn'
import { errorMessage } from '@/lib/api'
import { useMeta } from '@/lib/session'
import { Button } from './button'
import { Waveform } from './motion'

/* ── 브랜드 일러스트 (public/assets/illustrations, Higgsfield 생성 · docs/HIGGSFIELD.md) ──
 * 종이·잉크·라임 형광펜 한 줄. 빈 상태·로그인·완료 화면에만 씁니다(표·차트 화면에 장식으로 넣지 않음).
 */
const ILL = (name: string) => `/assets/illustrations/${name}.webp`
export const ILLUSTRATIONS = {
  stampSheet: ILL('stamp-sheet'),
  keyTag: ILL('key-tag'),
  parcel: ILL('parcel'),
  envelopeCheck: ILL('envelope-check'),
  magnifierCards: ILL('magnifier-cards'),
  paperStack: ILL('paper-stack'),
  chartSheet: ILL('chart-sheet'),
  clipboardList: ILL('clipboard-list'),
  plugSocket: ILL('plug-socket'),
  formDone: ILL('form-done'),
  keycapRun: ILL('keycap-run'),
  /* 예전 이름 — 같은 뜻의 새 그림으로 연결(새 코드는 위 이름을 씁니다) */
  approvalStamp: ILL('stamp-sheet'),
  accessKey: ILL('key-tag'),
  runKeycap: ILL('keycap-run'),
  paperBundle: ILL('paper-stack'),
  requestPapers: ILL('stamp-sheet'),
  docCheck: ILL('envelope-check'),
  dataVault: ILL('paper-stack'),
  glassLayers: ILL('chart-sheet'),
  blocksNavy: ILL('clipboard-list'),
  serverStack: ILL('plug-socket'),
  formCheckDark: ILL('form-done'),
} as const
export type IllustrationKey = keyof typeof ILLUSTRATIONS

export function EmptyState({
  title,
  titleAs: TitleTag = 'p',
  description,
  illustration,
  icon,
  action,
  className,
  compact,
}: {
  title: ReactNode
  /** 화면 전체가 빈 상태일 때(찾을 수 없는 페이지 등)는 'h1' 로 화면 제목을 겸합니다. */
  titleAs?: 'h1' | 'h2' | 'p'
  description?: ReactNode
  illustration?: IllustrationKey
  icon?: ReactNode
  action?: ReactNode
  className?: string
  compact?: boolean
}) {
  return (
    <div className={cn('sf-rise flex flex-col items-center justify-center text-center', compact ? 'gap-2 px-4 py-8' : 'gap-3 px-6 py-14', className)}>
      {illustration ? (
        <img src={ILLUSTRATIONS[illustration]} alt="" width={compact ? 88 : 120} height={compact ? 88 : 120} className={cn('object-contain', compact ? 'size-[88px]' : 'size-[120px]')} loading="lazy" decoding="async" />
      ) : icon ? (
        <div className="grid size-12 place-items-center rounded-2xl bg-slate-100 text-ink-2">{icon}</div>
      ) : null}
      <div className="max-w-sm">
        <TitleTag className="text-[15px] font-semibold text-ink">{title}</TitleTag>
        {description && <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{description}</p>}
      </div>
      {action}
    </div>
  )
}

/** API 오류를 화면에 그대로 보여 줍니다. (실패 사유 표시) */
export function ErrorAlert({ error, title = '처리하지 못했어요', onRetry, className }: { error: unknown; title?: string; onRetry?: () => void; className?: string }) {
  if (!error) return null
  return (
    <div role="alert" className={cn('flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800', className)}>
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{title}</p>
        <p className="mt-0.5 break-words">{errorMessage(error)}</p>
      </div>
      {onRetry && (
        <Button variant="danger-outline" size="xs" icon={<RefreshCw className="size-3.5" />} onClick={onRetry}>
          다시 시도
        </Button>
      )}
    </div>
  )
}

export function Notice({ tone = 'info', title, children, className, icon }: { tone?: 'info' | 'warn' | 'demo' | 'success'; title?: ReactNode; children?: ReactNode; className?: string; icon?: ReactNode }) {
  const styles = {
    info: 'border-brand-200 bg-brand-50 text-brand-900',
    warn: 'border-amber-200 bg-amber-50 text-amber-900',
    demo: 'border-violet-200 bg-violet-50 text-violet-950',
    success: 'border-mint-line bg-mint text-ink',
  }[tone]
  const Icon = tone === 'demo' ? FlaskConical : tone === 'warn' ? AlertTriangle : tone === 'success' ? CheckCircle2 : Info
  return (
    <div className={cn('flex items-start gap-3 rounded-xl border px-4 py-3 text-[13px] leading-relaxed', styles, className)}>
      {icon ?? <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />}
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cn(title && 'mt-0.5')}>{children}</div>}
      </div>
    </div>
  )
}

/** 데모(모형) 기능 표시 — 과업명세 "모형 기능은 화면에 데모라고 표시" */
export function DemoBadge({ title = '실제 외부 연동 없이 동작을 흉내 내는 데모예요. 실제 광고주·인플루언서·발송이 아니에요.', label = '데모', className }: { title?: string; label?: string; className?: string }) {
  return (
    <span title={title} className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-violet-50 px-2 py-0.5 text-xs font-medium text-violet-800 ring-1 ring-inset ring-violet-200', className)}>
      <FlaskConical className="size-3" aria-hidden />
      {label}
    </span>
  )
}

/**
 * API가 멈추거나 SMTP 키가 빠졌을 때. 데모로 일부러 끈 기능은 여기 넣지 않습니다.
 * audience 'admin'(운영 콘솔): 서버가 준 설명(환경 변수 이름 포함)을 그대로 보여 줍니다.
 * audience 'public'(광고주·인플루언서·공개 화면): 서버가 준 public_detail 한 줄만(null 이면 숨김). /api/meta 자체를 못 읽으면 '잠시 뒤 다시'.
 * 그 밖의 설정 항목(예: 메일 링크 주소)은 운영자가 고칠 일이라 공개 화면에는 내지 않습니다.
 */
export function SetupBanner({ audience = 'admin' }: { audience?: 'admin' | 'public' }) {
  const meta = useMeta()
  if (meta.isLoading) return null
  if (audience === 'public') {
    // 공개 화면은 서버가 준 public_detail 만 씁니다(detail 은 환경 변수 이름이 든 운영자 전용 문장). null 인 항목은 띄우지 않습니다.
    const lines = (meta.data?.setup_needed ?? []).filter((item) => item.public_detail)
    if (!meta.error && !lines.length) return null
    return (
      <div role="status" className="border-b border-amber-200 bg-amber-50 text-[13px] leading-relaxed text-amber-950">
        <div className="mx-auto w-full max-w-5xl px-4 py-2.5 sm:px-6">
          {meta.error ? (
            <p>지금 서비스를 열 수 없어요. 잠시 뒤 다시 열어 주세요.</p>
          ) : (
            lines.map((item) => <p key={item.id}>{item.public_detail}</p>)
          )}
        </div>
      </div>
    )
  }
  if (meta.error) {
    return (
      <div role="status" className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-[13px] leading-relaxed text-amber-950 sm:px-6">
        <p className="font-medium">설정 필요</p>
        <p className="mt-1">{errorMessage(meta.error)}</p>
      </div>
    )
  }
  const items = meta.data?.setup_needed ?? []
  if (!items.length) return null
  return (
    <div role="status" className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-[13px] leading-relaxed text-amber-950 sm:px-6">
      {items.map((item) => (
        <p key={item.id}>
          <span className="font-medium">{item.label}</span>
          <span> — {item.detail}</span>
        </p>
      ))}
    </div>
  )
}

export function Spinner({ className, label }: { className?: string; label?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2 text-sm text-ink-2', className)} role="status">
      <Waveform bars={5} tone="brand" className="h-3.5" />
      {label ?? <span className="sr-only">불러오는 중</span>}
    </span>
  )
}

/**
 * 공용 로딩 뼈대 — 화면별 맞춤 뼈대 대신 제목 한 줄 + 카드 세 줄 모양 하나를 씁니다.
 * 글자는 스크린 리더에만 읽힙니다(화면에는 뼈대만).
 */
export function LoadingBlock({ label = '불러오는 중…', className }: { label?: string; className?: string }) {
  return (
    <div className={cn('w-full space-y-4 py-6', className)} role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <div className="sf-skeleton h-6 w-48 rounded-lg" aria-hidden />
      <div className="space-y-2.5" aria-hidden>
        <div className="sf-skeleton h-16 rounded-2xl" />
        <div className="sf-skeleton h-16 rounded-2xl [animation-delay:120ms]" />
        <div className="sf-skeleton h-16 rounded-2xl [animation-delay:240ms]" />
      </div>
    </div>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('sf-skeleton rounded-lg', className)} aria-hidden />
}

/* ── KPI 카드 ──────────────────────────────────────────── */

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'blue',
  className,
  onClick,
}: {
  label: ReactNode
  value: ReactNode
  hint?: ReactNode
  icon?: ReactNode
  tone?: 'blue' | 'green' | 'amber' | 'red' | 'violet' | 'slate'
  className?: string
  onClick?: () => void
}) {
  const iconTone = {
    blue: 'bg-brand-50 text-brand-600',
    green: 'bg-emerald-50 text-emerald-600',
    amber: 'bg-amber-50 text-amber-600',
    red: 'bg-rose-50 text-rose-600',
    violet: 'bg-violet-50 text-violet-600',
    slate: 'bg-slate-100 text-slate-600',
  }[tone]
  const Comp = onClick ? 'button' : 'div'
  return (
    <Comp
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={cn('flex w-full items-start gap-3 rounded-2xl border border-line bg-white p-4 text-left shadow-card', onClick && 'transition-colors hover:border-brand-200 hover:bg-brand-50/30', className)}
    >
      {icon && <div className={cn('grid size-10 shrink-0 place-items-center rounded-xl', iconTone)}>{icon}</div>}
      <div className="min-w-0">
        <p className="text-[13px] text-ink-2">{label}</p>
        <p className="tabular mt-0.5 text-2xl font-semibold tracking-tight text-ink">{value}</p>
        {hint && <p className="mt-0.5 text-xs text-ink-2">{hint}</p>}
      </div>
    </Comp>
  )
}

/* ── 페이지 머리글 ─────────────────────────────────────── */

/**
 * 화면 머리글. eyebrow 는 화면이 속한 맥락(예: '캠페인으로 돌아가기' 링크)만. 기능 번호(053-F0x)는 화면에 쓰지 않습니다(docs/SIMFLE_UI.md 8장).
 * titleAside 는 제목 옆에 붙지만 제목(h1)의 이름에는 들어가지 않는 표시(데모 배지 등)입니다.
 */
export function PageHeader({
  title,
  titleAside,
  description,
  actions,
  eyebrow,
  className,
}: {
  title: ReactNode
  titleAside?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  eyebrow?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-end justify-between gap-4', className)}>
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 flex items-center gap-2 text-xs font-medium text-brand-700">{eyebrow}</div>}
        {titleAside ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h1 className="text-[22px] font-semibold tracking-tight text-ink">{title}</h1>
            {titleAside}
          </div>
        ) : (
          <h1 className="text-[22px] font-semibold tracking-tight text-ink">{title}</h1>
        )}
        {description && <p className="mt-1 max-w-3xl text-sm text-ink-2">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/** 페이지 번호 */
export function Pagination({ page, pageSize, total, onChange }: { page: number; pageSize: number; total: number; onChange: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (pages <= 1) return null
  return (
    <div className="flex items-center justify-between gap-3 px-5 py-3 text-[13px] text-ink-2">
      <span className="tabular">
        {total.toLocaleString('ko-KR')}건 중 {((page - 1) * pageSize + 1).toLocaleString('ko-KR')}–{Math.min(page * pageSize, total).toLocaleString('ko-KR')}
      </span>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="xs" disabled={page <= 1} onClick={() => onChange(page - 1)}>
          이전
        </Button>
        <span className="tabular px-2">
          {page} / {pages}
        </span>
        <Button variant="outline" size="xs" disabled={page >= pages} onClick={() => onChange(page + 1)}>
          다음
        </Button>
      </div>
    </div>
  )
}
