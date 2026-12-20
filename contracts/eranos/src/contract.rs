use cosmwasm_std::{
    entry_point, to_json_binary, Addr, BankMsg, Binary, Coin, Deps, DepsMut, Env, MessageInfo,
    Order, Response, StdError, StdResult, Storage, Uint128,
};
use sha2::{Digest, Sha256};

use crate::error::ContractError;
use crate::identity;
use crate::msg::{
    AccountView, CircleView, CustodyView, DebtView, ExecuteMsg, IdentityView, InstantiateMsg,
    ProposalView, QueryMsg, SeatQuote,
};
use crate::state::{
    Circle, Config, Member, Proposal, Seat, ACTIVE, ARREARS, BLOCKED, CIRCLES, CLAIMABLE, CONFIG,
    DEBTS, NEXT_ID, PROPOSALS, USED,
};

const MIN_SEATS: usize = 3;
const MAX_SEATS: u8 = 15;
const MAX_ACTIVE_CIRCLES: u8 = 8;
/// Longest allowed round, so savings cannot be locked behind a deadline that never arrives.
const MAX_INTERVAL_SECS: u64 = 30 * 24 * 60 * 60;
/// Each member may let at most a fifth of each contribution be advanced.
const LIMIT_DIVISOR: u128 = 5;

type ContractResult = Result<Response, ContractError>;

#[entry_point]
pub fn instantiate(deps: DepsMut, _env: Env, info: MessageInfo, msg: InstantiateMsg) -> ContractResult {
    nonpayable(&info)?;
    let invalid = |why: &str| Err(ContractError::InvalidConfig(why.into()));
    if msg.denom.is_empty() {
        return invalid("denom is empty");
    }
    if msg.min_kyc_level > identity::MAX_KYC_LEVEL {
        return invalid("min_kyc_level must be 0-5");
    }
    if msg.borrow_cap.is_zero() {
        return invalid("borrow_cap must be positive");
    }
    if msg.max_active_circles == 0 || msg.max_active_circles > MAX_ACTIVE_CIRCLES {
        return invalid("max_active_circles must be 1-8");
    }
    if (msg.max_seats as usize) < MIN_SEATS || msg.max_seats > MAX_SEATS {
        return invalid("max_seats must be 3-15");
    }
    if msg.min_interval_secs == 0 || msg.formation_secs == 0 {
        return invalid("intervals must be positive");
    }
    if msg.min_interval_secs > MAX_INTERVAL_SECS || msg.formation_secs > MAX_INTERVAL_SECS {
        return invalid("intervals cannot exceed 30 days");
    }
    let config = Config {
        denom: msg.denom,
        min_kyc_level: msg.min_kyc_level,
        borrow_cap: msg.borrow_cap,
        max_active_circles: msg.max_active_circles,
        max_seats: msg.max_seats,
        min_interval_secs: msg.min_interval_secs,
        formation_secs: msg.formation_secs,
    };
    CONFIG.save(deps.storage, &config)?;
    NEXT_ID.save(deps.storage, &1)?;
    Ok(Response::new()
        .add_attribute("action", "instantiate")
        .add_attribute("denom", config.denom)
        .add_attribute("min_kyc_level", config.min_kyc_level.to_string())
        .add_attribute("borrow_cap", config.borrow_cap))
}

#[entry_point]
pub fn execute(deps: DepsMut, env: Env, info: MessageInfo, msg: ExecuteMsg) -> ContractResult {
    match msg {
        ExecuteMsg::Propose {
            members,
            limits,
            contribution,
            interval_secs,
        } => propose(deps, env, info, members, limits, contribution, interval_secs),
        ExecuteMsg::Approve { proposal, digest } => approve(deps, env, info, proposal, digest),
        ExecuteMsg::Revoke { proposal } => revoke(deps, info, proposal),
        ExecuteMsg::Lock { proposal } => lock(deps, env, info, proposal),
        ExecuteMsg::Deposit { circle, round } => deposit(deps, env, info, circle, round),
        ExecuteMsg::Repay { circle, round, debtor } => repay(deps, env, info, circle, round, debtor),
        ExecuteMsg::Resolve { circle, round } => resolve(deps, env, info, circle, round),
        ExecuteMsg::Exit { circle } => exit(deps, info, circle),
        ExecuteMsg::Cure {
            circle,
            debtor,
            creditor,
            expected_outstanding,
        } => cure(deps, info, circle, debtor, creditor, expected_outstanding),
        ExecuteMsg::Withdraw {} => withdraw(deps, info),
    }
}

