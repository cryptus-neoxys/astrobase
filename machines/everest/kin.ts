// EVEREST canonical input — throttle t in [0, 1.10]. (Troop B §4)
// Every gauge + pose is a pure function of t. No three.js here.
export const T_MIN = 0;
export const T_MAX = 1.1;
export const T_RATED_MAX = 1.0;

export type ThrottleState =
  | 'PARK' | 'OPENUP' | 'TOUR' | 'SEAL' | 'BURN' | 'OVERDRIVE';

export function bandOf(t: number): ThrottleState {
  if (t < 0.1) return 'PARK';
  if (t < 0.25) return 'OPENUP';
  if (t < 0.45) return 'TOUR';
  if (t < 0.5) return 'SEAL';
  if (t <= 1.0) return 'BURN';
  return 'OVERDRIVE';
}

/** Explode offset is a FUNCTION of t, never a second input. */
export function explodeOf(t: number): number {
  if (t < 0.1) return 0;
  if (t < 0.25) return (t - 0.1) / 0.15;
  if (t < 0.45) return 1;
  if (t < 0.5) return 1 - (t - 0.45) / 0.05;
  return 0;
}

const G0 = 9.80665;
const ISP_S = 340; // [SRC] ~340s
const O_F = 3.5; // [EST] mixture ratio (Raptor 3.6 REF)

export interface EverestGauges {
  thrustKN: number; // [SRC base ÷ linear EST]
  exitVel: number; // [derived SRC]
  mdotTotal: number; // [EST]
  mdotLOX: number; // [EST]
  mdotCH4: number; // [EST]
  pcMPa: number; // [EST class]
  oxRPM: number; // [INV within SRC class]
  fuelRPM: number; // [INV]
  pumpPowerMW: number; // [EST]
  preburnerOxK: number; // [EST]
  preburnerFuelK: number; // [EST]
  chamberK: number; // [EST]
  coolantOutK: number; // [EST out; in 111K SRC]
  valveDeg: number; // [INV]
  confidence: 'confirmed' | 'derived' | 'est';
}

export function gauges(t: number): EverestGauges {
  const thrustKN = 800 * t;
  const exitVel = ISP_S * G0;
  const mdotTotal = 240 * t;
  const mdotLOX = (mdotTotal * O_F) / (O_F + 1);
  const mdotCH4 = mdotTotal / (O_F + 1);
  const pcMPa = 28 * t;
  const spool = Math.pow(Math.max(t, 0), 0.7);
  return {
    thrustKN,
    exitVel,
    mdotTotal,
    mdotLOX,
    mdotCH4,
    pcMPa,
    oxRPM: 20000 * spool,
    fuelRPM: 26000 * spool,
    pumpPowerMW: 12 * Math.pow(Math.max(t, 0), 2.2),
    preburnerOxK: 700 * (0.6 + 0.4 * t),
    preburnerFuelK: 850 * (0.6 + 0.4 * t),
    chamberK: 3500 * Math.min(Math.max(t, 0), 1),
    coolantOutK: 111 + (640 - 111) * Math.min(Math.max(t, 0), 1.1),
    valveDeg: 90 * Math.min(Math.max(t, 0), 1),
    confidence: 'est',
  };
}
