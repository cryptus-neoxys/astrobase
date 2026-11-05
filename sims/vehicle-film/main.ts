// sims/vehicle-film/main.ts — SWARM-4 film island: launch vehicle mission film.
//
// PURE render(t): every pose, prop gauge and burn state is a function of the
// machine input t ∈ [0, 500]s (u = t/500) from machines/vehicle/mission.ts
// (Troop C §4, notional Falcon-9 ladder). Film seconds map to machine t
// through ./timeline.json (sims/lib sampleTimeline). Chapters mirror the
// mission: STACK / SEP / RECOVERY.
//
// frame-0 = thumbnail rule: the poster beat (timeline keyframe[0], t=0) is
// rendered synchronously at boot — a cold load of this page without autoplay
// IS the thumbnail.

import * as THREE from 'three';
import { vehicleGauges } from '../../machines/vehicle/mission';
import { installSIM, mountHud, type Timeline } from '../lib/film';
import timeline from './timeline.json';

const tl = timeline as unknown as Timeline;

const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1);
const ease = (u: number) => u * u * (3 - 2 * u);
const fmt = (n: number, d = 0) =>
  n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
/** piecewise-linear through anchors — altitude/tilt profiles stay pure f(t) */
const ladder = (t: number, anchors: Array<[number, number]>) => {
  if (t <= anchors[0][0]) return anchors[0][1];
  for (let i = 0; i < anchors.length - 1; i++) {
    const [t0, v0] = anchors[i];
    const [t1, v1] = anchors[i + 1];
    if (t <= t1) return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
  }
  return anchors[anchors.length - 1][1];
};

const chapters: string[] = [];
for (const kf of tl.keyframes) if (!chapters.includes(kf.chapter)) chapters.push(kf.chapter);

// ----------------------------------------------------------------- three setup
const stage = document.getElementById('stage')!;
const hud = mountHud(stage, 'VEHICLE');

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2.4));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#05070c');
scene.fog = new THREE.Fog('#05070c', 46, 170);

const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 340);

const padLight = new THREE.PointLight('#8fd9ff', 3, 44, 1.6);
const keyLight = new THREE.DirectionalLight('#ffffff', 2.2);
keyLight.position.set(10, 20, 12);
scene.add(
  new THREE.HemisphereLight('#a8c8ff', '#0d131c', 1.2),
  keyLight,
  padLight,
  new THREE.GridHelper(170, 42, '#1c2733', '#121a24')
);

// ------------------------------------------------------------------ geometry
const std = (color: string, metal = 0.85, rough = 0.4) =>
  new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: rough });
const pale = std('#d8dee4', 0.7, 0.34);
const paleUpper = std('#cfd6dd', 0.7, 0.34);
const dark = std('#3c4654', 0.9, 0.42);

// facilities: pad + tower (static — camera crosses the pad on recovery)
const pad = new THREE.Mesh(new THREE.CylinderGeometry(7, 7.6, 0.5, 44), dark);
pad.position.y = 0.25;
const tower = new THREE.Mesh(new THREE.BoxGeometry(1.15, 20, 1.15), std('#4f5f70', 0.82, 0.5));
tower.position.set(-4.9, 10, -3.4);
scene.add(pad, tower);

// ---- booster (STAGE 1)
const booster = new THREE.Group();
const skirt = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.18, 1.2, 30), dark);
skirt.position.y = 0.6;
const body = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 13, 30), pale);
body.position.y = 7.7; // spans 1.2 .. 14.2
booster.add(skirt, body);

const engines: THREE.Mesh[] = [];
const plumes: THREE.Mesh[] = [];
const engineGlow = new THREE.MeshBasicMaterial({ color: '#86e7ff', transparent: true, opacity: 0 });
for (let i = 0; i < 4; i++) {
  const a = (i / 4) * Math.PI * 2 + Math.PI / 8;
  const x = Math.cos(a) * 0.6;
  const z = Math.sin(a) * 0.6;
  const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.3, 0.75, 16), dark);
  cone.position.set(x, 0.22, z);
  const plume = new THREE.Mesh(new THREE.ConeGeometry(0.3, 2.4, 14, 1, true), engineGlow);
  plume.rotation.x = Math.PI;
  plume.position.set(x, -1.32, z);
  engines.push(cone);
  plumes.push(plume);
  booster.add(cone, plume);
}

