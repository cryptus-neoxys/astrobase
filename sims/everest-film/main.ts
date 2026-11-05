// sims/everest-film/main.ts — SWARM-4 film island: EVEREST engine teardown.
//
// PURE render(t): every pose, gauge and glow is a function of the machine
// input t ∈ [0, 1.10] from machines/everest/kin.ts (Troop B §4). Film seconds
// map to t through ./timeline.json (sims/lib sampleTimeline). No clock reads,
// no randomness, no fetch. Chapters mirror the teardown:
// POWERHEAD / PREBURNERS / CHAMBER / NOZZLE.
//
// frame-0 = thumbnail rule: the poster beat (timeline keyframe[0], t=0) is
// rendered synchronously at boot — a cold load of this page without autoplay
// IS the thumbnail.

import * as THREE from 'three';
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
scene.background = new THREE.Color('#05070c');
scene.fog = new THREE.Fog('#05070c', 24, 72);

const camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 240);

const plumeLight = new THREE.PointLight('#66e0ff', 0, 28, 1.7);
plumeLight.position.set(0, 1.0, 0);

const keyLight = new THREE.DirectionalLight('#ffffff', 2.1);
keyLight.position.set(7, 12, 9);
const rimLight = new THREE.DirectionalLight('#3b6dd8', 1.4);
rimLight.position.set(-9, 6, -7);

scene.add(
  new THREE.HemisphereLight('#a8c8ff', '#101821', 1.15),
  keyLight,
  rimLight,
  plumeLight,
  new THREE.GridHelper(96, 48, '#1c2733', '#141c26')
);

// ------------------------------------------------------------------ geometry
const std = (color: string, metal = 0.9, rough = 0.35) =>
  new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: rough });
const ringMat = std('#4f5f70', 0.9, 0.45);

// exploded rig: spread vector applies through kin.explodeOf() with per-part stagger
interface Part {
  obj: THREE.Object3D;
  rest: [number, number, number];
  spread: [number, number, number];
  stag: number;
}
const parts: Part[] = [];
const part = (
  obj: THREE.Object3D,
  rest: [number, number, number],
  spread: [number, number, number],
  stag = 0
) => {
  obj.position.set(...rest);
  parts.push({ obj, rest, spread, stag });
  scene.add(obj);
  return obj;
};

// static gantry (PARK landmark — keeps the poster legible)
{
  const gantry = new THREE.Group();
  for (const [x, z] of [
    [-4.6, -3.4],
    [-6.4, 2.6],
  ] as const) {
    const tower = new THREE.Mesh(new THREE.BoxGeometry(0.42, 7.2, 0.42), ringMat);
    tower.position.set(x, 3.6, z);
    gantry.add(tower);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.25, 0.25), ringMat);
  beam.position.set(-5.5, 5.6, -0.4);
  gantry.add(beam);
  scene.add(gantry);
}

// engine stack — one part per teardown component
part(new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.5, 0.35, 40), ringMat), [0, 0.18, 0], [0, 0, 0]);
part(new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.75, 1.9), std('#8fa1b1')), [0, 0.85, 0], [1.3, -0.15, 1.6], 0.1);
const pumpOx = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.72, 22), std('#6fe0d8', 0.8));
pumpOx.rotation.z = Math.PI / 2;
part(pumpOx, [-1.35, 1.45, 0], [-2.1, 1.75, 0.5], 0.16);
const pumpFuel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.6, 22), std('#ffb27a', 0.8));
pumpFuel.rotation.z = Math.PI / 2;
part(pumpFuel, [1.45, 1.62, 0], [2.35, 2.4, -0.6], 0.13);
part(new THREE.Mesh(new THREE.SphereGeometry(0.62, 26, 18), std('#57c9c0', 0.78)), [-0.7, 2.35, 0.28], [-1.9, 3.4, 0.9], 0.2);
part(new THREE.Mesh(new THREE.SphereGeometry(0.56, 26, 18), std('#e0a86f', 0.78)), [0.78, 2.5, -0.2], [1.6, 3.9, -1.1], 0.23);
part(new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.06, 1.5, 30), std('#aebbc6')), [0, 3.35, 0], [0, 5.2, 0], 0.26);
const injectorRing = new THREE.Mesh(new THREE.TorusGeometry(1.02, 0.09, 12, 40), ringMat);
injectorRing.rotation.x = Math.PI / 2;
part(injectorRing, [0, 4.16, 0], [0, 6.7, 0], 0.3);
const nozzleMat = std('#9fb2bf', 0.86, 0.42);
nozzleMat.side = THREE.DoubleSide;
part(new THREE.Mesh(new THREE.CylinderGeometry(1.32, 0.5, 3.4, 36, 1, true), nozzleMat), [0, 1.15, 0], [0, 1.5, -0.4], 0.33);

