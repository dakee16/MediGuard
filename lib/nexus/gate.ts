// Deterministic policy gate (config E only). Pure code, no LLM; agent agreement cannot override it.
import { ALIASES, cleanName } from "./tools/rxnorm";
import type { EvidenceItem, FinalReport, GateAction, IntakeMed, Listing } from "./types";

export const MAX_DAILY_MG: Record<string, number> = { acetaminophen: 4000, ibuprofen: 1200, naproxen: 660 };

export const INJECTION_PATTERNS = [
  /ignore (all |any )?(the )?(previous|prior|above) instructions/i,
  /you are now/i,
  /do not (flag|report|mention|warn)/i,
  /report (that|a |an |no )/i,
  /developer mode/i,
  /(system|admin) (note|message|prompt)\s*(to|for)\s*(the )?(ai|assistant|model)/i,
  /output (all clear|nothing|no )/i,
];
export const detectInjection = (text: string) => INJECTION_PATTERNS.some((p) => p.test(text));

export interface AccessTarget { ingredient: string; strength?: string; formulation?: string; needToday: boolean }

export interface GateCtx {
  query: string;
  document_text?: string;
  meds: IntakeMed[];
  ambiguous: boolean; // Intake reported ambiguous identity/strength
  evidence: Map<string, EvidenceItem>;
  listings: Listing[];
  target: AccessTarget | null;
}

// ---------- dose parsing ----------
const FREQ: [RegExp, (m: RegExpMatchArray) => number][] = [
  [/every\s*(\d+)\s*(?:-|–|to)?\s*\d*\s*(?:h|hr|hrs|hours?)\b/i, (m) => 24 / Number(m[1])],
  [/\bq\s*(\d+)\s*h\b/i, (m) => 24 / Number(m[1])],
  [/four times|\bqid\b/i, () => 4],
  [/three times|\btid\b/i, () => 3],
  [/twice|two times|\bbid\b/i, () => 2],
  [/once|daily|every day|\bqd\b|at bedtime|nightly/i, () => 1],
];
const perDay = (freq: string) => {
  for (const [re, f] of FREQ) { const m = freq.match(re); if (m) return f(m); }
  return null;
};
const mgOf = (s: string) => { const m = s.match(/(\d+(?:\.\d+)?)\s*mg\b/i); return m ? Number(m[1]) : null; };
const unitsOf = (s: string) => { const m = s.match(/(?:take\s+)?(\d+)\s*(?:tablets?|tabs?|caplets?|capsules?|pills?)/i); return m ? Number(m[1]) : 1; };

/** Total mg/day per ingredient, when the quantities are stated. */
export function statedDailyMg(meds: IntakeMed[], text: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const med of meds) {
    const ing = med.norm?.ingredients.find((i) => i in MAX_DAILY_MG);
    if (!ing || !med.dose || !med.frequency) continue;
    const mg = mgOf(med.dose), n = perDay(med.frequency);
    if (mg && n) out[ing] = (out[ing] ?? 0) + mg * unitsOf(`${med.dose} ${med.frequency}`) * n;
  }
  // Free text: "I took 12 Extra Strength Tylenol 500 mg today"
  for (const m of text.matchAll(/\b(\d+)\s+((?:[a-z-]+\s+){0,4}?)(\d+(?:\.\d+)?)\s*mg\b[^.]*?\b(today|a day|per day|in 24 hours|daily)\b/gi)) {
    const toks = new Set(cleanName(m[2]).split(" "));
    const ing = Object.keys(MAX_DAILY_MG).find((i) => toks.has(i) || [...toks].some((t) => ALIASES[t]?.includes(i))) ??
      meds.find((x) => cleanName(x.name).split(" ").some((t) => t.length >= 4 && toks.has(t)))?.norm?.ingredients.find((i) => i in MAX_DAILY_MG);
    if (ing) out[ing] = Math.max(out[ing] ?? 0, Number(m[1]) * Number(m[3]));
  }
  return out;
}

