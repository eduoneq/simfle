import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import './index.css'
import { ApiError } from '@/lib/api'
import { AppToaster } from '@/components/ui/toaster'
import { router } from './App'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      // 다른 창·탭에 다녀오면(10초 넘게 지난 데이터만) 새로 읽어, 다른 운영자·다른 탭에서 처리한 결과가 바로 보이게 합니다.
      refetchOnWindowFocus: true,
      // 4xx(검증·권한·없음)는 다시 시도해도 같으므로 재시도하지 않습니다.
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <AppToaster />
    </QueryClientProvider>
  </StrictMode>,
)
