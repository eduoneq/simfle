# simfle 화면 가이드 (브랜드 UI v1)

simfle 첫 페이지와 세 콘솔(운영자·광고주·인플루언서)이 같은 규칙으로 보이도록 정한 값과 부품입니다.
원본 브랜드 묶음은 [`docs/brand/`](./brand/README.md)(로고·아이콘·토큰·글꼴 안내), 코드의 토큰은 [`src/index.css`](../src/index.css)입니다.

```text
┌──────────────────────── docs/brand (원본) ────────────────────────┐
│ logo/svg · icons · tokens/simfle-tokens.{css,json} · fonts 안내    │
└──────────────┬─────────────────────────────────────┬──────────────┘
               │ 같은 값                              │ 파일 복사
┌──────────────▼──────────────┐        ┌─────────────▼──────────────┐
│ src/index.css               │        │ public/                     │
│  --sf-* 브랜드·콘솔·상태 색  │        │  favicon.svg · icons/*      │
│  --sf-ease / --sf-dur-* 모션 │        │  brand/*.svg · site.webmanifest│
│  sf-press / sf-rise … 유틸   │        │  assets/illustrations/*.webp │
└──────────────┬──────────────┘        └─────────────────────────────┘
               │ Tailwind 이름(bg-brand-600, bg-sf-ink, text-ink-2 …)
┌──────────────▼───────────────────────────────────────────────────┐
│ src/components/ui  (button · motion · feedback · surface · form)  │
│ src/components/layout (Logo · AdminLayout · PublicLayout)         │
└──────────────┬───────────────────────────────────────────────────┘
               ▼
        src/features/* 화면
```

| 이 문서의 말 | 일상 비유 |
| --- | --- |
| 토큰(token) — 색·시간 같은 값에 붙인 이름 | 페인트 통에 붙인 색 번호표 |
| 유틸리티(utility) — 토큰을 쓰는 짧은 클래스 | 자주 쓰는 도장 |
| 부품(component) — 버튼·빈 상태 같은 화면 조각 | 조립식 가구의 규격 부품 |

## 1. 원칙

- 한 화면에 주 버튼 1개, 보이는 입력 7칸 이하, 같은 말은 언제나 같은 뜻.
- 새로 만들기보다 숨기고, 합치고, 이름을 고칩니다. 기능·데이터 키(DB 값)는 그대로 두고 화면 라벨만 바꿉니다.
- 실제로 동작하는 것만 완료처럼 보입니다. 외부 연동이 없으면 `연동 필요`, 가상의 데이터면 `샘플`, 첫 페이지 설명용이면 `예시`.
- 장식으로 화면을 채우지 않습니다. 색과 움직임은 의미가 있는 한두 곳(진행 막대, 할 일, 분석 대화)에만.

## 2. 색

| 쓰는 곳 | 토큰 | 값 | Tailwind |
| --- | --- | --- | --- |
| 로고·첫 페이지 글자·주 버튼 | `--sf-brand-ink` | #0F0F10 | `bg-sf-ink` `text-sf-ink` |
| 형광펜 강조(바탕만) | `--sf-brand-lime` | #C8F031 | `bg-sf-lime` (`bg-sf-accent`와 같음) |
| 첫 페이지 본문·보조·흐림·선·연한 바탕 | `--sf-neutral-*` | #3A3A3A · #5C5C5C · #D2D2CE · #E4E4E0 · #F4F4F1 | `text-sf-body` `text-sf-sub` `text-sf-dim` `border-sf-line` `bg-sf-soft` |
| 콘솔 진행 막대·선택 표시(글자 없는 면) | `--sf-console-action` | #006FFF | `bg-brand-500` `bg-stage` |
| 콘솔 주 버튼·숫자 방울·선택 탭(흰 글자가 올라가는 면) | `--sf-console-action-hover` | #0060E0 | `bg-brand-600` — 흰 글자 대비 5.6:1(#006FFF는 4.45:1로 AA 미달) |
| 콘솔 주 버튼 누름·마우스 올림 | — | #0050BD | `bg-brand-700` |
| 콘솔 선택된 행·옅은 강조 | `--sf-console-action-subtle` | #E1F1FF | `bg-brand-50` |
| 글 속 링크 | `--sf-console-link` | #0066CC | `text-link` |
| 콘솔 사이드바 | `--sf-console-panel` | #0B1335 | `bg-panel` |
| 콘솔 바탕 | `--sf-console-surface` | #F4F9FF | `bg-surface` |
| 완료·주의·실패·데모 | `--sf-status-*` | #047857 · #B45309 · #BE123C · #7C3AED | `text-status-success` 등, 배지는 `Badge tone`. 데모·샘플 배지는 보라(`DemoBadge`) — 주의·대기(주황)와 겹치지 않게 |

