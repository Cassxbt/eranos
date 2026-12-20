//! Test chain: mock ME Hub DID module, bank custody tracking, consensus time and rollback on error.
#![allow(dead_code)]
use std::collections::{BTreeMap, HashMap};

use cosmwasm_std::testing::{mock_env, mock_info, MockApi, MockQuerier, MockStorage};
use cosmwasm_std::{
    coins, from_json, to_json_binary, Addr, BankMsg, ContractResult, CosmosMsg, Empty, Env,
    OwnedDeps, Querier, QuerierResult, QueryRequest, Response, Storage, SystemResult, Uint128,
};
use eranos::contract::{execute, instantiate, query};
use eranos::identity::{decode_query_did, DID_QUERY_PATH};
use eranos::msg::{
    AccountView, CircleView, CustodyView, ExecuteMsg, InstantiateMsg, ProposalView, QueryMsg,
};
use eranos::ContractError;
use serde::Serialize;

pub const DENOM: &str = "umec";
pub const C: u128 = 10;

#[derive(Clone, Serialize)]
pub struct DidInfo {
    pub did: String,
    pub address: String,
    pub pubkey: String,
    pub status: String,
    #[serde(rename = "regionId")]
    pub region_id: String,
    #[serde(rename = "kycLevel")]
    pub kyc_level: String,
    pub sub_account: String,
}

#[derive(Serialize)]
struct DidResponse<'a> {
    info: &'a DidInfo,
}

#[derive(Default)]
pub struct DidQuerier {
    pub base: MockQuerier,
    /// address -> record the chain returns for a Did query from that address.
    pub records: HashMap<String, DidInfo>,
}

impl Querier for DidQuerier {
    fn raw_query(&self, bin_request: &[u8]) -> QuerierResult {
        let request: QueryRequest<Empty> = from_json(bin_request).expect("query request");
        match request {
            QueryRequest::Stargate { path, data } if path == DID_QUERY_PATH => {
                let address = decode_query_did(&data).expect("QueryDidRequest");
                match self.records.get(&address) {
                    Some(info) => SystemResult::Ok(ContractResult::Ok(
                        to_json_binary(&DidResponse { info }).unwrap(),
                    )),
                    None => SystemResult::Ok(ContractResult::Err(
                        "codespace: did, code: 111: not found".into(),
                    )),
                }
            }
            _ => self.base.raw_query(bin_request),
        }
    }
}

pub struct Chain {
    pub deps: OwnedDeps<MockStorage, MockApi, DidQuerier>,
    pub env: Env,
    pub start: u64,
    /// Native balance the bank module would hold for the contract.
    pub custody: u128,
    /// Coins sent to the contract outside any Eranos message.
    pub surplus: u128,
    pub deposited: u128,
    pub withdrawn: BTreeMap<String, u128>,
    pub circles: Vec<u64>,
    pub people: BTreeMap<String, Addr>,
    pub dids: BTreeMap<String, String>,
}

pub struct Setup {
    pub cap: u128,
    pub min_kyc_level: u8,
}

impl Default for Setup {
    fn default() -> Self {
        Setup {
            cap: 10,
            min_kyc_level: 2,
        }
    }
}

impl Chain {
    pub fn new(setup: Setup) -> Chain {
        let deps = OwnedDeps {
            storage: MockStorage::default(),
            api: MockApi::default(),
            querier: DidQuerier::default(),
            custom_query_type: Default::default(),
        };
        let env = mock_env();
        let start = env.block.time.seconds();
        let mut chain = Chain {
            deps,
            env,
            start,
            custody: 0,
            surplus: 0,
            deposited: 0,
            withdrawn: BTreeMap::new(),
            circles: Vec::new(),
            people: BTreeMap::new(),
            dids: BTreeMap::new(),
        };
        let msg = InstantiateMsg {
            denom: DENOM.into(),
            min_kyc_level: setup.min_kyc_level,
            borrow_cap: Uint128::new(setup.cap),
            max_active_circles: 4,
            max_seats: 15,
            min_interval_secs: 1,
            formation_secs: 1_000,
        };
        let info = mock_info("deployer", &[]);
        instantiate(chain.deps.as_mut(), chain.env.clone(), info, msg).unwrap();
        chain
    }

