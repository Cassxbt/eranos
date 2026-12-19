"""Turns the latest testnet run log into the story list the proof page re-fetches from chain."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
runs = sorted((ROOT / "artifacts").glob("testnet-run-*.jsonl"))
log = Path(sys.argv[1]) if len(sys.argv) > 1 else runs[-1]
KEY = ("refused", "draws 6", "revised Y", "latches", "exits", "stale")
story = []
for line in log.read_text().splitlines():
    r = json.loads(line)
    if r["label"].startswith("approve"):
        continue
    story.append({
        "label": r["label"],
        "txhash": r["txhash"],
        "expect": "ok" if r["code"] == 0 else "refused",
        "key": any(k in r["label"] for k in KEY),
    })
(ROOT / "app/src/evidence.json").write_text(json.dumps(story, indent=2) + "\n")
print(f"{len(story)} steps from {log.name}")