- 첫 페이지·블로그·아이콘·메일 머리글: Ink + Lime. 로그인 후 세 콘솔: 053-meta 배색을 유지하고 행동 색만 Blue(11/24 결정).
- 라임은 바탕·형광펜에만 씁니다. 흰 바탕 위 라임 글자는 읽히지 않아 쓰지 않습니다. 라임 위 글자는 항상 Ink.
- 강조 색은 화면당 한두 곳(주 버튼, 선택, 가장 중요한 숫자). 나머지는 무채색.
- 쓰지 않음: 색에서 색으로 넘어가는 그라데이션, 글자 그라데이션, 발광(glow), 유리 효과(`backdrop-blur`), 보라-시안 조합, 색 그림자, 이름 해시로 칠하는 무지개 아바타.
  의도된 예외(첫 페이지 원본 소스의 표현): `.sf-mark` 형광펜 띠(단색 띠를 그리는 방식), 잠긴 결과 줄의 흐림(`blur-[7px]`, 가린 데이터라는 표시), 단어 등장의 짧은 흐림(`sf-in`, 4px).
- 보조 글자(`text-ink-3`)는 흰 바탕에서 4.5:1 이상이 되도록 #6B7280으로 맞췄습니다.

## 3. 글꼴

| 쓰는 곳 | 글꼴 | Tailwind |
| --- | --- | --- |
| 로고·숫자 강조(첫 페이지) | IBM Plex Mono 500, 자간 -0.02em | `font-plexmono` |
| 첫 페이지·블로그 | IBM Plex Sans KR 400·500·700 | `font-plex` |
| 콘솔 | Spoqa Han Sans Neo 400·500·700 | 기본(`font-sans`) |

- 글꼴 파일은 저장소에 담아 같은 주소에서 받습니다. 보안 정책(CSP `font-src 'self'`, `style-src 'self'`)이 Google Fonts를 막기 때문입니다.
  - Plex: `public/fonts/plex/*.woff2` + `src/styles/plex-fonts.css` (IBM 공식 npm `@ibm/plex-sans-kr` 1.1.0 · `@ibm/plex-mono` 2.5.0의 분할 woff2, 쓰는 굵기만).
  - 첫 페이지 브랜드 줄: `public/fonts/brand-rows/*.woff2` + `src/styles/brand-row-fonts.css` (브랜드 이름 글자만 담은 부분 글꼴). 브랜드 목록을 바꾸면 `python3 scripts/fonts/brand_rows.py`로 다시 받습니다.
- 숫자는 표·카드에서 `tabular`(고정폭 숫자). 한 화면의 숫자 형식은 하나(천 단위 쉼표, 원·% 단위 위치 동일).
- 12px 미만 글자는 쓰지 않습니다(모바일 미리보기 포함). 작은 글자에 음수 자간 금지.
- 굵기 800·900, 기울임 강조, 영문 대문자 라벨(넓은 자간) 쓰지 않음.

## 4. 간격·모서리·그림자

- 4px 격자(4·8·12·16·20·24·32·40·48·64). 한 목록의 행 높이·간격은 하나로.
- 모서리(브랜드 묶음 radius sm·md·lg): 작은 버튼·배지·작은 입력 8(`rounded-lg`) · 버튼·입력 14(`rounded-xl`) · 카드·패널 18(`rounded-2xl`). 안쪽 모서리 = 바깥 모서리 − 안쪽 여백, 4 아래로는 내리지 않음.
- 그림자: 카드 `shadow-card`(아주 옅게), 떠 있는 것(메뉴·서랍·모달) `shadow-pop`, 채운 버튼·테두리 버튼 `shadow-sm`(옅은 무채색). 그 밖의 그림자 추가 금지.
- 머리글·고정 바는 단색 흰 바탕 + 아래 선. 반투명·흐림 쓰지 않음.

## 5. 모션

성격은 "차분함": 튀는 스프링 없이 ease-out 하나. 값은 `src/index.css`의 토큰만 씁니다.

