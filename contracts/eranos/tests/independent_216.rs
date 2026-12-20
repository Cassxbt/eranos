mod harness;
use cosmwasm_std::Uint128;
use eranos::msg::ExecuteMsg as Msg;
use harness::{attr, Chain};
const N: [&str; 5] = ["ada", "ben", "chi", "dara", "eli"];
const Q: [u128; 5] = [2, 2, 2, 2, 0];

#[test]
fn caller_without_a_did_can_relay_but_never_replace_consent() {
    let mut c = Chain::five();
    c.wallet("relay");
    let i = c.propose("ada", &N, &Q).unwrap();
    c.approve_all(i, &N);
    c.exec("dara", Msg::Revoke { proposal: i }, 0).unwrap();
    assert!(c.exec("relay", Msg::Lock { proposal: i }, 0).is_err());
    let digest = c.digest(i);
    c.exec(
        "dara",
        Msg::Approve {
            proposal: i,
            digest,
        },
        0,
    )
    .unwrap();
    c.exec("relay", Msg::Lock { proposal: i }, 0).unwrap();
    assert_eq!(c.used("ada"), 6);
}
#[test]
fn slot_released_without_losing_an_exited_creditors_future_payment() {
    let mut c = Chain::five();
    let i = c.form(&N, &Q).unwrap();
    for who in &N[1..] {
        c.deposit(who, i, 0).unwrap();
    }
    c.at(c.cutoff(i) + 1);
    c.resolve(i, 0).unwrap();
    assert_eq!(c.withdraw("ada"), 6);
    for who in &N[2..] {
        c.deposit(who, i, 1).unwrap();
    }
    c.at(c.cutoff(i) + 1);
    c.resolve(i, 1).unwrap();
    c.exec("chi", Msg::Exit { circle: i }, 0).unwrap();
    assert_eq!(c.withdraw("chi"), 18);
    assert!(c.account("chi").active_circles.is_empty());
    assert_eq!(c.due(i, 0, 2), 2);
    c.repay("eli", i, 2, 0, 2).unwrap();
    c.at(c.cutoff(i) + 1);
    c.resolve(i, 2).unwrap();
    assert_eq!(c.withdraw("chi"), 2);
    assert_eq!(c.withdraw("chi"), 0);
    assert_eq!(c.used("ada"), 4);
}
#[test]
fn same_five_verified_members_can_create_more_than_fifty_proposals() {
    let mut c = Chain::five();
    for n in 1..=55 {
        assert_eq!(c.propose("ada", &N, &Q).unwrap(), n);
    }
    assert!(c.account("ada").active_circles.is_empty());
    assert_eq!(c.used("ada"), 0);
}
#[test]
fn same_five_members_can_finish_more_circles_than_the_active_limit() {
    let mut c = Chain::five();
    for _ in 0..6 {
        let i = c.form(&N, &Q).unwrap();
        for round in 0..5 {
            c.at(c.cutoff(i) + 1);
            c.resolve(i, round).unwrap();
        }
        assert!(c.account("ada").active_circles.is_empty());
    }
    assert_eq!(c.circles.len(), 6);
    assert_eq!(c.custody_view().total.u128(), 0);
}
#[test]
fn half_a_demo_unit_can_be_owed_and_cured_exactly() {
    let mut c = Chain::new(harness::Setup {
        cap: 1_000_000,
        min_kyc_level: 2,
    });
    for (i, n) in N.iter().enumerate() {
        c.person(n, &format!("20000000000{i:02}"), 2);
    }
    let propose = Msg::Propose {
        members: N.iter().map(|n| c.addr(n).to_string()).collect(),
        limits: vec![Uint128::new(200000); 5],
        contribution: Uint128::new(1000000),
        interval_secs: 150,
    };
    let resp = c.exec("ada", propose, 0).unwrap();
    let i: u64 = attr(&resp, "proposal").unwrap().parse().unwrap();
    c.approve_all(i, &N);
    c.exec("ada", Msg::Lock { proposal: i }, 0).unwrap();
    for who in &N[1..] {
        c.exec(
            who,
            Msg::Deposit {
                circle: i,
                round: 0,
            },
            1000000,
        )
        .unwrap();
    }
    c.at(c.cutoff(i) + 1);
    c.resolve(i, 0).unwrap();
    c.at(c.cutoff(i) + 1);
    c.resolve(i, 1).unwrap();
    let cure = |expected| Msg::Cure {
        circle: i,
        debtor: 0,
        creditor: 1,
        expected_outstanding: Uint128::new(expected),
    };
    c.exec("ada", cure(200000), 150000).unwrap();
    assert_eq!(c.owed(i, 0, 1), 50000);
    assert!(c.exec("ada", cure(50000), 0).is_err());
    assert!(c.exec("ada", cure(50000), 100000).is_err());
    c.exec("ada", cure(50000), 50000).unwrap();
    assert_eq!(c.owed(i, 0, 1), 0);
    assert_eq!(c.withdraw("ben"), 1000000);
}
#[test]
fn borrower_already_late_before_persistent_block_flag_exists() {
    let mut c = Chain::five();
    let x = c.form(&N, &Q).unwrap();
    for who in &N[1..] {
        c.deposit(who, x, 0).unwrap();
    }
    c.at(11);
    c.resolve(x, 0).unwrap();
    c.at(15);
    let y = c.form(&N, &[1, 1, 1, 1, 1]).unwrap();
    for who in &N[1..] {
        c.deposit(who, y, 0).unwrap();
    }
    for who in &N[2..] {
        c.deposit(who, x, 1).unwrap();
    }
    c.at(26);
    let out = c.resolve(y, 0).unwrap();
    assert!(attr(&out, "draw_refused").unwrap().contains("overdue"));
    assert!(!c.account("ada").blocked);
    assert_eq!(c.used("ada"), 6);
    assert!(!c.circle(y).circle.savings_only);
    c.resolve(x, 1).unwrap();
    assert!(c.account("ada").blocked);
}
#[test]
fn one_deployment_cannot_see_another_instances_ledger() {
    let mut x = Chain::five();
    let mut y = Chain::five();
    let i = x.form(&N, &Q).unwrap();
    for who in &N[1..] {
        x.deposit(who, i, 0).unwrap();
    }
    x.at(11);
    x.resolve(i, 0).unwrap();
    x.at(22);
    x.resolve(i, 1).unwrap();
    assert!(x.account("ada").blocked);
    assert_eq!(x.did("ada"), y.did("ada"));
    y.form(&N, &Q).unwrap();
    assert_eq!(y.used("ada"), 6);
}
