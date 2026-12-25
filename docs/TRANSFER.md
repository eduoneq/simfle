# 소유 이전과 실사용 전환 — simfle

서비스 소유자가 자기 계정(GitHub·Vercel·Neon)에 simfle을 **새로 배포**하고, 운영 도메인을 그 프로젝트로 가져오는 기술 절차입니다. 개발 계정의 Vercel 프로젝트·DB는 넘기지 않습니다. 새 사이트는 샘플 데이터·데모 계정 없이 빈 DB로 시작합니다.
배포 설정의 뜻은 [DEPLOY.md](./DEPLOY.md), 운영 구조와 인계 체크리스트는 [HANDOVER.md](./HANDOVER.md), 백업 파일 형식은 [BACKUP_RESTORE.md](./BACKUP_RESTORE.md)를 봅니다.
소유자에게는 화면 단위로 따라 하는 HTML 안내서를 따로 전달합니다. 이 문서는 그 안내서의 기술 근거입니다.
외부 서비스의 화면 이름·한도는 2026-12-25에 각 서비스 공식 문서로 확인한 값입니다. 화면은 바뀔 수 있으므로 실행 직전에 링크(10장)에서 한 번 더 확인합니다.

---

## 1. 전과 후

```text
 지금(개발 계정)                                   이전 후(소유자 계정)
 ┌───────────────────────────┐   1커밋 사본을      ┌──────────────────────────────────┐
 │ GitHub  개발사 조직 저장소 │   잠시 공개 → 복제  │ GitHub  소유자 비공개 저장소       │
 │ (작업 이력 포함)           │ ──────────────────▶ │ (배포 버튼이 새로 만듦, 이력 없음)  │
 └───────────────────────────┘                     └───────────────┬──────────────────┘
 ┌───────────────────────────┐                     ┌───────────────▼──────────────────┐
 │ Vercel  개발사 팀 프로젝트 │   넘기지 않음       │ Vercel  소유자 Pro 팀 새 프로젝트  │
 │ (도메인 보유)              │   도메인만 가져감   │ 환경 변수는 배포 버튼 화면에서 입력 │
 └─────────────┬─────────────┘   (_vercel TXT)     └───────────────┬──────────────────┘
               │                                                   │ DATABASE_URL (Neon이 자동 입력)
 ┌─────────────▼─────────────┐                     ┌───────────────▼──────────────────┐
 │ Postgres  샘플 + 시험 기록 │   옮기지 않음       │ Neon  소유자 팀의 Marketplace DB   │
 └───────────────────────────┘                     │ 빈 DB로 시작(샘플·데모 계정 없음)  │
                                                   └──────────────────────────────────┘
 DNS(후이즈): A·CNAME은 그대로(Vercel). 도메인을 가져올 때 _vercel TXT 1줄 추가. MX·SPF는 손대지 않음
```

## 2. 필요한 계정과 조건

| 서비스 | 조건 | 이유 |
| --- | --- | --- |
| GitHub | 소유자 계정. 배포 버튼이 이 계정에 **비공개** 저장소를 새로 만듭니다 | 비공개면 코드가 소유자와 초대한 사람에게만 보입니다 |
| Vercel | 소유자의 **Pro** 팀(이 서비스 전용 팀 권장) | Hobby 플랜은 약관상 개인·비상업 용도입니다. Pro에서는 커밋 작성자가 팀 멤버여야 자동 배포됩니다(아니면 Owner 승인 대기) |
| Neon | 배포 버튼 화면에서 Vercel Marketplace로 만듭니다. 결제는 Vercel 청구서로 합쳐집니다 | 소유자 팀 안에서 만들어지므로 따로 옮길 일이 없습니다. `DATABASE_URL`(풀러)·`DATABASE_URL_UNPOOLED`(direct)가 자동으로 들어갑니다 |
| 도메인 DNS | 후이즈 계정에서 '네임서버 고급설정'(DNS 레코드)을 바꿀 수 있어야 합니다 | 다른 Vercel 팀이 쓰던 도메인을 가져오려면 `_vercel` TXT로 소유를 증명합니다 |

## 3. 배포 버튼

배포 버튼은 `https://vercel.com/new/clone`에 아래 값을 붙인 주소입니다. 원본 저장소는 공개여야 복제할 수 있으므로, 개발사가 이 저장소의 1커밋 사본(`npm run handover:export`)을 잠시 공개 저장소로 올리고, 소유자 배포가 끝나면 지웁니다.