| 상황 | 시간 | 곡선 | 쓰는 것 |
| --- | --- | --- | --- |
| 누름 반응(0.97배) | 120ms | `--sf-ease-out` | `sf-press` (모든 `Button` 기본) |
| 마우스 올림·색 바뀜 | 180ms | `--sf-ease-out` | `transition-colors` (Tailwind 기본 전환 값을 토큰으로 바꿔 둠) |
| 펼침 메뉴·팝오버·모달 | 200ms | `--sf-ease-out` | `sf-pop` |
| 화면 주 내용 등장(8px 올라오며) | 360ms, 순서당 50ms(최대 6개) | `--sf-ease-out` | `sf-rise` + `style={riseStyle(i)}` |
| 서랍·옆 패널 | 360ms, 오른쪽 끝에서 밀려 들어옴(비치지 않음) | `--sf-ease-out` | `sf-sheet` (`Drawer` 기본, 첫 포커스는 패널) |
| 진행 막대·게이지 채우기 | 900ms, 막대당 60ms | `--sf-ease-out` | `sf-fill` (scaleX, 너비는 그대로) |
| 숫자 올라감 | 900ms | ease-out | `<CountUp value={n} />` |
| 상태 이름·숫자 바뀜 | 180ms | `--sf-ease-out` | `<Swap value={key}>…</Swap>` |
| 처리 중(분석·읽기·업로드·실행·보내기) | 반복, 막대마다 0.8~1.2초 | ease-in-out | `<Waveform />`, `Button loading` |
| 방금 끝남 | 체크 그리기 360ms, 1.6초 표시 | `--sf-ease-out` | `Button success` + `useFlash()` |
| 실패 흔들림(한 번) | 360ms | `--sf-ease-out` | `sf-shake` |
| 불러오는 동안 자리 | 1.4초 숨쉬기 | ease-in-out | `LoadingBlock`, `Skeleton` |
| 첫 페이지 단어 등장 | 150ms 뒤 단어마다 60ms, 각 360ms | `--sf-ease-out` | `sf-in` (`Words`) |
| 첫 페이지 숫자 굴림 | 900ms, 자리마다 60ms | `--sf-ease-out` | `sf-roll` (`Roll`) |
| 첫 페이지 분석 대화 '말하는 리듬' | 줄을 말하는 동안 파형 움직임, 줄 사이 420ms 가라앉음, 끝나고 1초 뒤 결과로 스크롤 | — | `LandingPage` |

- 반복 움직임은 '지금 진행 중'일 때만(파형, 불러오는 뼈대, 첫 페이지 LIVE). `animate-pulse`·`animate-ping`·`animate-spin`을 장식으로 쓰지 않습니다.
  예외: 첫 페이지 흐름 띠(브랜드 줄·후기, 원본 유지)는 '흐름 멈추기' 버튼으로 언제든 멈출 수 있고, 터치 화면에서는 처음부터 멈춰 있습니다(WCAG 2.2.2).
- `transition-all`, 카드 `hover:scale`, 시차(parallax), 떠다니는 요소, 화면마다 다른 방향에서 날아오는 등장은 쓰지 않습니다.
- width·height·top·left·margin은 움직이지 않습니다(transform·opacity만).
- 모션 줄이기(`prefers-reduced-motion`)면 전부 즉시 결과 상태로 보입니다(`src/index.css` 맨 아래 규칙).

### 파형(Waveform)

simfle이 지금 일하고 있다는 표시입니다. 음성 파형처럼 막대가 오르내리고, 일이 끝나면 낮게 가라앉아 멈춥니다.

| 자리 | 막대 수 | 색 |
| --- | --- | --- |
| 첫 페이지 분석 대화창 "읽는 중" | 24 | `tone="ink"` |
| 버튼 처리 중(`Button loading`) | 4 | 글자색 |
| 로딩 표시(`Spinner`) | 5 | `tone="brand"` |
| 시트·CSV 읽는 중, 자동화 실행 중, 메일 보내는 중 | 12~18 | `tone="brand"` |

진행 중이 아닌 곳(제목 옆, 빈 상태 등)에 장식으로 쓰지 않습니다.

## 6. 공용 부품

