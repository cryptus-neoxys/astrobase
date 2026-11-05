// stack.ts — VEHICLE STACK machine (Troop C §1). Code-built geometry only — no GLB.
//
// Scale anchor: Ø 4 m. Height is parametric (default 68 m, F9-ratio partition).
// SINGLE SOURCE for time: mission.ts owns t ∈ [0,500] — eventAt()/vehicleGauges()
// are read, never re-derived. updateStack(group, t) is PURE of t: every pose,
// deploy, liquid level and puff is f(t), so scrubbing backwards is free.
//
// FOURTEEN parts per Troop C:
//   01 fairing half port   (slide + rotate + fade)    07 interstage (release)
//   02 fairing half stbd   (slide + rotate + fade)    08 booster tank A (LOX • liquid shader)
//   03 payload adapter ring                (09→) 09 booster tank B (fuel • liquid shader)
//   04 upper EVEREST engine (gimbal)        10 4× gimbal cluster — 1 master + 3 followers
//   05 upper tank A (LOX • liquid shader)   11 grid fins — ARTIST_FILL, toggleable, default OFF
//   06 upper tank B (fuel • liquid shader)  12 landing legs — ARTIST_FILL, default ON
//   13 RCS puff rings (upper + booster)     14 mount clamps + hold-down ring
//
// SPECULATIVE hardware lives behind ARTIST_FILL: legs on by default, grid fins
// are an artist toggle. Film/island consumers pass flags via buildStack().

import * as THREE from 'three';
import { vehicleGauges } from './mission';
import { eventWindow, ramp, trap, clamp01, windowSpan } from './kin';

// ----------------------------------------------------------------- palette --
// Machine-teardown palette tuned to the shell tokens (--amber accent, dark stage).
const HULL = 0x535b66;
const HULL_DARK = 0x2e343c;
const STEEL = 0x99a3ad;
const AMBER = 0xffb829;
const LOX_TINT = 0x9fd8ff;
const FUEL_TINT = 0xffb829;

// ------------------------------------------------------------- feature flag --
/** SPECULATIVE artist-fill hardware. Legs default ON; grid fins default OFF. */
export const ARTIST_FILL = {
  legs: true,
  gridFins: false,
} as const;

export type ArtistFill = { legs?: boolean; gridFins?: boolean };

export interface StackOptions {
  /** Stack diameter in metres. Anchor: 4 m. */
  diameter: number;
  /** Stack total height in metres — parametric, partitions by ratio. */
  height: number;
  artistFill?: ArtistFill;
}

export interface TankUniforms {
  uFill: THREE.IUniform<number>;
  uSlosh: THREE.IUniform<number>;
  uTime: THREE.IUniform<number>;
  uTankH: THREE.IUniform<number>;
  uTint: THREE.IUniform<THREE.Color>;
  uDeep: THREE.IUniform<THREE.Color>;
}

export interface StackParts {
  fairingPort: THREE.Mesh; // 01
  fairingStbd: THREE.Mesh; // 02
  adapter: THREE.Mesh; // 03
  upperEngine: THREE.Group; // 04
  upperNozzleGimbal: THREE.Group; // 04 gimbal pivot
  upperTankLox: THREE.Mesh; // 05
  upperTankFuel: THREE.Mesh; // 06
  interstage: THREE.Mesh; // 07
  boosterTankLox: THREE.Mesh; // 08
  boosterTankFuel: THREE.Mesh; // 09
  engines: THREE.InstancedMesh; // 10 — idx 0 master (center) + 1..3 followers (ring)
  gridFins: THREE.InstancedMesh | null; // 11 (null when artist flag off)
  legs: THREE.InstancedMesh | null; // 12 (null when artist flag off)
  rcsUpper: THREE.InstancedMesh; // 13
  rcsBooster: THREE.InstancedMesh; // 13
  clamps: THREE.Group; // 14 (child[0] = 4-instance arms)
}

export interface StackPlumes {
  booster: THREE.Mesh[]; // idx 0 = master (center), 1..3 = followers (ring)
  upper: THREE.Mesh;
}

export interface VehicleStack {
  roots: {
    vehicle: THREE.Group; // world root (pad ground at y = 0)
    booster: THREE.Group; // attitude root, pivot at booster CG
    upper: THREE.Group; // attitude root, pivot at upper CG
    environment: THREE.Group; // pad slab + range grid (not one of the 14)
    clamps: THREE.Group; // part 14 — pad-level world group
  };
  parts: StackParts;
  plumes: StackPlumes;
  liquid: { uniforms: Record<'upperLox' | 'upperFuel' | 'boosterLox' | 'boosterFuel', TankUniforms> };
  flags: Required<ArtistFill>;
  /** Metre reads for cameras/anchoring. */
  dims: {
    diameter: number;
    height: number;
    /** Total stack height (metres) — same scale as `height`, kept for H-fraction math. */
    H: number;
    R: number;
    boosterH: number;
    interH: number;
    upperH: number;
    fairingH: number;
    boosterCG: number;
    upperCG: number;
    upperBase: number;
  };
  /** Frame-fresh overrides for gimbal amplitude + tank slosh. Pure of args. */
  applyThrottle(thrBooster: number, thrUpper: number): void;
  dispose(): void;
  /** internal — written by buildStack so updateStack stays position-fresh */
  _thrB: number;
  _thrU: number;
  _fairBaseY: number;
  _interBaseY: number;
}

