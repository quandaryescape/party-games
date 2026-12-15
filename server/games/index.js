import { FibFinder } from './fibfinder.js';
import { WhoSaid } from './whosaid.js';
import { TwoTruths } from './twotruths.js';
import { MostLikely } from './mostlikely.js';
import { CameraRoll } from './cameraroll.js';
import { PunchlineDuel } from './duel.js';
import { SCHEMAS } from '../prompts.js';

export const GAMES = {
  fibfinder: FibFinder,
  whosaid: WhoSaid,
  twotruths: TwoTruths,
  mostlikely: MostLikely,
  cameraroll: CameraRoll,
  duel: PunchlineDuel,
};

export function catalog() {
  return Object.values(GAMES).map((G) => {
    // A game can have more than one prompt list (Fib Finder: About us + Weird facts).
    const sets = G.meta.promptSets || [{ set: G.meta.id, label: null }];
    const prompts = sets
      .filter((s) => SCHEMAS[s.set])
      .map((s) => ({ ...s, kind: SCHEMAS[s.set].kind, fields: SCHEMAS[s.set].fields }));
    return { ...G.meta, prompts };
  });
}

export const opts = (...values) => values.map((v) => ({ value: v, label: String(v) }));
