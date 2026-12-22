/**
 * Rewrites only the entry part of the nominal block of params.json (landing target and the full
 * flight to the drogue altitude) and nominal-path.json, with the current burns and lunar phase.
 * For changes that only touch the entry (after E13), where the free return does not need to be
 * tuned again. `npm run tune` does the same at its end.
 *
 * Usage: npm run entry
 */
import { formatMet } from '../src/sim/format';
import { MISSION_PARAMS } from '../src/sim/mission/params';
import { R_EARTH } from '../src/sim/constants';
import { saveParams, withNominalEntry } from './lib/calibration';
import { writeNominalPath } from './lib/nominal-path';

const { params, state: s } = withNominalEntry(MISSION_PARAMS);
saveParams(params);
const points = writeNominalPath(params);
const n = params.nominal;
const eiT = n.eiMet;
const raise = s.record.cmRaise;
const target = n.landingTarget?.angleDeg ?? NaN;
console.log(`EI: MET ${formatMet(eiT)}, γ = ${n.eiFpaDeg.toFixed(4)}°, V = ${n.eiSpeed.toFixed(4)} km/s`);
console.log(`Encendido de elevación del CM: ${raise ? `${raise.duration.toFixed(2)} s, ${(raise.dv * 1000).toFixed(3)} m/s en MET ${formatMet(raise.t)}` : 'no'}`);
console.log(`Objetivo de amerizaje: ${target.toFixed(4)}° (${(((target * Math.PI) / 180) * R_EARTH).toFixed(0)} km) al este de la plataforma sobre la traza`);
console.log(`De frenado (23.400 ft): EI + ${((n.drogueMet ?? NaN) - eiT).toFixed(1)} s, a ${n.drogueTargetMiss?.toFixed(2)} km del objetivo`);
console.log(`Pico de g: ${n.peakG?.toFixed(2)} g · apagón EI + ${((n.blackoutStart ?? NaN) - eiT).toFixed(0)} s a EI + ${((n.blackoutEnd ?? NaN) - eiT).toFixed(0)} s`);
console.log(`params.json y nominal-path.json (${points} puntos) actualizados.`);