// ----------------------------------------------------------------- helpers --
const d2r = Math.PI / 180;

/** Strip UVs, drop indices, re-derive normals — uniform format for merging. */
function nonIdx(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src;
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}

/** Naive non-indexed merge (position + normal) — enough for our part counts. */
function merge(...parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const attrs = ['position', 'normal'] as const;
  let total = 0;
  for (const p of parts) total += p.getAttribute('position').count;
  const merged = new THREE.BufferGeometry();
  for (const name of attrs) {
    const itemSize = parts[0].getAttribute(name).itemSize;
    const arr = new Float32Array(total * itemSize);
    let off = 0;
    for (const p of parts) {
      const a = p.getAttribute(name);
      arr.set(a.array as Float32Array, off);
      off += a.array.length;
    }
    merged.setAttribute(name, new THREE.BufferAttribute(arr, itemSize));
  }
  return merged;
}

const metalMat = (color: number, metal = 0.88, rough = 0.38) =>
  new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: rough });

// ------------------------------------------------- sub-geometry constructions --
function buildClusterEngineGe(): THREE.BufferGeometry {
  const torso = nonIdx(new THREE.CylinderGeometry(0.34, 0.4, 0.66, 14));
  torso.translate(0, 0.9, 0);
  const dome = nonIdx(new THREE.SphereGeometry(0.42, 14, 8));
  dome.translate(0, 1.28, 0);
  const nozzle = nonIdx(new THREE.CylinderGeometry(0.42, 0.7, 2.5, 16, 1, true)); // narrow top → wide exit
  nozzle.translate(0, -1.25, 0);
  const ring = nonIdx(new THREE.TorusGeometry(0.4, 0.07, 8, 16));
  ring.rotateX(Math.PI / 2);
  ring.translate(0, 0.62, 0);
  const merged = merge(torso, dome, nozzle, ring);
  for (const g of [torso, dome, nozzle, ring]) g.dispose();
  return merged;
}

function buildUpperEngineGe(): THREE.BufferGeometry {
  const torso = nonIdx(new THREE.CylinderGeometry(0.3, 0.34, 0.6, 14));
  torso.translate(0, 1.35, 0);
  const dome = nonIdx(new THREE.SphereGeometry(0.36, 14, 8));
  dome.translate(0, 1.68, 0);
  const nozzle = nonIdx(new THREE.CylinderGeometry(0.36, 0.78, 2.9, 18, 1, true));
  nozzle.translate(0, -1.5, 0);
  const merged = merge(torso, dome, nozzle);
  for (const g of [torso, dome, nozzle]) g.dispose();
  return merged;
}

function buildFairingHalfGe(fairingH: number, sign: 1 | -1): THREE.BufferGeometry {
  const FR = 2.35;
  const cylH = fairingH * 0.62;
  const coneH = fairingH * 0.42;
  const thetaStart = sign > 0 ? -Math.PI / 2 : Math.PI / 2;
  const wall = nonIdx(new THREE.CylinderGeometry(FR, FR, cylH, 22, 1, true, thetaStart, Math.PI));
  wall.translate(0, cylH / 2, 0);
  const nose = nonIdx(new THREE.ConeGeometry(FR, coneH, 22, 1, true, thetaStart, Math.PI));
  nose.translate(0, cylH + coneH / 2, 0);
  const baseSkirt = nonIdx(new THREE.RingGeometry(FR * 0.72, FR, 22, 1, thetaStart, Math.PI));
  baseSkirt.rotateX(Math.PI / 2);
  baseSkirt.translate(0, -cylH / 2, 0);
  const merged = merge(wall, nose, baseSkirt);
  for (const g of [wall, nose, baseSkirt]) g.dispose();
  return merged;
}

