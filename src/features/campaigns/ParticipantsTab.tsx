/**
 * 캠페인 상세 > 참여 현황 — 7단계(신청 → 완료) + 중단.
 *  - 보드: 단계별 열. 카드에는 '다음 단계' 버튼 하나만 두고, 되돌리기·중단·상세는 더보기 메뉴로 접습니다.
 *    카드를 누르면 상세 서랍이 열리고, 넓은 화면에서는 끌어다 놓아도 됩니다.
 *  - 표: 단계 선택, 게시물 URL·메모 바로 고치기, 계약 전이면 빼기.
 *  - 게시 확인으로 옮길 때는 게시물 URL 을 묻고, 서버가 거절하면 사유를 그대로 보여 줍니다.
 */
import { useMemo, useState, type DragEvent } from 'react'
import { Download, Link2, Mail, PanelRightOpen, StickyNote, Trash2, Undo2, UserPlus, UserX } from 'lucide-react'
import { ALL_PARTICIPATION_STAGES, PARTICIPATION_STAGE_LABEL, type ParticipationStage } from '../../../shared/domain'
import type { CampaignDetail } from '../../../shared/campaigns'
import type { ActivityEntry, Participation } from '../../../shared/types'
import { josa } from '../../../shared/text'
import { cn } from '@/lib/cn'
import { formatCompact, formatFullDateTime, formatNumber } from '@/lib/format'
import { PlatformLabel, StageBadge, StageDistribution, StageProgress } from '@/components/status'
import { Button, buttonClass } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/feedback'
import { SearchInput } from '@/components/ui/form'
import { riseStyle } from '@/components/ui/motion'
import { Avatar, Card, Table, TableWrap, Td, Th, Tr } from '@/components/ui/surface'
import { participantsCsvUrl } from './api'
import { InlineEdit } from './InlineEdit'
import { ParticipantDrawer } from './ParticipantDrawer'
import { useParticipantActions, type ParticipantActions } from './participantActions'
import { CompactSelect, MoreMenu, STAGE_DOT_COLOR, StageOptions, ViewToggle, nextActionLabel, nextStage, prettyUrl, prevStage, selectedCount, shortWhen, type MenuItem, type ViewMode } from './parts'
import { safeHttpUrl } from '@/lib/url'

const LABEL = PARTICIPATION_STAGE_LABEL
const DND_TYPE = 'application/x-053-participation'

/** 이 참여자에 관한 기록만 (단계·URL 변경 + 추가된 기록) */
export function activityFor(activity: ActivityEntry[], p: Participation): ActivityEntry[] {
  return activity.filter(
    (a) =>
      (a.entity_type === 'participation' && a.entity_id === p.id) ||
      (a.action === 'participants.added' && Array.isArray(a.meta?.influencer_ids) && (a.meta.influencer_ids as unknown[]).includes(p.influencer.id)),
  )
}

