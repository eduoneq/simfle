/** 첫 페이지·블로그·개인정보처리방침이 함께 쓰는 머리글과 바닥글 — 같은 워드마크, 같은 메뉴, 같은 폭(1120px), 같은 여백. */
import { useEffect, type ReactNode } from 'react'
import { Link, useLocation, useNavigationType } from 'react-router'
import { Logo, Wordmark } from '@/components/layout/Logo'

export const SITE_WRAP = 'mx-auto w-full max-w-[1120px] px-6'

/** 머리글 링크(텍스트) — 누르는 영역 44px, 마우스를 올리면 글자색만 바뀝니다. */
export const siteNavLink = 'inline-flex min-h-11 items-center px-3 text-[15px] text-sf-ink no-underline transition-colors hover:text-sf-sub'

/** 첫 페이지 '상담 신청' 버튼(머리글) — 검은 바탕, 누름 반응과 마우스 올림 색만 */
const contactBtn = 'sf-press inline-flex min-h-11 items-center rounded-lg bg-sf-ink px-5 text-[15px] font-medium text-white no-underline hover:bg-sf-body'

/**
 * 첫 페이지 원본 머리글 메뉴(블로그 · 요금 · 로그인 · 상담 신청). 첫 페이지 안에서는 해시(#pricing)로, 블로그 등 다른 화면에서는 첫 페이지의 해당 자리(/#pricing)로 갑니다.
 * 640px 미만에서는 '블로그'·'요금'을 숨겨 머리글을 한 줄로 둡니다(두 링크는 바닥글에도 있습니다).
 */
export function SiteNav({ home = false }: { home?: boolean }) {
  const hash = (id: string, label: string, className: string) =>
    home ? <a href={`#${id}`} className={className}>{label}</a> : <Link to={`/#${id}`} className={className}>{label}</Link>
  return (
    <nav aria-label="주요 메뉴" className="flex items-center gap-1">
      <Link to="/blog" className={`${siteNavLink} max-sm:hidden`}>블로그</Link>
      {hash('pricing', '요금', `${siteNavLink} max-sm:hidden`)}
      <Link to="/client/login" className={siteNavLink}>로그인</Link>
      {hash('contact', '상담 신청', contactBtn)}
    </nav>
  )
}

export function SiteHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="border-b border-sf-line bg-white">
      <div className={`${SITE_WRAP} flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 sm:py-4`}>
        <Logo height={24} className="min-h-11" />
        {children}
      </div>
    </header>
  )
}

export function SiteFooter() {
  const link = 'inline-flex min-h-11 items-center text-sf-sub no-underline transition-colors hover:text-sf-ink'
  return (
    <footer className="border-t border-sf-line bg-white">
      <div className={`${SITE_WRAP} flex flex-wrap justify-between gap-x-6 gap-y-4 py-8 text-sm text-sf-sub`}>
        <div className="flex flex-col gap-4">
          <Wordmark height={18} />
          <address className="flex flex-col gap-1 not-italic">
            <span>스튜디오1216 · 사업자등록번호 825-16-02903</span>
            <span>(04785) 서울특별시 성동구 뚝섬로13길 38 (성수동2가 271-1) KT&amp;G 상상플래닛</span>
            <span>(42956) 대구 달성군 화원읍 성천로 5 달성청년혁신센터</span>
            <span>© 2026 simfle</span>
          </address>
        </div>
        <nav aria-label="바닥글 메뉴" className="flex flex-col items-start">
          <Link to="/blog" className={link}>블로그</Link>
          <Link to="/#pricing" className={link}>요금</Link>
          <Link to="/privacy" className={link}>개인정보처리방침</Link>
          {/* 원본 바닥글에는 없던 링크입니다. 운영자 입구로 둘지는 발주처 확인 후 정합니다. */}
          <Link to="/admin/login" className={link}>운영 콘솔</Link>
        </nav>
      </div>
    </footer>
  )
}

/**
 * 첫 페이지·블로그를 보는 동안 문서 기본 글꼴을 Plex 로 바꿉니다(콘솔 글꼴 Spoqa 를 받지 않게). 떠나면 되돌립니다.
 * html 에 font-plex 유틸리티를 붙이는 방식이라 전역 CSS(index.css)는 그대로 둡니다.
 */
export function useSiteFont() {
  useEffect(() => {
    const root = document.documentElement
    if (root.classList.contains('font-plex')) return
    root.classList.add('font-plex')
    return () => root.classList.remove('font-plex')
  }, [])
}

/**
 * 첫 페이지·블로그 사이를 옮겨 다닐 때의 스크롤 — 해시(/#contact 등)가 있으면 그 자리로, 새로 연 화면이면 맨 위로.
 * 뒤로 가기(POP)는 브라우저가 기억한 자리를 그대로 둡니다.
 */
export function useRouteScroll() {
  const { pathname, hash } = useLocation()
  const navType = useNavigationType()
  useEffect(() => {
    // scrollIntoView 는 최신 브라우저에서 Promise 를 돌려주므로 effect 에서 반환하지 않습니다(정리 함수로 오인됨).
    const el = hash ? document.getElementById(decodeURIComponent(hash.slice(1))) : null
    if (el) el.scrollIntoView()
    else if (navType !== 'POP') window.scrollTo(0, 0)
  }, [pathname]) // eslint-disable-line react-hooks/exhaustive-deps
}
