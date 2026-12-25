/** 채널 분류 선택 — 설명이 붙은 라디오 카드 3개 (이름은 shared/domain 의 CHANNEL_TYPE_LABEL) */
import { useId } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { CHANNEL_TYPES, CHANNEL_TYPE_DESCRIPTION, type ChannelType } from '../../../shared/domain'
import { cn } from '@/lib/cn'
import { ChannelTypeBadge } from '@/components/status'
import { Waveform } from '@/components/ui/motion'

export function ChannelTypeChoice({
  value,
  onChange,
  pending,
  disabled,
  layout = 'row',
  counts,
  label = '채널 분류',
}: {
  value: ChannelType | null
  onChange: (v: ChannelType) => void
  /** 저장 중인 값(파형 표시) */
  pending?: ChannelType | null
  disabled?: boolean
  layout?: 'row' | 'stack'
  /** 값마다 덧붙일 안내 (예: "선택 중 3명이 이미 이 분류") */
  counts?: Partial<Record<ChannelType, string>>
  label?: string
}) {
  const name = useId()
  return (
    <div role="radiogroup" aria-label={label} className={cn('grid gap-2', layout === 'row' ? 'sm:grid-cols-3' : 'grid-cols-1')}>
      {CHANNEL_TYPES.map((t) => {
        const checked = value === t
        const busy = pending === t
        return (
          <label
            key={t}
            className={cn(
              'relative flex cursor-pointer gap-3 rounded-xl border p-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-500',
              layout === 'row' ? 'flex-col' : 'items-start',
              checked ? 'border-brand-600 bg-brand-50 ring-1 ring-inset ring-brand-600' : 'border-line bg-white hover:border-line-strong hover:bg-slate-50',
              disabled && 'cursor-not-allowed opacity-60',
            )}
          >
            <input
              type="radio"
              name={name}
              value={t}
              checked={checked}
              disabled={disabled}
              onChange={() => onChange(t)}
              className="sr-only"
            />
            <span className={cn('flex items-center justify-between gap-2', layout === 'stack' && 'order-last ml-auto shrink-0')}>
              {layout === 'row' && <ChannelTypeBadge type={t} />}
              {busy ? (
                <Waveform bars={4} tone="brand" className="h-4" label="저장 중" />
              ) : checked ? (
                <CheckCircle2 className="size-4 text-brand-600" aria-hidden />
              ) : (
                <span className="size-4 rounded-full border border-line-strong bg-white" aria-hidden />
              )}
            </span>
            <span className="min-w-0">
              {layout === 'stack' && <ChannelTypeBadge type={t} />}
              <span className={cn('block text-xs leading-relaxed text-ink-2', layout === 'stack' && 'mt-1.5')}>{CHANNEL_TYPE_DESCRIPTION[t]}</span>
              {counts?.[t] && <span className="mt-1 block text-xs font-medium text-ink-3">{counts[t]}</span>}
            </span>
          </label>
        )
      })}
    </div>
  )
}
