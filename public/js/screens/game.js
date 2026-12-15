import { html, useState, cx } from '../lib.js';
import { hostDo } from '../net.js';
import { Timer, Leaderboard, Podium, Confetti, Modal } from '../components.js';
import * as fibfinder from '../games/fibfinder.js';
import * as whosaid from '../games/whosaid.js';
import * as twotruths from '../games/twotruths.js';
import * as mostlikely from '../games/mostlikely.js';
import * as cameraroll from '../games/cameraroll.js';
import * as duel from '../games/duel.js';

const MODULES = { fibfinder, whosaid, twotruths, mostlikely, cameraroll, duel };

function roundLabel(game, mod) {
  if (mod.roundLabel) return mod.roundLabel(game);
  return `Round ${game.round}/${game.totalRounds}`;
}

function HostBar({ ctx, mod }) {
  const { game, isHost, players, state, display } = ctx;
  const hostName = players[state.hostId]?.name ?? 'the host';
  if (game.phase === 'final') {
    if (display) return null;
    return isHost
      ? html`<div class="hostbar">
          <button class="btn ghost grow" onClick=${() => hostDo('end')}>Back to lobby</button>
          <button class="btn primary grow" onClick=${() => hostDo('start')}>Play again 🔁</button>
        </div>`
      : html`<div class="hostbar passive">Waiting for ${hostName} to pick what's next…</div>`;
  }
  if (game.canSkip) {
    return isHost
      ? html`<div class="hostbar slim"><button class="btn ghost small" onClick=${() => hostDo('advance')}>Skip ahead ⏭</button></div>`
      : null;
  }
  const label = mod.nextLabel?.(game) || 'Continue ▶';
  if (display) return html`<div class="hostbar passive">Waiting for ${hostName}…</div>`;
  return isHost
    ? html`<div class="hostbar"><button class="btn primary big block" onClick=${() => hostDo('advance')}>${label}</button></div>`
    : html`<div class="hostbar passive">Waiting for ${hostName} to continue…</div>`;
}

function Final({ ctx, mod }) {
  const { game, players, me } = ctx;
  const ranking = game.ranking || [];
  const winner = ranking[0];
  const ties = ranking.filter((r) => r.score === winner?.score);
  return html`<div class="stack final">
    <${Confetti} />
    <div class="center">
      <div class="kicker">Game over</div>
      <h1 class="title small">${ties.length > 1
        ? `It's a ${ties.length}-way tie!`
        : `${players[winner?.id]?.name ?? 'Someone'} wins! 🏆`}</h1>
    </div>
    ${ranking.length ? html`<${Podium} ranking=${ranking} players=${players} />` : null}
    ${mod.FinalExtra ? html`<${mod.FinalExtra} ctx=${ctx} />` : null}
    <div class="card"><${Leaderboard} ids=${ranking.map((r) => r.id)} scores=${game.scores} players=${players} me=${me} /></div>
  </div>`;
}

export function GameScreen({ ctx }) {
  const { game, isHost, display, meta, state, players, me } = ctx;
  const [scoresOpen, setScoresOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const mod = MODULES[game.id];
  const final = game.phase === 'final';

  return html`<div class=${cx('screen game', `phase-${game.phase}`)}>
    <header class="topbar">
      <div class="gtitle">
        <div class="gname"><span aria-hidden="true">${meta.emoji}</span> ${meta.name}</div>
        ${!final && game.totalRounds ? html`<div class="tiny muted">${roundLabel(game, mod)}</div>` : null}
      </div>
      <div class="row tight">
        <${Timer} endsAt=${game.endsAt} />
        ${display ? html`<span class="pill code-pill">${state.code}</span>` : null}
        <button class="icon-btn" onClick=${() => setScoresOpen(true)} aria-label="Scores">🏆</button>
        ${isHost ? html`<button class="icon-btn" onClick=${() => setMenuOpen(true)} aria-label="Host menu">⋯</button>` : null}
      </div>
    </header>

    ${!game.inGame && !display && !final
      ? html`<div class="notice">👀 You're watching this round. You'll join in at the start of the next one.</div>`
      : null}

    <main class="stack phase" key=${game.phaseId}>
      ${final ? html`<${Final} ctx=${ctx} mod=${mod} />` : html`<${mod.View} ctx=${ctx} />`}
    </main>

    <${HostBar} ctx=${ctx} mod=${mod} />

    ${scoresOpen ? html`<${Modal} title="Scores" onClose=${() => setScoresOpen(false)}>
      <${Leaderboard} ids=${game.players} scores=${game.scores} players=${players} me=${me} />
      <button class="btn ghost block" onClick=${() => setScoresOpen(false)}>Close</button>
    </${Modal}>` : null}

    ${menuOpen ? html`<${Modal} title="Host controls" onClose=${() => setMenuOpen(false)}>
      <div class="stack">
        ${!final && game.canSkip ? html`<button class="btn" onClick=${() => { hostDo('advance'); setMenuOpen(false); }}>⏭ Stop waiting and move on</button>` : null}
        ${!final && !game.canSkip ? html`<button class="btn" onClick=${() => { hostDo('advance'); setMenuOpen(false); }}>▶ Continue</button>` : null}
        <button class="btn danger" onClick=${() => { setMenuOpen(false); setConfirmEnd(true); }}>End game & return to lobby</button>
        <button class="btn ghost" onClick=${() => setMenuOpen(false)}>Close</button>
      </div>
    </${Modal}>` : null}

    ${confirmEnd ? html`<${Modal} title="End this game?" onClose=${() => setConfirmEnd(false)}>
      <p class="muted">Everyone goes back to the lobby, and the scores from this game are saved as "last game".</p>
      <div class="row">
        <button class="btn ghost grow" onClick=${() => setConfirmEnd(false)}>Keep playing</button>
        <button class="btn danger grow" onClick=${() => { hostDo('end'); setConfirmEnd(false); }}>End game</button>
      </div>
    </${Modal}>` : null}
  </div>`;
}
