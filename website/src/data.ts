import { useEffect, useState } from "react";

export type CI = [number, number];

export interface SentimentRow {
  gp_key: string; video_type: string; n: number;
  raw_negative: number; raw_neutral: number; raw_positive: number;
  adj_negative: number; adj_negative_lo: number; adj_negative_hi: number;
  adj_neutral: number; adj_neutral_lo: number; adj_neutral_hi: number;
  adj_positive: number; adj_positive_lo: number; adj_positive_hi: number;
}
export interface ControversyRow {
  gp_key: string; attention: number; negativity: number; negativity_ci: CI;
  net_sentiment: number; net_sentiment_ci: CI; disagreement: number; disagreement_ci: CI;
  p_top3_disagreement: number; round: number; race_name: string; race_start_utc: string;
}
export interface Topic {
  id: number; name: string; kind: string; show: boolean; note: string;
  top_words: string[]; overall_share: number; stability: number;
}
export interface TopicsFile {
  generated_at: string; method: string; unassigned_share: number; labels_by: string;
  stability: { mean: number; method: string }; topics: Topic[];
  prevalence: { gp_key: string; video_type: string; topic: number; share: number }[];
}
export interface Metrics {
  n: number; accuracy: number; macro_f1: number; weighted_f1: number; macro_f1_ci95: CI;
  per_class: Record<string, { precision: number; recall: number; f1: number }>;
  confusion: { labels: string[]; matrix: number[][] };
}
export interface ModelResult {
  family: string; training: string; licence: string; ms_per_comment: number;
  sample: Metrics; population_weighted: Metrics; ece?: number;
  subgroups: Record<string, { n: number; macro_f1: number; accuracy: number }>;
  dynasent_test_macro_f1?: number; neutral_band?: number;
}
export interface BaselinesFile {
  split: string; generated_at: string; races: number; bootstrap: string; gold_labels_by: string[];
  counts: { labelled: number; scored_3class: number; label_distribution: Record<string, number> };
  models: Record<string, ModelResult>;
  comparisons: Record<string, { diff: number; ci95: CI; share_resamples_a_better: number }>;
}
export interface AllData {
  sentiment: { generated_at: string; correction: string; gold_labels_by: string[]; rows: SentimentRow[] };
  controversy: { generated_at: string; rows: ControversyRow[] };
  topics: TopicsFile;
  test: BaselinesFile;
  dev: BaselinesFile;
}

let cache: Promise<AllData> | null = null;
function load(): Promise<AllData> {
  const get = (f: string) => fetch(`./data/${f}.json`).then((r) => {
    if (!r.ok) throw new Error(`${f}: ${r.status}`);
    return r.json();
  });
  cache ??= Promise.all([get("sentiment_by_race"), get("controversy_by_race"), get("topics"),
    get("baselines_test"), get("baselines_dev")])
    .then(([sentiment, controversy, topics, test, dev]) => ({ sentiment, controversy, topics, test, dev }));
  return cache;
}

export function useData(): { data: AllData | null; error: string | null } {
  const [data, setData] = useState<AllData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { load().then(setData).catch((e) => setError(String(e))); }, []);
  return { data, error };
}

/* ---------- labels & helpers ---------- */
export const VIDEO_TYPES = ["qualifying_highlights", "qualifying_reactions", "race_highlights", "race_reactions"] as const;
export const VIDEO_LABEL: Record<string, string> = {
  qualifying_highlights: "Qualifying highlights",
  qualifying_reactions: "Qualifying driver reactions",
  race_highlights: "Race highlights",
  race_reactions: "Race driver reactions",
  sprint_highlights: "Sprint highlights",
  sprint_reactions: "Sprint driver reactions",
};
export const MODEL_LABEL: Record<string, string> = {
  vader: "VADER (lexicon)",
  vader_tuned: "VADER, threshold tuned",
  tfidf_logreg: "TF-IDF + Logistic Regression",
  tfidf_svm: "TF-IDF + Linear SVM",
  roberta_twitter: "RoBERTa-Twitter (transformer)",
  distilbert_sst2: "DistilBERT-SST2 (transformer)",
  distilbert_dynasent_ft: "DistilBERT fine-tuned on DynaSent",
};
export const FAMILY_LABEL: Record<string, string> = {
  lexicon: "Lexicon", classical_ml: "Classical ML", transformer: "Transformer",
};

