# simfle — 인플루언서 시딩 플랫폼

제품 URL 하나로 지금 광고 중인 인플루언서를 찾는 첫 페이지와, 시딩 캠페인을 요청부터 게시 확인까지 한 판에서 운영하는 세 콘솔(운영자·광고주·인플루언서)입니다.
053ad.kr 시딩 흐름을 재개발하지 않고 보완하는 MVP+로 시작했고(과업·기능명세 053-F01~F07), 외부 연동이 필요한 부분(메일 SMTP, 구글 드라이브 등 자동화, Meta·카페24 성과)은 설정 전까지 화면에 **데모**·**연동 필요**로 표시합니다.

![simfle 첫 페이지 — 제품 URL 분석 대화창](docs/images/simfle-landing.png)

| 운영자 홈 — 오늘 할 일 | 광고주 홈 — 지금 하실 일 |
| --- | --- |
| ![운영자 홈](docs/images/simfle-admin-home.png) | ![광고주 홈](docs/images/simfle-client-home.png) |

> 화면은 이 저장소를 샘플 데이터(가상의 이름)로 실행해 찍은 실제 캡처입니다.

## 브랜드 UI

| 무엇 | 어디 |
| --- | --- |
| 브랜드 묶음 원본(로고 SVG·PNG, 아이콘, 토큰, 글꼴 안내) | [docs/brand/](docs/brand/README.md) |
| 화면 가이드 — 색·글꼴·간격·모션·공용 부품·일러스트·용어 사전·문구·검수 기준 | [docs/SIMFLE_UI.md](docs/SIMFLE_UI.md) |
| 디자인 토큰(`--sf-*` 색, `--sf-ease`·`--sf-dur-*` 모션) | [src/index.css](src/index.css) |
| 모션 부품(파형·숫자 굴림·내용 바꿔치기·완료 체크) | [src/components/ui/motion.tsx](src/components/ui/motion.tsx) |
| 브랜드 일러스트 11장(Higgsfield) | [public/assets/illustrations](public/assets/illustrations) · [docs/HIGGSFIELD.md](docs/HIGGSFIELD.md) |
| 글꼴(IBM Plex Sans KR·Mono, Spoqa Han Sans Neo) — 저장소에 담아 같은 주소에서 받음 | [public/fonts](public/fonts) |
| 공유 미리보기 이미지(1200×630) | [public/og](public/og) |
| 검수 기준 자동 점검 | [tests/e2e/acceptance.spec.ts](tests/e2e/acceptance.spec.ts) |

## 기능 (과업·기능명세 대응)

| ID | 기능 | 화면 | 상태 |
| --- | --- | --- | --- |
| 053-F01 | 광고주 요청 → 검토 중 → 수락(캠페인 개설) / 반려(사유) → 참여 현황 | `/apply` · `/track/:token` · `/admin/requests` · `/admin/campaigns` | 실제 동작 |
| 053-F02 | 인플루언서 DB 검색·필터 (결과 없으면 빈 목록) | `/admin/influencers` | 실제 동작 |
| 053-F03 | 채널 분류 — 광고 이력 있음 / 일반 채널 (저장·목록·필터 반영) | `/admin/influencers` | 실제 동작 |
| 053-F04 | 캠페인 자동화(폴더·신청서·가이드·시트) 실패 추적·재실행 | `/admin/automation` · 캠페인 상세 "자동화" | 추적·재실행 실제 동작 / 외부 결과물은 **데모 어댑터** |
| 053-F05 | 이메일 초안 검토 → 보내기 확정 → 1건 발송, 결과 기록 (대량 발송·DM 없음, 차단 우회 없음) | `/admin/emails` | 보내기 확정 흐름 실제 동작 / 발송은 기본 **데모 발송**(SMTP 설정 + 운영자 비밀번호가 있을 때 실제 발송) |
| 053-F06 | 성과 CSV 올리기·직접 입력과 조회 (Meta API 연동 없음, 형식 오류 안내) | `/admin/performance` | 실제 동작 |
| 053-F07 | 백업 생성·복원(복원 전 자동 백업)·샘플 데이터 복원 리허설·인계 문서 | `/admin/backup` · [docs/BACKUP_RESTORE.md](docs/BACKUP_RESTORE.md) · [docs/HANDOVER.md](docs/HANDOVER.md) | 실제 동작 |

