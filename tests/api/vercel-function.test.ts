/**
 * DATABASE_URL 이 있는 서버리스 기동.
 * 트레이스·컴파일·닫힌 포트 연결은 scripts/check-vercel-function.mjs 에 있습니다.
 * 실제 Neon 에는 접속하지 않고, 접속 문자열은 출력하지 않습니다.
 * 부팅 실패 재시도는 prepareContext 를 가짜로 바꿔(첫 번째 실패 → 두 번째 성공) 확인합니다.
 */
import { spawnSync } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import handler, { BOOT_RETRY_MS, missingSetupMessage, routedRequest } from '../../api/[...path]'
import { prepareContext, SetupError } from '../../server/boot.js'
import { createTestEnv } from '../helpers'

vi.mock('../../server/boot.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../server/boot.js')>()
  return { ...actual, prepareContext: vi.fn() }
})

const bootMock = vi.mocked(prepareContext)
const health = () => new Request('https://example.test/api/health')
const g = globalThis as unknown as { __053meta?: unknown }

describe('Vercel 함수 부팅 재시도', () => {
  beforeEach(() => {
    delete g.__053meta
    bootMock.mockReset()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-22T00:00:00.000Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
    delete g.__053meta
  })

  it('첫 부팅이 실패하면 그 요청은 503, 재시도 간격이 지나면 다음 요청에서 다시 부팅해 성공한다', async () => {
    bootMock
      .mockRejectedValueOnce(new SetupError('[053meta] PostgreSQL 에 연결하지 못해 시작하지 못했습니다. (function "json_each" already exists with same argument types)'))
      .mockResolvedValueOnce(createTestEnv().ctx)

    const first = (await handler(health())) as Response
    expect(first.status).toBe(503)
    expect((await first.json()).error.code).toBe('SETUP_REQUIRED')

    // 간격 안에서는 실패한 부팅을 다시 하지 않습니다(503 그대로).
    vi.setSystemTime(Date.now() + BOOT_RETRY_MS - 1)
    expect(((await handler(health())) as Response).status).toBe(503)
    expect(bootMock).toHaveBeenCalledTimes(1)

    vi.setSystemTime(Date.now() + 1)
    const second = (await handler(health())) as Response
    expect(second.status).toBe(200)
    expect(bootMock).toHaveBeenCalledTimes(2)

    // 성공한 앱은 계속 씁니다.
    vi.setSystemTime(Date.now() + 10 * 60_000)
    expect(((await handler(health())) as Response).status).toBe(200)
    expect(bootMock).toHaveBeenCalledTimes(2)
  })

  it('부팅 중에 동시에 들어온 요청은 부팅을 한 번만 기다린다', async () => {
    let release: (v: Awaited<ReturnType<typeof prepareContext>>) => void = () => undefined
    bootMock.mockImplementationOnce(() => new Promise((r) => (release = r)))
    const pending = [handler(health()), handler(health()), handler(health())]
    release(createTestEnv().ctx)
    const statuses = (await Promise.all(pending)).map((r) => (r as Response).status)
    expect(statuses).toEqual([200, 200, 200])
    expect(bootMock).toHaveBeenCalledTimes(1)
  })

  it('필수 설정이 빠진 Vercel 은 부팅하지 않고 바로 503(설정 필요)을 준다', () => {
    const message = missingSetupMessage({ VERCEL: '1' } as NodeJS.ProcessEnv)
    expect(message).toContain('ADMIN_PASSWORD')
    expect(message).toContain('DATABASE_URL')
    expect(message).toContain('SESSION_SECRET')
    expect(missingSetupMessage({ VERCEL: '1', ADMIN_PASSWORD: 'a', DATABASE_URL: 'b', SESSION_SECRET: 'c' } as NodeJS.ProcessEnv)).toBeNull()
  })
})

describe('Vercel 함수 번들', () => {
  it('중첩 /api 경로를 한 구간 함수 안에서 되돌린다', () => {
    const req = routedRequest(new Request('https://example.test/api/endpoint?__p=public/campaigns&alcohol=1'))
    const url = new URL(req.url)
    expect(url.pathname).toBe('/api/public/campaigns')
    expect(url.searchParams.get('alcohol')).toBe('1')
    expect(url.searchParams.get('__p')).toBeNull()
    expect(new URL(routedRequest(new Request('https://example.test/api/health')).url).pathname).toBe('/api/health')
  })

  it('DB 가 있을 때 server/ 를 포함하고 기동까지 간다', () => {
    const result = spawnSync(process.execPath, ['scripts/check-vercel-function.mjs'], {
      encoding: 'utf8',
      timeout: 90_000,
    })
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
    expect(output).not.toMatch(/postgres(?:ql)?:\/\/\S+/i)
    expect(output).not.toContain('check:check')
    expect(result.status, output).toBe(0)
    expect(result.stdout).toContain('vercel function ok')
  }, 90_000)
})
