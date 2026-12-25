# Vercel 배포 — simfle

이 문서는 simfle(저장소 이름 053-meta)를 **Vercel 프로젝트 하나**로 올려, 광고주 요청부터 운영자 백업까지 실제로 동작하게 만드는 절차입니다. 운영의 기본 경로입니다.
운영 구조 한눈에 보기·인계 체크리스트는 [HANDOVER.md](./HANDOVER.md), 소유자 계정에 새로 배포하고 샘플 없이 실사용을 시작하는 절차는 [TRANSFER.md](./TRANSFER.md), 로컬·Docker(SQLite 파일)로 돌리는 방법도 같은 문서 2장, 백업 파일 형식은 [BACKUP_RESTORE.md](./BACKUP_RESTORE.md)를 봅니다.

화면은 Vite 정적 빌드(`dist/`)이고, `/api/*`는 Vercel Node.js 함수(`api/[...path].ts` → Hono)입니다.
Vercel 디스크는 요청이 끝나면 사라지므로 **업무 데이터·백업·데모 발송 원문은 Postgres**에 둡니다. `DATABASE_URL`이 없으면 모든 API가 `503`과 **설정 필요** 문장(빠진 변수 이름 포함, 자세한 원인은 Vercel 함수 로그)을 돌려줍니다. 광고주·인플루언서가 여는 공개 화면 상단에는 변수 이름 없이 짧은 안내만 나오고, 변수 이름이 든 상세 문장은 운영자 콘솔(상단 띠·`/admin/settings`)에서만 봅니다.

## 1. Vercel 프로젝트 설정

| 항목 | 값 |
| --- | --- |
| Framework Preset | **Vite** |
| Root Directory | `.` (저장소 루트. `src/` 나 `server/`를 루트로 지정하지 않습니다) |
| Install Command | `npm ci` |
| Build Command | `npm run build` |
| Output Directory | `dist` |
| Node.js Version | **22.x** (로컬 개발은 22.13 이상. `package.json`의 `engines`) |

`vercel.json`이 위 빌드 값, SPA 재작성(`/api/*` 밖의 모든 경로 → `index.html`), 정적 파일 보안 머리글, API 함수(`maxDuration` 300초, `includeFiles: server/**`), 크론(`/api/cron/fulfillment`, 매일 03:00 UTC)을 이미 담고 있습니다. 대시보드에서 명령을 덮어쓰지 않아도 됩니다.

API 함수는 `api/endpoint.ts`가 `api/[...path].ts`를 다시 내보내고, 그 파일이 `server/boot.js` · `server/app.js`를 **정적 import** 합니다. Vite 프리셋은 함수를 한 경로 구간만 연결하므로, `vercel.json`이 `/api/*`를 `/api/endpoint`로 다시 씁니다. 확장자 없는 동적 import는 트레이서가 `server/`를 함수에 넣지 않아, `DATABASE_URL`이 있을 때 `Cannot find module '/var/task/server/boot'`가 납니다. `server/**`는 워커 스레드가 파일 경로로 여는 `server/pg-worker.mjs`와 나머지 서버 파일을 함수에 포함합니다. `postgres` 패키지는 `server/pg-db.ts`의 import로 따라갑니다.

함수 런타임은 **Node.js**입니다. Edge로 바꾸면 DB 워커가 동작하지 않습니다.

## 2. 환경 변수

Vercel → Project → Settings → Environment Variables.
Production과 Preview에 같은 키를 넣되, Preview는 별도 DB(또는 같은 Neon의 다른 database·branch)를 씁니다. Preview가 Production과 같은 `DATABASE_URL`을 쓰면 미리보기 배포에서 한 시험·쓰기가 모두 운영 DB에 남습니다. `PUBLIC_BASE_URL`·`DEMO_LOGIN_HINT`·`SEED_SAMPLE_DATA`는 환경마다 값이 다를 수 있으니 Production 값을 따로 확인합니다.

비밀번호·접속 문자열은 git, 이슈, 채팅에 올리지 않습니다. 화면과 API는 값 대신 "설정됨 / 설정 필요"만 보여 줍니다.

### 필수 (Vercel Production)

