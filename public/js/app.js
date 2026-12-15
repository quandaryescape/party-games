import { html, render, useEffect, useLayoutEffect, useState, cx } from './lib.js';
import { store, subscribe } from './net.js';
import { Toasts, Snow, Spinner } from './components.js';
import { Home } from './screens/home.js';
import { Lobby } from './screens/lobby.js';
import { GameScreen } from './screens/game.js';
import { TvJoin, TvLobby } from './screens/tv.js';

// Keep phones awake while playing (screen lock = dropped connection).
let wakeLock = null;
async function keepAwake() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible' && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    }
  } catch {
    /* not allowed — fine */
  }
}
document.addEventListener('visibilitychange', keepAwake);
document.addEventListener('pointerdown', keepAwake, { once: true });

export function buildCtx(s) {
  const state = s.state;
  const players = Object.fromEntries((state?.players || []).map((p) => [p.id, p]));
  const game = state?.game || null;
  const display = s.mode === 'display';
  const me = display ? null : state?.me ?? null;
  return {
    state,
    game,
    players,
    me,
    display,
    isHost: !!me && state?.hostId === me,
    canAct: !!game?.inGame && !display,
    catalog: s.catalog || [],
    meta: (s.catalog || []).find((g) => g.id === (game?.id || state?.selectedGame)),
    avatars: s.avatars,
  };
}

function App() {
  const [s, setS] = useState({ ...store });
  // Layout effect (not useEffect): it runs right after render even in background
  // tabs, so no store update can slip past before we subscribe.
  useLayoutEffect(() => {
    const off = subscribe(setS);
    setS({ ...store });
    return off;
  }, []);

  // Buzz when a new phase starts.
  const phaseId = s.state?.game?.phaseId;
  useEffect(() => {
    if (phaseId && s.mode !== 'display') navigator.vibrate?.(30);
  }, [phaseId]);

  const festive = !!s.state?.settings?.packs?.christmas;
  const ctx = buildCtx(s);
  let body;
  if (!s.catalog || (s.restoring && (s.seat || s.displayCode))) {
    body = html`<div class="screen center grow"><${Spinner} /></div>`;
  } else if (s.mode === 'display') {
    if (!s.state) body = html`<${TvJoin} />`;
    else if (s.state.status === 'playing' && s.state.game) body = html`<${GameScreen} ctx=${ctx} />`;
    else body = html`<${TvLobby} ctx=${ctx} />`;
  } else if (!s.state) {
    body = html`<${Home} s=${s} />`;
  } else if (s.state.status === 'playing' && s.state.game) {
    body = html`<${GameScreen} ctx=${ctx} />`;
  } else {
    body = html`<${Lobby} ctx=${ctx} />`;
  }

  const accent = ctx.meta?.color;
  return html`<div class=${cx('app', s.mode === 'display' && 'tv', festive && 'festive')}
      style=${accent && s.state ? { '--accent': accent } : null}>
    ${festive ? html`<${Snow} />` : null}
    ${!s.connected ? html`<div class="offline">Connecting…</div>` : null}
    ${body}
    <${Toasts} toasts=${s.toasts} />
  </div>`;
}

render(html`<${App} />`, document.getElementById('app'));
