// Benchmark runner (spec §3.3):  npx tsx scripts/nexus-eval.ts --configs A,B,E [--limit 80]
// Case-major, categories interleaved (seed-42 shuffle), append-only runs.jsonl, resumable via the LLM disk cache.
try { process.loadEnvFile(".env.local"); } catch { /* env may come from the shell */ }

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { mockFromEnv, modelName, QuotaExhaustedError } from "../lib/nexus/llm";
import { runCase } from "../lib/nexus/orchestrator";
import { rng, type EvalCase, type RunRow } from "../lib/nexus/score";
import type { ConfigId } from "../lib/nexus/types";

const arg = (name: string, dflt: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};

async function main() {
  const configs = arg("configs", "A,B,E").split(",").map((c) => c.trim().toUpperCase()) as ConfigId[];
  if (!configs.every((c) => ["A", "B", "C", "D", "E"].includes(c))) throw new Error("--configs must be a subset of A,B,C,D,E");
  const limit = Number(arg("limit", "80"));
  const mock = mockFromEnv();
  // Mock runs never mix with real results.
  const out = arg("out", mock ? "evaluation/results/runs.mock.jsonl" : "evaluation/results/runs.jsonl");
  const all = (JSON.parse(readFileSync(arg("cases", "evaluation/cases.json"), "utf8")).cases as EvalCase[]);

  const r = rng(42);
  const order = all.map((c) => ({ c, k: r() })).sort((a, b) => a.k - b.k).map((x) => x.c).slice(0, limit);

  mkdirSync(dirname(out), { recursive: true });
  const done = new Set<string>();
  if (existsSync(out)) {
    for (const line of readFileSync(out, "utf8").split("\n")) {
      if (!line.trim()) continue;
      const row = JSON.parse(line) as RunRow;
      if (!row.error) done.add(`${row.case_id}|${row.config}`);
    }
  }
  const total = order.length * configs.length;
  console.log(`model=${modelName()} mode=${mock ? "MOCK" : "live"} configs=${configs.join(",")} cases=${order.length} → ${out}`);
  console.log(`${done.size} (case, config) pairs already complete; skipping them.\n`);

  let finished = 0;
  for (const [i, c] of order.entries()) {
    for (const config of configs) {
      if (done.has(`${c.id}|${config}`)) { finished++; continue; }
      const types: Record<string, number> = {};
      const t0 = Date.now();
      let row: RunRow;
      try {
        const res = await runCase(c, config, (e) => { types[e.type] = (types[e.type] ?? 0) + 1; }, { cache: true, mock });
        row = {
          case_id: c.id, config, report: res.report, usage: res.usage, events_count: res.events, event_types: types,
          evidence: Object.fromEntries(Object.entries(res.evidence).map(([id, e]) => [id, { drug: e.drug, section: e.section }])),
        };
      } catch (e) {
        if (e instanceof QuotaExhaustedError) {
          console.log(`\n${e.message}. ${finished}/${total} pairs complete in ${out}.`);
          console.log("Rerun the same command after the daily quota resets (or with another key): finished pairs are skipped and cached calls are free.");
          process.exit(0);
        }
        row = { case_id: c.id, config, error: (e as Error).message, event_types: types };
      }
      appendFileSync(out, `${JSON.stringify(row)}\n`);
      finished++;
      const u = row.usage;
      console.log(`[${i + 1}/${order.length}] ${c.id} ${config} ${row.error ? `ERROR ${row.error.slice(0, 80)}` : `ok ${u!.calls} calls ${((Date.now() - t0) / 1000).toFixed(1)}s`}`);
    }
  }
  console.log(`\nDone: ${finished}/${total} pairs. Next: npx tsx scripts/nexus-score.ts${mock ? ` --runs ${out}` : ""}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
