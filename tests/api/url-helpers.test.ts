/** 화면에서 쓰는 주소 안전 검사 — javascript: 링크·열린 리다이렉트 차단 */
import { describe, expect, it } from 'vitest'
import { safeAdminPath, safeHttpUrl } from '../../src/lib/url'

describe('safeHttpUrl', () => {
  it('http(s) 주소만 링크로 허용한다', () => {
    expect(safeHttpUrl('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
    expect(safeHttpUrl('http://example.com')).toBe('http://example.com/')
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull()
    expect(safeHttpUrl('JaVaScRiPt:alert(1)')).toBeNull()
    expect(safeHttpUrl(' javascript:alert(1)')).toBeNull()
    expect(safeHttpUrl('data:text/html,<script>alert(1)</script>')).toBeNull()
    expect(safeHttpUrl('vbscript:msgbox(1)')).toBeNull()
    expect(safeHttpUrl('//evil.example/x')).toBeNull()
    expect(safeHttpUrl('not a url')).toBeNull()
    expect(safeHttpUrl('')).toBeNull()
    expect(safeHttpUrl(null)).toBeNull()
  })
})

describe('safeAdminPath', () => {
  it('콘솔 안 주소(/admin…)만 돌아갈 곳으로 받는다', () => {
    expect(safeAdminPath('/admin/requests?status=approved&q=포근')).toBe('/admin/requests?status=approved&q=포근')
    expect(safeAdminPath('/admin')).toBe('/admin')
    expect(safeAdminPath('https://evil.example')).toBe('/admin')
    expect(safeAdminPath('//evil.example')).toBe('/admin')
    expect(safeAdminPath('/\\evil.example')).toBe('/admin')
    expect(safeAdminPath('/apply')).toBe('/admin')
    expect(safeAdminPath('/admin/login')).toBe('/admin')
    expect(safeAdminPath(undefined)).toBe('/admin')
    expect(safeAdminPath(123)).toBe('/admin')
  })
})
