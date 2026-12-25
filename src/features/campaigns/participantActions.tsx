/**
 * 참여자 변경 동작 — 보드 카드·표·상세 서랍이 함께 씁니다.
 *  - 단계 이동: 게시 확인(upload_confirmed)으로 옮길 때는 게시물 URL 입력 모달을 먼저 띄웁니다.
 *  - 서버 규칙(게시 확인은 URL 필요, 완료는 게시 확인 뒤에만)은 서버가 판단하고, 거절 사유 문장을 그대로 보여 줍니다.
 *  - 단계를 옮길 때는 화면이 보고 있던 단계(expected_stage)를 함께 보냅니다. 다른 탭에서 먼저 옮겼으면 서버가 409 로 거절하고,
 *    이 화면은 최신 상태를 다시 불러옵니다(오래된 화면이 단계를 되돌리지 않게).
 *  - 빼기는 확인 대화상자를 거치고(계약 단계까지 간 기록이 있으면 뺄 수 없음), 제안 메일은 초안만 만듭니다(보내기는 메일 화면에서 확정).
 */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { CheckCircle2, Link2 } from 'lucide-react'
import { PARTICIPATION_STAGE_LABEL, type ParticipationStage } from '../../../shared/domain'
import type { Participation } from '../../../shared/types'
import { josa } from '../../../shared/text'
import { ApiError, errorMessage, fieldErrors } from '@/lib/api'
import { HTTP_URL_MESSAGE, isHttpUrl } from '@/lib/url'
import { Button } from '@/components/ui/button'
import { ErrorAlert, Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'
import { ConfirmDialog, Modal } from '@/components/ui/overlay'
import {
  applyParticipation,
  createOfferDraft,
  deleteParticipation,
  dropParticipationFromCache,
  patchParticipation,
  refreshCampaignData,
  type ParticipationPatchBody,
} from './api'
import { canRemove } from './parts'

const LABEL = PARTICIPATION_STAGE_LABEL

export interface UpdateOptions {
  silentError?: boolean
  successMessage?: string
  /** 화면이 보고 있던 단계(p.stage)를 expected_stage 로 보냅니다 — 단계 이동에 씁니다. */
  expectStage?: boolean
}

export interface ParticipantActions {
  /** 단계 이동 (게시 확인이면 URL 모달을 엽니다). urlHint 는 모달에 미리 채울 주소 */
  move: (p: Participation, stage: ParticipationStage, urlHint?: string) => void
  /** 게시물 URL·메모 등 수정. 실패하면 예외를 다시 던져 호출한 쪽이 칸 옆에 사유를 보여 줄 수 있게 합니다. */
  update: (p: Participation, body: ParticipationPatchBody, opts?: UpdateOptions) => Promise<Participation>
  requestRemove: (p: Participation) => void
  /** 참여 목록에서 뺄 수 없으면 그 이유 (뺄 수 있으면 null) — 서버 규칙과 같습니다. */
  removeBlockedReason: (p: Participation) => string | null
  offer: (p: Participation) => void
  busyId: number | null
  offeringId: number | null
  /** 카드에 남겨 두는 마지막 실패 사유 */
  errors: Record<number, string>
  clearError: (id: number) => void
  /** 모달·확인창이 열려 있는지 (서랍이 Esc 로 같이 닫히지 않게) */
  dialogOpen: boolean
  dialogs: ReactNode
}

/** 서버 상태가 화면과 달라서 거절된 경우(다른 탭에서 먼저 바뀜·이미 빠짐) — 최신 상태를 다시 불러옵니다. */
function isStaleError(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 409 || err.status === 404)
}

/** 계약 이후 단계(계약·제품 발송·콘텐츠 검수·게시 확인·완료) */
function pastContract(stage: ParticipationStage): boolean {
  return stage !== 'dropped' && !canRemove(stage)
}

