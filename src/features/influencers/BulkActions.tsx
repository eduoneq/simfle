/**
 * 선택한 인플루언서 일괄 작업 — 채널 분류 변경, 캠페인에 추가, 선택 해제.
 * 일괄 작업이 끝나면 선택을 비웁니다(목록에서 사라진 사람이 다음 작업에 섞이지 않게).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Megaphone, Tags, X } from 'lucide-react'
import { CHANNEL_TYPES, CHANNEL_TYPE_LABEL, type ChannelType } from '../../../shared/domain'
import { josa } from '../../../shared/text'
import type { Influencer } from '../../../shared/types'
import { ApiError, errorMessage } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/overlay'
import { ErrorAlert } from '@/components/ui/feedback'
import { CampaignPicker } from '@/features/campaigns/CampaignPicker'
import { ChannelTypeChoice } from './ChannelTypeChoice'
import { addParticipantsToCampaign, applyInfluencerUpdate, bulkSetChannelType, invalidateAfterInfluencerChange } from './data'

export function BulkActionBar({
  selected,
  hiddenCount,
  onClear,
  onDeselect,
}: {
  /** 선택한 사람 (선택할 때의 정보) */
  selected: Influencer[]
  /** 지금 화면 목록에 없는 선택 인원 (다른 페이지·필터에서 고른 사람) */
  hiddenCount: number
  onClear: () => void
  onDeselect: (ids: number[]) => void
}) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [classifyOpen, setClassifyOpen] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const n = selected.length
  const ids = selected.map((s) => s.id)
  // Modal 은 onClose 가 바뀌면 포커스를 다시 잡으므로 같은 함수를 넘깁니다.
  const closeClassify = useCallback(() => setClassifyOpen(false), [])
  const closePicker = useCallback(() => setPickerOpen(false), [])
  const onClearRef = useRef(onClear)
  onClearRef.current = onClear
  const classifyDone = useCallback(() => {
    setClassifyOpen(false)
    onClearRef.current()
  }, [])

  /** 확인 버튼을 빠르게 두 번 눌러도 요청은 한 번만 보냅니다(isPending 은 다음 렌더에야 바뀌므로 바로 잠급니다). */
  const adding = useRef(false)
  const add = useMutation({
    mutationFn: (campaignId: number) => addParticipantsToCampaign(campaignId, ids),
    onSuccess: (res, campaignId) => {
      invalidateAfterInfluencerChange(qc)
      const open = { label: '캠페인 열기', onClick: () => navigate(`/admin/campaigns/${campaignId}`) }
      if (res.added > 0) {
        toast.success(`캠페인에 ${res.added}명을 추가했어요 (신청 단계)`, {
          description: res.skipped ? `이미 참여 중인 ${res.skipped}명은 건너뛰었어요.` : undefined,
          action: open,
        })
      } else {
        toast.info(`추가된 사람이 없어요. 고른 ${res.skipped}명 모두 이미 참여 중이에요.`, { action: open })
      }
      onClear()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  if (n === 0) return null

  return (
    <>
      {/* 고정 막대는 단색 흰 바탕 + 선 + 떠 있는 그림자(shadow-pop). 반투명·흐림은 쓰지 않습니다. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-3 z-30 flex justify-center px-3 sm:bottom-5 lg:pl-64">
        <div
          role="region"
          aria-label="선택한 인플루언서 일괄 작업"
          className="sf-pop pointer-events-auto flex w-full max-w-2xl flex-wrap items-center gap-2 rounded-2xl border border-line bg-white p-2 pl-3 shadow-pop sm:w-auto sm:flex-nowrap"
        >
          <p className="flex min-w-0 flex-1 items-center gap-1.5 text-sm sm:mr-1 sm:flex-none" aria-live="polite">
            <span className="tabular rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700">{n}</span>
            <span className="shrink-0 font-medium text-ink">명 선택</span>
            {hiddenCount > 0 && <span className="truncate text-xs text-ink-3">(지금 목록 밖 {hiddenCount}명 포함)</span>}
          </p>
          <Button size="sm" variant="ghost" icon={<X className="size-4" />} onClick={onClear} className="sm:order-last">
            선택 해제
          </Button>
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
            <Button size="sm" variant="outline" icon={<Tags className="size-4" />} onClick={() => setClassifyOpen(true)}>
              채널 분류 변경
            </Button>
            <Button size="sm" variant="primary" icon={<Megaphone className="size-4" />} onClick={() => setPickerOpen(true)}>
              캠페인에 추가
            </Button>
          </div>
        </div>
      </div>

      <BulkChannelModal
        open={classifyOpen}
        selected={selected}
        onClose={closeClassify}
        onDone={classifyDone}
        onMissing={onDeselect}
      />

      {/* 열 때마다 새로 그립니다(지난 검색어·선택이 남지 않게) */}
      {pickerOpen && (
        <CampaignPicker
          open
          onClose={closePicker}
          onConfirm={async (campaignId) => {
            if (adding.current) return
            adding.current = true
            try {
              await add.mutateAsync(campaignId)
            } finally {
              adding.current = false
              setPickerOpen(false)
            }
          }}
          activeOnly
          loading={add.isPending}
          title="캠페인에 추가"
          description={`고른 ${n}명을 캠페인 참여자로 추가해요. 신청 단계부터 시작하고, 이미 참여 중인 사람은 건너뛰어요.`}
          confirmLabel={`${n}명 추가하기`}
        />
      )}
    </>
  )
}

function BulkChannelModal({
  open,
  selected,
  onClose,
  onDone,
  onMissing,
}: {
  open: boolean
  selected: Influencer[]
  onClose: () => void
  onDone: () => void
  onMissing: (ids: number[]) => void
}) {
  const qc = useQueryClient()
  const [choice, setChoice] = useState<ChannelType | null>(null)
  const n = selected.length

  /** 같은 순간의 두 번 클릭에도 요청은 한 번만 — 두 번째 응답의 "모두 이미 같은 분류" 알림이 첫 결과와 엇갈리지 않게 */
  const sending = useRef(false)
  const m = useMutation({
    mutationFn: (type: ChannelType) => bulkSetChannelType(selected.map((s) => s.id), type),
    onSettled: () => {
      sending.current = false
    },
    onSuccess: (res, type) => {
      applyInfluencerUpdate(qc, res.items)
      invalidateAfterInfluencerChange(qc)
      const quoted = `'${CHANNEL_TYPE_LABEL[type]}'`
      toast.success(res.updated > 0 ? `${res.updated}명의 채널 분류를 ${josa(quoted, '으로/로')} 바꿨어요` : `고른 ${n}명 모두 이미 ${quoted} 분류예요`, {
        description: res.updated > 0 ? (res.unchanged ? `이미 같은 분류였던 ${res.unchanged}명은 그대로 두었어요.` : '목록·검색·필터에 바로 반영돼요.') : undefined,
      })
      onDone()
    },
    onError: (err) => {
      // 그새 지워진 사람이 섞여 있으면 선택에서 빼고 이유를 보여 줍니다.
      const missing = err instanceof ApiError ? (err.details as { missing_ids?: number[] } | undefined)?.missing_ids : undefined
      if (missing?.length) onMissing(missing)
    },
  })

  const pendingRef = useRef(m.isPending)
  pendingRef.current = m.isPending
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const close = useCallback(() => {
    if (!pendingRef.current) onCloseRef.current()
  }, [])

  const reset = m.reset
  useEffect(() => {
    if (open) {
      setChoice(null)
      reset()
    }
  }, [open, reset])

  const counts = Object.fromEntries(CHANNEL_TYPES.map((t) => [t, selected.filter((s) => s.channel_type === t).length]))
  const hints = Object.fromEntries(CHANNEL_TYPES.map((t) => [t, counts[t] ? `고른 사람 중 ${counts[t]}명이 지금 이 분류` : '']))

  return (
    <Modal
      open={open}
      onClose={close}
      title="채널 분류 일괄 변경"
      description={`고른 ${n}명의 채널 분류를 한 번에 바꿔요. 바꾼 값은 검색·필터에 바로 반영돼요.`}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={m.isPending}>
            취소
          </Button>
          <Button
            onClick={() => {
              if (!choice || sending.current) return
              sending.current = true
              m.mutate(choice)
            }}
            disabled={!choice}
            loading={m.isPending}
            data-autofocus
          >
            {choice ? `${n}명을 ${josa(`'${CHANNEL_TYPE_LABEL[choice]}'`, '으로/로')} 바꾸기` : '분류를 골라 주세요'}
          </Button>
        </>
      }
    >
      <ChannelTypeChoice value={choice} onChange={setChoice} layout="stack" counts={hints} label="바꿀 채널 분류" disabled={m.isPending} />
      <ErrorAlert error={m.error} title="채널 분류를 바꾸지 못했어요" className="mt-3" />
      <p className="mt-3 text-xs leading-relaxed text-ink-3">분류한 시각과 사람이 각자의 활동 기록에 남아요.</p>
    </Modal>
  )
}
