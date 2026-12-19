//! Acceptance vectors A-G from the Dec 19 implementation brief. One unit = 1 umec here.
mod harness;

use cosmwasm_std::{coins, Uint128};
use eranos::msg::ExecuteMsg;
use eranos::ContractError;
use harness::{attr, Chain, Setup, C};

const FIVE: [&str; 5] = ["ada", "ben", "chi", "dara", "eli"];
const MIXED: [u128; 5] = [2, 2, 2, 2, 0];

/// Runs one turn: savers deposit (except `skip`), listed debtors repay, then the turn resolves
/// after its cutoff and the recipient withdraws. Returns what the recipient received.
fn turn(chain: &mut Chain, id: u64, round: u32, skip: &[&str], repaying: &[u32]) -> u128 {
    for name in FIVE.iter().skip(round as usize + 1) {
        if !skip.contains(name) {
            chain.deposit(name, id, round).unwrap();
        }
    }
    for &debtor in repaying {
        let due = chain.due(id, debtor, round);
        if due > 0 {
            chain.repay(FIVE[debtor as usize], id, round, debtor, due).unwrap();
        }
    }
    let cutoff = chain.cutoff(id);
    chain.at(cutoff + 1);
    chain.resolve(id, round).unwrap();
    chain.withdraw(FIVE[round as usize])
}

fn healthy_repayers(round: u32) -> Vec<u32> {
    (0..round).filter(|&i| MIXED[i as usize].min(MIXED[round as usize]) > 0).collect()
}

#[test]
fn a_formation_and_healthy_path() {
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &MIXED).unwrap();
    let view = chain.circle(id);
    let advances: Vec<u128> = view.circle.seats.iter().map(|s| s.advance.u128()).collect();
    assert_eq!(advances, [6, 4, 2, 0, 0]);
    assert_eq!(chain.used("ada"), 6);

    let mut receipts = vec![];
    let mut cash_in = vec![];
    let mut held = vec![];
    for round in 0..5 {
        receipts.push(turn(&mut chain, id, round, &[], &healthy_repayers(round)));
        cash_in.push(chain.deposited);
        held.push(chain.custody);
    }
    assert_eq!(receipts, [6, 14, 22, 30, 40]);
    assert_eq!(cash_in, [40, 72, 96, 112, 112]);
    assert_eq!(held, [34, 52, 54, 40, 0]);
    for name in FIVE {
        assert_eq!(chain.used(name), 0, "{name} still holds capacity");
    }
    assert!(chain.circle(id).finished);
    assert!(chain.account("ada").active_circles.is_empty());
}

#[test]
fn a_everyone_opts_in() {
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &[2, 2, 2, 2, 2]).unwrap();
    for name in &FIVE[1..] {
        chain.deposit(name, id, 0).unwrap();
    }
    chain.at(11);
    chain.resolve(id, 0).unwrap();
    assert_eq!(chain.withdraw("ada"), 8);
}

#[test]
fn b_ada_never_repays() {
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &MIXED).unwrap();
    let mut receipts = vec![];
    let mut held = vec![];
    let mut arrears = vec![];
    for round in 0..5 {
        let repaying: Vec<u32> = healthy_repayers(round).into_iter().filter(|&d| d != 0).collect();
        receipts.push(turn(&mut chain, id, round, &[], &repaying));
        held.push(chain.custody);
        arrears.push(chain.arrears(id));
        if round == 1 {
            assert_eq!(chain.owed(id, 0, 1), 2, "2 overdue to Ben");
            assert_eq!(chain.owed(id, 0, 2) + chain.owed(id, 0, 3), 4, "4 still due later");
            assert_eq!(chain.used("ben"), 0, "Ben's unused draw released");
            assert_eq!(chain.used("chi"), 0, "Chi's unused draw released");
            assert!(chain.account("ada").blocked);
        }
        assert_eq!(chain.used("ada"), 6, "Ada's drawn 6 stays used");
    }
    assert_eq!(receipts, [6, 8, 18, 28, 40]);
    assert_eq!(held, [34, 56, 58, 40, 0]);
    assert_eq!(arrears, [0, 2, 4, 6, 6]);
    assert_eq!(chain.owed(id, 0, 4), 0, "Eli has no claim against Ada");
}

