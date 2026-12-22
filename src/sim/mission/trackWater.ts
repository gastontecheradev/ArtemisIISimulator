import { LAUNCH_LATITUDE_DEG, LAUNCH_LONGITUDE_DEG, MODEL_PLANE_AZIMUTH_DEG } from '../constants';
import mask from './track-water.json';

/**
 * Geographic latitude and longitude (degrees, east positive) of a point of the model's ground track,
 * given by its ground angle (rad, east of the pad positive, fixed to the Earth: groundAngle in
 * entryGuidance.ts). The track is the great circle through LC‑39B with the azimuth of the model's
 * plane, the same mapping the 3D view uses to lay the Earth texture (earthGeoMatrix in
 * render/bodies.ts): point = cos θ·up + sin θ·heading.
 */
export function trackLatLon(angle: number): { lat: number; lon: number } {
  const rad = Math.PI / 180;
  const lat0 = LAUNCH_LATITUDE_DEG * rad;
  const lon0 = LAUNCH_LONGITUDE_DEG * rad;
  const az = MODEL_PLANE_AZIMUTH_DEG * rad;
  const up = [Math.cos(lat0) * Math.cos(lon0), Math.cos(lat0) * Math.sin(lon0), Math.sin(lat0)];
  const east = [-Math.sin(lon0), Math.cos(lon0), 0];
  const north = [-Math.sin(lat0) * Math.cos(lon0), -Math.sin(lat0) * Math.sin(lon0), Math.cos(lat0)];
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const g = [0, 1, 2].map((k) => c * up[k] + s * (Math.sin(az) * east[k] + Math.cos(az) * north[k]));
  return { lat: Math.asin(Math.max(-1, Math.min(1, g[2]))) / rad, lon: Math.atan2(g[1], g[0]) / rad };
}

interface TrackMask {
  readonly count: number;
  readonly start: boolean;
  readonly changes: readonly number[];
}

const MASK: TrackMask = mask;

/**
 * Whether the ground under a ground angle is water, from NASA's Earth texture sampled every ~1 km
 * along the track (scripts/extract-track-water.ts → track-water.json): the nearest sample.
 */
export function isWaterAt(angle: number): boolean {
  const n = MASK.count;
  const i = ((Math.round((angle / (2 * Math.PI)) * n) % n) + n) % n;
  // Number of changes at or before i: binary search over the sorted indices.
  let lo = 0;
  let hi = MASK.changes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (MASK.changes[mid] <= i) lo = mid + 1;
    else hi = mid;
  }
  return lo % 2 === 0 ? MASK.start : !MASK.start;
}
