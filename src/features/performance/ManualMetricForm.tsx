/**
 * 성과 직접 입력 — CSV 가 없을 때 하루치 숫자를 손으로 넣습니다(예전 시트 가져오기 화면의 '성과 수동 입력'을 성과 화면으로 옮김).
 * API 계약은 그대로: POST /api/admin/metrics { advertiser_id, campaign_ref, level, date, spend, roas?, cpc?, cost_per_result?, purchases? }
 * 캠페인을 고르면 광고주가 따라옵니다 — 보낼 때 그 캠페인의 광고주 번호(advertiser.id)를 넣습니다.
 * 보이는 입력은 5칸(캠페인·날짜·지출·ROAS·구매 수), 자주 안 쓰는 4칸은 접어 둡니다(보이는 입력 7칸 이하).
 */
import { useId, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { ErrorAlert } from '@/components/ui/feedback'
import { Field, Input, Select } from '@/components/ui/form'
import { useFlash } from '@/components/ui/motion'
import { Card } from '@/components/ui/surface'
import { useCampaignOptions } from './api'

export function ManualMetricForm({ initialCampaignId }: { initialCampaignId?: number }) {
  const formId = useId()
  const campaigns = useCampaignOptions()
  const [campaignId, setCampaignId] = useState(initialCampaignId ? String(initialCampaignId) : '')
  const [note, setNote] = useState('')
  const [saved, flashSaved] = useFlash()
  const campaign = campaigns.data?.find((c) => String(c.id) === campaignId) ?? null

  const metric = useMutation({
    mutationFn: (body: Record<string, unknown>) => api('/api/admin/metrics', { method: 'POST', body }),
    onMutate: () => setNote(''),
    onSuccess: () => {
      flashSaved()
      setNote("저장했어요. 이 숫자의 출처는 '직접 입력'으로 남아요.")
    },
  })

  return (
    <Card className="overflow-hidden">
      <form
        className="space-y-5 p-5 sm:p-6"
        aria-label="성과 직접 입력"
        onSubmit={(e) => {
          e.preventDefault()
          if (!campaign) return
          const data = new FormData(e.currentTarget)
          const ref = String(data.get('campaign_ref') || '').trim()
          metric.mutate({
            advertiser_id: campaign.advertiser.id,
            campaign_ref: ref || campaign.name,
            level: String(data.get('level') || 'campaign'),
            date: String(data.get('date') || ''),
            spend: Number(data.get('spend')),
            roas: data.get('roas') ? Number(data.get('roas')) : null,
            cpc: data.get('cpc') ? Number(data.get('cpc')) : null,
            cost_per_result: data.get('cpr') ? Number(data.get('cpr')) : null,
            purchases: data.get('purchases') ? Number(data.get('purchases')) : null,
          })
        }}
      >
        <p className="text-[13px] leading-relaxed text-ink-2">
          하루치 숫자를 넣어요. 저장한 숫자의 출처는 ‘직접 입력’으로 남고, 비운 칸은 숫자로 만들지 않아요.
        </p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <Field
            label="캠페인"
            htmlFor={`${formId}-campaign`}
            required
            className="sm:col-span-2 lg:col-span-1"
            error={campaigns.isError ? '캠페인 목록을 불러오지 못했어요. 새로 고친 뒤 다시 시도해 주세요.' : undefined}
            hint={campaign ? `광고주 ${campaign.advertiser.company_name} 앞으로 저장돼요` : '고른 캠페인의 광고주 앞으로 저장돼요'}
          >
            <Select id={`${formId}-campaign`} required value={campaignId} disabled={campaigns.isLoading} onChange={(e) => setCampaignId(e.target.value)}>
              <option value="">{campaigns.isLoading ? '캠페인 목록을 불러오는 중…' : '캠페인을 골라 주세요'}</option>
              {campaigns.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.advertiser.company_name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="날짜" htmlFor={`${formId}-date`} required>
            <Input id={`${formId}-date`} name="date" type="date" required />
          </Field>
          <Field label="지출(원)" htmlFor={`${formId}-spend`} required>
            <Input id={`${formId}-spend`} name="spend" type="number" min="0" step="0.01" required className="tabular" />
          </Field>
          {/* 서버는 ROAS 를 배수 그대로 저장합니다(metric_snapshots.roas, 2.35 = 235%) — 성과 표의 % 값은 100으로 나눠 넣습니다 */}
          <Field label="ROAS(배)" htmlFor={`${formId}-roas`} hint="배수(예: 2.35)로 넣어요. 없으면 비워 두세요">
            <Input id={`${formId}-roas`} name="roas" type="number" step="0.01" className="tabular" />
          </Field>
          <Field label="구매 수" htmlFor={`${formId}-purchases`} hint="없으면 비워 두세요">
            <Input id={`${formId}-purchases`} name="purchases" type="number" step="1" className="tabular" />
          </Field>
        </div>

        {/* 자주 안 쓰는 칸은 접어 둡니다(보이는 입력 7칸 이하) */}
        <details className="group rounded-xl border border-line [&>summary::-webkit-details-marker]:hidden">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 text-[13px] font-medium text-ink transition-colors hover:bg-slate-50 pointer-coarse:min-h-10">
            세부 항목 더 넣기
            <span className="flex items-center gap-2 font-normal text-ink-3">
              <span className="hidden sm:inline">단위 · 광고 관리자 이름 · 클릭당 비용 · 결과당 비용</span>
              <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
            </span>
          </summary>
          <div className="grid gap-4 border-t border-line p-4 sm:grid-cols-2">
            <Field label="단위" htmlFor={`${formId}-level`}>
              <Select id={`${formId}-level`} name="level" defaultValue="campaign">
                <option value="campaign">캠페인</option>
                <option value="adset">광고 세트</option>
                <option value="ad">광고</option>
              </Select>
            </Field>
            <Field label="광고 관리자 이름" htmlFor={`${formId}-ref`} hint="비우면 고른 캠페인 이름으로 저장돼요">
              <Input id={`${formId}-ref`} name="campaign_ref" maxLength={200} placeholder={campaign?.name ?? ''} />
            </Field>
            <Field label="클릭당 비용(원)" htmlFor={`${formId}-cpc`}>
              <Input id={`${formId}-cpc`} name="cpc" type="number" step="0.01" className="tabular" />
            </Field>
            <Field label="결과당 비용(원)" htmlFor={`${formId}-cpr`}>
              <Input id={`${formId}-cpr`} name="cpr" type="number" step="0.01" className="tabular" />
            </Field>
          </div>
        </details>

        <div className="flex flex-wrap items-center gap-3">
          {/* 직접 입력을 고른 동안에는 CSV 올리기 버튼이 보이지 않으므로 이 버튼이 화면의 주 버튼입니다. */}
          <Button type="submit" loading={metric.isPending} success={saved} disabled={!campaign}>
            성과 저장하기
          </Button>
          {note && (
            <p role="status" className="text-[13px] text-ink-2">
              {note}
            </p>
          )}
        </div>
        {metric.isError && <ErrorAlert error={metric.error} title="성과를 저장하지 못했어요" />}
      </form>
    </Card>
  )
}
