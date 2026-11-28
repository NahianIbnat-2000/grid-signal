import { useMemo } from "react";
import { Link } from "react-router-dom";
import { ChartFrame, DistBar, DotCI, SentimentLegend } from "../components/charts";
import { Evidence, PageEnd } from "../components/ui";
import { fmtInt, mean, pct, useOptionalData, type AllData } from "../data";

/* INSIDE THE SIGNAL. Case study 01: chosen by evidence, not drama: the race that ranks as most divided under both
   corrected and uncorrected shares. Every number below is read from the published result files; the on-track facts
   are from the race reports listed in Sources. */
const GP = "belgian grand prix";
const CORE = ["qualifying_highlights", "qualifying_reactions", "race_highlights", "race_reactions"];
const STAGE_LABEL: Record<string, string> = {
  sprint_highlights: "Sprint highlights", sprint_reactions: "Sprint reactions",
  qualifying_highlights: "Qualifying highlights", qualifying_reactions: "Qualifying reactions",
  race_highlights: "Race highlights", race_reactions: "Race reactions",
};
const ORDER = ["sprint_highlights", "sprint_reactions", "qualifying_highlights", "qualifying_reactions", "race_highlights", "race_reactions"];
const SOURCES = [
  ["Formula1.com race report", "https://www.formula1.com/en/latest/article/piastri-wins-wet-dry-belgian-gp-after-late-pressure-from-title-rival-and.7QmPcUP90MvR5iX0w3j91"],
  ["FIA race report", "https://api.fia.com/news/f1-piastri-takes-belgian-grand-prix-victory-ahead-norris-and-leclerc"],
  ["ESPN race recap", "https://www.espn.com/f1/story/_/id/45827239"],
  ["NBC Sports race report", "https://www.nbcnewyork.com/news/sports/oscar-piastri-wins-belgian-grand-prix-spa-lando-norris/6349512/"],
];
const pts = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(0)}`;

export default function Inside({ data }: { data: AllData }) {
  const opt = useOptionalData();
  const race = data.controversy.rows.find((r) => r.gp_key === GP)!;
  const rank = [...data.controversy.rows].sort((a, b) => b.disagreement - a.disagreement).findIndex((r) => r.gp_key === GP) + 1;
  const rows = ORDER.map((vt) => data.sentiment.rows.find((r) => r.gp_key === GP && r.video_type === vt)).filter((r) => !!r);
  const season = (vt: string) => data.sentiment.rows.filter((r) => r.video_type === vt);

  // robustness: rank on uncorrected shares
  const rawRank = useMemo(() => {
    const by = data.controversy.rows.map((r) => {
      const v = data.sentiment.rows.filter((x) => x.gp_key === r.gp_key && CORE.includes(x.video_type));
      const p = mean(v.map((x) => x.raw_positive)), n = mean(v.map((x) => x.raw_negative));
      return { gp: r.gp_key, d: p + n - (p - n) ** 2 };
    }).sort((a, b) => b.d - a.d);
    return by.findIndex((x) => x.gp === GP) + 1;
  }, [data]);
  const corners = rows.filter((r) => r.adj_neutral < 0.01);

  // stage contrast: race videos vs qualifying videos (corrected negative share)
  const negQ = mean(rows.filter((r) => r.video_type.startsWith("qualifying")).map((r) => r.adj_negative));
  const negR = mean(rows.filter((r) => r.video_type.startsWith("race")).map((r) => r.adj_negative));
  const seasonNegQ = mean(["qualifying_highlights", "qualifying_reactions"].flatMap((vt) => season(vt).map((r) => r.adj_negative)));
  const seasonNegR = mean(["race_highlights", "race_reactions"].flatMap((vt) => season(vt).map((r) => r.adj_negative)));

  const above = rows.filter((r) => r.adj_negative_lo > mean(season(r.video_type).map((x) => x.adj_negative)));

  // volume vs the season's median video of the same format
  const vol = rows.map((r) => {
    const ns = season(r.video_type).map((x) => x.n).sort((a, b) => a - b);
    const med = ns.length % 2 ? ns[(ns.length - 1) / 2] : (ns[ns.length / 2 - 1] + ns[ns.length / 2]) / 2;
    return { vt: r.video_type, n: r.n, ratio: r.n / med };
  });

  // topics in race videos: this race vs the season average (shown topics only)
  const topicShift = useMemo(() => {
    const raceVt = ["race_highlights", "race_reactions"];
    return data.topics.topics.filter((t) => t.show).map((t) => {
      const here = mean(data.topics.prevalence.filter((p) => p.gp_key === GP && raceVt.includes(p.video_type) && p.topic === t.id).map((p) => p.share));
      const all = mean(data.topics.prevalence.filter((p) => raceVt.includes(p.video_type) && p.topic === t.id).map((p) => p.share));
      return { name: t.name, kind: t.kind, here, all, diff: here - all };
    }).sort((a, b) => b.diff - a.diff);
  }, [data]);
  const up = topicShift.slice(0, 3), down = topicShift.slice(-2).reverse();

  // drivers: this race vs their season
  const drv = opt?.drivers;
  const drows = drv ? drv.by_race.filter((c) => c.gp_key === GP && c.n >= 100).sort((a, b) => b.n - a.n).slice(0, 8).map((c) => ({
    c, s: drv.season.find((s) => s.target === c.target)!,
  })) : [];
  const biggest = [...drows].sort((a, b) => Math.abs(b.c.net - b.s.net) - Math.abs(a.c.net - a.s.net))[0];

  return (
    <>
      <section className="dark grid-bg">
        <div className="wrap" style={{ paddingTop: 72, paddingBottom: 56 }}>
          <div className="kicker">Inside the Signal · Case study 01</div>
          <h1 style={{ maxWidth: 900 }}>Spa 2025: a rain-delayed race and the most divided comment section of the season</h1>
          <p className="headline" style={{ marginTop: 12 }}>The Stories Behind the Statistics.</p>
          <p className="desc" style={{ maxWidth: 720 }}>Round {race.round}, the Belgian Grand Prix. {fmtInt(race.attention)} comments on the four core videos,
            disagreement {race.disagreement.toFixed(2)} (95% CI {race.disagreement_ci[0].toFixed(2)} to {race.disagreement_ci[1].toFixed(2)}), ranked #{rank} of
            {" "}{data.controversy.rows.length}. What the comments show, and what they cannot.</p>
        </div>
      </section>

      <div className="wrap page" style={{ paddingTop: 48 }}>
        <div className="story">
          <section>
            <div className="story-num">01</div>
            <h2>What happened on track</h2>
            <p>The race on 27 July 2025 was held back by heavy rain: the start was suspended during the formation lap and the field waited about 80 minutes. It
              then ran four laps behind the Safety Car before a rolling start. Oscar Piastri passed polesitter Lando Norris on the first racing lap and won, with
              Norris second, Charles Leclerc third and Max Verstappen fourth. The win stretched Piastri's championship lead over his team-mate to 16 points. It
              was also Red Bull's first race after Christian Horner was removed as team principal. Spa was a sprint weekend.</p>
            <p className="small muted">Facts from the race reports listed under Sources at the end.</p>
          </section>

          <section>
            <div className="story-num">02</div>
            <h2>Why this race</h2>
            <p>Not because it looked dramatic. It is the race whose ranking holds up best: #{rank} for disagreement with corrected shares, #{rawRank} with the
              model's uncorrected shares, and in the top three in {pct(race.p_top3_disagreement)} of 1,000 resamples{race.p_top3_disagreement >= Math.max(...data.controversy.rows.map((r) => r.p_top3_disagreement)) ? ", more than any other race" : ""}.</p>
          </section>

          <section>
            <div className="story-num">03</div>
            <h2>What the data covers</h2>
            <p>{rows.length} videos from the official F1 channel, {fmtInt(rows.reduce((s, r) => s + r.n, 0))} comments including the sprint.</p>
            <ChartFrame title="Sentiment mix by video, Belgian GP" sub="Corrected shares. Rows in order of the weekend." legend={<SentimentLegend />}>
              <div style={{ display: "grid", gap: 14 }}>
                {rows.map((r) => {
                  const v = vol.find((x) => x.vt === r.video_type)!;
                  return <div key={r.video_type} style={{ display: "grid", gridTemplateColumns: "minmax(0,170px) minmax(0,1fr)", gap: 14, alignItems: "center" }}>
                    <div className="small"><strong>{STAGE_LABEL[r.video_type]}</strong><br /><span className="muted mono">{fmtInt(r.n)} · {v.ratio.toFixed(1)}× season median</span>
                      {r.adj_neutral < 0.01 && <><br /><span className="small" style={{ color: "var(--coral)" }}>neutral at boundary</span></>}</div>
                    <DistBar neg={r.adj_negative} neu={r.adj_neutral} pos={r.adj_positive} labels />
                  </div>;
                })}
              </div>
            </ChartFrame>
            {corners.length > 0 && <p className="note" style={{ marginTop: 12 }}><strong>Read with care:</strong> on {corners.length} of these videos
              ({corners.map((r) => STAGE_LABEL[r.video_type].toLowerCase()).join(", ")}) the correction pushes the neutral share to 0%. The model labelled
              about {pct(mean(corners.map((r) => r.raw_neutral)))} of those comments neutral; the correction moves them to positive or negative. That
              raises this race's disagreement score. The ranking survives without the correction (#{rawRank}), the exact level does not.</p>}
          </section>

          <section>
            <div className="story-num">04</div>
            <h2>What changed across the weekend</h2>
            <p>After the race, comments turned more negative: the corrected negative share averages {pct(negQ)} on the qualifying videos and {pct(negR)} on
              the race videos. The season average shift is smaller ({pct(seasonNegQ)} to {pct(seasonNegR)}).</p>
            <ChartFrame title="Negative share: Belgian GP vs season average" sub="Corrected share, 95% interval. Grey = season average for the same format.">
              <DotCI ariaLabel="negative share by video, Belgian GP vs season" domain={[0, 1]} fmt={(x) => pct(x)} labelWidth={180}
                rows={rows.flatMap((r) => [
                  { key: r.video_type, label: STAGE_LABEL[r.video_type], value: r.adj_negative, lo: r.adj_negative_lo, hi: r.adj_negative_hi, color: "var(--neg)",
                    shape: "negative" as const, group: STAGE_LABEL[r.video_type],
                    tip: `Belgian GP · ${STAGE_LABEL[r.video_type]}\nnegative ${pct(r.adj_negative)} [${pct(r.adj_negative_lo)}, ${pct(r.adj_negative_hi)}]\nraw model share ${pct(r.raw_negative)} · ${fmtInt(r.n)} comments` },
                  { key: r.video_type + "-s", label: "season", value: mean(season(r.video_type).map((x) => x.adj_negative)), color: "var(--slate)", muted: true,
                    group: STAGE_LABEL[r.video_type], tip: `Season average, ${STAGE_LABEL[r.video_type]}` }])} />
            </ChartFrame>
            <p className="small muted">The intervals are wide. {above.length
              ? <>Video by video, only the {above.map((r) => STAGE_LABEL[r.video_type].toLowerCase()).join(" and ")} sit clearly above the season average; the others overlap it.</>
              : <>No single video sits clearly above the season average.</>}</p>
          </section>

          <section>
            <div className="story-num">05</div>
            <h2>What people talked about</h2>
            <p>Compared with an average race, the race videos had more of: {up.map((t, i) => <span key={t.name}>{i > 0 && (i === up.length - 1 ? " and " : ", ")}
              <strong>{t.name}</strong> ({pct(t.here, 1)} vs {pct(t.all, 1)})</span>)}; and less of {down.map((t, i) => <span key={t.name}>{i > 0 && " and "}
              {t.name.toLowerCase()} ({pct(t.here, 1)} vs {pct(t.all, 1)})</span>)}.</p>
            <p className="small muted">Topic shares are descriptive (no intervals) and most comments fit no topic. Topic names are labels added to word lists, not
              verified summaries of what was said.</p>
          </section>

          {drv && drows.length > 0 && <section>
            <div className="story-num">06</div>
            <h2>Who the comments were about</h2>
            <p>The most-named drivers and teams that weekend, against their own season level.
              {biggest && <> The largest gap: <strong>{biggest.c.target}</strong>, {pts(biggest.c.net)} at Spa vs {pts(biggest.s.net)} over the season.</>}</p>
            <ChartFrame title="Net sentiment toward each target: Spa vs season" sub="Model shares (uncorrected); line = 95% sampling interval. Grey = season.">
              <DotCI ariaLabel="driver net sentiment at Spa vs season" domain={[-1, 1]} fmt={pts} labelWidth={150} refLine={{ value: 0, label: "" }} nTicks={4}
                rows={drows.flatMap(({ c, s }) => [
                  { key: c.target, label: c.target, value: c.net, lo: c.net_lo, hi: c.net_hi, group: c.target,
                    color: c.net_lo > 0 ? "var(--pos)" : c.net_hi < 0 ? "var(--neg)" : "var(--neu-ink)",
                    shape: c.net_lo > 0 ? "positive" as const : c.net_hi < 0 ? "negative" as const : "dot" as const,
                    tip: `${c.target} at Spa\nnet ${pts(c.net)} [${pts(c.net_lo)}, ${pts(c.net_hi)}]\n${fmtInt(c.n)} mentions` },
                  { key: c.target + "-s", label: "season", value: s.net, lo: s.net_lo, hi: s.net_hi, group: c.target, color: "var(--slate)", muted: true,
                    tip: `${c.target}, season\nnet ${pts(s.net)} · ${fmtInt(s.n)} mentions` }])} />
            </ChartFrame>
          </section>}

          <section>
            <div className="story-num">{drv ? "07" : "06"}</div>
            <h2>What the evidence supports, and what it does not</h2>
            <div className="grid-2" style={{ gap: 20 }}>
              <div className="card"><div className="label" style={{ marginBottom: 8 }}>Supported</div><ul>
                <li>Positive and negative comments sat side by side more than at almost any other race, under both corrected and uncorrected shares.</li>
                <li>Race videos drew a higher negative share than the qualifying videos.</li>
                {biggest && <li>{biggest.c.target} was discussed differently at Spa than over the season.</li>}
              </ul></div>
              <div className="card"><div className="label" style={{ marginBottom: 8 }}>Not supported</div><ul>
                <li>That the rain delay, the start or any one incident caused the reaction. Timing lines up; the data cannot separate causes.</li>
                <li>That fans were split into camps. The score measures mixed sentiment, not stance.</li>
                <li>That this reflects all F1 fans. These are commenters on one channel's videos.</li>
              </ul></div>
            </div>
            <p style={{ marginTop: 16 }}><strong>Other explanations to keep open:</strong> criticism of the delay decision and of the race being processional can
              sit next to praise for the winner in the same comment section; large fan bases of the drivers involved raise both positive and negative counts; and the
              model's weak handling of neutral comments affects this race's level more than most (see step 03).</p>
          </section>
        </div>

        <Evidence title="Evidence: where every number comes from" items={[
          ["Sentiment shares", "sentiment_by_race.json: RoBERTa-Twitter labels, corrected with per-video-type error rates; 95% bootstrap intervals"],
          ["Disagreement, rank, P(top 3)", "controversy_by_race.json: 4 core videos weighted equally; 1,000 bootstrap draws"],
          ["Uncorrected rank", "Recomputed on this page from the raw shares in sentiment_by_race.json"],
          ["Topics", "topics.json: NMF topic shares per video; race videos averaged"],
          ["Drivers", drv ? "drivers_by_race.json: whole-comment method, uncorrected; normal-approximation intervals" : "not loaded"],
          ["On-track facts", "Race reports listed under Sources"]]} />

        <section className="section-sm">
          <h2>Sources</h2>
          <ul>{SOURCES.map(([t, u]) => <li key={u}><a href={u}>{t}</a></li>)}</ul>
        </section>

        <PageEnd
          finding="Spa 2025 had the most mixed comment section of the season, and race videos turned more negative than qualifying videos."
          limit="It cannot say why. Weather, the start, the result and the size of the drivers' fan bases all overlap in time."
          next={[{ to: "/controversy", label: "Controversy", why: "how Spa compares with every other race" },
                 { to: "/monitor?race=" + encodeURIComponent(GP), label: "Signal Monitor", why: "Spa in the season timeline" },
                 { to: "/drivers", label: "Drivers", why: "each driver's whole season" }]} />
        <p className="small muted" style={{ marginTop: 24 }}>More case studies will be added only where the data supports them. <Link to="/status">Data coverage</Link> shows which races have enough comments.</p>
      </div>
    </>
  );
}
