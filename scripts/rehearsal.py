"""Rehearsal: a real member signs from Keplr in the middle seat of a fresh instance of code 216.

Seats are [ben, owner, chi] with limits [2, 0, 2] units, 10 units a turn, 300-second turns. The owner signs
four transactions in the browser (propose, approve, deposit, withdraw); this script signs everything else
with the disposable test keys and records every transaction.

  python3 scripts/rehearsal.py deploy            instantiate code 216 again, no admin, same settings
  python3 scripts/rehearsal.py run <owner>       approve, lock, deposit, settle and repay around the owner

Every step is read from chain state before it is sent, so `run` can be stopped and started again.
"""
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # `python3 -I` drops the script's own directory
import scenario as s  # noqa: E402

U, C = s.U, s.C
INTERVAL = 300
LIMITS = [2 * U, 0, 2 * U]
DEPLOYMENT = s.ROOT / "artifacts/rehearsal-deployment.json"
APP_PIN = s.ROOT / "app/src/deployment-rehearsal.json"
RECORDED = json.loads((s.ROOT / "artifacts/testnet-deployment.json").read_text())


def deploy():
    if DEPLOYMENT.exists():
        sys.exit(f"{DEPLOYMENT.name} already exists: one rehearsal instance only.")
    init = RECORDED["instantiate_msg"]
    out = json.loads(s.med("tx", "wasm", "instantiate", str(RECORDED["code_id"]), json.dumps(init), "--label", "eranos-rehearsal",
                           "--no-admin", "--from", "ada", *s.KEYS, *s.NET, "--gas", "auto", "--gas-adjustment", "1.5",
                           "--gas-prices", "0.03umec", "-y", "-o", "json").splitlines()[-1])
    if out.get("code", 0) != 0:
        sys.exit(f"instantiate rejected at CheckTx: {out.get('raw_log')}")
    tx = s.wait_tx(out["txhash"])
    if tx["code"] != 0:
        sys.exit(f"instantiate failed: {tx['raw_log']}")
    contract = next(a["value"] for e in tx["events"] if e["type"] == "instantiate" for a in e["attributes"] if a["key"] == "_contract_address")
    info = s.lcd(f"/cosmwasm/wasm/v1/contract/{contract}")["contract_info"]
    assert info["code_id"] == str(RECORDED["code_id"]) and info["admin"] == "", info
    pin = {**{k: RECORDED[k] for k in ("chain_id", "code_id", "checksum", "store_tx", "instantiate_msg")},
           "contract": contract, "instantiate_tx": tx["txhash"], "creator": info["creator"], "instantiate_height": int(tx["height"])}
    DEPLOYMENT.write_text(json.dumps(pin) + "\n")
    APP_PIN.write_text(json.dumps(pin))
    print(f"rehearsal instance {contract} at height {tx['height']}, tx {tx['txhash']}, fee {tx['tx']['auth_info']['fee']['amount']}")


def poll(what, read, every=4, limit=3600):
    """Reads until `read` returns something, printing what it waits for once."""
    print(f"waiting: {what}")
    end = time.time() + limit
    while time.time() < end:
        try:
            v = read()
        except Exception:
            v = None
        if v:
            return v
        time.sleep(every)
    sys.exit(f"gave up waiting: {what}")


def agreed(p, owner):
    want = {"members": [s.ADDR["ben"], owner, s.ADDR["chi"]], "limits": [str(x) for x in LIMITS], "contribution": str(C), "interval_secs": INTERVAL}
    got = {"members": [m["address"] for m in p["members"]], "limits": p["limits"], "contribution": p["contribution"], "interval_secs": p["interval_secs"]}
    return got == want and p["proposer"] == owner


seen = set()


def owner_proposal(owner):
    """The newest proposal by the owner on exactly the agreed terms. Anything else is reported and never approved."""
    found, pid = None, 1
    while True:
        try:
            p = s.smart({"proposal": {"id": pid}})["proposal"]
        except Exception:
            return found
        if agreed(p, owner):
            found = p
        elif pid not in seen:
            seen.add(pid)
            print(f"proposal {pid} is not on the agreed terms; it will not be approved: {p['members']} {p['limits']} {p['contribution']} {p['interval_secs']}")
        pid += 1


