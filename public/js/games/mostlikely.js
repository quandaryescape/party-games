import { html } from '../lib.js';
import { act } from '../net.js';
import { PromptCard, PlayerPicker, PlayerTag, Avatar, AvatarRow, Waiting, Leaderboard } from '../components.js';

export const nextLabel = (g) => (g.round >= g.totalRounds ? 'See the awards 🏅' : 'Next question ▶');
export const scoreNote = 'You score points by voting with the majority.';

export function View({ ctx }) {
  const { game } = ctx;
  if (game.phase === 'vote') return html`<${Vote} ctx=${ctx} />`;
  if (game.phase === 'reveal') return html`<${Reveal} ctx=${ctx} />`;
  return null;
}

const Prompt = ({ game }) =>
  html`<${PromptCard} kicker="Who's most likely to…" text=${`${game.prompt.q}?`} pack=${game.prompt.pack} />`;

function Vote({ ctx }) {
  const { game, players, me, canAct } = ctx;
  return html`
    <${Prompt} game=${game} />
    <${PlayerPicker} ids=${game.players} players=${players} me=${me} value=${game.myVote} size="lg"
      disabled=${!game.selfVote && me ? [me] : []}
      onPick=${canAct ? (id) => act('vote', { target: id }) : null} />
    ${canAct && game.myVote ? html`<p class="tiny muted center">You can change your vote until time runs out.</p>` : null}
    <${Waiting} ids=${game.players} done=${game.submitted} players=${players} />
  `;
}

function Reveal({ ctx }) {
  const { game, players, me } = ctx;
  const { rows, winners } = game.results;
  const max = rows[0]?.votes || 1;
  return html`
    <${Prompt} game=${game} />
    ${winners.length
      ? html`<div class="card center winner-card">
          <div class="crowns">
            ${winners.map((w) => html`<div class="crowned" key=${w}>
              <div class="crown-emoji">👑</div>
              <${Avatar} p=${players[w]} size="xl" />
              <div class="h2">${players[w]?.name}</div>
            </div>`)}
          </div>
          <div class="kicker">${winners.length > 1 ? "It's a tie!" : 'The group has spoken'}</div>
        </div>`
      : html`<div class="card center">No votes this time 🤷</div>`}
    <div class="card fade-in" style=${{ animationDelay: '0.6s' }}>
      <div class="bars">
        ${rows.map((r) => html`<div class="vbar" key=${r.pid}>
          <div class="row between"><${PlayerTag} p=${players[r.pid]} me=${me} /><b>${r.votes}</b></div>
          <div class="track"><span style=${{ width: `${(100 * r.votes) / max}%`, background: players[r.pid]?.color }}></span></div>
          ${game.showVoters && r.voters.length ? html`<div class="voters tiny muted">from <${AvatarRow} ids=${r.voters} players=${players} /></div>` : null}
        </div>`)}
      </div>
      ${game.myVote
        ? html`<p class="tiny muted">You voted for ${players[game.myVote]?.name ?? '…'}${winners.includes(game.myVote) ? '. You called it! +100' : '.'}</p>`
        : null}
    </div>
    <div class="card fade-in" style=${{ animationDelay: '1s' }}>
      <h3 class="h3">Points for voting with the crowd</h3>
      <${Leaderboard} ids=${game.players} scores=${game.scores} deltas=${game.deltas} players=${players} me=${me} limit=${8} />
    </div>
  `;
}

export function FinalExtra({ ctx }) {
  const { game, players, me } = ctx;
  const titles = game.titles || {};
  const entries = game.players
    .map((id) => ({ id, list: titles[id] || [] }))
    .sort((a, b) => b.list.length - a.list.length);
  return html`<div class="card">
    <h2 class="h2">🏅 The awards</h2>
    <p class="tiny muted">${scoreNote}</p>
    <div class="awards">
      ${entries.map((e) => html`<div class="award" key=${e.id}>
        <div class="row between"><${PlayerTag} p=${players[e.id]} me=${me} /><span class="pill">${e.list.length}</span></div>
        ${e.list.length
          ? html`<ul>${e.list.map((t) => html`<li>Most likely to ${t}</li>`)}</ul>`
          : html`<div class="tiny muted">No titles. A total mystery.</div>`}
      </div>`)}
    </div>
  </div>`;
}
