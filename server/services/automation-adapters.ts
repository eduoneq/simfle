/**
 * 053-F04 캠페인 자동화 어댑터 (데모).
 * 기존 053ad.kr 의 자동화(폴더·신청서·가이드·시트 생성)는 소스·권한을 확인하기 전이라 실제 연동하지 않습니다.
 * 데모 어댑터는 실제 서비스처럼 입력값을 검사해 성공/실패를 판정하고, 결과물 주소는 demo:// 로 표시합니다.
 * 실패 추적·재실행 기록 자체는 실제로 저장·동작합니다.
 */
import type { JobType } from '../../shared/domain.js'
import type { AutomationAdapter, AutomationInput, AutomationOutcome } from '../context.js'

const FORBIDDEN_FOLDER_CHARS = /[\\/:*?"<>|]/

/** 가이드 본문 최소 글자 수 */
export const GUIDE_MIN_LENGTH = 20

/** 작업 실행에 필요한 정보 — 실패하면 운영자가 어디를 고쳐야 하는지 알려 줍니다. */
export type RequirementField = 'name' | 'recruit_deadline' | 'guide_content' | 'folder'

export type RequirementCheck = { ok: true } | { ok: false; field: RequirementField; error: string }

/**
 * 작업 종류별 입력 조건. 데모 어댑터의 성공/실패 판정과 목록의 "지금 다시 실행하면?" 점검이 같은 규칙을 씁니다.
 * (실제 연동으로 바꿔도 이 조건은 그대로 필요합니다 — 마감일 없는 신청서·빈 가이드는 만들 수 없음)
 */
export function checkRequirements(input: Pick<AutomationInput, 'type' | 'today' | 'campaign' | 'outputs'>): RequirementCheck {
  const c = input.campaign
  switch (input.type) {
    case 'folder': {
      if (!c.name.trim()) return { ok: false, field: 'name', error: '캠페인 이름이 비어 있어 폴더를 만들 수 없어요.' }
      if (FORBIDDEN_FOLDER_CHARS.test(c.name)) {
        return {
          ok: false,
          field: 'name',
          error: '캠페인 이름에 폴더 이름으로 쓸 수 없는 문자(\\ / : * ? " < > |)가 있어요. 이름을 고친 뒤 재실행해 주세요.',
        }
      }
      return { ok: true }
    }
    case 'form': {
      if (!c.recruit_deadline) {
        return {
          ok: false,
          field: 'recruit_deadline',
          error: '모집 마감일이 없어 신청서를 만들 수 없어요. 캠페인 정보에서 모집 마감일을 입력한 뒤 재실행해 주세요.',
        }
      }
      if (c.recruit_deadline < input.today) {
        return { ok: false, field: 'recruit_deadline', error: `모집 마감일(${c.recruit_deadline})이 이미 지났어요. 마감일을 고친 뒤 재실행해 주세요.` }
      }
      return { ok: true }
    }
    case 'guide': {
      const guide = (c.guide_content ?? '').trim()
      if (guide.length < GUIDE_MIN_LENGTH) {
        return {
          ok: false,
          field: 'guide_content',
          error:
            guide.length === 0
              ? '가이드 본문이 비어 있어 가이드 문서를 만들 수 없어요. 캠페인 정보에서 가이드를 작성한 뒤 재실행해 주세요.'
              : `가이드 본문이 너무 짧아요(현재 ${guide.length}자, ${GUIDE_MIN_LENGTH}자 이상 필요). 내용을 보완한 뒤 재실행해 주세요.`,
        }
      }
      return { ok: true }
    }
    case 'sheet': {
      if (!input.outputs.folder) {
        return { ok: false, field: 'folder', error: '캠페인 폴더가 아직 없어요. "캠페인 폴더" 작업을 먼저 성공시킨 뒤 재실행해 주세요.' }
      }
      return { ok: true }
    }
  }
}

/** 데모 결과물 주소 — 실제 파일이 아니라는 뜻으로 demo:// 를 씁니다. */
export function demoOutputUrl(type: JobType, campaignId: number): string {
  switch (type) {
    case 'folder':
      return `demo://drive/folders/campaign-${campaignId}`
    case 'form':
      return `demo://forms/campaign-${campaignId}/apply`
    case 'guide':
      return `demo://docs/campaign-${campaignId}/guide`
    case 'sheet':
      return `demo://sheets/campaign-${campaignId}/participants`
  }
}

export const SIMULATED_FAILURE_ERROR = '외부 서비스가 응답하지 않아요(시간 초과). 잠시 후 재실행해 주세요. (실패 연습)'

export function createDemoAutomation(): AutomationAdapter {
  return {
    mode: 'demo',
    async run(input: AutomationInput): Promise<AutomationOutcome> {
      if (input.simulateFailure) return { ok: false, error: SIMULATED_FAILURE_ERROR }
      const check = checkRequirements(input)
      if (!check.ok) return { ok: false, error: check.error }
      return { ok: true, outputUrl: demoOutputUrl(input.type, input.campaign.id) }
    },
  }
}
