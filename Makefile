# One command for everything a reviewer needs, with no wallet, no secrets and no network writes.
# Prerequisites: Rust stable with wasm32-unknown-unknown and rust-src, Node 22, Google Chrome.
# Live reads are separate and opt-in: `make live`.

CHECKSUM := $(shell python3 -c "import json;print(json.load(open('artifacts/testnet-deployment.json'))['checksum'])")

.PHONY: verify contract app browser wasm live

verify: contract app browser wasm

contract:
	cd contracts/eranos && CARGO_TARGET_DIR=target/native cargo test --release --locked

app:
	cd app && npm ci && npm run lint && npm run typecheck && npm test && npm run build && npm run build:signing

browser:
	cd app && node e2e/public.mjs && node e2e/wallet.mjs

wasm:
	cd contracts/eranos && RUSTC_BOOTSTRAP=1 RUSTFLAGS="-C target-cpu=mvp -C link-arg=--allow-undefined" CARGO_TARGET_DIR=target/wasm \
	  cargo build --release --locked --lib --target wasm32-unknown-unknown -Zbuild-std=std,panic_abort
	@got=$$(shasum -a 256 contracts/eranos/target/wasm/wasm32-unknown-unknown/release/eranos.wasm | cut -d' ' -f1); \
	  echo "rebuilt  $$got"; echo "deployed $(CHECKSUM)"; test "$$got" = "$(CHECKSUM)"

live:
	cd app && npm run live
