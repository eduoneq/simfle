/**
 * 샘플 데이터(데모용). 모든 광고주·인플루언서·브랜드는 가상의 이름이며 is_sample=1 로 표시됩니다.
 * 이메일은 example.com / .invalid 예약 도메인만 씁니다. 샘플 메일은 항상 데모 발송함으로만 보냅니다(SMTP 설정과 관계없음).
 *
 * 서버 시작 때 샘플을 넣는 정책(seedOnStartup):
 *  - 이 DB 의 seed_state(app_meta)가 기록되어 있으면 넣지 않습니다 — 'seeded'(이미 넣음) 또는 'disabled'(넣지 않기로 함,
 *    예: npm run db:reset -- --yes --no-seed). 그래서 비운 DB 로 서버를 다시 시작해도 샘플이 몰래 들어가지 않습니다.
 *  - 기록이 없으면(새 DB 이거나 이 정책 이전에 만든 DB) DB 가 비어 있고 SEED_SAMPLE_DATA=true(기본)일 때만 넣고 'seeded' 를,
 *    SEED_SAMPLE_DATA=false 면 'disabled' 를 기록합니다. 데이터가 이미 있으면 넣지 않고 그 상태를 기록합니다.
 *  - 백업 복원은 seed_state 를 바꾸지 않고(백업에 들어 있지 않음), 샘플을 넣지도 않습니다.
 */
import type { ChannelType, InfluencerCategory, ParticipationStage, Platform } from '../shared/domain.js'
import type { AppContext } from './context.js'
import { approveRequest, rejectRequest, submitRequest } from './services/requests.js'
import { addParticipants, updateCampaign, updateParticipation } from './services/campaigns.js'
import { approveDraft, listDrafts, sendDraft } from './services/emails.js'
import { retryJob, listJobs } from './services/automation.js'
import { addDays, seoulDateString } from './services/time.js'
import { adminShip, adminStatus, saveAddress, seedSubmittedPost } from './services/fulfillment.js'
import { createDemoMailer } from './services/mailer.js'
import { readSeedState, writeSeedState, type SeedState } from './services/app-meta.js'

/** 결정적 난수 (mulberry32) — 실행할 때마다 같은 샘플이 만들어집니다. */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const SURNAMES = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', '한', '오', '서', '신', '권', '황', '안', '송', '류', '홍']
const GIVEN: Array<[string, string]> = [
  ['민지', 'minji'], ['서연', 'seoyeon'], ['지우', 'jiwoo'], ['하은', 'haeun'], ['수아', 'sua'], ['예린', 'yerin'],
  ['다은', 'daeun'], ['유나', 'yuna'], ['지민', 'jimin'], ['채원', 'chaewon'], ['소연', 'soyeon'], ['가은', 'gaeun'],
  ['윤서', 'yunseo'], ['시우', 'siwoo'], ['도윤', 'doyun'], ['하준', 'hajun'], ['서준', 'seojun'], ['지호', 'jiho'],
  ['은우', 'eunwoo'], ['현우', 'hyunwoo'], ['태윤', 'taeyun'], ['유진', 'yujin'], ['수빈', 'subin'], ['나연', 'nayeon'],
  ['혜원', 'hyewon'], ['다현', 'dahyun'], ['지아', 'jia'], ['서아', 'seoa'], ['수현', 'suhyun'], ['예준', 'yejun'],
]

const HANDLE_PATTERNS: Record<InfluencerCategory, Array<(n: string) => string>> = {
  뷰티: [(n) => `${n}.skin`, (n) => `glow_${n}`, (n) => `${n}_beautylog`, (n) => `daily.${n}.makeup`],
  패션: [(n) => `${n}.ootd`, (n) => `style_${n}`, (n) => `${n}_closet`],
  푸드: [(n) => `${n}.eats`, (n) => `${n}_kitchen`, (n) => `yummy.${n}`],
  리빙: [(n) => `${n}.home`, (n) => `${n}_room`, (n) => `cozy.${n}`],
  육아: [(n) => `mom.${n}`, (n) => `${n}_kids`, (n) => `baby.${n}.log`],
  헬스: [(n) => `fit.${n}`, (n) => `${n}_workout`, (n) => `${n}.pilates`],
  반려동물: [(n) => `${n}.and.dog`, (n) => `meong_${n}`, (n) => `${n}_catlife`],
  여행: [(n) => `${n}.trip`, (n) => `${n}_wander`, (n) => `go.${n}`],
  테크: [(n) => `${n}.tech`, (n) => `${n}_gadget`, (n) => `unbox.${n}`],
}