export function useParticipantActions(
  campaignId: number,
  opts: { onRemoved?: (p: Participation) => void; lockedIds?: ReadonlySet<number> } = {},
): ParticipantActions {
  const qc = useQueryClient()
  const lockedIds = opts.lockedIds
  const navigate = useNavigate()
  const [busyId, setBusyId] = useState<number | null>(null)
  const [offeringId, setOfferingId] = useState<number | null>(null)
  const [errors, setErrors] = useState<Record<number, string>>({})
  const [urlTarget, setUrlTarget] = useState<{ p: Participation; url: string } | null>(null)
  const [removeTarget, setRemoveTarget] = useState<Participation | null>(null)
  const [removeError, setRemoveError] = useState<unknown>(null)
  const [removing, setRemoving] = useState(false)
  const onRemovedRef = useRef(opts.onRemoved)
  onRemovedRef.current = opts.onRemoved

  const setError = useCallback((id: number, message: string | null) => {
    setErrors((prev) => {
      if (message === null) {
        if (!(id in prev)) return prev
        const next = { ...prev }
        delete next[id]
        return next
      }
      return { ...prev, [id]: message }
    })
  }, [])

  const update = useCallback<ParticipantActions['update']>(
    async (p, body, o = {}) => {
      setBusyId(p.id)
      setError(p.id, null)
      try {
        const updated = await patchParticipation(p.id, o.expectStage ? { ...body, expected_stage: p.stage } : body)
        applyParticipation(qc, campaignId, updated)
        refreshCampaignData(qc, { influencers: true, requests: true })
        const moved = updated.stage !== p.stage
        toast.success(
          o.successMessage ??
            (moved ? `${updated.influencer.handle}: ${LABEL[p.stage]} → ${LABEL[updated.stage]}` : `${updated.influencer.handle} 참여 정보를 저장했어요`),
        )
        return updated
      } catch (err) {
        // 다른 탭에서 먼저 바뀌었거나 이미 빠진 참여자면 최신 상태를 다시 불러옵니다(화면이 오래된 단계를 계속 보여 주지 않게).
        if (isStaleError(err)) refreshCampaignData(qc)
        if (!o.silentError) {
          const message = errorMessage(err)
          setError(p.id, message)
          toast.error(message)
        }
        throw err
      } finally {
        setBusyId(null)
      }
    },
    [qc, campaignId, setError],
  )

  const move = useCallback<ParticipantActions['move']>(
    (p, stage, urlHint) => {
      if (stage === p.stage) return
      if (stage === 'upload_confirmed') {
        setError(p.id, null)
        setUrlTarget({ p, url: urlHint ?? p.content_url ?? '' })
        return
      }
      void update(p, { stage }, { expectStage: true }).catch(() => undefined)
    },
    [update, setError],
  )

  const removeBlockedReason = useCallback<ParticipantActions['removeBlockedReason']>(
    (p) => {
      if (pastContract(p.stage)) return '계약 이후 단계는 뺄 수 없어요. ‘중단’으로 바꿔 기록을 남겨 주세요.'
      if (lockedIds?.has(p.id)) {
        return p.stage === 'dropped'
          ? '계약 단계까지 간 기록이 있어 뺄 수 없어요. ‘중단’으로 남겨 기록을 보관해요.'
          : '계약 단계까지 간 기록이 있어 뺄 수 없어요. ‘중단’으로 바꿔 주세요.'
      }
      return null
    },
    [lockedIds],
  )

  const offer = useCallback(
    async (p: Participation) => {
      setOfferingId(p.id)
      try {
        const draft = await createOfferDraft(campaignId, p.influencer.id)
        refreshCampaignData(qc, { emails: true })
        toast.success(`${p.influencer.handle} 제안 메일 초안을 만들었어요`, {
          description: '메일 화면에서 내용을 확인하고 보내기를 확정해야 보내져요.',
          action: { label: '초안 열기', onClick: () => navigate(`/admin/emails/${draft.id}`) },
        })
      } catch (err) {
        toast.error(errorMessage(err))
      } finally {
        setOfferingId(null)
      }
    },
    [qc, campaignId, navigate],
  )

  const requestRemove = useCallback((p: Participation) => {
    setRemoveError(null)
    setRemoveTarget(p)
  }, [])

  // 확인창에는 늘 같은 함수를 넘깁니다(열려 있는 동안 포커스가 튀지 않게).
  const removingRef = useRef(false)
  removingRef.current = removing
  const closeRemove = useCallback(() => {
    if (!removingRef.current) setRemoveTarget(null)
  }, [])

  async function confirmRemove() {
    const p = removeTarget
    if (!p) return
    setRemoving(true)
    setRemoveError(null)
    try {
      await deleteParticipation(p.id)
      dropParticipationFromCache(qc, campaignId, p.id)
      refreshCampaignData(qc, { influencers: true, requests: true })
      toast.success(`${josa(p.influencer.handle, '을/를')} 참여 목록에서 뺐어요`)
      setRemoveTarget(null)
      onRemovedRef.current?.(p)
    } catch (err) {
      // 다른 탭에서 단계가 바뀌었거나 이미 빠졌으면 최신 상태를 다시 불러옵니다.
      if (isStaleError(err)) refreshCampaignData(qc)
      setRemoveError(err)
    } finally {
      setRemoving(false)
    }
  }

  const closeUrl = useCallback(() => setUrlTarget(null), [])

  const dialogs = (
    <>
      <UploadUrlModal
        target={urlTarget}
        onClose={closeUrl}
        onSubmit={async (url) => {
          if (!urlTarget) return
          const target = urlTarget.p
          try {
            await update(target, { stage: 'upload_confirmed', content_url: url || null }, {
              silentError: true,
              expectStage: true,
              successMessage: `${target.influencer.handle}: ${josa(LABEL.upload_confirmed, '으로/로')} 바꿨어요`,
            })
          } catch (err) {
            // 다른 탭에서 단계가 먼저 바뀌었으면 모달을 닫고, 다시 불러온 카드 위에 사유를 남깁니다.
            if (err instanceof ApiError && err.code === 'STAGE_CHANGED') {
              setUrlTarget(null)
              setError(target.id, err.message)
              toast.error(err.message)
              return
            }
            throw err
          }
          setUrlTarget(null)
        }}
      />
      <ConfirmDialog
        open={removeTarget !== null}
        onClose={closeRemove}
        onConfirm={() => void confirmRemove()}
        loading={removing}
        variant="danger"
        confirmLabel="참여 목록에서 빼기"
        title="참여 목록에서 뺄까요?"
        description={
          removeTarget
            ? `${removeTarget.influencer.display_name}(${removeTarget.influencer.handle}) 님을 이 캠페인에서 빼요. 필요하면 다시 추가할 수 있어요.`
            : undefined
        }
      >
        {removeError ? <ErrorAlert error={removeError} title="빼지 못했어요" /> : null}
      </ConfirmDialog>
    </>
  )

  return {
    move,
    update,
    requestRemove,
    removeBlockedReason,
    offer: (p) => void offer(p),
    busyId,
    offeringId,
    errors,
    clearError: (id) => setError(id, null),
    dialogOpen: urlTarget !== null || removeTarget !== null,
    dialogs,
  }
}