fn propose(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    members: Vec<String>,
    limits: Vec<Uint128>,
    contribution: Uint128,
    interval_secs: u64,
) -> ContractResult {
    nonpayable(&info)?;
    let config = CONFIG.load(deps.storage)?;
    let terms = |why: String| Err(ContractError::InvalidTerms(why));
    let n = members.len();
    if n < MIN_SEATS || n > config.max_seats as usize {
        return terms(format!("a circle needs {MIN_SEATS}-{} members", config.max_seats));
    }
    if limits.len() != n {
        return terms("one limit per member".into());
    }
    if contribution.is_zero() {
        return terms("contribution must be positive".into());
    }
    // Every member saves every round, so n * n contributions must fit in custody arithmetic.
    if contribution.checked_mul(Uint128::new((n * n) as u128)).is_err() {
        return terms("contribution is too large".into());
    }
    if interval_secs < config.min_interval_secs || interval_secs > MAX_INTERVAL_SECS {
        return terms(format!(
            "interval must be between {}s and {MAX_INTERVAL_SECS}s",
            config.min_interval_secs
        ));
    }
    let max_limit = contribution / Uint128::new(LIMIT_DIVISOR);
    if limits.iter().any(|q| *q > max_limit) {
        return terms(format!("limits cannot exceed {max_limit}, a fifth of the contribution"));
    }
    if advances(&limits).iter().all(Uint128::is_zero) {
        return terms("no member would receive an advance".into());
    }

    let mut resolved: Vec<Member> = Vec::with_capacity(n);
    for raw in &members {
        let address = deps.api.addr_validate(raw)?;
        let id = identity::verify(deps.as_ref(), &address, Some(config.min_kyc_level))?;
        if resolved.iter().any(|m| m.did == id.did) {
            return Err(ContractError::DuplicateMember { did: id.did });
        }
        resolved.push(Member { did: id.did, address });
    }
    if !resolved.iter().any(|m| m.address == info.sender) {
        return Err(ContractError::ProposerNotMember {
            address: info.sender.to_string(),
        });
    }

    let id = NEXT_ID.load(deps.storage)?;
    NEXT_ID.save(deps.storage, &(id + 1))?;
    let digest = terms_digest(&env, id, &config.denom, contribution, interval_secs, &resolved, &limits);
    let proposal = Proposal {
        id,
        proposer: info.sender,
        approvals: vec![false; n],
        members: resolved,
        limits,
        contribution,
        interval_secs,
        expires: env.block.time.seconds() + config.formation_secs,
        digest: digest.clone(),
        locked: false,
    };
    PROPOSALS.save(deps.storage, id, &proposal)?;
    Ok(Response::new()
        .add_attribute("action", "propose")
        .add_attribute("proposal", id.to_string())
        .add_attribute("digest", digest)
        .add_attribute("expires", proposal.expires.to_string()))
}

fn approve(deps: DepsMut, env: Env, info: MessageInfo, id: u64, digest: String) -> ContractResult {
    nonpayable(&info)?;
    let config = CONFIG.load(deps.storage)?;
    let mut proposal = open_proposal(deps.storage, &env, id)?;
    if digest != proposal.digest {
        return Err(ContractError::DigestMismatch(id));
    }
    let me = identity::verify(deps.as_ref(), &info.sender, Some(config.min_kyc_level))?;
    let i = member_index(&proposal, &me.did)?;
    proposal.members[i].address = info.sender;
    proposal.approvals[i] = true;
    PROPOSALS.save(deps.storage, id, &proposal)?;
    Ok(Response::new()
        .add_attribute("action", "approve")
        .add_attribute("proposal", id.to_string())
        .add_attribute("seat", i.to_string())
        .add_attribute("did", me.did))
}

