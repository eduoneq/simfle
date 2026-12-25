/**
 * 사용 안내. 머리글의 ? 버튼으로 열고, 지금 화면의 단계와 전체 흐름, 안내 영상을 보여 줍니다.
 * 운영자 콘솔(/admin…)에서는 운영자 흐름을, 그 밖(광고주·인플루언서·공개 화면)에서는 광고주·인플루언서 흐름만 보여 줍니다.
 * '이 화면'에서 설명한 단계는 전체 흐름에서 제목만 남기고 접습니다(같은 글을 두 번 보이지 않게).
 * 운영자 로그인 화면은 로그인 안내만 보여 줍니다(로그인 전에는 메뉴·흐름이 없음).
 * 상태 이름은 라벨 상수(shared/domain.ts · shared/fulfillment.ts)에서 가져와 화면 배지와 같은 말을 씁니다.
 * 화면 이름(요청 검토 · 메일 보내기 · 자동화 실패 추적 · 성과 …)은 각 화면의 제목과 같게 둡니다.
 */
import { useState } from 'react'
import { useLocation } from 'react-router'
import { CircleHelp } from 'lucide-react'
import {
  CHANNEL_TYPE_LABEL,
  EMAIL_STATUS_LABEL as MAIL,
  PARTICIPATION_STAGE_LABEL as STAGE,
  PARTICIPATION_STAGES,
  REQUEST_STATUS_LABEL as REQ,
} from '../../../shared/domain'
import { POST_STATUS_LABEL as POST } from '../../../shared/fulfillment'
import { josa } from '../../../shared/text'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/overlay'

interface Step {
  title: string
  detail: string
}

const STAGE_FLOW = PARTICIPATION_STAGES.map((s) => STAGE[s]).join(' → ')

/* ── 광고주 ─────────────────────────────────────────────── */
const ADV_REQUEST: Step = {
  title: '캠페인 요청',
  detail: '캠페인 요청에서 회사·제품 정보, 가격, 월 예산, 최소 인플루언서 수를 넣고 보내요.',
}
const ADV_RESULT: Step = {
  title: '검토 결과',
  detail: `보낸 뒤 받는 진행 현황 링크에서 로그인 없이 결과(${REQ.reviewing} · ${REQ.approved} · ${REQ.rejected}와 사유)를 봐요.`,
}
const ADV_LOGIN: Step = {
  title: '광고주 로그인',
  detail: '운영팀이 보낸 초대 링크에서 비밀번호를 정하면 광고주 홈에 로그인할 수 있어요.',
}
const ADV_SELECT: Step = {
  title: '신청자 선정',
  detail: '광고주 홈 → 캠페인 보기에서 신청자 줄의 선정하기를 눌러요. 지금 하실 일에 선정·송장·게시물 건수가 모여요.',
}
const ADV_SHIP: Step = {
  title: '송장·게시물',
  detail: `광고주 홈 → 캠페인 보기에서 참여자를 누르면 옆 패널에서 송장을 넣어요. 게시물도 같은 패널에서 ${POST.approved}하거나 ${POST.rejected}해요. 진행 현황 링크는 보기 전용이에요.`,
}
const ADVERTISER: Step[] = [ADV_REQUEST, ADV_RESULT, ADV_LOGIN, ADV_SELECT, ADV_SHIP]

/* ── 인플루언서 ─────────────────────────────────────────── */
const INF_PROFILE: Step = {
  title: '가입·마이페이지',
  detail: '가입한 뒤 마이페이지에 연락처, 배송지, 채널을 저장해요.',
}
const INF_APPLY: Step = {
  title: '신청',
  detail: '모집 캠페인에서 팔로워 수와 광고 표시 동의를 넣고 신청해요.',
}
const INF_TODO: Step = {
  title: '선정 후',
  detail: '선정되면 내 캠페인의 지금 할 일에서 배송지를 넣어요. 제품을 받으면 게시물을 올리고 주소를 제출해요.',
}
const INF_REVIEW: Step = {
  title: '검수 결과',
  detail: `제출한 게시물은 광고주나 운영팀이 확인하면 결과가 내 캠페인에 보여요. ${POST.rejected}되면 사유를 보고 다시 제출해요.`,
}
const INFLUENCER: Step[] = [INF_PROFILE, INF_APPLY, INF_TODO, INF_REVIEW]

