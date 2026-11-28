#!/usr/bin/env bash
# 30-day refresh cycle: re-fetch comment text, then rebuild every published result,
# so no published derived metric is older than 30 days (needed until YouTube
# confirms the derived-metrics amendment). Run from the repo root with the venv active:
#   bash scripts/refresh_cycle.sh
set -euo pipefail

# Load the API key from .env (handles Windows line endings). The key is never printed.
if [ -f .env ]; then set -a; source <(tr -d '\r' < .env); set +a; fi
if [ -z "${YOUTUBE_API_KEY:-}" ]; then echo "YOUTUBE_API_KEY is not set (check .env)"; exit 1; fi

python -m pipelines.retention refresh              # re-fetch text; drop deleted/edited comments' scores
python -m models.infer_corpus                       # re-score edited comments
python -m models.infer_targets                      # re-score their driver mentions
python -m analysis.sentiment.aggregate --labels all
python -m analysis.polarization.controversy
python -m analysis.topics.nmf_topics --k 15
python -m analysis.drivers.storylines
python -m analysis.events.event_study
python -m analysis.coverage
python -m analysis.manifest
echo "Done. Now: git add . && git commit -m \"30-day refresh\" && git push"
