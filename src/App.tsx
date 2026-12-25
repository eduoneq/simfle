/**
 * 화면 주소(라우트) — 데이터 라우터(createBrowserRouter)를 씁니다.
 * 데이터 라우터여야 useBlocker 로 '저장하지 않은 변경 사항' 확인을 브라우저 뒤로/앞으로 가기까지 걸 수 있습니다(메일 보내기 화면).
 * 화면 코드는 처음 열 때 나눠 받습니다(lazy + Suspense).
 */
import { lazy, Suspense, type ReactNode } from 'react'
import { createBrowserRouter, createRoutesFromElements, isRouteErrorResponse, Route, useRouteError } from 'react-router'
import { AdminLayout } from '@/components/layout/AdminLayout'
import { PublicLayout } from '@/components/layout/PublicLayout'
import { RequireAuth } from '@/components/layout/RequireAuth'
import { Button } from '@/components/ui/button'
import { EmptyState, LoadingBlock } from '@/components/ui/feedback'
import { errorMessage } from '@/lib/api'
import { usePageTitle } from '@/lib/usePageTitle'

const LandingPage = lazy(() => import('@/features/landing/LandingPage'))
const BlogListPage = lazy(() => import('@/features/landing/BlogPages').then((m) => ({ default: m.BlogListPage })))
const BlogPostPage = lazy(() => import('@/features/landing/BlogPages').then((m) => ({ default: m.BlogPostPage })))
const ImportPage = lazy(() => import('@/features/import/ImportPage'))
const ApplyPage = lazy(() => import('@/features/apply/ApplyPage'))
const TrackPage = lazy(() => import('@/features/track/TrackPage'))
const LoginPage = lazy(() => import('@/features/auth/LoginPage'))
const DashboardPage = lazy(() => import('@/features/dashboard/DashboardPage'))
const RequestQueuePage = lazy(() => import('@/features/requests/RequestQueuePage'))
const InfluencerSearchPage = lazy(() => import('@/features/influencers/InfluencerSearchPage'))
const CampaignListPage = lazy(() => import('@/features/campaigns/CampaignListPage'))
const CampaignDetailPage = lazy(() => import('@/features/campaigns/CampaignDetailPage'))
const AutomationPage = lazy(() => import('@/features/automation/AutomationPage'))
const EmailsPage = lazy(() => import('@/features/emails/EmailsPage'))
const PerformancePage = lazy(() => import('@/features/performance/PerformancePage'))
const BackupPage = lazy(() => import('@/features/backup/BackupPage'))
const SettingsPage = lazy(() => import('@/features/settings/SettingsPage'))
const PrivacySettingsPage = lazy(() => import('@/features/settings/PrivacySettingsPage'))
const NotFoundPage = lazy(() => import('@/features/misc/NotFoundPage'))
const ShipPortalPage = lazy(() => import('@/features/fulfillment/ShipPortalPage'))
const PrivacyPage = lazy(() => import('@/features/legal/PrivacyPage'))
const RoleLoginPage = lazy(() => import('@/features/auth/RoleLoginPage'))
const InfluencerLoginPage = lazy(() => import('@/features/influencer/InfluencerAuthPages').then((m) => ({ default: m.InfluencerLoginPage })))
const InfluencerRegisterPage = lazy(() => import('@/features/influencer/InfluencerAuthPages').then((m) => ({ default: m.InfluencerRegisterPage })))
const InfluencerResetPage = lazy(() => import('@/features/influencer/InfluencerAuthPages').then((m) => ({ default: m.InfluencerResetPage })))
const InfluencerForgotPage = lazy(() => import('@/features/influencer/InfluencerAuthPages').then((m) => ({ default: m.InfluencerForgotPage })))
const InfluencerMePage = lazy(() => import('@/features/influencer/InfluencerApp').then((m) => ({ default: m.InfluencerMePage })))
const InfluencerDashboardPage = lazy(() => import('@/features/influencer/InfluencerApp').then((m) => ({ default: m.InfluencerDashboardPage })))
const PublicCampaignListPage = lazy(() => import('@/features/influencer/InfluencerApp').then((m) => ({ default: m.PublicCampaignListPage })))
const PublicCampaignDetailPage = lazy(() => import('@/features/influencer/InfluencerApp').then((m) => ({ default: m.PublicCampaignDetailPage })))
const ClientLoginPage = lazy(() => import('@/features/client/ClientApp').then((m) => ({ default: m.ClientLoginPage })))
const ClientInvitePage = lazy(() => import('@/features/client/ClientApp').then((m) => ({ default: m.ClientInvitePage })))
const ClientDashboardPage = lazy(() => import('@/features/client/ClientApp').then((m) => ({ default: m.ClientDashboardPage })))
const ClientCampaignPage = lazy(() => import('@/features/client/ClientApp').then((m) => ({ default: m.ClientCampaignPage })))
const ClientMyPage = lazy(() => import('@/features/client/ClientApp').then((m) => ({ default: m.ClientMyPage })))
const AdvertisersAdminPage = lazy(() => import('@/features/admin/AdvertisersPage'))

