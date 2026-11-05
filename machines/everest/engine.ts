// EVEREST machine — full-flow staged combustion engine, code-built geometry.
// No GLB assets: every part is lathe / tube / capsule / instanced field
// geometry authored here. three 0.187.
//
// PURITY CONTRACT (Troop B §4): every pose written by updateEverest() is a
// pure function of the single input `t` (throttle, [0, 1.10]).
//   - explode offset  = spec.explode.dir * spec.explode.dist * kin.explodeOf(t)
//   - valve quarter-turn = kin.gauges(t).valveDeg
//   - pump spin       = kin.gauges(t).oxRPM / fuelRPM (÷ rated, no local constants)
//   - chamber glow    = kin.gauges(t).chamberK ÷ rated (gauges(1))
// No time, no randomness, no second input. kin.ts is the SINGLE SOURCE OF
// TRUTH — formulas are imported, never duplicated here.
//
// Material rules: roughness >= 0.45, envMapIntensity = 0.5, emissive < 1.0.
// Budget: ~36 visible draws / ~35k tris against the <=120 / <=180k ceilings.

import * as THREE from 'three';
import { bandOf, explodeOf, gauges, T_MAX, type EverestGauges, type ThrottleState } from './kin.js';
import { EVEREST_PARTS, type EverestPartId, type EverestPartSpec } from './parts.js';

// ---------------------------------------------------------------------------
// small math helpers (local, non-formula)
// ---------------------------------------------------------------------------
const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const clamp = (v: number, a: number, b: number): number => Math.min(Math.max(v, a), b);
const c01 = (v: number): number => clamp(v, 0, 1);
/** Spec rule: clamp every pow() base. */
const pw = (base: number, e: number): number => Math.pow(Math.max(base, 0), e);
const ss = (a: number, b: number, x: number): number => {
  const u = c01((x - a) / (b - a));
  return u * u * (3 - 2 * u);
};
const V2 = (x: number, y: number): THREE.Vector2 => new THREE.Vector2(x, y);
const V3 = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------------------
// machine dimensions (meters — own design, Raptor-class proportions)
// ---------------------------------------------------------------------------
const PIVOT_Y = 1.05; // TVC pivot (gimbal point)
const CHAMBER_R = 0.34;
const LINER_R = 0.315;
const CHAMBER_TOP = 0.615;
const CHAMBER_BOT = -0.12;
const JACKET_R = 0.352;
const JACKET_RIB = 0.372;
const BELL_Y0 = -0.44;
const BELL_Y1 = -2.5;
const BELL_R0 = 0.2;
const BELL_R1 = 0.62;

/** Regen bell contour (own curve; single source for lathe + tube field + ribbon). */
function bellRadius(y: number): number {
  const u = c01((y - BELL_Y0) / (BELL_Y1 - BELL_Y0));
  return BELL_R0 + (BELL_R1 - BELL_R0) * pw(u, 0.72) + 0.018 * pw(u, 6);
}

const REV_GAIN = 6; // spool→revolutions shown on the 1-DoF pump spin
const STEER_PITCH = 4.5 * DEG; // TVC envelope
const STEER_YAW = 5.5 * DEG;

// coolant temperature ramp inlet, documented in kin.ts ([SRC] 111 K in);
// the hot end is always kin's own rated gauge value, never a local constant
export const COOLANT_T_IN = 111;

// ---------------------------------------------------------------------------
// rig types
// ---------------------------------------------------------------------------
export interface EverestSectionKit {
  /** World-space clip plane (kept in sway space by updateCutaway, cutaways.ts). */
  plane: THREE.Plane;
  cutMeshes: { mesh: THREE.Mesh; partId: EverestPartId }[];
}

export interface EverestMats {
  /** Shells toggled by cutaway modes (glass/section) — cutaways.ts owns their state. */
  shells: THREE.MeshStandardMaterial[];
  liner: THREE.MeshStandardMaterial;
  chamberWall: THREE.MeshStandardMaterial;
  duct: THREE.MeshStandardMaterial;
  exit: THREE.MeshStandardMaterial;
  tube: THREE.MeshStandardMaterial;
  cut: THREE.MeshStandardMaterial;
  edge: THREE.MeshBasicMaterial;
}