const fins: THREE.Mesh[] = [];
for (const s of [-1, 1]) {
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.15, 0.85), dark);
  fin.position.set(s * 1.06, 13.4, 0);
  fins.push(fin);
  booster.add(fin);
}

const legs: Array<{ leg: THREE.Mesh; a: number }> = [];
for (let i = 0; i < 3; i++) {
  const a = (i / 3) * Math.PI * 2;
  const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.9, 0.14), dark);
  legs.push({ leg, a });
  booster.add(leg);
}
scene.add(booster);

// ---- upper stage + fairing (SEPARATION story: independent group, pure ladder)
const upper = new THREE.Group();
const upperBody = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 5.4, 30), paleUpper);
upperBody.position.y = 2.7; // local spans 0 .. 5.4
const upperNozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.42, 0.85, 18), dark);
upperNozzle.position.y = -0.42;
const upperGlow = new THREE.MeshBasicMaterial({ color: '#bfd9ff', transparent: true, opacity: 0 });
const upperPlume = new THREE.Mesh(new THREE.ConeGeometry(0.36, 2.2, 16, 1, true), upperGlow);
upperPlume.rotation.x = Math.PI;
upperPlume.position.set(0, -1.55, 0);
upper.add(upperBody, upperNozzle, upperPlume);

const fairingMat = std('#e6ebf0', 0.6, 0.3);
fairingMat.transparent = true;
const fairings: Array<{ mesh: THREE.Mesh; side: number }> = [];
for (const side of [-1, 1]) {
  const half = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 1.05, 4.8, 24, 1, false, side === 1 ? -Math.PI / 2 : Math.PI / 2, Math.PI),
    fairingMat
  );
  half.position.set(side * 0.52, 7.8, 0); // local spans 5.4 .. 10.2
  fairings.push({ mesh: half, side });
  upper.add(half);
}
scene.add(upper);

// ------------------------------------------------------------ machine-driven pose
const RIDE = { booster: 0.55, stack: 14.75 }; // on-pad rest heights (pad top = 0.5)

/** booster altitude — MECO climb, boostback arc, entry, landing */
const boosterY = (t: number) =>
  ladder(t, [
    [0, RIDE.booster],
    [158, 18],
    [260, 22],
    [335, 27],
    [370, 24],
    [472, 0.9],
    [495, 0.58],
    [500, 0.55],
  ]);
/** upper stage: rides the stack until SEP(166), then climbs on its own ladder */
const upperY = (t: number) =>
  t < 166
    ? RIDE.stack
    : RIDE.stack + 1.8 + clamp01((t - 166) / 334) * 46;
const upperDrift = (t: number) => (t < 158 ? 0 : clamp01((t - 166) / 46) * 3.4);
const boosterTilt = (t: number) =>
  ladder(t, [
    [0, 0],
    [260, 0],
    [286, -0.55],
    [335, -0.33],
    [430, 0.22],
    [470, 0],
  ]);
const legSwing = (t: number) => ease(clamp01((t - 452) / 38)) * 1.15;
const finCant = (t: number) => (t >= 370 ? 0.7 : 0.25);

// camera shots keyed on machine t — continuous (shot list ends at slate frame)
interface Shot {
  at: number;
  pos: [number, number, number];
}
const SHOTS: Shot[] = [
  { at: 0,   pos: [13.5, 4.6, 16] },
  { at: 27,  pos: [10.5, 6.2, 13] },
  { at: 84,  pos: [7, 13.5, 10.5] },
  { at: 137, pos: [15, 10.5, 13.5] },
  { at: 158, pos: [11, 19, 13] },
  { at: 179, pos: [8.5, 22, 10.5] },
  { at: 213, pos: [9.5, 28, 11.5] },
  { at: 246, pos: [13.5, 23, 15] },
  { at: 280, pos: [16, 26, 18] },
  { at: 324, pos: [18.5, 33, 20.5] },
  { at: 364, pos: [15.5, 28, 17.5] },
  { at: 406, pos: [11, 16, 13] },
  { at: 485, pos: [9.5, 4.6, 11.5] },
  { at: 500, pos: [14.5, 5.8, 16.5] },
];
const aimAt = (t: number) => {
  if (t < 160) return new THREE.Vector3(0, boosterY(t) + 8.6, 0);
  if (t < 262) return new THREE.Vector3(upperDrift(t), upperY(t) + 3.2, 0);
  return new THREE.Vector3(0, Math.max(boosterY(t), 0.55) + 7.4, 0);
};
const poseAt = (t: number) => {
  let i = 0;
  while (i < SHOTS.length - 2 && SHOTS[i + 1].at <= t) i++;
  const a = SHOTS[i];
  const b = SHOTS[i + 1];
  const u = t <= a.at ? 0 : clamp01((t - a.at) / (b.at - a.at));
  camera.position.copy(v3(a.pos).lerp(v3(b.pos), ease(u)));
  camera.lookAt(aimAt(t));
};
const v3 = (a: [number, number, number]) => new THREE.Vector3(...a);

