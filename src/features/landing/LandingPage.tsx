// @ts-nocheck
/** simfle 첫 페이지. docs/simfle-source/pages/simfle/index.js 를 Vite + React 19 로 이식. 예시 수치·잠긴 줄은 소스 그대로. */
import '@/styles/plex-fonts.css'
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Pause, Play } from 'lucide-react'
import { DrawCheck, Swap, Waveform, riseStyle } from '@/components/ui/motion'
import '@/styles/brand-row-fonts.css'
import { PARTICIPATION_STAGES, PARTICIPATION_STAGE_LABEL } from '../../../shared/domain'
import { SITE_WRAP, SiteFooter, SiteHeader, SiteNav, useRouteScroll, useSiteFont } from './SiteChrome'

/**
 * 탭 제목·설명은 첫 페이지에 있는 동안만 바꾸고, 떠나면 되돌립니다.
 * 검색 제외(noindex)는 index.html 의 정적 메타 한 줄이 모든 경로에 겁니다(JS 를 실행하지 않는 수집기에도 보이게). 해제는 그 한 줄만 지우면 됩니다.
 */
function usePageMeta() {
  useEffect(() => {
    const prevTitle = document.title
    document.title = 'simfle — 제품 URL로 광고 중인 인플루언서 찾기'
    const desc = document.querySelector('meta[name="description"]')
    const prevDesc = desc?.getAttribute('content') ?? ''
    desc?.setAttribute('content', '제품 페이지 URL 하나로, 같은 카테고리에서 실제로 Meta 광고에 등장한 인플루언서를 보여드립니다.')
    return () => {
      document.title = prevTitle
      desc?.setAttribute('content', prevDesc)
    }
  }, [])
}

const COUNTRY_NAME = { KR: '한국', BR: '브라질' }

// 처음 화면의 예시 결과 (실제 분석 결과 아님)
const EXAMPLE = {
  example: true, keyword: '수분크림', category: '뷰티 › 스킨케어 › 수분크림',
  related: ['시카크림', '세럼', '앰플', '토너패드', '마스크팩'], collectedOn: '2026-10-05', country: 'KR',
  stats: { ads: 369, accounts: 171, collab: 72, brand: 84 },
  influencers: [{ handle: '@_xlluvia', brand: '메디큐브', followers: null }, { handle: '@uxzic_', brand: '메디큐브', followers: null }],
  lockedCount: 70,
}

// 후기·실적: 실사용 전환(2026-12-24)으로 디자인 확인용 예시 값을 비웠습니다. 비어 있으면([]) 해당 영역이 숨겨집니다.
// 실제 고객 후기·실적을 받으면 아래 형식으로 채웁니다. 예시 값의 원본은 docs/simfle-source/pages/simfle/index.js 에 있습니다.
// 예시 값을 다시 화면에 띄울 때만 EXAMPLE_PROOF = true (화면에 '예시' 표시).
//   REVIEWS: [{ quote: '후기 문장', by: '브랜드명 · 직함' }]   STATS: [{ label: '누적 캠페인', value: '1,200+' }]
const EXAMPLE_PROOF = false
const REVIEWS = []
const STATS = []
const CONTACT_DAYS = null // 영업일 기준 N일
const INDUSTRY_ANSWER = null // FAQ '어떤 업종이 가능한가요?'

const FAQ = [
  ['직접 운영해야 하나요?', '아니요. simfle이 대행 운영합니다. 브랜드는 요청하고, 진행 상황과 결과를 조회하고, 제품 발송만 체크하면 됩니다.'],
  ['인플루언서는 저희가 찾아야 하나요?', '아니요. 제품에 맞는 인플루언서는 simfle이 찾아 섭외합니다. 이미 함께하는 분이 있다면 같이 관리해 드립니다.'],
  ['정산은 언제 이루어지나요?', '업로드가 확인된 건만 정산합니다. 올라가지 않은 콘텐츠에 비용이 나가지 않습니다.'],
  ['어떤 업종이 가능한가요?', INDUSTRY_ANSWER],
  ['결제는 어떻게 하나요?', '결제는 계좌이체로 진행하며, 입금이 확인되면 세금계산서를 발행해 드립니다.'],
  ['어떻게 시작하나요?', '아래에서 상담을 신청하시면 담당자가 연락드립니다.'],
].filter(([, a]) => a)
// AI·검색 엔진용 FAQ 구조화 데이터 ('<'는 이스케이프해 script 탈출 방지)
const FAQ_LD = JSON.stringify({
  '@context': 'https://schema.org', '@type': 'FAQPage',
  mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
}).replace(/</g, '\\u003c')

const STEPS = [
  ['캠페인 요청', '제품과 목표만 알려주세요. 조건과 가이드는 simfle이 정리합니다.', null],
  ['섭외·선정', '제품에 맞는 인플루언서를 찾아 제안하고, 조건 협의까지 마칩니다.', 'simfle'],
  ['계약서 작성', '협의한 조건으로 계약서를 자동 생성해 인플루언서와 체결합니다.', 'simfle'],
  ['제품 발송', '모아 드린 배송 정보로 보내고, 발송 체크만 하면 됩니다.', 'brand'],
  ['콘텐츠·업로드 확인', '가이드대로 만들어졌는지, 실제로 올라갔는지 건별로 확인합니다.', 'simfle'],
  ['정산·결과', '업로드가 확인된 건만 정산합니다. 결과는 대시보드에 남습니다.', 'simfle'],
]

const PLANS = [
  { name: '7일 체험', price: '0원', unit: '/ 7일', desc: '전체 기능을 작은 규모로 먼저 써 보세요.', items: ['캠페인 1개', '인플루언서 10명까지', '진행·결과 대시보드'], cta: '체험 시작' },
  { name: '프로', badge: '가장 많이 선택', price: '69만원', unit: '/ 월', desc: '매달 캠페인 하나를 처음부터 끝까지.', items: ['월 1개 캠페인', '인플루언서 150명까지', '발굴부터 업로드 확인·정산', '성과 리포트'], cta: '프로 선택', primary: true },
  { name: '맥스', price: '270만원', unit: '/ 월', desc: '캠페인 3~4개를 동시에. 여러 브랜드, 상시 운영.', items: ['프로의 모든 기능', '브랜드·동시 캠페인 무제한', '전담 매니저'], cta: '맥스 선택' },
  { name: '엔터프라이즈', price: '별도 견적', desc: 'simfle 팀이 함께 운영합니다.', items: ['맥스의 모든 기능', '맞춤 물량·계약 조건', '보안 검토·세금계산서 발행'], cta: '도입 문의' },
]

// 잠긴 줄: 실제 데이터가 아닌 가짜 글자
const LOCKED_ROWS = [
  ['@influencer_id', '브랜드 이름', '검색어', '00.0K'], ['@beauty.account', '브랜드', '검색어', '000K'],
  ['@creator_name_', '브랜드 이름', '검색어', '0.0M'], ['@daily.skin', '브랜드', '검색어', '00.0K'], ['@account.id', '브랜드 이름', '검색어', '000K'],
]

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
const fmt = n => (typeof n === 'number' ? n.toLocaleString('ko-KR') : n)
const wrap = SITE_WRAP
// 제목 색은 전역 기본(h2·h3 = 콘솔 회색)이 아니라 Ink 로 명시합니다(어두운 영역은 흰색).
const h2 = 'm-0 text-[clamp(28px,3.8vw,44px)] leading-[1.25] tracking-[-0.03em] font-bold text-sf-ink'
const Mark = ({ children }) => <span className="sf-mark">{children}</span>
// 검은 바탕 버튼·흰 바탕 버튼(테두리) — 누름 반응과 마우스 올림 색만
const inkBtn = 'sf-press inline-flex items-center justify-center gap-2 font-bold no-underline border-2 border-sf-ink rounded-[10px] text-white bg-sf-ink hover:bg-sf-body hover:border-sf-body'
const lineBtn = 'sf-press inline-flex items-center justify-center gap-2 font-bold no-underline border-2 border-sf-ink rounded-[10px] text-sf-ink bg-white hover:bg-sf-soft'
const limeBtn = 'sf-press inline-flex items-center justify-center gap-2 font-bold no-underline border-2 border-sf-ink rounded-[10px] text-sf-ink bg-sf-accent'