function buildFinLatticeGe(): THREE.BufferGeometry {
  const fw = 1.5, fh = 1.05, ft = 0.09;
  const slats: THREE.BufferGeometry[] = [];
  const box = (w: number, h: number, t: number, dx: number, dy: number) => {
    const b = nonIdx(new THREE.BoxGeometry(w, h, t));
    b.translate(dx, dy, 0);
    slats.push(b);
  };
  box(fw, 0.075, ft, 0, fh / 2);
  box(fw, 0.075, ft, 0, -fh / 2);
  box(0.075, fh, ft, -fw / 2, 0);
  box(0.075, fh, ft, fw / 2, 0);
  const cols = 5, rows = 3;
  for (let c = 0; c < cols; c++) box(0.055, fh - 0.14, ft * 0.9, -fw / 2 + ((c + 1) * fw) / (cols + 1), 0);
  for (let r = 0; r < rows; r++) box(fw - 0.12, 0.05, ft * 0.9, 0, -fh / 2 + ((r + 1) * fh) / (rows + 1));
  const merged = merge(...slats);
  for (const s of slats) s.dispose();
  return merged;
}

/** Leg limb origin at hinge, extends -Y ~20.5 m (tuned for H=68 stow/deploy). */
function buildLegGe(H: number): THREE.BufferGeometry {
  const L = 0.302 * H; // strut length so stowed feet reach the interstage line
  const strut = nonIdx(new THREE.CylinderGeometry(0.2, 0.26, L, 10));
  strut.translate(0, -L / 2, 0);
  const ram = nonIdx(new THREE.CylinderGeometry(0.13, 0.13, L * 0.68, 8));
  ram.translate(0.42, -L * 0.42, 0);
  const foot = nonIdx(new THREE.CylinderGeometry(0.52, 0.62, 0.36, 12));
  foot.translate(0, -L + 0.42, 0);
  const merged = merge(strut, ram, foot);
  for (const g of [strut, ram, foot]) g.dispose();
  return merged;
}

function buildRcsGe(): THREE.BufferGeometry {
  const boss = nonIdx(new THREE.CylinderGeometry(0.1, 0.14, 0.3, 8));
  boss.rotateX(Math.PI / 2); // axis → +Z
  const horn = nonIdx(new THREE.ConeGeometry(0.16, 0.5, 8, 1, true));
  horn.rotateX(Math.PI / 2); // axis → +Z
  horn.translate(0, 0, 0.38);
  const merged = merge(boss, horn);
  boss.dispose();
  horn.dispose();
  return merged;
}

function buildClampArmGe(): THREE.BufferGeometry {
  const spine = nonIdx(new THREE.BoxGeometry(0.34, 1.5, 0.42));
  spine.translate(0.18, 0.75, 0);
  const grip = nonIdx(new THREE.BoxGeometry(0.5, 0.5, 0.28));
  grip.translate(-0.06, 1.62, 0);
  const merged = merge(spine, grip);
  spine.dispose();
  grip.dispose();
  return merged;
}

