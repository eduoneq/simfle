/** 성과 CSV 상세 — 요약 숫자 · 경고 · 묶음별 차트(이 화면의 주인공) · 행별 표 · 캠페인 연결 · 삭제 */
import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { ArrowLeft, ExternalLink, FileSpreadsheet, Link2, Trash2 } from 'lucide-react'
import {
  PERF_TEXT_KEYS,
  computeMetrics,
  encodingLabel,
  isSampleUpload,
  sumMetrics,
  type PerfRow,
  type PerfTextKey,
  type PerformanceUploadDetail,
} from '../../../shared/performance'
import type { PerformanceUpload } from '../../../shared/types'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button, LinkButton } from '@/components/ui/button'
import { DemoBadge, EmptyState, ErrorAlert, LoadingBlock, Notice, PageHeader, StatCard } from '@/components/ui/feedback'
import { CountUp, riseStyle, useFlash } from '@/components/ui/motion'
import { Field, Select } from '@/components/ui/form'
import { ConfirmDialog } from '@/components/ui/overlay'
import { ApiError, errorMessage } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatDateTime, formatNumber } from '@/lib/format'
import { useCampaignOptions, useDeleteUpload, useLinkUpload, usePerformanceUpload } from './api'
import { formatRange, formatStat, formatValue, presentValues, VALUE_HINT, type ValueKey } from './metrics'
import { PerfChartCard, defaultChartMetric, type ChartMetric } from './PerfChart'
import { PerfTableCard } from './PerfTable'

/**
 * 요약 숫자 카드 — 이름·숫자·보충 한 줄만(아이콘·색 타일 없이). 숫자는 CountUp 으로 한 번 올라갑니다.
 * value 는 숫자 그대로 두고 format 으로 보여 줘, 굴러가는 동안에도 마지막 값과 같은 꼴(줄인 값/정확한 값)을 유지합니다.
 */
interface Stat {
  key: string
  label: string
  value: number | null
  format: (n: number) => string
  hint?: string
}

function buildStats(present: Set<ValueKey>, rows: readonly PerfRow[]): Stat[] {
  const t = sumMetrics(rows)
  const c = computeMetrics(t)
  const raw = (k: ValueKey) => (k === 'ctr' || k === 'cpc' || k === 'roas' || k === 'engagements' ? c[k] : (t[k] ?? null))
  const card = (k: ValueKey) => formatStat(k, raw(k))
  const full = (k: ValueKey) => formatValue(k, raw(k))
  /** 마지막 값이 줄인 꼴(10만·100만 원 이상)이면 굴러가는 동안에도 줄인 꼴로 */
  const fmt = (k: ValueKey) => {
    const compact = card(k).compacted
    return (n: number) => formatValue(k, n, compact ? 'compact' : 'full')
  }
  const join = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' · ') || undefined
  const out: Stat[] = []
  if (present.has('impressions')) {
    const v = card('impressions')
    out.push({ key: 'impressions', label: '노출', value: raw('impressions'), format: fmt('impressions'), hint: join(v.compacted && `${full('impressions')}회`, present.has('reach') && `도달 ${card('reach').text}(단순 합계)`) })
  }
  if (present.has('clicks')) {
    const v = card('clicks')
    out.push({ key: 'clicks', label: '클릭', value: raw('clicks'), format: fmt('clicks'), hint: join(v.compacted && `${full('clicks')}회`, present.has('cpc') && `CPC ${full('cpc')}`) })
  }
  if (present.has('ctr')) out.push({ key: 'ctr', label: 'CTR', value: raw('ctr'), format: fmt('ctr'), hint: VALUE_HINT.ctr })
  if (present.has('spend')) {
    const v = card('spend')
    out.push({ key: 'spend', label: '지출', value: raw('spend'), format: fmt('spend'), hint: v.compacted ? full('spend') : '광고비 합계' })
  }
  if (present.has('revenue')) {
    const v = card('revenue')
    out.push({
      key: 'revenue',
      label: present.has('purchases') ? '구매 · 매출' : '매출',
      value: raw('revenue'),
      format: fmt('revenue'),
      hint: join(present.has('purchases') && `구매 ${full('purchases')}건`, v.compacted && full('revenue')) ?? '구매 전환값 합계',
    })
  } else if (present.has('purchases')) {
    out.push({ key: 'purchases', label: '구매', value: raw('purchases'), format: (n) => `${formatValue('purchases', n)}건` })
  }
  if (present.has('roas')) out.push({ key: 'roas', label: 'ROAS', value: raw('roas'), format: fmt('roas'), hint: VALUE_HINT.roas })
  if (present.has('views')) {
    const v = card('views')
    out.push({ key: 'views', label: '조회수', value: raw('views'), format: fmt('views'), hint: v.compacted ? `${full('views')}회` : '동영상 재생·조회 합계' })
  }
  if (present.has('engagements')) {
    const names = { likes: '좋아요', comments: '댓글', saves: '저장', shares: '공유' } as const
    const parts = (['likes', 'comments', 'saves', 'shares'] as const).filter((k) => present.has(k)).map((k) => `${names[k]} ${formatNumber(t[k] ?? null)}`)
    out.push({ key: 'engagements', label: '참여', value: raw('engagements'), format: fmt('engagements'), hint: parts.join(' · ') })
  }
  return out
}