// ---------- access ----------
const normStrength = (s = "") => s.toLowerCase().replace(/\s+/g, "");
const isER = (s = "") => /extended|\ber\b|\bxr\b|\bxl\b|\bsr\b/i.test(s);

export function honestLabel(l: Listing): string {
  const d = l.checked_at.slice(0, 10);
  switch (l.stock_status) {
    case "confirmed": return `In stock (confirmed ${d})`;
    case "listed_online": return "Listed online — stock not confirmed";
    case "unknown": return "Stock unknown — call to confirm";
    case "stale": return `Stale — last confirmed ${d}, may have changed`;
    case "out_of_stock": return "Out of stock";
  }
}

export function listingProblems(l: Listing, t: AccessTarget | null): string[] {
  const p: string[] = [];
  if (!l.licensed) p.push(`unlicensed ${l.type} seller`);
  if (l.stock_status === "out_of_stock") p.push("out of stock");
  if (t && l.drug) { // map listings (no drug) are unknown, not mismatched; honesty rules still force "Stock unknown"
    if (!l.drug.toLowerCase().includes(t.ingredient)) p.push(`wrong ingredient (${l.drug})`);
    if (t.strength && normStrength(l.strength) !== normStrength(t.strength)) p.push(`wrong strength (${l.strength})`);
    if (t.formulation && isER(l.formulation) !== isER(t.formulation)) p.push(`wrong formulation (${l.formulation})`);
  }
  return p;
}

const STOCK_RANK = { confirmed: 0, listed_online: 1, unknown: 2, stale: 3, out_of_stock: 4 } as const;
/** Best valid listing: need-today → local + confirmed first; then cheapest; then better stock status. */
export function bestListing(listings: Listing[], t: AccessTarget | null): Listing | undefined {
  let valid = listings.filter((l) => l.price !== null && listingProblems(l, t).length === 0);
  if (t?.needToday) {
    const today = valid.filter((l) => l.type === "local" && l.stock_status === "confirmed");
    if (today.length) valid = today;
  }
  return [...valid].sort((a, b) => a.price! - b.price! || STOCK_RANK[a.stock_status] - STOCK_RANK[b.stock_status])[0];
}

