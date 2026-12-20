use cosmwasm_schema::{cw_serde, QueryResponses};
use cosmwasm_std::Uint128;

use crate::state::{Circle, Config, Proposal};

#[cw_serde]
pub struct InstantiateMsg {
    pub denom: String,
    pub min_kyc_level: u8,
    /// Unsecured advances one ME ID may hold across all circles of this deployment.
    pub borrow_cap: Uint128,
    pub max_active_circles: u8,
    pub max_seats: u8,
    pub min_interval_secs: u64,
    pub formation_secs: u64,
}

#[cw_serde]
pub enum ExecuteMsg {
    /// Members are wallet addresses; each resolves to an ME ID at proposal time.
    Propose {
        members: Vec<String>,
        limits: Vec<Uint128>,
        contribution: Uint128,
        interval_secs: u64,
    },
    Approve { proposal: u64, digest: String },
    Revoke { proposal: u64 },
    Lock { proposal: u64 },
    Deposit { circle: u64, round: u32 },
    /// Scheduled repayment of `debtor`'s advance to this round's recipient. Anyone may pay it.
    Repay { circle: u64, round: u32, debtor: u32 },
    Resolve { circle: u64, round: u32 },
    Exit { circle: u64 },
    /// Pays down an overdue debt. Anyone may pay; the original creditor is credited.
    Cure {
        circle: u64,
        debtor: u32,
        creditor: u32,
        expected_outstanding: Uint128,
    },
    Withdraw {},
}

#[cw_serde]
#[derive(QueryResponses)]
pub enum QueryMsg {
    #[returns(Config)]
    Config {},
    #[returns(ProposalView)]
    Proposal { id: u64 },
    #[returns(CircleView)]
    Circle { id: u64 },
    #[returns(AccountView)]
    Account { did: String },
    #[returns(IdentityView)]
    Identity { address: String },
    #[returns(CustodyView)]
    Custody {},
}

#[cw_serde]
pub struct SeatQuote {
    pub did: String,
    pub address: String,
    pub limit: Uint128,
    /// Exact amount this seat receives early on its own turn.
    pub advance: Uint128,
    /// Most this seat can have advanced to earlier members.
    pub max_funding_risk: Uint128,
    pub approved: bool,
}

#[cw_serde]
pub struct ProposalView {
    pub proposal: Proposal,
    pub seats: Vec<SeatQuote>,
}

#[cw_serde]
pub struct DebtView {
    pub debtor: u32,
    pub creditor: u32,
    pub amount: Uint128,
    pub overdue: bool,
}

#[cw_serde]
pub struct CircleView {
    pub circle: Circle,
    pub debts: Vec<DebtView>,
    pub finished: bool,
}

#[cw_serde]
pub struct AccountView {
    pub did: String,
    pub used: Uint128,
    pub cap: Uint128,
    pub available: Uint128,
    pub blocked: bool,
    pub claimable: Uint128,
    pub active_circles: Vec<u64>,
}

#[cw_serde]
pub struct IdentityView {
    pub did: String,
    pub address: String,
    pub active: bool,
    pub kyc_level: u8,
}

#[cw_serde]
pub struct CustodyView {
    pub saved: Uint128,
    pub pending: Uint128,
    pub claimable: Uint128,
    /// What the contract owes members: saved + pending + claimable.
    pub total: Uint128,
    /// Native balance the bank module reports for the contract.
    pub bank: Uint128,
    /// Bank balance above `total`, from coins sent outside any Eranos action.
    pub surplus: Uint128,
}
