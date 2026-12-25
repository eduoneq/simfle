/**
 * 복원 — 목록의 백업을 고르거나 .json 파일을 올림 → 미리 보기(검증·행 수 비교) → '복원' 입력 → 복원 → 결과.
 * 복원 직전 상태는 서버가 '복원 전 자동' 백업으로 먼저 남기므로, 결과 화면에서 바로 되돌릴 수 있습니다.
 */
import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { toast } from 'sonner'
import { CheckCircle2, CloudUpload, Download, FileJson, History, RotateCcw, ShieldCheck, TriangleAlert, Undo2, X } from 'lucide-react'
import { EMAIL_STATUS_LABEL, JOB_STATUS_LABEL } from '../../../shared/domain'
import {
  BACKUP_MAX_UPLOAD_BYTES,
  RESTORE_CONFIRM_WORD,
  isRestoreConfirmed,
  sumCounts,
  tableLabel,
  type BackupListResponse,
  type BackupPreview,
  type RestoreResult,
} from '../../../shared/backup'
import { Button, buttonClass } from '@/components/ui/button'
import { ErrorAlert, LoadingBlock, Notice, Skeleton } from '@/components/ui/feedback'
import { Field, Input, Select } from '@/components/ui/form'
import { Card, CardBody, CardHeader, KeyValue, Table, TableWrap, Tabs, Td, Th, Tr } from '@/components/ui/surface'
import { ApiError, errorMessage } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatBytes, formatDateTime, formatNumber } from '@/lib/format'
import { downloadUrl, usePreviewBackup, useRestoreBackup, type RestoreSource } from './api'
import { ChecksumText, CountsGrid, KindBadge } from './parts'

type Mode = 'stored' | 'upload'

