/** 서울 기준 날짜 헬퍼 (서버 저장은 UTC ISO, 날짜 비교는 Asia/Seoul) */
const seoulDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' })

/** Date → 'YYYY-MM-DD' (Asia/Seoul) */
export function seoulDateString(d: Date): string {
  return seoulDate.format(d)
}

/** 'YYYY-MM-DD' 에 days 를 더합니다. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