fn default_through_ben(chain: &mut Chain) -> u64 {
    let id = chain.form(&FIVE, &MIXED).unwrap();
    assert_eq!(turn(chain, id, 0, &[], &[]), 6);
    assert_eq!(turn(chain, id, 1, &[], &[]), 8);
    id
}

#[test]
fn c_eli_exits_after_default() {
    let mut chain = Chain::five();
    let id = default_through_ben(&mut chain);
    let view = chain.circle(id);
    let options: Vec<u128> = view.circle.seats[2..].iter().map(|s| s.saved.u128()).collect();
    assert_eq!(options, [18, 18, 20], "Chi, Dara and Eli could each exit with this");

    chain.exec("eli", ExecuteMsg::Exit { circle: id }, 0).unwrap();
    assert_eq!(chain.withdraw("eli"), 20);
    assert_eq!(chain.custody, 36);
    assert_eq!(
        chain.exec("eli", ExecuteMsg::Exit { circle: id }, 0),
        Err(ContractError::AlreadyExited)
    );
    assert_eq!(chain.deposit("eli", id, 2), Err(ContractError::AlreadyExited));

    assert_eq!(turn(&mut chain, id, 2, &["eli"], &[]), 18);
    assert_eq!(turn(&mut chain, id, 3, &["eli"], &[]), 28);
    assert_eq!(turn(&mut chain, id, 4, &[], &[]), 0);
    let paid: u128 = chain.withdrawn.values().sum();
    assert_eq!((chain.deposited, paid), (80, 80));
    assert_eq!(chain.custody, 0);
}

#[test]
fn c_eli_stays_and_collects_forty() {
    let mut chain = Chain::five();
    let id = default_through_ben(&mut chain);
    for round in 2..5 {
        turn(&mut chain, id, round, &[], &[]);
    }
    assert_eq!(chain.withdrawn[&chain.addr("eli").to_string()], 40);
}

#[test]
fn c_exited_chi_still_collects_ada_cure_once() {
    let mut chain = Chain::five();
    let id = default_through_ben(&mut chain);
    chain.exec("chi", ExecuteMsg::Exit { circle: id }, 0).unwrap();
    assert_eq!(chain.withdraw("chi"), 18);
    assert_eq!(turn(&mut chain, id, 2, &["chi"], &[]), 0, "Chi's turn pays nothing more");
    chain
        .exec("ada", ExecuteMsg::Cure { circle: id, debtor: 0, creditor: 2, expected_outstanding: Uint128::new(2) }, 2)
        .unwrap();
    assert_eq!(chain.withdraw("chi"), 2);
    assert_eq!(chain.withdraw("chi"), 0);
}

#[test]
fn c_exit_requires_a_missed_repayment() {
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &MIXED).unwrap();
    turn(&mut chain, id, 0, &[], &[]);
    assert_eq!(
        chain.exec("eli", ExecuteMsg::Exit { circle: id }, 0),
        Err(ContractError::ExitUnavailable)
    );
    // A missed savings deposit alone does not open exit.
    turn(&mut chain, id, 1, &["dara"], &[0]);
    assert_eq!(
        chain.exec("eli", ExecuteMsg::Exit { circle: id }, 0),
        Err(ContractError::ExitUnavailable)
    );
}

fn cure(chain: &mut Chain, who: &str, id: u64, debtor: u32, creditor: u32, expected: u128, amount: u128) -> Result<(), ContractError> {
    let msg = ExecuteMsg::Cure {
        circle: id,
        debtor,
        creditor,
        expected_outstanding: Uint128::new(expected),
    };
    chain.exec(who, msg, amount).map(|_| ())
}