| 값 | 내용 |
| --- | --- |
| `repository-url` | 공개 사본 저장소 주소 |
| `project-name`, `repository-name` | `simfle` |
| `env` | `ADMIN_PASSWORD,SESSION_SECRET,CRON_SECRET,ANALYZE_IP_SALT,PUBLIC_BASE_URL,SEED_SAMPLE_DATA` |
| `envDefaults` | `{"PUBLIC_BASE_URL":"https://simfle.ai","SEED_SAMPLE_DATA":"false"}` (비밀이 아닌 값만) |
| `products` | `[{"type":"integration","protocol":"storage","productSlug":"neon","integrationSlug":"neon"}]` — Neon DB를 만들고 프로젝트에 연결 |

비밀값(`ADMIN_PASSWORD`·`SESSION_SECRET`·`CRON_SECRET`·`ANALYZE_IP_SALT`)은 주소에 넣지 않습니다. 주소는 브라우저 기록에 남기 때문입니다. 안내서가 소유자 브라우저 안에서 무작위 값(`crypto.getRandomValues`)을 만들고, 소유자가 배포 화면의 칸에 붙여 넣습니다.

## 4. 순서

### 4.1 Pro 팀

Vercel 가입(GitHub로 로그인) → 새 팀을 Pro로 만듭니다. 배포 버튼 화면에서 이 팀을 고릅니다.

### 4.2 배포

1. 배포 버튼 → Git 저장소 만들기(GitHub, 이름 `simfle`, 비공개).
2. Neon: 지역 미국 동부(Washington, D.C. / N. Virginia), 요금제 Free. 함수 기본 지역(`iad1`)과 같은 곳에 두어 왕복 지연을 줄입니다.
3. 환경 변수 6칸 입력 → Deploy.
4. 빌드가 끝나면 첫 요청 때 마이그레이션이 적용됩니다. `SEED_SAMPLE_DATA=false`라 샘플·데모 계정을 넣지 않습니다(함수 로그 `seed_state=disabled`).

### 4.3 첫 확인과 운영자 계정

1. `https://<프로젝트>.vercel.app/admin`에 `ADMIN_PASSWORD`로 로그인 → 설정 › 연동 상태의 **데이터** 줄에 샘플이 없는지 봅니다.
2. 설정 › 광고주 계정 › 운영자 계정에서 운영자마다 이메일 계정을 만듭니다. 공용 비밀번호(`ADMIN_PASSWORD`)는 비상용입니다.

### 4.4 도메인 가져오기

| 도메인 | 새 프로젝트 설정 |
| --- | --- |
| `simfle.ai` | 기본 도메인 |
| `www.simfle.ai`, `simfle.kr`, `www.simfle.kr` | Redirect to `simfle.ai` (308) |

1. Settings › Domains › Add에서 `simfle.ai`를 넣으면, 다른 팀이 쓰는 도메인이라 소유 확인을 요구하며 `_vercel` TXT 값(`vc-domain-verify=…`)을 보여 줍니다.
2. 후이즈 › 도메인 › 네임서버 고급설정(DNS 레코드 관리)에서 TXT를 추가합니다: 호스트 `_vercel`, 값은 화면에 나온 그대로.
3. Vercel에서 Verify를 누르면 도메인이 새 프로젝트로 옮겨지고, 개발사 프로젝트에서는 빠집니다. A·CNAME이 이미 Vercel을 가리키므로 레코드를 바꾸지 않아도 바로 새 사이트로 연결됩니다.
4. `simfle.kr`은 별도 도메인이라 같은 방법으로 TXT를 한 번 더 넣습니다. `www`는 루트 확인 뒤 바로 추가됩니다.
5. 도메인 옆에 'Invalid Configuration'이 뜨면 화면에 나온 권장 레코드(A 또는 CNAME)로 후이즈 값을 바꿉니다. **MX 3줄(whoisworks)과 SPF TXT는 바꾸지 않습니다.** 바꾸기 전에 레코드 목록을 캡처해 둡니다.
6. 인증서는 Vercel이 자동으로 발급합니다. CAA 레코드가 있으면 `letsencrypt.org`를 허용해야 합니다.

`simfle.co.kr`·`www.simfle.co.kr`은 이 서비스가 쓰지 않는 도메인이므로 새 프로젝트에 넣지 않습니다.

### 4.5 실사용 설정(운영자 화면)

| 할 일 | 화면 |
| --- | --- |
| 메일 발송: 값 저장 → 테스트 메일 → 발송 방식 'SMTP 실제 발송' | 설정 › 연동 상태 › 메일 발송 › 메일 설정 바꾸기 |
| 개인정보처리방침 빈 칸(보호책임자·시행일·보관 기간·위탁·국외 이전) | 설정 › 개인정보처리방침 |
| 광고주 초대(초대 링크 7일) | 설정 › 광고주 계정 |
| 광고 시트 가져오기(무료 분석 데이터) | 운영자 화면의 시트 가져오기 |
| 첫 백업 만들고 내려받기 | 설정 › 백업·복원 |