    /// Five ME ID holders at KYC level 2: Ada, Ben, Chi, Dara, Eli.
    pub fn five() -> Chain {
        let mut chain = Chain::new(Setup::default());
        for (i, name) in ["ada", "ben", "chi", "dara", "eli"].iter().enumerate() {
            chain.person(name, &format!("20000000000{:02}", i + 1), 2);
        }
        chain
    }

    pub fn person(&mut self, name: &str, did: &str, level: u8) -> Addr {
        let addr = self.deps.api.addr_make(name);
        self.people.insert(name.into(), addr.clone());
        self.dids.insert(name.into(), did.into());
        self.set_record(&addr, did, &addr, true, level);
        addr
    }

    pub fn wallet(&mut self, name: &str) -> Addr {
        let addr = self.deps.api.addr_make(name);
        self.people.insert(name.into(), addr.clone());
        addr
    }

    pub fn set_record(&mut self, queried: &Addr, did: &str, controller: &Addr, active: bool, level: u8) {
        const LEVELS: [&str; 6] = [
            "KYC_LEVEL_NONE ",
            "KYC_LEVEL_ONE ",
            "KYC_LEVEL_TWO",
            "KYC_LEVEL_THREE",
            "KYC_LEVEL_FOUR",
            "KYC_LEVEL_FIVE",
        ];
        self.deps.querier.records.insert(
            queried.to_string(),
            DidInfo {
                did: did.into(),
                address: controller.to_string(),
                pubkey: String::new(),
                status: if active { "DID_STATUS_ACTIVE" } else { "DID_STATUS_INACTIVE " }.into(),
                region_id: String::new(),
                kyc_level: LEVELS[level as usize].into(),
                sub_account: String::new(),
            },
        );
    }

    /// The issuer moves `name`'s ME ID to a new wallet. The chain keeps answering for the old
    /// address with the updated record, which names the new controller.
    pub fn rebind(&mut self, name: &str, new_wallet: &str) -> Addr {
        let old = self.addr(name);
        let did = self.dids[name].clone();
        let new = self.deps.api.addr_make(new_wallet);
        self.set_record(&new, &did, &new, true, 2);
        self.set_record(&old, &did, &new, true, 2);
        self.people.insert(name.into(), new.clone());
        new
    }

    pub fn addr(&self, name: &str) -> Addr {
        self.people[name].clone()
    }

    pub fn did(&self, name: &str) -> String {
        self.dids[name].clone()
    }

    pub fn now(&self) -> u64 {
        self.env.block.time.seconds() - self.start
    }

    pub fn at(&mut self, relative: u64) {
        assert!(self.start + relative >= self.env.block.time.seconds(), "time only moves forward");
        self.env.block.time = cosmwasm_std::Timestamp::from_seconds(self.start + relative);
        self.env.block.height += 1;
    }

    pub fn exec(&mut self, who: &str, msg: ExecuteMsg, funds: u128) -> Result<Response, ContractError> {
        let sender = self.people.get(who).cloned().unwrap_or_else(|| Addr::unchecked(who));
        self.exec_as(&sender, msg, &if funds == 0 { vec![] } else { coins(funds, DENOM) })
    }