// HUD chips — confidence tiers: notional ladder = derived (Troop C §4)
const chipU = hud.chip('U', 'DER');
const chipEvent = hud.chip('EVENT', 'DER');
const chipPropB = hud.chip('PROP BOOSTER', 'DER');
const chipPropU = hud.chip('PROP UPPER', 'DER');
const chipLit = hud.chip('ENG LIT', 'DER');
hud.legend('AXIS — MISSION t ∈ [0, 500]s  ·  notional F-9 ladder  ·  gauges f(t) only');

const chapterOf = (t: number) => {
  let cur = tl.keyframes[0];
  for (const kf of tl.keyframes) if (kf.simT <= t) cur = kf;
  return cur.chapter;
};
const slate = (t: number, event: string) => {
  const chapter = chapterOf(t);
  const label = [...tl.keyframes].reverse().find((k) => k.simT <= t)!.label;
  hud.setTitle(
    `VEHICLE — ${chapter}  ${chapters.indexOf(chapter) + 1}/${chapters.length}  ·  t=${fmt(t).padStart(4)}s ${event}  ·  ${label}`
  );
};

// ---- PURE paint(t): the single sink for all state --------------------------
const paint = (t: number) => {
  const g = vehicleGauges(t);

  booster.position.y = boosterY(t);
  booster.rotation.z = boosterTilt(t);

  const sep = t >= 158;
  upper.position.set(sep ? upperDrift(t) : 0, upperY(t), 0);
  upper.rotation.z = sep ? -0.18 * clamp01((t - 200) / 300) : boosterTilt(t);

  // fairing halves part through the FAIRING window (214+ on the machine clock)
  const fairU = clamp01((t - 214) / 40);
  for (const f of fairings) {
    f.mesh.position.x = f.side * (0.52 + fairU * 4.4);
    f.mesh.position.z = fairU * 1.2;
  }
  fairingMat.opacity = 1 - fairU * 0.92;

  // engine states strictly from vehicleGauges()
  const lit = g.enginesLitBooster;
  engineGlow.opacity = lit > 0 ? 0.6 + 0.32 * (1 - g.boosterProp) : 0;
  for (let i = 0; i < plumes.length; i++) {
    plumes[i].visible = i < lit;
    plumes[i].scale.set(1, 0.5 + 0.95 * (1 - g.boosterProp), 1);
  }
  upperGlow.opacity = g.upperLit ? 0.5 + 0.4 * (1 - g.upperProp) : 0;
  upperPlume.visible = g.upperLit;
  padLight.position.set(3.5, Math.max(boosterY(t), 0.55) + 5.5, 4.5);
  padLight.intensity = lit > 0 ? 3 : 0.8;

  // recovery hardware from the machine clock
  for (const rec of legs) {
    const s = legSwing(t);
    rec.leg.position.set(
      Math.cos(rec.a) * (0.88 + Math.sin(s) * 0.85),
      0.15 - Math.cos(s) * 0.1,
      Math.sin(rec.a) * (0.88 + Math.sin(s) * 0.85)
    );
    rec.leg.rotation.x = 0;
  }
  for (const fin of fins) fin.rotation.x = finCant(t);

  // gauge chips
  chipU.set(fmt(g.u, 3));
  chipEvent.set(g.event);
  chipPropB.set(`${fmt(g.boosterProp * 100)}%`);
  chipPropU.set(`${fmt(g.upperProp * 100)}%`);
  chipLit.set(`${g.enginesLitBooster}/4`);

  poseAt(t);
  slate(t, g.event);
};

// ---- boot ---------------------------------------------------------------
paint(tl.keyframes[0].simT);

const resize = () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
};
addEventListener('resize', resize);
resize();

installSIM(tl, paint);