#[test]
fn d_partial_recovery_with_retry_guard() {
    let mut chain = Chain::five();
    let id = default_through_ben(&mut chain);
    cure(&mut chain, "ada", id, 0, 1, 2, 1).unwrap();
    assert_eq!(chain.withdraw("ben"), 1, "Ben's receipts rise from 8 to 9");
    assert_eq!(chain.used("ada"), 5);

    // The user retries after an apparent timeout with the old balance: rejected, nothing paid.
    assert_eq!(
        cure(&mut chain, "ada", id, 0, 1, 2, 1),
        Err(ContractError::StaleBalance { expected: Uint128::new(2), actual: Uint128::new(1) })
    );
    assert_eq!(
        cure(&mut chain, "ada", id, 0, 1, 1, 2),
        Err(ContractError::Overpayment { outstanding: Uint128::new(1) })
    );
    cure(&mut chain, "ada", id, 0, 1, 1, 1).unwrap();
    assert_eq!(chain.withdraw("ben"), 1, "Ben reaches 10");
    assert_eq!(chain.owed(id, 0, 1), 0);
    assert_eq!(chain.owed(id, 0, 2) + chain.owed(id, 0, 3), 4, "Ada still owes 4");
    assert_eq!(
        cure(&mut chain, "ada", id, 0, 1, 0, 1),
        Err(ContractError::NothingDue { seat: 0, round: 1 })
    );

    // Clearing current arrears does not reopen advances or lift the block.
    assert!(chain.account("ada").blocked);
    let r = {
        for name in ["dara", "eli"] {
            chain.deposit(name, id, 2).unwrap();
        }
        chain.repay("ada", id, 2, 0, 2).unwrap();
        chain.at(chain.cutoff(id) + 1);
        chain.resolve(id, 2).unwrap()
    };
    assert_eq!(attr(&r, "drawn").as_deref(), Some("0"));
    assert!(chain.circle(id).circle.savings_only);
}

#[test]
fn d_late_recovery_after_the_final_turn_and_by_a_third_party() {
    let mut chain = Chain::five();
    let id = default_through_ben(&mut chain);
    for round in 2..5 {
        turn(&mut chain, id, round, &[], &[]);
    }
    assert!(chain.circle(id).finished);
    assert_eq!(chain.used("ada"), 6);
    // Ada's ME ID lapses; a friend pays Dara on her behalf from an unrelated wallet.
    let ada = chain.addr("ada");
    let did = chain.did("ada");
    chain.set_record(&ada, &did, &ada, false, 2);
    chain.wallet("friend");
    cure(&mut chain, "friend", id, 0, 3, 2, 2).unwrap();
    assert_eq!(chain.withdraw("dara"), 2);
    assert_eq!(chain.used("ada"), 4);
    assert!(chain.account("ada").blocked, "repayment does not reinstate borrowing");
}

#[test]
fn d_frozen_creditor_keeps_credit_until_reactivated() {
    let mut chain = Chain::five();
    let id = default_through_ben(&mut chain);
    let ben = chain.addr("ben");
    let did = chain.did("ben");
    chain.set_record(&ben, &did, &ben, false, 2);
    cure(&mut chain, "ada", id, 0, 1, 2, 2).unwrap();
    assert!(matches!(chain.exec("ben", ExecuteMsg::Withdraw {}, 0), Err(ContractError::Identity { .. })));
    assert_eq!(chain.account("ben").claimable.u128(), 2);
    chain.set_record(&ben, &did, &ben, true, 2);
    assert_eq!(chain.withdraw("ben"), 2);
}

