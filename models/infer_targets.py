"""Score every (comment, driver/team) pair in the corpus, resumably.

  python -m models.infer_targets                  # method chosen on DEV
  python -m models.infer_targets --limit 2000     # quick trial

Finds mentions with models/entities.py, then scores each pair with the method
chosen in research/results/targets_dev.json. Writes
data/restricted/target_analysis.parquet (pair_id, record_id, target, method,
label, p_neg, p_neu, p_pos). Ctrl+C and re-run continues where it stopped.
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import pandas as pd

from pipelines import store
from pipelines.schemas import utcnow

from .entities import targets
from .target_sentiment import score_pairs


def corpus_pairs(texts: pd.DataFrame) -> pd.DataFrame:
    rows = [(rid, t, txt) for rid, txt in zip(texts["record_id"], texts["text"]) for t in targets(txt)]
    df = pd.DataFrame(rows, columns=["record_id", "target", "text"])
    df["pair_id"] = df["record_id"] + "|" + df["target"]
    return df


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--method", default=None, help="comment | context | absa (default: chosen on dev)")
    ap.add_argument("--chunk", type=int, default=1000)
    ap.add_argument("--limit", type=int, default=None)
    a = ap.parse_args()
    method = a.method
    if method is None:
        dev = Path("research/results/targets_dev.json")
        if not dev.exists():
            raise SystemExit("run `python -m models.run_targets --split dev` first")
        method = json.loads(dev.read_text())["chosen_method"]

    texts = store.load("texts")
    texts = texts[texts["text"].notna()]
    pairs = corpus_pairs(texts)
    print(f"{texts['record_id'].isin(pairs['record_id']).mean():.0%} of comments name a driver or team; "
          f"{len(pairs)} pairs")
    done = store.load("target_analysis")
    if not done.empty:
        done = done[done["method"] == method]
        pairs = pairs[~pairs["pair_id"].isin(done["pair_id"])]
    if a.limit:
        pairs = pairs.head(a.limit)

    from .transformer_models import HFAspectSentiment, default_models
    rob = next(m for m in default_models() if m.name == "roberta_twitter")
    absa = HFAspectSentiment()
    total = len(pairs)
    print(f"{total} pairs to score with '{method}'")
    t0 = time.time()
    for i in range(0, total, a.chunk):
        part = pairs.iloc[i:i + a.chunk].reset_index(drop=True)
        res = score_pairs(part, method, proba=rob.predict_proba, pair_proba=absa.predict_proba)
        out = pd.concat([part[["pair_id", "record_id", "target"]], res], axis=1)
        out["method"] = method
        out["scored_at"] = utcnow()
        store.upsert("target_analysis", out, key="pair_id")
        n = i + len(part)
        rate = n / max(time.time() - t0, 1e-9)
        print(f"  {n}/{total}  ({rate:.1f}/s, ~{(total - n) / max(rate, 1e-9) / 60:.0f} min left)", flush=True)
    print("done")


if __name__ == "__main__":
    main()
