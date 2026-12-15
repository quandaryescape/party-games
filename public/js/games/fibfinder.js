import { html, useState, cx, joinNames } from '../lib.js';
import { act } from '../net.js';
import { PromptCard, Waiting, SubmitBox, Locked, AvatarRow, Leaderboard, PlayerTag } from '../components.js';

const STEP = 1.4; // seconds between reveal cards

export const nextLabel = (g) => (g.round >= g.totalRounds ? 'Final results 🏆' : 'Next round ▶');

export function View({ ctx }) {
  const { game } = ctx;
  if (game.phase === 'write') return html`<${Write} ctx=${ctx} />`;
  if (game.phase === 'pick') return html`<${Pick} ctx=${ctx} />`;
  if (game.phase === 'reveal') return html`<${Reveal} ctx=${ctx} />`;
  return null;
}

function DoubleBanner({ game }) {
  return game.multiplier > 1 ? html`<div class="banner hot">🔥 Final round: double points!</div>` : null;
}

function Write({ ctx }) {
  const { game, players, canAct } = ctx;
  const [editing, setEditing] = useState(!game.myLie);
  return html`
    <${DoubleBanner} game=${game} />
    <${PromptCard} kicker="Write a believable fake answer" text=${game.prompt.q} pack=${game.prompt.pack} />
    ${canAct
      ? game.myLie && !editing
        ? html`<${Locked} onEdit=${() => setEditing(true)}>Your lie: <b>“${game.myLie}”</b></${Locked}>`
        : html`<div class="card stack">
            <${SubmitBox} placeholder="Type your lie…" maxLength=${60} initial=${game.myLie || ''} button="Lock in lie"
              onSubmit=${async (text) => {
                const r = await act('lie', { text });
                if (r.ok) setEditing(false);
              }}
              extra=${(setText) => html`<button type="button" class="btn ghost" onClick=${async () => {
                const r = await act('lieForMe');
                if (r.ok && r.suggestion) setText(r.suggestion);
              }}>🎲 Lie for me</button>`} />
            <p class="tiny muted">Tip: copy the style of a real answer (length, capitals, numbers) so your lie blends in.</p>
          </div>`
      : null}
    <${Waiting} ids=${game.players} done=${game.submitted} players=${players} />
  `;
}

function Pick({ ctx }) {
  const { game, players, canAct } = ctx;
  return html`
    <${DoubleBanner} game=${game} />
    <${PromptCard} kicker="Which one is the truth?" text=${game.prompt.q} pack=${game.prompt.pack} />
    <div class="options">
      ${game.options.map((o) => html`<button type="button" key=${o.id}
          class=${cx('option', game.myPick === o.id && 'on', o.mine && 'mine')}
          disabled=${!canAct || o.mine} onClick=${() => act('pick', { optionId: o.id })}>
        <span class="otext">${o.text}</span>
        ${o.mine ? html`<span class="tag">your lie</span>` : null}
      </button>`)}
    </div>
    <${Waiting} ids=${game.players} done=${game.submitted} players=${players} />
  `;
}

function Reveal({ ctx }) {
  const { game, players, me } = ctx;
  const { order, ignored } = game.results;
  const endDelay = order.length * STEP;
  return html`
    <${PromptCard} kicker="And the truth is…" text=${game.prompt.q} pack=${game.prompt.pack}
      fill=${game.answer} fillDelay=${(order.length - 1) * STEP + 0.3} />
    <div class="reveal-list">
      ${order.map((r, i) => html`<div key=${r.id} class=${cx('reveal-item', r.truth ? 'truth' : 'lie')}
          style=${{ animationDelay: `${i * STEP}s` }}>
        <div class="ri-head">
          <span class="ri-text">${r.text}</span>
          <span class="ri-label">${r.truth ? '✅ THE TRUTH' : r.house ? '🏠 HOUSE LIE' : '🤥 LIE'}</span>
        </div>
        ${!r.truth && !r.house && r.authors.length
          ? html`<div class="ri-line">Written by ${r.authors.map((a) => html`<${PlayerTag} p=${players[a]} me=${me} />`)}
              ${r.points ? html`<span class="ri-points">+${r.points.toLocaleString()}</span>` : null}</div>`
          : null}
        <div class="ri-line">
          ${r.pickers.length
            ? html`<span>${r.truth ? 'Found by' : 'Fooled'}</span> <${AvatarRow} ids=${r.pickers} players=${players} size="sm" />
                ${r.truth ? html`<span class="ri-points">+${r.points.toLocaleString()} each</span>` : null}`
            : html`<span class="muted">Nobody found it! 😱</span>`}
        </div>
      </div>`)}
    </div>
    ${ignored.length
      ? html`<div class="card ignored fade-in" style=${{ animationDelay: `${endDelay}s` }}>
          <div class="tiny muted">Nobody fell for:</div>
          ${ignored.map((r) => html`<div class="tiny">“${r.text}” ${r.house ? html`<span class="muted">(house lie)</span>` : html`<span class="muted">by ${joinNames(r.authors.map((a) => players[a]?.name))}</span>`}</div>`)}
        </div>`
      : null}
    <div class="card fade-in" style=${{ animationDelay: `${endDelay}s` }}>
      <h3 class="h3">Scores</h3>
      <${Leaderboard} ids=${game.players} scores=${game.scores} deltas=${game.deltas} players=${players} me=${me} />
    </div>
  `;
}