export function ParticipantsTab({
  detail,
  view,
  onView,
  onAdd,
  addDisabledReason,
}: {
  detail: CampaignDetail
  view: ViewMode
  onView: (v: ViewMode) => void
  onAdd: () => void
  addDisabledReason: string | null
}) {
  const c = detail.campaign
  const [drawerId, setDrawerId] = useState<number | null>(null)
  const lockedIds = useMemo(() => new Set(detail.locked_participation_ids ?? []), [detail.locked_participation_ids])
  const actions = useParticipantActions(c.id, { onRemoved: (p) => setDrawerId((id) => (id === p.id ? null : id)), lockedIds })
  const [term, setTerm] = useState('')

  const people = detail.participants
  const filtered = useMemo(() => {
    const t = term.trim().toLowerCase()
    if (!t) return people
    return people.filter((p) => `${p.influencer.display_name} ${p.influencer.handle} ${p.note ?? ''}`.toLowerCase().includes(t))
  }, [people, term])
  const drawerP = people.find((p) => p.id === drawerId) ?? null
  const dropped = c.stage_counts.dropped ?? 0

  return (
    <div className="space-y-4">
      <Card className="sf-rise p-4 sm:p-5" style={riseStyle(0)}>
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:gap-6">
          <div className="min-w-0 flex-1">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h2 className="text-[13px] font-semibold text-ink">단계별 인원</h2>
              <p className="text-xs text-ink-2">
                {/* 머리글 '참여 현황'과 같은 기준 — 목표와 견주는 수는 선정 이후, 신청자는 따로 */}
                {LABEL.approved} 이후 <span className="tabular font-semibold text-ink">{formatNumber(selectedCount(c.stage_counts))}</span>명 · 목표 {formatNumber(c.target_influencers)}명
                {(c.stage_counts.applied ?? 0) > 0 && <> · {LABEL.applied} {formatNumber(c.stage_counts.applied)}명</>}
                {dropped > 0 && (
                  <>
                    {' '}
                    · {LABEL.dropped} {dropped}명
                  </>
                )}
              </p>
            </div>
            <StageDistribution counts={c.stage_counts} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-full sm:w-56">
              <label htmlFor="participant-search" className="sr-only">
                참여자 찾기
              </label>
              <SearchInput id="participant-search" aria-label="참여자 찾기" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="이름·채널 아이디·메모" autoComplete="off" />
            </div>
            <ViewToggle value={view} onChange={onView} />
            <a
              href={participantsCsvUrl(c.id)}
              download
              className={cn(buttonClass('outline', 'md'), people.length === 0 && 'pointer-events-none opacity-50')}
              title={people.length ? '참여 현황을 CSV(엑셀)로 내려받아요' : '내보낼 참여자가 없어요'}
              aria-disabled={people.length === 0 || undefined}
              tabIndex={people.length === 0 ? -1 : undefined}
              onClick={people.length === 0 ? (e) => e.preventDefault() : undefined}
            >
              <Download className="size-4" aria-hidden />
              CSV 내보내기
            </a>
          </div>
        </div>
        {addDisabledReason && <p className="mt-3 text-xs text-ink-2">{addDisabledReason}</p>}
      </Card>

      <div className="sf-rise" style={riseStyle(1)}>
        {people.length === 0 ? (
          <Card>
            <EmptyState
              illustration="magnifierCards"
              title="아직 참여자가 없어요"
              description={`인플루언서를 추가하면 '${LABEL.applied}' 단계부터 시작해요.`}
              action={
                !addDisabledReason ? (
                  <Button variant="outline" icon={<UserPlus className="size-4" />} onClick={onAdd}>
                    인플루언서 추가
                  </Button>
                ) : undefined
              }
            />
          </Card>
        ) : filtered.length === 0 ? (
          <Card>
            <EmptyState
              compact
              illustration="magnifierCards"
              title="찾는 참여자가 없어요"
              description={`${josa(`'${term.trim()}'`, '과/와')} 맞는 이름·채널 아이디·메모가 없어요.`}
              action={
                <Button size="sm" variant="outline" onClick={() => setTerm('')}>
                  검색 지우기
                </Button>
              }
            />
          </Card>
        ) : view === 'board' ? (
          <ParticipantBoard people={filtered} actions={actions} onOpen={setDrawerId} />
        ) : (
          <ParticipantTable people={filtered} actions={actions} onOpen={setDrawerId} />
        )}
      </div>

      <ParticipantDrawer participant={drawerP} activity={drawerP ? activityFor(detail.activity, drawerP) : []} actions={actions} onClose={() => setDrawerId(null)} />
      {actions.dialogs}
    </div>
  )
}

/* ── 보드 ──────────────────────────────────────────────── */

/** 보드 열마다 처음 보여 줄 카드 수 — 참여자가 많아도 아래 줄(콘텐츠 검수~중단)이 멀리 밀려나지 않게 나머지는 '더 보기'로 엽니다. */
const BOARD_PREVIEW = 6

