import { html, useState, cx, joinNames } from '../lib.js';
import { act } from '../net.js';
import { PromptCard, Waiting, SubmitBox, Locked, AvatarRow, Leaderboard, PlayerTag } from '../components.js';

const STEP = 1.4; // seconds between reveal cards

export const nextLabel = (g) => (g.round >= g.totalRounds ? 'Final results 🏆' : 'Next round ▶');

export function View({ ctx }) {
  const { game, players } = ctx;
  if (game.phase === 'write') return html`<${Write} ctx=${ctx} />`;
  if (game.phase === 'pick') return html`<${Pick} ctx=${ctx} />`;
  if (game.phase === 'reveal') return html`<${Reveal} ctx=${ctx} />`;
  if (game.phase === 'skipped') return html`<div class="card center stack">
    <div class="big-emoji">😶</div>
    <p>${players[game.subject]?.name ?? 'The player in the spotlight'} didn't write a real answer, so there's nothing to find this round.</p>
  </div>`;
  return null;
}

function DoubleBanner({ game }) {
  return game.multiplier > 1 ? html`<div class="banner hot">🔥 Final round: double points!</div>` : null;
}

/** Whose turn it is, shown above the question in About-us rounds. */
function Spotlight({ game, players, me }) {
  if (!game.subject) return null;
  return html`<div class="subject-bar card">
    <span class="tiny muted">🎤 In the spotlight</span>
    <${PlayerTag} p=${players[game.subject]} me=${me} size="md" />
  </div>`;
}

// ---- writing: the truth (spotlight player) or a fake (everyone else) ---------

function TruthBox({ game }) {
  const [editing, setEditing] = useState(!game.myTruth);
  if (game.myTruth && !editing) {
    return html`<${Locked} onEdit=${() => setEditing(true)}>Your real answer: <b>“${game.myTruth}”</b></${Locked}>`;
  }
  return html`<div class="card stack">
    <${SubmitBox} placeholder="Your real answer…" maxLength=${60} initial=${game.myTruth || ''} button="Lock in the truth"
      onSubmit=${async (text) => {
        const r = await act('truth', { text });
        if (r.ok) setEditing(false);
      }} />
    <p class="tiny muted">Tell the truth, but keep it short. Everyone else is writing fakes to pass off as yours.</p>
  </div>`;
}

function LieBox({ game, subjectName }) {
  const [editing, setEditing] = useState(!game.myLie);
  if (game.myLie && !editing) {
    return html`<${Locked} onEdit=${() => setEditing(true)}>Your fake: <b>“${game.myLie}”</b></${Locked}>`;
  }
  return html`<div class="card stack">
    <${SubmitBox} placeholder="Type your fake answer…" maxLength=${60} initial=${game.myLie || ''} button="Lock in fake"
      onSubmit=${async (text) => {
        const r = await act('lie', { text });
        if (r.ok) setEditing(false);
      }}
      extra=${(setText) => html`<button type="button" class="btn ghost" onClick=${async () => {
        const r = await act('lieForMe');
        if (r.ok && r.suggestion) setText(r.suggestion);
      }}>🎲 Fake for me</button>`} />
    <p class="tiny muted">${subjectName
      ? `Fool the room: write something ${subjectName} would actually say. Every player who picks your fake earns you points.`
      : 'Tip: copy the style of a real answer (length, capitals, numbers) so your fake blends in.'}</p>
  </div>`;
}

function Write({ ctx }) {
  const { game, players, canAct, me } = ctx;
  const isSubject = !!game.subject && game.subject === me;
  const subjectName = players[game.subject]?.name;
  const kicker = isSubject
    ? 'Your turn! Answer truthfully 🤫'
    : game.subject ? `Fake ${subjectName}'s answer` : 'Write a believable fake answer';
  return html`
    <${DoubleBanner} game=${game} />
    <${Spotlight} game=${game} players=${players} me=${me} />
    <${PromptCard} kicker=${kicker} text=${game.prompt.q} pack=${game.prompt.pack} />
    ${canAct ? (isSubject ? html`<${TruthBox} game=${game} />` : html`<${LieBox} game=${game} subjectName=${subjectName} />`) : null}
    <${Waiting} ids=${game.players} done=${game.submitted} players=${players} />
  `;
}

