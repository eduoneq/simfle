import { useEffect } from 'react'

/**
 * 화면마다 다른 브라우저 탭 제목 — '{화면 이름} · simfle'.
 * 화면을 떠나면 이전 제목으로 되돌립니다(서랍·모달 안에서 부를 때도 안전).
 */
export function usePageTitle(title: string | null | undefined) {
  useEffect(() => {
    if (!title) return
    const prev = document.title
    document.title = `${title} · simfle`
    return () => {
      document.title = prev
    }
  }, [title])
}