// ------------------------------------------------------------ liquid shader --
function liquidMaterial(tint: number, deep: number, tankH: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uFill: { value: 1 },
      uSlosh: { value: 0.12 },
      uTime: { value: 0 },
      uTankH: { value: tankH },
      uTint: { value: new THREE.Color(tint) },
      uDeep: { value: new THREE.Color(deep) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vPos;
      varying vec3 vNorm;
      varying vec3 vView;
      void main() {
        vPos = position;
        vNorm = normal;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vView = -mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uFill;
      uniform float uSlosh;
      uniform float uTime;
      uniform float uTankH;
      uniform vec3 uTint;
      uniform vec3 uDeep;
      varying vec3 vPos;
      varying vec3 vNorm;
      varying vec3 vView;
      void main() {
        float h = clamp(vPos.y / uTankH + 0.5, 0.0, 1.0); // 0 bottom → 1 top
        float wave = (sin(vPos.x * 1.3 + uTime * 2.1) + sin(vPos.z * 1.7 - uTime * 1.7)) * 0.5;
        float surface = mix(0.02, 0.985, uFill) + wave * uSlosh * 0.06;
        if (h > surface) discard;
        float depth = smoothstep(0.0, surface, h);
        vec3 col = mix(uDeep * 0.55, uDeep, depth);
        float crest = 1.0 - smoothstep(0.0, 0.06, surface - h);
        col = mix(col, uTint, crest * 0.75);
        float fres = pow(1.0 - abs(dot(normalize(vNorm), normalize(vView))), 2.0);
        col += uTint * fres * 0.3;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

function plumeMesh(color: number, radius: number, len: number): THREE.Mesh {
  const geo = new THREE.ConeGeometry(radius, len, 18, 1, true);
  geo.translate(0, -len / 2, 0); // origin at apex (engine exit), spreads downward
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 6;
  mesh.visible = false;
  return mesh;
}

// -------------------------------------------------------------------- build --
export function buildStack(opts?: Partial<StackOptions>): VehicleStack {
  const diameter = opts?.diameter ?? 4;
  const height = opts?.height ?? 68;
  const flags: Required<ArtistFill> = { ...ARTIST_FILL, ...(opts?.artistFill ?? {}) } as Required<ArtistFill>;
  const R = diameter / 2;
  const H = height;

  const boosterH = 0.585 * H;
  const interH = 0.04 * H;
  const upperH = 0.195 * H;
  const fairingH = 0.16 * H;
  const upperBase = boosterH + interH;
  const boosterCG = boosterH * 0.5;
  const upperCG = upperBase + upperH * 0.5;

  const root = new THREE.Group();
  const environment = new THREE.Group();
  const clamps = new THREE.Group();
  const boosterBody = new THREE.Group();
  const upperBody = new THREE.Group();
  boosterBody.position.y = boosterCG;
  upperBody.position.y = upperCG;
  root.add(environment, clamps, boosterBody, upperBody);

  const parts = {} as StackParts;
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => { geos.push(g); return g; };
  const trackMat = <T extends THREE.Material>(m: T): T => { mats.push(m); return m; };

  // -- pad environment (range grounding — not one of the 14) ------------------
  {
    const slab = new THREE.Mesh(track(new THREE.CylinderGeometry(30, 32, 0.6, 40)), trackMat(new THREE.MeshStandardMaterial({ color: 0x181c22, metalness: 0.4, roughness: 0.9 })));
    slab.position.y = -0.3;
    environment.add(slab);
    const grid = new THREE.GridHelper(150, 60, 0x2a313a, 0x1a2028);
    geos.push(grid.geometry);
    mats.push(grid.material as THREE.Material);
    environment.add(grid);
    const ring = new THREE.Mesh(track(new THREE.TorusGeometry(9, 0.18, 8, 48)), trackMat(new THREE.MeshBasicMaterial({ color: 0x37505e })));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.02;
    environment.add(ring);
  }

  // -- part 14: mount clamps + hold-down ring (pad level) ---------------------
  {
    const hold = new THREE.Mesh(track(new THREE.TorusGeometry(R + 0.12, 0.16, 10, 40)), trackMat(metalMat(STEEL, 0.8, 0.5)));
    hold.rotation.x = Math.PI / 2;
    hold.position.y = 0.06;
    clamps.add(hold);
    const arms = new THREE.InstancedMesh(track(buildClampArmGe()), trackMat(metalMat(HULL_DARK, 0.85, 0.42)), 4);
    arms.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    clamps.add(arms);
    parts.clamps = clamps;
  }

  // -- parts 08/09: booster tanks (liquid shader + translucent hull) ----------
  const boosterLoxMat = trackMat(liquidMaterial(LOX_TINT, LOX_TINT, 0.26 * H));
  const boosterFuelMat = trackMat(liquidMaterial(FUEL_TINT, FUEL_TINT, 0.26 * H));
  {
    const loxLiquid = new THREE.Mesh(track(new THREE.CylinderGeometry(R * 0.97, R * 0.97, 0.26 * H, 28)), boosterLoxMat);
    loxLiquid.position.y = 0.17 * H - boosterCG; // vehicle 0.04H..0.30H
    const fuelLiquid = new THREE.Mesh(track(new THREE.CylinderGeometry(R * 0.97, R * 0.97, 0.26 * H, 28)), boosterFuelMat);
    fuelLiquid.position.y = 0.44 * H - boosterCG; // vehicle 0.31H..0.57H
    const hullLox = new THREE.Mesh(track(new THREE.CylinderGeometry(R, R, 0.27 * H, 28, 1, true)), trackMat(new THREE.MeshStandardMaterial({ color: HULL, metalness: 0.85, roughness: 0.4, transparent: true, opacity: 0.42, depthWrite: false })));
    hullLox.position.copy(loxLiquid.position);
    const hullFuel = new THREE.Mesh(track(new THREE.CylinderGeometry(R, R, 0.27 * H, 28, 1, true)), trackMat(new THREE.MeshStandardMaterial({ color: HULL, metalness: 0.85, roughness: 0.4, transparent: true, opacity: 0.42, depthWrite: false })));
    hullFuel.position.copy(fuelLiquid.position);
    const bandGe = track(new THREE.TorusGeometry(R + 0.03, 0.05, 8, 32));
    const bandAMat = trackMat(metalMat(AMBER, 0.5, 0.5));
    const bandA = new THREE.Mesh(bandGe, bandAMat);
    bandA.rotation.x = Math.PI / 2;
    bandA.position.y = 0.305 * H - boosterCG;
    const bandB = new THREE.Mesh(bandGe, bandMatClone(bandAMat));
    bandB.rotation.x = Math.PI / 2;
    bandB.position.y = 0.585 * H - boosterCG;
    boosterBody.add(loxLiquid, fuelLiquid, hullLox, hullFuel, bandA, bandB);
    parts.boosterTankLox = loxLiquid;
    parts.boosterTankFuel = fuelLiquid;
  }

  // -- part 07: interstage (stays with booster; releases+fades at SEP) --------
  const interstageMat = trackMat(new THREE.MeshStandardMaterial({ color: HULL_DARK, metalness: 0.9, roughness: 0.35, transparent: true, opacity: 1 }));
  {
    const interstage = new THREE.Mesh(track(new THREE.CylinderGeometry(R + 0.04, R, interH, 30, 1, true)), interstageMat);
    interstage.position.y = boosterH + interH / 2 - boosterCG;
    boosterBody.add(interstage);
    parts.interstage = interstage;
  }

  // -- part 10: 4× gimbal cluster (master idx 0 + followers ring) -------------
  {
    const engines = new THREE.InstancedMesh(track(buildClusterEngineGe()), trackMat(metalMat(STEEL, 0.92, 0.34)), 4);
    engines.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    engines.position.y = 0.038 * H - 0.1 - boosterCG; // mount plane just above the pad
    boosterBody.add(engines);
    parts.engines = engines;
  }

  // -- parts 01/02: fairing halves (upper-body children) ---------------------
  const fairMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xe8ecf1, metalness: 0.4, roughness: 0.5,
    transparent: true, opacity: 1, side: THREE.DoubleSide, depthWrite: false,
  }));
  {
    const port = new THREE.Mesh(track(buildFairingHalfGe(fairingH, 1)), fairMat);
    const stbd = new THREE.Mesh(track(buildFairingHalfGe(fairingH, -1)), fairMat);
    const baseY = upperBase + upperH + 0.02 * H - upperCG;
    port.position.y = baseY + fairingH / 2;
    stbd.position.y = port.position.y;
    upperBody.add(port, stbd);
    parts.fairingPort = port;
    parts.fairingStbd = stbd;
  }

  // -- part 03: payload adapter ring ------------------------------------------
  {
    const adapter = new THREE.Mesh(track(new THREE.CylinderGeometry(R * 0.8, R * 0.86, 0.055 * H, 24, 1, true)), trackMat(metalMat(HULL, 0.7, 0.5)));
    adapter.position.y = upperBase + upperH + 0.02 * H - upperCG;
    upperBody.add(adapter);
    parts.adapter = adapter;
  }

  // -- parts 05/06: upper tanks ----------------------------------------------
  let upperLoxMat: THREE.ShaderMaterial;
  let upperFuelMat: THREE.ShaderMaterial;
  {
    upperLoxMat = trackMat(liquidMaterial(LOX_TINT, LOX_TINT, 0.105 * H));
    upperFuelMat = trackMat(liquidMaterial(FUEL_TINT, FUEL_TINT, 0.085 * H));
    const lox = new THREE.Mesh(track(new THREE.CylinderGeometry(R * 0.81, R * 0.81, 0.105 * H, 26)), upperLoxMat);
    lox.position.y = upperBase + 0.065 * H - upperCG;
    const fuel = new THREE.Mesh(track(new THREE.CylinderGeometry(R * 0.81, R * 0.81, 0.085 * H, 26)), upperFuelMat);
    fuel.position.y = upperBase + 0.165 * H - upperCG;
    const hullLox = new THREE.Mesh(track(new THREE.CylinderGeometry(R * 0.86, R * 0.86, 0.11 * H, 26, 1, true)), trackMat(new THREE.MeshStandardMaterial({ color: HULL, metalness: 0.85, roughness: 0.4, transparent: true, opacity: 0.42, depthWrite: false })));
    hullLox.position.copy(lox.position);
    const hullFuel = new THREE.Mesh(track(new THREE.CylinderGeometry(R * 0.86, R * 0.86, 0.09 * H, 26, 1, true)), trackMat(new THREE.MeshStandardMaterial({ color: HULL, metalness: 0.85, roughness: 0.4, transparent: true, opacity: 0.42, depthWrite: false })));
    hullFuel.position.copy(fuel.position);
    upperBody.add(lox, fuel, hullLox, hullFuel);
    parts.upperTankLox = lox;
    parts.upperTankFuel = fuel;
  }

  // -- part 04: upper EVEREST engine (gimbal pivot) --------------------------
  {
    const gimbal = new THREE.Group();
    const nozzle = new THREE.Mesh(track(buildUpperEngineGe()), trackMat(metalMat(STEEL, 0.92, 0.34)));
    gimbal.add(nozzle);
    gimbal.position.y = upperBase - upperCG - upperH * 0.06;
    upperBody.add(gimbal);
    parts.upperEngine = gimbal;
    parts.upperNozzleGimbal = gimbal;
  }

  // -- part 13: RCS rings (upper under adapter skirt + booster top) ----------
  {
    const rcsGe = track(buildRcsGe());
    const rcsMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xcfe4ff }));
    const upperRcs = new THREE.InstancedMesh(rcsGe, rcsMat, 4);
    upperRcs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    upperBody.add(upperRcs);
    const boosterRcs = new THREE.InstancedMesh(rcsGe, trackMat(new THREE.MeshBasicMaterial({ color: 0xcfe4ff })), 4);
    boosterRcs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    boosterBody.add(boosterRcs);
    parts.rcsUpper = upperRcs;
    parts.rcsBooster = boosterRcs;
  }

  // -- part 11: grid fins (ARTIST_FILL toggle — built only when on) ----------
  if (flags.gridFins) {
    const fins = new THREE.InstancedMesh(track(buildFinLatticeGe()), trackMat(metalMat(HULL_DARK, 0.8, 0.45)), 4);
    fins.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    boosterBody.add(fins);
    parts.gridFins = fins;
  } else {
    parts.gridFins = null;
  }

  // -- part 12: landing legs (ARTIST_FILL default ON) ------------------------
  if (flags.legs) {
    const legs = new THREE.InstancedMesh(track(buildLegGe(H)), trackMat(metalMat(HULL_DARK, 0.8, 0.42)), 4);
    legs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    boosterBody.add(legs);
    parts.legs = legs;
  } else {
    parts.legs = null;
  }

  // -- plumes (additive; recovery decides transforms/count) ------------------
  const plumes: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const p = plumeMesh(i === 0 ? 0xffc98a : 0xff9d4d, 0.42, 7);
    const ringAngle = (i / 4) * Math.PI * 2;
    p.position.set(i === 0 ? 0 : 1.05 * Math.cos(ringAngle), 0.038 * H - 0.1 - boosterCG - 2.55, i === 0 ? 0 : 1.05 * Math.sin(ringAngle));
    plumes.push(p);
    boosterBody.add(p);
  }
  const upperPlume = plumeMesh(0xbfe0ff, 0.5, 8);
  upperPlume.position.set(0, upperBase - upperCG - upperH * 0.06 - 3.0, 0);
  upperBody.add(upperPlume);

  // -- assemble the handle + internal anchors ---------------------------------
  const stack: VehicleStack = {
    roots: { vehicle: root, booster: boosterBody, upper: upperBody, environment, clamps },
    parts,
    plumes: { booster: plumes, upper: upperPlume },
    liquid: {
      uniforms: {
        upperLox: upperLoxMat.uniforms as unknown as TankUniforms,
        upperFuel: upperFuelMat.uniforms as unknown as TankUniforms,
        boosterLox: boosterLoxMat.uniforms as unknown as TankUniforms,
        boosterFuel: boosterFuelMat.uniforms as unknown as TankUniforms,
      },
    },
    flags,
    dims: { diameter, height, H, R, boosterH, interH, upperH, fairingH, boosterCG, upperCG, upperBase },
    applyThrottle(thrBooster: number, thrUpper: number) {
      stack._thrB = thrBooster;
      stack._thrU = thrUpper;
    },
    dispose() {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    },
    _thrB: 0,
    _thrU: 0,
    _fairBaseY: 0,
    _interBaseY: 0,
  };
  // memoized base anchors so updateStack can write positions absolutely
  stack._fairBaseY = parts.fairingPort.position.y;
  stack._interBaseY = parts.interstage.position.y;

  root.userData.vehicleStack = stack;
  updateStack(root, 0); // T=0 pose painted synchronously — first sight is correct
  return stack;
}

