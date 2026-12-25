/**
 * 천 단위 쉼표가 자동으로 붙는 숫자 입력 — "3000000" 을 치면 "3,000,000" 으로 보입니다.
 *  - 붙여 넣은 "3,000,000원", "₩3,000,000", "300만 원", "1억 5천만", 전각 숫자(３００) 도 금액으로 바꿉니다.
 *  - 소수("1,500,000.50")·음수·해석할 수 없는 글자("삼백만원")는 자릿수를 몰래 바꾸지 않고 그대로 보여 줘서,
 *    폼 검증이 "정수로 / 0 이상 / 숫자로 입력해 주세요" 를 안내하게 합니다. (예전에는 "300만원" 이 300 으로 바뀌었습니다)
 *  - 입력 중에는 커서 위치를 숫자 기준으로 유지하고, 앞자리 0 은 칸을 벗어날 때 정리합니다.
 */
import { forwardRef, useRef, type ChangeEvent, type FocusEvent, type InputHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'
import { Input } from '@/components/ui/form'

/** "0003000" → "3,000" (keepLeadingZeros 면 "0,003,000" 처럼 입력 중인 0 을 남깁니다) */
export function formatThousands(raw: string, opts: { keepLeadingZeros?: boolean } = {}): string {
  const all = raw.replace(/\D/g, '')
  const digits = opts.keepLeadingZeros ? all : all.replace(/^0+(?=\d)/, '')
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** "3,000,000" → 3000000. 빈 값이나 쉼표 붙은 정수가 아닌 값("1.5", "-3", "삼백")은 null */
export function parseDigits(v: string): number | null {
  const s = v.trim()
  if (!/^(\d{1,3}(,\d{3})+|\d+)$/.test(s)) return null
  return Number(s.replace(/,/g, ''))
}

const BIG_UNITS: Record<string, number> = { 억: 100_000_000, 만: 10_000 }
const SMALL_UNITS: Record<string, number> = { 천: 1_000, 백: 100, 십: 10 }

/** "300만" → 3000000, "1억5천만" → 150000000, "1.5억" → 150000000, "3만5천" → 35000. 해석할 수 없으면 null */
export function parseKoreanAmount(text: string): number | null {
  const m = /^([+-]?)(.+)$/.exec(text)
  if (!m) return null
  const tokens = m[2].match(/\d+(?:\.\d+)?|./g) ?? []
  let total = 0
  let section = 0
  let pending: number | null = null
  let lastBig = Infinity
  let lastSmall = Infinity
  for (const t of tokens) {
    if (/^\d/.test(t)) {
      if (pending !== null) return null
      pending = Number(t)
    } else if (t in BIG_UNITS) {
      const unit = BIG_UNITS[t]
      if (unit >= lastBig) return null
      const n = section + (pending ?? 0)
      total += (n || 1) * unit
      section = 0
      pending = null
      lastBig = unit
      lastSmall = Infinity
    } else if (t in SMALL_UNITS) {
      const unit = SMALL_UNITS[t]
      if (unit >= lastSmall) return null
      section += (pending ?? 1) * unit
      pending = null
      lastSmall = unit
    } else {
      return null
    }
  }
  total += section + (pending ?? 0)
  // 1.1만 = 11000.000000000002 같은 부동소수 오차를 정리합니다.
  const value = Math.round((m[1] === '-' ? -total : total) * 1e6) / 1e6
  return Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER ? value : null
}

/**
 * tidy: 붙여 넣기·칸 벗어남 — "32,000.00" 처럼 값이 바뀌지 않는 소수점 이하와 앞자리 0 을 지웁니다.
 * 입력 중(tidy=false)에는 친 그대로("1." · "32,000.0") 남겨 둬서, 다음 숫자가 자릿수를 몰래 바꾸지 않게 합니다.
 */
function formatNumberText(sign: string, int: string, frac: string | undefined, tidy: boolean): string {
  const head = `${sign === '-' ? '-' : ''}${formatThousands(int || '0', { keepLeadingZeros: !tidy && int !== '' })}`
  if (frac === undefined) return head
  const fraction = tidy ? frac.replace(/0+$/, '') : frac
  return tidy && !fraction ? head : `${head}.${fraction}`
}

/**
 * 붙여 넣거나 입력한 글자를 화면 표시용 숫자 글자로 바꿉니다.
 *  - 정수 → "3,000,000"  · 소수/음수 → "1,500,000.5" / "-500,000" (검증이 안내)  · 빈 값 → ""  · 해석 불가 → null
 */
export function normalizeAmountText(raw: string, tidy = true): string | null {
  const s = raw
    .normalize('NFKC') // 전각 숫자·기호 → 반각
    .replace(/[\s,_]/g, '')
    .replace(/^(?:₩|\\|KRW)/i, '')
    .replace(/(?:원|KRW)$/i, '')
  if (s === '') return ''
  const plain = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(s)
  if (plain && (plain[2] || plain[3] !== undefined)) return formatNumberText(plain[1], plain[2], plain[3], tidy)
  const units = parseKoreanAmount(s)
  if (units === null) return null
  const [int, frac] = String(Math.abs(units)).split('.')
  return formatNumberText(units < 0 ? '-' : '', int, frac, true)
}

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'inputMode'> & {
  value: string
  onValueChange: (formatted: string) => void
  invalid?: boolean
  /** 직접 입력할 수 있는 최대 자릿수(붙여 넣은 값은 자르지 않고 검증이 안내합니다) */
  maxDigits?: number
  /** 오른쪽 단위 표시(원·명·건) */
  suffix?: string
}

/** 금액의 뜻을 바꾸는 글자(소수점·부호·한글 단위) — 그냥 지우지 않고 해석하거나 그대로 보여 줘서 검증이 안내하게 합니다. */
const MEANINGFUL_CHAR = /[.\-+만억천백십]/

export const NumberInput = forwardRef<HTMLInputElement, Props>(function NumberInput({ value, onValueChange, maxDigits = 12, suffix, className, onBlur, ...rest }, ref) {
  const inner = useRef<HTMLInputElement | null>(null)

  function setRef(el: HTMLInputElement | null) {
    inner.current = el
    if (typeof ref === 'function') ref(el)
    else if (ref) ref.current = el
  }

  function onChange(e: ChangeEvent<HTMLInputElement>) {
    const el = e.currentTarget
    // 전각 숫자(１２３)는 반각으로 — 글자 수가 같아 커서 위치 계산이 그대로 맞습니다.
    const raw = el.value.replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0))
    const inputType = (e.nativeEvent as InputEvent).inputType ?? ''
    const pasted = /^insertFrom(Paste|Drop)|^insertReplacementText/.test(inputType)
    // 지금 값이 쉼표 붙은 정수가 아닌 상태(붙여 넣은 소수·음수·글자)이면 고치는 동안에도 같은 규칙으로 해석합니다.
    const flagged = /[^\d,]/.test(value)
    if (pasted || flagged || MEANINGFUL_CHAR.test(raw)) {
      const normalized = normalizeAmountText(raw, pasted)
      onValueChange(normalized ?? raw)
      return
    }
    const caret = el.selectionStart ?? raw.length
    const prevDigits = value.replace(/\D/g, '')
    let digits = raw.replace(/\D/g, '')
    let before = raw.slice(0, caret).replace(/\D/g, '').length
    // 쉼표만 지운 경우: 쉼표 앞(Backspace) 또는 뒤(Delete) 숫자를 지웁니다.
    if (digits === prevDigits && raw.length < formatThousands(prevDigits, { keepLeadingZeros: true }).length) {
      if (inputType === 'deleteContentBackward' && before > 0) {
        digits = digits.slice(0, before - 1) + digits.slice(before)
        before -= 1
      } else if (inputType === 'deleteContentForward') {
        digits = digits.slice(0, before) + digits.slice(before + 1)
      }
    }
    digits = digits.slice(0, maxDigits)
    // 입력 중에는 앞자리 0 을 남겨 둡니다. ("3,000,000" 에서 3 을 지우고 2 를 치면 "2,000,000")
    const next = formatThousands(digits, { keepLeadingZeros: true })
    const target = Math.max(0, Math.min(before, digits.length))
    onValueChange(next)
    requestAnimationFrame(() => {
      if (document.activeElement !== el) return
      let pos = 0
      let seen = 0
      while (pos < next.length && seen < target) {
        if (/\d/.test(next[pos])) seen++
        pos++
      }
      el.setSelectionRange(pos, pos)
    })
  }

  function handleBlur(e: FocusEvent<HTMLInputElement>) {
    // 칸을 벗어나면 앞자리 0 과 값이 바뀌지 않는 소수점 이하를 정리합니다. ("0,003,000" → "3,000", "32,000.00" → "32,000")
    const tidy = normalizeAmountText(value, true)
    if (tidy !== null && tidy !== value) onValueChange(tidy)
    onBlur?.(e)
  }

  return (
    <div className="relative">
      <Input
        ref={setRef}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={value}
        onChange={onChange}
        onBlur={handleBlur}
        className={cn('tabular', suffix && 'pr-10', className)}
        {...rest}
      />
      {suffix && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-ink-3">{suffix}</span>}
    </div>
  )
})