const BRAND_POOL: Record<InfluencerCategory, string[]> = {
  뷰티: ['루미에르랩', '스킨포레', '라온코스', '아이리스밤', '모노글로우'],
  패션: ['온새미로', '린넨데이', '모던핏', '어반룸'],
  푸드: ['하루담', '마린베리', '모아키친', '곡물공방'],
  리빙: ['포근홈', '하우스노트', '살림곳간'],
  육아: ['브라이트키즈', '꼬마숲', '맘스픽'],
  헬스: ['데일리그린', '핏업', '코어랩'],
  반려동물: ['펫앤조이', '멍냥상회', '포포펫'],
  여행: ['트립온', '여행상점', '스테이로그'],
  테크: ['기어박스', '스마트숲', '디지털공방'],
}

const TAGS: Record<InfluencerCategory, string[]> = {
  뷰티: ['스킨케어', '릴스', '민감성', '메이크업', '리뷰'],
  패션: ['데일리룩', '코디', '숏폼', '쇼핑'],
  푸드: ['레시피', '먹방', '건강식', '홈카페'],
  리빙: ['인테리어', '살림', '수납', '홈스타일링'],
  육아: ['육아템', '유아식', '맘스타그램', '놀이'],
  헬스: ['홈트', '다이어트', '필라테스', '식단'],
  반려동물: ['강아지', '고양이', '펫용품', '산책'],
  여행: ['국내여행', '호캉스', '맛집투어'],
  테크: ['언박싱', '가젯', '리뷰', '데스크셋업'],
}

const REGIONS = ['서울', '서울', '서울', '경기', '경기', '대구', '대구', '부산', '인천', '광주', '대전']

function pick<T>(r: () => number, list: readonly T[]): T {
  return list[Math.floor(r() * list.length)]
}

function weighted<T>(r: () => number, entries: Array<[T, number]>): T {
  const total = entries.reduce((s, [, w]) => s + w, 0)
  let x = r() * total
  for (const [v, w] of entries) {
    x -= w
    if (x <= 0) return v
  }
  return entries[entries.length - 1][0]
}

