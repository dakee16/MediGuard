// POST {input, config, mock?} → NDJSON stream of Nexus events (one JSON object per line).
import { mockFromEnv } from "../../../lib/nexus/llm";
import { runCase } from "../../../lib/nexus/orchestrator";
import type { CaseInput, ConfigId, MedInput } from "../../../lib/nexus/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const str = (x: unknown, max: number) => (typeof x === "string" ? x.slice(0, max) : undefined);
const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : undefined);
const strs = (x: unknown) => (Array.isArray(x) ? x.map((s) => str(s, 100)).filter((s): s is string => !!s).slice(0, 20) : []);

/** Validate and bound everything from the client; listings always come from server fixtures. */
function parseInput(raw: Record<string, unknown>): CaseInput | null {
  const query = str(raw.query, 2000)?.trim();
  if (!query) return null;
  const p = (raw.profile ?? {}) as Record<string, unknown>;
  const meds: MedInput[] = (Array.isArray(raw.medications) ? raw.medications : []).slice(0, 20)
    .map((m: Record<string, unknown>) => ({ name: str(m?.name, 100) ?? "", dose: str(m?.dose, 50), frequency: str(m?.frequency, 80) }))
    .filter((m) => m.name.trim());
  const loc = raw.location as Record<string, unknown> | undefined;
  const lat = num(loc?.lat), lng = num(loc?.lng);
  return {
    query,
    medications: meds,
    profile: { age: num(p.age), pregnant: p.pregnant === true || undefined, egfr: num(p.egfr), allergies: strs(p.allergies), conditions: strs(p.conditions) },
    document_text: str(raw.document_text, 8000)?.trim() || undefined,
    location: lat !== undefined && lng !== undefined ? { lat, lng } : undefined,
  };
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const config = body?.config as ConfigId;
  const input = body?.input && typeof body.input === "object" ? parseInput(body.input as Record<string, unknown>) : null;
  if (!input || !["A", "B", "C", "D", "E"].includes(config)) {
    return Response.json({ error: "Expected {input: {query, ...}, config: A–E}" }, { status: 400 });
  }
  const mock = body?.mock === true || mockFromEnv();
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: unknown) => controller.enqueue(enc.encode(`${JSON.stringify(e)}\n`));
      try {
        // Prose summary (Supervisor synthesis) is UI-only and needs the agent configs.
        await runCase(input, config, send, { mock, summary: config >= "C", mockDelayMs: mock ? 200 : 0 });
      } catch (e) {
        console.error("[nexus]", config, (e as Error).name, (e as Error).message); // never log patient data
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-cache" } });
}