fn revoke(deps: DepsMut, info: MessageInfo, id: u64) -> ContractResult {
    nonpayable(&info)?;
    let mut proposal = PROPOSALS
        .may_load(deps.storage, id)?
        .ok_or(ContractError::ProposalNotFound(id))?;
    if proposal.locked {
        return Err(ContractError::ProposalClosed(id));
    }
    let me = identity::verify(deps.as_ref(), &info.sender, None)?;
    let i = member_index(&proposal, &me.did)?;
    proposal.approvals[i] = false;
    PROPOSALS.save(deps.storage, id, &proposal)?;
    Ok(Response::new()
        .add_attribute("action", "revoke")
        .add_attribute("proposal", id.to_string())
        .add_attribute("seat", i.to_string()))
}

fn lock(deps: DepsMut, env: Env, info: MessageInfo, id: u64) -> ContractResult {
    nonpayable(&info)?;
    let config = CONFIG.load(deps.storage)?;
    let mut proposal = open_proposal(deps.storage, &env, id)?;
    if proposal.approvals.iter().any(|a| !a) {
        return Err(ContractError::MissingApprovals(id));
    }
    let now = env.block.time.seconds();
    let planned = advances(&proposal.limits);
    let mut seats = Vec::with_capacity(proposal.members.len());
    for (i, member) in proposal.members.iter().enumerate() {
        let current = identity::verify(deps.as_ref(), &member.address, Some(config.min_kyc_level))?;
        if current.did != member.did {
            return Err(ContractError::NotMember {
                did: current.did,
                scope: "proposal".into(),
            });
        }
        let did = member.did.as_str();
        // A blocked or overdue member may still save, but may neither borrow nor fund.
        if !proposal.limits[i].is_zero() {
            if BLOCKED.has(deps.storage, did) {
                return Err(ContractError::Blocked { did: did.into() });
            }
            if delinquent(deps.storage, did, now, None)? {
                return Err(ContractError::Delinquent { did: did.into() });
            }
        }
        let active = ACTIVE
            .prefix(did)
            .keys(deps.storage, None, None, Order::Ascending)
            .count();
        if active >= config.max_active_circles as usize {
            return Err(ContractError::TooManyCircles { did: did.into() });
        }
        let used = USED.may_load(deps.storage, did)?.unwrap_or_default();
        if used + planned[i] > config.borrow_cap {
            return Err(ContractError::CapacityExceeded {
                did: did.into(),
                used,
                requested: planned[i],
                cap: config.borrow_cap,
            });
        }
        USED.save(deps.storage, did, &(used + planned[i]))?;
        ACTIVE.save(deps.storage, (did, id), &())?;
        seats.push(Seat {
            did: member.did.clone(),
            controller: member.address.clone(),
            limit: proposal.limits[i],
            advance: planned[i],
            reserved: planned[i],
            drawn: Uint128::zero(),
            saved: Uint128::zero(),
            deposits: 0,
            deposited: false,
            repaid: false,
            skipped: false,
            exited: false,
        });
    }
    let circle = Circle {
        id,
        contribution: proposal.contribution,
        interval_secs: proposal.interval_secs,
        seats,
        round: 0,
        cutoff: now + proposal.interval_secs,
        savings_only: false,
        pending: Uint128::zero(),
    };
    CIRCLES.save(deps.storage, id, &circle)?;
    proposal.locked = true;
    PROPOSALS.save(deps.storage, id, &proposal)?;
    let reserved: Vec<String> = planned.iter().map(Uint128::to_string).collect();
    Ok(Response::new()
        .add_attribute("action", "lock")
        .add_attribute("circle", id.to_string())
        .add_attribute("reserved", reserved.join(","))
        .add_attribute("cutoff", circle.cutoff.to_string()))
}