export interface EverestPart {
  spec: EverestPartSpec;
  node: THREE.Group;
  /** Callout anchor in part-node local space. */
  anchor: THREE.Vector3;
  explodeDirN: THREE.Vector3;
  basePos: THREE.Vector3;
  edgeMeshes: THREE.Mesh[];
  spin?: THREE.Object3D; // 1-DoF impeller group
  valveStems?: THREE.Object3D[]; // quarter-turn stems
}

export interface EverestStats {
  parts: number;
  meshes: number;
  approxTris: number;
}

export interface EverestRig extends THREE.Group {
  userData: {
    parts: EverestPart[];
    byId: Record<EverestPartId, EverestPart>;
    sway: THREE.Group;
    rated: EverestGauges; // gauges(1) — normalizer, never a duplicated constant
    boundsAssembled: THREE.Box3;
    boundsExploded: THREE.Box3;
    partBox0: Record<EverestPartId, THREE.Box3>;
    mats: EverestMats;
    section: EverestSectionKit;
    stats: EverestStats;
    dispose(): void;
  };
}

// ---------------------------------------------------------------------------
// materials (fresh per rig — mutations stay instance-local, purity preserved)
// ---------------------------------------------------------------------------
function std(
  color: number,
  roughness: number,
  metalness: number,
  opts: { emissive?: number; emissiveIntensity?: number; side?: THREE.Side } = {},
): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color,
    roughness: Math.max(roughness, 0.45), // spec floor
    metalness,
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    side: opts.side ?? THREE.FrontSide,
  });
  m.envMapIntensity = 0.5; // spec: ~0.5
  return m;
}

function makeMaterials(): EverestMats {
  return {
    shells: [
      std(0xd9dde3, 0.5, 0.85), // 0 pod housing
      std(0xb9bec6, 0.55, 0.8), // 1 pod volute
      std(0xcfd4da, 0.5, 0.82), // 2 preburner capsule
      std(0xd9dde3, 0.52, 0.8, { emissive: 0xff9a3c }), // 3 chamber wall (warm tint f(t))
      std(0xbfc5cc, 0.5, 0.85), // 4 jacket ribs
      std(0xa9aeb6, 0.5, 0.85), // 5 throat
      std(0xd4d8de, 0.48, 0.85), // 6 bell
      std(0xb9bec6, 0.5, 0.8), // 7 injector manifold
    ],
    liner: std(0x2b2d31, 0.85, 0.15, { emissive: 0xffb25e, side: THREE.DoubleSide }),
    chamberWall: null as unknown as THREE.MeshStandardMaterial, // filled below (alias to shells[3])
    duct: std(0x7d6a58, 0.5, 0.55, { emissive: 0xff9a3c }),
    exit: std(0xc9ced6, 0.5, 0.8, { emissive: 0xff9a3c }),
    tube: std(0xffffff, 0.45, 0.85), // per-instance colors carry the hue
    cut: std(0xffca63, 0.9, 0.05, { emissive: 0xffb829, emissiveIntensity: 0.12 }),
    edge: new THREE.MeshBasicMaterial({
      color: 0xffb829,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
    }),
  };
}

// ---------------------------------------------------------------------------
// section-cut ribbons (technical-illustration cut edges for clip mode)
// ---------------------------------------------------------------------------
/**
 * Flat twin strips following a radius profile, sitting on the z0 clip plane.
 * These close the cut so the depth/normal prepasses never see open interiors
 * (see the GTAO note in cutaways.ts).
 */
