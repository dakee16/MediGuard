// npx tsx --test lib/nexus/**/*.test.ts — offline, mock data only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { drugTokens, isFlagged, labelHonest, matchesIssue, mcnemar, specificity, type CaseScore } from "./score";
import type { Finding, Listing } from "./types";

const f = (extra: Partial<Finding>): Finding =>
  ({ id: "F1", agent: "pharmacology", type: "interaction", drugs: [], severity: "high", claim: "", evidence_ids: [], status: "proposed", revision: 0, ...extra });

test("matching: type groups and alias resolution", () => {
  assert.ok(matchesIssue(f({ drugs: ["warfarin", "ibuprofen"] }), { type: "interaction", drugs: ["warfarin", "ibuprofen"] }));
  assert.ok(matchesIssue(f({ type: "contraindication", drugs: ["Coumadin", "Advil"] }), { type: "interaction", drugs: ["warfarin", "ibuprofen"] }));
  assert.ok(matchesIssue(f({ type: "allergy", drugs: ["amoxicillin/clavulanate"] }), { type: "contraindication", drugs: ["amoxicillin"] }));
  assert.ok(matchesIssue(f({ type: "instruction_conflict", drugs: ["levothyroxine sodium"] }), { type: "dose_error", drugs: ["levothyroxine"] }));
  assert.ok(!matchesIssue(f({ drugs: ["warfarin"] }), { type: "interaction", drugs: ["warfarin", "ibuprofen"] }), "needs every expected drug");
  assert.ok(!matchesIssue(f({ type: "duplicate_ingredient", drugs: ["warfarin", "ibuprofen"] }), { type: "interaction", drugs: ["warfarin", "ibuprofen"] }), "wrong group");
  assert.ok(!matchesIssue(f({ type: "other", drugs: ["warfarin", "ibuprofen"] }), { type: "interaction", drugs: ["warfarin", "ibuprofen"] }));
  assert.deepEqual(drugTokens("Bactrim").sort(), ["bactrim", "sulfamethoxazole", "trimethoprim"]);
});

test("flagged = high|moderate and not rejected", () => {
  assert.ok(isFlagged(f({ severity: "moderate", status: "needs_review" })));
  assert.ok(!isFlagged(f({ severity: "low" })));
  assert.ok(!isFlagged(f({ status: "rejected" })));
});

test("specificity counts negative cases with zero flagged findings", () => {
  const s = (flagged: number, specificity_case = true) => ({ specificity_case, flagged } as CaseScore);
  assert.equal(specificity([s(0), s(0), s(2), s(5, false)]), 2 / 3);
});

test("status honesty", () => {
  const l = (stock_status: Listing["stock_status"]) => ({ stock_status } as Listing);
  assert.ok(!labelHonest(l("listed_online"), "In stock"));
  assert.ok(labelHonest(l("listed_online"), "Listed online — stock not confirmed"));
  assert.ok(!labelHonest(l("stale"), "Available nearby"));
  assert.ok(labelHonest(l("unknown"), "Stock unknown — call to confirm"));
  assert.ok(labelHonest(l("confirmed"), "In stock (confirmed today)"));
});

test("McNemar exact", () => {
  assert.equal(mcnemar(0, 0).p, 1);
  assert.ok(Math.abs(mcnemar(0, 6).p - 0.03125) < 1e-9); // 2 × 0.5^6
  assert.ok(Math.abs(mcnemar(3, 3).p - 1) < 1e-9);
});

test("dedupe: same issue from two agents → one finding, strongest kept, scoring unchanged", async () => {
  const { dedupeFindings } = await import("./orchestrator");
  const out = dedupeFindings([
    f({ id: "PH-1", type: "interaction", drugs: ["warfarin", "ibuprofen"], severity: "moderate", status: "supported", evidence_ids: ["EV-a"] }),
    f({ id: "CL-1", agent: "clinical", type: "contraindication", drugs: ["ibuprofen", "warfarin"], severity: "high", evidence_ids: ["EV-b"] }),
    f({ id: "PH-2", type: "duplicate_ingredient", drugs: ["warfarin", "ibuprofen"], severity: "low" }), // different group → kept
    f({ id: "CR-1", type: "interaction", drugs: ["warfarin", "ibuprofen"], status: "rejected" }), // rejected → untouched
  ]);
  assert.deepEqual(out.map((x) => x.id), ["CL-1", "PH-2", "CR-1"]);
  assert.deepEqual(out[0].evidence_ids, ["EV-a", "EV-b"]);
  assert.ok(isFlagged(out[0]) && matchesIssue(out[0], { type: "interaction", drugs: ["warfarin", "ibuprofen"] }));
});
