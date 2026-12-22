import { BodyState } from './bodies';
import { EARTH_ROTATION_IN_PLANE, R_EARTH } from './constants';
import { Vec3, length, sub } from './math/vec3';

/*
 * The model's air, in three pieces (since session 60, stage 1 of docs/plan-entrada-amerizaje.md, D4):
 * - Below 25 km, the U.S. Standard Atmosphere 1976 [USSA76]: temperature in layers of constant
 *   gradient in geopotential altitude, pressure from hydrostatic equilibrium and density from the
 *   ideal gas law. Until then a single exponential of Vallado's table went from 0 to 25 km: it held
 *   14 % less air than the real column, with 0.31 kg/m³ at 10 km against 0.41.
 * - From 25 km up, Vallado's layered table [VAL], unchanged.
 * - From the top of the standard's isothermal layer (20.06 km) to 25 km, the standard eased into the
 *   table (its logarithm, linearly in altitude), so that the density is continuous at 25 km, where
 *   the standard lies 2.8 % above the table. Modelling choice: without it the drag would jump there,
 *   and the integrator must not cross a jump blindly.
 * Temperature, and with it the speed of sound and the Mach number, follow the standard up to 86 km;
 * above, its 86 km value is held. Up there the speed of sound loses its meaning in the rarefied air,
 * and the capsule's aerodynamics depends on velocity, not on Mach (plan, §4.1).
 *
 * [USSA76] NOAA, NASA and USAF, "U.S. Standard Atmosphere, 1976", NOAA‑S/T 76‑1562, October 1976.
 *          Primary. Defining constants (section 1.2) and temperature layers (table 4).
 * [VAL]    D. A. Vallado, "Fundamentals of Astrodynamics and Applications", table 8‑4 (derived from
 *          the U.S. Standard Atmosphere 1976). Each row: base altitude (km), density at the base
 *          (kg/m³) and scale height (km). Its first row, [0, 1.225, 7.249], is the one the standard replaced.
 */

/** [USSA76] defining constants: universal gas constant (J/(mol·K)), sea-level mean molar mass (kg/mol), standard gravity (m/s²). */
const GAS_CONSTANT = 8.31432;
const MOLAR_MASS = 0.0289644;
const G_STANDARD = 9.80665;
/** [USSA76] Earth radius used to convert geometric altitude to geopotential altitude (km). */
const R_GEOPOTENTIAL = 6356.766;
/** [USSA76] ratio of specific heats of air, for the speed of sound. */
const GAMMA = 1.4;
/** Specific gas constant of air (J/(kg·K)). */
const R_AIR = GAS_CONSTANT / MOLAR_MASS;
/** [USSA76] sea-level pressure (Pa) and temperature (K). */
export const SEA_LEVEL_PRESSURE = 101325;
export const SEA_LEVEL_TEMPERATURE = 288.15;
/** g0·M0/R* in K per km: a layer's pressure law has this over its gradient as exponent. */
const HYDROSTATIC = ((G_STANDARD * MOLAR_MASS) / GAS_CONSTANT) * 1000;

/**
 * [USSA76] table 4: base geopotential altitude (km) and temperature gradient (K/km) of each layer,
 * up to 84.852 km of geopotential altitude, which is 86 km geometric.
 */
const STANDARD_GRADIENTS: readonly (readonly [number, number])[] = [
  [0, -6.5],
  [11, 0],
  [20, 1],
  [32, 2.8],
  [47, 0],
  [51, -2.8],
  [71, -2],
];
const STANDARD_TOP = 84.852;

interface StandardLayer {
  /** Base geopotential altitude (km). */
  readonly h: number;
  /** Temperature gradient (K/km). */
  readonly gradient: number;
  /** Temperature (K) and pressure (Pa) at the base. */
  readonly t: number;
  readonly p: number;
}

/** Temperature and pressure at a geopotential altitude inside a layer (from its base up). */
function withinLayer(layer: StandardLayer, h: number): { t: number; p: number } {
  const dh = h - layer.h;
  if (layer.gradient === 0) return { t: layer.t, p: layer.p * Math.exp((-HYDROSTATIC * dh) / layer.t) };
  const t = layer.t + layer.gradient * dh;
  return { t, p: layer.p * Math.pow(layer.t / t, HYDROSTATIC / layer.gradient) };
}

/** The standard's layers with their base temperature and pressure, built up from sea level. */
const STANDARD: readonly StandardLayer[] = (() => {
  const layers: StandardLayer[] = [];
  let base = { t: SEA_LEVEL_TEMPERATURE, p: SEA_LEVEL_PRESSURE };
  STANDARD_GRADIENTS.forEach(([h, gradient], i) => {
    const layer = { h, gradient, ...base };
    layers.push(layer);
    base = withinLayer(layer, i + 1 < STANDARD_GRADIENTS.length ? STANDARD_GRADIENTS[i + 1][0] : STANDARD_TOP);
  });
  return layers;
})();

const geopotential = (z: number): number => (R_GEOPOTENTIAL * z) / (R_GEOPOTENTIAL + z);
const geometric = (h: number): number => (R_GEOPOTENTIAL * h) / (R_GEOPOTENTIAL - h);

/** Temperature (K) and pressure (Pa) of the standard at a geometric altitude (km), from sea level to 86 km. */
function standardAt(z: number): { t: number; p: number } {
  const h = Math.min(geopotential(Math.max(0, z)), STANDARD_TOP);
  let i = STANDARD.length - 1;
  while (i > 0 && h < STANDARD[i].h) i--;
  return withinLayer(STANDARD[i], h);
}

