/**
 * 개인정보처리방침. Meta 앱 검수에 필요한 공개 URL이고, 첫 페이지 상담 폼의 동의 링크가 오는 곳입니다.
 * 수집 항목은 코드가 실제로 저장하는 값과 맞춥니다(상담 신청: server/services/simfle.ts submitConsultation, 무료 분석: analyze_requests).
 * 발주처가 정할 값(보호책임자 연락처·시행일·무료 분석 기록 보관 기간·처리 위탁과 국외 이전)은 운영자 화면(설정 › 개인정보처리방침)에서 넣습니다.
 * 넣지 않은 칸은 빈칸으로 두지 않고 '확정 시 교체 예정'으로 보입니다(값은 /api/public/privacy).
 * 위탁받는 업체·이전 국가는 지어내지 않습니다 — 발주처(개인정보처리자)가 정하면 그 값으로 바꿉니다.
 * site 를 주면 첫 페이지·블로그와 같은 머리글·바닥글·글꼴로 감쌉니다. /privacy 라우트는 첫 페이지 쪽(SitePage)에서 site 모양으로 엽니다(src/App.tsx).
 */
import { useEffect, type ReactNode } from 'react'
import type { PrivacySettings } from '../../../shared/site-settings'
import { usePageTitle } from '@/lib/usePageTitle'
import { usePublicPrivacy } from '@/features/settings/api'
import { SiteFooter, SiteHeader, SiteNav, useRouteScroll, useSiteFont } from '@/features/landing/SiteChrome'

const PENDING = '확정 시 교체 예정'

const COLLECTED = [
  ['광고주', '회사명, 담당자 이름, 연락처, 이메일, 사업자등록번호, 세금계산서 받을 메일, 제품 정보'],
  ['인플루언서', '로그인 이메일, 채널 아이디, 이름, 채널 지표, 배송 수령인·연락처·주소·요청사항, 게시물 주소'],
  ['인스타그램·스레드를 연결한 경우', '액세스 토큰(암호화해 저장), 계정 ID, 게시물 캡션·좋아요·댓글 수'],
  ['첫 페이지 상담 신청', '회사·브랜드명, 담당자 이름, 연락처, 제품 링크, 월 예산, 희망 쇼츠 광고 개수, 문의 내용(무료 분석을 한 뒤 신청하면 분석한 제품 주소·국가·검색어가 함께 적혀요)'],
  ['첫 페이지 무료 분석', '입력한 제품 페이지 주소의 도메인, 읽어 온 제품명(또는 입력한 제품명), 선택한 국가, 요청 시각, 요청 IP 주소의 해시값(분석 기록에는 IP 주소 대신 이 값만 남겨요)'],
] as const

const OFFICER = [
  ['성명', 'officer_name'],
  ['이메일', 'officer_email'],
  ['전화', 'officer_phone'],
] as const

/** 처리 위탁·국외 이전 — 업체·국가가 정해지기 전까지 자리만 둡니다. */
const ENTRUST = [
  ['위탁받는 업체와 맡기는 일', 'entrust'],
  ['국외 이전(받는 곳·국가·항목·시기와 방법·보유 기간)', 'overseas'],
] as const

function Pending() {
  return <span className="inline-flex items-center rounded-lg border border-dashed border-line px-2 text-ink-3">{PENDING}</span>
}

/** 운영자가 넣은 값 — 없으면 '확정 시 교체 예정'. 여러 줄은 줄바꿈을 그대로 보여 줍니다. */
function Value({ v }: { v: string | null | undefined }) {
  return v ? <span className="whitespace-pre-line text-ink">{v}</span> : <Pending />
}

const dateFmt = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
function formatDate(v: string | null | undefined): string | null {
  if (!v) return null
  const d = new Date(`${v}T00:00:00Z`)
  return Number.isNaN(d.getTime()) ? v : dateFmt.format(d)
}

function SiteShell({ children }: { children: ReactNode }) {
  useSiteFont()
  useRouteScroll()
  // Plex 글꼴 선언은 이 모양일 때만 받습니다(콘솔 레이아웃 안의 개인정보처리방침은 Spoqa 그대로).
  useEffect(() => {
    void import('@/styles/plex-fonts.css')
  }, [])
  return (
    <div className="sf flex min-h-dvh flex-col bg-white font-plex leading-[1.6] text-sf-ink break-keep">
      <SiteHeader>
        <SiteNav />
      </SiteHeader>
      <main className="flex-1">{children}</main>
      <SiteFooter />
    </div>
  )
}

