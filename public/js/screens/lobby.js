import { html, useState, cx, PACK_INFO } from '../lib.js';
import { hostDo, leaveRoom, toast } from '../net.js';
import { Modal, Avatar } from '../components.js';
import { GameCard, HowTo, ProfileModal, PlayerCard } from './shared.js';
import { PromptEditor } from './prompts.js';

const TIMERS = [
  { value: 'off', label: 'Off' },
  { value: 'relaxed', label: 'Relaxed' },
  { value: 'normal', label: 'Normal' },
  { value: 'quick', label: 'Quick' },
];

export function inviteUrl(code) {
  return `${location.origin}/?room=${code}`;
}

export async function shareInvite(code) {
  const url = inviteUrl(code);
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Party Games', text: `Join my party game! Room code: ${code}`, url });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast('Invite link copied!', 'info');
  } catch {
    toast(`Share this link: ${url}`, 'info');
  }
}

export function Settings({ ctx }) {
  const { state, isHost, meta } = ctx;
  const [askSpicy, setAskSpicy] = useState(false);
  const [adult, setAdult] = useState(false);
  const [editing, setEditing] = useState(null); // prompt list being edited
  const settings = state.settings;
  const gs = settings.games[meta.id] || {};

  const togglePack = (k) => {
    if (!isHost) return;
    if (k === 'spicy' && !settings.packs.spicy) {
      setAdult(false);
      setAskSpicy(true);
      return;
    }
    hostDo('settings', { packs: { [k]: !settings.packs[k] } });
  };

  return html`<section class="card stack settings">
    <h2 class="h2">Settings</h2>
    <div class="setting">
      <span class="label">Prompt packs</span>
      <div class="chips">
        ${['classic', 'christmas', 'spicy'].map((k) => html`<button type="button" key=${k}
            class=${cx('chip', settings.packs[k] && 'on', `pack-${k}`)} disabled=${!isHost}
            aria-pressed=${!!settings.packs[k]} onClick=${() => togglePack(k)}>
          ${PACK_INFO[k].emoji} ${PACK_INFO[k].label}</button>`)}
      </div>
      ${settings.packs.spicy ? html`<div class="tiny spicy-note">🌶️ Spicy 18+ prompts are ON: adults only.</div>` : null}
    </div>
    <div class="setting">
      <span class="label">Timer</span>
      <div class="chips">
        ${TIMERS.map((t) => html`<button type="button" key=${t.value} class=${cx('chip', settings.timer === t.value && 'on')}
          disabled=${!isHost} onClick=${() => hostDo('settings', { timer: t.value })}>${t.label}</button>`)}
      </div>
    </div>
    ${meta.settings.filter((def) => !def.when || Object.entries(def.when).every(([k, v]) => gs[k] === v)).map((def) => def.type === 'toggle'
      ? html`<label class=${cx('toggle', !isHost && 'readonly')} key=${def.key}>
          <input type="checkbox" checked=${!!gs[def.key]} disabled=${!isHost}
            onChange=${(e) => hostDo('settings', { game: { [def.key]: e.currentTarget.checked } })} />
          <span class="switch" aria-hidden="true"></span>
          <span>${def.label}</span>
        </label>`
      : html`<div class="setting" key=${def.key}>
          <span class="label">${def.label}</span>
          <div class="chips">
            ${def.options.map((o) => html`<button type="button" key=${o.value} class=${cx('chip', gs[def.key] === o.value && 'on')}
              disabled=${!isHost} onClick=${() => hostDo('settings', { game: { [def.key]: o.value } })}>${o.label}</button>`)}
          </div>
        </div>`)}
    ${isHost && meta.prompts?.length ? html`<div class="setting">
      <span class="label">Prompts</span>
      <div class="row wrap tight">
        ${meta.prompts.map((ps) => html`<button type="button" key=${ps.set} class="btn small" onClick=${() => setEditing(ps)}>
          ✏️ Edit ${ps.label || `${meta.name} prompts`}</button>`)}
      </div>
      <span class="tiny muted">Add, rewrite or delete prompts. Saved changes apply to every room.</span>
    </div>` : null}
    ${editing ? html`<${PromptEditor} meta=${meta} promptSet=${editing} onClose=${() => setEditing(null)} />` : null}
    ${askSpicy ? html`<${Modal} title="🌶️ Turn on Spicy 18+?" onClose=${() => setAskSpicy(false)}>
      <div class="stack">
        <p>Spicy prompts are about sex, dating, drinking and bad decisions. They're meant for adults only.</p>
        <label class="check">
          <input type="checkbox" checked=${adult} onChange=${(e) => setAdult(e.currentTarget.checked)} />
          <span>Everyone playing is 18 or older.</span>
        </label>
        <div class="row">
          <button class="btn ghost grow" onClick=${() => setAskSpicy(false)}>Cancel</button>
          <button class="btn primary grow spicy" disabled=${!adult}
            onClick=${() => { hostDo('settings', { packs: { spicy: true } }); setAskSpicy(false); }}>Turn on 🌶️</button>
        </div>
      </div>
    </${Modal}>` : null}
  </section>`;
}

