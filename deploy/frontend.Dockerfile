# syntax=docker/dockerfile:1
# ============================================================
# VotoChain CIP - imagen del frontend Angular + Nginx (Carril 1)
# Contexto de build: raiz del monorepo (votochain-cip/)
#   docker build -f deploy/frontend.Dockerfile \
#     --build-arg NPM_TOKEN=<PAT con read:packages> \
#     -t votochain-frontend .
#
# NPM_TOKEN es OBLIGATORIO en build para descargar @conecta-labs/ui del
# registro privado de GitHub Packages. Solo se usa en la etapa build; no se
# hornea en la imagen runtime ni se guarda en el repositorio.
#
# Runtime configurable por variables de entorno del contenedor:
#   API_UPSTREAM (default http://api:8000)
#   APP_DATA_SOURCE, APP_ALLOW_TEMPORARY_DEMO, APP_API_URL
#   APP_CHAIN_ID, APP_CHAIN_NAME, APP_CHAIN_RPC_URL,
#   APP_CHAIN_CONTRACT_ADDRESS, APP_CHAIN_CREDENTIAL_CONTRACT_ADDRESS,
#   APP_CHAIN_EXPLORER_BASE_URL
# ============================================================

ARG FRONTEND_DIR=frontend
ARG NODE_IMAGE=node:22-alpine
ARG NGINX_IMAGE=nginx:1.27-alpine

FROM ${NODE_IMAGE} AS build
ARG FRONTEND_DIR
ARG NPM_TOKEN
WORKDIR /src

# .npmrc declara el scope @conecta-labs -> npm.pkg.github.com
COPY ${FRONTEND_DIR}/package.json ${FRONTEND_DIR}/package-lock.json* ${FRONTEND_DIR}/.npmrc ./

RUN set -eu; \
    if [ -z "${NPM_TOKEN:-}" ]; then \
        echo "ERROR: falta el build arg NPM_TOKEN (PAT de GitHub con scope read:packages para @conecta-labs/ui)" >&2; \
        exit 1; \
    fi; \
    printf '\n//npm.pkg.github.com/:_authToken=%s\n' "$NPM_TOKEN" >> .npmrc; \
    if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi; \
    rm -f .npmrc

COPY ${FRONTEND_DIR}/ ./
RUN npm run build

FROM ${NGINX_IMAGE} AS runtime

# Plantilla de Nginx (se renderiza al arrancar con API_UPSTREAM) y entrypoints
COPY deploy/nginx/frontend.conf /etc/nginx/votochain/frontend.conf.template
COPY deploy/docker-entrypoint.d/30-votochain-nginx.sh /docker-entrypoint.d/30-votochain-nginx.sh
COPY deploy/docker-entrypoint.d/40-votochain-config.sh /docker-entrypoint.d/40-votochain-config.sh
RUN chmod +x /docker-entrypoint.d/30-votochain-nginx.sh /docker-entrypoint.d/40-votochain-config.sh

# Copia el directorio que contiene index.html (Angular application builder:
# dist/<proyecto>/browser) a la raiz estatica de Nginx.
COPY --from=build /src/dist /tmp/dist
RUN set -eux; \
    index="$(find /tmp/dist -name index.html -type f | head -n 1)"; \
    test -n "$index"; \
    mkdir -p /usr/share/nginx/html; \
    cp -r "$(dirname "$index")"/. /usr/share/nginx/html/; \
    rm -rf /tmp/dist

# Validacion en build con la configuracion por defecto de Compose.
# proxy_pass usa variable + resolver, por lo que no requiere DNS en build.
ENV API_UPSTREAM=http://api:8000
RUN envsubst '${API_UPSTREAM}' < /etc/nginx/votochain/frontend.conf.template > /etc/nginx/conf.d/default.conf \
    && nginx -t

EXPOSE 80

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
    CMD wget -qO- http://127.0.0.1/healthz >/dev/null || exit 1
