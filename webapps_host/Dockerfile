FROM ghcr.io/home-assistant/base:3.24
RUN apk add --no-cache nodejs npm
WORKDIR /opt/webapps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY server ./server
COPY tools ./tools
COPY config ./config
COPY bundled ./bundled
COPY THIRD_PARTY_NOTICES.md ./
ENV DATA_DIR=/config SEED_DIR=/opt/webapps/bundled HA_OPTIONS_PATH=/data/options.json NODE_ENV=production
EXPOSE 8099 8100
CMD ["/usr/bin/with-contenv", "node", "/opt/webapps/server/index.mjs"]