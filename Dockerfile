# MZOUTI Media — internal backend for MARCO-XMD1 (Railway)
# Node 26 + Python 3 + yt-dlp + FFmpeg + PO Token provider bgutil.
# No database, no paid service required.
FROM node:26-bookworm-slim

ARG YT_DLP_VERSION=2026.12.12
ARG BGUTIL_VERSION=2.0.2

ENV NODE_ENV=production \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    NODE_OPTIONS=--max-old-space-size=384 \
    MEDIA_MAX_CONCURRENCY=1 \
    MEDIA_MAX_BYTES=200000000 \
    MEDIA_MAX_DURATION_SECONDS=3600 \
    MEDIA_TIMEOUT_MS=120000 \
    YT_DLP_POT_PROVIDER_URL=http://127.0.0.1:4416

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl ffmpeg git python3 python3-pip \
 && pip3 install --break-system-packages --no-cache-dir "yt-dlp==${YT_DLP_VERSION}" "bgutil-ytdlp-pot-provider==${BGUTIL_VERSION}" \
 && yt-dlp --version \
 && ffmpeg -version | head -1 \
 && python3 --version \
 && node --version \
 && rm -rf /var/lib/apt/lists/*

# Serveur PO Token bgutil (même version que le plugin pip) : génère les
# tokens GVS attendus par YouTube sur les IP de datacenter.
RUN git clone --depth 1 --branch "${BGUTIL_VERSION}" https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git /opt/bgutil-pot-provider \
 && cd /opt/bgutil-pot-provider/server \
 && npm ci --ignore-scripts \
 && npx tsc \
 && test -f build/main.js

WORKDIR /app

COPY package.json package-lock.json* .npmrc ./
RUN npm ci --omit=dev --ignore-scripts || npm install --omit=dev --ignore-scripts

COPY src ./src
COPY README.md ./README.md

RUN useradd --create-home --uid 10001 appuser \
 && mkdir -p /tmp/mzouti-media \
 && chown -R appuser:appuser /app /tmp/mzouti-media /opt/bgutil-pot-provider
USER appuser

EXPOSE 8080
CMD ["sh", "-c", "node /opt/bgutil-pot-provider/server/build/main.js > /tmp/bgutil-pot.log 2>&1 & exec npm start"]
