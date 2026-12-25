/** simfle 블로그 5편. 본문은 docs/simfle-source/content/blog 원문입니다(문구는 발주처 글 그대로). */
import '@/styles/plex-fonts.css'
import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { EmptyState } from '@/components/ui/feedback'
import { riseStyle } from '@/components/ui/motion'
import { usePageTitle } from '@/lib/usePageTitle'
import whatIs from '../../../docs/simfle-source/content/blog/what-is-simfle.md?raw'
import vsAgency from '../../../docs/simfle-source/content/blog/seeding-platform-vs-agency.md?raw'
import adLibrary from '../../../docs/simfle-source/content/blog/meta-ad-library-influencer-search.md?raw'
import byUrl from '../../../docs/simfle-source/content/blog/find-influencers-by-product-url.md?raw'
import seeding from '../../../docs/simfle-source/content/blog/influencer-seeding.md?raw'
import { SiteFooter, SiteHeader, SiteNav, useRouteScroll, useSiteFont } from './SiteChrome'

const POSTS = [
  { slug: 'what-is-simfle', title: 'simfle은 어떤 서비스인가요? 제품 URL 기반 인플루언서 탐색의 출발점', description: 'simfle은 제품 URL로 Meta 광고에 등장한 인플루언서를 찾고, 섭외·계약서·업로드 확인·정산까지 대신 운영하는 인플루언서 시딩 플랫폼입니다.', date: '2026-09-29', body: whatIs },
  { slug: 'seeding-platform-vs-agency', title: '인플루언서 시딩 플랫폼과 대행사: 우리 팀에 맞는 선택 기준', description: '시딩 플랫폼과 대행사를 고를 때 업무 단계별로 누가 무엇을 책임지는지 비교하는 방법을 정리했습니다.', date: '2026-09-22', body: vsAgency },
  { slug: 'meta-ad-library-influencer-search', title: 'Meta 광고 라이브러리로 인플루언서 후보를 탐색하는 방법과 한계', description: 'Meta 광고 라이브러리에서 광고에 등장한 크리에이터를 후보로 추리는 절차와 한계를 정리했습니다.', date: '2026-09-15', body: adLibrary },
  { slug: 'find-influencers-by-product-url', title: '제품 URL로 인플루언서를 찾는 방법: 카테고리 분석부터 후보 검토까지', description: '제품 페이지에서 카테고리와 검색어를 뽑아 인플루언서 후보를 찾고 검토하는 순서를 정리했습니다.', date: '2026-09-08', body: byUrl },
  { slug: 'influencer-seeding', title: '인플루언서 시딩이란? 제품 협찬·유료 광고와의 차이', description: '인플루언서 시딩의 정의와 제품 협찬·유료 광고 협업의 차이를 정리했습니다.', date: '2026-09-01', body: seeding },
]

function rewrite(href: string) {
  if (href.startsWith('/simfle/blog/')) return href.replace('/simfle/blog/', '/blog/')
  if (href === '/simfle' || href.startsWith('/simfle#')) return `/${href.slice('/simfle'.length)}`
  return href
}

// 굵게 · 링크([글](주소)) · 각주 표시([n]). 원본 lib/md.js 의 Inline 과 같은 규칙입니다.
const INLINE = /\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\)|\[(\d+)\]/g

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0
    if (at > last) out.push(text.slice(last, at))
    const k = out.length
    if (m[1]) out.push(<strong key={k}>{inline(m[1])}</strong>)
    else if (m[2]) {
      const href = rewrite(m[3])
      out.push(href.startsWith('/') ? <Link key={k} to={href}>{m[2]}</Link> : <a key={k} href={href} target="_blank" rel="noopener noreferrer">{m[2]}</a>)
    } else out.push(<sup key={k}><a href={`#ref-${m[4]}`} aria-label={`참고 자료 ${m[4]}`}>[{m[4]}]</a></sup>)
    last = at + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

type ListBlock = { kind: 'ul'; items: string[] } | { kind: 'ol'; items: string[] }
type Block = { kind: 'h2'; text: string } | { kind: 'h3'; text: string } | { kind: 'p'; text: string } | ListBlock
type Ref = { n: string; url: string; label: string }

