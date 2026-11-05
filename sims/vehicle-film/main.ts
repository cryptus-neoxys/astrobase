// sims/vehicle-film/main.ts — SWARM-4 film island: launch vehicle mission film.
//
// PURE render(t): every pose, plume and gauge is a function of the machine
// input t ∈ [0, 500]s from machines/vehicle (Troop C §4, notional Falcon-9
// ladder). Film seconds map to machine t through ./timeline.json (sims/lib
// sampleTimeline). Chapters mirror the mission: STACK / SEP / RECOVERY.
//
// The machine single-sources BUILD the vehicle: buildRecovery() → rig.update(t)
// (which drives applyThrottle + updateStack + world poses + plumes). This main
// is stage-lite: dark ground, key light, no GTAO, bloom OFF. Camera anchors
// from recovery's boosterAnchor/upperAnchor against rig.stack.dims.height.
//
// DEFENSIVE ADAPTER: stack.ts/recovery.ts may be under concurrent repair, so
// every machine entry is typeof/try-guarded; if the rig cannot be built the
// film falls back to a primitive pose marker driven purely by the STABLE kin
// helpers (leadStage/altKmOf/velMsOf/attitudeDeg) — the build never breaks
// and frame-0 still paints a valid poster frame synchronously.
//
// frame-0 = thumbnail rule: the poster beat (timeline keyframe[0], t=0) is
// rendered synchronously at boot — a cold load of this page without autoplay
// IS the thumbnail.

import * as THREE from 'three';
import { vehicleGauges } from '../../machines/vehicle/mission';
import {
  leadStage, altKmOf, velMsOf, attitudeDeg, compressAlt, compressDown,
  clamp01 as kinClamp,
} from '../../machines/vehicle/kin';
import { installSIM, mountHud, type Timeline } from '../lib/film';
import timeline from './timeline.json';

const tl = timeline as unknown as Timeline;

const clamp01 = kinClamp;
const ease = (u: number) => u * u * (3 - 2 * u);
const fmt = (n: number, d = 0) =>
  n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });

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
scene.background = new THREE.Color('#0d0d0d');
scene.fog = new THREE.Fog('#0d0d0d', 110, 940);

const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 2600);

const keyLight = new THREE.DirectionalLight('#ffffff', 2.2);
keyLight.position.set(40, 70, 45);
scene.add(
  new THREE.HemisphereLight('#a8c8ff', '#141414', 1.2),
  keyLight,
  new THREE.GridHelper(400, 40, '#1c1c1c', '#141414')
);

// ------------------------------------------------- the machine (guarded)
// buildRecovery() owns throttle→stack→pose→plumes as pure f(t). If the module
// or its exports are mid-repair, we degrade to the kin-fallback below.
import {
  buildRecovery, boosterAnchor, upperAnchor, pose as vehiclePose,
  type RecoveryRig, type VehiclePose,
} from '../../machines/vehicle/recovery';

let rig: RecoveryRig | null = null;
try {
  if (typeof buildRecovery === 'function') rig = buildRecovery();
  if (rig) scene.add(rig.stack.roots.vehicle); // vehicle root carries environment+clamps
} catch (err) {
  console.error('[vehicle-film] machine build failed — kin fallback pose:', err);
  rig = null;
}

// fallback pose marker (poster-graceful): one bare stack silhouette guided by
// the STABLE kin helpers only — no machine exports touched.
const stackH = rig ? rig.stack.dims.height : 68;
const fbBody = new THREE.Group();
const fbUpper = new THREE.Group();
const filler = (h: number, color: string, g: number) =>
  new THREE.Mesh(
    new THREE.CylinderGeometry(2, 2, h, 24),
    new THREE.MeshStandardMaterial({ color, metalness: g, roughness: 0.45 })
  );
fbBody.add(filler(stackH * 0.62, '#d8dee4', 0.7));
fbUpper.position.y = stackH * 0.5;
fbUpper.add(filler(stackH * 0.36, '#cfd6dd', 0.7));
fbBody.add(fbUpper);
fbBody.visible = false;
scene.add(fbBody);

const d2r = Math.PI / 180;
const _p: VehiclePose = { boosterDeg: 0, boosterPos: new THREE.Vector3(), upperDeg: 0, upperPos: new THREE.Vector3() };
/** KIN-ONLY pose — the graceful adapter when the machine rig is unavailable. */
const kinPose = (t: number): VehiclePose => {
  const lead = typeof leadStage === 'function' ? leadStage(t) : 'stack';
  const alt = typeof altKmOf === 'function' ? altKmOf(t) : 0;
  const came = typeof compressAlt === 'function' ? compressAlt : (km: number) => km;
  const down = typeof compressDown === 'function' ? compressDown : (km: number) => km * 2.1;
  const deg = typeof attitudeDeg === 'function' ? attitudeDeg(t) : 0;
  _p.boosterDeg = -deg * d2r;
  _p.boosterPos.set(down(0), came(Math.max(0, alt - (lead === 'booster' ? 0 : 78))), 0);
  _p.upperDeg = -deg * d2r;
  _p.upperPos.set(down(12), came(Math.max(0, alt + (lead === 'booster' ? 78 : 0))), 0);
  return _p;
};