| 부품 | 파일 | 쓰는 법 |
| --- | --- | --- |
| `Logo` / `Wordmark` / `BrandSymbol` | `src/components/layout/Logo.tsx` | 워드마크는 SVG 윤곽선(글꼴 없이도 같은 모양). 가로 72px 이상 |
| `Button` | `src/components/ui/button.tsx` | `loading`(파형) · `success`(체크) · 누름 반응 기본 |
| `Waveform` · `CountUp` · `Swap` · `DrawCheck` · `useFlash` · `riseStyle` | `src/components/ui/motion.tsx` | 위 모션 표 |
| `LoadingBlock` · `Skeleton` · `Spinner` | `src/components/ui/feedback.tsx` | 공용 뼈대 하나(화면별 맞춤 뼈대 없음) |
| `EmptyState` | `src/components/ui/feedback.tsx` | 무엇이 없는지 한 줄 + 다음 행동 버튼 하나 + (선택) 일러스트 |
| `usePageTitle` | `src/lib/usePageTitle.ts` | 화면마다 `'{화면 이름} · simfle'` 탭 제목 |

### 일러스트

`public/assets/illustrations/*.webp` — Higgsfield로 만든 같은 계열 11장(종이·잉크·라임 한 줄). 출처는 같은 폴더 `manifest.json`, 만든 방법은 [HIGGSFIELD.md](./HIGGSFIELD.md).

| 키 | 그림 | 쓰는 곳 |
| --- | --- | --- |
| `stampSheet` | 도장 찍힌 요청서 | 요청 검토 빈 상태, 오늘 할 일 없음, 요청 폼 머리 |
| `keyTag` | 열쇠와 꼬리표 | 로그인 |
| `parcel` | 라임 테이프 상자 | 배송·제품 발송 빈 상태 |
| `envelopeCheck` | 체크된 봉투 | 메일 빈 상태 |
| `magnifierCards` | 돋보기와 프로필 카드 | 인플루언서 검색 결과 없음 |
| `paperStack` | 종이 묶음 | 백업 없음, 찾을 수 없는 화면 |
| `chartSheet` | 막대 차트 종이 | 성과 빈 상태 |
| `clipboardList` | 체크리스트 | 캠페인 없음, 할 일 끝 |
| `plugSocket` | 꽂히기 전 플러그 | 연동 필요 |
| `formDone` | 체크 배지 신청서 | 신청·요청 접수 완료 |
| `keycapRun` | 재생 키캡 | 자동화 실패 0건 |

표·차트·목록 화면에 장식으로 넣지 않습니다. 빈 상태·로그인·완료처럼 내용이 비어 있는 순간에만.

## 7. 용어 사전

서비스 이름은 언제나 소문자 `simfle`. 코드 키(DB 값)는 바꾸지 않고 라벨만 바꿉니다. 라벨 원본은 `shared/domain.ts`·`shared/fulfillment.ts` 한 곳입니다.

| 쓸 말 | 코드 키 | 쓰지 않을 말 |
| --- | --- | --- |
| 운영자 | admin | 관리자 |
| 광고주 | advertiser / client | 클라이언트, 고객사 혼용 |
| 인플루언서 | influencer | 크리에이터(사람을 가리킬 때) |
| 채널 | channel | 계정, SNS |
| 캠페인 요청 (검토 중 · 수락 · 반려) | request | 의뢰, 요청서 / 승인·거절 |
| 캠페인 (모집 중 · 진행 중 · 일시중지 · 완료) | campaign | 보류 |
| 참여자 / 선정 전은 신청자 | participant | 지원자 |
| 참여 단계: 신청 → 선정 → 계약 → 제품 발송 → 콘텐츠 검수 → 게시 확인 → 완료 (+ 중단) | stage | 승인 · 콘텐츠확인 · 업로드확인 · 정산완료 |
| 게시물 / 게시 확인 | post / post_verified | 업로드, 포스팅 |
| 배송 (주소 대기 · 발송 준비 · 발송됨 · 배송 중 · 배송 완료 · 취소 · 반송) | shipment | 발송(제품에 대해) |
| 게시물 검수 (제출됨 · 자동 확인 통과 · 자동 확인 실패 · 게시 확인 · 반려) | post status | 승인(게시물에 대해) |
| 송장번호 | tracking_no | 운송장 |
| 채널 아이디(@포함) | handle | 핸들(옛 표기) |
| 메일 보내기 (초안 · 보내기 확정 · 보내는 중 · 보냄 · 실패) | email_send | 발송 승인됨 |
| 광고 이력 있음 · 일반 채널 · 미분류 | brand_collab · general_upload · unclassified | 협업 브랜드 |
| 데모 · 샘플 · 예시 · 연동 필요 | demo · sample · example · needs_setup | 준비 중, 곧 제공 |
| 진행 현황 링크 · 배송지 입력 링크 | track_link · ship_link | 추적 링크, 배송 포털 |

