/**
 * simfle — 시트 가져오기, 무료 분석(공개 메타만), 상담 접수, 게시물 URL 제출(검수는 fulfillment.reviewPost), 지표 스냅샷.
 * 제품 페이지는 방문자가 넣은 URL의 제목·설명만 읽고, 사설 주소·자격증명·비표준 포트는 거부합니다.
 * 연락처 열은 운영자 API에만 두고 공개 분석 응답에는 넣지 않습니다.
 */
import { createHash } from 'node:crypto'
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import zlib from 'node:zlib'
import Papa from 'papaparse'
import { checkPostUrl, type PostChannel } from '../../shared/fulfillment.js'
import { isIsoDate, type PerfRowData } from '../../shared/performance.js'
import type { AppContext } from '../context.js'
import { parseJson } from '../db.js'
import { AppError } from '../http.js'
import { logActivity } from './activity.js'
import { assertPostOpen, FORMAT_ONLY_NOTE } from './fulfillment.js'

const COUNTRIES = ['KR', 'BR'] as const
export type SheetCountry = (typeof COUNTRIES)[number]
const HOURLY_LIMIT = 20
const MAX_REDIRECTS = 3
const TIMEOUT_MS = 5000
const MAX_BYTES = 500 * 1024

const blocked = new net.BlockList()
for (const [a, p] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['224.0.0.0', 3],
] as const) blocked.addSubnet(a, p, 'ipv4')
for (const [a, p] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) blocked.addSubnet(a, p, 'ipv6')

export function isBlockedAddress(ip: string): boolean {
  const v4 = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1]
  const host = v4 ?? ip
  const family = net.isIP(host)
  if (!family) return true
  return blocked.check(host, family === 4 ? 'ipv4' : 'ipv6')
}

export class AnalyzeFail extends Error {
  status: number
  needName?: boolean
  constructor(status: number, message: string, needName = false) {
    super(message)
    this.status = status
    this.needName = needName
  }
}

export function assertAnalyzableUrl(u: URL): void {
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new AnalyzeFail(400, '이 주소는 분석할 수 없어요.')
  if (u.port && !['80', '443'].includes(u.port)) throw new AnalyzeFail(400, '이 주소는 분석할 수 없어요.')
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (net.isIP(host) && isBlockedAddress(host)) throw new AnalyzeFail(400, '이 주소는 분석할 수 없어요.')
}

export function rejectBlockedAddresses(addresses: string[]): void {
  if (!addresses.length || addresses.some((a) => isBlockedAddress(a))) {
    throw Object.assign(new Error('blocked'), { code: 'BLOCKED' })
  }
}

function safeLookup(hostname: string, options: dns.LookupOptions, cb: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void) {
  dns.lookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return cb(err, '')
    const list = addrs as dns.LookupAddress[]
    if (!list.length || list.some((a) => isBlockedAddress(a.address))) return cb(Object.assign(new Error('blocked'), { code: 'BLOCKED' }), '')
    if (options.all) cb(null, list)
    else cb(null, list[0].address, list[0].family)
  })
}

function requestOnce(u: URL, signal: AbortSignal) {
  return new Promise<http.IncomingMessage>((resolve, reject) => {
    const req = (u.protocol === 'https:' ? https : http).get(
      u,
      {
        lookup: safeLookup as unknown as net.LookupFunction,
        signal,
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; simfle-analyzer/1.0)', accept: 'text/html', 'accept-encoding': 'gzip, deflate, br' },
      },
      resolve,
    )
    req.on('error', reject)
  })
}

function readBody(res: http.IncomingMessage, signal: AbortSignal) {
  const enc = res.headers['content-encoding']
  const stream = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'deflate' ? res.pipe(zlib.createInflate()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : res
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const done = () => {
      res.destroy()
      resolve(Buffer.concat(chunks).subarray(0, MAX_BYTES))
    }
    stream.on('data', (c: Buffer) => {
      chunks.push(c)
      size += c.length
      if (size >= MAX_BYTES) {
        stream.removeAllListeners('data')
        done()
      }
    })
    stream.on('end', done)
    stream.on('error', reject)
    res.on('error', reject)
    signal.addEventListener('abort', () => reject(new Error('timeout')))
  })
}

export async function fetchPublicHtml(startUrl: URL): Promise<string> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS)
  try {
    let u = startUrl
    for (let i = 0; ; i++) {
      assertAnalyzableUrl(u)
      const res = await requestOnce(u, ac.signal)
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume()
        if (i >= MAX_REDIRECTS) throw new AnalyzeFail(422, '제품 페이지를 읽지 못했어요.', true)
        u = new URL(res.headers.location, u)
        continue
      }
      const type = String(res.headers['content-type'] || '')
      if (res.statusCode !== 200 || !/text\/html/i.test(type)) {
        res.resume()
        throw new AnalyzeFail(422, '제품 페이지를 읽지 못했어요.', true)
      }
      const buf = await readBody(res, ac.signal)
      const charset = type.match(/charset=["']?([\w-]+)/i)?.[1] || buf.subarray(0, 2048).toString('latin1').match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1]
      try {
        return new TextDecoder(charset || 'utf-8').decode(buf)
      } catch {
        return new TextDecoder().decode(buf)
      }
    }
  } catch (e) {
    if (e instanceof AnalyzeFail) throw e
    if ((e as { code?: string }).code === 'BLOCKED') throw new AnalyzeFail(400, '이 주소는 분석할 수 없어요.')
    throw new AnalyzeFail(422, '제품 페이지를 읽지 못했어요.', true)
  } finally {
    clearTimeout(timer)
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decode = (s: string) =>
  s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m
    const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m
  })
