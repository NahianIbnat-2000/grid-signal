# GRID SIGNAL

**Beyond the Race. Decode the Reaction.**

An independent NLP research observatory on sentiment, narratives and
disagreement in Formula 1 online discussion. Not affiliated with or endorsed
by Formula 1, the FIA, any team, or YouTube.

## Status

The authoritative, evidence-based status of every component is in
[`docs/research_status.md`](docs/research_status.md). In short:

- **Data:** 183,423 public top-level comments from 108 official @Formula1 videos covering
  the 24 races of 2025, collected in November 2026. One channel, one season.
- **Run on real data:** model comparison (6 models), corrected race-level shares,
  disagreement, topics, driver-level sentiment, event study.
- **Not independently validated:** all accuracy figures are agreement with AI-assisted labels.
- **Experimental:** topics, driver-level sentiment, event study (placebo failed; associational only).
- **Unavailable:** media framing, stance.
- **Pending confirmation:** acceptance of YouTube's derived-metrics amendment. Until it is
  confirmed, re-run all analyses after each 30-day retention refresh.

Results describe sentiment expressed in the sampled YouTube comments, not the views of all F1 fans.

Author: Nahian Ibnat.

## Setup

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env            # add YOUTUBE_API_KEY, never commit it
export $(cat .env | xargs)
python -m pytest -q             # offline, no key needed
```

## Run

```bash
python -m pipelines.events 2025                    # race calendar (CC BY-NC-SA 4.0)
python -m pipelines.collect --frame data/manifests/sampling_frame.yaml --dry-run
python -m pipelines.collect --frame data/manifests/sampling_frame.yaml --max-comment-pages 5
python -m pipelines.retention refresh              # run at least every 30 days
```

Driver storylines and event study (needs `requirements-dl.txt`):

```bash
python -m pipelines.events 2025 --results          # race results (Jolpica, CC BY-NC-SA 4.0)
python -m models.run_targets --split dev           # compare 3 target-aware methods, pick one
python -m models.run_targets --split test --final  # once, logged in test_runs.log
python -m models.infer_targets                     # score every (comment, driver) pair, resumable
python -m analysis.drivers.storylines              # -> research/results/drivers_by_race.json
python -m analysis.events.event_study              # -> research/results/event_study.json
python -m analysis.coverage                        # -> research/results/coverage.json
python -m analysis.manifest                        # -> research/results/research_manifest.json (all counts)
```

Raw data lives in `data/restricted/` (gitignored). Only
`pipelines/export.py` writes public files, and it refuses text or author
fields and suppresses groups with fewer than 10 comments.

## Website

```bash
cd website
npm install
npm run dev      # local preview at http://localhost:5173
npm run build    # production build in website/dist
```

The site reads only `research/results/*.json` (copied by `scripts/sync-data.mjs`,
which refuses files containing text fields or API keys). Pushing to `master`
deploys it with `.github/workflows/deploy.yml` (Settings > Pages > Source: GitHub Actions).
