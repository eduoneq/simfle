# 인계 최소안 — simfle 인플루언서 시딩 플랫폼 (MVP+)

> 과업·기능명세 053-F07 "백업·복원 절차와 인계 최소안"의 인계 문서입니다. 백업·복원 세부 절차는 [BACKUP_RESTORE.md](./BACKUP_RESTORE.md), Vercel 배포 절차는 [DEPLOY.md](./DEPLOY.md).
> 화면에서 요약을 보려면 운영자 콘솔 `/admin/backup` → **인계 요약** (확인할 수 있는 항목은 지금 상태로 표시됩니다).

simfle(저장소 이름 053-meta)는 기존 플랫폼(053ad.kr)을 **재개발하지 않고** 핵심 흐름을 보완한 별도 웹 서비스입니다. 053ad.kr과 데이터를 주고받지 않습니다.
운영 기본은 **Vercel 프로젝트 하나(화면 + API 함수) + Postgres**입니다. 같은 코드를 단독 서버(Node.js 프로세스 1개 + SQLite 파일)로도 실행할 수 있고, 로컬 개발·시연·테스트가 이 방식입니다.
화면에서 **데모**·**연동 필요**로 표시된 기능은 외부 연동 없이 동작하거나 키가 없어 꺼져 있는 것입니다. 실제 연동은 [6장](#6-데모로-표시된-기능과-실제-연동-전환-조건)의 조건을 갖춘 뒤에 켭니다(소스·권한 점검 전에는 실현을 보장하지 않습니다).

내부 식별자 `053meta`(SQLite 기본 파일 `data/053meta.db`, systemd·Docker 서비스 이름, 백업 형식 이름 `053meta-backup`, 쿠키 `meta053_*`, 서버 로그 머리말 `[053meta]`, `/api/meta`의 `app` 값)는 기존 설치·백업과의 호환을 위해 그대로 둡니다. 화면과 메일의 제품 이름은 simfle입니다.

---

## 1. 시스템 개요

```text
 방문자      ── /  첫 페이지(무료 분석 대화) · /blog · /privacy 개인정보처리방침
 광고주      ── /apply 캠페인 요청 · /track/:token 진행 현황 링크(로그인 없음, 보기 전용)
               /client/login · /client/dashboard 광고주 홈 · /client/campaigns/:id · /client/mypage
 인플루언서  ── /campaigns 모집 캠페인 · /influencer/login·register · /influencer/dashboard 내 캠페인
               /influencer/me 마이페이지 · /ship/:token 배송지 입력 링크(선정 안내 메일로 받음)
 운영자      ── /admin/* (ADMIN_PASSWORD 또는 이메일 운영자 계정으로 로그인)
                          │  화면과 API는 같은 출처(같은 도메인)
                          ▼
 ┌── 기본 운영: Vercel 프로젝트 ───────────────────────────────────────────────────┐
 │  정적 화면   dist/ (Vite 빌드, React 19)                                          │
 │  API 함수    /api/* → api/endpoint.ts → api/[...path].ts → Hono (Node.js 22)       │
 │  크론        /api/cron/fulfillment 매일 03:00 UTC — 배송 자동 조회·게시물 지표 갱신 │
 └──────┬──────────────────────────────────────────────────────────┬────────────────┘
        │ DATABASE_URL (direct 연결, 워커 스레드)                  │ 외부(키를 넣었을 때만)
        ▼                                                          ▼
   Postgres: 업무 테이블 24개 + app_meta·revoked_sessions       SMTP(MAIL_MODE=smtp) · 스윗트래커
             backup_objects(백업 JSON·리허설 결과)               Instagram·Threads·YouTube·네이버
             outbox_messages(데모 발송 원문)                     053ad.kr 자동화 — 미연동(데모 어댑터)

 대안: 단독 서버 ── Node.js 22.13+ 프로세스 1개 (npm start, 기본 :8787, 화면 + API)
   data/053meta.db (SQLite·WAL) · data/backups/*.json · data/backups/last-drill.json · data/outbox/*.eml
```

| 폴더 | 내용 |
| --- | --- |
| `api/` | Vercel 함수 입구(`endpoint.ts` → `[...path].ts`). 서버 설정이 빠지면 `503` 설정 필요 응답 |
| `server/` | API (Hono) · DB 접근(`db.ts` SQLite, `pg-db.ts`·`pg-worker.mjs` Postgres) · 스키마(`migrations.ts`) · 서비스(`services/`) · 라우트(`routes/`) · 샘플(`seed.ts`) |
| `shared/` | 서버·화면 공용 상수(상태·라벨 — 용어 사전의 원본), 입력 검증(zod), 응답 타입 |
| `src/` | 화면 (React 19 · React Router 7 · TanStack Query 5 · Tailwind CSS v4) — `features/<기능>/` |
| `public/` | 글꼴(`fonts/`, 라이선스 사본 포함) · 아이콘 · 일러스트(`assets/illustrations/`) · 공유 미리보기 이미지(`og/`) · 안내 영상 |
| `scripts/` | `backup.ts`(백업 CLI) · `db.ts`(샘플·초기화 CLI, SQLite 전용) · `fonts/`(브랜드 줄 글꼴) · `higgsfield/`(일러스트) · `tutorial/`(안내 영상 녹화) · `guide/`(사용설명서 그림 촬영·PDF) · `og/`(공유 미리보기 원본) |
| `tests/` | `api/`(Vitest, 메모리 DB) · `e2e/`(Playwright) |
| `docs/` | 이 문서, 배포, 백업·복원, 과업 대응표, 화면 가이드·용어 사전, 디자인 레퍼런스, 브랜드 묶음, Higgsfield 자산, 사용설명서 원고(`guide/`) |

기능 대응:
- 첫 페이지 `/`(무료 분석·상담 신청) · 블로그 `/blog` · 개인정보처리방침 `/privacy`
- 운영자 홈 `/admin`(오늘 할 일)
- 053-F01 요청·검토(수락·반려)·진행 현황 링크: `/admin/requests`, `/apply`, `/track/:token`
- 캠페인 운영(참여 단계·배송·게시물): `/admin/campaigns`, `/admin/campaigns/:id`
- F02/F03 인플루언서 검색·채널 분류: `/admin/influencers` · 시트 가져오기 `/admin/import`
- F04 자동화 실패 추적·재실행: `/admin/automation`
- F05 메일 초안 검토 → 보내기 확정 → 발송: `/admin/emails`
- F06 성과(CSV 올리기·직접 입력): `/admin/performance`
- F07 백업·복원: `/admin/backup` · 연동 상태 `/admin/settings` · 광고주·운영자 계정 `/admin/advertisers`
- 광고주 콘솔 `/client/*` · 인플루언서 콘솔 `/influencer/*`·`/campaigns` · 배송지 입력 링크 `/ship/:token`

---

## 2. 실행·배포

### Vercel (기본 운영)

절차 전체는 [DEPLOY.md](./DEPLOY.md)에 있습니다. 운영에서 꼭 지킬 것만 모읍니다.

- 저장소 → Vercel 프로젝트(Framework Vite, Node.js 22.x). 빌드·재작성·보안 머리글·크론은 `vercel.json`이 담고 있습니다.
- Production 필수 환경 변수: `DATABASE_URL`(Postgres direct 연결), `ADMIN_PASSWORD`, `SESSION_SECRET`, `PUBLIC_BASE_URL`(실도메인). `PUBLIC_BASE_URL`이 없으면 메일 속 링크가 배포마다 붙는 `*.vercel.app` 주소가 되고, Vercel 배포 보호가 켜져 있으면 받는 사람이 Vercel 로그인 화면(302)으로 넘어가 링크를 열 수 없습니다.
- 운영 Production에는 `SEED_SAMPLE_DATA=false`(첫 배포 전), `DEMO_LOGIN_HINT`는 넣지 않거나 `false`로 둡니다([5장](#5-계정과-로그인)).
- Preview는 Production과 다른 `DATABASE_URL`을 씁니다. 같은 값을 쓰면 미리보기 배포에서 한 시험이 운영 DB에 남습니다.
- 크론: `CRON_SECRET`을 넣으면 Vercel Cron이 매일 03:00 UTC(서울 12:00)에 `/api/cron/fulfillment`를 부릅니다. 없으면 크론 경로는 `503`이고 배송·게시물 상태는 광고주·운영자가 직접 바꿉니다.
- 백업은 `/admin/backup`에서 만들고 Postgres `backup_objects`에 쌓입니다(최근 `BACKUP_KEEP`개). 서버 밖 사본은 화면에서 내려받아 둡니다. DB 제공자(Neon 등)의 자체 백업(PITR)이 1차 안전망입니다.
- 되돌리기: Vercel → Deployments에서 직전 정상 배포를 Production으로 다시 올립니다(Promote·Instant Rollback). DB 구조 변경은 되돌려지지 않으니 배포 전에 백업합니다.
- 업데이트: 배포 전 `/admin/backup`에서 **지금 백업**(메모 "배포 전") → 배포(DB 구조 변경은 함수가 처음 켜질 때 자동 적용) → **복원 리허설** 성공과 주요 화면 확인.
- 로그: Vercel 프로젝트의 Logs(함수 로그). 서버 로그 머리말은 `[053meta]`입니다.

### 단독 서버 (대안 — 로컬·사내 서버·Docker)

**필요한 것**: Node.js **22.13 이상**(내장 `node:sqlite` 사용 — 별도 DB 서버·네이티브 모듈 없음), 디스크 수백 MB. 확인: `node -v`

```bash
npm ci
```

```bash
npm run build
```

```bash
npm start
```

- `npm start` = `tsx server/index.ts` — API와 `dist/` 화면을 함께 제공합니다. 상태 확인: `curl -s http://127.0.0.1:8787/api/meta` (포트는 `PORT`)
- `DATABASE_URL`을 주면 단독 서버도 SQLite 대신 Postgres를 씁니다.
- 시작 로그 첫 줄에 접속 주소와 **바인드 주소**가 나옵니다. 예: `[053meta] http://127.0.0.1:8787  ·  바인드 0.0.0.0:8787 (모든 네트워크 주소에서 접속 가능)  ·  DB …  ·  메일 demo  ·  콘솔 비밀번호 로그인`
  - `HOST`를 주지 않으면 **`ADMIN_PASSWORD`가 있을 때만 `0.0.0.0`(모든 주소)**, 없으면(데모 모드 — 인증 없음) **`127.0.0.1`(이 컴퓨터에서만)에서** 받습니다. 인증 없는 콘솔이 같은 네트워크에 열리지 않게 하기 위해서입니다.
  - **`NODE_ENV=production`인데 `ADMIN_PASSWORD`가 없으면 서버가 시작하지 않습니다**(종료 코드 1, `운영 모드에서는 ADMIN_PASSWORD가 필요합니다 …`). 시연용으로 일부러 인증 없이 열 때만 `ALLOW_DEMO_AUTH=true`를 함께 줍니다(권장하지 않음).
- 샘플 데이터는 **새 DB를 처음 만들 때만**(정확히는 `seed_state` 기록이 없는 빈 DB일 때만) 넣습니다(`SEED_SAMPLE_DATA`가 켜져 있을 때. 비우면 로컬 개발만 켜지고 Vercel·`NODE_ENV=production`은 꺼짐). 넣었는지·넣지 않기로 했는지는 DB 안 `app_meta`의 `seed_state`(`seeded`·`disabled`)로 남고, 기록이 있으면 서버를 다시 시작해도(빈 DB라도) 다시 넣지 않습니다 → [4장](#4-데이터-위치). 실제 운영은 `SEED_SAMPLE_DATA=false`로 시작하거나, SQLite라면 `npm run db:reset -- --yes --no-seed`로 비웁니다(Postgres는 [4장](#4-데이터-위치)).
- 서버(`npm start`·`npm run dev`)와 CLI(`npm run backup` 등)는 모두 **현재 폴더(프로젝트 폴더)의 `.env`를 읽습니다**(`server/index.ts`가 시작할 때 읽음). 이미 설정된 환경 변수가 `.env`보다 우선합니다. 그래서 프로젝트 폴더에서 실행해야 하고, systemd·pm2·Docker처럼 환경 변수를 따로 넘겨도 됩니다(같은 값이면 결과가 같음). 개발 서버(Vite)도 `.env`의 `PORT`(또는 `API_PORT`)를 `/api` 프록시 대상으로 씁니다.
- 화면과 API는 **같은 출처(같은 도메인·포트)에서** 열어야 합니다. 운영은 `npm start` 하나가 둘 다 제공하고, 개발은 Vite(5173)가 `/api`를 API 서버로 넘깁니다. 다른 사이트(출처)에서 보낸 POST·PATCH·DELETE는 `403 CROSS_SITE_BLOCKED`로 막고(브라우저가 붙이는 `Sec-Fetch-Site`·`Origin`으로 판단 — 이 머리글이 없는 curl·CLI는 그대로 동작), JSON 본문은 `Content-Type: application/json`이어야 합니다(아니면 `415`). JSON 본문은 256KB(로그인 8KB)까지이고, 넘으면 `413`입니다(백업 업로드 50MB·CSV 5MB는 따로).

#### systemd (Docker를 쓰지 않을 때)

`/etc/systemd/system/053meta.service` (서비스 이름은 기존 설치와 같게 둠)

`ExecStart`의 node 경로는 `which node`로 확인해 맞추세요. `EnvironmentFile`은 없어도 됩니다(서버가 `WorkingDirectory`의 `.env`를 읽음).

```ini
[Unit]
Description=simfle console (053meta)
After=network.target

[Service]
User=meta053
WorkingDirectory=/srv/053meta
EnvironmentFile=/srv/053meta/.env
Environment=NODE_ENV=production
ExecStart=/usr/bin/node --import tsx server/index.ts
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

`NODE_ENV=production`이면 `.env`에 `ADMIN_PASSWORD`가 없을 때 서버가 시작하지 않습니다(`journalctl`에 이유가 남음).

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now 053meta
```

```bash
journalctl -u 053meta -f
```

#### pm2

pm2를 쓰는 경우(별도 설치). 프로젝트 폴더에서 `npm start`를 띄우면 `.env`도 그대로 읽습니다.

```bash
cd /srv/053meta && pm2 start npm --name 053meta -- start
```

```bash
pm2 save && pm2 startup
```

#### Docker (저장소에 `Dockerfile` 포함)

```bash
docker build -t 053meta .
```

```bash
docker run -d --name 053meta -p 8787:8787 -v 053meta-data:/app/data --env-file .env 053meta
```

- 이미지는 `NODE_ENV=production`·`HOST=0.0.0.0`(컨테이너 밖에서 접속)으로 실행됩니다. 그래서 **`--env-file .env`에 `ADMIN_PASSWORD`가 꼭 있어야** 하고, 없으면 컨테이너가 바로 종료됩니다(`docker logs 053meta`에 이유). 고정된 `SESSION_SECRET`도 함께 넣으세요.
- 컨테이너 안에서 백업 CLI: `docker exec 053meta npx tsx scripts/backup.ts create` (데이터는 볼륨 `053meta-data` → `/app/data`).

### HTTPS·도메인 (리버스 프록시)

단독 서버일 때입니다(Vercel은 HTTPS·도메인을 Vercel이 처리). Nginx 등 리버스 프록시에서 HTTPS를 끝내고 `http://127.0.0.1:8787`로 넘깁니다. 화면과 API를 **같은 도메인**으로 넘겨야 합니다(위 "같은 출처"). `PUBLIC_BASE_URL`을 실제 주소(예: `https://console.example.com`)로 맞추세요(메일 속 진행 현황 링크·배송지 입력 링크·광고주 초대 링크에 쓰이고, 이 주소에서 온 요청은 같은 출처로 봅니다).

```nginx
location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    client_max_body_size 60m;
}
```

`.env` (프록시와 같은 서버일 때)

```dotenv
HOST=127.0.0.1
TRUST_PROXY=true
```

- `TRUST_PROXY=true`일 때만 서버가 `X-Forwarded-For`의 **맨 끝 값**(프록시가 직접 본 접속 주소 — `$proxy_add_x_forwarded_for`가 덧붙임)을 요청 제한(공개 요청 폼 10분 20건, 로그인 1분 10번)의 접속 주소로 씁니다. `X-Forwarded-For`가 없을 때만 `X-Real-IP`를 봅니다. 기본(`TRUST_PROXY` 없음)은 소켓 주소만 씁니다 — 꾸민 머리글로 제한을 피하지 못하게 하기 위해서입니다. Vercel에서는 `TRUST_PROXY`를 주지 않으면 `true`입니다.
- `TRUST_PROXY=true`로 둘 때는 서버에 **프록시만** 접속할 수 있어야 합니다(`HOST=127.0.0.1` 또는 방화벽). 누구나 8787에 바로 접속할 수 있으면 머리글을 꾸며 제한을 피할 수 있습니다. 프록시 없이 바로 열 때는 `TRUST_PROXY`를 켜지 마세요.
- `proxy_set_header Host $host;`가 없으면 서버가 받는 Host가 `127.0.0.1:8787`로 바뀝니다. 그래도 `PUBLIC_BASE_URL` 출처는 같은 출처로 보지만(또 `TRUST_PROXY=true`면 `X-Forwarded-Host`도), 위 설정대로 넘기는 것이 가장 확실합니다.
- 프록시가 `X-Forwarded-Proto: https`를 넘기면 로그인 세션 쿠키가 `__Host-meta053_session`(`Secure`·`Path=/`)으로 바뀝니다. HTTP로 열면 `meta053_session`입니다.
- 업로드는 백업 50MB · CSV 5MB까지이므로 프록시의 요청 크기 제한을 그 이상으로 둡니다(위 `client_max_body_size 60m;`).
- 화면(정적 파일)에는 보안 머리글이 붙습니다: `X-Frame-Options: DENY`·`Content-Security-Policy`(스크립트·연결·글꼴은 같은 출처만, 다른 사이트의 iframe에 넣을 수 없음)·`Referrer-Policy: no-referrer`. 프록시가 같은 머리글을 다르게 덮어쓰지 않게 하세요. iframe에 넣어야 하면 `FRAME_ANCESTORS`로 허용할 출처만 지정합니다(Vercel은 `vercel.json` 머리글도 함께 바꿈).
- 같은 출처 검사: 브라우저가 보내는 `Sec-Fetch-Site`(same-origin/none)를 먼저 보고, 이 머리글이 없는 오래된 브라우저만 `Origin`과 `Host`를 비교합니다. 그래서 프록시가 `Host`를 바꿔도 화면의 정상 요청은 막히지 않습니다.

#### 업데이트 절차 (단독 서버)

1. `npm run backup -- --note "업데이트 전"`
2. `git pull` → `npm ci` → `npm run build`
3. 서버 재시작 (`sudo systemctl restart 053meta`) — DB 구조 변경(마이그레이션)은 시작할 때 자동 적용
4. `/admin/backup`에서 **복원 리허설** 성공 확인 → 주요 화면 확인

---

## 3. 환경 변수

단독 서버는 [.env.example](../.env.example)을 `.env`로 복사해 채웁니다. `.env`는 git에 올리지 않습니다. Vercel은 프로젝트 설정의 Environment Variables에 넣습니다(목록과 설명: [DEPLOY.md 2장](./DEPLOY.md#2-환경-변수)).

| 변수 | 기본값 | 설명 |
| --- | --- | --- |
| `DATABASE_URL` | (없음 = SQLite) | Postgres 접속 문자열(direct 연결). 있으면 SQLite 파일 대신 씁니다. Vercel에서는 필수. 비밀번호가 들어 있으니 문서·메신저에 쓰지 않습니다 |
| `PORT` | `8787` | API·화면 서버 포트 (개발 서버 Vite도 이 값으로 `/api`를 넘김) |
| `HOST` | `ADMIN_PASSWORD`가 있으면 `0.0.0.0`, 없으면 `127.0.0.1` | 서버가 연결을 받을 주소. 프록시 뒤면 `127.0.0.1` 권장. 비밀번호 없이 `0.0.0.0`이면 시작 로그에 경고 |
| `NODE_ENV` | (없음 = 개발) | `production`이면 `ADMIN_PASSWORD`가 없을 때 시작하지 않음 (Docker 이미지·Vercel은 `production`) |
| `ALLOW_DEMO_AUTH` | `false` | `true`면 운영 모드에서도 비밀번호 없이(데모 모드) 시작 — 시연용, 권장하지 않음 |
| `TRUST_PROXY` | `false` (Vercel은 `true`) | 리버스 프록시 뒤에서만 `true`: `X-Forwarded-For` 맨 끝 값(없으면 `X-Real-IP`)·`X-Forwarded-Host`를 믿음 ([2장](#https도메인-리버스-프록시)) |
| `FRAME_ANCESTORS` | (비움 = iframe 금지) | 화면을 다른 페이지의 iframe에 넣을 때만 허용할 출처(예: `https://portal.example.com`). 지정하면 그 출처만 허용하고 `X-Frame-Options`는 보내지 않음. `*`는 시연·미리보기 전용 |
| `DATA_DIR` | `data` | 데이터 폴더(SQLite 모드의 백업·데모 발송함 기준 위치) |
| `DATABASE_PATH` | `<DATA_DIR>/053meta.db` (= `data/053meta.db`) | SQLite 파일 경로. `DATABASE_URL`이 있으면 쓰지 않음 |
| `BACKUP_DIR` | `<DATA_DIR>/backups` | SQLite 모드의 백업 폴더 (비워 두면 기본값). Postgres 모드는 `backup_objects` 테이블 |
| `BACKUP_KEEP` | `30` | 보관할 백업 개수 (1 이상. 비우거나 0·숫자가 아니면 30) |
| `ADMIN_PASSWORD` | (비움) | 운영자 비밀번호. **비우면 데모 모드(인증 없음)** — 화면 상단에 표시, `127.0.0.1`에서만 받고 메일은 데모 발송만. 바꾸면(재시작·재배포) 기존 로그인 세션이 모두 무효 |
| `SESSION_SECRET` | (임시 값) | 세션 서명 키이자 연결한 채널 토큰의 암호화 키. 비우면 시작할 때마다 바뀌어 재시작 시 로그인이 풀림 → 긴 임의 문자열로 고정. 바꾸면 저장된 채널 토큰을 풀 수 없어 채널을 다시 연결해야 함 |
| `PUBLIC_BASE_URL` | Vercel: `https://$VERCEL_URL` / 그 밖: `http://localhost:5173` | 메일 속 링크(배송지 입력·배송 완료 알림·광고주 초대·진행 현황)에 쓰는 서비스 주소 (이 출처에서 온 요청은 같은 출처로 봄). 운영은 실도메인 필수 |
| `SEED_SAMPLE_DATA` | 로컬 개발 `true` / Vercel·production `false` | **새 DB를 처음 만들 때** 샘플 데이터(데모 계정 포함) 넣기(`seed_state`를 남겨 다시 넣지 않음). 운영은 `false`로 명시 |
| `DEMO_LOGIN_HINT` | Vercel·`NODE_ENV=production`에서는 꺼짐, 그 밖(로컬 개발)은 켜짐 | `true`면 광고주·인플루언서 로그인 화면에 데모 계정과 비밀번호를 안내 ([5장](#5-계정과-로그인)) |
| `MAIL_MODE` | `demo` | `demo`: 데모 발송함에 저장만(SQLite 모드 `data/outbox/*.eml`, Postgres 모드 `outbox_messages`) / `smtp`: 실제 발송 — `SMTP_HOST`와 `ADMIN_PASSWORD`가 **둘 다** 있어야 켜짐(아니면 데모로 동작하고 연동 상태 화면에 이유 표시) |
| `MAIL_FROM` · `MAIL_FROM_NAME` | `no-reply@example.com` · `simfle` | 발신 주소·이름. 메일 본문이 "이 메일에 회신해 주세요"라고 안내하므로 실제로 받는 주소로 정합니다 |
| `SMTP_HOST` · `SMTP_PORT` · `SMTP_SECURE` · `SMTP_USER` · `SMTP_PASS` | — · `587` · `false` | SMTP 접속 정보 |
| `ANALYZE_IP_SALT` | (없음) | 첫 페이지 무료 분석의 IP 해시 소금. 없으면 `/api/analyze`는 열리지 않고 화면에 연동 필요가 남습니다. 값은 이 문서에 적지 않습니다 |
| `CRON_SECRET` | (없음) | `/api/cron/fulfillment` 인증(Bearer). 없으면 크론 경로는 `503` |
| `SWEETTRACKER_API_KEY` · `INSTAGRAM_*` · `THREADS_*` · `YOUTUBE_API_KEY` · `NAVER_*` | (없음) | 배송 자동 조회·게시물 자동 확인. 없으면 연동 필요로 표시되고 사람이 직접 확인 ([DEPLOY.md 2장](./DEPLOY.md#2-환경-변수)) |

`SESSION_SECRET` 예시 만들기: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
SQLite 모드의 데모 발송함은 항상 `<DATA_DIR>/outbox`입니다(따로 바꾸는 변수 없음).
`.env.example`의 `META_*`·`CAFE24_*`는 운영자 설정 화면 안내용 이름이며 코드가 읽지 않습니다(Meta·카페24 자동 수집은 연동 필요).
개발용: `API_PORT`(Vite 프록시 대상 — `API_PORT`, 없으면 `PORT`, 없으면 8787. 각각 환경 변수가 `.env`보다 우선), `VITE_CACHE_DIR`, `E2E_PORT`·`E2E_WEB_PORT`·`E2E_DATA_DIR`·`E2E_DIST`(e2e 테스트, `playwright.config.ts` — 테스트 서버는 `TRUST_PROXY=true`).
개발 서버(Vite)는 `data/`의 백업·데모 발송함, `*.db` 파일, `.env*`를 내주지 않습니다(`vite.config.ts`의 `server.fs.deny`, 요청하면 403).

---

## 4. 데이터 위치

| 경로 | 내용 | 백업 |
| --- | --- | --- |
| Postgres (`DATABASE_URL`) | 업무 데이터 **24개 테이블** + DB 상태(`app_meta`: `seed_state` · `revoked_sessions`: 로그아웃한 세션) + `backup_objects`(백업 JSON·마지막 리허설 결과) + `outbox_messages`(데모 발송 원문) | 화면 백업(업무 데이터 24개 테이블) → 내려받아 서버 밖 보관 · DB 제공자의 자체 백업(PITR) |
| `data/053meta.db` (+ `-wal`, `-shm`) — SQLite 모드 | 업무 데이터 **24개 테이블** + DB 상태(`app_meta`, `revoked_sessions`) | JSON 백업(업무 데이터 24개 테이블만) · 파일 사본 ([BACKUP_RESTORE.md](./BACKUP_RESTORE.md)) |
| `data/backups/*.json` — SQLite 모드 | 백업 파일 (최근 `BACKUP_KEEP`개) | 서버 밖으로 복사 (cron + rsync) |
| `data/backups/last-drill.json` — SQLite 모드 | 마지막 복원 리허설 결과 | 필요 없음 |
| `data/outbox/*.eml` — SQLite 모드 | 데모 발송한 메일 사본 | 필요하면 |

24개 테이블 목록과 화면 이름은 [BACKUP_RESTORE.md 1장](./BACKUP_RESTORE.md#1-무엇을-백업하나요)에 있습니다(원본: `server/migrations.ts`의 `DATA_TABLES`). 배송지·연락처·계정 비밀번호 해시·암호화한 채널 토큰이 들어 있으니 백업 파일은 암호화해 보관합니다.

- 샘플 데이터는 가상의 이름이며 DB에 `is_sample=1`로 표시되고 화면에 "샘플"로 보입니다. 이메일은 `example.com` · `.invalid` 예약 도메인만 씁니다. 운영자 설정 `/admin/settings`의 **데이터** 줄에 "샘플 광고주 n곳 · 인플루언서 n명"이 나옵니다.
- 샘플 데이터 정책(`seed_state`, 운영자 API `GET /api/admin/settings`의 `data.seed_state`):
  - 서버는 **이 DB에 `seed_state` 기록이 없을 때만**(새 DB, 또는 이 정책 이전에 만든 DB) 샘플을 넣을지 정합니다: DB가 비어 있고 `SEED_SAMPLE_DATA=true`면 넣고 `seeded`, `SEED_SAMPLE_DATA=false`면 `disabled`, 데이터가 이미 있으면 넣지 않고 그 상태를 남깁니다.
  - 기록이 있으면 서버를 다시 시작해도(빈 DB라도) 샘플을 넣지 않습니다. `npm run db:reset -- --yes --no-seed`는 `disabled`를 남기므로 비운 DB에 샘플이 몰래 들어가지 않습니다. 나중에 샘플이 필요하면 `npm run db:seed`(→ `seeded`).
  - 백업 복원은 `seed_state`를 바꾸지 않고 샘플을 넣지도 않습니다(백업에 들어 있지 않음).
  - 샘플 메일은 서버 시작·`db:seed`·`db:reset` 모두 `MAIL_MODE`와 관계없이 **데모 발송함에만** 저장합니다(데모 메일러).
- 화면에는 샘플만 골라 지우는 기능이 없습니다. 백업 파일에서 샘플·데모 계정만 걷어 내는 CLI(`npm run handover:strip`, [TRANSFER.md 6장](./TRANSFER.md#6-자료-이관이번-전환에서는-하지-않음))는 있습니다. 샘플 없이 시작하는 방법:
  - 처음부터: 첫 시작(첫 배포) 전에 `SEED_SAMPLE_DATA=false`.
  - SQLite: `npm run db:reset -- --yes --no-seed` (서버를 멈춘 뒤, 먼저 자동 백업. DB 전체를 비움).
  - Postgres: `npm run db:reset`은 SQLite 파일만 다루며 Postgres 데이터를 지우지 않습니다. 빈 DB에서 만든 백업으로 복원해 비웁니다(절차: [DEPLOY.md 4장](./DEPLOY.md#4-db-마이그레이션과-시드)).

---

## 5. 계정과 로그인

- 운영자 로그인(`/admin/login`)은 두 가지입니다. **이메일 운영자 계정**(이메일·비밀번호 입력. 설정 › 광고주 계정(`/admin/advertisers`) 아래 '운영자 계정' 카드에서 이름·이메일·비밀번호(8자 이상)로 만들고 [사용 중지]·[다시 사용]으로 끄고 켭니다. 지금 로그인한 계정은 끌 수 없고, 끈 운영자는 바로 로그아웃됩니다. API는 `POST /api/admin/admins`·`PATCH /api/admin/admins/<id>`)과 **공용 비밀번호**(`ADMIN_PASSWORD` — 이메일 칸을 비우고 비밀번호만 입력, 첫 로그인·비상용). 권한 차이는 없고, 활동 기록의 행위자는 `운영자`로 남습니다.
  - 화면 기본은 공용 비밀번호 입력이고, "운영자 계정(이메일)으로 로그인"을 누르면 이메일 칸이 생깁니다.
  - 이메일 계정 세션은 `/api/auth/session`과 `/api/admin/*`가 똑같이 인정합니다. 로그아웃하면 그 세션 id를 폐기 목록(`revoked_sessions`)에 남겨 복사해 둔 쿠키도 못 씁니다(광고주·인플루언서 로그아웃도 같음). 계정을 끄거나(`active=0`) `ADMIN_PASSWORD`를 바꾸면 이메일 운영자 세션도 모두 무효가 됩니다.
  - 운영자 로그인은 같은 주소 1분 10번, 전체(모든 주소 합계) 10분 30번 실패하면 그동안 막히고(429, 비밀번호를 확인하지 않음), 실패는 활동 기록(`auth.failed`)에 남습니다. 이 횟수는 서버(함수 인스턴스) 메모리에 있어 재시작·새 인스턴스에서 초기화됩니다.
  - **운영자 데모 계정(`demo.admin@example.com`)은 `ADMIN_PASSWORD`가 있는 배포에서 로그인·세션 모두 막힙니다**(데모 비밀번호는 화면에 공개될 수 있으므로). 데모 비밀번호로는 운영자 계정을 만들 수도 없습니다.
- 로그인하면 서명된 쿠키 세션이 **12시간** 유지됩니다(`server/auth.ts`의 `SESSION_TTL_HOURS`, 연동 상태 화면에도 같은 값).
  - **로그아웃하면 그 세션은 바로 폐기**됩니다(세션 id를 DB의 `revoked_sessions`에 남김 — 쿠키를 복사해 두었어도 다시 쓸 수 없음, 만료가 지난 기록은 자동 정리).
  - **비밀번호를 바꾸면(`.env` 수정 → 재시작, Vercel은 재배포) 이전에 발급한 모든 세션이 무효**가 됩니다(서명 키가 `SESSION_SECRET` + `ADMIN_PASSWORD`로 만들어짐). 데이터 영향은 없습니다. 비밀번호가 새어 나간 것 같으면 바꾸고 재시작하세요.
  - `SESSION_SECRET`을 바꿔도 모든 세션이 무효가 됩니다(비워 두면 재시작할 때마다 바뀜).
- `ADMIN_PASSWORD`를 비우면 **데모 모드**로 누구나 콘솔을 엽니다(이 컴퓨터 `127.0.0.1`에서만 받고, 메일은 데모 발송만). 실제 데이터를 넣기 전에 반드시 설정하세요(화면 상단 "데모 모드 · 인증 없음" 표시). 운영 모드(`NODE_ENV=production`)에서는 비밀번호 없이 시작하지 않습니다.
- 광고주는 로그인 없이 요청 폼(`/apply`)을 쓸 수 있고, 결과는 진행 현황 링크(`/track/<토큰>`, 보기 전용)로 봅니다. 공개 요청 접수는 접속 주소당 10분에 20건으로 제한됩니다(프록시 뒤라면 `TRUST_PROXY=true`여야 실제 광고주 주소로 셉니다). 신청자 선정·송장 입력·게시 확인은 로그인한 광고주 화면(`/client/*`)이나 운영자 콘솔에서 합니다.
- 인플루언서(`/influencer/login`, 가입 `/influencer/register`)와 광고주(`/client/login`, 운영자가 보낸 초대 링크 `/client/invite/<토큰>`으로 비밀번호 설정) 로그인이 있습니다. 같은 접속 주소에서 1분에 10번까지 시도할 수 있고(인스턴스 메모리), 그와 별도로 계정(이메일)마다 실패를 DB 기록으로 세어 10분 안에 10번 실패하면 잠시 막습니다(`429 LOGIN_LOCKED`, 함수 인스턴스가 여럿이어도 같이 셈, `server/services/accounts.ts`의 `ACCOUNT_LOGIN_FAILURE_*`). 실패 사유(비밀번호 불일치·요청 제한)는 화면에 그대로 표시됩니다.
- **광고주 초대·다시 초대·재설정**(`/admin/advertisers`):
  - 초대할 때 '연결할 광고주'를 고르거나 '자동으로 찾기'(아직 계정이 없는 샘플 아닌 광고주 중 같은 이메일, 없으면 회사명이 정확히 같은 광고주가 하나뿐일 때 그 광고주)로 두면, 공개 폼으로 들어온 기존 요청·캠페인이 그 계정에 이어집니다. 찾지 못하면 새 광고주를 만듭니다(`POST /api/admin/advertisers`, 새 계정 201, 다시 초대 200).
  - 비밀번호를 아직 정하지 않은 계정은 [초대 링크 다시 만들기](7일), 정한 계정은 [재설정 링크 만들기](24시간, `/client/invite/<토큰>`, 한 번만)로 새 링크를 만듭니다. 새 링크를 만들면 이전 링크는 열리지 않고, 그 사람에게 갈 초대·재설정 메일 중 아직 보내지 않은 초안은 지워집니다(발송 시도 기록이 있는 초안은 남김). 메일은 초안으로만 만들어지므로 '메일'에서 보내기 확정을 해야 나갑니다.
- **인플루언서 비밀번호**: 로그인 화면의 '비밀번호를 잊었어요'(`/influencer/forgot`)에서 이메일을 넣으면, 계정이 있을 때만 1시간짜리 재설정 링크를 메일 어댑터로 보냅니다(같은 계정 1시간에 3번까지, 계정 유무와 관계없이 같은 응답). 데모 발송 모드에서는 실제로 나가지 않으므로 운영자가 인플루언서 상세 서랍의 '계정' 칸에서 24시간짜리 재설정 링크를 만들어 전달합니다(`POST /api/admin/influencer-accounts/<id>/reset`).
- **데모 계정 안내**(`DEMO_LOGIN_HINT`):
  - 샘플 데이터와 함께 `demo.client@example.com`(데모 광고주)·`demo.influencer@example.com`(데모 인플루언서)이 생깁니다. 데모 인플루언서는 '제품 발송' 단계 참여가 있는 샘플 인플루언서에 연결되어 '내 캠페인'에 할 일이 보이고, 마이페이지의 받는 분·휴대폰·주소는 그 참여의 배송 기록과 같은 값으로 채워집니다(새로 샘플을 넣을 때 기준 — 이미 샘플이 들어간 DB는 그대로).
  - `DEMO_LOGIN_HINT=true`이고 두 계정이 켜져 있으며 비밀번호가 처음 값 그대로이면, 해당 로그인 화면에 계정과 비밀번호, "데모 계정 입력" 버튼이 보입니다(`GET /api/meta`의 `demo_logins`에 같은 값). 운영자 데모 계정은 안내하지 않습니다.
  - 기본값: Vercel(`VERCEL=1`)이나 `NODE_ENV=production`에서는 **꺼짐**, 그 밖(로컬 개발)은 켜짐. 운영 환경 변수에 `DEMO_LOGIN_HINT=true`가 들어 있으면 운영 로그인 화면에 데모 계정과 비밀번호가 보이고, 누구나 데모 광고주·인플루언서로 들어와 그 DB의 샘플 데이터(선정·송장·게시 확인·프로필)를 바꿀 수 있습니다. Preview와 Production이 같은 DB를 쓰면 Preview에서 켠 것도 운영 데이터에 영향을 줍니다.
  - 끄는 법: Vercel → Settings → Environment Variables에서 `DEMO_LOGIN_HINT`를 지우거나 `false`로 두고 다시 배포합니다. 계정 자체도 막습니다: 데모 광고주는 `/admin/advertisers`에서 **사용 중지**, 데모 인플루언서는 화면에 끄는 기능이 없으므로 비밀번호를 바꿉니다(운영 콘솔 인플루언서 상세 서랍의 '계정' 칸에서 재설정 링크를 만들고 그 `/influencer/reset/<토큰>` 주소에서 새 비밀번호 설정). 계정이 꺼지거나 비밀번호가 처음 값이 아니면 안내도 사라집니다. 데모 광고주는 자기 샘플 캠페인에 신청한 사람의 정보를 볼 수 있으므로, 실제 인플루언서가 가입하기 시작하면 반드시 막습니다.
  - 확인법: `curl -s https://<운영 도메인>/api/meta`의 `demo_logins`가 빈 배열(`[]`)이면 꺼진 것입니다. 안내 목록은 서버에서 최대 1분 보관하므로 재배포 직후 1분 안에는 이전 값이 보일 수 있습니다.

---

## 6. 데모로 표시된 기능과 실제 연동 전환 조건

| 기능 | 지금 (화면 표시) | 실제로 바꾸려면 | 바꿀 곳 |
| --- | --- | --- | --- |
| 메일 발송 (053-F05) | **데모 발송** — 보내기 확정한 메일을 데모 발송함(`data/outbox/*.eml` 또는 Postgres `outbox_messages`)에 저장, 실제로 나가지 않음 | SMTP 계정 준비, 발신 도메인 SPF·DKIM·DMARC 설정, 회신 받을 발신 주소 결정, `ADMIN_PASSWORD` 설정(인증 없는 콘솔에서는 실제 발송을 켜지 않음) → 설정 › 연동 상태 › 메일 발송 › **메일 설정 바꾸기**에서 저장 → **테스트 메일** 확인 → **SMTP 실제 발송** 저장 → 연동 상태 화면에서 "SMTP" 확인 → 테스트 수신 주소로 1건 보내기 확정·발송 확인 | 운영자 화면(`app_meta`의 `mail_settings`) 또는 `.env` / Vercel 환경 변수(화면 값이 있으면 화면 값이 먼저) |
| 캠페인 자동화 (053-F04) | **데모 어댑터** — 폴더·신청서·가이드·시트 결과물이 `demo://…`, 데모 장애 주입 가능. 실패 추적·재실행 기록은 실제 동작 | **053ad.kr의 기존 자동화 소스·권한 확인이 먼저 필요**합니다: 어떤 서비스(구글 드라이브·폼·문서·시트 등)를 어떤 계정·권한(서비스 계정, 공유 폴더)으로 만드는지, API 키·토큰 보관 방법. 확인 뒤 `AutomationAdapter`를 실제 구현으로 교체 | `server/context.ts`(`AutomationAdapter`), `server/services/automation-adapters.ts`, `server/app.ts`(`createContext`) |
| 배송 조회 · 게시물 자동 확인 · 무료 분석 | **연동 필요** — 배송 상태는 광고주·운영자가 직접 바꾸고, 게시물은 사람이 열어 확인, 첫 페이지 분석은 꺼짐 | 스윗트래커 키, Instagram·Threads 앱, YouTube·네이버 키, `ANALYZE_IP_SALT`, 크론용 `CRON_SECRET` | 환경 변수 ([DEPLOY.md 2장](./DEPLOY.md#2-환경-변수)) |
| 운영자 인증 | `ADMIN_PASSWORD`가 없으면 **데모 모드** (`127.0.0.1`에서만, 운영 모드에서는 시작 거부) | 비밀번호·`SESSION_SECRET` 설정 | `.env` / Vercel 환경 변수 |
| 샘플 데이터 | 가상 광고주 9 · 인플루언서 96 · 캠페인 3 등, **샘플** 표시 | 첫 시작 전 `SEED_SAMPLE_DATA=false`, 이미 들어갔으면 [4장](#4-데이터-위치)의 방법으로 비운 뒤 실제 데이터 입력·이관 | 환경 변수 / CLI / 복원 |
| 복원 리허설 | **샘플 데이터** 배지 — 임시 메모리 DB에서만 실행 | 그대로 사용 (운영 DB를 건드리지 않음) | — |

주의

- 메일 보내기(`/admin/emails`)는 운영자가 보내기 확정한 초안만 받는 사람 1명에게 1건씩 보냅니다. 대량 발송·DM은 없고, 수신 서버가 거부한 메일을 다른 경로로 다시 보내는 **차단 우회는 하지 않습니다**.
- 예외: 배송 상태가 '배송 완료'로 바뀌면(광고주·운영자의 직접 변경 또는 스윗트래커 크론) 인플루언서에게 게시 마감 안내 메일 1건이 초안·보내기 확정 없이 바로 나갑니다(`server/services/fulfillment.ts`의 `notifyDelivered`). SMTP 모드에서는 실제로 발송되고, 데모 모드에서는 데모 발송함에만 남습니다. 같은 내용이 인플루언서 화면 알림에도 남습니다.
- 샘플 데이터를 넣을 때(서버 첫 시작·`npm run db:seed`·`db:reset`)의 샘플 메일은 `MAIL_MODE`와 관계없이 항상 **데모 발송함에만** 저장되고 실제로 나가지 않습니다(복원 리허설은 임시 폴더에 쓰고 지움). 다만 샘플 초안(보내기 확정 전 초안 포함)의 받는 주소는 예약 도메인(`example.com`·`.invalid`)이므로, SMTP 모드에서 운영자가 샘플 초안을 보내기 확정·발송하면 실제 발송을 시도합니다 → SMTP로 전환할 때는 샘플을 먼저 정리하세요([4장](#4-데이터-위치)).

---

## 7. 범위 제외 (후속)

과업·기능명세의 제외 항목 — 이번 MVP+에서 만들지 않았고, 화면에도 동작하는 것처럼 두지 않았습니다.

- 플랫폼 전체 재개발 (053ad.kr과의 데이터 연동·통합 포함)
- 대량 메일 발송
- 인스타그램 DM 자동 발송·웹 내 발송
- Meta API 자동 연동 (성과는 CSV 올리기와 직접 입력만)
- PG 결제 (참여 단계의 "완료"(예전 이름 정산완료)는 단계 표시일 뿐, 지급·출금 없음)
- 커머스 매출 실시간 연동
- 해시태그 스크래핑 재구축
- 미정 사항: 채널 분류(053-F03)를 누가 입력·관리할지 — 화면은 운영자가 직접 분류하도록 되어 있음

---

## 8. 인계 체크리스트

### 소유와 접근

- [ ] 계정 소유를 옮길 때는 [TRANSFER.md](./TRANSFER.md) 순서(배포 버튼으로 소유자 계정에 새 배포 → 운영자 계정 → 도메인 가져오기(`_vercel` TXT) → 실사용 설정 → `npm run handover:verify`)를 따릅니다
- [ ] GitHub 저장소 접근 권한 이전, 이 문서·[README](../README.md)·[DEPLOY.md](./DEPLOY.md)·[BACKUP_RESTORE.md](./BACKUP_RESTORE.md) 위치 공유
- [ ] Vercel 프로젝트·Postgres(DB 제공자 계정)·도메인 DNS의 소유 계정을 정하고 이전(또는 운영을 맡는 쪽과 범위 확인)
- [ ] 비밀값(`ADMIN_PASSWORD`, `SESSION_SECRET`, `DATABASE_URL`, `CRON_SECRET`, SMTP·외부 API 키)은 문서·메신저가 아닌 안전한 경로로 전달. 이전 뒤에는 새 값으로 바꾸고 재배포

### Vercel 운영 전환 (기본)

- [ ] Production 환경 변수: `DATABASE_URL`, `ADMIN_PASSWORD`, `SESSION_SECRET`(고정), `PUBLIC_BASE_URL`(실도메인, 끝에 `/` 없음), `SEED_SAMPLE_DATA=false`, `DEMO_LOGIN_HINT` 없음 또는 `false`
- [ ] Preview는 Production과 다른 `DATABASE_URL`을 쓰는지 확인
- [ ] `GET <운영 도메인>/api/meta` → `setup_needed`가 빈 배열, `demo_logins`가 빈 배열, `mail_mode`가 의도와 같은지 확인
- [ ] 메일 속 링크 확인: 테스트 주소로 받은 링크가 Vercel 로그인 화면이 아니라 simfle 화면으로 열리는지
- [ ] 샘플 데이터 정리 여부 결정 → 정리한다면 `/admin/settings` **데이터** 줄의 샘플 수 확인 → `/admin/backup`에서 백업·내려받기 → [4장](#4-데이터-위치)의 방법(Postgres는 빈 백업으로 복원)
- [ ] 데모 광고주 계정 사용 중지, 데모 인플루언서 계정 비밀번호 바꾸기([5장](#5-계정과-로그인))
- [ ] 메일: 데모 유지 / SMTP 전환 결정. 전환하면 설정 › 연동 상태 › 메일 발송 › **메일 설정 바꾸기**에서 발신 주소·SMTP 서버·계정 저장 → **테스트 메일** 1통 확인 → 발송 방식 **SMTP 실제 발송**으로 저장. 메일 본문이 회신을 안내하므로 발신 주소는 실제로 받는 주소로 정함(기본값 `no-reply@example.com`은 받는 주소가 아님)
- [ ] 크론을 쓰면 `CRON_SECRET` 설정, 다음 날 Vercel Cron 실행 기록 확인
- [ ] 검색 노출 결정: 지금 모든 화면이 `noindex`(`index.html`의 robots 메타 한 줄)
- [ ] 개인정보처리방침의 '확정 시 교체 예정' 값 채우기: 설정 › 개인정보처리방침([10장](#10-브랜드-ui-v1-2026-11-25--확인이-남은-것))
- [ ] `/admin/backup`에서 백업 1건 만들고 내려받아 저장소 밖 보관, **복원 리허설 성공** 확인
- [ ] 되돌리기 연습: Vercel Deployments에서 직전 배포를 Production으로 올리는 위치 확인

### 단독 서버 (대안을 쓸 때)

- [ ] 서버 `node -v`가 22.13 이상인지 확인
- [ ] `.env` 작성: `ADMIN_PASSWORD`, `SESSION_SECRET`(고정), `PUBLIC_BASE_URL`, `SEED_SAMPLE_DATA=false`, `MAIL_FROM` (systemd·Docker는 `NODE_ENV=production` — 비밀번호가 없으면 시작하지 않음)
- [ ] 프록시 뒤라면 `HOST=127.0.0.1` + `TRUST_PROXY=true`, Nginx에 `proxy_set_header Host $host;`·`X-Forwarded-For $proxy_add_x_forwarded_for;`·`X-Forwarded-Proto $scheme;` ([2장](#https도메인-리버스-프록시))
- [ ] 시작 로그의 바인드 주소(`바인드 …`)와 메일 방식(`메일 demo/smtp`)이 의도와 같은지 확인
- [ ] 샘플 데이터 정리 여부 결정 → 필요하면 `npm run db:reset -- --yes --no-seed`
- [ ] `npm ci && npm run build` 후 systemd·pm2·Docker 중 하나로 서비스 등록, 재부팅 후 자동 시작 확인
- [ ] HTTPS 프록시·도메인 연결, 업로드 크기 제한(60MB 이상) 확인
- [ ] 정기 백업 cron 등록 + 서버 밖 사본(rsync 등) 확인 — 다음 날 `npx tsx scripts/backup.ts list`로 쌓였는지 확인
- [ ] `/admin/backup`에서 **복원 리허설 성공** 확인 (또는 `npx tsx scripts/backup.ts drill`)
- [ ] 스테이징(또는 복사한 DB)에서 실제 백업으로 복원 1회 연습, 되돌리기까지 확인

### 공통

- [ ] 자동화: 053ad.kr 소스·권한 확인 담당과 일정 정하기 (확인 전까지 데모 어댑터 유지)
- [ ] `npm test` · `npm run typecheck` 통과 확인

---

## 9. 알려진 제약

- **요청 제한의 범위**: 공개 요청 폼(10분 20건)·같은 주소의 로그인 시도(1분 10번)·운영자 로그인 전체 실패 한도·요청 폼 중복 제출 방지는 서버 메모리에 있습니다. 단독 서버는 재시작하면 초기화되고, Vercel은 함수 인스턴스마다 따로 세며 새 인스턴스에서 초기화됩니다. 광고주·인플루언서 로그인의 계정 단위 실패 한도는 DB 기록으로 세므로 유지됩니다.
- **단독 서버(SQLite)**: SQLite 파일 하나를 쓰는 단일 프로세스입니다. 여러 인스턴스로 늘리거나 로드 밸런싱할 수 없습니다(늘리려면 `DATABASE_URL`로 Postgres를 씀).
- **Vercel(Postgres)**: Postgres 연결은 함수 인스턴스마다 1개(direct 연결)입니다. 동시 사용자가 많아지면 DB 제공자의 연결 한도에 걸릴 수 있습니다. 첫 요청(콜드 스타트)은 DB 연결과 마이그레이션 확인 때문에 수 초 걸릴 수 있습니다([DEPLOY.md 8장](./DEPLOY.md#8-알려진-한계)).
- 화면과 API는 같은 출처에서만 씁니다. 다른 도메인의 화면이나 브라우저 확장에서 API로 상태를 바꾸는 요청은 403입니다(CORS도 열지 않음). 외부 시스템 연동은 브라우저가 아닌 서버 간 호출(머리글 없음)로 합니다.
- `node:sqlite`는 Node의 실험 기능입니다(Node 22.13+ 필요, 실험 경고는 숨김). Node를 크게 올릴 때는 테스트·리허설로 확인하세요.
- 백업·복원은 서버 프로세스(함수) 안에서 한 번에 실행됩니다. 데이터가 아주 커지면 그동안 다른 요청이 잠깐 기다립니다(SQLite 샘플 기준 약 300행 · 117KB · 수십 ms. 약 2만 5천 행 · 8.5MB에서 미리 보기 약 1초 · 복원 약 1.5초 — 미리 보기·복원 모두 임시 DB에 한 번 넣어 보기 때문). Vercel 함수는 한 요청 최대 300초입니다.
- 메일 발송 중·자동화 실행 중에는 복원하지 않습니다(409). 끝난 뒤 다시 시도합니다.
- 화면에서 올리는 백업은 50MB까지입니다(단독 서버는 더 크면 서버에 복사해 CLI로 복원 — 화면 크기 제한 없음, 서버 메모리 안에서 처리).
- 백업은 **같은 DB 구조 버전**이거나, 그 뒤 구조 변경이 모두 "더하기만"(새 테이블·인덱스·비어 있어도 되는 새 열)인 **이전 버전**의 것만 복원합니다. 지금 구조는 **v5**이고 v2~v5 변경이 모두 "더하기만"이라 v1~v4 백업도 v5에 그대로 복원됩니다(옛 백업에 없는 테이블은 0행, 없는 열은 빈 값으로 복원). 더 새 버전의 백업은 앱을 그 버전으로 올린 뒤 복원합니다. 자세히: [BACKUP_RESTORE.md 4장](./BACKUP_RESTORE.md#4-복원은-어떻게-동작하나요-안전장치).
- 백업 체크섬은 무결성 확인용이며 전자 서명이 아닙니다. 출처를 아는 파일만 복원하세요.
- 운영자 권한은 한 종류뿐입니다. 이메일 운영자 계정과 공용 비밀번호(`ADMIN_PASSWORD`)는 같은 권한이고, 활동 기록의 행위자는 `운영자`로 남아 사람별로 구분되지 않습니다.
- 서버와 CLI는 **현재 폴더**의 `.env`만 읽습니다. 다른 폴더에서 실행하면 `.env`를 찾지 못하니 프로젝트 폴더에서 실행하세요.
- 단독 서버에서 HTTPS를 프록시에서 끝낼 때 프록시가 `X-Forwarded-Proto: https`를 넘기지 않으면 세션 쿠키가 `Secure`·`__Host-` 없이 발급됩니다(`HttpOnly`·`SameSite=Lax`는 항상 적용). 2장 HTTPS 설정을 확인하세요.
- 단독 서버가 시작할 때 DB 파일을 열 수 없으면(손상·SQLite가 아닌 파일) 스택 대신 복구 순서(`npm run db:reset -- --yes --no-seed` → `npm run restore -- <백업> --yes`)를 출력하고 종료합니다([BACKUP_RESTORE.md 8장](./BACKUP_RESTORE.md#8-장애-시나리오별-절차)).
- 단독 서버에서 `npm run build`로 화면을 다시 만들면 서버를 재시작해야 새 화면이 나옵니다(서버가 시작할 때 `dist/index.html`을 읽어 둠).
- `npm run db:seed`·`db:reset`은 SQLite 파일용 CLI입니다. `DATABASE_URL`이 있으면 `db:reset`은 아무것도 바꾸지 않고 오류로 멈춥니다. Postgres를 비우는 방법은 [DEPLOY.md 4장](./DEPLOY.md#4-db-마이그레이션과-시드)에 있습니다.
- 광고주 성과 카드는 직접 입력과 성과 화면에 올린 CSV를 **캠페인 이름 기준**으로 합칩니다. 같은 캠페인을 두 방법으로 서로 다른 이름으로 넣으면 지출이 두 번 더해집니다. 한 캠페인은 한 가지 방법으로 넣거나 이름을 똑같이 맞춥니다.
- 날짜 계산·백업 파일 이름은 서울 시간(Asia/Seoul) 기준입니다.
- 053ad.kr과 데이터 연동이 없습니다. 053ad.kr의 기존 데이터를 옮기려면 별도 이관 작업이 필요합니다.
- 디자인은 지정된 Figma 커뮤니티 템플릿 3종을 레퍼런스로 했으나, 작업 환경에서 Figma 파일을 직접 열 수 없어(봇 차단) 역할·패턴 기준으로 구성했습니다([DESIGN.md](./DESIGN.md)).

---

## 10. 브랜드 UI v1 (2026-11-25) — 확인이 남은 것

화면 규칙은 [SIMFLE_UI.md](./SIMFLE_UI.md), 브랜드 원본은 [brand/](./brand/README.md)입니다. 아래는 발주처·운영 쪽 확인이 필요한 값입니다.

| 항목 | 지금 값 | 바꾸는 곳 |
| --- | --- | --- |
| 참여 단계·요청 결과 이름 | 신청 → 선정 → 계약 → 제품 발송 → 콘텐츠 검수 → 게시 확인 → 완료 / 수락 · 반려(용어 사전 제안안) | `shared/domain.ts` 라벨만 |
| 콘솔 주 버튼 바탕 | #0060E0(흰 글자 대비 5.6:1). 막대·선택 표시는 #006FFF | `src/index.css` `--palette-accent-600` |
| 개인정보처리방침 | 보호책임자 성명·이메일·전화, 시행일, 무료 분석 기록 보관 기간, 처리 위탁, 국외 이전이 '확정 시 교체 예정'(넣지 않은 칸) | 운영자 화면 설정 › 개인정보처리방침(`app_meta`의 `privacy_policy`) |
| 보관 기간과 실제 파기 | 방침에는 '처리 후 1년 보관'이지만 자동 파기 작업은 없음 | 운영 절차 또는 구현 결정 |
| 검색 노출 | 모든 화면 `noindex`(원본 유지) | `index.html`의 robots 메타 한 줄 |
| 공유 미리보기 | `og:image` = https://simfle.ai/og/simfle-og.png | 배포 뒤 카카오 공유 디버거로 캐시 갱신 |
| 첫 페이지 원본 카피 | 예시 후기·실적은 비워 두어 영역이 숨겨짐(실제 값을 받으면 `REVIEWS`·`STATS`에 채움). 무료 분석 대기 화면의 '예시' 결과(`EXAMPLE`, 실존 계정 핸들·브랜드명 포함)와 공유 미리보기 이미지의 예시 수치는 원본 그대로 — 유지·교체·제거를 발주처가 정함. FAQ·요금의 '정산' 표현은 원본 그대로 | `src/features/landing/LandingPage.tsx` 상단 상수, `public/og/simfle-og.png` |
| 시트 가져오기 범위 (결정 필요) | CSV만 받음(엑셀 xlsx는 CSV로 저장해 올림). 가져온 인플루언서는 `ad_influencers` 테이블에 들어가 인플루언서 검색(`/admin/influencers`)과 아직 연결되지 않음 | xlsx 지원·검색 연결을 할지 발주처 결정 → `src/features/import/`, `server/services/simfle.ts`, `server/services/influencers.ts` |
| 메일 발신·회신 주소 (결정 필요) | 기본 `MAIL_FROM` = `no-reply@example.com`. 메일 본문은 "이 메일에 회신해 주세요"라고 안내 | 실제로 받는 `MAIL_FROM`을 쓸지, 별도 회신 주소 설정을 둘지 → 환경 변수 / `server/config.ts` |
| 운영 DB 샘플 정합 | 새 시드만 단계·배송·게시물이 맞음. 예전에 게시 확인·완료로 옮겼는데 게시물 기록이 없는 참여는 그대로 | 진단: `SELECT COUNT(*) FROM participations p WHERE p.stage IN ('upload_confirmed','settled') AND NOT EXISTS (SELECT 1 FROM post_submissions s WHERE s.participation_id=p.id AND s.status='approved')` |

- 진행 현황 링크(`/track/:token`)는 보기 전용입니다. 토큰으로 여는 API는 조회(`GET /api/public/requests/:token`)뿐이고, 받는 분·연락처·주소를 내려 주지 않으며 인플루언서 채널 아이디는 가려서 보냅니다. 신청자 선정·송장 입력·배송 상태 변경·게시 확인은 로그인한 광고주 화면(또는 운영자 콘솔)에서 합니다.
- 송장 CSV(광고주 캠페인 화면, 운영자 캠페인 상세의 배송 탭에서 올림)의 첫 줄 열 이름은 `채널 아이디, 택배사, 송장번호`입니다. 서버는 옛 이름 `핸들`·`handle`도 받습니다.
- 게시 확인이 끝난 게시물은 인플루언서가 다시 낼 수 없습니다(`409 POST_CONFIRMED`). 바꿀 일이 있으면 운영자가 캠페인 상세에서 참여 단계를 게시 확인 앞으로 되돌리고, 그러면 그 게시물이 다시 검수 대기(제출됨)가 되어 새로 낼 수 있습니다.
- 도움말 창 안내 영상은 `scripts/tutorial/record.mjs` + `encode.sh`로 다시 만듭니다(샘플 데이터, 약 70초).
- 사용설명서는 `docs/guide/parts/`의 장별 원고가 원천입니다. 화면 글자나 흐름을 바꾸면 그 장의 원고와 그림 명세를 함께 고치고, [docs/guide/README.md](./guide/README.md)의 순서(합치기 → 그림 찍기 → PDF)로 다시 만듭니다.