function ParticipantBoard({ people, actions, onOpen }: { people: Participation[]; actions: ParticipantActions; onOpen: (id: number) => void }) {
  const [dragId, setDragId] = useState<number | null>(null)
  const [over, setOver] = useState<ParticipationStage | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<ParticipationStage>>(() => new Set())
  const toggle = (stage: ParticipationStage) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(stage)) next.delete(stage)
      else next.add(stage)
      return next
    })
  // 열 안에서는 최근에 옮기거나 고친 카드가 위로 오게 합니다(옮긴 카드가 '더 보기' 뒤로 숨지 않게).
  const byStage = useMemo(() => {
    const m = new Map<ParticipationStage, Participation[]>(ALL_PARTICIPATION_STAGES.map((s) => [s, []]))
    for (const p of people) m.get(p.stage)?.push(p)
    for (const list of m.values()) list.sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.id - a.id)
    return m
  }, [people])

  function onDrop(e: DragEvent, stage: ParticipationStage) {
    e.preventDefault()
    const id = Number(e.dataTransfer.getData(DND_TYPE))
    setOver(null)
    setDragId(null)
    const p = people.find((x) => x.id === id)
    if (p) actions.move(p, stage)
  }

  return (
    // 8개 열을 가로 스크롤 없이 한눈에: 넓은 화면 4열 × 2줄(1~4단계 / 5~7단계 + 중단), 중간 2열, 모바일 1열로 쌓습니다.
    <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-4" aria-label="참여 현황 보드 (단계별 열)">
      {ALL_PARTICIPATION_STAGES.map((stage, idx) => {
        const list = byStage.get(stage) ?? []
        const isOver = over === stage && dragId !== null
        return (
          <section
            key={stage}
            aria-labelledby={`stage-col-${stage}`}
            onDragOver={(e) => {
              if (dragId === null) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              if (over !== stage) setOver(stage)
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === stage ? null : o))
            }}
            onDrop={(e) => onDrop(e, stage)}
            className={cn(
              'flex min-w-0 flex-col rounded-2xl border p-2 transition-colors',
              stage === 'dropped' ? 'border-dashed border-line-strong bg-slate-50/50' : 'border-line bg-slate-50/80',
              isOver && 'border-brand-300 bg-brand-50/70 ring-2 ring-brand-200',
            )}
          >
            <header className={cn('flex items-center gap-2 px-1', list.length ? 'pb-2' : 'pb-0 md:pb-2')}>
              <span className={cn('size-2 shrink-0 rounded-full', STAGE_DOT_COLOR[stage])} aria-hidden />
              <h3 id={`stage-col-${stage}`} className="text-[13px] font-semibold text-ink">
                {stage === 'dropped' ? LABEL.dropped : `${idx + 1}. ${LABEL[stage]}`}
              </h3>
              <span className="tabular ml-auto rounded-full bg-white px-1.5 text-xs font-semibold leading-5 text-ink-2 ring-1 ring-inset ring-line">{list.length}</span>
            </header>
            {list.length ? (
              <>
                <ul className="space-y-2" id={`stage-list-${stage}`}>
                  {(expanded.has(stage) ? list : list.slice(0, BOARD_PREVIEW)).map((p) => (
                    <li key={p.id}>
                      <ParticipantCard
                        p={p}
                        actions={actions}
                        onOpen={onOpen}
                        dragging={dragId === p.id}
                        onDragStart={(e) => {
                          e.dataTransfer.setData(DND_TYPE, String(p.id))
                          e.dataTransfer.effectAllowed = 'move'
                          setDragId(p.id)
                        }}
                        onDragEnd={() => {
                          setDragId(null)
                          setOver(null)
                        }}
                      />
                    </li>
                  ))}
                </ul>
                {list.length > BOARD_PREVIEW && (
                  <button
                    type="button"
                    onClick={() => toggle(stage)}
                    aria-expanded={expanded.has(stage)}
                    aria-controls={`stage-list-${stage}`}
                    className="mt-2 w-full rounded-lg px-2 py-2 text-center text-[13px] font-medium text-brand-700 transition-colors hover:bg-white pointer-coarse:min-h-10"
                  >
                    {expanded.has(stage) ? '접기' : `${formatNumber(list.length - BOARD_PREVIEW)}명 더 보기`}
                  </button>
                )}
              </>
            ) : (
              // 모바일에서는 빈 단계를 머리글 한 줄로만 보여 줍니다(끌어 놓기는 넓은 화면에서만).
              <p className={cn('hidden rounded-lg border border-dashed px-3 py-4 text-center text-xs text-ink-3 md:block', isOver ? 'border-brand-300 text-brand-700' : 'border-line-strong')}>
                {dragId !== null ? '여기에 놓으면 이 단계로 옮겨요' : '없음'}
              </p>
            )}
          </section>
        )
      })}
    </div>
  )
}

/** 카드 더보기 메뉴: 상세 · 한 단계 되돌리기 · 중단 */
function cardMenu(p: Participation, actions: ParticipantActions, onOpen: (id: number) => void): MenuItem[] {
  const prev = prevStage(p.stage)
  const items: MenuItem[] = [{ key: 'open', label: p.stage === 'dropped' ? '상세에서 단계 고르기' : '상세 열기', icon: <PanelRightOpen className="size-4" />, onSelect: () => onOpen(p.id) }]
  if (prev) items.push({ key: 'back', label: `${LABEL[prev]} 단계로 되돌리기`, icon: <Undo2 className="size-4" />, onSelect: () => actions.move(p, prev) })
  if (p.stage !== 'dropped') items.push({ key: 'drop', label: `${LABEL.dropped}하기`, danger: true, icon: <UserX className="size-4" />, onSelect: () => actions.move(p, 'dropped') })
  return items
}

