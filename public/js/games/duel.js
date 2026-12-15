import { html, useState, cx } from '../lib.js';
import { act } from '../net.js';
import { PromptCard, Waiting, SubmitBox, Locked, AvatarRow, Leaderboard, PlayerTag } from '../components.js';

const SIDES = ['A', 'B'];

export function roundLabel(g) {
  const round = `Round ${g.round}/${g.totalRounds}`;
  return g.duelNumber && (g.phase === 'vote' || g.phase === 'result') ? `${round} · Duel ${g.duelNumber}/${g.duelCount}` : round;
}

export function nextLabel(g) {
  if (g.phase === 'standings') return `Start round ${g.round + 1} ▶`;
  if (g.duelNumber < g.duelCount) return 'Next duel ▶';
  return g.round >= g.totalRounds ? 'Final results 🏆' : 'Round standings 📊';
}

export function View({ ctx }) {
  const { game } = ctx;
  if (game.phase === 'write') return html`<${Write} ctx=${ctx} />`;
  if (game.phase === 'vote') return html`<${Vote} ctx=${ctx} />`;
  if (game.phase === 'result') return html`<${Result} ctx=${ctx} />`;
  if (game.phase === 'standings') return html`<${Standings} ctx=${ctx} />`;
  return null;
}

function DoubleBanner({ game }) {
  return game.multiplier > 1 ? html`<div class="banner hot">🔥 Final round: double points!</div>` : null;
}

// ---- writing ----------------------------------------------------------------

function AnswerPrompt({ d, index }) {
  const [editing, setEditing] = useState(!d.answer);
  return html`<div class="stack">
    <${PromptCard} kicker=${`Prompt ${index + 1} of 2`} text=${d.q} pack=${d.pack} />
    ${d.answer && !editing
      ? html`<${Locked} onEdit=${() => setEditing(true)}>Your answer: <b>“${d.answer}”</b></${Locked}>`
      : html`<div class="card">
          <${SubmitBox} placeholder="Your funniest answer…" maxLength=${80} initial=${d.answer || ''} button="Lock it in"
            onSubmit=${async (text) => {
              const r = await act('answer', { duelId: d.id, text });
              if (r.ok) setEditing(false);
            }} />
        </div>`}
  </div>`;
}

function Write({ ctx }) {
  const { game, players } = ctx;
  const mine = game.myDuels || [];
  return html`
    <${DoubleBanner} game=${game} />
    ${mine.length
      ? html`<p class="tiny muted center">Someone else is answering each of these prompts too. Funny beats true!</p>
          ${mine.map((d, i) => html`<${AnswerPrompt} key=${d.id} d=${d} index=${i} />`)}`
      : html`<div class="card center stack">
          <div class="big-emoji">✍️</div>
          <p>Everyone is writing their answers…</p>
        </div>`}
    <${Waiting} ids=${game.players} done=${game.submitted} players=${players} />
  `;
}

// ---- voting -----------------------------------------------------------------

function Matchup({ children }) {
  return html`<div class="duel-grid">
    ${children[0]}
    <div class="vs" aria-hidden="true">VS</div>
    ${children[1]}
  </div>`;
}

function Vote({ ctx }) {
  const { game, players, canAct } = ctx;
  const { duel } = game;
  const canVote = canAct && !duel.inDuel;
  return html`
    <${DoubleBanner} game=${game} />
    <${PromptCard} kicker="Which answer is better?" text=${duel.q} pack=${duel.pack} />
    ${duel.inDuel ? html`<div class="banner">🥊 This is your duel! Fingers crossed…</div>` : null}
    <${Matchup}>
      ${duel.answers.map((a, i) => html`<button type="button" key=${i}
          class=${cx('duel-card', game.myVote === i && 'on', a.mine && 'mine')}
          disabled=${!canVote} onClick=${() => act('vote', { side: i })}>
        <span class="side">${SIDES[i]}</span>
        <span class="dtext">${a.text}</span>
        ${a.mine ? html`<span class="tag">yours</span>` : null}
      </button>`)}
    </${Matchup}>
    ${canVote && game.myVote != null ? html`<p class="tiny muted center">You can change your vote until time runs out.</p>` : null}
    <${Waiting} ids=${game.waitingFor} done=${game.submitted} players=${players} label="Waiting for votes from" />
  `;
}

// ---- result -----------------------------------------------------------------

function Headline({ game, players }) {
  const { result } = game;
  const name = (i) => players[result.sides[i]?.author]?.name ?? 'Someone';
  switch (result.outcome) {
    case 'jinx':
      return html`<div class="banner">🤝 JINX! You both wrote the same thing. No points.</div>`;
    case 'forfeit':
      return html`<div class="banner">🏳️ ${name(result.winner)} wins by forfeit. Their opponent didn't answer!</div>`;
    case 'novotes':
      return html`<div class="banner">🦗 No votes this time.</div>`;
    case 'tie':
      return html`<div class="banner">⚖️ It's a draw!</div>`;
    default:
      return result.shutout
        ? html`<div class="banner hot">💥 SHUTOUT! ${name(result.winner)} took every vote</div>`
        : html`<div class="banner">👑 ${name(result.winner)} wins the duel!</div>`;
  }
}

function Result({ ctx }) {
  const { game, players, me } = ctx;
  const { duel, result } = game;
  return html`
    <${PromptCard} kicker="The results are in" text=${duel.q} pack=${duel.pack} />
    <${Headline} game=${game} players=${players} />
    <${Matchup}>
      ${result.sides.map((s, i) => html`<div key=${i} class=${cx('duel-card', 'static', result.winner === i && 'win')}
          style=${{ animationDelay: `${0.2 + i * 0.25}s` }}>
        <span class="side">${result.winner === i ? '👑' : SIDES[i]}</span>
        <span class="dtext">${s.text ?? html`<span class="muted">(no answer)</span>`}</span>
        <div class="dfoot">
          <${PlayerTag} p=${players[s.author]} me=${me} />
          ${s.points ? html`<span class="ri-points">+${s.points.toLocaleString()}</span>` : null}
        </div>
        ${s.voters.length
          ? html`<div class="dvotes"><span class="tiny muted">${s.voters.length} vote${s.voters.length === 1 ? '' : 's'}</span>
              <${AvatarRow} ids=${s.voters} players=${players} size="xs" /></div>`
          : null}
      </div>`)}
    </${Matchup}>
  `;
}

function Standings({ ctx }) {
  const { game, players, me } = ctx;
  return html`<div class="card">
    <h3 class="h3">After round ${game.round} of ${game.totalRounds}</h3>
    ${game.round + 1 === game.totalRounds ? html`<p class="tiny muted">Next round counts double. Anything can happen!</p>` : null}
    <${Leaderboard} ids=${game.players} scores=${game.scores} deltas=${game.deltas} players=${players} me=${me} />
  </div>`;
}
