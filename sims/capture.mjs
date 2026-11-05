#!/usr/bin/env node
// sims/capture.mjs — SWARM-4 deterministic capture (Twitter runs THIS, locally).
//
// Per film + shot size:
//   1. loads the single-file shell from teardown-out/dist/<film>.html
//   2. freezes the live RAF loop, asserts the frame-0 poster beat (thumbnail rule)
//   3. step-drives window.SIM.render(sec) frame-by-frame at 60fps, screenshot
//      JPEG per frame piped straight into ffmpeg (image2pipe) → libx264
//      crf16 / faststart / 60fps yuv420p mp4
//   4. optional poster/chapter stills (--stills beats, --still T)
//   5. prints the browser GPU vendor/renderer so no capture is invisible-black
//
// EVERY output is confined to teardown-out/ (checked under assertOut()).
// Dist duty of this script: NOTHING here may ever write to src/, public/,
// machines/, or the repo root.
//
// Usage:
//   node sims/capture.mjs everest-film vehicle-film
//   node sims/capture.mjs everest-film --sizes 16x9,9x16 --stills 0,3,12,54
//   node sims/capture.mjs vehicle-film --sizes 9x16 --still 45 --no-film --stills
//
// Flags:  --sizes 16x9,9x16   shot presets (default both)
//         --stills [a,b,..]   bare → every timeline keyframe; list → film seconds
//         --still T           a single film-second still
//         --no-film           stills only (no mp4 encode)
//         --crf N             default 16

import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SIMS = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SIMS, '..');
const OUT_ROOT = path.join(ROOT, 'teardown-out');

const FILMS = ['everest-film', 'vehicle-film'];

// shot presets: css viewport @ deviceScaleFactor → capture pixels; `out` is the
// finished video size (center-crop/cover when it differs from capture pixels).
const SIZE_PRESETS = {
  '16x9': { css: [1600, 900], dpr: 1.2, out: [1920, 1080] }, // 1920x1080 landscape
  '9x16': { css: [1080, 1350], dpr: 1.78, out: [1080, 1920] }, // 4:5 poster frame → 9:16 video
};

const JPEG_Q = 90;
const STILLS_Q = 94;
const FPS = 60;

// ------------------------------------------------------------------ CLI parse
// NOTE: flags are consumed FIRST so their values never pollute the film list.
const argv = process.argv.slice(2);
const take = (flag) => {
  const i = argv.indexOf(flag);
  if (i < 0) return undefined;
  const next = argv[i + 1];
  if (next !== undefined && !next.startsWith('--')) {
    argv.splice(i, 2);
    return next;
  }
  argv.splice(i, 1);
  return true; // bare flag
};
const films = argv.filter((a) => !a.startsWith('--'));
for (const f of films) {
  if (!FILMS.includes(f)) {
    console.error(`[capture] unknown film "${f}" — known: ${FILMS.join(', ')}`);
    process.exit(1);
  }
}
const targets = films.length ? films : FILMS;
const sizesArg = take('--sizes');
const sizes = sizesArg ? String(sizesArg).split(',').filter(Boolean) : Object.keys(SIZE_PRESETS);
const stillsArg = take('--stills'); // undefined | true (keyframes) | "a,b,c"
const stillSingle = take('--still'); // "T" (film seconds) | true
const noFilm = argv.includes('--no-film');
const crf = Number(take('--crf') ?? 16);
const leftovers = argv.filter((a) => a.startsWith('--'));
if (leftovers.length) {
  console.error(`[capture] unknown flags: ${leftovers.join(' ')}`);
  process.exit(1);
}
if (stillSingle === true) {
  console.error('[capture] --still needs a film-second value: --still 4.5');
  process.exit(1);
}

// ------------------------------------------------------------ output plumbing
/** Every sink funnels through here — nothing outside teardown-out/ may exist. */
function assertOut(rel) {
  const abs = path.resolve(OUT_ROOT, rel);
  const relCheck = path.relative(OUT_ROOT, abs);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    console.error(`[capture] refused to write outside teardown-out/: ${abs}`);
    process.exit(1);
  }
  return abs;
}
const mkdirFor = (file) => fs.mkdirSync(path.dirname(file), { recursive: true });