| 변수 | 목적 | 어디서 | 비고 |
| --- | --- | --- | --- |
| `DATABASE_URL` | 업무 데이터·백업 JSON·데모 발송 원문 | [Neon](https://neon.tech) Connect, 또는 Supabase Project Settings → Database → Connection string, 또는 Vercel Storage의 Postgres | `postgresql://USER:PASSWORD@HOST/DB?sslmode=require` 형태. direct 연결과 풀러(`-pooler`, PgBouncer 트랜잭션 모드) 연결 모두 됩니다. 이 앱은 준비 문장(prepare)과 세션 잠금을 쓰지 않습니다([TRANSFER.md 5장](./TRANSFER.md#5-db-연결--풀러-주소)). Vercel Marketplace의 Neon은 이 값에 풀러 주소를 자동으로 넣습니다. 비밀번호가 들어 있습니다. |
| `ADMIN_PASSWORD` | 운영자 콘솔(`/admin`) 비밀번호 | 직접 정함 | `NODE_ENV=production`(Vercel 기본)에서 비우면 서버가 시작하지 않습니다. 바꾸면 기존 로그인 세션이 모두 무효가 됩니다. |
| `SESSION_SECRET` | 세션 쿠키 서명, 연결한 채널 토큰 암호화 | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` | 비우면 인스턴스마다 로그인이 풀립니다. Vercel에서는 필수입니다. 바꾸면 모든 로그인이 풀리고, 저장된 채널 토큰(Instagram·Threads)을 풀 수 없어 다시 연결해야 합니다. |
| `PUBLIC_BASE_URL` | 메일 속 링크(배송지 입력 링크, 배송 완료 알림, 광고주 초대 링크, 요청 결과의 진행 현황 링크), 같은 출처 판정 | 붙인 실도메인. 예: `https://console.example.com` (끝에 `/` 없음) | 비우면 그 배포의 `https://$VERCEL_URL`(배포마다 붙는 `*.vercel.app` 주소)을 씁니다. Vercel 배포 보호(Deployment Protection)가 켜져 있으면 이 주소는 Vercel 로그인 화면으로 넘어가(302) 메일 받은 사람이 링크를 열 수 없습니다. 운영에서는 반드시 실도메인으로 넣습니다. |

### 선택

| 변수 | 기본 | 목적 | 어디서 |
| --- | --- | --- | --- |
| `TRUST_PROXY` | Vercel에서는 `true` | 요청 제한에 `X-Forwarded-For` 맨 끝 값을 씀 | 끄려면 `false`. 로컬 직접 실행의 기본은 `false`. |
| `SEED_SAMPLE_DATA` | 로컬 개발 `true`, Vercel·`NODE_ENV=production` `false` | **빈 DB를 처음 만들 때만** 가상 데이터(데모 계정 포함) 투입 | 운영은 **첫 배포 전에** `false`로 명시합니다(비워 두어도 Vercel에서는 넣지 않음). 한 번 기록되면(`seed_state`) 재배포해도 다시 넣지 않습니다. 화면에는 **샘플**로 표시됩니다. |
| `DEMO_LOGIN_HINT` | Vercel·`NODE_ENV=production`에서는 꺼짐(로컬 개발만 켜짐) | 광고주·인플루언서 로그인 화면에 데모 계정과 비밀번호, "데모 계정 입력" 버튼을 보여 줌(`GET /api/meta`의 `demo_logins`) | 공개 시연 배포에서만 `true`. 운영 Production에는 넣지 않거나 `false`. 켜져 있으면 누구나 데모 계정으로 로그인해 그 DB의 샘플 데이터를 바꿀 수 있습니다. |
| `ANALYZE_IP_SALT` | 없음 | 첫 페이지 무료 분석(`POST /api/analyze`)이 요청 IP를 해시할 때 쓰는 소금 | 긴 임의 문자열. 없으면 분석 API가 `503`으로 답하고 첫 페이지에 연동 필요가 남습니다. 값은 문서에 적지 않습니다. |
| `MAIL_MODE` | `demo` | `demo`: 실제 발송 없이 기록. `smtp`: 운영자가 보내기 확정한 메일을 1건씩 발송 | 키가 빠지면 데모로 남고 운영자 콘솔에 **설정 필요**가 나옵니다. |
| `MAIL_FROM` | `no-reply@example.com` | 발신 주소 | 실제로 메일을 받는 주소로 정합니다(메일 본문이 "이 메일에 회신해 주세요"라고 안내함). SMTP가 그 도메인을 허용해야 합니다. |
| `MAIL_FROM_NAME` | `simfle` | 발신 이름 | |
| `SMTP_HOST` | 없음 | SMTP 서버 | 예: `smtp.gmail.com`, 회사 메일, [Resend SMTP](https://resend.com), Amazon SES. |
| `SMTP_PORT` | `587` | SMTP 포트 | 465를 쓰면 `SMTP_SECURE=true`. |
| `SMTP_SECURE` | `false` | TLS를 처음부터 쓸지 | `true` / `false`. |
| `SMTP_USER` | 없음 | SMTP 계정 | 값은 화면에 안 나옵니다. |
| `SMTP_PASS` | 없음 | SMTP 비밀번호 또는 앱 비밀번호 | 값은 화면에 안 나옵니다. |
| `BACKUP_KEEP` | `30` | Postgres `backup_objects`에 남길 백업 개수 | 1 이상. |
| `ALLOW_DEMO_AUTH` | `false` | `true` 면 운영에서도 비밀번호 없이 염 | 권장하지 않음. 누구든 콘솔·백업·메일을 열 수 있습니다. |
| `FRAME_ANCESTORS` | iframe 금지 | API 응답의 CSP. 정적 화면의 CSP는 `vercel.json`에 고정(`frame-ancestors 'none'`) | 사내 포털 iframe이 필요하면 `vercel.json` 머리글도 같이 바꿔야 합니다. |
| `SWEETTRACKER_API_KEY` | 없음 | 스윗트래커 배송 자동조회 | 없으면 광고주가 상태를 직접 바꾸고 화면에 자동조회 연동 필요 |
| `CRON_SECRET` | 없음 | `/api/cron/fulfillment` Bearer | 없으면 크론은 503. Vercel Cron이 이 값을 Authorization으로 보냅니다. |
| `INSTAGRAM_APP_ID` `INSTAGRAM_APP_SECRET` `INSTAGRAM_REDIRECT_URI` | 없음 | Instagram Login. 스코프 `instagram_business_basic` | 하나라도 없으면 연동 필요. 리다이렉트는 `/api/public/oauth/instagram/callback` |
| `THREADS_APP_ID` `THREADS_APP_SECRET` `THREADS_REDIRECT_URI` | 없음 | Threads `threads_basic` | 없으면 연동 필요 |
| `YOUTUBE_API_KEY` | 없음 | videos.list | 없으면 연동 필요 |
| `NAVER_CLIENT_ID` `NAVER_CLIENT_SECRET` | 없음 | 네이버 검색 API(선택) | 블로그 본문은 URL을 직접 읽고, 실패하면 수동 확인 |

### 로컬·Docker 전용 (Vercel에서는 무시하거나 임시 디스크)

| 변수 | 기본 | 목적 |
| --- | --- | --- |
| `PORT` | `8787` | `npm start` 포트. Vercel이 지정합니다. |
| `HOST` | 비밀번호가 있으면 `0.0.0.0`, 없으면 `127.0.0.1` | 바인드 주소. Vercel 함수에는 쓰이지 않습니다. |
| `DATABASE_PATH` | `data/053meta.db` | SQLite 파일. `DATABASE_URL`이 있으면 사용하지 않습니다. |
| `DATA_DIR` | `data` (Vercel 파일 폴백은 `/tmp/053meta`) | 로컬 백업·발송함의 기준 폴더. |
| `BACKUP_DIR` | `<DATA_DIR>/backups` | 로컬 백업 폴더. Postgres 모드의 백업은 `backup_objects` 테이블입니다. |
| `NODE_ENV` | Vercel이 `production` | 로컬에서 `production`이면 `ADMIN_PASSWORD`가 없으면 시작하지 않습니다. |

`MAIL_MODE=smtp`는 **`SMTP_HOST`와 `ADMIN_PASSWORD`가 둘 다 있을 때만** 실제 발송입니다. 하나라도 없으면 데모 발송으로 남고, 운영자 콘솔의 상단 띠와 연동 상태(`/admin/settings`)에 이유(변수 이름 포함)가 나옵니다. 광고주·인플루언서 화면에는 변수 이름 없이 짧은 안내만 나옵니다.

메일 설정은 운영자 화면(설정 › 연동 상태 › 메일 발송 › **메일 설정 바꾸기**)에서도 넣을 수 있습니다. 화면에서 저장한 값이 있으면 위 환경 변수보다 먼저 쓰이고, 다시 배포하지 않아도 바로 적용됩니다. 이때도 실제 발송은 `ADMIN_PASSWORD`가 있을 때만입니다.

## 3. 외부 서비스와 비용 (대략)

가격은 2026년 기준 공개 요금의 자릿수입니다. 약정·리전·초과 사용에 따라 달라집니다.

| 서비스 | 역할 | 대략적인 비용 | 없으면 |
| --- | --- | --- | --- |
| **Vercel** | 화면 호스팅 + API 함수 | Hobby는 개인·비상업 용도. 고객 납품·업무 도구는 **Pro**(좌석당 월 약 $20)가 맞습니다. 함수 호출·대역은 이 규모에서 Pro 포함량 안쪽인 경우가 많습니다. | 배포 자체가 안 됩니다. |
| **Neon** 또는 **Supabase** 또는 **Vercel Postgres** | 데이터·백업·데모 발송 원문 | 무료 구간(Neon Free, Supabase Free)으로 시작 가능. 저장 수백 MB·연결 소수면 월 $0. 상시 운영·백업 보존이 필요하면 Neon Launch(사용량 과금: 컴퓨트 CU-시간·저장 GB-월 단가, 2026-12 기준 월 최소금 없음) 또는 Supabase Pro. 단가는 각 가격 페이지에서 확인합니다. | `DATABASE_URL` 없음 → API **설정 필요**. |
| **SMTP** | 보내기 확정한 메일 1건씩 발송 | 이미 쓰는 회사 메일(Google Workspace, 네이버 웍스 등)의 SMTP라면 추가 비용 없음. Resend·SES는 월 수천 통까지 무료 또는 월 몇 달러. | 메일은 **데모** (기록만, 실제 수신 없음). |
| **도메인** | `PUBLIC_BASE_URL` | 이미 있으면 $0. 새로 사면 연 1~2만 원대. | 화면은 `*.vercel.app` 주소로 열리지만, 메일 링크가 배포마다 붙는 주소가 되어 배포 보호가 켜져 있으면 받는 사람이 열 수 없습니다. 운영에는 실도메인이 필요합니다. |

자동화(폴더·신청서·가이드·시트)는 **데모 어댑터**입니다. Google Drive·Forms·Docs·Sheets 계정이 없어도 실패 추적과 재실행 기록은 저장됩니다. 결과물 주소는 `demo://` 이며 실제 파일은 만들어지지 않습니다. 이 버전에 넣을 API 키는 없습니다.

Meta Marketing API, 결제(PG), 커머스 매출 동기화, 크롤링, 인스타그램 DM은 범위 밖이라 계정·키가 없어도 됩니다. 성과는 CSV 올리기와 직접 입력만 합니다(`.env.example`의 `META_*`·`CAFE24_*` 이름은 화면 안내용이며 코드가 읽지 않습니다).

## 4. DB 마이그레이션과 시드

함수가 처음 켜질 때 알아서 합니다. 별도의 `prisma migrate` 명령은 없습니다.

1. `schema_migrations`와 업무 테이블을 만들고, 빠져 있는 마이그레이션만 적용합니다. 앱을 다시 배포해도 이미 적용된 항목은 다시 실행하지 않습니다.
2. SQLite 방언(`json_extract`, `json_each`, `GLOB`, `date()`, `TOTAL`)을 위한 호환 함수를 만듭니다. 업무 백업에는 넣지 않습니다.
3. 백업 보관 테이블 `backup_objects`, 데모 발송 원문 테이블 `outbox_messages`를 만듭니다. 복원해도 이 두 테이블은 비우지 않습니다.
4. `SEED_SAMPLE_DATA`가 켜져 있고(비우면 로컬 개발만 켜짐, Vercel·production은 꺼짐) `seed_state` 기록이 없는 빈 DB이면 가상 데이터를 넣습니다. 화면 배지는 **샘플**입니다.

운영을 빈 DB로 시작하려면 첫 배포 전에 `SEED_SAMPLE_DATA=false`를 넣습니다. 이것이 가장 확실한 방법입니다.

실제 데이터는 살리고 샘플·데모 계정만 걷어 새 DB로 옮기려면, 옛 사이트 백업을 `npm run handover:strip`으로 거른 뒤 새 사이트에서 복원합니다([TRANSFER.md 6장](./TRANSFER.md#6-자료-이관이번-전환에서는-하지-않음)).

`npm run db:reset`은 SQLite 파일을 지우고 새로 만드는 명령입니다. `DATABASE_URL`이 있으면 아무것도 바꾸지 않고 오류로 멈춥니다(Postgres는 이 명령으로 비우지 않습니다).

이미 샘플이 들어간 Postgres를 비우려면 복원 기능을 씁니다. 복원은 업무 테이블 24개를 모두 비우고 백업의 행으로 채우므로, 빈 DB에서 만든 백업으로 복원하면 업무 데이터가 모두 비워집니다.

1. 운영자 콘솔 `/admin/backup`에서 **지금 백업** → 내려받아 저장소 밖에 보관합니다.
2. 로컬에서 `DATABASE_URL` 없이(SQLite) 같은 버전 코드로 `npm run db:reset -- --yes --no-seed` → `npm run backup -- --note "빈 DB"`를 실행합니다(`data/backups/`에 빈 백업이 생김).
3. 운영 `/admin/backup`의 **파일 올리기**로 그 빈 백업을 올리고, 미리 보기에서 행 수가 0으로 바뀌는지 확인한 뒤 `복원`을 입력합니다. 복원 전 자동 백업이 남습니다.

복원은 `seed_state`를 바꾸지 않습니다. 이미 `seeded`로 기록된 DB는 다시 샘플을 넣지 않습니다. 이메일 운영자 계정·광고주 계정·인플루언서 계정도 업무 테이블이라 함께 비워집니다(`ADMIN_PASSWORD` 로그인은 그대로).

## 5. 배포 순서

1. Neon(또는 Supabase)에서 데이터베이스를 만들고 **direct** 접속 문자열을 복사합니다. Neon 리전은 만든 뒤 바꿀 수 없고 아시아는 싱가포르·시드니뿐입니다. Vercel 함수 리전(Settings › Functions)을 DB와 같은 곳(싱가포르면 `sin1`)으로 맞춥니다.
2. Vercel에서 이 저장소를 Import 합니다. 위 1절의 설정인지 확인합니다.
3. 필수 환경 변수 3개(`DATABASE_URL`, `ADMIN_PASSWORD`, `SESSION_SECRET`)를 Production에 넣고 Deploy 합니다.
4. 배포 URL의 `/apply`에서 요청 한 건을 넣고, `/admin`에서 비밀번호로 로그인해 수락·반려가 되는지 봅니다.
5. 실도메인을 붙이고 `PUBLIC_BASE_URL`을 그 주소로 넣은 뒤 다시 배포합니다. 메일 속 링크가 Vercel 로그인 화면이 아니라 simfle 화면으로 열리는지 테스트 주소로 확인합니다.
6. `GET <도메인>/api/meta`로 `setup_needed`가 비어 있는지, `demo_logins`가 의도와 같은지(운영은 빈 배열) 확인합니다.
7. 메일을 실제로 보낼 거면 `/admin/settings` › 메일 발송 › **메일 설정 바꾸기**에서 발신 주소·SMTP 서버·계정을 넣고 저장한 뒤 **테스트 메일**로 1통을 받아 봅니다. 받았으면 발송 방식을 **SMTP 실제 발송**으로 바꿔 저장하고, **설정 필요**가 없고 **SMTP 발송**으로 나오는지 확인합니다(환경 변수 `MAIL_MODE=smtp`·`SMTP_*`·`MAIL_FROM`을 넣고 다시 배포해도 됩니다). 그 다음 테스트 주소로 초안 1건을 보내기 확정하고 보냅니다.
8. `/admin/backup`에서 백업을 만들고, **복원 리허설**(샘플 데이터, 운영 DB는 그대로)이 성공하는지 확인합니다.
9. 크론을 쓰면 `CRON_SECRET`을 넣습니다. `vercel.json`의 크론이 매일 03:00 UTC(서울 12:00)에 `/api/cron/fulfillment`(배송 자동 조회·게시물 지표 갱신)를 부릅니다.

되돌리기: Vercel → Deployments에서 직전 정상 배포를 골라 Production으로 다시 올립니다(Promote·Instant Rollback). DB 구조 변경은 되돌려지지 않으므로, 배포 전 백업을 남겨 둡니다.

## 6. 백업·복원

운영 중 백업은 `/admin/backup`에서 만듭니다. 파일은 Postgres `backup_objects`에 있고, 화면에서 JSON으로 내려받을 수 있습니다. 보관 개수는 `BACKUP_KEEP`(기본 30)입니다.

복원은 미리 보기 → `복원` 입력입니다. 복원 직전에 자동 백업을 남기고, 체크섬이 다르면 전부 되돌립니다. 발송 중이거나 자동화 실행 중인 작업이 있으면 거부합니다.

로컬 셸에서 같은 DB를 다루려면 그 머신의 환경 변수에 **같은 `DATABASE_URL`을** 넣고:

```bash
npm run backup -- --note "배포 전"
npm run restore -- <백업이름.json> --yes
npx tsx scripts/backup.ts drill
```

복원 리허설은 메모리 SQLite에 데모 데이터를 넣고 비교만 합니다. 운영 Postgres 행은 바꾸지 않고, 결과만 `last-drill.json`으로 `backup_objects`에 남깁니다.

디스크가 죽어도 DB 제공자(Neon 등)의 자체 백업(PITR)이 1차 안전망입니다. 앱 백업 JSON은 그 위에 업무 단위로 남기는 사본입니다. 중요한 백업은 화면에서 내려받아 저장소 밖(드라이브 등)에 한 부 더 둡니다.

## 7. 데모와 설정 필요

| 상태 | 화면 |
| --- | --- |
| 가상으로 넣은 광고주·인플루언서·샘플 CSV | 배지 **샘플** |
| 자동화 결과물 `demo://` | **데모 어댑터**. 실패 사유·재실행 기록은 실제 저장 |
| `MAIL_MODE`가 demo 이거나 SMTP 키가 없음 | **데모 발송**. 실제 메일은 나가지 않음 |
| `MAIL_MODE=smtp` 인데 `SMTP_HOST` 또는 `ADMIN_PASSWORD`가 없음 | **설정 필요** (운영자 콘솔 상단 띠 + 연동 상태. 공개 화면에는 변수 이름 없이 짧은 안내만) |
| `DATABASE_URL` / `ADMIN_PASSWORD` / `SESSION_SECRET`이 Vercel에 없음 | API `503`, 문장에 **설정 필요**(변수 이름 포함). 공개 화면에는 짧은 안내만 |
| `ANALYZE_IP_SALT` 없음 | 첫 페이지 무료 분석 **연동 필요** |
| `SWEETTRACKER_API_KEY`·`INSTAGRAM_*`·`THREADS_*`·`YOUTUBE_API_KEY` 없음 | 배송 조회·게시물 자동 확인 **연동 필요**(광고주·운영자가 직접 바꾸고 확인) |

대량 메일, 인스타그램 DM, Meta API 호출, 결제, 크롤링은 만들지 않습니다. 버튼을 눌러도 그 동작은 일어나지 않습니다.

## 8. 알려진 한계

- 요청 제한(공개 폼 10분 20건, 같은 주소의 로그인 1분 10번, 운영자 로그인 전체 실패 한도)과 요청 폼의 중복 제출 방지는 **함수 인스턴스 메모리**입니다. 인스턴스가 여럿이거나 새로 뜨면 횟수가 초기화됩니다. 광고주·인플루언서 로그인의 계정 단위 실패 한도는 DB 기록으로 세므로 인스턴스와 관계없이 유지됩니다. 콘솔 비밀번호와 세션 서명은 DB·환경 변수라 이 한계와 무관하게 유지됩니다.
- Postgres 연결은 함수 인스턴스마다 1개입니다. 동시 사용자가 많아지면 Neon의 연결 한도에 걸릴 수 있습니다. 그때는 연결 한도를 올리거나 `DATABASE_URL`을 풀러 주소로 둡니다(풀러 주소로 동작하는 것은 시험으로 확인했습니다).
- 정적 파일 CSP는 `vercel.json` 고정값입니다. `FRAME_ANCESTORS` 환경 변수만으로는 화면 iframe 허용이 바뀌지 않습니다.
- 자동화 외부 결과물(Google)과 Meta 광고 API는 연결되어 있지 않습니다.
- 첫 요청(콜드 스타트)은 DB 연결과 마이그레이션 때문에 수 초 걸릴 수 있습니다.

## 9. 로컬에서 Postgres 모드 확인

```bash
export DATABASE_URL='postgresql://USER:PASSWORD@HOST/DB?sslmode=require'
export ADMIN_PASSWORD='운영자비밀번호'
export SESSION_SECRET='긴임의문자열'
export SEED_SAMPLE_DATA=false
npm run dev
```

`DATABASE_URL`을 비우면 SQLite 파일 `data/053meta.db`(기존 설치와 호환되는 기본 파일 이름)를 씁니다. 테스트(`npm test`)는 메모리 SQLite만 사용합니다.
