/**
 * Rewrites only the entry part of the nominal block of params.json (landing target and the full
 * flight to the final shutdown after splashdown) and nominal-path.json, with the current burns and
 * lunar phase.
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
console.log(`De frenado: EI + ${((n.drogueMet ?? NaN) - eiT).toFixed(1)} s, ${n.drogueSpeed?.toFixed(1)} m/s, a ${n.drogueTargetMiss?.toFixed(2)} km del objetivo`);
console.log(`Pico de g: ${n.peakG?.toFixed(2)} g · apagón EI + ${((n.blackoutStart ?? NaN) - eiT).toFixed(0)} s a EI + ${((n.blackoutEnd ?? NaN) - eiT).toFixed(0)} s`);
console.log(`Principales (5.400 ft): ${((n.mainsMet ?? NaN) - (n.drogueMet ?? NaN)).toFixed(1)} s después de los de frenado, a ${n.mainsSpeed?.toFixed(1)} m/s`);
console.log(`Amerizaje (E15): MET ${formatMet(n.splashdownMet ?? NaN)}, EI + ${((n.splashdownMet ?? NaN) - eiT).toFixed(1)} s (${((n.splashdownMet ?? NaN) - (n.mainsMet ?? NaN)).toFixed(1)} s bajo los principales), ${n.splashdownSpeed?.toFixed(2)} m/s, a ${n.splashdownTargetMiss?.toFixed(2)} km del objetivo`);
console.log(`Masa: ${n.splashdownMass?.toFixed(0)} kg al tocar el agua, ${n.floatMass?.toFixed(0)} kg a flote (control [ORG]: 9.299 kg)`);
console.log(`Apagado final: MET ${formatMet(s.outcome?.t ?? NaN)} (${s.outcome?.kind})`);
console.log(`params.json y nominal-path.json (${points} puntos) actualizados.`);
