"""Target-aware sentiment: how a comment feels about ONE driver or team.

Whole-comment sentiment is the wrong unit for drivers: "Max drove brilliantly,
Lando threw it away" is one mixed comment but two clear, opposite judgements.
Three methods are compared on the labelled targets (models/run_targets.py):

  comment   whole-comment RoBERTa label copied to every target (the naive
            baseline that Driver Storylines must beat)
  context   RoBERTa on only the sentences/clauses that name the target
            (falls back to the whole comment if the target is not named,
            e.g. only "he")
  absa      aspect-based DeBERTa: the pair (comment, target name)

All three are pretrained models used for inference only.
"""
from __future__ import annotations

from typing import Callable

import numpy as np
import pandas as pd

from .entities import surface_form, target_context

LABELS = ["negative", "neutral", "positive"]
METHODS = ["comment", "context", "absa"]

ProbaFn = Callable[[list[str]], tuple[np.ndarray, list[str]]]
PairProbaFn = Callable[[list[str], list[str]], tuple[np.ndarray, list[str]]]


def _to_frame(p: np.ndarray, cls: list[str]) -> pd.DataFrame:
    out = pd.DataFrame({f"p_{c[:3]}": p[:, i] for i, c in enumerate(cls)})
    for c in ("p_neg", "p_neu", "p_pos"):
        if c not in out:
            out[c] = 0.0
    out["label"] = [cls[k] for k in p.argmax(axis=1)]
    return out[["label", "p_neg", "p_neu", "p_pos"]]


def score_pairs(pairs: pd.DataFrame, method: str, proba: ProbaFn | None = None,
                pair_proba: PairProbaFn | None = None) -> pd.DataFrame:
    """pairs: columns text, target. Returns label + probabilities per row."""
    texts, tg = pairs["text"].tolist(), pairs["target"].tolist()
    if method == "comment":
        uniq = list(dict.fromkeys(texts))             # score each comment once
        p, cls = proba(uniq)
        f = _to_frame(p, cls)
        f.index = uniq
        res = f.loc[texts].reset_index(drop=True)
    elif method == "context":
        ctx = [target_context(t, g) for t, g in zip(texts, tg)]
        p, cls = proba(ctx)
        res = _to_frame(p, cls)
    elif method == "absa":
        asp = [surface_form(t, g) for t, g in zip(texts, tg)]
        p, cls = pair_proba(texts, asp)
        res = _to_frame(p, cls)
    else:
        raise ValueError(method)
    res.index = pairs.index
    return res


def gold_pairs(labels: pd.DataFrame, known: set[str]) -> pd.DataFrame:
    """One row per (comment, labelled target) with a 3-class target sentiment."""
    rows = []
    for r in labels.itertuples(index=False):
        for k in (1, 2, 3):
            t, s = getattr(r, f"target_{k}", None), getattr(r, f"target_{k}_sent", None)
            if isinstance(t, str) and t in known and s in LABELS:
                rows.append({"record_id": r.record_id, "target": t, "gold": s})
    return pd.DataFrame(rows, columns=["record_id", "target", "gold"])