/* ── 운영자 ─────────────────────────────────────────────── */
const ADMIN_LOGIN: Step = {
  title: '로그인',
  detail: '운영자 비밀번호가 설정돼 있으면 로그인해야 열려요. 설정 전에는 데모 모드로 열리고 화면 위에 표시돼요.',
}
const ADMIN_MENU: Step = {
  title: '메뉴와 오늘 할 일',
  detail: '메뉴는 홈 · 요청 · 캠페인 · 인플루언서 · 성과 · 설정 여섯 개예요. 메일과 자동화는 홈의 오늘 할 일과 캠페인 상세의 메일·자동화 탭에서 열어요.',
}
const ADMIN_REQUEST: Step = {
  title: '요청 검토',
  detail: `요청 검토 화면에서 ${REQ.reviewing} 요청을 열어 ${REQ.approved}하면 캠페인이 만들어져요. ${REQ.rejected}하려면 사유를 적어야 하고, 사유는 광고주에게 그대로 보여요.`,
}
const ADMIN_INFLUENCER: Step = {
  title: '인플루언서 찾기',
  detail: `채널 아이디·이름·태그·지역으로 찾고 ${CHANNEL_TYPE_LABEL.brand_collab} · ${josa(CHANNEL_TYPE_LABEL.general_upload, '으로/로')} 나눠 저장해요. 시트 가져오기도 인플루언서 메뉴 안에 있어요.`,
}
const ADMIN_CAMPAIGN: Step = {
  title: '참여 단계',
  detail: `캠페인 상세의 참여 현황에서 참여자를 넣고 ${STAGE_FLOW} 순서로 옮겨요. 선정 전 사람은 신청자예요.`,
}
const ADMIN_SHIP: Step = {
  title: '배송·게시물',
  detail: `배송·게시물·성과 탭에서 송장을 넣고, 제출된 게시물은 게시물 검수에서 ${POST.approved}하거나 사유를 적어 ${POST.rejected}해요.`,
}
const ADMIN_MAIL: Step = {
  title: '메일 보내기',
  detail: `메일은 ${josa(MAIL.draft, '을/를')} 확인하고 ${josa(MAIL.approved, '을/를')} 누른 뒤 1건씩 보내요. 확정한 뒤 내용을 고치면 다시 확정해야 해요.`,
}
const ADMIN_AUTOMATION: Step = {
  title: '자동화 실패 추적',
  detail: '실패한 자동화는 사유를 보고 고칠 곳을 고친 뒤 그 작업만 다시 실행해요.',
}
const ADMIN_IMPORT: Step = {
  title: '시트 가져오기',
  detail:
    '인플루언서·검색어 시트를 엑셀에서 CSV UTF-8로 저장해 올려요. 먼저 올릴 시트의 국가(한국·브라질)를 고르고 파일을 고르면, 저장하기 전에 읽은 행·추가·갱신·오류 행을 미리 보여 줘요. 반영하기를 눌러야 저장되고, 오류가 있는 행은 빼고 저장해요. 오류 행은 파일에서 고친 뒤 다시 올려요.',
}
const ADMIN_PERFORMANCE: Step = {
  title: '성과',
  detail: '광고 관리자나 시딩 시트에서 내보낸 CSV를 올려 캠페인별로 봐요. 형식이 틀리면 고칠 곳을 그 자리에서 알려 줘요. CSV가 없으면 같은 화면의 직접 입력에서 날짜·지출·ROAS를 넣어요.',
}
const ADMIN_SETTINGS: Step = {
  title: '설정',
  detail: '연동 상태 · 개인정보처리방침 · 광고주 계정 · 백업·복원을 설정에서 관리해요. 메일 발송 설정은 연동 상태의 메일 발송에서 바꾸고, 광고주 로그인 초대는 광고주 계정에서 보내요. 직원 운영자 계정도 광고주 계정 화면 아래에서 만들고 사용 중지해요.',
}
const ADMIN: Step[] = [ADMIN_MENU, ADMIN_REQUEST, ADMIN_INFLUENCER, ADMIN_CAMPAIGN, ADMIN_SHIP, ADMIN_MAIL, ADMIN_AUTOMATION, ADMIN_PERFORMANCE, ADMIN_SETTINGS]

