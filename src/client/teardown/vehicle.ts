// vehicle.ts — SWARM-3 island client: the 500 s mission clock machine.
//
// ISLAND CONTRACT (mirrors the everest twin; one shared pattern):
//   • Shell DOM (design shell owns it): section[data-island="vehicle"] →
//     .stage (sticky) → canvas[data-canvas="vehicle"] + img[data-poster-fallback].
//     Adding .is-live to .stage hides the poster (shell CSS pairs it).
//   • Hydration: gauge strips ul[data-gauge-strip][data-island-target="vehicle"] —
//     numbers written via textContent on span[data-gauge-value]; chrome never
//     runs GSAP or three.js — the island does.
//   • Injection: vehicle HUD (event banner + hard chips + scrub + 25s tour) and
//     the scrub rail are injected at runtime when absent, namespaced .veh-* so
//     shell CSS stays untouched.
//   • Scrub: page scroll owns the clock; a GSAP 25 s tour may fly it — any
//     pointer/wheel/key/slider input hands the clock back instantly ("handoff").
//   • TIERs: poster (static) → WebGL full → WebGL lite (DPR trim).
//   • Watchdog: boot > 4.2 s, WebGL context loss, or sustained fps collapse →
//     poster fallback (canvas stops; shell layout untouched).
//   • Purity: mission.ts (eventAt / vehicleGauges) is the one source of truth.
//
// BUDGETS (everest parity): light island shell (< ~12 KB gz incl. HUD/CSS);
// machine chunk (three + machines) lazy-loaded near the viewport, never at
// nav; 1 renderer, 1 custom shader program (liquid), ≤ ~50 draw calls steady-
// state; DPR ≤ 1.75 full / ≤ 1.05 lite; one heavy canvas per page.

import gsap from 'gsap';
import type * as THREE from 'three';
import { T_END, bannerAt } from '../../../machines/vehicle/kin';
import type { VehicleStack } from '../../../machines/vehicle/stack';

type RecoveryMod = typeof import('../../../machines/vehicle/recovery');
let recoveryMod: RecoveryMod | null = null;

const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
const clamp01 = (v: number) => clamp(v, 0, 1);
const fmt = (n: number, d = 0) =>
  n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });

// -------------------------------------------------------------- HUD template --
const HARD_CHIPS: Array<[string, string, string]> = [
  ['800', 'kN', 'SL THRUST'],
  ['90', 'K', 'LOX INLET'],
  ['111', 'K', 'FUEL INLET'],
  ['4', 'm', 'STACK Ø'],
  ['8', 't', 'PAYLOAD'],
  ['3', 't', 'S1 DRY'],
];