fn deposit(deps: DepsMut, env: Env, info: MessageInfo, id: u64, round: u32) -> ContractResult {
    let config = CONFIG.load(deps.storage)?;
    let mut circle = load_circle(deps.storage, id)?;
    accepting(&circle, &env, round)?;
    let me = identity::verify(deps.as_ref(), &info.sender, None)?;
    let j = circle.seat_of(&me.did).ok_or_else(|| ContractError::NotMember {
        did: me.did.clone(),
        scope: "circle".into(),
    })?;
    if j <= round as usize {
        return Err(ContractError::NothingDue { seat: j as u32, round });
    }
    let seat = &mut circle.seats[j];
    if seat.exited {
        return Err(ContractError::AlreadyExited);
    }
    if seat.deposited {
        return Err(ContractError::AlreadyPaid);
    }
    exact_payment(&info, &config.denom, circle.contribution)?;
    seat.saved += circle.contribution;
    seat.deposits += 1;
    seat.deposited = true;
    seat.controller = info.sender;
    CIRCLES.save(deps.storage, id, &circle)?;
    Ok(Response::new()
        .add_attribute("action", "deposit")
        .add_attribute("circle", id.to_string())
        .add_attribute("round", round.to_string())
        .add_attribute("seat", j.to_string())
        .add_attribute("amount", circle.contribution))
}

fn repay(deps: DepsMut, env: Env, info: MessageInfo, id: u64, round: u32, debtor: u32) -> ContractResult {
    let config = CONFIG.load(deps.storage)?;
    let mut circle = load_circle(deps.storage, id)?;
    accepting(&circle, &env, round)?;
    let due = DEBTS
        .may_load(deps.storage, (id, debtor, round))?
        .ok_or(ContractError::NothingDue { seat: debtor, round })?;
    let seat = &mut circle.seats[debtor as usize];
    if seat.repaid {
        return Err(ContractError::AlreadyPaid);
    }
    exact_payment(&info, &config.denom, due)?;
    seat.repaid = true;
    circle.pending += due;
    CIRCLES.save(deps.storage, id, &circle)?;
    Ok(Response::new()
        .add_attribute("action", "repay")
        .add_attribute("circle", id.to_string())
        .add_attribute("round", round.to_string())
        .add_attribute("debtor", debtor.to_string())
        .add_attribute("creditor", round.to_string())
        .add_attribute("payer", info.sender)
        .add_attribute("amount", due))
}

