#!/usr/bin/env bash
# Stores artifacts/eranos.wasm on ME Hub testnet and instantiates it with no admin.
set -euo pipefail
source "$(dirname "$0")/testnet-env.sh"
hash_of() { python3 -c 'import json,sys; print(json.loads(sys.stdin.read().splitlines()[-1])["txhash"])'; }
attr_of() { curl -s "$LCD/cosmos/tx/v1beta1/txs/$1" | python3 -c "import json,sys; t=json.load(sys.stdin)['tx_response']; print([a['value'] for l in t['logs'] for e in l['events'] if e['type']=='$2' for a in e['attributes'] if a['key']=='$3'][0])"; }

STORE=$(tx wasm store "$ROOT/artifacts/eranos.wasm" --from ada 2>/dev/null | hash_of); wait_tx "$STORE" | cut -c1-120
CODE=$(attr_of "$STORE" store_code code_id)
CHECKSUM=$(attr_of "$STORE" store_code code_checksum)
INIT='{"denom":"umec","min_kyc_level":2,"borrow_cap":"1000000","max_active_circles":4,"max_seats":15,"min_interval_secs":30,"formation_secs":3600}'
INST=$(tx wasm instantiate "$CODE" "$INIT" --label eranos-harbor --no-admin --from ada 2>/dev/null | hash_of); wait_tx "$INST" | cut -c1-120
CONTRACT=$(attr_of "$INST" instantiate _contract_address)
cat > "$ROOT/artifacts/testnet-deployment.json" <<JSON
{"chain_id":"$CHAIN_ID","code_id":$CODE,"checksum":"$CHECKSUM","contract":"$CONTRACT","store_tx":"$STORE","instantiate_tx":"$INST","instantiate_msg":$INIT}
JSON
cat "$ROOT/artifacts/testnet-deployment.json"
