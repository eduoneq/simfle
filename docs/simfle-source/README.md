# simfle 랜딩 페이지 — 원본 코드

라이브 주소: https://seeding-platform.vercel.app/simfle
원본 저장소: github.com/hagojob101-home/seeding-platform (main 브랜치에서 simfle 관련 파일만 추림)

## 기술 스택
Next.js 14 (pages router) + React 18 + Tailwind CSS 3 + Supabase. Vercel 배포.

## 파일 안내
| 파일 | 역할 |
|---|---|
| `pages/simfle/index.js` | 첫 페이지 전체 (히어로·무료 분석·결과·진행 방식·요금·FAQ·상담 폼) |
| `components/SfLayout.js` | 공통 머리글·바닥글, 사이트 주소(`SITE_URL`) |
| `pages/simfle/blog/*`, `lib/posts.js`, `lib/md.js`, `content/blog/*.md` | 블로그 |
| `pages/api/analyze.js` | "무료 분석" 서버 (제품 URL 읽기 → DB에서 광고 인플루언서 조회) |
| `pages/api/consultation.js` | 상담 신청 저장 (Supabase `consultations` 테이블) |
| `supabase/migrations/20261006000001_analyze_requests.sql` | 분석 요청 기록 테이블 |
| `styles/globals.css`, `tailwind.config.js`, `pages/_app.js`, `pages/_document.js` | 색·글꼴·전역 설정 |

## 실행에 필요한 환경변수 (값은 들어 있지 않음)
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (분석 API, 서버 전용 — 외부 공개 금지)
- `ANALYZE_IP_SALT` (분석 API 요청 제한용)

## 참고
- `_app.js`, `_document.js`, `package.json` 등은 원래 053 시딩 플랫폼과 같이 쓰는 파일이라 simfle과 무관한 내용이 조금 섞여 있음.
- 로그인(`/login`)·개인정보처리방침(`/privacy`) 링크는 053 시딩 플랫폼 화면으로 연결됨 (이 묶음에는 미포함).
