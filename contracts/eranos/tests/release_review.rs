//! Regressions for the Dec 20 release reviews (Neon and Astra). Each test failed or panicked on
//! code 212 and passes after the fix; the max-scale run is Neon's stress test, kept as coverage.
mod harness;

use cosmwasm_std::{testing::mock_info, Uint128};
use eranos::contract::instantiate;
use eranos::msg::{ExecuteMsg, InstantiateMsg};
use eranos::ContractError;
use harness::{Chain, Setup, DENOM};

const FIVE: [&str; 5] = ["ada", "ben", "chi", "dara", "eli"];
const MONTH: u64 = 30 * 24 * 60 * 60;

fn config(min_interval_secs: u64, formation_secs: u64) -> InstantiateMsg {
    InstantiateMsg {
        denom: DENOM.into(),
        min_kyc_level: 2,
        borrow_cap: Uint128::new(100),
        max_active_circles: 4,
        max_seats: 15,
        min_interval_secs,
        formation_secs,
    }
}

#[test]
fn kyc_level_five_is_the_highest_level_not_an_unknown_one() {
    let mut chain = Chain::five();
    chain.person("vip", "2000000000099", 5);
    let id = chain.form(&["ada", "ben", "vip"], &[2, 2, 2]).unwrap();
    assert_eq!(id, 1);

    let mut strict = Chain::new(Setup { cap: 10, min_kyc_level: 5 });
    strict.person("ada", "2000000000001", 5);
    strict.person("ben", "2000000000002", 5);
    strict.person("chi", "2000000000003", 4);
    let refused = strict.propose("ada", &["ada", "ben", "chi"], &[2, 2, 2]).unwrap_err();
    assert!(matches!(refused, ContractError::Identity { .. }), "{refused:?}");
}

#[test]
fn a_contribution_too_large_for_custody_arithmetic_is_refused_not_a_panic() {
    let mut chain = Chain::new(Setup { cap: u128::MAX, min_kyc_level: 2 });
    let names: Vec<String> = (0..7).map(|i| format!("m{i}")).collect();
    for (i, name) in names.iter().enumerate() {
        chain.person(name, &format!("70000000000{i}"), 2);
    }
    let contribution = Uint128::MAX;
    let msg = ExecuteMsg::Propose {
        members: names.iter().map(|n| chain.addr(n).to_string()).collect(),
        limits: vec![contribution / Uint128::new(5); 7],
        contribution,
        interval_secs: 60,
    };
    let refused = chain.exec("m0", msg, 0).unwrap_err();
    assert!(matches!(refused, ContractError::InvalidTerms(ref why) if why.contains("too large")), "{refused:?}");
}

#[test]
fn instantiate_refuses_intervals_that_would_brick_or_overflow() {
    let chain = Chain::five();
    let mut deps = chain.deps;
    for msg in [config(MONTH + 1, 600), config(10, u64::MAX), config(10, MONTH + 1)] {
        let refused = instantiate(deps.as_mut(), chain.env.clone(), mock_info("deployer", &[]), msg).unwrap_err();
        assert!(matches!(refused, ContractError::InvalidConfig(_)), "{refused:?}");
    }
    instantiate(deps.as_mut(), chain.env.clone(), mock_info("deployer", &[]), config(MONTH, MONTH)).unwrap();
}

#[test]
fn only_a_listed_member_can_propose() {
    let mut chain = Chain::five();
    chain.wallet("mallory");
    chain.person("outsider", "2000000000077", 2);
    for who in ["mallory", "outsider"] {
        let refused = chain.propose(who, &FIVE, &[2, 2, 2, 2, 0]).unwrap_err();
        assert!(matches!(refused, ContractError::ProposerNotMember { .. }), "{who}: {refused:?}");
    }
    assert_eq!(chain.propose("dara", &FIVE, &[2, 2, 2, 2, 0]).unwrap(), 1);
}

#[test]
fn exiting_frees_the_circle_slot_immediately() {
    let mut chain = Chain::five();
    let mut clock = 0u64;
    let mut circles = Vec::new();
    for _ in 0..4 {
        let msg = ExecuteMsg::Propose {
            members: FIVE.iter().map(|n| chain.addr(n).to_string()).collect(),
            limits: [1u128, 1, 0, 0, 0].iter().map(|q| Uint128::new(*q)).collect(),
            contribution: Uint128::new(10),
            interval_secs: MONTH,
        };
        let response = chain.exec("ada", msg, 0).unwrap();
        let id: u64 = harness::attr(&response, "proposal").unwrap().parse().unwrap();
        chain.approve_all(id, &FIVE);
        chain.exec("ada", ExecuteMsg::Lock { proposal: id }, 0).unwrap();
        circles.push(id);
    }
    for &id in &circles {
        for name in &FIVE[1..] {
            chain.deposit(name, id, 0).unwrap();
        }
    }
    clock += MONTH + 1;
    chain.at(clock);
    for &id in &circles {
        chain.resolve(id, 0).unwrap();
    }
    clock += MONTH + 1;
    chain.at(clock);
    for &id in &circles {
        chain.resolve(id, 1).unwrap();
        chain.exec("eli", ExecuteMsg::Exit { circle: id }, 0).unwrap();
    }
    assert_eq!(chain.withdraw("eli"), 4 * 10);
    assert!(chain.account("eli").active_circles.is_empty());

    chain.person("fay", "2000000000006", 2);
    chain.person("gus", "2000000000007", 2);
    chain.form(&["fay", "gus", "eli"], &[2, 2, 0]).unwrap();
    assert_eq!(chain.account("eli").active_circles.len(), 1);
}

#[test]
fn fifteen_seats_in_four_overlapping_circles_settle_exactly() {
    let mut chain = Chain::new(Setup { cap: 1_000, min_kyc_level: 2 });
    let names: Vec<String> = (0..15).map(|i| format!("u{i:02}")).collect();
    let refs: Vec<&str> = names.iter().map(String::as_str).collect();
    for (i, n) in names.iter().enumerate() {
        chain.person(n, &format!("90000000000{:02}", i + 1), 2);
    }
    let limits = [2u128; 15];
    let circles: Vec<u64> = (0..4).map(|_| chain.form(&refs, &limits).unwrap()).collect();
    let fifth = chain.propose("u00", &refs, &limits).unwrap();
    chain.approve_all(fifth, &refs);
    assert!(matches!(
        chain.exec("u00", ExecuteMsg::Lock { proposal: fifth }, 0),
        Err(ContractError::TooManyCircles { .. })
    ));
    let mut clock = 0u64;
    for round in 0..15u32 {
        for &id in &circles {
            for name in &names[round as usize + 1..] {
                chain.deposit(name, id, round).unwrap();
            }
            for i in 0..round {
                chain.repay(&names[i as usize], id, round, i, 2).unwrap();
            }
        }
        clock += 11;
        chain.at(clock);
        for &id in &circles {
            chain.resolve(id, round).unwrap();
        }
    }
    for (i, n) in names.iter().enumerate() {
        let expected_per_circle = i as u128 * 10 + (14 - i) as u128 * 2;
        assert_eq!(chain.withdraw(n), 4 * expected_per_circle, "seat {i}");
        let account = chain.account(n);
        assert!(account.used.is_zero());
        assert!(account.active_circles.is_empty());
    }
    assert!(chain.custody_view().total.is_zero());
}
