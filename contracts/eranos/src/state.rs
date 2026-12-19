use cosmwasm_schema::cw_serde;
use cosmwasm_std::{Addr, Uint128};
use cw_storage_plus::{Item, Map};

#[cw_serde]
pub struct Config {
    pub denom: String,
    pub min_kyc_level: u8,
    pub borrow_cap: Uint128,
    pub max_active_circles: u8,
    pub max_seats: u8,
    pub min_interval_secs: u64,
    pub formation_secs: u64,
}

#[cw_serde]
pub struct Member {
    pub did: String,
    pub address: Addr,
}

#[cw_serde]
pub struct Proposal {
    pub id: u64,
    pub proposer: Addr,
    pub members: Vec<Member>,
    pub limits: Vec<Uint128>,
    pub contribution: Uint128,
    pub interval_secs: u64,
    pub expires: u64,
    pub digest: String,
    pub approvals: Vec<bool>,
    pub locked: bool,
}

#[cw_serde]
pub struct Seat {
    pub did: String,
    /// Last address that authenticated for this ME ID; used to re-check identity at draw time.
    pub controller: Addr,
    pub limit: Uint128,
    /// Exact amount this seat receives early on its turn, if every funder deposits.
    pub advance: Uint128,
    /// Portion of `advance` still reserved against the borrow cap.
    pub reserved: Uint128,
    /// Actual early amount received.
    pub drawn: Uint128,
    /// Own savings held by the contract and not advanced to anyone.
    pub saved: Uint128,
    pub deposits: u32,
    pub deposited: bool,
    pub repaid: bool,
    pub skipped: bool,
    pub exited: bool,
}

#[cw_serde]
pub struct Circle {
    pub id: u64,
    pub contribution: Uint128,
    pub interval_secs: u64,
    pub seats: Vec<Seat>,
    /// Zero-based; equals `seats.len()` once every turn has resolved.
    pub round: u32,
    /// Last second (inclusive) at which this round accepts payments.
    pub cutoff: u64,
    /// Latched on the first missed repayment: no new advances, waiting savers may exit.
    pub savings_only: bool,
    /// Scheduled repayments received this round, credited at resolution.
    pub pending: Uint128,
}

impl Circle {
    pub fn finished(&self) -> bool {
        self.round as usize >= self.seats.len()
    }

    pub fn seat_of(&self, did: &str) -> Option<usize> {
        self.seats.iter().position(|s| s.did == did)
    }

    /// x(i, j) = min(q_i, q_j): what seat j advances to earlier seat i.
    pub fn pair(&self, i: usize, j: usize) -> Uint128 {
        self.seats[i].limit.min(self.seats[j].limit)
    }
}

pub const CONFIG: Item<Config> = Item::new("config");
pub const NEXT_ID: Item<u64> = Item::new("next_id");
pub const PROPOSALS: Map<u64, Proposal> = Map::new("proposals");
pub const CIRCLES: Map<u64, Circle> = Map::new("circles");

/// (circle, debtor seat, creditor seat) -> principal not yet due.
pub const DEBTS: Map<(u64, u32, u32), Uint128> = Map::new("debts");
/// (circle, debtor seat, creditor seat) -> principal past due.
pub const ARREARS: Map<(u64, u32, u32), Uint128> = Map::new("arrears");

/// ME ID -> undrawn reservations plus unpaid drawn principal.
pub const USED: Map<&str, Uint128> = Map::new("used");
/// ME ID -> (circle, round) of the first missed repayment. Permanent in this pilot.
pub const BLOCKED: Map<&str, (u64, u32)> = Map::new("blocked");
/// ME ID -> funds owed to it and ready to withdraw.
pub const CLAIMABLE: Map<&str, Uint128> = Map::new("claimable");
/// (ME ID, circle) for every circle the ME ID sits in that has not finished.
pub const ACTIVE: Map<(&str, u64), ()> = Map::new("active");
