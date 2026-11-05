// kin.ts — presentation derivations over machines/vehicle/mission.ts (Troop C).
//
// mission.ts stays the SINGLE SOURCE for the mission clock: t ∈ [0, 500]s,
// eventAt(), vehicleGauges(). Nothing here re-derives mission truth — this file
// only scans event windows off eventAt() and adds honest [EST]/[NOTIONAL]
// telemetry + pose curves that the island and the film harness read.
// No three.js here. Every function is pure f(t), scrub-safe both directions.

import { eventAt, T_END, type VehicleEvent } from './mission';

export { T_END };

// ------------------------------------------------------------------ windows --
// Event windows are SCANNED from eventAt() once at module load, so if the
// mission ladder in mission.ts ever moves, every deplovable window in this
// file moves with it. No duplicated boundaries.

export interface EventWindow {
  event: VehicleEvent;
  t0: number; // inclusive start
  t1: number; // exclusive end (T_END for the last event)
}

const SCAN_RES = 0.25;

const WINDOWS: EventWindow[] = (() => {
  const rows: EventWindow[] = [];
  let cur: VehicleEvent = eventAt(0);
  let start = 0;
  for (let t = SCAN_RES; t <= T_END + SCAN_RES; t += SCAN_RES) {
    const e = eventAt(Math.min(t, T_END));
    if (e !== cur) {
      rows.push({ event: cur, t0: start, t1: Math.min(t, T_END) });
      cur = e;
      start = Math.min(t, T_END);
    }
  }
  if (rows.length === 0) rows.push({ event: cur, t0: 0, t1: T_END + 1 });
  return rows;
})();

/** [t0, t1) span of a named event, from the mission.ts scan (single source). */
export function windowSpan(event: VehicleEvent): EventWindow {
  for (const w of WINDOWS) if (w.event === event) return w;
  return { event, t0: 0, t1: T_END };
}

/** [t0, t1) window containing t — scanned from eventAt(), no duplicated ladder. */
export function eventWindow(t: number): EventWindow {
  const tt = Math.min(Math.max(t, 0), T_END - 1e-6);
  const event = eventAt(tt);
  for (const w of WINDOWS) {
    if (w.event === event && t >= w.t0 && t < w.t1) return w;
  }
  return { event, t0: tt, t1: tt + SCAN_RES };
}

/** Fraction through the containing event window, 0..1 (clamped). */
export function windowFrac(t: number): number {
  const w = eventWindow(t);
  const span = Math.max(w.t1 - w.t0, 1e-6);
  return Math.min(Math.max((t - w.t0) / span, 0), 1);
}

// ------------------------------------------------------------------- easing --
export const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1);
export const smooth = (u: number) => u * u * (3 - 2 * u);
/** Smooth ramp 0..1 between t = a..b, pure f(t). */
export const ramp = (t: number, a: number, b: number) =>
  smooth(clamp01((t - a) / Math.max(b - a, 1e-6)));
/** Trapezoid of height 1 between t0..t1 with symmetric ramps. */
export function trap(t: number, t0: number, t1: number, rampUp: number, rampDown = rampUp) {
  if (t <= t0 || t >= t1) return 0;
  const up = clamp01((t - t0) / rampUp);
  const dn = clamp01((t1 - t) / rampDown);
  return smooth(Math.min(up, dn));
}

/** Piecewise key interpolation with corner smoothing: pts [[t, v], ...] ascending. */
export function keys(t: number, pts: Array<[number, number]>): number {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [ta, va] = pts[i];
    const [tb, vb] = pts[i + 1];
    if (t <= tb) {
      const u = smooth(clamp01((t - ta) / Math.max(tb - ta, 1e-6)));
      return va + (vb - va) * u;
    }
  }
  return pts[pts.length - 1][1];
}

// ---------------------------------------------------------------- telemetry --
// [EST] ladder: "notional profile off Falcon-9 ladder" (mission.ts header).
// The HARD chips (800 kN / 4 m / 8 t / 3 t) + source-class temps (90 K / 111 K)
// are assertable in island chrome, not here — only kinematics live here.

// Shared ascent leg (whole stack until stage sep) + upper continuation.
const VEL_MS: Array<[number, number]> = [
  [0, 0], [27, 180], [70, 520], [100, 900], [137, 1900], [158, 2300],
  [213, 2600], [280, 2900], [324, 3250], [406, 4150], [485, 6900], [500, 7100],
];
const ALT_KM: Array<[number, number]> = [
  [0, 0], [27, 1.2], [70, 11], [100, 21], [137, 40], [158, 52],
  [213, 95], [280, 132], [324, 157], [406, 187], [485, 206], [500, 208],
];

