import { useState } from "react";
import { Link } from "react-router-dom";
import { REPO } from "../App";
import { Heatmap } from "../components/charts";
import { Status, type StatusKind } from "../components/ui";
import {
  CITATION, COMMIT, fmtInt, pct, racesInOrder, raceName, RESEARCH_STATUS, totalComments, useOptionalData, VIDEO_LABEL,
  type AllData, type StatusLevel,
} from "../data";

const KIND: Record<StatusLevel, StatusKind> = { implemented: "available", experimental: "experimental", pending: "incomplete", unavailable: "unavailable" };
const SHORT: Record<string, string> = {
  qualifying_highlights: "Quali highlights", qualifying_reactions: "Quali reactions", race_highlights: "Race highlights",
  race_reactions: "Race reactions", sprint_highlights: "Sprint highlights", sprint_reactions: "Sprint reactions",
};
const TYPES = ["qualifying_highlights", "qualifying_reactions", "race_highlights", "race_reactions", "sprint_highlights", "sprint_reactions"];

export default function StatusPage({ data }: { data: AllData }) {
  const opt = useOptionalData();
  const cov = opt?.coverage ?? null;
  const man = opt?.manifest ?? null;
  const drv = opt?.drivers ?? null;
  const [view, setView] = useState<"comments" | "after" | "week">("comments");
  const races = racesInOrder(data);
  const n = (gp: string, vt: string) => data.sentiment.rows.find((r) => r.gp_key === gp && r.video_type === vt)?.n ?? 0;
  const c = (gp: string, vt: string) => cov?.rows.find((r) => r.gp_key === gp && r.video_type === vt);
  const types = TYPES.filter((vt) => data.sentiment.rows.some((r) => r.video_type === vt));
  const maxN = Math.max(...data.sentiment.rows.map((r) => r.n));
  const val = (gp: string, vt: string) => view === "comments" ? n(gp, vt)
    : view === "after" ? (c(gp, vt)?.share_after_race_start ?? 0) : (c(gp, vt)?.share_within_7_days ?? 0);
  const [copied, setCopied] = useState(false);

  return (
    <div className="wrap page">
      <div className="kicker">Transparency</div>
      <h1>Data coverage &amp; reliability</h1>
      <p className="lede">What has been run, how far each result can be trusted, and how the sample is spread across races and video formats. Every
        result on this site describes <strong>sentiment expressed in comments under official Formula 1 YouTube videos about the 2025 season, collected in
        November 2026</strong>, not the views of all fans.</p>

      <section className="section-sm">
        <h2>What the sample contains</h2>
        {man ? <>
          <div className="table-scroll"><table>
            <thead><tr><th>Count</th><th className="n">Value</th><th>Meaning</th></tr></thead>
            <tbody>
              <tr><td>Collected</td><td className="n">{fmtInt(man.collected.comments)}</td><td className="small">Top-level comments stored from the API ({fmtInt(man.collected.unique_comment_ids)} unique IDs)</td></tr>
              <tr><td>Eligible</td><td className="n">{fmtInt(man.eligible.eligible)}</td><td className="small">Text still held. {fmtInt(man.eligible.repeated_texts ?? 0)} repeat
                another comment's exact text (short reactions such as "W" or an emoji); they come from different commenters and stay in</td></tr>
              <tr><td>Deleted on YouTube</td><td className="n">{fmtInt(man.deleted_at_refresh)}</td><td className="small">Found missing at a refresh and removed with their scores</td></tr>
              <tr><td>Scored by the model</td><td className="n">{fmtInt(Math.max(0, ...Object.values(man.inferred.comments_by_model)))}</td>
                <td className="small">{man.inferred.coverage_of_eligible != null ? `${pct(man.inferred.coverage_of_eligible)} of eligible comments` : ""}</td></tr>
              <tr><td>Name a driver or team</td><td className="n">{fmtInt(man.inferred.comments_naming_a_driver_or_team)}</td><td className="small">Comments with at least one linked driver/team</td></tr>
              <tr><td>Labelled</td><td className="n">{fmtInt(man.labelled.comments)}</td><td className="small">{Object.entries(man.labelled.by_split).map(([k, v]) => `${k} ${v}`).join(" · ")}; AI-assisted annotation</td></tr>
              {man.published && <tr><td>In published sentiment results</td><td className="n">{fmtInt(man.published.comments_in_sentiment_results)}</td><td className="small">Comments behind the race-level shares</td></tr>}
              <tr><td>Videos / channels / race weekends</td><td className="n">{man.collected.videos} / {man.collected.channels ?? "–"} / {man.collected.race_weekends}</td><td className="small">One channel: official Formula 1</td></tr>
              <tr><td>Comments written</td><td className="n">{man.collected.comments_written_between.join(" → ")}</td><td className="small">Last collected {man.collected.last_collected ?? "–"}</td></tr>
            </tbody></table></div>
          <p className="small muted">Dataset version {man.dataset_version}. Manifest generated {man.generated_at.slice(0, 10)}.</p>
        </> : <p className="small muted">The research manifest (exact collected, eligible, labelled and scored counts) appears after <code>python -m analysis.manifest</code> is run.
          Until then: {fmtInt(totalComments(data))} comments in the published results, {data.sentiment.rows.length} videos, one channel, {data.controversy.rows.length} race weekends.</p>}
      </section>

      <section className="section-sm">
        <h2>Reliability, indicator by indicator</h2>
        <p className="small muted">No single reliability score: each indicator says what limits the results in its own terms.</p>
        <div className="grid-2" style={{ gap: 16 }}>
          {[["Sampling", "One official channel, one season, public top-level comments. Highlights videos carry most comments."],
            ["Missingness", "Comments deleted before collection are absent; they are probably harsher than average."],
            ["Model error", `The best model agrees with the labels on ${pct(data.test.models.roberta_twitter.sample.accuracy)} of test comments; race-level shares are corrected, driver shares are not.`],
            ["Annotation", "Labels are AI-assisted, following a published guide; not checked against human annotators."],
            ["Generalisation", "Results describe these comment sections, not all fans, other platforms or other seasons."],
            ["Reproducibility", "Code, sampling rules and every published result file are public; comment text is not, by design."]].map(([k, v]) =>
            <div key={k} className="card"><div className="label" style={{ marginBottom: 6 }}>{k}</div><p className="small" style={{ margin: 0 }}>{v}</p></div>)}
        </div>
      </section>

      <section className="section-sm">
        <h2>Research status</h2>
        <p className="small muted">No result is independently validated: all accuracy figures are agreement with AI-assisted labels. Full evidence:
          {" "}<a href={`${REPO}/blob/master/docs/research_status.md`}>docs/research_status.md</a>.</p>
        <div className="table-scroll"><table>
          <thead><tr><th>Component</th><th>Status</th><th>What limits it</th></tr></thead>
          <tbody>{RESEARCH_STATUS.map((s) => <tr key={s.part}>
            <td>{s.to ? <Link to={s.to}>{s.part}</Link> : s.part}</td>
            <td><Status kind={KIND[s.level]}>{s.label}</Status></td>
            <td className="small">{s.note}</td></tr>)}</tbody>
        </table></div>
      </section>

      <section className="section">
        <h2>Dataset coverage</h2>
        <p>{fmtInt(totalComments(data))} comments on {data.sentiment.rows.length} videos. Audiences differ a lot: compare cells with very different counts
          with care, and prefer the intervals shown on each page.</p>
        <div className="chips" role="group" aria-label="Coverage measure" style={{ margin: "12px 0" }}>
          <button className="chip" aria-pressed={view === "comments"} onClick={() => setView("comments")}>Comments per video</button>
          <button className="chip" aria-pressed={view === "week"} onClick={() => setView("week")} disabled={!cov}>Written in first 7 days</button>
          <button className="chip" aria-pressed={view === "after"} onClick={() => setView("after")} disabled={!cov}>Written after race start</button>
        </div>
        {!cov && view === "comments" && <p className="small muted">Timing measures appear after <code>python -m analysis.coverage</code> is run.</p>}
        <div className="card">
          <Heatmap ariaLabel="comments by race and video format"
            rows={races.map((r) => ({ key: r.gp_key, label: `R${r.round} ${raceName(r.gp_key)}` }))}
            cols={types.map((vt) => ({ key: vt, label: SHORT[vt] ?? vt }))}
            value={val} max={view === "comments" ? maxN : 1}
            fmt={(x) => view === "comments" ? (x ? fmtInt(x) : "–") : pct(x)}
            tip={(gp, vt) => {
              const cc = c(gp, vt);
              return `${raceName(gp)} · ${VIDEO_LABEL[vt] ?? vt}\n${fmtInt(n(gp, vt))} comments` + (cc
                ? `\nuploaded ${cc.uploaded}\n${pct(cc.share_within_7_days)} written in the first 7 days\nmedian ${cc.median_lag_days.toFixed(0)} days after upload` +
                  (cc.share_after_race_start != null ? `\n${pct(cc.share_after_race_start)} written after the race started` : "")
                : "");
            }} />
        </div>
        <ul className="small muted" style={{ marginTop: 12 }}>
          <li>Highlights videos carry most comments; sprint formats exist at only 6 weekends.</li>
          <li>Almost all comments arrive in a video's first week, so early- and late-season videos are comparable even though they were collected at
            different ages.</li>
          <li>A few qualifying-video comments were written after the race; the event study leaves them out of its "before" stage.</li>
        </ul>
      </section>

      {drv && <section className="section-sm">
        <h2>Is there enough data for a driver comparison?</h2>
        <p>Driver-race cells by number of mentions. Cells under {drv.min_cell_size} mentions are never published; small cells have wide intervals.</p>
        <div className="table-scroll"><table>
          <thead><tr><th>Mentions in the cell</th><th className="n">Driver/team-race cells</th><th>What it supports</th></tr></thead>
          <tbody>{[[10, 49, "Rough direction only; intervals often wider than ±20 points"], [50, 199, "Comparisons between races possible for large differences"],
                   [200, 999, "Most race-to-race comparisons"], [1000, Infinity, "Fine-grained comparisons"]].map(([lo, hi, t]) =>
            <tr key={String(lo)}><td>{lo}{hi === Infinity ? "+" : `–${hi}`}</td><td className="n">{drv.by_race.filter((c) => c.n >= (lo as number) && c.n <= (hi as number)).length}</td>
              <td className="small">{t}</td></tr>)}</tbody></table></div>
      </section>}

      <section className="section">
        <h2>How to cite</h2>
        <div className="card"><p className="mono small" style={{ margin: 0 }}>{CITATION}</p>
          <button className="chip" style={{ marginTop: 12 }} onClick={() => { navigator.clipboard?.writeText(CITATION).then(() => setCopied(true)).catch(() => {}); }}>
            {copied ? "Copied" : "Copy citation"}</button></div>
        <p className="small muted" style={{ marginTop: 8 }}>Built from commit <code>{COMMIT}</code>. A research website and code, not a peer-reviewed publication. Code and result files:
          {" "}<a href={REPO}>GitHub repository</a>.</p>
      </section>
    </div>
  );
}
