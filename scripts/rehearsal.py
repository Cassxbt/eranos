"""Rehearsal: a real member signs from Keplr in the middle seat of a fresh instance of code 216.

Seats are [ben, owner, chi] with limits [2, 0, 2] units, 10 units a turn, 150-second turns. The owner signs
four transactions in the browser (propose, approve, deposit, withdraw); this script signs everything else
with the disposable test keys and records every transaction.

  python3 scripts/rehearsal.py deploy            instantiate code 216 again, no admin, same settings
  python3 scripts/rehearsal.py run <owner>       approve, lock, deposit, settle and repay around the owner
"""
import json
import sys
import time

import scenario as s

U, C = s.U, s.C
INTERVAL = 150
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


def owner_proposal(owner):
    """The first proposal on this instance, held to exactly the agreed terms."""
    p = s.smart({"proposal": {"id": 1}})["proposal"]
    want = {"members": [s.ADDR["ben"], owner, s.ADDR["chi"]], "limits": [str(x) for x in LIMITS], "contribution": str(C), "interval_secs": INTERVAL}
    got = {"members": [m["address"] for m in p["members"]], "limits": p["limits"], "contribution": p["contribution"], "interval_secs": p["interval_secs"]}
    if got != want or p["proposer"] != owner:
        sys.exit(f"proposal 1 is not the agreed one, stopping without approving.\n want {want} proposed by {owner}\n got  {got} proposed by {p['proposer']}")
    return p


def run(owner):
    pin = json.loads(DEPLOYMENT.read_text())
    s.CONTRACT = pin["contract"]
    s.LOG = s.ROOT / "artifacts" / f"rehearsal-run-{time.strftime('%Y%m%d-%H%M%S')}.jsonl"
    print(f"rehearsal instance {s.CONTRACT}; owner {owner}; log {s.LOG.name}")

    p = poll("the owner's proposal (signature 1 of 4)", lambda: owner_proposal(owner))
    for who in ("ben", "chi"):
        s.execute(f"{who} approves proposal 1", who, {"approve": {"proposal": 1, "digest": p["digest"]}})
    poll("the owner's approval (signature 2 of 4)", lambda: s.smart({"proposal": {"id": 1}})["proposal"]["approvals"][1])

    s.execute("ben locks proposal 1 as circle 1", "ben", {"lock": {"proposal": 1}})
    s.execute("chi deposits, turn 1", "chi", {"deposit": {"circle": 1, "round": 0}}, C)
    cutoff = s.circle(1)["circle"]["cutoff"]
    print(f"turn 1 closes at chain time {cutoff}: the owner deposits now (signature 3 of 4)")
    s.wait_until(cutoff)
    paid = s.circle(1)["circle"]["seats"][1]["deposited"]
    print("the owner's deposit is in" if paid else "the owner missed turn 1: the circle continues, and the owner will have nothing to withdraw")
    s.execute("settle turn 1: ben draws 2", "chi", {"resolve": {"circle": 1, "round": 0}})

    s.execute("chi deposits, turn 2", "chi", {"deposit": {"circle": 1, "round": 1}}, C)
    s.wait_until(s.circle(1)["circle"]["cutoff"])
    s.execute("settle turn 2: the owner's 10 credited", "ben", {"resolve": {"circle": 1, "round": 1}})
    print("the owner withdraws now (signature 4 of 4)")

    s.execute("ben repays chi 2, turn 3", "ben", {"repay": {"circle": 1, "round": 2, "debtor": 0}}, 2 * U)
    s.wait_until(s.circle(1)["circle"]["cutoff"])
    s.execute("settle turn 3: chi's 18 saved and 2 repaid", "chi", {"resolve": {"circle": 1, "round": 2}})
    s.execute("ben withdraws his 2", "ben", {"withdraw": {}})
    s.execute("chi withdraws her 20", "chi", {"withdraw": {}})

    if paid:
        did = s.smart({"identity": {"address": owner}})["did"]
        poll("the owner's withdrawal", lambda: s.smart({"account": {"did": did}})["claimable"] == "0", limit=7200)
    print("custody", s.smart({"custody": {}}))
    print(f"log written to {s.LOG}")


if __name__ == "__main__":
    if sys.argv[1:2] == ["deploy"]:
        deploy()
    elif sys.argv[1:2] == ["run"] and len(sys.argv) == 3:
        run(sys.argv[2])
    else:
        sys.exit(__doc__)
