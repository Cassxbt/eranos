# Eranos

**Savings circles where each member decides how much of their savings others may receive early, and one ME ID ledger caps borrowing across every circle.**

In a rotating savings circle, the members who are paid early are borrowing from the members who wait. When an early recipient stops paying, the waiting members lose money. Today nobody can tell them in advance how much they could lose. And because on-chain circles track members by wallet, a defaulter can simply join the next circle with a new wallet.

Eranos makes that lending explicit, agreed and bounded:

- Each member chooses a limit from 0 to 20% of each contribution. Between any two members, the amount advanced is the smaller of their two limits.
- An advance is exact and needs every named funder's deposit. A missing deposit cancels the whole advance.
- The first missed repayment stops all new advances in that circle. Waiting savers can then take back savings that were never advanced.
- One ledger keyed by **ME ID**, not wallet, caps each person's unsecured advances across all circles. A missed repayment blocks that ME ID from borrowing in every circle.

**Judge path, no wallet:** run the app (below), take Dara's seat on the overview and change her limit, press *Watch the refusal*, then open `/#/proof` for one verdict over the deployed code, every approval, every recorded receipt and every payment.

**Live on ME Hub testnet (`mechain_400-1`)**, with no admin: contract `me1wfk0s3q0nggwj6rkmy7eqs4g0wnyzsgfzk4u8f5tc6v7kvewaejqyalggx`, code `216`.
**Verify it yourself:** run the app and open `/#/proof`, or follow the transactions below.

| Status | What |
|---|---|
| Live on public testnet | Contract, ME ID gate, cross-circle cap, default latch, exit, cure guard, withdrawals. Every step below is a real transaction. |
| Live on public testnet | A wallet with no ME ID is refused before it can propose a circle. |
| Local | Member app, "choose your limit" simulation and wallet-free verifier (Vite + React). Run it with `npm run dev`. |
| Simulation | Dara's limit choice. It runs the same settlement replay that verifies the chain, and matches the contract in all 192 Rust runs of `tests/choice.rs`. |
| Built, signing unverified | Keplr signing from the app. Read-only until a run with a fresh wallet is recorded. |
| Tested, not on chain | ME ID moved to a new wallet, KYC level below 2, a downgraded or inactive ID, and an identity outage at draw time, against a mock of ME Hub's DID module. |
| Not shipped | ME Pass in-app signing (needs ME Open Platform mini-app onboarding). Gas sponsorship. |

## The story on chain

<!-- story:start -->
One unit is 100,000 umec (0.001 test MEC); contribution C = 10 units, cap = 10 units. Proposals and the 15 approvals are in the run log.