// 각주 정의 줄: [n]: https://… "제목"
const REF_DEF = /^\[(\d+)\]:\s*(https?:\/\/\S+)\s+"(.+)"\s*$/
// 이 제목 아래의 문단은 각주 목록(참고 자료)으로 대신합니다(원문에 같은 출처가 문장으로 한 번 더 적혀 있음).
const REF_SECTION = /^(참고 자료|출처)$/

/**
 * 원문 마크다운(제목·문단·굵게·링크·글머리표·번호 목록·각주)을 옮깁니다. 번호 목록은 번호를 유지합니다.
 * 원본 lib/md.js 와 같이: 각주 정의는 화면에 그리지 않고 모아 두었다가 글 끝 '참고 자료'에 링크 목록으로 그리고,
 * '참고 자료'·'출처' 제목 아래 문단은 버립니다.
 */
function Article({ body }: { body: string }) {
  const blocks: Block[] = []
  const refs: Ref[] = []
  let list: ListBlock | null = null
  let section = ''
  const flush = () => {
    if (list) blocks.push(list)
    list = null
  }
  for (const raw of body.split('\n')) {
    const line = raw.trim()
    const def = line.match(REF_DEF)
    if (def) {
      flush()
      refs.push({ n: def[1], url: def[2], label: def[3] })
      continue
    }
    if (!line) {
      flush()
      continue
    }
    if (line.startsWith('# ')) continue
    if (line.startsWith('## ')) {
      flush()
      section = line.slice(3).trim()
      if (!REF_SECTION.test(section)) blocks.push({ kind: 'h2', text: section })
      continue
    }
    if (REF_SECTION.test(section)) continue
    if (line.startsWith('### ')) {
      flush()
      blocks.push({ kind: 'h3', text: line.slice(4) })
      continue
    }
    const bullet = line.match(/^[-*]\s+(.+)/)
    const numbered = line.match(/^\d+\.\s+(.+)/)
    if (bullet || numbered) {
      const kind = numbered ? 'ol' : 'ul'
      if (list && list.kind !== kind) flush()
      list = list ?? { kind, items: [] }
      list.items.push((numbered ?? bullet)![1])
      continue
    }
    flush()
    blocks.push({ kind: 'p', text: line })
  }
  flush()
  return (
    <div className="sf-prose">
      {blocks.map((block, i) => {
        if (block.kind === 'ul') return <ul key={i}>{block.items.map((item) => <li key={item}>{inline(item)}</li>)}</ul>
        if (block.kind === 'ol') return <ol key={i}>{block.items.map((item) => <li key={item}>{inline(item)}</li>)}</ol>
        if (block.kind === 'h2') return <h2 key={i}>{block.text}</h2>
        if (block.kind === 'h3') return <h3 key={i}>{block.text}</h3>
        return <p key={i}>{inline(block.text)}</p>
      })}
      {refs.length > 0 && (
        <>
          <h2>참고 자료</h2>
          <ol aria-label="참고 자료">
            {refs.map((r) => (
              <li key={r.n} id={`ref-${r.n}`} value={Number(r.n)}>
                <a href={r.url} target="_blank" rel="noopener noreferrer">{r.label}</a>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  )
}

function Shell({ children }: { children: ReactNode }) {
  useSiteFont()
  useRouteScroll()
  return (
    <div className="sf flex min-h-dvh flex-col bg-white font-plex leading-[1.6] text-sf-ink break-keep">
      <SiteHeader>
        <SiteNav />
      </SiteHeader>
      <main className="mx-auto w-full max-w-[820px] flex-1 px-6 pt-16 pb-24">{children}</main>
      <SiteFooter />
    </div>
  )
}

export function BlogListPage() {
  usePageTitle('블로그')
  return (
    <Shell>
      <h1 className="sf-rise m-0 text-[clamp(28px,3.8vw,44px)] leading-[1.25] font-bold tracking-[-0.03em] text-sf-ink" style={riseStyle(0)}>블로그</h1>
      <ul className="sf-rise m-0 mt-8 list-none border-t-2 border-sf-ink p-0" style={riseStyle(1)}>
        {POSTS.map((post) => (
          <li key={post.slug} className="border-b border-sf-line">
            <Link to={`/blog/${post.slug}`} className="group flex flex-col gap-2 py-6 text-sf-ink no-underline">
              <time dateTime={post.date} className="font-plexmono text-[13px] text-sf-sub tabular">{post.date}</time>
              <span className="text-xl font-bold leading-[1.4] decoration-2 underline-offset-4 group-hover:underline">{post.title}</span>
              <span className="text-[15px] text-sf-body">{post.description}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Shell>
  )
}

export function BlogPostPage() {
  const { slug = '' } = useParams()
  const post = POSTS.find((item) => item.slug === slug)
  usePageTitle(post ? post.title : '글을 찾지 못했어요')
  const back = (
    <Link to="/blog" className="inline-flex min-h-11 items-center gap-2 text-[15px] text-sf-sub no-underline transition-colors hover:text-sf-ink">
      <ArrowLeft className="size-4" strokeWidth={2} aria-hidden />
      블로그 목록
    </Link>
  )
  if (!post) {
    return (
      <Shell>
        <EmptyState
          titleAs="h1"
          illustration="paperStack"
          title="글을 찾지 못했어요"
          description="주소가 바뀌었거나 없는 글이에요."
          action={
            <Link to="/blog" className="sf-press mt-2 inline-flex min-h-12 items-center justify-center rounded-[10px] border-2 border-sf-ink bg-sf-ink px-5 text-base font-bold text-white no-underline hover:border-sf-body hover:bg-sf-body">
              블로그 목록 보기
            </Link>
          }
        />
      </Shell>
    )
  }
  return (
    <Shell>
      <article>
        <header className="sf-rise flex flex-col items-start gap-3 border-b border-sf-line pb-8" style={riseStyle(0)}>
          <span className="-mt-3">{back}</span>
          <time dateTime={post.date} className="font-plexmono text-[13px] text-sf-sub tabular">{post.date}</time>
          <h1 className="m-0 text-[clamp(28px,3.6vw,40px)] leading-[1.3] font-bold tracking-[-0.03em] text-sf-ink">{post.title}</h1>
          <p className="m-0 text-lg text-sf-body">{post.description}</p>
        </header>
        <div className="sf-rise mt-8" style={riseStyle(1)}>
          <Article body={post.body} />
        </div>
        {/* 원본처럼 글 끝에서 바로 상담 신청으로 — 첫 페이지의 상담 폼 자리로 갑니다. */}
        <Link to="/#contact" className="sf-press mt-12 inline-flex min-h-[52px] items-center justify-center rounded-[10px] border-2 border-sf-ink bg-sf-accent px-7 text-base font-bold text-sf-ink no-underline">
          상담 신청
        </Link>
      </article>
      <PostNav index={POSTS.indexOf(post)} />
    </Shell>
  )
}

/** 이전 글(더 오래된 글)·다음 글(더 최근 글) — 원본과 같은 순서(POSTS 는 최근 글이 먼저). */
function PostNav({ index }: { index: number }) {
  const prev = POSTS.at(index + 1)
  const next = index > 0 ? POSTS.at(index - 1) : undefined
  const link = 'flex min-h-11 flex-col gap-1 text-sf-ink no-underline transition-colors hover:text-sf-body'
  return (
    <nav aria-label="이전 글과 다음 글" className="mt-16 grid gap-6 border-t-2 border-sf-ink pt-6 sm:grid-cols-2">
      {prev ? (
        <Link to={`/blog/${prev.slug}`} className={link}>
          <span className="text-sm text-sf-sub">← 이전 글</span>
          <span className="font-bold leading-[1.45]">{prev.title}</span>
        </Link>
      ) : (
        <span />
      )}
      {next && (
        <Link to={`/blog/${next.slug}`} className={`${link} sm:text-right`}>
          <span className="text-sm text-sf-sub">다음 글 →</span>
          <span className="font-bold leading-[1.45]">{next.title}</span>
        </Link>
      )}
    </nav>
  )
}