export function seedInfluencers(ctx: AppContext, count = 96): number {
  const r = rng(53)
  const used = new Set<string>()
  let inserted = 0
  ctx.db.transaction(() => {
    for (let i = 0; i < count; i++) {
      const category = weighted<InfluencerCategory>(r, [
        ['뷰티', 30], ['푸드', 15], ['패션', 12], ['리빙', 10], ['육아', 10], ['헬스', 8], ['반려동물', 7], ['여행', 5], ['테크', 4],
      ])
      const platform = weighted<Platform>(r, [['instagram', 65], ['youtube', 15], ['tiktok', 12], ['blog', 8]])
      const [given, roman] = pick(r, GIVEN)
      const surname = pick(r, SURNAMES)
      let handle = pick(r, HANDLE_PATTERNS[category])(roman)
      while (used.has(handle)) handle = `${handle}${Math.floor(r() * 90 + 10)}`
      used.add(handle)
      // 팔로워: 1.5천 ~ 45만 로그 균등, 드물게 100만+
      const followers = r() < 0.03 ? Math.round(1_000_000 + r() * 800_000) : Math.round(Math.exp(Math.log(1500) + r() * (Math.log(450_000) - Math.log(1500))))
      const er = Math.max(0.6, Math.min(12, (9 - Math.log10(followers) * 1.35) + (r() - 0.5) * 2.4))
      const avgViews = platform === 'blog' ? null : Math.round(followers * (0.15 + r() * 1.4))
      const channelType = weighted<ChannelType>(r, [['brand_collab', 35], ['general_upload', 30], ['unclassified', 35]])
      const brands = channelType === 'brand_collab'
        ? [...new Set([pick(r, BRAND_POOL[category]), pick(r, BRAND_POOL[category])])]
        : []
      const tagPool = TAGS[category]
      const tags = [...new Set([pick(r, tagPool), pick(r, tagPool)])]
      const created = new Date(ctx.now().getTime() - Math.floor(r() * 120) * 86_400_000).toISOString()
      ctx.db.run(
        `INSERT INTO influencers
           (handle, display_name, platform, followers, avg_views, engagement_rate, category, region, channel_type,
            channel_type_updated_at, channel_type_updated_by, recent_brands, tags, email, note, profile_url, is_sample, created_at, updated_at)
         VALUES (:handle, :display_name, :platform, :followers, :avg_views, :er, :category, :region, :channel_type,
            :ct_at, :ct_by, :brands, :tags, :email, NULL, NULL, 1, :created, :created)`,
        {
          handle: `@${handle}`,
          display_name: `${surname}${given}`,
          platform,
          followers,
          avg_views: avgViews,
          er: Math.round(er * 10) / 10,
          category,
          region: pick(r, REGIONS),
          channel_type: channelType,
          ct_at: channelType === 'unclassified' ? null : created,
          ct_by: channelType === 'unclassified' ? null : '운영자',
          brands: JSON.stringify(brands),
          tags: JSON.stringify(tags),
          email: r() < 0.75 ? `${handle.replace(/[^a-z0-9]/gi, '')}@example.com` : null,
          created,
        },
      )
      inserted++
    }
  })
  return inserted
}

/** ctx 의 시계를 과거 시점으로 돌린 복사본 */
function at(ctx: AppContext, base: number, daysAgo: number, hour = 10): AppContext {
  const d = new Date(base - daysAgo * 86_400_000)
  d.setUTCHours(hour - 9, Math.floor((daysAgo * 37) % 60), 0, 0)
  const t = d.getTime()
  return { ...ctx, now: () => new Date(t) }
}

function influencerIdsByCategory(ctx: AppContext, category: string, limit: number): number[] {
  return ctx.db
    .all<{ id: number }>('SELECT id FROM influencers WHERE category = ? ORDER BY followers DESC LIMIT ?', [category, limit])
    .map((r) => r.id)
}

const STAGE_PLAN: ParticipationStage[] = ['applied', 'approved', 'contracted', 'shipped', 'content_review', 'upload_confirmed', 'settled']

/** 샘플 배송지(가상) — 받는 분은 그 인플루언서의 표시 이름, 연락처는 010-0000-xxxx 예약 번호를 씁니다. */
const SAMPLE_ADDRESS = { address1: '서울시 성동구 연무장길 1', address2: '3층' }
const SAMPLE_CARRIERS = ['cj', 'hanjin', 'lotte', 'logen', 'epost'] as const

/** 샘플 게시물 주소 — 인플루언서 채널(플랫폼)에 맞춘, 게시물 주소 검사(shared checkPostUrl)를 통과하는 모양 */
function samplePostUrl(ctx: AppContext, participationId: number): string {
  const inf = ctx.db.get<{ handle: string; platform: string }>(
    'SELECT i.handle, i.platform FROM participations p JOIN influencers i ON i.id = p.influencer_id WHERE p.id = ?',
    [participationId],
  )
  const id = (inf?.handle ?? 'sample').replace(/^@/, '').replace(/[^A-Za-z0-9._]/g, '') || 'sample'
  const code = `Smp${String(participationId).padStart(8, '0')}`
  switch (inf?.platform) {
    case 'youtube':
      return `https://www.youtube.com/shorts/${code}`
    case 'tiktok':
      return `https://www.tiktok.com/@${id}/video/73${String(participationId).padStart(17, '0')}`
    case 'blog':
      return `https://blog.naver.com/${id}/223${String(participationId).padStart(9, '0')}`
    default:
      return `https://www.instagram.com/p/${code}/`
  }
}