const plumeMat = new THREE.MeshBasicMaterial({ color: '#9be8ff', transparent: true, opacity: 0, side: THREE.DoubleSide });
const plume = new THREE.Mesh(new THREE.ConeGeometry(0.62, 4.4, 26, 1, true), plumeMat);
plume.rotation.x = Math.PI;
plume.position.set(0, -1.05, 0);
scene.add(plume);

// ------------------------------------------------------------- camera + HUD
// shot list keyed on machine t — continuous pose, no hard cuts (shot 0 = poster)
interface Shot {
  at: number;
  pos: [number, number, number];
  aim: [number, number, number];
  end?: [number, number, number];
}
const SHOTS: Shot[] = [
  { at: 0.0,  pos: [6.2, 2.4, 7.2],   aim: [0, 1.6, 0] },
  { at: 0.10, pos: [7.4, 3.3, 8.6],   aim: [0, 2.4, 0], end: [5.2, 2.8, 6.0] },
  { at: 0.25, pos: [3.9, 3.5, 4.3],   aim: [0.6, 2.7, 0] },
  { at: 0.35, pos: [3.2, 3.9, 2.6],   aim: [-1.0, 3.0, 0.4] },
  { at: 0.43, pos: [4.4, 2.6, 4.8],   aim: [0.3, 2.2, 0] },
  { at: 0.50, pos: [7.6, 3.0, 9.0],   aim: [0, 2.8, 0] },
  { at: 0.66, pos: [8.8, 3.5, 10.3],  aim: [0, 3.2, 0] },
  { at: 1.0,  pos: [9.4, 3.1, 11.2],  aim: [0, 2.4, 0] },
  { at: 1.1,  pos: [10.8, 2.7, 12.6], aim: [0, 3.6, 0] },
];
const v3 = (a: [number, number, number]) => new THREE.Vector3(...a);
const poseAt = (t: number) => {
  let i = 0;
  while (i < SHOTS.length - 2 && SHOTS[i + 1].at <= t) i++;
  const a = SHOTS[i];
  const b = SHOTS[i + 1];
  const u = t <= a.at ? 0 : clamp01((t - a.at) / (b.at - a.at));
  const from = a.end ? v3(a.pos).lerp(v3(a.end), u) : v3(a.pos);
  camera.position.copy(from.lerp(v3(b.pos), ease(u)));
  camera.lookAt(v3(b.aim));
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
  // exploded rig
  const e = explodeOf(simT);
  for (const p of parts) {
    const k = p.spread.every((v) => v === 0) ? 0 : ease(clamp01((e - p.stag * 0.35) / (1 - p.stag * 0.35)));
    p.obj.position.set(
      p.rest[0] + p.spread[0] * k,
      p.rest[1] + p.spread[1] * k,
      p.rest[2] + p.spread[2] * k
    );
  }

  // thermal light craft (all f(t))
  const burn = clamp01((simT - 0.5) / 0.5); // CHAMBER ignition → BURN
  const over = clamp01((simT - 1.0) / 0.1); // NOZZLE overdrive fraction
  plumeMat.opacity = burn * (0.4 + 0.55 * over);
  plume.scale.set(1 + over * 0.5, 0.5 + burn * 0.85 + over * 0.8, 1 + over * 0.5);
  plumeMat.color.setHSL(0.54, 0.85, 0.55 + 0.28 * over);
  plumeLight.intensity = (24 + 26 * over) * burn;

  // gauge chips — values straight from machines/everest/kin.ts
  const g = gauges(simT);
  chipThrust.set(`${fmt(g.thrustKN)} kN`);
  chipPc.set(`${fmt(g.pcMPa, 1)} MPa`);
  chipPump.set(`${fmt(g.pumpPowerMW, 1)} MW`);
  chipRpm.set(`${fmt(g.oxRPM)} rpm`);
  chipExplode.set(`${fmt(e * 100)}%`);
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
