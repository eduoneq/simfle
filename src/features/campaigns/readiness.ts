/**
 * 자동화 준비 상태 — 지금 캠페인 값으로 4개 작업(폴더·신청서·가이드·시트)이 성공할 조건을 갖췄는지 미리 보여 줍니다.
 * 데모 어댑터(server/services/automation-adapters.ts)의 검사 규칙과 같습니다. 최종 판단은 재실행했을 때 서버가 합니다.
 */
import type { JobType } from '../../../shared/domain'
import type { AutomationJob } from '../../../shared/types'
import { formatDate, formatNumber, todayISO } from '@/lib/format'

export const GUIDE_MIN = 20
const FORBIDDEN_FOLDER_CHARS = /[\\/:*?"<>|]/

export interface ReadinessInput {
  name: string
  recruit_deadline: string | null
  guide_content: string | null
}

export type Readiness = Record<JobType, { ok: boolean; text: string }>

export function jobReadiness(v: ReadinessInput, jobs: AutomationJob[], today = todayISO()): Readiness {
  const name = v.name.trim()
  const guideLen = (v.guide_content ?? '').trim().length
  const folderOk = jobs.find((j) => j.type === 'folder')?.status === 'succeeded'
  return {
    folder: FORBIDDEN_FOLDER_CHARS.test(v.name)
      ? { ok: false, text: '이름에 폴더 이름으로 쓸 수 없는 문자(\\ / : * ? " < > |)가 있어요.' }
      : name
        ? { ok: true, text: '캠페인 이름으로 폴더를 만들어요.' }
        : { ok: false, text: '캠페인 이름이 필요해요.' },
    form: !v.recruit_deadline
      ? { ok: false, text: '모집 마감일이 필요해요.' }
      : v.recruit_deadline < today
        ? { ok: false, text: `모집 마감일(${formatDate(v.recruit_deadline)})이 이미 지났어요.` }
        : { ok: true, text: `모집 마감 ${formatDate(v.recruit_deadline)}로 신청서를 만들어요.` },
    guide:
      guideLen >= GUIDE_MIN
        ? { ok: true, text: `가이드 본문 ${formatNumber(guideLen)}자로 문서를 만들어요.` }
        : { ok: false, text: guideLen ? `가이드 본문이 ${guideLen}자예요. ${GUIDE_MIN}자 이상 필요해요.` : `가이드 본문이 필요해요. (${GUIDE_MIN}자 이상)` },
    sheet: folderOk ? { ok: true, text: '캠페인 폴더 안에 관리 시트를 만들어요.' } : { ok: false, text: '캠페인 폴더 작업이 먼저 성공해야 해요.' },
  }
}
