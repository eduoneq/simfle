/** CSV 올리기 카드 — 캠페인 연결(선택) + 끌어다 놓기/파일 고르기 + 읽는 동안 파형 + 형식 오류 안내 */
import { useRef, useState, type DragEvent } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { CloudUpload, FileSpreadsheet, Upload, X } from 'lucide-react'
import { PERF_MAX_FILE_BYTES, PERF_MAX_ROWS, formatUploadSize } from '../../../shared/performance'
import { Button } from '@/components/ui/button'
import { Field, Select } from '@/components/ui/form'
import { Waveform } from '@/components/ui/motion'
import { Card } from '@/components/ui/surface'
import { cn } from '@/lib/cn'
import { formatBytes, formatNumber } from '@/lib/format'
import { useCampaignOptions, useUploadCsv } from './api'
import { ColumnHelp } from './ColumnHelp'
import { CsvErrorPanel } from './CsvErrorPanel'

export function UploadPanel({ initialCampaignId }: { initialCampaignId?: number }) {
  const navigate = useNavigate()
  const campaigns = useCampaignOptions()
  const upload = useUploadCsv()
  const inputRef = useRef<HTMLInputElement>(null)
  const errorRef = useRef<HTMLDivElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [campaignId, setCampaignId] = useState(initialCampaignId ? String(initialCampaignId) : '')
  const [localError, setLocalError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  /** 같은 파일이 두 번 올라가지 않게 — 버튼이 비활성으로 바뀌기 전(빠른 두 번 클릭·Enter 연타)의 두 번째 요청을 막습니다. */
  const submitting = useRef(false)

  const showError = () => window.setTimeout(() => errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 60)

  function pick(next: File | null | undefined) {
    upload.reset()
    setLocalError(null)
    if (!next) return
    if (next.size > PERF_MAX_FILE_BYTES) {
      setFile(null)
      setLocalError(`파일이 너무 커요 (${formatUploadSize(next.size)}). 5MB 이하의 CSV만 올릴 수 있어요. 기간이나 캠페인을 나눠 내보낸 뒤 올려 주세요.`)
      showError()
      return
    }
    setFile(next)
  }

  // 고른 캠페인(처음에는 주소의 ?campaign_id)이 목록에 없으면 선택 상자에 보이는 대로 '연결하지 않음'으로 올립니다
  // — 보이지 않는 번호를 보내 실패하지 않게. 목록에서 다른 캠페인을 고르면 그 값이 그대로 쓰입니다.
  const selectedCampaignMissing = !!campaignId && campaigns.isSuccess && !campaigns.data.some((c) => String(c.id) === campaignId)
  const effectiveCampaignId = selectedCampaignMissing ? '' : campaignId

  function submit() {
    if (submitting.current || upload.isPending) return
    if (!file) {
      setLocalError('올릴 CSV 파일을 먼저 골라 주세요.')
      return
    }
    submitting.current = true
    upload.mutate(
      { file, campaignId: effectiveCampaignId ? Number(effectiveCampaignId) : null },
      {
        onSuccess: (res) => {
          const w = res.upload.warnings.length
          toast.success(`성과 CSV를 올렸어요 · ${formatNumber(res.upload.row_count)}행`, {
            description: w ? `읽으면서 확인한 점 ${w}건이 있어요. 상세 화면 위쪽에서 확인해 주세요.` : undefined,
          })
          navigate(`/admin/performance/${res.upload.id}`)
        },
        onError: () => {
          submitting.current = false
          showError()
        },
      },
    )
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragging(false)
    if (upload.isPending) return
    const files = e.dataTransfer.files
    if (files && files.length > 1) toast.info('한 번에 파일 1개만 올릴 수 있어 첫 번째 파일만 골랐어요', { description: files[0].name })
    pick(files?.[0])
  }

  const reading = upload.isPending

  return (
    <Card className="overflow-hidden">
      <div className="space-y-5 p-5 sm:p-6">
        <Field
          label="캠페인 연결"
          htmlFor="perf-campaign"
          className="max-w-md"
          aside={<span className="text-xs text-ink-3">선택</span>}
          error={campaigns.isError ? '캠페인 목록을 불러오지 못했어요. 연결 없이 올린 뒤 상세 화면에서 연결할 수 있어요.' : selectedCampaignMissing ? '주소에 있는 캠페인을 찾을 수 없어요. 목록에서 다시 골라 주세요.' : undefined}
          hint="고르지 않아도 올릴 수 있고, 올린 뒤 상세 화면에서 연결할 수 있어요."
        >
          <Select id="perf-campaign" value={effectiveCampaignId} onChange={(e) => setCampaignId(e.target.value)} disabled={campaigns.isLoading || reading}>
            <option value="">{campaigns.isLoading ? '캠페인 목록을 불러오는 중…' : '연결하지 않음'}</option>
            {campaigns.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.advertiser.company_name}
              </option>
            ))}
          </Select>
        </Field>

        <div
          role="group"
          aria-label="CSV 파일 끌어다 놓기"
          aria-busy={reading || undefined}
          onDragEnter={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragOver={(e) => {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
          }}
          onDrop={onDrop}
          className={cn(
            'flex min-h-44 flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors',
            dragging ? 'border-brand-600 bg-brand-50' : 'border-line-strong bg-slate-50 hover:border-slate-300',
          )}
        >
          {reading ? (
            // 파일을 읽는 동안: simfle 이 일하는 중이라는 파형(진행 중일 때만 움직임)
            <>
              <Waveform bars={16} tone="brand" className="h-8" label="파일을 읽는 중" />
              <p className="text-sm font-medium text-ink">파일을 읽는 중이에요</p>
              <p className="text-xs text-ink-2">인코딩·구분자·열 이름을 확인하고 있어요</p>
            </>
          ) : (
            <>
              <CloudUpload className="size-6 text-ink-3" aria-hidden />
              <p className="text-sm font-medium text-ink">{dragging ? '여기에 놓으면 이 파일을 골라요' : 'CSV 파일을 여기에 끌어다 놓거나'}</p>
              <Button variant="outline" size="sm" onClick={() => inputRef.current?.click()}>
                파일 고르기
              </Button>
              <p className="text-xs leading-relaxed text-ink-2">
                Meta 광고 관리자 내보내기(한국어·영어) · 시딩 시트 · 템플릿
                <br />
                UTF-8·한글 엑셀(CP949)·유니코드 텍스트 · 쉼표·탭·세미콜론 구분 · 최대 5MB · {formatNumber(PERF_MAX_ROWS)}행
              </p>
            </>
          )}
          <input
            ref={inputRef}
            id="perf-file"
            type="file"
            // 엑셀 '유니코드 텍스트(*.txt)'·탭 구분(*.tsv)도 고를 수 있게 합니다(서버가 인코딩·구분자를 알아봅니다).
            accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
            aria-label="성과 CSV 파일"
            className="hidden"
            onChange={(e) => {
              pick(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          {file ? (
            <div className="flex min-w-0 flex-1 items-center gap-3 rounded-xl border border-line bg-white px-3 py-2.5">
              <FileSpreadsheet className="size-5 shrink-0 text-ink-3" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-ink" title={file.name}>
                  {file.name}
                </p>
                <p className="text-xs text-ink-2">{formatBytes(file.size)} · 올릴 준비가 됐어요</p>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="고른 파일 빼기"
                onClick={() => {
                  setFile(null)
                  upload.reset()
                }}
                disabled={reading}
              >
                <X className="size-4" />
              </Button>
            </div>
          ) : (
            <p className="flex-1 text-[13px] text-ink-3">아직 고른 파일이 없어요</p>
          )}
          <Button onClick={submit} loading={reading} disabled={!file} icon={<Upload className="size-4" />} className="sm:min-w-28">
            올리기
          </Button>
        </div>
      </div>

      {(localError || upload.error) && (
        <div ref={errorRef} className="border-t border-line p-4 sm:p-5">
          {localError ? (
            <CsvErrorPanel error={new Error(localError)} />
          ) : (
            <CsvErrorPanel error={upload.error} filename={file?.name} onDismiss={() => upload.reset()} />
          )}
        </div>
      )}

      <div className="border-t border-line p-4 sm:px-6">
        <ColumnHelp />
      </div>
    </Card>
  )
}
