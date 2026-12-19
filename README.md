# Eranos

**Savings circles where each member decides how much of their savings others may receive early, and one ME ID ledger caps borrowing across every circle.**

In a rotating savings circle, the members who are paid early are borrowing from the members who wait. When an early recipient stops paying, the waiting members lose money. Today nobody can tell them in advance how much they could lose. And because on-chain circles track members by wallet, a defaulter can simply join the next circle with a new wallet.

Eranos makes that lending explicit, agreed and bounded:

- Each member chooses a limit from 0 to 20% of each contribution. Between any two members, the amount advanced is the smaller of their two limits.
- An advance is exact and needs every named funder's deposit. A missing deposit cancels the whole advance.
- The first missed repayment stops all new advances in that circle. Waiting savers can then take back savings that were never advanced.
- One ledger keyed by **ME ID**, not wallet, caps each person's unsecured advances across all circles. A missed repayment blocks that ME ID from borrowing in every circle.

**Live on ME Hub testnet (`mechain_400-1`)**, with no admin: contract `me17v6x7y4x6zvplrlcnq2el8fphwr3wak3kusrjgwgm5na4fehhsjsvawkll`, code `205`.
**Verify it yourself:** run the app and open `/#/proof`. It replays the contract's whole history from a public node, with no wallet. Or follow the transactions below.

| Status | What |
|---|---|
| Live on public testnet | Contract, ME ID gate, cross-circle cap, default latch, exit, cure guard, withdrawals. Every step below is a real transaction. |
| Local | Member app and verifier (Vite + React). Run it with `npm run dev`. |
| Tested, not on chain | ME ID moved to a new wallet (rebind) and an identity outage at draw time. Both are covered by contract tests against a mock of ME Hub's DID module. |
| Not shipped | ME Pass in-app signing. It needs ME Open Platform mini-app onboarding. Gas sponsorship. |

## The story on chain

One unit is 100,000 umec (0.001 test MEC); contribution C = 10 units, cap = 10 units. Proposals and the 15 approvals are in the run log.

