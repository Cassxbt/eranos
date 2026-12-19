//! Seeded random histories: random seat counts, limits, missed deposits, missed repayments, exits,
//! cures, withdrawals and two overlapping circles. The harness checks custody, the borrow ledger and
//! the per-saver funding bound after every call, accepted or rejected.
mod harness;

use cosmwasm_std::Uint128;
use eranos::msg::ExecuteMsg;
use harness::{Chain, Setup, C};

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
    fn chance(&mut self, percent: u64) -> bool {
        self.below(100) < percent
    }
}

const NAMES: [&str; 8] = ["m0", "m1", "m2", "m3", "m4", "m5", "m6", "m7"];

fn run(seed: u64) -> (u32, u32) {
    let mut rng = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
    let mut chain = Chain::new(Setup { cap: 10, min_kyc_level: 2 });
    for (i, name) in NAMES.iter().enumerate() {
        chain.person(name, &format!("40000000000{i}"), 2);
    }
    let mut circles = Vec::new();
    for _ in 0..2 {
        let n = 3 + rng.below(4) as usize;
        let start = rng.below((NAMES.len() - n + 1) as u64) as usize;
        let members: Vec<&str> = NAMES[start..start + n].to_vec();
        let limits: Vec<u128> = (0..n).map(|_| rng.below(3) as u128).collect();
        if let Ok(id) = chain.form(&members, &limits) {
            circles.push((id, members));
        }
    }
    let mut accepted = 0;
    let mut refused = 0;
    let mut tally = |r: Result<cosmwasm_std::Response, eranos::ContractError>| {
        if r.is_ok() {
            accepted += 1
        } else {
            refused += 1
        }
    };
    for _step in 0..12 {
        for (id, members) in circles.clone() {
            let view = chain.circle(id);
            if view.finished {
                continue;
            }
            let t = view.circle.round;
            for (j, m) in members.iter().enumerate() {
                if j as u32 > t && rng.chance(85) {
                    tally(chain.deposit(m, id, t));
                }
                if rng.chance(8) {
                    tally(chain.exec(m, ExecuteMsg::Exit { circle: id }, 0));
                }
            }
            for d in view.debts.iter().filter(|d| !d.overdue && d.creditor == t) {
                if rng.chance(80) {
                    let payer = members[d.debtor as usize];
                    tally(chain.repay(payer, id, t, d.debtor, d.amount.u128()));
                }
            }
            for d in view.debts.iter().filter(|d| d.overdue) {
                if rng.chance(30) {
                    let pay = 1 + rng.below(d.amount.u128() as u64) as u128;
                    let stale = rng.chance(20);
                    let expected = if stale { d.amount.u128() + 1 } else { d.amount.u128() };
                    let msg = ExecuteMsg::Cure {
                        circle: id,
                        debtor: d.debtor,
                        creditor: d.creditor,
                        expected_outstanding: Uint128::new(expected),
                    };
                    tally(chain.exec(members[d.debtor as usize], msg, pay));
                }
            }
            if rng.chance(5) {
                tally(chain.deposit(members[0], id, t + 1));
            }
        }
        let next = circles
            .iter()
            .map(|(id, _)| chain.circle(*id))
            .filter(|v| !v.finished)
            .map(|v| v.circle.cutoff - chain.start)
            .max();
        let Some(cutoff) = next else { break };
        chain.at(cutoff + 1 + rng.below(30));
        for (id, _) in circles.clone() {
            let view = chain.circle(id);
            if !view.finished {
                tally(chain.resolve(id, view.circle.round));
            }
        }
        for m in NAMES {
            if rng.chance(50) {
                chain.withdraw(m);
            }
        }
    }
    for m in NAMES {
        chain.withdraw(m);
    }
    // Everything not still held as savings or owed is back with members.
    let custody = chain.custody_view();
    assert_eq!(custody.claimable.u128(), 0);
    assert!(chain.deposited >= custody.total.u128());
    let _ = C;
    (accepted, refused)
}

#[test]
fn two_thousand_seeded_histories_keep_every_invariant() {
    let (mut accepted, mut refused) = (0, 0);
    for seed in 1..=2_000 {
        let (a, r) = run(seed);
        accepted += a;
        refused += r;
    }
    println!("accepted {accepted}, refused {refused}");
    assert!(accepted > 40_000 && refused > 1_000, "histories too thin: {accepted} accepted, {refused} refused");
}
