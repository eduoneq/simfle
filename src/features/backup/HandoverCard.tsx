/**
 * 인계 요약 — docs/HANDOVER.md 의 체크리스트를 줄여 보여 주고, 확인할 수 있는 항목은 지금 상태로 표시합니다.
 * 파일 위치와 서버 명령은 '파일 위치와 서버 명령'(details)에 접어 두고, 펼치면 복사해서 바로 쓸 수 있습니다.
 */
import type { ReactNode } from 'react'
import { CheckCircle2, ChevronRight, Circle, TriangleAlert } from 'lucide-react'
import type { BackupListResponse } from '../../../shared/backup'
import { DemoBadge, LoadingBlock } from '@/components/ui/feedback'
import { Badge, Card, CardBody, CardHeader, Kbd } from '@/components/ui/surface'
import { cn } from '@/lib/cn'
import { formatNumber, formatRelative } from '@/lib/format'
import { useMeta } from '@/lib/session'
import { CommandBlock, PathLine } from './parts'

type CheckState = 'done' | 'todo' | 'manual' | 'demo'

interface CheckItem {
  label: string
  state: CheckState
  detail: ReactNode
}

function StateIcon({ state }: { state: CheckState }) {
  if (state === 'done') return <CheckCircle2 className="size-[18px] text-status-success" aria-hidden />
  if (state === 'todo') return <TriangleAlert className="size-[18px] text-status-warning" aria-hidden />
  return <Circle className={cn('size-[18px]', state === 'demo' ? 'text-status-demo' : 'text-ink-3')} aria-hidden />
}

const STATE_TEXT: Record<CheckState, string> = { done: '확인됨', todo: '해야 함', manual: '직접 확인', demo: '데모' }

function SectionTitle({ children, id }: { children: ReactNode; id: string }) {
  return (
    <h3 id={id} className="mb-3 text-[13px] font-semibold text-ink">
      {children}
    </h3>
  )
}

