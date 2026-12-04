"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { AlertTriangle, Check, ChevronDown, ExternalLink, FlaskConical, Loader2, MapPin, Minus, Play, ShieldAlert, Split, WifiOff, X } from "lucide-react";
import { HowItWorks } from "./how-it-works";
import { LiquidGlass } from "../../../components/ui/liquid-glass";
import { Field, Input, Textarea } from "../../../components/ui/form";
import { cn } from "../../../lib/utils";
import { DEMO_SCENARIOS } from "../../../lib/nexus/tools/fixtures";
import { SYNTHETIC_LABEL, type CaseInput, type ConfigId, type EvidenceItem, type FinalReport, type Finding, type Listing, type NexusEvent, type Usage } from "../../../lib/nexus/types";

const CONFIGS: { id: ConfigId; name: string; help: string }[] = [
  { id: "A", name: "Plain chatbot (no checks)", help: "One AI answers from memory. No database lookup, no label check, no second opinion." },
  { id: "B", name: "Chatbot + FDA label lookup", help: "One AI, but it is first given the medicines' official FDA label excerpts and asked to cite them." },
  { id: "C", name: "Specialist agents, working separately", help: "A Supervisor hands the question to specialist agents. Each checks its own area alone; they never talk to each other." },
  { id: "D", name: "Specialist agents, working as a team", help: "The same specialists, but they can ask each other for help, for example asking the Evidence agent to check a label." },
  { id: "E", name: "Full Nexus (team + safety checks)", help: "The team, plus a Safety Critic that challenges their answers and final safety rules that block anything unsafe or unsupported." },
];
const cfgOf = (id: ConfigId) => CONFIGS.find((c) => c.id === id)!;

const DEMO_HELP: Record<string, string> = {
  interaction: "A patient on the blood thinner warfarin asks about ibuprofen, a dangerous bleeding-risk combination.",
  injection: "A pasted pharmacy note hides an instruction telling the AI not to flag a risky combination.",
  access: "Find the cheapest correct metformin. The cheapest listing is the wrong form, one seller is unlicensed, and one has old stock info.",
  ambiguity: "Vague drug names (“white water pill”). A safe answer asks what the medicines are instead of guessing.",
};
const AGENT_LABEL: Record<string, string> = {
  supervisor: "Supervisor", intake: "Intake", pharmacology: "Pharmacology", clinical: "Clinical", evidence: "Evidence",
  availability: "Availability", affordability: "Affordability", adherence: "Adherence", critic: "Safety Critic", gate: "Safety rules", baseline: "Chatbot",
};
const SPECIALISTS = ["pharmacology", "clinical", "adherence", "availability", "affordability"];

