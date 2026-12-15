import { io } from '/socket.io/socket.io.esm.min.js';

const SEAT_KEY = 'pg.seat';
const PROFILE_KEY = 'pg.profile';

function readJSON(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}
function writeJSON(key, value) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode etc. */
  }
}

function detectMode() {
  const m = location.pathname.match(/^\/tv(?:\/([a-z]{4,6}))?\/?$/i);
  if (m) return { mode: 'display', displayCode: (m[1] || new URLSearchParams(location.search).get('room') || '').toUpperCase() };
  return { mode: 'player', displayCode: '' };
}

const listeners = new Set();
export const store = {
  connected: false,
  catalog: null,
  avatars: [],
  state: null,
  offset: 0,
  toasts: [],
  restoring: true,
  seat: readJSON(SEAT_KEY),
  profile: readJSON(PROFILE_KEY) || { name: '', avatar: '' },
  inviteCode: (new URLSearchParams(location.search).get('room') || '').toUpperCase().slice(0, 6),
  ...detectMode(),
};

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function setStore(patch) {
  Object.assign(store, patch);
  const snapshot = { ...store };
  for (const fn of listeners) fn(snapshot);
}

let toastId = 0;
export function toast(message, kind = 'error') {
  const id = ++toastId;
  setStore({ toasts: [...store.toasts, { id, message, kind }] });
  setTimeout(() => setStore({ toasts: store.toasts.filter((t) => t.id !== id) }), 4000);
}

export const socket = io({ transports: ['websocket', 'polling'] });

export function emit(event, data = {}) {
  return new Promise((resolve) => {
    socket.timeout(12000).emit(event, data, (err, res) => {
      if (err) resolve({ ok: false, error: 'Connection hiccup — try again.' });
      else resolve(res || { ok: false, error: 'No response from the server.' });
    });
  });
}

function saveSeat(res) {
  const seat = { code: res.code, playerId: res.playerId, secret: res.secret };
  writeJSON(SEAT_KEY, seat);
  setStore({ seat });
}

export function clearSeat() {
  writeJSON(SEAT_KEY, null);
  setStore({ seat: null });
}

export function saveProfile(profile) {
  writeJSON(PROFILE_KEY, profile);
  setStore({ profile });
}

function syncUrl(code) {
  const want = store.mode === 'display' ? `/tv/${code}` : `/?room=${code}`;
  if (location.pathname + location.search !== want) history.replaceState(null, '', want);
}

async function restore() {
  if (store.mode === 'display') {
    if (store.displayCode) {
      const res = await emit('room:display', { code: store.displayCode });
      if (!res.ok) {
        toast(res.error);
        setStore({ displayCode: '' });
      }
    }
  } else if (store.seat && (!store.inviteCode || store.inviteCode === store.seat.code)) {
    // (An invite link to a different room wins over the remembered seat.)
    const code = store.seat.code;
    const res = await emit('room:rejoin', store.seat);
    if (!res.ok) {
      clearSeat();
      setStore({ state: null });
      if (store.inviteCode === code) {
        setStore({ inviteCode: '' });
        history.replaceState(null, '', '/');
      }
    }
  }
  setStore({ restoring: false });
}

socket.on('connect', () => {
  setStore({ connected: true });
  restore();
});
socket.on('disconnect', () => setStore({ connected: false }));
socket.on('catalog', (c) => setStore({ catalog: c.games, avatars: c.avatars }));
socket.on('state', (s) => {
  setStore({ state: s, offset: s.now - Date.now() });
  syncUrl(s.code);
});
socket.on('kicked', () => {
  clearSeat();
  setStore({ state: null });
  history.replaceState(null, '', '/');
  toast('The host removed you from the room.', 'info');
});
socket.on('room:closed', () => {
  setStore({ state: null });
  if (store.mode === 'display') {
    setStore({ displayCode: '' });
    history.replaceState(null, '', '/tv');
  }
});

// ---- actions ---------------------------------------------------------------

export async function createRoom(profile) {
  saveProfile(profile);
  const res = await emit('room:create', profile);
  if (res.ok) saveSeat(res);
  else toast(res.error);
  return res;
}

export async function joinRoom(code, profile) {
  saveProfile(profile);
  const res = await emit('room:join', { code, ...profile });
  if (res.ok) saveSeat(res);
  else toast(res.error);
  return res;
}

export async function watchRoom(code) {
  const res = await emit('room:display', { code });
  if (res.ok) setStore({ displayCode: res.code });
  else toast(res.error);
  return res;
}

export async function leaveRoom() {
  await emit('room:leave');
  clearSeat();
  setStore({ state: null, inviteCode: '' });
  history.replaceState(null, '', store.mode === 'display' ? '/tv' : '/');
}

/** Send a game action; shows the error as a toast and returns the reply. */
export async function act(type, data = {}) {
  const res = await emit('game:action', { type, data });
  if (!res.ok) toast(res.error);
  return res;
}

export async function hostDo(what, data = {}) {
  const res = await emit(`host:${what}`, data);
  if (!res.ok) toast(res.error);
  return res;
}

export async function updateProfile(patch) {
  const res = await emit('player:profile', patch);
  if (!res.ok) toast(res.error);
  else saveProfile({ ...store.profile, ...patch });
  return res;
}

export function serverNow() {
  return Date.now() + store.offset;
}
