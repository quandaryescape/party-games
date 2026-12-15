import { html, useState } from '../lib.js';
import { watchRoom } from '../net.js';
import { Avatar } from '../components.js';
import { GameCard, HowTo } from './shared.js';
import { inviteUrl } from './lobby.js';

export function TvJoin() {
  const [code, setCode] = useState('');
  const submit = (e) => {
    e.preventDefault();
    if (code.length === 4) watchRoom(code);
  };
  return html`<div class="screen tv-join center">
    <div class="logo" aria-hidden="true"><span>📺</span></div>
    <h1 class="title">TV mode</h1>
    <p class="muted">Create a room on your phone first, then enter its code here to show the game on this screen.</p>
    <form class="row card" onSubmit=${submit}>
      <input class="input code-input grow" maxlength="4" placeholder="ABCD" value=${code} autofocus
        onInput=${(e) => setCode(e.currentTarget.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4))} />
      <button class="btn primary" disabled=${code.length !== 4}>Show room</button>
    </form>
    <a class="tiny muted" href="/">← Back to play on this device</a>
  </div>`;
}

export function TvLobby({ ctx }) {
  const { state, meta, players } = ctx;
  const host = players[state.hostId];
  return html`<div class="screen tv-lobby">
    <div class="tv-grid">
      <div class="card tv-join-card center">
        <div class="kicker">Join on your phone</div>
        <div class="mono big">${location.host}</div>
        <div class="code huge">${state.code}</div>
        <img class="qr" src=${`/qr/${state.code}.svg`} alt=${`QR code for ${inviteUrl(state.code)}`} />
      </div>
      <div class="stack">
        <div class="card">
          <h2 class="h2">Players <span class="muted">${state.players.length}</span></h2>
          ${state.players.length
            ? html`<div class="tv-players">
                ${state.players.map((p) => html`<div class="tv-player" key=${p.id}><${Avatar} p=${p} size="lg" /><span>${p.name}</span></div>`)}
              </div>`
            : html`<p class="muted">Nobody here yet. Scan the code!</p>`}
        </div>
        <${GameCard} g=${meta} selected />
        <div class="card"><${HowTo} meta=${meta} /></div>
        <div class="waiting-host">${host ? `Waiting for ${host.name} to start…` : 'Waiting for players…'}</div>
      </div>
    </div>
  </div>`;
}