function Diff({ value }: { value: number | null }) {
  if (value === null) return <span className="text-ink-3">-</span>
  if (value === 0) return <span className="text-xs text-ink-3">같음</span>
  const up = value > 0
  return (
    <span className={cn('tabular inline-flex rounded-md px-1.5 py-0.5 text-xs font-medium', up ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700')}>
      {up ? '+' : '−'}
      {formatNumber(Math.abs(value))}
    </span>
  )
}

function CountsCompare({ preview, tables }: { preview: BackupPreview; tables: string[] }) {
  const cur = preview.counts_current
  const bak = preview.counts_backup
  const names = tables.length ? tables : Object.keys(cur)
  const curTotal = sumCounts(cur)
  const bakTotal = bak ? sumCounts(bak) : null
  return (
    <div className="overflow-hidden rounded-xl border border-line">
      <TableWrap>
        <Table className="text-[13px]">
          <thead>
            <tr>
              <Th>테이블</Th>
              <Th className="text-right">현재</Th>
              <Th className="text-right">백업</Th>
              <Th className="text-right">복원하면</Th>
            </tr>
          </thead>
          <tbody>
            {names.map((t) => {
              const c = cur[t] ?? 0
              const b = bak ? (bak[t] ?? 0) : null
              return (
                <Tr key={t}>
                  <Td className="py-2">
                    <span className="text-ink">{tableLabel(t)}</span>
                    <span className="ml-1.5 hidden font-mono text-xs text-ink-3 sm:inline">{t}</span>
                  </Td>
                  <Td className="tabular py-2 text-right text-ink-2">{formatNumber(c)}</Td>
                  <Td className="tabular py-2 text-right font-medium">{b === null ? '-' : formatNumber(b)}</Td>
                  <Td className="py-2 text-right">
                    <Diff value={b === null ? null : b - c} />
                  </Td>
                </Tr>
              )
            })}
            <Tr className="bg-slate-50">
              <Td className="border-b-0 py-2.5 font-semibold">합계</Td>
              <Td className="tabular border-b-0 py-2.5 text-right font-semibold text-ink-2">{formatNumber(curTotal)}</Td>
              <Td className="tabular border-b-0 py-2.5 text-right font-semibold">{bakTotal === null ? '-' : formatNumber(bakTotal)}</Td>
              <Td className="border-b-0 py-2.5 text-right">
                <Diff value={bakTotal === null ? null : bakTotal - curTotal} />
              </Td>
            </Tr>
          </tbody>
        </Table>
      </TableWrap>
    </div>
  )
}

function PreviewPanel({
  preview,
  tables,
  schemaVersion,
  confirm,
  onConfirmChange,
  onRestore,
  restoring,
  restoreError,
}: {
  preview: BackupPreview
  tables: string[]
  schemaVersion?: number
  confirm: string
  onConfirmChange: (v: string) => void
  onRestore: () => void
  restoring: boolean
  restoreError: unknown
}) {
  const { item } = preview
  const ready = preview.ok && isRestoreConfirmed(confirm)
  const curTotal = sumCounts(preview.counts_current)
  const bakTotal = preview.counts_backup ? sumCounts(preview.counts_backup) : 0

  function submit(e: FormEvent) {
    e.preventDefault()
    if (ready && !restoring) onRestore()
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="min-w-0 space-y-4">
        {preview.ok ? (
          <Notice tone="success" title="검증 통과" icon={<ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />}>
            형식 · DB 구조 버전 · 열 · 체크섬이 모두 맞아요. 이 백업으로 복원할 수 있어요.
          </Notice>
        ) : (
          <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-800">
            <p className="flex items-center gap-2 font-semibold">
              <TriangleAlert className="size-4 shrink-0" aria-hidden />이 파일로는 복원할 수 없어요
            </p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5 leading-relaxed">
              {preview.problems.map((p, i) => (
                <li key={i}>{p.message}</li>
              ))}
            </ul>
          </div>
        )}

        <KeyValue
          cols={2}
          items={[
            { label: '파일', value: <span className="break-all font-mono text-[12.5px]">{item.name}</span>, full: true },
            { label: '종류', value: <KindBadge kind={item.kind} /> },
            { label: '만든 시각', value: item.created_at ? formatDateTime(item.created_at) : '-' },
            {
              label: 'DB 구조 버전',
              value: (
                <span className={cn(item.schema_version !== null && schemaVersion !== undefined && item.schema_version !== schemaVersion && 'font-semibold text-rose-700')}>
                  {item.schema_version === null ? '-' : `v${item.schema_version}`}
                  {schemaVersion !== undefined && <span className="text-ink-3"> (현재 v{schemaVersion})</span>}
                </span>
              ),
            },
            { label: '크기 · 앱 버전', value: `${formatBytes(item.size)} · ${item.app_version ?? '-'}` },
            { label: '체크섬', value: <ChecksumText value={item.checksum} /> },
            ...(item.note ? [{ label: '메모', value: item.note, full: true }] : []),
          ]}
        />

        {preview.ok && (
          <form onSubmit={submit} className="space-y-3 rounded-xl border border-rose-200 bg-rose-50 p-4">
            <div>
              <p className="text-sm font-semibold text-rose-900">복원하면 현재 데이터가 바뀌어요</p>
              <p className="tabular mt-1 text-[13px] leading-relaxed text-rose-900">
                현재 {formatNumber(curTotal)}행이 백업 시점({formatDateTime(item.created_at)})의 {formatNumber(bakTotal)}행으로 바뀌어요. 직전 상태는 ‘복원 전 자동’ 백업으로 먼저 저장돼 언제든
                되돌릴 수 있어요.
              </p>
            </div>
            <Field
              label={
                <>
                  확인을 위해 <b className="text-rose-700">{RESTORE_CONFIRM_WORD}</b>을 입력해 주세요
                </>
              }
              htmlFor="restore-confirm"
            >
              <Input
                id="restore-confirm"
                value={confirm}
                onChange={(e) => onConfirmChange(e.target.value)}
                placeholder={RESTORE_CONFIRM_WORD}
                autoComplete="off"
                spellCheck={false}
                disabled={restoring}
                className="bg-white sm:max-w-[220px]"
              />
            </Field>
            <ErrorAlert error={restoreError} title="복원하지 못했어요" />
            <Button type="submit" variant="danger" disabled={!ready} loading={restoring} icon={<RotateCcw className="size-4" />} className="w-full sm:w-auto">
              이 백업으로 복원
            </Button>
          </form>
        )}
      </div>
      <div className="min-w-0">
        <p className="mb-2 text-xs font-medium text-ink-2">테이블별 행 수 — 현재와 백업 비교</p>
        <CountsCompare preview={preview} tables={tables} />
      </div>
    </div>
  )
}

function RestoreDone({ result, onAgain, onUndo }: { result: RestoreResult; onAgain: () => void; onUndo: () => void }) {
  const recovered = result.recovered.jobs + result.recovered.sends
  // 누른 버튼(복원 폼)이 사라지므로, 키보드 사용자가 결과에서 이어 갈 수 있게 포커스를 결과로 옮깁니다.
  const statusRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    statusRef.current?.focus({ preventScroll: true })
  }, [])
  return (
    <div className="space-y-4">
      <div ref={statusRef} tabIndex={-1} className="flex items-start gap-3 rounded-xl bg-emerald-50 px-4 py-3 outline-none ring-1 ring-emerald-200" role="status">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" aria-hidden />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-emerald-900">복원했어요</p>
          <p className="mt-0.5 break-words text-[13px] text-emerald-900">
            <span className="font-mono text-xs">{result.restored_from}</span>
            {result.source === 'upload' && ' (올린 파일)'} → {formatNumber(result.total_rows)}행 · {formatDateTime(result.restored_at)} · 외래 키·체크섬 검증 완료. 모든 화면의 데이터를
            새로 고쳤어요.
          </p>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-line p-4">
          <div>
            <p className="text-xs font-medium text-ink-2">복원 전 자동 백업 (되돌리기용)</p>
            <p className="mt-1 break-all font-mono text-[13px] text-ink">{result.pre_restore_backup}</p>
            <p className="mt-1 text-xs text-ink-2">이 백업으로 다시 복원하면 방금 복원하기 직전 상태로 돌아가요.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" icon={<Undo2 className="size-4" />} onClick={onUndo}>
              이 백업으로 되돌리기
            </Button>
            <a href={downloadUrl(result.pre_restore_backup)} download={result.pre_restore_backup} className={buttonClass('ghost', 'sm')}>
              <Download className="size-4" aria-hidden />
              내려받기
            </a>
          </div>
          {recovered > 0 && (
            <Notice tone="warn">
              백업에 ‘{JOB_STATUS_LABEL.running}’ 자동화 {result.recovered.jobs}건 · ‘{EMAIL_STATUS_LABEL.sending}’ 메일 {result.recovered.sends}건이 있어 실패로 돌렸어요. 해당 화면에서 다시 실행하거나 다시 확정해 주세요.
            </Notice>
          )}
          {result.pruned.length > 0 && (
            <Notice tone="info">
              복원 전 자동 백업을 만들면서 보관 개수를 넘은 오래된 백업 {formatNumber(result.pruned.length)}개를 정리했어요:{' '}
              <span className="break-all font-mono text-xs">{result.pruned.join(', ')}</span>
            </Notice>
          )}
        </div>
        <CountsGrid counts={result.counts} title="복원한 테이블별 행 수" />
      </div>
      <Button variant="ghost" size="sm" icon={<History className="size-4" />} onClick={onAgain}>
        다른 백업 복원하기
      </Button>
    </div>
  )
}

