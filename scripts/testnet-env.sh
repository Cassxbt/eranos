# Source from bash: shared settings for driving the ME Hub public testnet with the local med CLI.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# MED points at an ME Hub v2.0.20 `med` binary; defaults to the one built next to this repo.
MED="${MED:-$ROOT/../localnet/bin/med}"
export DYLD_LIBRARY_PATH="$(dirname "$MED")"
CHAIN_ID=mechain_400-1
RPC=https://beta-hub-26657.explorer-testnet.me:443
LCD=https://beta-hub-1317.explorer-testnet.me
KEYS=(--keyring-backend test --home "$ROOT/.keys/testnet")
NET=(--node "$RPC" --chain-id "$CHAIN_ID")
TX=(--gas auto --gas-adjustment 1.5 --gas-prices 0.03umec -y -o json)
DENOM=umec

addr() { "$MED" keys show "$1" -a "${KEYS[@]}"; }
q() { "$MED" q "$@" "${NET[@]}" -o json; }
tx() { "$MED" tx "$@" "${KEYS[@]}" "${NET[@]}" "${TX[@]}"; }

# Waits for inclusion and prints "code height gas_used/gas_wanted fee txhash raw_log".
wait_tx() {
  local hash=$1 r
  for _ in $(seq 1 30); do
    r=$(curl -s "$LCD/cosmos/tx/v1beta1/txs/$hash")
    if echo "$r" | grep -q '"tx_response"'; then
      echo "$r" | python3 -c 'import json,sys; t=json.load(sys.stdin)["tx_response"]; fee=json.loads(json.dumps(t["tx"]["auth_info"]["fee"]["amount"])); print(t["code"], t["height"], t["gas_used"]+"/"+t["gas_wanted"], fee, t["txhash"], t["raw_log"][:300])'
      return
    fi
    sleep 2
  done
  echo "timeout $hash"
}
