// EVEREST teardown island runtime — src/client/teardown/everest.ts
//
// Sticky-canvas chapter driver. Presentation only: the machine's every pose
// and number comes from machines/everest/kin.ts via engine.updateEverest
// (pure f(t)) and kin.gauges(t). This file owns: when to render (IO-gated
// rAF + sleep), what t is (ScrollTrigger scrub | user override | 25 s
// auto-tour handoff), how good it looks (TIER ladder + watchdog + poster),
// and the DOM (project() callout leaders, gauge hydration, HUD state).
//
// External control (film harness / sims): dispatch `everest:set-t`
// { detail: { t } } on the island root; stats stream out on `everest:stats`
// { detail: { t, band, calls, tris, fps, tier, explode } } at ~2 Hz.

import * as THREE from 'three';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

import {
  buildEverest,
  everestBounds,
  everestPartBox,
  updateEverest,
  type EverestRig,
} from '../../../machines/everest/engine.js';
import {
  applyCutaway,
  CUTAWAY_VIEWS,
  updateCutaway,
  type CutawayState,
} from '../../../machines/everest/cutaways.js';
import { bandOf, explodeOf, gauges, T_MAX, type ThrottleState } from '../../../machines/everest/kin.js';
import { EVEREST_PART_IDS } from '../../../machines/everest/parts.js';
import { EVEREST_GAUGES } from '../../components/everest/gauge-spec.js';

export interface EverestTeardownHandle {
  dispose(): void;
}

// ---------------------------------------------------------------------------
// tuning
// ---------------------------------------------------------------------------
const FIT = 0.64; // machine occupies 60–70% of the viewport height
const TOUR_IDLE_MS = 25_000; // spec: 25 s idle → auto-tour handoff
const TOUR_LEN = 25; // s per loop
const TOUR_KEYS: readonly [number, number][] = [
  [0, 0], [0.12, 0.2], [0.2, 0.35], [0.36, 0.35], [0.48, 0.5],
  [0.64, 1.0], [0.8, 1.1], [0.88, 1.1], [1, 0],
];
const BAND_INFO: Record<ThrottleState, { name: string; blurb: string }> = {
  PARK: { name: 'PARK', blurb: 'safed · valves closed' },
  OPENUP: { name: 'OPEN-UP', blurb: 'OCV / FCV quarter-turn · lines chill' },
  TOUR: { name: 'TOUR', blurb: 'explode-off · the full stack' },
  SEAL: { name: 'SEAL', blurb: 'reassembly · preflight' },
  BURN: { name: 'BURN', blurb: 'rated power · 800 kN class' },
  OVERDRIVE: { name: 'OVERDRIVE', blurb: '110% demo band' },
};

/** TIER ladder — samples (composer RT MSAA), ao (GTAOPass), shadow, pr. */
interface Tier {
  name: string;
  samples: number;
  ao: boolean;
  shadow: boolean;
  pr: number;
}
const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
const TIERS: readonly Tier[] = [
  { name: 'full', samples: 4, ao: true, shadow: true, pr: Math.min(dpr, 2) },
  { name: 'high', samples: 4, ao: true, shadow: false, pr: Math.min(dpr, 1.5) },
  { name: 'lite', samples: 0, ao: false, shadow: false, pr: Math.min(dpr, 1.25) },
];

const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
const damp = (cur: number, target: number, lambda: number, dt: number) =>
  cur + (target - cur) * (1 - Math.exp(-lambda * dt));

/**
 * Film-harness / debug controls (deterministic captures for sims/):
 *   ?everest-tier=full|high|lite|poster  — pin the initial tier
 *   ?everest-samples=<n>                 — override composer RT MSAA
 *   ?everest-ao=off                      — force the direct render path
 *   ?everest-watchdog=off                — freeze the auto-degrade ladder
 */
function urlParams(): URLSearchParams {
  try {
    return new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
  } catch {
    return new URLSearchParams();
  }
}
const PARAMS = urlParams();