/** 배송지를 받은 참여의 선정 안내('배송지를 입력해 주세요') 초안 — 보내지 않은 채 남아 있으면 지웁니다. */
function dropSelectionDraft(ctx: AppContext, participationId: number): void {
  const p = ctx.db.get<{ campaign_id: number; influencer_id: number }>('SELECT campaign_id, influencer_id FROM participations WHERE id = ?', [participationId])
  if (!p) return
  ctx.db.run(
    `DELETE FROM email_drafts WHERE campaign_id = ? AND influencer_id = ? AND status = 'draft' AND template = 'custom' AND subject LIKE ?`,
    [p.campaign_id, p.influencer_id, '%선정되셨습니다%'],
  )
}

/**
 * 참여자를 목표 단계까지 하루에 한 단계씩 옮깁니다(마지막 단계가 endDaysAgo 일 전, 1 이상).
 * 단계마다 실제 서비스로 배송·게시물 기록을 같이 남겨 화면마다 상태가 맞게 합니다.
 *  - 선정: 배송지 입력 요청(배송 '주소 대기', 선정 안내 메일 초안)
 *  - 계약: 인플루언서가 배송지 입력 링크로 주소를 남김 → '발송 준비'.
 *    배송지를 이미 받은 참여에 '배송지를 입력해 주세요' 초안이 남아 있으면 메일 목록이 실제 흐름과 어긋나므로 그 초안은 지웁니다.
 *  - 게시물 주소는 인플루언서 채널에 맞춘 게시물 모양 주소(인스타그램 /p/…, 유튜브 /shorts/…, 틱톡 /video/…, 네이버 블로그 /아이디/글번호)를 씁니다.
 *  - 제품 발송: 송장 입력 → '발송됨' (inTransit 이면 '배송 중'까지)
 *  - 콘텐츠 검수: '배송 완료' → 게시물 주소 제출('제출됨', 주소 형식만 확인). 샘플에는 채널 연동이 없어 자동 확인 결과를 만들지 않습니다.
 *  - 게시 확인: 제출한 주소와 같은 게시물 URL 로 단계를 옮김 → 그 게시물이 '게시 확인'
 *  - 완료: 게시 확인을 거친 뒤
 */
async function advance(
  ctx: AppContext,
  base: number,
  participationId: number,
  target: ParticipationStage,
  endDaysAgo: number,
  opts: { inTransit?: boolean } = {},
): Promise<void> {
  const last = STAGE_PLAN.indexOf(target)
  const day = (i: number) => Math.max(1, endDaysAgo) + (last - i)
  const ship = () => ctx.db.get<{ id: number; access_token: string }>('SELECT id, access_token FROM shipments WHERE participation_id = ?', [participationId])
  const postUrl = samplePostUrl(ctx, participationId)
  for (let i = 1; i <= last; i++) {
    const stage = STAGE_PLAN[i]
    const d = day(i)
    if (stage === 'contracted') {
      const shipment = ship()
      const who = ctx.db.get<{ display_name: string }>('SELECT i.display_name FROM participations p JOIN influencers i ON i.id = p.influencer_id WHERE p.id = ?', [participationId])
      if (shipment && who) {
        saveAddress(at(ctx, base, d, 9), shipment.access_token, {
          recipient_name: who.display_name,
          phone: `010-0000-${String(2200 + (participationId % 100)).padStart(4, '0')}`,
          ...SAMPLE_ADDRESS,
        })
        dropSelectionDraft(ctx, participationId)
      }
    }
    if (stage === 'content_review') {
      const shipment = ship()
      if (shipment) {
        await adminStatus(at(ctx, base, d, 10), shipment.id, 'delivered')
        seedSubmittedPost(at(ctx, base, d, 20), shipment.access_token, postUrl)
      }
    }
    updateParticipation(at(ctx, base, d, stage === 'content_review' ? 21 : 15), participationId, {
      stage,
      ...(stage === 'upload_confirmed' ? { content_url: postUrl } : {}),
    }, '운영자')
    if (stage === 'shipped') {
      const shipment = ship()
      if (shipment) {
        const carrier = SAMPLE_CARRIERS[participationId % SAMPLE_CARRIERS.length]
        await adminShip(at(ctx, base, d, 16), shipment.id, carrier, `5300${String(participationId).padStart(8, '0')}`)
        if (opts.inTransit && target === 'shipped') await adminStatus(at(ctx, base, d, 22), shipment.id, 'in_transit')
      }
    }
  }
}

