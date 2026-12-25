/**
 * 개인정보 안내 한 줄 — 개인정보를 받는 입력 화면(인플루언서 가입·마이페이지, 배송지 입력)의 저장 버튼 위에 둡니다.
 * 무엇을 어디에 쓰는지 한 줄 + 개인정보처리방침 링크. 링크는 새 창으로 열어 쓰던 입력이 사라지지 않게 합니다.
 * 필수 동의 체크로 바꿀지는 발주처가 정할 일이라 여기서는 안내만 합니다.
 */
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

export function PrivacyNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn('text-[13px] leading-relaxed text-ink-2', className)}>
      {children}{' '}
      <a href="/privacy" target="_blank" rel="noopener" className="font-medium text-link underline-offset-2 hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-10 pointer-coarse:items-center">
        개인정보처리방침
        <span className="sr-only">(새 창)</span>
      </a>
    </p>
  )
}