function tourValue(phase: number): number {
  const p = clamp(phase, 0, 1);
  for (let i = 0; i < TOUR_KEYS.length - 1; i++) {
    const [p0, v0] = TOUR_KEYS[i];
    const [p1, v1] = TOUR_KEYS[i + 1];
    if (p <= p1) {
      const u = clamp((p - p0) / (p1 - p0), 0, 1);
      const s = u * u * (3 - 2 * u);
      return v0 + (v1 - v0) * s;
    }
  }
  return TOUR_KEYS[TOUR_KEYS.length - 1][1];
}
function tourPhaseNear(t: number): number {
  let best = 0;
  let err = Infinity;
  for (let i = 0; i <= 240; i++) {
    const p = i / 240;
    const e = Math.abs(tourValue(p) - t);
    if (e < err) { err = e; best = p; }
  }
  return best;
}

// ---------------------------------------------------------------------------
// mount
// ---------------------------------------------------------------------------
export function mountEverestTeardown(root: HTMLElement): EverestTeardownHandle {
  const q = <T extends Element>(sel: string): T | null => root.querySelector(sel) as T | null;
  const stage = root.querySelector<HTMLElement>('.stage') ?? root;
  const canvas = q<HTMLCanvasElement>('[data-everest-canvas]');
  if (!canvas) return { dispose() { /* island without a canvas: nothing to run */ } };

  // -- optional overlay nodes; create when absent so the harness can mount
  //    this runtime on a minimal root (sims / film builds).
  const ensureTagged = (tag: string, sel: string, cls: string, parent: HTMLElement): HTMLElement => {
    let el = parent.querySelector<HTMLElement>(sel);
    if (!el) {
      const name = sel.match(/\[([\w-]+)\]/)?.[1];
      el = tag === 'svg'
        ? (document.createElementNS('http://www.w3.org/2000/svg', 'svg') as unknown as HTMLElement)
        : document.createElement(tag);
      el.className = cls;
      if (name) el.setAttribute(name, '');
      parent.appendChild(el);
    }
    return el;
  };
  const posterEl = ensureTagged('img', '[data-everest-poster]', 'poster', stage) as HTMLImageElement;
  const leadersSvg = ensureTagged('svg', '[data-everest-leaders]', 'leaders', stage) as unknown as SVGSVGElement;
  const labelsBox = ensureTagged('div', '[data-everest-labels]', 'labels', stage);

  const bandEl = q<HTMLElement>('[data-everest-band]');
  const blurbEl = q<HTMLElement>('[data-everest-blurb]');
  const tEl = q<HTMLElement>('[data-everest-t]');
  const throttleFill = q<HTMLElement>('[data-everest-bar-throttle]');
  const explodeFill = q<HTMLElement>('[data-everest-bar-explode]');
  const explodePct = q<HTMLElement>('[data-everest-explode-pct]');
  const throttleInput = q<HTMLInputElement>('[data-everest-throttle]');
  const isolateBtn = q<HTMLButtonElement>('[data-everest-isolate]');
  const tourBtn = q<HTMLButtonElement>('[data-everest-tour]');
  const tourHint = q<HTMLElement>('[data-everest-tour-hint]');
  const optinBtn = q<HTMLButtonElement>('[data-everest-optin]');
  const liveFlag = q<HTMLElement>('[data-everest-live]');
  const modeBtns = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-everest-mode]'));
  const focusBtns = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-everest-focus]'));
  const tierBtns = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-tier-idx]'));
  const posterBtn = q<HTMLButtonElement>('[data-tier-poster]');

  const strip =
    root.querySelector<HTMLElement>('[data-island-target="everest"]') ??
    document.querySelector<HTMLElement>('[data-gauge-strip][data-island-target="everest"]');
  const gaugeEls = strip
    ? Array.from(strip.querySelectorAll<HTMLElement>('[data-gauge-value]'))
    : [];

  // -- state -----------------------------------------------------------------
  const reducedMotion =
    typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let liveReady = false;
  let disposed = false;
  let visible = true;
  let awake = false;
  let rafId = 0;

  let scrollT = 0;
  let tUser: number | null = null;
  let tDisplay = 0;
  let lastUserAt = performance.now();
  let tourOn = false;
  let tourPhase = 0;
  let tourDrift = 0;

  const state: CutawayState = { mode: 'solid', focus: 'overview', isolate: null };
  const pTier = PARAMS.get('everest-tier');
  let tierIdx: number;
  if (pTier === 'full' || pTier === 'high' || pTier === 'lite') {
    tierIdx = TIERS.findIndex((t) => t.name === pTier);
  } else {
    const small = matchMedia('(max-width: 700px)').matches;
    const cores = navigator.hardwareConcurrency ?? 4;
    tierIdx = small || cores < 6 || dpr > 2.5 ? 1 : 0;
  }
  const watchdogOn = PARAMS.get('everest-watchdog') !== 'off';
  const aoForcedOff = PARAMS.get('everest-ao') === 'off';
  const pinPoster = pTier === 'poster';
  let posterMode = false;
  let capturedPoster: string | null = null;
  let allowMotion = !reducedMotion;

  // -- renderer / scene ------------------------------------------------------
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false, // MSAA comes from the composer RT (samples tier knob)
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.localClippingEnabled = true; // powerhead bisect (cutaways.ts)
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf8faff);

  const camera = new THREE.PerspectiveCamera(33, 1, 0.05, 80);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  const hemi = new THREE.HemisphereLight(0xf4f7ff, 0xd8d2c4, 0.85);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xffffff, 1.35);
  key.position.set(3.5, 4.5, 3.0);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -3.8;
  key.shadow.camera.right = 3.8;
  key.shadow.camera.top = 4.8;
  key.shadow.camera.bottom = -4.8;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 18;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 5;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xdfe8ff, 0.5);
  rim.position.set(-4, 2, -3.5);
  scene.add(rim);
  const under = new THREE.DirectionalLight(0xffd9a0, 0.22);
  under.position.set(0, -2, 4);
  scene.add(under);

  // grounding: code-drawn contact disc + real shadow catcher (shadow tier)
  const groundGroup = new THREE.Group();
  const contactTex = makeContactTexture();
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(1.15, 48),
    new THREE.MeshBasicMaterial({ map: contactTex, transparent: true, depthWrite: false, opacity: 0.9 }),
  );
  disc.rotation.x = -Math.PI / 2;
  const shadowCatcher = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 10),
    new THREE.ShadowMaterial({ opacity: 0.14 }),
  );
  shadowCatcher.rotation.x = -Math.PI / 2;
  shadowCatcher.receiveShadow = true;
  groundGroup.add(disc, shadowCatcher);
  scene.add(groundGroup);

  // -- the machine -----------------------------------------------------------
  const rig: EverestRig = buildEverest(scene);
  applyCutaway(rig, state);

  // -- composer (T3/T2 path; LITE renders direct) ----------------------------
  let composer: EffectComposer | null = null;
  let gtao: GTAOPass | null = null;
  let aoAvailable = false;
  if (!aoForcedOff) {
    try {
      const sz = renderer.getDrawingBufferSize(new THREE.Vector2());
      const pSamples = Number(PARAMS.get('everest-samples'));
      const samples = Number.isFinite(pSamples) && pSamples >= 0 ? pSamples : TIERS[0].samples;
      const rt = new THREE.WebGLRenderTarget(Math.max(sz.x, 2), Math.max(sz.y, 2), {
        type: THREE.HalfFloatType,
        samples,
      });
      composer = new EffectComposer(renderer, rt);
      composer.addPass(new RenderPass(scene, camera));
      gtao = new GTAOPass(scene, camera, sz.x, sz.y);
      gtao.updateGtaoMaterial({
        radius: 0.28,
        distanceExponent: 1,
        thickness: 1,
        distanceFallOff: 1,
        scale: 1.15,
        samples: 12,
        screenSpaceRadius: false,
      });
      composer.addPass(gtao);
      composer.addPass(new OutputPass());
      aoAvailable = true;
    } catch {
      composer = null;
      gtao = null;
      aoAvailable = false; // fall back to the direct path at every tier
    }
  }

  // -- callout labels + leader lines -----------------------------------------
  interface LabelRig {
    el: HTMLElement;
    line: SVGLineElement;
    dot: SVGCircleElement;
  }
  const labels: LabelRig[] = [];
  for (const part of rig.userData.parts) {
    const el = document.createElement('div');
    el.className = `ev-label side-${part.spec.callout.side}`;
    el.style.opacity = '0';
    const dotEl = document.createElement('span');
    dotEl.className = 'dot';
    const txt = document.createElement('span');
    txt.textContent = part.spec.label;
    el.append(dotEl, txt);
    labelsBox.appendChild(el);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('class', 'ev-line');
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('class', 'ev-dot3d');
    dot.setAttribute('r', '3.4');
    leadersSvg.append(line, dot);
    labels.push({ el, line, dot });
  }

  // -- camera model ----------------------------------------------------------
  const cam = { theta: 0.55, phi: 1.42, dist: 8, target: new THREE.Vector3(0, -0.7, 0) };
  const camGoal = { theta: 0.55, phi: 1.42, dist: 8, target: new THREE.Vector3(0, -0.7, 0) };
  let userPhi = 0;
  const _bounds = new THREE.Box3();
  const _size = new THREE.Vector3();
  const _center = new THREE.Vector3();
  const _v = new THREE.Vector3();

  function currentBounds(): THREE.Box3 {
    if (state.isolate) return everestPartBox(rig, state.isolate, tDisplay, _bounds);
    return everestBounds(rig, tDisplay, _bounds);
  }
  function computeFit(b: THREE.Box3): number {
    b.getSize(_size);
    const fovY = (camera.fov * Math.PI) / 180;
    const dh = _size.y / 2 / Math.tan(fovY / 2) / FIT;
    const dw = _size.x / 2 / (Math.tan(fovY / 2) * camera.aspect) / FIT;
    return Math.max(dh, dw, 1.5);
  }

  // -- sizing ----------------------------------------------------------------
  function onResize(): void {
    const w = Math.max(stage.clientWidth, 2);
    const h = Math.max(stage.clientHeight, 2);
    renderer.setPixelRatio(TIERS[tierIdx].pr);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (composer) {
      composer.setPixelRatio(TIERS[tierIdx].pr);
      composer.setSize(w, h);
    }
    leadersSvg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    leadersSvg.setAttribute('width', String(w));
    leadersSvg.setAttribute('height', String(h));
    wake();
  }
  const ro = new ResizeObserver(onResize);
  ro.observe(stage);

  // -- tier ladder -----------------------------------------------------------
  function setTier(idx: number): void {
    tierIdx = clamp(idx, 0, TIERS.length - 1);
    const tier = TIERS[tierIdx];
    const shadowChanged = renderer.shadowMap.enabled !== tier.shadow;
    renderer.shadowMap.enabled = tier.shadow;
    key.castShadow = tier.shadow;
    shadowCatcher.visible = tier.shadow;
    if (shadowChanged) {
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          const list = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of list) (mat as THREE.Material).needsUpdate = true;
        }
      });
      renderer.shadowMap.needsUpdate = true;
    }
    root.dataset.tier = tier.name;
    syncTierButtons();
    fpsGraceUntil = performance.now() + 1200;
    emaDt = 1 / 60;
    onResize();
  }
  function syncTierButtons(): void {
    for (const b of tierBtns) b.setAttribute('aria-pressed', String(Number(b.dataset.tierIdx) === tierIdx && !posterMode));
    posterBtn?.setAttribute('aria-pressed', String(posterMode));
  }

  function goPoster(): void {
    if (posterMode) return;
    posterMode = true;
    awake = false;
    if (rafId) cancelAnimationFrame(rafId);
    if (capturedPoster) posterEl.src = capturedPoster;
    root.dataset.state = 'poster';
    root.dataset.tier = 'poster';
    syncTierButtons();
  }
  function recoverLive(): void {
    if (!posterMode) return;
    posterMode = false;
    setTier(TIERS.length - 1); // conservative re-entry at LITE
    root.dataset.state = 'live';
    emaDt = 1 / 60;
    fpsGraceUntil = performance.now() + 2500;
    wake();
  }

  // -- fps watchdog ----------------------------------------------------------
  let emaDt = 1 / 60;
  let fpsGraceUntil = Infinity;
  let lastWatchdog = 0;
  function sampleWatchdog(now: number, dt: number): void {
    if (!watchdogOn) return; // ?everest-watchdog=off — pinned ladder (film/debug)
    emaDt += (dt - emaDt) * 0.08;
    if (now < fpsGraceUntil || now - lastWatchdog < 2500) return;
    lastWatchdog = now;
    const fps = 1 / emaDt;
    if (fps < 30) goPoster(); // spec: poster fallback under 30 fps
    else if (fps < 45 && tierIdx < TIERS.length - 1) setTier(tierIdx + 1); // auto-degrade
  }

  // -- t authority: scroll | user | tour -------------------------------------
  function tTarget(): number {
    if (tourOn) return tourValue(tourPhase);
    return tUser ?? scrollT;
  }
  function markUser(): void {
    lastUserAt = performance.now();
    if (tourOn) stopTour();
    if (posterMode) recoverLive();
    wake();
  }
  function startTour(): void {
    if (!allowMotion) return;
    tourOn = true;
    tourPhase = tourPhaseNear(tDisplay);
    root.dataset.tour = 'on';
    if (tourHint) tourHint.hidden = false;
    tourBtn?.setAttribute('aria-pressed', 'true');
    wake();
  }
  function stopTour(): void {
    tourOn = false;
    root.dataset.tour = 'off';
    if (tourHint) tourHint.hidden = true;
    tourBtn?.setAttribute('aria-pressed', 'false');
  }

  // -- HUD sync --------------------------------------------------------------
  let lastBand: ThrottleState | null = null;
  let lastGaugeT = -1;
  let lastExplodePct = -1;
  function syncHud(): void {
    const band = bandOf(tDisplay);
    if (band !== lastBand) {
      lastBand = band;
      const info = BAND_INFO[band];
      if (bandEl) bandEl.textContent = info.name;
      if (blurbEl) blurbEl.textContent = info.blurb;
      root.dataset.band = band;
    }
    if (tEl) tEl.textContent = tDisplay.toFixed(2);
    if (throttleFill) throttleFill.style.width = `${(tDisplay / T_MAX) * 100}%`;
    const ex = explodeOf(tDisplay);
    if (explodeFill) explodeFill.style.width = `${ex * 100}%`;
    const pct = Math.round(ex * 100);
    if (explodePct && pct !== lastExplodePct) {
      lastExplodePct = pct;
      explodePct.textContent = `${pct}%`;
    }
    if (throttleInput && document.activeElement !== throttleInput) {
      throttleInput.value = String(Math.round(tDisplay * 1000));
    }
    // gauges — kin.gauges(t), textContent only (shell contract)
    if (gaugeEls.length && Math.abs(tDisplay - lastGaugeT) > 0.002) {
      lastGaugeT = tDisplay;
      const g = gauges(tDisplay);
      for (let i = 0; i < gaugeEls.length && i < EVEREST_GAUGES.length; i++) {
        gaugeEls[i].textContent = EVEREST_GAUGES[i].fmt(g[EVEREST_GAUGES[i].key] as number);
      }
    }
  }

  // -- project() callout leaders --------------------------------------------
  function projectLabels(): void {
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    const k = h / 1080; // design-space scale (labels authored @1080)
    const ex = explodeOf(tDisplay);
    for (let i = 0; i < labels.length; i++) {
      const part = rig.userData.parts[i];
      const L = labels[i];
      _v.copy(part.anchor);
      part.node.localToWorld(_v);
      _v.project(camera);
      const onScreen =
        _v.z < 1 && Math.abs(_v.x) < 1.25 && Math.abs(_v.y) < 1.15 &&
        (part.spec.callout.tier === 'always' || ex > 0.35) &&
        (state.isolate === null || state.isolate === part.spec.id);
      if (!onScreen) {
        L.el.style.opacity = '0';
        L.line.setAttribute('stroke-opacity', '0');
        L.dot.setAttribute('fill-opacity', '0');
        continue;
      }
      const ax = (_v.x * 0.5 + 0.5) * w;
      const ay = (-_v.y * 0.5 + 0.5) * h;
      const left = part.spec.callout.side === 'l';
      const dx = (left ? -1 : 1) * Math.max(44 * k, 34);
      const dy = part.spec.callout.dy * k;
      const exPt = ax + dx;
      const eyPt = ay + dy;
      const lx = exPt + (left ? -10 : 10);
      L.el.style.transform = `translate(${lx}px, ${eyPt}px) translate(${left ? '-100%' : '0%'}, -50%)`;
      L.el.style.opacity = part.spec.callout.tier === 'always' ? '1' : String(clamp((ex - 0.35) / 0.2, 0, 1));
      L.line.setAttribute('x1', ax.toFixed(1));
      L.line.setAttribute('y1', ay.toFixed(1));
      L.line.setAttribute('x2', lx.toFixed(1));
      L.line.setAttribute('y2', eyPt.toFixed(1));
      L.line.setAttribute('stroke-opacity', '0.9');
      L.dot.setAttribute('cx', ax.toFixed(1));
      L.dot.setAttribute('cy', ay.toFixed(1));
      L.dot.setAttribute('fill-opacity', '1');
    }
  }

  // -- render path -----------------------------------------------------------
  renderer.info.autoReset = false; // count every internal pass for stats
  function renderFrame(): void {
    renderer.info.reset();
    const useComposer = aoAvailable && TIERS[tierIdx].ao && state.mode !== 'section';
    if (useComposer && composer) {
      if (gtao) gtao.enabled = true;
      composer.render();
    } else {
      if (gtao) gtao.enabled = false;
      renderer.render(scene, camera);
    }
  }

  // -- loop ------------------------------------------------------------------
  let lastTs = performance.now();
  let lastStats = 0;
  function frame(ts: number): void {
    if (!awake || disposed) return;
    const dt = clamp((ts - lastTs) / 1000, 0.001, 0.05);
    lastTs = ts;
    const now = performance.now();

    if (allowMotion && !tourOn && now - lastUserAt > TOUR_IDLE_MS) startTour();
    if (tourOn) {
      tourPhase = (tourPhase + dt / TOUR_LEN) % 1;
      tourDrift += dt * 0.05;
    }

    tDisplay = damp(tDisplay, tTarget(), 7, dt);

    // camera goal from focus preset × auto-fit of the t-pure bounds
    const preset = CUTAWAY_VIEWS[state.focus];
    const b = currentBounds();
    const fit = computeFit(b);
    camGoal.theta = preset.theta + tourDrift;
    camGoal.phi = clamp(preset.phi + userPhi, 0.35, 2.6);
    camGoal.dist = Math.max(fit * preset.fitScale, 1.2);
    if (state.focus === 'overview' && !state.isolate) {
      camGoal.target.copy(b.getCenter(_center));
    } else {
      camGoal.target.copy(preset.target);
    }
    cam.theta = damp(cam.theta, camGoal.theta, 4.5, dt);
    cam.phi = damp(cam.phi, camGoal.phi, 4.5, dt);
    cam.dist = damp(cam.dist, camGoal.dist, 4.5, dt);
    cam.target.lerp(camGoal.target, 1 - Math.exp(-4.5 * dt));
    camera.position.setFromSphericalCoords(cam.dist, cam.phi, cam.theta).add(cam.target);
    camera.lookAt(cam.target);

    // machine + cutaway + world matrices, then DOM overlays
    updateEverest(rig, tDisplay);
    updateCutaway(rig, tDisplay, state);
    scene.updateMatrixWorld(true);

    // grounding follows the pure bounds (disc tracks the exploded stack)
    groundGroup.position.set(0, b.min.y + 0.02, 0);
    const bR = Math.max(_size.x, _size.z) * 0.5;
    disc.scale.setScalar(clamp(0.75 + bR * 0.5, 0.75, 2.2));

    projectLabels();
    syncHud();
    renderFrame();
    sampleWatchdog(now, dt);

    if (now - lastStats > 500) {
      lastStats = now;
      root.dispatchEvent(
        new CustomEvent('everest:stats', {
          detail: {
            t: tDisplay,
            band: bandOf(tDisplay),
            explode: explodeOf(tDisplay),
            calls: renderer.info.render.calls,
            tris: renderer.info.render.triangles,
            fps: Math.round(1 / emaDt),
            tier: posterMode ? 'poster' : TIERS[tierIdx].name,
          },
        }),
      );
    }

    // sleep when fully converged (battery); any input re-arms via wake().
    // goPoster() may have flipped posterMode mid-frame — never re-arm then.
    const converged =
      !tourOn &&
      Math.abs(tTarget() - tDisplay) < 1e-3 &&
      Math.abs(camGoal.theta - cam.theta) < 1e-3 &&
      Math.abs(camGoal.phi - cam.phi) < 1e-3 &&
      Math.abs(camGoal.dist - cam.dist) < 5e-3 &&
      cam.target.distanceTo(camGoal.target) < 5e-3;
    if (converged || posterMode || !awake) {
      awake = false;
      return;
    }
    rafId = requestAnimationFrame(frame);
  }
  function wake(): void {
    if (disposed || awake || !visible || posterMode || !liveReady) return;
    awake = true;
    lastTs = performance.now();
    rafId = requestAnimationFrame(frame);
  }

  // -- warmup: warm.js-style compileAsync + mode sweep + poster capture -----
  async function warmup(): Promise<void> {
    root.dataset.state = 'warming';
    try {
      await renderer.compileAsync(scene, camera);
    } catch {
      /* compileAsync is an optimization; first-frame compile still works */
    }
    // aim the camera once so warm renders are framed like the real thing
    {
      const b0 = everestBounds(rig, tDisplay, _bounds);
      const ov = CUTAWAY_VIEWS.overview;
      cam.theta = camGoal.theta = ov.theta;
      cam.phi = camGoal.phi = ov.phi;
      cam.dist = camGoal.dist = Math.max(computeFit(b0), 1.5);
      cam.target.copy(b0.getCenter(_center));
      camGoal.target.copy(cam.target);
      camera.position.setFromSphericalCoords(cam.dist, cam.phi, cam.theta).add(cam.target);
      camera.lookAt(cam.target);
    }
    // sweep every material program variant (base / glass / clipped) once,
    // offscreen behind the poster, so no first-use hitch survives warmup
    const tPoster = 0.34; // TOUR band → explodeOf = 1, the money frame
    for (const mode of ['glass', 'section', 'solid'] as const) {
      applyCutaway(rig, { ...state, mode });
      updateEverest(rig, tPoster);
      updateCutaway(rig, tPoster, { ...state, mode });
      renderFrame();
    }
    capturedPoster = capturePoster(); // same-tick read of the WebGL canvas
    applyCutaway(rig, state);
    updateEverest(rig, tDisplay);
    updateCutaway(rig, tDisplay, state);
    renderFrame();
  }
  function capturePoster(): string | null {
    try {
      const src = renderer.domElement;
      const w = Math.min(src.width, 1600);
      const h = Math.max(2, Math.round((w * src.height) / src.width));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d')?.drawImage(src, 0, 0, w, h);
      return c.toDataURL('image/jpeg', 0.82);
    } catch {
      return null;
    }
  }

  // -- inputs ----------------------------------------------------------------
  gsap.registerPlugin(ScrollTrigger);
  const st = ScrollTrigger.create({
    trigger: root,
    start: 'top top',
    end: 'bottom bottom',
    scrub: true,
    onUpdate(self) {
      const v = self.progress * T_MAX;
      if (Math.abs(v - scrollT) > 1e-4) {
        scrollT = v;
        tUser = null; // scrolling reclaims t from a manual override
        markUser();
      }
    },
  });

  let dragId: number | null = null;
  let dragX0 = 0;
  let dragY0 = 0;
  let dragT0 = 0;
  let dragPhi0 = 0;
  const onPointerDown = (e: PointerEvent): void => {
    dragId = e.pointerId;
    dragX0 = e.clientX;
    dragY0 = e.clientY;
    dragT0 = tUser ?? tDisplay;
    dragPhi0 = userPhi;
    canvas.setPointerCapture(e.pointerId);
    tUser = dragT0;
    markUser();
  };
  const onPointerMove = (e: PointerEvent): void => {
    if (dragId !== e.pointerId) return;
    const dx = (e.clientX - dragX0) / Math.max(canvas.clientWidth, 1);
    tUser = clamp(dragT0 + dx * T_MAX * 2.2, 0, T_MAX);
    userPhi = clamp(dragPhi0 + ((e.clientY - dragY0) / Math.max(canvas.clientHeight, 1)) * -1.1, -0.35, 0.35);
    wake();
  };
  const onPointerUp = (e: PointerEvent): void => {
    if (dragId !== e.pointerId) return;
    dragId = null;
    try { canvas.releasePointerCapture(e.pointerId); } catch { /* already gone */ }
  };
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);

  throttleInput?.addEventListener('input', () => {
    tUser = clamp(Number(throttleInput.value) / 1000, 0, T_MAX);
    markUser();
  });

  for (const b of modeBtns) {
    b.addEventListener('click', () => {
      markUser();
      state.mode = (b.dataset.everestMode ?? 'solid') as CutawayState['mode'];
      for (const o of modeBtns) o.setAttribute('aria-pressed', String(o === b));
      applyCutaway(rig, state);
      wake();
    });
  }
  for (const b of focusBtns) {
    b.addEventListener('click', () => {
      markUser();
      state.focus = (b.dataset.everestFocus ?? 'overview') as CutawayState['focus'];
      state.mode = CUTAWAY_VIEWS[state.focus].mode; // suggested mode per focus
      for (const o of focusBtns) o.setAttribute('aria-pressed', String(o === b));
      for (const o of modeBtns) o.setAttribute('aria-pressed', String(o.dataset.everestMode === state.mode));
      applyCutaway(rig, state);
      wake();
    });
  }
  isolateBtn?.addEventListener('click', () => {
    markUser();
    const order: (string | null)[] = [null, ...EVEREST_PART_IDS];
    const i = state.isolate ? order.indexOf(state.isolate) : 0;
    state.isolate = (order[(i + 1) % order.length] ?? null) as CutawayState['isolate'];
    const part = state.isolate ? rig.userData.byId[state.isolate] : null;
    if (isolateBtn) {
      isolateBtn.textContent = part ? `Isolate: ${part.spec.label}` : 'Isolate: off';
    }
    applyCutaway(rig, state);
    wake();
  });
  tourBtn?.addEventListener('click', () => {
    markUser();
    if (tourOn) stopTour();
    else startTour();
  });
  for (const b of tierBtns) {
    b.addEventListener('click', () => {
      markUser();
      if (posterMode) recoverLive();
      setTier(Number(b.dataset.tierIdx));
    });
  }
  posterBtn?.addEventListener('click', () => {
    markUser();
    if (posterMode) recoverLive();
    else goPoster();
  });
  optinBtn?.addEventListener('click', () => {
    if (liveReady) return;
    allowMotion = true;
    liveReady = true;
    root.dataset.state = 'live';
    if (liveFlag) {
      liveFlag.dataset.live = '1';
      liveFlag.textContent = 'LIVE · kin.gauges(t)';
    }
    void warmup().then(() => {
      fpsGraceUntil = performance.now() + 1500;
      wake();
    });
  });

  root.addEventListener('everest:set-t', (e: Event) => {
    const d = (e as CustomEvent<{ t: number }>).detail;
    if (d && typeof d.t === 'number') {
      tUser = clamp(d.t, 0, T_MAX);
      markUser();
    }
  });

  // -- visibility gating (spec: IO-gated rAF) --------------------------------
  const io = new IntersectionObserver(
    (entries) => {
      visible = entries.some((en) => en.isIntersecting);
      if (visible) wake();
      else {
        awake = false;
        if (rafId) cancelAnimationFrame(rafId);
      }
    },
    { rootMargin: '120px' },
  );
  io.observe(root);
  const onVisibility = (): void => {
    if (document.hidden) {
      awake = false;
      if (rafId) cancelAnimationFrame(rafId);
    } else wake();
  };
  document.addEventListener('visibilitychange', onVisibility);

  // -- boot ------------------------------------------------------------------
  setTier(tierIdx); // apply ladder once so dataset/UI/shadow flags start honest
  onResize();
  if (reducedMotion) {
    // poster-first, motion only on explicit opt-in (button shown via CSS)
    root.dataset.state = 'reduced';
    root.dataset.tier = 'poster';
  } else {
    liveReady = true;
    root.dataset.state = 'warming';
    void warmup().then(() => {
      if (disposed) return;
      root.dataset.state = 'live';
      if (liveFlag) {
        liveFlag.dataset.live = '1';
        liveFlag.textContent = 'LIVE · kin.gauges(t)';
      }
      fpsGraceUntil = performance.now() + 1500;
      if (posterMode) goPoster(); // ?everest-tier=poster pin
      else wake();
    });
  }

  // -- dispose ---------------------------------------------------------------
  const dispose = (): void => {
    disposed = true;
    awake = false;
    if (rafId) cancelAnimationFrame(rafId);
    st.kill();
    io.disconnect();
    ro.disconnect();
    document.removeEventListener('visibilitychange', onVisibility);
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerUp);
    rig.userData.dispose();
    scene.remove(rig);
    composer?.dispose();
    gtao?.dispose();
    contactTex.dispose();
    pmrem.dispose();
    renderer.dispose();
    root.dataset.state = 'disposed';
  };

  return { dispose };
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
function makeContactTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grad.addColorStop(0, 'rgba(18,20,26,0.34)');
    grad.addColorStop(0.55, 'rgba(18,20,26,0.12)');
    grad.addColorStop(1, 'rgba(18,20,26,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
  }
  return new THREE.CanvasTexture(c);
}
