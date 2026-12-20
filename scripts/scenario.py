"""Runs the Eranos cap-and-default story on the ME Hub public testnet and records every transaction.

Signs with the local med CLI using disposable test keys bound to faucet-issued testnet ME IDs.
Reads results from the public LCD. Writes one JSON line per transaction to artifacts/.
"""
import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MED = os.environ.get("MED", str(ROOT.parent / "localnet/bin/med"))
ENV = {**os.environ, "DYLD_LIBRARY_PATH": str(Path(MED).parent)}
LCD = "https://beta-hub-1317.explorer-testnet.me"
NET = ["--node", "https://beta-hub-26657.explorer-testnet.me:443", "--chain-id", "mechain_400-1"]
KEYS = ["--keyring-backend", "test", "--home", str(ROOT / ".keys/testnet")]
DEPLOY = json.loads((ROOT / "artifacts/testnet-deployment.json").read_text())
CONTRACT = DEPLOY["contract"]
U = 100_000  # one demo unit = 100,000 umec = 0.001 test MEC
C = 10 * U
NAMES = ["ada", "ben", "chi", "dara", "eli"]
LOG = ROOT / "artifacts" / f"testnet-run-{time.strftime('%Y%m%d-%H%M%S')}.jsonl"


def med(*args):
    out = subprocess.run([MED, *args], env=ENV, capture_output=True, text=True)
    if out.returncode != 0:
        raise RuntimeError(out.stderr.strip() or out.stdout.strip())
    return out.stdout.strip()


def addr(name):
    return med("keys", "show", name, "-a", *KEYS)


ADDR = {n: addr(n) for n in NAMES}


def lcd(path):
    with urllib.request.urlopen(LCD + path, timeout=20) as r:
        return json.load(r)


def smart(query):
    import base64
    q = base64.b64encode(json.dumps(query).encode()).decode()
    return lcd(f"/cosmwasm/wasm/v1/contract/{CONTRACT}/smart/{q}")["data"]


def chain_time():
    block = lcd("/cosmos/base/tendermint/v1beta1/blocks/latest")["block"]["header"]
    t = block["time"]
    return int(time.mktime(time.strptime(t[:19], "%Y-%m-%dT%H:%M:%S"))) - time.timezone


def wait_tx(txhash):
    for _ in range(60):
        try:
            return lcd(f"/cosmos/tx/v1beta1/txs/{txhash}")["tx_response"]
        except Exception:
            time.sleep(2)
    raise RuntimeError(f"tx {txhash} not found")


def execute(label, who, msg, amount=0, expect_ok=True):
    """Broadcasts MsgExecuteContract. Expected refusals use fixed gas so they are included on chain."""
    args = ["tx", "wasm", "execute", CONTRACT, json.dumps(msg), "--from", who, *KEYS, *NET, "-y", "-o", "json"]
    if amount:
        args += ["--amount", f"{amount}umec"]
    if expect_ok:
        args += ["--gas", "auto", "--gas-adjustment", "1.5", "--gas-prices", "0.03umec"]
    else:
        args += ["--gas", "1200000", "--gas-prices", "0.03umec"]
    broadcast = json.loads(med(*args).splitlines()[-1])
    if broadcast.get("code", 0) != 0:
        raise RuntimeError(f"{label}: rejected at CheckTx: {broadcast.get('raw_log')}")
    tx = wait_tx(broadcast["txhash"])
    attrs = {}
    for event in tx.get("events", []):
        if event["type"] == "wasm":
            for a in event["attributes"]:
                if a["key"] != "_contract_address":
                    attrs[a["key"]] = a["value"]
    record = {
        "label": label,
        "signer": who,
        "address": ADDR.get(who, who),
        "msg": msg,
        "funds_umec": amount,
        "txhash": tx["txhash"],
        "height": int(tx["height"]),
        "time": tx["timestamp"],
        "code": tx["code"],
        "gas_used": int(tx["gas_used"]),
        "gas_wanted": int(tx["gas_wanted"]),
        "fee": tx["tx"]["auth_info"]["fee"]["amount"],
        "wasm": attrs,
        "raw_log": tx["raw_log"] if tx["code"] else "",
    }
    with LOG.open("a") as f:
        f.write(json.dumps(record) + "\n")
    ok = tx["code"] == 0
    status = "ok " if ok else "REFUSED"
    detail = attrs.get("draw_refused") or (tx["raw_log"][:160] if not ok else "")
    print(f"{status} {label:<38} h={tx['height']} gas={tx['gas_used']} {tx['txhash'][:12]} {detail}")
    if ok != expect_ok:
        raise RuntimeError(f"{label}: expected {'success' if expect_ok else 'refusal'}: {tx['raw_log']}")
    return record


