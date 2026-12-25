#!/bin/sh
# 녹화 원본(webm)을 도움말 창용 파일로 바꿉니다: public/tutorial.webm(VP9) · public/tutorial.mp4(H.264) · public/tutorial-poster.jpg
# 사용: sh scripts/tutorial/encode.sh data/tutorial-video/raw.webm   (ffmpeg 필요: brew install ffmpeg)
set -eu
src="$1"
ffmpeg -v error -y -i "$src" -c:v libvpx-vp9 -b:v 0 -crf 40 -row-mt 1 -an public/tutorial.webm
ffmpeg -v error -y -i "$src" -c:v libx264 -preset slow -crf 26 -pix_fmt yuv420p -movflags +faststart -an public/tutorial.mp4
ffmpeg -v error -y -ss 4 -i "$src" -frames:v 1 -q:v 4 public/tutorial-poster.jpg
ls -l public/tutorial.webm public/tutorial.mp4 public/tutorial-poster.jpg
