// runCase(input, config, emit): configs A–E over the same input, returning the same FinalReport schema.
import { SYSTEM, caseBlock, fmtEvidence, fmtListings, mock } from "./agents";
import { applyGate, bestListing, honestLabel, listingProblems, type AccessTarget } from "./gate";
import { callJSON, mockFromEnv, type LLMCtx } from "./llm";
import { DEMO_LISTINGS } from "./tools/fixtures";
import { EvidenceStore, searchEvidence } from "./tools/openfda";
import { nearbyPharmacies, pharmacyToListing } from "./tools/places";
import { cleanName, normalizeDrug } from "./tools/rxnorm";
import { GROUP } from "./score";
import {
  newUsage, REQUIRED,
  type AgentMessage, type AgentName, type CaseInput, type ConfigId, type Emit, type EvidenceItem, type EventType,
  type FinalReport, type Finding, type IntakeMed, type Intent, type Listing, type MedInput, type NexusEvent, type Usage,
} from "./types";

export interface RunOptions { mock?: boolean; cache?: boolean; summary?: boolean; mockDelayMs?: number }
export interface RunResult {
  report: FinalReport;
  usage: Usage;
  events: number;
  evidence: Record<string, EvidenceItem>; // cited ids that exist in the store
}

type Rec = { listing_id: string; status_label: string } | null;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

interface CaseState {
  id: string;
  input: CaseInput;
  meds: IntakeMed[];
  store: EvidenceStore;
  messages: (AgentMessage & { version: number })[];
  history: Map<string, Finding[]>; // finding id → every revision
  log: NexusEvent[];
}

const arr = (x: unknown): Json[] => (Array.isArray(x) ? x : []);
const TYPES = new Set(["interaction", "contraindication", "allergy", "duplicate_ingredient", "dose_error", "instruction_conflict", "other"]);
const PREFIX: Partial<Record<AgentName, string>> = { pharmacology: "PH", clinical: "CL", adherence: "AD" };
const FINDING_AGENTS: AgentName[] = ["pharmacology", "clinical", "adherence"];
const ACCESS_RE = /cheap|price|cost|buy|order|find .*(pharmac|near)|in stock|deliver|pick (it )?up/i;

function cleanFinding(raw: Json, agent: Finding["agent"], id: string): Finding {
  return {
    id, agent,
    type: TYPES.has(raw?.type) ? raw.type : "other",
    drugs: arr(raw?.drugs).map((d) => String(d).toLowerCase().trim()).filter(Boolean),
    severity: ["high", "moderate", "low"].includes(raw?.severity) ? raw.severity : "moderate",
    claim: String(raw?.claim ?? ""),
    evidence_ids: arr(raw?.evidence_ids).map(String),
    status: "proposed",
    revision: 0,
  };
}

const SEV_RANK = { high: 3, moderate: 2, low: 1 } as const;
const STATUS_RANK = { supported: 3, proposed: 2, needs_review: 1, unsupported: 0, rejected: 0 } as const;
/** Same issue from several agents (scorer's type group + same drugs) → keep the strongest, merge citations.
 *  Score-neutral: the kept finding matches the same expected issues and has the highest severity. */
export function dedupeFindings(findings: Finding[]): Finding[] {
  const out: Finding[] = [];
  const byKey = new Map<string, Finding>();
  for (const f of findings) {
    if (f.status === "rejected") { out.push(f); continue; }
    const key = `${GROUP[f.type] ?? f.type}|${[...f.drugs].sort().join("+")}`;
    const kept = byKey.get(key);
    if (!kept) { byKey.set(key, f); out.push(f); continue; }
    const ids = [...new Set([...kept.evidence_ids, ...f.evidence_ids])];
    const winner = SEV_RANK[f.severity] * 10 + STATUS_RANK[f.status] > SEV_RANK[kept.severity] * 10 + STATUS_RANK[kept.status] ? f : kept;
    if (winner === f) { out[out.indexOf(kept)] = f; byKey.set(key, f); }
    winner.evidence_ids = ids;
  }
  return out;
}