function ParticipantCard({
  p,
  actions,
  onOpen,
  dragging,
  onDragStart,
  onDragEnd,
}: {
  p: Participation
  actions: ParticipantActions
  onOpen: (id: number) => void
  dragging: boolean
  onDragStart: (e: DragEvent) => void
  onDragEnd: () => void
}) {
  const busy = actions.busyId === p.id
  const next = nextStage(p.stage)
  const error = actions.errors[p.id]
  const inf = p.influencer
  return (
    // 카드를 누르면 상세 서랍이 열립니다. 키보드로는 더보기 메뉴의 '상세 열기'로 엽니다.
    <article
      draggable={!busy}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={() => onOpen(p.id)}
      aria-label={`${inf.display_name} ${inf.handle}`}
      className={cn(
        'relative cursor-pointer rounded-lg border bg-white p-3 shadow-card transition-[opacity,border-color]',
        error ? 'border-rose-200' : 'border-line hover:border-slate-300',
        dragging && 'opacity-40',
        busy && 'opacity-70',
      )}
    >
      <div className="flex items-start gap-2">
        <Avatar name={inf.display_name} seed={inf.handle} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold leading-tight text-ink">{inf.display_name}</p>
          <p className="mt-0.5 truncate text-xs text-ink-2">{inf.handle}</p>
        </div>
        <MoreMenu label={`${inf.handle} 더보기`} items={cardMenu(p, actions, onOpen)} className="-mr-1 -mt-1" />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-2">
        <PlatformLabel platform={inf.platform} className="text-xs" />
        <span>
          팔로워 <span className="tabular font-semibold text-ink">{formatCompact(inf.followers)}</span>
        </span>
      </div>
      <StageProgress stage={p.stage} className="mt-2" />
      {p.content_url && safeHttpUrl(p.content_url) && (
        <a
          href={safeHttpUrl(p.content_url)!}
          target="_blank"
          rel="noreferrer noopener"
          onClick={(e) => e.stopPropagation()}
          className="mt-2 flex min-w-0 items-center gap-1 text-xs text-link hover:underline pointer-coarse:mt-1 pointer-coarse:min-h-10"
          title={p.content_url}
        >
          <Link2 className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{prettyUrl(p.content_url)}</span>
        </a>
      )}
      {p.note && (
        <p className="mt-2 flex gap-1 text-xs text-ink-2" title={p.note}>
          <StickyNote className="mt-px size-3.5 shrink-0 text-ink-3" aria-hidden />
          <span className="line-clamp-2">{p.note}</span>
        </p>
      )}
      {next && (
        <Button
          size="sm"
          variant="secondary"
          className="mt-3 w-full"
          loading={busy}
          title={`다음 단계: ${LABEL[next]}`}
          aria-label={`${inf.handle} ${nextActionLabel(next)}`}
          onClick={(e) => {
            e.stopPropagation()
            actions.move(p, next)
          }}
        >
          {nextActionLabel(next)}
        </Button>
      )}
      {error && (
        <p role="alert" className="mt-2 rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs font-medium leading-snug text-rose-700" onClick={(e) => e.stopPropagation()}>
          {error}
        </p>
      )}
    </article>
  )
}

/* ── 표 ────────────────────────────────────────────────── */