/// Astra's verified schedule: X locks at 0 and closes intake at 10; Ada draws 6 at 11; Y asking
/// another 6 fails at 12; a revised Y for 4 locks at 15; X's repayment cutoff is 21; Y closes at 25.
fn cap_and_default(ada_repays: bool, y_first: bool) -> (Chain, u64, u64, u128) {
    let mut chain = Chain::five();
    let x = chain.form(&FIVE, &MIXED).unwrap();
    for name in &FIVE[1..] {
        chain.at(5);
        chain.deposit(name, x, 0).unwrap();
    }
    chain.at(11);
    chain.resolve(x, 0).unwrap();
    assert_eq!(chain.withdraw("ada"), 6);
    assert_eq!(chain.cutoff(x), 21);

    chain.at(12);
    let y = chain.propose("ada", &FIVE, &MIXED).unwrap();
    chain.approve_all(y, &FIVE);
    let refused = chain.exec("ada", ExecuteMsg::Lock { proposal: y }, 0);
    assert_eq!(
        refused,
        Err(ContractError::CapacityExceeded {
            did: chain.did("ada"),
            used: Uint128::new(6),
            requested: Uint128::new(6),
            cap: Uint128::new(10),
        })
    );
    assert_eq!(chain.used("ada"), 6, "nothing reserved on failure");

    chain.at(15);
    let y2 = chain.form(&FIVE, &[1, 1, 1, 1, 1]).unwrap();
    assert_eq!(chain.used("ada"), 10);
    assert_eq!(chain.cutoff(y2), 25);

    chain.at(16);
    for name in &FIVE[2..] {
        chain.deposit(name, x, 1).unwrap();
    }
    chain.at(17);
    for name in &FIVE[1..] {
        chain.deposit(name, y2, 0).unwrap();
    }
    if ada_repays {
        chain.at(21);
        chain.repay("ada", x, 1, 0, 2).unwrap();
    }
    chain.at(26);
    let order = if y_first { [y2, x] } else { [x, y2] };
    let mut y_draw = 0;
    for id in order {
        let round = if id == x { 1 } else { 0 };
        let r = chain.resolve(id, round).unwrap();
        if id == y2 {
            y_draw = attr(&r, "drawn").unwrap().parse().unwrap();
        }
    }
    (chain, x, y2, y_draw)
}

#[test]
fn e_cap_refusal_then_default_blocks_the_second_circle() {
    for y_first in [false, true] {
        let (chain, x, _, y_draw) = cap_and_default(false, y_first);
        assert_eq!(y_draw, 0, "Y refuses Ada after her miss in X (y_first={y_first})");
        assert!(chain.circle(x).circle.savings_only);
        assert_eq!(chain.used("ada"), 6, "Y's undrawn 4 released, X's 6 still owed");
        assert_eq!(chain.owed(x, 0, 1), 2);
    }
}

#[test]
fn e_healthy_control_draws_the_revised_four() {
    for y_first in [false, true] {
        let (chain, x, _, y_draw) = cap_and_default(true, y_first);
        assert_eq!(y_draw, 4, "y_first={y_first}");
        assert!(!chain.circle(x).circle.savings_only);
        assert_eq!(chain.used("ada"), 8, "4 left in X plus 4 drawn in Y");
    }
}

#[test]
fn f_intake_window_edges() {
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &MIXED).unwrap();
    assert_eq!(chain.cutoff(id), 10);
    chain.at(10);
    chain.deposit("ben", id, 0).unwrap();
    assert_eq!(chain.resolve(id, 0), Err(ContractError::TooEarly { round: 0, cutoff: chain.start + 10 }));
    chain.at(11);
    assert_eq!(chain.deposit("chi", id, 0), Err(ContractError::IntakeClosed { round: 0, cutoff: chain.start + 10 }));
    // A very late resolver gives the next turn a full window.
    chain.at(500);
    chain.resolve(id, 0).unwrap();
    assert_eq!(chain.cutoff(id), 510);
    // A delayed retry aimed at the old round cannot count toward the new one.
    assert_eq!(chain.deposit("chi", id, 0), Err(ContractError::WrongRound { expected: 1, got: 0 }));
    assert_eq!(chain.resolve(id, 0), Err(ContractError::WrongRound { expected: 1, got: 0 }));
}

