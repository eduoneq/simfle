/** 백업 화면 공용 조각 — 종류 배지, 복사 버튼, 명령 블록, 체크섬 표시 */
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { Copy } from 'lucide-react'
import { BACKUP_KIND_LABEL, sumCounts, tableLabel, type BackupItem, type TableCounts } from '../../../shared/backup'
import { DrawCheck, useFlash } from '@/components/ui/motion'
import { Badge, type Tone } from '@/components/ui/surface'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/format'

// 의미 있는 두 가지(복원 직전 = 주의, 확인 필요 = 오류)만 색으로, 나머지는 무채색 — 보라·청록을 나란히 쓰지 않습니다.
const KIND_TONE: Record<BackupItem['kind'], Tone> = {
  manual: 'neutral',
  'pre-restore': 'amber',
  cli: 'slate',
  drill: 'slate',
  unknown: 'red',
}

export function KindBadge({ kind }: { kind: BackupItem['kind'] }) {
  const title =
    kind === 'pre-restore'
      ? '복원하기 직전 상태를 자동으로 남긴 백업이에요. 이 백업으로 복원하면 복원을 되돌려요.'
      : kind === 'cli'
        ? '서버에서 npm run backup으로 만든 백업이에요.'
        : kind === 'unknown'
          ? '백업 형식이 아니라서 복원할 수 없어요.'
          : undefined
  return (
    <Badge tone={KIND_TONE[kind]} dot title={title}>
      {kind === 'unknown' ? '확인 필요' : BACKUP_KIND_LABEL[kind]}
    </Badge>
  )
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* 아래 대체 방식 */
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch {
    return false
  }
}

export function CopyButton({ text, label, className, tone = 'light' }: { text: string; label: string; className?: string; tone?: 'light' | 'dark' }) {
  const [done, flash] = useFlash(1500)
  return (
    <button
      type="button"
      aria-label={`${label} 복사`}
      title="복사"
      onClick={async () => {
        if (await copyText(text)) {
          flash()
          toast.success('복사했어요', { description: text.length > 80 ? `${text.slice(0, 80)}…` : text })
        } else {
          toast.error('복사하지 못했어요. 글자를 직접 선택해 복사해 주세요.')
        }
      }}
      className={cn(
        'sf-press inline-grid size-7 shrink-0 place-items-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-600 pointer-coarse:size-10',
        tone === 'dark' ? 'text-slate-400 hover:bg-white/10 hover:text-white' : 'text-ink-3 hover:bg-slate-100 hover:text-ink',
        className,
      )}
    >
      {done ? <DrawCheck className={cn('size-3.5', tone === 'dark' ? 'text-emerald-300' : 'text-status-success')} /> : <Copy className="size-3.5" aria-hidden />}
    </button>
  )
}

/** 터미널 명령 한 줄 (어두운 코드 블록 + 복사) */
export function CommandBlock({ command, description }: { command: string; description?: string }) {
  return (
    <div className="min-w-0">
      {description && <p className="mb-1 text-xs text-ink-2">{description}</p>}
      <div className="flex items-center gap-2 rounded-xl bg-slate-900 py-1.5 pl-3 pr-1.5 ring-1 ring-slate-800">
        <span className="select-none font-mono text-xs text-slate-400" aria-hidden>
          $
        </span>
        <code className="scrollbar-thin min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs leading-6 text-slate-100">{command}</code>
        <CopyButton text={command} label="명령" tone="dark" />
      </div>
    </div>
  )
}

/** 파일 경로 (밝은 칸 + 복사). 긴 경로도 끝(파일 이름)까지 보이도록 줄을 바꿉니다. */
export function PathLine({ label, path }: { label: string; path: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-ink-2">{label}</p>
      <div className="mt-1 flex items-start gap-1 rounded-lg border border-line bg-slate-50 py-1 pl-2.5 pr-1">
        <code className="min-w-0 flex-1 break-all py-0.5 font-mono text-xs leading-5 text-ink">{path}</code>
        <CopyButton text={path} label={label} />
      </div>
    </div>
  )
}

/** 테이블별 행 수 (작은 2~3단 목록) */
export function CountsGrid({ counts, title, className }: { counts: TableCounts; title: ReactNode; className?: string }) {
  const entries = Object.entries(counts)
  return (
    <div className={cn('rounded-xl border border-line', className)}>
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <p className="text-xs font-medium text-ink-2">{title}</p>
        <span className="tabular text-xs font-semibold text-ink">총 {formatNumber(sumCounts(counts))}행</span>
      </div>
      <dl className="grid grid-cols-2 gap-x-5 gap-y-1.5 px-4 py-3 sm:grid-cols-3">
        {entries.map(([t, n]) => (
          <div key={t} className="flex min-w-0 items-baseline justify-between gap-2">
            <dt className="truncate text-xs text-ink-2" title={t}>
              {tableLabel(t)}
            </dt>
            <dd className="tabular text-xs font-medium text-ink">{formatNumber(n)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/** 체크섬 앞 12자리 (전체는 title·복사로) */
export function ChecksumText({ value, className }: { value: string | null | undefined; className?: string }) {
  if (!value) return <span className="text-ink-3">-</span>
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-0.5', className)}>
      <code className="truncate font-mono text-xs text-ink" title={value}>
        {value.slice(0, 12)}…
      </code>
      <CopyButton text={value} label="체크섬" />
    </span>
  )
}