export default function PrivacyPage({ site = false }: { site?: boolean }) {
  usePageTitle('개인정보처리방침')
  const q = usePublicPrivacy()
  const p: Partial<PrivacySettings> = q.data ?? {}
  const section = 'flex flex-col gap-3 border-t border-line pt-6'
  const heading = 'text-base font-bold text-title'
  const article = (
    <article className="sf-rise mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-10 text-[15px] leading-relaxed text-ink-2 sm:px-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold text-ink">개인정보처리방침</h1>
        <p>스튜디오1216이 운영하는 simfle은 시딩 캠페인을 운영하고 상담·무료 분석 요청에 답하기 위해 아래 정보를 받아요.</p>
      </header>

      <section className={section} aria-labelledby="privacy-items">
        <h2 id="privacy-items" className={heading}>수집 항목</h2>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[240px_1fr]">
          {COLLECTED.map(([who, what]) => (
            <div key={who} className="contents">
              <dt className="font-medium text-ink">{who}</dt>
              <dd className="-mt-2 sm:mt-0">{what}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={section} aria-labelledby="privacy-purpose">
        <h2 id="privacy-purpose" className={heading}>이용 목적</h2>
        <p>캠페인 요청 검토, 제품 배송, 게시 확인(광고주 확인 포함), 마감 안내에 써요. 액세스 토큰은 연결한 채널의 게시물을 확인할 때만 써요.</p>
        <p>상담 신청 정보는 담당자가 연락해 진행 방식과 견적을 안내하는 데 써요. 무료 분석의 IP 해시값은 같은 곳에서 짧은 시간에 너무 많은 요청이 오는 것을 막는 데만 써요.</p>
      </section>

      <section className={section} aria-labelledby="privacy-keep">
        <h2 id="privacy-keep" className={heading}>보유 기간</h2>
        <p>요청을 처리한 뒤 1년 동안 보관해요. 법령이 정한 기간이 있으면 그 기간을 따라요. 연결 해제를 요청하면 저장된 액세스 토큰을 지워요.</p>
        <p>
          무료 분석 기록(IP 해시값 등)의 보관 기간: <Value v={p.analyze_retention} />
        </p>
      </section>

      <section className={section} aria-labelledby="privacy-share">
        <h2 id="privacy-share" className={heading}>제공 범위</h2>
        <p>배송에 필요한 수령 정보는 해당 캠페인의 광고주와 운영자에게만 보여요. 판매하거나 광고 목적으로 제3자에게 넘기지 않아요.</p>
      </section>

      <section className={section} aria-labelledby="privacy-entrust">
        <h2 id="privacy-entrust" className={heading}>처리 위탁과 국외 이전</h2>
        <p>개인정보 처리를 외부 업체에 맡기거나 국외로 옮기는 경우 아래에 적어요.</p>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[240px_1fr]">
          {ENTRUST.map(([label, key]) => (
            <div key={label} className="contents">
              <dt className="font-medium text-ink">{label}</dt>
              <dd className="-mt-2 sm:mt-0">
                <Value v={p[key]} />
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={section} aria-labelledby="privacy-destroy">
        <h2 id="privacy-destroy" className={heading}>파기 절차와 방법</h2>
        <p>보유 기간이 끝나거나 이용 목적을 이룬 정보는 지체 없이 파기해요. 법령에 따라 더 보관해야 하는 정보는 다른 정보와 분리해 그 기간 동안만 보관해요.</p>
        <p>전자 파일은 복구할 수 없는 방법으로 지우고, 종이에 출력한 정보는 분쇄하거나 소각해요.</p>
      </section>

      <section className={section} aria-labelledby="privacy-rights">
        <h2 id="privacy-rights" className={heading}>정보주체의 권리와 행사 방법</h2>
        <p>언제든지 내 개인정보의 열람, 정정, 삭제, 처리정지를 요청할 수 있어요. 아래 개인정보 보호책임자에게 이메일·전화·서면으로 요청하면 지체 없이 처리하고 결과를 알려 드려요.</p>
        <p>법정대리인이나 위임을 받은 사람을 통해서도 요청할 수 있어요. 이때는 위임 사실을 확인할 수 있는 서류가 필요해요.</p>
      </section>

      <section className={section} aria-labelledby="privacy-officer">
        <h2 id="privacy-officer" className={heading}>개인정보 보호책임자</h2>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[240px_1fr]">
          {OFFICER.map(([label, key]) => (
            <div key={label} className="contents">
              <dt className="font-medium text-ink">{label}</dt>
              <dd className="-mt-2 sm:mt-0">
                <Value v={p[key]} />
              </dd>
            </div>
          ))}
        </dl>
        <p>개인정보에 관한 문의·불만·피해 구제 요청은 위 보호책임자에게 해 주세요.</p>
      </section>

      <section className={section} aria-labelledby="privacy-date">
        <h2 id="privacy-date" className={heading}>시행일</h2>
        <p>
          이 방침의 시행일: <Value v={formatDate(p.effective_date)} />
        </p>
      </section>
    </article>
  )
  return site ? <SiteShell>{article}</SiteShell> : article
}
