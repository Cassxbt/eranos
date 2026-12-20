# Eranos

**Savings circles where each member decides how much of their savings others may receive early, and one ME ID ledger caps borrowing across every circle.**

In a rotating savings circle, the members who are paid early are borrowing from the members who wait. When an early recipient stops paying, the waiting members lose money. Today nobody can tell them in advance how much they could lose. And because on-chain circles track members by wallet, a defaulter can simply join the next circle with a new wallet.

Eranos makes that lending explicit, agreed and bounded:

- Each member chooses a limit from 0 to 20% of each contribution. Between any two members, the amount advanced is the smaller of their two limits.
- An advance is exact and needs every named funder's deposit. A missing deposit cancels the whole advance.
- The first missed repayment stops all new advances in that circle. Waiting savers can then take back savings that were never advanced.
- One ledger keyed by **ME ID**, not wallet, caps each person's unsecured advances across all circles. A missed repayment blocks that ME ID from borrowing in every circle.

**Live on ME Hub testnet (`mechain_400-1`)**, with no admin: contract `me1954xuh6mlrtm3l85gmhnf6ekx3npa2g0x6vcu722zfjuemm0la6sudk3aj`, code `212`.
**Verify it yourself:** run the app and open `/#/proof`. It replays the contract's whole history from a public node, with no wallet. Or follow the transactions below.

| Status | What |
|---|---|
| Live on public testnet | Contract, ME ID gate, cross-circle cap, default latch, exit, cure guard, withdrawals. Every step below is a real transaction. |
| Local | Member app and verifier (Vite + React). Run it with `npm run dev`. |
| Tested, not on chain | ME ID moved to a new wallet (rebind) and an identity outage at draw time. Both are covered by contract tests against a mock of ME Hub's DID module. |
| Not shipped | ME Pass in-app signing. It needs ME Open Platform mini-app onboarding. Gas sponsorship. |

## The story on chain

<!-- story:start -->
One unit is 100,000 umec (0.001 test MEC); contribution C = 10 units, cap = 10 units. Proposals and the 15 approvals are in the run log.

