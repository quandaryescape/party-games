import { html, useState, cx } from '../lib.js';
import { act } from '../net.js';
import { Avatar, PlayerTag, Waiting, SubmitBox, Locked, Leaderboard } from '../components.js';

export const roundLabel = (g) => `Turn ${g.round}/${g.totalRounds}`;
export const nextLabel = (g) => (g.round >= g.totalRounds ? 'Final results 🏆' : 'Next turn ▶');

export function View({ ctx }) {
  const { game } = ctx;
  if (game.phase === 'ask') return html`<${Ask} ctx=${ctx} />`;
  if (game.phase === 'answer') return html`<${Answer} ctx=${ctx} />`;
  if (game.phase === 'match') return html`<${Match} ctx=${ctx} />`;
  if (game.phase === 'reveal') return html`<${Reveal} ctx=${ctx} />`;
  return null;
}

function QuestionCard({ ctx }) {
  const { game, players, me } = ctx;
  return html`<div class="card prompt-card">
    <div class="kicker-row"><span class="kicker"><${PlayerTag} p=${players[game.askerId]} me=${me} /> asks:</span></div>
    <div class="prompt">${game.question}</div>
  </div>`;
}

function Ask({ ctx }) {
  const { game, players, me, canAct } = ctx;
  if (canAct && me === game.askerId) return html`<${AskerForm} game=${game} />`;
  const asker = players[game.askerId];
  return html`<div class="card center stack spotlight">
    <${Avatar} p=${asker} size="xl" />
    <h2 class="h2">${asker?.name ?? 'The Asker'} is writing a question…</h2>
    <p class="muted">Get ready to answer. Your answer stays anonymous until the reveal!</p>
  </div>`;
}

function AskerForm({ game }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (text.trim().length < 5 || busy) return;
    setBusy(true);
    await act('question', { text: text.trim() });
    setBusy(false);
  };
  return html`<div class="card stack">
    <div class="kicker">🕵️ You're the Asker!</div>
    <h2 class="h2">Ask the group a question</h2>
    <p class="tiny muted">Make it personal or a "what would you do" question. After everyone answers, you'll guess who wrote each answer.</p>
    <textarea class="input" rows="3" maxlength="150" value=${text} placeholder="Type a question, or tap an idea below"
      onInput=${(e) => setText(e.currentTarget.value)}></textarea>
    <div class="label">Need an idea? Tap one to use it (you can edit it after):</div>
    <div class="ideas">
      ${game.suggestions.map((s) => html`<button type="button" class="idea" key=${s} onClick=${() => setText(s)}>${s}</button>`)}
    </div>
    <div class="row">
      <button type="button" class="btn ghost" onClick=${() => act('shuffle')}>🔀 More ideas</button>
      <button type="button" class="btn primary grow" disabled=${text.trim().length < 5 || busy} onClick=${submit}>Ask it!</button>
    </div>
  </div>`;
}

