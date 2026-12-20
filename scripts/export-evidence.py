"""Turns the latest testnet run log into the story list the proof page re-fetches from chain."""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
runs = sorted((ROOT / "artifacts").glob("testnet-run-*.jsonl"))
log = Path(sys.argv[1]) if len(sys.argv) > 1 else runs[-1]
KEY = ("refused", "draws 6", "revised Y", "latches", "exits", "stale")
REASON = re.compile(r"message index: \d+: (.*?): execute wasm contract failed")
HUMAN = {
    "X round 1 resolve: Ada draws 6": "Circle X, turn 1: Ada receives her agreed 6 early",
    "lock Y asking another 6: refused": "Circle Y asks for another 6 for Ada: refused, her ME ID would pass its cap",
    "lock revised Y for 4 (circle 3)": "Circle Y re-agreed at 4 for Ada: locks, cap now fully used",
    "Y round 1 resolve: Ada refused": "Circle Y settles but withholds Ada's 4: she is overdue in circle X",
    "X round 2 resolve: miss latches savings-only": "Circle X, turn 2: Ada missed Ben's repayment; the circle turns savings-only",
    "Eli exits X with his 20": "Eli takes back his 20, which was never advanced",
    "retry with stale balance: refused": "Ada retries a repayment with an outdated balance: refused; the duplicate payment is rejected",
    "a wallet with no ME ID proposes: refused": "A wallet with no ME ID tries to start a circle: refused",
}
story = []
for line in log.read_text().splitlines():
    r = json.loads(line)
    refused = r["code"] != 0
    reason = REASON.search(r["raw_log"]) if refused else None
    step = {
        "label": HUMAN.get(r["label"], r["label"]),
        "txhash": r["txhash"],
        "height": r["height"],
        "time": r["time"],
        "signer": r["address"],
        "msg": r["msg"],
        "funds": str(r["funds_umec"]),
        "fee": sum(int(c["amount"]) for c in r["fee"] if c["denom"] == "umec"),
        "expect": "refused" if refused else "ok",
        "wasm": r["wasm"],
        "key": any(k in r["label"] for k in KEY),
    }
    if r["label"].startswith("approve"):
        step["approval"] = True
    if refused:
        step["reason"] = reason.group(1) if reason else r["raw_log"]
    story.append(step)
(ROOT / "app/src/evidence.json").write_text(json.dumps(story, indent=2) + "\n")
print(f"{len(story)} steps from {log.name}")
