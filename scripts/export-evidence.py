"""Turns the latest testnet run log into the story list the proof page re-fetches from chain."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
runs = sorted((ROOT / "artifacts").glob("testnet-run-*.jsonl"))
log = Path(sys.argv[1]) if len(sys.argv) > 1 else runs[-1]
KEY = ("refused", "draws 6", "revised Y", "latches", "exits", "stale")
HUMAN = {
    "X round 1 resolve: Ada draws 6": "Circle X, turn 1: Ada receives her agreed 6 early",
    "lock Y asking another 6: refused": "Circle Y asks for another 6 for Ada: refused, her ME ID would pass its cap",
    "lock revised Y for 4 (circle 3)": "Circle Y re-agreed at 4 for Ada: locks, cap now fully used",
    "Y round 1 resolve: Ada refused": "Circle Y settles but withholds Ada's 4: she is overdue in circle X",
    "X round 2 resolve: miss latches savings-only": "Circle X, turn 2: Ada missed Ben's repayment; the circle turns savings-only",
    "Eli exits X with his 20": "Eli takes back his 20, which was never advanced",
    "retry with stale balance: refused": "Ada retries a repayment with an outdated balance: refused, nothing charged twice",
}
story = []
for line in log.read_text().splitlines():
    r = json.loads(line)
    if r["label"].startswith("approve"):
        continue
    story.append({
        "label": HUMAN.get(r["label"], r["label"]),
        "txhash": r["txhash"],
        "expect": "ok" if r["code"] == 0 else "refused",
        "key": any(k in r["label"] for k in KEY),
    })
(ROOT / "app/src/evidence.json").write_text(json.dumps(story, indent=2) + "\n")
print(f"{len(story)} steps from {log.name}")
