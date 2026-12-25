/** 지금 백업 — 메모(선택) + 백업 버튼(이 화면의 주 버튼) + 현황 4칸 */
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { DatabaseBackup } from 'lucide-react'
import { BACKUP_NOTE_MAX, sumCounts, type BackupListResponse } from '../../../shared/backup'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'
import { CountUp, useFlash } from '@/components/ui/motion'
import { Card } from '@/components/ui/surface'
import { errorMessage } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatBytes, formatDateTime, formatNumber, formatRelative } from '@/lib/format'
import { downloadUrl, useCreateBackup } from './api'

function Stat({ label, value, hint, tone = 'default', loading }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'default' | 'ok' | 'bad'; loading?: boolean }) {
  return (
    <div className="min-w-0 bg-white px-5 py-3.5">
      <dt className="text-xs text-ink-2">{label}</dt>
      <dd className={cn('tabular mt-1 truncate text-lg font-semibold leading-6', tone === 'ok' ? 'text-status-success' : tone === 'bad' ? 'text-status-danger' : 'text-ink')}>
        {loading ? <Skeleton className="h-5 w-20" /> : value}
      </dd>
      {hint && !loading && <dd className="mt-0.5 truncate text-xs text-ink-2">{hint}</dd>}
    </div>
  )
}

export function BackupBanner({ data, loading }: { data?: BackupListResponse; loading: boolean }) {
  const create = useCreateBackup()
  const [note, setNote] = useState('')
  const [done, flash] = useFlash()
  // 빠르게 두 번 눌러도 백업은 하나만 만듭니다(버튼이 '만드는 중'으로 바뀌기 전의 두 번째 클릭).
  const creating = useRef(false)
  const total = data ? sumCounts(data.current_counts) : 0
  const latest = data?.items.find((i) => !i.error) ?? null
  // 인계 요약·복원 카드와 같은 기준(복원할 수 있는 백업)으로 셉니다. 읽을 수 없는 파일은 따로 알려 줍니다.
  const usable = data?.items.filter((i) => !i.error).length ?? 0
  const unusable = (data?.items.length ?? 0) - usable
  const drill = data?.last_drill ?? null
  const tableCount = data?.tables.length ?? 0

  function submit(e: FormEvent) {
    e.preventDefault()
    if (creating.current) return
    creating.current = true
    create.mutate(note.trim() || undefined, {
      onSettled: () => {
        creating.current = false
      },
      onSuccess: (item) => {
        setNote('')
        flash()
        toast.success('백업을 만들었어요', {
          description: `${item.name} · ${formatNumber(item.total_rows)}행 · ${formatBytes(item.size)}${item.pruned.length ? ` · 보관 개수를 넘은 오래된 백업 ${item.pruned.length}개를 정리했어요` : ''}`,
          action: {
            label: '내려받기',
            onClick: () => {
              window.location.href = downloadUrl(item.name)
            },
          },
        })
      },
      onError: (err) => toast.error(errorMessage(err)),
    })
  }

  return (
    <Card>
      <section aria-labelledby="backup-banner-title" className="px-5 py-5">
        <h2 id="backup-banner-title" className="text-[15px] font-semibold text-ink">
          지금 백업
        </h2>
        <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-ink-2">
          {tableCount ? `${tableCount}개 테이블을` : '운영 데이터를'} 체크섬과 함께 JSON 파일 하나로 저장해요. 복원할 때는 직전 상태를 먼저 자동으로 백업해요.
        </p>
        <form onSubmit={submit} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
          <Field label="백업 메모 (선택)" htmlFor="backup-note" className="sm:w-80">
            <Input
              id="backup-note"
              value={note}
              maxLength={BACKUP_NOTE_MAX}
              onChange={(e) => setNote(e.target.value)}
              placeholder="예: 배포 전, 월말 정리 전"
              disabled={create.isPending}
            />
          </Field>
          <Button type="submit" loading={create.isPending} success={done} icon={<DatabaseBackup className="size-4" />} className="h-10">
            지금 백업
          </Button>
        </form>
        {create.error && (
          <p role="alert" className="mt-2 text-[13px] font-medium text-status-danger">
            {errorMessage(create.error)}
          </p>
        )}
      </section>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-b-2xl border-t border-line bg-line lg:grid-cols-4">
        <Stat
          label="현재 데이터"
          value={
            <>
              <CountUp value={total} />행
            </>
          }
          hint={`${tableCount || '-'}개 테이블 · DB 구조 v${data?.schema_version ?? '-'}`}
          loading={loading}
        />
        <Stat
          label="보관 중인 백업"
          value={
            <>
              <CountUp value={usable} />개
            </>
          }
          hint={`최근 ${data?.keep ?? 30}개까지 보관${unusable ? ` · 확인 필요 파일 ${formatNumber(unusable)}개` : ''}`}
          loading={loading}
        />
        <Stat label="마지막 백업" value={latest ? formatRelative(latest.created_at) : '없음'} hint={latest ? formatDateTime(latest.created_at) : '아직 만든 백업이 없어요'} loading={loading} />
        <Stat
          label="마지막 복원 리허설"
          value={drill ? (drill.ok ? '성공' : '실패') : '기록 없음'}
          tone={drill ? (drill.ok ? 'ok' : 'bad') : 'default'}
          hint={drill ? formatDateTime(drill.ran_at) : '아래에서 실행할 수 있어요'}
          loading={loading}
        />
      </dl>
    </Card>
  )
}
