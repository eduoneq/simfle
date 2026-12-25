/**
 * API 입력 검증 스키마(zod). 서버가 최종 검증하고, 클라이언트 폼도 같은 스키마로 미리 확인합니다.
 * 오류 메시지는 화면에 그대로 보여 줄 한국어 문장으로 씁니다.
 * (메시지를 따로 적지 않은 검사도 영어가 나오지 않도록 zod 기본 메시지를 한국어로 바꿔 둡니다)
 */
import { z } from 'zod'
import { ko } from 'zod/locales'
import {
  CAMPAIGN_STATUSES,
  CHANNEL_TYPES,
  EMAIL_TEMPLATES,
  FOLLOWER_TIERS,
  INFLUENCER_CATEGORIES,
  ALL_PARTICIPATION_STAGES,
  PLATFORMS,
} from './domain.js'
import { josa } from './text.js'

// 메시지를 적지 않은 검사의 기본 문장을 한국어로 (서버·화면 공통, 이 파일을 불러오면 적용)
// 브라우저에서는 zod 의 JIT(new Function)를 끕니다 — 화면의 CSP(script-src 'self')가 eval 을 막아,
// 켜 두면 zod 가 시험 삼아 부르는 new Function 이 CSP 위반으로 보고됩니다(동작은 같고 조금 느린 경로를 씀).
// 이 설정은 스키마를 만들기 전에 적용되어야 하므로 이 파일 맨 앞에 둡니다.
z.config({ ...ko(), jitless: typeof window !== 'undefined' })

/* ── 공통 헬퍼 ──────────────────────────────────────────── */

/** 쉼표·공백·원·₩ 를 뺀 뒤 부호가 붙을 수 있는 십진수만 숫자로 봅니다(0x10·1e3·0b101 같은 표기는 숫자로 읽지 않음). */
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/

/** "1,000,000원", " 25 " 같은 입력을 숫자로 바꿉니다. 빈 값은 undefined. 숫자로 읽을 수 없으면 원래 값을 그대로 둡니다(→ 숫자 형식 오류). */
export function toNumberish(v: unknown): unknown {
  if (typeof v === 'number') return v
  if (typeof v === 'string') {
    const s = v.replace(/[,\s원₩]/g, '')
    if (s === '') return undefined
    if (!DECIMAL.test(s)) return v
    const n = Number(s)
    return Number.isFinite(n) ? n : v
  }
  return v
}

export function intField(label: string, min: number, max: number) {
  return z.preprocess(
    toNumberish,
    z
      .number({ error: (iss) => (iss.input === undefined ? `${josa(label, '을/를')} 입력해 주세요.` : `${josa(label, '은/는')} 숫자로 입력해 주세요.`) })
      .int(`${josa(label, '은/는')} 정수로 입력해 주세요.`)
      .min(min, `${josa(label, '은/는')} ${min.toLocaleString('ko-KR')} 이상이어야 해요.`)
      .max(max, `${josa(label, '은/는')} ${max.toLocaleString('ko-KR')} 이하여야 해요.`),
  )
}

export function optionalIntField(label: string, min: number, max: number) {
  return z.preprocess(
    (v) => (v === null || v === '' ? undefined : toNumberish(v)),
    z
      .number({ error: `${josa(label, '은/는')} 숫자로 입력해 주세요.` })
      .int(`${josa(label, '은/는')} 정수로 입력해 주세요.`)
      .min(min, `${josa(label, '은/는')} ${min.toLocaleString('ko-KR')} 이상이어야 해요.`)
      .max(max, `${josa(label, '은/는')} ${max.toLocaleString('ko-KR')} 이하여야 해요.`)
      .optional(),
  )
}

export interface TextFieldOptions {
  /** 비어 있을 때의 문장 (기본: '<라벨>을/를 입력해 주세요.') */
  emptyMessage?: string
}

/**
 * 필수 텍스트. 앞뒤 공백은 지웁니다.
 * 비어 있으면 '<라벨>을/를 입력해 주세요.', 최소 글자 수(2 이상)보다 짧으면 '<라벨>은/는 N자 이상 입력해 주세요.'
 */
export function textField(label: string, min: number, max: number, opts: TextFieldOptions = {}) {
  const required = `${josa(label, '을/를')} 입력해 주세요.`
  const empty = opts.emptyMessage ?? required
  const tooShort = min <= 1 ? required : `${josa(label, '은/는')} ${min}자 이상 입력해 주세요.`
  return z
    .string({ error: required })
    .trim()
    .min(Math.max(min, 1), { error: (iss) => (iss.input === '' ? empty : tooShort) })
    .max(max, `${josa(label, '은/는')} ${max}자 이하로 입력해 주세요.`)
}

