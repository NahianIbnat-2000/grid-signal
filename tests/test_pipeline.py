"""Offline tests: no network, no API key needed."""
from datetime import datetime, timedelta, timezone

import pandas as pd
import pytest

from pipelines import collect, export, retention
from pipelines.events import RateLimiter, races_to_frame
from pipelines.preprocess import dedup_key, normalize_for_model
from pipelines.quota import QuotaExceeded, QuotaTracker
from pipelines.schemas import TextRecord
from pipelines.youtube_client import YouTubeClient, YouTubeError

UTC = timezone.utc


# ---------- fakes --------------------------------------------------------
class FakeResp:
    def __init__(self, status, payload):
        self.status_code, self._p, self.text = status, payload, str(payload)

    def json(self):
        return self._p


class FakeSession:
    def __init__(self, responses):
        self.responses, self.calls = list(responses), []

    def get(self, url, params=None, timeout=None):
        self.calls.append((url, params))
        return self.responses.pop(0)


def err(status, reason):
    return FakeResp(status, {"error": {"message": reason, "errors": [{"reason": reason}]}})


def thread(cid, text, ts="2025-03-16T07:00:00Z", vid="v1"):
    return {"snippet": {"videoId": vid, "totalReplyCount": 0, "topLevelComment": {"id": cid, "snippet": {
        "videoId": vid, "textOriginal": text, "publishedAt": ts, "likeCount": 3,
        "authorDisplayName": "SHOULD_NOT_SURVIVE", "authorChannelId": {"value": "UCxxx"}}}}}


@pytest.fixture
def quota(tmp_path):
    return QuotaTracker(tmp_path / "q.json")


def client(quota, responses):
    return YouTubeClient(quota, api_key="TEST", session=FakeSession(responses), sleep=lambda s: None)


# ---------- API handling -------------------------------------------------
def test_pagination_follows_tokens_and_charges_quota(quota):
    yt = client(quota, [
        FakeResp(200, {"items": [thread("a", "x")], "nextPageToken": "p2"}),
        FakeResp(200, {"items": [thread("b", "y")]}),
    ])
    items = list(yt.comment_threads("v1"))
    assert [i["snippet"]["topLevelComment"]["id"] for i in items] == ["a", "b"]
    assert quota.units_used == 2
    assert yt.session.calls[1][1]["pageToken"] == "p2"
    assert yt.session.calls[0][1]["order"] == "time"


def test_retry_with_backoff_then_success(quota):
    yt = client(quota, [err(503, "backendError"), err(429, "rateLimitExceeded"),
                        FakeResp(200, {"items": []})])
    assert list(yt.comment_threads("v1")) == []
    assert quota.units_used == 3  # failed calls still cost quota


def test_comments_disabled_not_retried(quota):
    yt = client(quota, [err(403, "commentsDisabled")])
    with pytest.raises(YouTubeError) as e:
        list(yt.comment_threads("v1"))
    assert e.value.reason == "commentsDisabled" and quota.units_used == 1


def test_quota_budget_stops_collection(tmp_path):
    q = QuotaTracker(tmp_path / "q.json", daily_units=3, safety_margin=1)
    q.charge("videos.list"); q.charge("videos.list")
    with pytest.raises(QuotaExceeded):
        q.charge("videos.list")


def test_search_has_separate_bucket(quota):
    for _ in range(100):
        quota.charge("search.list")
    assert quota.units_used == 0
    with pytest.raises(QuotaExceeded):
        quota.charge("search.list")


def test_missing_key_raises(quota, monkeypatch):
    monkeypatch.delenv("YOUTUBE_API_KEY", raising=False)
    with pytest.raises(RuntimeError):
        YouTubeClient(quota)


# ---------- parsing / privacy -------------------------------------------
def test_parse_thread_drops_author_fields():
    recs = collect.parse_thread(thread("c1", "Great drive from Leclerc"))
    d = recs[0].model_dump()
    assert "SHOULD_NOT_SURVIVE" not in str(d) and "UCxxx" not in str(d)
    assert d["record_id"] == "c1" and d["published_at"].tzinfo is not None


def test_naive_timestamp_rejected():
    with pytest.raises(ValueError):
        TextRecord(record_id="x", video_id="v", published_at=datetime(2025, 1, 1))


def _up(vid, title, ts="2025-03-16T10:00:00Z"):
    return {"snippet": {"title": title, "publishedAt": ts},
            "contentDetails": {"videoId": vid, "videoPublishedAt": ts}}



def _types():
    import yaml
    from pathlib import Path
    f = yaml.safe_load(Path("data/manifests/sampling_frame.yaml").read_text())
    return collect.compile_types(f)


