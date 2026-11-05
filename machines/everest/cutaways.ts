// EVEREST cutaways — view-layer modes over the pure machine.
//
// Modes never touch poses: they mutate materials / visibility only, so
// updateEverest(rig, t) stays the single pose authority (pure f(t)).
//   solid   — as built
//   glass   — x-ray: outer shells go transparent, internals + regen tubes read
//   section — powerhead bisect via clipping planes (see GTAO note below)
// Isolate hides every other part node (visibility only).
//
// ---------------------------------------------------------------------------
// GTAO NORMAL-FIX NOTE (requested in the brief)
// GTAOPass derives occlusion from a depth+normal prepass. Clipped-away shell
// fragments expose *backfaces* whose normals point away from the camera, so
// GTAO integrates the cut opening as a wall of inverted normals → dark halo
// bands and speckle along the section. Mitigations shipped here:
//   1. Every cut is CLOSED: engine.ts builds pale-amber ribbons/panels on the
//      clip plane (EverestSectionKit.cutMeshes) so the prepass never sees an
//      open interior.
//   2. Sectioned shell materials flip to DoubleSide (three flips face normals
//      for backfaces in the color pass, keeping lighting sane at the cut).
//   3. The island disables GTAOPass while mode==='section' — deterministic,
//      and it makes the section read flat-lit, like a technical illustration.
// The upstream fix would be backface normal flipping inside GTAOPass's normal
// material; re-test on a three version bump. (Requires
// renderer.localClippingEnabled = true — the island sets it.)
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { explodeOf, gauges, T_MAX } from './kin.js';
import { COOLANT_T_IN, type EverestRig } from './engine.js';
import type { EverestPartId } from './parts.js';

export type CutawayMode = 'solid' | 'glass' | 'section';
export type CutawayFocus = 'overview' | 'powerhead' | 'injector' | 'regen';

export interface CutawayState {
  mode: CutawayMode;
  focus: CutawayFocus;
  isolate: EverestPartId | null;
}

export interface CutawayViewPreset {
  /** Camera look-at target (machine space). */
  target: THREE.Vector3;
  /** Azimuth (theta, rad from +Z toward +X) and polar (phi, rad from +Y). */
  theta: number;
  phi: number;
  /** Fraction of the auto-fit camera distance (works at any explode amount). */
  fitScale: number;
  /** Suggested mode when this focus is picked (user can override after). */
  mode: CutawayMode;
}

export const CUTAWAY_VIEWS: Record<CutawayFocus, CutawayViewPreset> = {
  overview: {
    target: new THREE.Vector3(0, -0.7, 0),
    theta: 0.55,
    phi: 1.42,
    fitScale: 1.0,
    mode: 'solid',
  },
  powerhead: {
    // the bisect: both pods opened on the z-plane, impellers exposed
    target: new THREE.Vector3(0, 0.7, 0),
    theta: 0.42,
    phi: 1.5,
    fitScale: 0.52,
    mode: 'section',
  },
  injector: {
    // the macro: low angle looking up at the orifice face
    target: new THREE.Vector3(0, 0.66, 0),
    theta: 0.4,
    phi: 1.95,
    fitScale: 0.34,
    mode: 'solid',
  },
  regen: {
    // the x-ray: glass bell over the temperature-ramped tube field
    target: new THREE.Vector3(0, -1.4, 0),
    theta: -0.45,
    phi: 1.42,
    fitScale: 0.78,
    mode: 'glass',
  },
};

// base side per shell material, restored when modes go back to solid
const baseSide = new WeakMap<THREE.Material, THREE.Side>();

/**
 * Apply mode + isolate. Idempotent; call on mode/isolate changes only —
 * updateCutaway() handles per-frame work.
 */
export function applyCutaway(rig: EverestRig, state: CutawayState): void {
  const { mats, section, parts } = rig.userData;
  const glass = state.mode === 'glass';
  const sect = state.mode === 'section';

  for (const m of mats.shells) {
    if (!baseSide.has(m)) baseSide.set(m, m.side);
    m.clippingPlanes = sect ? [section.plane] : null;
    m.transparent = glass;
    m.opacity = glass ? 0.16 : 1;
    m.depthWrite = !glass;
    m.side = glass || sect ? THREE.DoubleSide : (baseSide.get(m) ?? m.side);
    m.needsUpdate = true; // NUM_CLIPPING_PLANES / side program change
  }
  for (const { mesh } of section.cutMeshes) mesh.visible = sect;

  // isolate: visibility only — poses stay pure f(t)
  for (const p of parts) {
    p.node.visible = state.isolate === null || state.isolate === p.spec.id;
  }
}

