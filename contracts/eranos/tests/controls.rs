mod harness;
use cosmwasm_std::Uint128;
use eranos::msg::ExecuteMsg;
use eranos::ContractError;
use harness::{attr, Chain};
const N: [&str; 5] = ["ada", "ben", "chi", "dara", "eli"];
fn utc(min: u64, sec: u64) -> u64 {
    7 * 3600 + 60 * min + sec
}

#[test]
fn one_second_changes_two_circles() {
    for paid in [Some(27), Some(28), Some(29), None] {
        for third_first in [true, false] {
            let timely = matches!(paid, Some(27 | 28));
            let mut c = Chain::five();
            for (i, limits) in [[2u128, 2, 2, 2, 0], [2, 2, 2, 2, 0], [1, 1, 1, 1, 1]]
                .into_iter()
                .enumerate()
            {
                c.at(utc(32, 3) + i as u64 * 40);
                let msg = ExecuteMsg::Propose {
                    members: N.iter().map(|x| c.addr(x).to_string()).collect(),
                    limits: limits.into_iter().map(Uint128::new).collect(),
                    contribution: Uint128::new(10),
                    interval_secs: 150,
                };
                c.exec("ada", msg, 0).unwrap();
                c.approve_all(i as u64 + 1, &N);
            }
            c.at(utc(34, 16));
            c.exec("ada", ExecuteMsg::Lock { proposal: 1 }, 0).unwrap();
            c.at(utc(34, 31));
            for x in &N[1..] {
                c.deposit(x, 1, 0).unwrap();
            }
            c.at(utc(36, 58));
            c.resolve(1, 0).unwrap();
            c.at(utc(37, 3));
            assert_eq!(c.withdraw("ada"), 6);
            c.at(utc(37, 8));
            assert!(matches!(
                c.exec("ada", ExecuteMsg::Lock { proposal: 2 }, 0),
                Err(ContractError::CapacityExceeded { .. })
            ));
            c.at(utc(37, 13));
            c.exec("ada", ExecuteMsg::Lock { proposal: 3 }, 0).unwrap();
            assert_eq!(c.used("ada"), 10);
            c.at(utc(37, 18));
            for x in &N[2..] {
                c.deposit(x, 1, 1).unwrap();
            }
            c.at(utc(37, 37));
            for x in &N[1..] {
                c.deposit(x, 3, 0).unwrap();
            }
            assert_eq!(c.cutoff(1), utc(39, 28));
            assert_eq!(c.cutoff(3), utc(39, 43));
            if let Some(sec) = paid {
                c.at(utc(39, sec));
                let payment = c.repay("ada", 1, 1, 0, 2);
                if timely {
                    payment.unwrap();
                } else {
                    assert!(matches!(payment, Err(ContractError::IntakeClosed { .. })));
                }
            }
            c.at(utc(39, 55));
            if !third_first {
                c.resolve(1, 1).unwrap();
                c.at(utc(40, 5));
            }
            let preblocked = c.account("ada").blocked;
            let y = c.resolve(3, 0).unwrap();
            let draw = attr(&y, "drawn").unwrap().parse::<u128>().unwrap();
            assert_eq!(draw, if timely { 4 } else { 0 });
            assert_eq!(preblocked, !third_first && !timely);
            if third_first {
                c.at(utc(40, 5));
                c.resolve(1, 1).unwrap();
            }
            assert_eq!(c.circle(1).circle.savings_only, !timely);
            let ben = c.withdraw("ben");
            assert_eq!(ben, if timely { 14 } else { 8 });
            assert_eq!(c.owed(1, 0, 1), if timely { 0 } else { 2 });
            assert_eq!(c.used("ada"), if timely { 8 } else { 6 });
            println!("payment second {:?}, third first {}, already blocked {}, Circle 3 released {}, Ben gross {}, still owed {}",paid,third_first,preblocked,draw,ben,c.owed(1,0,1));
        }
    }
}
// Counterfactuals use one mock address in two separate worlds. The issuer assigns
// that address to either the returning ME ID or an unrelated verified member.
#[test]
fn the_wallet_alone_does_not_determine_the_result() {
    let mut outcomes = vec![];
    for same_id in [true, false] {
        for request in [6, 4] {
            for paid in [true, false] {
                let mut c = Chain::five();
                let first = c.form(&N, &[2, 2, 2, 2, 0]).unwrap();
                for x in &N[1..] {
                    c.deposit(x, first, 0).unwrap();
                }
                c.at(11);
                c.resolve(first, 0).unwrap();
                let old = c.addr("ada");
                assert_eq!(c.withdraw("ada"), 6);
                let entrant = if same_id {
                    c.rebind("ada", "new-controller");
                    "ada"
                } else {
                    c.person("new-controller", "2000000000055", 2);
                    "new-controller"
                };
                let new = c.addr(entrant);
                assert_ne!(old, new);
                assert_eq!(new, c.deps.api.addr_make("new-controller"));
                let used = c.used(entrant);
                assert_eq!(used, if same_id { 6 } else { 0 });
                let members = [entrant, "ben", "chi", "dara", "eli"];
                let limits = if request == 6 {
                    [2, 2, 2, 2, 0]
                } else {
                    [1, 1, 1, 1, 1]
                };
                let lock = c.form(&members, &limits);
                if same_id && request == 6 {
                    assert!(matches!(lock, Err(ContractError::CapacityExceeded { .. })));
                    println!("same ID={same_id}, used={used}, request={request}, capacity refused before repayment (branch paid={paid})");
                    outcomes.push(None);
                    continue;
                }
                let second = lock.unwrap();
                for x in &N[1..] {
                    c.deposit(x, second, 0).unwrap();
                }
                for x in &N[2..] {
                    c.deposit(x, first, 1).unwrap();
                }
                c.at(c.cutoff(first));
                if paid {
                    c.repay("ada", first, 1, 0, 2).unwrap();
                }
                c.at(c.cutoff(second) + 1);
                assert!(!c.account("ada").blocked);
                let settled = c.resolve(second, 0).unwrap();
                let actual = attr(&settled, "drawn").unwrap().parse::<u128>().unwrap();
                let want = if same_id && !paid { 0 } else { request };
                assert_eq!(actual, want);
                if want == 0 {
                    assert!(attr(&settled, "draw_refused")
                        .unwrap()
                        .contains("overdue repayment"));
                }
                assert_eq!(c.withdraw(entrant), want);
                println!("same ID={same_id}, used={used}, request={request}, Ada on time={paid}, released and withdrawn={actual}");
                outcomes.push(Some(actual));
            }
        }
    }
    assert_eq!(
        outcomes,
        vec![
            None,
            None,
            Some(4),
            Some(0),
            Some(6),
            Some(6),
            Some(4),
            Some(4)
        ]
    );
}

