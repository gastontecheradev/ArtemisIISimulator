/**
 * Land and water along the model's ground track (stage 3 of the entry plan, §4.2): in the model
 * every orbit lies in one plane, so the ground track is always the same great circle through the
 * pad, heading east (MODEL_PLANE_AZIMUTH_DEG). This script samples NASA's Earth texture (the same
 * one the 3D view draws: Blue Marble, April) every ~1 km around that circle and writes
 * src/sim/mission/track-water.json, which sim/mission/trackWater.ts reads to tell a splashdown from
 * a landing on the ground.
 *
 * Texture and resolution: inside the pad patch (render/earthDetail.ts: 100° W–32° W, 11° N–45° N,
 * ~1.85 km per pixel) the patch, elsewhere the 4K global texture (~9.8 km per pixel at the equator).
 * The nominal splashdown, the Gulf of Mexico and Florida fall inside the patch. WebP, the format the
 * app shows (the JPG differs by up to ~1 km on a coast). Bilinear interpolation of a water index
 * (blue minus the larger of red and green: the ocean is blue, from the deep (3, 5, 20) to the
 * shelves (26, 71, 129); land is green, brown, ochre or white), with water above WATER_INDEX. Sea
 * ice and snow read as land; lakes and wide rivers as water.
 *
 * Output: run lengths, so the file stays small. `count` samples at ground angles 2π·i/count (east of
 * the pad positive, fixed to the Earth), `start` says whether sample 0 is water and `changes` lists
 * the indices where land and water alternate.
 *
 * Run: npm run track-water
 */
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { EARTH_DETAIL } from '../src/render/earthDetail';
import { R_EARTH } from '../src/sim/constants';
import { trackLatLon } from '../src/sim/mission/trackWater';

const ROOT = resolve(import.meta.dirname, '..');
const NASA = resolve(ROOT, 'public/assets/nasa');
const OUT = resolve(ROOT, 'src/sim/mission/track-water.json');

/** Sample spacing along the great circle (km). */
const STEP_KM = 1;
/**
 * Blue minus max(red, green) (0–255) above which a texel is water. Chosen from the texture along the
 * track: the deep ocean (abyssal plains, darkened by the bathymetry) gives 13–17, the shelves 40–60,
 * vegetation and deserts below 0, snow and ice ~0–5; the coastal texels fall in between.
 */
const WATER_INDEX = 8;

interface Image {
  readonly data: Buffer;
  readonly width: number;
  readonly height: number;
  readonly channels: number;
}

async function load(base: string): Promise<Image> {
  const webp = resolve(NASA, `${base}.webp`);
  const file = existsSync(webp) ? webp : resolve(NASA, `${base}.jpg`);
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

/** Water index (blue − max(red, green)) at fractional pixel coordinates, bilinear; x wraps around if `wrap`. */
function waterIndex(img: Image, x: number, y: number, wrap: boolean): number {
  const at = (i: number, j: number): number => {
    const ii = wrap ? ((i % img.width) + img.width) % img.width : Math.min(img.width - 1, Math.max(0, i));
    const jj = Math.min(img.height - 1, Math.max(0, j));
    const k = (jj * img.width + ii) * img.channels;
    return img.data[k + 2] - Math.max(img.data[k], img.data[k + 1]);
  };
  const x0 = Math.floor(x - 0.5);
  const y0 = Math.floor(y - 0.5);
  const fx = x - 0.5 - x0;
  const fy = y - 0.5 - y0;
  const top = at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx;
  const bottom = at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx;
  return top * (1 - fy) + bottom * fy;
}

async function main(): Promise<void> {
  const globe = await load('earth-day-4k');
  const patch = await load(EARTH_DETAIL.name);
  const count = Math.round((2 * Math.PI * R_EARTH) / STEP_KM);
  const water: boolean[] = [];
  let inPatch = 0;
  for (let i = 0; i < count; i++) {
    const { lat, lon } = trackLatLon((2 * Math.PI * i) / count);
    const d = EARTH_DETAIL;
    let index: number;
    if (lon >= d.lonMin && lon <= d.lonMax && lat >= d.latMin && lat <= d.latMax) {
      const x = ((lon - d.lonMin) / (d.lonMax - d.lonMin)) * patch.width;
      const y = ((d.latMax - lat) / (d.latMax - d.latMin)) * patch.height;
      index = waterIndex(patch, x, y, false);
      inPatch++;
    } else {
      // Equirectangular, as the 3D shader samples it: u = lon/360 + 0.5, row 0 at 90° N.
      const x = (lon / 360 + 0.5) * globe.width;
      const y = ((90 - lat) / 180) * globe.height;
      index = waterIndex(globe, x, y, true);
    }
    water.push(index > WATER_INDEX);
  }
  const changes: number[] = [];
  for (let i = 1; i < count; i++) if (water[i] !== water[i - 1]) changes.push(i);
  const out = {
    source: 'NASA Visible Earth, Blue Marble (April): earth-day-pad inside the pad patch, earth-day-4k elsewhere (WebP)',
    stepKm: STEP_KM,
    waterIndex: WATER_INDEX,
    count,
    start: water[0],
    changes,
  };
  writeFileSync(OUT, `${JSON.stringify(out)}\n`);
  const wet = water.filter(Boolean).length;
  console.log(`track-water.json: ${count} samples (${inPatch} in the pad patch), ${changes.length} coast crossings, ${((100 * wet) / count).toFixed(1)} % water`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
