"""Evaluate target-aware sentiment methods against the labelled targets.

  python -m models.run_targets --split dev              # choose the method
  python -m models.run_targets --split test --final     # once, logged

Needs requirements-dl.txt (transformers, torch). Also reports how well the
rule-based entity linker finds the labelled targets.

Outputs (metrics only, no text):
  research/results/targets_<split>.json
  data/restricted/annotation/target_preds_<split>.parquet  (predictions on the
      labelled pairs; used by analysis.drivers.storylines for the correction)
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from annotation.workbook import ROOT as ANN_ROOT
from pipelines import store
from pipelines.schemas import utcnow

from .entities import KIND, targets
from .evaluate import cluster_bootstrap_ci, paired_difference, point_metrics
from .target_sentiment import METHODS, gold_pairs, score_pairs

RESULTS = Path("research/results")


def linker_scores(df: pd.DataFrame, pairs: pd.DataFrame) -> dict:
    """Recall: share of labelled driver/team targets the linker finds.
    'Precision' is a lower bound: annotators listed at most 3 targets and only
    those the comment talks about, so extra correct mentions count as errors."""
    found = {rid: set(targets(t)) for rid, t in zip(df["record_id"], df["text"])}
    gold = pairs.groupby("record_id")["target"].apply(set).to_dict()
    tp = sum(len(found.get(r, set()) & g) for r, g in gold.items())
    fn = sum(len(g - found.get(r, set())) for r, g in gold.items())
    fp = sum(len(found.get(r, set()) - gold.get(r, set())) for r in found)
    per = {}
    for t in sorted(KIND):
        g = pairs[pairs["target"] == t]
        if len(g):
            per[t] = {"labelled": int(len(g)),
                      "found": int(sum(t in found.get(r, set()) for r in g["record_id"]))}
    return {"recall": tp / max(tp + fn, 1), "precision_lower_bound": tp / max(tp + fp, 1),
            "per_target": per}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", choices=["dev", "test"], required=True)
    ap.add_argument("--final", action="store_true")
    ap.add_argument("--reps", type=int, default=2000)
    a = ap.parse_args()
    if a.split == "test" and not a.final:
        raise SystemExit("test set is for the final run only: add --final (this run will be logged)")

    labels = pd.read_parquet(ANN_ROOT / "labels_batch_01.parquet")
    meta = pd.read_parquet(ANN_ROOT / "batch_01_meta.parquet")[["record_id", "split", "gp_key", "video_type"]]
    texts = store.load("texts")[["record_id", "text"]]
    df = meta.merge(labels, on="record_id").merge(texts, on="record_id")
    df = df[(df["split"] == a.split) & df["text"].notna()]
    pairs = gold_pairs(df, set(KIND)).merge(df[["record_id", "text", "gp_key", "video_type"]], on="record_id")
    if len(pairs) < 30:
        raise SystemExit(f"only {len(pairs)} labelled targets in {a.split}")

    from .transformer_models import MODEL_INFO, HFAspectSentiment, default_models
    rob = next(m for m in default_models() if m.name == "roberta_twitter")
    absa = HFAspectSentiment()
    preds, info = {}, {}
    for method in METHODS:
        print(f"scoring {len(pairs)} pairs with '{method}' ...", flush=True)
        res = score_pairs(pairs, method, proba=rob.predict_proba, pair_proba=absa.predict_proba)
        preds[method] = res
        model = absa if method == "absa" else rob
        info[method] = {**MODEL_INFO[model.name], **model.meta}

    y, clusters = pairs["gold"].to_numpy(), pairs["gp_key"].to_numpy()
    results = {}
    for m, res in preds.items():
        p = res["label"].to_numpy()
        r = point_metrics(y, p)
        r["macro_f1_ci95"] = cluster_bootstrap_ci(y, p, clusters, reps=a.reps)
        drivers = pairs["target"].map(KIND).eq("driver").to_numpy()
        r["drivers_only_macro_f1"] = point_metrics(y[drivers], p[drivers])["macro_f1"]
        multi = pairs.groupby("record_id")["target"].transform("size").gt(1).to_numpy()
        r["multi_target_comments"] = {"n": int(multi.sum()),
                                      "macro_f1": point_metrics(y[multi], p[multi])["macro_f1"] if multi.any() else None}
        results[m] = {**info[m], **r}
    comparisons = {f"{m} - comment": paired_difference(y, preds[m]["label"], preds["comment"]["label"],
                                                       clusters, reps=a.reps)
                   for m in METHODS if m != "comment"}

    chosen = None
    if a.split == "dev":
        chosen = max(METHODS, key=lambda m: results[m]["macro_f1"])
    else:
        dev = RESULTS / "targets_dev.json"
        chosen = json.loads(dev.read_text())["chosen_method"] if dev.exists() else None

    out = {"split": a.split, "generated_at": utcnow().isoformat(),
           "pairs": int(len(pairs)), "comments": int(pairs["record_id"].nunique()),
           "races": int(len(np.unique(clusters))), "bootstrap": f"cluster by race, {a.reps} reps",
           "gold_labels_by": sorted(labels["annotator"].unique()) if "annotator" in labels else ["human"],
           "gold_distribution": pairs["gold"].value_counts().to_dict(),
           "chosen_method": chosen, "chosen_on": "dev macro-F1",
           "linker": linker_scores(df, pairs), "methods": results, "comparisons": comparisons,
           "note": "Target sentiment estimated by GRID SIGNAL; metrics only, no comment text."}
    RESULTS.mkdir(parents=True, exist_ok=True)
    path = RESULTS / f"targets_{a.split}.json"
    path.write_text(json.dumps(out, indent=2))

    keep = pairs[["record_id", "target", "gold", "gp_key", "video_type"]].copy()
    for m, res in preds.items():
        keep[f"pred_{m}"] = res["label"].to_numpy()
    keep.to_parquet(ANN_ROOT / f"target_preds_{a.split}.parquet", index=False)
    if a.split == "test":
        with (RESULTS / "test_runs.log").open("a") as fh:
            fh.write(f"{out['generated_at']}\ttargets\tn={len(pairs)}\n")

    lk = out["linker"]
    print(f"\n{a.split}: {len(pairs)} labelled targets in {out['comments']} comments, {out['races']} races")
    print(f"entity linker: recall {lk['recall']:.2f}, precision (lower bound) {lk['precision_lower_bound']:.2f}")
    print(f"{'method':10s} {'macroF1':>8s} {'95% CI':>17s} {'acc':>6s} {'multi-target F1':>16s}")
    for m, r in results.items():
        lo, hi = r["macro_f1_ci95"]
        mt = r["multi_target_comments"]["macro_f1"]
        print(f"{m:10s} {r['macro_f1']:8.3f}   [{lo:.3f}, {hi:.3f}] {r['accuracy']:6.3f} "
              f"{(f'{mt:.3f}' if mt is not None else '-'):>16s}")
    for k, c in comparisons.items():
        print(f"{k:18s} diff {c['diff']:+.3f}  CI [{c['ci95'][0]:+.3f}, {c['ci95'][1]:+.3f}]")
    print(f"chosen method: {chosen}")
    print(f"saved {path}")


if __name__ == "__main__":
    main()