// ---- picking ----------------------------------------------------------------------

function Pick({ ctx }) {
  const { game, players, canAct, me } = ctx;
  const isSubject = !!game.subject && game.subject === me;
  const kicker = isSubject ? 'Can they spot your real answer?' : 'Which one is the truth?';
  const locked = !canAct || isSubject || game.psychic;
  return html`
    <${DoubleBanner} game=${game} />
    <${Spotlight} game=${game} players=${players} me=${me} />
    <${PromptCard} kicker=${kicker} text=${game.prompt.q} pack=${game.prompt.pack} />
    ${game.psychic ? html`<div class="banner">🔮 Your fake was the actual truth! You get the points automatically.</div>` : null}
    <div class="options">
      ${game.options.map((o) => html`<button type="button" key=${o.id}
          class=${cx('option', game.myPick === o.id && 'on', (o.mine || o.myTruth) && 'mine')}
          disabled=${locked || o.mine} onClick=${() => act('pick', { optionId: o.id })}>
        <span class="otext">${o.text}</span>
        ${o.mine ? html`<span class="tag">your fake</span>` : o.myTruth ? html`<span class="tag">the truth</span>` : null}
      </button>`)}
    </div>
    <${Waiting} ids=${game.waitingFor || game.players} done=${game.submitted} players=${players} />
  `;
}

// ---- reveal -----------------------------------------------------------------------

function Reveal({ ctx }) {
  const { game, players, me } = ctx;
  const { order, ignored, psychics = [] } = game.results;
  const endDelay = order.length * STEP;
  const subjectName = players[game.subject]?.name;
  return html`
    <${Spotlight} game=${game} players=${players} me=${me} />
    <${PromptCard} kicker=${game.subject ? `The truth about ${subjectName}…` : 'And the truth is…'} text=${game.prompt.q} pack=${game.prompt.pack}
      fill=${game.answer} fillDelay=${(order.length - 1) * STEP + 0.3} />
    <div class="reveal-list">
      ${order.map((r, i) => html`<div key=${r.id} class=${cx('reveal-item', r.truth ? 'truth' : 'lie')}
          style=${{ animationDelay: `${i * STEP}s` }}>
        <div class="ri-head">
          <span class="ri-text">${r.text}</span>
          <span class="ri-label">${r.truth ? '✅ THE TRUTH' : r.house ? '🏠 HOUSE FAKE' : '🤥 FAKE'}</span>
        </div>
        ${!r.truth && !r.house && r.authors.length
          ? html`<div class="ri-line">Written by ${r.authors.map((a) => html`<${PlayerTag} p=${players[a]} me=${me} />`)}
              ${r.points ? html`<span class="ri-points">+${r.points.toLocaleString()}</span>` : null}</div>`
          : null}
        <div class="ri-line">
          ${r.pickers.length
            ? html`<span>${r.truth ? 'Found by' : 'Fooled'}</span> <${AvatarRow} ids=${r.pickers} players=${players} size="sm" />
                ${r.truth ? html`<span class="ri-points">+${r.points.toLocaleString()} each</span>` : null}`
            : r.truth && psychics.length ? null : html`<span class="muted">${r.truth ? 'Nobody found it! 😱' : ''}</span>`}
        </div>
        ${r.truth && psychics.length
          ? html`<div class="ri-line">🔮 Wrote the truth as their fake: <${AvatarRow} ids=${psychics} players=${players} size="sm" />
              <span class="ri-points">+${r.points.toLocaleString()} each</span></div>`
          : null}
      </div>`)}
    </div>
    ${ignored.length
      ? html`<div class="card ignored fade-in" style=${{ animationDelay: `${endDelay}s` }}>
          <div class="tiny muted">Nobody fell for:</div>
          ${ignored.map((r) => html`<div class="tiny">“${r.text}” ${r.house ? html`<span class="muted">(house fake)</span>` : html`<span class="muted">by ${joinNames(r.authors.map((a) => players[a]?.name))}</span>`}</div>`)}
        </div>`
      : null}
    <div class="card fade-in" style=${{ animationDelay: `${endDelay}s` }}>
      <h3 class="h3">Scores</h3>
      <${Leaderboard} ids=${game.players} scores=${game.scores} deltas=${game.deltas} players=${players} me=${me} />
    </div>
  `;
}
