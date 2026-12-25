/**
 * 사이트 설정 API — 운영자 화면에서 메일 발송(SMTP)과 개인정보처리방침 값을 바꿉니다.
 *   GET    /api/admin/settings/mail          입력 칸 값(SMTP 비밀번호는 담지 않음)
 *   PUT    /api/admin/settings/mail          저장(계정·비밀번호는 넣었을 때만 바꿈)
 *   DELETE /api/admin/settings/mail          화면 값을 지우고 서버 환경 변수 값으로 되돌림
 *   POST   /api/admin/settings/mail/test     저장된 SMTP 로 테스트 메일 1통(10분에 5번까지)
 *   GET    /api/admin/settings/privacy       개인정보처리방침 값
 *   PUT    /api/admin/settings/privacy       저장
 *   GET    /api/public/privacy               공개 화면(/privacy)용 값
 */
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppContext } from '../context.js'
import { readJsonBody, validate } from '../http.js'
import { rateLimit } from '../auth.js'
import { clearMailSettings, mailSettingsView, privacySettingsView, publicPrivacy, saveMailSettings, savePrivacySettings, sendMailTest } from '../services/site-settings.js'

const text = (label: string, max: number) =>
  z
    .string({ error: `${label}은(는) 글자로 넣어 주세요.` })
    .max(max, `${label}은(는) ${max}자까지 넣을 수 있어요.`)
    .nullable()
    .optional()

// 형식만 여기서 보고, 빈 칸·주소 모양·서버·계정처럼 칸끼리 얽힌 검사는 저장 함수(saveMailSettings)가 한 번에 모아 알려 줍니다.
const mailSchema = z.object({
  mode: z.enum(['demo', 'smtp'], { error: '발송 방식을 골라 주세요.' }),
  from: z.string({ error: '발신 주소를 넣어 주세요.' }).trim().max(200, '발신 주소가 너무 길어요.'),
  from_name: z.string({ error: '발신 이름을 넣어 주세요.' }).trim().max(50, '발신 이름은 50자까지 넣을 수 있어요.'),
  smtp_host: z.string({ error: 'SMTP 서버를 글자로 넣어 주세요.' }).trim().max(253, 'SMTP 서버 주소가 너무 길어요.').nullable().optional(),
  smtp_port: z.number({ error: '포트는 숫자로 넣어 주세요.' }).optional(),
  smtp_secure: z.boolean({ error: '보안 연결 방식을 다시 골라 주세요.' }).optional(),
  smtp_auth: z.boolean({ error: '계정 사용 여부를 다시 골라 주세요.' }).optional(),
  smtp_user: z.string({ error: 'SMTP 계정을 글자로 넣어 주세요.' }).trim().max(200, 'SMTP 계정이 너무 길어요.').optional(),
  smtp_pass: z.string({ error: 'SMTP 비밀번호를 글자로 넣어 주세요.' }).max(500, 'SMTP 비밀번호가 너무 길어요.').optional(),
})

const testSchema = z.object({
  to: z.string({ error: '받을 주소를 넣어 주세요.' }).trim().min(1, '받을 주소를 넣어 주세요.').max(200, '받을 주소가 너무 길어요.').email('받을 주소는 이메일 형식으로 넣어 주세요.'),
})

const DATE = /^\d{4}-\d{2}-\d{2}$/
const privacySchema = z.object({
  officer_name: text('보호책임자 성명', 50),
  officer_email: z
    .string({ error: '보호책임자 이메일은 글자로 넣어 주세요.' })
    .trim()
    .max(200, '보호책임자 이메일이 너무 길어요.')
    .refine((v) => v === '' || z.email().safeParse(v).success, '보호책임자 이메일은 이메일 형식으로 넣어 주세요.')
    .nullable()
    .optional(),
  officer_phone: z
    .string({ error: '보호책임자 전화는 글자로 넣어 주세요.' })
    .trim()
    .max(30, '보호책임자 전화는 30자까지 넣을 수 있어요.')
    .refine((v) => v === '' || /^[0-9+()\-\s]+$/.test(v), '보호책임자 전화는 숫자와 - 만 넣어 주세요.')
    .nullable()
    .optional(),
  effective_date: z
    .string({ error: '시행일은 날짜로 넣어 주세요.' })
    .trim()
    .refine((v) => v === '' || (DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))), '시행일은 2026-12-31 형식의 날짜로 넣어 주세요.')
    .nullable()
    .optional(),
  analyze_retention: text('무료 분석 기록 보관 기간', 200),
  entrust: text('처리 위탁', 1000),
  overseas: text('국외 이전', 1000),
})

export function siteSettingsAdminRoutes(ctx: AppContext): Hono {
  const r = new Hono()
  r.get('/settings/mail', (c) => c.json(mailSettingsView(ctx)))
  r.put('/settings/mail', async (c) => c.json(saveMailSettings(c, ctx, validate(mailSchema, await readJsonBody(c)))))
  r.delete('/settings/mail', (c) => c.json(clearMailSettings(c, ctx)))
  r.post(
    '/settings/mail/test',
    // 운영자 화면이 스팸 발송 창구가 되지 않도록 인스턴스마다 10분에 5번으로 막습니다.
    rateLimit({ windowMs: 10 * 60 * 1000, max: 5, key: () => 'mail-test' }),
    async (c) => c.json(await sendMailTest(c, ctx, validate(testSchema, await readJsonBody(c)).to)),
  )
  r.get('/settings/privacy', (c) => c.json(privacySettingsView(ctx)))
  r.put('/settings/privacy', async (c) => {
    const body = validate(privacySchema, await readJsonBody(c))
    return c.json(
      savePrivacySettings(c, ctx, {
        officer_name: body.officer_name ?? null,
        officer_email: body.officer_email ?? null,
        officer_phone: body.officer_phone ?? null,
        effective_date: body.effective_date ?? null,
        analyze_retention: body.analyze_retention ?? null,
        entrust: body.entrust ?? null,
        overseas: body.overseas ?? null,
      }),
    )
  })
  return r
}

export function siteSettingsPublicRoutes(ctx: AppContext): Hono {
  const r = new Hono()
  r.get('/public/privacy', (c) => c.json(publicPrivacy(ctx)))
  return r
}