const clean = (s?: string | null) => (s ? decode(s).replace(/\s+/g, ' ').replace(/^[\s|\-–—·:]+|[\s|\-–—·:]+$/g, '').slice(0, 500) : '') || null

export function extractMeta(html: string) {
  const metas: Record<string, string> = {}
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0]
    const attrs: Record<string, string> = {}
    for (const a of tag.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) attrs[a[1].toLowerCase()] = a[3] ?? a[4]
    const key = (attrs.property || attrs.name || '').toLowerCase()
    if (key && attrs.content != null && !(key in metas)) metas[key] = attrs.content
  }
  return {
    title: clean(metas['og:title']) || clean(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]),
    description: clean(metas['og:description']) || clean(metas.description),
    keywords: clean(metas.keywords),
  }
}

const norm = (s: string) => (s || '').normalize('NFC').toLowerCase().replace(/\s+/g, '')

export function overlap(a: string, b: string): number {
  let best = ''
  const prev = new Array(b.length + 1).fill(0)
  for (let i = 1; i <= a.length; i++) {
    for (let j = b.length; j >= 1; j--) {
      prev[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : 0
      if (prev[j] > best.length) best = a.slice(i - prev[j], i)
    }
  }
  return best.length >= (/[가-힣]/.test(best) ? 2 : 4) ? best.length : 0
}

export function hashIp(salt: string, ip: string) {
  return createHash('sha256').update(salt + ip).digest('hex')
}

type KeywordRow = { keyword: string; category: string | null; collected_on: string | null; ads: number | null; accounts: number | null; collab: number | null; brand: number | null }
type InfluencerRow = { handle: string; brand: string | null; followers: string | null; type: string | null; keyword: string }

type PageLoader = (url: URL) => Promise<string>
let pageLoader: PageLoader = fetchPublicHtml
export function setAnalyzePageLoader(fn: PageLoader | null) {
  pageLoader = fn ?? fetchPublicHtml
}

let warnedMissingSalt = false

export async function runAnalyze(ctx: AppContext, input: { url?: unknown; country?: unknown; name?: unknown }, ip: string) {
  const country = input.country
  if (country !== 'KR' && country !== 'BR') return { status: 400, body: { error: '국가를 선택해 주세요.' } }
  const name = input.name
  if (name != null && (typeof name !== 'string' || !name.trim() || name.length > 200)) return { status: 400, body: { error: '제품명은 200자 이내로 입력해 주세요.' } }
  let target: URL
  try {
    if (typeof input.url !== 'string' || input.url.length > 2000) throw new Error('bad')
    target = new URL(input.url.trim())
    assertAnalyzableUrl(target)
  } catch (e) {
    if (e instanceof AnalyzeFail) return { status: e.status, body: { error: e.message } }
    return { status: 400, body: { error: '올바른 제품 페이지 주소(http/https)를 입력해 주세요.' } }
  }
  const salt = ctx.config.analyzeIpSalt
  if (!salt) {
    // 방문자 응답에는 환경 변수 이름을 넣지 않습니다. 설정 안내는 서버 로그에만 한 번 남깁니다.
    if (!warnedMissingSalt) {
      warnedMissingSalt = true
      console.warn('[053meta] 설정 필요: ANALYZE_IP_SALT 가 없어 무료 분석(/api/analyze)을 열지 않았습니다.')
    }
    return { status: 503, body: { error: '연동 필요. 무료 분석은 운영팀이 연결 중이에요. 연결 전에는 이 대화의 예시 결과만 볼 수 있어요.', setup: true } }
  }
  const ipHash = hashIp(salt, ip || 'local')
  const since = new Date(ctx.now().getTime() - 3600_000).toISOString()
  const count = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM analyze_requests WHERE ip_hash = ? AND created_at >= ?', [ipHash, since])?.n ?? 0
  if (count >= HOURLY_LIMIT) return { status: 429, body: { error: '분석 요청이 많아요. 1시간 뒤에 다시 시도해 주세요.' } }

  const log = { ip_hash: ipHash, country, host: target.hostname.slice(0, 255), title: null as string | null, matched_keyword: null as string | null }
  let status = 200
  let body: Record<string, unknown>
  try {
    const typed = typeof name === 'string' ? name.trim() : ''
    const meta = typed ? { title: clean(typed), description: null, keywords: null } : extractMeta(await pageLoader(target))
    log.title = meta.title
    const keywords = ctx.db.all<KeywordRow>(
      `SELECT keyword, category, collected_on, ads, accounts, collab, brand FROM ad_keywords WHERE country = ? AND (source_file IS NULL OR source_file NOT LIKE 'sample%')`,
      [country],
    )
    const text = norm(`${meta.title || ''} ${meta.description || ''} ${meta.keywords || ''}`)
    let hits = keywords
      .filter((k) => norm(k.keyword) && text.includes(norm(k.keyword)))
      .sort((a, b) => norm(b.keyword).length - norm(a.keyword).length || (b.accounts ?? 0) - (a.accounts ?? 0))
      .slice(0, 5)
    const similar = !hits.length
    if (similar) {
      const t = norm(meta.title || '')
      hits = keywords
        .map((k) => ({ k, n: overlap(norm(k.keyword), t) }))
        .filter((x) => x.n)
        .sort((a, b) => b.n - a.n || (b.k.accounts ?? 0) - (a.k.accounts ?? 0))
        .slice(0, 3)
        .map((x) => x.k)
    }
    if (!hits.length) body = { matched: false, title: meta.title }
    else {
      const [hit] = hits
      const hitNames = hits.map((k) => k.keyword)
      log.matched_keyword = ((similar ? '≈ ' : '') + hitNames.join(', ')).slice(0, 500)
      const related = hit.category
        ? keywords
            .filter((k) => k.category === hit.category && !hitNames.includes(k.keyword))
            .sort((a, b) => (b.accounts ?? 0) - (a.accounts ?? 0))
            .slice(0, 5)
            .map((k) => k.keyword)
        : []
      const placeholders = hitNames.map(() => '?').join(',')
      const rows = ctx.db.all<InfluencerRow>(
        `SELECT handle, brand, followers, type, keyword FROM ad_influencers WHERE country = ? AND keyword IN (${placeholders}) AND (source_file IS NULL OR source_file NOT LIKE 'sample%')`,
        [country, ...hitNames],
      )
      const score = (r: InfluencerRow) => (r.type === '협업' ? 4 : 0) + (r.brand ? 2 : 0) + (r.keyword === hit.keyword ? 1 : 0)
      const unique = [...new Map([...rows].sort((a, b) => score(a) - score(b)).map((r) => [r.handle, r])).values()]
      const influencers = unique
        .sort((a, b) => score(b) - score(a))
        .slice(0, 2)
        .map(({ handle, brand, followers, keyword }) => ({ handle, brand, followers, keyword }))
      body = {
        matched: true,
        similar,
        title: meta.title,
        keyword: hit.keyword,
        matchedKeywords: hitNames.slice(1),
        category: hit.category,
        related,
        collectedOn: hit.collected_on,
        stats: { ads: hit.ads, accounts: hit.accounts, collab: hit.collab, brand: hit.brand },
        influencers,
        lockedCount: unique.length - influencers.length,
      }
    }
  } catch (e) {
    if (e instanceof AnalyzeFail) {
      status = e.status
      body = { error: e.message, ...(e.needName ? { needName: true } : {}) }
    } else {
      console.error('analyze', e)
      status = 500
      body = { error: '분석 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.' }
    }
  }
  ctx.db.insert(
    `INSERT INTO analyze_requests (created_at, ip_hash, country, host, title, matched_keyword) VALUES (?, ?, ?, ?, ?, ?)`,
    [ctx.now().toISOString(), log.ip_hash, log.country, log.host, log.title, log.matched_keyword],
  )
  return { status, body }
}

const EMAILISH = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
function httpish(v: string) {
  if (!v) return true
  try {
    const u = new URL(v)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

export interface ImportResult {
  kind: 'influencers' | 'keywords'
  inserted: number
  updated: number
  errors: Array<{ row: number; message: string }>
}

function cell(row: Record<string, string>, ...names: string[]) {
  for (const n of names) {
    const v = row[n]
    if (v != null && String(v).trim()) return String(v).trim()
  }
  return ''
}

function num(v: string): number | null {
  if (!v) return null
  const n = Number(String(v).replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

/** 미리보기(dry_run)에서 저장한 것을 되돌리려고 트랜잭션 안에서 던지는 값 */
class DryRunRollback extends Error {
  constructor(readonly result: ImportResult) {
    super('dry-run')
  }
}

/**
 * 시트 CSV 반영. dryRun 이면 같은 규칙으로 끝까지 돌려 본 뒤 저장하지 않고(트랜잭션을 되돌림) 같은 모양의 결과를 돌려줍니다.
 * 같은 파일 안의 중복 행도 실제 반영과 똑같이 '갱신'으로 셉니다.
 */
export function importSheetCsv(
  ctx: AppContext,
  csv: string,
  country: SheetCountry,
  sourceFile = 'upload.csv',
  opts: { dryRun?: boolean } = {},
): ImportResult & { dry_run: boolean } {
  if (!opts.dryRun) return { ...importSheetRows(ctx, csv, country, sourceFile), dry_run: false }
  try {
    ctx.db.transaction(() => {
      throw new DryRunRollback(importSheetRows(ctx, csv, country, sourceFile))
    })
  } catch (e) {
    if (e instanceof DryRunRollback) return { ...e.result, dry_run: true }
    throw e
  }
  throw new Error('unreachable')
}

function importSheetRows(ctx: AppContext, csv: string, country: SheetCountry, sourceFile: string): ImportResult {
  const parsed = Papa.parse<Record<string, string>>(csv.replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: 'greedy' })
  const fields = (parsed.meta.fields ?? []).map((f) => f.trim())
  const rows = parsed.data.map((r) => {
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(r)) if (k) out[k.trim()] = v == null ? '' : String(v).trim()
    return out
  })
  const now = ctx.now().toISOString()
  const influencer = fields.includes('인플루언서') || fields.includes('인스타그램 링크')
  const keyword = fields.includes('집행 중인 광고') || fields.includes('광고 계정')
  if (influencer) return importInfluencers(ctx, rows, country, sourceFile, now)
  if (keyword || fields.includes('검색어')) return importKeywords(ctx, rows, country, sourceFile, now)
  return { kind: 'keywords', inserted: 0, updated: 0, errors: [{ row: 1, message: '탭을 알아보지 못했어요. 인플루언서 또는 검색어 머리글이 있는 CSV인지 확인해 주세요.' }] }
}

const TYPES = new Set(['협업', '쇼핑몰', '개인', '할인그룹'])

function importInfluencers(ctx: AppContext, rows: Record<string, string>[], country: SheetCountry, sourceFile: string, now: string): ImportResult {
  const errors: ImportResult['errors'] = []
  let inserted = 0
  let updated = 0
  ctx.db.transaction(() => {
    rows.forEach((row, i) => {
      const line = i + 2
      const keyword = cell(row, '검색어')
      const handle = cell(row, '인플루언서')
      const profile = cell(row, '인스타그램 링크', '프로필 링크')
      const contact = cell(row, '연락처')
      const ad = cell(row, '메타광고링크')
      const landing = cell(row, '랜딩링크')
      const type = cell(row, '유형')
      if (!keyword && !handle && !profile) return
      if (!keyword || !handle) {
        errors.push({ row: line, message: '검색어와 인플루언서 이름이 필요해요.' })
        return
      }
      if (profile && (EMAILISH.test(profile) || !httpish(profile))) {
        errors.push({ row: line, message: '프로필 링크가 주소 형식이 아니에요.' })
        return
      }
      if (ad && (EMAILISH.test(ad) || !httpish(ad))) {
        errors.push({ row: line, message: '메타광고링크 칸에 이메일·전화번호 등 주소가 아닌 값이 있어요.' })
        return
      }
      if (landing && !httpish(landing)) {
        errors.push({ row: line, message: '랜딩링크가 주소 형식이 아니에요.' })
        return
      }
      if (type && !TYPES.has(type)) {
        errors.push({ row: line, message: `유형은 협업·쇼핑몰·개인·할인그룹 중 하나여야 해요. (입력: ${type})` })
        return
      }
      const existing = ctx.db.get<{ id: number }>(
        `SELECT id FROM ad_influencers WHERE country = ? AND keyword = ? AND profile_url = ? AND ad_library_url = ?`,
        [country, keyword, profile, ad],
      )
      const followers = cell(row, '팔로워') || null
      const brand = cell(row, '브랜드') || null
      const collected = cell(row, '수집일') || null
      if (existing) {
        ctx.db.run(
          `UPDATE ad_influencers SET handle = ?, contact = ?, followers = ?, brand = ?, landing_url = ?, type = ?, collected_on = ?, source_file = ?, imported_at = ? WHERE id = ?`,
          [handle, contact || null, followers, brand, landing || null, type || null, collected, sourceFile, now, existing.id],
        )
        updated += 1
      } else {
        ctx.db.insert(
          `INSERT INTO ad_influencers (country, keyword, handle, profile_url, contact, followers, brand, ad_library_url, landing_url, type, collected_on, source_file, imported_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [country, keyword, handle, profile, contact || null, followers, brand, ad, landing || null, type || null, collected, sourceFile, now],
        )
        inserted += 1
      }
    })
  })
  return { kind: 'influencers', inserted, updated, errors }
}

function importKeywords(ctx: AppContext, rows: Record<string, string>[], country: SheetCountry, sourceFile: string, now: string): ImportResult {
  const errors: ImportResult['errors'] = []
  let inserted = 0
  let updated = 0
  ctx.db.transaction(() => {
    rows.forEach((row, i) => {
      const keyword = cell(row, '검색어')
      if (!keyword) return
      const ads = num(cell(row, '집행 중인 광고'))
      const accounts = num(cell(row, '광고 계정'))
      const collab = num(cell(row, '인플루언서 협업'))
      const brand = num(cell(row, '직접 집행'))
      if ([cell(row, '집행 중인 광고'), cell(row, '광고 계정'), cell(row, '인플루언서 협업'), cell(row, '직접 집행')].some((v) => v && num(v) == null)) {
        errors.push({ row: i + 2, message: '광고·계정·협업·직접 집행은 숫자여야 해요.' })
        return
      }
      const existing = ctx.db.get<{ id: number }>('SELECT id FROM ad_keywords WHERE country = ? AND keyword = ?', [country, keyword])
      const vals = [cell(row, '카테고리') || null, cell(row, '수집일') || null, ads, accounts, collab, brand, sourceFile, now]
      if (existing) {
        ctx.db.run(`UPDATE ad_keywords SET category = ?, collected_on = ?, ads = ?, accounts = ?, collab = ?, brand = ?, source_file = ?, imported_at = ? WHERE id = ?`, [...vals, existing.id])
        updated += 1
      } else {
        ctx.db.insert(
          `INSERT INTO ad_keywords (country, keyword, category, collected_on, ads, accounts, collab, brand, source_file, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [country, keyword, ...vals],
        )
        inserted += 1
      }
    })
  })
  return { kind: 'keywords', inserted, updated, errors }
}

export function listAdInfluencers(ctx: AppContext, q: { country?: string; collected_on?: string; q?: string; page?: number }) {
  const where = ['1=1']
  const params: Array<string | number> = []
  if (q.country === 'KR' || q.country === 'BR') {
    where.push('country = ?')
    params.push(q.country)
  }
  if (q.collected_on) {
    where.push('collected_on = ?')
    params.push(q.collected_on)
  }
  if (q.q) {
    where.push('(handle LIKE ? OR keyword LIKE ? OR brand LIKE ?)')
    params.push(`%${q.q}%`, `%${q.q}%`, `%${q.q}%`)
  }
  const page = Math.max(1, q.page ?? 1)
  const rows = ctx.db.all(
    `SELECT id, country, keyword, handle, profile_url, contact, followers, brand, ad_library_url, landing_url, type, collected_on, source_file, imported_at
       FROM ad_influencers WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 50 OFFSET ?`,
    [...params, (page - 1) * 50],
  )
  return { items: rows, note: '연락처는 운영자 로그인 후에만 보여요. 이 목록은 올린 시트이며 자동 수집이 아니에요.' }
}

const PHONE = /^[0-9+\-\s()]{8,20}$/

export function submitConsultation(
  ctx: AppContext,
  body: {
    company_name?: unknown
    contact_name?: unknown
    phone?: unknown
    product_url?: unknown
    budget_label?: unknown
    shorts_label?: unknown
    message?: unknown
    company_fax?: unknown
    privacy_agreed?: unknown
  },
) {
  if (typeof body.company_fax === 'string' && body.company_fax.trim()) return { ok: true as const, stored: false }
  const company = typeof body.company_name === 'string' ? body.company_name.trim() : ''
  const contact = typeof body.contact_name === 'string' ? body.contact_name.trim() : ''
  const phone = typeof body.phone === 'string' ? body.phone.trim() : ''
  const productUrl = typeof body.product_url === 'string' ? body.product_url.trim() : ''
  const budgetLabel = typeof body.budget_label === 'string' ? body.budget_label.trim().slice(0, 40) : ''
  const shortsLabel = typeof body.shorts_label === 'string' ? body.shorts_label.trim().slice(0, 40) : ''
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : ''
  if (!company || company.length > 100) return { error: '회사·브랜드명을 입력해 주세요.' }
  if (!contact || contact.length > 50) return { error: '담당자 이름을 입력해 주세요.' }
  if (!PHONE.test(phone)) return { error: '전화번호 형식이 올바르지 않아요.' }
  if (productUrl && (!httpish(productUrl) || productUrl.length > 300)) return { error: '제품 링크는 http(s) 주소로 입력해 주세요.' }
  if (body.privacy_agreed !== true) return { error: '개인정보 수집·이용에 동의해 주세요.' }
  const budgetWon = budgetLabel.endsWith('만원') ? Math.round(parseFloat(budgetLabel) * 10000) || 0 : budgetLabel.includes('500') ? 5_000_000 : 0
  const shorts = /^\d+개$/.test(shortsLabel) ? Number(shortsLabel.replace('개', '')) : null
  const now = ctx.now().toISOString()
  const token = createHash('sha256').update(`${company}|${phone}|${now}|${Math.random()}`).digest('base64url').slice(0, 24)
  const id = ctx.db.transaction(() => {
    const existing = ctx.db.get<{ id: number }>(
      `SELECT id FROM advertisers WHERE company_name = ? AND replace(replace(phone, '-', ''), ' ', '') = ? AND contact_name = ? AND is_sample = 0 ORDER BY id LIMIT 1`,
      [company, phone.replace(/[\s-]/g, ''), contact],
    )
    const advertiserId =
      existing?.id ??
      ctx.db.insert(`INSERT INTO advertisers (company_name, contact_name, phone, email, is_sample, created_at) VALUES (?, ?, ?, NULL, 0, ?)`, [company, contact, phone, now])
    const requestId = ctx.db.insert(
      `INSERT INTO campaign_requests
         (advertiser_id, product_name, product_url, price, monthly_budget, min_influencers, desired_content_count, message, status, tracking_token, created_at, updated_at, intake_source, budget_label, shorts_label)
       VALUES (?, '상담 신청', ?, 0, ?, 1, ?, ?, 'reviewing', ?, ?, ?, 'consultation', ?, ?)`,
      [advertiserId, productUrl, budgetWon, shorts, message || null, token, now, now, budgetLabel || null, shortsLabel || null],
    )
    logActivity(ctx, {
      entityType: 'request',
      entityId: requestId,
      action: 'consultation.submitted',
      actor: '광고주',
      message: `${company} 상담 신청이 접수됐어요.`,
      meta: { intake_source: 'consultation', budget_label: budgetLabel, shorts_label: shortsLabel, privacy_agreed: true },
    })
    return requestId
  })
  return { ok: true as const, stored: true, id, tracking_token: token, tracking_path: `/track/${token}` }
}

/** 내 캠페인 제출이 저장하는 채널 이름(예전 값 그대로: 네이버 블로그는 'blog') */
const STORED_PLATFORM: Record<PostChannel, string> = { instagram: 'instagram', youtube: 'youtube', tiktok: 'tiktok', threads: 'threads', naver_blog: 'blog' }

/** 게시물 주소면 채널 이름, 아니면 null. 검사 규칙은 배송지 입력 링크와 같은 shared checkPostUrl 입니다. */
export function platformOfPost(url: string): string | null {
  const check = checkPostUrl(url)
  return check.ok ? STORED_PLATFORM[check.channel] : null
}

export function submitInfluencerPost(ctx: AppContext, influencerId: number, participationId: number, url: string) {
  const check = checkPostUrl(url)
  if (!check.ok) throw new AppError(422, 'POST_URL', check.message)
  const platform = STORED_PLATFORM[check.channel]
  const owned = ctx.db.get<{ id: number }>('SELECT id FROM participations WHERE id = ? AND influencer_id = ?', [participationId, influencerId])
  if (!owned) throw new AppError(422, 'POST_URL', '이 캠페인에 참여 중이 아니에요.')
  assertPostOpen(ctx, participationId)
  const now = ctx.now().toISOString()
  const id = ctx.db.insert(
    `INSERT INTO post_submissions (participation_id, url, platform, status, reachable, public_confirmed, check_note, review_state, submitted_at, created_at, updated_at)
     VALUES (?, ?, ?, 'submitted', 0, 0, ?, 'submitted', ?, ?, ?)`,
    [participationId, url.trim(), platform, FORMAT_ONLY_NOTE, now, now, now],
  )
  logActivity(ctx, { entityType: 'participation', entityId: participationId, action: 'post.submitted', actor: '인플루언서', message: '게시물 주소를 제출했어요.', meta: { url: url.trim(), platform } })
  return { id, platform, status: 'submitted', review_state: 'submitted' }
}

export function listCampaignPosts(ctx: AppContext, campaignId: number) {
  return ctx.db.all(
    `SELECT ps.id, ps.url, ps.platform, ps.review_state, ps.status, ps.rejection_reason, ps.submitted_at, ps.reviewed_at, i.handle, i.display_name
       FROM post_submissions ps
       JOIN participations p ON p.id = ps.participation_id
       JOIN influencers i ON i.id = p.influencer_id
      WHERE p.campaign_id = ?
      ORDER BY ps.id DESC`,
    [campaignId],
  )
}

export function listClientPosts(ctx: AppContext, advertiserId: number, campaignId: number) {
  const owned = ctx.db.get('SELECT id FROM campaigns WHERE id = ? AND advertiser_id = ?', [campaignId, advertiserId])
  if (!owned) return []
  return ctx.db.all(
    `SELECT ps.id, ps.platform, ps.review_state, ps.submitted_at, ps.rejection_reason, i.handle
       FROM post_submissions ps JOIN participations p ON p.id = ps.participation_id JOIN influencers i ON i.id = p.influencer_id
      WHERE p.campaign_id = ? ORDER BY ps.id DESC`,
    [campaignId],
  )
}

export function saveMetric(ctx: AppContext, input: {
  advertiser_id: number
  campaign_ref: string
  level: 'campaign' | 'adset' | 'ad'
  date: string
  spend: number
  roas?: number | null
  cpc?: number | null
  cost_per_result?: number | null
  purchases?: number | null
  source: 'csv' | 'manual'
}) {
  const now = ctx.now().toISOString()
  const id = ctx.db.insert(
    `INSERT INTO metric_snapshots (advertiser_id, campaign_ref, level, date, spend, roas, cpc, cost_per_result, purchases, source, imported_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [input.advertiser_id, input.campaign_ref, input.level, input.date, input.spend, input.roas ?? null, input.cpc ?? null, input.cost_per_result ?? null, input.purchases ?? null, input.source, now],
  )
  return { id }
}

type MetricLevel = 'campaign' | 'adset' | 'ad'
/** 위 단위일수록 앞. 같은 캠페인·같은 날짜에 여러 단위 행이 있으면 가장 위 단위만 셉니다(같은 지출을 두 번 더하지 않게). */
const METRIC_LEVELS: readonly MetricLevel[] = ['campaign', 'adset', 'ad']

/** 광고주 성과 카드로 모으기 전, 출처(직접 입력·지표 CSV·성과 화면 CSV)를 한 모양으로 맞춘 행 */
interface MetricFact {
  /** 단위를 고르는 묶음의 캠페인 이름(날짜와 함께 묶음을 이룹니다) */
  group: string
  level: MetricLevel
  /** 기간 'YYYY-MM-DD'(하루치면 start = end), 날짜가 없으면 null */
  start: string | null
  end: string | null
  spend: number
  /** 배수(2.35 = 235%) */
  roas: number | null
  clicks: number | null
  results: number | null
  purchases: number | null
  source: string
}

const finite = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

/** metric_snapshots — 직접 입력·지표 CSV. roas 는 배수로 저장합니다(성과 직접 입력 칸·POST /api/admin/metrics). */
function snapshotFacts(ctx: AppContext, advertiserId: number): MetricFact[] {
  const rows = ctx.db.all<{ campaign_ref: string; level: string; date: string; spend: number; roas: number | null; cpc: number | null; cost_per_result: number | null; purchases: number | null; source: string }>(
    'SELECT campaign_ref, level, date, spend, roas, cpc, cost_per_result, purchases, source FROM metric_snapshots WHERE advertiser_id = ?',
    [advertiserId],
  )
  return rows.map((r) => {
    const spend = finite(r.spend) ?? 0
    const cpc = finite(r.cpc)
    const cpr = finite(r.cost_per_result)
    return {
      group: String(r.campaign_ref ?? '').trim(),
      level: (METRIC_LEVELS as readonly string[]).includes(r.level) ? (r.level as MetricLevel) : 'campaign',
      start: r.date,
      end: r.date,
      spend,
      roas: finite(r.roas),
      // 클릭·결과 수는 저장하지 않으므로 지출 ÷ 단가로 되살립니다(합계 단가 = Σ지출 ÷ Σ클릭).
      clicks: cpc !== null && cpc > 0 ? spend / cpc : null,
      results: cpr !== null && cpr > 0 ? spend / cpr : null,
      purchases: finite(r.purchases),
      source: r.source,
    }
  })
}

/**
 * 성과 화면(/admin/performance)에 올려 캠페인에 연결한 CSV 의 행. 출처는 'csv'(배지 '파일').
 * 이 표는 지출·매출·클릭을 그대로 저장하므로 ROAS 는 매출 ÷ 지출(배수)로 계산합니다(화면의 336% = 3.36배).
 * 결과 수 열은 저장하지 않아 결과당 비용에는 쓰지 않습니다.
 */
function performanceFacts(ctx: AppContext, advertiserId: number): MetricFact[] {
  const rows = ctx.db.all<{ campaign_name: string; data: string }>(
    `SELECT r.campaign_name, r.data
       FROM performance_rows r
       JOIN performance_uploads u ON u.id = r.upload_id
       JOIN campaigns c ON c.id = u.campaign_id
      WHERE c.advertiser_id = ?`,
    [advertiserId],
  )
  const facts: MetricFact[] = []
  for (const row of rows) {
    const d = parseJson<PerfRowData>(row.data, {})
    const spend = finite(d.spend)
    const revenue = finite(d.revenue)
    const clicks = finite(d.clicks)
    const purchases = finite(d.purchases)
    if (spend === null && revenue === null && clicks === null && purchases === null) continue
    const start = isIsoDate(d.date_start) ? d.date_start : isIsoDate(d.date_end) ? d.date_end : null
    const end = isIsoDate(d.date_end) ? d.date_end : start
    const s = spend ?? 0
    facts.push({
      group: String(row.campaign_name ?? '').trim(),
      level: typeof d.ad === 'string' && d.ad.trim() ? 'ad' : typeof d.adset === 'string' && d.adset.trim() ? 'adset' : 'campaign',
      start,
      end,
      spend: s,
      roas: revenue !== null && s > 0 ? revenue / s : null,
      clicks,
      results: null,
      purchases,
      source: 'csv',
    })
  }
  return facts
}

/**
 * (캠페인 이름, 날짜)마다 가장 위 단위의 행만 남깁니다(캠페인 → 광고 세트 → 광고).
 * 날짜는 행의 기간입니다(하루치면 그날). 기간이 다른 행끼리는 견주지 않습니다. 하루치를 캠페인 단위로 직접 넣어도
 * 같은 캠페인의 다른 날 광고 단위 CSV 행은 그대로 셉니다. 날짜가 없는 행은 날짜 없는 행끼리 묶습니다.
 */
function oneLevelPerCampaignDay(facts: MetricFact[]): MetricFact[] {
  const keyOf = (f: MetricFact) => JSON.stringify([f.group, f.start, f.end])
  const best = new Map<string, number>()
  for (const f of facts) {
    const key = keyOf(f)
    const rank = METRIC_LEVELS.indexOf(f.level)
    best.set(key, Math.min(best.get(key) ?? rank, rank))
  }
  return facts.filter((f) => METRIC_LEVELS.indexOf(f.level) === best.get(keyOf(f)))
}

const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * 광고주 홈 '광고 성과' 카드.
 *  - 출처: 직접 입력·지표 CSV(metric_snapshots) + 성과 화면에 올려 이 광고주의 캠페인에 연결한 CSV(performance_rows)
 *  - 단위: (캠페인 이름, 날짜)마다 한 단위만(그날 캠페인 행이 있으면 캠페인, 없으면 광고 세트, 그다음 광고)
 *  - 지출·구매 수: 합계 / ROAS: Σ(지출×ROAS) ÷ Σ지출(ROAS 가 있는 행만, 배수) /
 *    클릭당 비용: Σ지출 ÷ Σ클릭 / 결과당 비용: Σ지출 ÷ Σ결과 (클릭·결과는 행마다 지출 ÷ 단가로 되살림, 값이 없는 행은 분자·분모에서 모두 뺌)
 *  - 금액(지출·클릭당 비용·결과당 비용)은 원 단위 정수, ROAS 는 소수 둘째 자리까지
 *  - period: 모은 행의 가장 이른 날짜 ~ 가장 늦은 날짜(YYYY-MM-DD), 날짜가 없으면 null
 *  - from·to(YYYY-MM-DD)를 주면 그 기간과 겹치는 행만 모읍니다(날짜 없는 행은 뺌).
 */
export function metricSummary(ctx: AppContext, advertiserId: number, from?: string, to?: string) {
  const inRange = (f: MetricFact) => {
    if (!from && !to) return true
    if (!f.start || !f.end) return false
    return (!from || f.end >= from) && (!to || f.start <= to)
  }
  const used = oneLevelPerCampaignDay([...snapshotFacts(ctx, advertiserId), ...performanceFacts(ctx, advertiserId)].filter(inRange))
  if (!used.length) {
    return {
      has_data: false,
      message: '아직 들어온 성과 숫자가 없어요. 운영자가 성과 화면에 파일을 올리거나 직접 입력하면 여기에 보여요.',
      sources: [] as string[],
      period: null as { from: string; to: string } | null,
      cards: [] as Array<{ key: string; label: string; value: number | null }>,
      meta: '연동 필요' as const,
      cafe24: '연동 필요' as const,
    }
  }
  let spend = 0
  let roasNum = 0
  let roasSpend = 0
  let clickSpend = 0
  let clicks = 0
  let resultSpend = 0
  let results = 0
  let purchases: number | null = null
  let periodFrom: string | null = null
  let periodTo: string | null = null
  for (const f of used) {
    spend += f.spend
    if (f.roas !== null) {
      roasNum += f.spend * f.roas
      roasSpend += f.spend
    }
    if (f.clicks !== null) {
      clickSpend += f.spend
      clicks += f.clicks
    }
    if (f.results !== null) {
      resultSpend += f.spend
      results += f.results
    }
    if (f.purchases !== null) purchases = (purchases ?? 0) + f.purchases
    if (f.start && (periodFrom === null || f.start < periodFrom)) periodFrom = f.start
    if (f.end && (periodTo === null || f.end > periodTo)) periodTo = f.end
  }
  return {
    has_data: true,
    message: null as string | null,
    sources: [...new Set(used.map((f) => f.source))].sort(),
    period: periodFrom && periodTo ? { from: periodFrom, to: periodTo } : null,
    cards: [
      { key: 'spend', label: '지출', value: Math.round(spend) },
      { key: 'roas', label: 'ROAS', value: roasSpend > 0 ? round2(roasNum / roasSpend) : null },
      { key: 'cpc', label: '클릭당 비용', value: clicks > 0 ? Math.round(clickSpend / clicks) : null },
      { key: 'cost_per_result', label: '결과당 비용', value: results > 0 ? Math.round(resultSpend / results) : null },
      { key: 'purchases', label: '구매 수', value: purchases === null ? null : round2(purchases) },
    ] as Array<{ key: string; label: string; value: number | null }>,
    meta: '연동 필요' as const,
    cafe24: '연동 필요' as const,
  }
}

/** 지표 CSV 의 단위 칸 — 영문 값과 화면 이름(캠페인·광고 세트·광고)을 모두 받습니다. 비우면 캠페인. */
const METRIC_LEVEL_ALIAS: Record<string, MetricLevel> = {
  campaign: 'campaign',
  adset: 'adset',
  ad: 'ad',
  캠페인: 'campaign',
  광고세트: 'adset',
  광고: 'ad',
}

export function importMetricsCsv(ctx: AppContext, csv: string, advertiserId: number) {
  const parsed = Papa.parse<Record<string, string>>(csv.replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: 'greedy' })
  const errors: Array<{ row: number; message: string }> = []
  let inserted = 0
  parsed.data.forEach((row, i) => {
    const date = (row['날짜'] || row.date || '').trim()
    const spend = num(row['지출'] || row.spend || '')
    const rawLevel = (row['단위'] || row.level || '').trim()
    const level: MetricLevel | undefined = rawLevel ? METRIC_LEVEL_ALIAS[rawLevel.replace(/\s+/g, '').toLowerCase()] : 'campaign'
    const ref = (row['이름'] || row.campaign_ref || '').trim()
    if (!date && spend == null && !ref) return
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || spend == null || !ref || !level) {
      errors.push({ row: i + 2, message: '날짜(YYYY-MM-DD), 이름, 단위(캠페인·광고 세트·광고), 지출이 필요해요.' })
      return
    }
    saveMetric(ctx, {
      advertiser_id: advertiserId,
      campaign_ref: ref,
      level,
      date,
      spend,
      roas: num(row.ROAS || row.roas || ''),
      cpc: num(row['클릭당 비용'] || row.cpc || ''),
      cost_per_result: num(row['결과당 비용'] || row.cost_per_result || ''),
      purchases: num(row['구매'] || row.purchases || ''),
      source: 'csv',
    })
    inserted += 1
  })
  return { inserted, errors }
}
