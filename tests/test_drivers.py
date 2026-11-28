import numpy as np
import pandas as pd
import pytest

from analysis.drivers.storylines import build, cell_estimate
from analysis.events.event_study import run, stacked_event_time, within_weekend, add_events, stage_panel
from models.entities import surface_form, target_context, targets
from models.target_sentiment import gold_pairs, score_pairs
from pipelines.events import results_to_frame

LAB = ["negative", "neutral", "positive"]


# ------------------------------------------------------------ entity linking
@pytest.mark.parametrize("text,expected", [
    ("Max was unreal today", ["Verstappen"]),
    ("max speed on that straight was crazy", []),
    ("Racing Bulls did a great job", ["Racing Bulls"]),
    ("Red Bull should promote Hadjar", ["Red Bull", "Hadjar"]),
    ("Hamiltons pole lap in Hungary", ["Hamilton"]),
    ("Kimi is the future", ["Antonelli"]),
    ("Hülkenberg podium finally", ["Hulkenberg"]),
    ("角田がんばった", ["Tsunoda"]),
    ("Toto looked furious", ["Mercedes"]),
    ("the stewards are a joke", ["FIA/Stewards"]),
    ("great race", []),
])
def test_targets(text, expected):
    assert targets(text) == expected


def test_context_keeps_only_clauses_about_the_target():
    t = "Max drove a perfect race. Lando threw it away again"
    assert target_context(t, "Verstappen") == "Max drove a perfect race."
    assert target_context(t, "Norris") == "Lando threw it away again"
    # contrast clause inside one sentence
    t2 = "Oscar was solid but Lando was a mess"
    assert target_context(t2, "Norris") == "Lando was a mess"
    # pronoun only: fall back to the whole comment
    assert target_context("he was great", "Norris") == "he was great"


def test_surface_form_is_the_word_used():
    assert surface_form("go Charles!", "Leclerc") == "Charles"
    assert surface_form("no mention", "Leclerc") == "Leclerc"


def _fake_proba(texts):
    """negative if 'mess' or 'threw' in text, positive if 'perfect' or 'solid', else neutral."""
    p = []
    for t in texts:
        low = t.lower()
        if "mess" in low or "threw" in low:
            p.append([0.8, 0.1, 0.1])
        elif "perfect" in low or "solid" in low:
            p.append([0.1, 0.1, 0.8])
        else:
            p.append([0.1, 0.8, 0.1])
    return np.array(p), LAB


def test_context_method_separates_two_drivers_in_one_comment():
    pairs = pd.DataFrame({"text": ["Oscar was solid but Lando was a mess"] * 2, "target": ["Piastri", "Norris"]})
    ctx = score_pairs(pairs, "context", proba=_fake_proba)
    assert ctx["label"].tolist() == ["positive", "negative"]
    whole = score_pairs(pairs, "comment", proba=_fake_proba)
    assert whole["label"].nunique() == 1          # the naive baseline cannot tell them apart


def test_absa_gets_comment_and_surface_form():
    seen = {}

    def pair_proba(texts, aspects):
        seen["aspects"] = aspects
        return np.tile([0.1, 0.1, 0.8], (len(texts), 1)), LAB
    pairs = pd.DataFrame({"text": ["Lando!!"], "target": ["Norris"]})
    out = score_pairs(pairs, "absa", pair_proba=pair_proba)
    assert seen["aspects"] == ["Lando"] and out["label"].iloc[0] == "positive"


def test_gold_pairs_skips_unknown_and_empty():
    lab = pd.DataFrame({"record_id": ["a", "b"],
                        "target_1": ["Norris", "Other driver/team"], "target_1_sent": ["negative", "positive"],
                        "target_2": ["Verstappen", None], "target_2_sent": ["positive", None],
                        "target_3": [None, None], "target_3_sent": [None, None]})
    g = gold_pairs(lab, {"Norris", "Verstappen"})
    assert g[["record_id", "target", "gold"]].values.tolist() == [["a", "Norris", "negative"],
                                                                  ["a", "Verstappen", "positive"]]


