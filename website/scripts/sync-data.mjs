// Copy the committed, aggregate-only result files into the site bundle.
// The site never reads raw comments: only research/results/*.json.
import { copyFileSync, mkdirSync, existsSync, readFileSync, rmSync } from "node:fs";
const required = ["sentiment_by_race", "controversy_by_race", "topics", "baselines_test", "baselines_dev"];
// Optional: pages show "Data pending" until these exist.
const optional = ["drivers_by_race", "event_study", "targets_dev", "targets_test", "coverage", "research_manifest"];
mkdirSync("public/data", { recursive: true });
let n = 0;
for (const f of [...required, ...optional]) {
  const src = `../research/results/${f}.json`;
  const dst = `public/data/${f}.json`;
  if (!existsSync(src)) {
    if (required.includes(f)) { console.error(`missing ${src}`); process.exit(1); }
    if (existsSync(dst)) rmSync(dst);
    continue;
  }
  const txt = readFileSync(src, "utf8");
  if (/"(text|record_id|author\w*|comment_id)"\s*:|AIza[0-9A-Za-z_-]{20,}/.test(txt)) {
    console.error(`refusing ${f}: looks like raw text, IDs or a key`); process.exit(1);
  }
  copyFileSync(src, dst);
  n++;
}
console.log(`synced ${n} result files`);