export function raceName(gp: string): string {
  const base = gp.replace(/ grand prix$/, "").replace(/\b\w/g, (c) => c.toUpperCase()).replace("Sao Paulo", "São Paulo");
  return `${base} GP`;
}
export const pct = (x: number, d = 0) => `${(x * 100).toFixed(d)}%`;
export const f3 = (x: number) => x.toFixed(3);
export const fmtInt = (x: number) => x.toLocaleString("en-US");

export function roundOf(data: AllData): Record<string, number> {
  return Object.fromEntries(data.controversy.rows.map((r) => [r.gp_key, r.round]));
}
export function lastUpdated(data: AllData): string {
  const ts = [data.sentiment.generated_at, data.controversy.generated_at, data.topics.generated_at,
    data.test.generated_at].sort().at(-1)!;
  return new Date(ts).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}
export function totalComments(data: AllData): number {
  return data.sentiment.rows.reduce((s, r) => s + r.n, 0);
}
export function racesInOrder(data: AllData) {
  return [...data.controversy.rows].sort((a, b) => a.round - b.round);
}
export const TOPIC_DESC: Record<string, string> = {
  "Title race & predictions": "Who will win the championship; predictions for the next race.",
  "Boring races & calendar": "Complaints that races or tracks are dull, often Monaco; calendar talk.",
  "Car pace & safety car": "Which car is fastest, plus safety-car periods (two ideas that share words).",
  "Penalties & pit stops": "Penalties, pit stops and what happened on track.",
  "\"World champion\" talk": "Calling a driver a (future) world champion or champion material.",
  "Driver of the day / best driver": "Driver of the day votes and who drove best.",
  "Best driver & car of the season": "Season-level rankings of drivers and cars.",
  "Rookies": "The 2025 rookie class and first-season performances.",
  "\"Simply lovely\" catchphrase": "A recurring radio catchphrase used as a meme.",
  "\"Great job\" praise": "Short praise for a drive or for the video.",
  "\"Let's go\" cheering": "Cheering and hope for a driver or team.",
  "GOAT talk": "\"Greatest of all time\" claims and replies.",
  "Happy & sad reactions": "Emotional reactions: joy, sadness, relief.",
  "Pole laps & 'insane' moments": "Excitement about pole laps and spectacular moments.",
};
export const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(xs.length, 1);

