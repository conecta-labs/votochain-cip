#!/bin/sh
# Genera /usr/share/nginx/html/config.json en runtime a partir de variables de entorno.
# El frontend Angular lo carga antes de arrancar (RuntimeConfigService).
# Valores por defecto: dataSource=api, apiUrl=/api/v1, red local Hardhat 31337.
set -eu

OUT="/usr/share/nginx/html/config.json"
TMP="${OUT}.tmp"

escape() {
    printf '%s' "$1" | tr -d '\r\n' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'
}

DATA_SOURCE="${APP_DATA_SOURCE:-api}"
ALLOW_DEMO_RAW="${APP_ALLOW_TEMPORARY_DEMO:-false}"
API_URL="${APP_API_URL:-/api/v1}"
CHAIN_ID="${APP_CHAIN_ID:-31337}"
CHAIN_NAME="${APP_CHAIN_NAME:-VotoChain Local (Hardhat)}"
RPC_URL="${APP_CHAIN_RPC_URL:-http://127.0.0.1:8545}"
CONTRACT="${APP_CHAIN_CONTRACT_ADDRESS:-0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512}"
CREDENTIAL_CONTRACT="${APP_CHAIN_CREDENTIAL_CONTRACT_ADDRESS:-0x5FbDB2315678afecb367f032d93F642f64180aa3}"
EXPLORER="${APP_CHAIN_EXPLORER_BASE_URL:-}"

case "$ALLOW_DEMO_RAW" in
    true|TRUE|1|yes|YES) ALLOW_DEMO_JSON=true ;;
    *) ALLOW_DEMO_JSON=false ;;
esac

case "$CHAIN_ID" in
    ''|*[!0-9]*)
        echo "ERROR: APP_CHAIN_ID debe ser numerico (recibido: $CHAIN_ID)" >&2
        exit 1
        ;;
esac

cat > "$TMP" <<EOF
{
  "dataSource": "$(escape "$DATA_SOURCE")",
  "allowTemporaryDemo": $ALLOW_DEMO_JSON,
  "apiUrl": "$(escape "$API_URL")",
  "chain": {
    "chainId": $CHAIN_ID,
    "chainName": "$(escape "$CHAIN_NAME")",
    "rpcUrl": "$(escape "$RPC_URL")",
    "contractAddress": "$(escape "$CONTRACT")",
    "credentialContractAddress": "$(escape "$CREDENTIAL_CONTRACT")",
    "explorerBaseUrl": "$(escape "$EXPLORER")",
    "nativeCurrency": {
      "name": "Ether",
      "symbol": "ETH",
      "decimals": 18
    }
  }
}
EOF

mv "$TMP" "$OUT"
echo "VotoChain runtime config.json generado (dataSource=$DATA_SOURCE, chainId=$CHAIN_ID, apiUrl=$API_URL)"