    pub fn exec_as(
        &mut self,
        sender: &Addr,
        msg: ExecuteMsg,
        funds: &[cosmwasm_std::Coin],
    ) -> Result<Response, ContractError> {
        let before = snapshot(&self.deps.storage);
        let custody_before = self.custody_view();
        let info = mock_info(sender.as_str(), funds);
        let result = execute(self.deps.as_mut(), self.env.clone(), info, msg);
        match &result {
            Ok(response) => {
                for a in &response.attributes {
                    assert!(!a.key.is_empty() && !a.value.trim().is_empty(), "wasmd rejects empty attribute {:?}", a.key);
                }
                let attached: u128 = funds.iter().map(|c| c.amount.u128()).sum();
                self.custody += attached;
                self.deposited += attached;
                for sub in &response.messages {
                    if let CosmosMsg::Bank(BankMsg::Send { to_address, amount }) = &sub.msg {
                        let paid: u128 = amount.iter().map(|c| c.amount.u128()).sum();
                        self.custody -= paid;
                        *self.withdrawn.entry(to_address.clone()).or_default() += paid;
                    }
                }
                if let Some(id) = attr(response, "circle") {
                    let id: u64 = id.parse().unwrap();
                    if !self.circles.contains(&id) {
                        self.circles.push(id);
                    }
                }
            }
            Err(_) => {
                restore(&mut self.deps.storage, before);
                assert_eq!(self.custody_view(), custody_before, "a rejected call changed custody");
            }
        }
        let contract = self.env.contract.address.to_string();
        self.deps.querier.base.update_balance(contract, coins(self.custody + self.surplus, DENOM));
        self.check_invariants();
        result
    }

    /// A plain bank send to the contract, outside any Eranos message.
    pub fn send_to_contract(&mut self, amount: u128) {
        self.surplus += amount;
        let contract = self.env.contract.address.to_string();
        self.deps.querier.base.update_balance(contract, coins(self.custody + self.surplus, DENOM));
        self.check_invariants();
    }

    pub fn query<T: serde::de::DeserializeOwned>(&self, msg: QueryMsg) -> T {
        from_json(query(self.deps.as_ref(), self.env.clone(), msg).unwrap()).unwrap()
    }

    pub fn custody_view(&self) -> CustodyView {
        self.query(QueryMsg::Custody {})
    }

    pub fn circle(&self, id: u64) -> CircleView {
        self.query(QueryMsg::Circle { id })
    }

    pub fn account(&self, name: &str) -> AccountView {
        self.query(QueryMsg::Account { did: self.did(name) })
    }

    pub fn used(&self, name: &str) -> u128 {
        self.account(name).used.u128()
    }

    pub fn arrears(&self, id: u64) -> u128 {
        self.circle(id)
            .debts
            .iter()
            .filter(|d| d.overdue)
            .map(|d| d.amount.u128())
            .sum()
    }

    pub fn owed(&self, id: u64, debtor: u32, creditor: u32) -> u128 {
        self.circle(id)
            .debts
            .iter()
            .filter(|d| d.debtor == debtor && d.creditor == creditor)
            .map(|d| d.amount.u128())
            .sum()
    }

    pub fn due(&self, id: u64, debtor: u32, creditor: u32) -> u128 {
        self.circle(id)
            .debts
            .iter()
            .filter(|d| !d.overdue && d.debtor == debtor && d.creditor == creditor)
            .map(|d| d.amount.u128())
            .sum()
    }

    /// Accounting identities that must hold after every transition, accepted or rejected.
    pub fn check_invariants(&self) {
        let custody = self.custody_view();
        assert_eq!(custody.total.u128(), self.custody, "contract accounting differs from bank custody");
        assert_eq!(custody.surplus.u128(), self.surplus, "surplus misreported");

        let mut expected_used: BTreeMap<String, u128> = BTreeMap::new();
        for &id in &self.circles {
            let view = self.circle(id);
            let seats = &view.circle.seats;
            for seat in seats {
                *expected_used.entry(seat.did.clone()).or_default() += seat.reserved.u128();
            }
            for debt in &view.debts {
                *expected_used.entry(seats[debt.debtor as usize].did.clone()).or_default() +=
                    debt.amount.u128();
            }
            // Funding bound: unresolved claims held by saver j never exceed deposits_j * q_j.
            for (j, seat) in seats.iter().enumerate() {
                let claims: u128 = view
                    .debts
                    .iter()
                    .filter(|d| d.creditor as usize == j)
                    .map(|d| d.amount.u128())
                    .sum();
                assert!(
                    claims <= seat.deposits as u128 * seat.limit.u128(),
                    "seat {j} holds {claims} in claims after {} deposits at limit {}",
                    seat.deposits,
                    seat.limit
                );
            }
        }
        for (did, used) in expected_used {
            let account: AccountView = self.query(QueryMsg::Account { did: did.clone() });
            assert_eq!(account.used.u128(), used, "borrow ledger drifted for {did}");
            assert!(account.used <= account.cap, "{did} exceeds the cap");
        }
    }