fn resolve(deps: DepsMut, env: Env, info: MessageInfo, id: u64, round: u32) -> ContractResult {
    nonpayable(&info)?;
    let mut circle = load_circle(deps.storage, id)?;
    if circle.finished() {
        return Err(ContractError::Finished(id));
    }
    if round != circle.round {
        return Err(ContractError::WrongRound {
            expected: circle.round,
            got: round,
        });
    }
    let now = env.block.time.seconds();
    if now <= circle.cutoff {
        return Err(ContractError::TooEarly {
            round,
            cutoff: circle.cutoff,
        });
    }
    let t = round as usize;
    let n = circle.seats.len();
    let mut response = Response::new()
        .add_attribute("action", "resolve")
        .add_attribute("circle", id.to_string())
        .add_attribute("round", round.to_string());

    let mut received = Uint128::zero();
    let mut missed = Vec::new();
    for i in 0..t {
        let key = (id, i as u32, round);
        let Some(due) = DEBTS.may_load(deps.storage, key)? else {
            continue;
        };
        DEBTS.remove(deps.storage, key);
        let did = circle.seats[i].did.clone();
        if circle.seats[i].repaid {
            received += due;
            release(deps.storage, &did, due)?;
        } else {
            ARREARS.save(deps.storage, key, &due)?;
            if !BLOCKED.has(deps.storage, &did) {
                BLOCKED.save(deps.storage, &did, &(id, round))?;
            }
            circle.savings_only = true;
            missed.push(i.to_string());
        }
    }
    if received != circle.pending {
        return Err(StdError::generic_err("repayment receipts do not reconcile").into());
    }
    circle.pending = Uint128::zero();

    for seat in circle.seats.iter_mut().skip(t + 1) {
        if !seat.deposited && !seat.exited {
            seat.skipped = true;
        }
    }

    let saved = std::mem::take(&mut circle.seats[t].saved);
    let mut drawn = Uint128::zero();
    let mut refusal = String::new();
    if circle.savings_only {
        refusal = "circle is savings-only after a missed repayment".into();
    } else if !circle.seats[t].reserved.is_zero() {
        match draw_refusal(deps.as_ref(), &circle, t, now)? {
            Some(reason) => refusal = reason,
            None => {
                for j in t + 1..n {
                    let x = circle.pair(t, j);
                    if x.is_zero() {
                        continue;
                    }
                    circle.seats[j].saved = circle.seats[j].saved.checked_sub(x).map_err(StdError::from)?;
                    DEBTS.save(deps.storage, (id, t as u32, j as u32), &x)?;
                }
                drawn = circle.seats[t].advance;
                circle.seats[t].reserved = Uint128::zero();
                circle.seats[t].drawn = drawn;
            }
        }
    }

    // Undrawn reservations go back to the borrow cap exactly once.
    let mut releasing = vec![t];
    if circle.savings_only {
        releasing.extend(t + 1..n);
    }
    for s in releasing {
        let held = std::mem::take(&mut circle.seats[s].reserved);
        if !held.is_zero() {
            let did = circle.seats[s].did.clone();
            release(deps.storage, &did, held)?;
        }
    }

    let credit = saved + received + drawn;
    let payee = circle.seats[t].did.clone();
    if !credit.is_zero() {
        credit_claim(deps.storage, &payee, credit)?;
    }
    for seat in circle.seats.iter_mut() {
        seat.deposited = false;
        seat.repaid = false;
    }
    circle.round += 1;
    if circle.finished() {
        for seat in &circle.seats {
            ACTIVE.remove(deps.storage, (seat.did.as_str(), id));
        }
    } else {
        circle.cutoff = (circle.cutoff + circle.interval_secs).max(now + circle.interval_secs);
    }
    CIRCLES.save(deps.storage, id, &circle)?;

    response = response
        .add_attribute("payee", t.to_string())
        .add_attribute("payee_did", payee)
        .add_attribute("saved", saved)
        .add_attribute("repaid", received)
        .add_attribute("drawn", drawn)
        .add_attribute("credited", credit)
        .add_attribute("savings_only", circle.savings_only.to_string());
    // wasmd rejects empty attribute values.
    if !missed.is_empty() {
        response = response.add_attribute("missed", missed.join(","));
    }
    if !refusal.is_empty() {
        response = response.add_attribute("draw_refused", refusal);
    }
    Ok(response)
}

/// Why turn `t` cannot take its advance now, or `None` if every party is eligible.
fn draw_refusal(deps: Deps, circle: &Circle, t: usize, now: u64) -> StdResult<Option<String>> {
    let payee = &circle.seats[t];
    if payee.skipped {
        return Ok(Some("recipient missed an earlier deposit".into()));
    }
    if delinquent(deps.storage, &payee.did, now, Some(circle.id))? {
        return Ok(Some(format!("recipient ME ID {} has an overdue repayment", payee.did)));
    }
    if !still_active(deps, &payee.controller, &payee.did) {
        return Ok(Some("recipient ME ID could not be verified".into()));
    }
    for j in t + 1..circle.seats.len() {
        if circle.pair(t, j).is_zero() {
            continue;
        }
        let funder = &circle.seats[j];
        if !funder.deposited || funder.exited {
            return Ok(Some(format!("funder seat {j} did not deposit")));
        }
        if delinquent(deps.storage, &funder.did, now, Some(circle.id))? {
            return Ok(Some(format!("funder seat {j} has an overdue repayment")));
        }
        if !still_active(deps, &funder.controller, &funder.did) {
            return Ok(Some(format!("funder seat {j} ME ID could not be verified")));
        }
    }
    Ok(None)
}

/// Whether the ME ID last seen at `address` is still that ME ID and active. Nobody is paid here:
/// the draw only credits the ME ID, and withdrawal separately requires its current wallet. So a
/// record that now names a newer wallet still counts; a missing or inactive record does not.
fn still_active(deps: Deps, address: &Addr, did: &str) -> bool {
    matches!(identity::lookup(deps, address.as_str()), Ok(id) if id.did == did && id.active)
}

