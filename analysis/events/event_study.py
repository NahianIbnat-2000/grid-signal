"""Event studies: do race outcomes move how commenters talk about a driver?

  python -m analysis.events.event_study

Needs: target_analysis (models.infer_targets), results_2025.csv
(pipelines.events 2025 --results).

Outcome per driver d, weekend w, stage s:
  net_{dws}   mean of (p_pos - p_neg) over the (comment, d) pairs in that cell,
              using the target-aware model's probabilities
  share_{dws} pairs naming d per 1,000 comments in that stage (attention)

Design 1, within-weekend difference-in-differences (main result).
  Every weekend has a BEFORE stage (comments on qualifying videos posted
  before the race started) and an AFTER stage (comments on race videos
  posted within 7 days of the race). Comments were collected long after the
  season, so the time filter matters: many qualifying-video comments were
  written after the race. For each driver-weekend:
      Delta_{dw} = y_{dw,after} - y_{dw,before}
      Delta_{dw} = a_w + g_d + b * Event_{dw} + e_{dw}
  a_w (weekend fixed effects) absorbs the shift every driver gets from
  qualifying to race videos; g_d (driver fixed effects) absorbs each driver's
  usual qualifying-to-race change. b compares a driver's change on event
  weekends with the same driver's change on other weekends, net of what
  other drivers experienced that weekend.
  Events: DNF, win, podium, positions gained (per 5 places).
  Identifying assumption: without the event, the treated driver's sentiment
  would have changed from qualifying to race like the other drivers'.
  Placebo: the NEXT weekend's DNF/win assigned to this weekend (controlling
  for this weekend's) should have no effect: it has not happened yet.
  Robustness: the same model without driver fixed effects.

Design 2, event time across rounds (DNF only, descriptive persistence).
  Stacked design (Cengiz et al. 2019): for each DNF at round r0, a stack of
  rounds r0-2..r0+2 with the DNF driver and clean controls (drivers with no
  DNF in that window). Regress the race-level net sentiment on event-time x
  treated dummies with stack-driver and stack-round fixed effects; k = -1 is
  the reference.

Weights: driver-weekend cells are weighted by the harmonic mean of the two
stage mention counts; cells with < 5 mentions in either stage are dropped.
Inference: cluster bootstrap over weekends (design 1) / over drivers
(design 2), 999 draws, percentile 95% intervals.

Caveat: model errors in the outcome add noise; if they do not depend on the
event, estimates are attenuated toward zero rather than biased away from it.
Several events and outcomes are tested: read single intervals that barely
exclude zero with care.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

from pipelines import store
from pipelines.schemas import utcnow

RESULTS = Path("research/results")
STAGE = {"qualifying_highlights": "before", "qualifying_reactions": "before",
         "race_highlights": "after", "race_reactions": "after"}
MIN_STAGE = 5
EVENTS = ["dnf", "win", "podium", "gained5"]


# ------------------------------------------------------------------ helpers
def wls(X: np.ndarray, y: np.ndarray, w: np.ndarray) -> np.ndarray:
    sw = np.sqrt(w)
    beta, *_ = np.linalg.lstsq(X * sw[:, None], y * sw, rcond=None)
    return beta


def dummies(codes: np.ndarray, drop_first: bool = True) -> np.ndarray:
    u, inv = np.unique(codes, return_inverse=True)
    D = np.zeros((len(codes), len(u)))
    D[np.arange(len(codes)), inv] = 1.0
    return D[:, 1:] if drop_first else D


def cluster_boot(fn, clusters: np.ndarray, reps: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    uniq = np.unique(clusters)
    by = {c: np.flatnonzero(clusters == c) for c in uniq}
    out = []
    for _ in range(reps):
        ix = np.concatenate([by[c] for c in rng.choice(uniq, len(uniq), replace=True)])
        try:
            out.append(fn(ix))
        except (np.linalg.LinAlgError, ValueError):
            continue
    return np.asarray(out)


def summarise(point: float, draws: np.ndarray) -> dict:
    lo, hi = np.percentile(draws, [2.5, 97.5])
    return {"estimate": float(point), "ci95": [float(lo), float(hi)],
            "share_draws_positive": float(np.mean(draws > 0)), "draws": int(len(draws))}


# ------------------------------------------------------------------ data
AFTER_WINDOW = pd.Timedelta(days=7)


def assign_stage(df: pd.DataFrame) -> pd.Series:
    """Stage of each comment. With timestamps (published_at, race_start_utc):
         before = comment on a qualifying video, posted BEFORE the race started
         after  = comment on a race video, posted within 7 days after the race started
         else   = None (dropped)
    Comments are fetched long after the season, so a qualifying video also holds
    comments written after the race; counting those as "before" would mix the
    outcome into the baseline. Without timestamps, falls back to video type only."""
    st = df["video_type"].map(STAGE)
    if "published_at" not in df or "race_start_utc" not in df:
        return st
    t = pd.to_datetime(df["published_at"], utc=True)
    r0 = pd.to_datetime(df["race_start_utc"], utc=True)
    before = (st == "before") & (t < r0)
    after = (st == "after") & (t >= r0) & (t < r0 + AFTER_WINDOW)
    out = pd.Series(None, index=df.index, dtype=object)
    out[before] = "before"
    out[after] = "after"
    return out


def timing_diagnostics(comments: pd.DataFrame) -> dict | None:
    """How much of each stage's video comments fall inside the stage's time window."""
    if "published_at" not in comments or "race_start_utc" not in comments:
        return None
    c = comments[comments["video_type"].isin(STAGE)].copy()
    t = pd.to_datetime(c["published_at"], utc=True)
    r0 = pd.to_datetime(c["race_start_utc"], utc=True)
    q = c["video_type"].map(STAGE) == "before"
    return {"qualifying_video_comments": int(q.sum()),
            "share_posted_before_race": float((t[q] < r0[q]).mean()),
            "race_video_comments": int((~q).sum()),
            "share_posted_within_7_days": float(((t[~q] >= r0[~q]) & (t[~q] < r0[~q] + AFTER_WINDOW)).mean())}


def stage_panel(pairs: pd.DataFrame, comments: pd.DataFrame) -> pd.DataFrame:
    """pairs: target, gp_key, video_type, p_neg, p_pos [+ published_at, race_start_utc].
    comments: gp_key, video_type [+ published_at, race_start_utc], one row per comment."""
    p = pairs[pairs["video_type"].isin(STAGE)].copy()
    p["stage"] = assign_stage(p)
    p = p[p["stage"].notna()]
    p = p.assign(net=p["p_pos"] - p["p_neg"])
    cell = p.groupby(["target", "gp_key", "stage"]).agg(n=("net", "size"), net=("net", "mean")).reset_index()
    c = comments[comments["video_type"].isin(STAGE)].copy()
    c["stage"] = assign_stage(c)
    c = c[c["stage"].notna()]
    tot = c.groupby(["gp_key", "stage"]).size().rename("comments").reset_index()
    cell = cell.merge(tot, on=["gp_key", "stage"])
    cell["share"] = 1000 * cell["n"] / cell["comments"]
    wide = cell.pivot_table(index=["target", "gp_key"], columns="stage", values=["n", "net", "share"])
    wide.columns = [f"{a}_{b}" for a, b in wide.columns]
    return wide.reset_index()


def add_events(panel: pd.DataFrame, results: pd.DataFrame) -> pd.DataFrame:
    r = results.copy()
    r["gained5"] = r["positions_gained"] / 5.0
    r = r.sort_values(["driver", "round"])
    nxt = r.groupby("driver")[["dnf", "win"]].shift(-1)
    r["next_dnf"], r["next_win"] = nxt["dnf"], nxt["win"]
    keep = ["gp_key", "round", "driver", "dnf", "win", "podium", "gained5", "next_dnf", "next_win"]
    return panel.merge(r[keep].rename(columns={"driver": "target"}), on=["target", "gp_key"], how="inner")


# ------------------------------------------------------------------ design 1
PLACEBO_CONTROL = {"next_dnf": "dnf", "next_win": "win"}


def within_weekend(panel: pd.DataFrame, outcome: str, event: str, reps: int = 999, seed: int = 0,
                   driver_fe: bool = True) -> dict | None:
    """Delta_{dw} = a_w + g_d + b*Event_{dw} (+ this weekend's event, for placebos).

    Driver fixed effects g_d remove each driver's usual qualifying-to-race
    change: some drivers are routinely discussed less kindly after races than
    after qualifying, and DNF-prone drivers are such drivers. Without g_d the
    placebo (next race's DNF) picked this up, so the main spec includes it."""
    ctrl = PLACEBO_CONTROL.get(event)
    d = panel.dropna(subset=[f"{outcome}_before", f"{outcome}_after", event] + ([ctrl] if ctrl else [])).copy()
    d = d[(d["n_before"] >= MIN_STAGE) & (d["n_after"] >= MIN_STAGE)]
    if event == "gained5":
        d = d[d["dnf"] == False]  # noqa: E712  (positions only defined for classified finishers)
    if len(d) < 30 or d[event].astype(float).std() == 0:
        return None
    y = (d[f"{outcome}_after"] - d[f"{outcome}_before"]).to_numpy(float)
    x = d[event].astype(float).to_numpy()
    w = (2 / (1 / d["n_before"] + 1 / d["n_after"])).to_numpy(float)
    wk = d["gp_key"].to_numpy()
    drv = d["target"].to_numpy()
    c = d[ctrl].astype(float).to_numpy() if ctrl else None

    def fit(ix):
        cols = [x[ix]] + ([c[ix]] if c is not None else []) + [dummies(wk[ix], drop_first=False)]
        if driver_fe:
            cols.append(dummies(drv[ix]))
        return wls(np.column_stack(cols), y[ix], w[ix])[0]

    point = fit(np.arange(len(d)))
    out = summarise(point, cluster_boot(fit, wk, reps, seed))
    out.update({"n_driver_weekends": int(len(d)), "n_treated": int((x != 0).sum()) if event != "gained5" else None,
                "weekends": int(len(np.unique(wk))), "driver_fe": driver_fe, "controls": [ctrl] if ctrl else []})
    if event in ("dnf", "win", "podium"):
        tr = d[d[event].astype(bool)]
        out["mean_change_treated"] = float(np.average(y[d[event].astype(bool).to_numpy()],
                                                      weights=w[d[event].astype(bool).to_numpy()])) if len(tr) else None
        out["mean_change_others"] = float(np.average(y[~d[event].astype(bool).to_numpy()],
                                                     weights=w[~d[event].astype(bool).to_numpy()]))
    return out


# ------------------------------------------------------------------ design 2
def race_panel(pairs: pd.DataFrame, results: pd.DataFrame) -> pd.DataFrame:
    p = pairs.assign(net=pairs["p_pos"] - pairs["p_neg"])
    g = p.groupby(["target", "gp_key"]).agg(n=("net", "size"), net=("net", "mean")).reset_index()
    r = results[["gp_key", "round", "driver", "dnf"]].rename(columns={"driver": "target"})
    return r.merge(g, on=["target", "gp_key"], how="left")


def stacked_event_time(rp: pd.DataFrame, window: int = 2, reps: int = 999, seed: int = 1) -> dict | None:
    rp = rp.copy()
    dnf_rounds = rp[rp["dnf"].astype(bool)].groupby("target")["round"].apply(set).to_dict()
    stacks = []
    for s, (drv, r0) in enumerate(sorted((d, r) for d, rs in dnf_rounds.items() for r in rs)):
        lo, hi = r0 - window, r0 + window
        if any(lo <= r <= hi and r != r0 for r in dnf_rounds[drv]):
            continue                                    # another DNF inside the window: not clean
        clean = [d for d in rp["target"].unique()
                 if d != drv and not any(lo <= r <= hi for r in dnf_rounds.get(d, set()))]
        sub = rp[rp["round"].between(lo, hi) & rp["target"].isin(clean + [drv])].copy()
        if sub[sub["target"] == drv]["round"].nunique() < 2 * window + 1:
            continue
        sub["stack"], sub["treated"], sub["k"] = s, (sub["target"] == drv), sub["round"] - r0
        stacks.append(sub)
    if len(stacks) < 5:
        return None
    st = pd.concat(stacks, ignore_index=True)
    st = st[st["n"].fillna(0) >= MIN_STAGE].reset_index(drop=True)
    ks = [k for k in range(-window, window + 1) if k != -1]
    X_ev = np.column_stack([((st["k"] == k) & st["treated"]).to_numpy(float) for k in ks])
    sd = (st["stack"].astype(str) + "|" + st["target"]).to_numpy()
    sr = (st["stack"].astype(str) + "|" + st["round"].astype(str)).to_numpy()
    y, w, drv = st["net"].to_numpy(float), st["n"].to_numpy(float), st["target"].to_numpy()

    def fit(ix):
        X = np.column_stack([X_ev[ix], dummies(sd[ix], drop_first=False), dummies(sr[ix])])
        return wls(X, y[ix], w[ix])[:len(ks)]

    point = fit(np.arange(len(st)))
    draws = cluster_boot(fit, drv, reps, seed)
    coefs = [{"k": -1, "estimate": 0.0, "ci95": [0.0, 0.0], "reference": True}]
    for j, k in enumerate(ks):
        coefs.append({"k": k, **summarise(point[j], draws[:, j])})
    return {"window": window, "stacks": int(st["stack"].nunique()), "rows": int(len(st)),
            "coefficients": sorted(coefs, key=lambda c: c["k"])}


# ------------------------------------------------------------------ main
def run(pairs: pd.DataFrame, comments: pd.DataFrame, results: pd.DataFrame, reps: int = 999) -> dict:
    panel = add_events(stage_panel(pairs, comments), results)
    d1 = {}
    for outcome in ("net", "share"):
        for i, ev in enumerate(EVENTS):
            r = within_weekend(panel, outcome, ev, reps, seed=i)
            if r:
                d1[f"{outcome}|{ev}"] = {"outcome": outcome, "event": ev, **r}
        for i, ev in enumerate(["next_dnf", "next_win"]):
            r = within_weekend(panel, outcome, ev, reps, seed=100 + i)
            if r:
                d1[f"{outcome}|{ev}"] = {"outcome": outcome, "event": ev, "placebo": True, **r}
    robust = {}
    for i, ev in enumerate(["dnf", "next_dnf"]):
        r = within_weekend(panel, "net", ev, reps, seed=200 + i, driver_fe=False)
        if r:
            robust[f"net|{ev}|no_driver_fe"] = {"outcome": "net", "event": ev, "placebo": ev.startswith("next"), **r}
    d2 = stacked_event_time(race_panel(pairs, results), reps=reps)
    return {"within_weekend": d1, "robustness_no_driver_fe": robust, "event_time_dnf": d2}


def main() -> None:
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--reps", type=int, default=999)
    a = ap.parse_args()
    dev = json.loads((RESULTS / "targets_dev.json").read_text())
    method = dev["chosen_method"]
    ta = store.load("target_analysis")
    ta = ta[ta["method"] == method]
    src = store.load("sources")[["video_id", "video_type", "gp_key"]]
    txt = store.load("texts")
    txt = txt[[c for c in ("record_id", "video_id", "published_at") if c in txt]]
    cal_csv = Path("data/processed/calendar_2025.csv")
    if cal_csv.exists():
        src = src.merge(pd.read_csv(cal_csv)[["gp_key", "race_start_utc"]], on="gp_key", how="left")
    else:
        print("WARNING: no calendar file; stages fall back to video type only (run `python -m pipelines.events 2025`)")
    pairs = ta.merge(txt, on="record_id").merge(src, on="video_id")
    comments = txt.merge(src, on="video_id")
    res_csv = Path("data/processed/results_2025.csv")
    if not res_csv.exists():
        raise SystemExit("run `python -m pipelines.events 2025 --results` first")
    results = pd.read_csv(res_csv)
    timing = timing_diagnostics(comments)
    est = run(pairs, comments, results, reps=a.reps)
    est["timing"] = timing
    est["stage_rule"] = ("before = qualifying-video comments posted before race start; "
                         "after = race-video comments posted within 7 days of race start")
    payload = {"generated_at": utcnow().isoformat(), "method": method,
               "design": __doc__, "min_mentions_per_stage": MIN_STAGE,
               "results_source": "Race results: Jolpica-F1, CC BY-NC-SA 4.0",
               "note": "Aggregates only. Effects are on comments under official F1 videos, not on all fans.",
               **est}
    out = RESULTS / "event_study.json"
    out.write_text(json.dumps(payload, indent=2))
    if timing:
        print(f"timing: {timing['share_posted_before_race']:.0%} of qualifying-video comments were posted before the race; "
              f"{timing['share_posted_within_7_days']:.0%} of race-video comments within 7 days of it")
    print("Within-weekend DiD (change from qualifying to race videos, treated vs other drivers):")
    for k, r in est["within_weekend"].items():
        lo, hi = r["ci95"]
        tag = "  (placebo)" if r.get("placebo") else ""
        print(f"  {k:18s} {r['estimate']:+.3f}  [{lo:+.3f}, {hi:+.3f}]  n={r['n_driver_weekends']}{tag}")
    print("Robustness, without driver fixed effects:")
    for k, r in est["robustness_no_driver_fe"].items():
        print(f"  {k:28s} {r['estimate']:+.3f}  [{r['ci95'][0]:+.3f}, {r['ci95'][1]:+.3f}]")
    if est["event_time_dnf"]:
        print(f"Event time around a DNF ({est['event_time_dnf']['stacks']} clean DNFs):")
        for c in est["event_time_dnf"]["coefficients"]:
            print(f"  k={c['k']:+d}  {c['estimate']:+.3f}  [{c['ci95'][0]:+.3f}, {c['ci95'][1]:+.3f}]")
    else:
        print("Event time: too few clean DNFs")
    print(f"saved {out}")


if __name__ == "__main__":
    main()
