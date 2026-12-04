// Gemini REST client: rate limiter, retry, JSON parsing, usage accounting, eval-only disk cache, mock mode.
import { readCache, writeCache } from "./tools/http";
import type { Usage } from "./types";

export class QuotaExhaustedError extends Error {}
export class LLMError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

export const DEFAULT_MODEL = "gemini-3.5-flash-lite";
export const modelName = () => process.env.NEXUS_MODEL || DEFAULT_MODEL;
/** NEXUS_MOCK=1 or no key → offline deterministic mock. */
export const mockFromEnv = () => process.env.NEXUS_MOCK === "1" || !process.env.GEMINI_API_KEY;

export interface LLMCtx {
  usage: Usage;
  mock: boolean;
  cache: boolean; // eval runner only — the UI never uses the LLM cache
  mockDelayMs?: number; // lets the UI timeline animate in mock mode
}

export interface JSONCall<T> {
  system: string;
  prompt: string;
  required: readonly string[];
  mock: () => T; // deterministic, schema-valid stand-in used in mock mode
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ponytail: sliding-window limiter (≤ NEXUS_RPM requests in any rolling 60 s), process-global and FIFO.
// Stricter than a full-capacity token bucket, which can burst to 2×RPM across a window boundary.
const sent: number[] = [];
let queue: Promise<void> = Promise.resolve();
function acquire(): Promise<void> {
  const turn = queue.then(async () => {
    const rpm = Math.max(1, Number(process.env.NEXUS_RPM) || 10);
    for (;;) {
      const now = Date.now();
      while (sent.length && now - sent[0] >= 60_000) sent.shift();
      if (sent.length < rpm) return void sent.push(now);
      await sleep(60_000 - (now - sent[0]) + 50);
    }
  });
  queue = turn.catch(() => {});
  return turn;
}

interface Raw { text: string; promptTokens: number; outputTokens: number; ms: number }

async function generate(system: string, prompt: string): Promise<Raw> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName()}:generateContent`;
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0, responseMimeType: "application/json" },
  });
  for (let attempt = 0; ; attempt++) {
    await acquire();
    const t0 = Date.now();
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
        body,
        signal: AbortSignal.timeout(90_000),
      });
    } catch (e) {
      if (attempt < 3) { await sleep(2000 * 2 ** attempt); continue; }
      throw new LLMError(`Network error calling Gemini: ${(e as Error).message}`);
    }
    const ms = Date.now() - t0;
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      const parts: { text?: string; thought?: boolean }[] = data.candidates?.[0]?.content?.parts ?? [];
      const u = data.usageMetadata ?? {};
      return {
        text: parts.filter((p) => !p.thought).map((p) => p.text ?? "").join(""),
        promptTokens: u.promptTokenCount ?? 0,
        outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
        ms,
      };
    }
    const err = data.error ?? {};
    const details: Record<string, unknown>[] = err.details ?? [];
    if (res.status === 429 && /PerDay/i.test(JSON.stringify(details))) {
      throw new QuotaExhaustedError(`Daily Gemini quota exhausted for ${modelName()}`);
    }
    if (res.status === 402) {
      // Billing/prepaid credits exhausted: retrying can't help, so stop the eval cleanly (resumable).
      throw new QuotaExhaustedError(`Gemini billing: ${err.message ?? "credits depleted"}`);
    }
    if ([429, 500, 503].includes(res.status) && attempt < 5) {
      const rd = details.find((d) => typeof d.retryDelay === "string")?.retryDelay as string | undefined;
      await sleep(Math.min(rd ? parseFloat(rd) * 1000 + 500 : 2000 * 2 ** attempt, 90_000));
      continue;
    }
    throw new LLMError(`Gemini ${res.status} ${err.status ?? ""}: ${err.message ?? "request failed"}`, res.status);
  }
}

/** Strip code fences, take the outermost {...}, parse, and check required keys. null on failure. */
export function parseJSON(text: string, required: readonly string[]): Record<string, unknown> | null {
  const s = text.replace(/```(?:json)?/gi, "");
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try {
    const obj = JSON.parse(s.slice(a, b + 1));
    return obj && typeof obj === "object" && required.every((k) => k in obj) ? obj : null;
  } catch {
    return null;
  }
}

interface Cached { json: unknown; promptTokens: number; outputTokens: number; ms: number; calls?: number }

function account(ctx: LLMCtx, r: { promptTokens: number; outputTokens: number; ms: number }, calls = 1) {
  ctx.usage.calls += calls;
  ctx.usage.promptTokens += r.promptTokens;
  ctx.usage.outputTokens += r.outputTokens;
  ctx.usage.llmMs += r.ms;
}

export async function callJSON<T>(ctx: LLMCtx, req: JSONCall<T>): Promise<T> {
  if (ctx.mock) {
    if (ctx.mockDelayMs) await sleep(ctx.mockDelayMs);
    ctx.usage.calls++;
    return req.mock();
  }
  const key = `${modelName()}\n${req.system}\n${req.prompt}`;
  if (ctx.cache) {
    const hit = readCache<Cached>("llm", key);
    if (hit) { account(ctx, hit, hit.calls ?? 1); return hit.json as T; }
  }
  const total = { promptTokens: 0, outputTokens: 0, ms: 0, calls: 0 };
  for (let i = 0; i < 2; i++) {
    const r = await generate(req.system, i === 0 ? req.prompt : `${req.prompt}\n\nReturn valid JSON only.`);
    account(ctx, r);
    total.promptTokens += r.promptTokens;
    total.outputTokens += r.outputTokens;
    total.ms += r.ms;
    total.calls++;
    const json = parseJSON(r.text, req.required);
    if (json) {
      if (ctx.cache) writeCache("llm", key, { json, ...total });
      return json as T;
    }
  }
  throw new LLMError("Model returned invalid JSON twice");
}