fn exit(deps: DepsMut, info: MessageInfo, id: u64) -> ContractResult {
    nonpayable(&info)?;
    let mut circle = load_circle(deps.storage, id)?;
    if !circle.savings_only || circle.finished() {
        return Err(ContractError::ExitUnavailable);
    }
    let me = identity::verify(deps.as_ref(), &info.sender, None)?;
    let j = circle.seat_of(&me.did).ok_or_else(|| ContractError::NotMember {
        did: me.did.clone(),
        scope: "circle".into(),
    })?;
    if j < circle.round as usize {
        return Err(ContractError::ExitUnavailable);
    }
    let seat = &mut circle.seats[j];
    if seat.exited {
        return Err(ContractError::AlreadyExited);
    }
    let amount = std::mem::take(&mut seat.saved);
    seat.exited = true;
    seat.controller = info.sender;
    if !amount.is_zero() {
        credit_claim(deps.storage, &me.did, amount)?;
    }
    // An exiting seat has not drawn, so it owes nothing here; repayments owed to it stay keyed by circle.
    ACTIVE.remove(deps.storage, (me.did.as_str(), id));
    CIRCLES.save(deps.storage, id, &circle)?;
    Ok(Response::new()
        .add_attribute("action", "exit")
        .add_attribute("circle", id.to_string())
        .add_attribute("seat", j.to_string())
        .add_attribute("amount", amount))
}

fn cure(
    deps: DepsMut,
    info: MessageInfo,
    id: u64,
    debtor: u32,
    creditor: u32,
    expected_outstanding: Uint128,
) -> ContractResult {
    let config = CONFIG.load(deps.storage)?;
    let circle = load_circle(deps.storage, id)?;
    let key = (id, debtor, creditor);
    let outstanding = ARREARS
        .may_load(deps.storage, key)?
        .ok_or(ContractError::NothingDue { seat: debtor, round: creditor })?;
    if outstanding != expected_outstanding {
        return Err(ContractError::StaleBalance {
            expected: expected_outstanding,
            actual: outstanding,
        });
    }
    let amount = payment(&info, &config.denom)?;
    if amount > outstanding {
        return Err(ContractError::Overpayment { outstanding });
    }
    let remaining = outstanding - amount;
    if remaining.is_zero() {
        ARREARS.remove(deps.storage, key);
    } else {
        ARREARS.save(deps.storage, key, &remaining)?;
    }
    let debtor_did = circle.seats[debtor as usize].did.clone();
    let creditor_did = circle.seats[creditor as usize].did.clone();
    release(deps.storage, &debtor_did, amount)?;
    credit_claim(deps.storage, &creditor_did, amount)?;
    Ok(Response::new()
        .add_attribute("action", "cure")
        .add_attribute("circle", id.to_string())
        .add_attribute("debtor", debtor.to_string())
        .add_attribute("creditor", creditor.to_string())
        .add_attribute("payer", info.sender)
        .add_attribute("amount", amount)
        .add_attribute("remaining", remaining))
}

fn withdraw(deps: DepsMut, info: MessageInfo) -> ContractResult {
    nonpayable(&info)?;
    let config = CONFIG.load(deps.storage)?;
    let me = identity::verify(deps.as_ref(), &info.sender, None)?;
    let amount = CLAIMABLE.may_load(deps.storage, &me.did)?.unwrap_or_default();
    if amount.is_zero() {
        return Err(ContractError::NothingToWithdraw);
    }
    CLAIMABLE.remove(deps.storage, &me.did);
    Ok(Response::new()
        .add_message(BankMsg::Send {
            to_address: info.sender.to_string(),
            amount: vec![Coin::new(amount.u128(), config.denom)],
        })
        .add_attribute("action", "withdraw")
        .add_attribute("did", me.did)
        .add_attribute("to", info.sender)
        .add_attribute("amount", amount))
}