#[test]
fn f_payment_shape() {
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &MIXED).unwrap();
    let ben = chain.addr("ben");
    let wrong = chain.exec_as(&ben, ExecuteMsg::Deposit { circle: id, round: 0 }, &coins(C, "uatom"));
    assert!(matches!(wrong, Err(ContractError::WrongFunds { .. })));
    assert!(matches!(chain.exec("ben", ExecuteMsg::Deposit { circle: id, round: 0 }, C - 1), Err(ContractError::WrongFunds { .. })));
    chain.deposit("ben", id, 0).unwrap();
    assert_eq!(chain.deposit("ben", id, 0), Err(ContractError::AlreadyPaid));
    assert_eq!(chain.deposit("ada", id, 0), Err(ContractError::NothingDue { seat: 0, round: 0 }));
    assert_eq!(chain.exec("ben", ExecuteMsg::Withdraw {}, 1), Err(ContractError::Nonpayable));
    turn(&mut chain, id, 0, &["ben"], &[]);
    assert_eq!(chain.repay("ada", id, 1, 0, 1).map(|_| ()).unwrap_err(), ContractError::WrongFunds { expected: Uint128::new(2), denom: "umec".into() });
    chain.repay("ada", id, 1, 0, 2).unwrap();
    assert_eq!(chain.repay("ada", id, 1, 0, 2), Err(ContractError::AlreadyPaid));
}

#[test]
fn f_competing_locks_for_the_last_capacity() {
    let mut chain = Chain::five();
    let first = chain.form(&FIVE, &MIXED).unwrap();
    let a = chain.propose("ada", &FIVE, &[1, 1, 1, 1, 1]).unwrap();
    let b = chain.propose("ada", &FIVE, &[1, 1, 1, 1, 1]).unwrap();
    chain.approve_all(a, &FIVE);
    chain.approve_all(b, &FIVE);
    chain.exec("ben", ExecuteMsg::Lock { proposal: a }, 0).unwrap();
    assert!(matches!(chain.exec("ben", ExecuteMsg::Lock { proposal: b }, 0), Err(ContractError::CapacityExceeded { .. })));
    assert_eq!(chain.used("ada"), 10);
    let _ = first;
}

#[test]
fn f_delinquent_funder_cancels_the_draw_elsewhere() {
    // Ben borrows in X and owes Ada at X's second cutoff. In Z he is a required funder for Chi.
    let mut chain = Chain::five();
    let x = chain.form(&["ben", "ada", "chi"], &[2, 2, 2]).unwrap();
    let z = chain.form(&["chi", "ben", "dara"], &[2, 2, 2]).unwrap();
    for name in ["ada", "chi"] {
        chain.deposit(name, x, 0).unwrap();
    }
    for name in ["ben", "dara"] {
        chain.deposit(name, z, 0).unwrap();
    }
    chain.at(11);
    chain.resolve(x, 0).unwrap();
    chain.deposit("chi", x, 1).unwrap();
    assert_eq!(chain.cutoff(x), 21);
    // X's cutoff has passed with no receipt from Ben, and nobody has resolved X yet.
    chain.at(22);
    let r = chain.resolve(z, 0).unwrap();
    assert_eq!(attr(&r, "drawn").as_deref(), Some("0"));
    assert!(attr(&r, "draw_refused").unwrap().contains("funder seat 1"));
    assert_eq!(chain.used("chi"), 0, "Chi's reservation in Z is released");
}

#[test]
fn g_missing_positive_funder_cancels_the_whole_advance() {
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &MIXED).unwrap();
    assert_eq!(turn(&mut chain, id, 0, &["dara"], &[]), 0, "no partial 4");
    assert_eq!(chain.used("ada"), 0);
    assert_eq!(chain.arrears(id), 0, "a missed deposit is not a debt");
    // Dara funds Ben's turn from a fresh deposit; Ben gets his agreed 4.
    assert_eq!(turn(&mut chain, id, 1, &[], &[]), 14, "10 saved, never advanced, plus 4 drawn");
}

#[test]
fn g_missing_zero_limit_saver_cannot_veto() {
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &MIXED).unwrap();
    assert_eq!(turn(&mut chain, id, 0, &["eli"], &[]), 6);
}

