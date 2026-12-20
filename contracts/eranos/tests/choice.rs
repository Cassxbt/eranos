mod harness;
use harness::Chain;
const N: [&str; 5] = ["ada", "ben", "chi", "dara", "eli"];
#[test]
fn the_decision_dara_is_being_asked_to_approve() {
    // Every (limit, miss pattern, payouts) run, so the app's simulator can be checked against the contract.
    let mut vectors = Vec::new();
    for q in 0..=2 {
        let mut worst = 0;
        for mask in 0..64 {
            let mut c = Chain::five();
            let limits = [2, 2, 2, q, 0];
            let id = c.form(&N, &limits).unwrap();
            let mut payouts = Vec::new();
            for t in 0..5u32 {
                for name in &N[t as usize + 1..] {
                    c.deposit(name, id, t).unwrap();
                }
                for debtor in 0..t {
                    let due = c.due(id, debtor, t);
                    if due > 0 && (mask & (1 << (t * (t - 1) / 2 + debtor))) == 0 {
                        c.repay(N[debtor as usize], id, t, debtor, due).unwrap();
                    }
                }
                c.at(c.cutoff(id) + 1);
                c.resolve(id, t).unwrap();
                payouts.push(c.withdraw(N[t as usize]));
            }
            vectors.push(format!("[{q},{mask},{payouts:?}]"));
            if mask == 0 {
                assert_eq!(payouts, [4 + q, 12 + q, 20 + q, 30, 40]);
                println!("q={q} healthy {payouts:?}");
            }
            if mask == 0b001011 {
                assert_eq!(payouts, [4 + q, 8, 18, 30 - q, 40]);
                println!("q={q} Ada misses all {payouts:?}");
            }
            assert_eq!(payouts[4], 40);
            worst = worst.max(30 - payouts[3]);
            assert!(30 - payouts[3] <= q * 3);
        }
        assert_eq!(worst, q * 3);
        println!("q={q} maximum unpaid principal for Dara {worst} across 64 patterns");
    }
    if let Ok(path) = std::env::var("ERANOS_CHOICE_VECTORS") {
        std::fs::write(path, format!("[{}]\n", vectors.join(",\n"))).unwrap();
    }
}
