#!/bin/sh
# Renderiza la plantilla de Nginx con API_UPSTREAM y valida la configuracion.
# API_UPSTREAM por defecto: http://api:8000 (servicio "api" de Docker Compose).
# En Dokploy con servicios separados: p.ej. http://block-api:8000 (sin barra final)
# o la URL interna/pública de la API.
set -eu

TEMPLATE="/etc/nginx/votochain/frontend.conf.template"
TARGET="/etc/nginx/conf.d/default.conf"

API_UPSTREAM="${API_UPSTREAM:-http://api:8000}"
# Evita barra final: con proxy_pass por variable una URI "/" reemplazaria la ruta original
API_UPSTREAM="${API_UPSTREAM%/}"
export API_UPSTREAM

envsubst '${API_UPSTREAM}' < "$TEMPLATE" > "$TARGET"
nginx -t