#[test]
fn g_skipped_saver_loses_own_draw() {
    let mut chain = Chain::five();
    let id = chain.form(&FIVE, &MIXED).unwrap();
    turn(&mut chain, id, 0, &["ben"], &[]);
    // Ben skipped round 0 (and so Ada's advance was cancelled); on his turn he receives only savings.
    assert_eq!(turn(&mut chain, id, 1, &[], &[]), 0);
    assert_eq!(chain.used("ben"), 0);
}

#[test]
fn g_formation_rules() {
    let mut chain = Chain::five();
    assert!(matches!(chain.propose("ada", &FIVE, &[0, 0, 0, 0, 0]), Err(ContractError::InvalidTerms(_))));
    assert!(matches!(chain.propose("ada", &FIVE, &[3, 2, 2, 2, 0]), Err(ContractError::InvalidTerms(_))));
    assert!(matches!(chain.propose("ada", &FIVE[..2], &[2, 2]), Err(ContractError::InvalidTerms(_))));

    // The same ME ID behind two wallets cannot take two seats.
    let second = chain.wallet("ada-phone");
    let ada = chain.addr("ada");
    let did = chain.did("ada");
    chain.set_record(&second, &did, &second, true, 2);
    chain.set_record(&ada, &did, &ada, true, 2);
    assert_eq!(
        chain.propose("ada", &["ada", "ben", "ada-phone"], &[2, 2, 2]),
        Err(ContractError::DuplicateMember { did })
    );

    let id = chain.propose("ada", &FIVE, &MIXED).unwrap();
    let stale = ExecuteMsg::Approve { proposal: id, digest: "00".repeat(32) };
    assert_eq!(chain.exec("ben", stale, 0), Err(ContractError::DigestMismatch(id)));
    chain.approve_all(id, &FIVE);
    chain.exec("dara", ExecuteMsg::Revoke { proposal: id }, 0).unwrap();
    assert_eq!(chain.exec("ada", ExecuteMsg::Lock { proposal: id }, 0), Err(ContractError::MissingApprovals(id)));
    chain.approve_all(id, &["dara"]);
    chain.exec("ada", ExecuteMsg::Lock { proposal: id }, 0).unwrap();
    assert_eq!(chain.exec("ada", ExecuteMsg::Lock { proposal: id }, 0), Err(ContractError::ProposalClosed(id)));

    let late = chain.propose("ada", &FIVE, &[1, 1, 1, 1, 1]).unwrap();
    chain.approve_all(late, &FIVE);
    chain.at(1_001);
    assert_eq!(chain.exec("ada", ExecuteMsg::Lock { proposal: late }, 0), Err(ContractError::ProposalClosed(late)));
}

#[test]
fn g_quote_shows_advance_and_funding_risk() {
    let mut chain = Chain::five();
    let id = chain.propose("ada", &FIVE, &MIXED).unwrap();
    let view: eranos::msg::ProposalView = chain.query(eranos::msg::QueryMsg::Proposal { id });
    let advance: Vec<u128> = view.seats.iter().map(|s| s.advance.u128()).collect();
    let risk: Vec<u128> = view.seats.iter().map(|s| s.max_funding_risk.u128()).collect();
    assert_eq!(advance, [6, 4, 2, 0, 0]);
    assert_eq!(risk, [0, 2, 4, 6, 0], "Dara can have 6 advanced with no advance of her own");
}

#[test]
fn instantiate_rejects_bad_config() {
    use cosmwasm_std::testing::{mock_dependencies, mock_env, mock_info};
    let mut deps = mock_dependencies();
    let msg = eranos::msg::InstantiateMsg {
        denom: "umec".into(),
        min_kyc_level: 9,
        borrow_cap: Uint128::new(10),
        max_active_circles: 4,
        max_seats: 15,
        min_interval_secs: 1,
        formation_secs: 10,
    };
    let r = eranos::contract::instantiate(deps.as_mut(), mock_env(), mock_info("x", &[]), msg);
    assert!(matches!(r, Err(ContractError::InvalidConfig(_))));
    let _ = Setup::default();
}