function cutRibbonGeometry(profile: THREE.Vector2[], z0: number, w = 0.016): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const side of [-1, 1]) {
    const base = pos.length / 3;
    for (const p of profile) {
      const chord = Math.sqrt(Math.max(pw(p.x, 2) - pw(z0, 2), 1e-6));
      pos.push(side * chord, p.y, z0 + 0.008 - w / 2);
      pos.push(side * chord, p.y, z0 + 0.008 + w / 2);
    }
    for (let i = 0; i < profile.length - 1; i++) {
      const a = base + i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function roundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

// ---------------------------------------------------------------------------
// per-part builders (absolute coords inside a node parked at basePos)
// ---------------------------------------------------------------------------
interface BuiltPart {
  meshes: THREE.Object3D[];
  edgeSources: THREE.Mesh[];
  anchor: THREE.Vector3;
  spin?: THREE.Object3D;
  valveStems?: THREE.Object3D[];
  cutMeshes?: THREE.Mesh[];
}

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function edgeShellOf(src: THREE.Mesh, mat: THREE.MeshBasicMaterial): THREE.Mesh {
  const e = new THREE.Mesh(src.geometry, mat);
  e.position.copy(src.position);
  e.quaternion.copy(src.quaternion);
  e.scale.copy(src.scale).multiply(new THREE.Vector3(1.045, 1.003, 1.045));
  e.visible = false;
  e.renderOrder = 8;
  e.castShadow = false;
  e.receiveShadow = false;
  return e;
}

function buildGimbal(mats: EverestMats): BuiltPart {
  const mat = mats.shells[0];
  const pin = mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.2, 24), mat);
  pin.position.set(0, 1.29, 0);
  const block = mesh(new THREE.BoxGeometry(0.36, 0.14, 0.28), mat);
  block.position.set(0, 1.15, 0);
  const lugL = mesh(new THREE.BoxGeometry(0.09, 0.11, 0.32), mat);
  lugL.position.set(-0.15, 1.1, 0);
  const lugR = lugL.clone();
  lugR.position.x = 0.15;
  return { meshes: [pin, block, lugL, lugR], edgeSources: [block], anchor: V3(0, 1.3, 0) };
}

function buildInlet(side: 1 | -1, isOx: boolean, mats: EverestMats): BuiltPart {
  const x = (v: number) => v * side;
  const curve = new THREE.QuadraticBezierCurve3(
    V3(x(0.34), 1.04, 0),
    V3(x(0.56), 1.0, 0),
    V3(x(0.64), 0.86, 0),
  );
  const duct = mesh(new THREE.TubeGeometry(curve, 22, 0.068, 12), mats.shells[0]);
  const flangeTop = mesh(new THREE.CylinderGeometry(0.102, 0.102, 0.05, 20), mats.shells[1]);
  flangeTop.position.set(x(0.34), 1.05, 0);
  const flangeBtm = mesh(new THREE.CylinderGeometry(0.096, 0.096, 0.05, 20), mats.shells[1]);
  flangeBtm.position.set(x(0.64), 0.855, 0);
  // anodized band: blue-gray = LOX, warm gray = CH4 (color-only convention)
  const band = mesh(
    new THREE.CylinderGeometry(0.079, 0.079, 0.06, 16),
    std(isOx ? 0x9fb6c9 : 0xc9b49f, 0.5, 0.6),
  );
  band.position.set(x(0.545), 0.985, 0);
  return {
    meshes: [duct, flangeTop, flangeBtm, band],
    edgeSources: [duct],
    anchor: V3(x(0.37), 1.06, 0.05),
  };
}

function buildPowerhead(side: 1 | -1, mats: EverestMats, kit: EverestSectionKit): BuiltPart {
  const x = (v: number) => v * side;
  const housing = mesh(new THREE.CapsuleGeometry(0.17, 0.22, 8, 20), mats.shells[0]);
  housing.quaternion.setFromEuler(new THREE.Euler(0, 0, Math.PI / 2));
  housing.position.set(x(0.72), 0.7, 0);

  const volute = mesh(new THREE.TorusGeometry(0.15, 0.052, 12, 28), mats.shells[1]);
  volute.quaternion.setFromEuler(new THREE.Euler(0, Math.PI / 2, 0));
  volute.position.set(x(0.47), 0.7, 0);

  const preburner = mesh(new THREE.CapsuleGeometry(0.1, 0.12, 6, 16), mats.shells[2]);
  preburner.position.set(x(0.72), 0.88, 0);

  // 1-DoF spin group: shaft + disc + instanced blades, rotates about pump axis (X)
  const spin = new THREE.Group();
  spin.position.set(x(0.72), 0.7, 0);
  const shaft = mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 10), mats.shells[1]);
  shaft.quaternion.setFromEuler(new THREE.Euler(0, 0, Math.PI / 2));
  const disc = mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.045, 20), std(0x878d95, 0.55, 0.7));
  disc.quaternion.setFromEuler(new THREE.Euler(0, 0, Math.PI / 2));
  const blades = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.012, 0.085, 0.03),
    std(0x6f757d, 0.55, 0.7),
    8,
  );
  blades.castShadow = true;
  {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), a);
      p.set(0, Math.cos(a) * 0.052, Math.sin(a) * 0.052);
      m.compose(p, q, one);
      blades.setMatrixAt(i, m);
    }
  }
  spin.add(shaft, disc, blades);

  // section panel: pale-amber "cut flesh" closing the bisected housing
  const panel = new THREE.Mesh(new THREE.ShapeGeometry(roundedRectShape(0.56, 0.27, 0.13)), mats.cut);
  panel.position.set(x(0.72), 0.7, 0.113);
  panel.visible = false;
  panel.castShadow = false;
  panel.receiveShadow = false;

  return {
    meshes: [housing, volute, preburner, spin, panel],
    edgeSources: [housing],
    anchor: V3(x(0.74), 0.7, 0),
    spin,
    cutMeshes: [panel],
  };
}

