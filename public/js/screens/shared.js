import { html, useState, cx, PACK_INFO } from '../lib.js';
import { Avatar, Modal } from '../components.js';
import { updateProfile } from '../net.js';

export function GameCard({ g, selected, onClick, count }) {
  const tooMany = count != null && count > g.maxPlayers;
  const Tag = onClick ? 'button' : 'div';
  return html`<${Tag} class=${cx('game-card', selected && 'selected', onClick && 'clickable')}
      style=${{ '--gc': g.color }} onClick=${onClick} type=${onClick ? 'button' : undefined}
      aria-pressed=${onClick ? !!selected : undefined}>
    <div class="gc-emoji" aria-hidden="true">${g.emoji}</div>
    <div class="gc-body">
      <div class="gc-name">${g.name}</div>
      <div class="gc-tag">${g.tagline}</div>
      <div class="gc-meta">
        <span>👥 ${g.minPlayers}–${g.maxPlayers}</span>
        <span>${PACK_INFO.christmas.emoji}</span><span>${PACK_INFO.spicy.emoji} 18+</span>
        ${tooMany ? html`<span class="warn">only ${g.maxPlayers} can play</span>` : null}
      </div>
    </div>
    ${selected ? html`<div class="gc-check" aria-hidden="true">✓</div>` : null}
  </${Tag}>`;
}

export function HowTo({ meta }) {
  return html`<ol class="howto">${meta.howTo.map((step) => html`<li>${step}</li>`)}</ol>`;
}

export function ProfileModal({ me, avatars, players, onClose }) {
  const [name, setName] = useState(me.name);
  const taken = new Set(Object.values(players).filter((p) => p.id !== me.id).map((p) => p.avatar));
  const save = async (patch) => {
    const res = await updateProfile(patch);
    if (res.ok && patch.name) onClose();
  };
  return html`<${Modal} title="Your look" onClose=${onClose}>
    <div class="stack">
      <label class="label" for="pname">Name</label>
      <div class="row">
        <input id="pname" class="input grow" maxlength="16" value=${name} onInput=${(e) => setName(e.currentTarget.value)} />
        <button class="btn primary" disabled=${!name.trim() || name.trim() === me.name} onClick=${() => save({ name: name.trim() })}>Save</button>
      </div>
      <span class="label">Avatar</span>
      <div class="avatar-pick">
        ${avatars.map((a) => html`<button type="button" class=${cx('ap', a === me.avatar && 'on')}
          disabled=${taken.has(a)} onClick=${() => save({ avatar: a })}>${a}</button>`)}
      </div>
      <button class="btn ghost" onClick=${onClose}>Done</button>
    </div>
  </${Modal}>`;
}

export function PlayerCard({ p, isHostPlayer, me, onClick }) {
  return html`<button type="button" class=${cx('pcard', p.id === me && 'me', !p.connected && 'away')} onClick=${onClick}>
    <${Avatar} p=${p} size="lg" />
    <span class="pc-name">${p.name}</span>
    ${isHostPlayer ? html`<span class="crown" title="Host">👑</span>` : null}
    ${!p.connected ? html`<span class="tiny muted">away</span>` : null}
  </button>`;
}
