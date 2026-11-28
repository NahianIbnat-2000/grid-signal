"""Driver Storylines: target-aware sentiment per driver (and team) per race.

  python -m pipelines.events 2025 --results     # once: race results from Jolpica
  python -m analysis.drivers.storylines

Unit: a (comment, driver) pair found by models/entities.py and scored with the
target-aware method chosen on DEV (models/run_targets.py). All video types of a
race weekend are pooled.

No correction: shares are the model's own labels (classify and count).
The race-level correction cannot be reused here. The labelled targets only
cover comments that JUDGE a driver (91% positive or negative), while most
mentions in the corpus are neutral asides; error rates from the first group
pushed every neutral mention into positive or negative and produced corner
solutions (e.g. Williams 100% positive). Intervals therefore show sampling
uncertainty only, not model error; levels are best compared between drivers
measured by the same model, not read as true shares.

Suppression: a driver-race cell with fewer than MIN_CELL mentions is not
published. Output research/results/drivers_by_race.json: counts and shares
only, no text, no comment IDs.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

from annotation.workbook import ROOT as ANN_ROOT
from models.entities import KIND
from pipelines import store
from pipelines.export import MIN_CELL, check_columns
from pipelines.schemas import utcnow

from ..sentiment.quantify import LABELS, shares

RESULTS = Path("research/results")


def calibration_pairs() -> tuple[pd.DataFrame, str, list[str]]:
    dev = json.loads((RESULTS / "targets_dev.json").read_text())
    method = dev["chosen_method"]
    parts, used = [], []
    for split in ("dev", "test"):
        p = ANN_ROOT / f"target_preds_{split}.parquet"
        if p.exists():
            parts.append(pd.read_parquet(p))
            used.append(split)
    cal = pd.concat(parts, ignore_index=True)
    meta = pd.read_parquet(ANN_ROOT / "batch_01_meta.parquet")[["record_id", "weight"]]
    cal = cal.merge(meta, on="record_id", how="left")
    cal["weight"] = cal["weight"].fillna(1.0)
    cal["pred"] = cal[f"pred_{method}"]
    return cal, method, used


def cell_estimate(pred: np.ndarray, cal: pd.DataFrame | None = None, reps: int = 0, seed: int = 0) -> dict:
    """Model shares with a normal-approximation 95% interval for net = pos - neg.
    (cal, reps, seed kept for signature compatibility; no correction is applied.)"""
    raw = shares(pred)
    n = len(pred)
    net = raw[2] - raw[0]
    se = np.sqrt(max(raw[2] + raw[0] - net ** 2, 0.0) / max(n, 1))
    return {"n": int(n),
            "raw_negative": float(raw[0]), "raw_neutral": float(raw[1]), "raw_positive": float(raw[2]),
            "negative": float(raw[0]), "neutral": float(raw[1]), "positive": float(raw[2]),
            "net": float(net), "net_lo": float(max(-1, net - 1.96 * se)), "net_hi": float(min(1, net + 1.96 * se))}


def build(pairs: pd.DataFrame, cal: pd.DataFrame, comments_per_race: pd.Series, reps: int = 300) -> tuple:
    """pairs: target, gp_key, label. Returns (by_race, season) frames."""
    rows = []
    for i, ((t, gp), g) in enumerate(pairs.groupby(["target", "gp_key"])):
        if len(g) < MIN_CELL:
            continue
        r = cell_estimate(g["label"].to_numpy(), cal, reps, seed=i)
        r.update({"target": t, "kind": KIND.get(t, "other"), "gp_key": gp,
                  "share_of_comments": float(len(g) / comments_per_race.get(gp, np.nan))})
        rows.append(r)
    by_race = pd.DataFrame(rows)

    season = []
    for i, (t, g) in enumerate(pairs.groupby("target")):
        if len(g) < MIN_CELL:
            continue
        r = cell_estimate(g["label"].to_numpy(), cal, reps, seed=10_000 + i)
        r.update({"target": t, "kind": KIND.get(t, "other"),
                  "races_published": int((by_race["target"] == t).sum()) if len(by_race) else 0})
        season.append(r)
    season = pd.DataFrame(season).sort_values("n", ascending=False).reset_index(drop=True)
    return by_race, season


def main() -> None:
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--reps", type=int, default=300)
    a = ap.parse_args()

    cal, method, used = calibration_pairs()
    ta = store.load("target_analysis")
    if ta.empty:
        raise SystemExit("run `python -m models.infer_targets` first")
    ta = ta[ta["method"] == method]
    src = store.load("sources")[["video_id", "video_type", "gp_key"]]
    txt = store.load("texts")[["record_id", "video_id"]]
    df = ta.merge(txt, on="record_id").merge(src, on="video_id")
    comments_per_race = txt.merge(src, on="video_id").groupby("gp_key").size()

    by_race, season = build(df, cal, comments_per_race, reps=a.reps)

    cal_csv = Path("data/processed/calendar_2025.csv")
    if cal_csv.exists():
        c = pd.read_csv(cal_csv)[["gp_key", "round", "race_name"]]
        by_race = by_race.merge(c, on="gp_key", how="left")
    res_csv = Path("data/processed/results_2025.csv")
    results = []
    if res_csv.exists():
        r = pd.read_csv(res_csv)
        results = json.loads(r[["round", "gp_key", "driver", "team", "grid", "position", "position_text",
                                "status", "win", "podium", "dnf", "dsq"]].to_json(orient="records"))
    for f in (by_race, season):
        check_columns(f)

    from sklearn.metrics import f1_score
    payload = {
        "generated_at": utcnow().isoformat(),
        "unit": "(comment, driver/team) pair; a comment naming two drivers counts once for each",
        "method": method,
        "correction": "none: model shares (classify and count); intervals = sampling uncertainty only",
        "why_no_correction": "labelled targets cover only comments that judge a driver (mostly positive/negative); "
                             "their error rates do not transfer to all mentions and produced corner solutions",
        "calibration_macro_f1": float(f1_score(cal["gold"], cal["pred"], labels=LABELS, average="macro", zero_division=0)),
        "calibration_pairs": int(len(cal)), "calibration_splits": used,
        "min_cell_size": MIN_CELL,
        "total_pairs": int(len(df)),
        "note": "Sentiment toward each driver/team estimated by GRID SIGNAL models from comments on official "
                "F1 YouTube videos. Not YouTube data; not a measure of all fans.",
        "results_source": "Race results: Jolpica-F1, CC BY-NC-SA 4.0" if results else None,
        "season": json.loads(season.to_json(orient="records")),
        "by_race": json.loads(by_race.to_json(orient="records")),
        "results": results,
    }
    out = RESULTS / "drivers_by_race.json"
    out.write_text(json.dumps(payload, indent=2))
    pd.set_option("display.width", 200)
    print(f"method '{method}', {len(df)} pairs, {len(by_race)} driver-race cells published (n >= {MIN_CELL})")
    print(season[["target", "kind", "n", "net", "net_lo", "net_hi", "races_published"]]
          .head(25).round(3).to_string(index=False))
    print(f"saved {out}")


if __name__ == "__main__":
    main()
