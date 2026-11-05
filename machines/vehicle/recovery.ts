// recovery.ts — RECOVERY rig (Troop C §2): the booster's second life.
//
// Owns, as pure f(t) over the mission clock from mission.ts:
//   • flip 0-180% (and the entry re-flip) — attitudeDeg()/flipFraction() in kin.ts
//   • RTLS path: compressed altitude/downrange → world pose
//   • boostback / entry / landing burn PLUMES — engine count straight from
//     vehicleGauges().enginesLitBooster, throttle shapes per kin.ts
//   • touchdown shock — damped spring over the TOUCHDOWN window
//
// updateRecovery(stack, t) calls updateStack(group, t) internally: one call
// advances the whole vehicle. Pose exports stay usable by camera rigs (island,
// film harness) without touching three.js scene state.

import * as THREE from 'three';
import { vehicleGauges } from './mission';
import {
  bannerAt, telemetry, throttleBooster, throttleUpper, flipFraction, attitudeDeg,
  leadStage, boosterAltKm, boosterVelMs, boosterDownKm, upperDownKm, altKmOf, velMsOf,
  downrangeKmOf, compressAlt, compressDown, clamp01, ramp, T_END,
  type VehicleBanner, type VehicleTelemetry,
} from './kin';
import { buildStack, updateStack, type VehicleStack } from './stack';

export {
  bannerAt, telemetry, throttleBooster, throttleUpper, flipFraction, attitudeDeg, leadStage,
  boosterAltKm, boosterVelMs, boosterDownKm, upperDownKm, altKmOf, velMsOf, downrangeKmOf,
  compressAlt, compressDown, T_END,
  type VehicleBanner, type VehicleTelemetry,
};

const d2r = Math.PI / 180;

// --------------------------------------------------------------------- rig --
export interface RecoveryRig {
  stack: VehicleStack;
  contactDisc: THREE.Mesh; // fake ground shadow — walks with the booster
  /**
   * One call advances the whole vehicle at mission time t:
   * part morphs (updateStack) → throttle overrides → world poses → plumes → shock.
   * Pure of t; call order internal, scrub-safe both directions.
   */
  update(t: number): void;
}

export function buildRecovery(opts?: Parameters<typeof buildStack>[0]): RecoveryRig {
  const stack = buildStack(opts);
  const discGe = new THREE.CircleGeometry(3.4, 28);
  const discMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false });
  const contactDisc = new THREE.Mesh(discGe, discMat);
  contactDisc.rotation.x = -Math.PI / 2;
  contactDisc.position.y = 0.04;
  contactDisc.renderOrder = 1;
  stack.roots.environment.add(contactDisc);

  return {
    stack,
    contactDisc,
    update(t: number) {
      updateRecovery(this.stack, t, this.contactDisc);
    },
  };
}

// --------------------------------------------------------------------- pose --
export interface VehiclePose {
  boosterDeg: number;
  boosterPos: THREE.Vector3;
  upperDeg: number;
  upperPos: THREE.Vector3;
}

const POSE_BUF: VehiclePose = {
  boosterDeg: 0,
  boosterPos: new THREE.Vector3(),
  upperDeg: 0,
  upperPos: new THREE.Vector3(),
};

/** Pure world pose (compressed RTLS + attitude). Reuses a single buffer. */
export function pose(t: number): VehiclePose {
  const tt = Math.min(Math.max(t, 0), T_END);
  const g = attitudeDeg(tt);
  POSE_BUF.boosterDeg = -g + wobble(tt);
  POSE_BUF.boosterPos.set(
    compressDown(boosterDownKm(tt)),
    compressAlt(boosterAltKm(tt)),
    0,
  );
  // upper keeps the prograde line the booster leaves behind
  const upLean = 12 - 4 * ramp(tt, 158, 230); // eases from pad-lean to a mild outbound tilt
  const sepSplit = ramp(tt, 158, 176);
  POSE_BUF.upperDeg = -(g * (1 - sepSplit) + upLean * sepSplit) + wobble(tt, 0.6);
  POSE_BUF.upperPos.set(
    compressDown(upperDownKm(tt)),
    compressAlt(altKmOf(tt)),
    0,
  );
  return POSE_BUF;
}

/** Deterministic micro-wobble — burns breathe, coasts go glass-still. [EST] */
function wobble(t: number, scale = 1): number {
  const thr = throttleBooster(t) + throttleUpper(t) * 0.6;
  return (1.1 * scale) * thr * Math.sin(t * 0.9);
}

/** Camera anchoring points (world): booster CG + payload upper CG. */
export function boosterAnchor(p: VehiclePose, stackH: number): THREE.Vector3 {
  return _anchor.copy(p.boosterPos).add(_anchorY.set(0, stackH * 0.58, 0));
}
export function upperAnchor(p: VehiclePose, stackH: number): THREE.Vector3 {
  return _anchorU.copy(p.upperPos).add(_anchorY.set(0, stackH * 0.93, 0));
}
const _anchor = new THREE.Vector3();
const _anchorU = new THREE.Vector3();
const _anchorY = new THREE.Vector3();