// ------------------------------------------------------------------ advance
let machineOK = false;
const advance = (t: number) => {
  if (rig && typeof rig.update === 'function') {
    try {
      rig.update(t);
      machineOK = true;
      fbBody.visible = false;
      return;
    } catch (err) {
      console.error('[vehicle-film] rig.update failed — degrading to kin fallback:', err);
      rig = null;
    }
  }
  machineOK = false;
  // kin-only graceful mode: billboard the fallback silhouette through pose
  const p = kinPose(t);
  fbBody.visible = true;
  fbBody.position.set(p.boosterPos.x, p.boosterPos.y - stackH * 0.12, p.boosterPos.z);
  fbBody.rotation.z = p.boosterDeg;
  fbUpper.position.y = stackH * (0.31 + 0.115 * clamp01((t - 158) / 30));
  fbUpper.position.z = clamp01((t - 158) / 40) * 3.5;
};

// ------------------------------------------------------------ camera + HUD
// shots — orbit in polar form around the subject anchor; at-values match the
// timeline spine so chapter pushes stay where the original cut intended.
interface Shot {
  at: number;
  az: number; // azimuth (rad, world +Z)
  el: number; // elevation (rad)
  d: number;  // distance (m, mission scale)
}
const SHOTS: Shot[] = [
  { at: 0,   az: 0.35, el: 0.14, d: 62 },
  { at: 27,  az: 0.8,  el: 0.12, d: 74 },
  { at: 84,  az: 1.2,  el: 0.18, d: 88 },
  { at: 137, az: 1.9,  el: 0.26, d: 98 },
  { at: 158, az: 2.4,  el: 0.3,  d: 115 },
  { at: 179, az: 2.9,  el: 0.24, d: 135 },
  { at: 213, az: 3.4,  el: 0.2,  d: 155 },
  { at: 246, az: 3.9,  el: 0.18, d: 175 },
  { at: 280, az: 4.5,  el: 0.24, d: 150 },
  { at: 324, az: 4.9,  el: 0.3,  d: 155 },
  { at: 364, az: 5.3,  el: 0.26, d: 150 },
  { at: 406, az: 5.7,  el: 0.34, d: 140 },
  { at: 485, az: 6.05, el: 0.16, d: 66 },
  { at: 500, az: 6.3,  el: 0.18, d: 58 },
];
const _aim = new THREE.Vector3();
const anchorFor = (t: number, out: THREE.Vector3): THREE.Vector3 => {
  const p = typeof vehiclePose === 'function' && machineOK ? vehiclePose(t) : kinPose(t);
  // subject gating mirrors the legacy cut: stack push→upper lead→booster return
  if (t < 166) return typeof boosterAnchor === 'function' ? boosterAnchor(p, stackH) : out.copy(p.boosterPos).setY(p.boosterPos.y + stackH * 0.58);
  if (t < 262) return typeof upperAnchor === 'function' ? upperAnchor(p, stackH) : out.copy(p.upperPos).setY(p.upperPos.y + stackH * 0.93);
  return typeof boosterAnchor === 'function' ? boosterAnchor(p, stackH) : out.copy(p.boosterPos).setY(p.boosterPos.y + stackH * 0.58);
};
const poseAt = (t: number) => {
  let i = 0;
  while (i < SHOTS.length - 2 && SHOTS[i + 1].at <= t) i++;
  const a = SHOTS[i];
  const b = SHOTS[i + 1];
  const u = t <= a.at ? 0 : clamp01((t - a.at) / (b.at - a.at));
  const az = a.az + (b.az - a.az) * u;
  const el = a.el + (b.el - a.el) * ease(u);
  const d = a.d + (b.d - a.d) * ease(u);
  const aim = anchorFor(t, _aim);
  camera.position.set(
    aim.x + d * Math.cos(el) * Math.sin(az),
    Math.max(aim.y + d * Math.sin(el), 3),
    aim.z + d * Math.cos(el) * Math.cos(az)
  );
  camera.lookAt(aim);
};

// HUD chips — confidence tiers: notional ladder = derived (Troop C §4)
const chipU = hud.chip('U', 'DER');
const chipEvent = hud.chip('EVENT', 'DER');
const chipPropB = hud.chip('PROP BOOSTER', 'DER');
const chipPropU = hud.chip('PROP UPPER', 'DER');
const chipLit = hud.chip('ENG LIT', 'DER');
const chipVel = hud.chip('VEL', 'DER');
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
  // machine pose authority (guarded adapter — degrades to kin fallback)
  advance(t);

  // gauge chips — values straight from machines/vehicle/mission.ts + kin.ts
  const g = vehicleGauges(t);
  chipU.set(fmt(g.u, 3));
  chipEvent.set(g.event);
  chipPropB.set(`${fmt(g.boosterProp * 100)}%`);
  chipPropU.set(`${fmt(g.upperProp * 100)}%`);
  chipLit.set(`${g.enginesLitBooster}/4`);
  chipVel.set(`${fmt(velMsOf(t))} m/s`);

  poseAt(t);
  slate(t, g.event);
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