export function RestorePanel({ data, loading, initialName, onPick }: { data?: BackupListResponse; loading: boolean; initialName?: string; onPick: (name: string) => void }) {
  const preview = usePreviewBackup()
  const restore = useRestoreBackup()
  const [mode, setMode] = useState<Mode>('stored')
  const [name, setName] = useState(initialName ?? '')
  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState('')
  const [result, setResult] = useState<RestoreResult | null>(null)
  // 미리 본 뒤 데이터가 바뀌어(409 RESTORE_STALE) 미리 보기를 새로 고쳤을 때의 안내
  const [stale, setStale] = useState(false)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  // 빠르게 두 번 눌러도 복원 요청은 한 번만 — 화면이 '복원 중'으로 다시 그려지기 전에 들어온 두 번째 클릭을 막습니다.
  const restoring = useRef(false)
  const restorable = (data?.items ?? []).filter((i) => !i.error)
  const { mutate: runPreview } = preview

  // 목록에서 '복원'을 눌러 열었으면 바로 미리 봅니다.
  useEffect(() => {
    if (initialName) runPreview({ type: 'stored', name: initialName })
  }, [initialName, runPreview])

  function resetFlow() {
    setConfirm('')
    setStale(false)
    restore.reset()
  }

  function choose(next: string) {
    setName(next)
    resetFlow()
    if (next) preview.mutate({ type: 'stored', name: next })
    else preview.reset()
  }

  function pickFile(next: File | null | undefined) {
    setFileError(null)
    resetFlow()
    if (!next) return
    if (next.size > BACKUP_MAX_UPLOAD_BYTES) {
      setFile(null)
      preview.reset()
      setFileError(`파일이 너무 커요 (${formatBytes(next.size)}). 화면에서는 50MB 이하만 올릴 수 있어요. 더 큰 백업은 서버에서 npm run restore -- <파일> --yes로 복원해 주세요.`)
      return
    }
    setFile(next)
    preview.mutate({ type: 'upload', file: next })
  }

  function switchMode(next: Mode) {
    setMode(next)
    resetFlow()
    preview.reset()
    if (next === 'stored' && name) preview.mutate({ type: 'stored', name })
    if (next === 'upload' && file) preview.mutate({ type: 'upload', file })
  }

  const source: RestoreSource | null = mode === 'stored' ? (name ? { type: 'stored', name } : null) : file ? { type: 'upload', file } : null
  // 고른 백업이 목록에서 사라졌으면(삭제·정리) 낡은 미리 보기 대신 안내합니다.
  const missing = mode === 'stored' && !!name && !!data && !restorable.some((i) => i.name === name)

  function doRestore() {
    if (!source || restoring.current) return
    restoring.current = true
    const from = source
    restore.mutate(
      { source: from, confirm: confirm.normalize('NFC').trim(), expectedChecksum: preview.data?.current_checksum },
      {
        onSettled: () => {
          restoring.current = false
        },
        onSuccess: (r) => {
          setResult(r)
          toast.success('백업으로 복원했어요', { description: `${r.restored_from} · 복원 전 자동 백업: ${r.pre_restore_backup}` })
        },
        onError: (err) => {
          if (err instanceof ApiError && err.code === 'RESTORE_STALE') {
            // 다른 탭·다른 운영자가 데이터를 바꿨습니다 → 지금 기준으로 다시 미리 보고, 확인 문구를 다시 받습니다.
            restore.reset()
            setConfirm('')
            setStale(true)
            preview.mutate(from)
            toast.warning('미리 본 뒤 데이터가 바뀌어 미리 보기를 새로 고쳤어요', { description: '바뀐 행 수를 확인한 뒤 다시 복원해 주세요.' })
            return
          }
          toast.error(errorMessage(err))
        },
      },
    )
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragging(false)
    pickFile(e.dataTransfer.files?.[0])
  }

  return (
    <Card>
      <CardHeader
        title="복원"
        description="백업을 골라 미리 본 뒤 복원해요. 현재 데이터 전체가 백업 시점으로 바뀌고, 직전 상태는 자동으로 백업돼요."
      />
      <CardBody className="space-y-5">
        {result ? (
          <RestoreDone
            result={result}
            onUndo={() => onPick(result.pre_restore_backup)}
            onAgain={() => {
              setResult(null)
              setName('')
              setFile(null)
              resetFlow()
              preview.reset()
            }}
          />
        ) : (
          <>
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
              <Tabs<Mode>
                value={mode}
                onChange={switchMode}
                items={[
                  { key: 'stored', label: '목록에서 선택', count: restorable.length },
                  { key: 'upload', label: '파일 올리기' },
                ]}
                className="shrink-0 self-start"
              />
              <div className="min-w-0 flex-1">
                {mode === 'stored' ? (
                  loading ? (
                    <Skeleton className="h-10 w-full max-w-xl" />
                  ) : restorable.length === 0 ? null : (
                    <Field label="복원할 백업" htmlFor="restore-source" className="max-w-xl">
                      <Select id="restore-source" value={missing ? '' : name} onChange={(e) => choose(e.target.value)}>
                        <option value="">백업을 골라 주세요</option>
                        {restorable.map((i) => (
                          <option key={i.name} value={i.name}>
                            {formatDateTime(i.created_at)} · {i.kind === 'pre-restore' ? '복원 전 자동' : i.kind === 'cli' ? 'CLI' : i.kind === 'manual' ? '수동' : '기타'} · {i.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  )
                ) : (
                  <div className="max-w-xl space-y-2">
                    <div
                      role="group"
                      aria-label="백업 파일 끌어다 놓기"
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
                        'flex flex-col items-center gap-3 rounded-xl border-2 border-dashed px-4 py-5 text-center transition-colors sm:flex-row sm:text-left',
                        dragging ? 'border-brand-500 bg-brand-50' : 'border-line-strong bg-slate-50 hover:border-brand-300',
                      )}
                    >
                      <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-white text-ink-2 ring-1 ring-line">
                        <CloudUpload className="size-5" aria-hidden />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-ink">{dragging ? '여기에 놓으면 파일을 골라요' : '백업 파일(.json)을 끌어다 놓거나 골라 주세요'}</p>
                        <p className="text-xs text-ink-2">이 화면에서 내려받은 백업 · 최대 50MB</p>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => inputRef.current?.click()}>
                        파일 선택
                      </Button>
                      <input
                        ref={inputRef}
                        type="file"
                        accept=".json,application/json"
                        aria-label="백업 파일"
                        className="hidden"
                        onChange={(e) => {
                          pickFile(e.target.files?.[0])
                          e.target.value = ''
                        }}
                      />
                    </div>
                    {fileError && (
                      <p role="alert" className="text-xs font-medium text-status-danger">
                        {fileError}
                      </p>
                    )}
                    {file && (
                      <div className="flex items-center gap-3 rounded-xl border border-line bg-white px-3 py-2">
                        <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-ink-2">
                          <FileJson className="size-4" aria-hidden />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-ink" title={file.name}>
                            {file.name}
                          </p>
                          <p className="text-xs text-ink-2">{formatBytes(file.size)}</p>
                        </div>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="고른 파일 빼기"
                          onClick={() => {
                            setFile(null)
                            resetFlow()
                            preview.reset()
                          }}
                          disabled={restore.isPending}
                        >
                          <X className="size-4" />
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {missing ? (
              <Notice tone="warn" title="고른 백업이 목록에 없어요">
                <span className="break-all font-mono text-xs">{name}</span> 파일이 삭제됐거나 보관 개수 정리로 지워졌어요. 다른 백업을 골라 주세요.
              </Notice>
            ) : preview.isPending ? (
              <LoadingBlock className="py-0" label="백업 파일을 검증하는 중…" />
            ) : preview.error ? (
              <ErrorAlert
                error={preview.error}
                title="백업을 미리 보지 못했어요"
                onRetry={source ? () => preview.mutate(source) : undefined}
              />
            ) : preview.data ? (
              <div className="space-y-4">
                {stale && (
                  <Notice tone="warn" title="미리 본 뒤 현재 데이터가 바뀌었어요">
                    다른 탭이나 다른 운영자가 데이터를 바꿔 미리 보기를 지금 기준으로 새로 고쳤어요. 아래 행 수를 다시 확인한 뒤 ‘{RESTORE_CONFIRM_WORD}’을 입력해 복원해 주세요.
                  </Notice>
                )}
                <PreviewPanel
                  preview={preview.data}
                  tables={data?.tables ?? []}
                  schemaVersion={data?.schema_version}
                  confirm={confirm}
                  onConfirmChange={setConfirm}
                  onRestore={doRestore}
                  restoring={restore.isPending}
                  restoreError={restore.error}
                />
              </div>
            ) : mode === 'upload' || loading ? null : restorable.length === 0 ? (
              // 백업이 없을 때는 큰 빈 상태 대신 한 줄 안내 + 파일 올리기(빈 상태가 화면에 여러 개 쌓이지 않게)
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="min-w-0 flex-1 text-[13px] text-ink-2">복원할 백업이 아직 없어요. 내려받아 둔 백업 파일(.json)이 있으면 올려서 복원할 수 있어요.</p>
                <Button variant="outline" size="sm" icon={<CloudUpload className="size-4" />} onClick={() => switchMode('upload')}>
                  파일 올리기
                </Button>
              </div>
            ) : (
              <p className="text-[13px] text-ink-2">백업을 고르면 파일을 검증하고 현재 데이터와 행 수를 비교해 보여 줘요. 이 단계에서는 아무것도 바뀌지 않아요.</p>
            )}
          </>
        )}
      </CardBody>
    </Card>
  )
}
