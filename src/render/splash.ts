import * as THREE from 'three';
import { BAGS_FULL, BAGS_START, SEAWATER_DENSITY } from '../sim/constants';
import { G0 } from '../sim/vehicle';
import { GEOMETRY_WAVES, seaSurface } from './ocean';
import { hash3 } from './pad';
import { CM_OUTLINE } from './vehicle';
import { KM_TO_SCENE } from './worldToScene';

/*
 * What happens on the water at the splashdown, in 3D (stage 7 of the entry plan, §4.5): the capsule
 * riding the waves, the splash, and the uprighting bags. The physics leaves the capsule upright at an
 * Earth-fixed point on the sea-level sphere (its center there); everything here is drawing, a pure
 * function of the MET, the splashdown and the waves (ocean.ts), and never touches the physics.
 */

const deg = Math.PI / 180;
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const smooth01 = (x: number): number => {
  const u = clamp01(x);
  return u * u * (3 - 2 * u);
};

// ---------- Floating ----------

/** Radius of the capsule's outer mold line (m) at station x (from the heat shield's apex, upright). */
export function hullRadius(x: number): number {
  const o = CM_OUTLINE;
  const R = o.shieldSphere;
  const capX = R - Math.sqrt(R * R - o.shieldEdge * o.shieldEdge);
  if (x <= 0) return 0;
  if (x <= capX) return Math.sqrt(R * R - (R - x) ** 2);
  const shoulderEnd = o.shoulderX + o.rho * Math.cos(o.shoulderToDeg * deg);
  if (x <= shoulderEnd) return o.shoulderR + Math.sqrt(Math.max(0, o.rho * o.rho - (x - o.shoulderX) ** 2));
  return Math.max(o.bayR, o.shellR(x));
}

/** Volume of the hull below station `d` (m³), upright. */
export function displacedVolume(d: number): number {
  const n = 400;
  let v = 0;
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) / n) * d;
    v += Math.PI * hullRadius(x) ** 2 * (d / n);
  }
  return v;
}

/**
 * Station of the waterline (m above the shield's apex) for a capsule of `mass` kg floating upright:
 * where the hull displaces its weight of seawater (Archimedes, SEAWATER_DENSITY). ~0.65 m for the
 * model's 9,642 kg afloat: 0.2 m above the shoulder, as in the photo of the capsule afloat
 * (docs/reference/entry/bags-ocean.jpg: the water near the shoulder).
 */
export function waterlineStation(mass: number): number {
  if (mass === lastWaterline.mass) return lastWaterline.station;
  const target = mass / SEAWATER_DENSITY;
  let lo = 0;
  let hi: number = CM_OUTLINE.top;
  for (let i = 0; i < 50; i++) {
    const mid = 0.5 * (lo + hi);
    if (displacedVolume(mid) < target) lo = mid;
    else hi = mid;
  }
  lastWaterline = { mass, station: 0.5 * (lo + hi) };
  return lastWaterline.station;
}
/** The last waterline found (the mass afloat does not change from frame to frame). */
let lastWaterline = { mass: NaN, station: 0 };

/**
 * How the capsule moves afloat. Heave: the waterplane's stiffness (ρ·g·A) on the mass plus half of it
 * as added mass (assumption), damped at 0.2 of critical (assumption): ~1.8 s, so it follows the swell
 * without lag. Roll and pitch: a 5 s period damped at 0.25 (assumptions; no published figure); the waves'
 * slopes rock it through that response. Drawing choices, without source.
 */
export const FLOAT = { addedMass: 0.5, heaveDamping: 0.2, rollPeriod: 5, rollDamping: 0.25 } as const;
/** Under the mains the capsule hangs 28° off the risers ([CPAS09]); it hits the water like that. */
const HANG_TILT = 28 * deg;

