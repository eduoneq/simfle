/**
 * 로그인 화면의 데모 계정 안내.
 * 서버(/api/meta)가 "샘플 계정이 켜져 있고 처음 비밀번호 그대로"라고 알려 줄 때만 보입니다.
 * 운영자가 데모 계정 비밀번호를 바꾸거나 끄면 안내도 사라집니다.
 */
import type { DemoLogin } from '../../../shared/types'
import { useMeta } from '@/lib/session'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'

const ROLE_LABEL: Record<DemoLogin['role'], string> = { client: '광고주', influencer: '인플루언서' }

export function DemoLoginHint({ role, onFill }: { role: DemoLogin['role']; onFill: (login: DemoLogin) => void }) {
  const { data } = useMeta()
  const login = data?.demo_logins?.find((d) => d.role === role)
  if (!login) return null
  return (
    <Notice tone="demo" title={`데모 ${ROLE_LABEL[role]} 계정`}>
      <p>샘플 데이터로 둘러볼 수 있는 체험용 계정이에요.</p>
      {/* 이름표와 값을 한 줄에 두되, 값이 옆에 다 들어가지 않으면(좁은 화면의 긴 이메일) 값 전체를 다음 줄로 내립니다.
          글자 중간에서 꺾지 않고, 다음 줄에도 다 들어가지 않을 만큼 길 때만 줄을 나눕니다(가로 넘침 없음). */}
      <dl className="mt-1.5 space-y-0.5">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <dt className="w-14 shrink-0 text-violet-900">이메일</dt>
          <dd className="min-w-0 font-medium [overflow-wrap:anywhere]" data-testid="demo-email">
            {login.email}
          </dd>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-3">
          <dt className="w-14 shrink-0 text-violet-900">비밀번호</dt>
          <dd className="min-w-0 font-medium [overflow-wrap:anywhere]" data-testid="demo-password">
            {login.password}
          </dd>
        </div>
      </dl>
      <Button variant="outline" size="xs" className="mt-2" onClick={() => onFill(login)}>
        데모 계정 입력
      </Button>
    </Notice>
  )
}
