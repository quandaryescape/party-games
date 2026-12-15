import { html, useState, cx } from '../lib.js';
import { createRoom, joinRoom } from '../net.js';
import { GameCard } from './shared.js';

export function Home({ s }) {
  const [name, setName] = useState(s.profile.name || '');
  const [avatar, setAvatar] = useState(
    s.profile.avatar || s.avatars[Math.floor(Math.random() * s.avatars.length)] || '🦊',
  );
  const [code, setCode] = useState(s.inviteCode || '');
  const [busy, setBusy] = useState(false);

  const profile = { name: name.trim(), avatar };
  const canJoin = profile.name && code.length === 4 && !busy;

  const run = async (fn) => {
    setBusy(true);
    await fn();
    setBusy(false);
  };
  const join = (e) => {
    e.preventDefault();
    if (canJoin) run(() => joinRoom(code, profile));
  };
  const create = () => profile.name && !busy && run(() => createRoom(profile));

  return html`<div class="screen home">
    <header class="hero">
      <div class="logo" aria-hidden="true"><span>🎉</span></div>
      <h1 class="title">Party Games</h1>
      <p class="muted">Five games, one room code. Everyone plays on their own phone.</p>
    </header>

    <form class="card stack" onSubmit=${join}>
      <label class="label" for="name">Your name</label>
      <input id="name" class="input" maxlength="16" placeholder="e.g. Sam" value=${name} autocomplete="nickname"
        onInput=${(e) => setName(e.currentTarget.value)} />

      <span class="label">Your avatar</span>
      <div class="avatar-pick" role="radiogroup" aria-label="Avatar">
        ${s.avatars.map((a) => html`<button type="button" role="radio" aria-checked=${a === avatar}
          class=${cx('ap', a === avatar && 'on')} onClick=${() => setAvatar(a)}>${a}</button>`)}
      </div>

      <label class="label" for="code">Room code</label>
      <div class="row">
        <input id="code" class="input code-input grow" maxlength="4" placeholder="ABCD" value=${code}
          autocomplete="off" autocapitalize="characters" spellcheck="false"
          onInput=${(e) => setCode(e.currentTarget.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4))} />
        <button class="btn primary" disabled=${!canJoin}>Join</button>
      </div>
      ${!profile.name && code.length === 4 ? html`<div class="tiny muted">Add your name to join.</div>` : null}
    </form>

    <div class="divider"><span>or</span></div>
    <button class="btn big block secondary" onClick=${create} disabled=${!profile.name || busy}>
      ✨ Start a new room
    </button>
    ${!profile.name ? html`<div class="tiny muted center">Enter your name above first.</div>` : null}

    <section class="stack">
      <h2 class="h2">The games</h2>
      <div class="game-list">${s.catalog.map((g) => html`<${GameCard} g=${g} key=${g.id} />`)}</div>
    </section>

    <footer class="tiny muted center footer">
      Want everyone to watch on a TV? Open <b>${location.host}/tv</b> on a TV or laptop and enter the room code.
    </footer>
  </div>`;
}