/* ---------- optional result files (driver storylines, event study) ---------- */
export interface DriverCell {
  target: string; kind: "driver" | "team"; n: number;
  raw_negative: number; raw_neutral: number; raw_positive: number;
  negative: number; neutral: number; positive: number; net: number; net_lo: number; net_hi: number;
}
export interface DriverRaceCell extends DriverCell { gp_key: string; round?: number; share_of_comments: number }
export interface SeasonCell extends DriverCell { races_published: number }
export interface RaceResult {
  round: number; gp_key: string; driver: string; team: string; grid: number; position: number | null;
  position_text: string; status: string; win: boolean; podium: boolean; dnf: boolean; dsq: boolean;
}
export interface DriversFile {
  generated_at: string; unit: string; method: string; correction: string; calibration_macro_f1: number;
  min_cell_size: number; total_pairs: number; note: string; results_source: string | null; why_no_correction?: string;
  season: SeasonCell[]; by_race: DriverRaceCell[]; results: RaceResult[];
}
export interface Estimate { estimate: number; ci95: CI; share_draws_positive?: number; draws?: number }
export interface WithinWeekend extends Estimate {
  outcome: "net" | "share"; event: string; placebo?: boolean; n_driver_weekends: number;
  n_treated: number | null; weekends: number; driver_fe?: boolean; controls?: string[]; mean_change_treated?: number | null; mean_change_others?: number;
}
export interface EventStudyFile {
  generated_at: string; method: string; min_mentions_per_stage: number; results_source: string; note: string;
  within_weekend: Record<string, WithinWeekend>;
  robustness_no_driver_fe?: Record<string, WithinWeekend>;
  event_time_dnf: null | { window: number; stacks: number; rows: number; coefficients: (Estimate & { k: number; reference?: boolean })[] };
}
export interface TargetMethod {
  family: string; training: string; licence: string; macro_f1: number; macro_f1_ci95: CI; accuracy: number; n: number;
  drivers_only_macro_f1: number; multi_target_comments: { n: number; macro_f1: number | null };
  confusion: { labels: string[]; matrix: number[][] };
}
export interface TargetsFile {
  split: string; generated_at: string; pairs: number; comments: number; races: number; bootstrap: string;
  gold_labels_by: string[]; chosen_method: string; gold_distribution: Record<string, number>;
  linker: { recall: number; precision_lower_bound: number; per_target: Record<string, { labelled: number; found: number }> };
  methods: Record<string, TargetMethod>;
  comparisons: Record<string, { diff: number; ci95: CI; share_resamples_a_better: number }>;
}
export interface OptionalData {
  drivers: DriversFile | null; events: EventStudyFile | null; targetsDev: TargetsFile | null; targetsTest: TargetsFile | null;
}

let optCache: Promise<OptionalData> | null = null;
function loadOptional(): Promise<OptionalData> {
  // A missing file (404, or an HTML fallback page) means "not published yet".
  const get = (f: string) => fetch(`./data/${f}.json`).then(async (r) => {
    if (!r.ok) return null;
    try { return await r.json(); } catch { return null; }
  }).catch(() => null);
  optCache ??= Promise.all([get("drivers_by_race"), get("event_study"), get("targets_dev"), get("targets_test")])
    .then(([drivers, events, targetsDev, targetsTest]) => ({ drivers, events, targetsDev, targetsTest }));
  return optCache;
}
export function useOptionalData(): OptionalData | undefined {
  const [d, setD] = useState<OptionalData | undefined>(undefined);
  useEffect(() => { loadOptional().then(setD); }, []);
  return d;
}

export const TARGET_METHOD_LABEL: Record<string, string> = {
  comment: "Whole comment (baseline)", context: "Target sentences only", absa: "Aspect-based DeBERTa",
};
export const EVENT_LABEL: Record<string, string> = {
  dnf: "Did not finish", win: "Race win", podium: "Podium (incl. wins)", gained5: "+5 places gained",
  next_dnf: "Placebo: next DNF", next_win: "Placebo: next win",
};

/* ---------- the three research questions, used on Home, Research and FAQ ---------- */
export const RQS = [
  { id: "RQ1", short: "Season", q: "How do fans react across the 2025 season?",
    parts: [["a", "Tone: how positive or negative are comments, race by race?", "/observatory", "Sentiment"],
            ["b", "Topics: what do fans talk about, and when?", "/narratives", "Narratives"],
            ["c", "Division: which races split fans, not just upset them?", "/controversy", "Controversy"]] as [string, string, string, string][] },
  { id: "RQ2", short: "Drivers", q: "How are individual drivers discussed, and do race results change it?",
    parts: [["", "Sentiment toward each driver and team, and an event study of DNFs, wins and places gained.", "/drivers", "Drivers"]] as [string, string, string, string][] },
  { id: "RQ3", short: "Models", q: "Can sentiment models read F1 comments reliably?",
    parts: [["", "Six models, from a word list to transformers, scored on the same labelled comments.", "/models", "Models"]] as [string, string, string, string][] },
] as const;

/* data range padded outward to the nearest 0.05 (scatter axes follow the data, never clip it) */
export const padDomain = (v: number[]): [number, number] =>
  [Math.floor((Math.min(...v) - 0.02) * 20) / 20, Math.ceil((Math.max(...v) + 0.02) * 20) / 20];