| # | Step | Result | Gas | Transaction |
|---|---|---|---|---|
| 1 | lock X (circle 1) | included | 330,231 | [`EF1DB6EEDA…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/EF1DB6EEDA532BEC8B8515A3E6369229AC257B3D940C9678E17DDDD55772CFF6) |
| 2 | X round 1 deposit ben | included | 262,812 | [`F6C39D3303…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/F6C39D33030EE09B325960BF7099C71627873A0684CFCD044FBBCF6860D5DA25) |
| 3 | X round 1 deposit chi | included | 259,801 | [`BE8064FD0A…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/BE8064FD0AD1341835EFCEC3BCF20513AF330104DF80BC9A4A602AE52D011DB1) |
| 4 | X round 1 deposit dara | included | 259,970 | [`F6793689BC…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/F6793689BCCB3D7D4B93E0EE6BDE7566BF8A5044DFAF9F2B8D3F5D2FFB246904) |
| 5 | X round 1 deposit eli | included | 260,137 | [`F6C1C65B06…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/F6C1C65B06A81DCEE1C9B12DC18816A8231EC479489D49A7A288214F64B058B2) |
| 6 | X round 1 resolve: Ada draws 6 | included · credited 6 units, advance 6 | 274,316 | [`E547AC569E…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/E547AC569EA0CC759D48EAA98B50759E26D8A99416D2D161F32AC41C6CD0DC12) |
| 7 | Ada withdraws her 6 | included · 6 units | 210,034 | [`F528E8B42E…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/F528E8B42E4584ED585FEA0FE9771AEF7EE9AF9FB31A3F080FC52F8A2B9B66A2) |
| 8 | lock Y asking another 6: refused | **refused**: borrowing capacity exceeded for ME ID 2612197350455: in use 600000, requested 600000, cap 1000000 | 206,771 | [`31E0A384AF…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/31E0A384AF9945C2646D25483B4E2DF1D8E13B136A26170E287EFCF4C29B8B48) |
| 9 | lock revised Y for 4 (circle 3) | included | 364,971 | [`9AB23D63D4…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/9AB23D63D417C88B817C8A7411484F4079FFC80468800E602DF4F0779DD4F6E6) |
| 10 | X round 2 deposit chi | included | 260,187 | [`FF4710F23D…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/FF4710F23DE514C8F557703F357FC0987963951771E60C4DCF1C02D3D098B980) |
| 11 | X round 2 deposit dara | included | 260,187 | [`066E46EC8C…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/066E46EC8C378F9A9AA51C76AC6E452942C67E33B05368EC9E5A4736D7E814AB) |
| 12 | X round 2 deposit eli | included | 260,155 | [`B05CE98E93…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/B05CE98E933864FAE93AF476207F6AAC99D0BC042CB52A36484051ECBDCE9D08) |
| 13 | Y round 1 deposit ben | included | 260,137 | [`E1AD3EC0FF…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/E1AD3EC0FF8AB8BCD248DFBA54B1FD0327C2F4D9152822CC8C29211AECCF3903) |
| 14 | Y round 1 deposit chi | included | 260,304 | [`C6B34BEB74…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/C6B34BEB7447E78DC68484081F3170C40AF3DD6222446046ABB946AB0A0CE39A) |
| 15 | Y round 1 deposit dara | included | 260,473 | [`61E5142F7C…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/61E5142F7CE02154D471E96F63DAAD7067590C6216DB6F5023BDED62E9229729) |
| 16 | Y round 1 deposit eli | included | 260,672 | [`0C34483974…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/0C3448397490A5EE4A1424586131FF998A42E0C652E3D43D3795BB3B80B7E026) |
| 17 | Y round 1 resolve: Ada refused | included · credited 0 units, advance 0 · **advance refused**: recipient ME ID 2612197350455 has an overdue repayment | 253,024 | [`08882EABA6…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/08882EABA645BD3BD11E3CAC9DCE257FB503E6DB8CC655276B0BA293E5303D95) |
| 18 | X round 2 resolve: miss latches savings-only | included · credited 8 units, advance 0 · **advance refused**: circle is savings-only after a missed repayment · **missed repayment → savings-only** | 265,391 | [`F7D7AE0947…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/F7D7AE0947F13E5DA77A4D1C1C06A946CCC8CB08DBB6B1D8EECEB611AD1525F6) |
| 19 | Ben withdraws his 8 | included · 8 units | 209,965 | [`5FBBF569AD…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/5FBBF569AD7D4D377BFF0453CE45B0621771F337C542905EF9356D5324C49704) |
| 20 | Eli exits X with his 20 | included · 20 units | 244,660 | [`AE55B4869E…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/AE55B4869E6F6E40D6FBA2D24F3100426A92EEDEC7AC283045B99FD37F5A65B3) |
| 21 | Eli withdraws | included · 20 units | 209,967 | [`B0B8658267…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/B0B86582670A366D9E40E56BAA12937B298E3A66A9E334D795DD85892FC42156) |
| 22 | Ada repays 1 of the 2 she owes Ben | included · 1 units | 234,535 | [`7A402508EE…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/7A402508EEA81181F8A3A983117178C939C576B652BF0909E131EC19568333A1) |
| 23 | retry with stale balance: refused | **refused**: outstanding balance changed: expected 200000, actual 100000 | 219,935 | [`69B643BC2C…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/69B643BC2CCD30B6663B2EA4BC5EAE7B9DC2A45E1C7711B0C57C4A460C24B4F9) |
| 24 | Ben withdraws the 1 | included · 1 units | 209,962 | [`CEC7985265…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/CEC798526568751EE1AF6202062B812BFAF6F70CF4EA34E4062938D3CE5B19FC) |
<!-- story:end -->