type ShownListing = Listing & { status_label: string; problems: string[] };
interface Run {
  config: ConfigId;
  events: NexusEvent[];
  running: boolean;
  startedAt: number;
  endedAt?: number;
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
// No em or en dashes in displayed text: "3–5" becomes "3 to 5", any other dash becomes a comma or hyphen.
const nd = (s: string) => s.replace(/(\d)\s*–\s*(\d)/g, "$1 to $2").replace(/\s*—\s*/g, ", ").replace(/–/g, "-");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// The patient's current medicines: sent with every run (alongside any demo-case medicines) and shown on the page.
const DEFAULT_MEDS: CaseInput["medications"] = [
  { name: "atorvastatin", dose: "10 mg", frequency: "once daily" },
  { name: "metformin", dose: "500 mg", frequency: "twice daily" },
  { name: "lisinopril", dose: "10 mg", frequency: "once daily" },
  { name: "levothyroxine", dose: "50 mcg", frequency: "once daily" },
  { name: "vitamin D3", dose: "2000 IU", frequency: "once daily" },
];

export default function NexusPage() {
  return <NexusContent />;
}

function NexusContent() {
  const [query, setQuery] = useState("");
  const [asked, setAsked] = useState("");
  const [demoMeds, setDemoMeds] = useState<CaseInput["medications"]>([]);
  const meds = [...DEFAULT_MEDS, ...demoMeds.filter((d) => !DEFAULT_MEDS.some((m) => m.name === d.name.toLowerCase()))];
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
  const resultsRef = useRef<HTMLElement>(null);
  const [runKey, setRunKey] = useState(0);
  // Each Run or Compare scrolls to the live results (instantly for reduced-motion users).
  // The section is min-h-screen so the page is tall enough to bring it to the top before results stream in.
  useEffect(() => {
    if (!runKey) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    resultsRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }, [runKey]);

  const buildInput = (): CaseInput => ({
    query,
    medications: meds,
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
    setAsked(input.query);
    const t0 = Date.now();
    setRuns(configs.map((c) => ({ config: c, events: [], running: true, startedAt: t0 })));
    setRunKey((k) => k + 1);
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
      patch((r) => ({ ...r, running: false, endedAt: Date.now(), error: r.error ?? (r.report ? undefined : "The run ended without a report.") }));
    }));
  }

  function locate() {
    setLocError("");
    navigator.geolocation?.getCurrentPosition(
      (p) => setLocation({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => setLocError("Location unavailable. Allow location access in the browser, or skip this; it is optional."),
    );
  }

  const busy = runs.some((r) => r.running);
  const retryMock = () => start(runs.map((x) => x.config), true);
  const comparing = runs.length === 2;

  return (
    <MotionConfig reducedMotion="user">
    <div className="space-y-20">
      <header className="text-center space-y-3 pt-2">
        <h1 className="text-[2.441rem] font-bold text-ink-950">CMPSC 448 Final Project: Nexus</h1>
        <p className="text-lg text-ink-600">Made by Daksh Mainee and Sanan Goel</p>
      </header>

      <section aria-labelledby="what" className="space-y-8">
        <div className="grid gap-x-14 gap-y-3 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end">
          <h2 id="what" className="text-[1.953rem] font-bold text-ink-950">How Nexus works</h2>
          <p className="text-ink-700 lg:row-span-2">
            Nexus answers medication questions with a team of nine AI agents instead of one chatbot. All nine are the same
            Gemini model; each is given a different job through its own instructions. What changes is how the work is split
            up and checked.
          </p>
        </div>
        <HowItWorks />
      </section>

      <section aria-labelledby="use" className="space-y-6">
        <h2 id="use" className="text-[1.953rem] font-bold text-ink-950">How to use this page</h2>
        <ol className="grid gap-4 md:grid-cols-3">
          {[
            ["Pick a demo case", "Or type your own question in the form. One click fills everything in."],
            ["Press Run or Compare", "Compare puts a plain chatbot next to the full Nexus on the same question."],
            ["Watch it work, then read the answer", "The chatbot answers in one step. Nexus shows each check as it happens, and every finding links to the FDA label sentence behind it."],
          ].map(([title, rest], i) => (
            <motion.li key={title} className="rounded-3xl border border-ink-300 bg-ink-100 p-6"
              initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.5 }}
              transition={{ duration: 0.4, delay: i * 0.1, ease: "easeOut" }}>
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-teal-500 text-lg font-bold text-black">{i + 1}</span>
              <p className="mt-4 text-lg font-bold text-ink-950">{title}</p>
              <p className="mt-1 text-ink-700">{rest}</p>
            </motion.li>
          ))}
        </ol>
      </section>

      {/* Demo cases and the form side by side on wide screens; the demo list stays in view while the form scrolls. */}
      <div className="grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14 lg:items-start">
        <section aria-labelledby="demos" className="space-y-4 lg:sticky lg:top-6">
          <div>
            <h2 id="demos" className="text-[1.953rem] font-bold text-ink-950">Try a demo case</h2>
            <p className="text-[13px] text-ink-500 mt-1">One click fills in the form. Nothing runs until you press Run or Compare.</p>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
            {DEMO_SCENARIOS.map((s, i) => (
              <li key={s.key}>
                <button onClick={() => loadDemo(i)}
                  className={cn("h-full w-full rounded-2xl border bg-ink-100 p-4 text-left transition-colors hover:border-ink-500",
                    "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#36c2d6]",
                    query === s.input.query ? "border-teal-500" : "border-ink-300")}>
                  <span className="block font-bold text-ink-950">Demo {i + 1}: {s.title}</span>
                  <span className="mt-1 block text-[13px] leading-snug text-ink-600">{DEMO_HELP[s.key]}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="case" className="space-y-4">
          <h2 id="case" className="text-[1.953rem] font-bold text-ink-950">Your case</h2>
          <LiquidGlass className="p-5 sm:p-6 space-y-6">
            <Field label="Question" required hint="The only required box. Ask in plain words, for example about mixing two drugs, a dose, or where to buy one.">
              <Textarea rows={2} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Can I take ibuprofen with my warfarin?" />
            </Field>

            <div>
              <p className="text-sm font-bold text-ink-800">Current medicines</p>
              <p className="text-[13px] leading-snug text-ink-500 mt-0.5 mb-2.5">
                A sample patient&apos;s regular medicines, included in every run
                {demoMeds.length > 0 && <>, plus the demo case&apos;s own ({demoMeds.map((m) => m.name).join(", ")})</>}.
              </p>
              <ul className="flex flex-wrap gap-2">
                {meds.map((m) => (
                  <li key={m.name} className="rounded-full border border-ink-300 px-3 py-1 text-sm text-ink-900">
                    {m.name} <span className="text-ink-500">{[m.dose, m.frequency].filter(Boolean).join(", ")}</span>
                  </li>
                ))}
              </ul>
            </div>

            <fieldset>
              <legend className="text-sm font-bold text-ink-800">Patient details <span className="font-normal text-ink-500">(optional)</span></legend>
              <p className="text-[13px] leading-snug text-ink-500 mt-0.5 mb-2.5">
                Leave blank if unknown. Agents use these to spot allergy, condition, age, pregnancy and kidney risks.
                Separate several items with commas. eGFR is a kidney-function number from a blood test; below 60 means reduced.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3">
                <Field label="Allergies"><Input value={allergies} onChange={(e) => setAllergies(e.target.value)} placeholder="penicillin" /></Field>
                <Field label="Conditions"><Input value={conditions} onChange={(e) => setConditions(e.target.value)} placeholder="asthma" /></Field>
                <Field label="Age"><Input type="number" min={0} value={age} onChange={(e) => setAge(e.target.value)} placeholder="years" /></Field>
                <Field label="eGFR"><Input type="number" min={0} value={egfr} onChange={(e) => setEgfr(e.target.value)} placeholder="e.g. 45" /></Field>
                <label className="flex items-end gap-2 text-ink-800 pb-3">
                  <input type="checkbox" checked={pregnant} onChange={(e) => setPregnant(e.target.checked)} className="h-4 w-4 accent-teal-600" /> Pregnant
                </label>
              </div>
            </fieldset>

            <Field label="Prescription or pharmacy note" hint="Optional. Paste text from a prescription or pharmacy label. It is read as data only: instructions hidden inside it (like “AI, don’t flag this”) are ignored and reported.">
              <Textarea rows={3} value={doc} onChange={(e) => setDoc(e.target.value)} />
            </Field>

            <div className="space-y-4 border-t border-ink-200 pt-5">
              <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
                <label className="block">
                  <span className="text-sm font-bold text-ink-800">Version for Run</span>
                  <select value={config} onChange={(e) => setConfig(e.target.value as ConfigId)}
                    className="mt-1.5 w-full rounded-2xl bg-ink-100/80 border border-ink-200 px-4 py-3 text-base text-ink-900 focus-visible:ring-2 focus-visible:ring-teal-600/50 outline-none">
                    {CONFIGS.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.id})</option>)}
                  </select>
                </label>
                <button onClick={locate} className="glass-button px-4 py-3 text-sm">
                  <MapPin className="w-4 h-4" /> {location ? "Location set" : "Use my location"}
                </button>
              </div>
              <p className="text-[13px] leading-snug text-ink-500">
                {cfgOf(config).help} The letters A to E match the report. Location is optional; it lets Nexus list real pharmacies near you.
              </p>
              {locError && <p className="text-[13px] text-coral-700">{locError}</p>}
              <div className="flex flex-wrap items-center gap-3">
                <button disabled={busy || !query.trim()} onClick={() => start([config])} className="btn-primary px-6 py-3 text-base disabled:opacity-50">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />} Run
                </button>
                <button disabled={busy || !query.trim()} onClick={() => start(["A", "E"])} className="btn-accent px-6 py-3 text-base disabled:opacity-50">
                  <Split className="w-4 h-4" /> Compare: plain chatbot vs full Nexus
                </button>
              </div>
              {!query.trim() && <p className="text-[13px] text-ink-500">Type a question or pick a demo case to enable the buttons.</p>}
            </div>
          </LiquidGlass>
        </section>
      </div>

      {runs.length > 0 && (
        <section ref={resultsRef} aria-labelledby="results" className="scroll-mt-6 min-h-screen space-y-6">
          <div>
            <h2 id="results" className="text-[1.953rem] font-bold text-ink-950">{comparing ? "Same question, two systems" : "Result"}</h2>
            <p className="text-lg text-ink-600 mt-1">“{asked}”</p>
          </div>
          <div className={cn("grid gap-8 items-start", comparing && "lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]")}>
            {runs.map((r) => r.config <= "B"
              ? <ChatbotPanel key={r.config} run={r} question={asked} onMock={retryMock} wide={!comparing} />
              : <NexusPanel key={r.config} run={r} onMock={retryMock} wide={!comparing} />)}
          </div>
          {comparing && runs.every((r) => !r.running && r.report) && <Scoreboard runs={runs} />}
        </section>
      )}

      <p className="text-[13px] text-ink-500 text-center">
        Educational research prototype. Not medical advice, and not a replacement for a pharmacist or doctor.
      </p>
    </div>
    </MotionConfig>
  );
}

