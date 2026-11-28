# GRID SIGNAL

**Beyond the Race. Decode the Reaction.**

An independent NLP research observatory on sentiment, narratives and
disagreement in Formula 1 online discussion. Not affiliated with or endorsed
by Formula 1, the FIA, any team, or YouTube.

## Status

| Component | State |
|---|---|
| Feasibility report | Draft: `docs/feasibility_report.md` |
| Data access register | `data/manifests/data_access_register.yaml` |
| YouTube ingestion (quota, pagination, backoff, dedup) | Built, tested offline, **not yet run on real data** |
| 30-day retention + refresh | Built, tested offline |
| Jolpica race calendar | Built, tested offline |
| Privacy-safe aggregate export | Built, tested offline |
| Annotation guide v1.0 + labelling workbook + agreement check | Built, tested offline |
| Pilot (3 races, 12 videos) | Collected; diagnostics only, not findings |
| Models (6, dev + test), corrected shares, controversy, topics | Done |
| Website: The Signal Room redesign (React + Vite, GitHub Pages) | Done: `website/`, see `docs/design_audit.md` |
| Driver-level (target-aware) sentiment: entity linker, 3 methods compared | Built, tested offline |
| Event study: within-weekend DiD + stacked event time (DNF, win, podium) | Built, tested offline |
| Media framing (RQ5) | Out of scope: no licensed media text (see Methods) |

Author: Nahian Ibnat. Results are model estimates on one channel and one season; see the Methods page for limits.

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
