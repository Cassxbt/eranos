"""Fills README placeholders from the deployment record and the latest testnet run log."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
dep = json.loads((ROOT / "artifacts/testnet-deployment.json").read_text())
log = sorted((ROOT / "artifacts").glob("testnet-run-*.jsonl"))[-1]
# Step names come from the exported evidence, so the README reads exactly like the app.
labels = {s["txhash"]: s["label"] for s in json.loads((ROOT / "app/src/evidence.json").read_text())}
LCD = "https://www.explorer-testnet.me/en-US/transactions/"
rows = ["| # | Step | Result | Gas | Transaction |", "|---|---|---|---|---|"]
n = 0
for line in log.read_text().splitlines():
    r = json.loads(line)
    if r["label"].startswith(("approve", "propose")):
        continue
    n += 1
    if r["code"]:
        result = "**refused**: " + r["raw_log"].split("message index: 0: ")[-1].split(": execute wasm")[0]
    else:
        w = r["wasm"]
        result = "included"
        if w.get("action") == "resolve":
            result += f" · credited {int(w['credited']) // 100000}, advanced {int(w['drawn']) // 100000}"
            if w.get("draw_refused"):
                result += f" · **advance withheld**: {w['draw_refused']}"
            if w.get("missed"):
                result += " · **missed repayment → savings-only**"
        elif w.get("action") in ("withdraw", "exit", "cure"):
            result += f" · {int(w['amount']) // 100000} {'unit' if int(w['amount']) == 100000 else 'units'}"
    rows.append(f"| {n} | {labels.get(r['txhash'], r['label'])} | {result} | {r['gas_used']:,} | [`{r['txhash'][:10]}…`]({LCD}{r['txhash']}) |")
readme = (ROOT / "README.md").read_text()
readme = readme.replace("CONTRACT_ADDRESS", dep["contract"]).replace("CODE_ID", str(dep["code_id"]))
import re
readme = re.sub(r"<!-- story:start -->.*?<!-- story:end -->", "<!-- story:start -->\nSTORY_TABLE\n<!-- story:end -->", readme, flags=re.S)
readme = re.sub(r"contract `me1[a-z0-9]+`, code `?\d+`?", "contract `CONTRACT_ADDRESS`, code `CODE_ID`", readme)
readme = readme.replace("CONTRACT_ADDRESS", dep["contract"]).replace("CODE_ID", str(dep["code_id"]))
readme = readme.replace("STORY_TABLE", "One unit is 100,000 umec (0.001 test MEC); contribution C = 10 units, cap = 10 units. Proposals and the 15 approvals are in the run log.\n\n" + "\n".join(rows))
(ROOT / "README.md").write_text(readme)
print(f"filled from {log.name}: {n} steps")
