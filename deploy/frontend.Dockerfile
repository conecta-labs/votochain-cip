# syntax=docker/dockerfile:1
# ============================================================
# VotoChain CIP - imagen del frontend Angular + Nginx (Carril 1)
# Contexto de build: raiz del monorepo (votochain-cip/)
#   docker build -f deploy/frontend.Dockerfile -t votochain-frontend .
# Requiere que exista frontend/ (Angular + Conecta UI) con scripts "build".
# ============================================================

ARG FRONTEND_DIR=frontend
ARG NODE_IMAGE=node:22-alpine

FROM ${NODE_IMAGE} AS build
ARG FRONTEND_DIR
WORKDIR /src

COPY ${FRONTEND_DIR}/package.json ${FRONTEND_DIR}/package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi

COPY ${FRONTEND_DIR}/ ./
RUN npm run build

FROM nginx:1.27-alpine AS runtime

COPY deploy/nginx/frontend.conf /etc/nginx/conf.d/default.conf

# Copia el directorio que contiene index.html (Angular application builder:
# dist/<proyecto>/browser) a la raiz estatica de Nginx.
COPY --from=build /src/dist /tmp/dist
RUN set -eux; \
    index="$(find /tmp/dist -name index.html -type f | head -n 1)"; \
    test -n "$index"; \
    mkdir -p /usr/share/nginx/html; \
    cp -r "$(dirname "$index")"/. /usr/share/nginx/html/; \
    rm -rf /tmp/dist

EXPOSE 80

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
    CMD wget -qO- http://127.0.0.1/healthz >/dev/null || exit 1

# La configuracion de Nginx se valida en build
RUN nginx -t
