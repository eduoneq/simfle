/**
 * 알림(토스트) 위치 — 화면 너비에 따라 바꿉니다.
 *  - 640px 이상: 왼쪽 아래. 서랍은 오른쪽에서 열리고 대화상자는 가운데에 떠서, 아래쪽 버튼(저장·승인 등)을 가리지 않습니다.
 *  - 640px 미만: 위쪽 가운데. 휴대폰에서는 대화상자가 아래에서 올라오고 서랍이 화면을 가득 채워 아래쪽에 버튼이 모입니다.
 * 스크린 리더용 이름도 한국어로 씁니다(알림 영역 '알림', 닫기 버튼 '알림 닫기').
 */
import { useSyncExternalStore } from 'react'
import { Toaster } from 'sonner'

const WIDE = '(min-width: 640px)'

function subscribe(onChange: () => void) {
  const mql = window.matchMedia(WIDE)
  mql.addEventListener('change', onChange)
  return () => mql.removeEventListener('change', onChange)
}

const isWide = () => window.matchMedia(WIDE).matches

export function AppToaster() {
  const wide = useSyncExternalStore(subscribe, isWide, () => true)
  return (
    <Toaster
      position={wide ? 'bottom-left' : 'top-center'}
      richColors
      closeButton
      containerAriaLabel="알림"
      toastOptions={{ closeButtonAriaLabel: '알림 닫기', style: { fontFamily: 'inherit' } }}
    />
  )
}
