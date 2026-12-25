/** 백업 목록 — 이름·종류·시각·크기·행 수 + 내려받기 / 복원 / 삭제. 빈 목록은 종이 묶음(paperStack) 일러스트. */
import { useState } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Download, RotateCcw, Trash2, TriangleAlert } from 'lucide-react'
import type { BackupItem, BackupListResponse } from '../../../shared/backup'
import { Button, buttonClass } from '@/components/ui/button'
import { EmptyState, ErrorAlert, LoadingBlock, Notice } from '@/components/ui/feedback'
import { ConfirmDialog } from '@/components/ui/overlay'
import { Badge, Card, CardHeader, Table, TableWrap, Td, Th, Tr } from '@/components/ui/surface'
import { errorMessage } from '@/lib/api'
import { formatBytes, formatDateTime, formatNumber, formatRelative } from '@/lib/format'
import { downloadUrl, useDeleteBackup } from './api'
import { KindBadge } from './parts'

function RowActions({ item, onRestore, onDelete }: { item: BackupItem; onRestore: (name: string) => void; onDelete: (item: BackupItem) => void }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <a href={downloadUrl(item.name)} download={item.name} className={buttonClass('outline', 'xs')} aria-label={`${item.name} 내려받기`}>
        <Download className="size-3.5" aria-hidden />
        내려받기
      </a>
      <Button
        variant="secondary"
        size="xs"
        icon={<RotateCcw className="size-3.5" />}
        onClick={() => onRestore(item.name)}
        disabled={!!item.error}
        title={item.error ?? '이 백업을 미리 보고 복원해요'}
        aria-label={`${item.name} 백업으로 복원`}
      >
        복원
      </Button>
      <Button variant="ghost" size="xs" className="text-rose-700 hover:bg-rose-50 hover:text-rose-800" icon={<Trash2 className="size-3.5" />} onClick={() => onDelete(item)} aria-label={`${item.name} 삭제`}>
        삭제
      </Button>
    </div>
  )
}

function NameCell({ item, latest }: { item: BackupItem; latest: boolean }) {
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="break-all font-mono text-[12.5px] text-ink">{item.name}</span>
        {latest && <Badge tone="green">최신</Badge>}
      </div>
      {item.error ? (
        <p className="mt-0.5 flex items-center gap-1 text-xs font-medium text-status-danger">
          <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
          {item.error}
        </p>
      ) : item.note ? (
        <p className="mt-0.5 text-xs text-ink-2">{item.note}</p>
      ) : null}
    </div>
  )
}

export function BackupList({ query, onRestore }: { query: UseQueryResult<BackupListResponse>; onRestore: (name: string) => void }) {
  const del = useDeleteBackup()
  const [target, setTarget] = useState<BackupItem | null>(null)
  const data = query.data
  const items = data?.items ?? []
  const latestName = items.find((i) => !i.error)?.name

  function confirmDelete() {
    if (!target) return
    del.mutate(target.name, {
      onSuccess: () => {
        toast.success('백업을 삭제했어요', { description: target.name })
        setTarget(null)
      },
      onError: (err) => toast.error(errorMessage(err)),
    })
  }

  return (
    <Card>
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            백업 목록
            {items.length > 0 && <span className="tabular text-[13px] font-normal text-ink-2">{formatNumber(items.length)}개</span>}
          </span>
        }
        description={data ? `최근 ${data.keep}개까지 보관해요. 새 백업을 만들면 오래된 것부터 정리돼요.` : undefined}
      />

      {query.isLoading ? (
        <LoadingBlock className="px-5" />
      ) : query.error ? (
        <div className="p-5">
          <ErrorAlert error={query.error} title="백업 목록을 불러오지 못했어요" onRetry={() => void query.refetch()} />
        </div>
      ) : items.length === 0 ? (
        // '지금 백업'은 화면 맨 위 주 버튼 하나만 둡니다(같은 버튼을 빈 상태에 또 두지 않음).
        <EmptyState compact illustration="paperStack" title="아직 백업이 없어요" description="위의 ‘지금 백업’으로 만들고, 만든 백업은 내려받아 서버 밖에도 보관해 두세요."
        />
      ) : (
        <>
          {/* 넓은 화면: 표 */}
          <TableWrap className="hidden md:block">
            <Table>
              <thead>
                <tr>
                  <Th>이름</Th>
                  <Th>종류</Th>
                  <Th>만든 시각</Th>
                  <Th className="text-right">크기</Th>
                  <Th className="text-right">행 수 합계</Th>
                  <Th className="text-right">
                    <span className="sr-only">작업</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <Tr key={it.name}>
                    <Td className="max-w-[360px]">
                      <NameCell item={it} latest={it.name === latestName} />
                    </Td>
                    <Td>
                      <KindBadge kind={it.kind} />
                    </Td>
                    <Td className="whitespace-nowrap">
                      <p className="text-[13px] text-ink">{formatDateTime(it.created_at)}</p>
                      <p className="text-xs text-ink-2">{formatRelative(it.created_at)}</p>
                    </Td>
                    <Td className="tabular whitespace-nowrap text-right text-[13px] text-ink-2">{formatBytes(it.size)}</Td>
                    <Td className="tabular whitespace-nowrap text-right text-[13px]">{it.total_rows === null ? '-' : formatNumber(it.total_rows)}</Td>
                    <Td className="whitespace-nowrap">
                      <RowActions item={it} onRestore={onRestore} onDelete={setTarget} />
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableWrap>

          {/* 좁은 화면: 카드 목록 */}
          <ul className="divide-y divide-line md:hidden">
            {items.map((it) => (
              <li key={it.name} className="space-y-2.5 px-4 py-3.5">
                <NameCell item={it} latest={it.name === latestName} />
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
                  <KindBadge kind={it.kind} />
                  <span>{formatDateTime(it.created_at)}</span>
                  <span className="tabular">{formatBytes(it.size)}</span>
                  {it.total_rows !== null && <span className="tabular">{formatNumber(it.total_rows)}행</span>}
                </div>
                <RowActions item={it} onRestore={onRestore} onDelete={setTarget} />
              </li>
            ))}
          </ul>
        </>
      )}

      <ConfirmDialog
        open={!!target}
        onClose={() => (del.isPending ? undefined : setTarget(null))}
        onConfirm={confirmDelete}
        title="백업을 삭제할까요?"
        description={target?.name}
        confirmLabel="삭제"
        variant="danger"
        loading={del.isPending}
      >
        <Notice tone="warn">
          지운 백업 파일은 되돌릴 수 없어요. 나중에 쓸 수도 있다면 먼저 내려받아 두세요.
          {target?.kind === 'pre-restore' && ' 이 파일은 복원하기 직전 상태를 담은 되돌리기용 백업이에요.'}
        </Notice>
      </ConfirmDialog>
    </Card>
  )
}
