#!/usr/bin/env bash
# simfle 새 이력 사본 만들기 — 소유를 넘길 저장소(새 GitHub 저장소)에 올릴 단일 커밋 사본을 만듭니다.
#
#   사용: [HANDOVER_AUTHOR="이름 <메일>"] scripts/handover/export-clean.sh <출력폴더> [기준 ref, 기본 HEAD]
#   예)  HANDOVER_AUTHOR="simfle maintainer <12345+id@users.noreply.github.com>" \
#          scripts/handover/export-clean.sh ~/handover/simfle origin/main
#
# 하는 일
#   1. 기준 ref 의 추적 파일만 git archive 로 꺼냅니다(작업 폴더의 미추적·무시 파일, node_modules, .env 는 들어가지 않음).
#   2. 아래 EXCLUDES 의 경로(개발 도구용 지침·설정 파일)를 지웁니다.
#   3. 점검: 제외 경로가 남았는지, .env* · .dev.vars 비밀 파일이 있는지, 비밀 의심 문자열이 있는지. 하나라도 걸리면 중단합니다.
#   4. 출력폴더에 새 저장소(git init -b main, core.precomposeunicode=true)를 만들고 커밋 1개를 남깁니다.
#   원격 push 는 하지 않습니다. 마지막에 다음 명령을 안내합니다.
#
# 커밋 작성자: HANDOVER_AUTHOR 가 있으면 그 값, 없으면 git config 의 user.name·user.email 입니다.
#   Vercel Pro 는 커밋 작성자가 팀 멤버여야 자동 배포하고, 작성자 메일을 GitHub 계정과 맞춰 봅니다.
#   push 하는 사람의 GitHub noreply 주소(<숫자 ID>+<아이디>@users.noreply.github.com)를 쓰면 개인 메일이 남지 않습니다.
#
# 제외 목록은 EXCLUDES 배열에 한 줄씩 더하면 됩니다(폴더는 끝에 / 없이 적어도 됨).
set -euo pipefail

EXCLUDES=(
  "AGENTS.md"
  "CLAUDE.md"
  ".claude"
)

# 비밀 의심 문자열(확장 정규식). postgres 접속 문자열은 아래에서 따로 검사합니다.
SECRET_PATTERNS=(
  'sk-[A-Za-z0-9_-]{20,}'
  'ghp_[A-Za-z0-9]{20,}'
  'github_pat_[A-Za-z0-9_]{20,}'
  'xox[abprs]-[A-Za-z0-9-]{10,}'
  'AKIA[0-9A-Z]{16}'
  '-----BEGIN [A-Z ]*PRIVATE KEY-----'
)
# 자격증명이 든 postgres 주소 중 예시로 보는 호스트(이 밖의 호스트면 실제 값으로 보고 중단)
PLACEHOLDER_HOST_RE='^(HOST|localhost|127\.0\.0\.1|\[::1\]|db\.example|.*\.example|.*\.example\.(com|org|net)|example\.(com|org|net)|.*\.invalid|.*\.test)$'

fail() { echo "중단: $*" >&2; exit 1; }

