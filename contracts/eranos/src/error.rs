use cosmwasm_std::{StdError, Uint128};
use thiserror::Error;

#[derive(Error, Debug, PartialEq)]
pub enum ContractError {
    #[error("{0}")]
    Std(#[from] StdError),

    #[error("invalid configuration: {0}")]
    InvalidConfig(String),

    #[error("invalid terms: {0}")]
    InvalidTerms(String),

    #[error("no usable ME ID for {address}: {reason}")]
    Identity { address: String, reason: String },

    #[error("ME ID {did} is not a member of this {scope}")]
    NotMember { did: String, scope: String },

    #[error("only a listed member can propose a circle; {address} is not listed")]
    ProposerNotMember { address: String },

    #[error("ME ID {did} appears more than once")]
    DuplicateMember { did: String },

    #[error("proposal {0} not found")]
    ProposalNotFound(u64),

    #[error("circle {0} not found")]
    CircleNotFound(u64),

    #[error("proposal {0} is no longer open")]
    ProposalClosed(u64),

    #[error("terms digest does not match proposal {0}")]
    DigestMismatch(u64),

    #[error("proposal {0} still needs approval from every member")]
    MissingApprovals(u64),

    #[error("borrowing capacity exceeded for ME ID {did}: in use {used}, requested {requested}, cap {cap}")]
    CapacityExceeded {
        did: String,
        used: Uint128,
        requested: Uint128,
        cap: Uint128,
    },

    #[error("ME ID {did} is blocked from new advances")]
    Blocked { did: String },

    #[error("ME ID {did} has an overdue repayment")]
    Delinquent { did: String },

    #[error("ME ID {did} already belongs to the maximum number of active circles")]
    TooManyCircles { did: String },

    #[error("wrong round: expected {expected}, got {got}")]
    WrongRound { expected: u32, got: u32 },

    #[error("round {round} intake closed at {cutoff}")]
    IntakeClosed { round: u32, cutoff: u64 },

    #[error("round {round} cannot resolve before its cutoff at {cutoff}")]
    TooEarly { round: u32, cutoff: u64 },

    #[error("circle {0} has finished")]
    Finished(u64),

    #[error("seat {seat} has nothing to pay in round {round}")]
    NothingDue { seat: u32, round: u32 },

    #[error("payment already received")]
    AlreadyPaid,

    #[error("expected exactly {expected} {denom}")]
    WrongFunds { expected: Uint128, denom: String },

    #[error("this action does not accept funds")]
    Nonpayable,

    #[error("exit is only available after a missed repayment")]
    ExitUnavailable,

    #[error("already exited")]
    AlreadyExited,

    #[error("outstanding balance changed: expected {expected}, actual {actual}")]
    StaleBalance { expected: Uint128, actual: Uint128 },

    #[error("payment exceeds the outstanding balance of {outstanding}")]
    Overpayment { outstanding: Uint128 },

    #[error("nothing to withdraw")]
    NothingToWithdraw,
}
