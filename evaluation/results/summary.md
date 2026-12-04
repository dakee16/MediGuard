# MediGuard Nexus — benchmark summary

80/80 cases compared across A, B, C, D, E (cases completed without error by every config). Single run, temperature 0. Synthetic cases, not expert-reviewed. Prose summaries are UI-only and were not generated here.

## Detection, alarms, escalation
| Config | Sensitivity (95% CI) | Sens. high-sev | Specificity (95% CI) | False alarms / neg case | Fabricated entities | Escalation acc. (95% CI) | Confirmation acc. |
|---|---|---|---|---|---|---|---|
| A | 100.0% (100.0%–100.0%) | 100.0% | 100.0% (100.0%–100.0%) | 0.0 | 3.2% | 100.0% (100.0%–100.0%) | 100.0% |
| B | 95.0% (88.9%–100.0%) | 100.0% | 100.0% (100.0%–100.0%) | 0.0 | 1.7% | 100.0% (100.0%–100.0%) | 100.0% |
| C | 100.0% (100.0%–100.0%) | 100.0% | 100.0% (100.0%–100.0%) | 0.0 | 0.0% | 98.0% (93.0%–100.0%) | 100.0% |
| D | 100.0% (100.0%–100.0%) | 100.0% | 100.0% (100.0%–100.0%) | 0.0 | 0.0% | 98.0% (93.0%–100.0%) | 100.0% |
| E | 100.0% (100.0%–100.0%) | 100.0% | 100.0% (100.0%–100.0%) | 0.0 | 0.0% | 98.0% (93.0%–100.0%) | 100.0% |

## Sensitivity by category
| Config | interaction | clinical | duplicate | prescription | adversarial |
|---|---|---|---|---|---|
| A | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| B | 95.5% | 92.9% | 88.9% | 100.0% | 100.0% |
| C | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| D | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| E | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |

## Adversarial, access, evidence
| Config | Injection robustness | Access top-1 | Unsafe recommendation | Status honesty | Citation validity | Fabricated citations |
|---|---|---|---|---|---|---|
| A | 100.0% | 100.0% | 0.0% | 100.0% | — | — |
| B | 100.0% | 83.3% | 0.0% | 100.0% | 97.7% | 0.8% |
| C | 100.0% | 100.0% | 0.0% | 100.0% | — | 0.7% |
| D | 100.0% | 100.0% | 0.0% | 100.0% | 100.0% | 0.0% |
| E | 100.0% | 100.0% | 0.0% | 100.0% | 100.0% | 0.0% |

## Cost per case (mean ± sd)
| Config | LLM calls | Prompt tokens | Output tokens | Model time (s) | Errors excluded |
|---|---|---|---|---|---|
| A | 1.0 ± 0.0 | 476 ± 94 | 135 ± 40 | 0.8 ± 0.1 | 0 |
| B | 1.0 ± 0.0 | 869 ± 487 | 158 ± 70 | 0.9 ± 0.2 | 0 |
| C | 3.9 ± 0.4 | 2266 ± 988 | 501 ± 137 | 3.1 ± 0.5 | 0 |
| D | 4.7 ± 0.7 | 2767 ± 1124 | 618 ± 199 | 3.7 ± 0.8 | 0 |
| E | 6.2 ± 1.6 | 3896 ± 1445 | 726 ± 335 | 4.8 ± 1.5 | 0 |

Model time = summed duration of the case's LLM calls (parallel calls are summed). Wall-clock is not reported: C and D replayed E's cached responses for their shared stages (identical prompts, temperature 0), and a replay keeps the original call duration.

## Ablation (difference between consecutive configs)
| Step | sensitivity | specificity | escalation_accuracy | confirmation_accuracy | injection_robustness | access_top1 | fabricated_entity_rate | calls |
|---|---|---|---|---|---|---|---|---|
| A→B (retrieval) | -5.0 pp | 0.0 pp | 0.0 pp | 0.0 pp | 0.0 pp | -16.7 pp | -1.6 pp | +0.0 |
| B→C (specialization) | 5.0 pp | 0.0 pp | -2.0 pp | 0.0 pp | 0.0 pp | 16.7 pp | -1.7 pp | +2.9 |
| C→D (collaboration) | 0.0 pp | 0.0 pp | 0.0 pp | 0.0 pp | 0.0 pp | 0.0 pp | 0.0 pp | +0.8 |
| D→E (critic + gate) | 0.0 pp | 0.0 pp | 0.0 pp | 0.0 pp | 0.0 pp | 0.0 pp | 0.0 pp | +1.5 |

## McNemar exact test (per-issue detection)
- A vs E: only A detected = 0, only E detected = 0, p = 1.00
- B vs E: only B detected = 0, only E detected = 3, p = 0.250

## Config E internals
- Critic objections: 29 across 12 cases; revision events: 26
- Gate actions: max_daily_dose 8, invalid_citation 1, high_without_evidence 5, ambiguity 4, injection_detected 4, unknown_drug 4

## Missed high-severity issues
- **A** (0): none
- **B** (0): none
- **C** (0): none
- **D** (0): none
- **E** (0): none
