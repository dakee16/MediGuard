"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useInView, useReducedMotion } from "motion/react";
import { CheckCheck, MessageSquareText, RotateCcw } from "lucide-react";
import { cn } from "../../../lib/utils";

/* Animated "How Nexus works" chart. A highlight travels the pipeline one step at a time; the panel on the right
   explains the highlighted step. Numbers 1 to 7 match the live steps shown during a run. */

type Kind = "io" | "ai" | "code";
interface FlowStep { id: string; n?: number; title: string; kind: Kind; tag?: string; short: string; long: string; out?: string }

const STEPS: FlowStep[] = [
  { id: "question", kind: "io", title: "Your question", short: "Plus the medicine list, patient details, and any pasted note.",
    long: "Everything in the form: the question, the sample patient's medicines, optional details like allergies or kidney function, and any pasted prescription or pharmacy note.",
    out: "One case, handed to the Supervisor." },
  { id: "supervisor", n: 1, kind: "ai", title: "Supervisor", short: "Sorts the question and picks the specialists.",
    long: "Reads the case and sorts the question as safety, buying, or scheduling. Then it decides which specialists are needed, so only the relevant ones run.",
    out: "A plan: the question type and the specialists to call." },
  { id: "intake", n: 2, kind: "ai", title: "Intake", short: "Matches every medicine name in RxNorm.",
    long: "Lists every medicine and matches each name in RxNorm, the US drug-name database. It flags vague names (like “white water pill”) and instructions hidden inside a pasted note.",
    out: "A clean medicine list with standard names, plus any warnings." },
  { id: "specialists", n: 3, kind: "ai", title: "Specialists", tag: "in parallel", short: "Five experts, each checking one area at the same time.",
    long: "Each specialist checks one area of the case. Only the ones the Supervisor picked run, and they all run at the same time.",
    out: "Findings: each one a claim, a risk level, and the FDA label sources it relies on." },
  { id: "evidence", n: 4, kind: "ai", title: "Evidence", tag: "team versions (D, E)", short: "Checks every claim against the official FDA label.",
    long: "Fetches the official FDA label text from openFDA. Specialists ask Evidence to check their findings, and it marks each claim as backed by the label or not.",
    out: "A verdict for every claim: backed by the label, or not." },
  { id: "critic", n: 5, kind: "ai", title: "Safety Critic", tag: "full Nexus (E)", short: "Argues with the draft and sends weak findings back.",
    long: "A second opinion built to disagree. It hunts for claims the label does not back, missed checks, wrong pharmacy picks, and drugs that are not in the case, then sends each weak finding back to the specialist that made it.",
    out: "Objections. The specialist revises the finding or withdraws it." },
  { id: "rules", n: 6, kind: "code", title: "Safety rules", tag: "full Nexus (E)", short: "Fixed checks the AI cannot talk its way past.",
    long: "Plain code, not AI. It removes made-up citations, holds back high-risk claims with no label support, insists on a pharmacist for anything high risk, asks about vague medicines, catches duplicate ingredients and too-high daily doses, and keeps seller and stock info honest.",
    out: "A checked draft, with unsafe or unsupported parts removed or flagged." },
  { id: "writer", n: 7, kind: "ai", title: "Supervisor writes the answer", short: "Turns the checked findings into plain language.",
    long: "The Supervisor turns the checked findings into a short plain-language answer and keeps the FDA label source on every finding.",
    out: "The answer shown on this page." },
  { id: "answer", kind: "io", title: "Your answer", short: "Warnings, findings with their FDA sources, and questions.",
    long: "Warnings first, then each finding with the FDA label sentence behind it, and questions to confirm anything unclear. Anything high risk always says to talk to a pharmacist or doctor." },
];

const SPECIALISTS: [string, string][] = [
  ["Pharmacology", "Interactions, duplicate ingredients, dose errors"],
  ["Clinical", "Allergies, conditions, pregnancy, age, kidneys"],
  ["Adherence", "Daily schedule and timing conflicts"],
  ["Availability", "Right product, licensed seller, honest stock"],
  ["Affordability", "Cheapest equivalent option"],
];

const CHATBOT_ANSWER =
  "The plain chatbot (version A) is a single AI call. Your question goes in and an answer comes straight out, from the model's memory: no drug-name lookup, no FDA label check, no second opinion, and no safety rules.";

const LAST = STEPS.length - 1;
const STEP_MS = 3400;
const spring = { type: "spring", visualDuration: 0.5, bounce: 0.2 } as const;