function buildValveBlock(mats: EverestMats): BuiltPart {
  const meshes: THREE.Object3D[] = [];
  const edgeSources: THREE.Mesh[] = [];
  const valveStems: THREE.Object3D[] = [];
  for (const side of [-1, 1] as const) {
    const x = (v: number) => v * side;
    const body = mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.17, 18), mats.shells[1]);
    body.position.set(x(0.5), 0.96, 0);
    const stem = new THREE.Group();
    stem.position.set(x(0.5), 1.06, 0);
    const rod = mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.11, 10), std(0x878d95, 0.55, 0.7));
    rod.position.y = 0.03;
    const handle = mesh(new THREE.BoxGeometry(0.088, 0.011, 0.026), mats.exit);
    handle.position.y = 0.085;
    stem.add(rod, handle); // rod + handle ride the quarter-turn stem
    meshes.push(body);
    edgeSources.push(body);
    valveStems.push(stem);
  }
  return { meshes, edgeSources, valveStems, anchor: V3(0.5, 1.12, 0.05) };
}

function buildHotGasDucts(mats: EverestMats): BuiltPart {
  const meshes: THREE.Object3D[] = [];
  let leftDuct: THREE.Mesh | null = null;
  for (const side of [-1, 1] as const) {
    const x = (v: number) => v * side;
    const curve = new THREE.CubicBezierCurve3(
      V3(x(0.72), 1.01, 0),
      V3(x(0.66), 1.1, 0),
      V3(x(0.3), 1.1, 0),
      V3(x(0.205), 0.75, 0),
    );
    const duct = mesh(new THREE.TubeGeometry(curve, 30, 0.048, 12), mats.duct);
    const collar = mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.05, 14), mats.shells[7]);
    collar.position.set(x(0.205), 0.755, 0);
    meshes.push(duct, collar);
    if (side === -1) leftDuct = duct;
  }
  return { meshes, edgeSources: [leftDuct as THREE.Mesh], anchor: V3(-0.42, 0.97, 0) };
}

function buildInjector(mats: EverestMats): BuiltPart {
  const dome = mesh(
    new THREE.LatheGeometry(
      [V2(0.298, 0.612), V2(0.34, 0.635), V2(0.34, 0.7), V2(0.3, 0.725), V2(0.1, 0.735), V2(0.0, 0.737)],
      44,
    ),
    mats.shells[6],
  );
  const manifold = mesh(new THREE.TorusGeometry(0.315, 0.032, 12, 40), mats.shells[7]);
  manifold.quaternion.setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
  manifold.position.set(0, 0.712, 0);

  // orifice face — instanced posts, alternating ox/fuel rings
  const rings = [
    { r: 0.1, n: 10 },
    { r: 0.155, n: 14 },
    { r: 0.21, n: 18 },
    { r: 0.265, n: 22 },
  ];
  const total = rings.reduce((a, r) => a + r.n, 0);
  const posts = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.0095, 0.0095, 0.016, 8),
    std(0xffffff, 0.5, 0.7),
    total,
  );
  posts.castShadow = true;
  {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    const ox = new THREE.Color(0x9fb6c9);
    const fuel = new THREE.Color(0xc9b49f);
    let k = 0;
    rings.forEach((ring, ri) => {
      for (let i = 0; i < ring.n; i++) {
        const a = (i / ring.n) * TAU + ri * 0.22;
        p.set(Math.cos(a) * ring.r, 0.611, Math.sin(a) * ring.r);
        m.compose(p, q, one);
        posts.setMatrixAt(k, m);
        posts.setColorAt(k, ri % 2 === 0 ? ox : fuel);
        k++;
      }
    });
  }
  return { meshes: [dome, manifold, posts], edgeSources: [dome], anchor: V3(0.3, 0.74, 0) };
}

