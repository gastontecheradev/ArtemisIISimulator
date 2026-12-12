import { describe, expect, it } from 'vitest';
import { phoneMapStage } from '../src/render/scene';
import { advance } from '../src/sim/advance';
import { play } from '../src/sim/commands';
import { MOON_SOI } from '../src/sim/constants';
import { MISSION_PARAMS } from '../src/sim/mission/params';
import { createInitialState, ephemerisOf } from '../src/sim/state';
import { length, sub } from '../src/sim/math/vec3';

describe('Phone map framing by stage', () => {
  it('follows the nominal mission: Earth, whole mission, Moon, whole mission, Earth', () => {
    let s = play(createInitialState(MISSION_PARAMS, { headless: true, autoCrew: true }));
    const stages: string[] = [];
    const take = (): void => {
      const stage = phoneMapStage(s);
      const key = stage ? `${stage.target} ${stage.radius.toFixed(0)}` : 'mission';
      if (stages[stages.length - 1] !== key) stages.push(key);
      // The spacecraft is inside the framed vicinity. The low Earth scale comes back at E13 (as in
      // the inset), with the capsule still ~11,300 km out: it enters the view from its edge.
      if (stage) {
        const eph = ephemerisOf(s);
        const body = stage.target === 'moon' ? eph.moon(s.t).r : eph.earth(s.t).r;
        const back = stage.target === 'earth' && stage.radius === 9000 && s.vehicle.cmSeparated;
        expect(length(sub(s.ship.r, body))).toBeLessThan(stage.radius * (back ? 1.3 : 1));
      }
    };
    take();
    while (!s.outcome) {
      const next = advance(s, 600, Infinity);
      // A state that no longer advances (paused) would loop forever: the stages so far must match.
      if (next === s) break;
      s = next;
      take();
    }
    expect(s.outcome?.kind).toBe('success');
    expect(stages).toEqual(['earth 9000', 'earth 95000', 'mission', `moon ${((12000 + MOON_SOI * 1.1) / 2).toFixed(0)}`, 'mission', 'earth 95000', 'earth 9000']);
  }, 120000);
});
