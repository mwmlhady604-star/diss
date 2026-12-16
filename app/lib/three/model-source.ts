import { MODEL_VERSIONS } from "./model-versions";

/**
 * Where 3D models are downloaded from.
 *
 * On the live site they come from the Bunny CDN (cdn.adamhub.ai), which pulls
 * them from this same server once and then serves them from an edge near the
 * visitor. Every URL carries the model's content hash (?v=…) so the CDN and the
 * browser can keep it for a year. The origin URL is always listed second: if
 * the CDN fails or stalls, the loader falls back to it.
 *
 * Local dev and previews use the origin only, so nothing depends on the CDN
 * there. Set CDN_BASE to "" to switch the CDN off everywhere.
 */
export const CDN_BASE = "https://cdn.adamhub.ai";
const CDN_SITES = new Set(["anatomy.adamhub.ai"]);

function versioned(path: string) {
  const version = MODEL_VERSIONS[path];
  return version ? `${path}?v=${version}` : path;
}

/** Download URLs for a model path (e.g. "/models/heart.glb"), best first. */
export function modelSources(path: string): string[] {
  const url = versioned(path);
  const onLiveSite = typeof window !== "undefined" && CDN_SITES.has(window.location.hostname);
  return CDN_BASE && onLiveSite ? [CDN_BASE + url, url] : [url];
}

/**
 * Downloads the first source that works. A source fails on an error status,
 * a network error, or no data for `stallMs` — then the next one is tried, so a
 * CDN problem costs a short delay instead of a broken page.
 */
export async function fetchModel(
  sources: string[],
  onProgress?: (progress: number) => void,
  stallMs = 10000,
): Promise<ArrayBuffer> {
  let lastError: unknown = null;
  for (const url of sources) {
    try {
      return await fetchWithProgress(url, onProgress, stallMs);
    } catch (error) {
      lastError = error;
      if (sources.length > 1) console.warn(`[models] ${url} failed, trying the next source`, error);
    }
  }
  throw lastError ?? new Error("no model source");
}

async function fetchWithProgress(url: string, onProgress: ((p: number) => void) | undefined, stallMs: number) {
  const controller = new AbortController();
  let timer = window.setTimeout(() => controller.abort(), stallMs);
  const stillAlive = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => controller.abort(), stallMs);
  };
  try {
    const response = await fetch(url, { signal: controller.signal, mode: "cors" });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    const total = Number(response.headers.get("content-length")) || 0;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      stillAlive();
      if (total) onProgress?.(Math.min(1, loaded / total));
    }
    const buffer = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      buffer.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return buffer.buffer;
  } finally {
    window.clearTimeout(timer);
  }
}