/* ── 게시 확인: 게시물 URL 입력 모달 ───────────────────── */

function UploadUrlModal({
  target,
  onClose,
  onSubmit,
}: {
  target: { p: Participation; url: string } | null
  onClose: () => void
  onSubmit: (url: string) => Promise<void>
}) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState<unknown>(null)
  const [localError, setLocalError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  savingRef.current = saving
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  // Modal 에는 같은 함수를 넘겨 포커스가 튀지 않게 합니다.
  const close = useCallback(() => {
    if (!savingRef.current) onCloseRef.current()
  }, [])

  // 모달을 열 때마다(새 대상) 입력값을 채웁니다.
  useEffect(() => {
    if (target) {
      setUrl(target.url)
      setError(null)
      setLocalError(null)
    }
  }, [target])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (savingRef.current) return
    const next = url.trim()
    // 서버와 같은 규칙(비어 있지 않은 http·https 주소)으로 먼저 알려 줍니다.
    const problem = !next ? '게시물 주소를 입력해 주세요.' : isHttpUrl(next) ? null : `게시물 주소는 ${HTTP_URL_MESSAGE}`
    setLocalError(problem)
    if (problem) return
    setSaving(true)
    setError(null)
    try {
      await onSubmit(next)
    } catch (err) {
      setError(err)
    } finally {
      setSaving(false)
    }
  }

  const fe = fieldErrors(error)
  const urlError = localError ?? fe.content_url ?? (error instanceof ApiError && error.code === 'CONTENT_URL_REQUIRED' ? error.message : undefined)
  const p = target?.p

  return (
    <Modal
      open={target !== null}
      onClose={close}
      title={`${LABEL.upload_confirmed} — 게시물 주소`}
      description={p ? `${p.influencer.display_name}(${p.influencer.handle}) 님이 올린 게시물 주소를 확인하면 '${LABEL.upload_confirmed}' 단계로 바뀌어요.` : undefined}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={saving}>
            취소
          </Button>
          <Button type="submit" form="upload-url-form" loading={saving} icon={<CheckCircle2 className="size-4" />}>
            {josa(LABEL.upload_confirmed, '으로/로')} 바꾸기
          </Button>
        </>
      }
    >
      <form id="upload-url-form" onSubmit={(e) => void submit(e)} className="space-y-3" noValidate>
        {error && !urlError ? <ErrorAlert error={error} title="단계를 바꾸지 못했어요" /> : null}
        <Field
          label="게시물 주소"
          htmlFor="upload-url-input"
          required
          error={urlError}
          hint="인스타그램·유튜브·틱톡·블로그 게시물 주소를 붙여 넣어 주세요."
        >
          <div className="relative">
            <Link2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
            <Input
              id="upload-url-input"
              type="url"
              inputMode="url"
              autoComplete="off"
              placeholder="https://www.instagram.com/p/…"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value)
                setLocalError(null)
              }}
              invalid={!!urlError}
              className="pl-9"
              data-autofocus
            />
          </div>
        </Field>
        <Notice tone="info">{LABEL.upload_confirmed}된 참여자만 {josa(LABEL.settled, '으로/로')} 바꿀 수 있어요. 주소는 나중에 참여자 상세에서 고칠 수 있어요.</Notice>
      </form>
    </Modal>
  )
}