def propose(members, limits, interval):
    r = execute(
        f"propose {'/'.join(members)} {limits}",
        members[0],
        {"propose": {
            "members": [ADDR[m] for m in members],
            "limits": [str(q * U) for q in limits],
            "contribution": str(C),
            "interval_secs": interval,
        }},
    )
    pid = int(r["wasm"]["proposal"])
    digest = r["wasm"]["digest"]
    for m in members:
        execute(f"approve p{pid} by {m}", m, {"approve": {"proposal": pid, "digest": digest}})
    return pid


def wait_until(chain_seconds):
    while chain_time() <= chain_seconds:
        time.sleep(3)


def circle(cid):
    return smart({"circle": {"id": cid}})


def outsider_refused():
    """A wallet with no ME ID cannot start a circle. Funds it with just enough for one fee."""
    try:
        med("keys", "show", "zed", "-a", *KEYS)
    except RuntimeError:
        med("keys", "add", "zed", *KEYS)
    ADDR["zed"] = addr("zed")
    if int(lcd(f"/cosmos/bank/v1beta1/balances/{ADDR['zed']}/by_denom?denom=umec")["balance"]["amount"]) < 50_000:
        # ME Hub enforces a 10,000 umec minimum fee per transaction.
        sent = json.loads(med("tx", "bank", "send", "ada", ADDR["zed"], "100000umec", *KEYS, *NET,
                              "--gas", "200000", "--fees", "12000umec", "-y", "-o", "json").splitlines()[-1])
        if sent.get("code", 0) != 0:
            raise RuntimeError(f"funding zed: {sent.get('raw_log')}")
        wait_tx(sent["txhash"])
    execute("a wallet with no ME ID proposes: refused", "zed", {"propose": {
        "members": [ADDR["zed"], ADDR["ada"], ADDR["ben"]],
        "limits": [str(2 * U)] * 3,
        "contribution": str(C),
        "interval_secs": 150,
    }}, expect_ok=False)


def run():
    interval = 150
    print(f"contract {CONTRACT}, unit {U} umec, contribution {C} umec, log {LOG.name}")
    outsider_refused()
    x = propose(NAMES, [2, 2, 2, 2, 0], interval)
    y = propose(NAMES, [2, 2, 2, 2, 0], interval)
    y2 = propose(NAMES, [1, 1, 1, 1, 1], interval)

    execute(f"lock X (circle {x})", "ada", {"lock": {"proposal": x}})
    for m in NAMES[1:]:
        execute(f"X round 1 deposit {m}", m, {"deposit": {"circle": x, "round": 0}}, C)
    wait_until(circle(x)["circle"]["cutoff"])
    execute("X round 1 resolve: Ada draws 6", "ben", {"resolve": {"circle": x, "round": 0}})
    execute("Ada withdraws her 6", "ada", {"withdraw": {}})

    execute("lock Y asking another 6: refused", "ada", {"lock": {"proposal": y}}, expect_ok=False)
    execute(f"lock revised Y for 4 (circle {y2})", "ada", {"lock": {"proposal": y2}})

    for m in NAMES[2:]:
        execute(f"X round 2 deposit {m}", m, {"deposit": {"circle": x, "round": 1}}, C)
    for m in NAMES[1:]:
        execute(f"Y round 1 deposit {m}", m, {"deposit": {"circle": y2, "round": 0}}, C)
    print("Ada does not repay Ben in X.")
    wait_until(max(circle(x)["circle"]["cutoff"], circle(y2)["circle"]["cutoff"]))
    execute("Y round 1 resolve: Ada refused", "chi", {"resolve": {"circle": y2, "round": 0}})
    execute("X round 2 resolve: miss latches savings-only", "chi", {"resolve": {"circle": x, "round": 1}})
    execute("Ben withdraws his 8", "ben", {"withdraw": {}})
    execute("Eli exits X with his 20", "eli", {"exit": {"circle": x}})
    execute("Eli withdraws", "eli", {"withdraw": {}})
    cure = {"cure": {"circle": x, "debtor": 0, "creditor": 1, "expected_outstanding": str(2 * U)}}
    execute("Ada repays 1 of the 2 she owes Ben", "ada", cure, U)
    execute("retry with stale balance: refused", "ada", cure, U, expect_ok=False)
    execute("Ben withdraws the 1", "ben", {"withdraw": {}})

    for name in NAMES:
        did = smart({"identity": {"address": ADDR[name]}})["did"]
        a = smart({"account": {"did": did}})
        print(f"{name:<5} did={did} used={int(a['used']) // U} blocked={a['blocked']} claimable={int(a['claimable']) // U}")
    print("custody", {k: int(v) // U for k, v in smart({"custody": {}}).items()})
    print(f"log written to {LOG}")


if __name__ == "__main__":
    sys.exit(run())
