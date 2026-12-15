// Prompt store.
//
// The built-in prompts live in server/content/<game>.json (edit those in the
// repo to change the defaults). When a host edits prompts in the lobby, the
// whole edited list for that game is saved to DATA_DIR/prompts/<game>.json and
// used instead of the built-in file until someone resets it.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { cleanText, closeEnough, normalize } from './util.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE_DIR = path.join(HERE, 'content');
export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(HERE, '..', 'data'));
const EDIT_DIR = path.join(DATA_DIR, 'prompts');

export const PACK_IDS = ['classic', 'christmas', 'spicy'];
const MAX_PER_PACK = 1000;
const MAX_LIST = 8;

/**
 * What one prompt looks like for each game. `kind: 'text'` prompts are stored
 * as plain strings in the JSON files; the others are objects with these keys.
 */
export const SCHEMAS = {
  fibfinder: {
    kind: 'fact',
    fields: [
      { key: 'q', label: 'Fact (put _____ where the answer goes)', max: 200, long: true },
      { key: 'a', label: 'Real answer', max: 40 },
      { key: 'alt', label: 'Also accept (comma-separated, optional)', max: 40, list: true, optional: true },
      { key: 'decoys', label: 'House lies (comma-separated, optional)', max: 40, list: true, optional: true },
    ],
  },
  fibfinder_about: {
    kind: 'about',
    fields: [
      { key: 'q', label: 'Question (use {name} for the player and _____ for their answer)', max: 160, long: true },
      { key: 'decoys', label: 'Fake-answer ideas (comma-separated, optional)', max: 40, list: true, optional: true },
    ],
  },
  whosaid: { kind: 'text', fields: [{ key: 'q', label: 'Question', max: 150, long: true }] },
  twotruths: {
    kind: 'topic',
    fields: [
      { key: 't', label: 'Topic', max: 40 },
      { key: 'h', label: 'Hint (optional)', max: 100, optional: true },
    ],
  },
  mostlikely: { kind: 'text', fields: [{ key: 'q', label: 'Who’s most likely to…', max: 120, long: true }] },
  cameraroll: { kind: 'text', fields: [{ key: 'q', label: 'Find a photo of…', max: 120, long: true }] },
  duel: { kind: 'text', fields: [{ key: 'q', label: 'Prompt', max: 150, long: true }] },
};

export function registerSchema(gameId, schema) {
  SCHEMAS[gameId] = schema;
}

const schemaFor = (gameId) => {
  const s = SCHEMAS[gameId];
  if (!s) throw new Error('That game has no prompts to edit.');
  return s;
};

// ---- validation -------------------------------------------------------------

const PACK_NAMES = { classic: 'Classic', christmas: 'Christmas', spicy: 'Spicy' };

function toList(value) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(',');
  return raw.map((v) => cleanText(v, 200)).filter(Boolean);
}

