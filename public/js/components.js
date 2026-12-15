import { html, useEffect, useLayoutEffect, useState, useMemo, cx, PACK_INFO } from './lib.js';
import { serverNow } from './net.js';

// ---- players -----------------------------------------------------------------

export function Avatar({ p, size = 'md', dim = false }) {
  return html`<span
    class=${cx('avatar', `av-${size}`, (dim || (p && !p.connected)) && 'dim')}
    style=${{ '--pc': p?.color || '#888' }}
    aria-hidden="true"
    >${p?.avatar ?? '❔'}</span
  >`;
}

export function Name({ p, me }) {
  return html`<span class="pname" style=${{ '--pc': p?.color }}>${p?.name ?? 'Someone'}${p && me === p.id ? ' (you)' : ''}</span>`;
}

export function PlayerTag({ p, me, size = 'sm' }) {
  return html`<span class="ptag"><${Avatar} p=${p} size=${size} /><${Name} p=${p} me=${me} /></span>`;
}

export function AvatarRow({ ids, players, max = 12, size = 'xs' }) {
  if (!ids?.length) return null;
  const shown = ids.slice(0, max);
  return html`<span class="avrow">
    ${shown.map((id) => html`<span title=${players[id]?.name}><${Avatar} p=${players[id]} size=${size} /></span>`)}
    ${ids.length > max ? html`<span class="more">+${ids.length - max}</span>` : null}
  </span>`;
}

/** Grid of tappable players (votes, "who wrote this?", etc.). */
export function PlayerPicker({ ids, players, value, onPick, me, disabled = [], size = 'md' }) {
  return html`<div class="picker">
    ${ids.map((id) => {
      const p = players[id];
      const off = disabled.includes(id);
      return html`<button type="button" key=${id} class=${cx('pick', value === id && 'on', off && 'off')}
          disabled=${off || !onPick} aria-pressed=${value === id} onClick=${() => onPick?.(id)} style=${{ '--pc': p?.color }}>
        <${Avatar} p=${p} size=${size} />
        <span class="pick-name">${p?.name ?? '?'}${id === me ? ' (you)' : ''}</span>
      </button>`;
    })}
  </div>`;
}

export function Secret({ children }) {
  return html`<div class="secret">🤫 ${children}</div>`;
}

/** Who has / hasn't submitted yet. */
export function Waiting({ ids, done, players, label = 'Waiting for' }) {
  const doneSet = new Set(done || []);
  const left = ids.filter((id) => !doneSet.has(id));
  return html`<div class="waiting">
    <div class="tiny muted">${left.length ? `${label} ${left.length} more…` : 'Everyone is in! ✨'}</div>
    <div class="wgrid">
      ${ids.map(
        (id) => html`<div class=${cx('wchip', doneSet.has(id) && 'done')} key=${id}>
          <${Avatar} p=${players[id]} size="sm" />
          <span class="wname">${players[id]?.name ?? '…'}</span>
          <span class="wmark">${doneSet.has(id) ? '✓' : '…'}</span>
        </div>`,
      )}
    </div>
  </div>`;
}

export function Counter({ count, total, label = 'locked in' }) {
  return html`<div class="counter">
    <div class="bar"><span style=${{ width: `${total ? (100 * count) / total : 0}%` }}></span></div>
    <div class="tiny muted">${count} of ${total} ${label}</div>
  </div>`;
}

// ---- timer -------------------------------------------------------------------

export function useCountdown(endsAt) {
  const [, tick] = useState(0);
  useLayoutEffect(() => {
    if (!endsAt) return undefined;
    const t = setInterval(() => tick((x) => x + 1), 250);
    return () => clearInterval(t);
  }, [endsAt]);
  if (!endsAt) return null;
  return Math.max(0, Math.ceil((endsAt - serverNow()) / 1000));
}

export function Timer({ endsAt }) {
  const left = useCountdown(endsAt);
  if (left == null) return null;
  return html`<span class=${cx('timer', left <= 10 && 'urgent')} aria-label="${left} seconds left">⏱ ${left}</span>`;
}

// ---- prompts -----------------------------------------------------------------

export function PackBadge({ pack }) {
  if (!pack || pack === 'classic') return null;
  const info = PACK_INFO[pack];
  return html`<span class=${cx('badge', `pack-${pack}`)}>${info.emoji} ${info.label}</span>`;
}

/** Renders a prompt; `_____` becomes a highlighted blank (or the given fill). */
export function PromptText({ text, fill, fillDelay = 0 }) {
  const parts = String(text || '').split(/_{3,}/);
  return html`<span>
    ${parts.map((part, i) => html`${part}${i < parts.length - 1
      ? html`<span class=${cx('blank', fill && 'filled')} style=${fill ? { animationDelay: `${fillDelay}s` } : null}>${fill || '\u00a0'.repeat(6)}</span>`
      : null}`)}
  </span>`;
}

export function PromptCard({ kicker, text, fill, fillDelay, pack, children }) {
  return html`<div class="card prompt-card">
    <div class="kicker-row">${kicker ? html`<span class="kicker">${kicker}</span>` : null}<${PackBadge} pack=${pack} /></div>
    <div class="prompt"><${PromptText} text=${text} fill=${fill} fillDelay=${fillDelay} /></div>
    ${children}
  </div>`;
}

// ---- scores ------------------------------------------------------------------

