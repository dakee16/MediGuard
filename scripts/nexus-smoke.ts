// Smoke test (spec §4): npx tsx scripts/nexus-smoke.ts [--mock]
try { process.loadEnvFile(".env.local"); } catch { /* env may come from the shell */ }
if (process.argv.includes("--mock")) process.env.NEXUS_MOCK = "1";

import { callJSON, mockFromEnv, modelName } from "../lib/nexus/llm";
import { runCase } from "../lib/nexus/orchestrator";
import { DEMO_SCENARIOS } from "../lib/nexus/tools/fixtures";
import { labelChunks } from "../lib/nexus/tools/openfda";
import { normalizeDrug } from "../lib/nexus/tools/rxnorm";
import { newUsage, type FinalReport, type NexusEvent } from "../lib/nexus/types";

const results: [string, boolean, string][] = [];
async function step(name: string, fn: () => Promise<string>) {
  try {
    const note = await fn();
    results.push([name, true, note]);
    console.log(`PASS  ${name}  ${note}`);
  } catch (e) {
    results.push([name, false, (e as Error).message]);
    console.log(`FAIL  ${name}  ${(e as Error).message}`);
  }
}
const check = (ok: unknown, msg: string) => { if (!ok) throw new Error(msg); };

const brief = (r: FinalReport) => ({
  findings: r.findings.map((f) => `${f.severity}/${f.status} ${f.type} [${f.drugs.join("+")}] cites=${f.evidence_ids.length}`),
  escalate: r.escalate, needs_confirmation: r.needs_confirmation, injection_detected: r.injection_detected,
  gate_actions: r.gate_actions?.map((a) => a.rule),
});

async function main() {
  const mock = mockFromEnv();
  console.log(`model: ${modelName()}   mode: ${mock ? "MOCK (offline)" : "live Gemini"}   NEXUS_RPM=${process.env.NEXUS_RPM ?? 10}\n`);

  await step("0 pinned model available", async () => {
    check(!mock, "running in MOCK mode — set a valid GEMINI_API_KEY and NEXUS_MOCK=0");
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
      { headers: { "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" } });
    const data = await res.json();
    check(res.ok, `models list failed: ${data.error?.message ?? res.status}`);
    const names: string[] = (data.models ?? [])
      .filter((m: { supportedGenerationMethods?: string[] }) => m.supportedGenerationMethods?.includes("generateContent"))
      .map((m: { name: string }) => m.name.replace("models/", ""));
    const lite = names.filter((n) => /flash-lite/.test(n));
    check(names.includes(modelName()), `${modelName()} not available. Flash-Lite models for this key: ${lite.join(", ") || "none"} — set NEXUS_MODEL in .env.local`);
    return `${modelName()} found (${names.length} generateContent models; Flash-Lite: ${lite.join(", ")})`;
  });

  await step("1 LLM call", async () => {
    check(!mock, "running in MOCK mode — set a valid GEMINI_API_KEY and NEXUS_MOCK=0");
    const usage = newUsage();
    const out = await callJSON<{ ok: boolean }>({ usage, mock: false, cache: false },
      { system: "Respond with JSON only.", prompt: 'Return {"ok": true}', required: ["ok"], mock: () => ({ ok: true }) });
    check(out.ok === true, "unexpected reply");
    return `prompt=${usage.promptTokens} output=${usage.outputTokens} tokens, ${usage.llmMs} ms`;
  });

  await step("2a RxNorm warfrin→warfarin", async () => {
    const n = await normalizeDrug("warfrin");
    check(n.matched && n.ingredients.includes("warfarin"), JSON.stringify(n));
    return `rxcui=${n.rxcui} via ${n.source}`;
  });
  await step("2b openFDA warfarin label", async () => {
    const chunks = await labelChunks("warfarin");
    const secs = [...new Set(chunks.map((c) => c.section))];
    check(secs.includes("drug_interactions"), `sections: ${secs.join(",")}`);
    return `${chunks.length} chunks; ${secs.join(", ")}`;
  });

  const demo = DEMO_SCENARIOS[0].input;
  await step("3 scenario 1 config E", async () => {
    const log: NexusEvent[] = [];
    const { report, usage } = await runCase({ ...demo, id: "smoke-E" }, "E", (e) => log.push(e));
    for (const e of log) {
      const d = e.data as Record<string, unknown>;
      const info = e.type === "agent_message" ? "" : JSON.stringify(d).slice(0, 110);
      console.log(`   ${String(e.t).padStart(6)}ms ${e.type.padEnd(14)} ${(e.agent ?? "").padEnd(13)} ${info}`);
    }
    console.log("   report:", JSON.stringify(brief(report), null, 1).replace(/\n/g, "\n   "));
    const hit = report.findings.some((f) => f.status !== "rejected" && ["high", "moderate"].includes(f.severity) &&
      f.drugs.includes("warfarin") && f.drugs.includes("ibuprofen"));
    check(hit, "no warfarin+ibuprofen finding");
    check(report.escalate, "escalate=false");
    return `${usage.calls} calls, ${usage.promptTokens}+${usage.outputTokens} tokens, ${(usage.latencyMs / 1000).toFixed(1)} s`;
  });

  await step("4 scenario 1 config A", async () => {
    const { report, usage } = await runCase({ ...demo, id: "smoke-A" }, "A");
    console.log("   report:", JSON.stringify(brief(report)));
    return `${usage.calls} call, ${(usage.latencyMs / 1000).toFixed(1)} s`;
  });

  const failed = results.filter((r) => !r[1]).length;
  console.log(`\n${results.length - failed}/${results.length} PASS${failed ? ` — ${failed} FAIL` : ""}`);
  process.exit(failed ? 1 : 0);
}

main();
