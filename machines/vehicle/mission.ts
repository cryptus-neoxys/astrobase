// Vehicle canonical input — mission clock t in [0, 500]s, u = t/500. (Troop C §4)
// Notional profile off Falcon-9 ladder; only 800kN/4m/8t/3t hard. No three.js.
export const T_END = 500;

export type VehicleEvent =
  | 'LIFTOFF' | 'MAXQ' | 'MECO' | 'SEP' | 'FAIRING'
  | 'BOOSTBACK' | 'APOGEE' | 'ENTRY' | 'LANDING' | 'TOUCHDOWN' | 'SECO';

export function eventAt(t: number): VehicleEvent {
  if (t < 70) return 'LIFTOFF';
  if (t < 150) return 'MAXQ';
  if (t < 158) return 'MECO';
  if (t < 210) return 'SEP';
  if (t < 260) return 'FAIRING';
  if (t < 280) return 'BOOSTBACK';
  if (t < 370) return 'APOGEE';
  if (t < 450) return 'ENTRY';
  if (t < 495) return 'LANDING';
  if (t < 500) return 'TOUCHDOWN';
  return 'SECO';
}

export interface VehicleGauges {
  u: number;
  event: VehicleEvent;
  boosterProp: number; // 1..0.06
  upperProp: number; // 1..0.02
  enginesLitBooster: number;
  upperLit: boolean;
}

export function vehicleGauges(t: number): VehicleGauges {
  const u = Math.min(Math.max(t / T_END, 0), 1);
  const event = eventAt(t);
  const boosterProp = Math.max(0.06, 1 - 0.94 * Math.min(t / 495, 1));
  const upperProp = t < 166 ? 1 : Math.max(0.02, 1 - 0.98 * ((t - 166) / 334));
  const enginesLitBooster =
    t < 158 ? 4 : event === 'BOOSTBACK' ? 3 : event === 'LANDING' ? 1 : event === 'TOUCHDOWN' || t >= 495 ? 0 : 0;
  return { u, event, boosterProp, upperProp, enginesLitBooster, upperLit: t >= 166 && t < 500 };
}
