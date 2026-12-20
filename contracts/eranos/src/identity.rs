//! Reads ME ID records from ME Hub's `x/did` module through the CosmWasm Stargate allow-list.
use cosmwasm_std::{Addr, Binary, Deps, QueryRequest, StdError, StdResult};
use serde::Deserialize;

use crate::error::ContractError;

pub const DID_QUERY_PATH: &str = "/metaearth.did.Query/Did";

#[derive(Clone, Debug, PartialEq)]
pub struct Identity {
    pub did: String,
    pub address: String,
    pub active: bool,
    pub kyc_level: u8,
}

// wasmd sends the request as protobuf and returns the response as proto-JSON.
// Unknown fields are ignored on purpose: the chain may add fields.
#[derive(Deserialize)]
struct DidResponse {
    info: DidInfo,
}

#[derive(Deserialize)]
struct DidInfo {
    #[serde(default)]
    did: String,
    #[serde(default)]
    address: String,
    #[serde(default)]
    status: String,
    #[serde(default, rename = "kycLevel")]
    kyc_level: String,
}

pub fn lookup(deps: Deps, address: &str) -> StdResult<Identity> {
    let request = QueryRequest::Stargate {
        path: DID_QUERY_PATH.to_string(),
        data: Binary(encode_query_did(address)),
    };
    let response: DidResponse = deps.querier.query(&request)?;
    let info = response.info;
    Ok(Identity {
        active: parse_status(&info.status)?,
        kyc_level: parse_kyc_level(&info.kyc_level)?,
        did: info.did,
        address: info.address,
    })
}

/// Resolves `address` to an ME ID it currently controls. A stale record left behind after the
/// issuer re-binds the ME ID to a new wallet still answers for the old address, so the returned
/// controller must equal the address being checked.
pub fn verify(deps: Deps, address: &Addr, min_kyc_level: Option<u8>) -> Result<Identity, ContractError> {
    let refuse = |reason: String| ContractError::Identity {
        address: address.to_string(),
        reason,
    };
    let id = lookup(deps, address.as_str()).map_err(|e| refuse(e.to_string()))?;
    if id.did.is_empty() {
        return Err(refuse("empty ME ID".into()));
    }
    let controller = deps
        .api
        .addr_canonicalize(&id.address)
        .map_err(|_| refuse(format!("malformed controller {}", id.address)))?;
    if controller != deps.api.addr_canonicalize(address.as_str())? {
        return Err(refuse(format!("ME ID {} is now controlled by another wallet", id.did)));
    }
    if !id.active {
        return Err(refuse(format!("ME ID {} is inactive", id.did)));
    }
    if let Some(min) = min_kyc_level {
        if id.kyc_level < min {
            return Err(refuse(format!(
                "ME ID {} has KYC level {}, needs {}",
                id.did, id.kyc_level, min
            )));
        }
    }
    Ok(id)
}

fn parse_status(raw: &str) -> StdResult<bool> {
    match raw.trim() {
        "DID_STATUS_ACTIVE" | "1" => Ok(true),
        "DID_STATUS_INACTIVE" | "0" | "" => Ok(false),
        other => Err(StdError::generic_err(format!("unknown ME ID status {other}"))),
    }
}

/// Highest level in ME Hub's `KycLevel` enum (`x/did/types/did.pb.go`).
pub const MAX_KYC_LEVEL: u8 = 5;

fn parse_kyc_level(raw: &str) -> StdResult<u8> {
    const NAMES: [&str; 6] = ["NONE", "ONE", "TWO", "THREE", "FOUR", "FIVE"];
    let raw = raw.trim();
    if raw.is_empty() {
        return Ok(0);
    }
    if let Some(i) = raw
        .strip_prefix("KYC_LEVEL_")
        .and_then(|name| NAMES.iter().position(|n| *n == name))
    {
        return Ok(i as u8);
    }
    match raw {
        "0" | "1" | "2" | "3" | "4" | "5" => Ok(raw.as_bytes()[0] - b'0'),
        other => Err(StdError::generic_err(format!("unknown KYC level {other}"))),
    }
}

/// `QueryDidRequest { address = 1 }` encoded as protobuf.
pub fn encode_query_did(address: &str) -> Vec<u8> {
    let mut out = vec![0x0a];
    let mut len = address.len();
    while len >= 0x80 {
        out.push((len as u8) | 0x80);
        len >>= 7;
    }
    out.push(len as u8);
    out.extend_from_slice(address.as_bytes());
    out
}

pub fn decode_query_did(data: &[u8]) -> Option<String> {
    let (&tag, rest) = data.split_first()?;
    if tag != 0x0a {
        return None;
    }
    let (mut len, mut shift, mut used) = (0usize, 0, 0);
    for &b in rest {
        used += 1;
        len |= ((b & 0x7f) as usize) << shift;
        if b & 0x80 == 0 {
            break;
        }
        shift += 7;
    }
    String::from_utf8(rest.get(used..used + len)?.to_vec()).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enum_forms() {
        assert_eq!(parse_kyc_level("KYC_LEVEL_TWO").unwrap(), 2);
        assert_eq!(parse_kyc_level("KYC_LEVEL_ONE ").unwrap(), 1);
        assert_eq!(parse_kyc_level("3").unwrap(), 3);
        assert!(parse_kyc_level("KYC_LEVEL_NINE").is_err());
        assert!(parse_kyc_level("22").is_err());
        assert!(parse_status("DID_STATUS_ACTIVE").unwrap());
        assert!(!parse_status("DID_STATUS_INACTIVE ").unwrap());
        assert!(parse_status("PENDING").is_err());
    }

    #[test]
    fn query_roundtrip() {
        let long = "me1".to_string() + &"x".repeat(200);
        for a in ["me1abc", long.as_str()] {
            assert_eq!(decode_query_did(&encode_query_did(a)).as_deref(), Some(a));
        }
    }
}