[[ $# -ge 1 && $# -le 2 ]] || { sed -n '2,19p' "$0" >&2; exit 2; }
OUT_ARG="$1"
REF="${2:-HEAD}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"

SHA="$(git -C "$REPO_ROOT" rev-parse --verify --quiet "${REF}^{commit}")" || fail "기준 ref '$REF' 를 찾지 못했습니다."
SHORT_SHA="$(git -C "$REPO_ROOT" rev-parse --short "$SHA")"

# 출력폴더: 없으면 만들고, 있으면 비어 있어야 합니다. 저장소 안이면 거부합니다.
if [[ -e "$OUT_ARG" ]]; then
  [[ -d "$OUT_ARG" ]] || fail "'$OUT_ARG' 는 폴더가 아닙니다."
  [[ -z "$(ls -A "$OUT_ARG")" ]] || fail "출력폴더 '$OUT_ARG' 가 비어 있지 않습니다."
else
  mkdir -p "$OUT_ARG"
fi
OUT="$(cd "$OUT_ARG" && pwd -P)"
REPO_REAL="$(cd "$REPO_ROOT" && pwd -P)"
case "$OUT/" in
  "$REPO_REAL"/*) fail "출력폴더가 원본 저장소 안에 있습니다: $OUT" ;;
esac

if [[ -n "${HANDOVER_AUTHOR:-}" ]]; then
  [[ "$HANDOVER_AUTHOR" =~ ^([^<>]+[^<>[:space:]])[[:space:]]+\<([^<>[:space:]]+@[^<>[:space:]]+)\>$ ]] \
    || fail "HANDOVER_AUTHOR 는 '이름 <메일>' 형식으로 줍니다: $HANDOVER_AUTHOR"
  AUTHOR_NAME="${BASH_REMATCH[1]}"
  AUTHOR_EMAIL="${BASH_REMATCH[2]}"
else
  AUTHOR_NAME="$(git config user.name)" || fail "git user.name 이 설정되어 있지 않습니다(커밋 작성자). HANDOVER_AUTHOR 로 줄 수도 있습니다."
  AUTHOR_EMAIL="$(git config user.email)" || fail "git user.email 이 설정되어 있지 않습니다(커밋 작성자). HANDOVER_AUTHOR 로 줄 수도 있습니다."
fi

echo "기준: $REF ($SHORT_SHA)"
echo "출력: $OUT"
echo "커밋 작성자: $AUTHOR_NAME <$AUTHOR_EMAIL>"
case "$AUTHOR_EMAIL" in
  *@users.noreply.github.com) ;;
  *) echo "알림: 작성자 메일이 GitHub noreply 주소가 아닙니다. 이 메일이 새 저장소 이력에 남습니다." >&2 ;;
esac

# 1. 추적 파일 꺼내기
git -C "$REPO_ROOT" archive --format=tar "$SHA" | tar -x -C "$OUT"
SRC_COUNT="$(git -C "$REPO_ROOT" ls-tree -r --name-only "$SHA" | wc -l | tr -d ' ')"

# 2. 제외 경로 지우기
removed=0
for p in "${EXCLUDES[@]}"; do
  p="${p%/}"
  if [[ -e "$OUT/$p" || -L "$OUT/$p" ]]; then
    n="$(git -C "$REPO_ROOT" ls-tree -r --name-only "$SHA" -- "$p" | wc -l | tr -d ' ')"
    rm -rf "${OUT:?}/$p"
    removed=$((removed + n))
    echo "제외: $p (${n}개 파일)"
  else
    echo "제외 대상 없음: $p"
  fi
done

# 3. 점검
for p in "${EXCLUDES[@]}"; do
  p="${p%/}"
  [[ ! -e "$OUT/$p" ]] || fail "제외 경로가 남아 있습니다: $p"
done

secret_files="$(cd "$OUT" && find . \( -name '.env' -o -name '.env.*' -o -name '.dev.vars' -o -name '.dev.vars.*' \) ! -name '.env.example' -print)"
[[ -z "$secret_files" ]] || fail "비밀 파일로 보이는 것이 있습니다:
$secret_files"

hits=""
for re in "${SECRET_PATTERNS[@]}"; do
  found="$(cd "$OUT" && grep -rIlE -e "$re" . 2>/dev/null || true)"
  [[ -z "$found" ]] || hits+="[$re]
$found
"
done
[[ -z "$hits" ]] || fail "비밀 의심 문자열이 있습니다:
$hits"

pg_bad=""
while IFS= read -r line; do
  [[ -z "$line" ]] && continue
  file="${line%%:*}"
  url="${line#*:}"
  host="${url#*@}"
  host="${host%%[/?:]*}"
  if ! [[ "$host" =~ $PLACEHOLDER_HOST_RE ]]; then
    pg_bad+="$file -> 호스트 $host
"
  fi
done < <(cd "$OUT" && grep -rIoE 'postgres(ql)?://[^:@/[:space:]"'"'"']+:[^@[:space:]"'"'"']+@[^/?[:space:]"'"'"'`]+' . 2>/dev/null || true)
[[ -z "$pg_bad" ]] || fail "자격증명이 든 postgres 주소가 예시 호스트가 아닙니다:
$pg_bad"

echo "점검 통과: 제외 경로 없음, 비밀 파일 없음, 비밀 의심 문자열 없음"

# 4. 새 저장소와 커밋 1개
git -C "$OUT" init -q -b main
git -C "$OUT" config core.precomposeunicode true
# 원본 blob 을 그대로 남깁니다(전역 core.autocrlf=input 이면 CRLF 테스트 자료가 LF 로 바뀜).
git -C "$OUT" config core.autocrlf false
git -C "$OUT" config core.safecrlf false
git -C "$OUT" add -A
git -C "$OUT" -c user.name="$AUTHOR_NAME" -c user.email="$AUTHOR_EMAIL" \
  commit -q --author="$AUTHOR_NAME <$AUTHOR_EMAIL>" -m "simfle 소스 최초 인계본 (기준 $SHORT_SHA)"

OUT_COUNT="$(git -C "$OUT" ls-files | wc -l | tr -d ' ')"
COMMITS="$(git -C "$OUT" rev-list --count HEAD)"
echo "파일: 원본 ${SRC_COUNT}개 - 제외 ${removed}개 = 사본 ${OUT_COUNT}개, 커밋 ${COMMITS}개"
[[ "$((SRC_COUNT - removed))" -eq "$OUT_COUNT" ]] || fail "파일 수가 맞지 않습니다(원본 $SRC_COUNT - 제외 $removed != 사본 $OUT_COUNT)."

# 원본 트리(제외 경로 뺀 것)와 사본 트리가 모드·blob·경로까지 같은지 확인합니다.
src_tree="$(git -C "$REPO_ROOT" ls-tree -r "$SHA")"
for p in "${EXCLUDES[@]}"; do
  p="${p%/}"
  src_tree="$(printf '%s\n' "$src_tree" | awk -F'\t' -v x="$p" '$2 != x && index($2, x "/") != 1')"
done
if ! diff -q <(printf '%s\n' "$src_tree") <(git -C "$OUT" ls-tree -r HEAD) >/dev/null; then
  diff <(printf '%s\n' "$src_tree") <(git -C "$OUT" ls-tree -r HEAD) | head -20 >&2
  fail "사본 내용이 원본과 다릅니다(위 차이). 사본 폴더를 지우고 원인을 확인하세요."
fi
echo "내용 대조: 원본 트리와 사본 트리의 blob 이 모두 같습니다."

cat <<EOF

다음 명령(새 GitHub 저장소를 빈 상태로 만든 뒤 — README·.gitignore 를 추가하지 않고):
  cd "$OUT"
  git remote add origin <새 저장소 URL>
  git push -u origin main
EOF