const Check = ({ className = '' }) => (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={`flex-none mt-1 ${className}`}><path d="M5 12l5 5 9-10" /></svg>
)

/** 화면에 처음 들어왔을 때 한 번만 true. 모션 줄이기면 처음부터 true. */
function useSeenOnce(rootMargin = '0px 0px -8% 0px') {
  const ref = useRef(null)
  const [seen, setSeen] = useState(() => reducedMotion())
  useEffect(() => {
    if (seen) return
    const el = ref.current
    if (!el || !('IntersectionObserver' in window)) return setSeen(true)
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        setSeen(true)
        io.disconnect()
      }
    }, { rootMargin })
    io.observe(el)
    return () => io.disconnect()
  }, [seen, rootMargin])
  return [ref, seen]
}

// 굴러 올라가는 숫자: 화면용 숫자는 aria-hidden, 실제 값은 스크린리더용 텍스트로.
// 시간·곡선은 모션 토큰(숫자 올라감 = 채우기와 같은 900ms ease-out)에 자리마다 60ms 늦게 — docs/SIMFLE_UI.md '모션'.
const rollStyle = (n, i) => ({
  transform: `translateY(-${(n * 1.1).toFixed(1)}em)`,
  animationDuration: 'var(--sf-dur-fill)',
  animationTimingFunction: 'var(--sf-ease-out)',
  animationDelay: `${i * 60}ms`,
})
function Roll({ value }) {
  const s = String(value)
  return (
    <>
      <span className="sr-only">{s}</span>
      <span aria-hidden="true" className="inline-flex tabular">
        {[...s].map((ch, i) => {
          if (!/\d/.test(ch)) return <span key={i}>{ch}</span>
          const n = 10 + +ch
          return (
            <span key={i} className="inline-block h-[1.1em] overflow-hidden">
              <span className="sf-roll flex flex-col" style={rollStyle(n, i)}>
                {Array.from({ length: n + 1 }, (_, j) => <span key={j} className="h-[1.1em]">{j % 10}</span>)}
              </span>
            </span>
          )
        })}
      </span>
    </>
  )
}

// 한 줄의 단어가 차례로 나타나는 시간: 첫 단어 150ms 뒤, 단어마다 60ms, 단어 하나의 등장 360ms(--sf-dur-enter).
const WORD_START = 150
const WORD_STEP = 60
const WORD_ENTER = 360
const Words = ({ text }) => text.split(' ').map((w, i) => (
  <span key={i} className="sf-in inline-block whitespace-pre-wrap" style={{ animationDelay: `${WORD_START + i * WORD_STEP}ms` }}>{w + ' '}</span>
))
/** 한 줄을 '말하는' 시간(마지막 단어가 다 나타날 때까지). 이 동안 파형이 움직이고, 끝나면 가라앉습니다. */
const speakMs = text => WORD_START + (text.split(' ').length - 1) * WORD_STEP + WORD_ENTER
// 줄과 줄 사이 쉼: 파형이 가라앉는 시간(--sf-dur-enter)보다 조금 길게 — 멈춘 모양이 한 번 보이고 다음 줄로 갑니다.
const LINE_PAUSE = 420
// 분석이 끝난 뒤 '분석 완료'와 멈춘 파형을 보여 주고 결과로 내려가기까지
const RESULT_SCROLL_DELAY = 1000

function chatLines(r, { country, name: typed }) {
  const name = COUNTRY_NAME[country]
  const first = typed ? `입력하신 제품명 ‘${r.title}’ 기준으로 분석했습니다.` : r.title ? `제품 페이지를 읽었습니다. 제품명은 ‘${r.title}’입니다.` : '제품 페이지를 읽었습니다.'
  if (!r.matched) return [first, `${name}에서 수집한 검색어 중 이 제품과 맞는 검색어를 찾지 못했습니다.`]
  return [
    first,
    r.similar ? `정확히 맞는 검색어가 없어, 제품명과 비슷한 ‘${r.keyword}’${r.matchedKeywords?.length ? ` 외 ${r.matchedKeywords.length}개` : ''} 검색어 기준으로 찾았습니다.`
      : r.matchedKeywords?.length ? `수집한 검색어 중 ‘${r.keyword}’ 외 ${r.matchedKeywords.length}개가 이 제품과 맞습니다.` : `수집한 검색어 중 ‘${r.keyword}’ 검색어가 가장 잘 맞습니다.`,
    r.stats.accounts != null ? `${name}에서 ‘${r.keyword}’ Meta 광고를 집행한 계정 ${fmt(r.stats.accounts)}개를 확인했습니다.` : `${name}에서 집행 중인 Meta 광고를 확인했습니다.`,
    '광고 협업 경험이 있는 인플루언서를 찾았습니다. 아래에서 결과를 확인하세요.',
  ]
}

/** 실제 결과의 LIVE 표시 — 점 둘레로 단색 고리가 퍼집니다(발광 없음). 모션 줄이기면 점만. */
function LiveBadge() {
  return (
    <span className="inline-flex items-center gap-2 pl-3 pr-4 py-1 font-plexmono text-[13px] font-medium text-white bg-sf-ink rounded-full">
      <span aria-hidden="true" className="relative size-2.5 text-sf-accent">
        <span className="sf-live absolute inset-0 rounded-full border-2 border-current" />
        <span className="absolute inset-0 rounded-full bg-current" />
      </span>
      LIVE
    </span>
  )
}

