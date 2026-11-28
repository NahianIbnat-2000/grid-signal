import { useState } from "react";
import { ChartFrame, Confusion, DotCI } from "../components/charts";
import { CsvButton, Evidence, PageEnd, SignalCard, Status } from "../components/ui";
import { downloadCSV, FAMILY_LABEL, fmtInt, MODEL_LABEL, pct, VIDEO_LABEL, wilson, type AllData, type BaselinesFile } from "../data";

const FAMILY_COLOR: Record<string, string> = { lexicon: "var(--neu-ink)", classical_ml: "var(--series)", transformer: "var(--coral)" };
const FAMILY_SHAPE: Record<string, "dot" | "positive" | "negative"> = { lexicon: "dot", classical_ml: "negative", transformer: "positive" };

export default function Models({ data }: { data: AllData }) {
  const [split, setSplit] = useState<"test" | "dev">("test");
  const B = split === "test" ? data.test : data.dev;
  const names = Object.keys(B.models).sort((a, b) => B.models[b].sample.macro_f1 - B.models[a].sample.macro_f1);
  const [sel, setSel] = useState("roberta_twitter");
  const M = B.models[sel] ?? B.models[names[0]];
  const vader = B.models.vader.sample.macro_f1;
  const dist = B.counts.label_distribution;
  const cm = data.test.models.roberta_twitter.sample.confusion.matrix;
  const negToNeu = cm[0][1] / (cm[0].reduce((a, b) => a + b, 0) || 1);

  return (
    <div className="wrap page">
      <div className="kicker">RQ3 · The research lab</div>
      <h1>Model Arena</h1>
      <p className="lede">Six sentiment models scored on the same labelled F1 comments, split by race so no event appears in both development and test.
        Deep learning is not assumed to win.</p>

      <div className="grid-4" style={{ marginTop: 28 }}>
        <SignalCard title="Evaluation sample" value={B.counts.scored_3class} context={`comments · ${B.races} races (${split})`} />
        <SignalCard title="Best macro-F1" value={B.models[names[0]].sample.macro_f1.toFixed(2)} context={MODEL_LABEL[names[0]]} />
        <SignalCard title="VADER baseline" value={vader.toFixed(2)} context="Lexicon, no training" />
        <SignalCard title="Test runs" value="1" context="Logged in the repository" />
      </div>

      <div className="controls">
        <div className="control"><span>Evaluation set</span>
          <div className="seg">
            <button aria-pressed={split === "test"} onClick={() => setSplit("test")}>Test · {data.test.races} races</button>
            <button aria-pressed={split === "dev"} onClick={() => setSplit("dev")}>Development · {data.dev.races} races</button>
          </div></div>
        <Status kind="available">Real evaluation artifacts</Status>
        {split === "dev" && <Status kind="experimental">Optimistic: used for tuning</Status>}
      </div>
      {split === "dev" && <p className="note warn">The development set was used to choose models and settings. DistilBERT looked +0.10 better than VADER here and only
        +0.03 on the untouched test races.</p>}

      <ChartFrame title="Macro-F1 with 95% interval" sub="Higher is better. Intervals come from resampling whole races."
        legend={<div className="legend">{Object.entries(FAMILY_LABEL).map(([f, l]) =>
          <span key={f}><span className="shape" style={{ color: FAMILY_COLOR[f] }}>{f === "transformer" ? "▲" : f === "classical_ml" ? "▼" : "●"}</span>{l}</span>)}</div>}>
        <DotCI ariaLabel="macro-F1 by model" domain={[0.2, 0.8]} fmt={(x) => x.toFixed(1)} labelWidth={240} refLine={{ value: vader, label: "VADER" }}
          rows={names.map((n) => { const m = B.models[n]; return {
            key: n, label: MODEL_LABEL[n] ?? n, value: m.sample.macro_f1, lo: m.sample.macro_f1_ci95[0], hi: m.sample.macro_f1_ci95[1],
            color: FAMILY_COLOR[m.family], shape: FAMILY_SHAPE[m.family],
            tip: `${MODEL_LABEL[n]}\nmacro-F1 ${m.sample.macro_f1.toFixed(3)} [${m.sample.macro_f1_ci95[0].toFixed(2)}–${m.sample.macro_f1_ci95[1].toFixed(2)}]\naccuracy ${pct(m.sample.accuracy, 1)}` }; })} />
      </ChartFrame>

      <section className="section-sm">
        <div className="table-scroll card" style={{ padding: 0 }}><table>
          <thead><tr><th>Model</th><th>Family</th><th>Training</th><th className="n">Macro-F1</th><th className="n">Accuracy</th><th className="n">Weighted-F1</th>
            <th className="n">vs VADER [95% CI]</th><th className="n">Calib. error</th><th className="n">ms / comment</th></tr></thead>
          <tbody>{names.map((n) => { const m = B.models[n], c = B.comparisons[`${n} - vader`]; return (
            <tr key={n}><td><strong>{MODEL_LABEL[n]}</strong></td><td>{FAMILY_LABEL[m.family]}</td>
              <td className="small">{m.training.replace(/rounds \((\d),?\)/, "round $1")}</td>
              <td className="n">{m.sample.macro_f1.toFixed(3)}</td><td className="n">{pct(m.sample.accuracy, 1)}</td><td className="n">{m.sample.weighted_f1.toFixed(3)}</td>
              <td className="n">{c ? `${c.diff >= 0 ? "+" : ""}${c.diff.toFixed(3)} [${c.ci95[0].toFixed(2)}, ${c.ci95[1].toFixed(2)}]` : "—"}</td>
              <td className="n">{m.ece !== undefined ? m.ece.toFixed(2) : "—"}</td><td className="n">{m.ms_per_comment.toFixed(1)}</td></tr>); })}</tbody>
        </table></div>
        <CsvButton onClick={() => downloadCSV(`grid-signal_models_${split}.csv`, names.map((n) => {
          const m = B.models[n], c = B.comparisons[`${n} - vader`];
          return { model: MODEL_LABEL[n], family: m.family, macro_f1: m.sample.macro_f1, ci_low: m.sample.macro_f1_ci95[0], ci_high: m.sample.macro_f1_ci95[1],
            accuracy: m.sample.accuracy, weighted_f1: m.sample.weighted_f1, diff_vs_vader: c?.diff ?? null, diff_ci_low: c?.ci95[0] ?? null,
            diff_ci_high: c?.ci95[1] ?? null, calibration_error: m.ece ?? null, ms_per_comment: m.ms_per_comment, n: m.sample.n };
        }), [`GRID SIGNAL: sentiment model comparison, ${split} split (${B.races} races, ${B.counts.scored_3class} comments)`,
             `Labels: ${B.gold_labels_by.join(", ")} (AI-assisted annotation; not human-validated). 95% CIs: ${B.bootstrap}`])} />
      </section>

      <section className="section">
        <div className="controls"><div className="control"><label htmlFor="m">Inspect model</label>
          <select id="m" value={sel} onChange={(e) => setSel(e.target.value)}>{names.map((n) => <option key={n} value={n}>{MODEL_LABEL[n]}</option>)}</select></div></div>
        <div className="split">
          <ChartFrame title="Where it goes wrong" sub="Rows = label, columns = prediction.">
            <Confusion labels={M.sample.confusion.labels} matrix={M.sample.confusion.matrix} />
            <table style={{ marginTop: 12 }}>
              <thead><tr><th>Class</th><th className="n">Precision</th><th className="n">Recall</th><th className="n">F1</th></tr></thead>
              <tbody>{Object.entries(M.sample.per_class).map(([c, v]) =>
                <tr key={c}><td>{c}</td><td className="n">{v.precision.toFixed(2)}</td><td className="n">{v.recall.toFixed(2)}</td><td className="n">{v.f1.toFixed(2)}</td></tr>)}</tbody>
            </table>
          </ChartFrame>
          <ChartFrame title="Performance by subgroup" sub="Macro-F1. Faded rows have fewer than 20 comments.">
            <DotCI ariaLabel="macro-F1 by subgroup" domain={[0, 1]} fmt={(x) => x.toFixed(1)} labelWidth={200}
              rows={Object.entries(M.subgroups).map(([g, v]) => ({ key: g, label: g.startsWith("video: ") ? VIDEO_LABEL[g.slice(7)] ?? g : g,
                value: v.macro_f1, color: "var(--series)", muted: v.n < 20, tip: `${g}\nmacro-F1 ${v.macro_f1.toFixed(3)} · n = ${v.n}` }))} />
          </ChartFrame>
        </div>
      </section>

      <ErrorLab B={data.test} />

      <section className="section split">
        <div className="panel-dark">
          <div className="kicker">Why F1 language is hard</div>
          <h3>Generic sentiment models meet the paddock</h3>
          <ul style={{ paddingLeft: 18, color: "var(--on-dark-2)" }}>
            <li style={{ listStyle: "none", marginLeft: -18, fontSize: ".85rem" }}>Examples below are written for illustration, not quoted from comments.</li>
            <li><strong style={{ color: "#fff" }}>Sarcasm and irony.</strong> Ironic praise such as "great job, another masterpiece" after a bad pit stop reads as positive to a word counter.</li>
            <li><strong style={{ color: "#fff" }}>Nicknames.</strong> Mocking nicknames ("Slowson") carry the negativity without any negative word.</li>
            <li><strong style={{ color: "#fff" }}>Entity attribution.</strong> One comment can praise a driver and attack the team; a single label cannot hold both.</li>
            <li><strong style={{ color: "#fff" }}>Racing terms.</strong> "Box", "undercut", "DNF" or "binned it" are neutral or negative in ways general models never learned.</li>
          </ul>
          <p>On the test races, the best model labels {pct(negToNeu)} of negative comments as neutral. Published shares are corrected for this.</p>
        </div>
        <div>
          <h3>Research evidence</h3>
          <Evidence title="Dataset & evaluation sample" items={[
            ["Data", "Official F1 YouTube channel, 2025 season, 108 videos"],
            ["Split", `${data.dev.races} development races / ${data.test.races} test races, no overlap`],
            ["Sample", `${B.counts.labelled} labelled (${split}); ${B.counts.scored_3class} scored on 3 classes`],
            ["Label mix", Object.entries(dist).map(([k, v]) => `${k} ${v}`).join(" · ")],
            ["Uncertainty", B.bootstrap]]} />
          <Evidence title="Label definitions" items={[
            ["Annotation", "AI-assisted (Claude Opus 5.5), following the published guide; no human validation round"],
            ["Classes", "positive · negative · neutral · mixed · off-topic; mixed and off-topic excluded from scoring"],
            ["Also labelled", "sarcasm, up to 3 driver/team targets with target sentiment, uncertainty flag"]]} />
          <Evidence title="Model provenance" items={[
            ["VADER", "vaderSentiment, MIT"], ["TF-IDF models", "scikit-learn; trained on DynaSent round 2 (CC BY 4.0)"],
            ["RoBERTa-Twitter", "cardiffnlp/twitter-roberta-base-sentiment-latest, CC BY 4.0, inference only"],
            ["DistilBERT-SST2", "distilbert-base-uncased-finetuned-sst-2-english, Apache-2.0, inference only"],
            ["Fine-tuning on F1 data", "none"]]} />
        </div>
      </section>

      <PageEnd
        finding={<>RoBERTa-Twitter agrees with the labels clearly more often than a word list or review-trained classifiers. Every model falls apart on
          sarcastic comments.</>}
        limit="All scores are agreement with AI-assisted labels on 18 races of one channel; they do not show agreement with human readers."
        next={[{ to: "/observatory", label: "Sentiment", why: "what the chosen model measures, race by race" },
               { to: "/drivers", label: "Drivers", why: "the harder task: sentiment toward one driver" },
               { to: "/methods", label: "Research", why: "evaluation design in full" }]} />
    </div>
  );
}

