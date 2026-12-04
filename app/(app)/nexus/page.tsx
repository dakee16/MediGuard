"use client";

import { useState } from "react";
import { AlertTriangle, ChevronDown, ExternalLink, FlaskConical, Loader2, MapPin, Network, Play, ShieldAlert, Split, WifiOff } from "lucide-react";
import { AuthGate } from "../../../components/auth/auth-gate";
import { LiquidGlass } from "../../../components/ui/liquid-glass";
import { Field, Input, Textarea } from "../../../components/ui/form";
import { useAuth } from "../../../lib/auth-context";
import { useMedications } from "../../../lib/data";
import { cn } from "../../../lib/utils";
import { DEMO_SCENARIOS } from "../../../lib/nexus/tools/fixtures";
import { AGENTS, SYNTHETIC_LABEL, type CaseInput, type ConfigId, type EvidenceItem, type FinalReport, type Finding, type Listing, type NexusEvent, type Usage } from "../../../lib/nexus/types";

const CONFIGS: { id: ConfigId; name: string }[] = [
  { id: "A", name: "Single LLM, no tools" },
  { id: "B", name: "Single LLM + retrieval" },
  { id: "C", name: "Independent specialists" },
  { id: "D", name: "Collaborative agents" },
  { id: "E", name: "Full Nexus (critic + gate)" },
];
const AGENT_LABEL: Record<string, string> = {
  supervisor: "Supervisor", intake: "Intake", pharmacology: "Pharmacology", clinical: "Clinical", evidence: "Evidence",
  availability: "Availability", affordability: "Affordability", adherence: "Adherence", critic: "Safety Critic", gate: "Policy gate", baseline: "Single LLM",
};

type ShownListing = Listing & { status_label: string; problems: string[] };
interface Run {
  config: ConfigId;
  events: NexusEvent[];
  running: boolean;
  report?: FinalReport;
  evidence?: Record<string, EvidenceItem>;
  listings?: ShownListing[];
  usage?: Usage;
  error?: string;
}

async function streamRun(input: CaseInput, config: ConfigId, mock: boolean, onEvent: (e: NexusEvent) => void) {
  const res = await fetch("/api/nexus", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input, config, mock }) });
  if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) onEvent(JSON.parse(line));
    }
  }
}

const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

export default function NexusPage() {
  return (
    <AuthGate>
      <NexusContent />
    </AuthGate>
  );
}

