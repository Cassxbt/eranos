//! Ben in the second seat, in the recorded order: every limit and every repayment pattern.
mod harness;
use harness::{attr, Chain};
const PEOPLE: [&str; 5] = ["ada", "ben", "chi", "dara", "eli"];

#[test]
fn ben_second_seat_profiles() {
    let mut data = String::from("limit,mask,ada_gross,ben_gross,chi_gross,dara_gross,eli_gross,ben_drawn,ben_owes_chi_at_turn,ben_owes_dara_at_turn,ada_owes_ben_after_turn\n");
    for q in 0..=2u128 {
        for mask in 0..64u32 {
            let mut c = Chain::five();
            let id = c.form(&PEOPLE, &[2, q, 2, 2, 0]).unwrap();
            let mut gross = [0; 5];
            let mut outcome = [0; 4];
            for t in 0..5u32 {
                for who in PEOPLE.iter().skip(t as usize + 1) {
                    c.deposit(who, id, t).unwrap();
                }
                for d in 0..t {
                    let due = c.due(id, d, t);
                    let miss = mask & (1 << (t * (t - 1) / 2 + d)) != 0;
                    if due > 0 && !miss {
                        c.repay(PEOPLE[d as usize], id, t, d, due).unwrap();
                    }
                }
                c.at(c.cutoff(id) + 1);
                let response = c.resolve(id, t).unwrap();
                if t == 1 {
                    outcome = [
                        attr(&response, "drawn").unwrap().parse::<u128>().unwrap(),
                        c.due(id, 1, 2),
                        c.due(id, 1, 3),
                        c.owed(id, 0, 1),
                    ];
                }
                gross[t as usize] = c.withdraw(PEOPLE[t as usize]);
            }
            let missed = mask & 1 != 0 && q > 0;
            let future = if missed { 0 } else { q };
            let unpaid = if missed { q } else { 0 };
            assert_eq!(gross[0], 4 + q);
            assert_eq!(outcome, [2 * future, future, future, unpaid]);
            assert_eq!(gross[1], 10 - unpaid + 2 * future);
            assert_eq!(gross[4], 40);
            assert_eq!(c.custody, 0);
            let mut row = vec![q, mask as u128];
            row.extend(gross);
            row.extend(outcome);
            data.push_str(
                &row.iter()
                    .map(ToString::to_string)
                    .collect::<Vec<_>>()
                    .join(","),
            );
            data.push('\n');
        }
    }
    if let Ok(path) = std::env::var("ERANOS_BEN_CSV") {
        std::fs::write(path, data).unwrap();
    }
}
