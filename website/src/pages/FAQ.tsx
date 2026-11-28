import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { REPO } from "../App";
import { CITATION, fmtInt, lastUpdated, raceName, RQS, totalComments, useOptionalData, type AllData } from "../data";

type QA = [string, ReactNode];

export default function FAQ({ data }: { data: AllData }) {
  const opt = useOptionalData();
  const [all, setAll] = useState(false);
  const best = data.test.models.roberta_twitter, vader = data.test.models.vader;
  const stable = [...data.controversy.rows].filter((r) => r.p_top3_disagreement >= 0.5)
    .sort((a, b) => b.p_top3_disagreement - a.p_top3_disagreement).map((r) => raceName(r.gp_key));
  const labelled = data.test.counts.labelled + data.dev.counts.labelled;
  const dnf = opt?.events?.within_weekend["net|dnf"];

  const groups: { id: string; title: string; items: QA[] }[] = [
    { id: "start", title: "Start here", items: [
      ["What is GRID SIGNAL?", <p>A research project that measures how Formula 1 fans react online. It reads {fmtInt(totalComments(data))} public comments under
        official F1 YouTube videos from all {data.controversy.rows.length} races of the 2025 season and turns them into charts of tone, topics, division and
        driver reputation, each with its uncertainty shown.</p>],
      ["What questions does it answer?", <ol>{RQS.map((r) => <li key={r.id}><strong>{r.id}.</strong> {r.q}{" "}
        {r.parts.map(([, , to, label], i) => <span key={to}>{i > 0 && " · "}<Link to={to}>{label}</Link></span>)}</li>)}</ol>],
      ["Where should I start?", <>
        <p><strong>Two minutes:</strong> the <Link to="/">home page</Link>, which gives one finding per question.</p>
        <p><strong>Five minutes:</strong> <Link to="/inside">Inside the Signal</Link>, a guided case study of one race weekend.</p>
        <p><strong>Ten minutes:</strong> the <Link to="/monitor">Signal Monitor</Link> (the whole season on one screen; click any race), then the
          {" "}<Link to="/controversy">Controversy</Link> and <Link to="/drivers">Drivers</Link> pages.</p>
        <p><strong>Checking the work:</strong> <Link to="/models">Models</Link> (how accurate the measurement is) and <Link to="/methods">Research</Link> (every
          method, limit and reference).</p></>],
      ["What are the main findings?", <ul>
        <li>A transformer trained on tweets (RoBERTa-Twitter) reads F1 comments best: macro-F1 {best.sample.macro_f1.toFixed(2)} against {vader.sample.macro_f1.toFixed(2)} for
          a standard word list. Every model still struggles with F1 slang and sarcasm.</li>
        <li>Negative is not the same as divided. Only {stable.join(", ")} are reliably among the three most divided races.</li>
        <li>Two-thirds of comments are quick reactions with no topic. Real discussion centres on the title race, penalties and boring races.</li>
        {opt?.drivers && <li>Midfield drivers get the warmest comments; the stewards and top teams get the most criticism.</li>}
        {dnf && <li>Retirements go with sharply worse tone toward the driver, but a placebo test shows this tracks runs of bad form, so it is an association.</li>}
      </ul>],
    ] },
    { id: "data", title: "The data", items: [
      ["Where do the comments come from?", <p>From the official Formula 1 YouTube channel, collected with the YouTube Data API under YouTube's terms. Only public
        top-level comments are used. Race calendar and results come from Jolpica-F1.</p>],
      ["Which videos, and why those?", <p>The same formats every weekend: qualifying highlights, drivers' reactions after qualifying, race highlights and drivers'
        reactions after the race (plus sprint formats at 6 weekends), {data.sentiment.rows.length} videos in all. The rule was fixed before reading any comment.
        Picking videos by views would oversample dramatic races and bias the results.</p>],
      ["Does this represent all F1 fans?", <p>No. It represents people who comment under official F1 videos, mostly in English. Comments deleted before collection
        are missing, and those are probably harsher than average.</p>],
      ["Can I read the comments?", <p>No. YouTube's terms and basic privacy rules mean comment text is kept privately for at most 30 days and never published.
        The site shows only totals, shares and model results for groups of at least 10 comments. No usernames are stored on the site.</p>],
      ["How current is it?", <p>The results were generated on {lastUpdated(data)}. The site does not update live.</p>],
    ] },
    { id: "method", title: "How it is measured", items: [
      ["How is sentiment measured?", <p>A pretrained language model (RoBERTa-Twitter) labels each comment positive, neutral or negative. It was chosen because it
        scored best of six models on comments from races it was not tuned on.</p>],
      ["Who checked the model?", <p>{fmtInt(labelled)} comments were labelled using AI-assisted annotation (Claude) following a published guide, and the models
        were scored against those labels. Scores therefore measure agreement with those labels, not with a panel of human readers.</p>],
      ["What does \"corrected\" mean?", <p>Every model makes mistakes, for example calling some negative comments neutral. The model's error rates, measured on
        the labelled comments, are used to adjust the race-level shares. Driver-level shares are not corrected; the Research page explains why.</p>],
      ["What is net sentiment?", <p>Positive share minus negative share, from −100 (all negative) to +100 (all positive). Zero means balanced, not neutral.</p>],
      ["What is the difference between negativity and disagreement?", <p>Negativity is how many comments are negative. Disagreement is high when positive and
        negative comments are both common, so a race everyone hated scores high on negativity but low on disagreement.</p>],
      ["How are drivers detected?", <p>By names, first names, nicknames, common misspellings and team bosses (“Toto” counts as Mercedes). About 13% of
        driver mentions are missed, mostly comments that only say “he”.</p>],
      ["Is the DNF finding causal?", <p>Not cleanly. The method compares how a driver's tone changes from qualifying videos to race videos on weekends with and
        without the event. A placebo test, using the <em>next</em> race's DNF, should show nothing but shows a similar drop. So the result reflects runs of bad
        form, not one retirement on its own. The analysis also filters comments by the time they were written, so post-race comments on qualifying videos
        do not count as "before"; this changed almost nothing, because 96% were written before the race.</p>],
    ] },
    { id: "reading", title: "Reading the charts", items: [
      ["What do the bands and lines around points mean?", <p>95% intervals: the range the true value plausibly lies in, given the sample and the model's
        errors. Two races whose intervals overlap a lot cannot be told apart.</p>],
      ["What do ▲ ● ▼ mean?", <p>Positive, neutral and negative. Shapes are always shown next to colour so the charts work for colour-blind readers and in print.</p>],
      ["What does \"Not available yet\" mean?", <p>That control or chart needs data the project does not have. The site never fills a gap with made-up values.</p>],
      ["Can I see the numbers behind a chart?", <p>Most charts have a “Show as table” option. Every published result file is in the <a href={REPO}>repository</a>.</p>],
    ] },
    { id: "glossary", title: "Glossary", items: [
      ["Macro-F1", <p>A model accuracy score from 0 to 1 that weights the three classes (positive, neutral, negative) equally, so a model cannot score well by
        only getting the most common class right.</p>],
      ["Sentiment prevalence", <p>The share of comments in a group that are positive, neutral or negative. GRID SIGNAL reports it corrected for model error where
        it can.</p>],
      ["Target-aware sentiment", <p>Sentiment toward one named driver or team, not the comment as a whole. "Max was great, Lando was a mess" is positive for one
        and negative for the other.</p>],
      ["Difference-in-differences", <p>Compares the change over time for a group that had an event with the change for a group that did not, so shifts that hit
        everyone cancel out.</p>],
      ["Confidence interval", <p>A range that shows how uncertain an estimate is. Here, 95% intervals come from re-running the analysis on resampled data
        (a bootstrap).</p>],
      ["Topic modelling", <p>An algorithm (here NMF) that groups comments by the words they share. Topic names are human-readable labels added afterwards.</p>],
      ["Polarization / disagreement", <p>On this site, disagreement means positive and negative comments are both common. It is a sentiment mix, not evidence
        that people split into opposing camps.</p>],
      ["Calibration", <p>Whether a model's confidence matches how often it is right. A well-calibrated model that says 80% is right about 80% of the time.</p>],
    ] },
    { id: "project", title: "About the project", items: [
      ["Who made it?", <p>Nahian Ibnat. See <Link to="/about">About</Link>.</p>],
      ["How far can I trust each result?", <p>See <Link to="/status">Data coverage &amp; reliability</Link>: every component is marked run, experimental, pending or
        unavailable, with what limits it, plus how the sample is spread across races and formats.</p>],
      ["How do I cite it?", <p className="mono small">{CITATION}</p>],
      ["Is it affiliated with Formula 1?", <p>No. It is independent and not endorsed by Formula 1, the FIA, any team, YouTube or Google.</p>],
      ["What is not covered?", <p>How the media frames F1 compared with fans. That needs article text, and most outlets' terms do not allow collecting it.</p>],
      ["Can I reproduce it?", <p>Yes, with your own YouTube API key. Code, sampling rules, the annotation guide and step-by-step commands are in the
        {" "}<a href={REPO}>GitHub repository</a>.</p>],
    ] },
  ];

  return (
    <div className="wrap page">
      <div className="kicker">Help</div>
      <h1>Frequently asked questions</h1>
      <p className="lede">Everything a first-time visitor needs: what the project is, where the data comes from, how to read the charts, and what the results can
        and cannot tell you.</p>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", marginTop: 18 }}>
        {groups.map((g) => <a key={g.id} className="chip" href={`#${g.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(g.id)?.scrollIntoView(); }}>{g.title}</a>)}
        <button className="chip" onClick={() => setAll(!all)} aria-pressed={all}>{all ? "Collapse all" : "Expand all"}</button>
      </div>
      <div className="prose" style={{ maxWidth: 820 }}>
        {groups.map((g) => <section key={g.id} id={g.id} className="faq-group">
          <h2>{g.title}</h2>
          {g.items.map(([q, a], i) => <details key={`${q}-${all}`} className="faq" open={all || (g.id === "start" && i < 2)}>
            <summary>{q}</summary><div>{a}</div></details>)}
        </section>)}
      </div>
    </div>
  );
}
