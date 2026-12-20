//! Adversarial review (Dec 19-20). Tests named `finding_*` reproduced five defects in code 205 and
//! now guard their fixes: draw identity after a rebind, interval bounds, inactive funders and
//! surplus reporting. The `held_*` tests covered surfaces that already held.
mod harness;

use std::panic::{catch_unwind, AssertUnwindSafe};

use cosmwasm_std::Uint128;
use eranos::contract::query;
use eranos::msg::{ExecuteMsg, QueryMsg};
use eranos::ContractError;
use harness::{attr, Chain, Setup};

const FIVE: [&str; 5] = ["ada", "ben", "chi", "dara", "eli"];
const MIXED: [u128; 5] = [2, 2, 2, 2, 0];

fn five_members(chain: &Chain) -> Vec<String> {
    FIVE.iter().map(|n| chain.addr(n).to_string()).collect()
}

fn propose_with_interval(chain: &mut Chain, interval_secs: u64) -> Result<u64, ContractError> {
    let msg = ExecuteMsg::Propose {
        members: five_members(chain),
        limits: MIXED.iter().map(|q| Uint128::new(*q)).collect(),
        contribution: Uint128::new(10),
        interval_secs,
    };
    chain
        .exec("ada", msg, 0)
        .map(|r| attr(&r, "proposal").unwrap().parse().unwrap())
}

/// contract.rs:476-479. The draw re-verifies the recipient with `Seat.controller`, which only
/// `deposit` (j > round, contract.rs:286), `exit` (savings-only, contract.rs:498) and `approve`
/// refresh. Seat 0 never deposits and a recipient cannot deposit in its own round, so a legitimate
/// issuer rebind between lock/last deposit and the recipient's turn cancels the agreed advance and
/// the new wallet has no entry point to repair it.
#[test]
fn finding_rebind_before_own_turn_cancels_the_advance_with_no_way_to_repair() {
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &MIXED).unwrap();
    for name in &FIVE[1..] {
        chain.deposit(name, id, 0).unwrap();
    }
    chain.rebind("ada", "ada-new-phone");

    // The new controller has no way to refresh the seat's controller before the turn resolves.
    assert!(matches!(chain.deposit("ada", id, 0), Err(ContractError::NothingDue { .. })));
    assert_eq!(chain.exec("ada", ExecuteMsg::Exit { circle: id }, 0), Err(ContractError::ExitUnavailable));

    chain.at(11);
    let r = chain.resolve(id, 0).unwrap();
    assert_eq!(
        attr(&r, "drawn").as_deref(),
        Some("6"),
        "a valid ME ID that merely moved wallets lost its agreed advance: {:?}",
        attr(&r, "draw_refused")
    );
}

/// contract.rs:114-116 only bounds `interval_secs` from below. `now + interval_secs` at
/// contract.rs:262 overflows for u64::MAX (overflow-checks = true), so an approved proposal can
/// never lock.
#[test]
fn finding_interval_u64_max_is_accepted_then_lock_panics() {
    let mut chain = Chain::five();
    let id = match propose_with_interval(&mut chain, u64::MAX) {
        Ok(id) => id,
        Err(_) => return,
    };
    chain.approve_all(id, &FIVE);
    let outcome = catch_unwind(AssertUnwindSafe(|| chain.exec("ada", ExecuteMsg::Lock { proposal: id }, 0)));
    assert!(outcome.is_ok(), "lock of a fully approved proposal panicked on `now + interval_secs`");
}

/// A 2^40 second interval (about 35,000 years) passes every check, locks, accepts deposits, and
/// never reaches `cutoff`, so `resolve` is TooEarly and `exit` needs a missed repayment that
/// cannot happen. Deposited savings are unrecoverable. The terms are consented to via the digest,
/// but the brief asks for safe hard bounds and a UI can easily hide a long interval.
#[test]
fn finding_unbounded_interval_can_lock_savings_for_millennia() {
    let mut chain = Chain::five();
    let result = propose_with_interval(&mut chain, 1 << 40);
    assert!(
        matches!(result, Err(ContractError::InvalidTerms(_))),
        "proposal with a ~35,000 year interval was accepted: {result:?}"
    );
}