/* WHERE THE MODELS FAIL: only categories that were annotated. Accuracy with Wilson intervals, per model,
   against the same model on the rest of the test set. */
const CATS: { key: string; label: string; inGroup: string; outGroup?: string; what: string }[] = [
  { key: "sarcasm", label: "Sarcasm", inGroup: "sarcasm=yes", outGroup: "sarcasm=no", what: "Comments the annotation marked sarcastic" },
  { key: "entity", label: "Names a driver or team", inGroup: "mentions driver/team", outGroup: "no driver/team", what: "Comments that name at least one driver or team" },
  { key: "short", label: "Short comments", inGroup: "short (<8 words)", outGroup: "long (>=8 words)", what: "Fewer than 8 words" },
  { key: "unsure", label: "Hard to label", inGroup: "annotator unsure", what: "Comments the annotation flagged as uncertain" },
];
const NOT_ANNOTATED = ["Irony without sarcasm markers", "Driver nicknames", "Negation", "Motorsport vocabulary", "Context-dependent meaning"];

function ErrorLab({ B }: { B: BaselinesFile }) {
  const [cat, setCat] = useState(CATS[0].key);
  const C = CATS.find((c) => c.key === cat)!;
  const names = Object.keys(B.models).sort((a, b) => B.models[b].sample.macro_f1 - B.models[a].sample.macro_f1);
  const rows = names.flatMap((n) => {
    const sg = B.models[n].subgroups, g = sg[C.inGroup];
    if (!g) return [];
    const o = C.outGroup ? sg[C.outGroup] : { n: B.models[n].sample.n, accuracy: B.models[n].sample.accuracy, macro_f1: B.models[n].sample.macro_f1 };
    const ci = wilson(Math.round(g.accuracy * g.n), g.n), co = wilson(Math.round(o.accuracy * o.n), o.n);
    return [
      { key: n, label: MODEL_LABEL[n], value: g.accuracy, lo: ci[0], hi: ci[1], group: MODEL_LABEL[n], color: "var(--coral)",
        tip: `${MODEL_LABEL[n]} · ${C.label}
accuracy ${pct(g.accuracy)} [${pct(ci[0])}, ${pct(ci[1])}]
n = ${g.n}` },
      { key: n + "-o", label: C.outGroup ? "rest" : "all", value: o.accuracy, lo: co[0], hi: co[1], group: MODEL_LABEL[n], color: "var(--slate)", muted: true,
        tip: `${MODEL_LABEL[n]} · ${C.outGroup ?? "all test comments"}
accuracy ${pct(o.accuracy)} · n = ${o.n}` }];
  });
  const n = B.models[names[0]].subgroups[C.inGroup]?.n ?? 0;
  const agr = (B.agreement ?? []).filter((r) => r.group === "all" || r.group === (C.key === "sarcasm" ? "sarcasm" : C.inGroup));
  return (
    <section className="section">
      <div className="kicker">Model error laboratory</div>
      <h2>Where the models fail</h2>
      <p>Does a transformer understand F1 comments better, or only score higher on average? Pick a kind of comment to see how each model does on it,
        compared with the rest of the test set. Only categories that were annotated are shown.</p>
      <div className="chips" role="group" aria-label="Comment category" style={{ margin: "12px 0" }}>
        {CATS.map((c) => <button key={c.key} className="chip" aria-pressed={cat === c.key} onClick={() => setCat(c.key)}>{c.label}</button>)}
      </div>
      <ChartFrame title={`Accuracy on: ${C.label.toLowerCase()} (n = ${fmtInt(n)} test comments)`}
        sub={`${C.what}. Coral = this category; grey = ${C.outGroup ? "the rest of the test set" : "all test comments"}. Wilson 95% intervals (ignore clustering by race, so slightly narrow).`}>
        <DotCI ariaLabel={`accuracy by model on ${C.label}`} domain={[0, 1]} fmt={(x) => pct(x)} labelWidth={190} rows={rows} />
      </ChartFrame>
      {C.key === "sarcasm" && <p className="note" style={{ marginTop: 12 }}>On the {n} sarcastic test comments every model is close to or below one in three
        correct, the level of guessing among three classes. The transformer's advantage on ordinary comments does not carry over to sarcasm. The intervals are wide
        with so few examples; for the stronger models they still stay below their accuracy on other comments, while the TF-IDF models are weak everywhere,
        so their gap is small.</p>}
      {agr.length > 0 && <div className="table-scroll" style={{ marginTop: 16 }}><table>
        <thead><tr><th>Models compared</th><th>Comments</th><th className="n">n</th><th className="n">Disagree</th><th className="n">First right</th><th className="n">Second right</th><th className="n">Neither</th></tr></thead>
        <tbody>{agr.map((r) => <tr key={r.a + r.b + r.group}><td>{MODEL_LABEL[r.a]} vs {MODEL_LABEL[r.b]}</td><td>{r.group}</td><td className="n">{r.n}</td>
          <td className="n">{pct(r.disagree_share)}</td><td className="n">{r.a_right ?? "–"}</td><td className="n">{r.b_right ?? "–"}</td><td className="n">{r.neither_right ?? "–"}</td></tr>)}</tbody>
      </table><p className="small muted">Where two models give different labels on the same comment, who was right. Cells under 10 comments are not shown.</p></div>}
      {!B.agreement && <p className="small muted" style={{ marginTop: 12 }}>Model-vs-model disagreement on the same comments will appear after the next evaluation
        run (the export was added after the published run).</p>}
      <p className="small muted" style={{ marginTop: 12 }}><strong>Not annotated, so not measured:</strong> {NOT_ANNOTATED.join(", ")}. Driver-versus-team
        attribution is tested separately on the <a href="#/drivers">Drivers</a> page.</p>
    </section>
  );
}
