//! Eranos: savings circles where each member chooses how much of their savings others may
//! receive early, and one ME ID ledger caps unsecured advances across every circle.
pub mod contract;
pub mod error;
pub mod identity;
pub mod msg;
pub mod state;

pub use crate::error::ContractError;