국외 이전 칸에는 처리 장소(미국 — 함수 `iad1`, Neon 미국 동부)와 서비스 제공 회사(Vercel, Neon) 및 그 회사의 소재국(미국)을 적습니다. 처리 위탁 칸에는 호스팅·DB 회사와 함께 유지보수 수탁자(운영자 화면·코드에 접근하는 개발사)를 적습니다.

SMTP 서버의 TLS 조건은 넣기 전에 확인할 수 있습니다: `openssl s_client -starttls smtp -connect <SMTP 호스트>:587 -crlf </dev/null 2>&1 | grep -E "CONNECTED|Verify return|Server Temp Key|Protocol"`. `Server Temp Key`가 1024비트 DH이면 Node TLS가 연결을 거부할 수 있습니다.

### 4.6 점검

```bash
npm run handover:verify -- https://simfle.ai --redirect-from www.simfle.ai,simfle.kr,www.simfle.kr
```

개인정보처리방침 빈 칸까지 채우면 FAIL 0이어야 합니다. 다음 날 Vercel › Cron Jobs에서 `/api/cron/fulfillment` 실행 기록(200)을 봅니다. 1주 뒤 Vercel › Storage(Neon) 사용량에서 컴퓨트 시간(CU-hours)을 보고 Free 한도와 비교합니다.

### 4.7 개발 계정 정리

소유자 배포와 도메인 이동이 끝나면 개발사가 합니다.

1. 배포 버튼용 공개 사본 저장소를 지웁니다.
2. 개발사 Vercel 프로젝트와 그 DB를 지웁니다. 도메인이 빠진 뒤에도 `*.vercel.app` 주소로는 옛 사이트가 열리기 때문입니다.
3. 개발사 쪽에 남은 사본(`~/handover` 등)을 지우고, 개발사 저장소는 보관(archive) 처리합니다.

## 5. DB 연결 — 풀러 주소

Marketplace Neon은 `DATABASE_URL`에 풀러(PgBouncer 트랜잭션 모드) 주소를 넣습니다. 이 앱은 그 주소로 동작합니다.

- DB 워커(`server/pg-worker.mjs`)는 `prepare: false`로 이름 붙은 준비 문장을 쓰지 않습니다.
- 부팅 잠금은 트랜잭션 단위 `pg_advisory_xact_lock`만 씁니다(`server/pg-db.ts`). 세션 잠금은 쓰지 않습니다.
- 2026-12-25 시험: Postgres 17 + PgBouncer(`pool_mode = transaction`)에서 빈 DB 인스턴스 3개 동시 부팅, 운영자 로그인·계정 추가·중지, 다른 인스턴스에서 조회, 데모 로그인 401, 샘플 DB 백업 → 미리 보기 → 복원(다문장 트랜잭션) 200, 운영자 GET 500 0건.

direct 주소가 필요하면 같은 통합이 넣는 `DATABASE_URL_UNPOOLED`를 `DATABASE_URL` 값으로 바꿔 넣습니다.

## 6. 자료 이관(이번 전환에서는 하지 않음)

옛 DB의 자료는 옮기지 않고 새로 시작합니다. 나중에 옛 백업에서 실제 자료만 옮겨야 하면, `npm run handover:strip`으로 샘플·데모 계정을 걷어 낸 백업 JSON을 만든 뒤 새 사이트 `/admin/backup`에서 복원합니다. 복원은 `admin_accounts`를 포함한 업무 테이블 전체를 지우고 다시 넣으므로, 운영자 계정은 복원 뒤에 만듭니다. 걷어 내는 규칙은 `scripts/handover/strip-samples.ts` 머리 주석과 `tests/api/handover-strip.test.ts`에 있습니다.

## 7. 되돌리기

| 단계 | 되돌리는 방법 |
| --- | --- |
| 배포(4.2) | 새 프로젝트를 지우면 됩니다. 도메인을 옮기기 전에는 운영 사이트에 영향이 없습니다 |
| 도메인(4.4) | 개발사 프로젝트가 남아 있으면 그 팀에서 같은 TXT 방식으로 다시 가져갑니다. 4.7 정리 전까지만 가능합니다 |
| DNS 레코드 | 캡처해 둔 레코드로 되돌림. TTL(지금 3600초)만큼 반영이 늦을 수 있음 |

## 8. 이전 뒤 유지보수 흐름