#[entry_point]
pub fn query(deps: Deps, env: Env, msg: QueryMsg) -> StdResult<Binary> {
    match msg {
        QueryMsg::Config {} => to_json_binary(&CONFIG.load(deps.storage)?),
        QueryMsg::Proposal { id } => to_json_binary(&proposal_view(deps, id)?),
        QueryMsg::Circle { id } => to_json_binary(&circle_view(deps, id)?),
        QueryMsg::Account { did } => to_json_binary(&account_view(deps, did)?),
        QueryMsg::Identity { address } => {
            let id = identity::lookup(deps, &address)?;
            to_json_binary(&IdentityView {
                did: id.did,
                address: id.address,
                active: id.active,
                kyc_level: id.kyc_level,
            })
        }
        QueryMsg::Custody {} => to_json_binary(&custody(deps, &env)?),
    }
}

fn proposal_view(deps: Deps, id: u64) -> StdResult<ProposalView> {
    let proposal = PROPOSALS.load(deps.storage, id)?;
    let planned = advances(&proposal.limits);
    let risk = funding_risk(&proposal.limits);
    let seats = proposal
        .members
        .iter()
        .enumerate()
        .map(|(i, m)| SeatQuote {
            did: m.did.clone(),
            address: m.address.to_string(),
            limit: proposal.limits[i],
            advance: planned[i],
            max_funding_risk: risk[i],
            approved: proposal.approvals[i],
        })
        .collect();
    Ok(ProposalView { proposal, seats })
}

fn circle_view(deps: Deps, id: u64) -> StdResult<CircleView> {
    let circle = CIRCLES.load(deps.storage, id)?;
    let mut debts = Vec::new();
    for (map, overdue) in [(&DEBTS, false), (&ARREARS, true)] {
        for item in map.sub_prefix(id).range(deps.storage, None, None, Order::Ascending) {
            let ((debtor, creditor), amount) = item?;
            debts.push(DebtView {
                debtor,
                creditor,
                amount,
                overdue,
            });
        }
    }
    let finished = circle.finished();
    Ok(CircleView {
        circle,
        debts,
        finished,
    })
}

fn account_view(deps: Deps, did: String) -> StdResult<AccountView> {
    let cap = CONFIG.load(deps.storage)?.borrow_cap;
    let used = USED.may_load(deps.storage, &did)?.unwrap_or_default();
    let active_circles = ACTIVE
        .prefix(&did)
        .keys(deps.storage, None, None, Order::Ascending)
        .collect::<StdResult<Vec<u64>>>()?;
    Ok(AccountView {
        used,
        cap,
        available: cap.saturating_sub(used),
        blocked: BLOCKED.has(deps.storage, &did),
        claimable: CLAIMABLE.may_load(deps.storage, &did)?.unwrap_or_default(),
        active_circles,
        did,
    })
}

fn custody(deps: Deps, env: &Env) -> StdResult<CustodyView> {
    let (mut saved, mut pending, mut claimable) = (Uint128::zero(), Uint128::zero(), Uint128::zero());
    for item in CIRCLES.range(deps.storage, None, None, Order::Ascending) {
        let (_, circle) = item?;
        pending += circle.pending;
        for seat in circle.seats {
            saved += seat.saved;
        }
    }
    for item in CLAIMABLE.range(deps.storage, None, None, Order::Ascending) {
        claimable += item?.1;
    }
    let total = saved + pending + claimable;
    let denom = CONFIG.load(deps.storage)?.denom;
    let bank = deps.querier.query_balance(&env.contract.address, denom)?.amount;
    Ok(CustodyView {
        saved,
        pending,
        claimable,
        total,
        bank,
        // Coins sent straight to the contract belong to no member and never enter settlement.
        surplus: bank.saturating_sub(total),
    })
}

/// A member is delinquent if they are blocked, or if a circle's intake has closed while their
/// scheduled repayment for that round has no recorded receipt, even before anyone resolves it.
fn delinquent(storage: &dyn Storage, did: &str, now: u64, skip: Option<u64>) -> StdResult<bool> {
    if BLOCKED.has(storage, did) {
        return Ok(true);
    }
    for id in ACTIVE.prefix(did).keys(storage, None, None, Order::Ascending) {
        let id = id?;
        if Some(id) == skip {
            continue;
        }
        let circle = CIRCLES.load(storage, id)?;
        if circle.finished() || now <= circle.cutoff {
            continue;
        }
        let Some(s) = circle.seat_of(did) else {
            continue;
        };
        if DEBTS.has(storage, (id, s as u32, circle.round)) && !circle.seats[s].repaid {
            return Ok(true);
        }
    }
    Ok(false)
}

