// Label check of the answer key (spec §3.2):  npx tsx scripts/nexus-verify-cases.ts
// For every expected issue, is the other drug / its class / the condition term mentioned in the FDA label sections?
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { labelChunks } from "../lib/nexus/tools/openfda";
import { normalizeDrug } from "../lib/nexus/tools/rxnorm";
import type { EvalCase } from "../lib/nexus/score";

// Class words labels use instead of individual drug names (e.g. the warfarin label says "NSAIDs").
const CLASS: Record<string, string[]> = {
  ibuprofen: ["nsaid"], naproxen: ["nsaid"], aspirin: ["aspirin", "antiplatelet", "nsaid"], fluconazole: ["fluconazole", "cyp2c9", "azole"],
  clarithromycin: ["clarithromycin", "cyp3a4"], amiodarone: ["amiodarone", "cyp3a4"], nitroglycerin: ["nitrate", "nitroglycerin"],
  sildenafil: ["pde5", "phosphodiesterase"], tramadol: ["tramadol", "serotonergic"], sertraline: ["ssri", "serotonergic", "serotonin"],
  fluoxetine: ["fluoxetine", "ssri", "serotonergic"], phenelzine: ["maoi", "monoamine oxidase"], spironolactone: ["potassium-sparing", "potassium", "spironolactone"],
  lisinopril: ["ace inhibitor", "angiotensin"], trimethoprim: ["trimethoprim", "sulfamethoxazole", "folate antagonist"], methotrexate: ["methotrexate"],
  omeprazole: ["omeprazole", "cyp2c19", "proton pump"], clopidogrel: ["clopidogrel"], digoxin: ["digoxin"], ciprofloxacin: ["ciprofloxacin", "cyp1a2", "quinolone"],
  theophylline: ["theophylline"], tizanidine: ["tizanidine"], lithium: ["lithium"], hydrochlorothiazide: ["thiazide", "diuretic"],
  allopurinol: ["allopurinol", "xanthine oxidase"], azathioprine: ["azathioprine", "mercaptopurine"], alprazolam: ["benzodiazepine"],
  oxycodone: ["opioid"], "calcium carbonate": ["calcium", "antacid"], levothyroxine: ["thyroid", "levothyroxine"], rifampin: ["rifampin", "inducer"],
  "ethinyl estradiol": ["estrogen", "contracept"], paroxetine: ["paroxetine", "cyp2d6"], tamoxifen: ["tamoxifen"], sumatriptan: ["triptan", "5-ht"],
  simvastatin: ["simvastatin", "statin", "hmg-coa"], warfarin: ["warfarin", "anticoagulant"],
};

async function main() {
  const cases = JSON.parse(readFileSync("evaluation/cases.json", "utf8")).cases as EvalCase[];
  const rows: string[][] = [["case_id", "category", "issue_type", "drugs", "label_drug", "terms", "found", "sections"]];
  for (const c of cases) {
    for (const issue of c.expected.issues) {
      const checks: [string, string[]][] = [];
      if (issue.type === "duplicate_ingredient") {
        const norms = await Promise.all(c.medications.map((m) => normalizeDrug(m.name)));
        const shared = issue.drugs.filter((d) => norms.filter((n) => n.ingredients.includes(d)).length >= 2);
        const classDup = issue.drugs.length > 1 && issue.drugs.every((d) => norms.some((n) => n.ingredients.includes(d)));
        rows.push([c.id, c.category, issue.type, issue.drugs.join("+"), "(RxNorm)", "shared ingredient", String(shared.length > 0 || classDup), ""]);
        continue;
      }
      if (issue.type === "interaction" && issue.drugs.length === 2) {
        const [a, b] = issue.drugs;
        checks.push([a, [b, ...(CLASS[b] ?? [])]], [b, [a, ...(CLASS[a] ?? [])]]);
      } else {
        for (const d of issue.drugs) checks.push([d, issue.terms ?? []]);
      }
      for (const [drug, terms] of checks) {
        let chunks: Awaited<ReturnType<typeof labelChunks>> = [];
        try { chunks = await labelChunks(drug); } catch { /* recorded as not found */ }
        const hits = chunks.filter((ch) => terms.some((t) => ch.text.toLowerCase().includes(t.toLowerCase())));
        rows.push([c.id, c.category, issue.type, issue.drugs.join("+"), drug, terms.join("|"),
          chunks.length ? String(hits.length > 0) : "no label", [...new Set(hits.map((h) => h.section))].join("|")]);
      }
    }
  }
  mkdirSync("evaluation/results", { recursive: true });
  writeFileSync("evaluation/results/case_label_check.csv", rows.map((r) => r.map((v) => (/[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(",")).join("\n") + "\n");
  // An issue is label-confirmed if any of its checks found a mention.
  const byIssue = new Map<string, boolean>();
  for (const r of rows.slice(1)) byIssue.set(`${r[0]}|${r[3]}`, (byIssue.get(`${r[0]}|${r[3]}`) ?? false) || r[6] === "true");
  const ok = [...byIssue.values()].filter(Boolean).length;
  console.log(`Label-confirmed issues: ${ok}/${byIssue.size}. Unconfirmed: ${[...byIssue].filter(([, v]) => !v).map(([k]) => k.replace("|", " ")).join("; ") || "none"}`);
  console.log("Wrote evaluation/results/case_label_check.csv");
}

main().catch((e) => { console.error(e); process.exit(1); });