# ------------------------------------------------------------ Jolpica results
def test_results_to_frame_events():
    def res(pos, ptxt, grid, status, fam="Norris", team="McLaren"):
        return {"position": str(pos), "positionText": ptxt, "grid": str(grid), "status": status, "points": "0",
                "Driver": {"familyName": fam}, "Constructor": {"name": team}}
    payload = {"MRData": {"RaceTable": {"Races": [{"season": "2025", "round": "3", "raceName": "Japanese Grand Prix",
        "Results": [res(1, "1", 2, "Finished", "Verstappen", "Red Bull"),
                    res(9, "9", 0, "Lapped", "Hülkenberg", "Sauber"),
                    res(19, "R", 5, "Retired"),
                    res(20, "D", 6, "Disqualified", "Hamilton", "Ferrari")]}]}}}
    df = results_to_frame(payload).set_index("driver")
    assert df.loc["Verstappen", "win"] and df.loc["Verstappen", "podium"]
    assert df.loc["Hulkenberg", "positions_gained"] == 11      # pit-lane start = 20th
    assert df.loc["Norris", "dnf"] and not df.loc["Hamilton", "dnf"] and df.loc["Hamilton", "dsq"]
    assert df.loc["Hulkenberg", "team"] == "Sauber" and df["gp_key"].iloc[0] == "japanese grand prix"


