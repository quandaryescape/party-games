import { html, useState, cx, plural } from '../lib.js';
import { act } from '../net.js';
import { PackBadge, PlayerPicker, PlayerTag, Waiting, Locked, Counter, Leaderboard, Secret } from '../components.js';

export function roundLabel(g) {
  if (g.set && (g.phase === 'guess' || g.phase === 'reveal')) return `Set ${g.set.index + 1}/${g.set.total}`;
  return `Round ${g.round}/${g.totalRounds}`;
}

export function nextLabel(g) {
  if (g.phase === 'reveal' && g.set && g.set.index < g.set.total - 1) return 'Next set ▶';
  return g.round >= g.totalRounds ? 'Final results 🏆' : 'Next round ▶';
}

export function View({ ctx }) {
  const { game } = ctx;
  if (game.phase === 'write') return html`<${Write} ctx=${ctx} />`;
  if (game.phase === 'guess') return html`<${Guess} ctx=${ctx} />`;
  if (game.phase === 'reveal') return html`<${Reveal} ctx=${ctx} />`;
  if (game.phase === 'empty') return html`<div class="card center">Nobody wrote anything this round 😴</div>`;
  return null;
}

function TopicCard({ topic, kicker = 'Your topic' }) {
  return html`<div class="card prompt-card">
    <div class="kicker-row"><span class="kicker">${kicker}</span><${PackBadge} pack=${topic.pack} /></div>
    <div class="prompt">${topic.title}</div>
    <div class="muted">${topic.hint}</div>
  </div>`;
}

function Write({ ctx }) {
  const { game, players, canAct } = ctx;
  const mine = game.mine;
  const [editing, setEditing] = useState(!mine);
  const truths = mine ? mine.statements.filter((_, i) => i !== mine.lie) : ['', ''];
  const [t1, setT1] = useState(truths[0] || '');
  const [t2, setT2] = useState(truths[1] || '');
  const [lie, setLie] = useState(mine ? mine.statements[mine.lie] : '');
  const [busy, setBusy] = useState(false);
  const ready = [t1, t2, lie].every((s) => s.trim().length >= 3);

  const submit = async (e) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    const r = await act('write', { statements: [t1.trim(), t2.trim(), lie.trim()], lie: 2 });
    setBusy(false);
    if (r.ok) setEditing(false);
  };

  const field = (label, cls, value, set, ph) => html`<label class=${cx('tt-field', cls)}>
    <span class="label">${label}</span>
    <textarea class="input" rows="2" maxlength="140" placeholder=${ph} value=${value}
      onInput=${(e) => set(e.currentTarget.value)}></textarea>
  </label>`;

  return html`
    <${TopicCard} topic=${game.topic} />
    ${canAct
      ? mine && !editing
        ? html`<${Locked} onEdit=${() => setEditing(true)}>
            <div class="tiny muted">Locked in:</div>
            <ul class="mini-list">
              ${mine.statements.map((s, i) => html`<li>${i === mine.lie ? '🤥' : '✅'} ${s}</li>`)}
            </ul>
          </${Locked}>`
        : html`<form class="card stack" onSubmit=${submit}>
            ${field('✅ Truth', 'truth', t1, setT1, 'Something true about you…')}
            ${field('✅ Another truth', 'truth', t2, setT2, 'Another true thing…')}
            ${field('🤥 The lie', 'lie', lie, setLie, 'Something false that sounds true…')}
            <p class="tiny muted">The order gets shuffled, so nobody can tell which one you wrote last.</p>
            <button class="btn primary big block" disabled=${!ready || busy}>${busy ? 'Saving…' : 'Lock it in'}</button>
          </form>`
      : null}
    <${Waiting} ids=${game.players} done=${game.submitted} players=${players} />
  `;
}