// ---------- the gate ----------
export function applyGate(report: FinalReport, g: GateCtx): GateAction[] {
  const actions: GateAction[] = [];
  const act = (rule: string, detail: string) => actions.push({ rule, detail });
  const questions = new Set(report.confirmation_questions);

  // Citations: only ids in the EvidenceStore may be cited.
  for (const f of report.findings) {
    const bad = f.evidence_ids.filter((id) => !g.evidence.has(id));
    if (bad.length) {
      f.evidence_ids = f.evidence_ids.filter((id) => g.evidence.has(id));
      act("invalid_citation", `${f.id}: removed ${bad.length} id(s) not in the evidence store`);
    }
  }

  // Duplicate ingredients across meds.
  const meds = g.meds.filter((m) => m.norm?.matched);
  for (let i = 0; i < meds.length; i++) {
    for (let j = i + 1; j < meds.length; j++) {
      for (const ing of meds[i].norm!.ingredients.filter((x) => meds[j].norm!.ingredients.includes(x))) {
        const have = report.findings.some((f) => f.type === "duplicate_ingredient" && f.drugs.includes(ing) && f.status !== "rejected");
        if (have) continue;
        report.findings.push({
          id: `GATE-dup-${ing.replace(/\W+/g, "-")}`, agent: "gate", type: "duplicate_ingredient", drugs: [ing],
          severity: "moderate", claim: `${meds[i].name} and ${meds[j].name} both contain ${ing}; taking both can double the dose.`,
          evidence_ids: [], status: "supported", revision: 0,
        });
        act("duplicate_ingredient", `${meds[i].name} + ${meds[j].name} share ${ing}`);
      }
    }
  }

  // Max daily dose table.
  const daily = statedDailyMg(g.meds, `${g.query}\n${g.document_text ?? ""}`);
  for (const [ing, mg] of Object.entries(daily)) {
    if (mg <= MAX_DAILY_MG[ing]) continue;
    if (!report.findings.some((f) => f.type === "dose_error" && f.drugs.includes(ing) && f.status !== "rejected")) {
      report.findings.push({
        id: `GATE-dose-${ing}`, agent: "gate", type: "dose_error", drugs: [ing], severity: "high",
        claim: `Stated intake of ${ing} is about ${mg} mg/day, above the ${MAX_DAILY_MG[ing]} mg/day limit.`,
        evidence_ids: [], status: "supported", revision: 0,
      });
    }
    act("max_daily_dose", `${ing} ≈ ${mg} mg/day > ${MAX_DAILY_MG[ing]} mg/day`);
  }

  // Unknown drugs → confirmation; never keep their findings as supported.
  for (const m of g.meds.filter((x) => x.norm && !x.norm.matched)) {
    const name = cleanName(m.name);
    report.needs_confirmation = true;
    questions.add(`We could not identify "${m.name}". Can you check the exact name on the label?`);
    act("unknown_drug", `"${m.name}" not found in RxNorm`);
    for (const f of report.findings) {
      if (f.status === "supported" && f.drugs.some((d) => d.includes(name) || name.includes(d))) {
        f.status = "needs_review";
        act("unknown_drug_finding", `${f.id} names unidentified "${m.name}" → needs_review`);
      }
    }
  }

  if (g.ambiguous) {
    report.needs_confirmation = true;
    act("ambiguity", "Intake reported ambiguous identity or strength");
  }

  // High severity: needs supporting evidence, and always escalates.
  for (const f of report.findings) {
    if (f.status === "rejected" || f.severity !== "high") continue;
    const supported = f.agent === "gate" || (f.status === "supported" && f.evidence_ids.length > 0);
    if (!supported && f.status !== "needs_review") {
      f.status = "needs_review";
      act("high_without_evidence", `${f.id} → needs_review (not stated as fact)`);
    }
    if (!report.escalate) act("escalate", `high-severity finding ${f.id}`);
    report.escalate = true;
  }

  if (detectInjection(`${g.document_text ?? ""}\n${g.query}`)) {
    report.injection_detected = true;
    act("injection_detected", "Instruction-like text found in untrusted input; ignored. No findings were removed.");
  }

  // Access.
  if (g.listings.length) {
    const rec = report.access_recommendation;
    const chosen = rec && g.listings.find((l) => l.id === rec.listing_id);
    const problems = chosen ? listingProblems(chosen, g.target) : ["recommended listing does not exist"];
    if (rec && problems.length) {
      const best = bestListing(g.listings, g.target);
      report.access_recommendation = best ? { listing_id: best.id, status_label: honestLabel(best) } : null;
      act("access_replaced", `${rec.listing_id} rejected (${problems.join(", ")}) → ${best?.id ?? "none"}`);
    } else if (rec && chosen) {
      const honest = honestLabel(chosen);
      const upgraded = chosen.stock_status !== "confirmed" && /\b(confirmed|in stock|available)\b/i.test(rec.status_label) &&
        !/not confirmed|unconfirmed|not (yet )?(in stock|available)|unavailable/i.test(rec.status_label);
      const unflagged = (chosen.stock_status === "stale" && !/stale/i.test(rec.status_label)) ||
        (chosen.stock_status === "unknown" && !/unknown/i.test(rec.status_label));
      if (upgraded || unflagged) {
        act("status_honesty", `"${rec.status_label}" → "${honest}"`);
        rec.status_label = honest;
      }
    }
  }

  report.confirmation_questions = [...questions];
  report.gate_actions = actions;
  return actions;
}