// Booster separates at ~158 s and comes home (RTLS ladder). [EST]
const BOOSTER_ALT_KM: Array<[number, number]> = [
  [0, 0], [27, 1.2], [70, 11], [100, 21], [137, 40], [158, 52], [213, 66],
  [246, 69], [280, 66], [324, 70], [344, 70.4], [364, 66], [406, 52],
  [450, 28], [485, 7], [492, 2], [495, 0.2], [500, 0],
];
const BOOSTER_VEL_MS: Array<[number, number]> = [
  [0, 0], [27, 180], [70, 520], [100, 900], [137, 1900], [158, 2300], [213, 950],
  [246, 520], [280, 150], [324, 80], [364, 240], [406, 600], [450, 950],
  [485, 340], [492, 90], [495, 3], [500, 0],
];
const BOOSTER_DOWN_KM: Array<[number, number]> = [
  [0, 0], [27, 0.3], [70, 1.6], [100, 3.4], [137, 8.4], [158, 15], [213, 34],
  [246, 45], [280, 49], [324, 45], [364, 34], [406, 17], [450, 7],
  [485, 2.2], [492, 0.8], [495, 0.2], [500, 0],
];
const UPPER_DOWN_KM: Array<[number, number]> = [
  [0, 0], [27, 0.3], [70, 1.6], [100, 3.4], [137, 8.4], [158, 15], [213, 34],
  [280, 60], [406, 120], [485, 180], [500, 186],
];

export type LeadStage = 'stack' | 'upper' | 'booster';

/** Which stage the telemetry follows. [EST presentation] */
export function leadStage(t: number): LeadStage {
  if (t < 158) return 'stack'; // both stages ride together pre-SEPA*; combined curve
  if (t < 260) return 'upper'; // SEP + fairing: upper + payload holds the line
  return 'booster';            // RECOVERY: the returning booster owns the shot
}

const ALT_TRACE: Record<LeadStage, Array<[number, number]>> = {
  stack: ALT_KM,
  upper: ALT_KM, // upper continues the shared ascent ladder [EST]
  booster: BOOSTER_ALT_KM,
};
const VEL_TRACE: Record<LeadStage, Array<[number, number]>> = {
  stack: VEL_MS,
  upper: VEL_MS,
  booster: BOOSTER_VEL_MS,
};
const DOWN_TRACE: Record<LeadStage, Array<[number, number]>> = {
  stack: BOOSTER_DOWN_KM,
  upper: UPPER_DOWN_KM,
  booster: BOOSTER_DOWN_KM,
};

export function altKmOf(t: number): number { return keys(t, ALT_TRACE[leadStage(t)]); }
export function velMsOf(t: number): number { return keys(t, VEL_TRACE[leadStage(t)]); }
export function downrangeKmOf(t: number): number { return keys(t, DOWN_TRACE[leadStage(t)]); }

// Booster-only traces (recovery chapters + camera subjects).
export const boosterAltKm = (t: number) => keys(t, BOOSTER_ALT_KM);
export const boosterVelMs = (t: number) => keys(t, BOOSTER_VEL_MS);
export const boosterDownKm = (t: number) => keys(t, BOOSTER_DOWN_KM);
export const upperDownKm = (t: number) => keys(t, UPPER_DOWN_KM);

// ------------------------------------------------------------ throttle craft --
/** Main-stage throttle [EST]: MAX-Q bucket, MECO taper, boostback, landing burn. */
export function throttleBooster(t: number): number {
  if (t < 2.5) return ramp(t, 0, 2.5); // liftoff spool
  if (t < 96) return 1;
  if (t < 140) return 1 - 0.26 * ramp(t, 96, 112) + 0.26 * ramp(t, 128, 140); // MAX-Q dip
  if (t < 156) return ramp(t, 148, 156) * 0.74; // pre-MECO hands off
  if (t < 158) return 0;                          // MECO cut
  return trap(t, 260, 280, 1.6, 2.2) * 0.85      // boostback (3 engines)
       + trap(t, 450, 495, 4, 6) * ramp(t, 454, 466) * (1 - ramp(t, 484, 494)) * (0.92 - 0.3 * ramp(t, 470, 490));
}

/** Stage-2 throttle [EST]: light after sep, cruise, SECO taper. */
export function throttleUpper(t: number): number {
  if (t < 166) return 0;
  if (t < 176) return ramp(t, 166, 176);
  if (t < 488) return 0.94;
  if (t < 498) return (1 - ramp(t, 488, 498)) * 0.94;
  return 0; // SECO
}

// ------------------------------------------------------------ attitude craft --
/**
 * Nose pitch degrees about the trajectory plane [EST]. Two planned flips:
 * flip-1 (200..258 s): prograde → retrograde for the boostback ("flip 0-180%").
 * flip-2 (372..410 s): back to nose-up so the engines fly the fall tail-first.
 */
