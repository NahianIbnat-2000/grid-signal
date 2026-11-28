"""Enforce the 30-day rule on stored comment text.

YouTube Developer Policies III.E.4: non-authorized API data must be deleted
or refreshed within 30 days. Two modes:

  purge   - drop text older than 30 days, keep id + timestamps + derived labels
  refresh - re-fetch by ID; comments YouTube no longer returns are deleted
            locally (and logged, so missingness can be reported)

Run one of them at least weekly (see .github/workflows/refresh.yml, to add).
"""
from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd

from . import store
from .preprocess import dedup_key
from .quota import QuotaTracker
from .schemas import TEXT_RETENTION_DAYS, utcnow


def purge(texts: pd.DataFrame, now: datetime | None = None) -> tuple[pd.DataFrame, int]:
    if texts.empty:
        return texts, 0
    now = now or utcnow()
    cutoff = now - timedelta(days=TEXT_RETENTION_DAYS)
    collected = pd.to_datetime(texts["collected_at"], utc=True)
    expired = (collected < cutoff) & texts["text"].notna()
    out = texts.copy()
    out.loc[expired, "text"] = None
    return out, int(expired.sum())


def purge_titles(sources: pd.DataFrame, now: datetime | None = None) -> tuple[pd.DataFrame, int]:
    """Video titles are API data too (30-day rule). They are only needed when videos are
    selected; video_type and gp_key keep what analysis needs. Clear titles older than 30 days."""
    if sources.empty or "title" not in sources:
        return sources, 0
    now = now or utcnow()
    old = pd.to_datetime(sources["collected_at"], utc=True) < now - timedelta(days=TEXT_RETENTION_DAYS)
    expired = old & sources["title"].notna()
    out = sources.copy()
    out.loc[expired, "title"] = None
    return out, int(expired.sum())


def stale_ids(before: pd.DataFrame, after: pd.DataFrame, deleted: pd.DataFrame) -> set[str]:
    """Comments whose derived scores must be dropped: deleted ones, and ones whose
    text changed (edited on YouTube), so the next model run re-scores them."""
    old = before.set_index("record_id")["text_hash"]
    new = after.set_index("record_id")["text_hash"]
    common = old.index.intersection(new.index)
    edited = common[(old.loc[common] != new.loc[common]).to_numpy()]
    return set(deleted["record_id"]) | set(edited)


def apply_refresh(texts: pd.DataFrame, fetched: list[dict], now: datetime | None = None
                  ) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Pure function: merge a refresh response into the store.

    Returns (updated_texts, deletion_log).
    """
    now = now or utcnow()
    by_id = {c["id"]: c["snippet"] for c in fetched}
    alive = texts["record_id"].isin(by_id)
    deleted = texts.loc[~alive, ["record_id", "video_id", "published_at"]].copy()
    deleted["detected_deleted_at"] = now
    kept = texts.loc[alive].copy()
    for idx, rid in kept["record_id"].items():
        sn = by_id[rid]
        txt = sn.get("textOriginal") or sn.get("textDisplay") or ""
        kept.at[idx, "text"] = txt
        kept.at[idx, "text_hash"] = dedup_key(txt)
        kept.at[idx, "like_count"] = int(sn.get("likeCount", 0))
        kept.at[idx, "collected_at"] = now  # refresh restarts the 30-day clock
    return kept.reset_index(drop=True), deleted.reset_index(drop=True)


def refresh(ids_limit: int | None = None) -> dict:
    from .youtube_client import YouTubeClient

    texts = store.load("texts")
    if texts.empty:
        return {"refreshed": 0}
    target = texts if ids_limit is None else texts.head(ids_limit)
    yt = YouTubeClient(QuotaTracker(Path("data/restricted/quota_state.json")))
    fetched = yt.comments_by_id(target["record_id"].tolist())
    updated, deleted = apply_refresh(target, fetched)
    rest = texts[~texts["record_id"].isin(target["record_id"])]
    store.save("texts", pd.concat([rest, updated], ignore_index=True))
    if not deleted.empty:
        store.upsert("deletion_log", deleted, key="record_id")
    # Derived rows for deleted or edited comments must go too (re-scored on the next model run).
    stale = stale_ids(target, updated, deleted)
    for name in ("analysis", "target_analysis"):
        tab = store.load(name)
        if not tab.empty and stale:
            store.save(name, tab[~tab["record_id"].isin(stale)])
    return {"refreshed": len(updated), "deleted": len(deleted), "derived_rows_dropped_for": len(stale)}


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["purge", "refresh"])
    a = ap.parse_args()
    src, n_titles = purge_titles(store.load("sources"))
    if n_titles:
        store.save("sources", src)
        print({"cleared_video_titles": n_titles})
    if a.mode == "purge":
        df, n = purge(store.load("texts"))
        store.save("texts", df)
        print({"purged_text": n})
    else:
        print(refresh())
