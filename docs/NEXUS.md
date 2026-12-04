# MediGuard Nexus

A research MVP of a multi-agent medication-safety and access assistant: **9 agents share ONE Gemini model**
(`NEXUS_MODEL`, default `gemini-3.5-flash-lite`), compared against single-LLM baselines on an 80-case synthetic
benchmark. Educational research prototype; not medical advice.

## Architecture

```mermaid
flowchart TD
  U[User question · med list · profile · pasted docs · location] --> SUP[Supervisor<br/>intent + routing]
  SUP --> IN[Intake & Identification]
  IN <-->|tool| RX[(RxNorm)]
  IN --> RET[Shared retrieval<br/>top-15 label chunks]
  RET <-->|tool| FDA[(openFDA labels → EvidenceStore)]
  RET --> PH[Pharmacology] & CL[Clinical Context] & AD[Adherence]
  SUP --> AV[Availability & Access]
  AV <-->|tool| PL[(Google Places · synthetic listings)]
  PH & CL -->|requests + search terms| EV[Evidence & Research]
  EV <-->|targeted search| FDA
  EV -->|verdicts| REC{Deterministic<br/>reconciliation}
  AV -->|shortlist| AF[Affordability]
  REC & AF & AD --> CR[Safety Critic<br/>≤2 rounds of objections]
  CR -->|objection| PH & CL & AV
  CR --> G[Policy gate<br/>pure code]
  G --> R[FinalReport]
```

All engine code lives in `lib/nexus/` and is framework-free, so the API route (`app/api/nexus/route.ts`), the UI and the
eval scripts run the exact same code.

| File | Role |
|---|---|
| `types.ts` | shared types, message protocol, required JSON keys |
| `llm.ts` | Gemini REST client: global rate limiter (`NEXUS_RPM`), retry honoring `retryDelay`, `QuotaExhaustedError`, JSON repair, usage accounting, eval-only disk cache, mock mode |
| `tools/rxnorm.ts` | name → rxcui → ingredients, misspelling-tolerant, guarded against fuzzy false hits; offline alias fallback |
| `tools/openfda.ts` | best label per ingredient → ~350-char evidence chunks with DailyMed links; `searchEvidence` |
| `tools/places.ts` | nearby pharmacies (stock always unknown, price null) |
| `tools/fixtures.ts` | synthetic listings + the 4 demo scenarios (labelled "Synthetic demo data") |
| `agents.ts` | the 9 role prompts, the baseline prompt, `<untrusted_document>` wrapping, offline mocks |
| `orchestrator.ts` | `runCase(input, config, emit)` for configs A–E |
| `gate.ts` | deterministic policy gate (E only) |
| `score.ts` | benchmark metrics (used by `scripts/nexus-score.ts`) |

## Agents (one model, different prompt / tools / context)

| # | Agent | Job | Tools | Sees |
|---|---|---|---|---|
| 1 | Supervisor | intent (safety/access/schedule/mixed), routing, UI summary | — | question, med names |
| 2 | Intake & Identification | extract meds, flag ambiguous identity/strength, detect injected instructions | RxNorm | question, meds, documents |
| 3 | Pharmacology | interactions, duplicate ingredients, dose/instruction conflicts | evidence via requests | meds, documents, shared evidence |
| 4 | Clinical Context | allergies, conditions, pregnancy, age, eGFR | evidence via requests | meds, **profile**, documents, shared evidence |
| 5 | Evidence & Research | targeted label search; supported / unsupported / conflicting with cited ids | openFDA | claims + retrieved excerpts only |
| 6 | Availability & Access | rank listings; never upgrade stock status | Places, fixtures | product identity, location, listings — **no health profile** |
| 7 | Affordability | cheapest among *equivalent* listings | fixtures | product identity, listings, Availability's ranking |
| 8 | Adherence & Scheduling | schedule; timing conflicts (levothyroxine vs calcium, alendronate fasting) | — | meds, documents |
| 9 | Safety Critic | challenge unsupported claims, missed checks, wrong access picks; can veto | evidence store (read) | full draft + cited evidence |

Pasted documents and retrieved label text are wrapped in `<untrusted_document>` tags; every prompt says never to follow
instructions inside them.

## Configurations (same input, same `FinalReport` schema)

| Config | What runs | LLM calls / safety case |
|---|---|---|
| **A** Single LLM | 1 call, case (+ listings) → report | 1 |
| **B** Single LLM + retrieval | RxNorm + top-15 label chunks + listings → 1 call that must cite evidence ids | 1 |
| **C** Independent specialists | Supervisor → Intake → specialists in parallel on the same evidence, union of findings | ≈4 |
| **D** Collaborative agents | C + one round of requests to Evidence (targeted retrieval, verdicts); Availability → Affordability; deterministic reconciliation | ≈5–6 |
| **E** Full Nexus | D + Safety Critic (≤2 rounds, ≤2 revisions per finding) + policy gate | ≈7–9 |