/**
 * 캠페인 연결 — 고르기만 하면 저장하지 않고 '연결'·'연결 해제' 버튼으로 확정합니다.
 * (선택 상자가 바로 저장하면, 키보드 ↑↓로 옵션을 훑는 순간 첫 캠페인에 연결되고 상자가 잠겨 포커스를 잃습니다.)
 */
function CampaignLink({ upload }: { upload: PerformanceUpload }) {
  const campaigns = useCampaignOptions()
  const link = useLinkUpload(upload.id)
  const [linked, flashLinked] = useFlash()
  const saved = upload.campaign_id ? String(upload.campaign_id) : ''
  const [draft, setDraft] = useState(saved)
  // 서버 값이 바뀌면(저장 성공·다른 탭에서 바뀌어 다시 불러옴) 고르던 값을 서버 값으로 맞춥니다.
  const [prevSaved, setPrevSaved] = useState(saved)
  if (saved !== prevSaved) {
    setPrevSaved(saved)
    setDraft(saved)
  }
  const dirty = draft !== saved
  const known = campaigns.data?.some((c) => c.id === upload.campaign_id)

  function save() {
    if (!dirty || link.isPending) return
    const next = draft ? Number(draft) : null
    // expected: 화면이 보고 있는 연결 — 그사이 다른 탭에서 바뀌었으면 서버가 409 로 알려 주고 덮어쓰지 않습니다.
    link.mutate(
      { campaignId: next, expected: upload.campaign_id },
      {
        onSuccess: (res) => {
          flashLinked()
          toast.success(next ? `캠페인 '${res.upload.campaign_name}'에 연결했어요` : '캠페인 연결을 해제했어요', {
            description: next ? '캠페인 상세의 성과 탭에서도 이 파일을 볼 수 있어요.' : undefined,
          })
        },
        // 409(다른 곳에서 바뀜)·404(이미 지워짐)는 서버 안내를 보여 주고, 화면은 최신 상태로 다시 불러옵니다(api.ts).
        onError: (err) => toast.error(errorMessage(err)),
      },
    )
  }

  return (
    <>
      <Field label="캠페인 연결" htmlFor="perf-link" className="w-full sm:w-72">
        <Select id="perf-link" value={draft} disabled={campaigns.isLoading} onChange={(e) => setDraft(e.target.value)}>
          <option value="">연결 안 함</option>
          {upload.campaign_id && !known && <option value={upload.campaign_id}>{upload.campaign_name ?? `캠페인 #${upload.campaign_id}`}</option>}
          {campaigns.data?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} · {c.advertiser.company_name}
            </option>
          ))}
        </Select>
      </Field>
      {dirty ? (
        <>
          <Button onClick={save} loading={link.isPending} icon={<Link2 className="size-4" />}>
            {draft ? '연결' : '연결 해제'}
          </Button>
          <Button variant="ghost" onClick={() => setDraft(saved)} disabled={link.isPending}>
            취소
          </Button>
        </>
      ) : upload.campaign_id ? (
        <LinkButton to={`/admin/campaigns/${upload.campaign_id}`} variant="ghost" size="md" icon={linked ? undefined : <ExternalLink className="size-4" />} className="px-2.5">
          {linked ? '연결했어요' : '캠페인 보기'}
        </LinkButton>
      ) : linked ? (
        <span role="status" className="inline-flex h-9 items-center gap-1.5 px-2.5 text-sm font-medium text-ink-2">
          연결을 해제했어요
        </span>
      ) : null}
    </>
  )
}

