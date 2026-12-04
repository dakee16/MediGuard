// Disk cache + cached JSON fetch. Cache writes fail silently on read-only hosts (e.g. Vercel).
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(process.cwd(), ".nexus-cache");

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function readCache<T>(dir: string, key: string): T | undefined {
  try {
    return JSON.parse(readFileSync(join(ROOT, dir, `${sha256(key)}.json`), "utf8")) as T;
  } catch {
    return undefined;
  }
}

export function writeCache(dir: string, key: string, value: unknown) {
  try {
    mkdirSync(join(ROOT, dir), { recursive: true });
    writeFileSync(join(ROOT, dir, `${sha256(key)}.json`), JSON.stringify(value));
  } catch {
    /* read-only FS: run uncached */
  }
}

/**
 * GET JSON, cached forever under .nexus-cache/http/ (keyed by URL hash — keys in URLs are never stored).
 * 404 → `notFound` value (also cached). Bodies failing `ok` (e.g. Places "REQUEST_DENIED") are not cached.
 */
export async function fetchJSON<T>(url: string, notFound: T, ok: (d: T) => boolean = () => true): Promise<T> {
  const hit = readCache<T>("http", url);
  if (hit !== undefined) return hit;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (res.status === 404) {
    writeCache("http", url, notFound);
    return notFound;
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${new URL(url).host}`);
  const data = (await res.json()) as T;
  if (ok(data)) writeCache("http", url, data);
  return data;
}