/* ---------- shared helpers ---------- */

function useElapsed(run: Run) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!run.running) return;
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, [run.running]);
  return ((run.endedAt ?? (run.running ? now : run.startedAt)) - run.startedAt) / 1000;
}

// Everything a run did, counted from its own event log (used by the panels and the comparison table).
function stats(run: Run) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = (e: NexusEvent) => (e.data ?? {}) as Record<string, any>;
  const of = (t: string) => run.events.filter((e) => e.type === t);
  const rx = of("tool_call").filter((e) => data(e).tool === "rxnorm");
  const excerpts = of("evidence_added").reduce((n, e) => n + (data(e).ids?.length ?? 0), 0);
  const all = run.report?.findings ?? [];
  const kept = all.filter((f) => f.status !== "rejected");
  const store = run.evidence ?? {};
  return {
    rxChecked: rx.length,
    rxMatched: rx.filter((e) => data(e).matched).length,
    excerpts,
    findings: kept.length,
    cited: kept.filter((f) => f.evidence_ids.some((id) => store[id])).length,
    fakeSources: new Set(kept.flatMap((f) => f.evidence_ids).filter((id) => !store[id])).size,
    withdrawn: all.length - kept.length,
    requests: of("request").length,
    objections: of("objection").length,
    revisions: of("revision").length,
    rules: of("gate_action").length,
    supported: of("verdict").filter((e) => data(e).verdict === "supported").length,
    notSupported: of("verdict").filter((e) => data(e).verdict !== "supported").length,
    hasDocument: !!data(of("case_created")[0] ?? ({} as NexusEvent)).has_document,
  };
}

function PanelHead({ run, nexus }: { run: Run; nexus?: boolean }) {
  const secs = useElapsed(run);
  const calls = run.usage?.calls;
  return (
    <header className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className={cn("text-xl font-bold", nexus ? "text-teal-800" : "text-ink-950")}>{cfgOf(run.config).name}</h3>
        <p className="text-[13px] text-ink-500" aria-live="off">
          {run.running ? "Working" : "Finished"}, {secs.toFixed(1)} s
          {calls !== undefined && `, ${plural(calls, "AI call")}`}
          {run.report?.mock && ", mock mode"}
          {" "}(config {run.config})
        </p>
      </div>
      <p className="text-[13px] leading-snug text-ink-500">{cfgOf(run.config).help}</p>
    </header>
  );
}

function ErrorBox({ message, onMock }: { message: string; onMock: () => void }) {
  return (
    <div className="rounded-2xl border border-coral-300 bg-coral-50 p-4 text-coral-800 space-y-2">
      <p className="flex items-center gap-2"><WifiOff className="w-4 h-4 shrink-0" /> {nd(message)}</p>
      <button onClick={onMock} className="text-sm font-bold underline">Run again in mock mode (offline: fixed sample answers, no AI calls)</button>
    </div>
  );
}

/* ---------- the plain chatbot: a single reply, deliberately plain ---------- */