export async function seedScenario(ctx: AppContext): Promise<void> {
  const base = ctx.now().getTime()
  const today = seoulDateString(ctx.now())
  const submit = (daysAgo: number, input: Parameters<typeof submitRequest>[1]) =>
    submitRequest(at(ctx, base, daysAgo, 9), input, { isSample: true }).request.id

  const common = { privacy_agreed: true as const }
  const r1 = submit(14, { ...common, company_name: '루미에르랩', contact_name: '정하린', phone: '010-0000-1201', email: 'harin@lumiere.example.com', product_name: '시카 수분크림 50ml', product_url: 'https://example.com/lumiere/cica-cream', price: 32000, monthly_budget: 3_000_000, min_influencers: 12, category: '뷰티', desired_content_count: 12, message: '민감성 피부 타깃으로 릴스 위주 진행 희망합니다.' })
  const r2 = submit(6, { ...common, company_name: '하루담', contact_name: '문지성', phone: '010-0000-1202', email: 'jisung@harudam.example.com', product_name: '저당 그래놀라 바', product_url: 'https://example.com/harudam/granola-bar', price: 18900, monthly_budget: 1_500_000, min_influencers: 10, category: '푸드', desired_content_count: 10 })
  const r3 = submit(22, { ...common, company_name: '포근홈', contact_name: '배수정', phone: '010-0000-1203', email: 'sujung@pogeunhome.example.com', product_name: '호텔식 극세사 이불', product_url: 'https://example.com/pogeun/hotel-blanket', price: 89000, monthly_budget: 5_000_000, min_influencers: 8, category: '리빙', desired_content_count: 8 })
  const r4 = submit(4, { ...common, company_name: '마린베리', contact_name: '고은비', phone: '010-0000-1204', email: 'eunbi@marineberry.example.com', product_name: '제주 블루베리 잼', product_url: 'https://example.com/marineberry/jam', price: 12000, monthly_budget: 600_000, min_influencers: 30, category: '푸드' })
  const r5 = submit(2, { ...common, company_name: '펫앤조이', contact_name: '남궁민', phone: '010-0000-1205', email: 'min@petnjoy.example.com', product_name: '저자극 강아지 샴푸', product_url: 'https://example.com/petnjoy/shampoo', price: 21000, monthly_budget: 2_000_000, min_influencers: 12, category: '반려동물', message: '소형견 보호자 대상, 목욕 루틴 콘텐츠 원합니다.' })
  const r6 = submit(1, { ...common, company_name: '데일리그린', contact_name: '유태오', phone: '010-0000-1206', email: 'teo@dailygreen.example.com', product_name: '식물성 단백질 쉐이크', product_url: 'https://example.com/dailygreen/protein', price: 39000, monthly_budget: 4_000_000, min_influencers: 20, category: '헬스', desired_content_count: 20 })
  submit(0, { ...common, company_name: '온새미로', contact_name: '하지안', phone: '010-0000-1207', email: 'jian@onsaemiro.example.com', product_name: '린넨 와이드 팬츠', product_url: 'https://example.com/onsaemiro/linen-pants', price: 49000, monthly_budget: 2_500_000, min_influencers: 10, category: '패션' })
  const r8 = submit(9, { ...common, company_name: '브라이트키즈', contact_name: '심나래', phone: '010-0000-1208', email: 'narae@brightkids.invalid', product_name: '유아 실리콘 식판', product_url: 'https://example.com/brightkids/plate', price: 25000, monthly_budget: 1_000_000, min_influencers: 8, category: '육아' })
  submit(0, { ...common, company_name: '모아키친', contact_name: '오세훈', phone: '010-0000-1209', product_name: '무쇠 미니 그릴팬', product_url: 'https://example.com/moakitchen/grill', price: 45000, monthly_budget: 1_800_000, min_influencers: 6, category: '리빙', message: '이메일 없이 전화로만 연락 부탁드립니다.' })
  void r5
  void r6

  // 포근홈 — 오래전에 승인되어 진행 중, 자동화 모두 성공, 참여자 대부분 진행
  const c3 = (await approveRequest(at(ctx, base, 21, 11), r3, { note: '리빙 카테고리 우수 채널 위주로 선정' })).campaign_id
  updateCampaign(at(ctx, base, 21, 12), c3, { recruit_deadline: addDays(today, 7), guide_content: '거실·침실 연출 컷 2장 이상, 촉감이 드러나는 클로즈업, 세탁 후기 포함. 해시태그 #포근홈 #호텔이불', status: 'in_progress', start_date: addDays(today, -20), end_date: addDays(today, 10) })
  for (const job of listJobs(ctx, { campaign_id: c3, status: 'failed' })) await retryJob(at(ctx, base, 21, 13), job.id, '운영자')
  const p3 = addParticipants(at(ctx, base, 19, 10), c3, influencerIdsByCategory(ctx, '리빙', 8), '운영자').participants
  // 단계와 그 단계가 끝난 날(며칠 전). 콘텐츠 검수는 배송 완료가 최근이라 게시 기한(배송 완료 + 7일)이 아직 남아 있습니다.
  const plan3: Array<[ParticipationStage, number]> = [['settled', 9], ['settled', 8], ['upload_confirmed', 4], ['upload_confirmed', 3], ['content_review', 2], ['shipped', 2], ['contracted', 3], ['approved', 5]]
  for (let i = 0; i < p3.length; i++) {
    const [stage, end] = plan3[i] ?? ['applied', 1]
    await advance(ctx, base, p3[i].id, stage, end)
  }

  // 루미에르랩 — 승인 후 가이드 작성·재실행 성공, 참여자 단계 고루 분포
  const c1 = (await approveRequest(at(ctx, base, 13, 10), r1, {})).campaign_id
  updateCampaign(at(ctx, base, 12, 9), c1, { recruit_deadline: addDays(today, 5), guide_content: '세안 후 첫 단계 사용 장면, 흡수감·끈적임 없는 마무리를 15초 릴스로. 민감 피부 테스트 완료 문구 필수. #루미에르랩 #시카크림' })
  for (const job of listJobs(ctx, { campaign_id: c1, status: 'failed' })) await retryJob(at(ctx, base, 12, 10), job.id, '운영자')
  const p1 = addParticipants(at(ctx, base, 11, 14), c1, influencerIdsByCategory(ctx, '뷰티', 12), '운영자').participants
  const plan1: Array<[ParticipationStage, number]> = [
    ['upload_confirmed', 2], ['content_review', 1], ['content_review', 3], ['shipped', 1], ['shipped', 2],
    ['contracted', 2], ['contracted', 4], ['approved', 3], ['approved', 6], ['applied', 1], ['applied', 1], ['applied', 1],
  ]
  for (let i = 0; i < p1.length; i++) {
    const [stage, end] = plan1[i] ?? ['applied', 1]
    // 제품 발송 두 번째 참여자는 '배송 중'까지 — 배송 상태가 한 가지로만 보이지 않게
    await advance(ctx, base, p1[i].id, stage, end, { inTransit: i === 4 })
  }

  // 하루담 — 최근 승인, 가이드·마감일 미입력으로 자동화 일부 실패(053-F04 확인용)
  const c2 = (await approveRequest(at(ctx, base, 5, 15), r2, {})).campaign_id
  const p2 = addParticipants(at(ctx, base, 4, 11), c2, influencerIdsByCategory(ctx, '푸드', 4), '운영자').participants
  await advance(ctx, base, p2[0].id, 'approved', 3)

  // 거절 2건 (사유 포함)
  rejectRequest(at(ctx, base, 3, 17), r4, { reason: '월 예산에 비해 최소 인플루언서 수가 많아 진행하기 어려워요. 인원을 10명 안팎으로 조정해 주시면 다시 검토할게요.' })
  rejectRequest(at(ctx, base, 8, 10), r8, { reason: '지금 운영 중인 육아 카테고리 일정이 다 차서 이번 달에는 진행하기 어려워요.' })

  // 메일: 포근홈 승인 안내는 승인 후 데모 발송 완료, 브라이트키즈 거절 안내는 발송 실패(.invalid), 나머지는 검토 대기
  const drafts = listDrafts(ctx)
  const pogeun = drafts.find((d) => d.request_id === r3)
  if (pogeun) {
    approveDraft(at(ctx, base, 21, 14), pogeun.id, '운영자')
    await sendDraft(at(ctx, base, 21, 14), pogeun.id, '운영자')
  }
  const bright = drafts.find((d) => d.request_id === r8)
  if (bright) {
    approveDraft(at(ctx, base, 8, 11), bright.id, '운영자')
    await sendDraft(at(ctx, base, 8, 11), bright.id, '운영자')
  }
  const lumiere = drafts.find((d) => d.request_id === r1)
  if (lumiere) approveDraft(at(ctx, base, 12, 9), lumiere.id, '운영자')
}