function ParticipantTable({ people, actions, onOpen }: { people: Participation[]; actions: ParticipantActions; onOpen: (id: number) => void }) {
  return (
    <Card className="overflow-hidden">
      {/* relative: 칸 안의 sr-only 라벨(absolute)이 가로 스크롤 영역 밖으로 빠져 페이지를 넓히지 않게 */}
      <TableWrap className="relative">
        <Table className="min-w-[1040px]">
          <thead>
            <tr>
              <Th>인플루언서</Th>
              <Th className="text-right">팔로워</Th>
              <Th>단계 · 최근 변경</Th>
              <Th>단계 바꾸기</Th>
              <Th>게시물 주소</Th>
              <Th>메모</Th>
              <Th className="text-right">작업</Th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => {
              const inf = p.influencer
              const busy = actions.busyId === p.id
              const blocked = actions.removeBlockedReason(p)
              return (
                <Tr key={p.id} className={busy ? 'opacity-70' : undefined}>
                  <Td>
                    <button type="button" onClick={() => onOpen(p.id)} className="group flex items-center gap-2 text-left" aria-label={`${inf.handle} 상세 열기`}>
                      <Avatar name={inf.display_name} seed={inf.handle} size="sm" />
                      <span className="min-w-0">
                        <span className="block whitespace-nowrap font-medium text-ink group-hover:text-brand-700">{inf.display_name}</span>
                        <span className="block whitespace-nowrap text-xs text-ink-2">{inf.handle}</span>
                      </span>
                    </button>
                  </Td>
                  <Td className="tabular whitespace-nowrap text-right">
                    {formatCompact(inf.followers)}
                    <PlatformLabel platform={inf.platform} className="mt-0.5 flex justify-end text-xs" />
                  </Td>
                  <Td className="min-w-[140px]">
                    <div className="flex items-center gap-2">
                      <StageBadge stage={p.stage} />
                      <span className="whitespace-nowrap text-xs text-ink-3" title={`최근 변경 ${formatFullDateTime(p.updated_at)}`}>
                        {shortWhen(p.updated_at)}
                      </span>
                    </div>
                    <StageProgress stage={p.stage} className="mt-2 w-28" />
                  </Td>
                  <Td className="min-w-[156px]">
                    <label htmlFor={`row-stage-${p.id}`} className="sr-only">
                      {inf.handle} 단계 변경
                    </label>
                    <CompactSelect id={`row-stage-${p.id}`} value={p.stage} onChange={(e) => actions.move(p, e.target.value as ParticipationStage)} disabled={busy}>
                      <StageOptions />
                    </CompactSelect>
                    {actions.errors[p.id] && (
                      <p role="alert" className="mt-1 max-w-[220px] whitespace-normal text-xs font-medium leading-snug text-rose-600">
                        {actions.errors[p.id]}
                      </p>
                    )}
                  </Td>
                  <Td className="min-w-[168px] max-w-[220px]">
                    <InlineEdit
                      value={p.content_url}
                      field="content_url"
                      type="url"
                      label={`${inf.handle} 게시물 주소`}
                      placeholder="미등록"
                      inputPlaceholder="https://…"
                      display={
                        p.content_url ? (
                          safeHttpUrl(p.content_url) ? (
                            <a href={safeHttpUrl(p.content_url)!} target="_blank" rel="noreferrer noopener" className="text-link hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-10 pointer-coarse:items-center" title={p.content_url}>
                              {prettyUrl(p.content_url)}
                            </a>
                          ) : (
                            <span className="text-ink-2" title={`링크로 열 수 없는 주소예요: ${p.content_url}`}>
                              {p.content_url}
                            </span>
                          )
                        ) : undefined
                      }
                      onSave={(v) => actions.update(p, { content_url: v || null }, { silentError: true, successMessage: `${inf.handle} 게시물 주소를 저장했어요` })}
                    />
                  </Td>
                  <Td className="min-w-[140px] max-w-[180px]">
                    <InlineEdit
                      value={p.note}
                      field="note"
                      label={`${inf.handle} 메모`}
                      placeholder="메모 없음"
                      maxLength={500}
                      display={
                        p.note ? (
                          <span className="text-ink" title={p.note}>
                            {p.note}
                          </span>
                        ) : undefined
                      }
                      onSave={(v) => actions.update(p, { note: v }, { silentError: true, successMessage: `${inf.handle} 메모를 저장했어요` })}
                    />
                  </Td>
                  <Td>
                    <div className="flex items-center justify-end gap-1">
                      <Button size="xs" variant="outline" icon={<Mail className="size-3.5" />} onClick={() => actions.offer(p)} loading={actions.offeringId === p.id}>
                        제안 메일
                      </Button>
                      <span title={blocked ?? '참여 목록에서 빼기'}>
                        <Button variant="ghost" size="icon-sm" className="hover:bg-rose-50 hover:text-rose-600" onClick={() => actions.requestRemove(p)} disabled={!!blocked} aria-label={`${inf.handle} 참여 목록에서 빼기`}>
                          <Trash2 className="size-4" />
                        </Button>
                      </span>
                    </div>
                  </Td>
                </Tr>
              )
            })}
          </tbody>
        </Table>
      </TableWrap>
      <p className="border-t border-line px-5 py-3 text-xs text-ink-2">
        계약 단계까지 간 적이 없는 참여자({LABEL.applied}·{LABEL.approved}·{LABEL.dropped})만 뺄 수 있어요. 계약 이후에는 {josa(`‘${LABEL.dropped}’`, '으로/로')} 바꿔 기록을 남겨 주세요.
      </p>
    </Card>
  )
}