Two refusals matter, and they are different:
1. **Capacity.** Ada's second circle is refused at lock because 6 + 6 exceeds her cap of 10. The whole lock reverts and nothing is reserved.
2. **Delinquency.** After Ada misses Ben's repayment in circle X, circle Y settles successfully but refuses to pay out her advance, even though every Y member deposited. This happens even if Y settles before X, because a missed deadline counts as soon as intake closes.

## Why it needs ME ID

Replace the ME ID with a wallet address, and nothing above holds:
- a defaulter starts over with a fresh wallet and a fresh cap;
- one person takes two seats;
- a stale wallet keeps acting after the ME ID moves to another wallet.

The contract reads ME Hub's `x/did` module directly through the CosmWasm Stargate allow-list (`/metaearth.did.Query/Did`). It requires an active ME ID at the configured KYC level, and requires that the ID's current wallet is the signer. That last check matters because ME Hub keeps answering for an old address after the ID moves to a new wallet. The test `debt_and_capacity_follow_the_me_id_not_the_wallet` fails if positions are keyed by wallet.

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

The proof page:
- checks the on-chain code checksum against the published build and confirms there is no admin;
- reads every indexed transaction and detects pagination gaps;
- replays each deposit, repayment and settlement with its own arithmetic (`app/src/replay.ts`);
- compares the result with the contract's events, its live state and the bank balance it actually holds.

Two built-in tampering tests must fail: adding 1 umec to one deposit, and swapping two withdrawal recipients. A dead node is shown as unavailable, never as a green check.

## Tests

```sh
cd contracts/eranos && cargo test --release
```

| Suite | Tests | What it proves |
|---|---|---|
| `tests/vectors.rs` | 22 | Scenarios A-G from the design brief, with exact amounts: healthy turns, Ada's default, Eli's exit, partial and third-party recovery, the stale-balance guard, the cap refusal followed by the delinquency refusal in both settlement orders, intake-window edges, payment shape, missing funders, formation rules |
| `tests/identity.rs` | 8 | No ME ID, low KYC level and inactive IDs refused; stale wallet refused after a rebind; debt and cap follow the ME ID; a rebind before a member's turn keeps their advance; an identity outage cancels a draw without recording a default; coins sent straight to the contract are reported as surplus |
| `tests/review_findings.rs` | 8 | Adversarial review: five reproduced defects now fixed (rebind before turn, unbounded interval, `u64::MAX` interval, inactive funder, no surplus reporting), out-of-range indices, zero and multi-coin payments, and hostile histories with rebinds, lapses and out-of-order settlement |
| `tests/random_histories.rs` | 1 (2,000 seeded runs) | About 57,000 random calls; every invariant holds after each one |
| unit | 2 | Enum decoding, including the proto's trailing-space names; the protobuf request encoding |

After every call, accepted or rejected, the test harness checks:
- contract books equal the native balance a real bank module would hold;
- each ME ID's ledger equals its undrawn reservations plus unpaid principal;
- no saver holds claims above deposits × limit;
- a rejected call changes nothing;
- no event attribute is empty (wasmd rejects them).

## Run the testnet story yourself

```sh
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
- The cap is per deployment. It does not see other apps, other contracts or duplicate real-world identities.
- Advances are small by design: at most 20% of each contribution per pair. Later members carry risk with no financial return, like the late seats of any savings circle.
- The verifier trusts the public node for availability. It is not a light client, and an ME ID's past status cannot be recovered from message history alone.
- Each round needs someone to send a transaction to settle it.

## Layout

```
contracts/eranos/   CosmWasm contract (Rust), 41 tests including 2,000 random histories and an adversarial suite
app/                member app and wallet-free verifier (React, TypeScript)
scripts/            testnet deploy, scenario runner, evidence export
artifacts/          wasm, checksums, deployment record, per-transaction run logs
docs/DECISIONS.md   implementation decisions and why
```

Built by XI LABS for Meta Earth Hackathon 2026: HARBOR (On-chain Finance and Trading). Licensed under Apache-2.0.