범위 제외(후속): 플랫폼 전체 재개발, 대량 메일 발송, 인스타 DM 자동·웹 내 발송, Meta API 자동 연동, PG 결제, 커머스 매출 실시간 연동, 해시태그 스크래핑 재구축. 크롤링·화면 캡처 OCR·차단 우회는 만들지 않습니다. Meta 성과는 공식 Marketing API만 추후 범위입니다.

## simfle 추가

첫 페이지 원본 소스는 [docs/simfle-source](docs/simfle-source)에 있습니다(빌드 대상 아님).

| 화면·API | 상태 |
| --- | --- |
| `/` 첫 페이지 (소개 12섹션, 블로그 `/blog`) | 이식. 실적·후기·첫 결과 카드는 **예시** |
| `POST /api/analyze` | 제품 페이지의 공개 제목·설명만. `ANALYZE_IP_SALT`가 없으면 **연동 필요**. 사설 주소·시간당 20회 제한. 연락처는 응답에 없음 |
| `POST /api/consultation` | 기존 요청 대기열에 `intake_source=consultation`으로 저장 |
| `/admin/import` | 사람이 올린 CSV만(엑셀 xlsx는 CSV로 저장 후 업로드). 미리 보기 뒤 [반영하기]. 가져온 인플루언서는 인플루언서 검색과 아직 연결되지 않음. 자동 수집 없음 |
| 인플루언서 게시물 주소 → 광고주·운영자 게시 확인 → 광고주 상태 | 채널 연동이 없으면 주소 형식만 확인. 게시물 내용은 가져오지 않음 |
| `/client/dashboard` 지표 카드 | 운영자가 성과 화면에서 직접 입력한 값과, 성과 화면에 올려 그 광고주의 캠페인에 연결한 CSV. 캠페인마다 한 단위(캠페인 > 광고 세트 > 광고)만 모으고, ROAS·클릭당 비용·결과당 비용은 지출 기준으로 계산하며 집계 기간을 함께 보여 줌. 값이 없으면 "아직 들어온 성과 숫자가 없어요". Meta·카페24 자동 수집은 **연동 필요** |

새 환경변수 이름(값 없음): `ANALYZE_IP_SALT`.

## 빠른 시작

