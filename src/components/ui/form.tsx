import {
  Children,
  cloneElement,
  forwardRef,
  Fragment,
  isValidElement,
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/cn'

const control =
  'w-full rounded-xl border border-line-strong bg-white px-3 text-sm text-ink shadow-[inset_0_1px_0_rgb(15_23_42/0.02)] placeholder:text-ink-3 transition-colors hover:border-slate-300 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-500/15 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-ink-3 aria-[invalid=true]:border-rose-400 aria-[invalid=true]:focus:ring-rose-500/15'

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(function Input(
  { className, invalid, ...rest },
  ref,
) {
  return <input ref={ref} aria-invalid={invalid || undefined} className={cn(control, 'h-10', className)} {...rest} />
})

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(function Textarea(
  { className, invalid, rows = 4, ...rest },
  ref,
) {
  return <textarea ref={ref} rows={rows} aria-invalid={invalid || undefined} className={cn(control, 'py-2.5 leading-relaxed', className)} {...rest} />
})

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }>(function Select(
  { className, invalid, children, ...rest },
  ref,
) {
  return (
    <div className={cn('relative', className)}>
      <select ref={ref} aria-invalid={invalid || undefined} className={cn(control, 'h-10 appearance-none pr-9')} {...rest}>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
    </div>
  )
})

export function Checkbox({ className, label, description, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label?: ReactNode; description?: ReactNode }) {
  const id = useId()
  const inputId = rest.id ?? id
  return (
    <label htmlFor={inputId} className={cn('inline-flex cursor-pointer items-start gap-2.5 text-sm', rest.disabled && 'cursor-not-allowed opacity-60', className)}>
      <input
        id={inputId}
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 cursor-pointer rounded border-line-strong accent-brand-600"
        {...rest}
      />
      {(label || description) && (
        <span className="leading-snug">
          {label && <span className="text-ink">{label}</span>}
          {description && <span className="mt-0.5 block text-xs text-ink-2">{description}</span>}
        </span>
      )}
    </label>
  )
}

export interface FieldProps {
  label: ReactNode
  htmlFor?: string
  required?: boolean
  hint?: ReactNode
  error?: string
  className?: string
  children: ReactNode
  aside?: ReactNode
}

type DescribableProps = { id?: string; 'aria-describedby'?: string; children?: ReactNode }

/**
 * 입력칸에 aria-describedby 를 더합니다 — 바로 아래 컴포넌트(Input·Select·NumberInput 처럼 받은 속성을 입력칸으로 넘기는 것)나 id 가 htmlFor 인 요소.
 * 아이콘을 겹치려고 div·span 으로 감쌌으면 그 안에서 id 가 맞는 요소를 찾아 답니다.
 */
function describe(node: ReactNode, controlId: string, msgId: string, top = true): ReactNode {
  if (!isValidElement<DescribableProps>(node)) return node
  const { id, children } = node.props
  const host = typeof node.type === 'string' || node.type === Fragment
  if (id === controlId || (top && !host)) {
    const prev = node.props['aria-describedby']
    return cloneElement(node, { 'aria-describedby': prev ? `${prev} ${msgId}` : msgId })
  }
  if (!host || children === undefined || children === null) return node
  return cloneElement(node, undefined, ...Children.toArray(children).map((c) => describe(c, controlId, msgId, false)))
}

/**
 * 라벨 + 컨트롤 + 도움말/오류.
 *  - 도움말·오류 문장은 입력칸의 aria-describedby 로 이어져, 칸에 들어가면 스크린 리더가 함께 읽습니다.
 *  - 오류 문장마다 role="alert" 를 달지 않습니다(빈 칸으로 보내면 칸 수만큼 알림이 겹쳐 읽혔습니다). 폼은 첫 오류 칸으로 포커스를 옮기거나 요약 안내를 보여 줍니다.
 *  - 필수 표시(*)는 화면에만 보이고, 스크린 리더는 라벨 뒤의 '(필수)'를 읽습니다.
 */
export function Field({ label, htmlFor, required, hint, error, className, children, aside }: FieldProps) {
  const message = error || hint
  const msgId = htmlFor && message ? `${htmlFor}-${error ? 'error' : 'hint'}` : undefined
  const control = msgId && htmlFor ? describe(children, htmlFor, msgId) : children
  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={htmlFor} className="text-[13px] font-medium text-ink">
          {label}
          {required && (
            <>
              <span className="ml-0.5 text-rose-600" aria-hidden="true">
                *
              </span>
              <span className="sr-only"> (필수)</span>
            </>
          )}
        </label>
        {aside}
      </div>
      {control}
      {error ? (
        <p id={msgId} className="text-xs font-medium text-rose-600">
          {error}
        </p>
      ) : hint ? (
        <p id={msgId} className="text-xs text-ink-2">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export function SearchInput({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className={cn('relative', className)}>
      <svg className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" strokeLinecap="round" />
      </svg>
      <input type="search" className={cn(control, 'h-10 pl-9')} {...rest} />
    </div>
  )
}
