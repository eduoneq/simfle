/** 표 칸 안에서 바로 고치는 입력 — 연필 버튼 → 입력 + 저장/취소. Enter 저장, Esc 취소, 실패 사유는 칸 아래에 그대로 보여 줍니다. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Pencil, X } from 'lucide-react'
import { errorMessage, fieldErrors } from '@/lib/api'
import { HTTP_URL_MESSAGE, isHttpUrl } from '@/lib/url'
import { cn } from '@/lib/cn'
import { Button } from '@/components/ui/button'

export function InlineEdit({
  value,
  onSave,
  label,
  field,
  type = 'text',
  placeholder = '없음',
  inputPlaceholder,
  display,
  maxLength,
  className,
}: {
  value: string | null
  /** 실패하면 예외를 던져 주세요 — 서버 사유를 칸 아래에 보여 줍니다. */
  onSave: (next: string) => Promise<unknown>
  /** 화면 낭독기용 이름 (예: '@minji.skin 게시물 URL') */
  label: string
  /** 서버 필드 오류 키 (예: 'content_url') */
  field: string
  type?: 'text' | 'url'
  placeholder?: string
  inputPlaceholder?: string
  display?: ReactNode
  maxLength?: number
  className?: string
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const editButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (editing) inputRef.current?.focus()
  }, [editing])

  function start() {
    setDraft(value ?? '')
    setError(null)
    setEditing(true)
  }

  function stop() {
    setEditing(false)
    setError(null)
    window.setTimeout(() => editButtonRef.current?.focus(), 0)
  }

  async function save() {
    const next = draft.trim()
    if (next === (value ?? '')) {
      stop()
      return
    }
    // 주소 칸은 서버와 같은 규칙(http·https)으로 먼저 알려 줍니다. 비우기는 그대로 저장합니다.
    if (type === 'url' && next && !isHttpUrl(next)) {
      setError(HTTP_URL_MESSAGE)
      inputRef.current?.focus()
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onSave(next)
      stop()
    } catch (err) {
      setError(fieldErrors(err)[field] ?? errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  if (!editing) {
    return (
      <div className={cn('flex min-w-0 items-center gap-1', className)}>
        <div className="min-w-0 flex-1 truncate">{value ? (display ?? <span className="text-ink">{value}</span>) : <span className="text-ink-3">{placeholder}</span>}</div>
        <Button ref={editButtonRef} variant="ghost" size="icon-sm" aria-label={`${label} ${value ? '수정' : '입력'}`} title={value ? '수정' : '입력'} onClick={start}>
          <Pencil className="size-3.5" />
        </Button>
      </div>
    )
  }

  return (
    <form
      className={cn('min-w-0', className)}
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      noValidate
    >
      <div className="flex items-center gap-1">
        <input
          ref={inputRef}
          type={type}
          inputMode={type === 'url' ? 'url' : undefined}
          value={draft}
          maxLength={maxLength}
          placeholder={inputPlaceholder}
          aria-label={label}
          aria-invalid={error ? true : undefined}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              stop()
            }
          }}
          disabled={saving}
          className="h-8 w-full min-w-0 rounded-lg border border-line-strong bg-white px-2.5 text-[13px] text-ink placeholder:text-ink-3 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-500/15 aria-[invalid=true]:border-rose-400"
        />
        <Button type="submit" size="icon-sm" aria-label="저장" title="저장 (Enter)" loading={saving}>
          {!saving && <Check className="size-4" />}
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="취소" title="취소 (Esc)" onClick={stop} disabled={saving}>
          <X className="size-4" />
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-1 max-w-[320px] whitespace-normal text-xs font-medium leading-snug text-rose-600">
          {error}
        </p>
      )}
    </form>
  )
}
