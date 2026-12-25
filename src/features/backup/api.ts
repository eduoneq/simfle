/** 백업·복원 API 훅 — 목록·만들기·삭제·미리 보기·복원·복원 리허설 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { BackupListResponse, BackupPreview, CreatedBackup, DrillReport, RestoreResult } from '../../../shared/backup'
import { api, ApiError } from '@/lib/api'
import { qk } from '@/lib/queryKeys'

const BASE = '/api/admin/backups'

export const backupKeys = {
  list: [...qk.backups, 'list'] as const,
}

export function downloadUrl(name: string): string {
  return `${BASE}/${encodeURIComponent(name)}/download`
}

/** 복원할 백업: 목록의 파일 이름 또는 올린 파일 */
export type RestoreSource = { type: 'stored'; name: string } | { type: 'upload'; file: File }

export function useBackups() {
  return useQuery({
    queryKey: backupKeys.list,
    queryFn: ({ signal }) => api<BackupListResponse>(BASE, { signal }),
  })
}

/** 백업 목록 + 활동 기록·대시보드·사이드바 건수 */
function useInvalidateBackups() {
  const qc = useQueryClient()
  return () =>
    Promise.all([qk.backups, qk.activity, qk.navCounts, qk.dashboard].map((queryKey) => qc.invalidateQueries({ queryKey })))
}

export function useCreateBackup() {
  const invalidate = useInvalidateBackups()
  return useMutation({
    mutationFn: (note?: string) => api<CreatedBackup>(BASE, { method: 'POST', body: note ? { note } : {} }),
    onSuccess: () => invalidate(),
  })
}

export function useDeleteBackup() {
  const invalidate = useInvalidateBackups()
  return useMutation({
    mutationFn: (name: string) => api<{ ok: true }>(`${BASE}/${encodeURIComponent(name)}`, { method: 'DELETE' }),
    onSuccess: () => invalidate(),
  })
}

function sourceBody(source: RestoreSource, extra: Record<string, string> = {}): FormData | Record<string, string> {
  if (source.type === 'stored') return { name: source.name, ...extra }
  const fd = new FormData()
  fd.append('file', source.file, source.file.name)
  for (const [k, v] of Object.entries(extra)) fd.append(k, v)
  return fd
}

/** 고른 백업이 그사이 지워졌을 때(404) 목록을 새로 받아, 화면이 '목록에 없습니다' 안내로 바뀌게 합니다. */
function isNotFound(err: unknown): boolean {
  return err instanceof ApiError && err.code === 'BACKUP_NOT_FOUND'
}

/** 복원 전 미리 보기 — 서버가 파일을 검증(임시 DB 에 넣어 보기 포함)하고 현재/백업 행 수를 돌려줍니다(아무것도 바꾸지 않음). */
export function usePreviewBackup() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (source: RestoreSource) => api<BackupPreview>(`${BASE}/preview`, { method: 'POST', body: sourceBody(source) }),
    onError: (err) => {
      if (isNotFound(err)) void qc.invalidateQueries({ queryKey: qk.backups })
    },
  })
}

/**
 * 복원 — 성공하면 모든 화면의 데이터가 바뀌므로 캐시 전체를 무효화합니다.
 * expectedChecksum(미리 보기의 current_checksum)을 보내면, 미리 본 뒤 데이터가 바뀐 경우 서버가 409(RESTORE_STALE)로 거부합니다.
 * 실패해도 목록은 새로 받습니다(지워진 백업 · 복원 전 자동 백업이 남았을 수 있음).
 */
export function useRestoreBackup() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ source, confirm, expectedChecksum }: { source: RestoreSource; confirm: string; expectedChecksum?: string }) =>
      api<RestoreResult>(`${BASE}/restore`, {
        method: 'POST',
        body: sourceBody(source, expectedChecksum ? { confirm, expected_checksum: expectedChecksum } : { confirm }),
      }),
    onSuccess: () => qc.invalidateQueries(),
    onError: () => qc.invalidateQueries({ queryKey: qk.backups }),
  })
}

/** 복원 리허설 — 운영 DB 는 그대로이므로 백업 화면(마지막 리허설)만 새로 고칩니다. */
export function useRunDrill() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api<DrillReport>(`${BASE}/drill`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.backups }),
  })
}