// per-rig heat cache (write-cache only; output stays a pure f(t, mode))
interface HeatCache {
  mode: 'steel' | 'heat';
  t: number;
}
const heatCache = new WeakMap<EverestRig, HeatCache>();

/**
 * Per-frame cutaway work: track the clip plane through the TVC sway frame,
 * hide cut flesh once its owner part has exploded off the plane, and run the
 * regen x-ray temperature ramp (111 K → ~640 K from kin.coolantOutK).
 */
export function updateCutaway(rig: EverestRig, t: number, state: CutawayState): void {
  const tt = Math.min(Math.max(t, 0), T_MAX);
  const { section, byId } = rig.userData;
  const ex = explodeOf(tt);

  // plane is authored in sway space; carry it into world space every frame
  const sway = rig.userData.sway;
  sway.updateWorldMatrix(true, false);
  section.plane.normal.set(0, 0, 1).transformDirection(sway.matrixWorld);
  section.plane.constant = -0.105; // CUT_Z, baked in engine.ts ribbons

  if (state.mode === 'section') {
    const offPlane = ex > 0.3;
    for (const { mesh, partId } of section.cutMeshes) {
      const p = byId[partId];
      const moved =
        Math.abs(p.node.position.x - p.basePos.x) + Math.abs(p.node.position.y - p.basePos.y) > 0.2;
      mesh.visible = !offPlane && !moved;
    }
  }

  // regen x-ray: coolant ramp along the tube field. Flow runs exit ring →
  // throat, so the cold end is at the nozzle exit and heat climbs toward the
  // throat as kin.coolantOutK(t) rises.
  const heatView = state.mode === 'glass' || state.focus === 'regen';
  setTubeHeat(rig, tt, heatView);
}

// ramp stops: 111 K pale blue → mid warm gray → ~640 K amber-orange
const RAMP = [
  { t: COOLANT_T_IN, c: new THREE.Color(0xb8d4ee) },
  { t: 375, c: new THREE.Color(0xe8e2d2) },
  { t: -1, c: new THREE.Color(0xff9a3c) }, // t filled from kin at call time
];
const TUBE_ROWS = 22; // must match engine.ts TUBE_SEGS
const TUBE_AROUND = 26; // must match engine.ts TUBES_AROUND
const STEEL_TUBE = new THREE.Color(0xcfd4da);
const _col = new THREE.Color();

function setTubeHeat(rig: EverestRig, t: number, on: boolean): void {
  const tubes = rig.userData.byId.regenNozzle.node.getObjectByName('everest-regen-tubes') as
    | THREE.InstancedMesh
    | undefined;
  if (!tubes || !tubes.instanceColor) return;

  const cache = heatCache.get(rig) ?? { mode: 'steel' as const, t: -1 };
  heatCache.set(rig, cache);
  if (cache.mode === (on ? 'heat' : 'steel') && (!on || cache.t === t)) return;
  cache.mode = on ? 'heat' : 'steel';
  cache.t = on ? t : -1;

  if (!on) {
    for (let k = 0; k < tubes.count; k++) tubes.setColorAt(k, STEEL_TUBE);
    tubes.instanceColor.needsUpdate = true;
    return;
  }

  // throttle-dependent outlet temp from kin (single source of truth); the hot
  // end of the ramp is kin's own rated value, never a local constant
  const tOut = gauges(t).coolantOutK;
  const tHot = rig.userData.rated.coolantOutK;
  RAMP[2].t = tHot;
  for (let i = 0; i < TUBE_ROWS; i++) {
    // axial fraction along the flow: 0 at exit ring (cold in), 1 at throat
    const s = 1 - i / (TUBE_ROWS - 1);
    const temp = COOLANT_T_IN + (tOut - COOLANT_T_IN) * s;
    rampColor(temp, tHot, _col);
    for (let m = 0; m < TUBE_AROUND; m++) {
      tubes.setColorAt(m * TUBE_ROWS + i, _col);
    }
  }
  tubes.instanceColor.needsUpdate = true;
}

function rampColor(temp: number, tHot: number, out: THREE.Color): void {
  const tt = Math.min(Math.max(temp, COOLANT_T_IN), tHot);
  for (let i = 0; i < RAMP.length - 1; i++) {
    const a = RAMP[i];
    const b = RAMP[i + 1];
    if (tt <= b.t) {
      const u = (tt - a.t) / (b.t - a.t);
      out.copy(a.c).lerp(b.c, u);
      return;
    }
  }
  out.copy(RAMP[RAMP.length - 1].c);
}