// The order changes only in unsigned examples or fresh, unanimously approved circles.
#[test]
fn a_middle_seat_makes_a_real_choice() {
    for second in [false, true] {
        for q in 0..=2u128 {
            for miss in [false, true] {
                let mut c = Chain::five();
                let mut order = N;
                let mut limits = [2, 2, 2, q, 0];
                if second {
                    order.swap(1, 3);
                    limits.swap(1, 3);
                }
                let pos = if second { 1usize } else { 3 };
                let id = c.form(&order, &limits).unwrap();
                let agreed = c.circle(id).circle.seats[pos].advance.u128();
                let mut first = 0;
                let mut received = 0;
                let mut drawn = 0;
                for t in 0..5 {
                    let r = t as u32;
                    for x in &order[t + 1..] {
                        c.deposit(x, id, r).unwrap();
                    }
                    for i in 0..t {
                        let due = c.due(id, i as u32, r);
                        if due > 0 && !(i == 0 && miss) {
                            c.repay(order[i], id, r, i as u32, due).unwrap();
                        }
                    }
                    c.at(c.cutoff(id) + 1);
                    let resp = c.resolve(id, r).unwrap();
                    let out = c.withdraw(order[t]);
                    if t == 0 {
                        first = out;
                    }
                    if t == pos {
                        received = out;
                        drawn = attr(&resp, "drawn").unwrap().parse::<u128>().unwrap();
                    }
                }
                assert_eq!(first, 4 + q);
                assert_eq!(agreed, if second { 2 * q } else { 0 });
                assert_eq!(drawn, if miss { 0 } else { agreed });
                assert_eq!(
                    received,
                    10 * pos as u128 + drawn - if miss { q } else { 0 }
                );
                assert_eq!(c.owed(id, 0, pos as u32), if miss { q } else { 0 });
                assert_eq!(c.custody, 0);
                println!("Dara seat={} limit={q} Ada defaults={miss} Ada early={first} Dara early={drawn} Dara gross={received} Dara advanced to Ada and unpaid={}",pos+1,c.owed(id,0,pos as u32));
            }
        }
    }
}

