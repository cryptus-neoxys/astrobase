// EVEREST gauge presentation spec — shared by Teardown.astro (SSR values +
// confidence badges via chrome/GaugeStrip) and the client island (live
// hydration from kin.gauges(t), textContent only, per the shell contract).
// Numbers come from machines/everest/kin.ts — never re-derived here.

import type { EverestGauges } from '../../../machines/everest/kin.js';

export type GaugeConfidence = 'confirmed' | 'derived' | 'est.';

export interface EverestGaugeSpec {
  /** kin.ts field this gauge hydrates from. */
  key: keyof EverestGauges;
  label: string;
  unit: string;
  /**
   * Confidence badge, transcribed from kin.ts source comments:
   *   [SRC]/[INV within SRC class] → confirmed/derived, [EST…] → est.
   */
  conf: GaugeConfidence;
  fmt: (v: number) => string;
}

const f0 = (v: number) => (Math.max(v, 0)).toFixed(0);
const f1 = (v: number) => (Math.max(v, 0)).toFixed(1);

export const EVEREST_GAUGES: readonly EverestGaugeSpec[] = [
  { key: 'thrustKN', label: 'Thrust', unit: 'kN', conf: 'derived', fmt: f0 }, // SRC base ÷ linear EST
  { key: 'pcMPa', label: 'Chamber Pc', unit: 'MPa', conf: 'est.', fmt: f1 }, // EST class
  { key: 'exitVel', label: 'Exit velocity', unit: 'm/s', conf: 'derived', fmt: f0 }, // derived SRC
  { key: 'mdotLOX', label: 'ṁ oxidizer', unit: 'kg/s', conf: 'est.', fmt: f1 },
  { key: 'mdotCH4', label: 'ṁ fuel', unit: 'kg/s', conf: 'est.', fmt: f1 },
  { key: 'oxRPM', label: 'Ox pump', unit: 'RPM', conf: 'derived', fmt: f0 }, // INV within SRC class
  { key: 'fuelRPM', label: 'Fuel pump', unit: 'RPM', conf: 'derived', fmt: f0 }, // INV
  { key: 'pumpPowerMW', label: 'Pump power', unit: 'MW', conf: 'est.', fmt: f1 },
  { key: 'preburnerOxK', label: 'Preburner ox', unit: 'K', conf: 'est.', fmt: f0 },
  { key: 'preburnerFuelK', label: 'Preburner fuel', unit: 'K', conf: 'est.', fmt: f0 },
  { key: 'chamberK', label: 'Chamber wall', unit: 'K', conf: 'est.', fmt: f0 },
  { key: 'coolantOutK', label: 'Coolant out', unit: 'K', conf: 'est.', fmt: f0 }, // in 111 K SRC
  { key: 'valveDeg', label: 'OCV / FCV', unit: 'deg', conf: 'derived', fmt: f0 }, // INV
] as const;
