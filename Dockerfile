# 053meta — 단일 컨테이너(API + 빌드된 화면). 데이터는 /app/data 볼륨에 둡니다.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
# 컨테이너 밖(-p 8787:8787)에서 접속하려면 모든 주소에서 받아야 합니다(HOST=0.0.0.0).
# 운영 모드(NODE_ENV=production)라 ADMIN_PASSWORD 가 없으면 서버가 시작하지 않습니다(--env-file .env 로 넘기세요).
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 DATA_DIR=/app/data DATABASE_PATH=/app/data/053meta.db
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY server ./server
COPY shared ./shared
COPY scripts ./scripts
VOLUME ["/app/data"]
EXPOSE 8787
CMD ["npx", "tsx", "server/index.ts"]