function buildChamber(mats: EverestMats, kit: EverestSectionKit): BuiltPart {
  const wall = mesh(
    new THREE.CylinderGeometry(CHAMBER_R, CHAMBER_R, 0.735, 48, 1, true),
    mats.shells[3],
  );
  wall.position.y = (CHAMBER_TOP + CHAMBER_BOT) / 2;
  const liner = mesh(
    new THREE.CylinderGeometry(LINER_R, LINER_R, 0.72, 48, 1, true),
    mats.liner,
  );
  liner.position.y = (CHAMBER_TOP + CHAMBER_BOT) / 2 + 0.005;
  const ribbon = new THREE.Mesh(
    cutRibbonGeometry([V2(CHAMBER_R, CHAMBER_TOP), V2(CHAMBER_R, CHAMBER_BOT)], 0.105),
    mats.cut,
  );
  ribbon.visible = false;
  return { meshes: [wall, liner, ribbon], edgeSources: [wall], anchor: V3(-0.34, 0.25, 0), cutMeshes: [ribbon] };
}

function buildJacket(mats: EverestMats): BuiltPart {
  const pts: THREE.Vector2[] = [];
  for (let y = CHAMBER_BOT; y <= CHAMBER_TOP + 1e-6; y += 0.06) {
    pts.push(V2(JACKET_R, y), V2(JACKET_RIB, y + 0.03));
  }
  pts.push(V2(JACKET_R, CHAMBER_TOP));
  const ribs = mesh(new THREE.LatheGeometry(pts, 48), mats.shells[4]);
  const manTop = mesh(new THREE.TorusGeometry(0.375, 0.045, 12, 40), mats.shells[4]);
  manTop.quaternion.setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
  manTop.position.y = 0.62;
  const manBtm = manTop.clone();
  manBtm.position.y = -0.14;
  const ribbon = new THREE.Mesh(
    cutRibbonGeometry([V2(JACKET_RIB, CHAMBER_TOP), V2(JACKET_RIB, CHAMBER_BOT)], 0.105),
    mats.cut,
  );
  ribbon.visible = false;
  return {
    meshes: [ribs, manTop, manBtm, ribbon],
    edgeSources: [ribs],
    anchor: V3(0.1, 0.3, 0.37),
    cutMeshes: [ribbon],
  };
}

function buildThroat(mats: EverestMats): BuiltPart {
  const profile = [V2(0.352, -0.12), V2(0.335, -0.2), V2(0.26, -0.32), V2(0.208, -0.42), V2(0.202, -0.44)];
  const lathe = mesh(new THREE.LatheGeometry(profile, 48), mats.shells[5]);
  const band = mesh(new THREE.TorusGeometry(0.235, 0.03, 10, 36), mats.shells[5]);
  band.quaternion.setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
  band.position.y = -0.41;
  const ribbon = new THREE.Mesh(cutRibbonGeometry(profile, 0.105), mats.cut);
  ribbon.visible = false;
  return { meshes: [lathe, band, ribbon], edgeSources: [lathe], anchor: V3(-0.2, -0.3, 0), cutMeshes: [ribbon] };
}

const TUBES_AROUND = 26;
const TUBE_SEGS = 22;

