/**
 * 인플루언서 프로필 서랍 — 지표, 채널 분류(즉시 저장), 최근 협업 브랜드, 태그, 연락처, 메모,
 * 참여 캠페인, 활동 기록, "캠페인에 추가" · "제안 메일 초안 만들기".
 * 제안 메일은 1명에게 초안 1건만 만들고, 메일 화면에서 검토·승인한 뒤에만 발송됩니다(대량 발송·DM 없음).
 *
 * 입력을 잃지 않게
 *  - 메모는 칸을 벗어나면 저장하고, Esc·뒤로 가기로 서랍을 닫거나 새로고침해도 마지막 입력을 저장합니다.
 *  - 저장 응답이 와도 그사이 이어서 입력한 글자는 덮어쓰지 않습니다.
 *  - 수정할 때 화면이 본 값을 함께 보내, 다른 탭·다른 운영자가 먼저 바꿨으면 409 안내와 함께 최신 값을 다시 불러옵니다.
 *  - 태그는 더하기·빼기로 보내 다른 탭에서 붙인 태그를 지우지 않습니다.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowUpRight, Clock3, ExternalLink, KeyRound, Mail, MapPin, Megaphone, Pencil, Plus, X } from 'lucide-react'
import { CHANNEL_TYPE_LABEL, followerTier, type ChannelType } from '../../../shared/domain'
import { MAX_TAGS, MAX_TAG_LENGTH, normalizeTags, tagLength } from '../../../shared/influencers'
import { josa } from '../../../shared/text'
import type { ActivityEntry, EmailDraft, Influencer } from '../../../shared/types'
import { ApiError, api, errorMessage, fieldErrors } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatCompact, formatDate, formatDateTime, formatNumber, formatPercent, formatRelative } from '@/lib/format'
import { CampaignStatusBadge, PlatformLabel, StageBadge, StageProgress } from '@/components/status'
import { Button } from '@/components/ui/button'
import { Field, Input, Textarea } from '@/components/ui/form'
import { Drawer } from '@/components/ui/overlay'
import { useFlash } from '@/components/ui/motion'
import { Avatar } from '@/components/ui/surface'
import { EmptyState, ErrorAlert, LoadingBlock, Notice, Skeleton } from '@/components/ui/feedback'
import { CopyButton } from '@/features/backup/parts'
import { CampaignPicker } from '@/features/campaigns/CampaignPicker'
import { CategoryChip, SampleBadge, SectionTitle } from './bits'
import { ChannelTypeChoice } from './ChannelTypeChoice'
import {
  addParticipantsToCampaign,
  applyInfluencerUpdate,
  createOfferDraft,
  fetchInfluencerDetail,
  influencerKeys,
  invalidateAfterInfluencerChange,
  patchInfluencer,
  patchInfluencerOnUnload,
  staleInfluencer,
  type InfluencerPatchBody,
} from './data'
import { safeHttpUrl } from '@/lib/url'

function usePatchInfluencer(id: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: InfluencerPatchBody) => patchInfluencer(id, body),
    onSuccess: (updated) => {
      applyInfluencerUpdate(qc, [updated])
      invalidateAfterInfluencerChange(qc)
    },
    onError: (err) => {
      // 그사이 다른 곳(다른 탭·다른 운영자)에서 바뀌었으면(409) 최신 값으로 화면을 맞춥니다.
      const latest = staleInfluencer(err)
      if (latest) {
        applyInfluencerUpdate(qc, [latest])
        invalidateAfterInfluencerChange(qc, { campaigns: false })
      }
    },
  })
}

function StatTile({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border border-line bg-white px-3 py-2.5">
      <p className="text-xs text-ink-3">{label}</p>
      <p className="tabular mt-0.5 truncate text-lg font-semibold tracking-tight text-ink">{value}</p>
      {hint && <p className="truncate text-xs text-ink-2">{hint}</p>}
    </div>
  )
}

function Section({ title, aside, children, className }: { title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('px-5 py-4', className)}>
      <SectionTitle aside={aside}>{title}</SectionTitle>
      {children}
    </section>
  )
}

/* ── 채널 분류 ─────────────────────────────────────────── */

