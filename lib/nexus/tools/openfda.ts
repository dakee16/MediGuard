// openFDA drug labels → ~350-char evidence chunks. Only ids in a case's EvidenceStore can ever be cited.
import { fetchJSON } from "./http";
import type { EvidenceItem } from "../types";

export const LABEL_SECTIONS = [
  "boxed_warning", "contraindications", "drug_interactions", "warnings_and_cautions", "warnings",
  "precautions", "dosage_and_administration", "pregnancy", "use_in_specific_populations",
];
const CHUNK = 350;

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export class EvidenceStore extends Map<string, EvidenceItem> {
  /** Adds items, returns the ones that were new. */
  add(items: EvidenceItem[]) {
    const fresh = items.filter((i) => !this.has(i.id));
    for (const i of fresh) this.set(i.id, i);
    return fresh;
  }
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Best label: single-ingredient first, then the one with the most relevant sections. */
function pickLabel(results: Json[], drug: string): Json | undefined {
  let best: Json | undefined;
  let bestScore = -1;
  for (const r of results) {
    const gn = (r.openfda?.generic_name ?? []).join(" ").toLowerCase();
    if (!gn.includes(drug)) continue;
    const secs = LABEL_SECTIONS.filter((s) => r[s]);
    const len = secs.reduce((n, s) => n + String(r[s]).length, 0);
    const score = (/ and |,|\//.test(gn) ? 0 : 100) + secs.length * 10 + Math.min(len / 2000, 20);
    if (score > bestScore) [best, bestScore] = [r, score];
  }
  return best;
}

function chunk(text: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (const s of text.split(/(?<=[.;:])\s+/)) {
    if (cur && cur.length + s.length + 1 > CHUNK) { out.push(cur); cur = ""; }
    cur = cur ? `${cur} ${s}` : s;
    while (cur.length > CHUNK * 2) { out.push(cur.slice(0, CHUNK)); cur = cur.slice(CHUNK); } // tables, run-ons
  }
  if (cur) out.push(cur);
  return out;
}

async function fetchChunks(drug: string): Promise<EvidenceItem[]> {
  const q = encodeURIComponent(`openfda.generic_name:"${drug}"`);
  const data = await fetchJSON<Json>(`https://api.fda.gov/drug/label.json?search=${q}&limit=5`, { results: [] });
  const label = pickLabel(data.results ?? [], drug);
  if (!label) return [];
  const url = `https://dailymed.nlm.nih.gov/dailymed/lookup.cfm?setid=${label.set_id}`;
  return LABEL_SECTIONS.flatMap((section) =>
    chunk((label[section] ?? []).join(" ").replace(/\s+/g, " ").trim()).map((text, n) => ({
      id: `EV-${slug(drug)}-${section}-${n + 1}`, drug, section, text, url,
    })),
  );
}

const memo = new Map<string, Promise<EvidenceItem[]>>();
/** All chunks of one ingredient's best label (memoized; HTTP disk-cached). */
export function labelChunks(ingredient: string): Promise<EvidenceItem[]> {
  const key = ingredient.toLowerCase().trim();
  if (!memo.has(key)) memo.set(key, fetchChunks(key).catch((e) => { memo.delete(key); throw e; }));
  return memo.get(key)!;
}

/**
 * Chunks from these drugs' labels containing any term (case-insensitive), ranked by distinct terms hit,
 * then total occurrences. Results are added to `store`. Drugs whose label fetch fails are skipped.
 */
export async function searchEvidence(
  drugs: string[], terms: string[], store: EvidenceStore, limit = 8,
): Promise<EvidenceItem[]> {
  const settled = await Promise.allSettled([...new Set(drugs.map((d) => d.toLowerCase()))].map(labelChunks));
  const ts = [...new Set(terms.map((t) => t.toLowerCase().trim()).filter((t) => t.length >= 3))];
  const ranked = settled
    .flatMap((s) => (s.status === "fulfilled" ? s.value : []))
    .map((c) => {
      const low = c.text.toLowerCase();
      const hit = ts.filter((t) => t !== c.drug && low.includes(t)); // a label naming its own drug is no signal
      return { c, distinct: hit.length, total: hit.reduce((n, t) => n + low.split(t).length - 1, 0) };
    })
    .filter((x) => x.distinct > 0)
    .sort((a, b) => b.distinct - a.distinct || b.total - a.total);
  const top = ranked.slice(0, limit).map((x) => x.c);
  store.add(top);
  return top;
}