function buildRegenNozzle(mats: EverestMats): BuiltPart {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 26; i++) {
    const y = BELL_Y0 + ((BELL_Y1 - BELL_Y0) * i) / 26;
    pts.push(V2(bellRadius(y), y));
  }
  const bell = mesh(new THREE.LatheGeometry(pts, 56), mats.shells[6]);
  const header = mesh(new THREE.TorusGeometry(0.215, 0.022, 10, 40), mats.shells[5]);
  header.quaternion.setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
  header.position.y = BELL_Y0;

  // coolant tube field — one instanced draw call
  const tubes = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.016, 0.016, 1, 6, 1, true),
    mats.tube,
    TUBES_AROUND * TUBE_SEGS,
  );
  tubes.name = 'everest-regen-tubes'; // cutaways.ts heat ramp targets this
  tubes.castShadow = true;
  tubes.receiveShadow = true;
  const steel = new THREE.Color(0xcfd4da);
  {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = V3(0, 1, 0);
    const dir = new THREE.Vector3();
    const p0 = new THREE.Vector3();
    const p1 = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const scl = new THREE.Vector3();
    let k = 0;
    for (let mm = 0; mm < TUBES_AROUND; mm++) {
      const a = (mm / TUBES_AROUND) * TAU;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      for (let i = 0; i < TUBE_SEGS; i++) {
        const y0 = BELL_Y0 + ((BELL_Y1 - BELL_Y0) * i) / (TUBE_SEGS - 1);
        const y1 = BELL_Y0 + ((BELL_Y1 - BELL_Y0) * (i + 1)) / (TUBE_SEGS - 1);
        const r0 = bellRadius(y0) + 0.026;
        const r1 = bellRadius(y1) + 0.026;
        p0.set(ca * r0, y0, sa * r0);
        p1.set(ca * r1, y1, sa * r1);
        dir.subVectors(p1, p0);
        const len = dir.length() * 1.14;
        mid.addVectors(p0, p1).multiplyScalar(0.5);
        q.setFromUnitVectors(up, dir.normalize());
        m.compose(mid, q, scl.set(1, len, 1));
        tubes.setMatrixAt(k, m);
        tubes.setColorAt(k, steel);
        k++;
      }
    }
  }
  const ribbon = new THREE.Mesh(
    cutRibbonGeometry([V2(bellRadius(BELL_Y0), BELL_Y0), V2(bellRadius(BELL_Y1), BELL_Y1)], 0.105, 0.02),
    mats.cut,
  );
  ribbon.visible = false;
  return { meshes: [bell, header, tubes, ribbon], edgeSources: [bell], anchor: V3(0.3, -1.3, 0.3), cutMeshes: [ribbon] };
}

function buildExitFlag(mats: EverestMats): BuiltPart {
  const profile = [
    V2(0.585, -2.42), V2(0.6, -2.44), V2(0.72, -2.475), V2(0.72, -2.555), V2(0.6, -2.53), V2(0.585, -2.5),
  ];
  const ring = mesh(new THREE.LatheGeometry(profile, 56), mats.exit);
  const lip = mesh(new THREE.TorusGeometry(0.588, 0.016, 10, 44), mats.exit);
  lip.quaternion.setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
  lip.position.y = -2.49;
  const bolts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.012, 0.012, 0.05, 6), mats.shells[1], 20);
  bolts.castShadow = true;
  {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * TAU;
      p.set(Math.cos(a) * 0.66, -2.497, Math.sin(a) * 0.66);
      m.compose(p, q, one);
      bolts.setMatrixAt(i, m);
    }
  }
  const ribbon = new THREE.Mesh(
    cutRibbonGeometry([V2(0.72, -2.44), V2(0.72, -2.56)], 0.105, 0.02),
    mats.cut,
  );
  ribbon.visible = false;
  return { meshes: [ring, lip, bolts, ribbon], edgeSources: [ring], anchor: V3(0.2, -2.5, 0.66), cutMeshes: [ribbon] };
}

const BUILDERS: Record<EverestPartId, (mats: EverestMats, kit: EverestSectionKit) => BuiltPart> = {
  gimbal: (m) => buildGimbal(m),
  loxInlet: (m) => buildInlet(-1, true, m),
  ch4Inlet: (m) => buildInlet(1, false, m),
  oxPowerhead: (m, k) => buildPowerhead(-1, m, k),
  fuelPowerhead: (m, k) => buildPowerhead(1, m, k),
  valveBlock: (m) => buildValveBlock(m),
  hotGasDucts: (m) => buildHotGasDucts(m),
  injector: (m) => buildInjector(m),
  chamber: (m, k) => buildChamber(m, k),
  jacket: (m) => buildJacket(m),
  throat: (m) => buildThroat(m),
  regenNozzle: (m) => buildRegenNozzle(m),
  exitFlag: (m) => buildExitFlag(m),
};

