/**
 * 053-F06 CSV 수동 성과 조회 — "지정한 파일을 올리면 핵심 열이 조회되고, 형식 오류는 안내가 보인다"
 * Meta API 자동 연동은 하지 않습니다. 운영자가 내보낸 CSV 를 올리는 경로만 검증합니다.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { seedAll } from '../../server/seed'
import { decodeCp949, parseDateCell, parseNumberCell, parsePerformanceCsv } from '../../server/services/performance'
import { PERF_MAX_FILE_BYTES, PERF_TEMPLATE_HEADERS, isIsoDate, isSampleUpload, type CsvFormatErrorDetails } from '../../shared/performance'
import { createTestEnv, sampleRequest, type TestEnv } from '../helpers'

const BASE = '/api/admin/performance'

function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)))
}

function bytesOf(input: Uint8Array | string): Uint8Array<ArrayBuffer> {
  return typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input)
}

async function upload(env: TestEnv, input: Uint8Array | string, filename = 'performance.csv', campaignId?: number | string) {
  const fd = new FormData()
  fd.append('file', new Blob([bytesOf(input)], { type: 'text/csv' }), filename)
  if (campaignId !== undefined) fd.append('campaign_id', String(campaignId))
  return env.call('POST', `${BASE}/uploads`, fd)
}

function details(body: any): CsvFormatErrorDetails {
  expect(body.error.code).toBe('CSV_FORMAT_ERROR')
  return body.error.details as CsvFormatErrorDetails
}

async function uploadCount(env: TestEnv): Promise<number> {
  const list = await env.call('GET', `${BASE}/uploads`)
  return list.body.items.length
}

async function createCampaign(env: TestEnv): Promise<number> {
  await env.call('POST', '/api/public/requests', sampleRequest)
  const { body } = await env.call('POST', '/api/admin/requests/1/approve', {})
  return body.campaign_id as number
}

describe('053-F06 지정한 파일을 올리면 핵심 열이 조회된다', () => {
  it('Meta 광고 관리자(한국어, UTF-8 BOM) 내보내기 — 표준 열·합계·CTR/CPC/ROAS 가 계산된다', async () => {
    const env = createTestEnv()
    const res = await upload(env, fixture('f06-meta-ko-bom.csv'), 'meta_ko.csv')
    expect(res.status).toBe(201)
    const { upload: up, summary } = res.body
    expect(up.encoding).toBe('utf-8-bom')
    expect(up.filename).toBe('meta_ko.csv')
    expect(up.row_count).toBe(3)
    expect(up.columns).toEqual(['campaign', 'adset', 'ad', 'date_start', 'date_end', 'impressions', 'reach', 'clicks', 'spend', 'purchases', 'revenue'])
    expect(up.header_map['지출 금액 (KRW)']).toBe('spend')
    expect(up.header_map['클릭(전체)']).toBe('clicks')
    expect(up.header_map['링크 클릭']).toBeUndefined()
    // 경고: 모르는 열 3개, 같은 항목 열 2개, 맨 위 요약 행
    expect(up.warnings.join('\n')).toContain("인식하지 못한 열 3개는 조회에서 뺐어요: '결과', '결과 표시 도구', 'CPM(1,000회 노출당 비용) (KRW)'")
    expect(up.warnings.join('\n')).toContain("'클릭(전체)' 열을 쓰고 '링크 클릭' 열은 뺐어요")
    expect(up.warnings.join('\n')).toContain('요약(합계) 행으로 보이는 2행')

    expect(summary.totals).toEqual({ impressions: 100_000, reach: 60_000, clicks: 2_600, spend: 1_000_000, purchases: 40, revenue: 3_560_000 })
    expect(summary.computed.ctr).toBeCloseTo(0.026, 6)
    expect(summary.computed.cpc).toBeCloseTo(1_000_000 / 2_600, 6)
    expect(summary.computed.roas).toBeCloseTo(3.56, 6)
    expect(summary.computed.engagements).toBeNull()
    expect(summary.date_range).toEqual({ start: '2026-10-26', end: '2026-11-08' })

    const detail = await env.call('GET', `${BASE}/uploads/${up.id}`)
    expect(detail.status).toBe(200)
    expect(detail.body.rows).toHaveLength(3)
    expect(detail.body.rows.map((r: any) => r.row_index)).toEqual([3, 4, 5])
    expect(detail.body.rows[0]).toMatchObject({
      campaign_name: '호텔식 극세사 이불 시딩 캠페인',
      data: { ad: '@cozy.home 릴스 · 침실 연출', impressions: 50_000, clicks: 1_300, spend: 500_000, revenue: 1_602_000, date_start: '2026-10-26' },
    })
    const byCampaign = detail.body.summary.by_campaign
    expect(byCampaign.map((g: any) => [g.name, g.row_count])).toEqual([
      ['호텔식 극세사 이불 시딩 캠페인', 2],
      ['호텔식 극세사 이불 리타기팅', 1],
    ])
    expect(byCampaign[0].totals.spend).toBe(800_000)
    expect(byCampaign[0].computed.roas).toBeCloseTo(2_670_000 / 800_000, 6)
    expect(byCampaign[1].computed.ctr).toBeCloseTo(520 / 20_000, 6)
  })

  it('영어 머리글도 같은 표준 열로 읽고, "-"·빈 칸은 값 없음으로 둔다', async () => {
    const env = createTestEnv()
    const res = await upload(env, fixture('f06-meta-en.csv'), 'meta_en.csv')
    expect(res.status).toBe(201)
    expect(res.body.upload.encoding).toBe('utf-8')
    expect(res.body.upload.columns).toEqual(['campaign', 'adset', 'ad', 'date_start', 'date_end', 'impressions', 'reach', 'clicks', 'spend', 'purchases', 'revenue', 'views'])
    expect(res.body.upload.warnings).toEqual([])
    expect(res.body.summary.totals).toEqual({ impressions: 80_000, reach: 44_500, clicks: 1_500, spend: 700_000, purchases: 20, revenue: 640_000, views: 22_000 })
    expect(res.body.summary.computed.roas).toBeCloseTo(640_000 / 700_000, 6)
    const detail = await env.call('GET', `${BASE}/uploads/${res.body.upload.id}`)
    const last = detail.body.rows[2]
    expect(last.data.date_start).toBe('2026-11-08') // 11/8/2026
    expect(last.data.clicks).toBeUndefined() // "-"
    expect(detail.body.rows[1].data.views).toBeUndefined() // 빈 칸
  })

  it('한글 엑셀 기본(CP949) 파일도 확장 음절(똠·쌰·뷁)까지 깨지지 않게 읽는다', async () => {
    const env = createTestEnv()
    const res = await upload(env, fixture('f06-cp949.csv'), 'seeding_cp949.csv')
    expect(res.status).toBe(201)
    expect(res.body.upload.encoding).toBe('cp949')
    expect(res.body.upload.header_map).toMatchObject({ '캠페인 이름': 'campaign', 인플루언서: 'influencer', 게시일: 'date_start', 조회수: 'views' })
    const detail = await env.call('GET', `${BASE}/uploads/${res.body.upload.id}`)
    expect(detail.body.rows.map((r: any) => r.data.influencer)).toEqual(['똠이네 부엌', '쌰랄라 키친', '뷁 먹방'])
    expect(detail.body.rows[0].campaign_name).toBe('똠양꿍 밀키트 시딩')
    expect(detail.body.rows[0].data.date_start).toBe('2026-11-03') // "2026. 11. 3."
    expect(detail.body.summary.totals.views).toBe(26_000)
    expect(detail.body.summary.computed.engagements).toBe(830 + 41 + 120 + 18 + 512 + 22 + 64 + 9 + 301 + 15 + 40 + 6)

    // 짧은 CP949 바이트열(캠페인 이름,노출 / 똠양꿍 시딩,"1,000")
    const short = Uint8Array.from(Buffer.from('c4b7c6e4c0ce20c0ccb8a72cb3ebc3e20d0a8c63bee7b2e120bdc3b5f92c22312c303030220d0a', 'hex'))
    const parsed = parsePerformanceCsv(short)
    expect(parsed.encoding).toBe('cp949')
    expect(parsed.rows).toEqual([{ row_index: 2, campaign_name: '똠양꿍 시딩', data: { campaign: '똠양꿍 시딩', impressions: 1000 } }])
  })

  it('CP949 디코더는 한글 음절 11,172자를 모두 정확히 읽는다 (Node 기본 euc-kr 은 확장 음절을 깨뜨림)', () => {
    const parsed = parsePerformanceCsv(fixture('f06-cp949-hangul.csv'))
    const all = Array.from({ length: 0xd7a3 - 0xac00 + 1 }, (_, i) => String.fromCharCode(0xac00 + i)).join('')
    expect(parsed.encoding).toBe('cp949')
    expect(parsed.rows.map((r) => r.campaign_name).join('')).toBe(all)
    expect(decodeCp949(Uint8Array.from([0x8c, 0x63, 0xa2, 0xe6, 0x41])).text).toBe('똠€A')
    expect(decodeCp949(Uint8Array.from([0x81, 0x20])).invalid).toBe(1)
  })

  it('세미콜론·탭 구분 파일을 자동으로 알아본다', async () => {
    const env = createTestEnv()
    const semi = await upload(env, fixture('f06-semicolon.csv'), 'semicolon.csv')
    expect(semi.status).toBe(201)
    expect(semi.body.summary.totals).toEqual({ impressions: 20_000, clicks: 400, spend: 200_000 })
    expect(semi.body.summary.computed.ctr).toBeCloseTo(0.02, 6)
    expect(semi.body.summary.computed.cpc).toBeCloseTo(500, 6)
    expect(semi.body.summary.computed.roas).toBeNull() // 매출 열 없음

    const tab = await upload(env, fixture('f06-tab.csv'), 'tab.csv')
    expect(tab.status).toBe(201)
    expect(tab.body.upload.columns).toEqual(['campaign', 'ad', 'impressions', 'clicks', 'spend'])
    expect(tab.body.summary.totals).toEqual({ impressions: 25_100, clicks: 615, spend: 240_000 }) // "150,000원" · "₩90,000"
  })

  it('시딩 시트: 제목 줄과 합계 행을 건너뛰고, 읽지 못한 날짜·모르는 열은 경고로 남긴다', async () => {
    const env = createTestEnv()
    const res = await upload(env, fixture('f06-seeding-sheet.csv'), 'seeding.csv')
    expect(res.status).toBe(201)
    const w = res.body.upload.warnings.join('\n')
    expect(w).toContain('머리글 위의 1줄(제목·메모 등)은 건너뛰고 3행을 머리글로 읽었어요.')
    expect(w).toContain("인식하지 못한 열 1개는 조회에서 뺐어요: '메모'")
    expect(w).toContain('요약(합계) 행으로 보이는 6행')
    expect(w).toContain("'시작일' 열에서 날짜로 읽지 못한 값 1개는 원문 그대로 두었어요. (예: 5행 '11월 첫째 주')")
    const detail = await env.call('GET', `${BASE}/uploads/${res.body.upload.id}`)
    expect(detail.body.rows.map((r: any) => [r.row_index, r.data.date_start])).toEqual([
      [4, '2026-11-03'],
      [5, '11월 첫째 주'],
    ])
    expect(detail.body.summary.totals).toEqual({ views: 25_000, likes: 1_530, comments: 79 })
  })
})

describe('053-F06 형식 오류는 안내가 보인다 (422 CSV_FORMAT_ERROR, 아무것도 저장하지 않음)', () => {
  it('캠페인 이름 열이 없으면 필요한 열과 고칠 방법을 알려 준다', async () => {
    const env = createTestEnv()
    const res = await upload(env, fixture('f06-missing-campaign.csv'))
    expect(res.status).toBe(422)
    expect(res.body.error.message).toContain("'캠페인 이름' 열을 찾지 못했어요")
    const d = details(res.body)
    expect(d.errors[0]).toMatchObject({ column: '캠페인 이름' })
    expect(d.expected_columns.required).toEqual(['캠페인 이름'])
    expect(d.expected_columns.metrics).toContain('노출')
    expect(d.expected_columns.metrics).toContain('지출 금액 (KRW)')
    expect(d.guidance.some((g) => g.includes('파일에서 읽은 머리글(1행): 광고 이름, 노출, 클릭'))).toBe(true)
    expect(d.detected?.header_row).toBe(1)
    expect(d.guidance.some((g) => g.includes('CSV UTF-8(쉼표로 분리)'))).toBe(true)
    expect(d.detected).toMatchObject({ encoding: 'utf-8', delimiter: ',' })
    expect(await uploadCount(env)).toBe(0)
  })

  it('성과 숫자 열이 없으면 거절한다', async () => {
    const env = createTestEnv()
    const res = await upload(env, fixture('f06-no-metric.csv'))
    expect(res.status).toBe(422)
    expect(res.body.error.message).toContain('성과 숫자 열을 찾지 못했어요')
    expect(details(res.body).errors).toHaveLength(1)
    expect(await uploadCount(env)).toBe(0)
  })

  it('숫자가 아닌 값은 CSV 행 번호(머리글 = 1행)와 열 이름으로 알려 준다', async () => {
    const env = createTestEnv()
    const res = await upload(env, fixture('f06-bad-number.csv'))
    expect(res.status).toBe(422)
    expect(res.body.error.message).toContain('형식 오류 3건')
    const d = details(res.body)
    expect(d.errors).toEqual([
      { row: 3, column: '노출', message: "숫자로 읽을 수 없는 값이에요: '약 3천'" },
      { row: 4, column: '클릭', message: "숫자로 읽을 수 없는 값이에요: '많음'" },
      { row: 4, column: '지출 금액', message: "숫자로 읽을 수 없는 값이에요: '1,5'" },
    ])
    expect(d.error_count).toBe(3)
    expect(d.more).toBe(0)
    expect(d.guidance[0]).toContain('숫자 칸에는 0 이상의 숫자만')
    expect(await uploadCount(env)).toBe(0)
  })

  it('오류가 20건을 넘으면 20건만 싣고 "외 N건"으로 센다 — 캠페인 이름이 빈 행도 오류', async () => {
    const env = createTestEnv()
    const lines = ['캠페인 이름,노출']
    for (let i = 0; i < 25; i++) lines.push(`캠페인 A,값${i}`)
    lines.push(',100')
    const res = await upload(env, lines.join('\n'))
    expect(res.status).toBe(422)
    const d = details(res.body)
    expect(d.error_count).toBe(26)
    expect(d.errors).toHaveLength(20)
    expect(d.more).toBe(6)
    expect(d.errors[0]).toMatchObject({ row: 2, column: '노출' })
    expect(res.body.error.message).toContain('외 6건')
  })

  it('값이 머리글보다 많은 칸으로 밀리면(따옴표 없는 쉼표) 행 번호와 함께 알려 준다', async () => {
    const env = createTestEnv()
    const res = await upload(env, '캠페인 이름,노출,클릭\n캠페인 A,1000,20\n캠페인 A,1,234,30\n')
    expect(res.status).toBe(422)
    const d = details(res.body)
    expect(d.errors).toEqual([{ row: 3, message: expect.stringContaining('값이 4칸으로 머리글(3칸)보다 많아요') }])
    expect(d.guidance.some((g) => g.includes('큰따옴표'))).toBe(true)
  })

  it('엑셀(xlsx·xls) 파일은 CSV 로 저장하는 방법과 함께 거절한다', async () => {
    const env = createTestEnv()
    const xlsx = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00, ...new Array(64).fill(0)])
    const res = await upload(env, xlsx, '성과.xlsx')
    expect(res.status).toBe(422)
    expect(res.body.error.message).toBe("엑셀 파일은 올릴 수 없어요. 엑셀에서 'CSV UTF-8(쉼표로 분리)'로 저장해 올려 주세요.")
    expect(details(res.body).guidance.some((g) => g.includes('[다른 이름으로 저장]'))).toBe(true)

    const xls = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(64).fill(0)])
    const old = await upload(env, xls, '성과.csv') // 확장자를 바꿔도 내용으로 알아봅니다
    expect(old.status).toBe(422)
    expect(old.body.error.message).toContain('엑셀 파일은 올릴 수 없어요')
    expect(await uploadCount(env)).toBe(0)
  })

  it('빈 파일·머리글만 있는 파일은 거절한다', async () => {
    const env = createTestEnv()
    const empty = await upload(env, new Uint8Array(0))
    expect(empty.status).toBe(422)
    expect(empty.body.error.message).toContain('빈 파일이에요')
    const blank = await upload(env, '﻿\r\n \r\n')
    expect(blank.body.error.message).toContain('빈 파일이에요')
    const headerOnly = await upload(env, '캠페인 이름,노출,클릭\r\n\r\n')
    expect(headerOnly.status).toBe(422)
    expect(headerOnly.body.error.message).toContain('데이터 행이 없어요')
    expect(await uploadCount(env)).toBe(0)
  })

  it('데이터 행이 10,000개를 넘으면 거절한다', async () => {
    const env = createTestEnv()
    const rows = ['캠페인 이름,노출']
    for (let i = 0; i < 10_001; i++) rows.push(`캠페인 ${i % 7},${i}`)
    const res = await upload(env, rows.join('\n'))
    expect(res.status).toBe(422)
    expect(res.body.error.message).toContain('데이터 행이 너무 많아요(10,001행)')
    expect(details(res.body).guidance[0]).toContain('1만 행 이하')
    // 딱 10,000행은 통과
    const ok = await upload(env, rows.slice(0, 10_001).join('\n'))
    expect(ok.status).toBe(201)
    expect(ok.body.upload.row_count).toBe(10_000)
  })

  it('5MB 를 넘는 파일은 413 과 한국어 안내를 돌려준다', async () => {
    const env = createTestEnv()
    const big = new Uint8Array(5 * 1024 * 1024 + 10).fill(0x61)
    const res = await upload(env, big, 'big.csv')
    expect(res.status).toBe(413)
    expect(res.body.error.code).toBe('FILE_TOO_LARGE')
    expect(res.body.error.message).toContain('5MB 이하의 CSV만')
    // 한도를 조금만 넘어도 '5.0MB'가 아니라 넘었다는 게 보이게 올림해서 보여 줍니다 (5MB + 10B → 5.01MB)
    expect(res.body.error.message).toContain('올린 파일 5.01MB')
    // 본문 크기 제한(hono/body-limit)에 먼저 걸리는 더 큰 파일도 같은 한국어 안내
    const huge = await upload(env, new Uint8Array(6 * 1024 * 1024).fill(0x61), 'huge.csv')
    expect(huge.status).toBe(413)
    expect(huge.body.error.code).toBe('FILE_TOO_LARGE')
    expect(huge.body.error.message).toContain('5MB 이하의 CSV만')
    expect(await uploadCount(env)).toBe(0)
  })

  it('파일 없이 보내거나 multipart 가 아니면 실패 사유를 돌려준다', async () => {
    const env = createTestEnv()
    const noFile = await env.call('POST', `${BASE}/uploads`, new FormData())
    expect(noFile.status).toBe(422)
    expect(noFile.body.error.fields.file).toBe('올릴 CSV 파일을 선택해 주세요.')
    const json = await env.call('POST', `${BASE}/uploads`, { file: 'x' })
    expect(json.status).toBe(400)
    expect(json.body.error.message).toContain('multipart/form-data')
    const badCampaign = await upload(env, fixture('f06-semicolon.csv'), 'a.csv', 999)
    expect(badCampaign.status).toBe(422)
    expect(badCampaign.body.error.fields.campaign_id).toContain('캠페인을 찾을 수 없어요')
  })
})

describe('053-F06 업로드 관리 — 캠페인 연결·목록·삭제·템플릿', () => {
  it('캠페인에 연결해 올리면 캠페인별 목록에 나오고, 연결 변경·해제·삭제가 기록된다', async () => {
    const env = createTestEnv()
    const campaignId = await createCampaign(env)
    const linked = await upload(env, fixture('f06-meta-ko-bom.csv'), 'linked.csv', campaignId)
    expect(linked.status).toBe(201)
    expect(linked.body.upload.campaign_id).toBe(campaignId)
    expect(linked.body.upload.campaign_name).toBe('테스트 수분크림 시딩 캠페인')
    const loose = await upload(env, fixture('f06-meta-en.csv'), 'loose.csv')
    expect(loose.body.upload.campaign_id).toBeNull()

    const all = await env.call('GET', `${BASE}/uploads`)
    expect(all.body.items.map((u: any) => u.filename).sort()).toEqual(['linked.csv', 'loose.csv'])
    const mine = await env.call('GET', `${BASE}/uploads?campaign_id=${campaignId}`)
    expect(mine.body.items).toHaveLength(1)
    const item = mine.body.items[0]
    expect(item.filename).toBe('linked.csv')
    expect(item.totals).toEqual({ impressions: 100_000, reach: 60_000, clicks: 2_600, spend: 1_000_000, purchases: 40, revenue: 3_560_000 })
    expect(item.computed.roas).toBeCloseTo(3.56, 6)
    expect(item.date_range).toEqual({ start: '2026-10-26', end: '2026-11-08' })

    // 연결 변경 → 해제
    const link = await env.call('PATCH', `${BASE}/uploads/${loose.body.upload.id}`, { campaign_id: campaignId })
    expect(link.status).toBe(200)
    expect(link.body.upload.campaign_id).toBe(campaignId)
    expect((await env.call('GET', `${BASE}/uploads?campaign_id=${campaignId}`)).body.items).toHaveLength(2)
    const unlink = await env.call('PATCH', `${BASE}/uploads/${loose.body.upload.id}`, { campaign_id: null })
    expect(unlink.body.upload.campaign_id).toBeNull()
    expect(unlink.body.upload.campaign_name).toBeNull()
    const missing = await env.call('PATCH', `${BASE}/uploads/${loose.body.upload.id}`, { campaign_id: 999 })
    expect(missing.status).toBe(422)
    const noBody = await env.call('PATCH', `${BASE}/uploads/${loose.body.upload.id}`, {})
    expect(noBody.status).toBe(422)
    expect(noBody.body.error.message).toContain('연결할 캠페인을 선택해 주세요')

    // 삭제 → 행까지 사라짐
    const del = await env.call('DELETE', `${BASE}/uploads/${linked.body.upload.id}`)
    expect(del.status).toBe(200)
    expect((await env.call('GET', `${BASE}/uploads/${linked.body.upload.id}`)).status).toBe(404)
    const left = env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM performance_rows WHERE upload_id = ?', [linked.body.upload.id])
    expect(left?.n).toBe(0)
    expect((await env.call('DELETE', `${BASE}/uploads/${linked.body.upload.id}`)).status).toBe(404)

    const actions = env.ctx.db
      .all<{ action: string; message: string }>("SELECT action, message FROM activity_log WHERE entity_type = 'performance_upload' ORDER BY id")
      .map((a) => a.action)
    expect(actions).toEqual(['performance.uploaded', 'performance.uploaded', 'performance.linked', 'performance.unlinked', 'performance.deleted'])
    const first = env.ctx.db.get<{ message: string }>("SELECT message FROM activity_log WHERE action = 'performance.uploaded' ORDER BY id LIMIT 1")
    expect(first?.message).toBe("성과 CSV 'linked.csv'를 올렸어요(3행, 캠페인 '테스트 수분크림 시딩 캠페인' 연결)")
  })

  it('템플릿은 UTF-8 BOM·한국어 머리글·예시 2행이고, 그대로 올리면 통과한다', async () => {
    const env = createTestEnv()
    const res = await env.app.request(`${BASE}/template.csv`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/csv')
    const disposition = res.headers.get('content-disposition') ?? ''
    expect(disposition).toContain('attachment')
    expect(disposition).toContain('filename="simfle_performance_template.csv"')
    expect(decodeURIComponent(disposition.split("filename*=UTF-8''")[1])).toBe('simfle_성과_템플릿.csv')
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const text = new TextDecoder().decode(bytes) // BOM 은 TextDecoder 가 떼어 냅니다
    const lines = text.trim().split('\r\n')
    expect(lines).toHaveLength(3)
    expect(lines[0].split(',')).toEqual([...PERF_TEMPLATE_HEADERS])
    expect(lines[0]).toContain('캠페인 이름')

    const back = await upload(env, bytes, 'simfle_성과_템플릿.csv')
    expect(back.status).toBe(201)
    expect(back.body.upload.warnings).toEqual([])
    expect(back.body.upload.columns).toHaveLength(17)
    expect(back.body.upload.filename).toBe('simfle_성과_템플릿.csv')
  })

  it('샘플 데이터: seedAll 이 포근홈 캠페인에 연결된 샘플 업로드(샘플_ 파일 이름)를 만든다', async () => {
    const env = createTestEnv()
    await seedAll(env.ctx)
    const list = await env.call('GET', `${BASE}/uploads`)
    expect(list.body.items).toHaveLength(1)
    const sample = list.body.items[0]
    expect(sample.filename).toBe('샘플_메타광고_성과.csv')
    expect(sample.uploaded_by).toBe('시스템')
    expect(sample.campaign_name).toBe('호텔식 극세사 이불 시딩 캠페인')
    expect(sample.row_count).toBe(12)
    expect(sample.totals.spend).toBeGreaterThan(0)
    expect(sample.computed.roas).toBeGreaterThan(1)
    expect(sample.warnings.length).toBeGreaterThan(0) // 모르는 열·같은 항목 열 경고를 보여 주는 예시
    const detail = await env.call('GET', `${BASE}/uploads/${sample.id}`)
    expect(detail.body.summary.by_campaign.map((g: any) => g.name)).toEqual(['호텔식 극세사 이불 시딩 캠페인', '호텔식 극세사 이불 리타기팅'])
  })

  it('없는 업로드는 404, 잘못된 id 는 400', async () => {
    const env = createTestEnv()
    const res = await env.call('GET', `${BASE}/uploads/77`)
    expect(res.status).toBe(404)
    expect(res.body.error.message).toContain('성과 업로드를 찾을 수 없어요')
    expect((await env.call('GET', `${BASE}/uploads/abc`)).status).toBe(400)
  })
})

describe('053-F06 값 읽기 규칙', () => {
  it('숫자 칸: 쉼표·공백·₩·원·만/억 표기를 받고, "-"·빈 칸은 값 없음 — %·음수·1,000조 이상은 거절', () => {
    const cases: Array<[string, number | null | 'error']> = [
      ['1,234', 1234],
      [' 12 000 ', 12000],
      ['₩12,000', 12000],
      ['￦12,000', 12000],
      ['12,000원', 12000],
      ['1.2만', 12000],
      ['2억', 200_000_000],
      ['1,234회', 1234],
      ['1.23E+05', 123000],
      ['-', null],
      ['', null],
      ['N/A', null],
      ['1,5', 'error'],
      ['12,34,567', 'error'],
      ['abc', 'error'],
      ['약 3천', 'error'],
    ]
    for (const [input, expected] of cases) {
      const r = parseNumberCell(input)
      if (expected === 'error') expect(r.ok, input).toBe(false)
      else expect(r, input).toEqual({ ok: true, value: expected })
    }
    // 성과 숫자는 0 이상의 횟수·금액 — 비율(%)·음수·1,000조 이상은 이유와 함께 거절합니다(조용히 더하면 CTR·CPC·ROAS 가 틀어짐).
    const problems: Array<[string, string]> = [
      ['3.5%', 'percent'],
      ['-50,000', 'negative'],
      ['−1,000', 'negative'], // 유니코드 빼기 기호
      ['9000000000000000000', 'too_large'],
      ['1.23E+30', 'too_large'],
      ['1e400', 'too_large'],
      ['=SUM(1,2)', 'format'],
      ['@100', 'format'],
    ]
    for (const [input, problem] of problems) expect(parseNumberCell(input), input).toEqual({ ok: false, problem })
    expect(parseNumberCell('-0')).toEqual({ ok: true, value: 0 })
    expect(parseNumberCell('+100')).toEqual({ ok: true, value: 100 })
    expect(parseNumberCell('999,999,999,999,999')).toEqual({ ok: true, value: 999_999_999_999_999 })
  })

  it('날짜 칸: 여러 표기를 YYYY-MM-DD 로 맞추고, 없는 날짜는 읽지 않는다', () => {
    expect(parseDateCell('2026-11-01')).toBe('2026-11-01')
    expect(parseDateCell('2026/11/1')).toBe('2026-11-01')
    expect(parseDateCell('2026. 11. 1.')).toBe('2026-11-01')
    expect(parseDateCell('2026년 11월 1일')).toBe('2026-11-01')
    expect(parseDateCell('2026.11.01(토)')).toBe('2026-11-01')
    expect(parseDateCell('20261101')).toBe('2026-11-01')
    expect(parseDateCell('11/1/2026')).toBe('2026-11-01')
    expect(parseDateCell('46327')).toBe('2026-11-01') // 엑셀 날짜 일련번호
    expect(parseDateCell('2026-02-30')).toBeNull()
    expect(parseDateCell('11월 첫째 주')).toBeNull()
    // 영어 월 이름 (영문 엑셀이 다시 저장한 Meta 영어 내보내기)
    expect(parseDateCell('Nov 1, 2026')).toBe('2026-11-01')
    expect(parseDateCell('November 1 2026')).toBe('2026-11-01')
    expect(parseDateCell('1-Nov-26')).toBe('2026-11-01')
    expect(parseDateCell('1 Sept 2026')).toBe('2026-09-01')
    expect(parseDateCell('Mon 1, 2026')).toBeNull()
  })

  it('머리글은 공백·대소문자·따옴표·단위 표기 차이를 무시하고, 원화가 아닌 금액 열은 읽지 않는다', () => {
    const csv = '"  캠페인이름 ",IMPRESSIONS,노출(회),Amount spent (USD),지출 금액(원)\nA,10,99,5,"1,000"\n'
    const parsed = parsePerformanceCsv(new TextEncoder().encode(csv))
    expect(parsed.columns).toEqual(['campaign', 'impressions', 'spend'])
    // 같은 항목 열이 둘이면 앞쪽 별칭('노출')으로 읽히는 열이 이깁니다.
    expect(parsed.rows[0].data).toEqual({ campaign: 'A', impressions: 99, spend: 1000 })
    expect(parsed.header_map).toEqual({ 캠페인이름: 'campaign', '노출(회)': 'impressions', '지출 금액(원)': 'spend' })
    const w = parsed.warnings.join('\n')
    expect(w).toContain("원화(KRW)가 아닌 금액 열 1개는 조회에서 뺐어요: 'Amount spent (USD)'")
    expect(w).toContain("'노출(회)' 열을 쓰고 'IMPRESSIONS' 열은 뺐어요")
  })
})

describe('053-F06 QA 회귀 — 실제 내보내기 파일·경계값·두 탭', () => {
  const enc = (text: string) => new TextEncoder().encode(text)

  it('한국어 Meta 내보내기(결과 유형·결과·결과당 비용·맨 위 요약 행): 합계·CTR·CPC·ROAS 가 손 계산과 같다', async () => {
    const env = createTestEnv()
    const res = await upload(env, fixture('f06-meta-ko-full.csv'), 'meta_full.csv')
    expect(res.status).toBe(201)
    const { upload: up, summary } = res.body
    expect(up.row_count).toBe(4)
    expect(up.header_map).toMatchObject({ '보고 시작': 'date_start', '보고 종료': 'date_end', '클릭(전체)': 'clicks', '지출 금액 (KRW)': 'spend', '구매 전환값': 'revenue' })
    // '결과당 비용'은 지출('비용') 열로 오인하지 않고 모르는 열로 빠집니다.
    expect(Object.values(up.header_map).filter((k) => k === 'spend')).toHaveLength(1)
    expect(up.warnings.join('\n')).toContain("'결과 유형', '결과', '결과 표시 도구', '빈도', '결과당 비용'")
    expect(up.warnings.join('\n')).toContain('요약(합계) 행으로 보이는 2행')
    // 손 계산: 노출 52,400+41,800+14,800+11,200 · 클릭(전체) 1,310+1,004+503+347 · 지출 300,000+200,000+140,000+98,000
    expect(summary.totals).toEqual({ impressions: 120_200, reach: 66_000, clicks: 3_164, spend: 738_000, purchases: 25, revenue: 2_225_000 })
    expect(summary.computed.ctr).toBeCloseTo(3_164 / 120_200, 10) // 2.63%
    expect(summary.computed.cpc).toBeCloseTo(738_000 / 3_164, 10) // 233원
    expect(summary.computed.roas).toBeCloseTo(2_225_000 / 738_000, 10) // 301%
    const [seeding, retarget] = summary.by_campaign
    expect(seeding).toMatchObject({ name: '겨울 이불 시딩', row_count: 2, totals: { impressions: 94_200, clicks: 2_314, spend: 500_000, revenue: 1_780_000 } })
    expect(seeding.computed.roas).toBeCloseTo(3.56, 10)
    expect(retarget.totals).toEqual({ impressions: 26_000, reach: 16_000, clicks: 850, spend: 238_000, purchases: 5, revenue: 445_000 })
    expect(retarget.computed.cpc).toBeCloseTo(280, 10)
  })

  it('엑셀 "유니코드 텍스트"(UTF-16 LE·탭·따옴표 없는 1,310)를 탭 구분으로 읽는다 — BOM 이 없어도', async () => {
    const env = createTestEnv()
    const bytes = fixture('f06-unicode-text-utf16le.txt')
    expect([...bytes.slice(0, 2)]).toEqual([0xff, 0xfe])
    const res = await upload(env, bytes, '성과.txt')
    expect(res.status).toBe(201)
    expect(res.body.upload.encoding).toBe('utf-16le')
    expect(res.body.summary.totals).toMatchObject({ impressions: 120_200, clicks: 3_164, spend: 738_000, revenue: 2_225_000 })
    expect(parsePerformanceCsv(bytes).delimiter).toBe('\t')
    const noBom = parsePerformanceCsv(bytes.slice(2))
    expect(noBom).toMatchObject({ encoding: 'utf-16le', delimiter: '\t' })
    expect(noBom.rows).toHaveLength(4)
    // UTF-8 이어도: 탭 구분 + 따옴표 없는 쉼표 숫자 + 끝 줄바꿈이면 칸 수만 보는 자동 판별은 쉼표를 고릅니다.
    const tsv = [
      '캠페인 이름\t광고 이름\t보고 시작\t보고 종료\t노출\t도달\t클릭\t지출 금액\t구매\t구매 전환값',
      'A\t@a\t2026-11-01\t2026-11-07\t52,400\t30000\t700\t300,000\t12\t1068000',
      'B\t@b\t2026-11-01\t2026-11-07\t41,800\t20000\t520\t200,000\t8\t712000',
    ].join('\r\n')
    const parsed = parsePerformanceCsv(enc(`${tsv}\r\n`))
    expect(parsed.delimiter).toBe('\t')
    expect(parsed.rows.map((r) => r.data.spend)).toEqual([300_000, 200_000])
  })

  it('합계·요약 행 이름(총합계·계·"캠페인 2개의 결과"·Results from…)과 엑셀 부분합("… 요약")은 빼서 두 번 더하지 않는다', async () => {
    const env = createTestEnv()
    const sub = await upload(env, fixture('f06-excel-subtotal.csv'), 'subtotal.csv')
    expect(sub.status).toBe(201)
    expect(sub.body.upload.row_count).toBe(3)
    expect(sub.body.summary.totals).toEqual({ impressions: 109_000, clicks: 2_817, spend: 640_000 })
    expect(sub.body.summary.by_campaign.map((g: any) => g.name)).toEqual(['겨울 이불 시딩', '겨울 이불 리타기팅'])
    expect(sub.body.upload.warnings.join('\n')).toContain('요약(합계) 행으로 보이는 4, 6, 7행은 중복 합산을 막으려고 뺐어요.')
    for (const label of ['총합계', '총 합계', '계', '합계 (2건)', 'Grand Total', '캠페인 2개의 결과', 'Results from 2 campaigns']) {
      const parsed = parsePerformanceCsv(enc(`캠페인 이름,노출,클릭\nA,100,1\nB,200,2\n${label},300,3\n`))
      expect(parsed.rows.map((r) => r.campaign_name), label).toEqual(['A', 'B'])
    }
    // 비슷하지만 합계가 아닌 이름은 그대로 둡니다.
    for (const name of ['계약 캠페인', '합계금액 이벤트', 'Total Care 크림']) {
      expect(parsePerformanceCsv(enc(`캠페인 이름,노출\n${name},100\nB,200\n`)).rows, name).toHaveLength(2)
    }
    // '… 요약'이어도 캠페인이 채워진 실제 광고(요약 편집본)는 부분합이 아닙니다.
    const recap = parsePerformanceCsv(enc('캠페인 이름,광고 이름,노출\n겨울 이불 시딩,겨울 이불,100\n겨울 이불 시딩,겨울 이불 요약,50\n'))
    expect(recap.rows.map((r) => r.data.ad)).toEqual(['겨울 이불', '겨울 이불 요약'])
    // 캠페인 칸이 빈 합계 행의 이름이 다른 열(보고 시작)에 있어도 빼고, 그 칸 때문에 날짜 경고를 남기지 않습니다.
    const dateCol = parsePerformanceCsv(enc('보고 시작,캠페인 이름,노출\n2026-11-01,A,100\n합계,,999\n'))
    expect(dateCol.rows).toHaveLength(1)
    expect(dateCol.warnings.join('\n')).not.toContain('날짜로 읽지 못한')
  })

  it('1만 행 + 합계 행은 받고(합계 행은 행 수에 넣지 않음), 실제 1만 1행은 거절한다', async () => {
    const env = createTestEnv()
    const lines = ['캠페인 이름,노출']
    let sum = 0
    for (let i = 0; i < 10_000; i++) {
      lines.push(`캠페인 ${i % 7},${i}`)
      sum += i
    }
    const ok = await upload(env, [...lines, `합계,${sum}`].join('\n'))
    expect(ok.status).toBe(201)
    expect(ok.body.upload.row_count).toBe(10_000)
    expect(ok.body.summary.totals.impressions).toBe(sum)
    const over = await upload(env, [...lines, '캠페인 X,1'].join('\n'))
    expect(over.status).toBe(422)
    expect(over.body.error.message).toContain('데이터 행이 너무 많아요(10,001행)')
  })

  it('딱 5MB 는 받고, 1바이트만 넘어도 413 과 "5.01MB" 안내', async () => {
    const env = createTestEnv()
    const sized = (size: number) => {
      const head = '캠페인 이름,노출,메모\n'
      const line = `A,1,${'x'.repeat(700)}\n`
      const n = Math.floor((size - enc(head).length) / line.length) - 1
      const body = head + line.repeat(n)
      const last = `B,2,${'y'.repeat(size - enc(body).length - 5)}\n`
      const out = enc(body + last)
      expect(out.length).toBe(size)
      return out
    }
    const exact = await upload(env, sized(PERF_MAX_FILE_BYTES), 'exact.csv')
    expect(exact.status).toBe(201)
    expect(exact.body.summary.totals.impressions).toBe(exact.body.upload.row_count + 1)
    const over = await upload(env, sized(PERF_MAX_FILE_BYTES + 1), 'over.csv')
    expect(over.status).toBe(413)
    expect(over.body.error.message).toContain('올린 파일 5.01MB')
  })

  it('아주 큰 값은 형식 오류로 거절하고, 예전에 저장된 큰 값이 있어도 업로드 목록은 깨지지 않는다 (SQLite SUM 넘침 → TOTAL)', async () => {
    const env = createTestEnv()
    const big = await upload(env, '캠페인 이름,노출\nA,9000000000000000000\nB,9000000000000000000\n')
    expect(big.status).toBe(422)
    expect(details(big.body).errors[0]).toEqual({ row: 2, column: '노출', message: "값이 너무 커요: '9000000000000000000'" })
    expect(details(big.body).guidance[0]).toContain('1,000조 이상')
    // 고치기 전에 저장된 값: 64비트 정수 두 개의 합이 넘쳐 GET /uploads 가 500 이 되던 데이터
    const legacy = await upload(env, '캠페인 이름,노출\nA,1\nB,2\n', 'legacy.csv')
    env.ctx.db.run('UPDATE performance_rows SET data = ? WHERE upload_id = ?', [JSON.stringify({ campaign: 'A', impressions: 9e18 }), legacy.body.upload.id])
    // 이전 버전에서 올린 업로드에는 저장된 요약(summary)이 없습니다 → 목록이 행에서 다시 계산합니다.
    env.ctx.db.run('UPDATE performance_uploads SET summary = NULL WHERE id = ?', [legacy.body.upload.id])
    const list = await env.call('GET', `${BASE}/uploads`)
    expect(list.status).toBe(200)
    expect(list.body.items[0].totals.impressions).toBe(1.8e19)
  })

  it('음수·퍼센트(%) 값은 행·열과 이유를 알려 주며 거절한다', async () => {
    const env = createTestEnv()
    const res = await upload(env, '캠페인 이름,노출,클릭,지출 금액\nA,1000,-10,"-50,000"\nB,2000,2.5%,12%\n')
    expect(res.status).toBe(422)
    const d = details(res.body)
    expect(d.errors).toEqual([
      { row: 2, column: '클릭', message: "음수는 넣을 수 없어요: '-10'" },
      { row: 2, column: '지출 금액', message: "음수는 넣을 수 없어요: '-50,000'" },
      { row: 3, column: '클릭', message: "퍼센트(%) 값은 이 열에 넣을 수 없어요: '2.5%'" },
      { row: 3, column: '지출 금액', message: "퍼센트(%) 값은 이 열에 넣을 수 없어요: '12%'" },
    ])
    expect(d.guidance.some((g) => g.includes('0 이상이어야'))).toBe(true)
    expect(d.guidance.some((g) => g.includes('비율(%) 열은 올리지 않아도'))).toBe(true)
    expect(await uploadCount(env)).toBe(0)
  })

  it('없는 날짜(2026-13-01·2026-02-29)는 원문으로 남기되 기간 계산에서는 뺀다 — 상세·목록 모두', async () => {
    const env = createTestEnv()
    const res = await upload(env, '캠페인 이름,보고 시작,보고 종료,노출\nA,2026-11-01,2026-13-01,1\nA,2026-02-29,2026-11-07,1\n')
    expect(res.status).toBe(201)
    expect(res.body.summary.date_range).toEqual({ start: '2026-11-01', end: '2026-11-07' })
    expect(res.body.upload.warnings.join('\n')).toContain("날짜로 읽지 못한 값 1개는 원문 그대로 두었어요. (예: 2행 '2026-13-01')")
    const list = await env.call('GET', `${BASE}/uploads`)
    expect(list.body.items[0].date_range).toEqual({ start: '2026-11-01', end: '2026-11-07' })
    expect(isIsoDate('2024-02-29')).toBe(true)
    expect(isIsoDate('2026-02-29')).toBe(false)
    expect(isIsoDate('2026-13-01')).toBe(false)
  })

  it('같은 이름의 머리글이 여러 개면 열 문자(B열)로 구분해 알려 준다', () => {
    const parsed = parsePerformanceCsv(enc('캠페인 이름,노출,클릭,노출,메모,메모\nA,100,5,999,x,y\n'))
    expect(parsed.rows[0].data.impressions).toBe(100)
    const w = parsed.warnings.join('\n')
    expect(w).toContain("'노출'(B열) 열을 쓰고 '노출'(D열) 열은 뺐어요")
    expect(w).toContain("인식하지 못한 열 2개는 조회에서 뺐어요: '메모'(E열), '메모'(F열)")
  })

  it('머리글 위 메모 줄에 "캠페인" 칸이 있거나 머리글이 11줄 아래에 있어도 진짜 머리글을 찾고, 오류에는 머리글 행 번호를 싣는다', async () => {
    const kv = parsePerformanceCsv(enc('캠페인,전체\n기간,2026-11-01 ~ 2026-11-07\n\n캠페인 이름,노출,클릭\nA,1000,10\n'))
    expect(kv.rows).toEqual([{ row_index: 5, campaign_name: 'A', data: { campaign: 'A', impressions: 1000, clicks: 10 } }])
    expect(kv.warnings[0]).toBe('머리글 위의 2줄(제목·메모 등)은 건너뛰고 4행을 머리글로 읽었어요.')
    const deep = parsePerformanceCsv(enc(`${'보고서 제목\n'.repeat(11)}캠페인 이름,노출\nA,1\n`))
    expect(deep.rows[0].row_index).toBe(13)
    const env = createTestEnv()
    const err = await upload(env, '보고서\n\n광고 이름,노출\n@a,1\n')
    expect(err.status).toBe(422)
    const d = details(err.body)
    expect(d.detected?.header_row).toBe(3)
    expect(d.guidance.some((g) => g.includes('파일에서 읽은 머리글(3행): 광고 이름, 노출'))).toBe(true)
  })

  it('JSON 파일은 CSV 가 아니라고 바로 알려 준다', async () => {
    const env = createTestEnv()
    const res = await upload(env, '[{"campaign":"A","impressions":1}]', 'export.json')
    expect(res.status).toBe(422)
    expect(res.body.error.message).toContain('JSON 파일은 올릴 수 없어요')
  })

  it('운영자가 올린 파일은 이름이 "샘플"로 시작해도 샘플(데모)로 표시하지 않는다', async () => {
    expect(isSampleUpload({ filename: '샘플_메타광고_성과.csv', uploaded_by: '시스템' })).toBe(true)
    expect(isSampleUpload({ filename: '샘플_메타광고_성과.csv', uploaded_by: '운영자' })).toBe(false)
    expect(isSampleUpload({ filename: '샘플 신청 캠페인 성과.csv', uploaded_by: '운영자' })).toBe(false)
    const env = createTestEnv()
    const res = await upload(env, '캠페인 이름,노출\n샘플 신청 캠페인,1000\n', '샘플_신청 캠페인 성과.csv')
    expect(res.body.upload.uploaded_by).toBe('운영자')
    expect(isSampleUpload(res.body.upload)).toBe(false)
  })

  it('다른 탭에서 연결을 바꾼 뒤 낡은 화면에서 바꾸면 409 LINK_CHANGED 로 알려 주고 덮어쓰지 않는다', async () => {
    const env = createTestEnv()
    const first = await createCampaign(env)
    await env.call('POST', '/api/public/requests', { ...sampleRequest, product_name: '두 번째 크림', email: 'second@test-brand.example.com' })
    const second = (await env.call('POST', '/api/admin/requests/2/approve', {})).body.campaign_id as number
    expect(second).toBeGreaterThan(first)
    const up = (await upload(env, fixture('f06-semicolon.csv'), 'link.csv')).body.upload
    // 탭 A: '연결 안 함'을 보고 첫 캠페인에 연결
    expect((await env.call('PATCH', `${BASE}/uploads/${up.id}`, { campaign_id: first, expected_campaign_id: null })).status).toBe(200)
    // 탭 B: 아직 '연결 안 함'을 보고 있는 채로 두 번째 캠페인을 고름 → 409, 연결은 그대로
    const stale = await env.call('PATCH', `${BASE}/uploads/${up.id}`, { campaign_id: second, expected_campaign_id: null })
    expect(stale.status).toBe(409)
    expect(stale.body.error.code).toBe('LINK_CHANGED')
    expect(stale.body.error.message).toContain("지금: 캠페인 '테스트 수분크림 시딩 캠페인'에 연결됨")
    expect(stale.body.error.details).toMatchObject({ campaign_id: first })
    expect((await env.call('GET', `${BASE}/uploads/${up.id}`)).body.upload.campaign_id).toBe(first)
    // 이미 원하는 상태면 낡은 화면이어도 성공(같은 요청을 두 번 보내도 안전)
    expect((await env.call('PATCH', `${BASE}/uploads/${up.id}`, { campaign_id: first, expected_campaign_id: null })).status).toBe(200)
    // 최신 상태를 보고 다시 고르면 성공 · expected 를 보내지 않는 호출은 확인 없이 바꿈
    expect((await env.call('PATCH', `${BASE}/uploads/${up.id}`, { campaign_id: second, expected_campaign_id: first })).body.upload.campaign_id).toBe(second)
    expect((await env.call('PATCH', `${BASE}/uploads/${up.id}`, { campaign_id: null })).body.upload.campaign_id).toBeNull()
    const bad = await env.call('PATCH', `${BASE}/uploads/${up.id}`, { campaign_id: first, expected_campaign_id: 'x' })
    expect(bad.status).toBe(422)
    const actions = env.ctx.db
      .all<{ action: string }>("SELECT action FROM activity_log WHERE entity_type = 'performance_upload' ORDER BY id")
      .map((a) => a.action)
    expect(actions).toEqual(['performance.uploaded', 'performance.linked', 'performance.linked', 'performance.unlinked'])
    // 연결 해제 기록은 해제된(이전) 캠페인의 활동 탭에 남습니다.
    const timeline = await env.call('GET', `/api/admin/campaigns/${second}`)
    expect(timeline.status).toBe(200)
    expect(timeline.body.activity.map((a: any) => a.action)).toContain('performance.unlinked')
  })

  it('목록은 최근 200건과 전체 건수(total)를 돌려준다', async () => {
    const env = createTestEnv()
    const at = env.ctx.now().toISOString()
    for (let i = 0; i < 205; i++) {
      env.ctx.db.run("INSERT INTO performance_uploads (filename, encoding, row_count, uploaded_at, uploaded_by) VALUES (?, 'utf-8', 0, ?, '운영자')", [`f${i}.csv`, at])
    }
    const list = await env.call('GET', `${BASE}/uploads`)
    expect(list.status).toBe(200)
    expect(list.body.total).toBe(205)
    expect(list.body.items).toHaveLength(200)
    expect(list.body.items[0].filename).toBe('f204.csv')
  })
})