function pageHelp(pathname: string): { title: string; steps: Step[] } | null {
  const under = (...prefixes: string[]) => prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`))
  // 공개·광고주·인플루언서 화면
  if (pathname === '/apply') return { title: '이 화면 · 캠페인 요청', steps: [ADV_REQUEST, ADV_RESULT] }
  if (under('/track')) return { title: '이 화면 · 진행 현황', steps: [ADV_RESULT, ADV_SHIP] }
  if (under('/ship')) {
    return {
      title: '이 화면 · 배송지 입력',
      steps: [{ title: '배송지·게시물', detail: '받을 주소를 저장하고, 제품을 받은 뒤 게시물 주소를 제출해요. 채널 연결이 없으면 연동 필요라고 표시돼요.' }],
    }
  }
  if (under('/influencer/dashboard')) return { title: '이 화면 · 내 캠페인', steps: [INF_TODO, INF_REVIEW] }
  if (under('/influencer/me')) return { title: '이 화면 · 마이페이지', steps: [INF_PROFILE] }
  if (under('/influencer')) return { title: '이 화면 · 인플루언서 로그인', steps: [INF_PROFILE, INF_APPLY] }
  if (under('/campaigns')) return { title: '이 화면 · 모집 캠페인', steps: [INF_APPLY, INF_TODO] }
  if (under('/client/login', '/client/invite')) return { title: '이 화면 · 광고주 로그인', steps: [ADV_LOGIN] }
  if (under('/client/dashboard')) return { title: '이 화면 · 광고주 홈', steps: [ADV_SELECT, ADV_SHIP] }
  if (under('/client/campaigns')) return { title: '이 화면 · 캠페인 보기', steps: [ADV_SELECT, ADV_SHIP] }
  if (under('/client')) return { title: '이 화면 · 광고주', steps: [ADV_LOGIN, ADV_SELECT] }
  if (pathname === '/login') return { title: '이 화면 · 로그인', steps: [{ title: '역할', detail: '인플루언서, 광고주, 운영자 중 맞는 로그인을 골라요.' }] }
  // 운영자 화면
  if (pathname === '/admin/login') return { title: '이 화면 · 운영자 로그인', steps: [ADMIN_LOGIN] }
  if (pathname === '/admin' || pathname === '/admin/') {
    return {
      title: '이 화면 · 홈',
      steps: [{ title: '오늘 할 일', detail: `${REQ.reviewing} 요청, 자동화 실패, 메일, ${STAGE.content_review} 단계 참여자가 급한 순서로 모여요. 줄을 누르면 처리할 화면으로 가요.` }],
    }
  }
  if (under('/admin/requests')) return { title: '이 화면 · 요청 검토', steps: [ADMIN_REQUEST] }
  if (under('/admin/import')) return { title: '이 화면 · 시트 가져오기', steps: [ADMIN_IMPORT] }
  if (under('/admin/influencers')) return { title: '이 화면 · 인플루언서', steps: [ADMIN_INFLUENCER] }
  if (under('/admin/campaigns')) return { title: '이 화면 · 캠페인', steps: [ADMIN_CAMPAIGN, ADMIN_SHIP] }
  if (under('/admin/emails')) return { title: '이 화면 · 메일 보내기', steps: [ADMIN_MAIL] }
  if (under('/admin/automation')) return { title: '이 화면 · 자동화 실패 추적', steps: [ADMIN_AUTOMATION] }
  if (under('/admin/performance')) return { title: '이 화면 · 성과', steps: [ADMIN_PERFORMANCE] }
  if (under('/admin/settings', '/admin/privacy-policy', '/admin/advertisers', '/admin/backup')) return { title: '이 화면 · 설정', steps: [ADMIN_SETTINGS] }
  return null
}

function Steps({ items, folded }: { items: Step[]; folded?: ReadonlySet<Step> }) {
  return (
    <ol className="space-y-3">
      {items.map((step, i) => (
        <li key={step.title} className="flex gap-3">
          <span className="tabular grid size-6 shrink-0 place-items-center rounded-md bg-slate-100 text-xs font-medium text-ink-2">{i + 1}</span>
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-ink">
              {step.title}
              {folded?.has(step) && <span className="ml-1.5 font-normal text-ink-3">· 위 ‘이 화면’에서 설명했어요</span>}
            </p>
            {!folded?.has(step) && <p className="mt-0.5 text-[13px] leading-relaxed text-ink-2">{step.detail}</p>}
          </div>
        </li>
      ))}
    </ol>
  )
}

export function HelpButton() {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const here = pageHelp(pathname)
  const admin = pathname === '/admin' || pathname.startsWith('/admin/')
  const adminLogin = pathname === '/admin/login'
  const shown = new Set(here?.steps ?? [])

  return (
    <>
      <Button variant="ghost" size="icon-sm" aria-label="사용 안내" title="사용 안내" onClick={() => setOpen(true)}>
        <CircleHelp className="size-4" />
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="사용 안내" size="xl">
        <div className="space-y-6">
          <video controls preload="metadata" poster="/tutorial-poster.jpg" className="aspect-video w-full rounded-lg bg-panel" playsInline aria-label="simfle 사용 안내 영상(샘플 데이터, 약 70초)">
            <source src="/tutorial.webm" type="video/webm" />
            <source src="/tutorial.mp4" type="video/mp4" />
          </video>
          {here && (
            <section>
              <h3 className="mb-2 text-[13px] font-medium text-ink">{here.title}</h3>
              <Steps items={here.steps} />
            </section>
          )}
          {adminLogin ? null : admin ? (
            <section>
              <h3 className="mb-2 text-[13px] font-medium text-ink">운영자 전체 흐름</h3>
              <Steps items={ADMIN} folded={shown} />
            </section>
          ) : (
            <>
              <section>
                <h3 className="mb-2 text-[13px] font-medium text-ink">광고주</h3>
                <Steps items={ADVERTISER} folded={shown} />
              </section>
              <section>
                <h3 className="mb-2 text-[13px] font-medium text-ink">인플루언서</h3>
                <Steps items={INFLUENCER} folded={shown} />
              </section>
            </>
          )}
        </div>
      </Modal>
    </>
  )
}