| # | Step | Result | Gas | Transaction |
|---|---|---|---|---|
| 1 | lock X (circle 1) | included | 330,207 | [`0141FB03D9…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/0141FB03D93C0D7A32465A46993B65D5A4D31ED402489A2E084B1176AC76EC1A) |
| 2 | X round 1 deposit ben | included | 262,788 | [`6648510959…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/6648510959D11B5E3EF6D0AB7958C40643FD697A7D1E5EA77B5E2B14111EA77F) |
| 3 | X round 1 deposit chi | included | 259,777 | [`E30C4D1D6C…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/E30C4D1D6C36AB17B20C11A6F1981E18B87F9793183AD501C07A587B380E41A3) |
| 4 | X round 1 deposit dara | included | 259,946 | [`605D6C288A…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/605D6C288A88188848E0766A1C1D73B8CF5BD2EA22593AFDB7ACDE740AFA6D55) |
| 5 | X round 1 deposit eli | included | 260,113 | [`74548F6A87…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/74548F6A874A5FB392F888C32517DD9173ACF03DAC906E7B181E35E73ED44024) |
| 6 | X round 1 resolve: Ada draws 6 | included · credited 6 units, advance 6 | 265,867 | [`D2A75BF481…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/D2A75BF481F582E41CD0570F749C9E9BEEC1464E7BB285D9B2FEC0ED4FF1790D) |
| 7 | Ada withdraws her 6 | included · 6 units | 210,010 | [`1041F742B6…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/1041F742B691BA4D7E94194104B374E1009C86960717315C750F8E2612CC0BF0) |
| 8 | lock Y asking another 6: refused | **refused**: borrowing capacity exceeded for ME ID 2612197350455: in use 600000, requested 600000, cap 1000000 | 206,747 | [`13C32C8685…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/13C32C8685E9DDE11A20CC457D99756D24FA4DF8922429A6A0E6866391863DC2) |
| 9 | lock revised Y for 4 (circle 3) | included | 364,947 | [`3115ED1090…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/3115ED1090F849C5CB9EA062D3037363F6E07267FB77357C90C4B21373B5D3BD) |
| 10 | X round 2 deposit chi | included | 260,163 | [`D8E6FFF6B7…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/D8E6FFF6B77198409DC1836BF7B63D5DE2467CF8967C674549ED7C9C12E8B4D2) |
| 11 | X round 2 deposit dara | included | 260,163 | [`62F7AB9B87…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/62F7AB9B87517DBA1FF136F74618F2C27A69689DB891F3B776175316FBF7EB00) |
| 12 | X round 2 deposit eli | included | 260,131 | [`013032AEC1…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/013032AEC1A5A079F1F068CEC9152C4B0CEFC3EA0350673330537073420A5103) |
| 13 | Y round 1 deposit ben | included | 260,113 | [`E8634F2F40…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/E8634F2F408E398F22730E8385B92CBE33331576AC228D7088D907CFFF047484) |
| 14 | Y round 1 deposit chi | included | 260,280 | [`7FA7001FBA…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/7FA7001FBAD4CE4D9A07679074F7E6039213A56DD4702171D7D1AE7BE7C3CA6F) |
| 15 | Y round 1 deposit dara | included | 260,449 | [`7FD9111369…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/7FD9111369270A28D15AF46012B5A586F1355A035E41B0D1FD704F1536470AD2) |
| 16 | Y round 1 deposit eli | included | 260,648 | [`A4D380125A…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/A4D380125A19BF563B096A244010815B258C7B3D7641C96FB73B13DF44B45D4A) |
| 17 | Y round 1 resolve: Ada refused | included · credited 0 units, advance 0 · **advance refused**: recipient ME ID 2612197350455 has an overdue repayment | 253,000 | [`A04B8AB841…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/A04B8AB841240DD938A73D370451763DEED0A577F7E4775260B98CEE9B17A65A) |
| 18 | X round 2 resolve: miss latches savings-only | included · credited 8 units, advance 0 · **advance refused**: circle is savings-only after a missed repayment · **missed repayment → savings-only** | 265,367 | [`CB21DFA0B2…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/CB21DFA0B206F44AAEC7515944923FA32AAECF44D4FEF243918B409B91BD8286) |
| 19 | Ben withdraws his 8 | included · 8 units | 209,941 | [`C13F0ECAEE…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/C13F0ECAEEC6DD45ADD19C3075941AC724FDD2937B8CF5B0A27DE94CCDFB61BA) |
| 20 | Eli exits X with his 20 | included · 20 units | 244,636 | [`1DDD80E87D…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/1DDD80E87D18EA75991B9C6A2B6B0369B6EC4167ED5CB2F9467946D9B44E00CA) |
| 21 | Eli withdraws | included · 20 units | 209,943 | [`D2C0C624A9…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/D2C0C624A9D180733FE6613B9100E27BCF7B8BA7D247F2F5D608E135A700E2F5) |
| 22 | Ada repays 1 of the 2 she owes Ben | included · 1 units | 234,511 | [`32B27C16B4…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/32B27C16B46184426400F12AA26CCF09AA814DF84A0D2E3BEF23A0FEB85F7E5F) |
| 23 | retry with stale balance: refused | **refused**: outstanding balance changed: expected 200000, actual 100000 | 219,911 | [`370EE81EEB…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/370EE81EEB064CF0F6F94EA9D287B98E0EAC0147284659DB588935BCC623498C) |
| 24 | Ben withdraws the 1 | included · 1 units | 209,938 | [`2037854E5F…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/2037854E5F036AFF86C8C48FBE3B7911CF4068F9B6585DA0D55530878D3B20AA) |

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
cd app && npm ci && npm run dev    # then open http://localhost:5317/#/proof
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
| `tests/identity.rs` | 6 | No ME ID, low KYC level and inactive IDs refused; stale wallet refused after a rebind; debt and cap follow the ME ID; an identity outage cancels a draw without recording a default |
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
contracts/eranos/   CosmWasm contract (Rust), 30 acceptance and identity tests, 2,000 random histories
app/                member app and wallet-free verifier (React, TypeScript)
scripts/            testnet deploy, scenario runner, evidence export
artifacts/          wasm, checksums, deployment record, per-transaction run logs
docs/DECISIONS.md   implementation decisions and why
```

Built by XI LABS for Meta Earth Hackathon 2026: HARBOR (On-chain Finance and Trading). Licensed under Apache-2.0.
