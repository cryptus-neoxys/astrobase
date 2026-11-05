// sims/everest-film/main.ts — SWARM-4 film island: EVEREST engine teardown.
//
// PURE render(t): every pose, gauge and glow is a function of the machine
// input t ∈ [0, 1.10] from machines/everest/kin.ts (Troop B §4). Film seconds
// map to t through ./timeline.json (sims/lib sampleTimeline). No clock reads,
// no randomness, no fetch. Chapters mirror the teardown:
// POWERHEAD / PREBURNERS / CHAMBER / NOZZLE.
//
// The machine single-source (machines/everest/engine.ts) BUILDS the rig:
// buildEverest(scene) → updateEverest(rig, t). This main is stage-lite:
// dark ground, key light, no GTAO, bloom OFF. Camera framing derives from
// everestBounds(rig, t) — the proxy geometry of early drafts is gone.
//
// frame-0 = thumbnail rule: the poster beat (timeline keyframe[0], t=0) is
// rendered synchronously at boot — a cold load of this page without autoplay
// IS the thumbnail.

import * as THREE from 'three';
import { buildEverest, updateEverest, everestBounds, type EverestRig } from '../../machines/everest/engine';
import { bandOf, explodeOf, gauges } from '../../machines/everest/kin';
import { installSIM, mountHud, type Timeline } from '../lib/film';
import timeline from './timeline.json';

const tl = timeline as unknown as Timeline;

const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1);
const ease = (u: number) => u * u * (3 - 2 * u);
const fmt = (n: number, d = 0) =>
  n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });

const chapters: string[] = [];
for (const kf of tl.keyframes) if (!chapters.includes(kf.chapter)) chapters.push(kf.chapter);

// ----------------------------------------------------------------- three setup
const stage = document.getElementById('stage')!;
const hud = mountHud(stage, 'EVEREST');

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2.4));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#0d0d0d');

const camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 240);

const keyLight = new THREE.DirectionalLight('#ffffff', 2.1);
keyLight.position.set(7, 12, 9);
const rimLight = new THREE.DirectionalLight('#3b6dd8', 1.2);
rimLight.position.set(-9, 6, -7);
scene.add(
  new THREE.HemisphereLight('#a8c8ff', '#141414', 1.05),
  keyLight,
  rimLight,
  new THREE.GridHelper(96, 48, '#1c1c1c', '#151515')
);

// ------------------------------------------------------------------- the rig
// Machine single-source — the ONLY machine built here (guarded defensively in
// case a concurrent repair is mid-flight; a failed build falls back to a bare
// stage and the harness still paints a valid poster frame).
let rig: EverestRig | null = null;
try {
  if (typeof buildEverest === 'function') rig = buildEverest(scene);
} catch (err) {
  console.error('[everest-film] machine build failed — poster fallback:', err);
  rig = null;
}
if (!rig) {
  // graceful poster frame: a stand-in spigot keeps the thumbnail legible
  const gone = new THREE.Mesh(
    new THREE.CylinderGeometry(0.9, 1.1, 3.2, 20),
    new THREE.MeshStandardMaterial({ color: '#5a6068', metalness: 0.85, roughness: 0.4 })
  );
  gone.position.y = 1.6;
  scene.add(gone);
}

// exhaust plume (visual craft only — length/opacity pure f(t), EMISSIVE lite)
const plumeMat = new THREE.MeshBasicMaterial({ color: '#9be8ff', transparent: true, opacity: 0, side: THREE.DoubleSide });
const plume = new THREE.Mesh(new THREE.ConeGeometry(0.55, 3.6, 24, 1, true), plumeMat);
plume.rotation.x = Math.PI;
scene.add(plume);
const plumeLight = new THREE.PointLight('#66e0ff', 0, 22, 1.7);

