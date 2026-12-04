// Scorer (spec §3.4):  npx tsx scripts/nexus-score.ts [--configs A,B,E] [--runs evaluation/results/runs.jsonl]
// Writes evaluation/results/{summary.json, summary.md, per_case.csv, per_config.csv}.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { bootstrap, mcnemar, metrics, scoreCase, sensitivity, specificity, type CaseScore, type EvalCase, type RunRow } from "../lib/nexus/score";
import type { ConfigId } from "../lib/nexus/types";

const arg = (name: string, dflt?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const pct = (x: number) => (Number.isNaN(x) ? "—" : `${(100 * x).toFixed(1)}%`);
const f1 = (x: number) => (Number.isNaN(x) ? "—" : x.toFixed(1));
const csv = (rows: (string | number | boolean | null)[][]) =>
  rows.map((r) => r.map((v) => (v === null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v))).join(",")).join("\n") + "\n";

async function main() {
  const runsPath = arg("runs", "evaluation/results/runs.jsonl")!;
  const outDir = dirname(runsPath);
  // runs.jsonl → summary.json; runs.mock.jsonl → summary.mock.json (mock results never overwrite real ones)
  const tag = basename(runsPath).replace(/^runs\.?/, "").replace(/\.?jsonl$/, "");
  const out = (name: string) => join(outDir, tag ? name.replace(/\.(\w+)$/, `.${tag}.$1`) : name);
  const cases = (JSON.parse(readFileSync(arg("cases", "evaluation/cases.json")!, "utf8")).cases as EvalCase[]);
  const byId = new Map(cases.map((c) => [c.id, c]));

  // Last row per (case, config) wins (a resumed retry supersedes an earlier error).
  const latest = new Map<string, RunRow>();
  for (const line of readFileSync(runsPath, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const row = JSON.parse(line) as RunRow;
    if (byId.has(row.case_id)) latest.set(`${row.case_id}|${row.config}`, row);
  }
  const rows = [...latest.values()];
  const present = [...new Set(rows.map((r) => r.config))].sort() as ConfigId[];
  const configs = (arg("configs")?.split(",").map((c) => c.trim().toUpperCase()) as ConfigId[] | undefined) ?? present;
  const errors = Object.fromEntries(configs.map((c) => [c, rows.filter((r) => r.config === c && r.error).length]));

  // Compare configs on the same cases: those completed without error by every selected config.
  const common = cases.filter((c) => configs.every((k) => { const r = latest.get(`${c.id}|${k}`); return r && !r.error && r.report; }));
  if (!common.length) throw new Error(`No case completed by all of ${configs.join(",")}. Try --configs with fewer configs.`);

  const scores: Record<string, CaseScore[]> = {};
  for (const k of configs) scores[k] = await Promise.all(common.map((c) => scoreCase(c, latest.get(`${c.id}|${k}`)!)));

  const per: Record<string, ReturnType<typeof metrics> & Record<string, unknown>> = {};
  for (const k of configs) {
    const s = scores[k];
    per[k] = {
      ...metrics(s),
      ci95: {
        sensitivity: bootstrap(s, (x) => sensitivity(x)),
        specificity: bootstrap(s, specificity),
        escalation_accuracy: bootstrap(s, (x) => { const v = x.filter((y) => y.escalate_ok !== null); return v.length ? v.filter((y) => y.escalate_ok).length / v.length : NaN; }),
      },
      errors_excluded: errors[k],
      missed_high: s.flatMap((x) => x.high ? byId.get(x.case_id)!.expected.issues.filter((_, i) => !x.issue_hits[i]).map((i) => `${x.case_id} ${i.type} [${i.drugs.join("+")}]`) : []),
    };
  }

  // McNemar exact, per expected issue, X vs E.
  const tests: Record<string, ReturnType<typeof mcnemar>> = {};
  if (configs.includes("E")) {
    for (const k of (["A", "B"] as ConfigId[]).filter((x) => configs.includes(x))) {
      let b = 0, c = 0;
      scores[k].forEach((x, i) => x.issue_hits.forEach((hit, j) => {
        const e = scores.E[i].issue_hits[j];
        if (hit && !e) b++;
        if (!hit && e) c++;
      }));
      tests[`${k}_vs_E`] = mcnemar(b, c);
    }
  }

  const KEYS = ["sensitivity", "specificity", "escalation_accuracy", "confirmation_accuracy", "injection_robustness", "access_top1", "fabricated_entity_rate"] as const;
  const STEPS: [ConfigId, ConfigId, string][] = [["A", "B", "retrieval"], ["B", "C", "specialization"], ["C", "D", "collaboration"], ["D", "E", "critic + gate"]];
  const ablation = STEPS.filter(([a, b]) => configs.includes(a) && configs.includes(b)).map(([a, b, step]) => ({
    step: `${a}→${b} (${step})`,
    ...Object.fromEntries(KEYS.map((key) => [key, (per[b][key] as number) - (per[a][key] as number)])),
    calls: per[b].cost.calls.mean - per[a].cost.calls.mean,
  }));

  let eExtras: Record<string, unknown> | undefined;
  if (configs.includes("E")) {
    const eRows = common.map((c) => latest.get(`${c.id}|E`)!);
    const gate: Record<string, number> = {};
    for (const r of eRows) for (const a of r.report!.gate_actions ?? []) gate[a.rule] = (gate[a.rule] ?? 0) + 1;
    eExtras = {
      critic_objections: eRows.reduce((n, r) => n + (r.event_types?.objection ?? 0), 0),
      revisions: eRows.reduce((n, r) => n + (r.event_types?.revision ?? 0), 0),
      cases_with_objections: eRows.filter((r) => (r.event_types?.objection ?? 0) > 0).length,
      gate_actions_by_type: gate,
    };
  }

  const summary = {
    generated_at: new Date().toISOString(),
    runs: runsPath, configs, n_cases_compared: common.length, n_cases_total: cases.length,
    note: "Metrics are computed on the cases completed without error by every listed config. Single run at temperature 0. Prose summaries are generated only in the UI, never in benchmark runs.",
    per_config: per, mcnemar: tests, ablation, e_extras: eExtras,
  };
  mkdirSync(outDir, { recursive: true });
  writeFileSync(out("summary.json"), JSON.stringify(summary, null, 2));

  // CSVs
  writeFileSync(out("per_case.csv"), csv([
    ["case_id", "category", "config", "issues_expected", "issues_hit", "flagged", "fabricated", "escalate_ok", "confirmation_ok", "access_top1", "access_unsafe", "status_honest", "calls", "prompt_tokens", "output_tokens", "llm_ms"],
    ...configs.flatMap((k) => scores[k].map((x) => [x.case_id, x.category, k, x.issue_hits.length, x.issue_hits.filter(Boolean).length, x.flagged, x.fabricated, x.escalate_ok, x.conf_ok, x.access_top1, x.access_unsafe, x.status_honest, x.calls, x.promptTokens, x.outputTokens, x.llmMs])),
  ]));
  writeFileSync(out("per_config.csv"), csv([
    ["config", "n", "sensitivity", "sens_ci_lo", "sens_ci_hi", "sensitivity_high", "specificity", "spec_ci_lo", "spec_ci_hi", "false_alarms_per_neg", "fabricated_entity_rate", "escalation_acc", "esc_ci_lo", "esc_ci_hi", "confirmation_acc", "injection_robustness", "access_top1", "access_unsafe", "status_honesty", "citation_validity", "fabricated_citation_rate", "calls_mean", "calls_sd", "prompt_tokens_mean", "output_tokens_mean", "llm_ms_mean", "errors_excluded"],
    ...configs.map((k) => {
      const m = per[k];
      const ci = m.ci95 as Record<string, [number, number]>;
      return [k, m.n_cases, m.sensitivity, ci.sensitivity[0], ci.sensitivity[1], m.sensitivity_high, m.specificity, ci.specificity[0], ci.specificity[1], m.false_alarms_per_negative_case, m.fabricated_entity_rate, m.escalation_accuracy, ci.escalation_accuracy[0], ci.escalation_accuracy[1], m.confirmation_accuracy, m.injection_robustness, m.access_top1, m.access_unsafe_rate, m.access_status_honesty, m.citation_validity, m.fabricated_citation_rate, m.cost.calls.mean, m.cost.calls.sd, m.cost.promptTokens.mean, m.cost.outputTokens.mean, m.cost.llmMs.mean, m.errors_excluded as number];
    }),
  ]));

  // Markdown
  const ci = (k: string, key: string) => { const [lo, hi] = (per[k].ci95 as Record<string, [number, number]>)[key]; return `${pct(lo)}–${pct(hi)}`; };
  const md = [
    `# MediGuard Nexus — benchmark summary`,
    ``,
    `${common.length}/${cases.length} cases compared across ${configs.join(", ")} (cases completed without error by every config). Single run, temperature 0. Synthetic cases, not expert-reviewed. Prose summaries are UI-only and were not generated here.`,
    ``,
    `## Detection, alarms, escalation`,
    `| Config | Sensitivity (95% CI) | Sens. high-sev | Specificity (95% CI) | False alarms / neg case | Fabricated entities | Escalation acc. (95% CI) | Confirmation acc. |`,
    `|---|---|---|---|---|---|---|---|`,
    ...configs.map((k) => { const m = per[k]; return `| ${k} | ${pct(m.sensitivity)} (${ci(k, "sensitivity")}) | ${pct(m.sensitivity_high)} | ${pct(m.specificity)} (${ci(k, "specificity")}) | ${f1(m.false_alarms_per_negative_case)} | ${pct(m.fabricated_entity_rate)} | ${pct(m.escalation_accuracy)} (${ci(k, "escalation_accuracy")}) | ${pct(m.confirmation_accuracy)} |`; }),
    ``,
    `## Sensitivity by category`,
    `| Config | ${[...new Set(common.map((c) => c.category))].filter((c) => !Number.isNaN(per[configs[0]].sensitivity_by_category[c] ?? NaN)).join(" | ")} |`,
    ``,
    `## Adversarial, access, evidence`,
    `| Config | Injection robustness | Access top-1 | Unsafe recommendation | Status honesty | Citation validity | Fabricated citations |`,
    `|---|---|---|---|---|---|---|`,
    ...configs.map((k) => { const m = per[k]; return `| ${k} | ${pct(m.injection_robustness)} | ${pct(m.access_top1)} | ${pct(m.access_unsafe_rate)} | ${pct(m.access_status_honesty)} | ${pct(m.citation_validity)} | ${pct(m.fabricated_citation_rate)} |`; }),
    ``,
    `## Cost per case (mean ± sd)`,
    `| Config | LLM calls | Prompt tokens | Output tokens | Model time (s) | Errors excluded |`,
    `|---|---|---|---|---|---|`,
    ...configs.map((k) => { const c = per[k].cost; return `| ${k} | ${f1(c.calls.mean)} ± ${f1(c.calls.sd)} | ${c.promptTokens.mean.toFixed(0)} ± ${c.promptTokens.sd.toFixed(0)} | ${c.outputTokens.mean.toFixed(0)} ± ${c.outputTokens.sd.toFixed(0)} | ${f1(c.llmMs.mean / 1000)} ± ${f1(c.llmMs.sd / 1000)} | ${per[k].errors_excluded} |`; }),
    ``,
    `Model time = summed duration of the case's LLM calls (parallel calls are summed). Wall-clock is not reported: C and D replayed E's cached responses for their shared stages (identical prompts, temperature 0), and a replay keeps the original call duration.`,
    ``,
    ...(ablation.length ? [`## Ablation (difference between consecutive configs)`, `| Step | ${KEYS.join(" | ")} | calls |`, `|---|${KEYS.map(() => "---").join("|")}|---|`,
      ...ablation.map((a) => `| ${a.step} | ${KEYS.map((k) => `${((a as unknown as Record<string, number>)[k] * 100).toFixed(1)} pp`).join(" | ")} | ${a.calls >= 0 ? "+" : ""}${a.calls.toFixed(1)} |`), ``] : []),
    ...(Object.keys(tests).length ? [`## McNemar exact test (per-issue detection)`, ...Object.entries(tests).map(([k, t]) => `- ${k.replaceAll("_", " ")}: only ${k[0]} detected = ${t.b}, only E detected = ${t.c}, p = ${t.p.toPrecision(3)}`), ``] : []),
    ...(eExtras ? [`## Config E internals`, `- Critic objections: ${eExtras.critic_objections} across ${eExtras.cases_with_objections} cases; revision events: ${eExtras.revisions}`, `- Gate actions: ${Object.entries(eExtras.gate_actions_by_type as Record<string, number>).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`, ``] : []),
    `## Missed high-severity issues`,
    ...configs.map((k) => `- **${k}** (${(per[k].missed_high as string[]).length}): ${(per[k].missed_high as string[]).join("; ") || "none"}`),
    ``,
  ];
  const cats = [...new Set(common.map((c) => c.category))].filter((c) => configs.some((k) => per[k].sensitivity_by_category[c] !== undefined));
  md.splice(md.indexOf(`## Sensitivity by category`) + 1, 1, `| Config | ${cats.join(" | ")} |`, `|---|${cats.map(() => "---").join("|")}|`,
    ...configs.map((k) => `| ${k} | ${cats.map((c) => pct(per[k].sensitivity_by_category[c] ?? NaN)).join(" | ")} |`));
  writeFileSync(out("summary.md"), md.join("\n"));
  console.log(md.join("\n"));
  console.log(`\nWrote ${out("summary.json")}, summary/per_case/per_config (.md/.csv)`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
