// Measures how long each 3D model takes to download, from the origin server
// and (once it exists) from the CDN, so a change can be compared before/after.
//
//   node scripts/measure-models.mjs              -> origin only
//   node scripts/measure-models.mjs --cdn        -> origin and https://cdn.adamhub.ai
//   node scripts/measure-models.mjs --out file   -> also save the results as JSON
//
// Each model is fetched RUNS times; the median is reported (the first CDN
// fetch of a file is a cache miss, so the median shows the warm CDN speed).
import { readdirSync, writeFileSync } from "node:fs";

const ORIGIN = "https://anatomy.adamhub.ai";
const CDN = "https://cdn.adamhub.ai";
const RUNS = 3;
const args = process.argv.slice(2);
const withCdn = args.includes("--cdn");
const outIndex = args.indexOf("--out");
const outFile = outIndex >= 0 ? args[outIndex + 1] : null;

const models = readdirSync(new URL("../public/models/", import.meta.url))
  .filter((name) => name.endsWith(".glb") && !name.includes(".raw.") && !name.includes("-atlas") || name === "brain-atlas.glb")
  .map((name) => `/models/${name}`);

async function timeOnce(url) {
  const start = performance.now();
  const res = await fetch(url, { headers: { "cache-control": "no-cache" } });
  const ttfb = performance.now() - start;
  const body = await res.arrayBuffer();
  return {
    status: res.status,
    bytes: body.byteLength,
    ttfbMs: Math.round(ttfb),
    totalMs: Math.round(performance.now() - start),
    cache: res.headers.get("cache-control"),
    cdnCache: res.headers.get("cdn-cache") || res.headers.get("x-cache") || null,
  };
}

const median = (values) => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];

const results = [];
for (const path of models) {
  for (const [label, base] of [["origin", ORIGIN], ...(withCdn ? [["cdn", CDN]] : [])]) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      try {
        runs.push(await timeOnce(base + path));
      } catch (error) {
        runs.push({ status: `ERR ${error.message}`, bytes: 0, ttfbMs: 0, totalMs: 0 });
      }
    }
    const row = {
      model: path,
      source: label,
      status: runs[runs.length - 1].status,
      mb: +(runs[runs.length - 1].bytes / 1048576).toFixed(2),
      medianTtfbMs: median(runs.map((r) => r.ttfbMs)),
      medianTotalMs: median(runs.map((r) => r.totalMs)),
      cacheControl: runs[runs.length - 1].cache,
      cdnCache: runs[runs.length - 1].cdnCache,
    };
    results.push(row);
    console.log(
      `${label.padEnd(6)} ${String(row.status).padEnd(4)} ${String(row.mb).padStart(5)} MB  ` +
        `ttfb ${String(row.medianTtfbMs).padStart(5)} ms  total ${String(row.medianTotalMs).padStart(6)} ms  ${path}`,
    );
  }
}

for (const label of ["origin", ...(withCdn ? ["cdn"] : [])]) {
  const rows = results.filter((r) => r.source === label && r.status === 200);
  const sum = rows.reduce((total, r) => total + r.medianTotalMs, 0);
  console.log(`\n${label}: ${rows.length} models, sum of medians ${(sum / 1000).toFixed(1)} s, average ${(sum / rows.length / 1000).toFixed(2)} s per model`);
}
if (outFile) writeFileSync(outFile, JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