/** 빈 문자열은 undefined로 바꾸는 선택 텍스트 */
export function optionalText(label: string, max: number) {
  return z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v === null ? undefined : v),
    z
      .string({ error: `${josa(label, '은/는')} 글자로 입력해 주세요.` })
      .trim()
      .max(max, `${josa(label, '은/는')} ${max}자 이하로 입력해 주세요.`)
      .optional(),
  )
}

/* ── 한 줄 입력(이름·제목) ──────────────────────────────── */

/** 한 줄 입력에 넣을 수 없는 글자 — 줄바꿈·제어 문자(탭은 허용), 줄·문단 구분자 */
export const SINGLE_LINE_UNSAFE = /[\u0000-\u0008\u000a-\u001f\u007f\u2028\u2029]/

/** =?charset?B|Q?…?= — 메일 헤더 인코딩(RFC 2047) 모양. 받는 사람의 메일 프로그램이 풀어서 다른 글자로 보여 줄 수 있습니다. */
export const ENCODED_WORD = /=\?[^?\s]+\?[bBqQ]\?[^?\s]*\?=/

export function singleLineMessage(label: string): string {
  return `${label}에는 줄바꿈이나 제어 문자를 넣을 수 없어요.`
}

export function encodedWordMessage(label: string): string {
  return `${label}에는 =?…?= 형태(메일 헤더 인코딩)의 글자를 넣을 수 없어요. 받는 사람에게는 다른 글자로 보일 수 있어요.`
}

/** 문자열 스키마에 "한 줄" 검사를 붙입니다. mailHeader 면 =?…?= 인코딩 모양도 막습니다(메일 이름·제목). */
function singleLine<T extends z.ZodType<string>>(schema: T, label: string, opts: { mailHeader?: boolean } = {}) {
  const checked = schema.refine((v) => !SINGLE_LINE_UNSAFE.test(v), { error: singleLineMessage(label) })
  return opts.mailHeader ? checked.refine((v) => !ENCODED_WORD.test(v), { error: encodedWordMessage(label) }) : checked
}

/** 필수 한 줄 텍스트 */
export function singleLineText(label: string, min: number, max: number, opts: { mailHeader?: boolean } = {}) {
  return singleLine(textField(label, min, max), label, opts)
}

/** 선택 한 줄 텍스트 (빈 값 → undefined) */
export function optionalSingleLine(label: string, max: number, opts: { mailHeader?: boolean } = {}) {
  return z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v === null ? undefined : v),
    singleLine(
      z
        .string({ error: `${josa(label, '은/는')} 글자로 입력해 주세요.` })
        .trim()
        .max(max, `${josa(label, '은/는')} ${max}자 이하로 입력해 주세요.`),
      label,
      opts,
    ).optional(),
  )
}

/* ── 주소·날짜·번호 ─────────────────────────────────────── */

const httpUrl = (label: string) =>
  z
    .string({ error: `${josa(label, '을/를')} 입력해 주세요.` })
    .trim()
    .min(1, `${josa(label, '을/를')} 입력해 주세요.`)
    .max(2000, `${josa(label, '이/가')} 너무 길어요.`)
    .refine((v) => {
      try {
        const u = new URL(v)
        return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.')
      } catch {
        return false
      }
    }, `${josa(label, '은/는')} http:// 또는 https://로 시작하는 주소로 입력해 주세요.`)

/** 메일 초안·인플루언서 이메일 — 받는 사람은 1명뿐이라는 안내(대량 발송 없음) */
export const SINGLE_ADDRESS_MESSAGE = '주소는 1개만 입력할 수 있어요. 대량 발송은 지원하지 않아요.'

interface EmailOptions {
  /** 주소를 여러 개 넣었을 때 (기본: SINGLE_ADDRESS_MESSAGE) */
  multipleMessage?: string
}

/** 이메일 주소 1개. 형식 오류는 '<라벨> 형식을 확인해 주세요.' (라벨이 '이메일'이면 '이메일 주소 형식을 …') */
const emailAddress = (label: string, opts: EmailOptions = {}) =>
  z
    .string({ error: `${josa(label, '을/를')} 입력해 주세요.` })
    .trim()
    .min(1, `${josa(label, '을/를')} 입력해 주세요.`)
    .refine((v) => !/[,;\s]/.test(v), opts.multipleMessage ?? SINGLE_ADDRESS_MESSAGE)
    .pipe(z.email(`${label === '이메일' ? '이메일 주소' : label} 형식을 확인해 주세요.`))