function bandMatClone(m: THREE.Material): THREE.Material {
  const c = (m as THREE.MeshStandardMaterial).clone();
  return c;
}

// ------------------------------------------------------------------- update --
// Deploy windows scan from mission.ts via windowSpan() — no duplicated ladder.
const SEP_W = windowSpan('SEP');       // 158..210
const ENTRY_W = windowSpan('ENTRY');   // 370..450
const LND_W = windowSpan('LANDING');   // 450..495
const TD_W = windowSpan('TOUCHDOWN');  // 495..500

/** Fade-tail for scrub-safe released parts: 1 → 0 across [a..b]. */
const fadeAfter = (t: number, a: number, b: number) => 1 - ramp(t, a, b);

const M4 = new THREE.Matrix4();
const V3 = new THREE.Vector3();
const V3B = new THREE.Vector3();
const QZ = new THREE.Quaternion();
const QY = new THREE.Quaternion();
const QX = new THREE.Quaternion();

/**
 * PURE update of the stack pose at mission time t. Reads gauges + windows from
 * mission.ts; throttle detail arrives frame-fresh via applyThrottle (recovery).
 */
export function updateStack(group: THREE.Group, t: number): void {
  const stack = group.userData.vehicleStack as VehicleStack | undefined;
  if (!stack) throw new Error('updateStack: group has no vehicleStack — call buildStack() first.');
  const g = vehicleGauges(t);
  const { parts, dims, plumes, flags, liquid } = stack;
  const { R, H, boosterCG } = dims;

  // -- 01/02: fairing halves — slide + rotate out, then fade (scrub-safe) -----
  {
    const open = ramp(t, SEP_W.t1 - 6, SEP_W.t1 + 4); // 204..214
    const fade = fadeAfter(t, SEP_W.t1 + 4, SEP_W.t1 + 14);
    for (const [half, sign] of [
      [parts.fairingPort, 1],
      [parts.fairingStbd, -1],
    ] as const) {
      half.position.set(sign * 1.85 * R * open, stack._fairBaseY + 1.4 * open, 0);
      half.rotation.set(0, sign * 0.35 * open, sign * 0.55 * open);
      (half.material as THREE.MeshStandardMaterial).opacity = fade;
      half.visible = fade > 0.01;
    }
  }

  // -- 07: interstage release — slide down-bore + fade along the axis --------
  {
    const q = ramp(t, SEP_W.t0, SEP_W.t0 + 18); // 158..176
    const fade = fadeAfter(t, SEP_W.t0 + 10, SEP_W.t0 + 34);
    parts.interstage.position.set(0, stack._interBaseY - 2.1 * R * q, 0);
    parts.interstage.rotation.z = 0.12 * q;
    (parts.interstage.material as THREE.MeshStandardMaterial).opacity = fade;
    parts.interstage.visible = fade > 0.01;
  }

  // -- 04: stage-2 EVEREST gimbal — throttle-trim sweep while stage 2 burns --
  {
    const thr = stack._thrU;
    parts.upperNozzleGimbal.rotation.z = thr * 4.5 * d2r * Math.sin(t * 0.83);
    parts.upperNozzleGimbal.rotation.x = thr * 2.2 * d2r * Math.sin(t * 0.61 + 1.1);
  }

  // -- 10: cluster gimbal — master leads, followers follow at reduced angle --
  {
    const amp = stack._thrB * 6; // degrees
    const masterSwing = amp * Math.sin(t * 0.55);
    for (let i = 0; i < 4; i++) {
      const th = (i / 4) * Math.PI * 2;
      const swing = i === 0 ? masterSwing : masterSwing * 0.72 * Math.cos(th * 0.9);
      const pitch = i === 0 ? 0 : amp * 0.72 * Math.sin(t * 0.55 + th) * 0.6;
      QZ.setFromAxisAngle(V3.set(0, 0, 1), swing * d2r);
      QX.setFromAxisAngle(V3B.set(1, 0, 0), pitch * d2r);
      const q = QZ.multiply(QX); // reuses QZ; QX untouched after
      const px = i === 0 ? 0 : 1.05 * Math.cos(th);
      const pz = i === 0 ? 0 : 1.05 * Math.sin(th);
      M4.compose(V3.set(px, i === 0 ? 0 : 0.05, pz), q, V3B.set(1, 1, 1));
      parts.engines.setMatrixAt(i, M4);
    }
    parts.engines.instanceMatrix.needsUpdate = true;
  }

  // -- 05/06/08/09: liquid-level shaders — fill = vehicleGauges(); t = clock --
  {
    const u = liquid.uniforms;
    u.boosterLox.uFill.value = g.boosterProp;
    u.boosterFuel.uFill.value = g.boosterProp;
    u.upperLox.uFill.value = g.upperProp;
    u.upperFuel.uFill.value = g.upperProp;
    const slosh = 0.12 + stack._thrB * 0.8 + stack._thrU * 0.5;
    u.boosterLox.uSlosh.value = slosh;
    u.boosterFuel.uSlosh.value = slosh;
    u.upperLox.uSlosh.value = slosh;
    u.upperFuel.uSlosh.value = slosh;
    for (const uni of [u.upperLox, u.upperFuel, u.boosterLox, u.boosterFuel]) uni.uTime.value = t;
  }

  // -- 13: RCS puffs — envelopes from event windows (pure f(t)) --------------
  setRcsEnvelopes(t, parts.rcsUpper, dims.upperH * 0.5 - 0.8, 1.62, 'upper');
  setRcsEnvelopes(t, parts.rcsBooster, dims.boosterH - 1.1 - boosterCG, R * 1.02, 'booster');

  // -- 11: grid fins — stowed on ascent; deploy just inside ENTRY (speculative)
  if (stack.flags.gridFins && parts.gridFins) {
    const deploy = ramp(t, ENTRY_W.t0 + 12, ENTRY_W.t0 + 32);
    const angle = (8 + 90 * deploy) * d2r; // flush tilt → perpendicular bite
    const topY = dims.boosterH - 0.06 * H - boosterCG;
    for (let i = 0; i < 4; i++) {
      const th = (i / 4) * Math.PI * 2 + Math.PI / 4;
      QY.setFromAxisAngle(V3.set(0, 1, 0), th);
      QX.setFromAxisAngle(V3B.set(1, 0, 0), angle);
      M4.compose(V3.set(Math.cos(th) * (R + 0.28), topY, Math.sin(th) * (R + 0.28)), QY.multiply(QX), V3B.set(1, 1, 1));
      parts.gridFins.setMatrixAt(i, M4);
    }
    parts.gridFins.instanceMatrix.needsUpdate = true;
  }

  // -- 12: legs — stowed hugging up; swing free inside LANDING; TD compression
  if (stack.flags.legs && parts.legs) {
    const deploy = ramp(t, LND_W.t0 + 2, LND_W.t0 + 22);
    const tdSoak = trap(t, TD_W.t0, TD_W.t1 + 0.01, 0.4, 1.2);
    const angle = Math.PI - (Math.PI - 0.09) * deploy; // π (up, stowed) → 0.09 (down)
    const pivotY = 0.28 * H - boosterCG;
    for (let i = 0; i < 4; i++) {
      const th = (i / 4) * Math.PI * 2 + Math.PI / 4;
      QY.setFromAxisAngle(V3.set(0, 1, 0), th);
      QZ.setFromAxisAngle(V3B.set(0, 0, 1), -angle);
      M4.compose(
        V3.set(Math.cos(th) * (R * 0.93), pivotY, Math.sin(th) * (R * 0.93)),
        QY.multiply(QZ),
        V3B.set(1, 1 - 0.05 * tdSoak, 1), // shock soak squashes the limb slightly
      );
      parts.legs.setMatrixAt(i, M4);
    }
    parts.legs.instanceMatrix.needsUpdate = true;
  }

  // -- 14: clamps — grip through T+3, swing flat by T+9 ----------------------
  {
    const release = ramp(t, 3, 9);
    const opened = Math.PI / 2 - 0.21;
    for (let i = 0; i < 4; i++) {
      const th = (i / 4) * Math.PI * 2 + Math.PI / 4;
      QY.setFromAxisAngle(V3.set(0, 1, 0), th);
      QZ.setFromAxisAngle(V3B.set(0, 0, 1), -opened + opened * release); // near-vertical → flat
      M4.compose(
        V3.set(Math.cos(th) * (R + 1.05), 0, Math.sin(th) * (R + 1.05)),
        QY.multiply(QZ),
        V3B.set(1, 1, 1),
      );
      (parts.clamps.children[0] as THREE.InstancedMesh).setMatrixAt(i, M4);
    }
    (parts.clamps.children[0] as THREE.InstancedMesh).instanceMatrix.needsUpdate = true;
  }

  // -- plume defaults (hidden until recovery lights a burn) -------------------
  for (const p of plumes.booster) p.visible = false;
  plumes.upper.visible = false;
}

