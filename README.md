# Eranos

**Savings circles where each member decides how much of their savings others may receive early, and one ME ID ledger caps borrowing across every circle on the contract.**

In a rotating savings circle, the members who are paid early are borrowing from the members who wait. When an early recipient stops paying, the waiting members lose money they never agreed in advance to risk. And where circles track members by wallet, a defaulter can simply join the next circle with a new wallet.

Eranos makes that lending explicit, agreed and bounded:

- Each member chooses a limit from 0 to 20% of each contribution. Between any two members, the amount advanced is the smaller of their two limits.
- An advance is exact. It is paid only if every member funding it saved that turn, nobody involved is overdue and their ME IDs are active; otherwise it is withheld.
- The first missed repayment stops all new advances in that circle. Waiting savers can then exit and are credited every unit that was never advanced.
- One ledger keyed by **ME ID**, not wallet, caps each person's advances across every circle on this Eranos contract, and blocks a defaulter from new borrowing there, whichever wallet they use.

**See it, no wallet:** [eranos-delta.vercel.app](https://eranos-delta.vercel.app), the read-only build. It opens on the recorded decision below, lets you take Ben's or Dara's seat and choose a limit, shows what Ben actually got back, and `/#/proof` re-derives the whole run from a public ME Hub node in your browser. The [judge path](https://eranos-delta.vercel.app/#/judges) lists the steps.

**Deployed on ME Hub testnet (`mechain_400-1`)** with no admin: contract `me1wfk0s3q0nggwj6rkmy7eqs4g0wnyzsgfzk4u8f5tc6v7kvewaejqyalggx`, code `216`.

### The decision the opening shows

Ada borrowed 6 in Circle 1, then had 4 reserved in Circle 3. Her repayment in Circle 1 was due by 07:39:28 UTC on 20 December 2026, that second included. At 07:39:55 Circle 3 settled successfully and released **0** to her, because her ME ID was overdue in another circle on the contract. Circle 1 recorded the miss at 07:40:05, **ten seconds later**. Waiting for the first circle to record a default would have been too late; a missed deadline counts as soon as intake closes. [Circle 3's receipt](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/8D8320282912DEFF7B593CB8602071D71BDE24BA1652F97E3FD2DB0F405B2660) · [Circle 1's](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/3B5478222D48F8630D018A20F0E79ABE594E6B6A2DA4497FB3D90FC47C565B74).

### What is real, and how it is known

| Status | What |
|---|---|
| Recorded testnet | 43 executions, blocks 5,945,094–5,945,248: formation, ME ID gate, cross-circle cap, withheld advance, savings-only latch, exit, guarded repayment, withdrawals. 40 succeeded; 3 were refused on chain. |
| Recorded testnet | A wallet with no ME ID is refused (identity module code 111) before it can propose a circle. |
| Live read | `/#/proof` re-derives the recorded run and checks the current state against a public node, in your browser. |
| Simulation | Dara's limit choice. It runs the settlement replay that verifies the chain and matches all 192 runs of `tests/choice.rs`. |
| Local contract test | ME ID moved to a new wallet, KYC level below 2, a downgraded or inactive ID, an identity outage at draw time, against a stand-in for ME Hub's DID module. |
| Real wallet, testnet | A member proposed and approved a circle and signed four transactions from Keplr in the local signing build (propose, approve, deposit, withdraw) on a fresh instance of the same code; every fee matched its quote and the instance ended holding 0. [Below](#a-real-member-from-keplr). |
| Local build only | Keplr signing and forming a circle (`/#/form`). The public build has signing compiled out and shows the same screens as practice; the signing build also passes 49 browser cases against a scripted wallet. |
| Not shipped | ME Pass in-app signing (needs ME Open Platform mini-app onboarding). Gas sponsorship. |

## The recorded run on chain

<!-- story:start -->
One unit is 100,000 umec (0.001 test MEC); contribution C = 10 units, cap = 10 units. Proposals and the 15 approvals are in the run log.

| # | Step | Result | Gas | Transaction |
|---|---|---|---|---|
| 1 | A wallet with no ME ID tries to propose a circle: refused | **refused**: no usable ME ID for me1hyqr23dgdnkmnsn64nfl2utfna8rlsezj07x5n: Generic error: Querier contract error: codespace: did, code: 111 | 222,014 | [`A69E3BBFFD…`](https://www.explorer-testnet.me/en-US/transactions/A69E3BBFFD686732A4514026031248519770673A977E7F8FEC99BC89090C5D18) |
| 2 | Proposal 1 locks as Circle 1 after all five approved | included | 330,207 | [`7FE39D35B9…`](https://www.explorer-testnet.me/en-US/transactions/7FE39D35B94069F3E4FE2FD106C4785710433DF041D72D89676B4D14D1B89055) |
| 3 | Circle 1, turn 1: Ben saves 10 | included | 262,788 | [`B2539EFE8E…`](https://www.explorer-testnet.me/en-US/transactions/B2539EFE8E39B340B8B6065A7BC2A834A9D99E0CC322DACC470070A862471EB5) |
| 4 | Circle 1, turn 1: Chi saves 10 | included | 259,777 | [`E50B80EBD3…`](https://www.explorer-testnet.me/en-US/transactions/E50B80EBD3D38DDB3D88FA3F8ADE56287C08B81D1A8E389D3295F65010D1313D) |
| 5 | Circle 1, turn 1: Dara saves 10 | included | 259,946 | [`481E67DF6C…`](https://www.explorer-testnet.me/en-US/transactions/481E67DF6CE148FCF63E5F6136FFC4323D5B692B998F48D18FE9EADDBD08C860) |
| 6 | Circle 1, turn 1: Eli saves 10 | included | 260,113 | [`B7EA992393…`](https://www.explorer-testnet.me/en-US/transactions/B7EA992393CF4FDBE87AE86F62D75B1236884B3BE8BF50E77A3B5DA589A50065) |
| 7 | Circle 1, turn 1 settles: Ada is advanced her agreed 6 | included · credited 6, advanced 6 | 274,292 | [`3C00F72300…`](https://www.explorer-testnet.me/en-US/transactions/3C00F723008422D31F23FCDFBB8021AA2714C437AF2D4A895E82C76097A9DAAE) |
| 8 | Ada withdraws her 6 | included · 6 units | 210,010 | [`5C320F09D7…`](https://www.explorer-testnet.me/en-US/transactions/5C320F09D7ADB0AB5686A636501E94CB1DBA9FBD103735F1BC9C9230E644AFF1) |
| 9 | Proposal 2 cannot lock: Ada's 6 in use plus 6 more would pass her cap of 10 | **refused**: borrowing capacity exceeded for ME ID 2612197350455: in use 600000, requested 600000, cap 1000000 | 206,747 | [`0260E3B5DD…`](https://www.explorer-testnet.me/en-US/transactions/0260E3B5DD0C28593312A8AF7252C37FEB7B47301C08084DD589A86331970CE2) |
| 10 | Proposal 3, approved in advance with Ada at 4, locks as Circle 3: her cap is now fully used | included | 364,947 | [`F3BD2BDF99…`](https://www.explorer-testnet.me/en-US/transactions/F3BD2BDF997CE7475881F071357BE6B74AEBEC6B3703414A74B483F2A1D533AB) |
| 11 | Circle 1, turn 2: Chi saves 10 | included | 260,163 | [`92B21FC2D1…`](https://www.explorer-testnet.me/en-US/transactions/92B21FC2D1A8A0019FE157829134AC48EE70EDADF6A2D06CF7A474B2358F892C) |
| 12 | Circle 1, turn 2: Dara saves 10 | included | 260,163 | [`2AE0EDE83D…`](https://www.explorer-testnet.me/en-US/transactions/2AE0EDE83D3A7670379B30EE7CECA782BBF5711AA5F70A394B30FA828FA55361) |
| 13 | Circle 1, turn 2: Eli saves 10 | included | 260,131 | [`8E1401B53A…`](https://www.explorer-testnet.me/en-US/transactions/8E1401B53AB0D386164A63D9569F09ED3810E936E513A9D635E8B2ED8386E3A9) |
| 14 | Circle 3, turn 1: Ben saves 10 | included | 260,113 | [`DE4325CE9D…`](https://www.explorer-testnet.me/en-US/transactions/DE4325CE9D3841F10A0592F0AFAC83FB857CB57268A7F1BEA29967CCD55C6070) |
| 15 | Circle 3, turn 1: Chi saves 10 | included | 260,280 | [`0CE9D38B56…`](https://www.explorer-testnet.me/en-US/transactions/0CE9D38B56093CBEC5ECA18BE288BE716D496FF7D6585817BD3C8138E4FC25E9) |
| 16 | Circle 3, turn 1: Dara saves 10 | included | 260,449 | [`C8B669FB49…`](https://www.explorer-testnet.me/en-US/transactions/C8B669FB495EFD97134F220D156F5F92BF38F33F1AA6708FE4B9BF62387BEA28) |
| 17 | Circle 3, turn 1: Eli saves 10 | included | 260,648 | [`B720B1560F…`](https://www.explorer-testnet.me/en-US/transactions/B720B1560FF320E0A38060E074E08ED8FF2CC4089CE1FF9726180F3FF2126950) |
| 18 | Circle 3 settles and releases 0: Ada's 4 is withheld because she is overdue in Circle 1 | included · credited 0, advanced 0 · **advance withheld**: recipient ME ID 2612197350455 has an overdue repayment | 253,000 | [`8D83202829…`](https://www.explorer-testnet.me/en-US/transactions/8D8320282912DEFF7B593CB8602071D71BDE24BA1652F97E3FD2DB0F405B2660) |
| 19 | Circle 1, turn 2 settles: Ada's missed repayment to Ben is recorded and the circle becomes savings-only | included · credited 8, advanced 0 · **advance withheld**: circle is savings-only after a missed repayment · **missed repayment → savings-only** | 265,367 | [`3B5478222D…`](https://www.explorer-testnet.me/en-US/transactions/3B5478222D48F8630D018A20F0E79ABE594E6B6A2DA4497FB3D90FC47C565B74) |
| 20 | Ben withdraws his 8 | included · 8 units | 209,941 | [`BC8E233243…`](https://www.explorer-testnet.me/en-US/transactions/BC8E233243836BFFEC5A276E1E73D223B4CBCC49E9F5BF2A7D941AAE84D17218) |
| 21 | Eli exits Circle 1: his 20, never advanced, is credited back to him | included · 20 units | 245,643 | [`342144AFD2…`](https://www.explorer-testnet.me/en-US/transactions/342144AFD22872DBF7F0A41C6B82E27F3C05D951E206CA8E56224CBE4899CF95) |
| 22 | Eli withdraws his 20 | included · 20 units | 209,943 | [`A37A4B42F4…`](https://www.explorer-testnet.me/en-US/transactions/A37A4B42F43DAC5CFEA68A2193A529931773FD49B5E2BB12073B0320894865DE) |
| 23 | Ada repays 1 of the 2 she owes Ben | included · 1 unit | 234,511 | [`79DA1D505D…`](https://www.explorer-testnet.me/en-US/transactions/79DA1D505D3E5AA026027CE3C1918E5A54D7DD5BB14E47E7798D233C5721FEC2) |
| 24 | A repeat payment naming the old balance is refused: only 1 is still owed | **refused**: outstanding balance changed: expected 200000, actual 100000 | 219,911 | [`6E593CB356…`](https://www.explorer-testnet.me/en-US/transactions/6E593CB3568C04D5B2E6C82845BA2808C088F9851B51E61929AAC6447F01FBCD) |
| 25 | Ben withdraws the 1 | included · 1 unit | 209,938 | [`4E61477263…`](https://www.explorer-testnet.me/en-US/transactions/4E61477263469ECD7599DC68C8E8B48A981907314F65C5563792D629767F8197) |
<!-- story:end -->

Three refusals matter, and they are different:
1. **Identity.** A wallet with no ME ID cannot propose a circle. The contract asks ME Hub's identity module, inside the transaction.
2. **Capacity.** Proposal 2 cannot lock because Ada's 6 in use plus 6 more would pass her cap of 10. The lock reverts and nothing is reserved. Proposal 3, with every limit at 1 so that Ada's advance is 4, had already been approved by all five and then locks as Circle 3.
3. **A stale balance.** A repeat payment naming the old outstanding balance is refused, so a retried payment cannot pay twice.

And one successful transaction that releases nothing: Circle 3's settlement, above.

Gross network fees on the 43 executions were 668,014 umec of test MEC, 108,000 of them on the three refusals. Each signer paid their own.

## A real member, from Keplr

**A member signed this circle in Keplr:** four wallet approvals, 10 units deposited and 10 returned before fees, on a separate deployment of the same code. Every receipt below opens the public node's JSON. This instance is not part of the Proof page's verdict, which covers the main deployment.

On 2026-12-21 (UTC) a member with a faucet-issued testnet ME ID (2612215408588, KYC level 2) took the middle seat of a three-member circle on a fresh instance of code 216 (`me10vz40dlcsch4caq0wtclvyfy89lwphn5gndasq77l5dldyer3czq6kcpf2`, no admin, instantiated at height 5,958,834). Seats Ben / member / Chi, limits 2 / 0 / 2 units, 10 units a turn, 300-second turns. The member signed four transactions in Keplr from the local signing build pinned to that instance; the test keys did the rest with `scripts/rehearsal.py`, which approves only a proposal on exactly the agreed terms.

| Step | Signed by | Transaction | Block | Fee (umec) |
|---|---|---|---|---|
| Propose the circle | member, Keplr | [`4BB233925828…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/4BB233925828273AF4E08F946DA8213EB01BCEBF5858C6A953986F5770DAB0F1) | 5,959,340 | 18,000 |
| Approve its digest, checked in the browser | member, Keplr | [`8BAE78534B33…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/8BAE78534B33B9A383E06788AFE1050422A79491E921CA23A1A0167103C0C752) | 5,959,418 | 13,500 |
| Lock (all three approved) | Ben | [`98C818FADD46…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/98C818FADD461D2B3D66AED5654CBFDF899E41CFAFFB430D205DF827D71544EF) | 5,959,420 | |
| Save 10 units, turn 1 | member, Keplr | [`814F07E06BE6…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/814F07E06BE673811BFA41AC5A02F462BE7BA524DB97B401878FE2B7149CFED9) | 5,959,446 | 13,500 |
| Settle turn 1: Ben draws 2 from Chi's savings | Chi | [`76EA4B07DD1A…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/76EA4B07DD1AB6CCF364ED4250BB53ABDE364EB8AF3B3A96629BBEA53986E1B8) | 5,959,484 | |
| Settle turn 2: the member's 10 credited | Ben | [`1DB1CD52DBC4…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/1DB1CD52DBC42FC2DFFBC5C9D3A8D00E3835C010035D1945146976C9A775C8AA) | 5,959,548 | |
| Ben repays Chi 2, turn 3 | Ben | [`839AC8F371D3…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/839AC8F371D30C4B40C12617C8B32A1DBF403B6E1D68C4D7B6FDA16DFB00B470) | 5,959,549 | |
| Withdraw 10 units | member, Keplr | [`CCC3E413D559…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/CCC3E413D55987D995B201E2FF7342B7551CD257CF1EF6B2E6AC8137395171CD) | 5,959,566 | 12,000 |
| Settle turn 3: Chi credited 20 (18 saved, 2 repaid) | Chi | [`DDD30F133C1C…`](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/DDD30F133C1CF540E710B0EF17CE057EB44ED48DFBF68FC55BFCCC000A2D8551) | 5,959,612 | |

The member's four fees total 57,000 umec, the amounts quoted on each review card before signing (gas limit × 0.03 umec); the wallet went from 200,000,000 to 199,943,000 umec and the 10 units came back in full. After Ben and Chi withdrew, the instance's custody query reads 0 for savings, pending repayments, claims and bank balance. Each receipt's contract event matches the reviewed action. The member's receipts are in `artifacts/rehearsal-member.json`, the scripted ones in `artifacts/rehearsal-run-20261220-211437.jsonl`, and the instantiation in `artifacts/rehearsal-deployment.json`.

## Why it needs ME ID

Replace the ME ID with a wallet address and the protections that depend on knowing the person go: a defaulter starts over with a fresh wallet and a fresh cap, one person takes two seats, and a stale wallet keeps acting after the ME ID moves. Pair limits and custody would still compute; the cap and the record of a miss would not follow anyone. The contract reads ME Hub's `x/did` module directly through the CosmWasm Stargate allow-list (`/metaearth.did.Query/Did`):
- **to propose or approve:** an active ME ID at KYC level 2 or above (this deployment), whose current wallet is the signer;
- **to lock:** anyone may relay a fully approved lock; it rechecks every approved member's active ME ID, level and wallet;
- **before any advance:** the recipient and every member funding it still hold active ME IDs, and nobody involved is overdue on this contract;
- **to withdraw:** only the ME ID's current active wallet;
- **to settle a turn or pay a debt:** anyone, so one absent member cannot stall a round.

A recorded miss blocks that ME ID from new advances on this deployment, and the block stays after full repayment; the member can still join a circle with a limit of 0 and save. As time passes, the same lock request is refused for a different reason each time: first over the cap, then overdue, then blocked (`same_lock_request_has_three_distinct_reasons_to_fail`).

The wallet check matters because ME Hub keeps answering for an old address after the ID moves. The tests `stale_wallet_cannot_act_after_rebind` and `debt_and_capacity_follow_the_me_id_not_the_wallet` fail if positions are keyed by wallet. The record is per deployment: another Eranos deployment keeps its own ledger.

## How a circle works

```
propose ─► every member approves the exact terms (SHA-256 digest) ─► lock: reserve each advance against the ME ID cap, atomically
   │
   ▼  each turn t (members in a fixed order)
waiting members save C ── earlier recipients repay what they owe member t ── intake closes at the cutoff, that second included
   │
   ▼  settle (anyone may call)
member t is credited:  their own savings  +  repayments received  +  their exact advance
(the advance needs every funding member's deposit, active ME IDs, and nobody involved overdue on this contract)
   │
   └── a missed repayment ──► record the debt, block the ME ID from new borrowing, savings-only, waiting members may exit
```

For members i before j, member j advances `x(i,j) = min(q_i, q_j)` to member i. That makes i's early payout `Σ_j x(i,j)` and j's largest possible unpaid principal `Σ_i x(i,j)`. The app shows both before anyone signs. With five members, C = 10 and limits [2, 2, 2, q, 0] for Dara's q:

| Dara's q | Healthy turns pay | If only Ada misses | Most unpaid to Dara | Dara's early payout |
|---:|---|---|---:|---:|
| 0 | 4 / 12 / 20 / 30 / 40 | 4 / 8 / 18 / 30 / 40 | 0 | 0 |
| 1 | 5 / 13 / 21 / 30 / 40 | 5 / 8 / 18 / 29 / 40 | 3 | 0 |
| 2 (recorded) | 6 / 14 / 22 / 30 / 40 | 6 / 8 / 18 / 28 / 40 | 6 | 0 |

These assume timely deposits, active ME IDs and no exits, and exclude fees. They bound principal; they do not predict defaults. Eli, who chose zero, gets all 40 either way.

Why would Dara lend at all? A group that runs circles again can rotate the order, so her early turn comes in another circle. In `four_separate_healthy_circles_can_share_early_turns`, four separately approved circles where everyone repays, Ada, Ben, Chi and Dara each borrow 12 in total and lend and recover 12; Eli, at 0, neither. Every new circle needs every member's approval; nothing rotates automatically.

## Verify

```sh
make verify      # contract tests, app lint/types/tests, both production builds, 135 browser cases, Wasm byte check
make live        # opt-in: the real verifier against the live public node
```

`make verify` needs Rust stable with `wasm32-unknown-unknown` and `rust-src`, Node 22 and Google Chrome. It sends no transaction and needs no wallet, key or secret. Without the Wasm toolchain, run `make contract app browser`.

The Proof page (`app/src/verify.ts`) gives one verdict, **Verified**, **Mismatch** or **Incomplete**, for each of two scopes:
- **The recorded run, fixed at block 5,945,248:** the node's network, the instance address, code ID, creator, no admin, the SHA-256 of the code bytes the node actually serves, configuration; the instantiation itself (code, creator, block, no admin, no funds); every recorded receipt matched by hash, block, time, sender, message, the full coin list, fee and fee payer, code, refusal reason and the single event from this contract; the index of the recorded blocks holding exactly the recorded transactions; every proposal's terms digest, member order (allowing a member whose ME ID moved to a new wallet before approving), proposer, expiry, recomputed seat quotes, approvals within expiry, stored votes and full consent at lock; and every payment replayed with its own arithmetic (`app/src/replay.ts`). The opening and the Proof page judge each receipt with the same function on the same read.
- **The current state:** the complete history in execution order (within a block holding several Eranos transactions, the block's own order), the index agreeing with each receipt, and circles, their terms, seats and controlling wallets, debts, deadlines, each ME ID's ledger, the contract's books and its bank balance, all read inside one window of ordered block headers with no Eranos transaction indexed in between. A wrong network or deployment makes this scope fail too.

Any contradiction is a mismatch; missing, malformed or unsupported evidence is incomplete; only complete, matching evidence is verified. A proposal that cannot be read is named, as a provider failure or a confirmed absence, without hiding the proposals after it. Reads are bounded (5,000 indexed transactions, 500 proposals); beyond that the result is incomplete, never truncated. Later activity on the contract changes only the current state. Three built-in local manipulations must turn it red: one extra umec on a deposit, two swapped withdrawal recipients, one removed approval. It is a replay against one public node, not consensus verification.

## Builds

| Build | How | Signing |
|---|---|---|
| Public, read-only | `npm run build` | Compiled out: no wallet call, account request or signer code exists in the bundle. URL parameters, storage and an installed extension cannot enable it. |
| Rehearsal signing | `npm run dev:rehearsal` | The local signing build pinned at compile time to `app/src/deployment-rehearsal.json`, the copy of `artifacts/rehearsal-deployment.json` that `rehearsal.py deploy` writes. Refused unless signing is on; no runtime value can choose the contract. |
| Local signing | `npm run dev:signing` or `npm run build:signing` | Keplr on Ethermint `eth_secp256k1` keys. A reviewed action is frozen before signing; the network, account, spendable balance and, for personal actions, the active controller are re-read before the prompt; the returned document must equal an independent copy of what was reviewed; the transaction hash is computed locally and recorded before broadcast, so a lost response is reported as possibly sent with a hash to check, never as not sent. The last checks of the wallet, the view and any pending transaction for the same debt or turn run with no wait before the broadcast starts, and only one tab at a time may sign for one obligation. A receipt counts as done only when the contract's event shows the reviewed effect: the right debt, payer, amount and remaining balance, or a settlement that adds up. |

## Tests

| Suite | Tests | What it proves |
|---|---|---|
| `tests/vectors.rs` | 22 | Scenarios A–G with exact amounts: healthy turns, Ada's default, Eli's exit, partial and third-party recovery, the stale-balance guard, the cap refusal then the delinquency refusal in both settlement orders, intake-window edges, payment shape, missing funders, formation rules |
| `tests/identity.rs` | 8 | No ME ID, low KYC level and inactive IDs refused; stale wallet refused after a rebind; debt and cap follow the ME ID; a rebind before a member's turn keeps the advance; an identity outage cancels a draw without a default; unsolicited coins reported as surplus |
| `tests/review_findings.rs` | 8 | Five reproduced defects fixed (rebind before turn, unbounded interval, `u64::MAX` interval, inactive funder, surplus reporting), out-of-range indices, zero and multi-coin payments, hostile histories |
| `tests/independent_216.rs` | 7 | Independent review of code 216: relayed lock and revoke, a half-unit cure, an exited creditor's claim, temporary delinquency, instance isolation, storage growth |
| `tests/release_review.rs` | 6 | KYC level 5, oversized contributions refused, unsafe instantiation refused, only a listed member may propose, exit frees the circle slot, 15 seats in four overlapping circles |
| `tests/independent_astra.rs` | 5 | A missing zero-limit member does not cancel a draw, KYC checked at formation, a finished circle can still be repaid, late settlement extends the calendar, stray coins stay surplus |
| `tests/controls.rs` | 5 | A scheduled repayment at the 07:39:28 cutoff succeeds and Circle 3 releases 4; one second later the contract refuses it and Circle 3 releases 0, in either settlement order; the same wallet under Ada's ME ID or another ME ID; a middle seat's choice; four healthy circles sharing early turns; one lock request refused over the cap, then overdue, then blocked, and still blocked after full repayment |
| `tests/choice.rs` | 1 (192 runs) | Dara's limit of 0, 1 or 2 under all 64 repayment patterns; writes the vectors the app's simulator must reproduce |
| `tests/second_seat.rs` | 1 (192 runs) | Ben's limit of 0, 1 or 2 under all 64 repayment patterns, in the recorded order; writes `app/test/second-seat.csv` (`ERANOS_BEN_CSV`) |
| `tests/random_histories.rs` | 1 (2,000 runs) | About 57,000 random calls; every invariant holds after each one |
| unit | 2 | Enum decoding and the protobuf request encoding |

After every call, accepted or rejected, the harness checks that the books equal the native balance, each ME ID's ledger equals its undrawn reservations plus unpaid principal, no saver holds claims above deposits × limit, a rejected call changes nothing, and no event attribute is empty.

The app (`app/`) has 116 unit tests (exact amount parsing, receipt reconciliation, the 192 simulator vectors for Dara's seat and 192 for Ben's, 71 evidence faults through the real loader, and later histories such as a wallet move before approval and two transactions in one block) and 135 browser cases on the production builds: 15 for the public build (no wallet path on any route, both seats of Try a limit, the judge path's links and sections, first click, offline use and recovery, replay timing, reduced motion, keyboard, layout from 320 px and at 2x zoom), the 71 evidence faults rendered, and 49 wallet and member cases on the signing build, including account changes and page changes while the transaction is being finalised, a second tab, refused storage and receipts that show the wrong effect. The node is answered from `app/test/chain.json`, 62 public responses captured at block 5,951,497; nothing leaves the machine.

## Reproduce the contract build

```sh
make wasm
```

This rebuilds `eranos.wasm` with `RUSTC_BOOTSTRAP=1 RUSTFLAGS="-C target-cpu=mvp -C link-arg=--allow-undefined" cargo build --release --locked --lib --target wasm32-unknown-unknown -Zbuild-std=std,panic_abort` in its own target directory and fails unless its SHA-256 equals the deployed `dfe9c895799c3ab8e0913830d2889a877b6ec36d8f7aaa4ed656392b3bfc5264`, which the Proof page also checks against the bytes the node serves. It was produced on macOS (aarch64) with rustc 1.99.1. The build prints one warning, an unused import in `src/msg.rs`, left in place so the source stays exactly what was deployed.

## Run the testnet story yourself

```sh
export MED=/path/to/med                # an ME Hub v2.0.20 binary; only needed to write to the chain
./scripts/deploy-testnet.sh          # store and instantiate with no admin
python3 -I scripts/scenario.py       # five members, two circles, cap refusal, default, exit, cure
python3 -I scripts/export-evidence.py && python3 -I scripts/fill-readme.py
```

The scripts sign with disposable keys in a git-ignored `.keys/`, each bound to a faucet-issued testnet ME ID (Advanced Verification, which reads back as `KYC_LEVEL_TWO`). Use a fresh deployment for rehearsals so the recorded run stays as it is. To rehearse again, move `artifacts/rehearsal-deployment.json` aside (the recorded rehearsal instance stays on chain), run `python3 -I scripts/rehearsal.py deploy`, then `python3 -I scripts/rehearsal.py run <your address>` while you sign from `npm run dev:rehearsal`.

## Design evolution since registration

Our November registration described pooled payouts with holdbacks, everyone contributing from round one, an allowance that grows with each completed circle, AI explanations, ME Pass signing and gas sponsorship. After independent reviews and adversarial testing, we changed:
- **Pooled holdbacks became individually approved advances.** Members save before their turn and repay only what they actually received. A newcomer defaults to zero exposure.
- **The growing allowance became a fixed per-ME-ID cap.** Counting completed circles rewards trivial activity.
- **The "AI explanation" is a deterministic preview.** Every action's preview is computed from the exact message and contract state. No model is involved, and we do not call it AI.
- **Signing uses Keplr with Ethermint `eth_secp256k1`.** ME Pass can only sign inside its mini-app host, which needs Open Platform onboarding.
- **Gas sponsorship is not in this build.**

## Limits

- Pilot on testnet; not audited. Do not hold real savings in it.
- A round lasts at most 30 days, but a round only ends when someone settles it, so a late settlement extends the calendar and a creditor may wait.
- Withdrawals need the ME ID's current, active wallet. If the issuer marks an ID inactive, its credit stays recorded until it is active again.
- Every transaction costs a network fee, refused ones included, paid by its signer. With demo amounts of 0.001 MEC the fees are large relative to the principal; they are not part of the circle's accounting and say nothing about production costs. Measured on testnet: the member's four fees were 57,000 umec, 5.7% of the 1,000,000 umec deposited; the other 11 rehearsal executions cost 147,700, so all 15 cost 204,700 umec against the 200,000 umec Ben drew. At these demonstration amounts the fees exceeded the advance by 2.35%; a 1% cost-to-advance ratio at the same fees would need 20,470,000 umec advanced, 20 times this deployment's per-ME-ID cap, so it needs a larger cap and larger contributions. The next measurement is fees per unit advanced with fewer calls per turn and larger contributions; a fee sponsor would change who pays, not the total.
- A recorded miss blocks that ME ID from new advances on this deployment, and the block stays after full repayment. The member can still save in a circle with a limit of 0; a way back for members who repay is open work.
- The cap and the block are per deployment. They do not see other apps, other contracts or duplicate real-world identities.
- The cap limits what one ME ID can borrow. It is not a ceiling on any lender's loss; a lender's exposure is the sum of their own pair limits.
- Storage grows with every circle: the same five verified profiles can make many proposals and complete circle after circle, because the active-circle limit bounds only concurrent circles. Code 216's `custody` query and the app's proposal discovery both walk the whole history. Before real use this needs a paginated index and bounded accounting queries, checked against an independent replay; adding mutable totals to the money path now would add invariants without new evidence, so this deployment keeps the limitation open.
- The verifier trusts one public node for what the chain holds. It is not a light client, and an ME ID's past status cannot be recovered from message history alone.

## Layout

```
contracts/eranos/   CosmWasm contract (Rust), 66 tests including 2,000 random histories and three independent review suites
app/src/            member app, limit simulator and wallet-free verifier (React, TypeScript)
app/test/           unit tests and the recorded node responses
app/e2e/            browser acceptance on the production builds
scripts/            testnet deploy, scenario runner, evidence and README export
artifacts/          checksums, deployment record, per-transaction run logs
docs/DECISIONS.md   implementation decisions and why
Makefile            make verify
```

Built by XI LABS for Meta Earth Hackathon 2026: HARBOR (On-chain Finance and Trading). Licensed under Apache-2.0. Fonts: Instrument Serif, IBM Plex Sans and IBM Plex Mono under the SIL Open Font License, notices in `app/public/fonts/`.
