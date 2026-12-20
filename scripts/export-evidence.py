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
    "a wallet with no ME ID proposes: refused": "A wallet with no ME ID tries to propose a circle: refused",
    "X round 1 resolve: Ada draws 6": "Circle 1, turn 1 settles: Ada is advanced her agreed 6",
    "lock Y asking another 6: refused": "Proposal 2 cannot lock: Ada's 6 in use plus 6 more would pass her cap of 10",
    "lock revised Y for 4 (circle 3)": "Proposal 3, approved in advance with Ada at 4, locks as Circle 3: her cap is now fully used",
    "Y round 1 resolve: Ada refused": "Circle 3 settles and releases 0: Ada's 4 is withheld because she is overdue in Circle 1",
    "X round 2 resolve: miss latches savings-only": "Circle 1, turn 2 settles: Ada's missed repayment to Ben is recorded and the circle becomes savings-only",
    "Eli exits X with his 20": "Eli exits Circle 1: his 20, never advanced, is credited back to him",
    "Eli withdraws": "Eli withdraws his 20",
    "retry with stale balance: refused": "A repeat payment naming the old balance is refused: only 1 is still owed",
}
CIRCLE = {"X": "Circle 1", "Y": "Circle 3"}


def human(label: str) -> str:
    if label in HUMAN:
        return HUMAN[label]
    m = re.match(r"approve p(\d+) by (\w+)$", label)
    if m:
        return f"{m[2].title()} approves the exact terms of proposal {m[1]}"
    m = re.match(r"([XY]) round (\d+) deposit (\w+)$", label)
    if m:
        return f"{CIRCLE[m[1]]}, turn {m[2]}: {m[3].title()} saves 10"
    m = re.match(r"lock X \(circle 1\)$", label)
    if m:
        return "Proposal 1 locks as Circle 1 after all five approved"
    return label


story = []
proposals = 0
for line in log.read_text().splitlines():
    r = json.loads(line)
    refused = r["code"] != 0
    reason = REASON.search(r["raw_log"]) if refused else None
    label = human(r["label"])
    if r["label"].startswith("propose") and not refused:
        proposals += 1
        limits = ", ".join(str(v) for v in json.loads(r["label"].split(" ", 2)[2]))
        label = f"Proposal {proposals}: Ada, Ben, Chi, Dara and Eli, limits {limits}"
    step = {
        "label": label,
        "txhash": r["txhash"],
        "height": r["height"],
        "time": r["time"],
        "signer": r["address"],
        "msg": r["msg"],
        "funds": str(r["funds_umec"]),
        "fee": sum(int(c["amount"]) for c in r["fee"] if c["denom"] == "umec"),
        "expect": "refused" if refused else "ok",
        "code": r["code"],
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
