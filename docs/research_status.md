# GRID SIGNAL: Research Status (authoritative)

Last checked: 2026-11-28, against the committed result files in `research/results/`,
the test-run log, the manifests and the code. Where this file and another document
disagree, this file wins. Older documents (`feasibility_report.md`,
`design_audit.md`) are kept as a history of decisions, not as current status.

## Status levels

| Level | Meaning |
|---|---|
| **Validated** | Implemented, run on the real corpus, and checked against an independent reference |
| **Implemented, not independently validated** | Run on the real corpus; checked only against AI-assisted labels or internal tests |
| **Experimental** | Run on the real corpus, but a known weakness limits how the result can be read |
| **Planned** | Designed, not run |
| **Unavailable** | Not possible with the current data or terms |

No component is at **Validated**: every accuracy figure is agreement with
AI-assisted labels (Claude, following `annotation/guidelines.md`), and no human
validation of those labels was done.

## Components

| Component | Status | Evidence | Known limits |
|---|---|---|---|
| Collection (YouTube Data API) | Implemented, run | 108 videos, 183,423 comments in `sentiment_by_race.json`; sampling rule in `data/manifests/sampling_frame.yaml` | One channel (@Formula1), one season (2025), top-level comments only, snapshot taken in late November 2026 |
| 30-day text retention | Implemented | `pipelines/retention.py`, tests | Next refresh due around 20 December 2026 |
| Derived-metric storage (sentiment beyond 30 days) | **Pending confirmation** | Amendment form submitted ("Analytics & Reporting"); no confirmation received as of 2026-11-29 | Until acceptance is confirmed, recompute all results after every retention refresh so no published metric is older than 30 days |
| Evaluation labels | Implemented, not independently validated | 984 comments, `annotator = ai:claude-opus-5-5` in `baselines_*.json` | No human agreement check |
| Model comparison (6 models) | Implemented, not independently validated | `baselines_test.json`; single logged test run in `test_runs.log`; race-level split 6 dev / 18 test | Scores measure agreement with AI labels |
| Corrected race-level shares | Implemented, not independently validated | `sentiment_by_race.json`; per-video-type error rates | 7 of 108 videos still hit a corner solution (corrected neutral < 1%); median 95% interval width 0.32 |
| Disagreement (bipolarity) | Implemented, not independently validated | `controversy_by_race.json` | Measures how **mixed sentiment** is, not stance or a validated polarization index. Belgium and Monaco rank 1 and 2 with corrected *and* uncorrected shares, but their levels (about 0.91) are raised by corner solutions in their race videos |
| Topics (NMF, k = 15) | Experimental | `topics.json`; stability from 50% refits | Labels proposed by AI from top words and approved by the project owner; 67% of comments fit no topic |
| Driver-level sentiment | Experimental | `drivers_by_race.json`, `targets_test.json` | Target-aware methods did not beat the whole-comment baseline (test macro-F1 about 0.50); shares are uncorrected |
| Event study (within weekend) | Experimental | `event_study.json` (re-run 2026-11-29 with comment-time stages) | Placebo failed (next race's DNF: −0.24, CI −0.39 to −0.07). Associational only |
| Event study (stacked, across rounds) | Experimental | `event_study.json` | Descriptive; outcome pools comments written at any time after upload |
| Dataset coverage export | Implemented, run | `coverage.json` | Counts only. Median 99% of a video's comments arrive within 7 days of upload; 2% of qualifying-video comments come after the race |
| Research manifest | Implemented, to be run | `analysis/manifest.py` → `research_manifest.json` | Counts only; separates collected, eligible, labelled, scored and published records |
| Case study: Belgian GP | Implemented (descriptive) | `/inside` page; numbers read from result files; facts from cited race reports | Chosen because its disagreement rank is #1 under corrected and uncorrected shares |
| Model error laboratory | Implemented, not independently validated | `subgroups` in `baselines_test.json` | Only annotated categories; 33 sarcastic test comments. Model-vs-model agreement export added; appears after the next test run |
| Media framing (former RQ5) | Unavailable | — | Needs article text; outlets' terms do not allow collecting it |
| Stance detection | Unavailable | — | No stance labels or reply threads |
| Human validation of labels | Not planned | — | Decision of the project owner |

## Issue found in this audit: comment timing in the event study

Comments were collected in November 2026 for videos uploaded during 2025. A
qualifying video therefore holds comments written before the race **and**
comments written days or months later. The first version of the event study
treated every qualifying-video comment as "before the race", which mixes the
race outcome into the baseline and can bias the estimate toward zero or produce
spurious placebo effects.

Fix (in `analysis/events/event_study.py`): "before" now means qualifying-video
comments posted before the race start time (Jolpica calendar), and "after"
means race-video comments posted within 7 days of the race.

**Outcome of the re-run (2026-11-29):** the problem was real in principle but
small in practice. 96% of qualifying-video comments were written before the
race, and 96% of race-video comments within 7 days of it (median 99% of each
video's comments arrive in its first week). Estimates barely moved: DNF −0.211
(was −0.209), placebo −0.240 (was −0.234). The failed placebo is therefore not
caused by comment timing; the most likely explanation remains runs of form.

## Scope statement (use everywhere)

Results describe **sentiment expressed in comments under official Formula 1
YouTube videos about the 2025 season, as collected in November 2026**. They do
not describe all Formula 1 fans, other platforms, other seasons or comments
that were deleted before collection.

## Unequal representation in the sample

- Race highlights hold 82k comments, sprint reactions 1.6k. Pooled numbers are
  dominated by highlights videos; per-type results are shown separately.
- Per-race totals range from 4,556 (United States GP) to 13,792 (Australian GP).
  The season opener had the largest audience.
- Comment age is not a concern: a median 99% of each video's comments were
  written in its first 7 days, so early- and late-season videos are comparable
  despite being collected at different ages. `coverage.json` has the per-video shares.

## 30-day refresh cycle

Until the derived-metrics amendment is confirmed, run `bash scripts/refresh_cycle.sh` at least every 30 days (next: by 20 December 2026), then commit and push.

## Re-run order after this update

```bash
python -m analysis.coverage                # coverage.json
python -m analysis.events.event_study      # event study with time-filtered stages
```