// ------------------------------------------------------------- camera + HUD
// shots keyed on machine t — orbit in polar form around the *bounds center*,
// so the rig scale changes with explodeOf(t) and the camera re-frames itself.
interface Shot {
  at: number;
  az: number; // azimuth (rad, world +Z)
  el: number; // elevation (rad)
  d: number;  // distance as a multiple of bounds radius
}
const SHOTS: Shot[] = [
  { at: 0.0,  az: 0.75, el: 0.30, d: 2.7 },
  { at: 0.10, az: 1.05, el: 0.34, d: 3.0 },
  { at: 0.25, az: 1.55, el: 0.38, d: 2.6 },
  { at: 0.35, az: 2.0,  el: 0.30, d: 2.4 },
  { at: 0.43, az: 2.4,  el: 0.16, d: 2.6 },
  { at: 0.50, az: 2.9,  el: 0.24, d: 3.0 },
  { at: 0.66, az: 3.6,  el: 0.22, d: 3.2 },
  { at: 1.0,  az: 4.4,  el: 0.18, d: 3.4 },
  { at: 1.1,  az: 5.1,  el: 0.26, d: 3.0 },
];
const _box = new THREE.Box3();
const _c = new THREE.Vector3();
const _s = new THREE.Vector3();
const poseAt = (t: number) => {
  let i = 0;
  while (i < SHOTS.length - 2 && SHOTS[i + 1].at <= t) i++;
  const a = SHOTS[i];
  const b = SHOTS[i + 1];
  const u = t <= a.at ? 0 : clamp01((t - a.at) / (b.at - a.at));
  const az = a.az + (b.az - a.az) * u;
  const el = a.el + (b.el - a.el) * ease(u);
  const d = a.d + (b.d - a.d) * ease(u);
  let r = 4;
  if (rig) {
    everestBounds(rig, t, _box);
    _box.getCenter(_c);
    _box.getSize(_s);
    r = Math.max(_s.length() * 0.5, 0.4);
  } else {
    _c.set(0, 1.6, 0);
  }
  camera.position.set(
    _c.x + r * d * Math.cos(el) * Math.sin(az),
    _c.y + r * d * Math.sin(el),
    _c.z + r * d * Math.cos(el) * Math.cos(az)
  );
  camera.lookAt(_c);
  if (rig) {
    // plume hangs off the chamber exit — bounds-bottom points the way
    plume.position.set(_c.x, _box.min.y - 1.55, _c.z);
    plumeLight.position.set(_c.x, _box.min.y + 0.4, _c.z);
  }
};

const chapterOf = (t: number) => {
  let cur = tl.keyframes[0];
  for (const kf of tl.keyframes) if (kf.simT <= t) cur = kf;
  return cur.chapter;
};
const slate = (t: number) => {
  const chapter = chapterOf(t);
  const label = [...tl.keyframes].reverse().find((k) => k.simT <= t)!.label;
  hud.setTitle(
    `EVEREST — ${chapter}  ${chapters.indexOf(chapter) + 1}/${chapters.length}  ·  t=${fmt(t, 3).padStart(5)}  ·  ${label}`
  );
};

// chips — confidence tiers mirror the source notes in machines/everest/kin.ts
const chipThrust = hud.chip('THRUST', 'EST');
const chipPc = hud.chip('CHAMBER Pc', 'EST');
const chipPump = hud.chip('PUMP PWR', 'EST');
const chipRpm = hud.chip('OX PUMP', 'INV');
const chipExplode = hud.chip('EXPLODE', 'DER');
const chipBand = hud.chip('BAND', 'DER');
hud.legend('AXIS — THROTTLE t ∈ [0, 1.10]  ·  every value is f(t) only');

// ---- PURE paint(simT): the single sink for all state -----------------------
const paint = (simT: number) => {
  // the machine advances itself — single pose authority, f(t)
  if (rig) updateEverest(rig, simT);

  // plume + light craft (all f(t))
  const burn = clamp01((simT - 0.5) / 0.5); // CHAMBER ignition → BURN
  const over = clamp01((simT - 1.0) / 0.1); // NOZZLE overdrive fraction
  plumeMat.opacity = burn * (0.4 + 0.55 * over);
  plume.scale.set(1 + over * 0.5, 0.5 + burn * 0.85 + over * 0.8, 1 + over * 0.5);
  plumeMat.color.setHSL(0.54, 0.85, 0.55 + 0.28 * over);
  plumeLight.intensity = (18 + 20 * over) * burn;

  // gauge chips — values straight from machines/everest/kin.ts
  const g = gauges(simT);
  chipThrust.set(`${fmt(g.thrustKN)} kN`);
  chipPc.set(`${fmt(g.pcMPa, 1)} MPa`);
  chipPump.set(`${fmt(g.pumpPowerMW, 1)} MW`);
  chipRpm.set(`${fmt(g.oxRPM)} rpm`);
  chipExplode.set(`${fmt(explodeOf(simT) * 100)}%`);
  chipBand.set(bandOf(simT));

  poseAt(simT);
  slate(simT);
};

// ---- boot ---------------------------------------------------------------
// frame-0 = thumbnail rule: paint the poster beat synchronously, then hand the
// live loop (hash `#freeze` skips autoplay for deterministic capture) to lib.
paint(tl.keyframes[0].simT);

const resize = () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
};
addEventListener('resize', resize);
resize();

installSIM(tl, paint);