/// Brief section 6 and 7: "If any required party is ineligible, cancel the whole affected draw"
/// and "Actual bank custody = ... + separately identified surplus". draw_refusal (contract.rs:468)
/// verifies only the recipient; a funder whose ME ID went inactive still has savings debited and a
/// debt created in its favour that it cannot collect (withdraw needs an active ME ID).
#[test]
fn finding_inactive_funder_does_not_cancel_the_draw() {
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &MIXED).unwrap();
    for name in &FIVE[1..] {
        chain.deposit(name, id, 0).unwrap();
    }
    let dara = chain.addr("dara");
    let did = chain.did("dara");
    chain.set_record(&dara, &did, &dara, false, 2);
    chain.at(11);
    let r = chain.resolve(id, 0).unwrap();
    assert_eq!(
        attr(&r, "drawn").as_deref(),
        Some("0"),
        "advance drawn against a funder with an inactive ME ID"
    );
}

/// Brief section 7 requires surplus (unsolicited transfers) to be "separately identified", and the
/// verifier in app/src/ProofPage.tsx compares bank balance to `custody.total` for strict equality
/// (compareFinal: `data.live.bank === BigInt(data.live.custody.total)`). The contract exposes no
/// surplus, so a 1 umec bank send to the contract address turns that check permanently red.
#[test]
fn finding_custody_view_has_no_surplus_field() {
    let chain = Chain::five();
    let raw = query(chain.deps.as_ref(), chain.env.clone(), QueryMsg::Custody {}).unwrap();
    let json = String::from_utf8(raw.to_vec()).unwrap();
    assert!(json.contains("surplus"), "custody view is {json}");
}

#[test]
fn held_out_of_range_indices_never_panic_or_move_money() {
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &MIXED).unwrap();
    for name in &FIVE[1..] {
        chain.deposit(name, id, 0).unwrap();
    }
    let attempts: Vec<(&str, ExecuteMsg, u128)> = vec![
        ("ben", ExecuteMsg::Repay { circle: id, round: 0, debtor: u32::MAX }, 2),
        ("ben", ExecuteMsg::Repay { circle: id, round: u32::MAX, debtor: 0 }, 2),
        ("ben", ExecuteMsg::Deposit { circle: id, round: u32::MAX }, 10),
        ("ben", ExecuteMsg::Resolve { circle: id, round: u32::MAX }, 0),
        ("ben", ExecuteMsg::Resolve { circle: u64::MAX, round: 0 }, 0),
        ("ben", ExecuteMsg::Exit { circle: u64::MAX }, 0),
        (
            "ben",
            ExecuteMsg::Cure { circle: id, debtor: u32::MAX, creditor: u32::MAX, expected_outstanding: Uint128::MAX },
            1,
        ),
        (
            "ben",
            ExecuteMsg::Cure { circle: id, debtor: 0, creditor: u32::MAX, expected_outstanding: Uint128::zero() },
            1,
        ),
    ];
    for (who, msg, funds) in attempts {
        assert!(chain.exec(who, msg, funds).is_err());
    }
}

#[test]
fn held_zero_amount_and_multi_coin_payments_are_refused() {
    use cosmwasm_std::coin;
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &MIXED).unwrap();
    let ben = chain.addr("ben");
    let two = [coin(10, "umec"), coin(1, "uatom")];
    assert!(matches!(
        chain.exec_as(&ben, ExecuteMsg::Deposit { circle: id, round: 0 }, &two),
        Err(ContractError::WrongFunds { .. })
    ));
    let doubled = [coin(5, "umec"), coin(5, "umec")];
    assert!(matches!(
        chain.exec_as(&ben, ExecuteMsg::Deposit { circle: id, round: 0 }, &doubled),
        Err(ContractError::WrongFunds { .. })
    ));
}

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
    fn chance(&mut self, p: u64) -> bool {
        self.below(100) < p
    }
}

const NAMES: [&str; 6] = ["m0", "m1", "m2", "m3", "m4", "m5"];