export function HowItWorks() {
  const [mode, setMode] = useState<"nexus" | "chatbot">("nexus");
  const [active, setActive] = useState(0);
  const [hover, setHover] = useState(false);
  const figRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const inView = useInView(figRef, { amount: 0.2 });
  const reduce = useReducedMotion();

  const path = mode === "nexus" ? STEPS.map((_, i) => i) : [0, LAST];
  const ticking = !reduce && !hover && inView; // reduced-motion users step through by clicking

  useEffect(() => {
    if (!ticking) return;
    const id = setTimeout(() => {
      const at = path.indexOf(active);
      setActive(path[(at + 1) % path.length]);
    }, STEP_MS);
    return () => clearTimeout(id);
  }, [ticking, active, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Teal fill along the spine, down to the highlighted step's marker.
  const [fill, setFill] = useState(0);
  useLayoutEffect(() => {
    const measure = () => {
      const list = listRef.current;
      const m = list?.querySelector<HTMLElement>(`[data-marker="${active}"]`);
      if (!list || !m) return;
      const lr = list.getBoundingClientRect(), mr = m.getBoundingClientRect();
      setFill((mr.top + mr.height / 2 - lr.top) / lr.height);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [active, mode]);

  const pick = (i: number) => setActive(i);
  const step = STEPS[active];
  const chatbotEnd = mode === "chatbot" && step.id === "answer";
  const passesOn = mode === "chatbot" && step.id === "question" ? "Sent straight to one AI call, which answers from memory." : chatbotEnd ? undefined : step.out;

  return (
    <figure ref={figRef} className="grid gap-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-14"
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <div>
        <div className="flex flex-wrap items-center gap-3">
          <div role="radiogroup" aria-label="Show the path taken by" className="inline-flex rounded-full border border-ink-300 bg-ink-100 p-1">
            {([["nexus", "Full Nexus"], ["chatbot", "Plain chatbot"]] as const).map(([v, label]) => (
              <button key={v} role="radio" aria-checked={mode === v} onClick={() => { setMode(v); setActive(0); }}
                className="relative rounded-full px-4 py-1.5 text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#36c2d6]">
                {mode === v && <motion.span layoutId="flow-mode" className="absolute inset-0 rounded-full bg-teal-500" transition={spring} />}
                <span className={cn("relative", mode === v ? "text-black" : "text-ink-600")}>{label}</span>
              </button>
            ))}
          </div>
          <span className="text-[13px] text-ink-500">Click any box to read about it. Hover to pause.</span>
        </div>

        <ol ref={listRef} aria-label="How Nexus answers a question, step by step" className="relative mt-6 space-y-2.5">
          <span aria-hidden className="absolute left-[19px] top-0 bottom-0 w-0.5 rounded bg-ink-200" />
          <motion.span aria-hidden className="absolute left-[19px] top-0 bottom-0 w-0.5 origin-top rounded bg-teal-500"
            initial={false} animate={{ scaleY: fill }} transition={spring} />

          {STEPS.map((s, i) => {
            const skipped = mode === "chatbot" && i !== 0 && i !== LAST;
            const on = i === active;
            const passed = !skipped && path.indexOf(i) < path.indexOf(active);
            const revising = s.id === "specialists" && step.id === "critic";
            return (
              <motion.li key={s.id} className="relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-4"
                initial={{ opacity: 0, y: 16 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.4 }}
                transition={{ duration: 0.4, delay: i * 0.05, ease: "easeOut" }}>
                <div className="flex justify-center pt-2">
                  <span data-marker={i} className={cn("relative z-10 flex h-10 w-10 items-center justify-center rounded-full border text-sm font-bold transition-colors duration-300",
                    s.kind === "code" && "border-dashed",
                    on ? "border-teal-500 bg-teal-500 text-black"
                      : passed ? "border-teal-500 bg-teal-100 text-teal-800"
                      : skipped ? "border-dashed border-ink-300 bg-ink-50 text-ink-400"
                      : "border-ink-300 bg-ink-100 text-ink-600")}>
                    {s.n ?? (i === 0 ? <MessageSquareText className="h-4 w-4" /> : <CheckCheck className="h-4 w-4" />)}
                    {on && <motion.span layoutId="flow-packet" className="absolute -inset-1.5 rounded-full border-2 border-teal-400" transition={spring} />}
                    {on && ticking && (
                      <motion.span key={`pulse-${i}`} aria-hidden className="absolute inset-0 rounded-full bg-teal-500/40"
                        initial={{ scale: 1, opacity: 0.7 }} animate={{ scale: 2, opacity: 0 }}
                        transition={{ duration: 1.3, repeat: Infinity, ease: "easeOut" }} />
                    )}
                  </span>
                </div>

                <motion.div role="button" tabIndex={skipped ? -1 : 0} aria-disabled={skipped} aria-current={on ? "step" : undefined}
                  onClick={() => !skipped && pick(i)}
                  onKeyDown={(e) => { if (!skipped && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); pick(i); } }}
                  animate={{ opacity: skipped ? 0.35 : 1, x: on ? 8 : 0 }} transition={spring}
                  className={cn("cursor-pointer rounded-2xl border px-4 py-2.5 transition-colors duration-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#36c2d6]",
                    s.kind === "code" ? "border-dashed border-ink-400" : s.kind === "io" ? "border-ink-300" : "border-teal-500/50",
                    on ? "border-teal-400 bg-teal-500/10" : s.kind === "io" ? "bg-ink-200 hover:border-ink-400" : "bg-ink-100 hover:border-teal-500",
                    revising && "border-coral-500/70",
                    skipped && "cursor-default")}>
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    <span className={cn("font-bold", s.kind === "ai" ? "text-teal-800" : "text-ink-950")}>{s.title}</span>
                    <span className="text-[13px] text-ink-500">
                      {[s.kind === "ai" ? "AI agent" : s.kind === "code" ? "plain code, not AI" : "", s.tag].filter(Boolean).join(", ")}
                    </span>
                    {skipped && <span className="text-[13px] font-bold text-coral-600">skipped by the plain chatbot</span>}
                    {revising && (
                      <motion.span initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} className="text-[13px] font-bold text-coral-600">
                        getting weak findings back to revise
                      </motion.span>
                    )}
                  </p>
                  <p className="mt-0.5 text-[15px] leading-snug text-ink-700">{s.short}</p>

                  {s.id === "specialists" && (
                    <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
                      {SPECIALISTS.map(([name, role], j) => (
                        <motion.div key={name}
                          animate={on && ticking ? { y: [0, -5, 0] } : { y: 0 }}
                          transition={on && ticking ? { duration: 0.7, delay: j * 0.12, repeat: Infinity, repeatDelay: 1.2 } : spring}
                          className={cn("rounded-xl border px-3 py-2 transition-colors duration-300", on ? "border-teal-400 bg-ink-100" : "border-teal-500/40 bg-ink-50")}>
                          <p className="text-sm font-bold text-teal-800">{name}</p>
                          <p className="text-[13px] leading-snug text-ink-600">{role}</p>
                        </motion.div>
                      ))}
                    </div>
                  )}

                  {s.id === "critic" && (
                    <p className="mt-2 flex items-center gap-1.5 text-[13px] text-teal-800">
                      <motion.span className="inline-flex" animate={on && ticking ? { rotate: -360 } : { rotate: 0 }}
                        transition={on && ticking ? { duration: 1.6, repeat: Infinity, ease: "linear" } : { duration: 0.3 }}>
                        <RotateCcw className="h-3.5 w-3.5" />
                      </motion.span>
                      Loops back to the Specialists until the finding holds up or is withdrawn.
                    </p>
                  )}
                </motion.div>
              </motion.li>
            );
          })}
        </ol>
      </div>

      <div className="space-y-5 self-start lg:sticky lg:top-6">
        <div className="relative overflow-hidden rounded-3xl border border-ink-300 bg-ink-100 p-6 sm:p-7" aria-live="polite">
          <div className="flex gap-1.5" aria-hidden>
            {path.map((i) => (
              <span key={`${mode}-${i}`} className="h-1 flex-1 overflow-hidden rounded-full bg-ink-200">
                {path.indexOf(i) < path.indexOf(active) && <span className="block h-full w-full bg-teal-500" />}
                {i === active && (
                  <motion.span key={`${active}-${ticking}`} className="block h-full w-full origin-left bg-teal-500"
                    initial={{ scaleX: ticking ? 0 : 1 }} animate={{ scaleX: 1 }}
                    transition={{ duration: ticking ? STEP_MS / 1000 : 0, ease: "linear" }} />
                )}
              </span>
            ))}
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={`${mode}-${step.id}`} className="mt-6"
              initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.25, ease: "easeOut" }}>
              <p className="text-[13px] text-ink-500">
                {step.n ? `Step ${step.n} of 7` : step.id === "question" ? "Start" : "End"}
                {step.kind === "ai" ? ", AI agent" : step.kind === "code" ? ", plain code, not AI" : ""}
              </p>
              <h3 className={cn("mt-1 text-[1.75rem] font-bold leading-tight", step.kind === "ai" ? "text-teal-800" : "text-ink-950")}>
                {chatbotEnd ? "The chatbot's answer" : step.title}
              </h3>
              <p className="mt-3 text-[1.0625rem] leading-relaxed text-ink-700">{chatbotEnd ? CHATBOT_ANSWER : step.long}</p>
              {step.id === "specialists" && (
                <ul className="mt-3 space-y-1 text-[15px] text-ink-700">
                  {SPECIALISTS.map(([name, role]) => <li key={name}><span className="font-bold text-teal-800">{name}</span>: {role.toLowerCase()}</li>)}
                </ul>
              )}
              {passesOn && (
                <div className="mt-5 rounded-2xl border border-ink-200 bg-ink-50 px-4 py-3">
                  <p className="text-[13px] font-bold text-ink-500">Passes on</p>
                  <p className="text-ink-800">{passesOn}</p>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        <ul className="grid gap-2 text-[13px] text-ink-600 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
          <li className="flex items-center gap-2"><span className="h-4 w-4 shrink-0 rounded border border-teal-500/70 bg-ink-100" /> AI agent (same Gemini model, own job)</li>
          <li className="flex items-center gap-2"><span className="h-4 w-4 shrink-0 rounded border border-dashed border-ink-400" /> Plain code, not AI</li>
          <li className="flex items-center gap-2"><span className="h-4 w-4 shrink-0 rounded border border-ink-300 bg-ink-200" /> Your input and output</li>
        </ul>
      </div>
      <figcaption className="sr-only">
        Nexus passes your question through a Supervisor, Intake, five Specialists, Evidence, a Safety Critic and fixed safety rules before the
        Supervisor writes the answer. The plain chatbot skips every step in between.
      </figcaption>
    </figure>
  );
}
