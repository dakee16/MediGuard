// RxNorm normalization: name → rxcui → ingredient names (lower-case). Offline alias table as fallback.
import { fetchJSON } from "./http";
import type { NormalizedMed } from "../types";

const RX = "https://rxnav.nlm.nih.gov/REST";

// Fallback ONLY when RxNav errors or has no usable match (e.g. "NyQuil" has no clean RxNorm concept).
export const ALIASES: Record<string, string[]> = {
  tylenol: ["acetaminophen"],
  "tylenol extra strength": ["acetaminophen"],
  nyquil: ["acetaminophen", "dextromethorphan", "doxylamine"],
  percocet: ["acetaminophen", "oxycodone"],
  norco: ["acetaminophen", "hydrocodone"],
  excedrin: ["acetaminophen", "aspirin", "caffeine"],
  advil: ["ibuprofen"],
  motrin: ["ibuprofen"],
  aleve: ["naproxen"],
  benadryl: ["diphenhydramine"],
  zzzquil: ["diphenhydramine"],
  zoloft: ["sertraline"],
  lipitor: ["atorvastatin"],
  glucophage: ["metformin"],
  coumadin: ["warfarin"],
  augmentin: ["amoxicillin", "clavulanate"],
  bactrim: ["sulfamethoxazole", "trimethoprim"],
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9/ .-]/g, " ").replace(/\s+/g, " ").trim();

/** Lower-case, drop strengths and dosage-form words ("Metformin ER 500 mg tablets" → "metformin"). */
export const cleanName = (s: string) =>
  norm(
    s
      .replace(/\b\d+(\.\d+)?\s*(mg|mcg|µg|g|ml|units?|iu|%)(?![a-z])/gi, " ")
      .replace(/\b((extended|immediate|delayed|sustained)[- ]release|er|xr|sr|ir|dr|xl|oral|tablets?|tabs?|capsules?|caps?)\b/gi, " "),
  );

function bigrams(s: string) {
  const set = new Set<string>();
  for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
  return set;
}
/** Dice similarity on character bigrams, 0..1. */
export function dice(a: string, b: string) {
  const A = bigrams(a), B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const x of A) if (B.has(x)) n++;
  return (2 * n) / (A.size + B.size);
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function ingredientsOf(rxcui: string, p: { name: string; tty: string }): Promise<string[]> {
  if (p.tty === "IN") return [p.name.toLowerCase()];
  if (p.tty === "MIN") return p.name.toLowerCase().split(" / ");
  const r = await fetchJSON<Json>(`${RX}/rxcui/${rxcui}/related.json?tty=IN`, {});
  return (r.relatedGroup?.conceptGroup ?? [])
    .flatMap((g: Json) => g.conceptProperties ?? [])
    .map((c: Json) => String(c.name).toLowerCase())
    .sort();
}

export async function normalizeDrug(input: string): Promise<NormalizedMed> {
  const term = cleanName(input);
  const none: NormalizedMed = { input, rxcui: null, name: term || input, ingredients: [], matched: false, source: "none" };
  if (term.length < 3) return none;
  try {
    const r = await fetchJSON<Json>(
      `${RX}/approximateTerm.json?term=${encodeURIComponent(term)}&maxEntries=3&option=1`, {});
    const cands: Json[] = r.approximateGroup?.candidate ?? [];
    for (const rxcui of [...new Set(cands.map((c) => String(c.rxcui)))]) {
      const p = (await fetchJSON<Json>(`${RX}/rxcui/${rxcui}/properties.json`, {})).properties;
      if (!p?.name) continue;
      // Guard against fuzzy false hits ("white water pill" → water, "little blood thinner" → Little Noses).
      const names = [p.name, ...cands.filter((c) => c.rxcui === rxcui && c.name).map((c) => c.name)].map(norm);
      if (!names.some((n) => dice(term, n) >= 0.6 || (n.length >= 4 && term.startsWith(`${n} `)))) continue;
      const ingredients = await ingredientsOf(rxcui, p);
      if (ingredients.length) {
        return { input, rxcui, name: String(p.name).toLowerCase(), ingredients, matched: true, source: "rxnorm" };
      }
    }
  } catch {
    /* RxNav unreachable → alias fallback below */
  }
  const alias = ALIASES[term];
  return alias ? { input, rxcui: null, name: term, ingredients: alias, matched: true, source: "alias" } : none;
}