def test_select_videos_uses_fixed_formats_only():
    ups = [
        _up("race", "Race Highlights | 2025 Australian Grand Prix"),
        _up("qrx", "Driver Reactions After Qualifying | 2025 Emilia-Romagna Grand Prix"),
        _up("rrx", "Drivers React To The Race | 2025 Sao Paulo Grand Prix"),
        _up("spr", "F1 Sprint Highlights | 2025 Chinese Grand Prix"),
        _up("f2", "F2 Sprint Race Highlights | 2025 Australian Grand Prix"),
        _up("hist", "Extended Race Highlights | 2008 Australian Grand Prix"),
        _up("pen", "Max Verstappen's 10-Second Penalty For George Russell Collision | 2025 Spanish Grand Prix"),
        _up("short", "F1's Hottest Race Ever! 😱"),
        _up("old", "Race Highlights | 2025 Australian Grand Prix", ts="2024-03-16T10:00:00Z"),
    ]
    sel = collect.select_videos(ups, datetime(2025, 1, 1, tzinfo=UTC),
                                datetime(2025, 12, 31, tzinfo=UTC), _types())
    got = {v["video_id"]: v["video_type"] for v in sel}
    assert got == {"race": "race_highlights", "qrx": "qualifying_reactions",
                   "rrx": "race_reactions", "spr": "sprint_highlights"}


def test_gp_key_matches_calendar_names():
    # YouTube titles vs Jolpica race names
    assert collect.gp_key("Sao Paulo Grand Prix") == collect.gp_key("São Paulo Grand Prix")
    assert collect.gp_key("Emilia-Romagna Grand Prix") == collect.gp_key("Emilia Romagna Grand Prix")


# ---------- dedup / preprocessing ---------------------------------------
def test_near_duplicates_share_key():
    assert dedup_key("Box box! https://x.co/a") == dedup_key("box BOX")
    assert dedup_key("Box box") != dedup_key("Stay out")


def test_model_text_keeps_case_and_emoji():
    s = normalize_for_model("NOT  great 🙄  https://a.b")
    assert s == "NOT great 🙄 <url>"


# ---------- retention ---------------------------------------------------
def _texts(now):
    return pd.DataFrame([
        {"record_id": "old", "video_id": "v", "published_at": now, "text": "a",
         "collected_at": now - timedelta(days=31), "like_count": 0, "text_hash": "h"},
        {"record_id": "new", "video_id": "v", "published_at": now, "text": "b",
         "collected_at": now - timedelta(days=2), "like_count": 0, "text_hash": "h"},
    ])


def test_purge_removes_only_expired_text():
    now = datetime(2025, 6, 1, tzinfo=UTC)
    out, n = retention.purge(_texts(now), now)
    assert n == 1
    assert pd.isna(out.set_index("record_id").loc["old", "text"])
    assert out.set_index("record_id").loc["new", "text"] == "b"


def test_refresh_detects_deletions_and_resets_clock():
    now = datetime(2025, 6, 1, tzinfo=UTC)
    fetched = [{"id": "new", "snippet": {"textOriginal": "edited", "likeCount": 9}}]
    kept, deleted = retention.apply_refresh(_texts(now), fetched, now)
    assert list(deleted["record_id"]) == ["old"]
    assert kept.loc[0, "text"] == "edited" and kept.loc[0, "collected_at"] == now


# ---------- export ------------------------------------------------------
def test_export_blocks_text_and_small_cells(tmp_path):
    now = datetime(2025, 6, 1, tzinfo=UTC)
    texts = pd.DataFrame({"record_id": [f"r{i}" for i in range(13)],
                          "video_id": ["big"] * 11 + ["small"] * 2, "published_at": [now] * 13})
    analysis = pd.DataFrame({"record_id": texts["record_id"],
                             "label": ["positive"] * 6 + ["negative"] * 5 + ["neutral"] * 2})
    out = export.sentiment_by_group(analysis, texts, ["video_id"])
    assert list(out["video_id"]) == ["big"]  # 'small' (n=2) suppressed
    assert out.loc[0, "share_positive"] == pytest.approx(6 / 11)
    with pytest.raises(export.UnsafeExport):
        export.write_artifact(pd.DataFrame({"text": ["leak"]}), tmp_path / "x.json", {})


# ---------- events ------------------------------------------------------
def test_races_to_frame_parses_utc_and_flags_missing_time():
    payload = {"MRData": {"RaceTable": {"Races": [
        {"season": "2025", "round": "1", "raceName": "Australian Grand Prix", "date": "2025-03-16",
         "time": "04:00:00Z", "Circuit": {"circuitId": "albert_park"}},
        {"season": "1950", "round": "1", "raceName": "British Grand Prix", "date": "1950-05-13",
         "Circuit": {"circuitId": "silverstone"}}]}}}
    df = races_to_frame(payload)
    assert str(df.loc[0, "race_start_utc"]) == "2025-03-16 04:00:00+00:00"
    assert bool(df.loc[1, "start_time_known"]) is False


def test_rate_limiter_sleeps_on_burst():
    t = [0.0]
    slept = []
    rl = RateLimiter(per_second=2, per_hour=100, clock=lambda: t[0], sleep=lambda s: slept.append(s))
    rl.wait(); rl.wait(); rl.wait()
    assert slept and slept[0] > 0