/** Minimal JPEG SOF parser — needed to build the ffmpeg crop filter from real px. */
function jpegSize(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('not a jpeg');
  let i = 2;
  while (i < buf.length - 9) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1];
    if (marker >= 0xc0 && marker <= 0xc2 && marker !== 0xc1 && marker !== 0xcf) {
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  throw new Error('jpeg SOF not found');
}

// ------------------------------------------------------------------ pipeline
const which = (bin) =>
  new Promise((res) => {
    const p = spawn('which', [bin]);
    p.on('close', (code) => res(code === 0));
  });

const GPU_FLAGS = [
  '--enable-gpu',
  '--ignore-gpu-blocklist',
  '--use-angle=metal',
  '--enable-gpu-rasterization',
  '--no-first-run',
  '--no-default-browser-check',
];

async function main() {
  if (!(await which('ffmpeg'))) {
    console.error('[capture] ffmpeg not found on PATH — install it (brew install ffmpeg)');
    process.exit(1);
  }
  let playwright;
  try {
    playwright = await import('playwright');
  } catch {
    console.error('[capture] playwright not installed — run `npm i` (devDependency: playwright)');
    process.exit(1);
  }
  if (!fs.existsSync(OUT_ROOT)) {
    console.error('[capture] teardown-out/ missing — run `npm run film:everest` / `film:vehicle` first');
    process.exit(1);
  }

  const browser = await playwright.chromium.launch({ headless: true, args: GPU_FLAGS });

  for (const film of targets) {
    const shell = path.join(OUT_ROOT, 'dist', `${film}.html`);
    if (!fs.existsSync(shell)) {
      console.error(`[capture] missing shell ${shell} — build it first`);
      process.exit(1);
    }
    for (const sizeKey of sizes) {
      const preset = SIZE_PRESETS[sizeKey];
      if (!preset) {
        console.error(`[capture] unknown size ${sizeKey}`);
        process.exit(1);
      }
      await runFilm(browser, film, sizeKey, preset);
    }
  }
  await browser.close();
}