fn advances(limits: &[Uint128]) -> Vec<Uint128> {
    (0..limits.len())
        .map(|i| (i + 1..limits.len()).map(|j| limits[i].min(limits[j])).sum())
        .collect()
}

fn funding_risk(limits: &[Uint128]) -> Vec<Uint128> {
    (0..limits.len())
        .map(|j| (0..j).map(|i| limits[i].min(limits[j])).sum())
        .collect()
}

fn terms_digest(
    env: &Env,
    id: u64,
    denom: &str,
    contribution: Uint128,
    interval_secs: u64,
    members: &[Member],
    limits: &[Uint128],
) -> String {
    let seats: Vec<String> = members
        .iter()
        .zip(limits)
        .map(|(m, q)| format!("{}:{}", m.did, q))
        .collect();
    let canonical = format!(
        "eranos-terms-v1\n{}\n{}\n{}\n{}\n{}\n{}\n{}",
        env.block.chain_id,
        env.contract.address,
        id,
        denom,
        contribution,
        interval_secs,
        seats.join(",")
    );
    Sha256::digest(canonical.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn open_proposal(storage: &dyn Storage, env: &Env, id: u64) -> Result<Proposal, ContractError> {
    let proposal = PROPOSALS
        .may_load(storage, id)?
        .ok_or(ContractError::ProposalNotFound(id))?;
    if proposal.locked || env.block.time.seconds() > proposal.expires {
        return Err(ContractError::ProposalClosed(id));
    }
    Ok(proposal)
}

fn member_index(proposal: &Proposal, did: &str) -> Result<usize, ContractError> {
    proposal
        .members
        .iter()
        .position(|m| m.did == did)
        .ok_or_else(|| ContractError::NotMember {
            did: did.into(),
            scope: "proposal".into(),
        })
}

fn load_circle(storage: &dyn Storage, id: u64) -> Result<Circle, ContractError> {
    CIRCLES
        .may_load(storage, id)?
        .ok_or(ContractError::CircleNotFound(id))
}

fn accepting(circle: &Circle, env: &Env, round: u32) -> Result<(), ContractError> {
    if circle.finished() {
        return Err(ContractError::Finished(circle.id));
    }
    if round != circle.round {
        return Err(ContractError::WrongRound {
            expected: circle.round,
            got: round,
        });
    }
    if env.block.time.seconds() > circle.cutoff {
        return Err(ContractError::IntakeClosed {
            round,
            cutoff: circle.cutoff,
        });
    }
    Ok(())
}

fn release(storage: &mut dyn Storage, did: &str, amount: Uint128) -> StdResult<()> {
    let used = USED.may_load(storage, did)?.unwrap_or_default();
    USED.save(storage, did, &used.checked_sub(amount)?)
}

fn credit_claim(storage: &mut dyn Storage, did: &str, amount: Uint128) -> StdResult<()> {
    let current = CLAIMABLE.may_load(storage, did)?.unwrap_or_default();
    CLAIMABLE.save(storage, did, &current.checked_add(amount)?)
}

fn nonpayable(info: &MessageInfo) -> Result<(), ContractError> {
    if info.funds.is_empty() {
        Ok(())
    } else {
        Err(ContractError::Nonpayable)
    }
}

fn payment(info: &MessageInfo, denom: &str) -> Result<Uint128, ContractError> {
    match info.funds.as_slice() {
        [coin] if coin.denom == denom && !coin.amount.is_zero() => Ok(coin.amount),
        _ => Err(ContractError::WrongFunds {
            expected: Uint128::zero(),
            denom: denom.into(),
        }),
    }
}

fn exact_payment(info: &MessageInfo, denom: &str, expected: Uint128) -> Result<(), ContractError> {
    match info.funds.as_slice() {
        [coin] if coin.denom == denom && coin.amount == expected => Ok(()),
        _ => Err(ContractError::WrongFunds {
            expected,
            denom: denom.into(),
        }),
    }
}
