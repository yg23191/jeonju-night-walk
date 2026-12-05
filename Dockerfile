FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG VITE_KAKAO_MAP_JS_KEY
ARG VITE_COMMUNITY_API_URL=
ENV VITE_KAKAO_MAP_JS_KEY=$VITE_KAKAO_MAP_JS_KEY VITE_COMMUNITY_API_URL=$VITE_COMMUNITY_API_URL
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 COMMUNITY_DB_FILE=/data/reports.sqlite
COPY package*.json ./
RUN npm ci --omit=dev && mkdir /data && chown node:node /data
COPY --from=build /app/dist ./dist
COPY --from=build /app/public/data ./public/data
COPY --from=build /app/src ./src
COPY --from=build /app/server ./server
USER node
EXPOSE 8787
CMD ["node", "server/community.mjs"]
