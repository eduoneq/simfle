/**
 * 한국어 조사 선택 — 마지막 글자의 받침 여부로 을/를, 은/는, 이/가 등을 고릅니다.
 * 끝의 따옴표·괄호·공백은 보지 않고 그 앞 글자로 고릅니다. (예: "'완료'" → '완료' 기준, "인플루언서(#1, #2)" → '2' 기준)
 */

/** 조사를 고를 때 건너뛰는 끝 글자 — 공백·따옴표·닫는 괄호 */
const TRAILING_IGNORED = /[\s'"`‘’“”)\]}>»」』〉》）］｝〕】]+$/u

/** 조사를 고를 기준 글자 (끝의 따옴표·괄호·공백을 뺀 마지막 글자) */
function lastLetter(word: string): string {
  const trimmed = word.replace(TRAILING_IGNORED, '')
  const chars = [...trimmed]
  return chars[chars.length - 1] ?? ''
}

function isHangulSyllable(code: number): boolean {
  return code >= 0xac00 && code <= 0xd7a3
}

function batchimOf(ch: string): boolean {
  if (!ch) return false
  const code = ch.charCodeAt(0)
  if (isHangulSyllable(code)) return (code - 0xac00) % 28 !== 0
  // 숫자: 영(0)·일(1)·삼(3)·육(6)·칠(7)·팔(8)은 받침이 있습니다.
  if (/[0-9]/.test(ch)) return '013678'.includes(ch)
  // 영문: 엘(L)·엠(M)·엔(N)·알(R)은 받침이 있는 것으로 읽습니다.
  if (/[a-z]/i.test(ch)) return 'lmnr'.includes(ch.toLowerCase())
  return false
}

/** 받침이 ㄹ 인지 — '으로/로' 에서 ㄹ 받침은 '로' 를 씁니다(서울로, 7로, URL로). */
function rieulOf(ch: string): boolean {
  if (!ch) return false
  const code = ch.charCodeAt(0)
  if (isHangulSyllable(code)) return (code - 0xac00) % 28 === 8
  // 일(1)·칠(7)·팔(8), 엘(L)·알(R) 은 ㄹ 받침으로 읽습니다.
  return /[178lr]/i.test(ch)
}

export function hasBatchim(word: string): boolean {
  return batchimOf(lastLetter(word))
}

type JosaPair = '을/를' | '은/는' | '이/가' | '과/와' | '으로/로'

/** word + 알맞은 조사. 예: josa('제품명', '을/를') → '제품명을', josa("'완료'", '으로/로') → "'완료'로" */
export function josa(word: string, pair: JosaPair): string {
  const [withBatchim, without] = pair.split('/') as [string, string]
  const ch = lastLetter(word)
  if (pair === '으로/로') return word + (batchimOf(ch) && !rieulOf(ch) ? withBatchim : without)
  return word + (batchimOf(ch) ? withBatchim : without)
}
