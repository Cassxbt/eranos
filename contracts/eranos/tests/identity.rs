//! ME ID gate: every authorization resolves the sender to an active ME ID it currently controls,
//! and every position, debt and capacity follows the ME ID, never the wallet.
mod harness;

use cosmwasm_std::Uint128;
use eranos::msg::ExecuteMsg;
use eranos::ContractError;
use harness::{attr, Chain, Setup};

const FIVE: [&str; 5] = ["ada", "ben", "chi", "dara", "eli"];
const MIXED: [u128; 5] = [2, 2, 2, 2, 0];

fn identity_error(r: Result<impl std::fmt::Debug, ContractError>) -> String {
    match r {
        Err(ContractError::Identity { reason, .. }) => reason,
        other => panic!("expected an identity refusal, got {other:?}"),
    }
}

#[test]
fn no_me_id_low_level_and_inactive_are_refused() {
    let mut chain = Chain::five();
    chain.wallet("mallory");
    chain.person("bob", "2000000000099", 1);
    chain.person("ina", "2000000000098", 2);
    let ina = chain.addr("ina");
    chain.set_record(&ina, "2000000000098", &ina, false, 2);

    let reason = identity_error(chain.propose("ada", &["ada", "ben", "mallory"], &[2, 2, 2]));
    assert!(reason.contains("not found"), "{reason}");
    let reason = identity_error(chain.propose("ada", &["ada", "ben", "bob"], &[2, 2, 2]));
    assert!(reason.contains("KYC level 1, needs 2"), "{reason}");
    let reason = identity_error(chain.propose("ada", &["ada", "ben", "ina"], &[2, 2, 2]));
    assert!(reason.contains("inactive"), "{reason}");
}

#[test]
fn level_one_profile_accepts_level_one() {
    let mut chain = Chain::new(Setup { cap: 10, min_kyc_level: 1 });
    for (i, name) in ["a", "b", "c"].iter().enumerate() {
        chain.person(name, &format!("300000000000{i}"), 1);
    }
    chain.form(&["a", "b", "c"], &[2, 2, 2]).unwrap();
}

#[test]
fn stale_wallet_cannot_act_after_rebind() {
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &MIXED).unwrap();
    for name in &FIVE[1..] {
        chain.deposit(name, id, 0).unwrap();
    }
    chain.at(11);
    chain.resolve(id, 0).unwrap();

    let old = chain.addr("ada");
    let new = chain.rebind("ada", "ada-new-phone");
    let reason = identity_error(chain.exec_as(&old, ExecuteMsg::Withdraw {}, &[]));
    assert!(reason.contains("controlled by another wallet"), "{reason}");
    assert_eq!(chain.account("ada").claimable.u128(), 6, "credit waits for the current controller");

    chain.exec("ada", ExecuteMsg::Withdraw {}, 0).unwrap();
    assert_eq!(chain.withdrawn[&new.to_string()], 6, "paid to the new controller");
    assert!(!chain.withdrawn.contains_key(&old.to_string()));
}

/// Fails if positions were keyed by wallet: a fresh wallet for the same ME ID would start with
/// empty capacity and could borrow again.
#[test]
fn debt_and_capacity_follow_the_me_id_not_the_wallet() {
    let mut chain = Chain::five();
    let x = chain.form(&FIVE, &MIXED).unwrap();
    for name in &FIVE[1..] {
        chain.deposit(name, x, 0).unwrap();
    }
    chain.at(11);
    chain.resolve(x, 0).unwrap();
    assert_eq!(chain.used("ada"), 6);

    chain.rebind("ada", "ada-fresh-wallet");
    assert_eq!(chain.used("ada"), 6, "same ME ID, same debt");
    let y = chain.propose("ada", &FIVE, &MIXED).unwrap();
    chain.approve_all(y, &FIVE);
    assert!(matches!(
        chain.exec("ada", ExecuteMsg::Lock { proposal: y }, 0),
        Err(ContractError::CapacityExceeded { .. })
    ));

    // The new wallet repays Ada's debt in X and the creditor is the same seat.
    for name in &FIVE[2..] {
        chain.deposit(name, x, 1).unwrap();
    }
    chain.repay("ada", x, 1, 0, 2).unwrap();
    chain.at(chain.cutoff(x) + 1);
    chain.resolve(x, 1).unwrap();
    assert_eq!(chain.used("ada"), 4);
}

#[test]
fn identity_outage_cancels_the_draw_without_a_default() {
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &MIXED).unwrap();
    for name in &FIVE[1..] {
        chain.deposit(name, id, 0).unwrap();
    }
    let ada = chain.addr("ada");
    chain.deps.querier.records.remove(&ada.to_string());
    chain.at(11);
    let r = chain.resolve(id, 0).unwrap();
    assert_eq!(attr(&r, "drawn").as_deref(), Some("0"));
    assert!(attr(&r, "draw_refused").unwrap().contains("could not be verified"));
    assert!(!chain.account("ada").blocked);
    assert!(!chain.circle(id).circle.savings_only);
    assert_eq!(chain.used("ada"), 0);
}

#[test]
fn blocked_member_cannot_join_a_new_borrowing_circle() {
    let mut chain = Chain::five();
    let x = chain.form(&FIVE, &MIXED).unwrap();
    for round in 0..2 {
        for name in FIVE.iter().skip(round + 1) {
            chain.deposit(name, x, round as u32).unwrap();
        }
        chain.at(chain.cutoff(x) + 1);
        chain.resolve(x, round as u32).unwrap();
    }
    assert!(chain.account("ada").blocked);
    let y = chain.propose("ben", &["ben", "chi", "ada"], &[2, 2, 2]).unwrap();
    chain.approve_all(y, &["ben", "chi", "ada"]);
    assert_eq!(
        chain.exec("ben", ExecuteMsg::Lock { proposal: y }, 0),
        Err(ContractError::Blocked { did: chain.did("ada") })
    );
    // She can still join as a saver with a zero limit.
    let z = chain.propose("ben", &["ben", "chi", "ada"], &[2, 2, 0]).unwrap();
    chain.approve_all(z, &["ben", "chi", "ada"]);
    chain.exec("ben", ExecuteMsg::Lock { proposal: z }, 0).unwrap();
    let _ = Uint128::zero();
}

#[test]
fn rebind_before_own_turn_keeps_the_advance_and_pays_only_the_new_wallet() {
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &MIXED).unwrap();
    for name in &FIVE[1..] {
        chain.deposit(name, id, 0).unwrap();
    }
    let old = chain.addr("ada");
    let new = chain.rebind("ada", "ada-new-phone");
    chain.at(11);
    let r = chain.resolve(id, 0).unwrap();
    assert_eq!(attr(&r, "drawn").as_deref(), Some("6"));
    assert!(chain.exec_as(&old, ExecuteMsg::Withdraw {}, &[]).is_err());
    chain.exec("ada", ExecuteMsg::Withdraw {}, 0).unwrap();
    assert_eq!(chain.withdrawn[&new.to_string()], 6);
}

#[test]
fn unsolicited_coins_are_reported_as_surplus_and_never_settled() {
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &MIXED).unwrap();
    chain.send_to_contract(7);
    for name in &FIVE[1..] {
        chain.deposit(name, id, 0).unwrap();
    }
    chain.at(11);
    chain.resolve(id, 0).unwrap();
    assert_eq!(chain.withdraw("ada"), 6);
    let custody = chain.custody_view();
    assert_eq!((custody.total.u128(), custody.surplus.u128(), custody.bank.u128()), (34, 7, 41));
}