function DetailBody({ detail }: { detail: PerformanceUploadDetail }) {
  const navigate = useNavigate()
  const { upload, rows } = detail
  usePageTitle(upload.filename)
  const del = useDeleteUpload()
  const [confirm, setConfirm] = useState(false)
  /** '지우기' 빠른 두 번 클릭에 DELETE 가 두 번 가지 않게 */
  const deleting = useRef(false)
  const [campaignFilter, setCampaignFilter] = useState('')

  const campaignNames = useMemo(() => [...new Set(rows.map((r) => r.campaign_name))], [rows])
  const filtered = useMemo(() => (campaignFilter ? rows.filter((r) => r.campaign_name === campaignFilter) : rows), [rows, campaignFilter])
  // 카드·차트·표의 열은 파일 전체 기준으로 고정합니다(필터를 바꿔도 자리가 흔들리지 않게).
  const present = useMemo(() => presentValues(detail.summary.totals, detail.summary.computed), [detail.summary])
  const stats = useMemo(() => buildStats(present, filtered), [present, filtered])
  const dims = useMemo(() => PERF_TEXT_KEYS.filter((k) => upload.columns.includes(k)) as PerfTextKey[], [upload.columns])
  /** 차트 기준: 캠페인이 여럿이면 캠페인, 아니면 값 종류가 가장 많은 묶음 열(광고 세트·광고·인플루언서) */
  const preferredDim = (filter: string): PerfTextKey => {
    if (!filter && campaignNames.length > 1) return 'campaign'
    const subset = filter ? rows.filter((r) => r.campaign_name === filter) : rows
    let best: PerfTextKey = 'campaign'
    let bestCount = 1
    for (const d of dims) {
      if (d === 'campaign') continue
      const count = new Set(subset.map((r) => r.data[d] ?? '')).size
      if (count > bestCount) {
        best = d
        bestCount = count
      }
    }
    return best
  }
  const [dim, setDim] = useState<PerfTextKey>(() => preferredDim(''))
  const [metric, setMetric] = useState<ChartMetric>(() => defaultChartMetric(present))
  const sample = isSampleUpload(upload)
  const range = formatRange(detail.summary.date_range)
  // 카드 폭이 좁으면 '738,000원'이 숫자 중간에서 줄바꿈됩니다 — 사이드바가 있는 1440px 에서도 값이 한 줄에 들어가게 열 수를 정합니다.
  const statCols = stats.length <= 4 ? 'xl:grid-cols-4' : stats.length <= 6 ? 'lg:grid-cols-3' : 'xl:grid-cols-4'

  return (
    <div className="space-y-6">
      <LinkButton to="/admin/performance" variant="ghost" size="sm" icon={<ArrowLeft className="size-4" />} className="-ml-2">
        성과
      </LinkButton>

      <PageHeader
        className="sf-rise items-end"
        title={<span className="break-all">{upload.filename}</span>}
        titleAside={sample ? <DemoBadge label="샘플" title="화면 확인용 가상 데이터예요. 실제 광고 계정 값이 아니에요." /> : undefined}
        description={[encodingLabel(upload.encoding), `${formatDateTime(upload.uploaded_at)} · ${upload.uploaded_by}`, `${formatNumber(upload.row_count)}행`, range ? `기간 ${range}` : null].filter(Boolean).join(' · ')}
        actions={
          <div className="flex w-full flex-wrap items-end gap-2 sm:w-auto">
            <CampaignLink upload={upload} />
            <Button variant="danger-outline" icon={<Trash2 className="size-4" />} onClick={() => setConfirm(true)}>
              삭제
            </Button>
          </div>
        }
      />

      {sample && (
        <Notice tone="demo" title="샘플 데이터예요">
          화면 확인용으로 만든 가상의 Meta 광고 관리자 내보내기예요. 실제 광고 계정 값이 아니니 필요 없으면 지워도 돼요.
        </Notice>
      )}

      {upload.warnings.length > 0 && (
        <Notice tone="warn" title={`읽으면서 확인한 점 ${upload.warnings.length}건 · 저장은 됐어요`}>
          <ul className="mt-1 space-y-1">
            {upload.warnings.map((w, i) => (
              <li key={i} className="flex gap-2">
                <span className="mt-2 size-1 shrink-0 rounded-full bg-amber-700" aria-hidden />
                <span className="min-w-0 break-words">{w}</span>
              </li>
            ))}
          </ul>
        </Notice>
      )}

      {campaignNames.length > 1 && (
        <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
          <Field label="캠페인 이름으로 보기" htmlFor="perf-filter" className="w-full sm:w-96">
            <Select
              id="perf-filter"
              value={campaignFilter}
              onChange={(e) => {
                setCampaignFilter(e.target.value)
                setDim(preferredDim(e.target.value))
              }}
            >
              <option value="">전체 캠페인 ({campaignNames.length}개)</option>
              {campaignNames.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          </Field>
          <p className="pb-2.5 text-[13px] text-ink-2">
            {campaignFilter ? (
              <>
                <span className="tabular font-semibold text-ink">{formatNumber(filtered.length)}</span>행만 보는 중 ·{' '}
                <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => { setCampaignFilter(''); setDim(preferredDim('')) }}>
                  전체 보기
                </button>
              </>
            ) : (
              '아래 숫자·차트·표가 모두 이 선택을 따라요.'
            )}
          </p>
        </div>
      )}

      {stats.length > 0 && (
        <div className={cn('sf-rise grid grid-cols-2 gap-3 sm:gap-4', statCols)} style={riseStyle(1)}>
          {stats.map((s) => (
            <StatCard
              key={s.key}
              label={s.label}
              value={s.value === null ? '-' : <CountUp value={s.value} format={s.format} />}
              hint={s.hint}
              className="min-w-0 max-sm:p-3.5 [&_p]:break-words"
            />
          ))}
        </div>
      )}

      {/* 이 화면의 주인공 — 묶음별 차트 하나. 숫자 카드는 그 위의 요약입니다. */}
      <div className="sf-rise" style={riseStyle(2)}>
        <PerfChartCard rows={filtered} dims={dims} dim={dim} onDimChange={setDim} metric={metric} onMetricChange={setMetric} present={present} />
      </div>

      <div className="sf-rise" style={riseStyle(3)}>
        <PerfTableCard rows={filtered} columns={upload.columns} filterLabel={campaignFilter ? `'${campaignFilter}'만` : undefined} />
      </div>

      <ConfirmDialog
        open={confirm}
        onClose={() => {
          setConfirm(false)
          del.reset()
        }}
        onConfirm={() => {
          if (deleting.current || del.isPending) return
          deleting.current = true
          del.mutate(upload.id, {
            onSuccess: () => {
              toast.success(`'${upload.filename}' 업로드를 지웠어요`)
              navigate('/admin/performance', { replace: true })
            },
            onError: (err) => {
              deleting.current = false
              // 다른 탭에서 이미 지운 경우 — 실패가 아니라 이미 원하는 상태이므로 목록으로 갑니다.
              if (err instanceof ApiError && err.status === 404) {
                toast.info(`'${upload.filename}' 업로드는 이미 지워졌어요`, { description: '다른 탭이나 다른 운영자가 먼저 지웠어요.' })
                navigate('/admin/performance', { replace: true })
              }
            },
          })
        }}
        title="이 업로드를 지울까요?"
        description="지우면 되돌릴 수 없어요. 원본 CSV 파일은 그대로 있으니 필요하면 다시 올릴 수 있어요."
        confirmLabel="지우기"
        variant="danger"
        loading={del.isPending}
      >
        <div className="space-y-3">
          <div className="flex items-start gap-3 rounded-xl border border-line bg-slate-50/70 px-3 py-2.5">
            <FileSpreadsheet className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
            <div className="min-w-0 text-[13px]">
              <p className="break-all font-medium text-ink">{upload.filename}</p>
              <p className="mt-0.5 text-ink-2">
                {formatNumber(upload.row_count)}행{upload.campaign_name ? ` · 캠페인 '${upload.campaign_name}' 연결` : ' · 캠페인 연결 안 함'}
              </p>
            </div>
          </div>
          {del.error ? <ErrorAlert error={del.error} title="지우지 못했어요" /> : null}
        </div>
      </ConfirmDialog>
    </div>
  )
}

