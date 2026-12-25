/**
 * 모달·서랍(드로어)·확인 대화상자 — 포털 + Esc 닫기 + 포커스 이동·가두기.
 *  - 여러 겹이 열려도 Esc 는 맨 위 한 겹만 닫습니다.
 *  - 맨 위 한 겹 안에서만 Tab/Shift+Tab 이 돕니다(끝에서 처음으로, 처음에서 끝으로). 누를 것이 없으면 패널에 머뭅니다.
 *  - 본문 스크롤 잠금은 열린 겹 수로 관리해, 모두 닫히면 원래대로 돌아옵니다.
 *  - onClose 가 렌더마다 새 함수여도 포커스를 다시 빼앗지 않습니다(열릴 때 한 번만 포커스).
 *    첫 포커스(모달·확인): [data-autofocus] → 첫 입력칸(input·textarea·select) → '닫기'가 아닌 첫 버튼 → 패널.
 *    첫 포커스(서랍): [data-autofocus] → 패널(읽으러 여는 상세라 선택 입력칸으로 뛰어들지 않음).
 *  - 닫히면 열기 전에 포커스가 있던 곳으로 돌려보냅니다.
 *  - 제목·설명을 aria-labelledby / aria-describedby 로 연결합니다.
 */
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cn } from '@/lib/cn'
import { Button, type ButtonVariant } from './button'

/** 열린 겹 순서 (맨 뒤가 맨 위) */
const overlayStack: symbol[] = []
let savedBodyOverflow: string | null = null

const TABBABLE = [
  'a[href]',
  'area[href]',
  'button',
  'input:not([type=hidden])',
  'select',
  'textarea',
  'iframe',
  'audio[controls]',
  'video[controls]',
  'details > summary:first-of-type',
  '[contenteditable]:not([contenteditable=false])',
  '[tabindex]',
].join(',')

function isTabbable(el: HTMLElement): boolean {
  if (el.tabIndex < 0 || el.matches(':disabled') || el.closest('[inert]')) return false
  // 화면에 그려지지 않는 것(display:none 조상, 닫힌 details 안 등)과 visibility:hidden 은 건너뜁니다.
  if (el.getClientRects().length === 0) return false
  return getComputedStyle(el).visibility !== 'hidden'
}

/** 라디오 묶음은 Tab 한 번에 한 칸(고른 것, 없으면 첫째)만 차지하므로 같은 이름의 나머지는 대표로 바꿔 셉니다. */
function radioKey(el: Element): string | null {
  return el instanceof HTMLInputElement && el.type === 'radio' && el.name ? `${el.form?.id ?? ''}|${el.name}` : null
}

/** 패널 안에서 Tab 으로 갈 수 있는 요소들(문서 순서) — 라디오 묶음은 대표 하나만 */
function tabbables(root: HTMLElement): HTMLElement[] {
  const all = Array.from(root.querySelectorAll<HTMLElement>(TABBABLE)).filter(isTabbable)
  const groups = new Map<string, HTMLElement>()
  for (const el of all) {
    const key = radioKey(el)
    if (!key) continue
    const cur = groups.get(key)
    if (!cur || (!(cur as HTMLInputElement).checked && (el as HTMLInputElement).checked)) groups.set(key, el)
  }
  return all.filter((el) => {
    const key = radioKey(el)
    return !key || groups.get(key) === el
  })
}

function firstFocusTarget(panel: HTMLElement): HTMLElement | null {
  return (
    panel.querySelector<HTMLElement>('[data-autofocus]:not([disabled])') ??
    panel.querySelector<HTMLElement>('input:not([type=hidden]):not([disabled]), textarea:not([disabled]), select:not([disabled])') ??
    panel.querySelector<HTMLElement>('button:not([data-close]):not([disabled])')
  )
}

