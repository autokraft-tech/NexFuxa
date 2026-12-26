# The repository Dockerfile builds the native server and its Linux dependencies.
FROM nexfuxa-local:alarm-server AS server
RUN npm install --prefix /ads --omit=dev --no-audit --no-fund ads-client@2.1.0 && mv /ads/node_modules/ads-client /driver && mv /ads/node_modules /driver/node_modules

FROM node:22-bookworm-slim
WORKDIR /usr/src/app/FUXA
RUN apt-get update && apt-get install -y --no-install-recommends sqlite3 libsqlite3-0 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=server /usr/src/app/FUXA/server ./server
COPY --from=server /driver ./server/node_modules/ads-client
COPY node-red/ ./node-red/
COPY web/ ./client/dist/
COPY LICENSE ./
WORKDIR /usr/src/app/FUXA/server
COPY bootstrap.cjs ./
ENV NODE_ENV=production
CMD ["node","--require","./bootstrap.cjs","main.js","--userDir","/data"]
