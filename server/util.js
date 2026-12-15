import crypto from 'node:crypto';

export function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function pick(arr) {
  return arr[crypto.randomInt(arr.length)];
}

export function randomId(bytes = 12) {
  return crypto.randomBytes(bytes).toString('base64url');
}

// Room codes avoid vowels (no accidental words) and look-alike letters.
const CODE_CHARS = 'BCDFGHJKLMNPQRSTVWXZ';
export function roomCode(len = 4) {
  let s = '';
  for (let i = 0; i < len; i++) s += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
  return s;
}

export function cleanText(value, max) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

// Loose comparison key: lowercase, no accents, no punctuation, no articles.
export function normalize(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(a|an|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// True when a guess is effectively the same as one of the targets.
export function closeEnough(guess, targets) {
  const g = normalize(guess).replace(/ /g, '');
  if (!g) return false;
  return targets.some((t) => {
    const n = normalize(t).replace(/ /g, '');
    if (!n) return false;
    if (g === n) return true;
    // allow plurals / tiny typos on longer answers
    const tolerance = n.length >= 9 ? 2 : n.length >= 4 ? 1 : 0;
    return levenshtein(g, n) <= tolerance;
  });
}

/**
 * Draws items from the enabled content packs without repeating anything the
 * room has already seen (until the pool runs dry, then it starts over).
 */
export function buildDeck(packs, enabled, used) {
  const pool = [];
  for (const [packId, items] of Object.entries(packs)) {
    if (!enabled[packId]) continue;
    // Keyed by text (not position) so edits to the list don't reshuffle what counts as "seen".
    items.forEach((item, i) => pool.push({ ...item, pack: packId, key: `${packId}:${item.q ?? item.t ?? i}` }));
  }
  let fresh = pool.filter((p) => !used.has(p.key));
  if (fresh.length < Math.min(8, pool.length)) {
    for (const p of pool) used.delete(p.key);
    fresh = pool;
  }
  return shuffle(fresh);
}
