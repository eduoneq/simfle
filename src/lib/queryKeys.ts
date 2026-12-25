/**
 * TanStack Query 키 규칙. 다른 화면에 영향을 주는 변경 뒤에는 해당 접두 키를 무효화하세요.
 * 예) 요청 승인 → requests, campaigns, jobs, emails, dashboard, navCounts
 */
export const qk = {
  navCounts: ['nav-counts'] as const,
  dashboard: ['dashboard'] as const,
  activity: ['activity'] as const,
  settings: ['settings'] as const,
  requests: ['requests'] as const,
  request: (id: number) => ['requests', 'detail', id] as const,
  campaigns: ['campaigns'] as const,
  campaign: (id: number) => ['campaigns', 'detail', id] as const,
  influencers: ['influencers'] as const,
  influencer: (id: number) => ['influencers', 'detail', id] as const,
  jobs: ['automation-jobs'] as const,
  job: (id: number) => ['automation-jobs', 'detail', id] as const,
  emails: ['emails'] as const,
  email: (id: number) => ['emails', 'detail', id] as const,
  performance: ['performance'] as const,
  upload: (id: number) => ['performance', 'detail', id] as const,
  backups: ['backups'] as const,
}