function ChannelSection({ inf }: { inf: Influencer }) {
  const m = usePatchInfluencer(inf.id)
  const mutate = m.mutate
  /** 저장 중에 다른 값을 고르면(키보드 화살표로 여러 칸을 옮긴 경우 등) 저장이 끝난 뒤 마지막으로 고른 값을 이어서 저장합니다. */
  const [queued, setQueued] = useState<ChannelType | null>(null)
  /** 마지막으로 아는 서버 값 — 저장 응답을 받자마자 바꿔, 이어지는 저장이 옛 값을 '화면이 본 값'으로 보내지 않게 합니다. */
  const known = useRef(inf.channel_type)
  useEffect(() => {
    known.current = inf.channel_type
  }, [inf.channel_type])
  /** 같은 순간의 두 번 클릭에도 요청이 한 번만 가도록 바로 잠급니다(isPending 은 다음 렌더에야 바뀝니다). */
  const busy = useRef(false)
  /** 저장 중인 값 — 고르는 즉시 표시합니다(isPending 을 기다리면 라디오가 잠깐 이전 값으로 되돌아갑니다). */
  const [saving, setSaving] = useState<ChannelType | null>(null)
  const value = queued ?? saving ?? inf.channel_type

  const send = useCallback(
    (t: ChannelType) => {
      busy.current = true
      setSaving(t)
      mutate(
        { channel_type: t, expected: { channel_type: known.current } },
        {
          onSuccess: (u) => {
            known.current = u.channel_type
            toast.success(`채널 분류를 ${josa(`'${CHANNEL_TYPE_LABEL[t]}'`, '으로/로')} 저장했어요`, { id: `influencer-channel-${u.id}`, description: '목록·검색·필터에 바로 반영돼요.' })
          },
          onError: (err) => {
            setQueued(null)
            toast.error(errorMessage(err))
          },
          onSettled: () => {
            busy.current = false
            setSaving(null)
          },
        },
      )
    },
    [mutate],
  )

  function choose(t: ChannelType) {
    if (busy.current) {
      setQueued(t === saving ? null : t)
      return
    }
    setQueued(null)
    if (t !== known.current) send(t)
  }

  useEffect(() => {
    if (saving !== null || busy.current || queued === null) return
    const next = queued
    setQueued(null)
    if (next !== known.current) send(next)
  }, [saving, queued, send])

  return (
    <Section
      title="채널 분류"
      aside={
        inf.channel_type_updated_at ? (
          <span className="inline-flex items-center gap-1" title={formatDateTime(inf.channel_type_updated_at)}>
            <Clock3 className="size-3" aria-hidden />
            마지막 분류: {inf.channel_type_updated_by ?? '운영자'} · {formatRelative(inf.channel_type_updated_at)}
          </span>
        ) : (
          '아직 분류하지 않았어요'
        )
      }
    >
      <ChannelTypeChoice value={value} pending={queued ?? saving} onChange={choose} />
      <ErrorAlert error={m.error} title="채널 분류를 저장하지 못했어요" className="mt-3" />
      <p className="mt-2 text-xs leading-relaxed text-ink-3">고르면 바로 저장돼요. 분류한 시각과 사람이 기록에 남아요.</p>
    </Section>
  )
}

/* ── 태그 ──────────────────────────────────────────────── */