/// True if `did` has a scheduled repayment whose intake closed with no receipt, in a circle other than `skip`.
fn overdue_elsewhere(chain: &Chain, did: &str, skip: u64, now: u64) -> bool {
    for &id in &chain.circles {
        if id == skip {
            continue;
        }
        let view = chain.circle(id);
        if view.finished || now <= view.circle.cutoff {
            continue;
        }
        let Some(s) = view.circle.seats.iter().position(|x| x.did == did) else { continue };
        let due = view
            .debts
            .iter()
            .any(|d| !d.overdue && d.debtor as usize == s && d.creditor == view.circle.round);
        if due && !view.circle.seats[s].repaid {
            return true;
        }
    }
    false
}

/// Overlapping circles over a small tight-cap population, with rebinds, ME ID lapses, late and
/// out-of-order resolution, third-party payers and garbage indices. The harness checks custody,
/// ledger and funding-bound invariants after every call; this adds the draw-eligibility rules and
/// a terminal ledger reconciliation.
fn hostile_history(seed: u64) {
    let mut rng = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
    let mut chain = Chain::new(Setup { cap: 6, min_kyc_level: 2 });
    for (i, name) in NAMES.iter().enumerate() {
        chain.person(name, &format!("50000000000{i}"), 2);
    }
    chain.wallet("friend");
    let mut clock = 0u64;
    let mut wallets = 0;

    for _ in 0..60 {
        clock += rng.below(14);
        chain.at(clock);
        let ids: Vec<u64> = chain.circles.clone();
        match rng.below(10) {
            0 | 1 => {
                let n = 3 + rng.below(3) as usize;
                let start = rng.below((NAMES.len() - n + 1) as u64) as usize;
                let members: Vec<&str> = NAMES[start..start + n].to_vec();
                let limits: Vec<u128> = (0..n).map(|_| rng.below(3) as u128).collect();
                if let Ok(id) = chain.propose(members[0], &members, &limits) {
                    let digest = chain.digest(id);
                    for m in &members {
                        let _ = chain.exec(m, ExecuteMsg::Approve { proposal: id, digest: digest.clone() }, 0);
                    }
                    let _ = chain.exec(members[0], ExecuteMsg::Lock { proposal: id }, 0);
                }
            }
            2 => {
                let m = NAMES[rng.below(6) as usize];
                if rng.chance(50) {
                    wallets += 1;
                    chain.rebind(m, &format!("{m}-wallet-{wallets}"));
                } else {
                    let addr = chain.addr(m);
                    let did = chain.did(m);
                    let active = rng.chance(50);
                    chain.set_record(&addr, &did, &addr, active, 2);
                }
            }
            _ => {}
        }
        for &id in &ids {
            let view = chain.circle(id);
            if view.finished {
                continue;
            }
            let t = view.circle.round;
            let members: Vec<String> = view
                .circle
                .seats
                .iter()
                .map(|s| NAMES[s.did.chars().last().unwrap().to_digit(10).unwrap() as usize].to_string())
                .collect();
            for (j, m) in members.iter().enumerate() {
                if rng.chance(55) {
                    let _ = chain.exec(m, ExecuteMsg::Deposit { circle: id, round: if rng.chance(90) { t } else { t + 1 } }, 10);
                }
                if rng.chance(6) {
                    let _ = chain.exec(m, ExecuteMsg::Exit { circle: id }, 0);
                }
                let _ = j;
            }
            for d in view.debts.iter().filter(|d| !d.overdue) {
                if d.creditor == t && rng.chance(65) {
                    let payer = if rng.chance(30) { "friend".to_string() } else { members[d.debtor as usize].clone() };
                    let _ = chain.exec(&payer, ExecuteMsg::Repay { circle: id, round: t, debtor: d.debtor }, d.amount.u128());
                }
            }
            for d in view.debts.iter().filter(|d| d.overdue) {
                if rng.chance(25) {
                    let pay = 1 + rng.below(d.amount.u128() as u64 + 1) as u128;
                    let expected = if rng.chance(15) { d.amount.u128() + 1 } else { d.amount.u128() };
                    let payer = if rng.chance(40) { "friend".to_string() } else { members[d.debtor as usize].clone() };
                    let msg = ExecuteMsg::Cure {
                        circle: id,
                        debtor: d.debtor,
                        creditor: d.creditor,
                        expected_outstanding: Uint128::new(expected),
                    };
                    let _ = chain.exec(&payer, msg, pay);
                }
            }
            if rng.chance(8) {
                let _ = chain.exec("friend", ExecuteMsg::Repay { circle: id, round: t, debtor: rng.below(9) as u32 }, rng.below(4) as u128);
            }
        }
        let ids: Vec<u64> = chain.circles.clone();
        let mut order = ids.clone();
        if rng.chance(50) {
            order.reverse();
        }
        for id in order {
            let view = chain.circle(id);
            if view.finished || !rng.chance(70) {
                continue;
            }
            let t = view.circle.round as usize;
            let seats = &view.circle.seats;
            let now = chain.env.block.time.seconds();
            let payee = seats[t].did.clone();
            let blocked_before: Vec<bool> = seats
                .iter()
                .map(|s| chain.query::<eranos::msg::AccountView>(QueryMsg::Account { did: s.did.clone() }).blocked)
                .collect();
            let late_elsewhere: Vec<bool> = seats.iter().map(|s| overdue_elsewhere(&chain, &s.did, id, now)).collect();
            let Ok(r) = chain.exec("keeper", ExecuteMsg::Resolve { circle: id, round: t as u32 }, 0) else { continue };
            let drawn: u128 = attr(&r, "drawn").unwrap().parse().unwrap();
            if drawn > 0 {
                assert!(!blocked_before[t] && !late_elsewhere[t], "blocked or delinquent recipient {payee} drew {drawn}");
                for j in t + 1..seats.len() {
                    if seats[t].limit.min(seats[j].limit).is_zero() {
                        continue;
                    }
                    assert!(!blocked_before[j] && !late_elsewhere[j], "blocked or delinquent funder seat {j} funded a draw");
                }
            }
        }
        for m in NAMES {
            if rng.chance(30) {
                let _ = chain.exec(m, ExecuteMsg::Withdraw {}, 0);
            }
        }
    }

    // Drain: restore every ME ID, then close every circle.
    for m in NAMES {
        let addr = chain.addr(m);
        let did = chain.did(m);
        chain.set_record(&addr, &did, &addr, true, 2);
    }
    for _ in 0..40 {
        let open: Vec<u64> = chain.circles.iter().copied().filter(|&id| !chain.circle(id).finished).collect();
        if open.is_empty() {
            break;
        }
        let latest = open.iter().map(|&id| chain.circle(id).circle.cutoff - chain.start).max().unwrap();
        clock = clock.max(latest) + 1;
        chain.at(clock);
        for id in open {
            let round = chain.circle(id).circle.round;
            chain.exec("keeper", ExecuteMsg::Resolve { circle: id, round }, 0).unwrap();
        }
    }
    for m in NAMES {
        let _ = chain.exec(m, ExecuteMsg::Withdraw {}, 0);
    }

    let mut arrears_by_did = std::collections::BTreeMap::<String, u128>::new();
    for &id in &chain.circles {
        let view = chain.circle(id);
        assert!(view.finished, "circle {id} never finished");
        assert!(view.circle.pending.is_zero(), "pending receipts left in circle {id}");
        for d in &view.debts {
            assert!(d.overdue, "a not-yet-due debt survived circle {id}");
            *arrears_by_did.entry(view.circle.seats[d.debtor as usize].did.clone()).or_default() += d.amount.u128();
        }
        for (s, seat) in view.circle.seats.iter().enumerate() {
            assert!(seat.reserved.is_zero(), "circle {id} seat {s} kept a reservation");
            assert!(seat.saved.is_zero(), "circle {id} seat {s} left {} stranded", seat.saved);
        }
    }
    for name in NAMES {
        let did = chain.did(name);
        let expected = arrears_by_did.get(&did).copied().unwrap_or(0);
        assert_eq!(chain.used(name), expected, "terminal used != arrears for {name}");
    }
    assert!(chain.account("m0").active_circles.is_empty());
}

#[test]
fn held_hostile_histories_keep_every_invariant() {
    for seed in 1..=1_500 {
        hostile_history(seed);
    }
}