#[test]
fn four_separate_healthy_circles_can_share_early_turns() {
    let mut c = Chain::five();
    let mut order = N;
    let mut total_borrowed = [0u128; 5];
    let mut total_lent = [0u128; 5];
    for _ in 0..4 {
        let id = c.form(&order, &[2, 2, 2, 2, 0]).unwrap();
        let mut borrowed = [0u128; 5];
        for t in 0..5 {
            let r = t as u32;
            for x in &order[t + 1..] {
                c.deposit(x, id, r).unwrap();
            }
            for i in 0..t {
                let due = c.due(id, i as u32, r);
                if due > 0 {
                    total_lent[N.iter().position(|&p| p == order[t]).unwrap()] += due;
                    c.repay(order[i], id, r, i as u32, due).unwrap();
                }
            }
            c.at(c.cutoff(id) + 1);
            let resp = c.resolve(id, r).unwrap();
            let x = N.iter().position(|&p| p == order[t]).unwrap();
            borrowed[x] = attr(&resp, "drawn").unwrap().parse::<u128>().unwrap();
            total_borrowed[x] += borrowed[x];
            assert_eq!(c.withdraw(order[t]), [6, 14, 22, 30, 40][t]);
        }
        assert_eq!(c.custody, 0);
        assert!(N.iter().all(|p| c.used(p) == 0 && !c.account(p).blocked));
        println!("circle={id} in Ada/Ben/Chi/Dara/Eli order, borrowed={borrowed:?}");
        order[..4].rotate_right(1);
    }
    assert_eq!(total_borrowed, [12, 12, 12, 12, 0]);
    assert_eq!(total_lent, total_borrowed);
    println!("four voluntary healthy circles, borrowed={total_borrowed:?}, lent and recovered={total_lent:?}");
}

#[test]
fn same_lock_request_has_three_distinct_reasons_to_fail() {
    let mut c = Chain::five();
    let limits = [2, 2, 2, 2, 0];
    let first = c.form(&N, &limits).unwrap();
    for name in &N[1..] {
        c.deposit(name, first, 0).unwrap();
    }
    c.at(11);
    c.resolve(first, 0).unwrap();
    let old = c.addr("ada");
    c.rebind("ada", "ada-2");
    let p = c.propose("ada", &N, &limits).unwrap();
    c.approve_all(p, &N);
    let lock = || ExecuteMsg::Lock { proposal: p };
    assert_eq!(c.used("ada"), 6);
    assert!(matches!(
        c.exec("ada", lock(), 0),
        Err(ContractError::CapacityExceeded { .. })
    ));
    c.at(c.cutoff(first) + 1);
    assert!(!c.account("ada").blocked);
    assert!(matches!(
        c.exec("ada", lock(), 0),
        Err(ContractError::Delinquent { .. })
    ));
    c.resolve(first, 1).unwrap();
    assert!(c.account("ada").blocked);
    assert_eq!(c.used("ada"), 6);
    assert!(matches!(
        c.exec("ada", lock(), 0),
        Err(ContractError::Blocked { .. })
    ));
    assert!(matches!(
        c.exec_as(&old, ExecuteMsg::Withdraw {}, &[]),
        Err(ContractError::Identity { .. })
    ));
    assert_eq!(c.withdraw("ada"), 6);
    assert_eq!(c.withdraw("ada"), 0);
    for t in 2..5 {
        c.at(c.cutoff(first) + 1);
        c.resolve(first, t).unwrap();
    }
    assert_eq!(c.arrears(first), 6);
    for creditor in 1..=3 {
        c.exec(
            "ada",
            ExecuteMsg::Cure {
                circle: first,
                debtor: 0,
                creditor,
                expected_outstanding: Uint128::new(2),
            },
            2,
        )
        .unwrap();
    }
    assert_eq!(c.arrears(first), 0);
    assert_eq!(c.used("ada"), 0);
    assert!(c.account("ada").blocked);
    assert!(matches!(
        c.exec("ada", lock(), 0),
        Err(ContractError::Blocked { .. })
    ));
    let again = c.form(&N, &[0, 2, 2, 2, 0]).unwrap();
    assert_eq!(c.circle(again).circle.seats[0].advance.u128(), 0);
    println!("Same six-unit request after a move: CapacityExceeded before cutoff, Delinquent after cutoff, Blocked after recorded miss, Blocked after full cure at used=0. Zero-limit admission still succeeds.");
}
