# simfle 사용설명서 원천

운영자·광고주·인플루언서가 simfle을 쓰는 법을 화면 순서대로 정리한 사용설명서입니다. 이 폴더가 원천이고, PDF는 여기서 만듭니다.

| 파일 | 내용 |
| --- | --- |
| `parts/01.md` ~ `parts/10.md`, `parts/A.md` ~ `parts/C.md` | 장별 원고(고칠 때는 여기를 고칩니다) |
| `parts/*.figures.json` | 장별 그림 명세(어느 화면을 어떤 상태로, 어디에 번호를 얹어 찍는지) |
| `skeleton.md` | 표지 정보(제목·날짜·판·장 삽화 짝)와 장 머리 목록 |
| `simfle_사용설명서.md`, `figures.json` | 위 조각을 합친 원고와 명세(`assemble.mjs`가 만듦, 직접 고치지 않음) |
| `figures/*.png` | 그림(샘플 데이터, 가상의 이름). 휴대폰 화면은 `-m.png` |
| `art/*.webp` | 표지·장 머리·역할 카드·소절 삽화, 휴대폰 틀(Higgsfield 생성, `art/manifest.json`에 작업 번호) |
| `quick/operator.md`, `quick/advertiser.md`, `quick/influencer.md` | 역할별 빠른 안내(요약본, 각 11~12쪽) 원고. 전체 원고의 그림(`figures/`)을 그대로 씀 |
| `build/` | 만든 결과(PDF·화면용 HTML), 저장소에 넣지 않음 |

## 다시 만들기

```bash
node scripts/guide/assemble.mjs   # 조각 → 원고 하나 + figures.json
npm run build                     # 그림을 찍을 빌드본
```

```bash
PORT=8890 DATA_DIR=data/guide DATABASE_PATH=data/guide/app.db SEED_SAMPLE_DATA=true MAIL_MODE=demo DEMO_LOGIN_HINT=false \
  PUBLIC_BASE_URL=https://simfle.ai ADMIN_PASSWORD=guide-capture-pass SESSION_SECRET=guide-capture-secret-0123456789abcdef npx tsx server/index.ts
```

```bash
GUIDE_ADMIN_PASSWORD=guide-capture-pass node scripts/guide/capture.mjs http://127.0.0.1:8890
node scripts/guide/build.mjs      # docs/guide/build/simfle_사용설명서.pdf (+ .html)
node scripts/guide/export-md.mjs  # docs/guide/build/md/ — 어디서나 읽히는 마크다운 사본 + 그림 폴더
```

- 그림은 새 샘플 DB(`data/guide`를 지우고 띄움)에서 찍습니다. 데이터를 바꾸는 그림(`"mutates": true`)은 `assemble.mjs`가 맨 뒤로 보냅니다.
- `PUBLIC_BASE_URL=https://simfle.ai`는 메일·링크가 운영 주소 모양으로 보이게 하려는 값입니다. 촬영 스크립트는 그 주소로 가는 요청을 로컬 서버로 돌려 운영에는 닿지 않습니다.
- 그림 하나만 다시 찍을 때는 `--only 4-3`처럼 그림 번호를 넘깁니다. 장 하나의 명세만 찍을 때는 `--spec docs/guide/parts/04.figures.json`.
- 그림 명세에서 자주 쓰는 값:
  - `clip`·`pad`는 잘라 찍기와 둘레 여백이고, 대화상자·서랍은 `pad: 0`입니다.
  - `scrollTo`에 `"block": "start", "offset": 16`을 주면 대상을 화면 맨 위에 맞춰 반쯤 잘린 줄을 없앱니다.
  - `css` 단계는 그림에만 얹는 스타일입니다. 예를 들어 휴대폰 바닥글 여백 `footer{padding-bottom:48px!important}`처럼 씁니다.
  - 번호 테두리 여백은 입력 칸이 3px입니다. 그 밖의 대상은 위아래 줄 글자에 닿지 않게 6px에서 2px 사이로 자동으로 정합니다. 바꿀 때는 `callouts[].pad`를 씁니다.
  - 쪽 넘김을 맞출 때는 인쇄 크기 상한을 둡니다. 데스크톱 그림은 `"maxw"`(mm, 너비), 휴대폰 그림은 `"maxh"`(mm, 틀 높이)입니다.
