// EVEREST part registry — Troop B §3 teardown hierarchy. (13 parts)
// Pure data only: no three.js, no formulas, no state.
// engine.ts binds these specs to geometry; the island binds them to callouts,
// isolate UI and the a11y part list. The explode *scalar* is never stored
// here — it comes from kin.explodeOf(t) at update time (single source of
// truth: machines/everest/kin.ts).
//
// Part 13 "exitFlag" is the nozzle-exit flange ring (coolant collector) —
// the flag that marks where 111 K methane enters the regen circuit.

export type EverestPartId =
  | 'gimbal'
  | 'loxInlet'
  | 'ch4Inlet'
  | 'oxPowerhead'
  | 'fuelPowerhead'
  | 'valveBlock'
  | 'hotGasDucts'
  | 'injector'
  | 'chamber'
  | 'jacket'
  | 'throat'
  | 'regenNozzle'
  | 'exitFlag';

export type CalloutSide = 'l' | 'r';

export interface EverestPartSpec {
  id: EverestPartId;
  /** Callout text (island renders this >=34px @1080 design space). */
  label: string;
  /** One-line role, used by isolate UI + a11y list. */
  hint: string;
  callout: {
    side: CalloutSide;
    /** Vertical nudge (px @1080) to keep leaders from colliding. */
    dy: number;
    /** 'always' = labelled assembled; 'exploded' = labelled once opened up. */
    tier: 'always' | 'exploded';
  };
  explode: {
    /** Unit-ish direction, normalized in engine.ts. Offset = dir * dist * kin.explodeOf(t). */
    dir: [number, number, number];
    /** Meters of travel at full explode. */
    dist: number;
  };
}

export const EVEREST_PARTS: readonly EverestPartSpec[] = [
  {
    id: 'gimbal',
    label: 'Gimbal · TVC',
    hint: '2-DoF thrust vector, ±5.5° steer',
    callout: { side: 'r', dy: 10, tier: 'always' },
    explode: { dir: [0, 1, 0], dist: 1.35 },
  },
  {
    id: 'loxInlet',
    label: 'LOX inlet',
    hint: 'liquid oxygen feed, 111 K class',
    callout: { side: 'l', dy: -36, tier: 'exploded' },
    explode: { dir: [-0.85, 0.35, 0], dist: 0.95 },
  },
  {
    id: 'ch4Inlet',
    label: 'CH₄ inlet',
    hint: 'liquid methane feed',
    callout: { side: 'r', dy: -36, tier: 'exploded' },
    explode: { dir: [0.85, 0.35, 0], dist: 0.95 },
  },
  {
    id: 'oxPowerhead',
    label: 'Ox powerhead',
    hint: 'LOX pump + ox preburner · 1-DoF spin',
    callout: { side: 'l', dy: 4, tier: 'always' },
    explode: { dir: [-1, 0.05, 0], dist: 1.15 },
  },
  {
    id: 'fuelPowerhead',
    label: 'Fuel powerhead',
    hint: 'CH₄ pump + fuel preburner · 1-DoF spin',
    callout: { side: 'r', dy: 4, tier: 'always' },
    explode: { dir: [1, 0.05, 0], dist: 1.15 },
  },
  {
    id: 'valveBlock',
    label: 'OCV / FCV block',
    hint: 'quarter-turn control valves, 0°→90°',
    callout: { side: 'r', dy: 82, tier: 'exploded' },
    explode: { dir: [0, 0.95, 0.12], dist: 0.85 },
  },
  {
    id: 'hotGasDucts',
    label: 'Hot-gas ducts',
    hint: 'preburner → injector manifolds',
    callout: { side: 'l', dy: 66, tier: 'exploded' },
    explode: { dir: [0, 1, 0], dist: 1.1 },
  },
  {
    id: 'injector',
    label: 'Injector',
    hint: 'ox/fuel orifice face, 64 posts',
    callout: { side: 'r', dy: 46, tier: 'exploded' },
    explode: { dir: [0, 1, 0], dist: 0.45 },
  },
  {
    id: 'chamber',
    label: 'Chamber',
    hint: '3500 K class liner · glow scalar',
    callout: { side: 'l', dy: -26, tier: 'always' },
    explode: { dir: [0, -0.06, 0], dist: 0.25 },
  },
  {
    id: 'jacket',
    label: 'Cooling jacket',
    hint: 'CH₄ regen wrap around the chamber',
    callout: { side: 'l', dy: 56, tier: 'exploded' },
    explode: { dir: [0, 0.1, 1], dist: 0.9 },
  },
  {
    id: 'throat',
    label: 'Throat',
    hint: 'choked section, Ø0.40 m class',
    callout: { side: 'l', dy: -18, tier: 'exploded' },
    explode: { dir: [0, -1, 0], dist: 0.45 },
  },
  {
    id: 'regenNozzle',
    label: 'Regen nozzle',
    hint: 'channel-wall bell, 572 tube passes',
    callout: { side: 'r', dy: -10, tier: 'always' },
    explode: { dir: [0, -1, 0], dist: 1.05 },
  },
  {
    id: 'exitFlag',
    label: 'Exit flange',
    hint: 'nozzle-exit ring · coolant collector',
    callout: { side: 'r', dy: 54, tier: 'exploded' },
    explode: { dir: [0, -1, 0], dist: 1.7 },
  },
] as const;

export const EVEREST_PART_IDS: readonly EverestPartId[] = EVEREST_PARTS.map((p) => p.id);

export const EVEREST_PART_BY_ID = Object.fromEntries(
  EVEREST_PARTS.map((p) => [p.id, p]),
) as Record<EverestPartId, EverestPartSpec>;
