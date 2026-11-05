#!/usr/bin/env node
// sims/build.mjs — SWARM-4 single-file film shells (economic pipeline).
//
// Throughput: esbuild bundles each island entry `sims/<film>/main.ts` — which
// imports its `./timeline.json`, `three`, and the machine single-sources
// (`machines/everest/kin.ts`, `machines/vehicle/mission.ts`) — into ONE html
// doc at `teardown-out/dist/<film>.html` with script + css fully inlined.
// NOTHING is written outside teardown-out/.
//
// Contract enforced here:
//   * frame-0 = thumbnail rule — keyframe[0] of timeline.json must carry
//     { t: 0, poster: true } and the film's main.ts must render that exact
//     beat synchronously at boot (before any RAF loop) so a raw hit on the
//     page (no autoplay) IS the poster thumbnail.
//   * <1MB shell gate — WARN only (publication may treat it as a failure).
//
// Usage: node sims/build.mjs everest-film        (also wired: `npm run film:everest`)
//        node sims/build.mjs vehicle-film
//        node sims/build.mjs                     (all films)

import { build as esBuild } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

const SIMS = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SIMS, '..');
const OUT = path.join(ROOT, 'teardown-out', 'dist');
const SHELL_WARN_BYTES = 1_048_576; // <1MB shell gate (warn)

const FILMS = /** @type {const} */ (['everest-film', 'vehicle-film']);

// ---------------------------------------------------------------- CLI dispatch
const args = process.argv.slice(2);
const requested = args.filter((a) => !a.startsWith('-'));
const slugs = requested.length ? requested : ['all'];
const targets = slugs.includes('all') ? FILMS : slugs;
for (const slug of targets) {
  if (!FILMS.includes(slug)) {
    console.error(`[build] unknown film "${slug}" — known: ${FILMS.join(', ')}`);
    process.exit(1);
  }
}

// ------------------------------------------------------------------ timeline
/**
 * Validates sims/<film>/timeline.json. Rules:  - film slug matches directory
 *  - fps: 60 (film standard)
 *  - keyframes ascending, first is the poster beat (frame-0 = thumbnail rule)
 *  - last keyframe lands exactly at `seconds` (slate frame)
 *  - every machine simT is inside its machine's legal domain
 * @param {string} slug
 * @returns {{ timeline: any, seconds: number, fps: number }}
 */
function readTimeline(slug) {
  const file = path.join(SIMS, slug, 'timeline.json');
  const timeline = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (timeline.film !== slug) throw new Error(`${slug}: timeline.film is "${timeline.film}"`);
  const fps = timeline.fps;
  if (fps !== 60) console.warn(`[gate] ${slug}: fps ${fps} ≠ 60 (film standard) — warning only`);
  const seconds = Number(timeline.seconds);
  if (!(seconds > 0)) throw new Error(`${slug}: timeline.seconds invalid`);
  const kfs = timeline.keyframes ?? [];
  if (kfs.length < 2) throw new Error(`${slug}: needs ≥2 keyframes`);
  const first = kfs[0];
  if (first.t !== 0 || first.poster !== true) {
    throw new Error(
      `${slug}: frame-0 = thumbnail rule violated — keyframes[0] must be { t: 0, poster: true }`
    );
  }
  const last = kfs[kfs.length - 1];
  if (last.t !== seconds) {
    throw new Error(`${slug}: last keyframe t=${last.t} ≠ timeline.seconds=${seconds}`);
  }
  const [tMin, tMax] = slug === 'everest-film' ? [0, 1.1] : [0, 500];
  let prevT = -1;
  let prevSim = -1;
  for (const kf of kfs) {
    if (!(kf.t > prevT)) throw new Error(`${slug}: keyframe t not ascending at "${kf.label}"`);
    if (!(kf.simT > prevSim)) throw new Error(`${slug}: simT not ascending at "${kf.label}"`);
    if (kf.simT < tMin || kf.simT > tMax) {
      throw new Error(`${slug}: simT ${kf.simT} outside machine domain [${tMin}, ${tMax}] (${kf.label})`);
    }
    prevT = kf.t;
    prevSim = kf.simT;
  }
  return { timeline, seconds, fps };
}

// ---------------------------------------------------------------------- shell
const SHELL_CSS = `
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; height: 100%; background: #05070c; }
  body { overflow: hidden; font-family: ui-monospace, 'SF Mono', Menlo, monospace; }
  #stage { position: fixed; inset: 0; }
  #stage canvas { display: block; width: 100%; height: 100%; }
  .toast { color: #9fb8ff; font-size: 11px; letter-spacing: .12em; }
`;

/** Escape anything that could close the inline <script> early. */
function inlineJs(js) {
  return js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
}

// ---------------------------------------------------------------------- build
for (const slug of targets) {
  const entry = path.join(SIMS, slug, 'main.ts');
  if (!fs.existsSync(entry)) {
    console.error(`[build] missing island entry: ${entry}`);
    process.exit(1);
  }
  const { timeline, seconds, fps } = readTimeline(slug);

  const result = await esBuild({
    entryPoints: [entry],
    write: false, // never touches disk itself — the html writer below is the only sink
    bundle: true,
    minify: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    define: { 'process.env.NODE_ENV': '"production"' },
    conditions: ['browser'],
    sourcesContent: false,
    logLevel: 'warning',
  });

  // esbuild ≥0.28 tags kinds; older shims leave kind undefined — fall back to
  // path sniffing, and to the sole output as last resort.
  const isCss = (f) => f.kind === 'css-output-file' || f.path.endsWith('.css');
  const jsFile =
    result.outputFiles.find((f) => f.kind === 'js-output-file') ??
    result.outputFiles.find((f) => !isCss(f) && !f.path.endsWith('.map')) ??
    (result.outputFiles.length === 1 ? result.outputFiles[0] : undefined);
  const cssFiles = result.outputFiles.filter(isCss);
  if (!jsFile) {
    console.error(`[build] ${slug}: esbuild produced no js output`);
    process.exit(1);
  }
  const css = [SHELL_CSS, ...cssFiles.map((f) => f.text)].join('\n');

  const html = `<!doctype html>
<!-- ASTROBASE TEARDOWN film shell (SWARM-4) — generated by sims/build.mjs; DO NOT COMMIT -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="sim-film" content="${slug}">
<meta name="sim-fps" content="${fps}">
<meta name="sim-seconds" content="${seconds}">
<meta name="sim-poster" content="${timeline.keyframes[0].t}">
<title>ASTROBASE — ${slug.replace(/-/g, ' ').toUpperCase()}</title>
<style>
${css}
</style>
</head>
<body>
<div id="stage"></div>
<script>
${inlineJs(jsFile.text)}
</script>
</body>
</html>
`;

  fs.mkdirSync(OUT, { recursive: true });
  const target = path.join(OUT, `${slug}.html`);
  fs.writeFileSync(target, html);
  const kb = (html.length / 1024).toFixed(0);
  const gate = html.length > SHELL_WARN_BYTES ? 'WARN >1MB shell gate' : 'ok <=1MB';
  console.log(`[build] teardown-out/dist/${slug}.html  ${kb} kb  ${gate}  fps=${fps}  ${seconds}s`);
}

console.log('[build] done — outputs confined to teardown-out/dist/');