/** Cleans one prompt into its stored form, or throws a readable error. */
function cleanItem(schema, item, where) {
  const src = typeof item === 'string' ? { [schema.fields[0].key]: item } : item && typeof item === 'object' ? item : {};
  const out = {};
  for (const f of schema.fields) {
    if (f.list) {
      const list = toList(src[f.key]);
      const tooLong = list.find((v) => v.length > f.max);
      if (tooLong) throw new Error(`${where}: "${tooLong.slice(0, 30)}…" is too long (max ${f.max} characters).`);
      const seen = new Set();
      const unique = list.filter((v) => {
        const k = normalize(v);
        if (!k || seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      if (unique.length > MAX_LIST) throw new Error(`${where}: keep it to ${MAX_LIST} or fewer in "${f.label}".`);
      if (unique.length || !f.optional) out[f.key] = unique;
      continue;
    }
    const value = cleanText(src[f.key], 1000);
    if (value.length > f.max) throw new Error(`${where}: "${value.slice(0, 30)}…" is too long (max ${f.max} characters).`);
    if (!value && !f.optional) throw new Error(`${where}: "${f.label.replace(/\s*\(.*\)$/, '')}" can't be empty.`);
    if (value || !f.optional) out[f.key] = value;
  }

  if (schema.kind === 'about') {
    const blanks = out.q.match(/_{3,}/g) || [];
    if (blanks.length !== 1) throw new Error(`${where}: the question needs exactly one _____ blank for the answer.`);
    out.q = out.q.replace(/_{3,}/, '_____').replace(/\{\s*name\s*\}/gi, '{name}');
    if (!out.q.includes('{name}')) throw new Error(`${where}: put {name} where the player's name goes.`);
    if (!out.decoys) out.decoys = [];
  }

  if (schema.kind === 'fact') {
    const blanks = out.q.match(/_{3,}/g) || [];
    if (blanks.length !== 1) throw new Error(`${where}: the fact needs exactly one _____ blank.`);
    out.q = out.q.replace(/_{3,}/, '_____');
    const truths = [out.a, ...(out.alt || [])];
    const clash = (out.decoys || []).find((d) => closeEnough(d, truths));
    if (clash) throw new Error(`${where}: the house lie "${clash}" is the same as the real answer.`);
    if (!out.decoys) out.decoys = [];
  }
  return schema.kind === 'text' ? out.q : out;
}

const itemKey = (schema, item) => normalize(schema.kind === 'text' ? item : schema.kind === 'topic' ? `${item.t} ${item.h || ''}` : item.q);

/** Validates a whole prompt set ({classic:[], christmas:[], spicy:[]}). */
export function validatePacks(gameId, input) {
  const schema = schemaFor(gameId);
  if (!input || typeof input !== 'object') throw new Error('Those prompts look broken. Nothing was saved.');
  const packs = {};
  let total = 0;
  for (const pack of PACK_IDS) {
    const list = input[pack] ?? [];
    if (!Array.isArray(list)) throw new Error(`The ${PACK_NAMES[pack]} pack must be a list.`);
    if (list.length > MAX_PER_PACK) throw new Error(`The ${PACK_NAMES[pack]} pack has more than ${MAX_PER_PACK} prompts.`);
    const seen = new Set();
    packs[pack] = [];
    list.forEach((item, i) => {
      const clean = cleanItem(schema, item, `${PACK_NAMES[pack]} #${i + 1}`);
      const key = itemKey(schema, clean);
      if (seen.has(key)) return; // drop exact duplicates quietly
      seen.add(key);
      packs[pack].push(clean);
    });
    total += packs[pack].length;
  }
  if (!total) throw new Error('Keep at least one prompt.');
  return packs;
}

// ---- files --------------------------------------------------------------------

/** Pretty JSON with one prompt per line, so the files are easy to edit by hand. */
const inlineJSON = (item) => {
  if (typeof item === 'string') return JSON.stringify(item);
  const parts = Object.entries(item).map(([k, v]) => `${JSON.stringify(k)}: ${Array.isArray(v)
    ? `[${v.map((x) => JSON.stringify(x)).join(', ')}]`
    : JSON.stringify(v)}`);
  return `{ ${parts.join(', ')} }`;
};

export function formatPacks(packs, help) {
  const lines = ['{'];
  const keys = [...(help ? ['_help'] : []), ...PACK_IDS];
  keys.forEach((key, k) => {
    const comma = k < keys.length - 1 ? ',' : '';
    if (key === '_help') {
      lines.push(`  "_help": ${JSON.stringify(help)}${comma}`);
      return;
    }
    const items = packs[key] || [];
    if (!items.length) {
      lines.push(`  "${key}": []${comma}`);
      return;
    }
    lines.push(`  "${key}": [`);
    items.forEach((item, i) => lines.push(`    ${inlineJSON(item)}${i < items.length - 1 ? ',' : ''}`));
    lines.push(`  ]${comma}`);
  });
  lines.push('}');
  return `${lines.join('\n')}\n`;
}

function readJSON(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

const base = new Map(); // gameId -> { packs, help }
const edited = new Map(); // gameId -> packs (only when a saved edit exists)
const playable = new Map(); // gameId -> packs normalised to objects, for the games

function loadBase(gameId) {
  if (base.has(gameId)) return base.get(gameId);
  const file = path.join(BASE_DIR, `${gameId}.json`);
  const raw = readJSON(file);
  let packs;
  try {
    packs = validatePacks(gameId, raw);
  } catch (err) {
    throw new Error(`server/content/${gameId}.json: ${err.message}`);
  }
  const entry = { packs, help: typeof raw._help === 'string' ? raw._help : '' };
  base.set(gameId, entry);
  return entry;
}

function loadEdited(gameId) {
  if (edited.has(gameId)) return edited.get(gameId);
  const file = path.join(EDIT_DIR, `${gameId}.json`);
  let packs = null;
  if (fs.existsSync(file)) {
    try {
      packs = validatePacks(gameId, readJSON(file));
    } catch (err) {
      console.warn(`Ignoring saved prompts in ${file}: ${err.message}`);
    }
  }
  edited.set(gameId, packs);
  return packs;
}

const toPlayable = (schema, packs) => Object.fromEntries(
  PACK_IDS.map((p) => [p, packs[p].map((item) => (schema.kind === 'text' ? { q: item } : { ...item }))]),
);

/** The prompts games draw from: saved edits if there are any, else the built-in set. */
export function getPacks(gameId) {
  if (!playable.has(gameId)) {
    const schema = schemaFor(gameId);
    playable.set(gameId, toPlayable(schema, loadEdited(gameId) || loadBase(gameId).packs));
  }
  return playable.get(gameId);
}

/** The built-in prompts, ignoring any saved edits. */
export function getDefaultPacks(gameId) {
  return toPlayable(schemaFor(gameId), loadBase(gameId).packs);
}

/** Everything the lobby editor needs. */
export function getEditable(gameId) {
  const schema = schemaFor(gameId);
  const saved = loadEdited(gameId);
  return { game: gameId, kind: schema.kind, packs: saved || loadBase(gameId).packs, edited: !!saved };
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

export function savePacks(gameId, input) {
  const packs = validatePacks(gameId, input);
  try {
    writeAtomic(path.join(EDIT_DIR, `${gameId}.json`), formatPacks(packs, loadBase(gameId).help));
  } catch (err) {
    console.error('Could not save prompts:', err);
    throw new Error("The server couldn't save the prompts (its data folder isn't writable).");
  }
  edited.set(gameId, packs);
  playable.delete(gameId);
  return getEditable(gameId);
}

export function resetPacks(gameId) {
  schemaFor(gameId);
  const file = path.join(EDIT_DIR, `${gameId}.json`);
  try {
    fs.rmSync(file, { force: true });
  } catch (err) {
    console.error('Could not reset prompts:', err);
    throw new Error("The server couldn't reset the prompts.");
  }
  edited.set(gameId, null);
  playable.delete(gameId);
  return getEditable(gameId);
}

/** Loads every game's built-in prompts once at startup so broken JSON fails fast. */
export function checkAllPrompts() {
  for (const id of Object.keys(SCHEMAS)) {
    loadBase(id);
    loadEdited(id);
  }
}

// ---- edit PIN -----------------------------------------------------------------

const PIN = String(process.env.EDIT_PIN || '').trim();
const pinDigest = (v) => crypto.createHash('sha256').update(String(v ?? '')).digest();
const failures = new Map(); // client key -> { count, until }
const MAX_TRIES = 5;
const LOCKOUT_MS = 10 * 60_000;

export const editLocked = () => PIN.length > 0;

/** Throws unless editing is open or `pin` matches EDIT_PIN. Rate-limited per client. */
export function checkPin(pin, clientKey) {
  if (!PIN) return;
  const now = Date.now();
  let f = failures.get(clientKey);
  if (f && f.until > now) throw new Error('Too many wrong PINs. Try again in a few minutes.');
  if (crypto.timingSafeEqual(pinDigest(pin), pinDigest(PIN))) {
    failures.delete(clientKey);
    return;
  }
  if (!f || now - f.first > LOCKOUT_MS) f = { count: 0, first: now, until: 0 };
  f.count += 1;
  if (f.count >= MAX_TRIES) Object.assign(f, { count: 0, first: now, until: now + LOCKOUT_MS });
  failures.set(clientKey, f);
  if (failures.size > 5000) failures.clear(); // keep memory bounded
  throw new Error(pin ? 'Wrong edit PIN.' : 'Enter the edit PIN to save changes.');
}