- PDF 만들기에는 poppler(`pdftotext`·`pdfseparate`·`pdfunite`)가 필요합니다(macOS: `brew install poppler`). qpdf(`brew install qpdf`)가 있으면 표지와 본문을 qpdf로 합쳐 같은 글꼴을 한 벌만 둡니다. 112쪽 본 기준 40MB → 18MB이고, 글자와 쪽 배치는 같습니다. qpdf가 없으면 예전처럼 pdfunite로 합칩니다.
- `--light`를 붙이면 화면 그림을 가로 1600px 이하 JPEG로 바꿔 넣어 메일에 붙이기 쉬운 크기로 만듭니다(112쪽 본 약 14MB). 원고와 쪽 배치는 같습니다.
- 삽화를 새로 만들었으면 `node scripts/guide/prepare-art.mjs <원본 PNG 폴더>`로 여백을 자르고 WebP로 바꿉니다. 폴더에 있는 이름(`spot-chat.png` 등)만 처리하므로 일부만 다시 만들 수 있습니다.

## 역할별 빠른 안내(요약본)

운영자·광고주·인플루언서에게 따로 전하는 요약본입니다. 전체 원고에서 그 역할의 일만 골라 줄였고, 그림은 `figures/`의 같은 파일을 씁니다(화면을 바꿔 그림을 다시 찍으면 요약본도 다시 만듭니다).

```bash
for r in operator advertiser influencer; do
  node scripts/guide/build.mjs docs/guide/build/quick/$r.pdf --src docs/guide/quick/$r.md
  node scripts/guide/export-md.mjs docs/guide/build/quick/md --src docs/guide/quick/$r.md
done
```

- 원고 머리에 `layout: compact`를 두면 장을 새 쪽에서 시작하지 않고 이어 붙이며, 장 머리를 작게 씁니다(소절 목록은 차례에만).
- `fig_maxw`(mm, 데스크톱 그림 너비)·`fig_maxh`(mm, 휴대폰 틀 높이)는 그 원고의 모든 그림에 거는 인쇄 크기 상한입니다. 그림별 상한(`figures.json`의 `maxw`·`maxh`)과 함께 있으면 작은 값을 씁니다.
- `header`는 쪽 머리말 오른쪽 글(기본 ‘사용설명서’)입니다.
- 표지 그림 `cover-operator`·`cover-advertiser`·`cover-influencer`와 장 머리 `qs-*`는 Higgsfield로 만들었습니다(`art/manifest.json`). 손질은 다른 삽화와 같이 `prepare-art.mjs`로 합니다.
- 요약본에 적는 화면 문구(‘…’, [버튼])는 전체 원고나 앱 화면에 있는 그대로 씁니다.

## 원고 쓰는 법

- 문체는 합니다체입니다(화면 문구는 화면에 보이는 그대로 인용). 버튼은 `[보내기]`처럼 대괄호, 화면·탭 이름은 ‘요청 검토’처럼 작은따옴표로 적습니다. 영문·숫자 뒤 조사는 붙여 씁니다(simfle가, CSV로).
- `## 제N장 제목` 다음 줄 `> 부제`, 그다음 `앱에서 보기: …` 한 줄이 장 머리가 됩니다. 소절은 `### N.N 제목`.
- 번호 목록(`1.`)은 번호 원 단계, `> **팁** …`·`> **주의** …`는 상자, 표 바로 위 `**표 제목**` 한 줄은 표 제목이 됩니다.
- 그림은 `![그림 N-N. 설명](figures/N-N.png)` 한 줄. 두 줄을 붙여 쓰면 나란히 놓입니다. 설명 안에 `[로그인](3번)`처럼 버튼과 번호를 넣어도 됩니다(맨 끝 `](figures/…)`를 그림 경로로 봅니다).
- 대괄호는 버튼 모양으로 찍힙니다. 메일 제목 머리의 `[simfle]`와 문의 내용 머리표 `[분석]`만 예외로 글자 그대로 둡니다. 버튼·배지·괄호·따옴표 바로 뒤의 조사와 `(3번)`은 앞말과 같은 줄에 묶여 줄머리로 떨어지지 않습니다. 링크는 `[글](https://…)`처럼 주소가 http·https일 때만 링크가 됩니다.
- 상태 배지는 `{{green:게시 확인}}`(색: amber·blue·green·red·violet·slate·orange·cyan), 역할 카드는 `@card role-operator | 제목 | 설명`, 소절 삽화는 소절 제목 바로 아래 `@art 이름`(art/이름.webp)입니다.
- 쓴 뒤 윤문 점검을 돌립니다: 줄표(—) 덧말, 명령형 압박, 과장어, 번역투(~에 대해·~를 통해·~에 있어), 이중 피동, 판단 회피가 0건이어야 합니다.
- 화면 이름·버튼 이름·상태 이름은 [SIMFLE_UI.md](../SIMFLE_UI.md) 7장 용어 사전과 지금 화면을 기준으로 맞춥니다. 화면을 바꾸면 그림과 설명도 함께 고칩니다.