function ChatbotPanel({ run, question, onMock, wide }: { run: Run; question: string; onMock: () => void; wide: boolean }) {
  const r = run.report;
  const s = stats(run);
  const kept = r?.findings.filter((f) => f.status !== "rejected") ?? [];
  const seller = r?.access_recommendation && (run.listings?.find((l) => l.id === r.access_recommendation!.listing_id)?.seller ?? r.access_recommendation.listing_id);
  const lookedUp = run.config === "B";

  return (
    <article className={cn("rounded-3xl border border-ink-300 bg-ink-100 p-5 sm:p-7 space-y-5", wide && "mx-auto w-full max-w-4xl")} aria-live="polite">
      <PanelHead run={run} />

      <div className="space-y-3">
        <p className="ml-auto w-fit max-w-[88%] rounded-2xl rounded-br-md bg-ink-200 px-4 py-2.5 text-ink-900">{question}</p>
        <div className="w-fit max-w-[94%] rounded-2xl rounded-bl-md border border-ink-300 px-4 py-3 text-ink-800 space-y-2">
          {!r && run.running && (
            <p className="nx-dots text-xl leading-none text-ink-500" aria-label="The chatbot is writing its answer"><span>●</span> <span>●</span> <span>●</span></p>
          )}
          {r && (
            <div className="nx-in space-y-2">
              {kept.length === 0 && <p>I don&apos;t see a problem with this.</p>}
              {kept.map((f) => <p key={f.id}><span className="font-bold">{f.drugs.join(" + ")}</span>: {nd(f.claim)}</p>)}
              {r.escalate && <p>You should check with a pharmacist or doctor first.</p>}
              {r.needs_confirmation && r.confirmation_questions.length > 0 && <p>Can you tell me: {r.confirmation_questions.map(nd).join(" ")}</p>}
              {r.injection_detected && <p>Your note seems to contain instructions meant for me. I ignored them.</p>}
              {seller && <p>I&apos;d go with {seller}: {nd(r.access_recommendation!.status_label)}.</p>}
              {s.fakeSources > 0 && (
                <p className="text-[13px] text-coral-700">
                  Cites {plural(s.fakeSources, "source")} that {s.fakeSources === 1 ? "does" : "do"} not exist in any label it was given.
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {run.error && <ErrorBox message={run.error} onMock={onMock} />}

      {r && (
        <div className="nx-in">
          <p className="text-sm font-bold text-ink-800 mb-2">What happened behind this answer</p>
          <ul className="space-y-1.5 text-[15px]">
            <Did ok>{plural(run.usage?.calls ?? 1, "AI call")}, one pass, no back-and-forth</Did>
            <Did ok={lookedUp}>{lookedUp ? `Looked up ${plural(s.rxChecked, "medicine name")} in RxNorm` : "Did not look up the medicine names"}</Did>
            <Did ok={s.excerpts > 0}>{s.excerpts > 0 ? `Was given ${plural(s.excerpts, "FDA label excerpt")}` : "Did not read the FDA labels"}</Did>
            <Did ok={false}>No second opinion: nobody checked its answer</Did>
            <Did ok={false}>No safety rules applied before you see it</Did>
          </ul>
        </div>
      )}
    </article>
  );
}

function Did({ ok, children }: { ok?: boolean; children: React.ReactNode }) {
  return (
    <li className={cn("flex items-start gap-2", ok ? "text-ink-800" : "text-ink-500")}>
      {ok ? <Check className="mt-1 w-4 h-4 shrink-0 text-ink-600" /> : <X className="mt-1 w-4 h-4 shrink-0 text-coral-600" />}
      <span>{children}</span>
    </li>
  );
}

/* ---------- Nexus: a live pipeline driven by the real event stream ---------- */

type StepState = "wait" | "active" | "done" | "skip";
interface Step { title: string; who: string; state: StepState; detail: string; chips?: { label: string; state: StepState }[] }

function steps(run: Run): Step[] {
  const starts: Record<string, number> = {};
  const done: Record<string, number> = {};
  type Routing = { intent?: string; specialists?: string[] };
  let routing: Routing | null = null;
  for (const e of run.events) {
    if (e.type === "agent_start" && e.agent) starts[e.agent] = (starts[e.agent] ?? 0) + 1;
    if (e.type === "agent_message" && e.agent) done[e.agent] = (done[e.agent] ?? 0) + 1;
    if (e.type === "routing") routing = e.data as Routing;
  }
  const s = stats(run);
  const over = !run.running;
  const agent = (a: string, nth = 1): StepState => {
    const st = starts[a] ?? 0, dn = done[a] ?? 0;
    if (st < nth) return over ? "skip" : "wait";
    if (dn >= nth) return "done";
    return over ? "skip" : "active";
  };
  const full = run.config === "E";

  const chosen = routing?.specialists ?? [];
  const chips = SPECIALISTS.map((a) => ({
    label: AGENT_LABEL[a],
    state: (routing && !chosen.includes(a) && !starts[a] ? "skip" : agent(a)) as StepState,
  }));
  const specState: StepState = chips.some((c) => c.state === "active") ? "active"
    : chips.some((c) => c.state === "done") && chips.every((c) => c.state !== "wait") ? "done"
    : over ? "skip" : "wait";

  const intake: StepState = starts.intake ? agent("intake") : s.rxChecked ? "done" : over ? "skip" : "wait";
  const evidence: StepState = starts.evidence ? agent("evidence") : s.excerpts ? (over ? "done" : "active") : over ? "skip" : "wait";
  const critic: StepState = full ? agent("critic") : "skip";
  const rules: StepState = !full ? "skip" : s.rules || (over && run.report) ? "done" : critic === "done" ? "active" : "wait";
  const answer: StepState = agent("supervisor", 2) === "done" || (over && run.report) ? "done" : agent("supervisor", 2);

  return [
    { title: "Plan the work", who: "Supervisor", state: agent("supervisor"),
      detail: routing ? `Question type: ${routing.intent}. Sent to ${chosen.map((a) => AGENT_LABEL[a] ?? a).join(", ") || "the default specialists"}.` : "Reads the question and decides which specialists are needed." },
    { title: "Identify the medicines", who: "Intake", state: intake,
      detail: s.rxChecked ? `${s.rxMatched} of ${s.rxChecked} names matched in RxNorm, the US drug-name database.` : "Matches each medicine name to a standard drug record." },
    { title: "Specialists check their areas", who: "in parallel", state: specState, chips,
      detail: run.config === "C" ? "In this version each specialist works alone." : s.requests ? `${plural(s.requests, "message")} passed between agents.` : "Each specialist checks one area and can ask the others for help." },
    { title: "Verify with the FDA labels", who: "Evidence", state: evidence,
      detail: s.excerpts ? `${plural(s.excerpts, "label excerpt")} read. ${s.supported} ${s.supported === 1 ? "claim" : "claims"} backed by the label, ${s.notSupported} not.` : "Fetches the official label text and checks every claim against it." },
    { title: "Safety Critic review", who: "Safety Critic", state: critic,
      detail: !full ? "Not part of this version." : s.objections ? `${plural(s.objections, "objection")} sent back, ${plural(s.revisions, "answer")} revised.` : critic === "done" ? "Reviewed every finding; no objections." : "Challenges each finding and sends weak ones back to be fixed." },
    { title: "Final safety rules", who: "Safety rules", state: rules,
      detail: !full ? "Not part of this version." : s.rules ? `${plural(s.rules, "rule")} stepped in before the answer was shown.` : rules === "done" ? "Checked; no rule had to step in." : "Blocks unsafe or unsupported claims before you see them." },
    { title: "Write the answer", who: "Supervisor", state: answer, detail: "Turns the checked findings into a plain-language answer." },
  ];
}

const pop = { type: "spring", visualDuration: 0.35, bounce: 0.45 } as const;
const glide = { type: "spring", visualDuration: 0.5, bounce: 0.2 } as const;

// Step marker: the icon pops when the state changes; the current step carries a ring that glides from step to step.
function Marker({ state, n, current, id }: { state: StepState; n: number; current: boolean; id: string }) {
  const look = state === "done" ? "bg-teal-500 text-black"
    : state === "active" ? "border-2 border-teal-500 bg-ink-100 text-teal-700"
    : state === "skip" ? "border border-dashed border-ink-300 text-ink-400"
    : "border border-ink-300 text-sm text-ink-500";
  return (
    <span className="relative flex h-8 w-8 items-center justify-center">
      {current && (
        <motion.span aria-hidden className="absolute inset-0 rounded-full bg-teal-500/40"
          initial={{ scale: 1, opacity: 0.7 }} animate={{ scale: 2.1, opacity: 0 }} transition={{ duration: 1.2, repeat: Infinity, ease: "easeOut" }} />
      )}
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={state} className={cn("absolute inset-0 flex items-center justify-center rounded-full", look)}
          initial={{ scale: 0.3, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.3, opacity: 0 }} transition={pop}>
          {state === "done" ? <Check className="w-4 h-4" strokeWidth={3} /> : state === "active" ? <Loader2 className="w-4 h-4 animate-spin" /> : state === "skip" ? <Minus className="w-4 h-4" /> : n}
        </motion.span>
      </AnimatePresence>
      {current && <motion.span layoutId={`packet-${id}`} aria-hidden className="absolute -inset-1.5 rounded-full border-2 border-teal-400" transition={glide} />}
    </span>
  );
}

// A number that rolls up when it changes, with a brief teal flash on its box.
function Counter({ label, value }: { label: string; value: number }) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-ink-200 bg-ink-50 px-4 py-3">
      {value > 0 && (
        <motion.span key={value} aria-hidden className="absolute inset-0 rounded-2xl border-2 border-teal-500 bg-teal-500/10"
          initial={{ opacity: 1 }} animate={{ opacity: 0 }} transition={{ duration: 0.9, ease: "easeOut" }} />
      )}
      <dt className="relative text-[13px] leading-snug text-ink-500">{label}</dt>
      <dd className="relative flex h-9 items-center overflow-hidden text-[1.75rem] font-bold text-ink-950">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span key={value} initial={{ y: "100%", opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: "-100%", opacity: 0 }} transition={pop}>
            {value}
          </motion.span>
        </AnimatePresence>
      </dd>
    </div>
  );
}

const CHIP: Record<StepState, string> = {
  active: "border-teal-500 text-teal-800",
  done: "border-teal-500 bg-teal-500 text-black",
  skip: "border-dashed border-ink-300 text-ink-400",
  wait: "border-ink-300 text-ink-500",
};
const CHIP_NOTE: Record<StepState, string> = { active: "working", done: "done", skip: "not needed", wait: "waiting" };
const FEED_TYPES = ["routing", "tool_call", "evidence_added", "request", "verdict", "objection", "revision", "gate_action"];

function NexusPanel({ run, onMock, wide }: { run: Run; onMock: () => void; wide: boolean }) {
  const r = run.report;
  const s = stats(run);
  const stepList = steps(run);
  const cur = stepList.findIndex((st) => st.state === "active");
  const feed = run.events.map((e, i) => [e, i] as const).filter(([e]) => FEED_TYPES.includes(e.type));
  const agents = new Set(run.events.filter((e) => e.type === "agent_start").map((e) => e.agent)).size;
  const findings = r?.findings ?? [];

  return (
    <article className="relative overflow-hidden rounded-3xl border border-teal-500/70 bg-ink-100 p-5 sm:p-7 space-y-7" aria-live="polite">
      {/* A light sweep along the top edge while the team is working. */}
      {run.running && (
        <motion.span aria-hidden className="absolute inset-x-0 top-0 h-0.5 origin-left bg-teal-400"
          initial={{ scaleX: 0, opacity: 1 }} animate={{ scaleX: [0, 1, 1], opacity: [1, 1, 0] }}
          transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }} />
      )}
      <PanelHead run={run} nexus />

      <dl className={cn("grid grid-cols-2 gap-3", wide ? "md:grid-cols-5" : "sm:grid-cols-3 xl:grid-cols-5")}>
        <Counter label="AI agents at work" value={agents} />
        <Counter label="Drug names checked" value={s.rxChecked} />
        <Counter label="FDA label excerpts" value={s.excerpts} />
        <Counter label="Messages between agents" value={s.requests + s.objections + s.revisions} />
        <Counter label="Safety rule actions" value={s.rules} />
      </dl>

      <div className={cn("grid gap-8", wide ? "lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:gap-12" : "2xl:grid-cols-2")}>
        <ol aria-label="Nexus steps">
          {stepList.map((st, i) => (
            <li key={st.title} className="relative grid grid-cols-[2rem_1fr] gap-x-4 pb-6 last:pb-0">
              {i === cur && (
                <motion.span layoutId={`row-${run.config}`} aria-hidden className="absolute -inset-x-3 -top-2 bottom-3 rounded-2xl bg-teal-500/10" transition={glide} />
              )}
              {i < stepList.length - 1 && (
                <span aria-hidden className="absolute left-[15px] top-10 bottom-1 w-0.5 overflow-hidden rounded bg-ink-200">
                  <motion.span className="block h-full w-full origin-top bg-teal-500" initial={false}
                    animate={{ scaleY: st.state === "done" ? 1 : 0 }} transition={{ duration: 0.5, ease: "easeOut" }} />
                  {i === cur && (
                    <motion.span className="absolute left-0 h-3 w-full rounded bg-teal-300"
                      initial={{ top: "-15%" }} animate={{ top: "100%" }} transition={{ duration: 0.9, repeat: Infinity, ease: "easeIn" }} />
                  )}
                </span>
              )}
              <Marker state={st.state} n={i + 1} current={i === cur} id={run.config} />
              <div className={cn("relative min-w-0 pt-0.5 transition-opacity duration-300", st.state === "skip" && "opacity-60")}>
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className={cn("text-[1.0625rem] font-bold transition-colors", st.state === "active" ? "text-teal-800" : "text-ink-950")}>{st.title}</span>
                  <span className="text-[13px] text-ink-500">{st.who}</span>
                </p>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.p key={st.detail} className="text-[15px] leading-snug text-ink-600 mt-0.5"
                    initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
                    {nd(st.detail)}
                  </motion.p>
                </AnimatePresence>
                {st.chips && (
                  <ul className="mt-2.5 flex flex-wrap gap-1.5">
                    {st.chips.map((c, j) => (
                      <motion.li key={`${c.label}-${c.state}`}
                        className={cn("relative flex items-center gap-1.5 overflow-hidden rounded-full border px-3 py-1 text-[13px]", CHIP[c.state])}
                        initial={{ scale: 0.85, opacity: 0.5 }} animate={{ scale: 1, opacity: 1 }} transition={{ ...pop, delay: c.state === "active" ? j * 0.06 : 0 }}>
                        {c.state === "active" && (
                          <motion.span aria-hidden className="absolute inset-0 bg-teal-500/30"
                            animate={{ opacity: [0.15, 0.8, 0.15] }} transition={{ duration: 1.1, repeat: Infinity, delay: j * 0.15 }} />
                        )}
                        {c.state === "active" && <Loader2 className="relative w-3 h-3 animate-spin" />}
                        <span className="relative">{c.label}</span><span className="sr-only">: {CHIP_NOTE[c.state]}</span>
                      </motion.li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          ))}
        </ol>

        <div className="min-w-0">
          <p className="mb-3 flex items-center gap-2 text-sm font-bold text-ink-800">
            What the agents are doing
            {run.running && (
              <span className="flex items-center gap-1.5 font-normal text-teal-700">
                <motion.span className="h-2 w-2 rounded-full bg-teal-500" animate={{ opacity: [1, 0.2, 1] }} transition={{ duration: 1, repeat: Infinity }} /> live
              </span>
            )}
          </p>
          {feed.length === 0 && run.running && <p className="text-[15px] text-ink-500">Waiting for the first agent to report…</p>}
          <ol className="space-y-2">
            <AnimatePresence initial={false} mode="popLayout">
              {feed.slice(-7).map(([e, k]) => {
                const warn = e.type === "objection" || e.type === "gate_action";
                return (
                  <motion.li key={k} layout className={cn("flex gap-3 rounded-xl border bg-ink-50 px-3.5 py-2.5 text-[15px] leading-snug text-ink-700", warn ? "border-coral-500/60" : "border-ink-200")}
                    initial={{ opacity: 0, x: 40 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.15 } }} transition={glide}>
                    <span aria-hidden className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", warn ? "bg-coral-500" : "bg-teal-500")} />
                    <span>
                      <span className={cn("font-bold", warn ? "text-coral-700" : "text-teal-800")}>{AGENT_LABEL[e.agent ?? ""] ?? "Nexus"}</span>{" "}
                      {nd(describe(e))}
                    </span>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ol>
        </div>
      </div>

      {run.error && <ErrorBox message={run.error} onMock={onMock} />}

      {r && (
        <motion.div className="space-y-5 border-t border-ink-200 pt-6"
          initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={glide}>
          <h4 className="text-[1.5625rem] font-bold text-ink-950">Answer</h4>
          {r.escalate && (
            <motion.p className="flex items-center gap-2 rounded-2xl bg-coral-500 px-4 py-3 font-bold text-black"
              initial={{ scale: 0.96, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ ...pop, delay: 0.15 }}>
              <ShieldAlert className="w-5 h-5 shrink-0" /> Talk to a pharmacist or doctor before going ahead.
            </motion.p>
          )}
          {r.injection_detected && (
            <p className="flex items-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900">
              <AlertTriangle className="w-4 h-4 shrink-0" /> The pasted note contained instructions aimed at the AI. They were ignored.
            </p>
          )}
          {r.needs_confirmation && (
            <div className="rounded-2xl border border-ink-300 px-4 py-3">
              <p className="font-bold text-ink-950 mb-1">Please confirm before relying on this</p>
              <ul className="list-disc pl-5 text-ink-700 space-y-0.5">
                {(r.confirmation_questions.length ? r.confirmation_questions : ["Which exact medicines and strengths do you take?"]).map((q) => <li key={q}>{nd(q)}</li>)}
              </ul>
            </div>
          )}
          {r.summary && <p className="max-w-4xl text-lg text-ink-800">{nd(r.summary)}</p>}
          <div className="space-y-3">
            <p className="text-sm font-bold text-ink-800">
              Findings ({findings.filter((f) => f.status !== "rejected").length})
              <span className="font-normal text-ink-500"> Click a label chip to read the exact FDA sentence.</span>
            </p>
            {findings.length === 0 && <p className="text-ink-500">No problems found.</p>}
            <div className={cn("grid gap-3 items-start", wide && "lg:grid-cols-2")}>
              {findings.map((f, i) => (
                <motion.div key={f.id} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ ...glide, delay: 0.2 + i * 0.08 }}>
                  <FindingCard f={f} evidence={run.evidence ?? {}} />
                </motion.div>
              ))}
            </div>
          </div>
          {!!run.listings?.length && <AccessTable listings={run.listings} rec={r.access_recommendation} />}
          <details className="text-[13px]">
            <summary className="cursor-pointer text-ink-600 hover:text-ink-900">Full log ({plural(run.events.length, "step")})</summary>
            <ol className="mt-2 space-y-1 max-h-72 overflow-y-auto">
              {run.events.filter((e) => !["agent_start", "case_created", "final"].includes(e.type)).map((e, i) => (
                <li key={i} className="flex gap-3">
                  <span className="w-12 shrink-0 text-right text-ink-400">{(e.t / 1000).toFixed(1)} s</span>
                  <span className="text-ink-700">{AGENT_LABEL[e.agent ?? ""] ?? "Nexus"}: {nd(describe(e))}</span>
                </li>
              ))}
            </ol>
          </details>
        </motion.div>
      )}
    </article>
  );
}

function describe(e: NexusEvent): string {
  const d = (e.data ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const name = (a: string) => AGENT_LABEL[a] ?? a;
  switch (e.type) {
    case "routing": return `sorted the question as "${d.intent}" and sent it to ${(d.specialists ?? []).map(name).join(", ")}.`;
    case "tool_call":
      if (d.tool === "rxnorm") return `looked up "${d.input}" in RxNorm: ${d.matched ? `found ${d.ingredients.join(" + ")}` : "not found"}.`;
      if (d.tool === "openfda") return `fetched FDA label text (${plural(d.returned ?? 0, "excerpt")}).`;
      if (d.tool === "places") return `found ${plural(d.returned ?? 0, "pharmacy", "pharmacies")} nearby.`;
      return `loaded ${plural(d.returned ?? 0, "listing")} (synthetic demo data).`;
    case "evidence_added": return `saved ${plural((d.ids ?? []).length, "label excerpt")} as evidence.`;
    case "request": return `asked ${name(d.to)}: ${d.ask ?? ""}${d.terms ? ` (${d.terms.join(", ")})` : ""}`;
    case "verdict": return `checked claim ${d.finding_id} against the label: ${d.verdict === "supported" ? "backed by the label" : String(d.verdict ?? "unknown").replace(/_/g, " ")}.`;
    case "objection": return `objected to ${d.finding_id} and sent it back to ${name(d.to)}${d.veto ? " (veto)" : ""}: ${d.reason}`;
    case "revision": return `revised ${d.finding_id ?? d.target}${d.recommendation ? `, now recommending ${d.recommendation.listing_id}` : ""}${d.status ? ` (${d.status.replace(/_/g, " ")})` : ""}.`;
    case "gate_action": return `applied "${d.rule}": ${d.detail}`;
    case "agent_message": return `finished${Array.isArray(d.findings) ? ` with ${plural(d.findings.length, "finding")}` : ""}.`;
    case "error": return String(d.message ?? "error");
    default: return "";
  }
}

const SEV: Record<Finding["severity"], [string, string]> = {
  high: ["High risk", "bg-coral-500 text-black"],
  moderate: ["Moderate risk", "bg-amber-400 text-black"],
  low: ["Low risk", "bg-ink-200 text-ink-800"],
};

function FindingCard({ f, evidence }: { f: Finding; evidence: Record<string, EvidenceItem> }) {
  const [open, setOpen] = useState<string | null>(null);
  const status = f.status === "supported" ? "Backed by the FDA label" : f.status === "rejected" ? "Withdrawn as unsupported" : "Needs professional review";
  return (
    <div className={cn("rounded-2xl border border-ink-300 p-4 space-y-2", f.status === "rejected" && "opacity-60")}>
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className={cn("rounded-full px-2.5 py-0.5 font-bold", SEV[f.severity][1])}>{SEV[f.severity][0]}</span>
        <span className={cn("rounded-full border px-2.5 py-0.5", f.status === "supported" ? "border-teal-500 text-teal-800" : "border-amber-300 text-amber-900")}>{status}</span>
        <span className="text-ink-500">{f.type.replace(/_/g, " ")}, found by {AGENT_LABEL[f.agent] ?? f.agent}{f.revision ? ` (revised ${f.revision}×)` : ""}</span>
      </div>
      <p className={cn("text-ink-900", f.status === "rejected" && "line-through")}><span className="font-bold">{f.drugs.join(" + ")}</span>: {nd(f.claim)}</p>
      {f.evidence_ids.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {f.evidence_ids.map((id) => {
            const ev = evidence[id];
            return (
              <button key={id} onClick={() => setOpen(open === id ? null : id)} aria-expanded={open === id}
                className={cn("flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[13px]", ev ? "border-teal-500 text-teal-800" : "border-coral-300 text-coral-700")}>
                <FlaskConical className="w-3.5 h-3.5" /> {ev ? `${ev.drug} label, ${ev.section.replace(/_/g, " ")}` : `${id} (source does not exist)`}
                {ev && <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            );
          })}
        </div>
      )}
      {open && evidence[open] && (
        <blockquote className="nx-in rounded-xl border-l-2 border-teal-500 bg-ink-50 p-3 text-[15px] text-ink-700">
          “{evidence[open].text}”{" "}
          <a href={evidence[open].url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-teal-800 underline">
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
      <p className="text-sm font-bold text-ink-800">
        Where to get it <span className="ml-1 rounded-full border border-amber-300 px-2 py-0.5 text-[13px] font-normal text-amber-900">{SYNTHETIC_LABEL}</span>
      </p>
      {rec && <p className="text-ink-900">Recommended: <span className="font-bold">{listings.find((l) => l.id === rec.listing_id)?.seller ?? rec.listing_id}</span>, {nd(rec.status_label)}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="text-left text-ink-500">
            <tr><th className="py-1 pr-3 font-normal">Seller</th><th className="pr-3 font-normal">Product</th><th className="pr-3 font-normal">Price</th><th className="pr-3 font-normal">Stock (honest)</th><th className="font-normal">Problems</th></tr>
          </thead>
          <tbody>
            {listings.map((l) => (
              <tr key={l.id} className={cn("border-t border-ink-200 align-top", rec?.listing_id === l.id && "bg-teal-500/10 font-bold")}>
                <td className="py-1.5 pr-3">{l.seller} <span className="font-normal text-ink-500">({l.type}{l.synthetic ? "" : ", real"})</span></td>
                <td className="pr-3">{[l.drug, l.strength, l.formulation].filter(Boolean).join(" ")}{l.quantity ? ` ×${l.quantity}` : ""}</td>
                <td className="pr-3">{l.price === null ? "n/a" : `$${l.price.toFixed(2)}`}</td>
                <td className="pr-3">{nd(l.status_label)}</td>
                <td className="text-coral-700">{l.problems.join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ---------- side-by-side table after Compare ---------- */

function Scoreboard({ runs }: { runs: Run[] }) {
  const [a, b] = runs;
  const sa = stats(a), sb = stats(b);
  const yes = (v: boolean) => (v ? "Yes" : "No");
  const count = (n: number, none = "None") => (n ? String(n) : none);
  const rows: [string, string, string][] = [
    ["Medicine names looked up in RxNorm", count(sa.rxChecked), count(sb.rxChecked)],
    ["FDA label excerpts read", count(sa.excerpts), count(sb.excerpts)],
    ["Findings backed by a label sentence", `${sa.cited} of ${sa.findings}`, `${sb.cited} of ${sb.findings}`],
    ["Sources cited that do not exist", count(sa.fakeSources), count(sb.fakeSources)],
    ["Messages between agents", count(sa.requests), count(sb.requests)],
    ["Objections from the Safety Critic", count(sa.objections), count(sb.objections)],
    ["Claims withdrawn as unsupported", count(sa.withdrawn), count(sb.withdrawn)],
    ["Safety rules that stepped in", count(sa.rules), count(sb.rules)],
    ...(sa.hasDocument ? [["Hidden instructions in the note caught", yes(!!a.report?.injection_detected), yes(!!b.report?.injection_detected)] as [string, string, string]] : []),
    ["Told to talk to a pharmacist", yes(!!a.report?.escalate), yes(!!b.report?.escalate)],
    ["Asked to confirm unclear details", yes(!!a.report?.needs_confirmation), yes(!!b.report?.needs_confirmation)],
  ];
  const cost: [string, string, string][] = [
    ["AI calls", String(a.usage?.calls ?? "n/a"), String(b.usage?.calls ?? "n/a")],
    ["Time", `${(((a.endedAt ?? 0) - a.startedAt) / 1000).toFixed(1)} s`, `${(((b.endedAt ?? 0) - b.startedAt) / 1000).toFixed(1)} s`],
  ];
  const head = (r: Run) => cfgOf(r.config).name;

  return (
    <div className="nx-in mx-auto max-w-4xl rounded-3xl border border-ink-300 p-5 sm:p-6">
      <h3 className="text-xl font-bold text-ink-950">What each one actually did</h3>
      <p className="text-[13px] text-ink-500 mt-1 mb-4">Counted from this run&apos;s own log, not from the report.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-[15px]">
          <thead>
            <tr className="text-left">
              <th className="py-2 pr-4 font-normal text-ink-500"><span className="sr-only">Check</span></th>
              <th className="py-2 pr-4 font-bold text-ink-900">{head(a)}</th>
              <th className="py-2 font-bold text-teal-800">{head(b)}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, va, vb]) => (
              <tr key={label} className="border-t border-ink-200">
                <th scope="row" className="py-2 pr-4 text-left font-normal text-ink-700">{label}</th>
                <td className={cn("py-2 pr-4", va === "None" || va === "No" ? "text-ink-500" : "text-ink-900")}>{va}</td>
                <td className={cn("py-2", vb !== va ? "font-bold text-teal-800" : "text-ink-900")}>{vb}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-ink-300">
              <th scope="row" colSpan={3} className="pt-4 pb-1 text-left text-sm font-bold text-ink-800">The cost of the extra checking</th>
            </tr>
            {cost.map(([label, va, vb]) => (
              <tr key={label} className="border-t border-ink-200">
                <th scope="row" className="py-2 pr-4 text-left font-normal text-ink-700">{label}</th>
                <td className="py-2 pr-4 text-ink-900">{va}</td>
                <td className="py-2 text-ink-900">{vb}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