export function attitudeDeg(t: number): number {
  const lean = 12 * ramp(t, 40, 137); // gravity-turn lean into downrange
  const flip1 = 182 * ramp(t, 200, 258); // 0→~180% flip
  const flip2 = 174 * ramp(t, 372, 410); // back to nose-up (≈ 368 ≡ 8°)
  const settle = ramp(t, 495, 500) * 2;  // touchdown settle
  return lean + flip1 + flip2 + settle;
}

/** flip-1 progress 0..1 — the "flip 0-180%" callout the brief names. */
export function flipFraction(t: number): number {
  return ramp(t, 200, 258);
}

// ------------------------------------------------------ world-space mapping --
// Scene compression: real altitude (km) → world metres. Log keeps liftoff
// legible and apogee on-screen. Pure + scrub-safe.

export const K_ALT = 110;
export const K_ALT_SPLICE = 42;
export const compressAlt = (km: number) => K_ALT * Math.log1p(Math.max(km, 0) / K_ALT_SPLICE);
export const compressDown = (km: number) => km * 2.1;

// ------------------------------------------------------------------- banner --
// Event banner data drives from eventAt(t) — window bounds scanned, copy is
// original (Troop C voice). Confidence tags follow mission.ts headers.

export interface VehicleBanner {
  event: VehicleEvent;
  headline: string;
  note: string;
  tag: string; // confidence chip — mirrors source notes in mission.ts
  flipPct: number | null; // 0..100 shown only across the planned flips
  t0: number;
  t1: number;
}

const COPY: Record<VehicleEvent, { headline: string; note: string; tag: string }> = {
  LIFTOFF: {
    headline: 'CLAMPS RELEASE',
    note: '800 kN of throttle takes the rail. Vertical by discipline, then the lean.',
    tag: 'SRC',
  },
  MAXQ: {
    headline: 'MAX-Q BUCKET',
    note: 'Throttle eases through the thick of the air so the skin keeps its margin.',
    tag: 'EST',
  },
  MECO: {
    headline: 'MECO',
    note: 'Four engines cut with mass margin still showing. The booster starts remembering home.',
    tag: 'EST',
  },
  SEP: {
    headline: 'STAGE SEPARATION',
    note: 'Interstage lets go — stage 2 takes the line and the clock splits in two.',
    tag: 'EST',
  },
  FAIRING: {
    headline: 'FAIRING OPEN',
    note: 'Halves slide out and rotate clear. Payload slot rides empty in this study.',
    tag: 'EST',
  },
  BOOSTBACK: {
    headline: 'BOOSTBACK BURN',
    note: 'Three engines push velocity back toward the pad. Downrange becomes round-trip.',
    tag: 'SRC',
  },
  APOGEE: {
    headline: 'APOGEE COAST',
    note: 'Crest, then silence. Momentum only, dotted with nitrogen puffs.',
    tag: 'EST',
  },
  ENTRY: {
    headline: 'ENTRY RE-FLIP',
    note: 'Tail swings first. Speculative grid fins (artist flag) take the airflow.',
    tag: 'EST',
  },
  LANDING: {
    headline: 'LANDING BURN',
    note: 'One engine centers the fall while the legs swing free to catch.',
    tag: 'SRC',
  },
  TOUCHDOWN: {
    headline: 'TOUCHDOWN',
    note: 'Shock soaked through the legs. The pad answers in dust.',
    tag: 'EST',
  },
  SECO: {
    headline: 'SECO',
    note: 'Stage 2 periodic. Ladder complete — the clock hands itself back.',
    tag: 'NOTIONAL',
  },
};

export function bannerAt(t: number): VehicleBanner {
  const w = eventWindow(t);
  const c = COPY[w.event];
  const flips =
    w.event === 'SEP' || w.event === 'FAIRING' || w.event === 'BOOSTBACK'
      ? Math.round(flipFraction(t) * 100)
      : w.event === 'ENTRY'
        ? Math.round(flipFraction(t) * 100) // re-flip reads on the same 0-180% dial
        : null;
  return { event: w.event, t0: w.t0, t1: w.t1, flipPct: flips, ...c };
}

/** HUD aggregate segment — everything the island writes per frame. [EST] */
export interface VehicleTelemetry {
  lead: LeadStage;
  t: number;
  altKm: number;
  velMs: number;
  downKm: number;
  thrLead: number;
}

export function telemetry(t: number): VehicleTelemetry {
  const lead = leadStage(t);
  return {
    lead,
    t: Math.min(Math.max(t, 0), T_END),
    altKm: altKmOf(t),
    velMs: velMsOf(t),
    downKm: downrangeKmOf(t),
    thrLead: lead === 'stack' ? throttleBooster(t) : lead === 'booster' ? throttleBooster(t) : throttleUpper(t),
  };
}