export function Leaderboard({ ids, scores, players, deltas = {}, me, limit }) {
  const rows = useMemo(
    () => [...ids].sort((a, b) => (scores[b] || 0) - (scores[a] || 0)).slice(0, limit || ids.length),
    [ids, scores, limit],
  );
  let lastScore = null;
  let rank = 0;
  return html`<ol class="leader">
    ${rows.map((id, i) => {
      const score = scores[id] || 0;
      if (score !== lastScore) rank = i + 1;
      lastScore = score;
      const d = deltas[id];
      return html`<li class=${cx(id === me && 'me')} key=${id}>
        <span class="rank">${rank}</span>
        <${Avatar} p=${players[id]} size="sm" />
        <span class="lname">${players[id]?.name ?? 'Left the game'}</span>
        ${d ? html`<span class="delta">+${d}</span>` : null}
        <span class="lscore">${score.toLocaleString()}</span>
      </li>`;
    })}
  </ol>`;
}

export function Podium({ ranking, players }) {
  const top = ranking.slice(0, 3);
  const order = [top[1], top[0], top[2]].filter(Boolean);
  return html`<div class="podium">
    ${order.map((r) => {
      // Ties share a medal: place = 1 + number of players with a higher score.
      const place = 1 + ranking.filter((x) => x.score > r.score).length;
      return html`<div class=${cx('step', `place-${place}`)} key=${r.id}>
        <div class="medal">${['🥇', '🥈', '🥉'][place - 1]}</div>
        <${Avatar} p=${players[r.id]} size="lg" />
        <div class="pname">${players[r.id]?.name ?? '—'}</div>
        <div class="tiny">${r.score.toLocaleString()}</div>
        <div class="block"></div>
      </div>`;
    })}
  </div>`;
}

// ---- misc --------------------------------------------------------------------

export function Toasts({ toasts }) {
  return html`<div class="toasts" role="status" aria-live="polite">
    ${toasts.map((t) => html`<div class=${cx('toast', t.kind)} key=${t.id}>${t.message}</div>`)}
  </div>`;
}

export function Modal({ onClose, title, children, className }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);
  return html`<div class="modal-back" onClick=${(e) => e.target === e.currentTarget && onClose?.()}>
    <div class=${cx('modal card', className)} role="dialog" aria-modal="true" aria-label=${title}>
      ${title ? html`<h2 class="h2">${title}</h2>` : null}
      ${children}
    </div>
  </div>`;
}

const FLAKES = Array.from({ length: 28 }, (_, i) => ({
  left: (i * 37) % 100,
  delay: -((i * 1.7) % 12),
  dur: 9 + ((i * 3) % 9),
  size: 0.6 + ((i * 7) % 10) / 10,
  glyph: i % 5 === 0 ? '❅' : '•',
}));

export function Snow() {
  return html`<div class="snow" aria-hidden="true">
    ${FLAKES.map((f) => html`<span style=${{
      left: `${f.left}%`,
      animationDelay: `${f.delay}s`,
      animationDuration: `${f.dur}s`,
      fontSize: `${f.size}rem`,
    }}>${f.glyph}</span>`)}
  </div>`;
}

const CONFETTI_COLORS = ['#ff5d73', '#ffb347', '#ffe156', '#7bdc6b', '#38d6c4', '#4fb3ff', '#8c7bff', '#e07bff'];
export function Confetti() {
  const bits = useMemo(
    () => Array.from({ length: 60 }, (_, i) => ({
      left: Math.random() * 100,
      delay: Math.random() * 1.5,
      dur: 2.5 + Math.random() * 2.5,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      rot: Math.random() * 360,
    })),
    [],
  );
  return html`<div class="confetti" aria-hidden="true">
    ${bits.map((b) => html`<i style=${{
      left: `${b.left}%`,
      background: b.color,
      animationDelay: `${b.delay}s`,
      animationDuration: `${b.dur}s`,
      transform: `rotate(${b.rot}deg)`,
    }}></i>`)}
  </div>`;
}

export function Spinner() {
  return html`<div class="spinner" aria-label="Loading"></div>`;
}

/** Text input + submit that keeps its own draft until the server confirms. */
export function SubmitBox({ placeholder, maxLength = 60, multiline = false, onSubmit, initial = '', button = 'Submit', extra }) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e?.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    await onSubmit(text.trim());
    setBusy(false);
  };
  return html`<form class="stack" onSubmit=${submit}>
    ${multiline
      ? html`<textarea class="input" rows="3" maxlength=${maxLength} placeholder=${placeholder} value=${text}
          onInput=${(e) => setText(e.currentTarget.value)}
          onKeyDown=${(e) => e.key === 'Enter' && !e.shiftKey && submit(e)}></textarea>`
      : html`<input class="input" maxlength=${maxLength} placeholder=${placeholder} value=${text}
          autocomplete="off" autocapitalize="sentences" enterkeyhint="send"
          onInput=${(e) => setText(e.currentTarget.value)} />`}
    <div class="row">
      ${extra ? extra(setText) : null}
      <button class="btn primary grow" disabled=${!text.trim() || busy}>${busy ? 'Sending…' : button}</button>
    </div>
    <div class="tiny muted right">${text.length}/${maxLength}</div>
  </form>`;
}

export function Locked({ children, onEdit }) {
  return html`<div class="locked card">
    <div class="lock-icon">✅</div>
    <div class="grow">${children}</div>
    ${onEdit ? html`<button class="btn ghost small" onClick=${onEdit}>Change</button>` : null}
  </div>`;
}