/** Step response of a damped oscillator (1 at τ = 0, settling to 0, starting at rest). */
function settle(tau: number, omega: number, zeta: number): number {
  if (tau <= 0) return 1;
  const wd = omega * Math.sqrt(1 - zeta * zeta);
  return Math.exp(-zeta * omega * tau) * (Math.cos(wd * tau) + ((zeta * omega) / wd) * Math.sin(wd * tau));
}

export interface FloatInput {
  /** MET and splashdown MET. */
  readonly t: number;
  readonly splashT: number;
  /** Mass afloat (kg). */
  readonly mass: number;
  /** The waves' phases now (ocean.ts, `wavePhases`). */
  readonly phases: ArrayLike<number>;
  /** Horizontal unit (east, north) towards which the capsule leaned under the mains. */
  readonly lean: readonly [number, number];
}

export interface FloatPose {
  /** How far the capsule's center is above the physics' point (on the sea-level sphere), m. */
  readonly lift: number;
  /** The capsule's axis in the patch's east-north-up axes (unit). */
  readonly axis: readonly [number, number, number];
  /** Station of the waterline (m from the shield's apex) and the water's height at the capsule (m). */
  readonly waterline: number;
  readonly water: number;
}

/**
 * The capsule afloat at MET t: it settles from the physics' splashdown (its center at sea level,
 * leaning 28°) to float at its waterline, upright, and then rides the waves (heave with the water,
 * rocking with their slopes through the roll response). Continuous with the physics at the splashdown.
 */
export function floatPose(input: FloatInput): FloatPose {
  const tau = Math.max(0, input.t - input.splashT);
  const waterline = waterlineStation(input.mass);
  const rest = CM_OUTLINE.center - waterline;
  const here = seaSurface(0, 0, input.phases);
  // Heave: the waterplane's stiffness on the mass with its added mass.
  const area = Math.PI * hullRadius(waterline) ** 2;
  const omegaH = Math.sqrt((SEAWATER_DENSITY * G0 * area) / (input.mass * (1 + FLOAT.addedMass)));
  const lift = (rest + here.height) * (1 - settle(tau, omegaH, FLOAT.heaveDamping));
  // Roll: the lean of the splashdown dies out, and the waves' slopes come in through the response.
  const omegaR = (2 * Math.PI) / FLOAT.rollPeriod;
  const zeta = FLOAT.rollDamping;
  const lean = Math.tan(HANG_TILT * settle(tau, omegaR, zeta));
  let te = lean * input.lean[0];
  let tn = lean * input.lean[1];
  const grow = 1 - Math.exp(-zeta * omegaR * tau);
  GEOMETRY_WAVES.forEach((w, i) => {
    const r = w.omega / omegaR;
    const gain = 1 / Math.hypot(1 - r * r, 2 * zeta * r);
    const lag = Math.atan2(2 * zeta * r, 1 - r * r);
    // The surface's normal tilts by a·k·sin θ along the wave's travel: the capsule follows it, lagging.
    const tilt = grow * gain * w.amp * w.k * Math.sin(input.phases[i] - lag);
    te += tilt * w.dirE;
    tn += tilt * w.dirN;
  });
  const n = Math.hypot(te, tn, 1);
  return { lift, axis: [te / n, tn / n, 1 / n], waterline, water: here.height };
}

// ---------- Uprighting bags ----------

/**
 * The five uprighting bags on top of the capsule ([PK]; bags-ocean.jpg: orange, ~1.5 m each, about
 * 4.5 m across together). Each starts BAGS_START after the splashdown (or when `bagsAt` says, the
 * Riser Cut / Upright Deploy switch), a few seconds after the previous, and is full at BAGS_FULL:
 * a sphere whose volume grows linearly. Where they sit (on the top, around the tunnel), their stagger
 * and the white marks the photo shows (not drawn) are drawing choices.
 */
export const BAGS = { count: 5, radius: 0.75, stagger: 4, station: 3.0, reach: 1.0 } as const;

export interface BagLook {
  /** Center in the capsule's model axes (m from its center: x along the axis) and radius (m). */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
}