function useOverlay(open: boolean, onClose: () => void, focus: 'first-field' | 'panel' = 'first-field') {
  const panelRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    const token = Symbol('overlay')
    overlayStack.push(token)
    const prev = document.activeElement as HTMLElement | null
    if (overlayStack.length === 1) {
      savedBodyOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
    }
    const isTop = () => overlayStack[overlayStack.length - 1] === token
    const onKey = (e: KeyboardEvent) => {
      if (!isTop()) return
      if (e.key === 'Escape') {
        e.stopPropagation()
        onCloseRef.current()
        return
      }
      if (e.key !== 'Tab' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
      const panel = panelRef.current
      if (!panel) return
      const list = tabbables(panel)
      if (list.length === 0) {
        e.preventDefault()
        panel.focus({ preventScroll: true })
        return
      }
      const active = document.activeElement
      const first = list[0]
      const last = list[list.length - 1]
      let target: HTMLElement | null = null
      if (!active || !panel.contains(active)) {
        // 패널 밖(알림 등)에 있던 포커스는 패널 안으로 데려옵니다.
        target = e.shiftKey ? last : first
      } else {
        // 지금 위치가 Tab 순서의 몇 번째인지 — 라디오는 묶음 대표로, 순서 밖 요소(tabindex=-1 본문·패널)는 문서 위치로 셉니다.
        const key = radioKey(active)
        const at = key ? list.findIndex((el) => radioKey(el) === key) : list.indexOf(active as HTMLElement)
        if (at >= 0) {
          if (e.shiftKey && at === 0) target = last
          else if (!e.shiftKey && at === list.length - 1) target = first
        } else if (e.shiftKey) {
          if (!list.some((el) => el.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING)) target = last
        } else if (!list.some((el) => active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) {
          target = first
        }
      }
      // 그 밖에는 브라우저 기본 순서대로 옮깁니다(패널 안에서 다음·이전 칸).
      if (!target) return
      e.preventDefault()
      target.focus()
    }
    document.addEventListener('keydown', onKey)
    // 열릴 때 한 번만 포커스
    const t = window.setTimeout(() => {
      const panel = panelRef.current
      if (!panel) return
      const auto = panel.querySelector<HTMLElement>('[data-autofocus]:not([disabled])')
      ;(focus === 'panel' ? (auto ?? panel) : (firstFocusTarget(panel) ?? panel)).focus({ preventScroll: true })
    }, 0)
    return () => {
      window.clearTimeout(t)
      document.removeEventListener('keydown', onKey)
      const idx = overlayStack.indexOf(token)
      if (idx >= 0) overlayStack.splice(idx, 1)
      if (overlayStack.length === 0) {
        document.body.style.overflow = savedBodyOverflow ?? ''
        savedBodyOverflow = null
      }
      if (prev && prev.isConnected) prev.focus?.({ preventScroll: true })
    }
  }, [open])
  return panelRef
}

export interface ModalProps {
  open: boolean
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl'
}

export function Modal({ open, onClose, title, description, children, footer, size = 'md' }: ModalProps) {
  const panelRef = useOverlay(open, onClose)
  const titleId = useId()
  const descId = useId()
  if (!open) return null
  const width = { sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' }[size]
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-6" role="presentation">
      <div className="sf-rise absolute inset-0 bg-slate-900/40 [--sf-rise:0px]" onClick={onClose} aria-hidden />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={cn('sf-pop relative flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-white shadow-pop outline-none sm:rounded-2xl', width)}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold text-ink">
              {title}
            </h2>
            {description && (
              <p id={descId} className="mt-1 text-[13px] text-ink-2">
                {description}
              </p>
            )}
          </div>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="닫기" data-close>
            <X className="size-4" />
          </Button>
        </div>
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-slate-50/60 px-5 py-3 sm:rounded-b-2xl">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export interface DrawerProps {
  open: boolean
  onClose: () => void
  title: ReactNode
  subtitle?: ReactNode
  headerExtra?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  width?: 'md' | 'lg' | 'xl'
}

/** 오른쪽에서 열리는 상세 패널 */
export function Drawer({ open, onClose, title, subtitle, headerExtra, children, footer, width = 'lg' }: DrawerProps) {
  const panelRef = useOverlay(open, onClose, 'panel')
  const titleId = useId()
  if (!open) return null
  const w = { md: 'sm:max-w-md', lg: 'sm:max-w-xl', xl: 'sm:max-w-3xl' }[width]
  return createPortal(
    <div className="fixed inset-0 z-40 flex justify-end" role="presentation">
      <div className="sf-rise absolute inset-0 bg-slate-900/30 [--sf-rise:0px]" onClick={onClose} aria-hidden />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className={cn('sf-sheet relative flex h-full w-full flex-col bg-white shadow-pop outline-none', w)}>
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <div id={titleId} className="text-base font-semibold text-ink">
              {title}
            </div>
            {subtitle && <div className="mt-1 text-[13px] text-ink-2">{subtitle}</div>}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {headerExtra}
            <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="닫기" data-close>
              <X className="size-4" />
            </Button>
          </div>
        </div>
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-white px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export interface ConfirmProps {
  open: boolean
  onClose: () => void
  onConfirm: () => void
  title: ReactNode
  description?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  variant?: ButtonVariant
  loading?: boolean
  children?: ReactNode
}

export function ConfirmDialog({ open, onClose, onConfirm, title, description, confirmLabel = '확인', cancelLabel = '취소', variant = 'primary', loading, children }: ConfirmProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          {/* 되돌릴 수 없는 작업(danger)은 실수로 Enter 를 눌러도 실행되지 않게 첫 포커스를 '취소' 쪽에 둡니다. */}
          <Button variant={variant} onClick={onConfirm} loading={loading} data-autofocus={variant === 'danger' ? undefined : true}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Modal>
  )
}