function TagSection({ inf }: { inf: Influencer }) {
  const m = usePatchInfluencer(inf.id)
  const inputId = useId()
  const hintId = useId()
  const [draft, setDraft] = useState('')
  const [hint, setHint] = useState<string | null>(null)
  const busy = useRef(false)
  // 저장 중에는 더하거나 뺀 결과를 미리 보여 줍니다.
  const adding = m.isPending ? (m.variables?.add_tags ?? []) : []
  const removing = new Set(m.isPending ? (m.variables?.remove_tags ?? []).map((t) => t.toLowerCase()) : [])
  const tags = m.isPending ? normalizeTags([...inf.tags.filter((t) => !removing.has(t.toLowerCase())), ...adding]) : inf.tags

  function run(body: InfluencerPatchBody, onFail?: () => void) {
    busy.current = true
    m.mutate(body, {
      onSuccess: () => toast.success('태그를 저장했어요', { id: `influencer-tags-${inf.id}` }),
      onError: (err) => {
        onFail?.()
        toast.error(errorMessage(err))
      },
      onSettled: () => {
        busy.current = false
      },
    })
  }

  function add() {
    // 앞의 태그를 저장하는 중이어도 입력은 버리지 않습니다 — 중복·길이 안내는 바로 하고(미리 보이는 태그 기준), 새로 저장할 것만 기다리게 합니다.
    const text = draft
    const candidates = normalizeTags(text.split(/[,，\n]/))
    if (!candidates.length) {
      setDraft('')
      setHint(text.trim() ? '태그로 쓸 글자가 없어요. # 뒤에 글자를 입력해 주세요.' : null)
      return
    }
    const tooLong = candidates.find((t) => tagLength(t) > MAX_TAG_LENGTH)
    if (tooLong) {
      const shown = [...tooLong].slice(0, 12).join('')
      setHint(`태그는 ${MAX_TAG_LENGTH}자 이하로 입력해 주세요. (‘${shown}${shown.length < tooLong.length ? '…' : ''}’ ${tagLength(tooLong)}자)`)
      return
    }
    const have = new Set(tags.map((t) => t.toLowerCase()))
    const fresh = candidates.filter((t) => !have.has(t.toLowerCase()))
    const dupes = candidates.filter((t) => have.has(t.toLowerCase()))
    if (!fresh.length) {
      setDraft('')
      setHint(`이미 있는 태그예요: ${dupes.map((t) => `#${t}`).join(' ')}`)
      return
    }
    if (tags.length + fresh.length > MAX_TAGS) {
      setHint(`태그는 ${MAX_TAGS}개까지 붙일 수 있어요. (지금 ${tags.length}개)`)
      return
    }
    if (busy.current) {
      setHint('앞의 태그를 저장하는 중이에요. 저장되면 Enter를 한 번 더 눌러 주세요.')
      return
    }
    setDraft('')
    setHint(dupes.length ? `이미 있는 태그는 빼고 추가했어요: ${dupes.map((t) => `#${t}`).join(' ')}` : null)
    // 저장하지 못하면 입력한 글자를 입력칸에 되돌려 놓습니다(다시 입력하지 않아도 되게).
    run({ add_tags: fresh }, () => setDraft((d) => d || text))
  }

  function remove(t: string) {
    if (busy.current) return
    setHint(null)
    run({ remove_tags: [t] })
  }

  return (
    <Section title="태그" aside={`${tags.length}/${MAX_TAGS}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        {tags.map((t) => (
          <span key={t} className="inline-flex max-w-full items-center gap-0.5 rounded-full bg-slate-100 py-0.5 pl-2.5 pr-1 text-xs text-ink-2">
            <span className="truncate">#{t}</span>
            <button
              type="button"
              onClick={() => remove(t)}
              disabled={m.isPending}
              className="grid size-4 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-slate-200 hover:text-ink"
              aria-label={`태그 ${t} 삭제`}
            >
              <X className="size-3" aria-hidden />
            </button>
          </span>
        ))}
        {tags.length < MAX_TAGS && (
          <span className="inline-flex items-center gap-1.5">
            {/* 보이는 라벨('추가')로 감싸고, 스크린 리더 이름은 '태그 추가' */}
            <label className="inline-flex items-center gap-1.5 text-xs text-ink-2">
              추가
              <input
                id={inputId}
                aria-label="태그 추가"
                value={draft}
                maxLength={200}
                onChange={(e) => {
                  setDraft(e.target.value)
                  if (hint) setHint(null)
                }}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ',') && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    add()
                  }
                }}
                placeholder="입력 후 Enter"
                aria-describedby={hint ? hintId : undefined}
                className="h-7 w-36 rounded-lg border border-dashed border-line-strong bg-white px-2.5 text-xs text-ink placeholder:text-ink-3 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-500/15 pointer-coarse:h-10"
              />
            </label>
            {draft.trim() && (
              <Button size="xs" variant="secondary" icon={<Plus className="size-3.5" />} onClick={add} loading={m.isPending}>
                추가하기
              </Button>
            )}
          </span>
        )}
      </div>
      <p id={hintId} role="status" className={cn('text-xs text-amber-700', hint ? 'mt-2' : 'sr-only')}>
        {hint ?? ''}
      </p>
      <p className="mt-1.5 text-xs text-ink-3">
        쉼표로 여러 개를 한 번에 넣을 수 있어요. 앞의 #은 빼고 저장하고, 태그 하나는 {MAX_TAG_LENGTH}자·최대 {MAX_TAGS}개까지예요.
      </p>
      <ErrorAlert error={m.error} title="태그를 저장하지 못했어요" className="mt-3" />
    </Section>
  )
}

/* ── 연락처(이메일) ────────────────────────────────────── */

function EmailSection({ inf, editRequest }: { inf: Influencer; editRequest: number }) {
  const m = usePatchInfluencer(inf.id)
  const inputId = useId()
  const sectionRef = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState(false)
  const [email, setEmail] = useState(inf.email ?? '')
  const [saved, flashSaved] = useFlash()
  useEffect(() => {
    if (!editing) setEmail(inf.email ?? '')
  }, [inf.email, editing])
  // "이메일 등록하기"(제안 메일 실패 안내)에서 부르면 편집 칸을 열고 그 위치로 이동합니다.
  useEffect(() => {
    if (!editRequest) return
    setEditing(true)
    sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [editRequest])

  function save() {
    if (m.isPending) return
    const next = email.trim()
    m.mutate(
      { email: next || null, expected: { email: inf.email } },
      {
        onSuccess: () => {
          setEditing(false)
          flashSaved()
          toast.success(next ? '이메일을 저장했어요' : '이메일을 지웠어요')
        },
      },
    )
  }

  const fieldError = fieldErrors(m.error).email ?? (m.error ? errorMessage(m.error) : undefined)

  return (
    <div ref={sectionRef}>
      <Section title="연락처">
        {editing ? (
          // noValidate: 브라우저 기본 말풍선 대신 서버가 알려 주는 한국어 사유(예: 주소는 1개만)를 칸 아래에 보여 줍니다.
          <form
            className="space-y-2"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              save()
            }}
          >
            <Field label="이메일" htmlFor={inputId} error={fieldError} hint="제안 메일 초안의 받는 주소로 써요. 1개만 넣을 수 있어요.">
              <Input id={inputId} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" invalid={!!fieldError} autoFocus />
            </Field>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditing(false)
                  setEmail(inf.email ?? '')
                  m.reset()
                }}
              >
                취소
              </Button>
              <Button type="submit" size="sm" loading={m.isPending}>
                저장
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-line px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <Mail className="size-4 shrink-0 text-ink-3" aria-hidden />
              {inf.email ? <span className="truncate text-ink">{inf.email}</span> : <span className="text-ink-3">이메일 없음 · 제안 메일 초안을 만들려면 먼저 등록해 주세요</span>}
            </div>
            <Button variant="ghost" size="xs" icon={<Pencil className="size-3.5" />} success={saved} onClick={() => setEditing(true)}>
              {inf.email ? '수정하기' : '등록하기'}
            </Button>
          </div>
        )}
      </Section>
    </div>
  )
}

/* ── 계정(비밀번호 재설정 링크) ─────────────────────────── */

interface InfluencerAccountSummary {
  id: number
  email: string
  active: number
  password_set: number
}

/**
 * 가입한 인플루언서(계정이 있는 경우)만 보입니다. 운영자가 재설정 링크(24시간, 한 번만)를 만들어 복사해 전달합니다 — 메일은 보내지 않습니다.
 * 새 링크를 만들면 이전 재설정 링크(비밀번호 찾기로 받은 링크 포함)는 열리지 않습니다.
 */
function AccountSection({ inf }: { inf: Influencer }) {
  const q = useQuery({
    queryKey: ['influencer-account', inf.id],
    queryFn: ({ signal }) => api<{ account: InfluencerAccountSummary | null }>('/api/admin/influencer-accounts', { query: { influencer_id: inf.id }, signal }),
  })
  const [made, setMade] = useState<{ url: string; expires_at: string } | null>(null)
  const issue = useMutation({
    mutationFn: (accountId: number) => api<{ path: string; expires_at: string }>(`/api/admin/influencer-accounts/${accountId}/reset`, { method: 'POST', body: {} }),
    onSuccess: (res) => setMade({ url: `${window.location.origin}${res.path}`, expires_at: res.expires_at }),
  })
  const account = q.data?.account
  if (!account) return null
  return (
    <Section title="계정">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-3 py-2.5">
        <div className="min-w-0 text-sm">
          <p className="truncate text-ink">{account.email}</p>
          <p className="text-xs text-ink-3">{account.active ? '가입한 인플루언서 계정' : '사용이 중지된 계정'}</p>
        </div>
        {account.active ? (
          <Button variant="outline" size="xs" icon={<KeyRound className="size-3.5" />} loading={issue.isPending} onClick={() => issue.mutate(account.id)}>
            비밀번호 재설정 링크 만들기
          </Button>
        ) : null}
      </div>
      <ErrorAlert error={issue.error} title="재설정 링크를 만들지 못했어요" className="mt-3" />
      {made && (
        <div className="mt-3 rounded-xl border border-line bg-surface px-3 py-2.5">
          <span className="flex items-start gap-1">
            <code className="min-w-0 flex-1 break-all font-mono text-xs leading-7 text-ink">{made.url}</code>
            <CopyButton text={made.url} label="재설정 링크" />
          </span>
          <p className="mt-1 text-xs leading-relaxed text-ink-2">
            {formatDateTime(made.expires_at)}까지(24시간) 한 번만 쓸 수 있어요. 메일은 보내지 않으니 복사해 전달해 주세요.
          </p>
        </div>
      )}
    </Section>
  )
}

/* ── 메모 ──────────────────────────────────────────────── */

/** 서랍을 닫은 뒤 저장하지 못한 메모 — 다시 열면 입력한 내용이 그대로 남아 있게 합니다(화면을 새로 열기 전까지). */
const unsavedNotes = new Map<number, string>()

function NoteSection({ inf }: { inf: Influencer }) {
  const qc = useQueryClient()
  const m = usePatchInfluencer(inf.id)
  const mutateAsync = m.mutateAsync
  const inputId = useId()
  const id = inf.id
  const server = inf.note ?? ''
  const [note, setNote] = useState(() => unsavedNotes.get(id) ?? server)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [justSaved, flashSaved] = useFlash()

  /** 마지막으로 아는 서버 값. 서버 값이 바뀌면(저장 응답·다른 곳의 수정) 고치지 않은 입력만 따라갑니다 — 입력 중인 글자는 덮어쓰지 않습니다. */
  const known = useRef(server)
  useEffect(() => {
    if (known.current === server) return
    const prev = known.current
    known.current = server
    setNote((cur) => (cur.trim() === prev.trim() ? server : cur))
  }, [server])

  const noteRef = useRef(note)
  noteRef.current = note
  const isDirty = () => noteRef.current.trim() !== known.current.trim()
  const dirty = note.trim() !== server.trim()
  /** 진행 중인 저장 — 저장 중에 또 저장을 부르면 끝난 뒤 한 번 더 저장합니다(요청이 엇갈려 옛 내용이 이기지 않게). */
  const inflight = useRef<Promise<unknown> | null>(null)
  const queued = useRef(false)

  const save = useCallback(() => {
    if (inflight.current) {
      queued.current = true
      return
    }
    if (!isDirty()) return
    const text = noteRef.current.trim()
    const p = mutateAsync({ note: text, expected: { note: known.current } })
    inflight.current = p
    p.then(
      (u) => {
        known.current = u.note ?? ''
        unsavedNotes.delete(id)
        setSavedAt(u.updated_at)
        flashSaved()
        toast.success(text ? '메모를 저장했어요' : '메모를 지웠어요', { id: `influencer-note-${id}` })
      },
      (err) => {
        // 다른 곳에서 먼저 바뀐 경우(409)는 서랍 안 안내로 보여 주고, 그 밖의 실패만 알림을 띄웁니다.
        if (!staleInfluencer(err)) toast.error(errorMessage(err))
      },
    ).finally(() => {
      inflight.current = null
      if (queued.current) {
        queued.current = false
        save()
      }
    })
  }, [id, mutateAsync])

  // Esc·뒤로 가기·다른 화면으로 이동해 서랍이 닫혀도 마지막 입력을 저장합니다(칸을 벗어나지 않고 닫는 경우).
  useEffect(
    () => () => {
      if (!isDirty()) return
      const text = noteRef.current
      const before = inflight.current
      void (async () => {
        if (before) await before.catch(() => undefined)
        if (text.trim() === known.current.trim()) return
        try {
          const u = await patchInfluencer(id, { note: text.trim(), expected: { note: known.current } })
          unsavedNotes.delete(id)
          applyInfluencerUpdate(qc, [u])
          invalidateAfterInfluencerChange(qc)
          toast.success('서랍을 닫기 전에 입력한 메모를 저장했어요', { id: `influencer-note-${id}` })
        } catch (err) {
          unsavedNotes.set(id, text)
          const latest = staleInfluencer(err)
          if (latest) applyInfluencerUpdate(qc, [latest])
          toast.error('메모를 저장하지 못했어요', {
            id: `influencer-note-${id}`,
            description: `${errorMessage(err)} 프로필을 다시 열면 입력한 내용이 그대로 있어요.`,
          })
        }
      })()
    },
    // 서랍이 닫힐 때(이 칸이 사라질 때) 한 번만 실행합니다. 값은 ref 로 읽습니다.
    [],
  )

  // 새로고침·탭 닫기: 페이지를 떠나도 끝까지 보내는 요청으로 저장합니다.
  useEffect(() => {
    const onHide = () => {
      if (!isDirty()) return
      patchInfluencerOnUnload(id, { note: noteRef.current.trim(), ...(inflight.current ? {} : { expected: { note: known.current } }) })
    }
    window.addEventListener('pagehide', onHide)
    return () => window.removeEventListener('pagehide', onHide)
  }, [id])

  const conflict = staleInfluencer(m.error)

  return (
    <Section
      title={
        <label htmlFor={inputId} className="cursor-pointer">
          메모
        </label>
      }
      aside={m.isPending ? '저장하는 중' : dirty ? '저장하지 않은 변경' : savedAt ? `저장됨 · ${formatRelative(savedAt)}` : '칸을 벗어나면 저장돼요'}
    >
      <Textarea
        id={inputId}
        value={note}
        rows={3}
        maxLength={1000}
        onChange={(e) => setNote(e.target.value)}
        onBlur={save}
        placeholder="예: 릴스 반응 좋음, 협찬 조건 협의 중"
        invalid={!!m.error && dirty}
      />
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="tabular text-xs text-ink-3">{note.length}/1000</span>
        {/* 서랍의 주 버튼은 아래 '제안 메일 초안 만들기' 하나 — 메모 저장은 옅은 파랑 */}
        <Button size="xs" variant={dirty ? 'secondary' : 'outline'} onClick={save} disabled={!dirty} loading={m.isPending} success={justSaved && !dirty}>
          메모 저장하기
        </Button>
      </div>
      {m.error && dirty && <ErrorAlert error={m.error} title="메모를 저장하지 못했어요" className="mt-3" />}
      {conflict && dirty && (
        <div className="mt-2 rounded-xl border border-line bg-slate-50 px-3 py-2.5 text-xs text-ink-2">
          <p className="font-medium text-ink">지금 저장된 메모</p>
          <p className="mt-1 line-clamp-4 whitespace-pre-wrap break-words">{conflict.note ?? '(비어 있음)'}</p>
          <div className="mt-2 flex justify-end gap-2">
            <Button size="xs" variant="outline" onClick={() => setNote(conflict.note ?? '')}>
              저장된 메모로 바꾸기
            </Button>
            <Button size="xs" variant="secondary" onClick={save}>
              내 입력으로 저장하기
            </Button>
          </div>
        </div>
      )}
    </Section>
  )
}

/* ── 활동 기록 ─────────────────────────────────────────── */

function ActivityList({ items, campaignNames }: { items: ActivityEntry[]; campaignNames: Map<number, string> }) {
  if (!items.length) return <p className="text-[13px] text-ink-3">아직 기록이 없어요.</p>
  return (
    <ol className="relative space-y-3 before:absolute before:inset-y-1 before:left-[5px] before:w-px before:bg-line">
      {items.slice(0, 12).map((a) => {
        const cid = typeof a.meta?.campaign_id === 'number' ? (a.meta.campaign_id as number) : null
        const cname = (cid && campaignNames.get(cid)) || (typeof a.meta?.campaign_name === 'string' ? (a.meta.campaign_name as string) : null)
        // 점 색은 두 단계만 — 캠페인 관련은 파랑, 나머지는 무채색
        const tone = a.entity_type === 'participation' || a.entity_type === 'campaign' ? 'bg-brand-600' : 'bg-slate-400'
        return (
          <li key={a.id} className="relative pl-6">
            <span className={cn('absolute left-0 top-1.5 size-[11px] rounded-full ring-4 ring-white', tone)} aria-hidden />
            <p className="break-words text-[13px] leading-snug text-ink">
              {cname && <span className="mr-1 font-medium text-ink-2">[{cname}]</span>}
              {a.message}
            </p>
            <p className="mt-0.5 text-xs text-ink-3" title={formatDateTime(a.created_at)}>
              {a.actor} · {formatRelative(a.created_at)}
            </p>
          </li>
        )
      })}
    </ol>
  )
}

/* ── 서랍 ──────────────────────────────────────────────── */

export function InfluencerDrawer({ id, initial, onClose }: { id: number | null; initial?: Influencer; onClose: () => void }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [picker, setPicker] = useState<'add' | 'offer' | null>(null)
  const [lastDraft, setLastDraft] = useState<EmailDraft | null>(null)
  const [emailEditRequest, setEmailEditRequest] = useState(0)

  const detail = useQuery({
    queryKey: influencerKeys.detail(id ?? 0),
    queryFn: ({ signal }) => fetchInfluencerDetail(id!, signal),
    enabled: id !== null,
  })

  // 실패 사유는 서랍 아래 안내(ErrorAlert)로 보여 줍니다. 같은 문장을 알림으로 또 띄우면 버튼을 가립니다.
  const add = useMutation({
    mutationFn: (campaignId: number) => addParticipantsToCampaign(campaignId, [id!]),
    onSuccess: (res, campaignId) => {
      invalidateAfterInfluencerChange(qc)
      if (res.added > 0) {
        toast.success('캠페인에 추가했어요 (신청 단계)', { action: { label: '캠페인 열기', onClick: () => navigate(`/admin/campaigns/${campaignId}`) } })
      } else {
        toast.info('이미 이 캠페인에 참여 중이에요', { action: { label: '캠페인 열기', onClick: () => navigate(`/admin/campaigns/${campaignId}`) } })
      }
    },
  })

  const offer = useMutation({
    mutationFn: (campaignId: number) => createOfferDraft(campaignId, id!),
    onSuccess: (draft) => {
      setLastDraft(draft)
      invalidateAfterInfluencerChange(qc, { emails: true })
      toast.success('제안 메일 초안을 만들었어요', {
        description: '메일 화면에서 검토하고 보내기를 확정해야 나가요.',
        action: { label: '초안 열기', onClick: () => navigate(`/admin/emails/${draft.id}`) },
      })
    },
  })

  // 다른 사람의 프로필로 바뀌면 이전 결과·오류를 지웁니다.
  const resetOffer = offer.reset
  const resetAdd = add.reset
  useEffect(() => {
    setPicker(null)
    setLastDraft(null)
    setEmailEditRequest(0)
    resetOffer()
    resetAdd()
  }, [id, resetOffer, resetAdd])

  /** 확인 버튼을 빠르게 두 번 눌러도 초안·추가 요청은 한 번만 보냅니다(같은 사람에게 초안 2건이 생기지 않게). */
  const submitting = useRef(false)
  async function confirmCampaign(campaignId: number) {
    if (submitting.current) return
    submitting.current = true
    // 새 작업을 시작하면 이전 결과·오류 안내는 지웁니다.
    setLastDraft(null)
    resetOffer()
    resetAdd()
    try {
      if (picker === 'offer') await offer.mutateAsync(campaignId)
      else await add.mutateAsync(campaignId)
    } catch {
      // 실패 사유는 서랍 안 오류 상자에 보여 줍니다.
    } finally {
      submitting.current = false
      setPicker(null)
    }
  }

  // Drawer·Modal 은 onClose 가 바뀌면 포커스·스크롤 잠금을 다시 잡으므로, 넘기는 함수는 항상 같은 것을 씁니다.
  const pickerRef = useRef(picker)
  pickerRef.current = picker
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  // 캠페인 선택 창이 열려 있으면 Esc 는 그 창만 닫습니다.
  const closeDrawer = useCallback(() => {
    if (pickerRef.current) return
    onCloseRef.current()
  }, [])
  const closePicker = useCallback(() => setPicker(null), [])

  const inf = detail.data?.influencer ?? (initial && initial.id === id ? initial : undefined)
  const campaignNames = new Map((detail.data?.participations ?? []).map((p) => [p.campaign.id, p.campaign.name]))
  const profileUrl = safeHttpUrl(inf?.profile_url ?? null)
  const notFound = detail.error instanceof ApiError && detail.error.status === 404

  return (
    <>
      <Drawer
        open={id !== null}
        onClose={closeDrawer}
        title={
          <span className="flex items-center gap-2">
            인플루언서 프로필
            {inf?.is_sample && <SampleBadge />}
          </span>
        }
        subtitle={inf ? `#${inf.id} · ${formatDate(inf.created_at)} 등록` : undefined}
        footer={
          inf && (
            <>
              {(lastDraft || offer.error || add.error) && (
                <div className="w-full space-y-2">
                  {lastDraft && (
                    <Notice tone="success" title={`제안 메일 초안 ${josa(`#${lastDraft.id}`, '을/를')} 만들었어요`}>
                      아직 보내지 않았어요. 메일 화면에서 내용을 검토하고 보내기를 확정해 주세요.{' '}
                      <Link to={`/admin/emails/${lastDraft.id}`} className="inline-flex items-center gap-0.5 font-semibold underline underline-offset-2">
                        초안 검토하기
                        <ArrowUpRight className="size-3.5" aria-hidden />
                      </Link>
                    </Notice>
                  )}
                  <ErrorAlert error={offer.error} title="제안 메일 초안을 만들지 못했어요" />
                  {offer.error instanceof ApiError && offer.error.code === 'NO_RECIPIENT' && (
                    <div className="flex justify-end">
                      <Button
                        size="xs"
                        variant="outline"
                        icon={<Pencil className="size-3.5" />}
                        onClick={() => {
                          offer.reset()
                          setEmailEditRequest((n) => n + 1)
                        }}
                      >
                        이메일 등록하기
                      </Button>
                    </div>
                  )}
                  <ErrorAlert error={add.error} title="캠페인에 추가하지 못했어요" />
                </div>
              )}
              <p id={`offer-note-${inf.id}`} className={cn('w-full text-xs leading-snug', inf.email ? 'text-ink-3 sm:w-auto sm:min-w-0 sm:flex-1' : 'text-ink-2')}>
                {inf.email
                  ? '제안 메일은 1명에게 초안 1건만 만들고, 메일 화면에서 보내기를 확정해야 나가요.'
                  : '이메일이 없어 제안 메일 초안을 만들 수 없어요. 이메일을 먼저 등록해 주세요.'}
              </p>
              <Button variant="outline" icon={<Megaphone className="size-4" />} onClick={() => setPicker('add')}>
                캠페인에 추가
              </Button>
              {inf.email ? (
                <Button icon={<Mail className="size-4" />} onClick={() => setPicker('offer')}>
                  제안 메일 초안 만들기
                </Button>
              ) : (
                // 받는 주소가 없으면 초안을 만들 수 없으므로 미리 막고, 할 수 있는 일(이메일 등록)을 주 버튼으로 둡니다.
                <>
                  <Button variant="outline" icon={<Mail className="size-4" />} disabled title="이메일을 먼저 등록해 주세요" aria-describedby={`offer-note-${inf.id}`}>
                    제안 메일 초안 만들기
                  </Button>
                  <Button icon={<Pencil className="size-4" />} onClick={() => setEmailEditRequest((n) => n + 1)}>
                    이메일 등록하기
                  </Button>
                </>
              )}
            </>
          )
        }
      >
        {!inf ? (
          detail.isError ? (
            <div className="p-5">
              <ErrorAlert
                error={detail.error}
                title={notFound ? '프로필을 찾을 수 없어요' : '프로필을 불러오지 못했어요'}
                onRetry={notFound ? undefined : () => detail.refetch()}
              />
              {notFound && (
                <div className="mt-3 space-y-3">
                  <p className="text-[13px] text-ink-2">지워졌거나 주소가 잘못된 프로필이에요.</p>
                  <Button variant="outline" size="sm" onClick={closeDrawer}>
                    목록으로 돌아가기
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <LoadingBlock label="프로필을 불러오는 중…" className="px-5" />
          )
        ) : (
          <div className="divide-y divide-line pb-2">
            {/* 프로필 머리 — 사진·이름·규모. 장식 그림·그라데이션 띠 없이 */}
            <div className="px-5 pb-4 pt-5 outline-none" tabIndex={-1} data-autofocus>
              <div className="flex items-center gap-3">
                <Avatar name={inf.display_name} seed={inf.handle} size="xl" />
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-lg font-semibold tracking-tight text-ink" title={inf.display_name}>
                    {inf.display_name}
                  </h2>
                  <p className="text-[13px] text-ink-2">{followerTier(inf.followers).label} 채널</p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2">
                <span className="max-w-full break-all font-medium text-ink">{inf.handle}</span>
                <PlatformLabel platform={inf.platform} />
                {inf.region && (
                  <span className="inline-flex items-center gap-0.5 text-xs">
                    <MapPin className="size-3 text-ink-3" aria-hidden />
                    {inf.region}
                  </span>
                )}
                <CategoryChip>{inf.category}</CategoryChip>
                {profileUrl && (
                  <a href={profileUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-0.5 text-xs font-medium text-brand-700 hover:underline">
                    채널 열기
                    <ExternalLink className="size-3" aria-hidden />
                  </a>
                )}
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <StatTile label="팔로워" value={formatCompact(inf.followers)} hint={`${formatNumber(inf.followers)}명`} />
                <StatTile label="참여율" value={formatPercent(inf.engagement_rate)} hint={inf.engagement_rate === null ? '집계 없음' : '좋아요·댓글 기준'} />
                <StatTile label="평균 조회수" value={formatCompact(inf.avg_views)} hint={inf.avg_views === null ? '집계 없음' : `${formatNumber(inf.avg_views)}회`} />
                <StatTile label="참여 캠페인" value={detail.data ? `${detail.data.participations.length}건` : '-'} hint="중단 포함" />
              </div>
            </div>

            <ChannelSection key={`channel-${inf.id}`} inf={inf} />

            <Section title="최근 광고 브랜드" aside={inf.recent_brands.length ? `${inf.recent_brands.length}곳` : undefined}>
              {inf.recent_brands.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {inf.recent_brands.map((b) => (
                    <CategoryChip key={b}>{b}</CategoryChip>
                  ))}
                </div>
              ) : (
                <p className="text-[13px] text-ink-3">기록된 광고 브랜드가 없어요.</p>
              )}
            </Section>

            <TagSection key={`tags-${inf.id}`} inf={inf} />
            <EmailSection key={`email-${inf.id}`} inf={inf} editRequest={emailEditRequest} />
            <AccountSection key={`account-${inf.id}`} inf={inf} />
            <NoteSection key={`note-${inf.id}`} inf={inf} />

            <Section title="참여 캠페인" aside={detail.data ? `${detail.data.participations.length}건` : undefined}>
              {detail.isPending ? (
                <div className="space-y-2">
                  <Skeleton className="h-16 w-full rounded-xl" />
                  <Skeleton className="h-16 w-full rounded-xl" />
                </div>
              ) : detail.isError ? (
                <ErrorAlert error={detail.error} title="참여 캠페인을 불러오지 못했어요" onRetry={() => detail.refetch()} />
              ) : detail.data.participations.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Megaphone className="size-5" />}
                  title="참여한 캠페인이 없어요"
                  description="캠페인에 추가하면 신청 단계부터 진행 현황이 여기에 보여요."
                  action={
                    <Button size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => setPicker('add')}>
                      캠페인에 추가하기
                    </Button>
                  }
                  className="rounded-xl border border-dashed border-line-strong"
                />
              ) : (
                <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
                  {detail.data.participations.map((p) => (
                    <li key={p.id} className="px-3.5 py-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <Link to={`/admin/campaigns/${p.campaign.id}`} className="block truncate text-sm font-medium text-ink hover:text-brand-700 hover:underline">
                            {p.campaign.name}
                          </Link>
                          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-2">
                            <span className="tabular">{p.campaign.code}</span>
                            <CampaignStatusBadge status={p.campaign.status} />
                            <span className="text-ink-3">· {formatRelative(p.updated_at)} 업데이트</span>
                          </p>
                        </div>
                        <StageBadge stage={p.stage} />
                      </div>
                      <StageProgress stage={p.stage} className="mt-2.5" />
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="활동 기록">
              {detail.isPending ? (
                <div className="space-y-2">
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-4 w-1/2" />
                </div>
              ) : detail.data ? (
                <ActivityList items={detail.data.activity} campaignNames={campaignNames} />
              ) : null}
            </Section>
          </div>
        )}
      </Drawer>

      {/* 열 때마다 새로 그립니다(지난 검색어·선택이 남지 않게). CampaignPicker 도 열리는 순간 스스로 비웁니다. */}
      {inf && picker !== null && (
        <CampaignPicker
          open
          onClose={closePicker}
          onConfirm={confirmCampaign}
          activeOnly
          loading={offer.isPending || add.isPending}
          title={picker === 'offer' ? '제안할 캠페인 선택' : '캠페인에 추가'}
          description={
            picker === 'offer'
              ? `${inf.display_name}(${inf.handle})님께 보낼 제안 메일 초안 1건을 만들어요. 메일 화면에서 보내기를 확정해야 나가요. (대량 발송·DM 없음)`
              : `${inf.display_name}(${inf.handle})님을 캠페인 참여자로 추가해요. 신청 단계부터 시작해요.`
          }
          confirmLabel={picker === 'offer' ? '초안 만들기' : '추가하기'}
        />
      )}
    </>
  )
}