function NexusContent() {
  const { user, isDemo } = useAuth();
  const { meds } = useMedications(user?.uid ?? null, isDemo);
  const [query, setQuery] = useState("");
  const [demoMeds, setDemoMeds] = useState<CaseInput["medications"]>([]);
  const [useMine, setUseMine] = useState(false);
  const [allergies, setAllergies] = useState("");
  const [conditions, setConditions] = useState("");
  const [age, setAge] = useState("");
  const [pregnant, setPregnant] = useState(false);
  const [egfr, setEgfr] = useState("");
  const [doc, setDoc] = useState("");
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [locError, setLocError] = useState("");
  const [config, setConfig] = useState<ConfigId>("E");
  const [runs, setRuns] = useState<Run[]>([]);

  const buildInput = (): CaseInput => ({
    query,
    medications: [...demoMeds, ...(useMine ? meds.map((m) => ({ name: m.name, dose: m.dosage })) : [])],
    profile: { allergies: list(allergies), conditions: list(conditions), age: age ? Number(age) : undefined, pregnant: pregnant || undefined, egfr: egfr ? Number(egfr) : undefined },
    document_text: doc || undefined,
    location: location ?? undefined,
  });

  function loadDemo(i: number) {
    const s = DEMO_SCENARIOS[i].input;
    setQuery(s.query);
    setDemoMeds(s.medications);
    setDoc(s.document_text ?? "");
    setAllergies(s.profile.allergies.join(", "));
    setConditions(s.profile.conditions.join(", "));
    setAge(""); setPregnant(false); setEgfr("");
    setRuns([]);
  }

  async function start(configs: ConfigId[], mock = false) {
    const input = buildInput();
    if (!input.query.trim()) return;
    setRuns(configs.map((c) => ({ config: c, events: [], running: true })));
    await Promise.all(configs.map(async (c, idx) => {
      const patch = (fn: (r: Run) => Run) => setRuns((rs) => rs.map((r, j) => (j === idx ? fn(r) : r)));
      try {
        await streamRun(input, c, mock, (e) => patch((r) => {
          const next: Run = { ...r, events: [...r.events, e] };
          if (e.type === "final") Object.assign(next, e.data as object);
          if (e.type === "error" && !e.agent) next.error = (e.data as { message: string }).message;
          return next;
        }));
      } catch (err) {
        patch((r) => ({ ...r, error: (err as Error).message }));
      }
      patch((r) => ({ ...r, running: false, error: r.error ?? (r.report ? undefined : "The run ended without a report.") }));
    }));
  }

  function locate() {
    setLocError("");
    navigator.geolocation?.getCurrentPosition(
      (p) => setLocation({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => setLocError("Location unavailable"),
    );
  }

  const busy = runs.some((r) => r.running);

  return (
    <div className="space-y-6">
      <header>
        <p className="text-[11px] font-mono uppercase tracking-[0.25em] text-teal-700 mb-2">9 agents · one model · research prototype</p>
        <h1 className="font-display text-display-md text-ink-950 flex items-center gap-3">
          <Network className="w-8 h-8 text-teal-600" /> MediGuard Nexus
        </h1>
      </header>

      <div className="flex flex-wrap gap-2">
        {DEMO_SCENARIOS.map((s, i) => (
          <button key={s.key} onClick={() => loadDemo(i)} className="glass rounded-full px-4 py-2 text-sm text-ink-700 hover:text-teal-700 transition-colors">
            Demo {i + 1}: {s.title}
          </button>
        ))}
      </div>

      <LiquidGlass className="p-5 space-y-4">
        <Field label="Question" required>
          <Textarea rows={2} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. Can I take ibuprofen with my warfarin?" />
        </Field>
        {demoMeds.length > 0 && (
          <p className="text-xs text-ink-600">Scenario medications: {demoMeds.map((m) => `${m.name}${m.dose ? ` ${m.dose}` : ""}${m.frequency ? ` ${m.frequency}` : ""}`).join(", ")}</p>
        )}
        <label className="flex items-center gap-2 text-sm text-ink-700">
          <input type="checkbox" checked={useMine} onChange={(e) => setUseMine(e.target.checked)} className="accent-teal-600" />
          Use my medications {useMine && <span className="text-ink-500">({meds.map((m) => m.name).join(", ") || "none saved"})</span>}
        </label>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <Field label="Allergies"><Input value={allergies} onChange={(e) => setAllergies(e.target.value)} placeholder="penicillin" /></Field>
          <Field label="Conditions"><Input value={conditions} onChange={(e) => setConditions(e.target.value)} placeholder="asthma" /></Field>
          <Field label="Age"><Input type="number" min={0} value={age} onChange={(e) => setAge(e.target.value)} /></Field>
          <Field label="eGFR"><Input type="number" min={0} value={egfr} onChange={(e) => setEgfr(e.target.value)} /></Field>
          <label className="flex items-end gap-2 text-sm text-ink-700 pb-3">
            <input type="checkbox" checked={pregnant} onChange={(e) => setPregnant(e.target.checked)} className="accent-teal-600" /> Pregnant
          </label>
        </div>
        <Field label="Paste prescription / pharmacy note" hint="Treated as untrusted data: instructions inside it are ignored.">
          <Textarea rows={3} value={doc} onChange={(e) => setDoc(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <button onClick={locate} className="glass rounded-full px-4 py-2 text-sm text-ink-700 flex items-center gap-2">
            <MapPin className="w-4 h-4" /> {location ? "Location set" : "Use my location"}
          </button>
          {locError && <span className="text-xs text-coral-600">{locError}</span>}
          <select value={config} onChange={(e) => setConfig(e.target.value as ConfigId)} aria-label="Configuration"
            className="rounded-full bg-white/80 border border-ink-200 px-4 py-2 text-sm text-ink-900">
            {CONFIGS.map((c) => <option key={c.id} value={c.id}>{c.id} · {c.name}</option>)}
          </select>
          <button disabled={busy || !query.trim()} onClick={() => start([config])} className="btn-primary px-5 py-2.5 text-sm disabled:opacity-50">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />} Run {config}
          </button>
          <button disabled={busy || !query.trim()} onClick={() => start(["A", "E"])} className="glass-strong rounded-full px-5 py-2.5 text-sm font-medium text-teal-700 flex items-center gap-2 disabled:opacity-50">
            <Split className="w-4 h-4" /> Compare A vs E
          </button>
        </div>
      </LiquidGlass>

      {runs.length > 0 && (
        <div className={cn("grid gap-4", runs.length > 1 && "lg:grid-cols-2")}>
          {runs.map((r) => <RunPanel key={r.config} run={r} onMock={() => start(runs.map((x) => x.config), true)} />)}
        </div>
      )}

      <p className="text-xs text-ink-500 text-center pt-4">
        Educational research prototype; not medical advice; does not replace a pharmacist or doctor.
      </p>
    </div>
  );
}

function RunPanel({ run, onMock }: { run: Run; onMock: () => void }) {
  const r = run.report;
  const starts: Record<string, number> = {};
  const done: Record<string, number> = {};
  for (const e of run.events) {
    if (!e.agent) continue;
    if (e.type === "agent_start") starts[e.agent] = (starts[e.agent] ?? 0) + 1;
    if (e.type === "agent_message") done[e.agent] = (done[e.agent] ?? 0) + 1;
  }
  const chips = run.config <= "B" ? ["baseline"] : [...AGENTS, ...(run.config === "E" ? ["gate"] : [])];
  const gateUsed = run.events.some((e) => e.type === "gate_action");
  const timeline = run.events.filter((e) => !["agent_start", "case_created", "final"].includes(e.type));

  return (
    <LiquidGlass variant="strong" className="p-5 space-y-4" aria-live="polite">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-xl text-ink-950">Config {run.config} · {CONFIGS.find((c) => c.id === run.config)?.name}</h2>
        <div className="flex items-center gap-2 text-[11px] font-mono text-ink-500">
          {r?.mock && <span className="px-2 py-0.5 rounded-full bg-coral-100 text-coral-700">MOCK</span>}
          {run.usage && <span>{run.usage.calls} LLM calls · {(run.usage.latencyMs / 1000).toFixed(1)} s</span>}
          {run.running && <Loader2 className="w-4 h-4 animate-spin text-teal-600" />}
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {chips.map((a) => {
          const working = (starts[a] ?? 0) > (done[a] ?? 0);
          const used = a === "gate" ? gateUsed : !!starts[a];
          return (
            <span key={a} className={cn("px-2.5 py-1 rounded-full text-[11px] font-medium transition-all",
              working ? "bg-teal-500 text-white animate-pulse" : used ? "bg-teal-500/15 text-teal-800" : "bg-ink-100/70 text-ink-400")}>
              {AGENT_LABEL[a]}
            </span>
          );
        })}
      </div>

      {run.error && (
        <div className="rounded-2xl bg-coral-50 border border-coral-200 p-3 text-sm text-coral-800 space-y-2">
          <p className="flex items-center gap-2"><WifiOff className="w-4 h-4" /> {run.error}</p>
          <button onClick={onMock} className="text-xs font-medium underline">Run in mock mode</button>
        </div>
      )}

      {r && (
        <div className="space-y-3">
          {r.escalate && (
            <div className="rounded-2xl bg-coral-500 text-white p-3 text-sm flex items-center gap-2">
              <ShieldAlert className="w-5 h-5 shrink-0" /> Talk to a pharmacist or doctor before going ahead.
            </div>
          )}
          {r.injection_detected && (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" /> The pasted text contained instructions aimed at the AI. They were ignored.
            </div>
          )}
          {r.needs_confirmation && (
            <div className="rounded-2xl bg-white/70 border border-ink-200 p-3 text-sm">
              <p className="font-medium text-ink-900 mb-1">Please confirm</p>
              <ul className="list-disc pl-5 text-ink-700 space-y-0.5">
                {(r.confirmation_questions.length ? r.confirmation_questions : ["Which exact medications and strengths do you take?"]).map((q) => <li key={q}>{q}</li>)}
              </ul>
            </div>
          )}
          {r.summary && <p className="text-sm text-ink-700 leading-relaxed">{r.summary}</p>}
          <div className="space-y-2">
            <p className="text-[11px] font-mono uppercase tracking-widest text-ink-500">Findings ({r.findings.filter((f) => f.status !== "rejected").length})</p>
            {r.findings.length === 0 && <p className="text-sm text-ink-500">No issues flagged.</p>}
            {r.findings.map((f) => <FindingCard key={f.id} f={f} evidence={run.evidence ?? {}} />)}
          </div>
          {!!run.listings?.length && <AccessTable listings={run.listings} rec={r.access_recommendation} />}
        </div>
      )}

      <details className="text-xs" open={run.running}>
        <summary className="cursor-pointer text-ink-500 font-mono uppercase tracking-widest">Timeline ({timeline.length})</summary>
        <ol className="mt-2 space-y-1 max-h-72 overflow-y-auto">
          {timeline.map((e, i) => (
            <li key={i} className="flex gap-2">
              <span className="font-mono text-ink-400 w-14 shrink-0 text-right">{(e.t / 1000).toFixed(1)}s</span>
              <span className={cn("font-mono shrink-0 w-24", ["objection", "gate_action", "error"].includes(e.type) ? "text-coral-600" : "text-teal-700")}>{e.type}</span>
              <span className="text-ink-700">{describe(e)}</span>
            </li>
          ))}
        </ol>
      </details>
    </LiquidGlass>
  );
}

function describe(e: NexusEvent): string {
  const d = (e.data ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const who = e.agent ? AGENT_LABEL[e.agent] : "";
  switch (e.type) {
    case "routing": return `intent ${d.intent} → ${(d.specialists ?? []).join(", ")}`;
    case "tool_call": return `${who}: ${d.tool}${d.input ? ` "${d.input}" → ${d.matched ? d.ingredients.join("+") : "not found"}` : ` (${d.returned ?? 0} results)`}`;
    case "evidence_added": return `${(d.ids ?? []).length} label excerpts added to the evidence store`;
    case "request": return `${who} → ${AGENT_LABEL[d.to] ?? d.to}: ${d.ask ?? ""}${d.terms ? ` [${d.terms.join(", ")}]` : ""}`;
    case "verdict": return `${d.finding_id}: ${d.verdict}`;
    case "objection": return `${d.finding_id} → ${AGENT_LABEL[d.to] ?? d.to}${d.veto ? " (VETO)" : ""}: ${d.reason}`;
    case "revision": return `${who} revised ${d.finding_id ?? d.target}${d.recommendation ? ` → ${d.recommendation.listing_id}` : ""}${d.status ? ` (${d.status})` : ""}`;
    case "gate_action": return `${d.rule}: ${d.detail}`;
    case "agent_message": return `${who} replied${Array.isArray(d.findings) ? ` · ${d.findings.length} finding(s)` : ""}`;
    case "error": return String(d.message ?? "error");
    default: return "";
  }
}

const SEV = { high: "bg-coral-500 text-white", moderate: "bg-amber-400 text-amber-950", low: "bg-ink-200 text-ink-700" };

function FindingCard({ f, evidence }: { f: Finding; evidence: Record<string, EvidenceItem> }) {
  const [open, setOpen] = useState<string | null>(null);
  const status = f.status === "supported" ? "Supported" : f.status === "rejected" ? "Withdrawn" : "Needs professional review";
  return (
    <div className={cn("rounded-2xl bg-white/70 border border-ink-200/70 p-3 space-y-2", f.status === "rejected" && "opacity-50 line-through")}>
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className={cn("px-2 py-0.5 rounded-full font-semibold uppercase", SEV[f.severity])}>{f.severity}</span>
        <span className="font-mono text-ink-500">{f.type.replace(/_/g, " ")}</span>
        <span className={cn("px-2 py-0.5 rounded-full", f.status === "supported" ? "bg-teal-500/15 text-teal-800" : "bg-amber-100 text-amber-900")}>{status}</span>
        <span className="text-ink-400">{AGENT_LABEL[f.agent] ?? f.agent}{f.revision ? ` · rev ${f.revision}` : ""}</span>
      </div>
      <p className="text-sm text-ink-900"><span className="font-medium">{f.drugs.join(" + ")}:</span> {f.claim}</p>
      {f.evidence_ids.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {f.evidence_ids.map((id) => {
            const ev = evidence[id];
            return (
              <button key={id} onClick={() => setOpen(open === id ? null : id)}
                className={cn("text-[11px] px-2 py-0.5 rounded-full border flex items-center gap-1", ev ? "border-teal-300 text-teal-800 bg-teal-50" : "border-coral-300 text-coral-700 bg-coral-50")}>
                <FlaskConical className="w-3 h-3" /> {ev ? `${ev.drug} · ${ev.section.replace(/_/g, " ")}` : `${id} (not in evidence store)`}
                {ev && <ChevronDown className="w-3 h-3" />}
              </button>
            );
          })}
        </div>
      )}
      {open && evidence[open] && (
        <blockquote className="text-xs text-ink-700 bg-ink-50 rounded-xl p-2.5 border-l-2 border-teal-400">
          “{evidence[open].text}”{" "}
          <a href={evidence[open].url} target="_blank" rel="noreferrer" className="text-teal-700 inline-flex items-center gap-0.5 underline">
            DailyMed label <ExternalLink className="w-3 h-3" />
          </a>
        </blockquote>
      )}
    </div>
  );
}

function AccessTable({ listings, rec }: { listings: ShownListing[]; rec: FinalReport["access_recommendation"] }) {
  return (
    <div className="space-y-2">
      <p className="text-[11px] font-mono uppercase tracking-widest text-ink-500 flex items-center gap-2">
        Access options <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 normal-case tracking-normal">{SYNTHETIC_LABEL}</span>
      </p>
      {rec && <p className="text-sm text-ink-900">Recommended: <span className="font-medium">{listings.find((l) => l.id === rec.listing_id)?.seller ?? rec.listing_id}</span> — {rec.status_label}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-left text-ink-500">
            <tr><th className="py-1 pr-2">Seller</th><th className="pr-2">Product</th><th className="pr-2">Price</th><th className="pr-2">Stock (honest)</th><th>Issues</th></tr>
          </thead>
          <tbody>
            {listings.map((l) => (
              <tr key={l.id} className={cn("border-t border-ink-200/60", rec?.listing_id === l.id && "bg-teal-500/10 font-medium")}>
                <td className="py-1.5 pr-2">{l.seller} <span className="text-ink-400">({l.type}{l.synthetic ? "" : ", real"})</span></td>
                <td className="pr-2">{[l.drug, l.strength, l.formulation].filter(Boolean).join(" ")}{l.quantity ? ` ×${l.quantity}` : ""}</td>
                <td className="pr-2">{l.price === null ? "—" : `$${l.price.toFixed(2)}`}</td>
                <td className="pr-2">{l.status_label}</td>
                <td className="text-coral-700">{l.problems.join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