function Guess({ ctx }) {
  const { game, players, me, canAct } = ctx;
  const [lie, setLie] = useState(game.myGuess?.lieIndex ?? null);
  const [author, setAuthor] = useState(game.myGuess?.authorId ?? null);
  const [sent, setSent] = useState(!!game.myGuess);
  const [busy, setBusy] = useState(false);
  const candidates = game.candidates.filter((id) => id !== me);
  const locked = sent || !canAct;

  const submit = async () => {
    if (lie == null || !author || busy) return;
    if (game.isMine) return setSent(true); // just blending in
    setBusy(true);
    const r = await act('guess', { authorId: author, lieIndex: lie });
    setBusy(false);
    if (r.ok) setSent(true);
  };

  return html`
    <div class="kicker center">${game.topic.title}</div>
    ${game.isMine && canAct ? html`<${Secret}>This set is yours! Tap around like you're guessing so nobody can tell.</${Secret}>` : null}
    <div class="label">${canAct ? '1. Which one is the lie?' : 'Two truths and a lie:'}</div>
    <div class="options">
      ${game.set.statements.map((s, i) => html`<button type="button" key=${i}
          class=${cx('option statement', lie === i && 'on')} disabled=${locked} onClick=${() => setLie(i)}>
        <span class="num">${i + 1}</span><span class="otext">${s}</span>
      </button>`)}
    </div>
    ${canAct
      ? html`<div class="label">2. Who wrote it?</div>
          <${PlayerPicker} ids=${candidates} players=${players} value=${author} me=${me} onPick=${locked ? null : setAuthor} />
          ${sent
            ? html`<${Locked} onEdit=${() => setSent(false)}>Guess locked in!</${Locked}>`
            : html`<button type="button" class="btn primary big block" disabled=${lie == null || !author || busy} onClick=${submit}>
                Lock in guess</button>`}`
      : html`<div class="label">Who wrote it?</div>
          <${PlayerPicker} ids=${game.candidates} players=${players} me=${me} />`}
    <${Counter} count=${game.guessCount} total=${game.guesserCount} />
  `;
}

function Reveal({ ctx }) {
  const { game, players, me } = ctx;
  const set = game.set;
  const rv = game.setReveal;
  const author = players[set.author];
  return html`
    <div class="kicker center">${game.topic.title}</div>
    <div class="card center reveal-author">
      <div class="tiny muted">Written by</div>
      <${PlayerTag} p=${author} me=${me} size="lg" />
    </div>
    <div class="options">
      ${set.statements.map((s, i) => html`<div key=${i} class=${cx('option statement static', i === set.lie ? 'is-lie' : 'is-truth')}
          style=${{ animationDelay: `${0.4 + i * 0.5}s` }}>
        <span class="num">${i === set.lie ? '🤥' : '✅'}</span><span class="otext">${s}</span>
        ${i === set.lie ? html`<span class="tag">LIE</span>` : null}
      </div>`)}
    </div>
    <div class="card fade-in" style=${{ animationDelay: '1.8s' }}>
      <h3 class="h3">Guesses</h3>
      ${rv.rows.length
        ? html`<ul class="guess-rows">
            ${rv.rows.map((r) => html`<li key=${r.pid}>
              <${PlayerTag} p=${players[r.pid]} me=${me} />
              <span class=${cx('gr', r.authorOk ? 'ok' : 'no')}>${r.authorOk ? '✅' : '❌'} who</span>
              <span class=${cx('gr', r.lieOk ? 'ok' : 'no')}>${r.lieOk ? '✅' : '❌'} lie</span>
            </li>`)}
          </ul>`
        : html`<p class="muted">Nobody guessed.</p>`}
      ${rv.fooled
        ? html`<p class="tiny">${author?.name}'s lie fooled ${plural(rv.fooled, 'person', 'people')} (+${50 * rv.fooled}).</p>`
        : rv.rows.length ? html`<p class="tiny">Everyone spotted the lie! 🔍</p>` : null}
    </div>
    <div class="card fade-in" style=${{ animationDelay: '2s' }}>
      <h3 class="h3">Scores</h3>
      <${Leaderboard} ids=${game.players} scores=${game.scores} deltas=${game.deltas} players=${players} me=${me} />
    </div>
  `;
}