const hudCSS = `
  .veh-hud { position:absolute; inset:0; pointer-events:none; display:grid;
    grid-template-rows:auto 1fr auto; padding:12px 14px; z-index:3;
    font-family:var(--font-mono, ui-monospace, monospace); }
  .veh-hud button, .veh-hud input { pointer-events:auto; }
  .veh-top { display:flex; justify-content:space-between; align-items:start; gap:12px; }
  .veh-banner { max-width:min(46ch, 60%); display:grid; gap:3px; }
  .veh-banner-line { display:flex; align-items:center; gap:8px; margin:0; }
  .veh-banner-event { font-size:13px; letter-spacing:.16em; color:var(--paper,#fff);
    text-transform:uppercase; font-weight:600; }
  .veh-banner-tag { font-size:9px; letter-spacing:.12em; padding:2px 7px; border-radius:999px;
    border:1px solid color-mix(in srgb, var(--paper,#fff) 40%, transparent);
    color:var(--paper,#fff); opacity:.8; }
  .veh-banner-flip { font-size:11px; color:var(--amber,#ffb829); letter-spacing:.1em; }
  .veh-banner-note { font-size:11px; line-height:1.45;
    color:color-mix(in srgb, var(--paper,#fff) 78%, transparent); margin:0; text-wrap:balance; }
  .veh-banner-window { font-size:9px; color:var(--mute,#999); letter-spacing:.12em; margin:0; }
  .veh-clock { font-variant-numeric:tabular-nums; font-size:12px; letter-spacing:.1em;
    color:var(--paper,#fff); background:color-mix(in srgb, #05070c 62%, transparent);
    padding:6px 9px; border-radius:999px;
    border:1px solid color-mix(in srgb, var(--paper,#fff) 18%, transparent); }
  .veh-chips { align-self:end; display:flex; gap:6px; flex-wrap:wrap; max-width:70%; }
  .veh-chip { pointer-events:none; display:flex; align-items:baseline; gap:3px;
    background:color-mix(in srgb, #05070c 66%, transparent);
    border:1px solid color-mix(in srgb, var(--amber,#ffb829) 45%, transparent);
    border-radius:8px; padding:5px 8px; }
  .veh-chip b { color:var(--amber,#ffb829); font-size:12px; font-weight:700; }
  .veh-chip i { color:color-mix(in srgb, var(--paper,#fff) 75%, transparent); font-size:10px; font-style:normal; }
  .veh-chip em { color:var(--mute,#999); font-size:8px; letter-spacing:.12em; font-style:normal; }
  .veh-chip-note { pointer-events:none; font-size:8.5px; letter-spacing:.14em;
    color:var(--mute,#999); margin:6px 0 0; }
  .veh-foot { display:flex; align-items:center; gap:10px; justify-content:flex-end; }
  .veh-scrub { flex:0 1 320px; accent-color:var(--amber,#ffb829); cursor:ew-resize; height:18px; }
  .veh-btn { font-family:inherit; font-size:10px; letter-spacing:.14em; text-transform:uppercase;
    color:var(--void,#0d0d0d); background:var(--amber,#ffb829); border:0; border-radius:999px;
    padding:8px 12px; cursor:pointer; white-space:nowrap; }
  .veh-btn[disabled] { opacity:.35; cursor:default; }
  .veh-hint { font-size:9px; letter-spacing:.12em; color:var(--mute,#999); text-transform:uppercase; }
  .veh-dots { position:absolute; right:16px; bottom:52px; display:flex; flex-direction:column; gap:8px; z-index:3; }
  .veh-dot { pointer-events:auto; width:9px; height:9px; border-radius:50%;
    border:1px solid var(--mute,#999); background:transparent; cursor:pointer; padding:0;
    box-shadow:0 0 0 2px color-mix(in srgb, #05070c 55%, transparent); }
  .veh-dot[aria-current="true"] { background:var(--amber,#ffb829); border-color:var(--amber,#ffb829); }
  .veh-rail { position:relative; height:380vh; max-width:1440px; margin:0 auto; }
  .veh-rail-rib { position:absolute; left:clamp(16px, 4vw, 40px); top:0; bottom:0; width:1px;
    background:color-mix(in srgb, var(--void,#0d0d0d) 18%, transparent); }
  .veh-tick { position:absolute; left:calc(clamp(16px, 4vw, 40px) + 8px);
    font-family:var(--font-mono, monospace); font-size:10px; letter-spacing:.14em;
    color:var(--mute,#898989); text-transform:uppercase; white-space:nowrap; }
  .veh-tick b { color:var(--amber,#ffb829); font-weight:600; margin-right:6px; }
  .veh-slate { position:absolute; inset:0; display:grid; place-items:center;
    background:var(--stage,#111214); z-index:1; }
  .veh-slate svg { opacity:.9; width:min(72%, 560px); }
  .veh-poster-broken { visibility:hidden; }
  @media (max-width: 760px) {
    .veh-chips { display:none; }
    .veh-dots { right:10px; }
    .veh-scrub { flex-basis:190px; }
  }
`;

/** Blueprint slate — shows under the poster img when the poster file is absent. */
const slateSVG = `
<svg viewBox="0 0 420 300" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Vehicle schematic">
  <g stroke="#ffb829" stroke-width="1.2" opacity=".92">
    <path d="M176 44v52M244 44v52M200 36v-9h20v9"/>
    <path d="M168 40h84M164 252h92"/>
  </g>
  <g stroke="#99a3ad" stroke-width="1.1">
    <path d="M164 96h92M164 148h92M164 196h92"/>
    <path d="M193 249h14v12h-14z"/>
  </g>
  <g fill="#99a3ad" font-family="ui-monospace, monospace" font-size="9" letter-spacing="2">
    <text x="264" y="70">FAIRING</text>
    <text x="264" y="122">STAGE 2</text>
    <text x="264" y="174">INTERSTAGE</text>
    <text x="264" y="222">STAGE 1</text>
    <text x="264" y="252">LEGS ×4</text>
  </g>
  <path d="M120 266h180" stroke="#37505e" stroke-width="1" stroke-dasharray="4 4"/>
</svg>`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, html?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (html !== undefined) node.innerHTML = html;
  return node;
}

