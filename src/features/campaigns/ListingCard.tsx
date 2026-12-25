/**
 * 캠페인 정보 > 공개 모집. 인플루언서 모집 목록(/campaigns)에 이 캠페인을 내놓을지 켜고 끕니다(PATCH /api/admin/campaigns/:id/listing).
 * 켜져 있어도 목록에는 서버 조건(GET /api/public/campaigns)이 맞을 때만 보입니다:
 *  - 상태가 모집 중 또는 진행 중
 *  - 모집 마감일이 없거나 오늘 이후(오늘 포함)
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AlertTriangle, CheckCircle2, ExternalLink } from 'lucide-react'
import { CAMPAIGN_STATUS_LABEL } from '../../../shared/domain'
import type { CampaignDetail } from '../../../shared/campaigns'
import type { Campaign } from '../../../shared/types'
import { api, errorMessage } from '@/lib/api'
import { formatDate, todayISO } from '@/lib/format'
import { Card, CardBody, CardHeader } from '@/components/ui/surface'
import { Switch } from '@/features/automation/parts'
import { campaignKeys, refreshCampaignData } from './api'

const setListing = (id: number, isOpen: boolean) => api<{ ok: true }>(`/api/admin/campaigns/${id}/listing`, { method: 'PATCH', body: { is_open: isOpen } })

/** 모집 목록에 보이는 조건과 지금 값 */
export function listingChecks(c: Pick<Campaign, 'status' | 'recruit_deadline'>, today = todayISO()) {
  const statusOk = c.status === 'recruiting' || c.status === 'in_progress'
  const deadlineOk = !c.recruit_deadline || c.recruit_deadline >= today
  return [
    {
      ok: statusOk,
      text: `상태가 ${CAMPAIGN_STATUS_LABEL.recruiting} 또는 ${CAMPAIGN_STATUS_LABEL.in_progress}일 때`,
      now: statusOk ? null : `지금 상태: ${CAMPAIGN_STATUS_LABEL[c.status]}`,
    },
    {
      ok: deadlineOk,
      text: '모집 마감일이 지나기 전까지(마감일이 없으면 계속)',
      now: deadlineOk ? null : `모집 마감일(${formatDate(c.recruit_deadline)})이 지났어요.`,
    },
  ]
}

export function ListingCard({ campaign: c }: { campaign: Campaign }) {
  const qc = useQueryClient()
  const [pending, setPending] = useState(false)
  const checks = listingChecks(c)
  const visible = c.is_open && checks.every((k) => k.ok)

  async function toggle(next: boolean) {
    setPending(true)
    try {
      await setListing(c.id, next)
      qc.setQueryData<CampaignDetail>(campaignKeys.detail(c.id), (old) => (old ? { ...old, campaign: { ...old.campaign, is_open: next } } : old))
      refreshCampaignData(qc)
      if (next) {
        toast.success('공개 모집을 켰어요', {
          description: checks.every((k) => k.ok) ? '인플루언서 모집 목록에 이 캠페인이 보여요.' : '아래 조건이 맞으면 인플루언서 모집 목록에 보여요.',
        })
      } else {
        toast.success('공개 모집을 껐어요', { description: '모집 목록에서 내렸어요. 이미 받은 신청은 그대로 남아요.' })
      }
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setPending(false)
    }
  }

  return (
    <Card id="campaign-listing">
      <CardHeader title="공개 모집" description="켜면 인플루언서가 보는 모집 목록에 이 캠페인이 올라가고, 거기서 바로 신청할 수 있어요." />
      <CardBody className="space-y-4">
        <Switch
          checked={c.is_open}
          busy={pending}
          onChange={(next) => void toggle(next)}
          label="모집 목록에 공개"
          description={
            !c.is_open
              ? '꺼져 있어요. 모집 목록에 보이지 않아요.'
              : visible
                ? '켜져 있어요. 지금 모집 목록에 보여요.'
                : '켜져 있지만 아래 조건이 맞지 않아 지금은 모집 목록에 보이지 않아요.'
          }
        />
        <div>
          <p className="text-xs font-medium text-ink-2">목록에 보이는 조건</p>
          <ul className="mt-1.5 space-y-1.5">
            {checks.map((k) => (
              <li key={k.text} className="flex items-start gap-2 text-[12.5px] leading-relaxed text-ink-2">
                {k.ok ? (
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600" aria-label="맞음" />
                ) : (
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-500" aria-label="맞지 않음" />
                )}
                <span>
                  {k.text}
                  {k.now && <span className="block font-medium text-amber-700">{k.now}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <a href="/campaigns" target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-[13px] text-link hover:underline">
          모집 목록 새 창으로 열기
          <ExternalLink className="size-3.5" aria-hidden />
        </a>
      </CardBody>
    </Card>
  )
}
