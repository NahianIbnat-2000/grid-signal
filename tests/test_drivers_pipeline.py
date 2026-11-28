"""End-to-end run of the driver pipeline on a tiny synthetic store, with fake models
(no downloads): run_targets -> infer_targets -> storylines -> event_study."""
import json
import sys

import numpy as np
import pandas as pd

LAB = ["negative", "neutral", "positive"]
DRIVERS = ["Verstappen", "Norris", "Piastri", "Leclerc", "Hamilton", "Russell"]
NAME = {"Verstappen": "Max", "Norris": "Lando", "Piastri": "Oscar", "Leclerc": "Charles",
        "Hamilton": "Lewis", "Russell": "George"}
VTS = ["qualifying_highlights", "qualifying_reactions", "race_highlights", "race_reactions"]


def fake_proba(texts):
    out = []
    for t in texts:
        low = t.lower()
        out.append([0.8, 0.1, 0.1] if "awful" in low else [0.1, 0.1, 0.8] if "great" in low else [0.1, 0.8, 0.1])
    return np.array(out), LAB


def fake_pair_proba(texts, aspects):
    return fake_proba([f"{t} {a}" for t, a in zip(texts, aspects)])


def build_store(root, rng):
    from pipelines import store
    gps = [f"gp {i:02d} grand prix" for i in range(1, 9)]
    src, txt, res, ids = [], [], [], 0
    for r, gp in enumerate(gps, start=1):
        dnf = DRIVERS[r % len(DRIVERS)]
        for pos, d in enumerate([x for x in DRIVERS if x != dnf], start=1):
            res.append({"round": r, "gp_key": gp, "driver": d, "team": "T", "grid": pos, "position": pos,
                        "position_text": str(pos), "status": "Finished", "points": 0, "win": pos == 1,
                        "podium": pos <= 3, "dnf": False, "dsq": False, "positions_gained": 0})
        res.append({"round": r, "gp_key": gp, "driver": dnf, "team": "T", "grid": 6, "position": None,
                    "position_text": "R", "status": "Retired", "points": 0, "win": False, "podium": False,
                    "dnf": True, "dsq": False, "positions_gained": None})
        for vt in VTS:
            vid = f"{gp}-{vt}"
            src.append({"video_id": vid, "video_type": vt, "gp_key": gp})
            for d in DRIVERS:
                for _ in range(12):
                    word = "awful" if (d == dnf and vt.startswith("race")) or rng.random() < 0.3 else "great"
                    txt.append({"record_id": f"c{ids}", "video_id": vid, "text": f"{NAME[d]} was {word} today"})
                    ids += 1
            for _ in range(6):   # two drivers, opposite judgements, in one comment
                a, b = rng.choice(DRIVERS, 2, replace=False)
                txt.append({"record_id": f"c{ids}", "video_id": vid, "text": f"{NAME[a]} was great but {NAME[b]} was awful"})
                ids += 1
    store.save("sources", pd.DataFrame(src), root)
    store.save("texts", pd.DataFrame(txt), root)
    (root / "annotation").mkdir(parents=True, exist_ok=True)
    t = pd.DataFrame(txt).merge(pd.DataFrame(src), on="video_id")
    lab = t.sample(400, random_state=0)
    meta = lab[["record_id", "gp_key", "video_type"]].assign(
        split=np.where(lab["gp_key"].isin(gps[:3]), "dev", "test"), weight=1.0, has_entity=True)
    inv = {v: k for k, v in NAME.items()}
    rows = []
    for rid, text in zip(lab["record_id"], lab["text"]):
        w = text.split()
        r = {"record_id": rid, "overall": "neutral", "sarcasm": "no", "unsure": "no", "notes": None,
             "annotator": "ai:test", "target_2": None, "target_2_sent": None, "target_3": None, "target_3_sent": None}
        if " but " in text:
            r.update(target_1=inv[w[0]], target_1_sent="positive", target_2=inv[w[4]], target_2_sent="negative")
        else:
            r.update(target_1=inv[w[0]], target_1_sent="negative" if "awful" in text else "positive")
        rows.append(r)
    labels = pd.DataFrame(rows)
    meta.to_parquet(root / "annotation" / "batch_01_meta.parquet", index=False)
    labels.to_parquet(root / "annotation" / "labels_batch_01.parquet", index=False)
    (root.parent / "processed").mkdir(parents=True, exist_ok=True)
    pd.DataFrame(res).to_csv(root.parent / "processed" / "results_2025.csv", index=False)


def test_driver_pipeline_end_to_end(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    from pathlib import Path
    build_store(Path("data/restricted"), np.random.default_rng(0))

    import models.transformer_models as tm
    orig_default = tm.default_models

    def fake_default(finetuned_dir=None):
        ms = orig_default(finetuned_dir)
        for m in ms:
            m._proba_fn = fake_proba
            m.meta = {"model_id": "fake"}
        return ms
    monkeypatch.setattr(tm, "default_models", fake_default)
    monkeypatch.setattr(tm.HFAspectSentiment, "_load", lambda self: setattr(self, "_proba_fn", fake_pair_proba))

    from models import infer_targets, run_targets
    for argv in (["run_targets", "--split", "dev", "--reps", "50"],
                 ["run_targets", "--split", "test", "--final", "--reps", "50"]):
        monkeypatch.setattr(sys, "argv", argv)
        run_targets.main()
    dev = json.loads(Path("research/results/targets_dev.json").read_text())
    assert dev["linker"]["recall"] == 1.0
    assert dev["methods"]["context"]["accuracy"] == 1.0          # clause split separates the two drivers
    assert dev["methods"]["comment"]["accuracy"] < 1.0           # whole-comment baseline cannot
    assert dev["chosen_method"] in {"context", "absa"}
    assert "test_runs.log" in {p.name for p in Path("research/results").iterdir()}

    monkeypatch.setattr(sys, "argv", ["infer_targets", "--chunk", "500"])
    infer_targets.main()

    from analysis.drivers import storylines
    monkeypatch.setattr(sys, "argv", ["storylines", "--reps", "30"])
    storylines.main()
    out = json.loads(Path("research/results/drivers_by_race.json").read_text())
    assert {s["target"] for s in out["season"]} == set(DRIVERS)
    assert len(out["by_race"]) == 8 * len(DRIVERS) and len(out["results"]) == 8 * len(DRIVERS)
    assert out["method"] == dev["chosen_method"]
    txt = Path("research/results/drivers_by_race.json").read_text()
    assert '"text"' not in txt and '"record_id"' not in txt

    from analysis.events import event_study
    monkeypatch.setattr(sys, "argv", ["event_study", "--reps", "50"])
    event_study.main()
    ev = json.loads(Path("research/results/event_study.json").read_text())
    assert ev["within_weekend"]["net|dnf"]["estimate"] < -0.5      # planted: DNF driver turns 'awful' after the race