def test_pilot_stats_counts_without_text_leak():
    from pipelines.pilot_stats import per_video
    v = pd.Timestamp("2025-03-16T07:00:00Z")
    texts = pd.DataFrame({
        "record_id": ["a", "b", "c"], "video_id": ["v"] * 3,
        "published_at": [v + pd.Timedelta(hours=1), v + pd.Timedelta(days=30), v + pd.Timedelta(hours=2)],
        "text": ["Great drive from Leclerc today", "wow", "Ferrari ruined the strategy again"],
        "text_hash": ["h1", "h2", "h3"]})
    sources = pd.DataFrame({"video_id": ["v"], "video_type": ["race_highlights"],
                            "gp_key": ["australian grand prix"], "published_at": [v]})
    r = per_video(texts, sources).iloc[0]
    assert r.n == 3 and r.share_24h == pytest.approx(2 / 3, abs=1e-3) and r.share_entity == pytest.approx(2 / 3, abs=1e-3)
    assert "text" not in per_video(texts, sources).columns


def test_emoji_only_comments_do_not_collide():
    assert dedup_key("🔥🔥🔥") != dedup_key("😂")
    assert dedup_key("🔥") == dedup_key(" 🔥 ")


def test_partial_video_is_resumed_not_stopped(tmp_path, monkeypatch):
    """Page 2 fails on run 1; run 2 must skip page 1 and still fetch page 2."""
    import yaml
    monkeypatch.chdir(tmp_path)
    frame = {"window": {"start": "2025-01-01T00:00:00Z", "end": "2025-12-31T00:00:00Z"},
             "video_types": {"race_highlights": "^Race Highlights"},
             "channels": [{"handle": "@F1", "category": "official", "max_upload_pages": 1}]}
    (tmp_path / "f.yaml").write_text(yaml.safe_dump(frame))
    chan = FakeResp(200, {"items": [{"id": "UC1", "contentDetails": {"relatedPlaylists": {"uploads": "UU1"}}}]})
    ups = FakeResp(200, {"items": [_up("v1", "Race Highlights | 2025 Australian Grand Prix")]})
    p1 = FakeResp(200, {"items": [thread("new", "x", vid="v1")], "nextPageToken": "t2"})
    p2 = FakeResp(200, {"items": [thread("old", "y", vid="v1")]})
    runs = [[chan, ups, p1, err(400, "invalidPageToken")], [chan, ups, p1, p2]]

    def fake_client(quota):
        return client(quota, runs.pop(0))
    monkeypatch.setattr(collect, "YouTubeClient", fake_client)
    r1 = collect.run(tmp_path / "f.yaml")
    assert r1["new_comments"] == 1 and r1["incomplete_videos"] == 1
    r2 = collect.run(tmp_path / "f.yaml")
    assert r2["new_comments"] == 1 and r2["incomplete_videos"] == 0
    from pipelines import store
    assert set(store.load("texts")["record_id"]) == {"new", "old"}


def test_processing_failure_is_retried(quota):
    yt = client(quota, [err(400, "processingFailure"), FakeResp(200, {"items": []})])
    assert list(yt.comment_threads("v1")) == []


def test_stale_ids_cover_deleted_and_edited_comments():
    import pandas as pd
    from pipelines.retention import stale_ids
    before = pd.DataFrame({"record_id": ["a", "b", "c"], "text_hash": ["h1", "h2", "h3"]})
    after = pd.DataFrame({"record_id": ["a", "b"], "text_hash": ["h1", "h2-edited"]})
    deleted = pd.DataFrame({"record_id": ["c"]})
    assert stale_ids(before, after, deleted) == {"b", "c"}


def test_purge_titles_clears_old_titles_only():
    import pandas as pd
    from datetime import datetime, timezone
    from pipelines.retention import purge_titles
    now = datetime(2026, 12, 30, tzinfo=timezone.utc)
    src = pd.DataFrame({"video_id": ["a", "b"], "title": ["Old title", "New title"],
                        "collected_at": ["2026-11-25T00:00:00Z", "2026-12-20T00:00:00Z"]})
    out, n = purge_titles(src, now)
    assert n == 1 and out["title"].isna().tolist() == [True, False]


def test_manifest_separates_counts():
    import pandas as pd
    from analysis.manifest import build
    texts = pd.DataFrame({"record_id": ["a", "b", "c"], "text": ["x", "x", None], "text_hash": ["h", "h", "k"],
                          "published_at": ["2025-03-01", "2025-03-02", "2025-03-03"], "collected_at": ["2026-11-25"] * 3})
    sources = pd.DataFrame({"video_id": ["v"], "source_id": ["ch"], "gp_key": ["g"], "video_type": ["race_highlights"],
                            "published_at": ["2025-03-01"]})
    analysis = pd.DataFrame({"record_id": ["a"], "model": ["roberta_twitter"]})
    m = build(texts, sources, analysis, pd.DataFrame(), pd.DataFrame({"record_id": ["a"], "annotator": ["ai:x"]}),
              pd.DataFrame({"record_id": ["a"], "split": ["dev"]}), pd.DataFrame())
    assert m["collected"]["comments"] == 3 and m["eligible"] == {"text_held": 2, "repeated_texts": 1, "eligible": 2}
    assert m["collected"]["channels"] == 1 and m["labelled"]["by_split"] == {"dev": 1}
    assert m["inferred"]["coverage_of_eligible"] == 0.5
