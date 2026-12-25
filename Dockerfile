# MZOUTI Media — internal backend for MARCO-XMD1 (Railway)
# Node 26 + Python 3 + yt-dlp + FFmpeg. No database, no paid service required.
FROM node:26-bookworm-slim

ARG YT_DLP_VERSION=2026.12.12

ENV NODE_ENV=production \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    NODE_OPTIONS=--max-old-space-size=384 \
    MEDIA_MAX_CONCURRENCY=1 \
    MEDIA_MAX_BYTES=200000000 \
    MEDIA_MAX_DURATION_SECONDS=3600 \
    MEDIA_TIMEOUT_MS=120000

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl ffmpeg python3 python3-pip \
 && pip3 install --break-system-packages --no-cache-dir "yt-dlp==${YT_DLP_VERSION}" \
 && yt-dlp --version \
 && ffmpeg -version | head -1 \
 && python3 --version \
 && node --version \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json* .npmrc ./
RUN npm ci --omit=dev --ignore-scripts || npm install --omit=dev --ignore-scripts

COPY src ./src
COPY public ./public
COPY README.md ./README.md

RUN useradd --create-home --uid 10001 appuser \
 && mkdir -p /tmp/mzouti-media \
 && chown -R appuser:appuser /app /tmp/mzouti-media
USER appuser

EXPOSE 8080
CMD ["npm", "start"]