function Page({ children }: { children: ReactNode }) {
  return <Suspense fallback={<LoadingBlock />}>{children}</Suspense>
}

/** 첫 페이지·블로그 — 화면 파일을 받는 동안 글자 없는 흰 바탕만(콘솔 글꼴 Spoqa 를 괜히 받지 않게) */
function SitePage({ children }: { children: ReactNode }) {
  return <Suspense fallback={<div className="min-h-dvh bg-white" aria-busy="true" />}>{children}</Suspense>
}

/** 화면 파일(나눠 받는 코드)을 받지 못한 오류 — 새 버전 배포 직후나 연결이 잠깐 끊겼을 때 */
const CHUNK_LOAD_ERROR = /dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError/i

/**
 * 화면을 그리다 오류가 나면(예: 새 버전 배포 뒤 예전 화면 파일을 못 받음) 라우터 기본 화면(영문 개발자 안내) 대신 보여 줍니다.
 * 무엇이 안 됐는지 한 줄 + 새로 고침·이전 화면. 운영자 화면 안에서 난 오류는 왼쪽 메뉴를 그대로 두고 본문 자리에만 보여 줍니다.
 * standalone: 레이아웃 밖(맨 바깥)에서 잡은 오류 — 본문(main)을 스스로 그립니다.
 */
function RouteError({ standalone = false }: { standalone?: boolean }) {
  const error = useRouteError()
  usePageTitle('화면 오류')
  const notFound = isRouteErrorResponse(error) && error.status === 404
  const description = notFound
    ? '주소가 바뀌었거나 없어진 화면이에요.'
    : error instanceof Error && CHUNK_LOAD_ERROR.test(error.message)
      ? '새 버전이 배포됐거나 연결이 잠시 끊겼을 수 있어요. 새로 고침해 주세요.'
      : isRouteErrorResponse(error)
        ? `서버가 ${error.status} 응답을 보냈어요. 잠시 뒤 다시 열어 주세요.`
        : errorMessage(error)
  const body = (
    <div className="grid min-h-[60vh] place-items-center px-4">
      <EmptyState
        illustration="paperStack"
        titleAs="h1"
        title={notFound ? '페이지를 찾을 수 없어요' : '화면을 열지 못했어요'}
        description={description}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="primary" onClick={() => window.location.reload()}>
              새로 고침
            </Button>
            <Button variant="outline" onClick={() => window.history.back()}>
              이전 화면
            </Button>
          </div>
        }
      />
    </div>
  )
  return standalone ? <main className="min-h-dvh bg-canvas">{body}</main> : body
}

