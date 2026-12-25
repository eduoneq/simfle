/**
 * simfle 모션 부품 — 값(시간·곡선)은 src/index.css 의 --sf-* 모션 토큰 하나만 씁니다.
 * 규칙: docs/SIMFLE_UI.md '모션'. 반복 움직임은 '지금 진행 중'일 때만, 모션 줄이기 설정이면 결과만 보여 줍니다.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

/** 화면을 열 때 순서대로 올라오는 등장(sf-rise)에 붙일 순서 값. 6번째 이후는 같이 나옵니다. */
export function riseStyle(i: number, style?: CSSProperties): CSSProperties {
  return { ...style, ['--i' as string]: i }
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/* ── 파형 ──────────────────────────────────────────────────
 * simfle 이 '지금 일하는 중'(분석·읽기·업로드·실행·보내기)임을 보여 주는 표시. 음성 파형처럼 막대가 오르내립니다.
 * active 가 false 가 되면 막대가 낮게 가라앉아 멈춥니다(끝났다는 신호). 진행 중이 아닌 곳에 장식으로 쓰지 않습니다.
 */

/** 막대마다 다른 높이·속도 — 매번 같은 모양이 나오도록 정해진 수열로 만듭니다. */
function barSpec(i: number, n: number) {
  const t = i / Math.max(1, n - 1)
  // 가운데가 높고 양끝이 낮은 봉우리 + 막대마다 약간의 흔들림
  const envelope = 0.35 + 0.65 * Math.sin(Math.PI * t)
  const wobble = ((i * 37) % 11) / 11
  return {
    hi: Math.min(1, 0.45 + envelope * 0.55 + wobble * 0.12),
    lo: 0.3 + wobble * 0.15,
    dur: 820 + ((i * 53) % 7) * 70,
    delay: -((i * 97) % 9) * 110,
  }
}

/**
 * 막대 하나 = 바깥(가라앉음·다시 일어남을 transition 으로) + 안쪽(오르내림 animation, 멈출 때는 paused).
 * 애니메이션을 떼었다 붙이지 않으므로 멈췄다 이어질 때 같은 위상에서 부드럽게 이어집니다.
 */
export function Waveform({
  active = true,
  bars = 18,
  label,
  className,
  barClassName,
  tone = 'ink',
}: {
  active?: boolean
  /** 막대 수(4~40). 버튼 안에서는 4~5, 대화창에서는 18~28 */
  bars?: number
  /** 스크린 리더가 읽을 상태 문구. 없으면 장식으로 숨깁니다. */
  label?: string
  className?: string
  barClassName?: string
  /** ink: 흰 바탕 위 검정 · inverse: 어두운 바탕 위 흰색 · brand: 콘솔 파랑 · current: 글자색 */
  tone?: 'ink' | 'inverse' | 'brand' | 'current'
}) {
  const color = { ink: 'bg-sf-ink', inverse: 'bg-white', brand: 'bg-brand-600', current: 'bg-current' }[tone]
  // 모션 줄이기: 움직이지 않는 봉우리 모양(같은 높이 막대로 굳지 않게)
  const still = prefersReducedMotion()
  return (
    <span
      className={cn('inline-flex h-5 items-center gap-[2px]', className)}
      role={label ? 'status' : undefined}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      data-active={active || undefined}
    >
      {Array.from({ length: bars }, (_, i) => {
        const s = barSpec(i, bars)
        return (
          <span
            key={i}
            className="flex h-full shrink-0 items-center"
            style={{ transform: active ? 'scaleY(1)' : 'scaleY(0.22)', transition: 'transform var(--sf-dur-enter) var(--sf-ease-out)' }}
          >
            <span
              className={cn('h-full w-[2px] rounded-full', color, barClassName)}
              style={{
                ['--hi' as string]: s.hi,
                ['--lo' as string]: s.lo,
                transform: still ? `scaleY(${((s.hi + s.lo) / 2).toFixed(2)})` : undefined,
                animation: still ? undefined : `sf-wave ${s.dur}ms ease-in-out ${s.delay}ms infinite`,
                animationPlayState: active ? 'running' : 'paused',
              }}
            />
          </span>
        )
      })}
    </span>
  )
}

/* ── 숫자 굴림 ────────────────────────────────────────────
 * 화면에 들어올 때 0(또는 이전 값)에서 목표 값까지 한 번 올라갑니다. 값이 바뀌면 이전 값에서 이어서.
 * 스크린 리더에는 최종 값만 읽힙니다.
 */
export function CountUp({
  value,
  format = (n) => Math.round(n).toLocaleString('ko-KR'),
  duration = 900,
  className,
}: {
  value: number
  format?: (n: number) => string
  duration?: number
  className?: string
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const from = useRef(0)
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? value : 0))

  useEffect(() => {
    if (prefersReducedMotion() || !Number.isFinite(value)) {
      setShown(value)
      from.current = value
      return
    }
    let raf = 0
    let started = false
    const start = () => {
      if (started) return
      started = true
      const a = from.current
      const t0 = performance.now()
      const tick = (now: number) => {
        const p = Math.min(1, (now - t0) / duration)
        // ease-out (토큰 곡선과 같은 성격)
        const e = 1 - Math.pow(1 - p, 3)
        setShown(a + (value - a) * e)
        if (p < 1) raf = requestAnimationFrame(tick)
        else from.current = value
      }
      raf = requestAnimationFrame(tick)
    }
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      start()
      return () => cancelAnimationFrame(raf)
    }
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && start(), { rootMargin: '0px 0px -5% 0px' })
    io.observe(el)
    return () => {
      io.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [value, duration])

  return (
    <span ref={ref} className={cn('tabular', className)}>
      <span className="sr-only">{format(value)}</span>
      <span aria-hidden>{format(shown)}</span>
    </span>
  )
}

/* ── 내용 바꿔치기 ─────────────────────────────────────────
 * 상태 이름·숫자처럼 같은 자리에서 내용이 바뀌는 곳. 값이 바뀔 때만 짧게 교차합니다(처음 그릴 때는 그대로).
 */
export function Swap({ value, children, className }: { value: string | number; children: ReactNode; className?: string }) {
  const first = useRef(true)
  const [n, setN] = useState(0)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    setN((x) => x + 1)
  }, [value])
  return (
    <span key={n} className={cn('inline-flex', n > 0 && 'sf-swap', className)}>
      {children}
    </span>
  )
}

/* ── 완료 체크(버튼 변신 끝 모양) ──────────────────────────── */
export function DrawCheck({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" className={cn('size-4', className)} aria-hidden>
      <path d="M5 12.5l4.5 4.5L19 7.5" style={{ strokeDasharray: 24, ['--len' as string]: 24, animation: 'sf-draw 360ms var(--sf-ease-out) both' }} />
    </svg>
  )
}

/**
 * 잠깐만 true 가 되는 '완료' 표시 상태. 저장·보내기 성공 직후 버튼에 체크를 1.6초 보여 줄 때 씁니다.
 *   const [done, flash] = useFlash(); … onSuccess: () => flash()  → <Button success={done}>
 */
export function useFlash(ms = 1600): [boolean, () => void] {
  const [on, setOn] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return [
    on,
    () => {
      window.clearTimeout(timer.current)
      setOn(true)
      timer.current = window.setTimeout(() => setOn(false), ms)
    },
  ]
}