참여 단계·요청 결과 이름은 발주처 확인 후 확정합니다. 다른 이름으로 정해지면 `shared/domain.ts`의 라벨만 고치면 화면 전체가 바뀝니다.

## 8. 문구

1. 해요체로 통일하고, 버튼은 동사로 끝냅니다(보내기, 선정하기, 송장 입력). 바깥으로 나가는 메일 본문은 합니다체 유지.
2. 제목에서 말한 것을 설명에서 반복하지 않습니다. 안내 문장은 두 줄까지.
3. 오류는 '무엇이 안 됐는지 + 어떻게 고치는지'를 한 문장에.
4. API, 토큰, 환경변수, 경로(/admin …), 기능 번호(053-F0x), 영문 상태 코드는 운영자 설정 화면 밖에서 쓰지 않습니다.
5. 느낌표, 과장(최고·혁신), 압박(지금 바로·놓치지 마세요), 번역체를 쓰지 않습니다. 짧은 라벨·버튼 끝에 마침표 없음.

### 화면 구성 규칙(이번 고도화에서 정한 것)

- 숫자 카드는 요약만 보여 주고 누를 수 없습니다. 거르기는 탭 하나로(같은 거르기를 카드와 탭에 두 번 두지 않음).
- 합친 숫자에는 합친 이름: '게시 확인·완료', '계약~콘텐츠 검수'. 목표 대비 참여 숫자는 선정 이후만 세고 신청자는 따로.
- 성과 직접 입력은 성과 화면(`/admin/performance?input=manual`)에서. 시트 가져오기는 시트 올리기(미리 보기 뒤 [반영하기])·가져온 인플루언서 거르기만.
- 캠페인 상세 탭은 좁은 화면에서 한 줄로 옆으로 넘기고 고른 탭이 보이게 둡니다.
- 자동화 화면 용어: '데모 실행', '실패 연습(데모)'.
- 진행 현황 링크(`/track/:token`)는 누구나 여는 보기 전용 주소라 받는 분·연락처·주소를 내려 주지 않습니다. 송장 입력은 로그인한 광고주 화면에서.

## 9. 상태 화면

| 상태 | 규칙 |
| --- | --- |
| 로딩 | `LoadingBlock` 공용 뼈대 하나 |
| 빈 상태 | 무엇이 없는지 한 줄 + 다음 행동 버튼 하나 |
| 오류·없는 주소 | 무엇이 안 됐는지 + 돌아갈 곳. 예: "모집이 끝났거나 없는 캠페인이에요" + [모집 캠페인 보기]. 3초 안에 보입니다 |
| 연동 필요 | 광고주·인플루언서에게는 배지 + "운영팀이 연결 중이에요" 한 줄. 키·권한 설명은 운영자 설정에만 |
| 데모·샘플·예시 | 배지 유지 |

## 10. 검수 기준

| # | 항목 | 기준 |
| --- | --- | --- |
| 1 | 용어 | 광고주·인플루언서 화면에 영문 상태 코드·개발 용어 0건 |
| 2 | 상태 라벨 | 모든 상태 이름이 용어 사전과 같음, 콘솔에 '정산' 표기 0건 |
| 3 | 라벨 | 모든 입력 칸에 보이는 라벨 |
| 4 | 없는 주소 | 없는 캠페인·링크는 3초 안에 안내 화면과 돌아갈 버튼 |
| 5 | 제목·아이콘 | 화면마다 다른 탭 제목, 홈 화면 아이콘에 053 로고 0 |
| 6 | 주 버튼 | 화면마다 주 버튼 1개 |
| 7 | 조작 요소 | 1440×900 첫 화면(메뉴 제외): 인플루언서 검색 40개 이하, 캠페인 상세 25개 이하, 광고주 캠페인 보이는 입력 0칸 |
| 8 | 할 일 우선 | 운영자 홈·광고주 홈·인플루언서 내 캠페인 첫 화면에 '할 일' |
| 9 | 가짜 완료 없음 | 연동 안 된 것은 데모·연동 필요 표시 유지 |
| 10 | 모바일·회귀 | 390px 가로 스크롤 0, 기존 테스트 통과 |

자동 점검: `tests/e2e/acceptance.spec.ts`.
