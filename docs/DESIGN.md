# 디자인 레퍼런스와 화면 구성

simfle 운영자 콘솔은 인플루언서 검색 · 캠페인 운영 · 요청 검토·목록 관리를 나눠 볼 수 있도록 Figma 커뮤니티 템플릿 3개를 레퍼런스로 삼았습니다.

| 레퍼런스 | 역할 | simfle 화면 |
| --- | --- | --- |
| [Influencer Brand Collaboration UI Kit](https://www.figma.com/community/file/1587349740722619453/influencer-brand-collaboration-ui-kit) | 인플루언서 검색, 캠페인 관리, 성과 추적 | **인플루언서 검색** (`/admin/influencers`) — 필터 바, 인플루언서 카드(팔로워·참여율·평균 조회수·태그·채널 분류), 그리드/목록 전환, 프로필 서랍 · **성과 조회** (`/admin/performance`) — 지표 카드와 캠페인별 차트 |
| [Collab CRM](https://www.figma.com/community/file/1238148026792135231/collab-crm) | 브랜드–인플루언서 협업 CRM, 캠페인 기획·실행 | **캠페인** (`/admin/campaigns`) — 상태별 파이프라인 보드, 캠페인 카드 · **캠페인 상세** (`/admin/campaigns/:id`) — 참여 현황 7단계 보드, 캠페인 정보, 자동화, 메일, 성과, 활동 탭 |
| [Refyn – Affiliate Dashboard UI Kit](https://www.figma.com/community/file/1675556275821113772/refyn-affiliate-dashboard-ui-kit) | 검토 대기열 · 캠페인 추적 (커미션·출금 화면은 참고만) | **요청 검토** (`/admin/requests`) · **메일 보내기** (`/admin/emails`) · **자동화 실패 추적** (`/admin/automation`) — 상단 KPI 카드, 상태 탭과 건수, 표 + 빠른 처리 버튼, 상세 서랍 · **대시보드** (`/admin`) |

- 커미션·출금 화면은 참고만 했습니다. simfle의 참여 단계 "완료"(예전 이름 정산완료)는 단계 표시일 뿐이며 지급·출금·PG 결제 기능은 만들지 않습니다(과업명세 제외 항목).
- 작업 환경에서 Figma 파일은 봇 차단으로 직접 열 수 없어, 위 역할 구분과 각 템플릿 유형의 일반적인 패턴을 따라 구성했습니다. Figma 프레임을 PNG로 내보내 주시면 픽셀 단위로 맞출 수 있습니다.

## 시각 언어

지금 기준은 [SIMFLE_UI.md](./SIMFLE_UI.md)(브랜드 UI v1, 2026-11-25)입니다. 요약:

- 브랜드: simfle Ink #0F0F10 + Lime #C8F031(형광펜 강조). 로고는 브랜드 묶음([brand/](./brand/README.md))의 SVG 워드마크·심볼.
- 로그인 후 세 콘솔: 기존 053-meta 화면 배색을 유지하고 행동 색만 Blue — 주 버튼·숫자 방울·선택 탭 #0060E0(흰 글자 대비 5.6:1), 진행 막대·선택 표시 #006FFF. 사이드바 #0B1335, 바탕 #F4F9FF.
- 글꼴: 로고·숫자 IBM Plex Mono, 첫 페이지 IBM Plex Sans KR, 콘솔 Spoqa Han Sans Neo, 첫 페이지 브랜드 줄 부분 글꼴 6종 — 모두 저장소 `public/fonts/`에 담아 같은 주소에서 받습니다(외부 글꼴 주소 없음). 라이선스는 [brand/fonts/글꼴안내.md](./brand/fonts/글꼴안내.md).
- 이니셜 아바타, 7칸 참여 단계 진행 막대와 단계 색, 데모·샘플·예시·연동 필요 표시는 그대로 살렸습니다.
- 상태 색 규칙은 `src/components/status.tsx` 한 곳에서 정의합니다. 단계·상태 이름은 `shared/domain.ts`·`shared/fulfillment.ts`(용어 사전).
- 모션은 곡선 하나·시간 몇 개의 토큰만 씁니다. 진행 중 표시는 파형(Waveform). 표는 SIMFLE_UI.md 5장.
- 빈 상태·로그인·완료 그림은 Higgsfield로 만든 종이·잉크·라임 일러스트 11장 → [HIGGSFIELD.md](./HIGGSFIELD.md)

## 메뉴 구조(운영자)

```text
홈          ── 오늘 할 일(요청 검토·메일·실패 작업·게시 확인) · 핵심 지표 · 캠페인 진행 · 활동
요청        ── 요청 검토(수락·반려)
캠페인      ── 캠페인 목록 · 캠페인 상세(참여 현황 · 배송·게시물·성과 · 메일·자동화 · 캠페인 정보 · 활동)
인플루언서  ── 인플루언서 검색 · 시트 가져오기(CSV, 미리 보기 뒤 반영)
성과        ── 성과(CSV 올리기 · 직접 입력)
설정        ── 연동 상태 · 광고주 계정 · 백업·복원
```

메일(`/admin/emails`)과 자동화(`/admin/automation`)는 메뉴에서 빠졌고 홈 '오늘 할 일'과 캠페인 상세 '메일·자동화' 탭에서 들어갑니다(주소는 그대로).

광고주 화면: `/client/dashboard` 광고주 홈(지금 하실 일) · `/client/campaigns/:id`(참여자를 누르면 옆 패널에서 선정·송장 입력·게시 확인) · `/client/mypage` 계정 정보 · `/apply` 캠페인 요청 폼 · `/track/:token` 진행 현황 링크(로그인 없이 보기 전용 — 받는 분·연락처·주소는 내려 주지 않음).
인플루언서 화면: `/campaigns` 모집 캠페인 · `/influencer/dashboard` 내 캠페인(캠페인마다 지금 할 일 하나) · `/influencer/me` 마이페이지 · `/ship/:token` 배송지 입력 링크(선정 안내 메일로 받음).
공개 화면: `/` 첫 페이지(무료 분석 대화) · `/blog` · `/privacy` 개인정보처리방침.
