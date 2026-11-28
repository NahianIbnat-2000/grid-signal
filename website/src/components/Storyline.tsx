import { useState } from "react";
import { useWidth } from "./charts";
import { raceName, type DriverRaceCell, type RaceResult } from "../data";

export interface Series { name: string; cells: DriverRaceCell[]; results: RaceResult[]; color: string; dash?: string }

/* Driver storyline: three lanes on one round axis.
   1. attention  (mentions per 100 comments)  2. net sentiment toward the driver, 95% band
   3. race result from Jolpica (position, DNF, win). Gaps = fewer than 10 mentions (suppressed). */
export function Storyline({ rounds, series, ariaLabel }: {
  rounds: { round: number; gp_key: string }[]; series: Series[]; ariaLabel: string;
}) {
  const { ref, w } = useWidth<HTMLDivElement>();
  const [sel, setSel] = useState<number | null>(null);
  const l = w < 520 ? 40 : 54, r = 12;
  const laneA = { top: 22, h: 62 }, laneB = { top: 118, h: 170 }, laneC = { top: 316, h: 22 * series.length };
  const H = laneC.top + laneC.h + 30;
  const n = rounds.length;
  const x = (i: number) => l + ((i + 0.5) / n) * (w - l - r);
  const bw = Math.max(3, ((w - l - r) / n) * (series.length > 1 ? 0.34 : 0.55));

  const at = (s: Series, gp: string) => s.cells.find((c) => c.gp_key === gp);
  const res = (s: Series, gp: string) => s.results.find((x) => x.gp_key === gp);
  const allCells = series.flatMap((s) => s.cells);
  const shareMax = Math.max(0.01, ...allCells.map((c) => c.share_of_comments)) * 100;
  const yA = (v: number) => laneA.top + laneA.h - (v / shareMax) * laneA.h;
  const lo = Math.floor(Math.min(-0.4, ...allCells.map((c) => c.net_lo)) * 10) / 10;
  const hi = Math.ceil(Math.max(0.4, ...allCells.map((c) => c.net_hi)) * 10) / 10;
  const yB = (v: number) => laneB.top + laneB.h - ((v - lo) / (hi - lo)) * laneB.h;

  const pathFor = (s: Series, f: (c: DriverRaceCell) => number) => {
    let d = "", open = false;
    rounds.forEach((rd, i) => {
      const c = at(s, rd.gp_key);
      if (!c) { open = false; return; }
      d += `${open ? "L" : "M"}${x(i)},${yB(f(c))} `;
      open = true;
    });
    return d;
  };
  const bandFor = (s: Series) => {
    // one polygon per run of consecutive published rounds
    const runs: number[][] = [];
    let cur: number[] = [];
    rounds.forEach((rd, i) => { if (at(s, rd.gp_key)) cur.push(i); else if (cur.length) { runs.push(cur); cur = []; } });
    if (cur.length) runs.push(cur);
    return runs.map((run) => {
      const up = run.map((i) => `${x(i)},${yB(at(s, rounds[i].gp_key)!.net_hi)}`);
      const dn = [...run].reverse().map((i) => `${x(i)},${yB(at(s, rounds[i].gp_key)!.net_lo)}`);
      return run.length === 1 ? null : `M${up.join(" L")} L${dn.join(" L")} Z`;
    }).filter(Boolean) as string[];
  };
  const resultText = (rr?: RaceResult) => !rr ? "–" : rr.dsq ? "DSQ" : rr.dnf ? "DNF" : rr.position_text;
  const step = w < 560 ? 3 : 1;
  const selRound = sel !== null ? rounds[sel] : null;

  return (
    <div ref={ref} className="story" style={{ position: "relative" }}>
      <svg width={w} height={H} role="img" aria-label={ariaLabel}>
        <text className="lane-lab" x={0} y={laneA.top - 8}>MENTIONS PER 100 COMMENTS</text>
        <text className="lane-lab" x={0} y={laneB.top - 8}>{w < 560 ? "NET SENTIMENT · 95% BAND" : "NET SENTIMENT TOWARD THE DRIVER (POSITIVE − NEGATIVE) · 95% BAND"}</text>
        <text className="lane-lab" x={0} y={laneC.top - 8}>{w < 560 ? "RESULT (1 = WIN, ✕ = DNF; TAP FOR DETAIL)" : "RACE RESULT"}</text>
        {sel !== null && <rect x={x(sel) - (w - l - r) / n / 2} y={laneA.top - 2} width={(w - l - r) / n} height={laneC.top + laneC.h - laneA.top + 4}
          fill="var(--coral)" opacity={0.08} />}

        {/* lane A */}
        <line className="gridline" x1={l} x2={w - r} y1={laneA.top + laneA.h} y2={laneA.top + laneA.h} />
        <text className="ax" x={l - 6} y={laneA.top + 8} textAnchor="end">{shareMax.toFixed(0)}</text>
        {series.map((s, k) => rounds.map((rd, i) => {
          const c = at(s, rd.gp_key);
          if (!c) return null;
          const off = series.length > 1 ? (k === 0 ? -bw / 2 - 1 : bw / 2 + 1) : 0;
          return <rect key={`${k}-${i}`} x={x(i) + off - bw / 2} y={yA(c.share_of_comments * 100)} width={bw}
            height={laneA.top + laneA.h - yA(c.share_of_comments * 100)} fill={s.color} opacity={k === 0 ? 0.85 : 0.6} rx={1.5} />;
        }))}

        {/* lane B */}
        {[lo, 0, hi].map((v) => <g key={v}>
          <line className="gridline" x1={l} x2={w - r} y1={yB(v)} y2={yB(v)} strokeDasharray={v === 0 ? "3 4" : undefined}
            stroke={v === 0 ? "var(--slate)" : undefined} />
          <text className="ax" x={l - 6} y={yB(v) + 4} textAnchor="end">{v > 0 ? "+" : ""}{Math.round(v * 100)}</text>
        </g>)}
        {series.map((s, k) => <g key={s.name}>
          {bandFor(s).map((d, j) => <path key={j} d={d} fill={s.color} opacity={k === 0 ? 0.14 : 0.1} />)}
          <path d={pathFor(s, (c) => c.net)} fill="none" stroke={s.color} strokeWidth={2} strokeDasharray={s.dash} strokeLinejoin="round" />
          {rounds.map((rd, i) => {
            const c = at(s, rd.gp_key);
            if (!c) return null;
            return k === 0
              ? <circle key={i} cx={x(i)} cy={yB(c.net)} r={i === sel ? 5.5 : 3.5} fill={s.color} stroke="var(--white)" strokeWidth={1.5} />
              : <rect key={i} x={x(i) - 3.5} y={yB(c.net) - 3.5} width={7} height={7} fill={s.color} stroke="var(--white)" strokeWidth={1.5} />;
          })}
        </g>)}

        {/* lane C */}
        {series.map((s, k) => rounds.map((rd, i) => {
          const rr = res(s, rd.gp_key);
          const t = resultText(rr);
          const cy = laneC.top + k * 22 + 14;
          const bad = rr?.dnf || rr?.dsq, win = rr?.win;
          return <g key={`${k}-${i}`}>
            {win && <rect x={x(i) - 13} y={cy - 12} width={26} height={17} rx={4} fill={s.color} opacity={0.22} />}
            <text x={x(i)} y={cy} textAnchor="middle" className="mono" fontSize={w < 560 ? 9 : 11}
              fill={bad ? "var(--neg)" : "var(--text)"} fontWeight={win || bad ? 700 : 400}>
              {w < 560 ? (bad ? "✕" : win ? "1" : rr ? "·" : "") : t}</text>
          </g>;
        }))}
        {series.length > 1 && series.map((s, k) => <text key={k} className="ax" x={l - 6} y={laneC.top + k * 22 + 14} textAnchor="end"
          fill={s.color}>{s.name.slice(0, 3).toUpperCase()}</text>)}

        {rounds.map((rd, i) => i % step === 0 && <text key={i} className="ax" x={x(i)} y={H - 8} textAnchor="middle">{rd.round}</text>)}
        {/* hit targets: one column per round, keyboard selectable */}
        {rounds.map((rd, i) => <rect key={`hit${i}`} x={x(i) - (w - l - r) / n / 2} y={laneA.top} width={(w - l - r) / n}
          height={laneC.top + laneC.h - laneA.top} fill="transparent" tabIndex={0} role="button"
          aria-label={`Round ${rd.round}, ${raceName(rd.gp_key)}`} aria-pressed={sel === i}
          onClick={() => setSel(sel === i ? null : i)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSel(sel === i ? null : i); } }}
          style={{ cursor: "pointer" }} />)}
      </svg>
      <div className="story-detail" aria-live="polite">
        {selRound ? <>
          <strong>Round {selRound.round} · {raceName(selRound.gp_key)}</strong>
          {series.map((s) => {
            const c = at(s, selRound.gp_key), rr = res(s, selRound.gp_key);
            return <div key={s.name}><span className="sw" style={{ background: s.color }} /> {s.name}:{" "}
              {c ? <>net {c.net >= 0 ? "+" : ""}{(c.net * 100).toFixed(0)} pts [{(c.net_lo * 100).toFixed(0)}, {(c.net_hi * 100).toFixed(0)}] ·{" "}
                {c.n.toLocaleString("en-US")} mentions ({(c.share_of_comments * 100).toFixed(1)} per 100 comments)</>
                : <>fewer than 10 mentions (not published)</>}
              {rr && <> · result {resultText(rr)}{rr.dnf || rr.dsq ? ` (${rr.status})` : ""}, started P{rr.grid || "it lane"}</>}
            </div>;
          })}
        </> : <span className="muted">Select a round (click or Tab + Enter) to see the numbers.</span>}
      </div>
    </div>
  );
}