const VALLADO_LAYERS: readonly (readonly [number, number, number])[] = [
  [25, 3.899e-2, 6.349],
  [30, 1.774e-2, 6.682],
  [40, 3.972e-3, 7.554],
  [50, 1.057e-3, 8.382],
  [60, 3.206e-4, 7.714],
  [70, 8.77e-5, 6.549],
  [80, 1.905e-5, 5.799],
  [90, 3.396e-6, 5.382],
  [100, 5.297e-7, 5.877],
  [110, 9.661e-8, 7.263],
  [120, 2.438e-8, 9.473],
  [130, 8.484e-9, 12.636],
  [140, 3.845e-9, 16.149],
  [150, 2.07e-9, 22.523],
  [180, 5.464e-10, 29.74],
];
/** Where the table takes over from the standard (km). */
const TABLE_FROM = VALLADO_LAYERS[0][0];
/** Geometric altitudes (km) of the tropopause and of the top of the isothermal layer (11 and 20 km geopotential). */
const TROPOPAUSE = geometric(STANDARD[1].h);
const EASE_FROM = geometric(STANDARD[2].h);

function standardDensity(z: number): number {
  const { t, p } = standardAt(z);
  return p / (R_AIR * t);
}
/** Logarithm of table over standard at 25 km (≈ −0.028): the easing between 20.06 and 25 km. */
const EASE_LN = Math.log(VALLADO_LAYERS[0][1] / standardDensity(TABLE_FROM));

/** Below 25 km: the standard, eased into the table from the top of its isothermal layer. */
function lowerDensity(z: number): number {
  const rho = standardDensity(z);
  return z <= EASE_FROM ? rho : rho * Math.exp((EASE_LN * (z - EASE_FROM)) / (TABLE_FROM - EASE_FROM));
}

/** Above this altitude drag is neglected (the simulator's orbital flight has no atmosphere). */
export const ATMOSPHERE_TOP = 200; // km

/** Air density (kg/m³) at an altitude in km. */
export function airDensity(altitude: number): number {
  if (altitude >= ATMOSPHERE_TOP) return 0;
  const h = Math.max(0, altitude);
  if (h < TABLE_FROM) return lowerDensity(h);
  let i = VALLADO_LAYERS.length - 1;
  while (i > 0 && h < VALLADO_LAYERS[i][0]) i--;
  const [h0, rho0, scale] = VALLADO_LAYERS[i];
  return rho0 * Math.exp(-(h - h0) / scale);
}

/** [USSA76] sea-level density, P0 / (R·T0) = 1.2250 kg/m³. */
export const SEA_LEVEL_DENSITY = airDensity(0);

/**
 * Air temperature (K) at an altitude in km: the standard's molecular-scale temperature, which is
 * the kinetic temperature below 80 km and within 0.04 % of it up to 86 km. Above 86 km, held.
 */
export const airTemperature = (altitude: number): number => standardAt(altitude).t;

/**
 * Air pressure (Pa) at an altitude in km, from the density and the temperature (ideal gas). Below
 * 20 km it is the standard's pressure; above, it follows the table's density.
 */
export const airPressure = (altitude: number): number => airDensity(altitude) * R_AIR * airTemperature(altitude);

/** Ambient pressure relative to sea level: it interpolates the engines' specific impulse. */
export const pressureRatio = (altitude: number): number => airPressure(altitude) / SEA_LEVEL_PRESSURE;

/** Speed of sound (km/s) at an altitude in km: √(γ·R·T), as the standard defines it. */
export const speedOfSound = (altitude: number): number => Math.sqrt(GAMMA * R_AIR * airTemperature(altitude)) / 1000;

/** Mach number of a velocity relative to the air (km/s) at an altitude in km. */
export const machNumber = (altitude: number, airSpeed: number): number => airSpeed / speedOfSound(altitude);

/**
 * Where the exponentials that stand for the standard in `ATMOSPHERE_LAYERS` start (km): the
 * standard's layer bases below 25 km, and the troposphere split in four, because its temperature
 * gradient bends the curve (the isothermal layer and the easing are close to an exponential already).
 */
const DRAWN_NODES = [0, 0.25, 0.5, 0.75, 1].map((f) => f * TROPOPAUSE).concat(EASE_FROM);

/**
 * The whole atmosphere as layers of exponentials, in the format of Vallado's table (base altitude in
 * km, density at the base in kg/m³, scale height in km): what the 3D drawing evaluates in its shader
 * (render/atmosphere.ts). Below 25 km, exponentials through the density at `DRAWN_NODES`, within
 * 0.5 % of it (the physics uses `airDensity`, which is exact); from 25 km up, the table itself.
 */
export const ATMOSPHERE_LAYERS: readonly (readonly [number, number, number])[] = [
  ...DRAWN_NODES.map((h0, i): readonly [number, number, number] => {
    const h1 = i + 1 < DRAWN_NODES.length ? DRAWN_NODES[i + 1] : TABLE_FROM;
    const rho0 = airDensity(h0);
    return [h0, rho0, (h1 - h0) / Math.log(rho0 / airDensity(h1))];
  }),
  ...VALLADO_LAYERS,
];

/**
 * Velocity of the air (and the ground) at a point: the atmosphere rotates with Earth.
 * The model is planar, so the component of Earth's rotation in the orbital
 * plane (that of the launch site) is used.
 */
export function airVelocity(r: Vec3, earth: BodyState): Vec3 {
  const rel = sub(r, earth.r);
  const w = EARTH_ROTATION_IN_PLANE;
  return { x: earth.v.x - w * rel.y, y: earth.v.y + w * rel.x, z: earth.v.z };
}

export const altitudeOver = (r: Vec3, earth: BodyState): number => length(sub(r, earth.r)) - R_EARTH;
