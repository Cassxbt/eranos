mod harness;
use cosmwasm_std::Uint128;
use eranos::msg::ExecuteMsg;
use harness::{attr, Chain};
const N: [&str; 5] = ["ada", "ben", "chi", "dara", "eli"];
const L: [u128; 5] = [2, 2, 2, 2, 0];

fn locked() -> (Chain, u64) {
    let mut c = Chain::five();
    let id = c.form(&N, &L).unwrap();
    (c, id)
}
fn first(c: &mut Chain, id: u64) {
    for name in &N[1..4] {
        c.deposit(name, id, 0).unwrap();
    }
    c.at(c.cutoff(id) + 1);
    c.resolve(id, 0).unwrap();
}
#[test]
fn zero_lender_missing_does_not_cancel_draw() {
    let (mut c, id) = locked();
    first(&mut c, id);
    assert_eq!(c.withdraw("ada"), 6);
}
#[test]
fn kyc_at_join_only_active_downgraded_recipient_gets_six() {
    let (mut c, id) = locked();
    let a = c.addr("ada");
    c.set_record(&a, &c.did("ada"), &a, true, 1);
    first(&mut c, id);
    assert_eq!(c.withdraw("ada"), 6);
}
#[test]
fn finished_circle_can_be_cured_block_persists_even_at_zero() {
    let (mut c, id) = locked();
    first(&mut c, id);
    assert_eq!(c.withdraw("ada"), 6);
    for t in 1..5 {
        c.at(c.cutoff(id) + 1);
        c.resolve(id, t).unwrap();
    }
    assert!(c.circle(id).finished);
    assert_eq!(c.arrears(id), 6);
    for creditor in 1..=3 {
        c.exec(
            "eli",
            ExecuteMsg::Cure {
                circle: id,
                debtor: 0,
                creditor,
                expected_outstanding: Uint128::new(2),
            },
            2,
        )
        .unwrap();
        assert_eq!(c.withdraw(N[creditor as usize]), 10);
    }
    assert_eq!(c.owed(id, 0, 1), 0);
    assert_eq!(c.custody, 0);
    assert_eq!(c.used("ada"), 0);
    assert!(c.account("ada").blocked);
}
#[test]
fn late_resolution_extends_calendar_and_does_not_open_exit() {
    let (mut c, id) = locked();
    c.deposit("dara", id, 0).unwrap();
    let previous = c.cutoff(id);
    c.at(previous + 86400);
    let res = c.resolve(id, 0).unwrap();
    assert_eq!(attr(&res, "drawn").unwrap(), "0");
    assert!(c.cutoff(id) > previous + 86400);
    assert!(c.exec("dara", ExecuteMsg::Exit { circle: id }, 0).is_err());
    assert_eq!(c.custody, 10);
}
#[test]
fn unexpected_bank_coins_survive_full_cycle() {
    let (mut c, id) = locked();
    c.send_to_contract(37);
    first(&mut c, id);
    assert_eq!(c.withdraw("ada"), 6);
    for t in 1..5 {
        c.at(c.cutoff(id) + 1);
        c.resolve(id, t).unwrap();
        c.withdraw(N[t as usize]);
    }
    let view = c.custody_view();
    assert_eq!(view.surplus.u128(), 37);
    assert_eq!(view.total.u128(), 0);
}
