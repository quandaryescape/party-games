import { FibFinder } from './fibfinder.js';
import { WhoSaid } from './whosaid.js';
import { TwoTruths } from './twotruths.js';
import { MostLikely } from './mostlikely.js';
import { CameraRoll } from './cameraroll.js';
import { SCHEMAS } from '../prompts.js';

export const GAMES = {
  fibfinder: FibFinder,
  whosaid: WhoSaid,
  twotruths: TwoTruths,
  mostlikely: MostLikely,
  cameraroll: CameraRoll,
};

export function catalog() {
  return Object.values(GAMES).map((G) => {
    const schema = SCHEMAS[G.meta.id];
    return { ...G.meta, prompt: schema ? { kind: schema.kind, fields: schema.fields } : null };
  });
}

export const opts = (...values) => values.map((v) => ({ value: v, label: String(v) }));