function setTxt(node: HTMLElement | null | undefined, text: string) {
  if (node && node.textContent !== text) node.textContent = text;
}

// -------------------------------------------------- mission phase quick jumps --
const DOTS: Array<[string, number]> = [
  ['LIFTOFF', 0], ['SEPARATION', 158], ['BOOSTBACK', 260], ['RE-ENTRY', 370], ['TOUCHDOWN', 495],
];

// ------------------------------------------------------------------- boot --
export interface VehicleTeardownHandle {
  dispose(): void;
}

/**
 * Mount the vehicle island inside `root` (or the page's vehicle section).
 * Idempotent: the shell's SSR section and the auto-hook share one boot guard.
 * Returns a dispose handle so harnesses/sims can stop the frame loop.
 */
export function mountVehicleTeardown(root?: HTMLElement): VehicleTeardownHandle {
  const dispose = boot(root);
  return { dispose: dispose ?? (() => { /* already mounted */ }) };
}

function boot(root?: HTMLElement): (() => void) | null {
  const section = root ?? document.querySelector<HTMLElement>('section[data-island="vehicle"]');
  if (!section || section.dataset.vehIslandBooted === '1') return null;
  section.dataset.vehIslandBooted = '1';
  let disposed = false;

  if (!document.getElementById('veh-hud-css')) {
    const style = el('style', '');
    style.id = 'veh-hud-css';
    style.textContent = hudCSS;
    document.head.appendChild(style);
  }

  let stage = section.querySelector<HTMLElement>('.stage');
  if (!stage) {
    stage = el('div', 'stage');
    stage.style.cssText = 'position:relative;height:76vh;min-height:420px;border-radius:18px;overflow:hidden;background:var(--stage,#111214);';
    section.append(stage);
  } else {
    stage.style.position ||= 'relative'; // guard if shell updates later
  }
  stage.dataset.vehState = 'poster';

  let canvas = stage.querySelector<HTMLCanvasElement>('canvas[data-canvas="vehicle"]');
  const injectedCanvas = !canvas;
  if (!canvas) {
    canvas = el('canvas', '');
    canvas.dataset.canvas = 'vehicle';
    canvas.setAttribute('aria-label', 'Launcher 3D mission stage');
    stage.append(canvas);
  }
  // Non-null views for closures (TS drops let-narrowing inside function decls).
  const stageEl: HTMLElement = stage;
  const canvasEl: HTMLCanvasElement = canvas;

  // blueprint slate under the canvas (shows through while poster img is absent)
  const slate = el('div', 'veh-slate', slateSVG);
  stage.prepend(slate);
  canvas.style.position = 'absolute';
  canvas.style.inset = '0';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  canvas.style.zIndex = '2';
  if (injectedCanvas) {
    canvas.setAttribute('aria-hidden', 'true'); // shell-rendered canvas keeps its own a11y
  }

  const poster = stage.querySelector<HTMLElement>('[data-poster-fallback]');
  poster?.addEventListener('error', () => poster.classList.add('veh-poster-broken'), { once: true });

  // --- vehicle HUD (injected; skipped if an SSR mirror already exists) ------
  let hud = section.querySelector<HTMLElement>('[data-veh-hud]');
  const hudInjected = !hud;
  if (!hud) {
    hud = el('div', 'veh-hud');
    hud.dataset.vehHud = '';
    hud.innerHTML = `
      <div class="veh-top">
        <div class="veh-banner" role="status">
          <p class="veh-banner-line">
            <span class="veh-banner-event" data-veh-banner-event>CLAMPS RELEASE</span>
            <span class="veh-banner-tag" data-veh-banner-tag>SRC</span>
          </p>
          <p class="veh-banner-flip" data-veh-banner-flip hidden></p>
          <p class="veh-banner-note" data-veh-banner-note>800 kN of throttle takes the rail.</p>
          <p class="veh-banner-window" data-veh-banner-window>LIFTOFF · T 0 → 70</p>
        </div>
        <div class="veh-clock" data-veh-clock>T 0.0 S</div>
      </div>
      <div>
        <div class="veh-chips">
          ${HARD_CHIPS.map(([v, u, label]) => `<span class="veh-chip"><b>${v}</b><i>${u}</i><em>${label}</em></span>`).join('')}
          <p class="veh-chip-note">HARD SPEC [SRC] — ALL ELSE NOTIONAL</p>
        </div>
      </div>
      <div class="veh-foot">
        <span class="veh-hint" data-veh-hint>DRAG TO ORBIT · SCROLL TO FLY</span>
        <button class="veh-btn" data-veh-tour>RUN MISSION · 25S</button>
        <input class="veh-scrub" data-veh-scrub type="range"
          min="0" max="${T_END}" step="0.5" value="0" aria-label="Scrub mission clock"/>
      </div>
      <div class="veh-dots" data-veh-dots aria-label="Mission phase jumps"></div>
    `;
    stage.append(hud);
  }
  const bannerEvent = hud.querySelector<HTMLElement>('[data-veh-banner-event]');
  const bannerTag = hud.querySelector<HTMLElement>('[data-veh-banner-tag]');
  const bannerNote = hud.querySelector<HTMLElement>('[data-veh-banner-note]');
  const bannerWindowEl = hud.querySelector<HTMLElement>('[data-veh-banner-window]');
  const bannerFlip = hud.querySelector<HTMLElement>('[data-veh-banner-flip]');
  const clockEl = hud.querySelector<HTMLElement>('[data-veh-clock]');
  const tourBtn = hud.querySelector<HTMLButtonElement>('[data-veh-tour]');
  const scrub = hud.querySelector<HTMLInputElement>('[data-veh-scrub]');
  const hint = hud.querySelector<HTMLElement>('[data-veh-hint]');
  const dotsWrap = hud.querySelector<HTMLElement>('[data-veh-dots]');
  const dots: HTMLElement[] = [...(dotsWrap?.querySelectorAll('.veh-dot') ?? [])]
    .filter((n): n is HTMLElement => n instanceof HTMLElement);
  const dotActivate = (dot: HTMLElement, label: string, atT: number) => {
    dot.title = label;
    dot.setAttribute('aria-label', `Jump to ${label} (T ${atT}s)`);
    dot.addEventListener('click', () => {
      killsTour();
      coverClock(atT, 'slider');
    });
  };
  if (hudInjected && dotsWrap && dots.length === 0) {
    for (const [label, atT] of DOTS) {
      const dot = el('button', 'veh-dot');
      dotActivate(dot, label, atT);
      dotsWrap.append(dot);
    }
    dots.push(...(Array.from(dotsWrap.children) as HTMLElement[]));
  } else {
    dots.forEach((dot, i) => {
      if (DOTS[i]) dotActivate(dot, DOTS[i][0], DOTS[i][1]);
    });
  }

  // --- inject the scrub rail into the island section -----------------------
  let rail = section.querySelector<HTMLElement>('[data-veh-rail]');
  if (!rail) {
    rail = el('div', 'veh-rail');
    rail.dataset.vehRail = '';
    rail.append(el('div', 'veh-rail-rib'));
    const seen = new Set<string>();
    for (let t = 0; t < T_END; t += 0.5) {
      const b = bannerAt(t);
      if (seen.has(b.event)) continue;
      seen.add(b.event);
      const tick = el('div', 'veh-tick', `<b>T+${fmt(b.t0)}</b>${b.event}`);
      tick.style.top = `${(b.t0 / T_END) * 100}%`;
      tick.style.translate = '0 -50%';
      rail.append(tick);
    }
    section.append(rail);
  }
  const railEl = rail;
  const pinned = { start: 76 };

  // --- scrub state: page scroll owns the clock; widgets borrow it -----------
  type Owner = 'scroll' | 'slider' | 'tour';
  let owner: Owner = 'scroll';
  let tClock = 0;
  let tRendered = -1;
  let needsRender = true;
  let programmaticScrollUntil = 0;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function clockFromScroll(): number {
    const r = railEl.getBoundingClientRect();
    const travel = Math.max(r.height - (window.innerHeight - pinned.start), 1);
    return clamp01((pinned.start - r.top) / travel) * T_END;
  }
  function syncScrollToClock(t: number) {
    const r = railEl.getBoundingClientRect();
    const docTop = r.top + window.scrollY;
    const travel = Math.max(r.height - (window.innerHeight - pinned.start), 1);
    programmaticScrollUntil = performance.now() + 80;
    window.scrollTo({ top: docTop - pinned.start + clamp01(t / T_END) * travel, behavior: 'auto' });
  }
  function coverClock(target: number, by: Owner) {
    owner = by;
    tClock = clamp(target, 0, T_END);
    if (by !== 'scroll') syncScrollToClock(tClock);
    needsRender = true;
  }
  function killsTour(): void {
    if (tourKiller === null && owner === 'scroll') return; // idle — no DOM churn
    if (tourKiller) {
      const kill = tourKiller;
      tourKiller = null;
      kill();
      tourBtn?.setAttribute('aria-pressed', 'false');
      setTxt(tourBtn, 'RUN MISSION · 25S');
    }
    owner = 'scroll';
    needsRender = true;
    setHint();
  }

  // --- gauge hydration (bound by label to the shell's strip) ----------------
  const sinks = new Map<string, (text: string) => void>();
  for (const strip of document.querySelectorAll<HTMLElement>('ul[data-gauge-strip][data-island-target="vehicle"]')) {
    for (const li of strip.querySelectorAll('li')) {
      const label = (li.querySelector('.g-label')?.textContent ?? '').toLowerCase();
      const value = li.querySelector<HTMLElement>('[data-gauge-value]');
      if (!value) continue;
      let last = value.textContent;
      const sink = (text: string) => {
        if (text !== last) {
          value.textContent = text;
          last = text;
        }
      };
      if (label.includes('altitude')) sinks.set('alt', sink);
      else if (label.includes('velocity')) sinks.set('vel', sink);
      else if (label.includes('mission t')) sinks.set('t', sink);
      else if (label.includes('downrange')) sinks.set('down', sink);
    }
  }

  const hudState = { lastBanner: '' };
  function writeHud(t: number) {
    if (!recoveryMod) return;
    const tel = recoveryMod.telemetry(t);
    sinks.get('alt')?.(fmt(tel.altKm, 1));
    sinks.get('vel')?.(fmt(Math.round(tel.velMs)));
    sinks.get('t')?.(fmt(tel.t, 0));
    sinks.get('down')?.(fmt(tel.downKm, 1));
    setTxt(clockEl, `T ${fmt(tel.t, 1)} S`);

    const banner = recoveryMod.bannerAt(t);
    const key = `${banner.event}`;
    if (key !== hudState.lastBanner) {
      hudState.lastBanner = key;
      setTxt(bannerEvent, banner.headline);
      setTxt(bannerTag, banner.tag);
      setTxt(bannerNote, banner.note);
      setTxt(bannerWindowEl, `${banner.event} · T ${fmt(banner.t0)} → ${fmt(banner.t1)}S`);
      if (bannerFlip) {
        if (banner.flipPct === null) bannerFlip.hidden = true;
        else {
          bannerFlip.hidden = false;
          setTxt(bannerFlip, `FLIP 0-180% · ${banner.flipPct}%`);
        }
      }
      dots.forEach((dot, i) => {
        const active = banner.t0 <= DOTS[i][1] && DOTS[i][1] < banner.t1;
        dot.setAttribute('aria-current', String(active));
      });
    }
  }

  // ---------------------------------------------------------------- machine --
  interface Machine {
    rig: { stack: VehicleStack; update(t: number): void };
    paint(t: number): void;
    prime(): Promise<void>;
    trimDPR(): void;
    dispose(): void;
  }
  let machine: Machine | null = null;
  let tier: 'full' | 'lite' | 'poster' = 'full';

  let currentCamera: import('three').PerspectiveCamera | null = null;
  let currentRenderer: import('three').WebGLRenderer | null = null;

  // Camera-orbit state owned by the island: drag handlers mutate it, shots read it.
  let az = 0;
  let elv = 0;
  let zoom = 1;

  async function loadMachine(): Promise<Machine | null> {
    try {
      recoveryMod ??= await import('../../../machines/vehicle/recovery');
      const M = await import('three');
      const { buildRecovery, pose, throttleBooster, throttleUpper } = recoveryMod;
      const rig = buildRecovery({ artistFill: { gridFins: finsFlag(), legs: legsFlag() } });

      if (tier === 'poster') return null; // watchdog won the race
      currentRenderer = new M.WebGLRenderer({ canvas: canvasEl, antialias: true, alpha: false, powerPreference: 'high-performance' });
      currentRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      currentRenderer.toneMapping = M.ACESFilmicToneMapping;

      const scene = new M.Scene();
      scene.background = new M.Color('#05070c');
      scene.fog = new M.Fog('#05070c', 36, 320);
      scene.add(rig.stack.roots.vehicle);

      const camera = new M.PerspectiveCamera(38, 16 / 9, 0.1, 520);
      currentCamera = camera;

      const plumeLight = new M.PointLight('#ffb829', 0, 90, 1.7);
      const keyLight = new M.DirectionalLight('#ffffff', 2.1);
      keyLight.position.set(7, 12, 9);
      const rimLight = new M.DirectionalLight('#3b6dd8', 1.4);
      rimLight.position.set(-9, 6, -7);
      scene.add(new M.HemisphereLight('#a8c8ff', '#101821', 1.15), keyLight, rimLight, plumeLight);

      // --- shot list keyed on machine t; offsets in R/H fractions ------------
      interface Shot { at: number; off: [number, number, number]; aim: [number, number, number]; subject: 'booster' | 'upper' }
      const shots: Shot[] = [
        { at: 0, off: [7.2, 0.08, 7.8], aim: [0, 0.46, 0], subject: 'booster' },
        { at: 27, off: [6.4, 0.24, 6.8], aim: [0, 0.52, 0], subject: 'booster' },
        { at: 100, off: [4.8, 0.62, 5.0], aim: [0, 0.58, 0], subject: 'booster' },
        { at: 137, off: [4.2, 0.78, 4.4], aim: [0, 0.8, 0], subject: 'booster' },
        { at: 158, off: [7.4, 0.86, 7.8], aim: [0, 0.9, 0], subject: 'booster' },
        { at: 179, off: [4.6, 1.02, 4.8], aim: [0, 0.98, 0], subject: 'booster' },
        { at: 213, off: [6.4, 1.12, 6.6], aim: [0, 1.16, 0], subject: 'upper' },
        { at: 246, off: [6.6, 1.02, 7.0], aim: [0, 0.14, 0], subject: 'booster' },
        { at: 300, off: [8.2, 1.2, 8.6], aim: [0, 0.5, 0], subject: 'booster' },
        { at: 324, off: [9.2, 1.35, 9.6], aim: [0, 0.6, 0], subject: 'booster' },
        { at: 380, off: [8.0, 1.1, 8.4], aim: [0, 0.5, 0], subject: 'booster' },
        { at: 406, off: [6.4, 0.9, 6.8], aim: [0, 0.4, 0], subject: 'booster' },
        { at: 452, off: [5.4, 0.42, 5.8], aim: [0, 0.3, 0], subject: 'booster' },
        { at: 488, off: [4.6, 0.26, 5.0], aim: [0, 0.18, 0], subject: 'booster' },
      ];
      const ease = (u: number) => u * u * (3 - 2 * u);
      const Y = new M.Vector3(0, 1, 0);
      const _v = new M.Vector3();
      const _w = new M.Vector3();

      const anchorAt = (t: number, subject: 'booster' | 'upper') => {
        const p = pose(t);
        const y = subject === 'booster' ? rig.stack.dims.height * 0.58 : rig.stack.dims.height * 0.95;
        return _v.copy(subject === 'booster' ? p.boosterPos : p.upperPos).add(_w.set(0, y, 0));
      };
      const _off = new M.Vector3();
      const _aim = new M.Vector3();
      function swingToOrbit(v: THREE.Vector3, radiusScale: number): void {
        v.multiplyScalar(radiusScale).applyAxisAngle(Y, az);
        const r = v.length() * zoom || 0.001;
        const xz = Math.hypot(v.x, v.z);
        let phi = Math.atan2(v.y, xz || 0.001) + elv;
        phi = clamp(phi, -0.9, 1.35);
        const th = Math.atan2(v.z, v.x || 0.001);
        v.set(r * Math.cos(phi) * Math.cos(th), r * Math.sin(phi), r * Math.cos(phi) * Math.sin(th));
      }
      function cameraPose(t: number) {
        let i = 0;
        while (i < shots.length - 2 && shots[i + 1].at <= t) i++;
        const a = shots[i];
        const b = shots[i + 1];
        const u = clamp((t - a.at) / Math.max(b.at - a.at, 1e-6), 0, 1);
        const ax = anchorAt(t, a.subject).clone();
        const bx = anchorAt(t, b.subject).clone();
        _off.set(a.off[0] * rig.stack.dims.R, a.off[1] * rig.stack.dims.height, a.off[2] * rig.stack.dims.R);
        swingToOrbit(_off, 1);
        const posA = ax.add(_off);
        _off.set(b.off[0] * rig.stack.dims.R, b.off[1] * rig.stack.dims.height, b.off[2] * rig.stack.dims.R);
        swingToOrbit(_off, 1);
        const posB = bx.add(_off);
        _aim.set(a.aim[0] * rig.stack.dims.R, a.aim[1] * rig.stack.dims.height, a.aim[2] * rig.stack.dims.R).add(anchorAt(t, a.subject));
        const aimA = _aim.clone();
        _aim.set(b.aim[0] * rig.stack.dims.R, b.aim[1] * rig.stack.dims.height, b.aim[2] * rig.stack.dims.R).add(anchorAt(t, b.subject));
        const aimB = _aim;
        camera.position.copy(posA.lerp(posB, ease(u)));
        camera.lookAt(aimA.lerp(aimB, ease(u)));
      }

      function paint(t: number) {
        rig.update(t);
        cameraPose(t);
        plumeLight.intensity = (throttleBooster(t) * 30 + throttleUpper(t) * 18) * 0.8;
        plumeLight.position.copy(rig.stack.roots.booster.position);
        plumeLight.position.y -= 16;
        currentRenderer!.render(scene, camera);
      }

      async function prime() {
        for (const beat of [0, 272, 452, 494]) {
          paint(beat); // fills the shader program cache across deploys + plumes
          await new Promise(requestAnimationFrame);
        }
        await currentRenderer!.compileAsync(scene, camera).catch(() => undefined);
      }

      const resize = () => {
        const w = canvasEl.clientWidth || stageEl.clientWidth;
        const h = canvasEl.clientHeight || stageEl.clientHeight;
        currentRenderer!.setSize(w, h, false);
        camera.aspect = w / Math.max(h, 1);
        camera.updateProjectionMatrix();
        needsRender = true;
      };
      const ro = new ResizeObserver(resize);
      ro.observe(stageEl);
      resize();

      return {
        rig,
        paint,
        prime,
        trimDPR() {
          if (currentRenderer) currentRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.05));
          needsRender = true;
        },
        dispose() {
          ro.disconnect();
          rig.stack.dispose();
          currentRenderer?.dispose();
        },
      };
    } catch (err) {
      console.info('[vehicle] machine failed to load:', err);
      return null;
    }
  }

  function failToPoster(reason: string) {
    tier = 'poster';
    stageEl.classList.remove('is-live');
    stageEl.dataset.vehState = 'poster';
    canvasEl.style.display = 'none';
    killsTour();
    machine?.dispose();
    machine = null;
    setTxt(hint, `POSTER MODE · ${reason.replace(/-/g, ' ').toUpperCase()}`);
  }

  // --- interactions ---------------------------------------------------------
  let dragging = false;
  let lastPX = 0, lastPY = 0;
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastPX = e.clientX; lastPY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
    killsTour();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    az -= (e.clientX - lastPX) * 0.0052;
    elv = clamp(elv + (e.clientY - lastPY) * 0.0042, -0.35, 0.9);
    lastPX = e.clientX; lastPY = e.clientY;
    needsRender = true;
  });
  const endDrag = () => { dragging = false; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('dblclick', () => { az = 0; elv = 0; zoom = 1; needsRender = true; });

  scrub?.addEventListener('input', () => {
    killsTour();
    coverClock(scrub.valueAsNumber, 'slider');
  });
  document.addEventListener('wheel', killsTour, { passive: true });
  document.addEventListener('touchstart', killsTour, { passive: true });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      killsTour();
      coverClock((owner === 'scroll' ? clockFromScroll() : tClock) + (e.key === 'ArrowLeft' ? -10 : 10), 'slider');
    } else if (e.key.length === 1 || e.key === ' ') {
      killsTour(); // typing anywhere hands the clock back
    }
  });
  window.addEventListener('scroll', () => {
    if (performance.now() > programmaticScrollUntil) killsTour();
  }, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) killsTour();
  });

  // --- 25 s tour (GSAP) + handoff -------------------------------------------
  let tourKiller: (() => void) | null = null;
  function endTour(): void {
    tourBtn?.setAttribute('aria-pressed', 'false');
    setTxt(tourBtn ?? null, 'RUN MISSION · 25S');
    tourKiller?.();
    tourKiller = null;
    setHint();
  }
  if (tourBtn) {
    tourBtn.addEventListener('click', () => {
      if (tourKiller) { killsTour(); return; }
      if (tier === 'poster' || reduced) return;
      coverClock(0, 'tour');
      const proxy = { t: 0 };
      const tween = gsap.to(proxy, {
        t: T_END,
        duration: 25,
        ease: 'none',
        onUpdate: () => {
          owner = 'tour';
          tClock = proxy.t;
          syncScrollToClock(proxy.t);
          needsRender = true;
        },
        onComplete: () => {
          owner = 'scroll';
          endTour();
        },
      });
      tourBtn.setAttribute('aria-pressed', 'true');
      setTxt(tourBtn, 'ABORT TOUR · TAKES 25S');
      tourKiller = () => tween.kill();
    });
  }
  function setHint() {
    setTxt(hint, owner === 'tour' ? 'TOUR FLYING · ANY INPUT TAKES THE CLOCK' : 'DRAG TO ORBIT · SCROLL TO FLY');
  }

  if (reduced && tourBtn) {
    tourBtn.disabled = true;
    tourBtn.title = 'Reduced motion: the tour is disabled — scroll or drag the scrub instead';
    setTxt(hint, 'REDUCED MOTION · SCRUB TO FLY');
  }

  // --- lazy mount near the viewport + watchdogs -----------------------------
  let mounted = false;
  let firstPaintAt = -1;
  let renderCount = 0;
  let emaDt = 16.7;
  let lastNow = performance.now();
  const BOOT_WINDOW = 4200;
  const bootedAt = performance.now();

  new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting || mounted) continue;
      mounted = true;
      void machineBoot();
    }
  }, { rootMargin: '220px' }).observe(stage);

  async function machineBoot(): Promise<void> {
    machine = await loadMachine();
    if (!machine) {
      if (tier !== 'poster') failToPoster('boot-failed');
      return;
    }
    await machine.prime();
    if (tier === 'poster') return;
    firstPaintAt = performance.now();
    needsRender = true;
  }

  function tierCheck(): void {
    if (!machine) return;
    const fps = 1000 / emaDt;
    if (tier === 'full' && fps < 34) {
      tier = 'lite';
      machine.trimDPR();
      stageEl.dataset.vehState = 'lite';
      setTxt(hint, 'ECO TIER · RESOLUTION TRIMMED');
    } else if (tier === 'lite' && fps < 20) {
      failToPoster('sustained-low-fps');
    }
  }

  const raf = (): void => {
    if (disposed) return;
    const now = performance.now();
    emaDt = emaDt * 0.94 + Math.max(now - lastNow, 0.5) * 0.06;
    lastNow = now;

    if (machine && tier !== 'poster') {
      let tNow: number;
      if (owner === 'scroll') tNow = clockFromScroll();
      else tNow = tClock;
      if (Math.abs(tNow - tRendered) > 0.05) needsRender = true;
      if (needsRender) {
        tRendered = tNow;
        machine.paint(tNow);
        writeHud(tNow);
        if (scrub && Math.abs(scrub.valueAsNumber - tNow) > 0.4) scrub.value = String(clamp(tNow, 0, T_END));
        needsRender = false;
        if (firstPaintAt < 0) {
          firstPaintAt = now;
          stage.classList.add('is-live');
          stage.dataset.vehState = 'live';
        }
        if (++renderCount % 90 === 0) tierCheck();
      }
    } else if (!machine && firstPaintAt > 0 && tier !== 'poster') {
      needsRender = false;
    }
    requestAnimationFrame(raf);
  };
  requestAnimationFrame(raf);

  // watchdogs
  setTimeout(() => {
    if (firstPaintAt < 0 && machine === null) failToPoster('boot-timeout');
  }, BOOT_WINDOW);

  return () => {
    disposed = true;
  };
}

// --- SPECULATIVE ARTIST_FILL plumbing ------------------------------------------
// Defaults per Troop C: legs ON, grid fins OFF (toggleable by artist/film).
// Priority: URL (?fins= / ?legs=) → data-veh-fins / data-veh-legs → defaults.
function finsFlag(): boolean {
  const q = new URLSearchParams(location.search).get('fins');
  if (q !== null) return q === '1' || q === 'true';
  const island = document.querySelector<HTMLElement>('section[data-island="vehicle"]');
  const attr = island?.dataset.vehFins;
  if (attr !== undefined) return attr === 'true' || attr === '';
  return false; // ARTIST_FILL.gridFins — default OFF
}
function legsFlag(): boolean {
  const q = new URLSearchParams(location.search).get('legs');
  if (q !== null) return q !== '0' && q !== 'false';
  const island = document.querySelector<HTMLElement>('section[data-island="vehicle"]');
  const attr = island?.dataset.vehLegs;
  if (attr !== undefined) return attr !== 'false';
  return true; // ARTIST_FILL.legs — default ON
}

// Astro bundles this module; run once per document load.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => boot(), { once: true });
} else {
  boot();
}