/** Which subject carries the shot + its anchor. Pure read for camera rigs. */
export function subjectAt(t: number): { subject: 'booster' | 'upper'; anchor: THREE.Vector3 } {
  const p = pose(t);
  const upper = regulationSubject(t);
  return { subject: upper, anchor: upper === 'booster' ? boosterAnchor(p, 68) : upperAnchor(p, 68) };
}
function regulationSubject(t: number): 'booster' | 'upper' {
  const lead = leadStage(t);
  return lead === 'upper' ? 'upper' : 'booster';
}

// ----------------------------------------------------------------- recovery --
/** Engine gimbal pattern mirrored from stack.ts (same math, same t). */
function engineSwings(t: number, thr: number): number[] {
  const amp = thr * 6;
  const masterSwing = amp * Math.sin(t * 0.55);
  const out = [masterSwing, 0, 0, 0];
  for (let i = 1; i < 4; i++) {
    const th = (i / 4) * Math.PI * 2;
    out[i] = masterSwing * 0.72 * Math.cos(th * 0.9);
  }
  return out;
}

/** Damped-spring touchdown response over the TOUCHDOWN window. Pure f(t). */
export function touchdownShock(t: number): number {
  const w = clamp01((t - 495) / 4.5);
  if (w <= 0) return 0;
  return 0.42 * Math.exp(-2.6 * w) * Math.sin(11 * w) + 0.06 * (1 - clamp01(w - 0.75) * 4);
}

/**
 * Advance the whole vehicle at mission time t. PURE of t.
 * Ordering (frame-fresh, no accumulation):
 *   1. throttle shapes → stack.applyThrottle (gimbal + slosh overrides)
 *   2. updateStack(group, t)  — part morphs, deploys, liquid, RCS, clamps
 *   3. world poses — booster attitude (flip), RTLS path, upper continuation
 *   4. plumes — engine count straight from vehicleGauges().enginesLitBooster
 *   5. touchdown shock — damped lift over the TOUCHDOWN window
 */
export function updateRecovery(stack: VehicleStack, t: number, contactDisc?: THREE.Mesh): void {
  const tt = Math.min(Math.max(t, 0), T_END);
  const g = vehicleGauges(tt);
  const thrB = throttleBooster(tt);
  const thrU = throttleUpper(tt);

  // 1+2: throttle overrides then part morphs (gimbal/slosh scale with throttle)
  stack.applyThrottle(thrB, thrU);
  updateStack(stack.roots.vehicle, tt);

  // 3: world poses
  const p = pose(tt);
  stack.roots.booster.position.set(p.boosterPos.x, p.boosterPos.y + touchdownShock(tt), p.boosterPos.z);
  stack.roots.booster.rotation.z = p.boosterDeg * d2r;
  stack.roots.upper.position.copy(p.upperPos);
  stack.roots.upper.rotation.z = p.upperDeg * d2r;

  // 4: plumes — count + drive straight from the mission gauges
  drivePlumes(stack, tt, g.enginesLitBooster, thrB, thrU, g.upperLit);

  // contact disc: fake shadow tracks the booster, weakens with altitude
  if (contactDisc) {
    const alt = p.boosterPos.y;
    contactDisc.position.x = p.boosterPos.x;
    const s = Math.max(0.25, 1 - alt / 90);
    contactDisc.scale.setScalar(s);
    (contactDisc.material as THREE.MeshBasicMaterial).opacity = 0.32 * s;
    contactDisc.visible = alt < 140;
  }
}

function drivePlumes(stack: VehicleStack, t: number, litCount: number, thrB: number, thrU: number, upperLit: boolean): void {
  const swings = engineSwings(t, thrB);
  const breath = (i: number) => 1 + 0.07 * Math.sin(t * 47 + i * 2.3);

  stack.plumes.booster.forEach((plume, i) => {
    const mat = plume.material as THREE.MeshBasicMaterial;
    let lit = false;
    if (litCount === 4) lit = true; // liftoff/mainstage: all four
    else if (litCount === 3) lit = i !== 0; // boostback: the three ring engines
    else if (litCount === 1) lit = i === 0; // landing: center master
    plume.visible = lit && thrB > 0.02;
    if (plume.visible) {
      mat.opacity = 0.5 + 0.45 * thrB;
      const len = 0.6 + 2.5 * thrB;
      plume.scale.set(0.9 * breath(i), len * breath(i), 0.9 * breath(i));
      plume.rotation.z = -swings[i] * d2r * 0.9; // thrust vector mirrors the gimbal
    }
  });

  const up = stack.plumes.upper;
  const upMat = up.material as THREE.MeshBasicMaterial;
  up.visible = upperLit && thrU > 0.02;
  if (up.visible) {
    upMat.opacity = 0.5 + 0.45 * thrU;
    const len = 0.55 + 2.3 * thrU;
    up.scale.set(0.92 * (1 + 0.06 * Math.sin(t * 51)), len * (1 + 0.06 * Math.sin(t * 43)), 0.92 * (1 + 0.06 * Math.sin(t * 51)));
  }
}