function hasBusinessData(ctx: Pick<AppContext, 'db'>): boolean {
  return ctx.db.get<{ n: number }>('SELECT (SELECT COUNT(*) FROM influencers) + (SELECT COUNT(*) FROM campaign_requests) AS n')!.n > 0
}

function hasSampleData(ctx: Pick<AppContext, 'db'>): boolean {
  return !!ctx.db.get('SELECT 1 AS x FROM influencers WHERE is_sample = 1 UNION ALL SELECT 1 FROM advertisers WHERE is_sample = 1 LIMIT 1')
}

/**
 * 시드가 함수 시간 제한으로 중간에 끊기면 샘플 인플루언서만 남고 seed_state 는 비어 있습니다.
 * 실제 데이터(샘플이 아닌 행, 캠페인, 역할 계정)가 없을 때만 그 조각 샘플을 지우고 다시 넣습니다.
 */
function onlySampleRows(ctx: Pick<AppContext, 'db'>): boolean {
  const db = ctx.db
  if (!hasSampleData(ctx)) return false
  if (db.get('SELECT 1 AS x FROM influencers WHERE is_sample = 0')) return false
  if (db.get('SELECT 1 AS x FROM advertisers WHERE is_sample = 0')) return false
  return true
}

/** 캠페인까지 만들어졌지만 데모 계정이 없는, 중간에 끊긴 샘플 */
function resumableSampleSeed(ctx: Pick<AppContext, 'db'>): boolean {
  if (!onlySampleRows(ctx)) return false
  if (!ctx.db.get('SELECT 1 AS x FROM campaigns')) return false
  const accounts =
    Number(ctx.db.get<{ n: number }>('SELECT (SELECT COUNT(*) FROM influencer_accounts) + (SELECT COUNT(*) FROM advertiser_accounts) + (SELECT COUNT(*) FROM admin_accounts) AS n')?.n ?? 0)
  return accounts === 0
}