/** The bags at MET t, given when they start (`bagsAt`, null before the splashdown). */
export function bagLooks(t: number, bagsAt: number | null): BagLook[] {
  if (bagsAt === null || t < bagsAt) return [];
  const fill = BAGS_FULL - BAGS_START;
  const out: BagLook[] = [];
  for (let i = 0; i < BAGS.count; i++) {
    const start = bagsAt + i * BAGS.stagger;
    if (t < start) continue;
    const f = clamp01((t - start) / (fill - i * BAGS.stagger));
    const radius = BAGS.radius * Math.cbrt(f);
    const az = (2 * Math.PI * i) / BAGS.count + 18 * deg;
    const rho = BAGS.reach + 0.45 * radius;
    out.push({ x: BAGS.station + 0.4 * radius - CM_OUTLINE.center, y: rho * Math.cos(az), z: rho * Math.sin(az), radius });
  }
  return out;
}

// ---------- The splash ----------

/**
 * The splash (ocean-splash.jpg: a ring of white water ~13 m across with radial spikes, seen from above;
 * parachutes.jpg: a low white splash at the capsule). Drawing choices: SPRAY droplets thrown in the
 * first 0.4 s from the shield's rim, more towards the side the capsule leaned to, ballistic with air
 * drag, gone when they fall back into the water; a FOAM ring that opens to ~13 m with 12 spikes and
 * fades over a minute; a RIPPLE that runs out at 2 m/s and fades in 20 s.
 */
export const SPRAY = { count: 240, launch: 0.4, rim: 2.4, drag: 0.8, life: [1.5, 3] } as const;
export const FOAM = { inner: 2.5, grow: 4, rise: 0.6, spikes: 12, spike: 0.25, fade: 60 } as const;
export const RIPPLE = { speed: 2, width: 0.6, fade: 20 } as const;

export interface Droplet {
  /** Position in the patch's east-north-up meters (from the capsule), size (m) and opacity. */
  readonly e: number;
  readonly n: number;
  readonly u: number;
  readonly size: number;
  readonly alpha: number;
}

/** The spray at `tau` s after the splashdown, leaning towards `lean` (east, north unit). */
export function spray(tau: number, lean: readonly [number, number]): Droplet[] {
  const out: Droplet[] = [];
  if (tau < 0) return out;
  const k = SPRAY.drag;
  const leanAz = Math.atan2(lean[0], lean[1]);
  for (let i = 0; i < SPRAY.count; i++) {
    const t0 = SPRAY.launch * hash3(i, 1, 51);
    const age = tau - t0;
    const life = SPRAY.life[0] + (SPRAY.life[1] - SPRAY.life[0]) * hash3(i, 2, 51);
    if (age < 0 || age > life) continue;
    const az = 2 * Math.PI * hash3(i, 3, 51);
    const bias = 1 + 0.6 * Math.cos(az - leanAz);
    const vr = (3 + 6 * hash3(i, 4, 51)) * bias;
    const vu = (4 + 7 * hash3(i, 5, 51)) * (0.7 + 0.3 * bias);
    const decay = (1 - Math.exp(-k * age)) / k;
    const r = SPRAY.rim + vr * decay;
    const u = (vu + G0 / k) * decay - (G0 / k) * age;
    if (u < 0) continue;
    const size = (0.25 + 0.35 * hash3(i, 6, 51)) * (1 + 0.8 * (age / life));
    out.push({ e: r * Math.sin(az), n: r * Math.cos(az), u, size, alpha: 0.85 * (1 - smooth01(age / life)) });
  }
  return out;
}

/** Outer radius of the foam (m) at `tau` s, towards azimuth `az` (rad): with its spikes. */
export function foamRadius(tau: number, az: number): number {
  const spike = 1 + FOAM.spike * Math.cos(FOAM.spikes * az + 2 * Math.PI * hash3(7, 8, 51)) * (0.6 + 0.4 * Math.sin(3 * az));
  return FOAM.inner + FOAM.grow * (1 - Math.exp(-tau / FOAM.rise)) * spike;
}