async function runFilm(browser, film, sizeKey, preset) {
  const ctx = await browser.newContext({
    viewport: { width: preset.css[0], height: preset.css[1] },
    deviceScaleFactor: preset.dpr,
    colorScheme: 'dark',
  });
  const page = await ctx.newPage();

  await page.goto(`file://${path.join(OUT_ROOT, 'dist', `${film}.html`)}`);
  await page.waitForFunction('window.__SIM_READY__ === true', undefined, { timeout: 20_000 });

  const gpuStr = await page.evaluate(() => {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return 'NO WEBGL2';
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    return dbg ? `${gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)}` : `${gl.getParameter(gl.RENDERER)}`;
  });
  const boot = await page.evaluate(() => ({
    ...window.SIM.info,
    lastSec: window.SIM.lastSec,
    frozen: window.SIM.isFrozen,
  }));
  if (Math.abs(boot.lastSec - boot.posterSec) > 1e-6) {
    console.error(`[capture] frame-0 rule violated: lastSec=${boot.lastSec} poster=${boot.posterSec}`);
    process.exit(1);
  }
  console.log(
    `[capture] ${film} ${sizeKey} ${preset.css[0]}x${preset.css[1]}@${preset.dpr} → video ${preset.out[0]}x${preset.out[1]} · gpu: ${gpuStr}`
  );

  // freeze the RAF loop — capture drives frames one at a time
  await page.evaluate(() => window.SIM.freeze());

  // ---------------- stills (full css×dpr capture px, no crop filter applied)
  const tlr = JSON.parse(fs.readFileSync(path.join(SIMS, film, 'timeline.json'), 'utf8'));
  let wantStills =
    stillsArg === true
      ? tlr.keyframes.map((k) => k.t) // bare --stills → every beat incl. poster
      : typeof stillsArg === 'string'
        ? stillsArg.split(',').map(Number).filter((n) => !Number.isNaN(n))
        : [];
  if (typeof stillSingle === 'string') wantStills = wantStills.concat(Number(stillSingle));
  if (wantStills.length) {
    const stillsDir = path.join('stills', film, sizeKey);
    mkdirFor(assertOut(path.join(stillsDir, 't0.jpg')));
    let i = 0;
    for (const sec of wantStills) {
      const kf = tlr.keyframes.find((k) => Math.abs(k.t - sec) < 0.01);
      const label = kf ? kf.label : `t${sec}`;
      const file = assertOut(path.join(stillsDir, `${String(i).padStart(2, '0')}-${label}.jpg`));
      await page.evaluate((s) => window.SIM.render(s), sec);
      await page.screenshot({ path: file, type: 'jpeg', quality: STILLS_Q });
      console.log(`[capture]   still ${i++} ${sec}s → ${path.relative(ROOT, file)}`);
    }
  }

  // ---------------- mp4 (image2pipe → libx264 crf faststart 60fps)
  if (!noFilm) {
    const total = FPS * boot.seconds;
    const framesDir = path.join('.cache', film, sizeKey); // scratch under teardown-out/
    mkdirFor(assertOut(path.join(framesDir, 'x')));
    const mp4 = assertOut(path.join('films', film, `${sizeKey}.mp4`));
    mkdirFor(mp4);

    // probe real capture px from a throwaway frame (never written to the mp4 dir)
    const probe = await page.screenshot({ type: 'jpeg', quality: 60 });
    const cap = jpegSize(probe);

    const vfParts = [];
    if (cap.w !== preset.out[0] || cap.h !== preset.out[1]) {
      // cover-scale then center-crop to the downstream aspect
      const s = Math.max(preset.out[0] / cap.w, preset.out[1] / cap.h);
      const sw = Math.round((cap.w * s) / 2) * 2;
      const sh = Math.round((cap.h * s) / 2) * 2;
      const cw = Math.min(sw, preset.out[0]) % 2 ? Math.min(sw, preset.out[0]) - 1 : Math.min(sw, preset.out[0]);
      const ch = Math.min(sh, preset.out[1]) % 2 ? Math.min(sh, preset.out[1]) - 1 : Math.min(sh, preset.out[1]);
      const cx = Math.floor((sw - cw) / 2);
      const cy = Math.floor((sh - ch) / 2);
      vfParts.push(`scale=${sw}:${sh}:flags=lanczos`);
      vfParts.push(`crop=${cw}:${ch}:${cx}:${cy}`);
      vfParts.push(`scale=${preset.out[0]}:${preset.out[1]}:flags=lanczos`);
    }

    const ffArgs = [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
      ...(vfParts.length ? ['-vf', vfParts.join(',')] : []),
      '-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf),
      '-pix_fmt', 'yuv420p', '-r', String(FPS),
      '-movflags', '+faststart',
      mp4,
    ];
    await new Promise((res, rej) => {
      const ff = spawn('ffmpeg', ffArgs);
      const fail = (why) => {
        ff.kill('SIGKILL');
        rej(new Error(why));
      };
      ff.stderr.on('data', (d) => process.stderr.write(`[ffmpeg] ${d}`));
      ff.on('close', (code) => (code === 0 ? res() : rej(new Error(`ffmpeg exit ${code}`))));

      (async () => {
        try {
          for (let f = 0; f < total; f++) {
            await page.evaluate((sec) => window.SIM.render(sec), f / FPS);
            const jpeg = await page.screenshot({ type: 'jpeg', quality: JPEG_Q });
            const ok = ff.stdin.write(jpeg);
            if (!ok) await new Promise((r) => ff.stdin.once('drain', r));
            if (f % 300 === 0) console.log(`[capture]   ${f}/${total} frames`);
          }
          ff.stdin.end();
        } catch (e) {
          fail(String(e));
        }
      })();
    });
    const kb = (fs.statSync(mp4).size / 1024).toFixed(0);
    console.log(`[capture]   mp4 → ${path.relative(ROOT, mp4)}  ${kb} kb  crf${crf} faststart ${FPS}fps`);
  }

  await ctx.close();
}

main().catch((e) => {
  console.error(`[capture] FAILED: ${e?.stack ?? e}`);
  process.exit(1);
});
