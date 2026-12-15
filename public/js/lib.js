export {
  html,
  render,
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
  useLayoutEffect,
} from '/vendor/preact.js';

export const cx = (...parts) => parts.filter(Boolean).join(' ');

export const PACK_INFO = {
  classic: { label: 'Classic', emoji: '🎲' },
  christmas: { label: 'Christmas', emoji: '🎄' },
  spicy: { label: 'Spicy 18+', emoji: '🌶️' },
};

export function plural(n, word, many = `${word}s`) {
  return `${n} ${n === 1 ? word : many}`;
}

/** "A", "A & B", "A, B & C" */
export function joinNames(names) {
  const list = names.filter(Boolean);
  if (list.length <= 2) return list.join(' & ');
  return `${list.slice(0, -1).join(', ')} & ${list[list.length - 1]}`;
}
