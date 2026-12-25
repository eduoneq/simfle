/**
 * 시트 가져오기 (/admin/import) — 인플루언서·검색어 시트 CSV 올리기 + 가져온 인플루언서 거르기. 크롤링이 아니라 사람이 올린 파일만 반영합니다.
 * 메뉴에서 빠져 인플루언서 검색 화면 머리의 '시트 가져오기'로 엽니다(메뉴 '인플루언서'가 켜짐).
 * 예전에 여기 있던 '성과 수동 입력'은 성과 화면(/admin/performance?input=manual)의 '직접 입력'으로 옮겼습니다.
 * 보이는 입력: 올릴 시트의 국가 · CSV 파일 · 국가 · 수집일 · 검색 (5칸)
 * 올리기는 두 단계입니다: 파일을 고르면 미리보기(dry_run, 저장하지 않음)로 국가·행 수·추가/갱신 수·오류 행을 먼저 보여 주고,
 * 주 버튼 [반영하기]를 눌러야 저장합니다. 미리보기 중에 국가를 바꾸면 그 국가로 다시 미리 봅니다.
 */
import { useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { FileSpreadsheet, Upload } from 'lucide-react'
import { api } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button } from '@/components/ui/button'
import { Field, Input, Select } from '@/components/ui/form'
import { EmptyState, ErrorAlert, LoadingBlock, PageHeader } from '@/components/ui/feedback'
import { Waveform, riseStyle } from '@/components/ui/motion'
import { Card, CardHeader } from '@/components/ui/surface'

interface ImportResponse {
  kind: string
  inserted: number
  updated: number
  errors: Array<{ row: number; message: string }>
}

type SheetCountry = 'KR' | 'BR'
/** 미리보기 중인 파일 — 반영하기를 누르면 이 내용 그대로 다시 보냅니다. */
interface PendingFile {
  csv: string
  name: string
}

interface AdRow {
  id: number
  country: string
  keyword: string
  handle: string
  followers: string | null
  brand: string | null
  type: string | null
  collected_on: string | null
  source_file: string | null
  contact: string | null
}

const COUNTRY_LABEL: Record<string, string> = { KR: '한국', BR: '브라질' }

