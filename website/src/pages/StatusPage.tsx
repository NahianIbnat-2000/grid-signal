import { useState } from "react";
import { Link } from "react-router-dom";
import { REPO } from "../App";
import { Heatmap } from "../components/charts";
import { Status, type StatusKind } from "../components/ui";
import {
  CITATION, fmtInt, pct, racesInOrder, raceName, RESEARCH_STATUS, totalComments, useOptionalData, VIDEO_LABEL,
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
      <div className="kicker">Research status</div>
      <h1>Status &amp; data coverage</h1>
      <p className="lede">What has been run, how far each result can be trusted, and how the sample is spread across races and video formats. Every
        result on this site describes <strong>sentiment expressed in comments under official Formula 1 YouTube videos about the 2025 season, collected in
        November 2026</strong>, not the views of all fans.</p>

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

      <section className="section">
        <h2>How to cite</h2>
        <div className="card"><p className="mono small" style={{ margin: 0 }}>{CITATION}</p>
          <button className="chip" style={{ marginTop: 12 }} onClick={() => { navigator.clipboard?.writeText(CITATION).then(() => setCopied(true)).catch(() => {}); }}>
            {copied ? "Copied" : "Copy citation"}</button></div>
        <p className="small muted" style={{ marginTop: 8 }}>A research website and code, not a peer-reviewed publication. Code and result files:
          {" "}<a href={REPO}>GitHub repository</a>.</p>
      </section>
    </div>
  );
}
