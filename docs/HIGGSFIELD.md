# Higgsfield 활용 — simfle 브랜드 일러스트

simfle 화면의 빈 상태·로그인·완료 그림 11장은 Higgsfield로 만들었습니다. 브랜드 묶음(`docs/brand`)의 색(Ink #0F0F10 · Lime #C8F031)과
첫 페이지의 형광펜 표현에서 출발해 "종이·잉크·라임 형광펜 한 줄"로 통일했습니다. 예전 053 파랑(#2563EB) 광택 3D 일러스트와
기기 목업 합성 이미지는 2026-11-25에 모두 걷어냈습니다(git 기록에 남아 있음).

## 1. 들어간 그림

`public/assets/illustrations/*.webp` (각 320×320, 합계 약 200KB). 생성 기록(job id)·용도는 같은 폴더 `manifest.json`.
화면 코드에서는 `src/components/ui/feedback.tsx`의 `ILLUSTRATIONS` 키로 씁니다. 키와 쓰는 곳은 [SIMFLE_UI.md 6장](./SIMFLE_UI.md#일러스트).

| 파일 | 그림 |
| --- | --- |
| `stamp-sheet.webp` | 도장 찍힌 요청서 + 형광펜 한 줄 (스타일 기준 그림) |
| `key-tag.webp` | 검정 열쇠 + 종이 꼬리표 |
| `parcel.webp` | 라임 테이프 상자 |
| `envelope-check.webp` | 봉인 + 라임 체크 봉투 |
| `magnifier-cards.webp` | 돋보기 + 프로필 카드 |
| `paper-stack.webp` | 종이 묶음 + 라임 색인 |
| `chart-sheet.webp` | 가장 높은 막대만 라임인 차트 종이 |
| `clipboard-list.webp` | 첫 줄에 형광펜이 그어진 체크리스트 |
| `plug-socket.webp` | 꽂히기 전 플러그와 콘센트 |
| `form-done.webp` | 라임 체크 배지 신청서 |
| `keycap-run.webp` | 재생 표시 키캡 |

## 2. 만든 방법

| 단계 | 도구 | 값 |
| --- | --- | --- |
| 생성 | Higgsfield `gpt_image_2_6` | quality high · 1k · 1:1 · background transparent |
| 스타일 맞춤 | 첫 장(`stamp-sheet`)을 나머지 10장의 `image_references`로 | 같은 재질·빛·여백 |
| 자르기·변환 | `scripts/higgsfield/crop_webp.mjs` (Playwright 캔버스) | 투명 여백 잘라 정사각 320px WebP(품질 0.86) |

공통 프롬프트 뼈대(그림마다 첫 문장만 바꿈):

```text
Same style, materials, light and palette as the reference image. A single object: <대상 한 문장>.
Soft stylized 3D render, matte paper and matte ink materials, gentle diffuse studio light from the upper left,
soft neutral contact shadow, calm and precise, minimal. Palette strictly limited to off-white #F4F4F1 paper,
ink black #0F0F10 and one lime #C8F031 accent. No text, no letters, no numbers, no logos, no UI, no watermark,
no gradients, no glow. Object centered with generous empty margin around it. Transparent background.
```

## 3. 새 그림 추가 절차

1. 위 뼈대로 대상 한 문장만 바꿔 생성하고 `stamp-sheet` 생성 기록(manifest의 job_id)을 `image_references`로 넣습니다.
2. 결과 PNG를 한 폴더에 `<이름>.png`로 받습니다(원본 PNG는 장당 약 1MB — 저장소에 넣지 않음).
3. `node scripts/higgsfield/crop_webp.mjs <PNG 폴더> public/assets/illustrations <이름>`으로 WebP를 만듭니다.
4. `public/assets/illustrations/manifest.json`에 job_id·대상·용도를 적고, `ILLUSTRATIONS`에 키를 추가합니다.
5. 표·차트·목록 화면에 장식으로 넣지 않습니다. 빈 상태·로그인·완료처럼 내용이 비어 있는 순간에만 씁니다.

## 4. 이용 권리

생성 이미지의 이용 조건은 Higgsfield 이용 약관(Terms of Use)을 따릅니다. 약관 위치: https://higgsfield.ai/terms (2026-12-13 확인, 약관 표기 최종 수정일 2026-10-23 — 그림을 만든 2026-11-25 이전 판).

약관 4.4 "User Inputs and Outputs"의 해당 문장(원문):

- 소유권·상업 이용: "Company does not claim ownership of any of your Inputs or Outputs, nor does it restrict your commercial use of Outputs."
- 권리 유지·이전: 생성해 내려받은 출력물에 대한 권리는 구독 해지·계정 삭제 뒤에도 유지되고, 같은 문장에서 "you may transfer or sublicense your rights in Outputs to your clients or other third parties."
- 유일성: "Other users may receive an Output that is similar or possibly identical to yours." — 같거나 비슷한 그림이 다른 사용자에게도 나올 수 있습니다.
- 학습 이용: 기업 고객의 별도 계약이 아니면 입력·출력물이 Higgsfield 모델 학습에 쓰일 수 있습니다.

4.4는 출력물의 상업 이용을 요금제(무료·유료)로 나누어 적지 않습니다. 약관은 바뀔 수 있으니, 그림을 새로 만들거나 다른 곳에 쓰기 전에 위 주소에서 그때의 약관을 다시 확인합니다.