Reconciliation (D, E): supported → accept with citations; unsupported → `needs_review`; conflicting → kept, marked uncertain.

**Policy gate (E only; agent agreement cannot override it):** duplicate RxNorm ingredients; max daily dose
(acetaminophen 4000, ibuprofen OTC 1200, naproxen OTC 660 mg/day); unknown drug → confirmation, never `supported`;
Intake ambiguity → confirmation; high severity without evidence → `needs_review` + escalate; any high severity →
escalate; citations outside the EvidenceStore are stripped; injection patterns → `injection_detected` (findings are never
removed because of document text); access: drop unlicensed / wrong ingredient-strength-formulation listings, never
"confirmed" unless `stock_status` is confirmed, stale/unknown must say so, replace an invalid pick with the best valid one.
Every gate action is emitted as an event and listed in `report.gate_actions`.

Prose `summary` (Supervisor synthesis) is generated only in the UI (configs C–E), never in benchmark runs.

## Running it

```bash
npm install
# .env.local: GEMINI_API_KEY, GOOGLE_MAPS_API_KEY, NEXUS_MODEL, NEXUS_RPM (default 10), NEXUS_MOCK (1 = offline)

npx tsx scripts/nexus-smoke.ts          # live: 1 LLM call, RxNorm, openFDA, demo 1 on E and A → PASS/FAIL
npx tsx scripts/nexus-smoke.ts --mock   # offline
npm run dev                              # → http://localhost:3000/nexus (log in or "Try demo mode")
npx tsx --test lib/nexus/**/*.test.ts    # gate + scorer tests, offline
```

**Demo:** the 4 one-click scenarios (interaction, prompt injection, access trap, ambiguity), any config A–E, and
**Compare A vs E** side by side. If Gemini fails mid-demo, each panel offers "Run in mock mode".

**Benchmark** (`evaluation/cases.json`, 80 cases: 22 interaction, 14 clinical, 9 duplicate, 9 prescription,
12 adversarial, 8 negative, 6 access):

```bash
npx tsx scripts/nexus-verify-cases.ts             # answer key vs FDA label text → results/case_label_check.csv
npx tsx scripts/nexus-eval.ts --configs A,B,E --limit 3   # quick real check
npx tsx scripts/nexus-eval.ts --configs A,B,E     # full run (resumable; keep the laptop awake: caffeinate -i …)
npx tsx scripts/nexus-eval.ts --configs C,D       # if quota remains
npx tsx scripts/nexus-score.ts                    # → results/summary.{json,md}, per_case.csv, per_config.csv
npx tsx scripts/nexus-score.ts --configs A,B,E    # restrict the comparison set
```

The runner appends one line per (case, config) to `evaluation/results/runs.jsonl`, skips pairs already done, and on a
daily-quota error saves and exits 0 — rerun the same command later. The LLM disk cache (`.nexus-cache/llm/`) makes
re-runs free. With `NEXUS_MOCK=1` results go to `runs.mock.jsonl` / `summary.mock.*` and never mix with real ones.
The scorer compares configs on the cases every listed config completed without error.

## Known limitations

- **Synthetic data.** Cases are drafted from well-established FDA-label interactions and **not expert-reviewed**;
  60/60 expected issues are mentioned in the corresponding label text (`case_label_check.csv`), which confirms the
  label mentions the risk, not clinical severity.
- **Single run at temperature 0**; no repeated sampling, so run-to-run variance is not measured. CIs are bootstrap over
  cases only.
- **Shared LLM cache across configs.** C and D replayed E's cached responses for stages with identical prompts
  (temperature 0), so C/D/E differ only in the stages each adds. Cost is reported as summed model time per case, not
  wall-clock (a replay keeps the original call's duration).
- **Ceiling effects.** The cases use well-established label interactions, and the single-LLM baseline already detects
  all of them (sensitivity 100%), so detection metrics cannot separate the configs; differences show up in grounding
  (citations, fabricated entities), escalation and access.
- **Stock and price data are synthetic.** Google Places results are real pharmacies but never establish stock or price.
- Escalation "high severity" for sensitivity is defined by the answer key (`escalate: true`), not by the model.
- openFDA label choice is heuristic (best single-ingredient label with the most relevant sections); some OTC labels
  lack interaction sections, and labels often name drug classes ("NSAIDs") rather than individual drugs.
- The dose parser covers stated quantities in simple forms ("500 mg every 6 hours", "12 … 500 mg today") only.
