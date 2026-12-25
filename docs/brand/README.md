# simfle 브랜드 묶음 v1.0 (2026-11-25)

simfle 첫 페이지 원본 소스(`styles/globals.css`, `SfLayout.js`)와 053-meta 저장소(simfle 리브랜드 PR #4, 11/24 "로그인 후 053-meta 배색 유지" 반영)에서 이미 쓰고 있는 값을 한 곳에 모은 것입니다. 새로 디자인한 로고가 아니라, 지금 사이트에 쓰이는 텍스트 로고를 파일로 만든 것입니다.

## 결정한 색 체계

**기본: simfle Ink + Lime** (무채색 바탕에 검정 글자, 라임은 형광펜 강조만)

- 로고·첫 페이지·블로그·아이콘·메일 머리글·브라우저 theme-color: Ink `#0F0F10` + Lime `#C8F031`
- 로그인 후 세 콘솔(운영자·광고주·인플루언서): 같은 무채색 위에 **행동 색만 Blue**. 흰 글자가 올라가는 주 버튼·숫자 방울·선택 탭은 `#0060E0`(흰 글자 대비 5.6:1), 진행 막대·선택 표시처럼 글자 없는 면은 `#006FFF`. 11/24 결정(로그인 후 콘솔은 기존 053-meta 화면의 배색 유지)을 따른 것입니다.
- 상태 색(완료·주의·실패·데모)은 어디서나 같습니다.
- 이유: 첫 페이지 원본 소스의 토큰(Ink·Lime·IBM Plex)을 브랜드 기준으로 두고, 콘솔은 기존 배색을 유지해 이미 쓰던 화면의 익숙함을 지킵니다.

## 들어 있는 것

| 폴더·파일 | 내용 |
| --- | --- |
| `logo/svg/simfle-wordmark-ink.svg` | 기본 로고(검정, 투명 바탕) |
| `logo/svg/simfle-wordmark-white.svg` | 어두운 바탕용(흰색, 투명 바탕) |
| `logo/svg/simfle-wordmark-white-on-ink.svg` | 검정 바탕 포함 |
| `logo/svg/simfle-wordmark-ink-on-lime.svg` | 라임 바탕 포함(행사·SNS 강조용) |
| `logo/svg/simfle-symbol.svg` | 앱 아이콘(검정 둥근 사각 + 라임 s), 사이트 파비콘과 같은 모양 |
| `logo/svg/simfle-symbol-square.svg` | 모서리 없는 정사각(마스커블·SNS 프로필) |
| `logo/png/*-480w · 1200w · 2400w.png` | 위 워드마크 4종의 PNG(가로 픽셀) |
| `icons/simfle-icon-16 ~ 1024.png` | 파비콘·홈 화면 아이콘(16·32·48·180·192·512·1024) |
| `icons/simfle-icon-maskable-512.png`, `simfle-profile-1080.png` | 안드로이드 마스커블·SNS 프로필 |
| `tokens/simfle-tokens.json` | 색·글꼴·모서리 토큰(용도 설명 포함) |
| `tokens/simfle-tokens.css` | 같은 값의 CSS 변수(`--sf-…`)와 저장소 기존 이름 대응표 |
| `tokens/simfle-palette.png` | 색 견본 한 장 |
| `fonts/글꼴안내.md`, `fonts/LICENSE-*.txt` | 글꼴 정보와 라이선스(SIL OFL 1.1). 첫 페이지 브랜드 줄 글꼴 6종의 라이선스는 `public/fonts/brand-rows/OFL.txt` |

## 쓰는 규칙

- 로고는 소문자 `simfle` 하나입니다. Simple, SIMFLE, 053meta로 쓰지 않습니다.
- 최소 크기: 화면 가로 72px. 사방 여백은 글자 `s` 높이만큼.
- 라임은 바탕·강조 표시에만 씁니다. 흰 바탕 위 라임 글자는 읽히지 않아 쓰지 않습니다.
- 로고를 늘이거나 기울이거나 다른 색으로 바꾸지 않습니다.

## 확인할 점

- 정식 로고 원본(AI·SVG)이 따로 있다면 그 파일로 바꿉니다. 지금 파일은 사이트의 텍스트 로고(IBM Plex Mono Medium)를 윤곽선으로 만든 것입니다.
- 저장소의 홈 화면 아이콘(`public/icons/`)은 이 묶음의 `icons/` 파일과 같습니다(192·512·180·32·16·마스커블 512). 아이콘을 바꾸면 두 곳을 함께 바꿉니다.
