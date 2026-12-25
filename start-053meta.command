#!/bin/bash
# 053meta 실행 (macOS) — Finder 에서 더블클릭하면 설치(처음 한 번)·실행 후 Chrome 으로 운영자 콘솔을 엽니다.
# 끄려면 이 창에서 Control + C 를 누르거나 창을 닫으세요.
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 가 없습니다. https://nodejs.org 에서 22 버전(LTS)을 설치한 뒤 다시 실행해 주세요."
  read -r -p "엔터를 누르면 닫힙니다." _
  exit 1
fi
NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]")
NODE_MINOR=$(node -p "process.versions.node.split('.')[1]")
if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 13 ]; }; then
  echo "Node.js $(node -v) 입니다. 22.13 이상이 필요합니다. https://nodejs.org 에서 새 버전을 설치해 주세요."
  read -r -p "엔터를 누르면 닫힙니다." _
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "처음 실행 — 필요한 패키지를 설치합니다 (1~2분)…"
  npm install || { read -r -p "설치에 실패했습니다. 엔터를 누르면 닫힙니다." _; exit 1; }
fi

echo "053meta 를 시작합니다. 잠시 뒤 Chrome 에서 http://localhost:5173/admin 이 열립니다."
BROWSER="google chrome" npm run dev:open