export const router = createBrowserRouter(
  createRoutesFromElements(
    <Route errorElement={<RouteError standalone />}>
      <Route index element={<SitePage><LandingPage /></SitePage>} />
      <Route path="blog" element={<SitePage><BlogListPage /></SitePage>} />
      <Route path="blog/:slug" element={<SitePage><BlogPostPage /></SitePage>} />
      {/* 개인정보처리방침은 첫 페이지·블로그 바닥글과 상담 폼에서 들어오므로 같은 모양(머리글·바닥글·Plex 글꼴)으로 엽니다 */}
      <Route path="privacy" element={<SitePage><PrivacyPage site /></SitePage>} />
      <Route element={<PublicLayout />}>
        <Route path="apply" element={<Page><ApplyPage /></Page>} />
        <Route path="track/:token" element={<Page><TrackPage /></Page>} />
        <Route path="ship/:token" element={<Page><ShipPortalPage /></Page>} />
        <Route path="login" element={<Page><RoleLoginPage /></Page>} />
        <Route path="campaigns" element={<Page><PublicCampaignListPage /></Page>} />
        <Route path="campaigns/:id" element={<Page><PublicCampaignDetailPage /></Page>} />
        <Route path="influencer/login" element={<Page><InfluencerLoginPage /></Page>} />
        <Route path="influencer/register" element={<Page><InfluencerRegisterPage /></Page>} />
        <Route path="influencer/forgot" element={<Page><InfluencerForgotPage /></Page>} />
        <Route path="influencer/reset/:token" element={<Page><InfluencerResetPage /></Page>} />
        <Route path="influencer/me" element={<Page><InfluencerMePage /></Page>} />
        <Route path="influencer/dashboard" element={<Page><InfluencerDashboardPage /></Page>} />
        <Route path="client/login" element={<Page><ClientLoginPage /></Page>} />
        <Route path="client/invite/:token" element={<Page><ClientInvitePage /></Page>} />
        <Route path="client/dashboard" element={<Page><ClientDashboardPage /></Page>} />
        <Route path="client/campaigns/:id" element={<Page><ClientCampaignPage /></Page>} />
        <Route path="client/mypage" element={<Page><ClientMyPage /></Page>} />
      </Route>
      <Route path="admin/login" element={<Page><LoginPage /></Page>} />
      <Route
        path="admin"
        element={
          <RequireAuth>
            <AdminLayout />
          </RequireAuth>
        }
      >
        <Route errorElement={<RouteError />}>
          <Route index element={<Page><DashboardPage /></Page>} />
          <Route path="requests" element={<Page><RequestQueuePage /></Page>} />
          <Route path="requests/:id" element={<Page><RequestQueuePage /></Page>} />
          <Route path="influencers" element={<Page><InfluencerSearchPage /></Page>} />
          <Route path="import" element={<Page><ImportPage /></Page>} />
          <Route path="campaigns" element={<Page><CampaignListPage /></Page>} />
          <Route path="campaigns/:id" element={<Page><CampaignDetailPage /></Page>} />
          <Route path="automation" element={<Page><AutomationPage /></Page>} />
          <Route path="emails" element={<Page><EmailsPage /></Page>} />
          <Route path="emails/:id" element={<Page><EmailsPage /></Page>} />
          <Route path="performance" element={<Page><PerformancePage /></Page>} />
          <Route path="performance/:id" element={<Page><PerformancePage /></Page>} />
          <Route path="backup" element={<Page><BackupPage /></Page>} />
          <Route path="settings" element={<Page><SettingsPage /></Page>} />
          <Route path="privacy-policy" element={<Page><PrivacySettingsPage /></Page>} />
          <Route path="advertisers" element={<Page><AdvertisersAdminPage /></Page>} />
          <Route path="*" element={<Page><NotFoundPage /></Page>} />
        </Route>
      </Route>
      <Route path="*" element={<Page><NotFoundPage standalone /></Page>} />
    </Route>,
  ),
)