# ------------------------------------------------------------ storylines
def _perfect_cal(n=300):
    g = np.array(LAB * (n // 3))
    return pd.DataFrame({"gold": g, "pred": g, "weight": 1.0})


def test_cell_estimate_perfect_classifier():
    pred = np.array(["positive"] * 30 + ["negative"] * 10)
    r = cell_estimate(pred, _perfect_cal(), reps=50, seed=0)
    assert r["net"] == pytest.approx(0.5) and r["net_lo"] <= 0.5 <= r["net_hi"]


def test_build_suppresses_small_cells():
    pairs = pd.DataFrame({"target": ["Norris"] * 12 + ["Albon"] * 4, "gp_key": "a",
                          "label": ["positive"] * 16})
    by_race, season = build(pairs, _perfect_cal(), pd.Series({"a": 100}), reps=20)
    assert by_race["target"].tolist() == ["Norris"]            # Albon: 4 < MIN_CELL
    assert by_race["share_of_comments"].iloc[0] == pytest.approx(0.12)
    assert "text" not in by_race.columns and "record_id" not in by_race.columns


# ------------------------------------------------------------ event study
def _synthetic_season(effect_dnf=-0.4, seed=0, rounds=24, drivers=20):
    """Planted effect: a DNF lowers net sentiment from qualifying to race videos by effect_dnf."""
    rng = np.random.default_rng(seed)
    names = [f"D{i}" for i in range(drivers)]
    rows_r, rows_p, rows_c = [], [], []
    for r in range(1, rounds + 1):
        gp = f"gp{r:02d}"
        dnf_set = set(rng.choice(names, 2, replace=False))
        order = rng.permutation([n for n in names if n not in dnf_set])
        for pos, d in enumerate(order, start=1):
            rows_r.append({"round": r, "gp_key": gp, "driver": d, "dnf": False, "win": pos == 1,
                           "podium": pos <= 3, "positions_gained": int(rng.integers(-5, 6))})
        for d in dnf_set:
            rows_r.append({"round": r, "gp_key": gp, "driver": d, "dnf": True, "win": False,
                           "podium": False, "positions_gained": None})
        shift = rng.normal(0, 0.1)                      # weekend-wide change, absorbed by FE
        for d in names:
            base = rng.normal(0, 0.2)
            for vt, stage in (("qualifying_reactions", 0), ("race_reactions", 1)):
                mu = base + stage * (shift + (effect_dnf if d in dnf_set else 0))
                for _ in range(20):
                    net = np.clip(mu + rng.normal(0, 0.3), -1, 1)
                    rows_p.append({"target": d, "gp_key": gp, "video_type": vt,
                                   "p_pos": (1 + net) / 2, "p_neg": (1 - net) / 2})
            for vt in ("qualifying_reactions", "race_reactions"):
                rows_c += [{"gp_key": gp, "video_type": vt}] * 25
    return pd.DataFrame(rows_p), pd.DataFrame(rows_c), pd.DataFrame(rows_r)


def test_within_weekend_recovers_planted_dnf_effect_and_placebo_is_null():
    pairs, comments, results = _synthetic_season(effect_dnf=-0.4)
    panel = add_events(stage_panel(pairs, comments), results)
    r = within_weekend(panel, "net", "dnf", reps=199)
    assert r["estimate"] == pytest.approx(-0.4, abs=0.08)
    assert r["ci95"][1] < 0
    plac = within_weekend(panel, "net", "next_dnf", reps=199)
    assert plac["ci95"][0] < 0 < plac["ci95"][1]


def test_no_effect_gives_interval_covering_zero():
    pairs, comments, results = _synthetic_season(effect_dnf=0.0, seed=3)
    est = run(pairs, comments, results, reps=99)
    r = est["within_weekend"]["net|dnf"]
    assert r["ci95"][0] < 0 < r["ci95"][1]
    assert "share|dnf" in est["within_weekend"]


def test_stacked_event_time_reference_is_zero():
    pairs, comments, results = _synthetic_season(effect_dnf=-0.4, seed=5)
    from analysis.events.event_study import race_panel
    out = stacked_event_time(race_panel(pairs, results), reps=49)
    ks = {c["k"]: c for c in out["coefficients"]}
    assert ks[-1]["estimate"] == 0.0 and set(ks) == {-2, -1, 0, 1, 2}
    assert out["stacks"] >= 5


def test_driver_fixed_effects_remove_spurious_dnf_effect():
    """DNF-prone drivers who are ALWAYS discussed worse after races than after qualifying:
    no true DNF effect. Without driver FE the DNF 'effect' and its placebo are both negative;
    with driver FE both intervals cover zero."""
    rng = np.random.default_rng(11)
    names = [f"D{i}" for i in range(20)]
    prone = set(names[:4])                       # these retire often and have a negative race-day drift
    rows_r, rows_p, rows_c = [], [], []
    for r in range(1, 25):
        gp = f"gp{r:02d}"
        dnf_set = {d for d in names if rng.random() < (0.35 if d in prone else 0.03)}
        for i, d in enumerate(names):
            rows_r.append({"round": r, "gp_key": gp, "driver": d, "dnf": d in dnf_set, "win": i == 0 and d not in dnf_set,
                           "podium": i < 3, "positions_gained": None if d in dnf_set else 0})
            base = rng.normal(0, 0.2)
            for vt, stage in (("qualifying_reactions", 0), ("race_reactions", 1)):
                mu = base + stage * (-0.3 if d in prone else 0.0)
                for _ in range(20):
                    net = np.clip(mu + rng.normal(0, 0.3), -1, 1)
                    rows_p.append({"target": d, "gp_key": gp, "video_type": vt, "p_pos": (1 + net) / 2, "p_neg": (1 - net) / 2})
                rows_c += [{"gp_key": gp, "video_type": vt}] * 25
    panel = add_events(stage_panel(pd.DataFrame(rows_p), pd.DataFrame(rows_c)), pd.DataFrame(rows_r))
    naive = within_weekend(panel, "net", "dnf", reps=199, driver_fe=False)
    assert naive["ci95"][1] < 0                  # the bias the placebo caught on real data
    fe = within_weekend(panel, "net", "dnf", reps=199)
    plac = within_weekend(panel, "net", "next_dnf", reps=199)
    assert fe["ci95"][0] < 0 < fe["ci95"][1]
    assert plac["ci95"][0] < 0 < plac["ci95"][1] and plac["controls"] == ["dnf"]


def test_stage_uses_comment_time_not_just_video_type():
    from analysis.events.event_study import assign_stage, timing_diagnostics
    r0 = "2025-03-16T04:00:00Z"
    df = pd.DataFrame({
        "video_type": ["qualifying_reactions", "qualifying_reactions", "race_reactions", "race_reactions"],
        "published_at": ["2025-03-15T10:00:00Z", "2025-03-20T10:00:00Z", "2025-03-17T10:00:00Z", "2025-06-01T10:00:00Z"],
        "race_start_utc": r0, "gp_key": "g"})
    assert [x if isinstance(x, str) else None for x in assign_stage(df)] == ["before", None, "after", None]   # late comments dropped
    t = timing_diagnostics(df)
    assert t["share_posted_before_race"] == 0.5 and t["share_posted_within_7_days"] == 0.5
    # no timestamps: falls back to video type
    assert assign_stage(df.drop(columns=["published_at"])).tolist() == ["before", "before", "after", "after"]


def test_coverage_counts_and_timing():
    from analysis.coverage import build
    src = pd.DataFrame({"video_id": ["v1", "v2"], "video_type": ["qualifying_reactions", "race_reactions"],
                        "gp_key": "g", "published_at": ["2025-03-15T08:00:00Z", "2025-03-16T08:00:00Z"]})
    txt = pd.DataFrame({"video_id": ["v1", "v1", "v2"],
                        "published_at": ["2025-03-15T09:00:00Z", "2025-05-01T00:00:00Z", "2025-03-16T09:00:00Z"]})
    cal = pd.DataFrame({"gp_key": ["g"], "race_start_utc": ["2025-03-16T04:00:00Z"]})
    c = build(txt, src, cal).set_index("video_type")
    assert c.loc["qualifying_reactions", "comments"] == 2
    assert c.loc["qualifying_reactions", "share_within_7_days"] == 0.5
    assert c.loc["qualifying_reactions", "share_after_race_start"] == 0.5
    assert set(c.columns) >= {"uploaded", "median_lag_days"} and "title" not in c.columns