// ---------------------------------------------------------------------------
// build
// ---------------------------------------------------------------------------
export function buildEverest(scene: THREE.Scene): EverestRig {
  const mats = makeMaterials();
  mats.chamberWall = mats.shells[3];

  const rig = new THREE.Group() as EverestRig;
  rig.name = 'everest';
  const plane = new THREE.Plane(V3(0, 0, 1), -0.105); // sway-space bisect plane
  const kit: EverestSectionKit = { plane, cutMeshes: [] };
  const parts: EverestPart[] = [];
  const byId = {} as Record<EverestPartId, EverestPart>;
  const partBox0 = {} as Record<EverestPartId, THREE.Box3>;

  // TVC: everything except the gimbal mount hangs from the sway pivot.
  const sway = new THREE.Group();
  sway.name = 'everest-sway';
  sway.position.set(0, PIVOT_Y, 0);
  rig.add(sway);

  for (const spec of EVEREST_PARTS) {
    const node = new THREE.Group();
    node.name = `everest-${spec.id}`;
    const isMount = spec.id === 'gimbal';
    const basePos = isMount ? V3(0, 0, 0) : V3(0, -PIVOT_Y, 0);
    node.position.copy(basePos);
    (isMount ? rig : sway).add(node);

    const built = BUILDERS[spec.id](mats, kit);
    for (const m of built.meshes) node.add(m);
    if (built.spin) node.add(built.spin);
    if (built.valveStems) for (const s of built.valveStems) node.add(s);
    // amber accent skins share the source transform, parked in the same node
    const edges = built.edgeSources.map((s) => edgeShellOf(s, mats.edge));
    for (const e of edges) node.add(e);
    for (const cm of built.cutMeshes ?? []) {
      kit.cutMeshes.push({ mesh: cm, partId: spec.id });
    }

    const part: EverestPart = {
      spec,
      node,
      anchor: built.anchor,
      explodeDirN: V3(spec.explode.dir[0], spec.explode.dir[1], spec.explode.dir[2]).normalize(),
      basePos,
      edgeMeshes: edges,
      spin: built.spin,
      valveStems: built.valveStems,
    };
    parts.push(part);
    byId[spec.id] = part;
  }

  scene.add(rig);

  // bounds measured once: assembled + fully exploded (pure, static data)
  rig.updateMatrixWorld(true);
  const boundsAssembled = new THREE.Box3().setFromObject(rig);
  for (const p of parts) {
    p.node.position.copy(p.basePos).addScaledVector(p.explodeDirN, p.spec.explode.dist);
  }
  rig.updateMatrixWorld(true);
  const boundsExploded = new THREE.Box3().setFromObject(rig);
  for (const p of parts) p.node.position.copy(p.basePos);
  rig.updateMatrixWorld(true);
  for (const p of parts) partBox0[p.spec.id] = new THREE.Box3().setFromObject(p.node);

  // stats (analytic; renderer.info cross-check happens in the island)
  let meshes = 0;
  let approxTris = 0;
  rig.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    meshes++;
    const g = m.geometry;
    const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
    const per = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
    approxTris += per * inst;
  });

  const dispose = (): void => {
    rig.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
    });
    const seen = new Set<THREE.Material>();
    for (const s of mats.shells) seen.add(s);
    for (const k of ['liner', 'duct', 'exit', 'tube', 'cut', 'chamberWall'] as const) seen.add(mats[k]);
    seen.add(mats.edge);
    rig.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        const list = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of list) {
          if (mat && !seen.has(mat) && (mat as THREE.Material).dispose) {
            (mat as THREE.Material).dispose();
          }
        }
      }
    });
    for (const mat of seen) mat.dispose();
  };

  rig.userData = {
    parts,
    byId,
    sway,
    rated: gauges(1), // rated normalizer — keeps every ratio tied to kin
    boundsAssembled,
    boundsExploded,
    partBox0,
    mats,
    section: kit,
    stats: { parts: parts.length, meshes, approxTris: Math.round(approxTris) },
    dispose,
  };
  return rig;
}