function Answer({ ctx }) {
  const { game, players, me, canAct } = ctx;
  const [editing, setEditing] = useState(!game.myAnswer);
  const iAsk = me === game.askerId;
  return html`
    <${QuestionCard} ctx=${ctx} />
    ${iAsk
      ? html`<div class="card center">Everyone is answering your question. Next, you'll match each answer to the person who wrote it! 🕵️</div>`
      : canAct
        ? game.myAnswer && !editing
          ? html`<${Locked} onEdit=${() => setEditing(true)}>Your answer: <b>“${game.myAnswer}”</b></${Locked}>`
          : html`<div class="card"><${SubmitBox} placeholder="Your answer (anonymous)" maxLength=${100} initial=${game.myAnswer || ''}
              button="Send answer" onSubmit=${async (text) => {
                const r = await act('answer', { text });
                if (r.ok) setEditing(false);
              }} /></div>`
        : null}
    <${Waiting} ids=${game.waitingOn} done=${game.submitted} players=${players} />
  `;
}

function Match({ ctx }) {
  const { game, players, me, canAct } = ctx;
  if (canAct && me === game.askerId) return html`<${Matcher} ctx=${ctx} />`;
  const asker = players[game.askerId];
  return html`
    <${QuestionCard} ctx=${ctx} />
    <div class="card center row tight">
      <${Avatar} p=${asker} size="md" />
      <span><b>${asker?.name}</b> is matching the answers to players…</span>
    </div>
    <div class="answers">
      ${game.answers.map((a) => html`<div class="answer-card" key=${a.id}>
        <span>“${a.text}”</span>${a.mine ? html`<span class="tag">yours</span>` : null}
      </div>`)}
    </div>
  `;
}

function Matcher({ ctx }) {
  const { game, players } = ctx;
  const [assign, setAssign] = useState({});
  const [fav, setFav] = useState(null);
  const [busy, setBusy] = useState(false);
  const usedBy = Object.fromEntries(Object.entries(assign).map(([aid, pid]) => [pid, aid]));
  const complete = game.answers.every((a) => assign[a.id]);

  const choose = (aid, pid) =>
    setAssign((prev) => {
      const next = { ...prev };
      if (next[aid] === pid) {
        delete next[aid];
        return next;
      }
      for (const k of Object.keys(next)) if (next[k] === pid) delete next[k];
      next[aid] = pid;
      return next;
    });

  const submit = async () => {
    setBusy(true);
    await act('match', { assign, favorite: fav });
    setBusy(false);
  };

  return html`
    <${QuestionCard} ctx=${ctx} />
    <p class="tiny muted">Tap who you think wrote each answer. Star ⭐ your favourite answer to give its writer +100.</p>
    ${game.answers.map((a, i) => html`<div class="card match-card" key=${a.id}>
      <div class="row between top">
        <div class="answer-text"><span class="num">${i + 1}</span> “${a.text}”</div>
        <button type="button" class=${cx('star', fav === a.id && 'on')} aria-pressed=${fav === a.id} aria-label="Favourite answer"
          onClick=${() => setFav(fav === a.id ? null : a.id)}>⭐</button>
      </div>
      <div class="chips">
        ${game.candidates.map((pid) => html`<button type="button" key=${pid}
            class=${cx('chip pchip', assign[a.id] === pid && 'on', usedBy[pid] && usedBy[pid] !== a.id && 'used')}
            onClick=${() => choose(a.id, pid)}>
          <${Avatar} p=${players[pid]} size="xs" /> ${players[pid]?.name}
        </button>`)}
      </div>
    </div>`)}
    <button type="button" class="btn primary big block" disabled=${!complete || busy} onClick=${submit}>
      ${complete ? 'Lock in my matches' : `Match all ${game.answers.length} answers`}
    </button>
  `;
}

function Reveal({ ctx }) {
  const { game, players, me } = ctx;
  const r = game.reveal;
  const asker = players[game.askerId];
  return html`
    <${QuestionCard} ctx=${ctx} />
    ${r.total
      ? html`<div class="card center score-head">
          <${Avatar} p=${asker} size="lg" />
          <h2 class="h2">${asker?.name} got ${r.correct} of ${r.total} right${r.perfect ? ' (perfect! 🎯 +200)' : ''}</h2>
        </div>`
      : html`<div class="card center">Nobody answered this one 🤷</div>`}
    <div class="reveal-list">
      ${r.rows.map((row, i) => html`<div key=${row.id} class=${cx('reveal-item', row.correct ? 'good' : 'bad')}
          style=${{ animationDelay: `${i * 0.9}s` }}>
        <div class="ri-text">“${row.text}” ${r.favorite === row.id ? html`<span class="fav">⭐ +100</span>` : null}</div>
        <div class="ri-line">Written by <${PlayerTag} p=${players[row.author]} me=${me} /></div>
        <div class="ri-line">${row.correct
          ? html`<span>✅ Matched correctly</span>`
          : row.guess
            ? html`<span>❌ Guessed</span> <${PlayerTag} p=${players[row.guess]} me=${me} />`
            : html`<span class="muted">❌ No guess</span>`}</div>
      </div>`)}
    </div>
    <div class="card fade-in" style=${{ animationDelay: `${r.rows.length * 0.9}s` }}>
      <h3 class="h3">Scores</h3>
      <${Leaderboard} ids=${game.players} scores=${game.scores} deltas=${game.deltas} players=${players} me=${me} />
    </div>
  `;
}