export default function ImportPage() {
  usePageTitle('시트 가져오기')
  const fileId = useId()
  const fileRef = useRef<HTMLInputElement>(null)
  const [country, setCountry] = useState<SheetCountry>('KR')
  const [fileName, setFileName] = useState<string | null>(null)
  const [pending, setPending] = useState<PendingFile | null>(null)
  const [filterCountry, setFilterCountry] = useState('')
  const [collected, setCollected] = useState('')
  const [q, setQ] = useState('')
  const [uploadNote, setUploadNote] = useState<ImportResponse | null>(null)
  const [readError, setReadError] = useState<string | null>(null)

  const list = useQuery({
    queryKey: ['ad-influencers', filterCountry, collected, q],
    queryFn: () => {
      const p = new URLSearchParams()
      if (filterCountry) p.set('country', filterCountry)
      if (collected) p.set('collected_on', collected)
      if (q) p.set('q', q)
      return api<{ items: AdRow[]; note: string }>(`/api/admin/ad-influencers?${p.toString()}`)
    },
  })
  // 1단계: 미리보기 — 같은 응답 모양이지만 서버는 저장하지 않습니다(dry_run).
  const preview = useMutation({
    mutationFn: (v: { csv: string; country: SheetCountry; name: string }) =>
      api<ImportResponse>('/api/admin/sheet-import', { method: 'POST', body: { csv: v.csv, country: v.country, source_file: v.name, dry_run: true } }),
  })
  // 2단계: 반영하기 — 미리 본 파일을 그대로 저장합니다.
  const upload = useMutation({
    mutationFn: (v: { csv: string; country: SheetCountry; name: string }) =>
      api<ImportResponse>('/api/admin/sheet-import', { method: 'POST', body: { csv: v.csv, country: v.country, source_file: v.name } }),
    onSuccess: (data) => {
      setReadError(null)
      setPending(null)
      preview.reset()
      setUploadNote(data)
      list.refetch()
    },
  })
  const rowErrors = (pending ? preview.data?.errors : uploadNote?.errors) ?? []
  const items = list.data?.items ?? []
  const reading = preview.isPending || upload.isPending
  const pickFile = () => fileRef.current?.click()
  const runPreview = (file: PendingFile, c: SheetCountry) => {
    setUploadNote(null)
    upload.reset()
    preview.mutate({ csv: file.csv, country: c, name: file.name })
  }
  const shown = pending ? preview.data : null
  const validRows = shown ? shown.inserted + shown.updated : 0

  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        className="sf-rise"
        title="시트 가져오기"
        description="사람이 고른 시트 파일만 반영해요. 사이트를 돌며 모으지 않아요. 연락처는 운영자 화면에서만 보여요."
      />

      {/* 1. 시트 CSV 올리기 — 이 화면의 주 버튼 '파일 고르기' */}
      <Card className="sf-rise" style={riseStyle(1)}>
        <CardHeader title="시트 CSV 올리기" description="엑셀 파일은 그대로 올릴 수 없어요. 엑셀에서 CSV UTF-8 형식으로 저장한 뒤 올려 주세요." />
        <div className="space-y-4 p-5">
          <div className="space-y-3 rounded-xl bg-slate-50 px-4 py-3 text-[13px] leading-relaxed">
            <div>
              <p className="font-semibold text-ink">인플루언서 시트 머리글</p>
              <p className="mt-1 break-all text-xs leading-relaxed text-ink-2">검색어,인플루언서,인스타그램 링크,연락처,팔로워,브랜드,유형,수집일</p>
            </div>
            <div>
              <p className="font-semibold text-ink">검색어 시트 머리글</p>
              <p className="mt-1 break-all text-xs leading-relaxed text-ink-2">검색어,카테고리,수집일,집행 중인 광고,광고 계정,인플루언서 협업,직접 집행</p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-end">
            <Field label="올릴 시트의 국가" htmlFor={`${fileId}-country`}>
              <Select
                id={`${fileId}-country`}
                value={country}
                disabled={reading}
                onChange={(e) => {
                  const next = e.target.value as SheetCountry
                  setCountry(next)
                  if (pending) runPreview(pending, next)
                }}
              >
                <option value="KR">한국</option>
                <option value="BR">브라질</option>
              </Select>
            </Field>
            <Field label="CSV 파일" htmlFor={`${fileId}-pick`}>
              {/* 브라우저 기본 파일 칸(영문 'Choose File') 대신 한국어 버튼 + 고른 파일 이름 */}
              <div className="flex min-w-0 items-center gap-3">
                {/* 미리보기가 떠 있으면 주 버튼은 [반영하기] 하나 — 파일 고르기는 보조 버튼으로 내립니다 */}
                <Button id={`${fileId}-pick`} variant={pending ? 'outline' : 'primary'} icon={<Upload className="size-4" />} loading={preview.isPending} disabled={upload.isPending} onClick={pickFile} className="h-10">
                  {pending ? '다른 파일 고르기' : '파일 고르기'}
                </Button>
                <span className="min-w-0 truncate text-[13px] text-ink-2" title={fileName ?? undefined}>
                  {fileName ?? '고른 파일 없음'}
                </span>
              </div>
            </Field>
            <input
              id={fileId}
              ref={fileRef}
              className="hidden"
              type="file"
              accept=".csv,text/csv"
              aria-label="시트 CSV 파일"
              tabIndex={-1}
              onChange={async (e) => {
                const input = e.currentTarget
                const file = input.files?.[0]
                input.value = ''
                if (!file) return
                setFileName(file.name)
                setReadError(null)
                setUploadNote(null)
                setPending(null)
                preview.reset()
                try {
                  const next = { csv: await file.text(), name: file.name }
                  setPending(next)
                  runPreview(next, country)
                } catch {
                  setReadError('파일을 읽지 못했어요. 엑셀에서 CSV UTF-8로 다시 저장해 주세요.')
                }
              }}
            />
          </div>

          {reading && (
            // 시트를 읽는 동안만 움직이는 파형
            <div role="status" className="flex items-center gap-3 rounded-xl border border-line px-4 py-3 text-[13px] text-ink-2">
              <Waveform bars={14} tone="brand" className="h-5" />
              {upload.isPending ? '시트를 반영하는 중이에요' : '시트를 읽는 중이에요'}
            </div>
          )}
          {readError && <ErrorAlert error={new Error(readError)} title="CSV를 읽지 못했어요" />}
          {preview.isError && <ErrorAlert error={preview.error} title="CSV를 미리 보지 못했어요" />}
          {upload.isError && <ErrorAlert error={upload.error} title="CSV를 반영하지 못했어요" />}
          {shown && !reading && (
            <section aria-labelledby={`${fileId}-preview`} className="space-y-3 rounded-xl border border-line px-4 py-3 text-[13px] text-ink">
              <div>
                <h3 id={`${fileId}-preview`} className="font-semibold">
                  미리보기 · 아직 저장하지 않았어요
                </h3>
                <p className="mt-1 text-ink-2">
                  {shown.kind === 'influencers' ? '인플루언서' : '검색어'} 시트 · 국가 {COUNTRY_LABEL[country]} · 읽은 행{' '}
                  <span className="tabular font-semibold text-ink">{formatNumber(validRows + shown.errors.length)}</span> · 추가{' '}
                  <span className="tabular font-semibold text-ink">{formatNumber(shown.inserted)}</span> · 갱신{' '}
                  <span className="tabular font-semibold text-ink">{formatNumber(shown.updated)}</span>
                  {shown.errors.length > 0 && (
                    <>
                      {' · '}오류 <span className="tabular font-semibold text-status-danger">{formatNumber(shown.errors.length)}</span>행
                    </>
                  )}
                </p>
                <p className="mt-1 text-ink-2">
                  {validRows === 0
                    ? '반영할 행이 없어요. 아래 오류를 고친 파일을 다시 골라 주세요.'
                    : shown.errors.length > 0
                      ? '반영하면 오류가 있는 행은 빼고 저장해요. 고쳐서 넣으려면 파일을 고친 뒤 다시 골라 주세요.'
                      : '국가가 맞는지 확인한 뒤 반영해 주세요.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  disabled={validRows === 0}
                  onClick={() => {
                    if (pending) upload.mutate({ csv: pending.csv, country, name: pending.name })
                  }}
                >
                  반영하기
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setPending(null)
                    setFileName(null)
                    preview.reset()
                  }}
                >
                  취소
                </Button>
              </div>
            </section>
          )}
          {uploadNote && (
            <p role="status" className="rounded-xl border border-line bg-slate-50 px-4 py-3 text-[13px] text-ink">
              {uploadNote.kind === 'influencers' ? '인플루언서' : '검색어'} 시트를 반영했어요 · 추가 <span className="tabular font-semibold">{formatNumber(uploadNote.inserted)}</span> · 갱신{' '}
              <span className="tabular font-semibold">{formatNumber(uploadNote.updated)}</span>
            </p>
          )}
          {rowErrors.length > 0 && (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-800">
              <p className="font-semibold">
                {pending ? '반영하지 않을 행' : '반영하지 못한 행'} {formatNumber(rowErrors.length)}개
              </p>
              <ul className="mt-2 space-y-1">
                {rowErrors.slice(0, 30).map((err) => (
                  <li key={`${err.row}-${err.message}`}>
                    <span className="tabular font-semibold">{err.row}행</span> · {err.message}
                  </li>
                ))}
              </ul>
              {rowErrors.length > 30 && <p className="mt-2">외 <span className="tabular">{formatNumber(rowErrors.length - 30)}</span>행</p>}
            </div>
          )}
        </div>
      </Card>

      {/* 2. 가져온 인플루언서 */}
      <Card className="sf-rise" style={riseStyle(2)}>
        <CardHeader title="가져온 인플루언서" description="올린 시트에서 가져온 사람이에요. 국가·수집일·이름으로 거를 수 있어요." />
        <div className="space-y-4 p-5">
          <div className="grid gap-3 sm:grid-cols-[10rem_11rem_minmax(0,1fr)]">
            <Field label="국가" htmlFor={`${fileId}-filter-country`}>
              <Select id={`${fileId}-filter-country`} value={filterCountry} onChange={(e) => setFilterCountry(e.target.value)}>
                <option value="">전체</option>
                <option value="KR">한국</option>
                <option value="BR">브라질</option>
              </Select>
            </Field>
            <Field label="수집일" htmlFor={`${fileId}-collected`}>
              <Input id={`${fileId}-collected`} type="date" value={collected} onChange={(e) => setCollected(e.target.value)} />
            </Field>
            <Field label="검색" htmlFor={`${fileId}-q`}>
              <Input id={`${fileId}-q`} placeholder="이름·검색어" value={q} onChange={(e) => setQ(e.target.value)} />
            </Field>
          </div>
          {list.isError && <ErrorAlert error={list.error} title="목록을 불러오지 못했어요" onRetry={() => list.refetch()} />}
          {list.isLoading && <LoadingBlock label="가져온 인플루언서를 불러오는 중…" className="py-0" />}
          {!list.isLoading && list.data && items.length === 0 && (
            <EmptyState
              compact
              illustration="magnifierCards"
              title={filterCountry || collected || q ? '조건에 맞는 인플루언서가 없어요' : '가져온 인플루언서가 없어요'}
              description={filterCountry || collected || q ? undefined : '인플루언서 시트를 올리면 여기에 보여요.'}
              action={
                filterCountry || collected || q ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setFilterCountry('')
                      setCollected('')
                      setQ('')
                    }}
                  >
                    조건 지우기
                  </Button>
                ) : (
                  <Button variant="outline" size="sm" icon={<Upload className="size-4" />} onClick={pickFile}>
                    시트 파일 고르기
                  </Button>
                )
              }
            />
          )}
          {items.length > 0 && (
            <ul className="divide-y divide-line rounded-xl border border-line text-[13px]">
              {items.map((row) => (
                <li key={row.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-semibold text-ink">{row.handle}</span>
                    <span className="text-ink-2">
                      {COUNTRY_LABEL[row.country] ?? row.country} · {row.keyword}
                      {row.brand ? ` · ${row.brand}` : ''}
                      {row.collected_on ? (
                        <>
                          {' · '}
                          <span className="tabular">{row.collected_on}</span>
                        </>
                      ) : null}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-ink-2">
                      <FileSpreadsheet className="size-3" aria-hidden />
                      시트
                    </span>
                  </div>
                  {row.contact ? <p className="mt-1 text-ink-2">연락처(운영자만 보기): {row.contact}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>

      <p className="sf-rise text-[13px] text-ink-2" style={riseStyle(3)}>
        광고 성과 숫자를 직접 넣으려면{' '}
        <Link to="/admin/performance?input=manual" className="font-medium text-link hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-10 pointer-coarse:items-center">
          성과 화면의 직접 입력
        </Link>
        을 써 주세요.
      </p>
    </div>
  )
}