| # | Step | Result | Gas | Transaction |
|---|---|---|---|---|
| 1 | a wallet with no ME ID proposes: refused | **refused**: no usable ME ID for me1hyqr23dgdnkmnsn64nfl2utfna8rlsezj07x5n: Generic error: Querier contract error: codespace: did, code: 111 | 222,014 | [`A69E3BBFFD…`](https://www.explorer-testnet.me/en-US/transactions/A69E3BBFFD686732A4514026031248519770673A977E7F8FEC99BC89090C5D18) |
| 2 | lock X (circle 1) | included | 330,207 | [`7FE39D35B9…`](https://www.explorer-testnet.me/en-US/transactions/7FE39D35B94069F3E4FE2FD106C4785710433DF041D72D89676B4D14D1B89055) |
| 3 | X round 1 deposit ben | included | 262,788 | [`B2539EFE8E…`](https://www.explorer-testnet.me/en-US/transactions/B2539EFE8E39B340B8B6065A7BC2A834A9D99E0CC322DACC470070A862471EB5) |
| 4 | X round 1 deposit chi | included | 259,777 | [`E50B80EBD3…`](https://www.explorer-testnet.me/en-US/transactions/E50B80EBD3D38DDB3D88FA3F8ADE56287C08B81D1A8E389D3295F65010D1313D) |
| 5 | X round 1 deposit dara | included | 259,946 | [`481E67DF6C…`](https://www.explorer-testnet.me/en-US/transactions/481E67DF6CE148FCF63E5F6136FFC4323D5B692B998F48D18FE9EADDBD08C860) |
| 6 | X round 1 deposit eli | included | 260,113 | [`B7EA992393…`](https://www.explorer-testnet.me/en-US/transactions/B7EA992393CF4FDBE87AE86F62D75B1236884B3BE8BF50E77A3B5DA589A50065) |
| 7 | X round 1 resolve: Ada draws 6 | included · credited 6 units, advance 6 | 274,292 | [`3C00F72300…`](https://www.explorer-testnet.me/en-US/transactions/3C00F723008422D31F23FCDFBB8021AA2714C437AF2D4A895E82C76097A9DAAE) |
| 8 | Ada withdraws her 6 | included · 6 units | 210,010 | [`5C320F09D7…`](https://www.explorer-testnet.me/en-US/transactions/5C320F09D7ADB0AB5686A636501E94CB1DBA9FBD103735F1BC9C9230E644AFF1) |
| 9 | lock Y asking another 6: refused | **refused**: borrowing capacity exceeded for ME ID 2612197350455: in use 600000, requested 600000, cap 1000000 | 206,747 | [`0260E3B5DD…`](https://www.explorer-testnet.me/en-US/transactions/0260E3B5DD0C28593312A8AF7252C37FEB7B47301C08084DD589A86331970CE2) |
| 10 | lock revised Y for 4 (circle 3) | included | 364,947 | [`F3BD2BDF99…`](https://www.explorer-testnet.me/en-US/transactions/F3BD2BDF997CE7475881F071357BE6B74AEBEC6B3703414A74B483F2A1D533AB) |
| 11 | X round 2 deposit chi | included | 260,163 | [`92B21FC2D1…`](https://www.explorer-testnet.me/en-US/transactions/92B21FC2D1A8A0019FE157829134AC48EE70EDADF6A2D06CF7A474B2358F892C) |
| 12 | X round 2 deposit dara | included | 260,163 | [`2AE0EDE83D…`](https://www.explorer-testnet.me/en-US/transactions/2AE0EDE83D3A7670379B30EE7CECA782BBF5711AA5F70A394B30FA828FA55361) |
| 13 | X round 2 deposit eli | included | 260,131 | [`8E1401B53A…`](https://www.explorer-testnet.me/en-US/transactions/8E1401B53AB0D386164A63D9569F09ED3810E936E513A9D635E8B2ED8386E3A9) |
| 14 | Y round 1 deposit ben | included | 260,113 | [`DE4325CE9D…`](https://www.explorer-testnet.me/en-US/transactions/DE4325CE9D3841F10A0592F0AFAC83FB857CB57268A7F1BEA29967CCD55C6070) |
| 15 | Y round 1 deposit chi | included | 260,280 | [`0CE9D38B56…`](https://www.explorer-testnet.me/en-US/transactions/0CE9D38B56093CBEC5ECA18BE288BE716D496FF7D6585817BD3C8138E4FC25E9) |
| 16 | Y round 1 deposit dara | included | 260,449 | [`C8B669FB49…`](https://www.explorer-testnet.me/en-US/transactions/C8B669FB495EFD97134F220D156F5F92BF38F33F1AA6708FE4B9BF62387BEA28) |
| 17 | Y round 1 deposit eli | included | 260,648 | [`B720B1560F…`](https://www.explorer-testnet.me/en-US/transactions/B720B1560FF320E0A38060E074E08ED8FF2CC4089CE1FF9726180F3FF2126950) |
| 18 | Y round 1 resolve: Ada refused | included · credited 0 units, advance 0 · **advance refused**: recipient ME ID 2612197350455 has an overdue repayment | 253,000 | [`8D83202829…`](https://www.explorer-testnet.me/en-US/transactions/8D8320282912DEFF7B593CB8602071D71BDE24BA1652F97E3FD2DB0F405B2660) |
| 19 | X round 2 resolve: miss latches savings-only | included · credited 8 units, advance 0 · **advance refused**: circle is savings-only after a missed repayment · **missed repayment → savings-only** | 265,367 | [`3B5478222D…`](https://www.explorer-testnet.me/en-US/transactions/3B5478222D48F8630D018A20F0E79ABE594E6B6A2DA4497FB3D90FC47C565B74) |
| 20 | Ben withdraws his 8 | included · 8 units | 209,941 | [`BC8E233243…`](https://www.explorer-testnet.me/en-US/transactions/BC8E233243836BFFEC5A276E1E73D223B4CBCC49E9F5BF2A7D941AAE84D17218) |
| 21 | Eli exits X with his 20 | included · 20 units | 245,643 | [`342144AFD2…`](https://www.explorer-testnet.me/en-US/transactions/342144AFD22872DBF7F0A41C6B82E27F3C05D951E206CA8E56224CBE4899CF95) |
| 22 | Eli withdraws | included · 20 units | 209,943 | [`A37A4B42F4…`](https://www.explorer-testnet.me/en-US/transactions/A37A4B42F43DAC5CFEA68A2193A529931773FD49B5E2BB12073B0320894865DE) |
| 23 | Ada repays 1 of the 2 she owes Ben | included · 1 units | 234,511 | [`79DA1D505D…`](https://www.explorer-testnet.me/en-US/transactions/79DA1D505D3E5AA026027CE3C1918E5A54D7DD5BB14E47E7798D233C5721FEC2) |
| 24 | retry with stale balance: refused | **refused**: outstanding balance changed: expected 200000, actual 100000 | 219,911 | [`6E593CB356…`](https://www.explorer-testnet.me/en-US/transactions/6E593CB3568C04D5B2E6C82845BA2808C088F9851B51E61929AAC6447F01FBCD) |
| 25 | Ben withdraws the 1 | included · 1 units | 209,938 | [`4E61477263…`](https://www.explorer-testnet.me/en-US/transactions/4E61477263469ECD7599DC68C8E8B48A981907314F65C5563792D629767F8197) |
<!-- story:end -->

Three refusals matter, and they are different:
1. **Identity.** A wallet with no ME ID cannot propose a circle. The contract asks ME Hub's identity module, inside the transaction.
2. **Capacity.** Ada's second circle is refused at lock because 6 + 6 exceeds her cap of 10. The whole lock reverts and nothing is reserved. A revised circle asking 4 then locks.
3. **Delinquency.** After Ada misses Ben's repayment in circle X, circle Y settles successfully but withholds her 4, even though every Y member deposited. Y settled before X had recorded the miss: a missed deadline counts as soon as intake closes, so waiting for the first circle to settle would have been too late.

## Why it needs ME ID

Replace the ME ID with a wallet address, and nothing above holds:
- a defaulter starts over with a fresh wallet and a fresh cap;
- one person takes two seats;
- a stale wallet keeps acting after the ME ID moves to another wallet.

The contract reads ME Hub's `x/did` module directly through the CosmWasm Stargate allow-list (`/metaearth.did.Query/Did`):
- **to propose, approve or lock:** an active ME ID at KYC level 2 or above (this deployment), whose current wallet is the signer;
- **before any advance:** the recipient and every member funding it still hold active ME IDs bound to their wallets, and nobody involved is overdue in any circle;
- **to withdraw:** only the ME ID's current active wallet;
- **to settle or repay:** anyone, so a round can never be held hostage.

The wallet check matters because ME Hub keeps answering for an old address after the ID moves to a new wallet. The test `debt_and_capacity_follow_the_me_id_not_the_wallet` fails if positions are keyed by wallet.

## How a circle works

```
propose ─► every member approves the exact terms (SHA-256 digest) ─► lock: reserve each advance against the ME ID cap, atomically
   │
   ▼  each round t (members in a fixed order)
waiting members save C ── earlier recipients repay what they owe member t ── intake closes at the cutoff
   │
   ▼  resolve (anyone may call)
member t receives:  their own savings  +  repayments received  +  their exact advance
(the advance needs every named funder's deposit, an ME ID that verifies, and nobody involved overdue in any circle)
   │
   └── a missed repayment ──► record the debt, block the ME ID, savings-only, waiting members may exit
```

For members i before j, member j advances `x(i,j) = min(q_i, q_j)` to member i. That makes i's early payout `Σ_j x(i,j)`, while j's most-at-risk amount is `Σ_i x(i,j)`. The app shows both before anyone signs. With five members, C = 10 and limits [2,2,2,2,0]:
- **healthy turns** pay 6, 14, 22, 30, 40;
- **if Ada never repays**, they pay 6, 8, 18, 28, 40, and Eli, who chose zero, still gets all 40;
- **Dara** can have 6 at risk and gets no early payout herself. The app says so plainly.

## Verify in 30 seconds

```sh
cd app && npm ci && npm run dev    # then open the printed URL at /#/proof
```

The proof page gives one verdict, **Verified**, **Mismatch** or **Incomplete**, over six groups of checks (`app/src/verify.ts`):
- **deployment:** instantiated code id, no admin, on-chain checksum against the published build, configuration;
- **history coverage:** every indexed transaction read, no repeated pages, every proposal accounted for, batched transactions reported rather than replayed;
- **agreements:** each proposal's SHA-256 terms digest recomputed, approvals and revocations applied in order, every member's approval present before the lock;
- **recorded run:** every transaction in the run log re-fetched, with the same signer, message, funds, outcome, refusal reason and contract events;
- **accounting replay:** every deposit, repayment, settlement, exit, cure and withdrawal recomputed with its own arithmetic (`app/src/replay.ts`);
- **live state:** circles, debts, deadlines, each ME ID's ledger, contract books and the bank balance, read between two blocks with no Eranos transaction in between.

Any contradiction is a mismatch; any missing evidence is incomplete; only complete, matching evidence is verified. Four built-in manipulations must turn it red: one extra umec on a deposit, two swapped withdrawal recipients, and one removed approval. `npm test` runs these and twelve more against a captured copy of the chain data (`app/test/verify.test.ts`).

## Tests

```sh
cd contracts/eranos && cargo test --release
```

| Suite | Tests | What it proves |
|---|---|---|
| `tests/vectors.rs` | 22 | Scenarios A-G from the design brief, with exact amounts: healthy turns, Ada's default, Eli's exit, partial and third-party recovery, the stale-balance guard, the cap refusal followed by the delinquency refusal in both settlement orders, intake-window edges, payment shape, missing funders, formation rules |
| `tests/identity.rs` | 8 | No ME ID, low KYC level and inactive IDs refused; stale wallet refused after a rebind; debt and cap follow the ME ID; a rebind before a member's turn keeps their advance; an identity outage cancels a draw without recording a default; coins sent straight to the contract are reported as surplus |
| `tests/review_findings.rs` | 8 | Adversarial review: five reproduced defects now fixed (rebind before turn, unbounded interval, `u64::MAX` interval, inactive funder, no surplus reporting), out-of-range indices, zero and multi-coin payments, and hostile histories with rebinds, lapses and out-of-order settlement |
| `tests/release_review.rs` | 6 | Release review: KYC level 5 accepted, oversized contributions refused instead of overflowing, unsafe instantiation refused, only a listed member may propose, exiting frees the member's circle slot, and 15 seats in four overlapping circles settle exactly |
| `tests/independent_astra.rs` | 5 | Independent review: a missing zero-limit member does not cancel a draw, KYC is checked at formation, a finished circle can still be repaid, late settlement extends the calendar, stray coins stay reported as surplus |
| `tests/choice.rs` | 1 (192 runs) | Dara's limit of 0, 1 or 2 under all 64 repayment patterns; writes the vectors the app's simulator must reproduce |
| `tests/random_histories.rs` | 1 (2,000 seeded runs) | About 57,000 random calls; every invariant holds after each one |
| unit | 2 | Enum decoding, including the proto's trailing-space names; the protobuf request encoding |

After every call, accepted or rejected, the test harness checks:
- contract books equal the native balance a real bank module would hold;
- each ME ID's ledger equals its undrawn reservations plus unpaid principal;
- no saver holds claims above deposits × limit;
- a rejected call changes nothing;
- no event attribute is empty (wasmd rejects them).

The app has its own suite:

```sh
cd app && npm ci && npm test       # simulator vs the 192 contract runs; 17 proof-verdict cases
npm run typecheck && npm run lint && npm run build
```

## Reproduce the contract build

```sh
cd contracts/eranos
RUSTC_BOOTSTRAP=1 RUSTFLAGS="-C target-cpu=mvp -C link-arg=--allow-undefined" \
  cargo build --release --locked --lib --target wasm32-unknown-unknown -Zbuild-std=std,panic_abort
shasum -a 256 target/wasm32-unknown-unknown/release/eranos.wasm   # compare with artifacts/checksums.txt
```

This needs a stable Rust toolchain with the `wasm32-unknown-unknown` target and `rust-src` (`rustup target add wasm32-unknown-unknown && rustup component add rust-src`). The checksum in `artifacts/checksums.txt` was produced on macOS (aarch64) with rustc 1.99.1; the deployed code reports the same checksum, which `/#/proof` checks.

## Run the testnet story yourself

```sh
export MED=/path/to/med                # an ME Hub v2.0.20 binary; only needed to write to the chain
./scripts/deploy-testnet.sh          # store and instantiate with no admin
python3 -I scripts/scenario.py       # five members, two circles, cap refusal, default, exit, cure
python3 -I scripts/export-evidence.py
```

The scripts sign with disposable keys in a git-ignored `.keys/`, each bound to a faucet-issued testnet ME ID (Advanced Verification, which reads back as `KYC_LEVEL_TWO`).

## Design evolution since registration

Our November registration described pooled payouts with holdbacks, everyone contributing from round one, an allowance that grows with each completed circle, AI explanations, ME Pass signing and gas sponsorship. After two independent reviews and adversarial testing, we changed:
- **Pooled holdbacks became individually approved advances.** Members save before their turn and repay only what they actually received. A newcomer defaults to zero exposure.
- **The growing allowance became a fixed per-ME-ID cap.** Counting completed circles rewards trivial activity.
- **The "AI explanation" is a deterministic preview.** Every action's plain-language preview is computed from the exact message and live contract state. No model is involved, and we do not call it AI.
- **Signing uses Keplr with Ethermint `eth_secp256k1`.** ME Pass can only sign inside its mini-app host, which needs Open Platform onboarding.
- **Gas sponsorship is not in this build.**

## Limits

- Pilot on testnet; not audited. Do not hold real savings in it.
- A round lasts at most 30 days, but a round only ends when someone settles it, so a late settlement extends the calendar.
- Withdrawals need the ME ID's current, active wallet. If the issuer marks an ID inactive, its holder waits until it is active again.
- Every transaction costs a network fee, refused ones included. With demo amounts of 0.001 MEC the fees are large relative to the principal; they are not part of the circle's accounting.
- The cap is per deployment. It does not see other apps, other contracts or duplicate real-world identities.
- Advances are small by design: at most 20% of each contribution per pair. Later members carry risk with no financial return, like the late seats of any savings circle.
- The verifier trusts the public node for availability. It is not a light client, and an ME ID's past status cannot be recovered from message history alone.
- Each round needs someone to send a transaction to settle it.

## Layout

```
contracts/eranos/   CosmWasm contract (Rust), 53 tests including 2,000 random histories and two independent review suites
app/                member app, limit simulator and wallet-free verifier (React, TypeScript), with its own tests
scripts/            testnet deploy, scenario runner, evidence export
artifacts/          wasm, checksums, deployment record, per-transaction run logs
docs/DECISIONS.md   implementation decisions and why
```

Built by XI LABS for Meta Earth Hackathon 2026: HARBOR (On-chain Finance and Trading). Licensed under Apache-2.0.