function interruptedSampleSeed(ctx: Pick<AppContext, 'db'>): boolean {
  const db = ctx.db
  if (!hasSampleData(ctx)) return false
  if (db.get('SELECT 1 AS x FROM influencers WHERE is_sample = 0')) return false
  if (db.get('SELECT 1 AS x FROM advertisers WHERE is_sample = 0')) return false
  if (db.get('SELECT 1 AS x FROM campaigns')) return false
  if (db.get('SELECT 1 AS x FROM influencer_accounts')) return false
  if (db.get('SELECT 1 AS x FROM advertiser_accounts')) return false
  if (db.get('SELECT 1 AS x FROM admin_accounts')) return false
  return true
}

function discardInterruptedSample(ctx: AppContext): void {
  ctx.db.transaction(() => {
    ctx.db.run('DELETE FROM activity_log')
    ctx.db.run('DELETE FROM email_drafts')
    ctx.db.run('DELETE FROM campaign_requests')
    ctx.db.run('DELETE FROM advertisers WHERE is_sample = 1')
    ctx.db.run('DELETE FROM influencers WHERE is_sample = 1')
  })
}

export interface StartupSeedResult {
  seeded: boolean
  /** 이번 시작 뒤의 seed_state */
  state: SeedState
  /** 넣지 않은 이유(로그용) */
  reason: 'seeded' | 'state_recorded' | 'has_data' | 'disabled_by_config'
}

