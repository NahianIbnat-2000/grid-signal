"""Dataset coverage: how the sample is spread across races, formats and time.

  python -m analysis.coverage

Writes research/results/coverage.json (counts only; no text, titles or IDs):
  per race x video type: comments, days from video upload to collection,
  share of comments written within 7 days of upload, median comment age at
  upload + k days, and share written after the race started.
Visitors use it to judge whether two cells are comparable (a video with
40,000 comments vs one with 400; a video that kept collecting comments for a
year vs one that went quiet after a week).
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

from pipelines import store
from pipelines.schemas import utcnow

RESULTS = Path("research/results")


def build(texts: pd.DataFrame, sources: pd.DataFrame, calendar: pd.DataFrame | None) -> pd.DataFrame:
    """texts: video_id, published_at. sources: video_id, video_type, gp_key, published_at (upload)."""
    s = sources.rename(columns={"published_at": "uploaded_at"})
    d = texts[["video_id", "published_at"]].merge(s[["video_id", "video_type", "gp_key", "uploaded_at"]], on="video_id")
    if calendar is not None:
        d = d.merge(calendar[["gp_key", "race_start_utc"]], on="gp_key", how="left")
    t = pd.to_datetime(d["published_at"], utc=True)
    up = pd.to_datetime(d["uploaded_at"], utc=True)
    d["lag_days"] = (t - up).dt.total_seconds() / 86400
    if "race_start_utc" in d:
        d["after_race"] = t >= pd.to_datetime(d["race_start_utc"], utc=True)
    rows = []
    for (gp, vt), g in d.groupby(["gp_key", "video_type"]):
        r = {"gp_key": gp, "video_type": vt, "comments": int(len(g)),
             "uploaded": pd.to_datetime(g["uploaded_at"].iloc[0], utc=True).date().isoformat(),
             "share_within_7_days": float((g["lag_days"] < 7).mean()),
             "share_within_30_days": float((g["lag_days"] < 30).mean()),
             "median_lag_days": float(np.median(g["lag_days"]))}
        if "after_race" in g:
            r["share_after_race_start"] = float(g["after_race"].mean())
        rows.append(r)
    return pd.DataFrame(rows)


def main() -> None:
    texts = store.load("texts")
    sources = store.load("sources")
    cal_csv = Path("data/processed/calendar_2025.csv")
    cal = pd.read_csv(cal_csv) if cal_csv.exists() else None
    cov = build(texts, sources, cal)
    if cal is not None:
        cov = cov.merge(cal[["gp_key", "round"]], on="gp_key", how="left")
    by_type = cov.groupby("video_type").agg(videos=("comments", "size"), comments=("comments", "sum"),
                                            median_per_video=("comments", "median")).reset_index()
    payload = {"generated_at": utcnow().isoformat(),
               "collected_between": [str(pd.to_datetime(texts["collected_at"], utc=True).min().date()),
                                     str(pd.to_datetime(texts["collected_at"], utc=True).max().date())]
               if "collected_at" in texts else None,
               "comments_total": int(cov["comments"].sum()), "videos": int(len(cov)),
               "note": "Counts of public top-level comments collected via the YouTube Data API. No text, titles or IDs.",
               "by_video_type": json.loads(by_type.to_json(orient="records")),
               "rows": json.loads(cov.sort_values(["round" if "round" in cov else "gp_key", "video_type"]).to_json(orient="records"))}
    out = RESULTS / "coverage.json"
    out.write_text(json.dumps(payload, indent=2))
    print(by_type.to_string(index=False))
    print(f"median share of comments written within 7 days of upload: {cov['share_within_7_days'].median():.0%}")
    if "share_after_race_start" in cov:
        q = cov[cov["video_type"].str.startswith("qualifying")]
        print(f"qualifying videos: median {q['share_after_race_start'].median():.0%} of comments written after the race started")
    print(f"saved {out}")


if __name__ == "__main__":
    main()