const RCS_DEMAND: Partial<Record<import('./mission').VehicleEvent, number>> = {
  BOOSTBACK: 0.55,
  APOGEE: 0.7,
  ENTRY: 0.85,
  SEP: 0.4, // sep-ring kick
  FAIRING: 0.5, // upper reorientation while the halves clear
};

/** RCS envelope: windows from eventAt (single source); pulse duty = pure f(t). */
function setRcsEnvelopes(t: number, inst: THREE.InstancedMesh, localY: number, ring: number, side: 'upper' | 'booster'): void {
  const w = eventWindow(t);
  let demand = 0;
  if (side === 'booster' && w.event === 'LANDING') demand = t > 472 ? 0.5 : 0; // pad-align tail
  else if (side === 'upper' && w.event !== 'FAIRING') demand = 0;
  else demand = RCS_DEMAND[w.event] ?? 0;
  for (let i = 0; i < 4; i++) {
    const th = (i / 4) * Math.PI * 2;
    const phase = ((t / 2.8 + i * 0.37) % 1 + 1) % 1;
    const duty = 0.16 * Math.max(demand, 0.001);
    const pulse = phase < duty ? Math.sin((phase / duty) * Math.PI) : 0;
    QY.setFromAxisAngle(V3.set(0, 1, 0), th);
    QX.setFromAxisAngle(V3B.set(1, 0, 0), Math.PI / 2); // horn → radial outward
    M4.compose(
      V3.set(Math.cos(th) * ring, localY, Math.sin(th) * ring),
      QY.multiply(QX),
      V3B.set(pulse * 1.5 + 0.001, pulse * 1.5 + 0.001, pulse * 1.5 + 0.001), // scale 0 = hidden
    );
    inst.setMatrixAt(i, M4);
  }
  inst.instanceMatrix.needsUpdate = true;
}
