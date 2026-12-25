/**
 * 053-F05 이메일 초안 검토(승인 후 발송) — 검수 기준
 *  "승인 전에는 발송되지 않고, 승인 후 결과(성공/실패)가 남는다. 차단 우회는 하지 않는다."
 * core-flow.test.ts 의 기본 흐름에 더해 템플릿 초안·목록·해시 검사·SMTP 발신 규칙·실패 경로·복구·활동 기록을 확인합니다.
 */
import { readdirSync, readFileSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import nodemailer from 'nodemailer'
import addressparser from 'nodemailer/lib/addressparser'
import { describe, expect, it } from 'vitest'
import type { MailMessage, MailResult, Mailer } from '../../server/context'
import { contentHash, recoverInterruptedSends } from '../../server/services/emails'
import { classifySmtpError, createSmtpMailer, type SmtpTransport } from '../../server/services/mailer'
import type { ActivityEntry, EmailDraft, EmailSendLog } from '../../shared/types'
import { createTestEnv, insertInfluencer, sampleRequest, type TestEnv } from '../helpers'

/* ── .eml 읽기 도우미 ─────────────────────────────────────── */

function decodeQ(text: string, underscoreIsSpace: boolean): string {
  const bytes: number[] = []
  for (let i = 0; i < text.length; i++) {
    const hex = text.slice(i + 1, i + 3)
    if (text[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(hex)) {
      bytes.push(parseInt(hex, 16))
      i += 2
    } else if (text[i] === '_' && underscoreIsSpace) bytes.push(0x20)
    else bytes.push(...Buffer.from(text[i], 'utf8'))
  }
  return Buffer.from(bytes).toString('utf8')
}

/** RFC 2047 단어를 하나씩 풉니다. 단어마다 따로 풀어서 글자가 단어 사이에서 잘렸는지(U+FFFD)도 드러나게 합니다. */
function decodeWords(value: string): string {
  return value
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?UTF-8\?([BQ])\?([^?]*)\?=/gi, (_m, enc: string, text: string) =>
      enc.toUpperCase() === 'B' ? Buffer.from(text, 'base64').toString('utf8') : decodeQ(text, true),
    )
}

/** .eml 을 머리글·본문으로 나눕니다. 접힌 머리글은 펴고, base64·quoted-printable 본문을 풉니다. */
function parseEml(raw: string) {
  const sep = raw.indexOf('\r\n\r\n')
  const headers: Array<[string, string]> = []
  for (const line of raw.slice(0, sep).split('\r\n')) {
    if (/^[ \t]/.test(line) && headers.length) headers[headers.length - 1][1] += line
    else headers.push([line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim()])
  }
  const all = (name: string) => headers.filter(([k]) => k.toLowerCase() === name.toLowerCase()).map(([, v]) => v)
  const one = (name: string) => {
    const v = all(name)
    expect(v, `${name} 머리글은 1개`).toHaveLength(1)
    return v[0]
  }
  const rawBody = raw.slice(sep + 4)
  const cte = (all('Content-Transfer-Encoding')[0] ?? '').toLowerCase()
  const body =
    cte === 'base64'
      ? Buffer.from(rawBody.replace(/\r\n/g, ''), 'base64').toString('utf8')
      : cte === 'quoted-printable'
        ? decodeQ(rawBody.replace(/=\r\n/g, ''), false)
        : rawBody
  return { headers, names: headers.map(([k]) => k), all, one, body }
}

/** 발송 결과의 메시지 ID 로 데모 발송함(.eml)을 찾습니다. */
function emlFor(env: TestEnv, sendResponse: { body: { logs: EmailSendLog[] } }): string {
  const id = String(sendResponse.body.logs[0].message_id).split('@')[0]
  const file = readdirSync(env.ctx.config.outboxDir).find((f) => f.endsWith('.eml') && f.includes(id))
  expect(file, id).toBeTruthy()
  return readFileSync(join(env.ctx.config.outboxDir, file!), 'utf8')
}

/** 머리글 주소 목록을 해석해 메일함(받는 사람) 수를 셉니다. 쉼표·@ 가 든 이름이 주소를 늘리면 여기서 드러납니다. */
function mailboxes(headerValue: string) {
  return addressparser(decodeWords(headerValue), { flatten: true })
}

/* ── 아주 작은 가짜 SMTP 서버 — 실제 nodemailer SMTP 경로(봉투·DATA·오류 응답)를 확인합니다 ── */

async function startFakeSmtp(fail?: { at: 'AUTH' | 'MAIL' | 'RCPT' | 'DATA'; reply: string }) {
  const seen = { rcpt: [] as string[], data: [] as string[] }
  const sockets = new Set<net.Socket>()
  const server = net.createServer((sock) => {
    sockets.add(sock)
    let buf = ''
    let inData = false
    let data = ''
    const replyFor = (stage: 'AUTH' | 'MAIL' | 'RCPT' | 'DATA', ok: string) => (fail?.at === stage ? fail.reply : ok)
    sock.write('220 fake.test ESMTP\r\n')
    sock.on('error', () => {})
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      for (let i = buf.indexOf('\r\n'); i >= 0; i = buf.indexOf('\r\n')) {
        const line = buf.slice(0, i)
        buf = buf.slice(i + 2)
        if (inData) {
          if (line === '.') {
            inData = false
            seen.data.push(data)
            sock.write(`${replyFor('DATA', '250 2.0.0 queued')}\r\n`)
          } else data += `${line}\r\n`
          continue
        }
        const cmd = line.toUpperCase()
        if (cmd.startsWith('EHLO') || cmd.startsWith('HELO')) sock.write('250-fake.test\r\n250 AUTH PLAIN LOGIN\r\n')
        else if (cmd.startsWith('AUTH')) sock.write(`${replyFor('AUTH', '235 2.7.0 ok')}\r\n`)
        else if (cmd.startsWith('MAIL FROM')) sock.write(`${replyFor('MAIL', '250 ok')}\r\n`)
        else if (cmd.startsWith('RCPT TO')) {
          seen.rcpt.push(line)
          sock.write(`${replyFor('RCPT', '250 ok')}\r\n`)
        } else if (cmd === 'DATA') {
          inData = true
          sock.write('354 go ahead\r\n')
        } else if (cmd === 'QUIT') {
          sock.write('221 bye\r\n')
          sock.end()
        } else sock.write('250 ok\r\n')
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    port: (server.address() as net.AddressInfo).port,
    seen,
    close: () => {
      for (const s of sockets) s.destroy()
      server.close()
    },
  }
}

function useSmtp(env: TestEnv, port: number): void {
  env.ctx.config.mail = { ...env.ctx.config.mail, mode: 'smtp', smtp: { host: '127.0.0.1', port, secure: false, user: 'ops', pass: 'secret' } }
  env.ctx.mailer = createSmtpMailer(env.ctx.config)
}

/** 실제로 보내지 않는 가짜 메일러. script 에 넣은 결과를 순서대로 돌려주고, 다 쓰면 성공을 돌려줍니다. */
function fakeMailer(mode: 'smtp' | 'demo', script: MailResult[] = []): Mailer & { sent: MailMessage[] } {
  const sent: MailMessage[] = []
  return {
    mode,
    sent,
    async send(msg) {
      sent.push(msg)
      return script.shift() ?? { ok: true, mode, messageId: `<fake-${sent.length}@test>` }
    },
  }
}

async function customDraft(env: TestEnv, over: Record<string, unknown> = {}): Promise<EmailDraft> {
  const res = await env.call('POST', '/api/admin/emails', {
    to_email: 'reader@example.com',
    to_name: '김독자',
    subject: '안내드립니다',
    body: '본문입니다.',
    ...over,
  })
  expect(res.status).toBe(201)
  return res.body as EmailDraft
}

function activityActions(env: TestEnv, draftId: number): string[] {
  return env.ctx.db
    .all<{ action: string }>(`SELECT action FROM activity_log WHERE entity_type = 'email_draft' AND entity_id = ? ORDER BY id`, [draftId])
    .map((r) => r.action)
}

const ids = (items: EmailDraft[]) => items.map((d) => d.id).sort((a, b) => a - b)

describe('053-F05 템플릿 초안', () => {
  it('요청 승인 안내에는 진행 현황 링크가, 거절 안내에는 거절 사유와 링크가 들어가고 둘 다 검토 대기로 만들어진다', async () => {
    const env = createTestEnv()
    const a = await env.call('POST', '/api/public/requests', sampleRequest)
    const b = await env.call('POST', '/api/public/requests', {
      ...sampleRequest,
      company_name: '선케어랩',
      contact_name: '김선우',
      phone: '010-2222-3333',
      product_name: '테스트 선크림',
      email: 'sun@suncare.example.com',
    })
    const approved = await env.call('POST', '/api/admin/requests/1/approve', {})
    const rejected = await env.call('POST', '/api/admin/requests/2/reject', { reason: '월 예산이 부족합니다.' })

    const d1: EmailDraft = (await env.call('GET', `/api/admin/emails/${approved.body.email_draft_id}`)).body.draft
    expect(d1).toMatchObject({
      template: 'request_approved',
      status: 'draft',
      request_id: 1,
      campaign_id: approved.body.campaign_id,
      to_email: sampleRequest.email,
      to_name: sampleRequest.contact_name,
      from_email: env.ctx.config.mail.from,
      from_name: env.ctx.config.mail.fromName,
      approved_at: null,
    })
    expect(d1.subject).toContain('테스트 수분크림')
    expect(d1.body).toContain(`${env.ctx.config.publicBaseUrl}/track/${a.body.tracking_token}`)
    expect(d1.body).toContain('REQ-0001')

    const d2: EmailDraft = (await env.call('GET', `/api/admin/emails/${rejected.body.email_draft_id}`)).body.draft
    expect(d2).toMatchObject({ template: 'request_rejected', status: 'draft', request_id: 2, to_email: 'sun@suncare.example.com', to_name: '김선우' })
    expect(d2.body).toContain('■ 사유: 월 예산이 부족합니다.')
    expect(d2.body).toContain(`${env.ctx.config.publicBaseUrl}/track/${b.body.tracking_token}`)

    // 운영자가 같은 템플릿으로 새 초안을 다시 만들 수도 있다(역시 검토 대기)
    const again = await env.call('POST', '/api/admin/emails', { template: 'request_rejected', request_id: 2 })
    expect(again.status).toBe(201)
    expect(again.body.id).not.toBe(d2.id)
    expect(again.body.status).toBe('draft')
  })

  it('광고주 이메일이 없으면 요청 안내 초안을 만들지 않는다 — NO_RECIPIENT 409', async () => {
    const env = createTestEnv()
    await env.call('POST', '/api/public/requests', { ...sampleRequest, email: '' })
    const rej = await env.call('POST', '/api/admin/requests/1/reject', { reason: '중복 요청입니다.' })
    expect(rej.body.email_draft_id).toBeNull()
    const res = await env.call('POST', '/api/admin/emails', { template: 'request_rejected', request_id: 1 })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('NO_RECIPIENT')
    expect(res.body.error.message).toContain('광고주 이메일이 없어')
  })

  it('캠페인 제안(인플루언서): 이메일이 없으면 NO_RECIPIENT 409, 있으면 캠페인 정보로 초안을 만든다', async () => {
    const env = createTestEnv()
    await env.call('POST', '/api/public/requests', sampleRequest)
    const { body } = await env.call('POST', '/api/admin/requests/1/approve', {})
    const cid = body.campaign_id as number
    const noMail = insertInfluencer(env.ctx, { handle: '@no.mail', email: null })
    const withMail = insertInfluencer(env.ctx, { handle: '@has.mail', display_name: '메일있음', email: 'has.mail@example.com' })

    const r1 = await env.call('POST', '/api/admin/emails', { template: 'influencer_offer', campaign_id: cid, influencer_id: noMail })
    expect(r1.status).toBe(409)
    expect(r1.body.error.code).toBe('NO_RECIPIENT')
    expect(r1.body.error.message).toContain('@no.mail')

    const r2 = await env.call('POST', '/api/admin/emails', { template: 'influencer_offer', campaign_id: cid, influencer_id: withMail })
    expect(r2.status).toBe(201)
    expect(r2.body).toMatchObject({
      template: 'influencer_offer',
      campaign_id: cid,
      influencer_id: withMail,
      to_email: 'has.mail@example.com',
      to_name: '메일있음',
      status: 'draft',
    })
    expect(r2.body.subject).toContain('테스트 수분크림')
    expect(r2.body.body).toContain('@has.mail')
    expect(r2.body.body).toContain(sampleRequest.product_url)

    const missingCampaign = await env.call('POST', '/api/admin/emails', { template: 'influencer_offer', campaign_id: 999, influencer_id: withMail })
    expect(missingCampaign.status).toBe(404)

    const badTemplate = await env.call('POST', '/api/admin/emails', { template: 'bulk_blast' })
    expect(badTemplate.status).toBe(422)
    expect(badTemplate.body.error.fields.template).toBe('메일 템플릿을 목록에서 선택해 주세요.')
  })
})

describe('053-F05 목록·검토', () => {
  it('상태·캠페인·요청·검색어로 거르고, 상태별 건수와 메일 모드·기본 발신 주소를 돌려준다', async () => {
    const env = createTestEnv()
    await env.call('POST', '/api/public/requests', sampleRequest)
    const { body: ap } = await env.call('POST', '/api/admin/requests/1/approve', {})
    const requestDraft = ap.email_draft_id as number

    const sent = await customDraft(env, { to_email: 'sent@example.com', subject: '발송 완료 메일' })
    await env.call('POST', `/api/admin/emails/${sent.id}/approve`)
    await env.call('POST', `/api/admin/emails/${sent.id}/send`)
    const approved = await customDraft(env, { to_email: 'ok@example.com', to_name: '박승인', subject: '승인된 메일' })
    await env.call('POST', `/api/admin/emails/${approved.id}/approve`)
    const failed = await customDraft(env, { to_email: 'x@blocked.invalid', subject: '100% 환불 안내' })
    await env.call('POST', `/api/admin/emails/${failed.id}/approve`)
    await env.call('POST', `/api/admin/emails/${failed.id}/send`)

    const all = await env.call('GET', '/api/admin/emails')
    expect(all.status).toBe(200)
    expect(all.body.items).toHaveLength(4)
    expect(all.body.counts).toEqual({ draft: 1, approved: 1, sending: 0, sent: 1, failed: 1 })
    expect(all.body.mail_mode).toBe('demo')
    expect(all.body.default_from).toEqual({ email: env.ctx.config.mail.from, name: env.ctx.config.mail.fromName })

    const get = async (qs: string) => {
      const res = await env.call('GET', `/api/admin/emails?${qs}`)
      expect(res.status, qs).toBe(200)
      return ids(res.body.items)
    }
    expect(await get('status=draft')).toEqual([requestDraft])
    expect(await get('status=approved')).toEqual([approved.id])
    expect(await get('status=sent')).toEqual([sent.id])
    expect(await get('status=failed')).toEqual([failed.id])
    expect(await get('status=')).toHaveLength(4)
    expect(await get(`campaign_id=${ap.campaign_id}`)).toEqual([requestDraft])
    expect(await get('request_id=1')).toEqual([requestDraft])
    expect(await get(`q=${encodeURIComponent('박승인')}`)).toEqual([approved.id])
    expect(await get('q=blocked.invalid')).toEqual([failed.id])
    expect(await get(`q=${encodeURIComponent('발송 완료')}`)).toEqual([sent.id])
    expect(await get('q=REQ-0001')).toEqual([requestDraft])
    expect(await get(`q=${encodeURIComponent('CMP-' + String(ap.campaign_id).padStart(4, '0'))}`)).toEqual([requestDraft])
    // LIKE 와일드카드는 글자 그대로 찾는다 ('%' 가 모든 메일과 맞지 않음)
    expect(await get(`q=${encodeURIComponent('%')}`)).toEqual([failed.id])
    expect(await get(`status=approved&q=${encodeURIComponent('박승인')}`)).toEqual([approved.id])
    expect(await get(`status=draft&q=${encodeURIComponent('박승인')}`)).toEqual([])

    const bad = await env.call('GET', '/api/admin/emails?status=spam')
    expect(bad.status).toBe(422)
    expect(bad.body.error.message).toBe('메일 상태 값이 올바르지 않아요.')

    // 사이드바 배지: 처리할 메일(검토 대기 + 승인됨 + 실패)
    const nav = await env.call('GET', '/api/admin/nav-counts')
    expect(nav.body.emails_pending).toBe(3)
  })

  it('상세는 초안·발송 기록·처리 기록을 함께 돌려주고, 없는 초안은 404, 잘못된 id 는 400', async () => {
    const env = createTestEnv()
    const d = await customDraft(env)
    const detail = await env.call('GET', `/api/admin/emails/${d.id}`)
    expect(detail.status).toBe(200)
    expect(detail.body.draft.id).toBe(d.id)
    expect(detail.body.logs).toEqual([])
    expect(detail.body.activity.map((a: ActivityEntry) => a.action)).toEqual(['email.drafted'])
    expect((await env.call('GET', '/api/admin/emails/9999')).status).toBe(404)
    expect((await env.call('GET', '/api/admin/emails/abc')).status).toBe(400)
  })

  it('수신자는 1명만 — 수신·발신·회신 주소에 여러 주소를 넣으면 필드별로 거절한다', async () => {
    const env = createTestEnv()
    const res = await env.call('POST', '/api/admin/emails', {
      to_email: 'a@example.com; b@example.com',
      reply_to: 'r1@example.com r2@example.com',
      subject: '',
      body: '본문',
    })
    expect(res.status).toBe(422)
    expect(res.body.error.fields.to_email).toContain('1개')
    expect(res.body.error.fields.reply_to).toContain('1개')
    expect(res.body.error.fields.subject).toBe('제목을 입력해 주세요.')
  })
})

describe('053-F05 승인 규칙', () => {
  it('승인 후 내용을 고치면 승인이 해제되고(활동 기록), 같은 값으로 저장하면 승인이 유지된다', async () => {
    const env = createTestEnv()
    const d = await customDraft(env)
    const ap = await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    expect(ap.body).toMatchObject({ status: 'approved', approved_by: '운영자', approved_at: env.clock.now.toISOString() })

    const same = await env.call('PATCH', `/api/admin/emails/${d.id}`, { subject: d.subject, body: d.body, to_email: d.to_email })
    expect(same.body.status).toBe('approved')

    env.clock.advance(60_000)
    const edited = await env.call('PATCH', `/api/admin/emails/${d.id}`, { subject: '바뀐 제목' })
    expect(edited.status).toBe(200)
    expect(edited.body).toMatchObject({ status: 'draft', approved_at: null, approved_by: null, subject: '바뀐 제목' })

    const send = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(send.status).toBe(409)
    expect(send.body.error.code).toBe('NOT_APPROVED')

    const detail = await env.call('GET', `/api/admin/emails/${d.id}`)
    expect(detail.body.logs).toHaveLength(0)
    const edit = detail.body.activity.find((a: ActivityEntry) => a.action === 'email.edited')
    expect(edit.message).toContain('보내기 확정이 풀렸어요')

    const bad = await env.call('PATCH', `/api/admin/emails/${d.id}`, { to_email: 'a@example.com, b@example.com', subject: '  ' })
    expect(bad.status).toBe(422)
    expect(bad.body.error.fields.to_email).toContain('1개')
    expect(bad.body.error.fields.subject).toBe('제목을 입력해 주세요.')
  })

  it('승인 이후 DB 에서 내용이 바뀌면(해시 불일치) 발송하지 않는다 — APPROVAL_STALE', async () => {
    const env = createTestEnv()
    const mailer = fakeMailer('demo')
    env.ctx.mailer = mailer
    const d = await customDraft(env)
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    env.ctx.db.run(`UPDATE email_drafts SET body = '몰래 바뀐 본문', to_email = 'attacker@example.com' WHERE id = ?`, [d.id])

    const res = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(res.status).toBe(409)
    expect(res.body.error).toMatchObject({ code: 'APPROVAL_STALE', message: '확정한 뒤 내용이 바뀌었어요. 다시 검토하고 보내기 확정해 주세요.' })
    expect(mailer.sent).toHaveLength(0)
    const detail = await env.call('GET', `/api/admin/emails/${d.id}`)
    expect(detail.body.draft.status).toBe('approved')
    expect(detail.body.logs).toHaveLength(0)

    // 승인 취소 → 다시 검토·승인하면 그때의 내용으로 발송된다
    await env.call('POST', `/api/admin/emails/${d.id}/revoke`)
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    const ok = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(ok.body.draft.status).toBe('sent')
    expect(mailer.sent).toHaveLength(1)
    expect(mailer.sent[0]).toMatchObject({ to: 'attacker@example.com', text: '몰래 바뀐 본문' })
  })

  it('화면이 본 버전(expected_updated_at)과 다르면 승인·발송하지 않는다 — DRAFT_CHANGED', async () => {
    const env = createTestEnv()
    const d = await customDraft(env)
    env.clock.advance(1000)
    const edited: EmailDraft = (await env.call('PATCH', `/api/admin/emails/${d.id}`, { to_email: 'changed@example.com' })).body

    const stale = await env.call('POST', `/api/admin/emails/${d.id}/approve`, { expected_updated_at: d.updated_at })
    expect(stale.status).toBe(409)
    expect(stale.body.error.code).toBe('DRAFT_CHANGED')
    expect(stale.body.error.message).toContain('보내기 확정해 주세요')
    expect((await env.call('GET', `/api/admin/emails/${d.id}`)).body.draft.status).toBe('draft')

    const ok = await env.call('POST', `/api/admin/emails/${d.id}/approve`, { expected_updated_at: edited.updated_at })
    expect(ok.status).toBe(200)

    // 다른 곳에서 승인 취소 → 재승인한 뒤, 예전 화면에서 발송하려 하면 막는다
    env.clock.advance(1000)
    await env.call('POST', `/api/admin/emails/${d.id}/revoke`)
    env.clock.advance(1000)
    const re: EmailDraft = (await env.call('POST', `/api/admin/emails/${d.id}/approve`)).body
    const staleSend = await env.call('POST', `/api/admin/emails/${d.id}/send`, { expected_updated_at: ok.body.updated_at })
    expect(staleSend.status).toBe(409)
    expect(staleSend.body.error.code).toBe('DRAFT_CHANGED')
    const sent = await env.call('POST', `/api/admin/emails/${d.id}/send`, { expected_updated_at: re.updated_at })
    expect(sent.status).toBe(200)
    expect(sent.body.draft.status).toBe('sent')
  })

  it('SMTP 모드에서는 서버에 설정된 발신 주소만 승인·발송할 수 있다 — FROM_NOT_ALLOWED', async () => {
    const env = createTestEnv()
    const from = env.ctx.config.mail.from
    // 데모 모드일 때 다른 발신 주소로 승인해 둔 메일
    const early = await customDraft(env, { from_email: 'ceo@other-domain.example.com' })
    expect((await env.call('POST', `/api/admin/emails/${early.id}/approve`)).status).toBe(200)

    // SMTP 메일러로 교체(실제 발송 대신 가짜)
    const mailer = fakeMailer('smtp')
    env.ctx.mailer = mailer
    expect((await env.call('GET', '/api/admin/emails')).body.mail_mode).toBe('smtp')

    const blockedSend = await env.call('POST', `/api/admin/emails/${early.id}/send`)
    expect(blockedSend.status).toBe(409)
    expect(blockedSend.body.error.code).toBe('FROM_NOT_ALLOWED')
    expect(blockedSend.body.error.message).toContain(from)
    expect(mailer.sent).toHaveLength(0)
    expect((await env.call('GET', `/api/admin/emails/${early.id}`)).body.draft.status).toBe('approved')

    const d = await customDraft(env, { from_email: 'marketing@other-domain.example.com' })
    const blockedApprove = await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    expect(blockedApprove.status).toBe(409)
    expect(blockedApprove.body.error.code).toBe('FROM_NOT_ALLOWED')
    expect(blockedApprove.body.error.message).toContain(from)

    await env.call('PATCH', `/api/admin/emails/${d.id}`, { from_email: from })
    expect((await env.call('POST', `/api/admin/emails/${d.id}/approve`)).status).toBe(200)
    const sent = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(sent.body.draft).toMatchObject({ status: 'sent', delivery_mode: 'smtp' })
    expect(sent.body.logs[0]).toMatchObject({ mode: 'smtp', result: 'success', message_id: '<fake-1@test>', actor: '운영자' })
    expect(mailer.sent).toHaveLength(1)
    expect(mailer.sent[0]).toMatchObject({ from, to: 'reader@example.com', toName: '김독자', subject: '안내드립니다' })
  })
})

describe('053-F05 발송 결과·실패 경로', () => {
  it('데모 발송은 실제로 보내지 않고 outbox 폴더에 .eml 로 남기며, 결과(성공)가 기록된다', async () => {
    const env = createTestEnv()
    const d = await customDraft(env, { reply_to: 'help@example.com' })
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    const res = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(res.body.draft).toMatchObject({ status: 'sent', delivery_mode: 'demo', sent_at: env.clock.now.toISOString() })
    expect(res.body.logs).toHaveLength(1)
    expect(res.body.logs[0]).toMatchObject({ mode: 'demo', result: 'success', error: null, actor: '운영자' })
    expect(res.body.logs[0].message_id).toMatch(/^demo-/)

    const files = readdirSync(env.ctx.config.outboxDir).filter((f) => f.endsWith('.eml'))
    expect(files).toHaveLength(1)
    const eml = readFileSync(join(env.ctx.config.outboxDir, files[0]), 'utf8')
    expect(eml).toContain('X-053meta-Mode: demo (not delivered)')
    expect(eml).toContain('To: =?UTF-8?B?')
    expect(eml).toContain('Reply-To: help@example.com')
    const parsed = parseEml(eml)
    expect(parsed.body).toBe('본문입니다.')
    expect(decodeWords(parsed.one('To'))).toBe('김독자 <reader@example.com>')
    expect(parsed.one('Message-ID')).toBe(`<${res.body.logs[0].message_id}>`)

    expect(res.body.activity[0]).toMatchObject({ action: 'email.sent' })
    expect(res.body.activity[0].message).toContain('데모 발송 — 실제 메일 아님')
  })

  it('일시 실패는 사유와 함께 남고(승인 유지), 다시 승인한 뒤 재발송할 수 있다', async () => {
    const env = createTestEnv()
    const mailer = fakeMailer('demo', [{ ok: false, mode: 'demo', permanent: false, error: '수신 서버가 일시적으로 응답하지 않습니다.' }])
    env.ctx.mailer = mailer
    const d = await customDraft(env)
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)

    const first = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(first.status).toBe(200)
    expect(first.body.draft).toMatchObject({ status: 'failed', error_permanent: false, last_error: '수신 서버가 일시적으로 응답하지 않습니다.' })
    expect(first.body.draft.approved_at).not.toBeNull()
    expect(first.body.logs[0]).toMatchObject({ result: 'failure', error: '수신 서버가 일시적으로 응답하지 않습니다.' })

    env.clock.advance(5 * 60_000)
    const re = await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    expect(re.body).toMatchObject({ status: 'approved', last_error: null, approved_at: env.clock.now.toISOString() })
    const second = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(second.body.draft.status).toBe('sent')
    expect(second.body.logs.map((l: EmailSendLog) => l.result)).toEqual(['success', 'failure'])
    expect(mailer.sent).toHaveLength(2)
  })

  it('데모 tempfail@ 주소는 일시 실패로 남고, 승인이 유지되어 바로 다시 발송할 수 있으며 승인 취소도 된다', async () => {
    const env = createTestEnv()
    const d = await customDraft(env, { to_email: 'tempfail@example.com' })
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    const r1 = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(r1.body.draft).toMatchObject({ status: 'failed', error_permanent: false })
    expect(r1.body.draft.last_error).toContain('tempfail')
    const r2 = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(r2.status).toBe(200)
    expect(r2.body.logs).toHaveLength(2)
    const rv = await env.call('POST', `/api/admin/emails/${d.id}/revoke`)
    expect(rv.body).toMatchObject({ status: 'draft', approved_at: null, last_error: null })
  })

  it('수신 거부(영구 실패)는 재발송·재승인·승인 취소 우회를 모두 막고, 고쳐 저장해야 다시 검토할 수 있다', async () => {
    const env = createTestEnv()
    const d = await customDraft(env, { to_email: 'nobody@blocked.invalid' })
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    const sent = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(sent.body.draft).toMatchObject({ status: 'failed', error_permanent: true, delivery_mode: 'demo' })
    expect(sent.body.draft.last_error).toContain('.invalid')

    for (const action of ['send', 'approve', 'revoke']) {
      const res = await env.call('POST', `/api/admin/emails/${d.id}/${action}`)
      expect(res.status, action).toBe(409)
      expect(res.body.error.code, action).toBe('PERMANENT_FAILURE')
      expect(res.body.error.message, action).toContain('차단 우회')
    }
    const unchanged = await env.call('PATCH', `/api/admin/emails/${d.id}`, { to_email: 'nobody@blocked.invalid' })
    expect(unchanged.body).toMatchObject({ status: 'failed', error_permanent: true })
    expect(activityActions(env, d.id)).toEqual(['email.drafted', 'email.approved', 'email.failed'])

    const fixed = await env.call('PATCH', `/api/admin/emails/${d.id}`, { to_email: 'somebody@example.com' })
    expect(fixed.body).toMatchObject({ status: 'draft', error_permanent: false, last_error: null, approved_at: null })
    expect((await env.call('POST', `/api/admin/emails/${d.id}/send`)).body.error.code).toBe('NOT_APPROVED')
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    const ok = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(ok.body.draft.status).toBe('sent')
    expect(ok.body.logs.map((l: EmailSendLog) => l.result)).toEqual(['success', 'failure'])
  })

  it('메일러가 예외를 던지면 결과를 알 수 없으므로 실패로 남기고 승인을 해제한다(중복 발송 방지)', async () => {
    const env = createTestEnv()
    const d = await customDraft(env)
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    env.ctx.mailer = {
      mode: 'smtp',
      async send() {
        throw new Error('socket hang up')
      },
    }
    const res = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(res.status).toBe(200)
    expect(res.body.draft).toMatchObject({ status: 'failed', error_permanent: false, approved_at: null, approved_by: null, delivery_mode: 'smtp' })
    // 원문(socket hang up)은 서버 로그에만 남기고, 화면에는 한국어 사유를 보여 줍니다.
    expect(res.body.draft.last_error).toContain('연결이 중간에 끊겼어요')
    expect(res.body.draft.last_error).not.toContain('socket hang up')
    expect(res.body.logs[0]).toMatchObject({ mode: 'smtp', result: 'failure' })
    const again = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(again.status).toBe(409)
    expect(again.body.error.code).toBe('NOT_APPROVED')
  })

  it('발송된 메일은 기록으로 남기기 위해 수정·삭제할 수 없고(409), 발송 전 초안은 삭제된다', async () => {
    const env = createTestEnv()
    const sent = await customDraft(env)
    await env.call('POST', `/api/admin/emails/${sent.id}/approve`)
    await env.call('POST', `/api/admin/emails/${sent.id}/send`)

    const del = await env.call('DELETE', `/api/admin/emails/${sent.id}`)
    expect(del.status).toBe(409)
    expect(del.body.error.code).toBe('ALREADY_SENT')
    const patch = await env.call('PATCH', `/api/admin/emails/${sent.id}`, { subject: '고친 제목' })
    expect(patch.status).toBe(409)
    expect(patch.body.error.code).toBe('ALREADY_SENT')
    const twice = await env.call('POST', `/api/admin/emails/${sent.id}/send`)
    expect(twice.body.error.code).toBe('ALREADY_SENT')
    expect((await env.call('GET', `/api/admin/emails/${sent.id}`)).body.logs).toHaveLength(1)

    const draft = await customDraft(env, { subject: '지울 초안' })
    const ok = await env.call('DELETE', `/api/admin/emails/${draft.id}`)
    expect(ok.status).toBe(200)
    expect(ok.body).toEqual({ ok: true })
    expect((await env.call('GET', `/api/admin/emails/${draft.id}`)).status).toBe(404)
    const log = env.ctx.db.get<{ message: string }>(
      `SELECT message FROM activity_log WHERE entity_type = 'email_draft' AND entity_id = ? AND action = 'email.deleted'`,
      [draft.id],
    )
    expect(log?.message).toContain('지울 초안')
  })

  it('발송 도중 서버가 멈춘 메일은 재시작 때 실패로 돌리고 승인을 해제한다(다시 승인해야 발송)', async () => {
    const env = createTestEnv()
    const d = await customDraft(env)
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    env.ctx.db.run(`UPDATE email_drafts SET status = 'sending' WHERE id = ?`, [d.id])
    const busy = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(busy.status).toBe(409)
    expect(busy.body.error.code).toBe('SENDING')

    expect(recoverInterruptedSends(env.ctx)).toBe(1)
    expect(recoverInterruptedSends(env.ctx)).toBe(0)
    const detail = (await env.call('GET', `/api/admin/emails/${d.id}`)).body
    expect(detail.draft).toMatchObject({ status: 'failed', error_permanent: false, approved_at: null, approved_by: null })
    expect(detail.draft.last_error).toContain('서버 재시작')
    expect(detail.activity[0]).toMatchObject({ action: 'email.send_interrupted', actor: '시스템' })

    const blocked = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(blocked.status).toBe(409)
    expect(blocked.body.error.code).toBe('NOT_APPROVED')
    expect((await env.call('POST', `/api/admin/emails/${d.id}/approve`)).body.status).toBe('approved')
    const sent = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(sent.body.draft.status).toBe('sent')
  })
})

describe('053-F05 활동 기록', () => {
  it('상태가 바뀔 때마다 누가·무엇을 했는지 남는다(작성→승인→수정·승인 해제→재승인→취소→재승인→발송)', async () => {
    const env = createTestEnv()
    const d = await customDraft(env)
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    await env.call('PATCH', `/api/admin/emails/${d.id}`, { body: '고친 본문' })
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    await env.call('POST', `/api/admin/emails/${d.id}/revoke`)
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    const sent = await env.call('POST', `/api/admin/emails/${d.id}/send`)

    expect(activityActions(env, d.id)).toEqual([
      'email.drafted',
      'email.approved',
      'email.edited',
      'email.approved',
      'email.approval_revoked',
      'email.approved',
      'email.sent',
    ])
    const acts: ActivityEntry[] = sent.body.activity
    expect(acts).toHaveLength(7)
    expect(acts.every((a) => a.entity_type === 'email_draft' && a.entity_id === d.id && a.actor === '운영자')).toBe(true)
    expect(acts[0].meta).toEqual({ mode: 'demo' })

    // 요청 승인 때 자동으로 만든 초안은 '시스템'이 만든 것으로 남는다
    await env.call('POST', '/api/public/requests', sampleRequest)
    const { body } = await env.call('POST', '/api/admin/requests/1/approve', {})
    const row = env.ctx.db.get<{ actor: string; action: string }>(
      `SELECT actor, action FROM activity_log WHERE entity_type = 'email_draft' AND entity_id = ?`,
      [body.email_draft_id],
    )
    expect(row).toEqual({ actor: '시스템', action: 'email.drafted' })
  })
})

describe('053-F05 헤더 주입·단일 수신자 (데모 .eml · SMTP 경로)', () => {
  it('이름·제목에 줄바꿈·제어 문자를 넣으면 만들기·고치기 모두 필드별로 거절한다(422)', async () => {
    const env = createTestEnv()
    const bad = await env.call('POST', '/api/admin/emails', {
      to_email: 'reader@example.com',
      to_name: 'Bob\r\nBcc: victim@evil.example',
      from_name: 'Ops\nX-Evil: 1',
      subject: '안내\r\nBcc: v2@evil.example',
      body: '본문의 줄바꿈은\n괜찮습니다.',
    })
    expect(bad.status).toBe(422)
    expect(bad.body.error.code).toBe('VALIDATION_ERROR')
    expect(bad.body.error.fields).toEqual({
      to_name: '수신자 이름에는 줄바꿈이나 제어 문자를 넣을 수 없어요.',
      from_name: '발신자 이름에는 줄바꿈이나 제어 문자를 넣을 수 없어요.',
      subject: '제목에는 줄바꿈이나 제어 문자를 넣을 수 없어요.',
    })
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM email_drafts')?.n).toBe(0)

    const d = await customDraft(env, { body: '여러 줄\n본문' })
    const patch = await env.call('PATCH', `/api/admin/emails/${d.id}`, { subject: '제목\u0007벨' })
    expect(patch.status).toBe(422)
    expect(patch.body.error.fields.subject).toContain('제어 문자')
    // 탭은 막지 않고(붙여 넣기 흔함) 발송 때 공백으로 바뀝니다.
    expect((await env.call('PATCH', `/api/admin/emails/${d.id}`, { subject: '탭\t포함 제목' })).status).toBe(200)
  })

  it('광고주 이름·제품명에 줄바꿈이 있어도 요청 승인은 되고, 자동 안내 초안은 한 줄로 정리된다', async () => {
    const env = createTestEnv()
    // 공개 폼은 이제 한 줄 칸의 줄바꿈을 받지 않습니다(422).
    const rejected = await env.call('POST', '/api/public/requests', { ...sampleRequest, contact_name: '홍길동\r\nBcc: victim@evil.example', product_name: '수분크림\n세트' })
    expect(rejected.status).toBe(422)
    expect(rejected.body.error.fields).toMatchObject({
      contact_name: '담당자 이름에는 줄바꿈이나 제어 문자를 넣을 수 없어요.',
      product_name: '제품명에는 줄바꿈이나 제어 문자를 넣을 수 없어요.',
    })
    // 이전에 저장된(검증을 거치지 않은) 값에 줄바꿈이 있어도 승인은 되고 안내 초안은 한 줄로 정리됩니다.
    expect((await env.call('POST', '/api/public/requests', sampleRequest)).status).toBe(201)
    env.ctx.db.run(`UPDATE advertisers SET contact_name = ? WHERE id = 1`, ['홍길동\r\nBcc: victim@evil.example'])
    env.ctx.db.run(`UPDATE campaign_requests SET product_name = ? WHERE id = 1`, ['수분크림\n세트'])
    const ap = await env.call('POST', '/api/admin/requests/1/approve', {})
    expect(ap.status).toBe(200)
    const d: EmailDraft = (await env.call('GET', `/api/admin/emails/${ap.body.email_draft_id}`)).body.draft
    expect(d.to_name).toBe('홍길동 Bcc: victim@evil.example')
    expect(d.subject).toBe("[simfle] '수분크림 세트' 캠페인 요청이 수락되었습니다")
    expect(d.subject + d.to_name).not.toMatch(/[\r\n]/)
  })

  it('데모 .eml: 이름의 쉼표·@ 는 따옴표로 감싸 받는 사람이 1명으로만 읽히고, DB 에 줄바꿈이 섞여도 머리글이 늘지 않는다', async () => {
    const env = createTestEnv()
    const d = await customDraft(env, { to_name: 'victim1@x.example, victim2@y.example', from_name: 'Smith, John', reply_to: 'help@example.com' })
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    const first = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(first.body.draft.status).toBe('sent')
    const eml = parseEml(emlFor(env, first))
    expect(eml.one('To')).toBe('"victim1@x.example, victim2@y.example" <reader@example.com>')
    expect(mailboxes(eml.one('To'))).toEqual([{ name: 'victim1@x.example, victim2@y.example', address: 'reader@example.com' }])
    expect(mailboxes(eml.one('From'))).toEqual([{ name: 'Smith, John', address: env.ctx.config.mail.from }])
    expect(mailboxes(eml.one('Reply-To'))).toEqual([{ name: '', address: 'help@example.com' }])

    // API 검증을 거치지 않은 값(복원 데이터 등)에 CR/LF 가 있어도 발송 단계에서 한 줄로 바뀝니다.
    const e = await customDraft(env, { subject: '원래 제목' })
    env.ctx.db.run(`UPDATE email_drafts SET to_name = ?, from_name = ?, subject = ? WHERE id = ?`, [
      'Bob\r\nBcc: victim@evil.example',
      'Ops\r\nX-Evil: 1',
      'Hi\r\nBcc: v2@evil.example\r\n\r\n본문 위조',
      e.id,
    ])
    await env.call('POST', `/api/admin/emails/${e.id}/approve`)
    const second = await env.call('POST', `/api/admin/emails/${e.id}/send`)
    expect(second.body.draft.status).toBe('sent')
    const raw = emlFor(env, second)
    const inj = parseEml(raw)
    expect(inj.names).toEqual(['X-053meta-Mode', 'From', 'To', 'Subject', 'Message-ID', 'Date', 'Content-Transfer-Encoding', 'MIME-Version', 'Content-Type'])
    expect(raw).not.toMatch(/^(Bcc|X-Evil):/im)
    expect(decodeWords(inj.one('Subject'))).toBe('Hi Bcc: v2@evil.example 본문 위조')
    expect(mailboxes(inj.one('To'))).toEqual([{ name: 'Bob Bcc: victim@evil.example', address: 'reader@example.com' }])
    expect(inj.body).toBe('본문입니다.')
  })

  it('데모 .eml: 한글·이모지 이름과 긴 제목은 RFC 2047 단어(75자 이하, 글자 단위)로 나누고, 긴 본문도 줄 길이 제한과 CRLF 를 지킨다', async () => {
    const env = createTestEnv()
    const toName = '김철수👨‍👩‍👧‍👦 Kim'.repeat(3)
    const subject = '[simfle] 한글과 이모지 🎉 제목 '.repeat(8).slice(0, 200).trim()
    const body = `첫 줄\r\n둘째 줄\r셋째 줄\n${'가'.repeat(20_000 - 20)}`
    const d = await customDraft(env, { to_name: toName, from_name: 'simfle 운영팀 🎉', subject, body })
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    const sent = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(sent.body.draft.status).toBe('sent')
    const raw = emlFor(env, sent)
    expect(raw).not.toMatch(/\r(?!\n)|(?<!\r)\n/) // 줄바꿈은 모두 CRLF
    for (const line of raw.split('\r\n')) expect(Buffer.byteLength(line), line.slice(0, 40)).toBeLessThanOrEqual(78)
    const words = raw.match(/=\?UTF-8\?[BQ]\?[^?]*\?=/gi) ?? []
    expect(words.length).toBeGreaterThan(5)
    for (const w of words) {
      expect(w.length).toBeLessThanOrEqual(75)
      expect(decodeWords(w)).not.toContain('�') // 글자가 단어 사이에서 잘리지 않음
    }
    const eml = parseEml(raw)
    expect(decodeWords(eml.one('Subject'))).toBe(subject)
    expect(mailboxes(eml.one('To'))).toEqual([{ name: toName, address: 'reader@example.com' }])
    expect(mailboxes(eml.one('From'))[0].name).toBe('simfle 운영팀 🎉')
    expect(eml.body).toBe(body.replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n'))
  })

  it('SMTP 경로(실제 nodemailer): 봉투 수신자는 1명뿐이고 머리글 주입이 없으며, 주소가 여러 개면 서버에 연결조차 하지 않는다', async () => {
    const smtp = await startFakeSmtp()
    try {
      const env = createTestEnv()
      useSmtp(env, smtp.port)
      const d = await customDraft(env, { to_name: 'a@x.example, b@y.example', reply_to: 'help@example.com' })
      env.ctx.db.run(`UPDATE email_drafts SET subject = ? WHERE id = ?`, ['제목\r\nBcc: victim@evil.example', d.id])
      await env.call('POST', `/api/admin/emails/${d.id}/approve`)
      const sent = await env.call('POST', `/api/admin/emails/${d.id}/send`)
      expect(sent.body.draft).toMatchObject({ status: 'sent', delivery_mode: 'smtp' })
      expect(smtp.seen.rcpt).toEqual(['RCPT TO:<reader@example.com>'])
      const msg = parseEml(smtp.seen.data[0])
      expect(msg.all('Bcc')).toEqual([])
      expect(mailboxes(msg.one('To'))).toEqual([{ name: 'a@x.example, b@y.example', address: 'reader@example.com' }])
      expect(decodeWords(msg.one('Subject'))).toBe('제목 Bcc: victim@evil.example')

      // 메일러 자체도 여러 주소를 거절합니다(봉투를 1명으로 고정, maxRecipients 1).
      const calls: unknown[] = []
      const guarded = createSmtpMailer(env.ctx.config, { sendMail: async (o) => (calls.push(o), { messageId: 'x' }) })
      const res = await guarded.send({ from: env.ctx.config.mail.from, to: 'a@x.example, b@y.example', subject: 's', text: 't' })
      expect(res).toMatchObject({ ok: false, permanent: true })
      expect(calls).toHaveLength(0)
      const ok = await guarded.send({ from: env.ctx.config.mail.from, to: 'one@x.example', subject: 's', text: 't' })
      expect(ok.ok).toBe(true)
      expect(calls[0]).toMatchObject({ envelope: { from: env.ctx.config.mail.from, to: ['one@x.example'] }, maxRecipients: 1 })
    } finally {
      smtp.close()
    }
  })
})

describe('053-F05 SMTP 실패 분류 (영구/일시)', () => {
  it('SMTP 로그인 실패는 "수신 거부"가 아니라 일시 실패로 남고(승인 유지), 설정을 고친 뒤 다시 발송할 수 있다', async () => {
    const smtp = await startFakeSmtp({ at: 'AUTH', reply: '535 5.7.8 Authentication credentials invalid' })
    const ok = await startFakeSmtp()
    try {
      const env = createTestEnv()
      useSmtp(env, smtp.port)
      const d = await customDraft(env)
      await env.call('POST', `/api/admin/emails/${d.id}/approve`)
      const res = await env.call('POST', `/api/admin/emails/${d.id}/send`)
      expect(res.body.draft).toMatchObject({ status: 'failed', error_permanent: false, delivery_mode: 'smtp' })
      expect(res.body.draft.approved_at).not.toBeNull()
      expect(res.body.draft.last_error).toContain('SMTP 인증')
      expect(res.body.draft.last_error).toContain('535 5.7.8 Authentication credentials invalid')
      expect(res.body.draft.last_error).not.toContain('수신 서버')
      expect(smtp.seen.rcpt).toEqual([])

      useSmtp(env, ok.port) // 설정을 고쳤다고 가정
      const again = await env.call('POST', `/api/admin/emails/${d.id}/send`)
      expect(again.body.draft.status).toBe('sent')
      expect(again.body.logs.map((l: EmailSendLog) => l.result)).toEqual(['success', 'failure'])
    } finally {
      smtp.close()
      ok.close()
    }
  })

  it('수신 주소 거부(RCPT 550)는 서버 응답과 함께 영구 실패로 남고, 그대로 재발송·재승인할 수 없다', async () => {
    const smtp = await startFakeSmtp({ at: 'RCPT', reply: '550 5.1.1 User unknown' })
    try {
      const env = createTestEnv()
      useSmtp(env, smtp.port)
      const d = await customDraft(env)
      await env.call('POST', `/api/admin/emails/${d.id}/approve`)
      const res = await env.call('POST', `/api/admin/emails/${d.id}/send`)
      expect(res.body.draft).toMatchObject({ status: 'failed', error_permanent: true })
      expect(res.body.draft.last_error).toBe('수신 서버가 수신 주소를 거부했어요(서버 응답: 550 5.1.1 User unknown). 차단 우회 발송은 하지 않아요. 수신 주소를 확인해 주세요.')
      expect((await env.call('POST', `/api/admin/emails/${d.id}/send`)).body.error.code).toBe('PERMANENT_FAILURE')
      expect((await env.call('POST', `/api/admin/emails/${d.id}/approve`)).body.error.code).toBe('PERMANENT_FAILURE')
      expect(smtp.seen.data).toEqual([])
    } finally {
      smtp.close()
    }
  })

  it('오류 종류별 분류: 내용·발신 주소 5xx 는 영구, 4xx·연결 실패·그 밖의 서버 설정 오류는 일시', () => {
    const cases: Array<[Record<string, unknown>, boolean, string]> = [
      [{ code: 'EMESSAGE', command: 'DATA', responseCode: 554, response: '554 5.7.1 Message rejected as spam' }, true, '수신 서버가 메일 내용을 거부했어요(서버 응답: 554 5.7.1 Message rejected as spam)'],
      [{ code: 'EENVELOPE', command: 'MAIL FROM', responseCode: 553, response: '553 5.7.1 Sender rejected' }, true, '메일 서버가 발신 주소를 거부했어요'],
      [{ code: 'EENVELOPE', command: 'RCPT TO', responseCode: 451, response: '451 4.7.1 Greylisted, try again later' }, false, '일시 오류'],
      [{ code: 'EMESSAGE', command: 'DATA', responseCode: 452, response: '452 4.3.1 Insufficient system storage' }, false, '잠시 후 다시 발송'],
      [{ code: 'ESOCKET', command: 'CONN', message: 'connect ECONNREFUSED 127.0.0.1:1' }, false, '메일 서버에 연결하지 못했어요(서버 응답: connect ECONNREFUSED 127.0.0.1:1)'],
      [{ code: 'EPROTOCOL', command: 'STARTTLS', responseCode: 530, response: '530 5.7.0 Must issue a STARTTLS command first' }, false, 'SMTP 설정을 확인'],
      [{}, false, '메일 서버에 연결하지 못했어요(알 수 없는 오류)'],
    ]
    for (const [err, permanent, text] of cases) {
      const r = classifySmtpError(err)
      expect(r.permanent, JSON.stringify(err)).toBe(permanent)
      expect(r.error, JSON.stringify(err)).toContain(text)
      if (permanent) expect(r.error).toContain('차단 우회 발송은 하지 않아요')
    }
  })

  it('nodemailer 조립 결과(streamTransport)를 SMTP 메일러에 그대로 넣어도 같은 규칙이 지켜진다', async () => {
    const stream = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' })
    const captured: Array<{ envelope: unknown; message: string }> = []
    const transport: SmtpTransport = {
      async sendMail(o) {
        const info = await stream.sendMail(o)
        captured.push({ envelope: info.envelope, message: String(info.message) })
        return { messageId: info.messageId }
      },
    }
    const env = createTestEnv()
    const mailer = createSmtpMailer(env.ctx.config, transport)
    const res = await mailer.send({ from: 'no-reply@example.com', fromName: 'Ops\r\nX-Evil: 1', to: 'r@example.com', toName: 'Smith, John', subject: 'Hi\r\nBcc: v@evil.example', text: '본문' })
    expect(res.ok).toBe(true)
    expect(captured[0].envelope).toEqual({ from: 'no-reply@example.com', to: ['r@example.com'] })
    const msg = parseEml(captured[0].message)
    expect(msg.all('Bcc')).toEqual([])
    expect(msg.all('X-Evil')).toEqual([])
    expect(mailboxes(msg.one('From'))).toEqual([{ name: 'Ops X-Evil: 1', address: 'no-reply@example.com' }])
    expect(mailboxes(msg.one('To'))).toEqual([{ name: 'Smith, John', address: 'r@example.com' }])
  })
})

describe('053-F05 템플릿·주소·상태 규칙 보강', () => {
  it('요청 안내 템플릿은 요청 상태와 맞을 때만 만들고(REQUEST_STATUS_MISMATCH), 요청의 캠페인에만 연결한다(CAMPAIGN_MISMATCH)', async () => {
    const env = createTestEnv()
    for (const [i, name] of ['승인될요청', '거절될요청', '검토중요청'].entries()) {
      await env.call('POST', '/api/public/requests', { ...sampleRequest, product_name: name, phone: `010-1234-56${70 + i}`, email: `r${i}@example.com` })
    }
    const ap = await env.call('POST', '/api/admin/requests/1/approve', {})
    await env.call('POST', '/api/admin/requests/2/reject', { reason: '예산이 부족합니다.' })
    const other = await env.call('POST', '/api/public/requests', { ...sampleRequest, product_name: '다른요청', phone: '010-9999-0000' })
    const otherId = Number(String(other.body.code).replace(/^REQ-0*/, ''))
    const otherCampaign = (await env.call('POST', `/api/admin/requests/${otherId}/approve`, {})).body.campaign_id as number
    expect(otherCampaign).toBeGreaterThan(0)

    const mk = (body: Record<string, unknown>) => env.call('POST', '/api/admin/emails', body)
    const wrongApproved = await mk({ template: 'request_approved', request_id: 2 })
    expect(wrongApproved.status).toBe(409)
    expect(wrongApproved.body.error).toMatchObject({ code: 'REQUEST_STATUS_MISMATCH' })
    expect(wrongApproved.body.error.message).toContain('현재: 반려')
    expect((await mk({ template: 'request_approved', request_id: 3 })).body.error.message).toContain('현재: 검토 중')
    const wrongRejected = await mk({ template: 'request_rejected', request_id: 1 })
    expect(wrongRejected.status).toBe(409)
    expect(wrongRejected.body.error.message).toContain('반려된 요청이 아니라')
    const wrongCampaign = await mk({ template: 'request_approved', request_id: 1, campaign_id: otherCampaign })
    expect(wrongCampaign.status).toBe(409)
    expect(wrongCampaign.body.error.code).toBe('CAMPAIGN_MISMATCH')

    const okDraft = await mk({ template: 'request_approved', request_id: 1 })
    expect(okDraft.status).toBe(201)
    expect(okDraft.body.campaign_id).toBe(ap.body.campaign_id)
    expect((await mk({ template: 'request_rejected', request_id: 2 })).status).toBe(201)
    expect(env.ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM email_drafts WHERE request_id = 3`)?.n).toBe(0)
  })

  it('주소가 1개 형식이 아닌 초안(복원 데이터 등)은 승인·발송하지 않는다 — INVALID_ADDRESS, 메일러는 호출되지 않음', async () => {
    const env = createTestEnv()
    const mailer = fakeMailer('demo')
    env.ctx.mailer = mailer
    const d = await customDraft(env)
    env.ctx.db.run(`UPDATE email_drafts SET to_email = 'a@example.com, b@example.com' WHERE id = ?`, [d.id])
    const ap = await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    expect(ap.status).toBe(409)
    expect(ap.body.error.code).toBe('INVALID_ADDRESS')
    expect(ap.body.error.message).toContain('대량 발송은 하지 않아요')

    // 승인 해시까지 맞춰 놓은(우회 시도) 경우에도 발송 직전에 막습니다.
    const row = env.ctx.db.get<Parameters<typeof contentHash>[0]>('SELECT * FROM email_drafts WHERE id = ?', [d.id])!
    env.ctx.db.run(`UPDATE email_drafts SET status = 'approved', approved_by = '운영자', approved_at = ?, approved_hash = ? WHERE id = ?`, [
      env.clock.now.toISOString(),
      contentHash(row),
      d.id,
    ])
    const send = await env.call('POST', `/api/admin/emails/${d.id}/send`)
    expect(send.status).toBe(409)
    expect(send.body.error.code).toBe('INVALID_ADDRESS')
    expect(mailer.sent).toHaveLength(0)
    expect((await env.call('GET', `/api/admin/emails/${d.id}`)).body.logs).toHaveLength(0)

    // 이 검사는 "주소 1개"만 봅니다 — 서버에 설정한 발신 주소가 내부 도메인(ops@localhost)이어도 승인·발송은 됩니다.
    env.ctx.config.mail = { ...env.ctx.config.mail, from: 'ops@localhost' }
    const internal = await customDraft(env)
    expect(internal.from_email).toBe('ops@localhost')
    expect((await env.call('POST', `/api/admin/emails/${internal.id}/approve`)).status).toBe(200)
    expect((await env.call('POST', `/api/admin/emails/${internal.id}/send`)).body.draft.status).toBe('sent')
    expect(mailer.sent.map((m) => m.from)).toEqual(['ops@localhost'])
  })

  it('다른 탭에서 고쳐 승인이 풀렸거나 이미 승인된 뒤, 예전 화면의 발송·승인은 DRAFT_CHANGED 로 안내한다', async () => {
    const env = createTestEnv()
    const d = await customDraft(env)
    env.clock.advance(1000)
    const approved: EmailDraft = (await env.call('POST', `/api/admin/emails/${d.id}/approve`, { expected_updated_at: d.updated_at })).body
    env.clock.advance(1000)
    await env.call('PATCH', `/api/admin/emails/${d.id}`, { subject: '다른 탭에서 고친 제목' }) // 승인 해제
    const staleSend = await env.call('POST', `/api/admin/emails/${d.id}/send`, { expected_updated_at: approved.updated_at })
    expect(staleSend.status).toBe(409)
    expect(staleSend.body.error.code).toBe('DRAFT_CHANGED')
    expect(staleSend.body.error.details).toMatchObject({ current_status: 'draft' })

    // 다른 탭이 먼저 승인했는데 예전 화면에서 또 승인 → 상태 오류 대신 '그사이 바뀜'
    const seen: EmailDraft = (await env.call('GET', `/api/admin/emails/${d.id}`)).body.draft
    env.clock.advance(1000)
    await env.call('POST', `/api/admin/emails/${d.id}/approve`, { expected_updated_at: seen.updated_at })
    const staleApprove = await env.call('POST', `/api/admin/emails/${d.id}/approve`, { expected_updated_at: seen.updated_at })
    expect(staleApprove.body.error.code).toBe('DRAFT_CHANGED')
    expect(staleApprove.body.error.details).toMatchObject({ current_status: 'approved' })
  })

  it('발송 중(느린 메일러)에는 수정·승인·승인 취소·삭제·중복 발송을 모두 막고, 메일은 1건만 나간다', async () => {
    const env = createTestEnv()
    let release: (r: MailResult) => void = () => {}
    const sent: MailMessage[] = []
    env.ctx.mailer = {
      mode: 'demo',
      send(msg) {
        sent.push(msg)
        return new Promise<MailResult>((resolve) => {
          release = resolve
        })
      },
    }
    const d = await customDraft(env)
    await env.call('POST', `/api/admin/emails/${d.id}/approve`)
    const first = env.call('POST', `/api/admin/emails/${d.id}/send`)
    await new Promise((r) => setTimeout(r, 10))
    expect((await env.call('GET', `/api/admin/emails/${d.id}`)).body.draft.status).toBe('sending')
    const attempts = await Promise.all([
      env.call('POST', `/api/admin/emails/${d.id}/send`),
      env.call('PATCH', `/api/admin/emails/${d.id}`, { subject: '발송 중 수정' }),
      env.call('POST', `/api/admin/emails/${d.id}/approve`),
      env.call('POST', `/api/admin/emails/${d.id}/revoke`),
      env.call('DELETE', `/api/admin/emails/${d.id}`),
    ])
    expect(attempts.map((a) => [a.status, a.body.error.code])).toEqual([
      [409, 'SENDING'],
      [409, 'SENDING'],
      [409, 'INVALID_TRANSITION'],
      [409, 'INVALID_TRANSITION'],
      [409, 'SENDING'],
    ])
    expect(attempts[4].body.error.message).toBe('발송 중인 메일은 삭제할 수 없어요. 결과가 나온 뒤 다시 확인해 주세요.')
    release({ ok: true, mode: 'demo', messageId: 'slow-1' })
    expect((await first).body.draft).toMatchObject({ status: 'sent', subject: '안내드립니다' })
    expect(sent).toHaveLength(1)
  })

  it('목록은 최근 limit 건(기본 100)만 돌려주고 total 로 조건에 맞는 전체 건수를 알려 준다', async () => {
    const env = createTestEnv()
    for (let i = 0; i < 5; i++) {
      env.clock.advance(1000)
      await customDraft(env, { subject: `목록 ${i}` })
    }
    const page = await env.call('GET', '/api/admin/emails?limit=2')
    expect(page.status).toBe(200)
    expect(page.body.items.map((d: EmailDraft) => d.subject)).toEqual(['목록 4', '목록 3'])
    expect(page.body).toMatchObject({ total: 5, limit: 2 })
    expect(page.body.counts.draft).toBe(5)
    const filtered = await env.call('GET', `/api/admin/emails?q=${encodeURIComponent('목록 1')}&limit=1`)
    expect(filtered.body).toMatchObject({ total: 1, limit: 1 })
    expect((await env.call('GET', '/api/admin/emails')).body.limit).toBe(100)
    expect((await env.call('GET', '/api/admin/emails?limit=0')).status).toBe(422)
    const tooMany = await env.call('GET', '/api/admin/emails?limit=501')
    expect(tooMany.status).toBe(422)
    expect(tooMany.body.error.message).toBe('목록은 한 번에 500건까지 불러올 수 있어요.')
  })
})
