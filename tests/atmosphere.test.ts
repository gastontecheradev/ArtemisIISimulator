import { describe, expect, it } from 'vitest';
import { AIR_COLUMN_KM } from '../src/render/atmosphere';
import {
  ATMOSPHERE_LAYERS,
  ATMOSPHERE_TOP,
  SEA_LEVEL_DENSITY,
  SEA_LEVEL_PRESSURE,
  airDensity,
  airPressure,
  airTemperature,
  machNumber,
  pressureRatio,
  speedOfSound,
} from '../src/sim/atmosphere';
import { G0 } from '../src/sim/vehicle';

/** The weight of the whole column is the sea-level pressure: column = p0 / (g0 · ρ0) ≈ 8.43 km of air at sea-level density. */
const REAL_COLUMN_KM = SEA_LEVEL_PRESSURE / (G0 * SEA_LEVEL_DENSITY) / 1000;

/** Density of the layered table at an altitude (the drawing's version of the air). */
function layeredDensity(h: number): number {
  const L = ATMOSPHERE_LAYERS;
  let i = L.length - 1;
  while (i > 0 && h < L[i][0]) i--;
  const [h0, rho, scale] = L[i];
  return rho * Math.exp(-(h - h0) / scale);
}

describe('Atmosphere of the physics', () => {
  it('below 25 km it is the U.S. Standard Atmosphere 1976', () => {
    // Plan, stage 1: ρ(10 km) = 0.4135 kg/m³ (±1 %) and the speed of sound at sea level, 340.3 m/s.
    expect(airDensity(10) / 0.4135).toBeGreaterThan(0.99);
    expect(airDensity(10) / 0.4135).toBeLessThan(1.01);
    expect(speedOfSound(0) * 1000).toBeCloseTo(340.3, 1);
    // Other values of the standard's tables (geometric altitude).
    expect(SEA_LEVEL_DENSITY).toBeCloseTo(1.225, 4);
    expect(pressureRatio(0)).toBeCloseTo(1, 9);
    expect(airPressure(10)).toBeCloseTo(26500, -1);
    expect(airTemperature(10)).toBeCloseTo(223.252, 2);
    expect(airDensity(5)).toBeCloseTo(0.73643, 4);
    expect(airDensity(20)).toBeCloseTo(0.08891, 4);
    // The tropopause: 11 km of geopotential altitude, 11.019 km geometric, at 216.65 K.
    expect(airTemperature(11.019)).toBeCloseTo(216.65, 2);
    expect(airTemperature(15)).toBeCloseTo(216.65, 6);
  });

  it('holds the real air column: ~8.4 km at sea-level density (±2 %)', () => {
    const dh = 0.001;
    let sum = 0;
    for (let h = dh / 2; h < ATMOSPHERE_TOP; h += dh) sum += airDensity(h) * dh;
    const column = sum / SEA_LEVEL_DENSITY;
    expect(column / REAL_COLUMN_KM).toBeGreaterThan(0.98);
    expect(column / REAL_COLUMN_KM).toBeLessThan(1.02);
  });

  it('keeps Vallado’s table from 25 km up, and the density is continuous where it takes over', () => {
    for (const [h, rho] of [
      [25, 3.899e-2],
      [30, 1.774e-2],
      [50, 1.057e-3],
      [100, 5.297e-7],
      [180, 5.464e-10],
    ]) {
      expect(airDensity(h)).toBe(rho);
      expect(ATMOSPHERE_LAYERS.find(([base]) => base === h)![1]).toBe(rho);
    }
    expect(airDensity(25 - 1e-9) / airDensity(25)).toBeCloseTo(1, 7);
    expect(airDensity(ATMOSPHERE_TOP)).toBe(0);
  });

  it('gives the temperature, the speed of sound and the Mach number up to 86 km', () => {
    expect(speedOfSound(20) * 1000).toBeCloseTo(295.07, 1);
    // 86 km: the standard's molecular-scale temperature at its top, 186.946 K; held above.
    expect(airTemperature(86)).toBeCloseTo(186.946, 2);
    expect(speedOfSound(86) * 1000).toBeCloseTo(274.1, 1);
    expect(airTemperature(121.92)).toBe(airTemperature(86));
    // Ideal gas: pressure, density and temperature agree everywhere.
    for (const h of [0, 7, 22, 40, 90]) expect(airPressure(h) / (airDensity(h) * 287.0531 * airTemperature(h))).toBeCloseTo(1, 4);
    expect(machNumber(0, 0.3403)).toBeCloseTo(1, 3);
    expect(machNumber(10, 0.59906)).toBeCloseTo(2, 3);
  });
});

describe('Atmosphere drawn in 3D', () => {
  it('holds the air of the physics: its layered table follows the density (0.5 %) and the column', () => {
    for (let h = 0; h < 25; h += 0.05) expect(Math.abs(layeredDensity(h) / airDensity(h) - 1)).toBeLessThan(0.005);
    for (let h = 25; h < ATMOSPHERE_TOP; h += 1) expect(layeredDensity(h) / airDensity(h)).toBeCloseTo(1, 9);
    // Closed form: each layer is an exponential up to the next base (the last one up to the top).
    const L = ATMOSPHERE_LAYERS;
    const column = L.reduce((acc, [h0, rho, scale], i) => {
      const top = i + 1 < L.length ? L[i + 1][0] : ATMOSPHERE_TOP;
      return acc + rho * scale * (1 - Math.exp(-(top - h0) / scale));
    }, 0);
    expect(column / SEA_LEVEL_DENSITY / AIR_COLUMN_KM).toBeCloseTo(1, 2);
  });

  it('normalizes with the real air column (until session 60 the table held 14 % less)', () => {
    // The optical depth is spread over AIR_COLUMN_KM; with the 1976 troposphere it is the real column.
    expect(AIR_COLUMN_KM / REAL_COLUMN_KM).toBeGreaterThan(0.98);
    expect(AIR_COLUMN_KM / REAL_COLUMN_KM).toBeLessThan(1.02);
  });
});