/** 서버 시작 때 샘플 데이터 정책을 적용합니다. (위 주석 참고) */
export async function seedOnStartup(ctx: AppContext): Promise<StartupSeedResult> {
  const recorded = readSeedState(ctx.db)
  if (recorded && !ctx.db.freshSchema) return { seeded: false, state: recorded, reason: 'state_recorded' }
  // 긴 시나리오가 서버리스 시간 제한에 끊기면 캠페인만 남고 데모 계정은 없습니다.
  // 그 경우에는 처음부터 다시 넣지 않고, 계정과 남은 샘플만 이어서 넣습니다.
  if (!recorded && ctx.config.seedSampleData && resumableSampleSeed(ctx)) {
    ;(await import('./services/accounts.js')).seedRoleAccounts(ctx)
    ;(await import('./services/performance.js')).seedPerformanceSample(ctx)
    ;(await import('./services/fulfillment.js')).seedFulfillmentSamples(ctx)
    writeSeedState(ctx.db, 'seeded', ctx.now())
    return { seeded: true, state: 'seeded', reason: 'seeded' }
  }
  if (!recorded && ctx.config.seedSampleData && interruptedSampleSeed(ctx)) discardInterruptedSample(ctx)
  if (hasBusinessData(ctx)) {
    const state: SeedState = hasSampleData(ctx) ? 'seeded' : 'disabled'
    writeSeedState(ctx.db, state, ctx.now())
    return { seeded: false, state, reason: 'has_data' }
  }
  if (!ctx.config.seedSampleData) {
    writeSeedState(ctx.db, 'disabled', ctx.now())
    return { seeded: false, state: 'disabled', reason: 'disabled_by_config' }
  }
  await seedAll(ctx)
  writeSeedState(ctx.db, 'seeded', ctx.now())
  return { seeded: true, state: 'seeded', reason: 'seeded' }
}

/**
 * 예전 방식(빈 DB 면 넣기) — seed_state 를 보지 않습니다. 새 코드는 seedOnStartup 을 쓰세요.
 * @deprecated
 */
export async function seedIfEmpty(ctx: AppContext): Promise<boolean> {
  if (hasBusinessData(ctx)) return false
  await seedAll(ctx)
  writeSeedState(ctx.db, 'seeded', ctx.now())
  return true
}

/** 샘플 전체 — 기능별 샘플(성과 CSV 등)은 각 모듈의 seed 함수를 여기에 이어 붙입니다. */
export async function seedAll(input: AppContext): Promise<void> {
  // 샘플 시나리오의 메일 발송은 SMTP 설정과 상관없이 항상 데모 발송함(data/outbox)으로만 보냅니다.
  const ctx: AppContext = input.mailer.mode === 'demo' ? input : { ...input, mailer: createDemoMailer(input.config.outboxDir, input.now) }
  seedInfluencers(ctx)
  await seedScenario(ctx)
  // 053-F06 샘플 성과 CSV (포근홈 캠페인 연결, 파일 이름 '샘플_…')
  ;(await import('./services/performance.js')).seedPerformanceSample(ctx)
  ;(await import('./services/fulfillment.js')).seedFulfillmentSamples(ctx)
  ;(await import('./services/accounts.js')).seedRoleAccounts(ctx)
}