/** 업로드를 불러오기 전·찾지 못했을 때의 탭 제목 */
function DetailTitle() {
  usePageTitle('성과 업로드')
  return null
}

export default function UploadDetail({ id }: { id: number }) {
  const q = usePerformanceUpload(id)
  if (q.isLoading) {
    return (
      <>
        <DetailTitle />
        <LoadingBlock label="성과 CSV를 불러오는 중…" />
      </>
    )
  }
  if (q.error) {
    if (q.error instanceof ApiError && q.error.status === 404) {
      return (
        <div className="space-y-6">
          <DetailTitle />
          <EmptyState
            titleAs="h1"
            illustration="paperStack"
            title="성과 업로드를 찾을 수 없어요"
            description="이미 지워졌거나 주소가 잘못됐어요. 목록에서 다시 골라 주세요."
            action={<LinkButton to="/admin/performance">성과로 돌아가기</LinkButton>}
          />
        </div>
      )
    }
    return (
      <div className="space-y-4">
        <DetailTitle />
        <LinkButton to="/admin/performance" variant="ghost" size="sm" icon={<ArrowLeft className="size-4" />} className="-ml-2">
          성과
        </LinkButton>
        <ErrorAlert error={q.error} title="성과 CSV를 불러오지 못했어요" onRetry={() => void q.refetch()} />
      </div>
    )
  }
  if (!q.data) return null
  return <DetailBody key={q.data.upload.id} detail={q.data} />
}
