# Decision log

Choices made during implementation that the Dec 19 design brief left open or that differ from the reference models.

| # | Decision | Why |
|---|---|---|
| 1 | One contract instance holds every circle and the shared ME ID ledger. | The cross-circle cap must be checked atomically with each lock. |
| 2 | The ME ID gate requires a non-empty DID, `DID_STATUS_ACTIVE`, and the record's `address` equal to the sender (compared in canonical form). The minimum KYC level applies only to joining (propose, approve, lock). | After an issuer moves an ME ID to a new wallet, the chain still answers for the old address with the moved record. Comparing the controller closes that gap. Level is a membership condition, not a condition for paying or withdrawing. |
| 3 | The minimum KYC level is set at instantiation and cannot change. The testnet deployment uses level 2. | Faucet "Advanced Verification" IDs read back as `KYC_LEVEL_TWO`. |
| 4 | Enum fields are decoded as proto-JSON names (whitespace trimmed) or exact digits 0-4. Anything else is an error. A missing field counts as inactive or level 0. | The proto declares custom names with trailing spaces. Unknown values fail closed. |
| 5 | Exit opens only once the circle is savings-only. The current recipient may exit too. | In a healthy circle, an exiting funder would cancel later members' agreed advances. At the recipient's own turn, exit just releases the same savings sooner. |
| 6 | A blocked or overdue ME ID may join a new circle only with a zero limit. | It can save, but it can neither borrow nor fund an advance. |
| 7 | Scheduled repayments and overdue cures accept payment from any wallet. Credit always goes to the named creditor, and the payer gains no rights. | A debtor whose ME ID lapsed can still repay, and a friend can pay on their behalf. |
| 8 | A cure states the balance the payer expects to clear. A stale balance is refused before any money moves. | A second signature after an apparent timeout must not pay twice (Astra's reproduction). |
| 9 | Withdrawals are pull-based, sent only to the sender, and the sender must currently control the credited ME ID. An inactive ME ID keeps its credit until it is active again. | No arbitrary destination, and no payment to a stale wallet. |
| 10 | The draw check verifies the recipient's identity with the last wallet that authenticated for that seat. If verification fails, the advance is cancelled, the reservation is released, and no default is recorded. | Identity data being unavailable must never create a repayment default. |
| 11 | A member counts as delinquent from the moment a circle's intake closes with their scheduled repayment unreceived, even before anyone settles that round. A receipt recorded in time counts, even if settlement happens late. | Both settlement orders give the same answer (vectors E and F). |
| 12 | The next round's cutoff is `max(cutoff + interval, settled_at + interval)`. | A late settler still gives the next turn a full window. |
| 13 | Proposals are immutable. Approvals bind a SHA-256 digest over chain ID, contract, proposal ID, denom, contribution, interval and the ordered `did:limit` list. | Any change to the terms is a new proposal, and old approvals cannot carry over. |
| 14 | No admin, no migration and no owner payout path. The testnet contract is instantiated with `--no-admin`. | Nobody can sweep or rewrite balances. |
| 15 | Events never carry empty attribute values. | wasmd v0.43 rejects them. Found on testnet with code 204. The harness now enforces the rule. |