function Result({ r }) {
  const name = COUNTRY_NAME[r.country]
  const stats = [['ads', '집행 중인 광고'], ['accounts', '광고 계정'], ['collab', '인플루언서 협업'], ['brand', '브랜드·쇼핑몰 직접 집행']].filter(([k]) => r.stats[k] != null)
  const total = r.influencers.length + r.lockedCount
  const card = 'bg-white border border-sf-line rounded-2xl p-6 flex flex-col gap-3'
  const cell = 'px-6 py-4'
  // 숫자 굴림은 숫자가 화면에 들어왔을 때 시작합니다(처음 열 때 화면 밖에서 미리 끝나 버리지 않게).
  const [statsRef, statsSeen] = useSeenOnce()
  return (
    <section id="result" className="sf-rise bg-sf-soft border-y border-sf-line" aria-labelledby="result-h">
      <div className={`${wrap} py-[72px] flex flex-col gap-8`}>
        <div className="flex flex-col gap-2" aria-live="polite">
          <div className="flex flex-wrap items-center gap-3">
            {r.example ? (
              <span className="px-4 py-1 text-[13px] font-medium border border-sf-ink rounded-full">예시</span>
            ) : (
              <LiveBadge />
            )}
            <p className="m-0 text-sm font-medium text-sf-sub">{r.example ? '분석 결과 예시 · ' : ''}{name}{r.collectedOn ? ` · ${r.collectedOn} 수집일 기준` : ''}{r.similar ? ' · 비슷한 검색어 기준' : ''}</p>
          </div>
          <h2 id="result-h" className="m-0 text-[clamp(26px,3.2vw,36px)] leading-[1.3] tracking-[-0.02em] font-bold text-sf-ink [overflow-wrap:anywhere]">
            {r.example ? '예시 제품 분석 결과' : `${r.title || '제품'} 분석 결과`}
          </h2>
        </div>

        <div className="flex flex-wrap gap-4">
          {r.category && (
            <div className={`flex-[1_1_280px] ${card}`}>
              <h3 className="m-0 text-sm font-medium text-sf-sub">카테고리</h3>
              <p className="m-0 text-[22px] font-bold tracking-[-0.02em] text-sf-ink">{r.category}</p>
            </div>
          )}
          <div className={`flex-[2_1_420px] ${card}`}>
            <h3 className="m-0 text-sm font-medium text-sf-sub">{r.similar ? '비슷한 검색어' : '맞은 검색어'}</h3>
            <ul className="list-none m-0 p-0 flex flex-wrap gap-2">
              <li className="px-4 py-1.5 text-base font-bold bg-sf-accent rounded-full">{r.keyword}</li>
              {(r.matchedKeywords || []).map(k => <li key={k} className="px-4 py-1 text-base font-bold border-2 border-sf-ink rounded-full">{k}</li>)}
            </ul>
            {r.related.length > 0 && (
              <>
                <h3 className="m-0 mt-2 text-sm font-medium text-sf-sub">연관 검색어</h3>
                <ul className="list-none m-0 p-0 flex flex-wrap gap-2">
                  {r.related.map(k => <li key={k} className="px-4 py-1.5 text-base border border-sf-ink rounded-full">{k}</li>)}
                </ul>
              </>
            )}
          </div>
        </div>

        {stats.length > 0 && (
          <div className="bg-white border border-sf-line rounded-2xl p-6 flex flex-col gap-4">
            <h3 className="m-0 text-sm font-medium text-sf-sub">‘{r.keyword}’ Meta 광고 현황</h3>
            <dl ref={statsRef} className={`m-0 flex flex-wrap gap-x-12 gap-y-6 ${statsSeen ? 'sf-go' : ''}`}>
              {stats.map(([k, label]) => (
                <div key={k} className="flex flex-col-reverse gap-1">
                  <dt className="text-sm text-sf-sub">{label}</dt>
                  <dd className="m-0 font-plexmono text-[40px] font-medium leading-[1.1]">
                    <span className={k === 'collab' ? 'bg-sf-accent px-1.5' : ''}><Roll value={fmt(r.stats[k])} /></span>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {total > 0 && (
          <div className="bg-white border border-sf-line rounded-2xl overflow-hidden">
            <div className="px-6 pt-6 pb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="m-0 text-xl font-bold tracking-[-0.02em] text-sf-ink">광고에 등장한 계정 {fmt(total)}개</h3>
              <p className="m-0 text-sm text-sf-sub tabular">{r.influencers.length}개 공개{r.lockedCount ? ` · ${fmt(r.lockedCount)}개 잠김` : ''}</p>
            </div>
            {r.influencers.length > 0 && (
              <div className="overflow-x-auto">
                {/* 640px 미만: 검색어·팔로워 열을 숨기고 이름 아래 보조 줄로 접습니다(옆으로 숨은 열 없이 한 화면에). */}
                <table className="w-full sm:min-w-[640px] border-collapse text-base text-left">
                  <thead>
                    <tr className="border-y border-sf-line text-sm text-sf-sub">
                      {['인플루언서', '최근 협업 브랜드', '검색어', '팔로워'].map((h, i) => <th key={h} scope="col" className={`px-6 py-3 font-medium ${i > 1 ? 'max-sm:hidden' : ''}`}>{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {r.influencers.map(i => (
                      <tr key={i.handle} className="border-b border-sf-line">
                        <th scope="row" className={`${cell} font-bold break-all`}>
                          {i.handle}
                          <span className="sm:hidden block mt-1 text-sm font-normal text-sf-sub">{i.keyword || r.keyword} · 팔로워 <span className="tabular">{i.followers || '—'}</span></span>
                        </th>
                        <td className={cell}>{i.brand || '—'}</td>
                        <td className={`${cell} max-sm:hidden`}>{i.keyword || r.keyword}</td>
                        <td className={`${cell} max-sm:hidden text-sf-sub tabular`}>{i.followers || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {r.lockedCount > 0 && (
              <div className="relative">
                <div aria-hidden="true" className="blur-[7px] select-none pointer-events-none text-base">
                  {LOCKED_ROWS.map((row, i) => (
                    <div key={i} className={`flex gap-6 ${cell} border-b border-sf-line last:border-b-0`}>
                      {row.map((c, j) => <span key={j} className={`flex-1 ${j ? '' : 'font-bold'}`}>{c}</span>)}
                    </div>
                  ))}
                </div>
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 bg-white/55 text-center">
                  <svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
                  <p className="m-0 text-lg font-bold">나머지 {fmt(r.lockedCount)}개는 상담 신청 후 보내드립니다</p>
                  <a href="#contact" className={`${limeBtn} min-h-[52px] px-7 text-base`}>전체 리스트 받기</a>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

function StatsBand() {
  const [ref, seen] = useSeenOnce()
  return (
    <section aria-label="실적" className="border-y border-sf-line">
      <div className={`${wrap} py-16`}>
        <dl ref={ref} className={`m-0 flex flex-wrap gap-x-6 gap-y-8 ${seen ? 'sf-go' : ''}`}>
          {STATS.map(s => (
            <div key={s.label} className="flex-[1_1_180px] max-sm:grow-0 max-sm:basis-[calc(50%-12px)] flex flex-col-reverse gap-1">
              <dt className="text-[15px] text-sf-sub">{s.label}</dt>
              <dd className="m-0 font-plexmono text-[clamp(36px,4.4vw,52px)] font-medium leading-[1.1] tracking-[-0.03em]"><Roll value={s.value} /></dd>
            </div>
          ))}
        </dl>
        {EXAMPLE_PROOF && <p className="m-0 mt-5 text-sm text-sf-sub">예시 수치 — 실제 실적으로 교체 필요</p>}
      </div>
    </section>
  )
}

// 수집한 Meta 광고(2026-10-05, 한국 뷰티 검색어 30개)에 등장한 브랜드 중 올리브영 입점 화장품 브랜드. 로고 대신 이름만 (제휴로 보이지 않게)
const BRANDS = [
  '메디큐브', '메디힐', '셀리맥스', '에스네이처', '이니스프리', '에이프릴스킨', '달바', '구달', '넘버즈인', '라운드랩',
  '브링그린', '더마토리', '프리메라', '아렌시아', 'JM솔루션', '오호라', '클라뷰', '다슈', '닥터포헤어', '닥터디퍼런트',
  '마녀공장', '스킨1004', '코스알엑스', '아비브', '바이오힐보', '성분에디터', '아로마티카', '코스노리', '토리든', '아누아',
].map(b => b.slice(0, 1) + '*' + b.slice(2)) // 두 번째 글자를 *로 가림

// 브랜드마다 다른 글꼴 (로고처럼 보이되 실제 로고는 쓰지 않음).
// 글꼴 파일은 화면에 나오는 글자만 담은 부분 글꼴로 저장소에 있습니다(src/styles/brand-row-fonts.css, CSP font-src 'self').
// 브랜드 목록을 바꾸면 python3 scripts/fonts/brand_rows.py 로 다시 받습니다.
const BRAND_FONTS = [
  ['Black Han Sans', 400], ['Noto Serif KR', 900], ['Do Hyeon', 400], ['Gothic A1', 900], ['Nanum Myeongjo', 800], ['Hahmlet', 700],
]

/*
 * 흐름 띠(브랜드 줄·고객 후기) — 원본의 끝없이 흐르는 띠는 유지하되, 언제든 멈출 수 있게 합니다(WCAG 2.2.2).
 * 두 띠가 같은 상태 하나를 씁니다. 터치 기기(마우스 올림이 없는 화면)에서는 처음부터 멈춰 두고 손으로 넘겨 봅니다.
 * 멈추면 띠가 그 자리에 서고(위치 유지), 옆으로 스크롤해 나머지를 볼 수 있습니다. 모션 줄이기면 원래 흐르지 않으므로 버튼도 숨깁니다.
 */
const touchOnly = () => typeof window !== 'undefined' && window.matchMedia('(hover: none)').matches

function FlowToggle({ paused, onToggle }) {
  return (
    <button type="button" onClick={onToggle} className="sf-press motion-reduce:hidden inline-flex min-h-11 flex-none items-center gap-2 self-start rounded-lg border border-sf-line bg-white px-4 text-[15px] font-medium text-sf-ink cursor-pointer transition-colors hover:border-sf-ink">
      {paused ? <Play aria-hidden className="size-4" strokeWidth={2} /> : <Pause aria-hidden className="size-4" strokeWidth={2} />}
      {paused ? '다시 흐르기' : '흐름 멈추기'}
    </button>
  )
}
// 멈춤: 인라인 paused(마우스 올림 규칙보다 우선). 흐르는 중에는 비워 둬서 마우스 올림·포커스 때 멈추는 원래 규칙이 그대로 동작합니다.
const flowStyle = (paused, style = {}) => ({ ...style, animationPlayState: paused ? 'paused' : undefined })
const flowWrap = paused => `sf-mqw ${paused ? 'overflow-x-auto' : 'overflow-hidden'}`

function BrandRows({ paused, onToggle }) {
  const rows = [BRANDS.slice(0, 10), BRANDS.slice(10, 20), BRANDS.slice(20)]
  const item = (b, hidden) => {
    const [family, weight] = BRAND_FONTS.at(BRANDS.indexOf(b) % BRAND_FONTS.length)
    return <li key={b} aria-hidden={hidden || undefined} className="flex-none px-6 text-[clamp(20px,2.4vw,28px)] tracking-[-0.01em] text-sf-sub" style={{ fontFamily: `'${family}', sans-serif`, fontWeight: weight }}>{b}</li>
  }
  return (
    <section aria-labelledby="brands-h" className="pt-24 flex flex-col gap-8">
      <div className={`${wrap} flex flex-wrap items-end justify-between gap-x-6 gap-y-4`}>
        <div className="flex flex-col gap-3">
          <p className="m-0 text-[15px] font-medium text-sf-sub">올리브영에서 만나는 브랜드</p>
          <h2 id="brands-h" className={h2}>이 브랜드들과 광고한 인플루언서, <Mark>모두 찾아드립니다</Mark></h2>
        </div>
        <FlowToggle paused={paused} onToggle={onToggle} />
      </div>
      {/* 화면 끝에서 그대로 잘립니다(가장자리 흐림 없음). 마우스를 올리거나 포커스가 들어와도 멈춥니다. */}
      <div className={`${flowWrap(paused)} flex flex-col gap-4 grayscale`}>
        {rows.map((r, i) => (
          <ul key={i} data-flow className={`sf-mq list-none m-0 p-0 flex gap-4 w-max ${i % 2 ? 'sf-mq-rev' : ''}`} style={flowStyle(paused, { animationDuration: `${[40, 48, 44].at(i)}s` })}>
            {r.map(b => item(b))}
            {r.map(b => item(b, true))}
          </ul>
        ))}
      </div>
      <p className={`${wrap} m-0 text-sm text-sf-sub`}>수집한 Meta 광고에 등장한 브랜드 중 일부 · 브랜드와 simfle의 제휴를 뜻하지 않습니다</p>
    </section>
  )
}

/* 예시 '브랜드 대시보드' — 단계 이름은 콘솔과 같은 라벨(shared/domain.ts). 행마다 7칸 진행 막대가 화면에 들어올 때 차례로 채워집니다. */
const DASH_STAGES = PARTICIPATION_STAGES.map(s => PARTICIPATION_STAGE_LABEL[s])
const DASH_ROWS = [
  ['인플루언서 D', '계약서 서명 대기', 3],
  ['인플루언서 A', '제품 발송됨', 4],
  ['인플루언서 B', '콘텐츠 검수 중', 5],
  ['인플루언서 C', '게시 확인 완료', 6],
]

function DashboardExample() {
  const [ref, seen] = useSeenOnce('0px 0px -15% 0px')
  return (
    <figure ref={ref} className="flex-[2_1_480px] min-w-0 m-0 border-2 border-sf-ink rounded-2xl overflow-hidden">
      <figcaption className="flex justify-between gap-3 px-5 py-3 text-sm bg-sf-ink text-white"><span className="font-bold">브랜드 대시보드</span><span className="text-sf-dim">예시 화면</span></figcaption>
      <div className="p-5 flex flex-col gap-4 bg-white">
        <p className="m-0 text-lg font-bold">캠페인 이름</p>
        <ol aria-label="진행 단계" className="list-none m-0 p-0 flex flex-wrap gap-2">
          {DASH_STAGES.map(s => <li key={s} className="px-3 py-1 text-[13px] bg-white border border-sf-ink rounded-full">{s}</li>)}
        </ol>
        <ul className="list-none m-0 p-0">
          {DASH_ROWS.map(([n, s, reached], row) => (
            <li key={n} className="flex flex-col gap-3 py-4 border-t border-sf-line">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[15px]">
                <span className="font-bold">{n}</span>
                <span className="px-2 py-0.5 text-[13px] bg-sf-soft rounded-md">{s}</span>
              </div>
              <div aria-hidden="true" className="grid grid-cols-7 gap-1">
                {DASH_STAGES.map((stage, i) => (
                  <span key={stage} className="relative h-1.5 overflow-hidden rounded-full bg-sf-line">
                    {seen && i < reached && <span className="sf-fill absolute inset-0 rounded-full bg-sf-ink" style={riseStyle(row + i)} />}
                  </span>
                ))}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </figure>
  )
}

function Reviews({ paused, onToggle }) {
  const card = (r, i, hidden) => (
    <figure key={`${hidden ? 'c' : 'o'}${i}`} aria-hidden={hidden || undefined} className="flex-none w-[340px] m-0 p-6 flex flex-col justify-between gap-5 bg-white border border-sf-line rounded-2xl">
      <blockquote className="m-0 pl-4 border-l-4 border-sf-accent text-[17px] leading-[1.55]">{r.quote}</blockquote>
      <figcaption className="text-sm text-sf-sub">{r.by}</figcaption>
    </figure>
  )
  return (
    <section id="reviews" aria-labelledby="reviews-h" className="pb-[88px] flex flex-col gap-8">
      <div className={`${wrap} flex flex-wrap items-end justify-between gap-x-6 gap-y-4`}>
        <div className="flex flex-col gap-3">
          <p className="m-0 text-[15px] font-medium text-sf-sub">고객 후기</p>
          <h2 id="reviews-h" className={h2}>먼저 써 본 브랜드들의 이야기</h2>
        </div>
        <FlowToggle paused={paused} onToggle={onToggle} />
      </div>
      <div className={flowWrap(paused)}>
        <div data-flow className="sf-mq flex gap-4 w-max" style={flowStyle(paused)}>
          {REVIEWS.map((r, i) => card(r, i))}
          {REVIEWS.map((r, i) => card(r, i, true))}
        </div>
      </div>
      {EXAMPLE_PROOF && <p className={`${wrap} m-0 text-sm text-sf-sub`}>예시 후기 — 실제 고객 후기로 교체 필요</p>}
    </section>
  )
}

// 월 예산: 0 = 모름, 1~24 = 20만원 단위, 25 = 500만원 이상 / 쇼츠: 0 = 모름, 100 = 100개 이상
const budgetLabel = b => (b === 0 ? '모름' : b === 25 ? '500만원 이상' : `${b * 20}만원`)
const shortsLabel = s => (s === 0 ? '모름' : s === 100 ? '100개 이상' : `${s}개`)
const planHint = b => (b === 0 ? '' : b * 20 < 69 ? '이 예산이면 7일 체험(0원)으로 먼저 시작해 보세요.' : b * 20 < 270 ? '이 예산이면 프로(월 69만원)부터 상담드려요.' : '이 예산이면 맥스(월 270만원) 또는 엔터프라이즈로 상담드려요.')

function RangeField({ id, label, value, setValue, max, text, ends, children }) {
  return (
    <div className="flex flex-col gap-2 p-5 border border-sf-body rounded-xl">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        <output htmlFor={id} className="font-plexmono text-[22px] font-medium tabular">
          <span className={value ? 'bg-sf-accent text-sf-ink px-1.5' : 'px-1.5'}>{text}</span>
        </output>
      </div>
      <input id={id} name={id} type="range" min="0" max={max} step="1" value={value} onChange={e => setValue(+e.target.value)} aria-valuetext={text} className="sf-range" />
      <div aria-hidden="true" className="flex justify-between text-[13px] text-sf-dim">{ends.map(t => <span key={t}>{t}</span>)}</div>
      {children}
    </div>
  )
}

function ContactForm({ product, setProduct, analysis }) {
  const [status, setStatus] = useState({ state: 'idle', msg: '' })
  const [budget, setBudget] = useState(0)
  const [shorts, setShorts] = useState(0)
  const doneRef = useRef(null)
  const msgRef = useRef(null)
  const formHeight = useRef(0)
  const sending = status.state === 'sending'

  // 접수되면 폼 자리가 완료 안내로 바뀝니다. 안내는 폼이 차지하던 높이를 그대로 써서 페이지가 줄어들지 않게 하고(위쪽 내용이 끌려 내려오지 않게),
  // 포커스를 안내로 옮겨 키보드·화면 낭독기 사용자가 결과를 바로 듣게 한 뒤, 문구를 화면 가운데로 부드럽게 가져옵니다.
  useEffect(() => {
    if (status.state !== 'done') return
    doneRef.current?.focus({ preventScroll: true })
    msgRef.current?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
  }, [status.state])

  async function onSubmit(e) {
    e.preventDefault()
    formHeight.current = e.currentTarget.getBoundingClientRect().height
    const f = Object.fromEntries(new FormData(e.currentTarget))
    const t = k => (f[k] || '').trim()
    const note = analysis && `[분석] ${COUNTRY_NAME[analysis.country]} · ${analysis.keyword ? `검색어 ‘${analysis.keyword}’` : '맞는 검색어 없음'}${analysis.name ? ` · 입력 제품명 ‘${analysis.name}’` : ''} · ${analysis.url}`
    setStatus({ state: 'sending', msg: '보내는 중입니다.' })
    try {
      const res = await fetch('/api/consultation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          company_name: t('company'),
          contact_name: t('name'),
          phone: t('phone'),
          product_url: t('product'),
          budget_label: budgetLabel(budget),
          shorts_label: shortsLabel(shorts),
          message: [note, t('message') || '전체 리스트와 상담을 요청합니다.'].filter(Boolean).join('\n').slice(0, 2000),
          company_fax: f.company_fax || '',
          privacy_agreed: true,
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof j.error === 'string' ? j.error : j.error?.message)
      setStatus({ state: 'done', msg: '신청이 접수되었습니다. 담당자가 연락드리겠습니다.' })
    } catch (err) {
      setStatus({ state: 'error', msg: err.message || '접수하지 못했습니다. 잠시 후 다시 시도해 주세요.' })
    }
  }

  const input = 'w-full h-[52px] px-4 text-base text-sf-ink bg-white border-0 rounded-lg placeholder:text-sf-sub'
  const label = 'text-sm font-medium'
  const req = <span className="font-normal text-sf-dim">(필수)</span>

  if (status.state === 'done') {
    return (
      <div ref={doneRef} tabIndex={-1} role="status" className="flex-[1_1_360px] flex flex-col justify-center" style={{ minHeight: formHeight.current || undefined }}>
        <div ref={msgRef} className="flex flex-col items-start gap-4">
          <span className="grid size-12 place-items-center rounded-full bg-sf-accent text-sf-ink"><DrawCheck className="size-6" /></span>
          <p className="m-0 text-lg font-bold">{status.msg}</p>
        </div>
      </div>
    )
  }
  return (
    <form onSubmit={onSubmit} className="flex-[1_1_360px] flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <label htmlFor="company" className={label}>회사·브랜드명 {req}</label>
        <input id="company" name="company" type="text" autoComplete="organization" required maxLength={50} className={input} />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="name" className={label}>담당자 이름 {req}</label>
        <input id="name" name="name" type="text" autoComplete="name" required maxLength={50} className={input} />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="phone" className={label}>연락처 {req}</label>
        <input id="phone" name="phone" type="tel" autoComplete="tel" inputMode="tel" placeholder="010-0000-0000" required pattern="[0-9+\-\s\(\)]{8,20}" title="숫자와 - 로 8~20자" maxLength={20} className={input} />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="product" className={label}>제품 링크</label>
        <input id="product" name="product" type="url" placeholder="https://" maxLength={300} value={product} onChange={e => setProduct(e.target.value)} className={input} />
      </div>
      <RangeField id="budget" label="월 예산" value={budget} setValue={setBudget} max={25} text={budgetLabel(budget)} ends={['모름', '20만원 단위', '500만원 이상']}>
        {budget > 0 && <p className="m-0 text-sm text-white">{planHint(budget)}</p>}
      </RangeField>
      <RangeField id="shorts" label="희망 쇼츠 광고 개수" value={shorts} setValue={setShorts} max={100} text={shortsLabel(shorts)} ends={['모름', '1개 단위', '100개 이상']} />
      <p className="m-0 text-[13px] text-sf-dim">예산과 개수는 모르셔도 괜찮습니다. 상담에서 함께 정해 드립니다.</p>
      <div className="flex flex-col gap-2">
        <label htmlFor="message" className={label}>문의 내용</label>
        <textarea id="message" name="message" rows={4} maxLength={1500} className="w-full px-4 py-3 text-base text-sf-ink bg-white border-0 rounded-lg resize-y" />
      </div>
      <input type="text" name="company_fax" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />
      <label className="flex items-start gap-3 min-h-11 text-sm text-sf-dim">
        <input name="agree" type="checkbox" required className="w-5 h-5 mt-0.5 flex-none accent-sf-accent" />
        <span><a href="/privacy" target="_blank" rel="noopener" className="text-white underline underline-offset-4">개인정보 수집·이용</a>에 동의합니다. (필수)</span>
      </label>
      <button type="submit" disabled={sending} aria-busy={sending || undefined} className="sf-press inline-flex items-center justify-center gap-3 h-14 text-[17px] font-bold text-sf-ink bg-sf-accent border-0 rounded-[10px] cursor-pointer disabled:cursor-progress">
        {sending ? <><Waveform bars={5} tone="ink" className="h-4" />보내는 중</> : '상담 신청하고 전체 리스트 받기'}
      </button>
      <p role={status.state === 'error' ? 'alert' : 'status'} className="m-0 min-h-5 text-sm font-medium text-white">
        {status.state === 'error' ? status.msg : sending ? <span className="sr-only">{status.msg}</span> : ''}
      </p>
    </form>
  )
}

// 분석 서버가 아직 연결되지 않았을 때(응답에 setup) — 서버의 설정 안내(환경 변수 이름 등)는 방문자에게 보이지 않게 바꿔 보여 줍니다.
// 첫 페이지 대화창은 발주처 원본 카피와 같은 합니다체로 맞춥니다.
const SETUP_MSG = '지금은 무료 분석을 쓸 수 없습니다. 상담을 신청하시면 분석해 드립니다.'
// 요청이 너무 많을 때(429) — 서버 문구(해요체) 대신 첫 페이지 말투로 보여 줍니다.
const RATE_MSG = '요청이 많아 1시간 뒤에 다시 분석할 수 있습니다.'

// 대기 상태의 예시 대화: 아래 '예시 결과'와 같은 EXAMPLE 값으로 만든 문장입니다(새 문구 없음). 분석을 시작하면 새 대화로 바뀝니다.
const EXAMPLE_LINES = chatLines({ ...EXAMPLE, matched: true }, { country: EXAMPLE.country })

export default function Home() {
  usePageMeta()
  useSiteFont()
  useRouteScroll()
  const [country, setCountry] = useState('KR')
  const [run, setRun] = useState(null) // { id, url, country }
  const [resp, setResp] = useState(null) // API 응답 또는 { error }
  const [step, setStep] = useState(0) // 나온 줄 수. 마지막 줄을 다 말한 뒤 한 번 더 올라가면 '분석 완료'
  const [talking, setTalking] = useState(false) // 지금 한 줄을 말하는 중(단어가 나오는 동안 파형이 움직임)
  const [result, setResult] = useState(EXAMPLE)
  const [product, setProduct] = useState('')
  const [flowPaused, setFlowPaused] = useState(touchOnly)
  const runId = useRef(0)
  const logRef = useRef(null)
  const scrollTimer = useRef(0)
  const reduce = reducedMotion()

  const lines = resp && !resp.error ? chatLines(resp, run) : []
  const done = lines.length > 0 && step > lines.length
  const busy = run && !resp?.error && !done
  // 대화창 상태: 읽는 중(응답 대기) → 말하는 중(한 줄씩) → 끝. 오류는 따로 안내 말풍선.
  const phase = !run ? 'idle' : resp?.error ? 'error' : !resp ? 'reading' : done ? 'done' : 'speaking'
  const voiceActive = phase === 'reading' || (phase === 'speaking' && talking)
  const voiceText = { reading: run?.name ? '입력한 제품명으로 찾는 중' : '제품 페이지를 읽는 중', speaking: '분석 중', done: '분석 완료' }[phase]

  // 응답이 와야 문장을 채울 수 있음 → 응답 후 한 줄씩 (먼저 끝나도 연출은 끝까지).
  // 말하는 리듬: 한 줄의 단어가 나오는 동안 파형이 움직이고(speakMs), 다 나오면 가라앉아 잠깐 쉰 뒤(LINE_PAUSE) 다음 줄로 갑니다.
  // 마지막 줄도 다 말하고 가라앉은 뒤에 '분석 완료'가 됩니다.
  useEffect(() => {
    if (!lines.length || done) return
    if (reducedMotion()) return setStep(lines.length + 1)
    const timers = []
    if (step === 0) {
      timers.push(setTimeout(() => { setTalking(true); setStep(1) }, 300))
    } else {
      const speak = speakMs(lines[step - 1])
      timers.push(setTimeout(() => setTalking(false), speak))
      timers.push(setTimeout(() => { setTalking(step < lines.length); setStep(step + 1) }, speak + LINE_PAUSE))
    }
    return () => timers.forEach(clearTimeout)
  }, [resp, step]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!done) return
    setTalking(false)
    setResult(resp.matched ? { ...resp, country: run.country, id: run.id } : null)
    // '분석 완료'와 멈춘 파형을 잠깐 보여 준 뒤 결과로 내려갑니다(모션 줄이기면 바로).
    if (resp.matched) {
      scrollTimer.current = window.setTimeout(
        () => document.getElementById('result')?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth' }),
        reducedMotion() ? 0 : RESULT_SCROLL_DELAY,
      )
    }
  }, [done]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => window.clearTimeout(scrollTimer.current), [])

  // name: 페이지를 못 읽은 사이트(올리브영·쿠팡 등)에서 방문자가 입력한 제품명
  async function start(url, country, name) {
    const id = ++runId.current
    window.clearTimeout(scrollTimer.current)
    setRun({ id, url, country, name })
    setResp(null)
    setStep(0)
    setTalking(true)
    setProduct(url)
    // 아래 결과 칸은 새 분석이 끝날 때까지 예시로 되돌립니다(이전 제품의 LIVE 결과가 새 대화 아래에 남지 않게).
    setResult(EXAMPLE)
    // 대화창이 화면 아래에 걸려 있으면 가운데로 — 파형과 한 줄씩 나오는 답이 보이게 합니다.
    const log = logRef.current
    if (log) {
      const r = log.getBoundingClientRect()
      if (r.top < 0 || r.bottom > window.innerHeight) log.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
    }
    let data
    try {
      const res = await fetch('/api/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, country, name }) })
      const j = await res.json().catch(() => ({}))
      data = res.ok ? j : j.setup ? { error: SETUP_MSG, setup: true } : res.status === 429 ? { error: RATE_MSG } : { error: (typeof j.error === 'string' && j.error) || '분석하지 못했습니다. 잠시 후 다시 시도해 주세요.', needName: j.needName }
    } catch {
      data = { error: '네트워크 연결을 확인하고 다시 시도해 주세요.' }
    }
    if (id === runId.current) setResp(data)
  }

  const analyze = e => { e.preventDefault(); start(e.currentTarget.url.value.trim(), country) }
  const analyzeByName = e => { e.preventDefault(); start(run.url, run.country, e.currentTarget.productName.value.trim()) }

  const bubbleBase = 'm-0 max-w-full px-4 py-3 text-base bg-white border border-sf-line rounded-[4px_16px_16px_16px]'
  const bubble = `${bubbleBase} self-start`
  // 파형이 든 말풍선은 처음부터 대화창 폭 그대로(첫 줄이 나올 때 폭이 바뀌지 않게)
  const voiceBubble = `${bubbleBase} self-stretch flex flex-col gap-3`
  const mine = 'sf-in m-0 self-end max-w-[85%] px-4 py-3 text-base text-white bg-sf-ink rounded-[16px_16px_4px_16px] break-all'
  // 640px 미만에서는 막대 24개 중 16개만(상태 문구가 한 줄을 지키게)
  const wave = 'h-6 gap-[3px] max-sm:[&>span:nth-child(n+17)]:hidden'
  const voiceRow = 'flex items-center gap-3 text-[15px] font-medium text-sf-sub whitespace-nowrap'

  return (
    <div className="sf font-plex text-sf-ink bg-white leading-[1.6] break-keep">
      {/* 구조화 데이터 */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: FAQ_LD }} />

      <SiteHeader>
        <SiteNav home />
      </SiteHeader>

      <main id="top">
        {/* 첫 화면: 데스크톱(1024px 이상)은 왼쪽 글·입력, 오른쪽 분석 대화창. 그보다 좁으면 위에서 아래로(문구·순서 같음). */}
        <section className={`${wrap} pt-12 pb-16 sm:pt-24 sm:pb-20 lg:pt-[72px] lg:pb-[72px] flex flex-col gap-7 lg:grid lg:grid-cols-[minmax(0,1fr)_448px] lg:items-center lg:gap-14`}>
          <div className="flex flex-col gap-7 lg:gap-6">
            <p className="sf-rise m-0 text-[15px] font-medium text-sf-sub" style={riseStyle(0)}>세상에서 제일 간단한 인플루언서 시딩 플랫폼</p>
            <h1 className="sf-rise m-0 text-[clamp(34px,5.2vw,64px)] lg:text-[clamp(34px,3.6vw,52px)] leading-[1.2] font-bold tracking-[-0.03em] text-sf-ink max-w-[880px] text-balance" style={riseStyle(1)}>
              {/* 줄바꿈은 br 대신 두 블록으로 — 강제 줄바꿈(br)이 있으면 브라우저가 균형 줄바꿈(text-balance)을 적용하지 않습니다. */}
              <span className="block">제품 URL 하나로,</span>
              <span className="block">지금 <span className="sf-mark">광고 중인 인플루언서</span>를 찾습니다</span>
            </h1>
            <p className="sf-rise m-0 text-[19px] text-sf-body max-w-[640px]" style={riseStyle(2)}>제품 페이지를 읽어 카테고리와 연관 검색어를 분석하고, 같은 카테고리에서 실제로 Meta 광고에 등장한 인플루언서를 보여드립니다.</p>

            <form onSubmit={analyze} className="sf-rise flex flex-wrap items-end gap-3 max-w-[760px] lg:max-w-none mt-3 lg:mt-2" style={riseStyle(3)}>
              <div className="flex-[1_1_360px] lg:basis-full flex flex-col gap-2">
                <label htmlFor="product-url" className="text-sm font-medium">제품 페이지 URL</label>
                <input id="product-url" name="url" type="url" required maxLength={2000} placeholder="https://" autoComplete="url" className="w-full h-[60px] px-4 text-[17px] text-sf-ink bg-white border-2 border-sf-ink rounded-[10px] placeholder:text-sf-sub" />
              </div>
              <div className="flex-[0_1_152px] lg:flex-1 flex flex-col gap-2">
                <label htmlFor="country" className="text-sm font-medium">국가</label>
                <select id="country" name="country" value={country} onChange={e => setCountry(e.target.value)} className="w-full h-[60px] px-4 text-[17px] text-sf-ink bg-white border-2 border-sf-ink rounded-[10px] cursor-pointer">
                  <option value="KR">한국</option>
                  <option value="BR">브라질</option>
                </select>
              </div>
              <button type="submit" disabled={busy} aria-busy={busy || undefined} className="sf-press max-sm:flex-1 lg:flex-1 inline-flex items-center justify-center gap-3 h-[60px] min-w-[152px] px-8 text-[17px] font-bold text-white bg-sf-ink border-0 rounded-[10px] cursor-pointer enabled:hover:bg-sf-body disabled:cursor-progress">
                {busy ? <><Waveform bars={5} tone="inverse" className="h-4" />분석 중</> : '무료 분석'}
              </button>
            </form>
            <p className="sf-rise m-0 text-sm text-sf-sub" style={riseStyle(4)}>제품 페이지의 공개 정보(제목·설명)만 읽습니다.</p>
          </div>

          {/* 대화창은 대기(예시 대화)·읽는 중·한 줄씩·끝에서 같은 높이로 자리를 미리 잡습니다(줄이 늘 때 대화창이 커지며 아래 결과가 밀리거나, 오른쪽 열 안에서 위아래로 움직이지 않게).
              값은 4줄 결과의 실제 높이(390px 539 · 640~1023px 347 · 1024px 이상 467)에 맞춘 것입니다. 오류 안내는 내용이 짧아 기본 높이로 둡니다. */}
          <div ref={logRef} role="log" aria-live="polite" aria-label="simfle 분석 대화" data-phase={phase} className={`sf-rise mt-2 lg:mt-0 max-w-[760px] lg:max-w-none p-6 flex flex-col gap-4 bg-sf-soft border-2 border-sf-ink rounded-2xl ${phase === 'error' ? 'min-h-[200px]' : 'min-h-[540px] sm:min-h-[352px] lg:min-h-[468px]'}`} style={riseStyle(5)}>
            {run && <p key={`me-${run.id}`} className={mine}>{run.url} · {COUNTRY_NAME[run.country]}</p>}
            {run?.name && <p className={mine}>제품명: {run.name}</p>}
            <p className="m-0 font-plexmono text-[13px] font-medium">simfle</p>
            {!run && (
              <>
                <p className={bubble}>제품 페이지 URL을 넣고 무료 분석을 누르면, 여기에서 분석 과정을 보여드립니다.</p>
                {/* 예시 대화(멈춘 상태): 아래 예시 결과와 같은 값. 파형은 멈춘 모양으로 둡니다. */}
                <div data-example className={voiceBubble}>
                  <div className={voiceRow}>
                    {!reduce && <span className="inline-flex"><Waveform bars={24} tone="ink" active={false} className={wave} barClassName="w-[3px]" /></span>}
                    <span>분석 완료</span>
                    <span className="ml-auto px-3 py-0.5 text-[13px] font-medium text-sf-ink border border-sf-ink rounded-full">예시</span>
                  </div>
                  {EXAMPLE_LINES.map(t => (
                    <p key={t} className="m-0 flex gap-2 text-base">
                      <Check />
                      <span>{t}</span>
                    </p>
                  ))}
                </div>
              </>
            )}
            {phase !== 'idle' && phase !== 'error' && (
              <div key={`sf-${run.id}`} className={`${voiceBubble} sf-in`}>
                {/* simfle 의 목소리: 읽는 동안 파형이 움직이고, 한 줄을 말하는 동안 움직였다가 줄 사이에 가라앉습니다. 끝나면 낮게 멈춥니다. */}
                <div className={voiceRow}>
                  {!reduce && <span data-wave className="inline-flex"><Waveform bars={24} tone="ink" active={voiceActive} className={wave} barClassName="w-[3px]" /></span>}
                  <Swap value={phase}><span>{voiceText}</span></Swap>
                </div>
                {lines.slice(0, step).map(t => (
                  <p key={t} data-line className="m-0 flex gap-2 text-base">
                    <span className="sf-in inline-flex"><Check /></span>
                    <span><Words text={t} /></span>
                  </p>
                ))}
              </div>
            )}
            {done && !resp.matched && (
              <div className={`${bubble} sf-in flex flex-col items-start gap-3`}>
                <p className="m-0">이 제품은 아직 수집 중입니다. 상담을 신청하시면 분석해 드립니다.</p>
                <a href="#contact" className={`${limeBtn} min-h-11 px-5`}>상담 신청</a>
              </div>
            )}
            {resp?.error && !resp.needName && (
              resp.setup ? (
                <div className={`${bubble} sf-in flex flex-col items-start gap-3`}>
                  <p className="m-0">{resp.error}</p>
                  <a href="#contact" className={`${limeBtn} min-h-11 px-5`}>상담 신청</a>
                </div>
              ) : <p className={`${bubble} sf-in`}>{resp.error}</p>
            )}
            {resp?.needName && (
              <form onSubmit={analyzeByName} className={`${bubble} sf-in flex flex-col gap-3 w-full`}>
                <p className="m-0">이 사이트는 외부 조회를 막고 있어 제품 페이지를 읽지 못했습니다. 제품명을 입력하시면 그 이름으로 분석해 드립니다.</p>
                <label htmlFor="product-name" className="text-sm font-medium">제품명</label>
                <div className="flex flex-wrap gap-2">
                  <input id="product-name" name="productName" type="text" required maxLength={200} autoFocus placeholder="예: 라운드랩 독도 토너" className="flex-[1_1_220px] min-w-0 h-12 px-4 text-base text-sf-ink bg-white border-2 border-sf-ink rounded-[10px] placeholder:text-sf-sub" />
                  <button type="submit" className={`${inkBtn} h-12 px-5 text-base cursor-pointer`}>이 이름으로 분석</button>
                </div>
              </form>
            )}
          </div>
        </section>

        {result && <Result key={result.id ?? 0} r={result} />}

        <section id="why" className={`${wrap} pt-24 flex flex-wrap items-center gap-x-16 gap-y-10`}>
          <div className="flex-[1_1_280px] flex flex-col gap-2">
            <p className="m-0 text-[15px] font-medium text-sf-sub">피드 보고 무작위로 보낸 섭외 DM 응답률</p>
            <p className="m-0 font-plexmono text-[clamp(56px,8vw,96px)] font-medium leading-none tracking-[-0.04em]">5~15%</p>
            <p className="m-0 text-[17px] font-bold">열에 여덟아홉은 답이 없습니다.</p>
            <p className="m-0 text-[13px] text-sf-sub">인플루언서 콜드 아웃리치 업계 추정치</p>
          </div>
          <div className="flex-[2_1_420px] flex flex-col gap-4">
            <h2 className={h2}>그래서 simfle은 이미 광고 협업을 해본 <Mark>검증된 인플루언서</Mark>만 추천합니다</h2>
            <p className="m-0 text-lg text-sf-body">Meta 광고에 실제로 등장한 인플루언서만 골라냅니다. 브랜드 협업이 어떻게 진행되는지 이미 아는 사람들입니다.</p>
          </div>
        </section>

        <BrandRows paused={flowPaused} onToggle={() => setFlowPaused(p => !p)} />

        <section id="flow" className={`${wrap} pt-24 flex flex-col gap-10`}>
          <div className="flex flex-col gap-3 max-w-[760px]">
            <p className="m-0 text-[15px] font-medium text-sf-sub">진행 방식</p>
            <h2 className={h2}>여섯 단계 중 브랜드가 할 일은 <Mark>발송</Mark>뿐</h2>
            <p className="m-0 text-lg text-sf-body">캠페인의 모든 단계가 한 화면에 기록됩니다. 엑셀도, 카톡방도 필요 없습니다.</p>
          </div>
          <ol className="list-none m-0 p-0 flex flex-wrap gap-x-4 gap-y-8">
            {STEPS.map(([title, desc, who], i) => (
              <li key={title} className="flex-[1_1_300px] border-t-[3px] border-sf-ink pt-5 flex flex-col gap-2">
                <span aria-hidden="true" className="font-plexmono text-sm text-sf-sub">{String(i + 1).padStart(2, '0')}</span>
                <h3 className="m-0 text-xl font-bold text-sf-ink">{title}</h3>
                <p className="m-0 text-[15px] text-sf-body">{desc}</p>
                {who === 'simfle' && <span className="self-start px-3 py-0.5 text-[13px] text-sf-body bg-sf-soft border border-sf-line rounded-full">simfle이 처리</span>}
                {who === 'brand' && <span className="self-start px-3 py-0.5 text-[13px] font-bold bg-sf-accent border border-sf-ink rounded-full">브랜드가 할 일</span>}
              </li>
            ))}
          </ol>
        </section>

        <section className={`${wrap} py-24 flex flex-wrap items-center gap-10`}>
          <div className="flex-[1_1_320px] flex flex-col gap-3">
            <h2 className="m-0 text-[clamp(24px,3vw,34px)] leading-[1.3] tracking-[-0.03em] font-bold text-sf-ink text-balance">브랜드는 <Mark>실시간으로</Mark> 진행 상황을 모니터링하니 안심이죠</h2>
            <p className="m-0 text-lg text-sf-body">지금 어디까지 왔는지는 대시보드에서 확인해요.</p>
          </div>
          <DashboardExample />
        </section>

        {REVIEWS.length > 0 && <Reviews paused={flowPaused} onToggle={() => setFlowPaused(p => !p)} />}
        {STATS.length > 0 && <StatsBand />}

        <section className={`${wrap} py-24 flex flex-col gap-10`}>
          <h2 className={h2}>실무를 하는 팀을 위해 만들었습니다</h2>
          <div className="flex flex-wrap gap-4">
            {[
              ['D2C 브랜드', '인원을 늘리지 않고 제품 협찬·시딩·유료 협업을 운영하세요. 섭외와 후속 연락은 simfle이 맡고, 브랜드는 조건을 승인하고 올라온 게시물만 확인합니다.', ['제품에 맞는 인플루언서 발굴', '정해 둔 기준 안에서 제안·조건 협의·계약서 체결', '배송 추적부터 업로드 확인까지'], '시작하기', true],
              ['에이전시', '담당자 한 명이 더 많은 브랜드 캠페인을 운영합니다. 브랜드마다 별도 작업 공간, 같은 진행 체계, 확인이 끝난 리포트.', ['여러 브랜드 캠페인 동시 운영', '브랜드에 바로 전달하는 결과 리포트', '운영 규모에 맞춘 요금'], '도입 문의', false],
            ].map(([title, desc, items, cta, primary]) => (
              <article key={title} className="flex-[1_1_340px] bg-white border border-sf-line rounded-2xl p-7 flex flex-col gap-4">
                <h3 className="m-0 text-[22px] font-bold text-sf-ink">{title}</h3>
                <p className="m-0 text-base text-sf-body">{desc}</p>
                <ul className="list-none m-0 p-0 flex flex-col gap-2 text-[15px]">{items.map(t => <li key={t} className="flex gap-2"><Check /><span>{t}</span></li>)}</ul>
                <a href="#contact" className={`${primary ? inkBtn : lineBtn} mt-auto min-h-12 px-5 text-base`}>{cta}</a>
              </article>
            ))}
          </div>
        </section>

        <section id="pricing" className="bg-sf-soft border-y border-sf-line">
          <div className={`${wrap} py-[88px] flex flex-col gap-8`}>
            <div className="flex flex-col gap-3">
              <h2 className={h2}>요금은 단순하게</h2>
              <p className="m-0 text-lg text-sf-body">캠페인 규모에 맞춰 고르고, 늘어나면 올리세요. 부가세 별도.</p>
            </div>
            <div className="flex flex-wrap gap-4">
              {PLANS.map(p => (
                // 마우스 올림·포커스: 테두리 색만 바뀝니다(떠오름·그림자 없음).
                <article key={p.name} className={`flex-[1_1_230px] bg-white rounded-2xl p-6 flex flex-col gap-4 transition-colors ${p.primary ? 'border-2 border-sf-ink' : 'border border-sf-line hover:border-sf-ink focus-within:border-sf-ink'}`}>
                  <h3 className="m-0 text-lg font-bold text-sf-ink">{p.name}{p.badge && <span className="ml-2 px-3 py-0.5 text-[13px] font-bold bg-sf-accent rounded-full align-middle">{p.badge}</span>}</h3>
                  {/* 숫자가 없는 값(별도 견적)은 고정폭 글꼴 대신 본문 글꼴 — 한글 사이 공백이 벌어지지 않게 */}
                  <p className={`m-0 text-[32px] font-medium leading-[1.1] ${/\d/.test(p.price) ? 'font-plexmono tracking-[-0.03em]' : 'font-plex tracking-[-0.02em]'}`}>{p.price}{p.unit && <span className="font-plex text-[15px] font-normal tracking-normal text-sf-sub"> {p.unit}</span>}</p>
                  <p className="m-0 text-[15px] text-sf-body">{p.desc}</p>
                  <ul className="list-none m-0 p-0 flex flex-col gap-2 text-[15px]">{p.items.map(t => <li key={t} className="flex gap-2"><Check /><span>{t}</span></li>)}</ul>
                  <a href="#contact" className={`${p.primary ? inkBtn : lineBtn} mt-auto min-h-12 px-5 text-base`}>{p.cta}</a>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="faq" className="max-w-[820px] mx-auto px-6 py-24 flex flex-col gap-6">
          <h2 className={h2}>자주 묻는 질문</h2>
          <div className="border-t-2 border-sf-ink">
            {FAQ.map(([q, a]) => (
              <details key={q} className="group border-b border-sf-line">
                <summary className="flex items-center justify-between gap-4 py-5 text-lg font-bold list-none [&::-webkit-details-marker]:hidden">
                  {q}
                  <ChevronDown aria-hidden className="size-5 flex-none text-sf-sub transition-transform group-open:rotate-180" strokeWidth={2} />
                </summary>
                <p className="m-0 pb-5 text-base text-sf-body">{a}</p>
              </details>
            ))}
          </div>
        </section>

        <section id="contact" className="sf-dark bg-sf-ink text-white">
          <div className={`${wrap} py-[88px] flex flex-wrap gap-12`}>
            <div className="flex-[1_1_360px] flex flex-col gap-4">
              <h2 className="m-0 text-[clamp(28px,3.6vw,42px)] leading-[1.25] tracking-[-0.03em] font-bold text-white">전체 리스트와 함께<br />상담을 받아보세요</h2>
              <p className="m-0 text-[17px] text-sf-dim">분석한 제품 기준의 인플루언서 전체 리스트와 진행 방식, 견적을 담당자가 정리해 보내드립니다.{CONTACT_DAYS ? ` 영업일 기준 ${CONTACT_DAYS}일 안에 연락드립니다.` : ''}</p>
            </div>
            <ContactForm product={product} setProduct={setProduct} analysis={run && resp && !resp.error ? { url: run.url, country: run.country, name: run.name, keyword: [resp.keyword, ...(resp.matchedKeywords || [])].filter(Boolean).join(', ') } : null} />
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  )
}