const optionalEmail = (label: string, opts: EmailOptions = {}) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v ?? undefined), emailAddress(label, opts).optional())

const dateOnly = (label: string) =>
  z
    .string({ error: `${josa(label, '은/는')} YYYY-MM-DD 형식으로 입력해 주세요.` })
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${josa(label, '은/는')} YYYY-MM-DD 형식으로 입력해 주세요.`)
    // Date.parse 는 2026-02-30 을 3월 2일로 넘겨 버리므로, 다시 문자열로 바꿔 같은지 확인합니다(실제 달력 날짜만 허용).
    .refine((v) => {
      const d = new Date(`${v}T00:00:00Z`)
      return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
    }, `${josa(label, '이/가')} 올바른 날짜가 아니에요.`)

const nullableDate = (label: string) =>
  z.preprocess((v) => (v === '' ? null : v), dateOnly(label).nullable().optional())

const phoneKr = z
  .string({ error: '연락처를 입력해 주세요.' })
  .trim()
  .min(1, '연락처를 입력해 주세요.')
  .transform((v) => v.replace(/\s/g, ''))
  .refine((v) => /^(0\d{1,2})-?(\d{3,4})-?(\d{4})$/.test(v), '연락처는 010-1234-5678 형식으로 입력해 주세요.')

/** 목록에서 고른 항목들의 번호 */
const idList = (label: string, max: number) =>
  z
    .array(
      z
        .number({ error: `${josa(label, '을/를')} 다시 선택해 주세요. (번호는 숫자여야 해요)` })
        .int(`${josa(label, '을/를')} 다시 선택해 주세요. (번호는 정수여야 해요)`)
        .positive(`${josa(label, '을/를')} 다시 선택해 주세요. (번호가 올바르지 않아요)`),
      { error: `${josa(label, '을/를')} 선택해 주세요.` },
    )
    .min(1, `${josa(label, '을/를')} 1개 이상 선택해 주세요.`)
    .max(max, `한 번에 ${max}개까지만 처리할 수 있어요.`)

/** 본문의 연결 번호(선택) */
const optionalRefId = (label: string) =>
  z
    .number({ error: `${josa(label, '을/를')} 다시 선택해 주세요. (번호는 숫자여야 해요)` })
    .int(`${josa(label, '을/를')} 다시 선택해 주세요. (번호는 정수여야 해요)`)
    .positive(`${josa(label, '을/를')} 다시 선택해 주세요. (번호가 올바르지 않아요)`)
    .optional()

/** 쿼리 문자열의 번호(페이지 등) */
const queryInt = (label: string, min: number, max: number, fallback: number) =>
  z.preprocess(
    (v) => (v === '' || v === null ? undefined : v),
    z.coerce
      .number({ error: `${josa(label, '은/는')} 숫자로 입력해 주세요.` })
      .int(`${josa(label, '은/는')} 정수로 입력해 주세요.`)
      .min(min, `${josa(label, '은/는')} ${min.toLocaleString('ko-KR')} 이상이어야 해요.`)
      .max(max, `${josa(label, '은/는')} ${max.toLocaleString('ko-KR')} 이하여야 해요.`)
      .default(fallback),
  )

/* ── 053-F01 광고주 요청 ───────────────────────────────── */

export const requestCreateSchema = z.object({
  company_name: singleLineText('회사·브랜드명', 1, 100),
  contact_name: singleLineText('담당자 이름', 1, 50),
  phone: phoneKr,
  // 광고주에게 보이는 폼이므로 "대량 발송" 같은 내부 안내 대신 짧게 안내합니다.
  email: optionalEmail('이메일', { multipleMessage: '이메일은 1개만 입력해 주세요.' }),
  product_name: singleLineText('제품명', 1, 100),
  product_url: httpUrl('제품 페이지 주소'),
  price: intField('가격', 0, 100_000_000),
  monthly_budget: intField('월 예산', 10_000, 10_000_000_000),
  min_influencers: intField('최소 인플루언서 수', 1, 1000),
  category: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.enum(INFLUENCER_CATEGORIES, { error: '카테고리를 목록에서 선택해 주세요.' }).optional()),
  desired_content_count: optionalIntField('희망 콘텐츠 수', 0, 1000),
  message: optionalText('요청 내용', 2000),
  privacy_agreed: z.literal(true, { error: '개인정보 수집·이용에 동의해야 요청을 보낼 수 있어요.' }),
})
export type RequestCreateInput = z.input<typeof requestCreateSchema>
export type RequestCreate = z.output<typeof requestCreateSchema>

export const requestApproveSchema = z.object({
  note: optionalText('검토 메모', 500),
})
export const requestRejectSchema = z.object({
  // 화면(반려 대화상자)이 빈 사유에도 "2자 이상" 안내를 보여 주므로 그 문장을 그대로 둡니다.
  reason: textField('반려 사유', 2, 500, { emptyMessage: '반려 사유는 2자 이상 입력해 주세요.' }),
})

export const requestListQuerySchema = z.object({
  status: z.preprocess(
    (v) => (v === '' || v === null ? undefined : v),
    z
      .enum(['reviewing', 'approved', 'rejected', 'all'], { error: '요청 상태 값이 올바르지 않아요. (reviewing, approved, rejected, all 중 하나)' })
      .default('reviewing'),
  ),
  q: optionalText('검색어', 100),
  page: queryInt('페이지 번호', 1, 100_000, 1),
  page_size: queryInt('한 페이지 건수', 1, 100, 20),
})

/* ── 053-F02/F03 인플루언서 ─────────────────────────────── */

const emptyToUndef = (v: unknown) => (v === '' || v === null ? undefined : v)

export const INFLUENCER_SORTS = ['followers_desc', 'followers_asc', 'er_desc', 'views_desc', 'recent', 'name'] as const
export const INFLUENCER_SORT_LABEL: Record<(typeof INFLUENCER_SORTS)[number], string> = {
  followers_desc: '팔로워 많은 순',
  followers_asc: '팔로워 적은 순',
  er_desc: '참여율 높은 순',
  views_desc: '평균 조회수 순',
  recent: '최근 등록 순',
  name: '이름 순',
}

export const influencerQuerySchema = z.object({
  q: optionalText('검색어', 100),
  platform: z.preprocess(emptyToUndef, z.enum(PLATFORMS, { error: '플랫폼 값이 올바르지 않아요.' }).optional()),
  category: z.preprocess(emptyToUndef, z.enum(INFLUENCER_CATEGORIES, { error: '카테고리를 목록에서 선택해 주세요.' }).optional()),
  channel_type: z.preprocess(emptyToUndef, z.enum(CHANNEL_TYPES, { error: '채널 분류 값이 올바르지 않아요.' }).optional()),
  tier: z.preprocess(
    emptyToUndef,
    z.enum(FOLLOWER_TIERS.map((t) => t.key) as [string, ...string[]], { error: '팔로워 규모 값이 올바르지 않아요.' }).optional(),
  ),
  min_followers: z.preprocess(
    emptyToUndef,
    z.coerce.number({ error: '최소 팔로워 수는 숫자로 입력해 주세요.' }).int('최소 팔로워 수는 정수로 입력해 주세요.').min(0, '최소 팔로워 수는 0 이상이어야 해요.').optional(),
  ),
  max_followers: z.preprocess(
    emptyToUndef,
    z.coerce.number({ error: '최대 팔로워 수는 숫자로 입력해 주세요.' }).int('최대 팔로워 수는 정수로 입력해 주세요.').min(0, '최대 팔로워 수는 0 이상이어야 해요.').optional(),
  ),
  min_er: z.preprocess(
    emptyToUndef,
    z.coerce.number({ error: '최소 참여율은 숫자로 입력해 주세요.' }).min(0, '최소 참여율은 0% 이상이어야 해요.').max(100, '최소 참여율은 100% 이하여야 해요.').optional(),
  ),
  region: optionalText('지역', 20),
  sort: z.preprocess(emptyToUndef, z.enum(INFLUENCER_SORTS, { error: '정렬 기준이 올바르지 않아요. 목록에서 골라 주세요.' }).default('followers_desc')),
  page: queryInt('페이지 번호', 1, 100_000, 1),
  page_size: queryInt('한 페이지 인원 수', 1, 100, 24),
})
export type InfluencerQuery = z.output<typeof influencerQuerySchema>

export const channelTypeBulkSchema = z.object({
  ids: idList('인플루언서', 500),
  channel_type: z.enum(CHANNEL_TYPES, { error: '채널 분류 값을 선택해 주세요.' }),
})

export const influencerPatchSchema = z.object({
  channel_type: z.enum(CHANNEL_TYPES, { error: '채널 분류 값을 선택해 주세요.' }).optional(),
  note: z.preprocess(
    (v) => (v === null ? '' : v),
    z.string({ error: '메모는 글자로 입력해 주세요.' }).trim().max(1000, '메모는 1000자 이하로 입력해 주세요.').optional(),
  ),
  tags: z
    .array(
      z.string({ error: '태그는 글자로 입력해 주세요.' }).trim().min(1, '빈 태그는 붙일 수 없어요.').max(20, '태그는 20자 이하로 입력해 주세요.'),
      { error: '태그 목록 형식이 올바르지 않아요.' },
    )
    .max(20, '태그는 20개까지 붙일 수 있어요.')
    .optional(),
  email: z.preprocess((v) => (v === '' ? null : v), emailAddress('이메일').nullable().optional()),
})

/* ── 캠페인·참여 현황 ──────────────────────────────────── */

export const campaignPatchSchema = z.object({
  name: textField('캠페인 이름', 2, 100).optional(),
  status: z.enum(CAMPAIGN_STATUSES, { error: '캠페인 상태 값이 올바르지 않아요.' }).optional(),
  recruit_deadline: nullableDate('모집 마감일'),
  start_date: nullableDate('시작일'),
  end_date: nullableDate('종료일'),
  guide_content: z.preprocess(
    (v) => (v === '' ? null : v),
    z.string({ error: '가이드 본문은 글자로 입력해 주세요.' }).trim().max(5000, '가이드 본문은 5000자 이하로 입력해 주세요.').nullable().optional(),
  ),
})

export const participantsAddSchema = z.object({
  influencer_ids: idList('인플루언서', 200),
})

export const participationPatchSchema = z.object({
  stage: z.enum(ALL_PARTICIPATION_STAGES, { error: '참여 단계 값이 올바르지 않아요.' }).optional(),
  content_url: z.preprocess((v) => (v === '' ? null : v), httpUrl('게시물 주소').nullable().optional()),
  note: z.preprocess(
    (v) => (v === null ? '' : v),
    z.string({ error: '메모는 글자로 입력해 주세요.' }).trim().max(500, '메모는 500자 이하로 입력해 주세요.').optional(),
  ),
})

/* ── 053-F05 이메일 초안 ──────────────────────────────── */

export const emailDraftCreateSchema = z.object({
  template: z.enum(EMAIL_TEMPLATES, { error: '메일 템플릿을 목록에서 선택해 주세요.' }).default('custom'),
  campaign_id: optionalRefId('캠페인'),
  request_id: optionalRefId('요청'),
  influencer_id: optionalRefId('인플루언서'),
  to_email: emailAddress('수신 주소'),
  to_name: optionalSingleLine('수신자 이름', 50, { mailHeader: true }),
  from_email: optionalEmail('발신 주소'),
  from_name: optionalSingleLine('발신자 이름', 50, { mailHeader: true }),
  reply_to: optionalEmail('회신 주소'),
  subject: singleLineText('제목', 1, 200, { mailHeader: true }),
  body: textField('본문', 1, 20_000),
})

/** 수정할 때의 이름 칸 — null·빈 값은 '지우기'(빈 문자열) */
const draftNameField = (label: string) =>
  z.preprocess(
    (v) => (v === null ? '' : v),
    singleLine(
      z
        .string({ error: `${josa(label, '은/는')} 글자로 입력해 주세요.` })
        .trim()
        .max(50, `${josa(label, '은/는')} 50자 이하로 입력해 주세요.`),
      label,
      { mailHeader: true },
    ).optional(),
  )

export const emailDraftUpdateSchema = z.object({
  to_email: emailAddress('수신 주소').optional(),
  to_name: draftNameField('수신자 이름'),
  from_email: emailAddress('발신 주소').optional(),
  from_name: draftNameField('발신자 이름'),
  reply_to: z.preprocess((v) => (v === '' ? null : v), emailAddress('회신 주소').nullable().optional()),
  subject: singleLineText('제목', 1, 200, { mailHeader: true }).optional(),
  body: textField('본문', 1, 20_000).optional(),
})

/* ── 인증 ──────────────────────────────────────────────── */

export const loginSchema = z.object({
  password: z.string({ error: '비밀번호를 입력해 주세요.' }).min(1, '비밀번호를 입력해 주세요.').max(200, '비밀번호가 너무 길어요.'),
})
