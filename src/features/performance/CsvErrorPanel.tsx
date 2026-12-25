/** 형식 오류 안내 — 성과 CSV 검수 기준 "형식 오류는 안내가 보인다" (행·열 오류 + 고치는 방법 + 필요한 열) */
import { X } from 'lucide-react'
import { PERF_DELIMITER_LABEL, encodingLabel, isCsvFormatErrorDetails } from '../../../shared/performance'
import { Button } from '@/components/ui/button'
import { ErrorAlert } from '@/components/ui/feedback'
import { ApiError } from '@/lib/api'
import { formatNumber } from '@/lib/format'

function Chip({ children, tone = 'neutral' }: { children: string; tone?: 'neutral' | 'required' | 'metric' }) {
  const cls = {
    neutral: 'bg-slate-100 text-ink-2 ring-slate-200',
    required: 'bg-rose-50 text-rose-700 ring-rose-200',
    metric: 'bg-brand-50 text-brand-700 ring-brand-200',
  }[tone]
  return <span className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium ring-1 ring-inset ${cls}`}>{children}</span>
}

export function CsvErrorPanel({ error, filename, onDismiss }: { error: unknown; filename?: string; onDismiss?: () => void }) {
  const details = error instanceof ApiError && isCsvFormatErrorDetails(error.details) ? error.details : null
  if (!details) return <ErrorAlert error={error} title="파일을 올리지 못했어요" />

  const d = details.detected
  const facts = [
    filename,
    d?.encoding ? `인코딩 ${encodingLabel(d.encoding)}` : null,
    d?.delimiter ? `구분자 ${PERF_DELIMITER_LABEL[d.delimiter] ?? d.delimiter}` : null,
    typeof d?.data_rows === 'number' ? `데이터 ${formatNumber(d.data_rows)}행` : null,
  ].filter(Boolean)

  return (
    <section role="alert" aria-labelledby="csv-error-title" className="overflow-hidden rounded-2xl border border-rose-200 bg-white">
      <div className="flex items-start gap-4 border-b border-rose-100 bg-rose-50 px-4 py-4 sm:px-5">
        <div className="min-w-0 flex-1">
          <p id="csv-error-title" className="text-[15px] font-semibold text-rose-800">
            형식 오류가 있어 파일을 저장하지 않았어요
          </p>
          <p className="mt-1 text-sm leading-relaxed text-rose-900">{(error as ApiError).message}</p>
          {facts.length > 0 && <p className="mt-1.5 break-all text-xs text-rose-800">{facts.join(' · ')}</p>}
        </div>
        {onDismiss && (
          <Button variant="ghost" size="icon-sm" aria-label="오류 안내 닫기" onClick={onDismiss} className="-mr-1 -mt-1 text-rose-700 hover:bg-rose-100">
            <X className="size-4" />
          </Button>
        )}
      </div>

      {details.errors.length > 0 && (
        <div className="px-4 py-4 sm:px-5">
          <h3 className="text-[13px] font-semibold text-ink">
            고칠 곳 <span className="tabular text-rose-700">{formatNumber(details.error_count)}건</span>
            <span className="ml-2 font-normal text-ink-3">행 번호는 엑셀의 행 번호와 같아요(머리글 = {formatNumber(d?.header_row ?? 1)}행).</span>
          </h3>
          <ol className="mt-2 divide-y divide-line overflow-hidden rounded-xl border border-line">
            {details.errors.map((e, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2.5 text-[13px]">
                <span className="tabular w-14 shrink-0 font-semibold text-rose-700">{e.row ? `${formatNumber(e.row)}행` : '파일'}</span>
                {e.column && <Chip>{e.column}</Chip>}
                <span className="min-w-0 flex-1 basis-56 text-ink">{e.message}</span>
              </li>
            ))}
          </ol>
          {details.more > 0 && (
            <p className="mt-2 text-xs text-ink-2">
              외 <span className="tabular font-semibold">{formatNumber(details.more)}건</span> · 위 항목을 고친 뒤 다시 올리면 나머지도 확인할 수 있어요.
            </p>
          )}
        </div>
      )}

      <div className="grid gap-5 border-t border-line px-4 py-4 sm:px-5 md:grid-cols-2">
        <div>
          <h3 className="text-[13px] font-semibold text-ink">이렇게 고쳐 주세요</h3>
          <ul className="mt-2 space-y-1.5 text-[13px] leading-relaxed text-ink-2">
            {details.guidance.map((g, i) => (
              <li key={i} className="flex gap-2">
                <span className="mt-2 size-1.5 shrink-0 rounded-full bg-slate-400" aria-hidden />
                <span className="min-w-0">{g}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="space-y-3">
          <div>
            <h3 className="text-[13px] font-semibold text-ink">필수 열</h3>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {details.expected_columns.required.map((c) => (
                <Chip key={c} tone="required">
                  {c}
                </Chip>
              ))}
            </div>
          </div>
          <div>
            <h3 className="text-[13px] font-semibold text-ink">
              성과 숫자 열 <span className="font-normal text-ink-3">(1개 이상)</span>
            </h3>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {details.expected_columns.metrics.map((c) => (
                <Chip key={c} tone="metric">
                  {c}
                </Chip>
              ))}
            </div>
          </div>
          {d?.headers && d.headers.length > 0 && (
            <div>
              <h3 className="text-[13px] font-semibold text-ink">파일에서 읽은 머리글</h3>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {d.headers.map((h, i) => (
                  <Chip key={`${h}-${i}`}>{h}</Chip>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