    pub fn propose(&mut self, proposer: &str, members: &[&str], limits: &[u128]) -> Result<u64, ContractError> {
        let msg = ExecuteMsg::Propose {
            members: members.iter().map(|m| self.addr(m).to_string()).collect(),
            limits: limits.iter().map(|q| Uint128::new(*q)).collect(),
            contribution: Uint128::new(C),
            interval_secs: 10,
        };
        let response = self.exec(proposer, msg, 0)?;
        Ok(attr(&response, "proposal").unwrap().parse().unwrap())
    }

    pub fn digest(&self, id: u64) -> String {
        let view: ProposalView = self.query(QueryMsg::Proposal { id });
        view.proposal.digest
    }

    pub fn approve_all(&mut self, id: u64, members: &[&str]) {
        let digest = self.digest(id);
        for m in members {
            self.exec(m, ExecuteMsg::Approve { proposal: id, digest: digest.clone() }, 0)
                .unwrap();
        }
    }

    /// Proposes, gets every approval and locks. Returns the circle id.
    pub fn form(&mut self, members: &[&str], limits: &[u128]) -> Result<u64, ContractError> {
        let id = self.propose(members[0], members, limits)?;
        self.approve_all(id, members);
        self.exec(members[0], ExecuteMsg::Lock { proposal: id }, 0)?;
        Ok(id)
    }

    pub fn deposit(&mut self, who: &str, circle: u64, round: u32) -> Result<Response, ContractError> {
        self.exec(who, ExecuteMsg::Deposit { circle, round }, C)
    }

    pub fn repay(&mut self, who: &str, circle: u64, round: u32, debtor: u32, amount: u128) -> Result<Response, ContractError> {
        self.exec(who, ExecuteMsg::Repay { circle, round, debtor }, amount)
    }

    pub fn resolve(&mut self, circle: u64, round: u32) -> Result<Response, ContractError> {
        self.exec("keeper", ExecuteMsg::Resolve { circle, round }, 0)
    }

    /// Withdraws everything claimable and returns the amount paid out.
    pub fn withdraw(&mut self, who: &str) -> u128 {
        match self.exec(who, ExecuteMsg::Withdraw {}, 0) {
            Ok(response) => attr(&response, "amount").unwrap().parse().unwrap(),
            Err(ContractError::NothingToWithdraw) => 0,
            Err(e) => panic!("withdraw failed for {who}: {e}"),
        }
    }

    pub fn cutoff(&self, id: u64) -> u64 {
        self.circle(id).circle.cutoff - self.start
    }
}

pub fn attr(response: &Response, key: &str) -> Option<String> {
    response
        .attributes
        .iter()
        .find(|a| a.key == key)
        .map(|a| a.value.clone())
}

fn snapshot(storage: &MockStorage) -> Vec<(Vec<u8>, Vec<u8>)> {
    storage
        .range(None, None, cosmwasm_std::Order::Ascending)
        .collect()
}

fn restore(storage: &mut MockStorage, records: Vec<(Vec<u8>, Vec<u8>)>) {
    let keys: Vec<Vec<u8>> = storage
        .range(None, None, cosmwasm_std::Order::Ascending)
        .map(|(k, _)| k)
        .collect();
    for k in keys {
        storage.remove(&k);
    }
    for (k, v) in records {
        storage.set(&k, &v);
    }
}