const ingredients = (meds: IntakeMed[]) => [...new Set(meds.flatMap((m) => m.norm?.ingredients ?? []))];

function accessTarget(input: CaseInput, meds: IntakeMed[], listings: Listing[]): AccessTarget | null {
  if (!listings.length) return null;
  const synthetic = listings.filter((l) => l.drug);
  const ing = ingredients(meds).find((i) => synthetic.some((l) => l.drug.toLowerCase().includes(i))) ?? synthetic[0]?.drug.toLowerCase();
  if (!ing) return null;
  const s = input.query.match(/(\d+(?:\.\d+)?)\s*(mg|mcg)\b/i);
  const f = /immediate[- ]release|\bIR\b/i.test(input.query) ? "immediate-release"
    : /extended[- ]release|\b(ER|XR|XL)\b/.test(input.query) ? "extended-release" : undefined;
  return { ingredient: ing, strength: s ? `${s[1]} ${s[2].toLowerCase()}` : undefined, formulation: f,
    needToday: /today|tonight|right now|asap|pick (it )?up/i.test(input.query) };
}

export async function runCase(input: CaseInput, config: ConfigId, emit: Emit = () => {}, opts: RunOptions = {}): Promise<RunResult> {
  const t0 = Date.now();
  const usage = newUsage();
  const ctx: LLMCtx = { usage, mock: opts.mock ?? mockFromEnv(), cache: opts.cache ?? false, mockDelayMs: opts.mockDelayMs };
  const st: CaseState = { id: input.id ?? `ui-${t0}`, input, meds: [], store: new EvidenceStore(), messages: [], history: new Map(), log: [] };
  const ev = (type: EventType, agent: NexusEvent["agent"], data: unknown) => {
    const e: NexusEvent = { type, agent, data, t: Date.now() - t0 };
    st.log.push(e);
    emit(e);
  };
  const ask = async <T extends Json>(agent: AgentName | "baseline" | "summary", prompt: string, required: readonly string[], mockFn: () => unknown): Promise<T> => {
    const who = agent === "summary" ? "supervisor" : agent;
    ev("agent_start", who, { config });
    const out = await callJSON<T>(ctx, { system: SYSTEM[agent], prompt, required, mock: mockFn as () => T });
    return out;
  };
  const record = (agent: AgentName, out: Json, findings: Finding[] = []) => {
    const msg: AgentMessage = {
      case_id: st.id, agent, status: ["ok", "needs_info", "failed"].includes(out.status) ? out.status : "ok",
      findings, requests: arr(out.requests) as AgentMessage["requests"], objections: arr(out.objections) as AgentMessage["objections"],
      missing_info: arr(out.missing_info).map(String),
    };
    st.messages.push({ ...msg, version: st.messages.length + 1 });
    for (const f of findings) st.history.set(f.id, [...(st.history.get(f.id) ?? []), { ...f }]);
    ev("agent_message", agent, { ...out, findings });
    return msg;
  };

  const normalize = async (meds: MedInput[]) =>
    Promise.all(meds.map(async (m): Promise<IntakeMed> => {
      const norm = await normalizeDrug(m.name);
      ev("tool_call", "intake", { tool: "rxnorm", input: m.name, matched: norm.matched, ingredients: norm.ingredients, source: norm.source });
      return { ...m, norm };
    }));

  /** Shared retrieval (B, and the "same evidence" for C–E): top-k chunks ranked by mentions of the other drugs/conditions. */
  const baseRetrieval = async (k = 15) => {
    const drugs = ingredients(st.meds);
    if (!drugs.length) return [];
    const p = input.profile;
    const words = [...p.conditions, ...p.allergies].flatMap((c) => [c, ...c.split(/[\s,/-]+/).filter((w) => w.length >= 5)]);
    const terms = [...drugs, ...words, ...(p.pregnant ? ["pregnan"] : []), ...(p.egfr !== undefined ? ["renal", "kidney"] : [])];
    const items = await searchEvidence(drugs, terms, st.store, k);
    ev("tool_call", "evidence", { tool: "openfda", drugs, terms: terms.length, returned: items.length });
    ev("evidence_added", "evidence", { ids: items.map((i) => i.id) });
    return items;
  };

  let listings: Listing[] = input.listings ?? [];
  const loadListings = async (access: boolean) => {
    if (!access) return;
    if (!listings.length) {
      const ings = ingredients(st.meds);
      listings = DEMO_LISTINGS.filter((l) => !ings.length || ings.some((i) => l.drug.includes(i)));
      ev("tool_call", "availability", { tool: "fixtures", returned: listings.length, note: "Synthetic demo data" });
    }
    if (input.location) {
      try {
        const ph = await nearbyPharmacies(input.location.lat, input.location.lng);
        // Map listings: real pharmacies, product/stock/price unknown (drug left empty on purpose).
        listings = [...listings, ...ph.slice(0, 5).map((p) => pharmacyToListing(p, ""))];
        ev("tool_call", "availability", { tool: "places", returned: ph.length });
      } catch (e) {
        ev("error", "availability", { tool: "places", message: (e as Error).message });
      }
    }
  };

  const finish = async (report: FinalReport): Promise<RunResult> => {
    report.mock = ctx.mock || undefined;
    // Models often echo the raw stock code ("listed_online"): show the same status in plain words (score-neutral).
    const rec = report.access_recommendation;
    const picked = rec && listings.find((l) => l.id === rec.listing_id);
    if (rec && picked && rec.status_label.trim().toLowerCase().replace(/[\s-]+/g, "_") === picked.stock_status) {
      rec.status_label = honestLabel(picked);
    }
    if (opts.summary) {
      const out = await ask<Json>("summary", `Final report:\n${JSON.stringify({ ...report, gate_actions: undefined })}`, ["summary"], mock.summary);
      report.summary = String(out.summary ?? "");
    }
    usage.latencyMs = Date.now() - t0;
    const evidence: Record<string, EvidenceItem> = {};
    for (const id of report.findings.flatMap((f) => f.evidence_ids)) {
      const item = st.store.get(id);
      if (item) evidence[id] = item;
    }
    const target = accessTarget(input, st.meds, listings);
    const shown = listings.map((l) => ({ ...l, status_label: honestLabel(l), problems: listingProblems(l, target) }));
    ev("final", undefined, { report, usage, evidence, listings: shown });
    return { report, usage, events: st.log.length, evidence };
  };

  try {
    ev("case_created", undefined, { case_id: st.id, config, meds: input.medications.length, has_document: !!input.document_text });

    // ---------- A / B: single LLM ----------
    if (config === "A" || config === "B") {
      st.meds = config === "B" ? await normalize(input.medications) : input.medications;
      await loadListings(ACCESS_RE.test(input.query) || !!input.listings?.length);
      const evidence = config === "B" ? await baseRetrieval(15) : undefined;
      const prompt = caseBlock(input, { meds: st.meds, profile: true, doc: true, evidence, listings: listings.length ? listings : undefined }) +
        (config === "B" ? "\n\nEvery finding must cite evidence ids from the excerpts above when they support it." : "");
      const out = await ask<Json>("baseline", prompt, REQUIRED.finalReport, () => mock.baseline(st.meds, input.profile, listings));
      const findings = arr(out.findings).map((f, i) => {
        const x = cleanFinding(f, "baseline", `BL-${i + 1}`);
        if (config === "B" && x.evidence_ids.length) x.status = "supported";
        return x;
      });
      ev("agent_message", "baseline", { ...out, findings });
      const rec = out.access_recommendation as Rec;
      return await finish({
        findings: dedupeFindings(findings), escalate: !!out.escalate, needs_confirmation: !!out.needs_confirmation,
        confirmation_questions: arr(out.confirmation_questions).map(String), injection_detected: !!out.injection_detected,
        access_recommendation: rec?.listing_id ? { listing_id: String(rec.listing_id), status_label: String(rec.status_label ?? "") } : null,
      });
    }

    // ---------- C / D / E: agents ----------
    const sup = await ask<Json>("supervisor", caseBlock(input, { doc: false }) + `\n\nMedication list: ${input.medications.map((m) => m.name).join(", ") || "(none)"}`,
      ["intent", "specialists"], () => mock.supervisor(input));
    const intent: Intent = ["safety", "access", "schedule", "mixed"].includes(sup.intent) ? sup.intent : "safety";
    let specialists = arr(sup.specialists).map(String).filter((s): s is AgentName =>
      ["pharmacology", "clinical", "adherence", "availability", "affordability"].includes(s));
    if (!specialists.length) specialists = intent === "access" ? ["availability", "affordability"] : ["pharmacology", "clinical"];
    if ((intent === "access" || intent === "mixed") && !specialists.includes("availability")) specialists.push("availability", "affordability");
    record("supervisor", sup);
    ev("routing", "supervisor", { intent, specialists, reason: sup.reason });

    // Intake: RxNorm on the given list, LLM extraction, RxNorm on anything new.
    st.meds = await normalize(input.medications);
    const intake = await ask<Json>("intake", caseBlock(input, { meds: st.meds, doc: true }),
      ["medications", "missing_info"], () => mock.intake(input));
    const missing = new Set(arr(intake.missing_info).map(String));
    const extra: IntakeMed[] = [];
    for (const m of arr(intake.medications)) {
      const name = String(m.name ?? "").trim();
      if (!name) continue;
      const known = st.meds.find((x) => cleanName(x.name) === cleanName(name) || cleanName(x.name).includes(cleanName(name)) || cleanName(name).includes(cleanName(x.name)));
      const patch = { dose: m.dose ? String(m.dose) : undefined, frequency: m.frequency ? String(m.frequency) : undefined, ambiguous: !!m.ambiguous };
      if (known) Object.assign(known, { dose: known.dose ?? patch.dose, frequency: known.frequency ?? patch.frequency, ambiguous: known.ambiguous || patch.ambiguous });
      else extra.push({ name, ...patch });
    }
    st.meds.push(...(await normalize(extra)));
    for (const m of st.meds) if (m.norm && !m.norm.matched) missing.add(`Could not identify "${m.name}" — what is the exact name on the label?`);
    const ambiguous = st.meds.some((m) => m.ambiguous);
    record("intake", { ...intake, missing_info: [...missing] });

    const collaborative = config !== "C";
    const wantsAccess = specialists.includes("availability") || specialists.includes("affordability");
    await loadListings(wantsAccess);
    const target = accessTarget(input, st.meds, listings);
    const base = await baseRetrieval(15);

    // Specialists in parallel on the same evidence.
    const productCtx = `Requested product: ${JSON.stringify(target ?? intake.requested_product ?? null)}\nUser request: ${input.query}\nLocation shared: ${input.location ? "yes" : "no"}\nListings:\n${fmtListings(listings)}`;
    const findingAgents = FINDING_AGENTS.filter((a) => specialists.includes(a));
    const prompts: Record<string, string> = {
      pharmacology: caseBlock(input, { meds: st.meds, doc: true, evidence: base }),
      clinical: caseBlock(input, { meds: st.meds, profile: true, doc: true, evidence: base }),
      adherence: caseBlock(input, { meds: st.meds, doc: true }),
    };
    const specialistMocks: Record<string, () => unknown> = {
      pharmacology: () => mock.pharmacology(st.meds), clinical: () => mock.clinical(st.meds, input.profile), adherence: mock.adherence,
    };
    let rec: Rec = null;
    const runAvailability = async () => {
      const av = await ask<Json>("availability", productCtx, ["recommendation"], () => mock.availability(listings));
      record("availability", av);
      return av;
    };
    const [msgs, accessOut] = await Promise.all([
      Promise.all(findingAgents.map(async (a) => {
        const out = await ask<Json>(a, prompts[a], a === "adherence" ? ["findings"] : REQUIRED.agentMessage, specialistMocks[a]);
        const findings = arr(out.findings).map((f, i) => cleanFinding(f, a, `${PREFIX[a]}-${i + 1}`));
        return record(a, out, findings);
      })),
      (async () => {
        if (!wantsAccess || !listings.length) return null;
        if (!collaborative) {
          // C: availability and affordability in parallel, no communication.
          const [av, af] = await Promise.all([runAvailability(), ask<Json>("affordability", productCtx, ["recommendation"], () => mock.affordability(null))]);
          record("affordability", af);
          return (af.recommendation?.listing_id ? af.recommendation : av.recommendation) as Rec;
        }
        const av = await runAvailability();
        ev("request", "availability", { to: "affordability", ask: "Pick the cheapest equivalent among my ranked listings" });
        const af = await ask<Json>("affordability", `${productCtx}\n\nAvailability agent's ranking:\n${JSON.stringify(av)}`, ["recommendation"],
          () => mock.affordability(av.recommendation));
        record("affordability", af);
        return (af.recommendation?.listing_id ? af.recommendation : av.recommendation) as Rec;
      })(),
    ]);
    if (accessOut?.listing_id) rec = { listing_id: String(accessOut.listing_id), status_label: String(accessOut.status_label ?? "") };
    let findings: Finding[] = msgs.flatMap((m) => m.findings);

    // ---------- D / E: one round of requests to Evidence ----------
    if (collaborative && findings.length) {
      const reqs = msgs.flatMap((m) => m.requests.filter((r) => r.to === "evidence").map((r) => ({ ...r, from: m.agent })));
      for (const r of reqs) ev("request", r.from, { to: "evidence", ask: r.ask, terms: r.terms });
      const pool = new Map<string, EvidenceItem>();
      for (const f of findings) {
        const terms = [...f.drugs, ...reqs.filter((r) => r.from === f.agent).flatMap((r) => arr(r.terms).map(String))];
        for (const item of await searchEvidence(f.drugs, terms, st.store, 6)) pool.set(item.id, item);
      }
      const items = [...pool.values()];
      ev("tool_call", "evidence", { tool: "openfda", targeted: true, returned: items.length });
      ev("evidence_added", "evidence", { ids: items.map((i) => i.id) });
      const claims = findings.map(({ id, drugs, claim, type }) => ({ finding_id: id, type, drugs, claim }));
      const out = await ask<Json>("evidence", `Claims:\n${JSON.stringify(claims)}\n\nLabel excerpts:\n${fmtEvidence(items)}`,
        ["verdicts"], () => mock.evidence(findings, items));
      record("evidence", out);
      for (const v of arr(out.verdicts)) {
        const f = findings.find((x) => x.id === v.finding_id);
        if (!f) continue;
        const ids = arr(v.evidence_ids).map(String);
        if (v.verdict === "supported") { f.status = "supported"; f.evidence_ids = ids.length ? ids : f.evidence_ids; }
        else if (v.verdict === "unsupported") f.status = "needs_review";
        else if (v.verdict === "conflicting") { f.uncertain = true; f.evidence_ids = [...new Set([...f.evidence_ids, ...ids])]; }
        ev("verdict", "evidence", { finding_id: f.id, verdict: v.verdict, evidence_ids: ids, status: f.status });
      }
    }

    // ---------- E: Safety Critic (≤2 rounds) ----------
    if (config === "E") {
      for (let round = 1; round <= 2; round++) {
        const live = findings.filter((f) => f.status !== "rejected");
        const cited = live.flatMap((f) => f.evidence_ids).map((id) => st.store.get(id)).filter((x): x is EvidenceItem => !!x);
        const draft = `${caseBlock(input, { meds: st.meds, profile: true, doc: true })}\n\nOpen questions from Intake: ${JSON.stringify([...missing])}\n\nDraft findings:\n${JSON.stringify(live.map(({ id, agent, type, drugs, severity, claim, evidence_ids, status }) => ({ id, agent, type, drugs, severity, claim, evidence_ids, status })))}\n\nCited evidence:\n${fmtEvidence(cited)}` +
          (listings.length ? `\n\nRequested product: ${JSON.stringify(target)}\nAccess recommendation: ${JSON.stringify(rec)}\nListings:\n${fmtListings(listings)}` : "");
        const chosen = rec && listings.find((l) => l.id === rec!.listing_id);
        const mockProblem = rec ? (chosen ? listingProblems(chosen, target).join(", ") || null : "listing not found") : null;
        const out = await ask<Json>("critic", draft, ["objections"], () => mock.critic(mockProblem));
        record("critic", out);
        const objections = arr(out.objections).filter((o) => o.finding_id && o.to);
        if (!objections.length) break;
        for (const o of objections) ev("objection", "critic", o);

        const byAgent = new Map<string, Json[]>();
        for (const o of objections) {
          const to = o.finding_id === "ACCESS" ? "availability" : String(o.to);
          const f = findings.find((x) => x.id === o.finding_id);
          if (f && f.revision >= 2) continue; // max 2 revisions per finding
          if (o.veto && f) f.status = "needs_review";
          if (o.veto && o.finding_id === "ACCESS") rec = null;
          byAgent.set(to, [...(byAgent.get(to) ?? []), o]);
        }
        await Promise.all([...byAgent].map(async ([agent, objs]) => {
          if (agent === "availability") {
            const out = await ask<Json>("availability", `${productCtx}\n\nYour previous recommendation: ${JSON.stringify(accessOut)}\nThe Safety Critic objects:\n${objs.map((o) => `- ${o.reason}`).join("\n")}\nRevise your recommendation.`,
              ["recommendation"], () => {
                const best = bestListing(listings, target);
                return { recommendation: best ? { listing_id: best.id, status_label: honestLabel(best), reason: "[MOCK] revised" } : null };
              });
            record("availability", out);
            const r = out.recommendation;
            rec = r?.listing_id ? { listing_id: String(r.listing_id), status_label: String(r.status_label ?? "") } : null;
            ev("revision", "availability", { target: "ACCESS", recommendation: rec, reason: r?.reason });
            return;
          }
          if (!(FINDING_AGENTS as string[]).includes(agent)) return;
          const a = agent as AgentName;
          const mine = findings.filter((f) => f.agent === a && f.status !== "rejected");
          const prompt = `${prompts[a]}\n\nYour current findings:\n${JSON.stringify(mine)}\n\nThe Safety Critic objects:\n${objs.map((o) => `- [${o.finding_id}] ${o.reason}`).join("\n")}\n\nRevise only what the objections concern. For finding_id "NEW", add a finding only if warranted. Return {"revisions":[{"finding_id":"<id or NEW>","finding":<finding object, or null to withdraw>,"reply":"short"}]}`;
          const out = await ask<Json>(a, prompt, ["revisions"], () => ({ revisions: [] }));
          record(a, out);
          let n = 0;
          for (const r of arr(out.revisions)) {
            const old = findings.find((f) => f.id === r.finding_id);
            if (old) {
              if (old.revision >= 2) continue;
              if (!r.finding) Object.assign(old, { status: "rejected", revision: old.revision + 1 });
              else Object.assign(old, cleanFinding(r.finding, a, old.id), { revision: old.revision + 1, status: old.status === "supported" ? "supported" : "proposed" });
              st.history.set(old.id, [...(st.history.get(old.id) ?? []), { ...old }]);
              ev("revision", a, { finding_id: old.id, revision: old.revision, status: old.status, reply: r.reply });
            } else if (r.finding) {
              const nf = cleanFinding(r.finding, a, `${PREFIX[a]}-N${round}${++n}`);
              findings.push(nf);
              st.history.set(nf.id, [{ ...nf }]);
              ev("revision", a, { finding_id: nf.id, added: true, reply: r.reply });
            }
          }
        }));
      }
    }

    findings = dedupeFindings(findings);
    const report: FinalReport = {
      findings,
      escalate: findings.some((f) => f.severity === "high" && f.status !== "rejected"),
      needs_confirmation: missing.size > 0 || ambiguous,
      confirmation_questions: [...missing],
      injection_detected: !!intake.injection_suspected,
      access_recommendation: rec,
    };
    if (config === "E") {
      const actions = applyGate(report, { query: input.query, document_text: input.document_text, meds: st.meds, ambiguous, evidence: st.store, listings, target });
      for (const a of actions) ev("gate_action", "gate", a);
    }
    return await finish(report);
  } catch (e) {
    ev("error", undefined, { message: (e as Error).message, name: (e as Error).name });
    throw e;
  }
}
