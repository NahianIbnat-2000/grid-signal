import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ChartFrame, DotCI } from "../components/charts";
import { Storyline } from "../components/Storyline";
import { Evidence, PageHead, SignalCard, Status } from "../components/ui";
import {
  EVENT_LABEL, fmtInt, pct, racesInOrder, TARGET_METHOD_LABEL, useOptionalData,
  type AllData, type DriversFile, type EventStudyFile, type TargetsFile, type WithinWeekend,
} from "../data";

const SHORT_METHOD: Record<string, string> = { comment: "Whole comment", context: "Sentence-level", absa: "Aspect-based" };
/* symmetric around 0, for effect estimates: ticks at -m, -m/2, 0, m/2, m */
const symDomain = (vals: number[], step: number): [number, number] => {
  const m = Math.max(2 * step, Math.ceil(Math.max(...vals.map(Math.abs)) * 1.08 / (2 * step)) * 2 * step);
  return [-m, m];
};
const pts = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(0)}`;
const excludesZero = (ci: [number, number]) => ci[0] > 0 || ci[1] < 0;
/* include 0, pad, and make the width a multiple of 5 steps so DotCI's 5 ticks land on round numbers */
const domainOf = (vals: number[], step = 0.1): [number, number] => {
  const lo = Math.floor((Math.min(0, ...vals) - step / 4) / step) * step;
  const hi0 = Math.max(0, ...vals) + step / 4;
  const span = Math.ceil((hi0 - lo) / (5 * step)) * 5 * step;
  const r = (x: number) => Math.round(x * 1e6) / 1e6;
  return [r(lo), r(lo + span)];
};

export default function Drivers({ data }: { data: AllData }) {
  const opt = useOptionalData();
  if (opt === undefined) return <div className="wrap page"><p className="muted">Loading driver results…</p></div>;
  if (!opt.drivers) return <Pending />;
  return <Live data={data} drivers={opt.drivers} events={opt.events} targets={opt.targetsTest ?? opt.targetsDev} />;
}

/* ------------------------------------------------------------------ live page */
function Live({ data, drivers, events, targets }: {
  data: AllData; drivers: DriversFile;
  events: EventStudyFile | null; targets: TargetsFile | null;
}) {
  const [kind, setKind] = useState<"driver" | "team">("driver");
  const season = drivers.season.filter((s) => s.kind === kind && s.races_published > 0);
  const byNet = [...season].sort((a, b) => b.net - a.net);
  const storyNames = drivers.season.filter((s) => s.kind === "driver" && s.races_published >= 3).sort((a, b) => b.n - a.n).map((s) => s.target);
  const [a, setA] = useState(storyNames[0] ?? "");
  const [b, setB] = useState("");
  const rounds = useMemo(() => racesInOrder(data).map((r) => ({ round: r.round, gp_key: r.gp_key })), [data]);
  const series = [a, b].filter(Boolean).map((name, k) => ({
    name, color: k === 0 ? "var(--coral)" : "var(--cyan)", dash: k === 0 ? undefined : "6 4",
    cells: drivers.by_race.filter((c) => c.target === name),
    results: drivers.results.filter((r) => r.driver === name),
  }));
  const totalMentions = season.reduce((s, c) => s + c.n, 0);
  const dom = domainOf(byNet.flatMap((s) => [s.net_lo, s.net_hi]));
  const method = TARGET_METHOD_LABEL[drivers.method] ?? drivers.method;

  return (
    <>
      <PageHead kicker="RQ2 · Driver storylines" title="Drivers" tagline="The story behind the signal.">
        <p className="lede">How comments under official F1 videos talk about each driver and team across the 2025 season: how often they are named, how the
          comments feel <em>about them</em>, and what changes after a win or a retirement.</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 18 }}>
          <Status kind="available">{drivers.method === "comment" ? "Whole-comment sentiment per driver" : "Target-aware sentiment"}</Status>
          <Status kind={events ? "available" : "unavailable"}>{events ? "Event study" : "Event study: not run yet"}</Status>
          <Status kind="experimental">Uncorrected model shares</Status>
        </div>
      </PageHead>

      <div className="wrap page" style={{ paddingTop: 40 }}>
        <div className="grid-4">
          <SignalCard title="Driver/team mentions" value={fmtInt(drivers.total_pairs)} context="Comment–target pairs. A comment naming two drivers counts once for each." />
          <SignalCard title="Method" value={SHORT_METHOD[drivers.method] ?? drivers.method} context={`Best of three on development races${targets ? `; test macro-F1 ${targets.methods[drivers.method]?.macro_f1.toFixed(2) ?? "–"}` : ""}.`} />
          <SignalCard title="Published cells" value={fmtInt(drivers.by_race.length)} context={`Driver-race cells with at least ${drivers.min_cell_size} mentions.`} />
          <SignalCard title="Race results" value="Jolpica-F1" context="Finishing positions, DNFs and wins (CC BY-NC-SA 4.0)." />
        </div>

        {/* ---------------- season overview */}
        <section className="section-sm">
          <ChartFrame title={`Season sentiment toward each ${kind}`}
            sub="Net = the model's positive share minus its negative share, over comments that name them. Line = 95% interval for sampling only; model error is not included."
            action={<div className="chips" role="group" aria-label="Drivers or teams">
              {(["driver", "team"] as const).map((k) => <button key={k} className="chip" aria-pressed={kind === k} onClick={() => setKind(k)}>
                {k === "driver" ? "Drivers" : "Teams & FIA"}</button>)}
            </div>}>
            <DotCI ariaLabel={`season net sentiment by ${kind}`} domain={dom} nTicks={5} fmt={(x) => pts(x)} labelWidth={130}
              refLine={{ value: 0, label: "balanced" }}
              rows={byNet.map((s) => ({
                key: s.target, label: s.target, value: s.net, lo: s.net_lo, hi: s.net_hi,
                color: s.net_hi < 0 ? "var(--neg)" : s.net_lo > 0 ? "var(--pos)" : "var(--neu-ink)",
                shape: s.net_hi < 0 ? "negative" : s.net_lo > 0 ? "positive" : "dot",
                tip: `${s.target}\nnet ${pts(s.net)} pts [${pts(s.net_lo)}, ${pts(s.net_hi)}]\n${fmtInt(s.n)} mentions (${(100 * s.n / totalMentions).toFixed(1)}% of ${kind} mentions)\nshares: ▲ ${(s.positive * 100).toFixed(0)}% · ● ${(s.neutral * 100).toFixed(0)}% · ▼ ${(s.negative * 100).toFixed(0)}%`,
              }))} />
            <div className="legend" style={{ marginTop: 8 }}>
              <span><span className="shape" style={{ color: "var(--pos)" }}>▲</span>Interval above zero</span>
              <span><span className="shape" style={{ color: "var(--neu-ink)" }}>●</span>Cannot tell from zero</span>
              <span><span className="shape" style={{ color: "var(--neg)" }}>▼</span>Interval below zero</span>
            </div>
            <details className="table-view"><summary>Show as table</summary><div className="table-scroll"><table>
              <thead><tr><th>{kind === "driver" ? "Driver" : "Team"}</th><th className="n">Mentions</th><th className="n">Races</th><th className="n">▲ Positive</th>
                <th className="n">● Neutral</th><th className="n">▼ Negative</th><th className="n">Net</th><th className="n">95% CI</th></tr></thead>
              <tbody>{byNet.map((s) => <tr key={s.target}><td>{s.target}</td><td className="n">{fmtInt(s.n)}</td><td className="n">{s.races_published}</td>
                <td className="n">{(s.positive * 100).toFixed(0)}%</td><td className="n">{(s.neutral * 100).toFixed(0)}%</td><td className="n">{(s.negative * 100).toFixed(0)}%</td>
                <td className="n">{pts(s.net)}</td><td className="n">{pts(s.net_lo)} to {pts(s.net_hi)}</td></tr>)}</tbody></table></div></details>
          </ChartFrame>
          <p className="small muted" style={{ marginTop: 10 }}>Popularity is not measured here: a driver many people criticise can still have many fans. Mentions measure attention,
            net sentiment measures the tone of comments that name them. The model labels about 4 in 10 mentions neutral, so read the ranking between drivers rather
            than the levels. Unlike the race-level shares, these are not corrected for model error: {drivers.why_no_correction ?? "see Methods"}.</p>
        </section>

        {/* ---------------- storyline */}
        <section className="section">
          <div className="kicker">Season storyline</div>
          <h2>Follow one driver through the season</h2>
          <div className="controls">
            <label className="control">Driver
              <select value={a} onChange={(e) => setA(e.target.value)}>{storyNames.map((n) => <option key={n}>{n}</option>)}</select>
            </label>
            <label className="control">Compare with
              <select value={b} onChange={(e) => setB(e.target.value)}>
                <option value="">Nobody</option>
                {storyNames.filter((n) => n !== a).map((n) => <option key={n}>{n}</option>)}
              </select>
            </label>
          </div>
          <ChartFrame title={b ? `${a} vs ${b}` : a} sub="Gaps = fewer than 10 mentions that round (not published). Bold result = win; red = did not finish."
            legend={b ? <div className="legend">
              <span><span className="sw" style={{ background: "var(--coral)" }} />{a} (circles, solid)</span>
              <span><span className="sw" style={{ background: "var(--cyan)" }} />{b} (squares, dashed)</span></div> : undefined}>
            <Storyline rounds={rounds} series={series} ariaLabel={`season storyline for ${series.map((s) => s.name).join(" and ")}`} />
          </ChartFrame>
          <Evidence items={[
            ["Unit", drivers.unit], ["Method", `${method}: ${drivers.method === "context" ? "RoBERTa-Twitter scores only the sentences that name the driver" : drivers.method === "absa" ? "the model reads the comment together with the driver's name" : "whole-comment label"}`],
            ["Correction", drivers.correction], ...(drivers.why_no_correction ? [["Why no correction", drivers.why_no_correction] as [string, string]] : []), ["Video types", "All formats of a weekend pooled (qualifying, sprint and race)"],
            ["Race results", drivers.results_source ?? "not loaded"], ["Generated", new Date(drivers.generated_at).toUTCString()]]} />
        </section>

        {/* ---------------- event study */}
        <section className="section">
          <div className="kicker">Event study</div>
          <h2>Does a race result change the conversation?</h2>
          {events ? <EventStudy ev={events} /> :
            <p className="note">The event study has not been run yet (<code>python -m analysis.events.event_study</code>).</p>}
        </section>

        {/* ---------------- measurement quality */}
        {targets && <section className="section">
          <div className="kicker">Measurement check</div>
          <h2>Does target-aware sentiment beat the naive approach?</h2>
          <p>The naive way copies a comment's overall sentiment to every driver it names. That should fail on comments such as "Oscar was solid but Lando was a mess". Three
            methods were scored against the labelled targets ({fmtInt(targets.pairs)} driver/team judgements in {targets.races} {targets.split === "test" ? "test" : "development"} races).</p>
          <p className="note"><strong>Result: </strong>{Object.entries(targets.comparisons).some(([, c]) => c.ci95[0] > 0)
            ? "at least one target-aware method beats the whole-comment baseline."
            : `neither target-aware method reliably beats the whole-comment baseline${Object.entries(targets.comparisons).some(([, c]) => c.ci95[1] < 0) ? ", and scoring only the target's sentences is slightly worse" : ""}. All three reach a macro-F1 of only about ${Math.min(...Object.values(targets.methods).map((m) => m.macro_f1)).toFixed(2)}–${Math.max(...Object.values(targets.methods).map((m) => m.macro_f1)).toFixed(2)}, so driver-level sentiment is a rough signal. The page uses the method that was best on development races: ${TARGET_METHOD_LABEL[drivers.method] ?? drivers.method}.`}</p>
          <ChartFrame title="Macro-F1 on labelled targets" sub={`95% intervals: ${targets.bootstrap}. Labels: AI-assisted annotation.`}>
            <DotCI ariaLabel="target sentiment methods" domain={[0, 1]} fmt={(x) => x.toFixed(1)} labelWidth={190}
              rows={Object.entries(targets.methods).map(([k, m]) => ({
                key: k, label: TARGET_METHOD_LABEL[k] ?? k, value: m.macro_f1, lo: m.macro_f1_ci95[0], hi: m.macro_f1_ci95[1],
                color: k === drivers.method ? "var(--coral)" : "var(--series)",
                tip: `${TARGET_METHOD_LABEL[k] ?? k}\nmacro-F1 ${m.macro_f1.toFixed(3)} [${m.macro_f1_ci95[0].toFixed(3)}, ${m.macro_f1_ci95[1].toFixed(3)}]\naccuracy ${m.accuracy.toFixed(3)}\ncomments naming 2+ targets: ${m.multi_target_comments.macro_f1?.toFixed(3) ?? "–"} (n=${m.multi_target_comments.n})`,
              }))} />
          </ChartFrame>
          <div className="table-scroll" style={{ marginTop: 14 }}><table>
            <thead><tr><th>Comparison</th><th className="n">Difference</th><th className="n">95% CI</th><th>Reading</th></tr></thead>
            <tbody>{Object.entries(targets.comparisons).map(([k, c]) => <tr key={k}>
              <td>{k.split(" - ").map((x) => TARGET_METHOD_LABEL[x] ?? x).join(" vs ")}</td><td className="n">{c.diff >= 0 ? "+" : ""}{c.diff.toFixed(3)}</td>
              <td className="n">{c.ci95[0].toFixed(3)} to {c.ci95[1].toFixed(3)}</td>
              <td>{excludesZero(c.ci95) ? (c.diff > 0 ? "Better than baseline" : "Worse than baseline") : "No reliable difference"}</td></tr>)}</tbody>
          </table></div>
          <p className="small muted" style={{ marginTop: 10 }}>Entity linker (names, nicknames, team principals): finds {(targets.linker.recall * 100).toFixed(0)}% of labelled targets.
            Comments that refer to a driver only by "he" or by implication are missed.</p>
        </section>}

        <p style={{ marginTop: 32 }}><Link to="/methods">How the driver and event estimates are built →</Link></p>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ event study block */
function EventStudy({ ev }: { ev: EventStudyFile }) {
  const ww = Object.values(ev.within_weekend);
  const net = ww.filter((r) => r.outcome === "net"), share = ww.filter((r) => r.outcome === "share");
  const rowsFor = (rs: WithinWeekend[], scale: number, unit: string) => rs
    .sort((x, y) => Number(!!x.placebo) - Number(!!y.placebo))
    .map((r) => ({
      key: r.event, label: EVENT_LABEL[r.event] ?? r.event, value: r.estimate * scale, lo: r.ci95[0] * scale, hi: r.ci95[1] * scale,
      group: r.placebo ? "Placebo" : "Event", muted: r.placebo,
      color: r.placebo ? "var(--slate)" : excludesZero(r.ci95) ? "var(--coral)" : "var(--neu-ink)",
      tip: `${EVENT_LABEL[r.event] ?? r.event}${r.placebo ? " (placebo: should be zero)" : ""}\neffect ${(r.estimate * scale).toFixed(1)} ${unit} [${(r.ci95[0] * scale).toFixed(1)}, ${(r.ci95[1] * scale).toFixed(1)}]\n${r.n_driver_weekends} driver-weekends${r.n_treated != null ? `, ${r.n_treated} with the event` : ""}\n${excludesZero(r.ci95) ? "interval excludes zero" : "interval includes zero"}`,
    }));
  const netRows = rowsFor(net, 100, "pts"), shareRows = rowsFor(share, 1, "per 1,000");
  const dnf = ev.within_weekend["net|dnf"], win = ev.within_weekend["net|win"];
  const say = (r: WithinWeekend | undefined, what: string) => !r ? null :
    excludesZero(r.ci95)
      ? <li><strong>{what}:</strong> net sentiment toward the driver moves by <strong>{pts(r.estimate)} pts</strong> (95% CI {pts(r.ci95[0])} to {pts(r.ci95[1])}) from qualifying to race videos, relative to other drivers that weekend.</li>
      : <li><strong>{what}:</strong> no reliable change ({pts(r.estimate)} pts, 95% CI {pts(r.ci95[0])} to {pts(r.ci95[1])}).</li>;
  const et = ev.event_time_dnf;
  const placeboFails = ww.filter((r) => r.placebo && excludesZero(r.ci95));
  const rb = ev.robustness_no_driver_fe ?? {};
  const robust = rb["net|dnf|no_driver_fe"] && rb["net|next_dnf|no_driver_fe"]
    ? { dnf: rb["net|dnf|no_driver_fe"], plac: rb["net|next_dnf|no_driver_fe"] } : null;

  return (
    <>
      <p>Every weekend has a <strong>before</strong> stage (qualifying videos, published before the race) and an <strong>after</strong> stage (race videos). For each
        driver we take the change in how comments talk about them from before to after, and compare drivers who had an event with the other drivers in the
        same weekend. Driver fixed effects remove each driver's usual before-to-after change, so β compares a driver's event weekends with the same driver's other weekends.</p>
      <div className="eq" aria-label="estimating equation">Δy<sub>d,w</sub> = α<sub>w</sub> + γ<sub>d</sub> + β · Event<sub>d,w</sub> + ε<sub>d,w</sub>
        <span className="muted" style={{ marginLeft: 16 }}>Δy = after − before; α<sub>w</sub> = weekend, γ<sub>d</sub> = driver effect</span></div>
      {ev.timing
        ? <p className="small muted">Stages use comment time: {pct(ev.timing.share_posted_before_race)} of qualifying-video comments were written before the race
            and count as "before"; {pct(ev.timing.share_posted_within_7_days)} of race-video comments were written within 7 days and count as "after".</p>
        : <p className="note"><strong>Being re-run.</strong> These estimates assign stages by video type only. Comments were collected long after the season, so
            qualifying videos also hold comments written after the race. A comment-time filter has been added; the numbers below will be replaced when the
            analysis is re-run.</p>}
      <ul>{say(dnf, "After a DNF")}{say(win, "After a win")}</ul>
      {placeboFails.length > 0 && <p className="note"><strong>Warning:</strong> a placebo test is not zero ({placeboFails.map((r) => EVENT_LABEL[r.event]).join(", ")}).
        Drivers who have the event may differ in ways the model does not capture, so treat the effects above as associations, not causal estimates.</p>}
      {robust && <p className="small muted">Why driver fixed effects: without them, the DNF estimate was {pts(robust.dnf.estimate)} pts but the placebo (next race's DNF) was
        almost as large, {pts(robust.plac.estimate)} pts (95% CI {pts(robust.plac.ci95[0])} to {pts(robust.plac.ci95[1])}). Drivers who retire often are discussed less kindly after
        races in general; the fixed effects remove that.</p>}
      <div className="grid-2" style={{ marginTop: 18 }}>
        <ChartFrame title="Effect on net sentiment" sub="Points on the −100 to +100 net scale; dashed line = no effect. Grey = placebo tests, which should sit on zero.">
          <DotCI ariaLabel="event effects on net sentiment" domain={symDomain(netRows.flatMap((r) => [r.lo, r.hi]), 5)} nTicks={4}
            fmt={(x) => x.toFixed(0)} labelWidth={170} refLine={{ value: 0, label: "" }} rows={netRows} />
        </ChartFrame>
        <ChartFrame title="Effect on attention" sub="Change in mentions per 1,000 comments, before → after.">
          <DotCI ariaLabel="event effects on attention" domain={symDomain(shareRows.flatMap((r) => [r.lo, r.hi]), 5)} nTicks={4}
            fmt={(x) => x.toFixed(0)} labelWidth={170} refLine={{ value: 0, label: "" }} rows={shareRows} />
        </ChartFrame>
      </div>

      {et && <div style={{ marginTop: 24 }}>
        <ChartFrame title="Does a DNF still matter in later races?" sub={`Net sentiment around a DNF, relative to the race before (k = −1). Stacked design, ${et.stacks} DNFs with clean controls; intervals cluster by driver.`}>
          <DotCI ariaLabel="event time around a DNF" domain={symDomain(et.coefficients.flatMap((c) => c.ci95), 0.05)} nTicks={4} fmt={pts} labelWidth={140}
            refLine={{ value: 0, label: "" }}
            rows={et.coefficients.map((c) => ({
              key: String(c.k), label: c.k === 0 ? "DNF race" : c.k < 0 ? `${-c.k} race${c.k < -1 ? "s" : ""} before` : `${c.k} race${c.k > 1 ? "s" : ""} after`,
              value: c.estimate, lo: c.ci95[0], hi: c.ci95[1], muted: c.reference,
              color: c.reference ? "var(--slate)" : excludesZero(c.ci95) ? "var(--coral)" : "var(--neu-ink)",
              tip: c.reference ? "Reference period (set to 0)" : `k = ${c.k}\n${pts(c.estimate)} pts [${pts(c.ci95[0])}, ${pts(c.ci95[1])}]`,
            }))} />
        </ChartFrame>
        <p className="small muted" style={{ marginTop: 8 }}>The races before the DNF are a check: if they are far from zero, drivers who later retire were already discussed differently, and the
          DNF estimate should be read with care.</p>
      </div>}

      <Evidence title="Assumptions and limits" items={[
        ["Identifying assumption", "Without the event, the driver's before-to-after change would equal their usual change plus that weekend's common shift"],
        ["Placebo", "The next race's DNF or win, assigned to this weekend (controlling for this weekend's), should show no effect"],
        ["Weights", `Harmonic mean of before/after mentions; driver-weekends with fewer than ${ev.min_mentions_per_stage} mentions in a stage are dropped`],
        ["Inference", "Cluster bootstrap over weekends (999 draws); event-time chart clusters over drivers"],
        ["Measurement", "Outcome is model-estimated sentiment; classifier errors add noise and pull estimates toward zero"],
        ["Multiple tests", "Several events and two outcomes are tested; treat an interval that barely excludes zero with care"],
        ["Scope", ev.note]]} />
    </>
  );
}

/* ------------------------------------------------------------------ pending */
function Pending() {
  return (
    <>
      <PageHead kicker="RQ2 · Driver storylines" title="Drivers" tagline="The story behind the signal.">
        <p className="lede">Profiles of how each driver and team is discussed across the season.</p>
        <div style={{ marginTop: 18 }}><Status kind="incomplete">Method built · results not published yet</Status></div>
      </PageHead>
      <div className="wrap page prose">
        <h2 style={{ marginTop: 0 }}>What this page needs</h2>
        <p>Driver pages use <strong>target-aware sentiment</strong>: "Amazing drive from Leclerc, but Ferrari ruined the strategy" is positive about Leclerc and
          negative about Ferrari. Copying the whole comment's sentiment to every name would mislead, so this page stays empty until the target-aware results
          are computed and checked against the labelled targets.</p>
        <table>
          <thead><tr><th>Step</th><th>Status</th></tr></thead>
          <tbody>
            <tr><td>Entity linker (names, nicknames, team principals)</td><td><Status kind="available">Built</Status></td></tr>
            <tr><td>Target-aware methods compared on labelled targets</td><td><Status kind="incomplete">Awaiting run</Status></td></tr>
            <tr><td>Sentiment per driver and race, with correction and intervals</td><td><Status kind="incomplete">Awaiting run</Status></td></tr>
            <tr><td>Event study: DNFs, wins, podiums (Jolpica-F1 results)</td><td><Status kind="incomplete">Awaiting run</Status></td></tr>
          </tbody>
        </table>
        <p><Link to="/monitor">Meanwhile, explore race-level signals in the Signal Monitor →</Link></p>
      </div>
    </>
  );
}