const M_TO_SCENE = KM_TO_SCENE / 1000;

export interface SplashColors {
  /** --c-splash, --c-bags. */
  readonly splash: string;
  readonly bags: string;
}

export interface Splash {
  /** Spray, foam and ripple, in the patch's frame (scene.ts places the group on the capsule's point). */
  readonly group: THREE.Group;
  /** The bags, in the capsule's model axes (scene.ts adds the group to the capsule's model). */
  readonly bags: THREE.Group;
  /**
   * Draws the splash at MET t (null splashT: nothing), with the waves' phases (the foam and the ripple
   * lie on the water) and the lean; `bags` the bags (null: none).
   */
  update(t: number, splashT: number | null, phases: ArrayLike<number>, lean: readonly [number, number], bags: readonly BagLook[]): void;
  /** Pixels per meter at 1 scene unit of depth (the droplets' size). */
  setScale(pxPerUnit: number): void;
  dispose(): void;
}

const RING_SEGMENTS = 96;

export function createSplash(colors: SplashColors): Splash {
  const group = new THREE.Group();
  group.visible = false;
  const white = new THREE.Color(colors.splash);
  // Droplets: round soft points sized in meters (logarithmic depth, like the rest of the scene).
  const sprayGeo = new THREE.BufferGeometry();
  sprayGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPRAY.count * 3), 3));
  sprayGeo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(SPRAY.count), 1));
  sprayGeo.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(SPRAY.count), 1));
  const scaleU = { value: 1 };
  const sprayMat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: white }, uScale: scaleU, uMeters: { value: M_TO_SCENE } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute float aSize;
      attribute float aAlpha;
      uniform float uScale;
      uniform float uMeters;
      varying float vAlpha;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = clamp(aSize * uMeters * uScale / max(-mvPosition.z, 1e-9), 1.0, 128.0);
        vAlpha = aAlpha;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      varying float vAlpha;
      void main() {
        #include <logdepthbuf_fragment>
        vec2 c = gl_PointCoord - 0.5;
        float a = vAlpha * (1.0 - smoothstep(0.25, 0.5, length(c)));
        if (a <= 0.0) discard;
        gl_FragColor = vec4(uColor, a);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
  });
  const points = new THREE.Points(sprayGeo, sprayMat);
  points.frustumCulled = false;
  // Foam and ripple: rings of vertices conformed to the water, lit, with per-vertex opacity.
  const ring = (rows: number): THREE.Mesh => {
    const n = rows * (RING_SEGMENTS + 1);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3).fill(0), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
    const index: number[] = [];
    for (let r = 0; r < rows - 1; r++)
      for (let j = 0; j < RING_SEGMENTS; j++) {
        const a = r * (RING_SEGMENTS + 1) + j;
        const b = a + RING_SEGMENTS + 1;
        index.push(a, a + 1, b + 1, a, b + 1, b);
      }
    geo.setIndex(index);
    const mat = new THREE.MeshStandardMaterial({ color: white, vertexColors: true, transparent: true, depthWrite: false, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    return mesh;
  };
  const FOAM_ROWS = 4;
  const foam = ring(FOAM_ROWS);
  const ripple = ring(3);
  group.add(foam, ripple, points);
  // The bags: one sphere each, scaled.
  const bags = new THREE.Group();
  bags.visible = false;
  const bagGeo = new THREE.SphereGeometry(1, 24, 16);
  const bagMat = new THREE.MeshStandardMaterial({ color: colors.bags, roughness: 0.55, metalness: 0 });
  const bagMeshes = Array.from({ length: BAGS.count }, () => {
    const m = new THREE.Mesh(bagGeo, bagMat);
    bags.add(m);
    return m;
  });

  /** Fills ring `mesh` with `rows` radii (m) at azimuth j and opacities, on the water. */
  const fillRing = (mesh: THREE.Mesh, radius: (row: number, az: number) => number, alpha: (row: number) => number, phases: ArrayLike<number>): void => {
    const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
    const nor = mesh.geometry.attributes.normal as THREE.BufferAttribute;
    const col = mesh.geometry.attributes.color as THREE.BufferAttribute;
    const rows = pos.count / (RING_SEGMENTS + 1);
    for (let r = 0; r < rows; r++)
      for (let j = 0; j <= RING_SEGMENTS; j++) {
        const az = (2 * Math.PI * j) / RING_SEGMENTS;
        const rad = radius(r, az);
        const e = rad * Math.sin(az);
        const n = rad * Math.cos(az);
        const w = seaSurface(e, n, phases);
        const k = r * (RING_SEGMENTS + 1) + j;
        pos.setXYZ(k, e, n, w.height + 0.04);
        const nl = Math.hypot(w.slopeE, w.slopeN, 1);
        nor.setXYZ(k, -w.slopeE / nl, -w.slopeN / nl, 1 / nl);
        col.setXYZW(k, 1, 1, 1, alpha(r));
      }
    pos.needsUpdate = true;
    nor.needsUpdate = true;
    col.needsUpdate = true;
  };

  return {
    group,
    bags,
    update(t, splashT, phases, lean, bagList) {
      bagMeshes.forEach((m, i) => {
        const b = bagList[i];
        m.visible = !!b && b.radius > 1e-3;
        if (b) {
          m.position.set(b.x, b.y, b.z);
          m.scale.setScalar(Math.max(b.radius, 1e-3));
        }
      });
      bags.visible = bagList.length > 0;
      const tau = splashT === null ? -1 : t - splashT;
      if (tau < 0 || tau > FOAM.fade) {
        group.visible = false;
        return;
      }
      group.visible = true;
      group.scale.setScalar(M_TO_SCENE);
      // Spray.
      const drops = spray(tau, lean);
      const pos = sprayGeo.attributes.position as THREE.BufferAttribute;
      const size = sprayGeo.attributes.aSize as THREE.BufferAttribute;
      const alpha = sprayGeo.attributes.aAlpha as THREE.BufferAttribute;
      drops.forEach((d, i) => {
        pos.setXYZ(i, d.e, d.n, d.u);
        size.setX(i, d.size);
        alpha.setX(i, d.alpha);
      });
      sprayGeo.setDrawRange(0, drops.length);
      pos.needsUpdate = true;
      size.needsUpdate = true;
      alpha.needsUpdate = true;
      points.visible = drops.length > 0;
      // Foam: from the hull out to its spiked edge, densest inside, fading over a minute.
      const foamAlpha = 0.85 * (1 - smooth01(tau / FOAM.fade));
      fillRing(
        foam,
        (r, az) => {
          const outer = foamRadius(tau, az);
          return FOAM.inner + ((outer - FOAM.inner) * r) / (FOAM_ROWS - 1);
        },
        (r) => foamAlpha * [0.9, 0.75, 0.45, 0][r],
        phases,
      );
      // Ripple: a thin ring running out.
      const rippleR = FOAM.inner + RIPPLE.speed * tau;
      const rippleAlpha = 0.4 * (1 - smooth01(tau / RIPPLE.fade));
      ripple.visible = rippleAlpha > 0;
      if (ripple.visible)
        fillRing(
          ripple,
          (r) => rippleR + (r - 1) * (RIPPLE.width + 0.05 * tau),
          (r) => (r === 1 ? rippleAlpha : 0),
          phases,
        );
    },
    setScale(pxPerUnit) {
      scaleU.value = pxPerUnit;
    },
    dispose() {
      sprayGeo.dispose();
      sprayMat.dispose();
      for (const m of [foam, ripple]) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
      bagGeo.dispose();
      bagMat.dispose();
    },
  };
}