export function Lobby({ ctx }) {
  const { state, players, me, isHost, catalog, meta, avatars } = ctx;
  const [profileOpen, setProfileOpen] = useState(false);
  const [menuFor, setMenuFor] = useState(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const count = state.players.filter((p) => p.connected).length;
  const last = state.lastResults;
  const lastMeta = last && catalog.find((g) => g.id === last.gameId);
  const lastWinner = last?.ranking?.[0];

  return html`<div class="screen lobby">
    <div class="room-head card">
      <div>
        <div class="tiny muted">ROOM CODE</div>
        <div class="code" aria-label=${`Room code ${state.code.split('').join(' ')}`}>${state.code}</div>
      </div>
      <div class="row tight">
        <button class="btn small" onClick=${() => shareInvite(state.code)}>📨 Invite</button>
        <button class="btn small ghost" onClick=${() => setQrOpen(true)}>QR</button>
      </div>
    </div>

    ${lastWinner && lastMeta ? html`<div class="card last-results">
      <span>${lastMeta.emoji} Last game: <b>${players[lastWinner.id]?.name ?? 'Someone'}</b> won ${lastMeta.name} with ${lastWinner.score.toLocaleString()} pts 🏆</span>
    </div>` : null}

    <section class="card">
      <h2 class="h2">Players <span class="muted">${state.players.length}</span></h2>
      <div class="player-grid">
        ${state.players.map((p) => html`<${PlayerCard} key=${p.id} p=${p} me=${me} isHostPlayer=${p.id === state.hostId}
          onClick=${() => (p.id === me ? setProfileOpen(true) : isHost ? setMenuFor(p) : null)} />`)}
      </div>
      <p class="tiny muted">${isHost
        ? 'Tap a player to make them host or remove them. Tap yourself to change your name or avatar.'
        : 'Tap yourself to change your name or avatar.'}</p>
    </section>

    <section class="stack">
      <h2 class="h2">${isHost ? 'Pick a game' : 'Up next'}</h2>
      <div class="game-list">
        ${(isHost ? catalog : [meta]).map((g) => html`<${GameCard} key=${g.id} g=${g} count=${count}
          selected=${g.id === meta.id} onClick=${isHost ? () => hostDo('select', { gameId: g.id }) : null} />`)}
      </div>
    </section>

    <details class="card how">
      <summary>How to play ${meta.name}</summary>
      <${HowTo} meta=${meta} />
    </details>

    <${Settings} ctx=${ctx} />

    <div class="sticky-bottom">
      ${isHost
        ? html`<button class="btn primary big block" disabled=${count < meta.minPlayers} onClick=${() => hostDo('start')}>
            Start ${meta.name} ▶</button>
          <div class="tiny muted center">${count < meta.minPlayers
            ? `Needs at least ${meta.minPlayers} players (${count} here)`
            : count > meta.maxPlayers
              ? `Up to ${meta.maxPlayers} can play; everyone else will watch`
              : `${count} players ready`}</div>`
        : html`<div class="waiting-host">Waiting for ${players[state.hostId]?.name ?? 'the host'} to start the game…</div>`}
    </div>

    <button class="btn ghost small center-self" onClick=${() => setConfirmLeave(true)}>Leave room</button>

    ${profileOpen ? html`<${ProfileModal} me=${players[me]} avatars=${avatars} players=${players} onClose=${() => setProfileOpen(false)} />` : null}
    ${menuFor ? html`<${Modal} title=${menuFor.name} onClose=${() => setMenuFor(null)}>
      <div class="stack">
        <div class="center"><${Avatar} p=${menuFor} size="xl" /></div>
        <button class="btn" onClick=${() => { hostDo('transfer', { playerId: menuFor.id }); setMenuFor(null); }}>👑 Make host</button>
        <button class="btn danger" onClick=${() => { hostDo('kick', { playerId: menuFor.id }); setMenuFor(null); }}>Remove from room</button>
        <button class="btn ghost" onClick=${() => setMenuFor(null)}>Cancel</button>
      </div>
    </${Modal}>` : null}
    ${qrOpen ? html`<${Modal} title="Scan to join" onClose=${() => setQrOpen(false)}>
      <div class="stack center">
        <img class="qr" src=${`/qr/${state.code}.svg`} alt=${`QR code to join room ${state.code}`} />
        <div class="mono">${inviteUrl(state.code).replace(/^https?:\/\//, '')}</div>
        <div class="tiny muted">For a big screen, open <b>${location.host}/tv/${state.code}</b> on a TV or laptop.</div>
        <button class="btn ghost" onClick=${() => setQrOpen(false)}>Close</button>
      </div>
    </${Modal}>` : null}
    ${confirmLeave ? html`<${Modal} title="Leave this room?" onClose=${() => setConfirmLeave(false)}>
      <div class="row">
        <button class="btn ghost grow" onClick=${() => setConfirmLeave(false)}>Stay</button>
        <button class="btn danger grow" onClick=${leaveRoom}>Leave</button>
      </div>
    </${Modal}>` : null}
  </div>`;
}
