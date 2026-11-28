"""Race calendar and results from the Jolpica-F1 API (Ergast successor).

Terms: free for non-commercial use; data under CC BY-NC-SA 4.0
(https://github.com/jolpica/jolpica-f1/blob/main/TERMS.md).
Rate limits (unauthenticated): 4 req/s burst, 500 req/h sustained.
Any published file built from this data must carry the same licence.
"""
from __future__ import annotations

import argparse
import time
from collections import deque
from pathlib import Path

import pandas as pd
import requests

from .collect import gp_key

BASE = "https://api.jolpi.ca/ergast/f1"


class RateLimiter:
    def __init__(self, per_second: int = 4, per_hour: int = 500, clock=time.monotonic, sleep=time.sleep):
        self.per_second, self.per_hour = per_second, per_hour
        self.clock, self.sleep = clock, sleep
        self.calls: deque[float] = deque()

    def wait(self) -> None:
        now = self.clock()
        while self.calls and now - self.calls[0] > 3600:
            self.calls.popleft()
        if len(self.calls) >= self.per_hour:
            self.sleep(3600 - (now - self.calls[0]) + 0.1)
        recent = [t for t in self.calls if now - t < 1]
        if len(recent) >= self.per_second:
            self.sleep(1 - (now - recent[0]) + 0.01)
        self.calls.append(self.clock())


def races_to_frame(payload: dict) -> pd.DataFrame:
    rows = []
    for r in payload["MRData"]["RaceTable"]["Races"]:
        time_known = "time" in r
        start = pd.Timestamp(f"{r['date']}T{r.get('time', '00:00:00Z')}")
        rows.append({
            "season": int(r["season"]), "round": int(r["round"]), "race_name": r["raceName"],
            "circuit_id": r["Circuit"]["circuitId"], "race_start_utc": start,
            "start_time_known": time_known,  # False -> do not use hour-level event windows
            "gp_key": gp_key(r["raceName"]),
        })
    return pd.DataFrame(rows)


def fetch_calendar(season: int, limiter: RateLimiter | None = None) -> pd.DataFrame:
    limiter = limiter or RateLimiter()
    limiter.wait()
    resp = requests.get(f"{BASE}/{season}.json", timeout=30)
    resp.raise_for_status()
    return races_to_frame(resp.json())


# Jolpica family names / constructor names -> the canonical names in models/entities.py
_TEAM_MAP = [("red bull", "Red Bull"), ("mclaren", "McLaren"), ("ferrari", "Ferrari"),
             ("mercedes", "Mercedes"), ("aston martin", "Aston Martin"), ("alpine", "Alpine"),
             ("haas", "Haas"), ("williams", "Williams"), ("sauber", "Sauber"),
             ("racing bulls", "Racing Bulls"), ("rb f1", "Racing Bulls"), ("visa", "Racing Bulls")]
FINISHED = {"finished", "lapped"}


def canonical_driver(family_name: str) -> str:
    import unicodedata
    s = unicodedata.normalize("NFKD", family_name).encode("ascii", "ignore").decode()
    return s.strip().title()


def canonical_team(name: str) -> str:
    low = name.lower()
    for key, canon in _TEAM_MAP:
        if key in low:
            return canon
    return name


def results_to_frame(payload: dict) -> pd.DataFrame:
    rows = []
    for r in payload["MRData"]["RaceTable"]["Races"]:
        for x in r.get("Results", []):
            status = x.get("status", "")
            pos_text = x.get("positionText", "")
            grid = int(x.get("grid", 0) or 0)
            pos = int(x["position"])
            classified = pos_text.isdigit()
            st = status.lower()
            rows.append({
                "season": int(r["season"]), "round": int(r["round"]), "gp_key": gp_key(r["raceName"]),
                "driver": canonical_driver(x["Driver"]["familyName"]),
                "team": canonical_team(x["Constructor"]["name"]),
                "grid": grid, "position": pos if classified else None, "position_text": pos_text,
                "status": status, "points": float(x.get("points", 0)),
                # events used by the event study
                "win": classified and pos == 1,
                "podium": classified and pos <= 3,
                "dnf": (not classified or not (st in FINISHED or st.startswith("+")))
                       and "disqualified" not in st and "did not start" not in st and pos_text not in {"D", "W"},
                "dsq": "disqualified" in st or pos_text == "D",
                # pit-lane start (grid 0) counts as last on the grid
                "positions_gained": ((20 if grid == 0 else grid) - pos) if classified else None,
            })
    return pd.DataFrame(rows)


def fetch_results(season: int, limiter: RateLimiter | None = None) -> pd.DataFrame:
    """All race results of a season (paginated, 100 rows per call)."""
    limiter = limiter or RateLimiter()
    frames, offset = [], 0
    while True:
        limiter.wait()
        resp = requests.get(f"{BASE}/{season}/results.json", params={"limit": 100, "offset": offset}, timeout=30)
        resp.raise_for_status()
        js = resp.json()
        frames.append(results_to_frame(js))
        total = int(js["MRData"]["total"])
        offset += 100
        if offset >= total:
            break
    df = pd.concat(frames, ignore_index=True)
    # a race split across two pages appears twice in the payload; keep one row per driver
    return df.drop_duplicates(["round", "driver"]).sort_values(["round", "grid"]).reset_index(drop=True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("season", type=int)
    ap.add_argument("--results", action="store_true", help="also fetch race results (for Driver Storylines)")
    a = ap.parse_args()
    out_dir = Path("data/processed")
    out_dir.mkdir(parents=True, exist_ok=True)
    df = fetch_calendar(a.season)
    df.to_csv(out_dir / f"calendar_{a.season}.csv", index=False)
    print(f"{len(df)} races -> {out_dir / f'calendar_{a.season}.csv'} (CC BY-NC-SA 4.0, source: Jolpica-F1)")
    if a.results:
        res = fetch_results(a.season)
        res.to_csv(out_dir / f"results_{a.season}.csv", index=False)
        print(f"{len(res)} driver results, {res['round'].nunique()} races, {int(res['dnf'].sum())} DNFs "
              f"-> {out_dir / f'results_{a.season}.csv'} (CC BY-NC-SA 4.0, source: Jolpica-F1)")