- 변경은 유지보수 담당이 소유자 저장소에 브랜치·PR로 올리고, 미리보기(Preview)에서 확인합니다. 첫 미리보기 전에 Neon 통합 설정에서 Preview가 운영 DB와 다른 branch를 쓰도록 나눕니다(나누지 않으면 미리보기가 운영 DB에 씁니다).
- 기본 브랜치에 머지하면 운영 배포가 자동으로 만들어집니다. Pro 팀에서는 커밋 작성자가 팀 멤버가 아니면 배포가 Owner 승인 대기로 멈춥니다.
- 유지보수 담당의 Vercel 역할은 Developer면 충분합니다. Developer는 미리보기·머지 배포는 할 수 있고, Production 환경 변수와 팀 설정은 바꿀 수 없습니다. GitHub에는 협업자(Write)로 초대합니다.
- GitHub Free의 비공개 저장소에는 브랜치 보호 규칙이 없어, 쓰기 권한이 있으면 기본 브랜치에 바로 머지할 수 있습니다. 머지 전 소유자 확인은 합의한 절차로 지킵니다.
- 배포 전 `/admin/backup`에서 백업을 남깁니다. DB 구조 변경은 배포 되돌리기로 되돌려지지 않습니다.
- 값을 만든 사람이 바뀌면 `SESSION_SECRET`·`CRON_SECRET`을 새로 만들어 교체합니다. `SESSION_SECRET`을 바꾸면 모든 로그인이 풀리고, 화면에 저장한 SMTP 비밀번호와 채널 토큰은 다시 넣어야 합니다.

## 9. 남는 제약과 인계 스크립트

- 캠페인 자동화는 데모 어댑터(`demo://`)입니다([HANDOVER.md 6장](./HANDOVER.md#6-데모로-표시된-기능과-실제-연동-전환-조건)).
- 첫 페이지 무료 분석의 대기 화면은 '예시' 표시가 붙은 고정 예시 결과(`src/features/landing/LandingPage.tsx`의 `EXAMPLE`)를 보여 줍니다. 공유 미리보기 이미지(`public/og/simfle-og.png`)에도 같은 예시 수치가 있습니다.
- 모든 화면이 `noindex`입니다(`index.html`). 검색 노출은 소유자가 정합니다.
- 요청 제한은 함수 인스턴스 메모리 기준입니다([DEPLOY.md 8장](./DEPLOY.md#8-알려진-한계)).

| 명령 | 하는 일 |
| --- | --- |
| `[HANDOVER_AUTHOR="이름 <메일>"] npm run handover:export -- <출력폴더> [기준 ref]` | 기준 ref의 추적 파일로 새 저장소(커밋 1개)를 만듭니다. 개발 도구용 지침·설정 파일을 빼고, `.env*`·비밀 의심 문자열이 있으면 중단합니다. push는 하지 않습니다 |
| `npm run handover:secrets -- <저장소 밖 파일> [--owner-enters-keys]` | 새 비밀값을 dotenv 형식 파일(권한 600)에 씁니다. 화면에는 값을 찍지 않습니다 |
| `npm run handover:strip -- <입력.json> <출력.json> [--dry-run]` | 백업 JSON에서 샘플 데이터와 데모 계정만 걷어 냅니다(6장) |
| `npm run handover:verify -- <기준 URL> [--redirect-from a,b,c]` | 운영 주소를 바깥에서 점검해 PASS/FAIL/INFO 표를 냅니다. FAIL이 있으면 종료 코드 1 |

`handover:verify` 검사 항목: `/api/meta`(`setup_needed`·`demo_logins` 빈 배열, `demo_auth=false`), 정적 화면 보안 머리글 4종, 공개 화면 4개 200, 개인정보처리방침 빈 칸 수(`/api/public/privacy`), 리다이렉트 도메인 301/308, 인증서 만료일, 데모 광고주·인플루언서 로그인 거부(각 1회 시도), 크론 무인증 호출 거부, `noindex` 여부(정보).

## 10. 근거 문서

- Vercel: [Deploy Button](https://vercel.com/docs/deploy-button) · [Deploy Button source 값](https://vercel.com/docs/deploy-button/source) · [Deploy Button 환경 변수](https://vercel.com/docs/deploy-button/environment-variables) · [Deploy Button 통합](https://vercel.com/docs/deploy-button/integrations) · [Claim domain ownership](https://vercel.com/docs/domains/working-with-domains/claim-domain-ownership) · [Domain linked to another account](https://vercel.com/kb/guide/domain-linked-to-another-account) · [Add a domain](https://vercel.com/docs/domains/working-with-domains/add-a-domain) · [Access roles](https://vercel.com/docs/rbac/access-roles) · [Pro plan](https://vercel.com/docs/plans/pro) · [Terms](https://vercel.com/legal/terms)
- Neon: [Vercel-Managed Integration](https://neon.com/docs/guides/vercel-managed-integration) · [Connection pooling](https://neon.com/docs/connect/connection-pooling) · [Free plan limits](https://neon.com/faqs/free-plan-limits-and-quotas)
- GitHub: [Repository visibility](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility) · [Inviting collaborators](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/repository-access-and-collaboration/inviting-collaborators-to-a-personal-repository)
- 후이즈: [네임서버 고급설정·DNS 레코드 관리](https://domain.whois.co.kr/ns_service/index.php)
