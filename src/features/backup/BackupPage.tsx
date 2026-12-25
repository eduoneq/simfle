/**
 * 설정 · 백업·복원 — /admin/backup
 *  지금 백업(메모) → 복원 리허설(샘플 데이터 · 임시 DB) → 백업 목록 → 복원(미리 보기 → '복원' 입력) → 인계 요약
 * 검수 기준: "샘플 데이터로 백업·복원이 한 번 재현되고, 절차가 문서로 남는다" (docs/BACKUP_RESTORE.md · docs/HANDOVER.md)
 */
import { useCallback, useRef, useState } from 'react'
import { riseStyle } from '@/components/ui/motion'
import { SettingsHeader } from '@/features/settings/SettingsNav'
import { useBackups } from './api'
import { BackupBanner } from './BackupBanner'
import { BackupList } from './BackupList'
import { DrillCard } from './DrillCard'
import { HandoverCard } from './HandoverCard'
import { RestorePanel } from './RestorePanel'

export default function BackupPage() {
  const q = useBackups()
  const restoreRef = useRef<HTMLDivElement>(null)
  // 목록에서 '복원'을 누르면 복원 카드를 그 백업으로 새로 엽니다(key 로 상태 초기화).
  const [target, setTarget] = useState<{ name: string; key: number } | null>(null)

  const pick = useCallback((name: string) => {
    setTarget({ name, key: Date.now() })
    window.requestAnimationFrame(() => {
      restoreRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      restoreRef.current?.focus({ preventScroll: true })
    })
  }, [])

  return (
    <div className="space-y-6">
      <SettingsHeader />
      <div className="sf-rise" style={riseStyle(0)}>
        <BackupBanner data={q.data} loading={q.isLoading} />
      </div>
      <div className="sf-rise" style={riseStyle(1)}>
        <DrillCard lastDrill={q.data?.last_drill} loading={q.isLoading} />
      </div>
      <div className="sf-rise" style={riseStyle(2)}>
        <BackupList query={q} onRestore={pick} />
      </div>
      <div ref={restoreRef} tabIndex={-1} className="sf-rise scroll-mt-20 rounded-2xl outline-none" style={riseStyle(3)}>
        <RestorePanel key={target?.key ?? 'initial'} data={q.data} loading={q.isLoading} initialName={target?.name} onPick={pick} />
      </div>
      <div className="sf-rise" style={riseStyle(4)}>
        <HandoverCard data={q.data} loading={q.isLoading} />
      </div>
    </div>
  )
}
