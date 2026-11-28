"""Machine-readable research manifest: one place for every count the site reports.

  python -m analysis.manifest

Writes research/results/research_manifest.json. It separates counts that are
easy to confuse:

  collected   rows ever stored from the API (top-level comments)
  eligible    rows whose text is still held (every unique comment ID; repeated
              identical texts from different commenters, such as "W" or an emoji,
              are separate comments and stay in; they are counted for information)
  labelled    comments in the annotation sample (and per split)
  inferred    comments / driver pairs scored by each model
  published   records behind each public result file
  deleted     comments YouTube no longer returned at a refresh

Counts only: no text, IDs, titles or authors. Synthetic test fixtures never
reach this file (it reads only data/restricted/ and research/results/).
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pandas as pd

from annotation.workbook import ROOT as ANN_ROOT
from pipelines import store
from pipelines.schemas import utcnow

RESULTS = Path("research/results")
PUBLIC = ["sentiment_by_race", "controversy_by_race", "topics", "baselines_dev", "baselines_test",
          "drivers_by_race", "event_study", "targets_dev", "targets_test", "coverage"]


def _date(s: pd.Series) -> str | None:
    s = pd.to_datetime(s, utc=True, errors="coerce").dropna()
    return None if s.empty else s.min().date().isoformat()


def _date_max(s: pd.Series) -> str | None:
    s = pd.to_datetime(s, utc=True, errors="coerce").dropna()
    return None if s.empty else s.max().date().isoformat()


def build(texts: pd.DataFrame, sources: pd.DataFrame, analysis: pd.DataFrame, target: pd.DataFrame,
          labels: pd.DataFrame, meta: pd.DataFrame, deleted: pd.DataFrame) -> dict:
    has_text = texts["text"].notna() if "text" in texts else pd.Series(False, index=texts.index)
    dup = texts["text_hash"].duplicated() if "text_hash" in texts else pd.Series(False, index=texts.index)
    m = {
        "collected": {
            "comments": int(len(texts)), "unique_comment_ids": int(texts["record_id"].nunique()),
            "videos": int(sources["video_id"].nunique()),
            "channels": int(sources["source_id"].nunique()) if "source_id" in sources else None,
            "race_weekends": int(sources["gp_key"].nunique()),
            "videos_by_type": sources["video_type"].value_counts().to_dict(),
            "comments_written_between": [_date(texts["published_at"]), _date_max(texts["published_at"])],
            "videos_uploaded_between": [_date(sources["published_at"]), _date_max(sources["published_at"])],
            "last_collected": _date_max(texts["collected_at"]) if "collected_at" in texts else None,
        },
        "eligible": {"text_held": int(has_text.sum()), "repeated_texts": int((has_text & dup).sum()),
                     "eligible": int(has_text.sum())},
        "deleted_at_refresh": int(len(deleted)),
        "labelled": {"comments": int(len(labels)),
                     "by_split": meta.merge(labels[["record_id"]], on="record_id")["split"].value_counts().to_dict()
                     if not meta.empty else {},
                     "annotator": sorted(labels["annotator"].unique().tolist()) if "annotator" in labels else []},
        "inferred": {
            "comments_by_model": analysis["model"].value_counts().to_dict() if not analysis.empty else {},
            "coverage_of_eligible": (float(analysis[analysis["model"] == analysis["model"].mode()[0]]["record_id"].nunique()
                                           / max(int(has_text.sum()), 1)) if not analysis.empty else None),
            "driver_pairs_by_method": target["method"].value_counts().to_dict() if not target.empty else {},
            "comments_naming_a_driver_or_team": int(target["record_id"].nunique()) if not target.empty else 0,
        },
    }
    return m


def artifact_index() -> dict:
    out = {}
    for name in PUBLIC:
        p = RESULTS / f"{name}.json"
        if not p.exists():
            out[name] = {"present": False}
            continue
        raw = p.read_bytes()
        js = json.loads(raw)
        out[name] = {"present": True, "generated_at": js.get("generated_at"),
                     "sha256_12": hashlib.sha256(raw).hexdigest()[:12]}
    return out


def main() -> None:
    texts, sources = store.load("texts"), store.load("sources")
    labels_p, meta_p = ANN_ROOT / "labels_batch_01.parquet", ANN_ROOT / "batch_01_meta.parquet"
    m = build(texts, sources, store.load("analysis"), store.load("target_analysis"),
              pd.read_parquet(labels_p) if labels_p.exists() else pd.DataFrame(columns=["record_id"]),
              pd.read_parquet(meta_p) if meta_p.exists() else pd.DataFrame(),
              store.load("deletion_log"))
    sent = RESULTS / "sentiment_by_race.json"
    if sent.exists():
        m["published"] = {"comments_in_sentiment_results": int(sum(r["n"] for r in json.loads(sent.read_text())["rows"]))}
    payload = {"generated_at": utcnow().isoformat(), "dataset_version": f"2025-season/collected-{m['collected']['last_collected']}",
               "scope": "Public top-level comments under official Formula 1 YouTube videos about the 2025 season",
               **m, "artifacts": artifact_index(),
               "note": "Counts only. No comment text, IDs, titles or author data."}
    out = RESULTS / "research_manifest.json"
    out.write_text(json.dumps(payload, indent=2, default=str))
    c, e, i = m["collected"], m["eligible"], m["inferred"]
    print(f"collected {c['comments']:,} comments ({c['unique_comment_ids']:,} unique) on {c['videos']} videos, "
          f"{c['channels']} channel(s), {c['race_weekends']} race weekends")
    print(f"comments written {c['comments_written_between'][0]} to {c['comments_written_between'][1]}; last collected {c['last_collected']}")
    print(f"eligible {e['eligible']:,} (of which {e['repeated_texts']:,} repeat another comment's text); "
          f"deleted at refresh {m['deleted_at_refresh']:,}")
    print(f"inferred: {i['comments_by_model']}; coverage of eligible {i['coverage_of_eligible']}")
    print(f"saved {out}")


if __name__ == "__main__":
    main()
