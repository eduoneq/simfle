import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router'
import { cn } from '@/lib/cn'
import { DrawCheck, Waveform } from './motion'

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'danger-outline' | 'success'
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm'

const base =
  'sf-press inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap font-bold disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600'

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-brand-600 text-white shadow-sm hover:bg-brand-700 active:bg-brand-800',
  secondary: 'bg-brand-50 text-brand-700 hover:bg-brand-100 active:bg-brand-200',
  outline: 'border border-line-strong bg-white text-ink shadow-sm hover:bg-slate-50 active:bg-slate-100',
  ghost: 'text-ink-2 hover:bg-slate-100 hover:text-ink active:bg-slate-200',
  danger: 'bg-rose-600 text-white shadow-sm hover:bg-rose-700 active:bg-rose-800',
  'danger-outline': 'border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 active:bg-rose-100',
  // emerald-600 위 흰 글자는 대비가 3.6:1 이라 작은 글자 기준(4.5:1)에 못 미칩니다 — 한 단계 진한 700(5.4:1)을 씁니다.
  success: 'bg-emerald-700 text-white shadow-sm hover:bg-emerald-800 active:bg-emerald-900',
}

/** 터치 화면(pointer: coarse)에서는 누르는 영역을 40px 이상으로 키웁니다(마우스 화면의 밀도는 그대로). */
const sizes: Record<ButtonSize, string> = {
  xs: 'h-7 rounded-lg px-2 text-xs pointer-coarse:min-h-10',
  sm: 'h-8 rounded-lg px-3 text-[13px] pointer-coarse:min-h-10',
  md: 'h-9 rounded-xl px-3.5 text-sm pointer-coarse:min-h-10',
  lg: 'h-11 rounded-xl px-5 text-[15px]',
  icon: 'h-9 w-9 rounded-xl pointer-coarse:size-10',
  'icon-sm': 'h-8 w-8 rounded-lg pointer-coarse:size-10',
}

export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', className?: string): string {
  return cn(base, variants[variant], sizes[size], className)
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  /** 처리 중 — 아이콘 자리에 작은 파형이 움직이고 버튼은 잠깁니다. */
  loading?: boolean
  /** 방금 끝남 — 아이콘 자리에 체크가 그려집니다(useFlash 와 함께). */
  success?: boolean
  icon?: ReactNode
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading = false, success = false, icon, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button ref={ref} type={type} className={buttonClass(variant, size, className)} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <Waveform bars={4} tone="current" className="h-3.5" /> : success ? <DrawCheck /> : icon}
      {children}
    </button>
  )
})

export interface LinkButtonProps extends LinkProps {
  variant?: ButtonVariant
  size?: ButtonSize
  icon?: ReactNode
}

export function LinkButton({ variant = 'outline', size = 'md', icon, className, children, ...rest }: LinkButtonProps) {
  return (
    <Link className={buttonClass(variant, size, className)} {...rest}>
      {icon}
      {children}
    </Link>
  )
}
