@echo off
chcp 65001 >nul
rem 053meta 실행 (Windows) - 더블클릭하면 설치(처음 한 번)·실행 후 Chrome 으로 운영자 콘솔을 엽니다.
rem 끄려면 이 창에서 Ctrl + C 를 누르거나 창을 닫으세요.
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 가 없습니다. https://nodejs.org 에서 22 버전^(LTS^)을 설치한 뒤 다시 실행해 주세요.
  pause
  exit /b 1
)
node -e "const [a,b]=process.versions.node.split(\".\").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)"
if errorlevel 1 (
  echo Node.js 22.13 이상이 필요합니다. https://nodejs.org 에서 새 버전을 설치해 주세요.
  pause
  exit /b 1
)

if not exist node_modules (
  echo 처음 실행 - 필요한 패키지를 설치합니다 ^(1~2분^)...
  call npm install
  if errorlevel 1 (
    echo 설치에 실패했습니다.
    pause
    exit /b 1
  )
)

echo 053meta 를 시작합니다. 잠시 뒤 Chrome 에서 http://localhost:5173/admin 이 열립니다.
set BROWSER=chrome
call npm run dev:open
pause