def countdown(cutoff, note):
    """Waits until chain time passes `cutoff`, printing the time left every 30 seconds."""
    last = None
    while (now := s.chain_time()) <= cutoff:
        left = cutoff - now
        if last is None or last - left >= 30:
            print(f"  {left:>3} s left {note}")
            last = left
        time.sleep(3)


def drive(cid):
    """Advances circle `cid` from whatever state it is in to finished."""
    while True:
        view = s.circle(cid)
        c = view["circle"]
        if view["finished"]:
            return
        r, seats = c["round"], c["seats"]
        if s.chain_time() <= c["cutoff"]:
            if r < 2 and not seats[2]["deposited"]:
                s.execute(f"chi deposits, turn {r + 1}", "chi", {"deposit": {"circle": cid, "round": r}}, C)
                continue
            due = [d for d in view["debts"] if d["creditor"] == r and not seats[d["debtor"]]["repaid"]]
            for d in due:
                s.execute(f"ben repays chi {int(d['amount']) // U}, turn {r + 1}", "ben", {"repay": {"circle": cid, "round": r, "debtor": d["debtor"]}}, int(d["amount"]))
            if due:
                continue
            countdown(c["cutoff"], f"in turn {r + 1}" + (": the owner deposits now (signature 3 of 4)" if r == 0 and not seats[1]["deposited"] else ""))
            continue
        if r == 0:
            print("the owner's deposit is in" if seats[1]["deposited"] else "the owner missed turn 1: the circle continues, and the owner will have nothing to withdraw")
        s.execute(f"settle turn {r + 1}", "chi" if r != 1 else "ben", {"resolve": {"circle": cid, "round": r}})
        if r == 1:
            print("the owner withdraws now (signature 4 of 4)")


def run(owner):
    pin = json.loads(DEPLOYMENT.read_text())
    s.CONTRACT = pin["contract"]
    s.LOG = s.ROOT / "artifacts" / f"rehearsal-run-{time.strftime('%Y%m%d-%H%M%S')}.jsonl"
    print(f"rehearsal instance {s.CONTRACT}; owner {owner}; log {s.LOG.name}")

    p = poll("the owner's proposal on the agreed terms (signature 1 of 4)", lambda: owner_proposal(owner))
    pid = p["id"]
    if not p["locked"]:
        for seat, who in ((0, "ben"), (2, "chi")):
            if not (p["approvals"][seat] and p["members"][seat]["address"] == s.ADDR[who]):
                s.execute(f"{who} approves proposal {pid}", who, {"approve": {"proposal": pid, "digest": p["digest"]}})
        p = poll("the owner's approval (signature 2 of 4)", lambda: (lambda q: q if q["approvals"][1] or q["locked"] else None)(s.smart({"proposal": {"id": pid}})["proposal"]))
        if not p["locked"]:
            s.execute(f"ben locks proposal {pid} as circle {pid}", "ben", {"lock": {"proposal": pid}})
    drive(pid)

    for who in ("ben", "chi"):
        did = s.smart({"identity": {"address": s.ADDR[who]}})["did"]
        if s.smart({"account": {"did": did}})["claimable"] != "0":
            s.execute(f"{who} withdraws", who, {"withdraw": {}})
    did = s.smart({"identity": {"address": owner}})["did"]
    if s.smart({"account": {"did": did}})["claimable"] != "0":
        poll("the owner's withdrawal (signature 4 of 4)", lambda: s.smart({"account": {"did": did}})["claimable"] == "0", limit=7200)
    print("custody", s.smart({"custody": {}}))
    print(f"log written to {s.LOG}")


if __name__ == "__main__":
    if sys.argv[1:2] == ["deploy"]:
        deploy()
    elif sys.argv[1:2] == ["run"] and len(sys.argv) == 3:
        run(sys.argv[2])
    else:
        sys.exit(__doc__)
