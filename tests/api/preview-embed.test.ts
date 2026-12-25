/**
 * 프록시·미리보기 창에서 띄울 때의 동작
 *  - 브라우저가 Sec-Fetch-Site: same-origin 을 보내면 Host 가 프록시 때문에 달라져도 상태 변경 요청이 통과한다
 *  - Sec-Fetch-Site 가 없는(오래된 브라우저) 교차 출처 요청은 여전히 막는다
 *  - 화면 보안 머리글: 기본은 iframe 금지, FRAME_ANCESTORS 를 주면 그 출처만 허용
 */
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { spaSecurityHeaders } from '../../server/app'
import { parseFrameAncestors } from '../../server/config'
import { createTestEnv, sampleRequest } from '../helpers'

describe('같은 출처 검사 — 프록시 뒤 미리보기', () => {
  it('Sec-Fetch-Site: same-origin 이면 Host 가 달라도(프록시가 바꿈) 통과한다', async () => {
    const env = createTestEnv()
    const res = await env.call('POST', '/api/public/requests', sampleRequest, {
      'sec-fetch-site': 'same-origin',
      origin: 'https://preview.example.dev',
      host: '127.0.0.1:8787',
    })
    expect(res.status).toBe(201)
  })

  it('Sec-Fetch-Site 가 cross-site 면 Origin·Host 가 같아도 막는다', async () => {
    const env = createTestEnv()
    const res = await env.call('POST', '/api/public/requests', sampleRequest, {
      'sec-fetch-site': 'cross-site',
      origin: 'http://127.0.0.1:8787',
      host: '127.0.0.1:8787',
    })
    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('CROSS_SITE_BLOCKED')
  })

  it('Sec-Fetch-Site 가 없는 브라우저는 Origin 과 Host 가 달라야 막힌다(기존 동작)', async () => {
    const env = createTestEnv()
    const blocked = await env.call('POST', '/api/public/requests', sampleRequest, { origin: 'https://evil.example', host: '127.0.0.1:8787' })
    expect(blocked.status).toBe(403)
    const ok = await env.call('POST', '/api/public/requests', sampleRequest, { origin: 'http://127.0.0.1:8787', host: '127.0.0.1:8787' })
    expect(ok.status).toBe(201)
  })
})

describe('화면 보안 머리글 (FRAME_ANCESTORS)', () => {
  async function headersFor(frameAncestors: string[]) {
    const app = new Hono()
    app.use('*', spaSecurityHeaders({ frameAncestors }))
    app.get('/', (c) => c.html('<p>ok</p>'))
    return (await app.request('/')).headers
  }

  it('기본은 iframe 금지 (X-Frame-Options DENY + frame-ancestors none)', async () => {
    const h = await headersFor(parseFrameAncestors(undefined))
    expect(h.get('x-frame-options')).toBe('DENY')
    expect(h.get('content-security-policy')).toContain("frame-ancestors 'none'")
  })

  it('지정한 출처만 iframe 허용, 이때 X-Frame-Options 는 보내지 않는다', async () => {
    const h = await headersFor(parseFrameAncestors('https://portal.example.com, self'))
    expect(h.get('x-frame-options')).toBeNull()
    expect(h.get('content-security-policy')).toContain("frame-ancestors https://portal.example.com 'self'")
  })

  it('형식이 맞지 않는 값은 버리고, 남는 게 없으면 금지로 돌아간다', () => {
    expect(parseFrameAncestors("javascript:alert(1) 'unsafe-inline' data:")).toEqual(["'none'"])
    expect(parseFrameAncestors('*')).toEqual(['*'])
    expect(parseFrameAncestors('none https://a.example')).toEqual(["'none'"])
    expect(parseFrameAncestors('https://*.example.com:8443')).toEqual(['https://*.example.com:8443'])
  })
})