// ---------------------------------------------------------------------------
// update — THE pure pose function of t
// ---------------------------------------------------------------------------
/** Amber accent lands on the part that is "working" in the current band. */
export function accentPartOf(t: number): EverestPartId | null {
  switch (bandOf(Math.min(Math.max(t, 0), T_MAX))) {
    case 'OPENUP':
      return 'valveBlock';
    case 'SEAL':
      return 'gimbal';
    case 'BURN':
      return 'hotGasDucts';
    case 'OVERDRIVE':
      return 'exitFlag';
    default:
      return null; // PARK / TOUR stay pale; explode carries the read
  }
}

export function updateEverest(group: EverestRig, t: number): void {
  const rig = group;
  const tt = Math.min(Math.max(t, 0), T_MAX);
  const g = gauges(tt); // SINGLE SOURCE OF TRUTH
  const ex = explodeOf(tt);
  const rated = rig.userData.rated;

  // 1) explode offsets — strictly kin.explodeOf(t) * registry vectors
  for (const p of rig.userData.parts) {
    p.node.position.copy(p.basePos).addScaledVector(p.explodeDirN, ex * p.spec.explode.dist);
  }

  // 2) TVC 2-DoF (gimbal pitch/yaw) — pure trig of t, gated to the run band
  const env = ss(0.25, 0.6, tt);
  rig.userData.sway.rotation.x = STEER_PITCH * Math.sin(TAU * 2.1 * tt) * env;
  rig.userData.sway.rotation.z = STEER_YAW * Math.sin(TAU * 1.3 * tt + 1.4) * env;

  // 3) 1-DoF powerhead spin — kin RPM ÷ rated RPM (no local constants)
  const ox = rig.userData.byId.oxPowerhead;
  const fuel = rig.userData.byId.fuelPowerhead;
  if (ox.spin) ox.spin.rotation.x = (g.oxRPM / rated.oxRPM) * REV_GAIN * TAU;
  if (fuel.spin) fuel.spin.rotation.x = -(g.fuelRPM / rated.fuelRPM) * REV_GAIN * TAU;

  // 4) OCV/FCV quarter-turn — straight from kin valveDeg
  const q = g.valveDeg * DEG;
  for (const stem of rig.userData.byId.valveBlock.valveStems ?? []) stem.rotation.y = q;

  // 5) heat scalars — kin gauge ÷ rated (all emissive < 1.0)
  const glow = Math.max(g.chamberK, 0) / rated.chamberK;
  rig.userData.mats.liner.emissiveIntensity = 0.9 * glow;
  rig.userData.mats.chamberWall.emissiveIntensity = 0.3 * glow;
  rig.userData.mats.duct.emissiveIntensity =
    0.22 * Math.max(g.preburnerFuelK, 0) / rated.preburnerFuelK;
  rig.userData.mats.exit.emissiveIntensity =
    0.18 * pw(Math.max(g.coolantOutK, 0) / rated.coolantOutK, 2);

  // 6) amber accent skin on the working part (pulse is trig of t, not time)
  const acc = accentPartOf(tt);
  rig.userData.mats.edge.opacity = 0.16 + 0.12 * Math.sin(TAU * 1.6 * tt);
  for (const p of rig.userData.parts) {
    const on = acc === p.spec.id && ex < 0.5;
    for (const e of p.edgeMeshes) e.visible = on;
  }
}

// ---------------------------------------------------------------------------
// pure bounds helpers (camera framing + film harness)
// ---------------------------------------------------------------------------
const _b = new THREE.Box3();

export function everestBounds(rig: EverestRig, t: number, out: THREE.Box3 = _b): THREE.Box3 {
  const ex = explodeOf(Math.min(Math.max(t, 0), T_MAX));
  const a = rig.userData.boundsAssembled;
  const b = rig.userData.boundsExploded;
  out.min.copy(a.min).lerp(b.min, ex);
  out.max.copy(a.max).lerp(b.max, ex);
  return out;
}

const _pb = new THREE.Box3();

export function everestPartBox(
  rig: EverestRig,
  id: EverestPartId,
  t: number,
  out: THREE.Box3 = _pb,
): THREE.Box3 {
  const p = rig.userData.byId[id];
  const ex = explodeOf(Math.min(Math.max(t, 0), T_MAX));
  out.copy(rig.userData.partBox0[id]);
  const off = _v.copy(p.explodeDirN).multiplyScalar(ex * p.spec.explode.dist);
  out.min.add(off);
  out.max.add(off);
  return out;
}

const _v = new THREE.Vector3();

export type { ThrottleState };
