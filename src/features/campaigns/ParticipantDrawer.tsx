/**
 * 참여자 상세 서랍 — 사람별 단계 추적(7단계 + 중단), 게시물 URL·메모 수정, 제안 메일 초안, 빼기, 이 사람의 기록.
 * 단계 버튼을 누르면 보드·표와 같은 규칙으로 옮깁니다(게시 확인은 URL 확인 모달).
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, ExternalLink, Mail, Trash2, UserX } from 'lucide-react'
import { PARTICIPATION_STAGES, PARTICIPATION_STAGE_LABEL, stageIndex } from '../../../shared/domain'
import type { ActivityEntry, Participation } from '../../../shared/types'
import { josa } from '../../../shared/text'
import { fieldErrors } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatCompact, formatDate, formatFullDateTime, formatNumber } from '@/lib/format'
import { ChannelTypeBadge, PlatformLabel, StageBadge } from '@/components/status'
import { Button } from '@/components/ui/button'
import { useFlash } from '@/components/ui/motion'
import { ErrorAlert, Notice } from '@/components/ui/feedback'
import { Field, Input, Textarea } from '@/components/ui/form'
import { Drawer } from '@/components/ui/overlay'
import { Avatar } from '@/components/ui/surface'
import { ActivityTimeline } from './ActivityTimeline'
import type { ParticipantActions } from './participantActions'
import { safeHttpUrl } from '@/lib/url'

const LABEL = PARTICIPATION_STAGE_LABEL

export function ParticipantDrawer({
  participant: p,
  activity,
  actions,
  onClose,
}: {
  participant: Participation | null
  activity: ActivityEntry[]
  actions: ParticipantActions
  onClose: () => void
}) {
  // 서랍 위에 URL 모달·확인창이 열려 있으면 Esc 가 서랍까지 닫지 않게 합니다. (Drawer 에는 늘 같은 함수를 넘깁니다)
  const dialogOpenRef = useRef(actions.dialogOpen)
  dialogOpenRef.current = actions.dialogOpen
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const close = useCallback(() => {
    if (!dialogOpenRef.current) onCloseRef.current()
  }, [])

  return (
    <Drawer
      open={p !== null}
      onClose={close}
      width="md"
      title={
        p ? (
          <span className="flex items-center gap-3">
            <Avatar name={p.influencer.display_name} seed={p.influencer.handle} size="md" />
            <span className="min-w-0">
              <span className="block truncate">{p.influencer.display_name}</span>
              <span className="block truncate text-[13px] font-normal text-ink-2">{p.influencer.handle}</span>
            </span>
          </span>
        ) : (
          '참여자'
        )
      }
    >
      {p && <DrawerBody key={p.id} p={p} activity={activity} actions={actions} />}
    </Drawer>
  )
}

function DrawerBody({ p, activity, actions }: { p: Participation; activity: ActivityEntry[]; actions: ParticipantActions }) {
  const inf = p.influencer
  const busy = actions.busyId === p.id
  const idx = stageIndex(p.stage)
  const removeBlocked = actions.removeBlockedReason(p)

  /* ── 게시물 URL·메모 (사용자가 고친 칸은 서버 값이 바뀌어도 덮어쓰지 않습니다) ── */
  const [url, setUrl] = useState(p.content_url ?? '')
  const [note, setNote] = useState(p.note ?? '')
  const synced = useRef({ url: p.content_url ?? '', note: p.note ?? '' })
  useEffect(() => {
    const next = { url: p.content_url ?? '', note: p.note ?? '' }
    setUrl((cur) => (cur === synced.current.url ? next.url : cur))
    setNote((cur) => (cur === synced.current.note ? next.note : cur))
    synced.current = next
  }, [p.content_url, p.note])
  const [saveError, setSaveError] = useState<unknown>(null)
  const [saving, setSaving] = useState(false)
  const [saved, flashSaved] = useFlash()
  const dirty = url.trim() !== (p.content_url ?? '') || note.trim() !== (p.note ?? '')

  async function save(e: FormEvent) {
    e.preventDefault()
    const body: { content_url?: string | null; note?: string } = {}
    if (url.trim() !== (p.content_url ?? '')) body.content_url = url.trim() || null
    if (note.trim() !== (p.note ?? '')) body.note = note.trim()
    if (!Object.keys(body).length) return
    setSaving(true)
    setSaveError(null)
    try {
      await actions.update(p, body, { silentError: true, successMessage: `${inf.handle} 참여 정보를 저장했어요` })
      flashSaved()
    } catch (err) {
      setSaveError(err)
    } finally {
      setSaving(false)
    }
  }
  const fe = fieldErrors(saveError)

  return (
    <div className="space-y-6 px-5 py-5">
      {/* 요약 */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <StageBadge stage={p.stage} />
          <ChannelTypeBadge type={inf.channel_type} />
          <PlatformLabel platform={inf.platform} />
        </div>
        <dl className="grid grid-cols-3 gap-2">
          {[
            { label: '팔로워', value: formatCompact(inf.followers), title: `${formatNumber(inf.followers)}명` },
            { label: '카테고리', value: inf.category },
            { label: '참여 시작', value: formatDate(p.created_at), title: formatFullDateTime(p.created_at) },
          ].map((s) => (
            <div key={s.label} className="min-w-0 rounded-xl border border-line bg-slate-50/70 px-3 py-2.5" title={s.title}>
              <dt className="text-xs text-ink-2">{s.label}</dt>
              <dd className="mt-0.5 truncate text-[15px] font-semibold text-ink">{s.value}</dd>
            </div>
          ))}
        </dl>
      </div>

      {/* 단계 추적 */}
      <section aria-labelledby="drawer-stage-title">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 id="drawer-stage-title" className="text-sm font-semibold text-ink">
            진행 단계
          </h3>
          <span className="text-xs text-ink-2">단계를 누르면 그 단계로 옮겨요</span>
        </div>
        {p.stage === 'dropped' && (
          <Notice tone="warn" className="mb-2">
            {LABEL.dropped}된 참여자예요. 아래에서 단계를 고르면 다시 진행해요.
          </Notice>
        )}
        <ol className="space-y-1" aria-label="참여 단계">
          {PARTICIPATION_STAGES.map((s, i) => {
            const state = p.stage === 'dropped' ? 'todo' : i < idx ? 'done' : i === idx ? 'current' : 'todo'
            return (
              <li key={s}>
                <button
                  type="button"
                  disabled={state === 'current' || busy}
                  aria-current={state === 'current' ? 'step' : undefined}
                  onClick={() => actions.move(p, s, url.trim() || undefined)}
                  className={cn(
                    'group flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-[13.5px] transition-colors disabled:cursor-default',
                    state === 'current' ? 'bg-brand-50 font-semibold text-brand-900 ring-1 ring-inset ring-brand-200' : 'text-ink hover:bg-slate-50',
                  )}
                >
                  <span
                    className={cn(
                      'grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold',
                      state === 'done' && 'bg-stage text-white',
                      state === 'current' && 'bg-stage text-white ring-4 ring-brand-200',
                      state === 'todo' && 'bg-slate-100 text-ink-3',
                    )}
                    aria-hidden
                  >
                    {state === 'done' ? <Check className="size-3.5" /> : i + 1}
                  </span>
                  <span className={cn('flex-1', state === 'done' && 'text-ink-2')}>{LABEL[s]}</span>
                  {state === 'current' ? (
                    <span className="text-xs font-medium text-brand-700">현재 단계</span>
                  ) : (
                    <span className="text-xs text-ink-3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                      {i < idx ? '여기로 되돌리기' : '이 단계로'}
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ol>
        <div className="mt-2 flex justify-end">
          <Button size="sm" variant="danger-outline" icon={<UserX className="size-4" />} onClick={() => actions.move(p, 'dropped')} disabled={p.stage === 'dropped' || busy}>
            {LABEL.dropped}하기
          </Button>
        </div>
        {actions.errors[p.id] && <ErrorAlert error={new Error(actions.errors[p.id])} title="단계를 바꾸지 못했어요" className="mt-2" />}
      </section>

      {/* 게시물·메모 */}
      <form onSubmit={(e) => void save(e)} className="space-y-3" noValidate aria-labelledby="drawer-post-title">
        <h3 id="drawer-post-title" className="text-sm font-semibold text-ink">
          게시물·메모
        </h3>
        {saveError && !fe.content_url && !fe.note ? <ErrorAlert error={saveError} title="저장하지 못했어요" /> : null}
        <Field
          label="게시물 주소"
          htmlFor="drawer-url"
          error={fe.content_url ?? (saveError && (saveError as { code?: string }).code === 'CONTENT_URL_REQUIRED' ? (saveError as Error).message : undefined)}
          hint={`${josa(LABEL.upload_confirmed, '으로/로')} 옮기려면 게시물 주소가 필요해요.`}
          aside={
            p.content_url && safeHttpUrl(p.content_url) ? (
              <a href={safeHttpUrl(p.content_url)!} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">
                열기 <ExternalLink className="size-3" aria-hidden />
              </a>
            ) : undefined
          }
        >
          <Input id="drawer-url" type="url" inputMode="url" placeholder="https://www.instagram.com/p/…" value={url} onChange={(e) => setUrl(e.target.value)} invalid={!!fe.content_url} />
        </Field>
        <Field label="메모" htmlFor="drawer-note" error={fe.note} aside={<span className="tabular text-xs text-ink-3">{note.trim().length}/500</span>}>
          <Textarea id="drawer-note" rows={3} maxLength={500} placeholder="배송지 확인, 촬영 일정 등 운영 메모" value={note} onChange={(e) => setNote(e.target.value)} invalid={!!fe.note} />
        </Field>
        <div className="flex justify-end gap-2">
          {dirty && (
            <Button
              variant="ghost"
              onClick={() => {
                setUrl(p.content_url ?? '')
                setNote(p.note ?? '')
                setSaveError(null)
              }}
              disabled={saving}
            >
              되돌리기
            </Button>
          )}
          <Button type="submit" disabled={!dirty && !saved} loading={saving} success={saved}>
            저장
          </Button>
        </div>
      </form>

      {/* 작업 */}
      <section aria-labelledby="drawer-actions-title" className="space-y-2">
        <h3 id="drawer-actions-title" className="text-sm font-semibold text-ink">
          작업
        </h3>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" icon={<Mail className="size-4" />} onClick={() => actions.offer(p)} loading={actions.offeringId === p.id}>
            제안 메일 초안 만들기
          </Button>
          <Button variant="danger-outline" icon={<Trash2 className="size-4" />} onClick={() => actions.requestRemove(p)} disabled={!!removeBlocked} title={removeBlocked ?? undefined}>
            참여 목록에서 빼기
          </Button>
        </div>
        <p className="text-xs leading-relaxed text-ink-2">
          제안 메일은 초안만 만들어요. 메일 화면에서 보내기를 확정해야 1건씩 보내져요.
          {removeBlocked && ` ${removeBlocked}`}
        </p>
      </section>

      {/* 기록 */}
      <section aria-labelledby="drawer-log-title">
        <h3 id="drawer-log-title" className="mb-3 text-sm font-semibold text-ink">
          이 참여자의 기록
        </h3>
        {activity.length ? <ActivityTimeline items={activity} compact /> : <p className="text-[13px] text-ink-2">아직 기록이 없어요.</p>}
      </section>
    </div>
  )
}