export function HandoverCard({ data, loading }: { data?: BackupListResponse; loading: boolean }) {
  const { data: meta } = useMeta()
  const backups = data?.items.filter((i) => !i.error).length ?? 0
  const drill = data?.last_drill ?? null

  const checks: CheckItem[] = [
    {
      label: '운영자 비밀번호(ADMIN_PASSWORD) 설정',
      state: meta ? (meta.demo_auth ? 'todo' : 'done') : 'manual',
      detail: meta?.demo_auth ? '지금은 데모 모드(인증 없음)예요. 실제 데이터를 넣기 전에 설정해 주세요.' : '로그인해야 콘솔이 열려요.',
    },
    {
      label: '백업 1개 이상 만들기',
      state: backups > 0 ? 'done' : 'todo',
      detail: backups > 0 ? `${formatNumber(backups)}개 보관 중` : '‘지금 백업’으로 만들 수 있어요.',
    },
    {
      label: '복원 리허설 성공',
      state: drill?.ok ? 'done' : 'todo',
      detail: drill ? `${drill.ok ? '성공' : '실패'} · ${formatRelative(drill.ran_at)}` : '위의 ‘리허설 실행’으로 확인할 수 있어요.',
    },
    { label: '정기 백업 예약 (cron)', state: 'manual', detail: '서버에서 예약해요. 예시는 docs/BACKUP_RESTORE.md' },
    { label: '백업 파일을 서버 밖에도 보관', state: 'manual', detail: '내려받기 또는 rsync·클라우드 저장소로 복사' },
    {
      label: '메일 발송 방식',
      state: meta?.mail_mode === 'smtp' ? 'done' : 'demo',
      detail: meta?.mail_mode === 'smtp' ? '확정한 메일은 SMTP로 1건씩 실제로 보내요. 배송 완료 안내와 비밀번호 찾기 메일은 바로 나가요' : 'SMTP 설정 전까지 데모 발송함에만 저장해요.',
    },
    { label: '캠페인 자동화 연동', state: 'demo', detail: '데모 어댑터 — 053ad.kr 소스·권한을 확인한 뒤 실제로 연결해요' },
  ]
  const done = checks.filter((c) => c.state === 'done').length

  return (
    <Card>
      <CardHeader
        title="인계 요약"
        description={
          <>
            운영을 넘겨받을 때 확인할 최소 항목이에요. 자세한 절차는 <code className="font-mono text-xs">docs/HANDOVER.md</code> 와{' '}
            <code className="font-mono text-xs">docs/BACKUP_RESTORE.md</code>에 있어요.
          </>
        }
        actions={
          <Badge tone={done === checks.length ? 'green' : 'neutral'}>
            {done}/{checks.length} 확인됨
          </Badge>
        }
      />
      <CardBody className="space-y-4">
        <section aria-labelledby="handover-checklist" className="min-w-0">
          <SectionTitle id="handover-checklist">인계 체크리스트</SectionTitle>
          <ul className="grid gap-x-8 gap-y-2.5 lg:grid-cols-2">
            {checks.map((c) => (
              <li key={c.label} className="flex items-start gap-2.5">
                <span className="mt-px shrink-0">
                  <StateIcon state={c.state} />
                </span>
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium text-ink">
                    {c.label}
                    <span className="sr-only">: {STATE_TEXT[c.state]}</span>
                    {c.state === 'demo' && <DemoBadge />}
                    {c.state === 'manual' && <span className="text-xs font-normal text-ink-2">직접 확인</span>}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-2">{c.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <details className="group border-t border-line pt-3">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-md text-[13px] font-medium text-ink-2 transition-colors hover:text-ink pointer-coarse:min-h-10 [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />
            파일 위치와 서버 명령
          </summary>
          <div className="mt-4 grid gap-x-8 gap-y-6 lg:grid-cols-2">
            <section aria-labelledby="handover-files" className="min-w-0">
              <SectionTitle id="handover-files">파일 위치 (서버)</SectionTitle>
              {loading || !data ? (
                <LoadingBlock className="py-0" />
              ) : (
                <div className="space-y-3">
                  <PathLine label="DB 파일 (SQLite)" path={data.paths.database} />
                  <PathLine label="백업 폴더" path={data.paths.backups} />
                  <PathLine label="복원 리허설 기록" path={`${data.paths.backups}/last-drill.json`} />
                  <PathLine label="데모 발송함 (.eml)" path={data.paths.outbox} />
                  <p className="text-xs leading-relaxed text-ink-2">
                    위치는 <Kbd>DATA_DIR</Kbd> <Kbd>DATABASE_PATH</Kbd> <Kbd>BACKUP_DIR</Kbd> 환경 변수로 바꿔요. 보관 개수는 <Kbd>BACKUP_KEEP</Kbd>(지금 {data.keep}개).
                  </p>
                </div>
              )}
            </section>

            <section aria-labelledby="handover-cli" className="min-w-0">
              <SectionTitle id="handover-cli">서버에서 쓰는 명령 (프로젝트 폴더)</SectionTitle>
              <div className="space-y-3">
                <CommandBlock command="npm run backup" description={'백업 만들기 · 메모를 붙이려면 npm run backup -- --note "배포 전"'} />
                <CommandBlock command="npm run restore -- <파일> --yes" description="복원 — 복원 직전 상태를 먼저 자동 백업 (--yes 없으면 미리 보기만)" />
                <CommandBlock command="npx tsx scripts/backup.ts drill" description="복원 리허설 (샘플 데이터 · 임시 DB)" />
                <CommandBlock command="npm run db:reset -- --yes" description="DB 초기화 + 샘플 데이터 — 서버를 멈춘 뒤, 먼저 자동 백업" />
              </div>
            </section>
          </div>
        </details>
      </CardBody>
    </Card>
  )
}