Node.js **22.13 이상**이 필요합니다(내장 `node:sqlite` 사용 — 별도 DB 서버·네이티브 모듈 없음). [nodejs.org](https://nodejs.org)에서 22 LTS를 설치하세요.

### 더블클릭으로 실행 (Chrome으로 바로 열기)

저장소를 내려받은 폴더에서:

- **macOS**: `start-053meta.command` 더블클릭 (처음 한 번 "확인되지 않은 개발자" 경고가 뜨면 오른쪽 클릭 → 열기)
- **Windows**: `start-053meta.bat` 더블클릭

처음에는 패키지를 설치(1~2분)하고, 서버를 띄운 뒤 Chrome에서 http://localhost:5173/admin 을 엽니다. 끄려면 열린 터미널 창에서 Ctrl + C를 누르거나 창을 닫으세요.

### 터미널로 실행

```bash
npm install
```

```bash
npm run dev
```

브라우저까지 자동으로 열려면 `npm run dev:open` (기본 브라우저로 `/admin`을 엽니다. Chrome을 지정하려면 macOS는 `BROWSER="google chrome" npm run dev:open`, Windows는 `set BROWSER=chrome` 뒤 실행).

- 운영자 콘솔: http://localhost:5173/admin
- 광고주 요청 폼: http://localhost:5173/apply
- 처음 실행하면 가상의 샘플 데이터(광고주 9곳, 인플루언서 96명, 캠페인 3개 등)가 들어갑니다. 샘플은 화면에 "샘플"로 표시됩니다.

운영 실행(빌드된 화면을 API 서버가 함께 제공):

```bash
npm run build
```

```bash
npm start
```

환경 변수는 [.env.example](.env.example)과 [docs/HANDOVER.md](docs/HANDOVER.md)의 표를 참고하세요. 주요 항목:

| 변수 | 설명 |
| --- | --- |
| `ADMIN_PASSWORD` | 운영자 콘솔 비밀번호. 비우면 **데모 모드(인증 없음)** — 화면 상단에 "인증 없음"이 표시되고, 이 컴퓨터(`127.0.0.1`)에서만 접속을 받으며, 메일은 데모 발송만 합니다. `NODE_ENV=production`에서는 비밀번호가 없으면 서버가 시작하지 않습니다. 비밀번호를 바꾸면 기존 로그인 세션이 모두 무효가 됩니다. |
| `SESSION_SECRET` | 세션 서명 키. 운영에서는 긴 임의 문자열로 고정하세요(비우면 재시작할 때마다 로그인이 풀림). |
| `HOST` | 접속을 받을 주소. 기본은 비밀번호가 있으면 `0.0.0.0`, 없으면 `127.0.0.1`. |
| `TRUST_PROXY` | Nginx 같은 리버스 프록시 뒤에서만 `true` (그때만 `X-Forwarded-For`를 믿음). |
| `MAIL_MODE` / `SMTP_*` / `MAIL_FROM` | 기본 `demo`(발송 대신 `data/outbox/*.eml` 저장). `smtp` + `SMTP_HOST` + `ADMIN_PASSWORD`가 모두 있을 때만 보내기 확정한 메일을 1건씩 실제 발송합니다. 메일 본문이 회신을 안내하므로 `MAIL_FROM`은 실제로 받는 주소로 정합니다(기본 `no-reply@example.com`). 운영자 화면(설정 › 연동 상태 › 메일 발송 › **메일 설정 바꾸기**)에서 저장한 값이 있으면 그 값이 환경 변수보다 먼저 쓰입니다(아래 '설정 화면에서 바꾸는 값'). |
| `DATABASE_PATH` / `DATA_DIR` / `BACKUP_DIR` / `BACKUP_KEEP` | SQLite 파일·데이터 폴더·백업 폴더·보관 개수 (기본 `data/`) |
| `SEED_SAMPLE_DATA` | **새 DB를 처음 만들 때만** 샘플 데이터를 넣을지 (비우면 로컬 개발만 `true`, Vercel·`NODE_ENV=production`은 `false`. 운영은 `false`로 명시) |

보안 기본값: 운영자 API는 같은 출처에서 온 요청만 받습니다(다른 사이트에서 보낸 요청은 차단), JSON 본문 크기 제한, 로그인 시도 제한, 화면에 CSP·클릭재킹 방지 머리글. 자세한 배포 방법(HTTPS·리버스 프록시)은 [docs/HANDOVER.md](docs/HANDOVER.md)를 보세요.

## 명령어

| 명령 | 설명 |
| --- | --- |
| `npm run dev` | API(8787) + 화면(5173) 개발 서버 |
| `npm run dev:open` | 위와 같고, 브라우저로 운영자 콘솔(`/admin`)을 자동으로 엶 |
| `npm run build` / `npm start` | 화면 빌드 / 운영 서버 실행 |
| `npm test` | API·서비스 테스트 (Vitest 363건 + 건너뜀 5건, 메모리 DB) |
| `npm run test:e2e` | 브라우저 e2e 테스트 (Playwright 126건 — 데스크톱·모바일, 검수 기준 자동 점검 포함, API+화면 개발 서버를 임시 DB로 띄움). 빌드본으로 돌리려면 `npm run build` 뒤 `E2E_DIST=1 npm run test:e2e` |
| `npm run typecheck` | TypeScript 검사 |
| `npm run backup` | 백업 파일 생성 (`data/backups/`) |
| `npm run restore -- <파일> --yes` | 백업에서 복원 (복원 전 자동 백업) |
| `npm run db:seed` / `npm run db:reset -- --yes` | 샘플 데이터 넣기 / DB 초기화 |

Docker로 실행:

```bash
docker build -t 053meta .
```

```bash
docker run -p 8787:8787 -v 053meta-data:/app/data -e ADMIN_PASSWORD=change-me -e SESSION_SECRET=긴-임의-문자열 -e SEED_SAMPLE_DATA=false 053meta
```

이미지는 `NODE_ENV=production`이라 `ADMIN_PASSWORD` 없이는 시작하지 않습니다.

## 구성

```text
server/            Hono API + node:sqlite
  services/        요청·캠페인·자동화·메일·성과·백업 도메인 로직 (상태 전이·활동 기록)
  routes/          /api/* (공개), /api/admin/* (운영자)
shared/            서버·화면 공용 상수(상태·라벨), 입력 검증(zod), 응답 타입
src/               React 19 + React Router + TanStack Query + Tailwind CSS v4
  features/        화면별 폴더 (requests, influencers, campaigns, automation, emails, performance, backup …)
  components/      공통 UI (simfle 테마)
public/assets/illustrations/  브랜드 일러스트 (Higgsfield, WebP)
public/fonts/                 자체 호스팅 글꼴 (Plex 분할 woff2, Spoqa, 브랜드 줄 부분 글꼴)
docs/brand/                   simfle 브랜드 묶음 원본
docs/              인계·백업 절차, 디자인 레퍼런스, Higgsfield 자산 문서
tests/             api/ (Vitest), e2e/ (Playwright)
```

- 모든 상태 변화는 트랜잭션으로 처리하고 활동 기록(누가·언제·무엇)을 남깁니다.
- 오류는 `{ error: { code, message, fields } }` 형식이며 `message`는 화면에 그대로 보여 주는 한국어 문장입니다.

## 문서

- [docs/SPEC.md](docs/SPEC.md) — 과업·기능명세 053-F01~F07 검수 기준과 구현·테스트 대응표
- [docs/guide/README.md](docs/guide/README.md) — 사용설명서(운영자·광고주·인플루언서) 원고와 PDF 만들기
- [docs/SIMFLE_UI.md](docs/SIMFLE_UI.md) — simfle 화면 가이드(브랜드 UI v1)
- [docs/brand/README.md](docs/brand/README.md) — 브랜드 묶음(로고·아이콘·토큰·글꼴)
- [docs/DESIGN.md](docs/DESIGN.md) — Figma 레퍼런스 3종과 화면 대응, 메뉴 구조
- [docs/HIGGSFIELD.md](docs/HIGGSFIELD.md) — 브랜드 일러스트 생성 방법과 다시 만들기
- [docs/DEPLOY.md](docs/DEPLOY.md) — Vercel 배포 (환경 변수, Postgres, 백업, 비용, 한계)
- [docs/HANDOVER.md](docs/HANDOVER.md) — 인계 최소안 (Vercel 운영 구조, 로컬·Docker 실행, 환경 변수, 데모 전환 조건, 인계 체크리스트)
- [docs/TRANSFER.md](docs/TRANSFER.md) — 소유 이전과 실사용 전환 (배포 버튼으로 소유자 계정에 새 배포·Neon·도메인 가져오기, 인계 스크립트 `npm run handover:*`)
- [docs/BACKUP_RESTORE.md](docs/BACKUP_RESTORE.md) — 백업·복원 절차

## 설정 화면에서 바꾸는 값

서버를 다시 배포하지 않고 운영자 화면에서 바꾸는 값입니다. DB의 `app_meta`에 저장되며 백업 파일에는 들어가지 않습니다(복원해도 그대로 남음).

| 값 | 화면 | 저장과 적용 |
| --- | --- | --- |
| 메일 발송 방식·발신 주소·SMTP 서버·계정 | 설정 › 연동 상태 › 메일 발송 › **메일 설정 바꾸기** | 저장하면 바로 적용(다른 서버 인스턴스는 10초 안에). 값이 있으면 `MAIL_MODE`·`SMTP_*`·`MAIL_FROM*` 환경 변수보다 먼저 쓰고, **환경 변수 값으로 되돌리기**로 지우면 환경 변수 값으로 돌아갑니다. SMTP 비밀번호는 `SESSION_SECRET`으로 만든 키로 암호화해 저장하고 화면·API에 다시 내보내지 않습니다. `SESSION_SECRET`을 바꾸면 비밀번호를 다시 넣어야 합니다. 실제 발송은 지금처럼 `ADMIN_PASSWORD`가 있을 때만 켜집니다. **테스트 메일**은 저장된 SMTP로 1통을 보냅니다(10분에 5번). |
| 개인정보처리방침 값(보호책임자·시행일·무료 분석 기록 보관 기간·처리 위탁·국외 이전) | 설정 › 개인정보처리방침 | 저장하면 `/privacy`에 바로 보입니다. 비운 칸은 '확정 시 교체 예정'으로 보입니다. |

API: `GET·PUT·DELETE /api/admin/settings/mail`, `POST /api/admin/settings/mail/test`, `GET·PUT /api/admin/settings/privacy`, `GET /api/public/privacy`. 저장·테스트 발송은 활동 기록(대상 '설정')에 남고, 계정·비밀번호 값은 남기지 않습니다.
