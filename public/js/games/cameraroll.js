import { html, useState, useRef, cx, joinNames } from '../lib.js';
import { act, toast } from '../net.js';
import { PromptCard, PlayerPicker, PlayerTag, Avatar, Waiting, Locked, Counter, Leaderboard, Secret } from '../components.js';

export function nextLabel(g) {
  if (g.phase === 'reveal') return g.entry && g.entry.index < g.entry.total - 1 ? 'Next photo ▶' : 'Vote for the best photo ▶';
  return g.round >= g.totalRounds ? 'Final results 🏆' : 'Next round ▶';
}

export function View({ ctx }) {
  const { game } = ctx;
  switch (game.phase) {
    case 'upload':
      return html`<${Upload} ctx=${ctx} />`;
    case 'guess':
      return html`<${Guess} ctx=${ctx} />`;
    case 'reveal':
      return html`<${Reveal} ctx=${ctx} />`;
    case 'fave':
      return html`<${Fave} ctx=${ctx} />`;
    case 'faveReveal':
      return html`<${FaveReveal} ctx=${ctx} />`;
    case 'skipped':
      return html`<div class="card center stack">
        <div class="big-emoji">📭</div>
        <h2 class="h2">Not enough photos this round</h2>
        <p class="muted">We need at least two photos to play. On to the next one!</p>
      </div>`;
    default:
      return null;
  }
}

/** Shrink on-device: smaller upload, and re-encoding strips EXIF/location data. */
async function compressImage(file, maxDim = 1600, quality = 0.82) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    let dim = maxDim;
    for (let attempt = 0; attempt < 4; attempt++) {
      const scale = Math.min(1, dim / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, w, h);
      g.drawImage(img, 0, 0, w, h);
      const blob = await new Promise((res, rej) =>
        canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', quality),
      );
      if (blob.size < 2.5 * 1024 * 1024) return blob;
      dim = Math.round(dim * 0.7);
    }
    throw new Error('too big');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function Upload({ ctx }) {
  const { game, players, canAct } = ctx;
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(!game.myStatus);
  const fileRef = useRef(null);

  const onFile = async (e) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const blob = await compressImage(file);
      const r = await act('photo', { file: await blob.arrayBuffer() });
      if (r.ok) setEditing(false);
    } catch {
      toast("Couldn't read that photo. Try another one (JPG or PNG works best).");
    }
    setBusy(false);
  };

  const pass = async () => {
    const r = await act('pass');
    if (r.ok) setEditing(false);
  };

  return html`
    <${PromptCard} kicker="Find a photo of…" text=${game.prompt.q} pack=${game.prompt.pack} />
    ${canAct
      ? game.myStatus && !editing
        ? html`<${Locked} onEdit=${() => setEditing(true)}>
            ${game.myStatus === 'photo'
              ? html`<div class="row tight"><img class="thumb" src=${game.myPhoto} alt="Your photo" /><span>Photo locked in!</span></div>`
              : html`<span>You're sitting this one out.</span>`}
          </${Locked}>`
        : html`<div class="card stack center">
            <input type="file" accept="image/*" ref=${fileRef} class="visually-hidden" tabindex="-1" onChange=${onFile} />
            <button type="button" class="btn primary big block" disabled=${busy} onClick=${() => fileRef.current?.click()}>
              ${busy ? 'Uploading…' : '📷 Choose from camera roll'}
            </button>
            <button type="button" class="btn ghost" disabled=${busy} onClick=${pass}>I don't have one. Skip me.</button>
            <p class="tiny muted">Photos are shrunk and stripped of location data on your phone. The server keeps them in memory only and deletes them when the round ends. Keep it friendly: no nudity.</p>
          </div>`
      : null}
    <${Waiting} ids=${game.players} done=${game.submitted} players=${players} />
  `;
}

function Photo({ url }) {
  const [zoom, setZoom] = useState(false);
  return html`<button type="button" class=${cx('photo-frame', zoom && 'zoom')} onClick=${() => setZoom(!zoom)} aria-label="Toggle photo size">
    <img src=${url} alt="Mystery photo" />
  </button>`;
}

function Guess({ ctx }) {
  const { game, players, me, canAct } = ctx;
  const [pick, setPick] = useState(game.myGuess);
  const candidates = game.candidates.filter((id) => id !== me);
  const choose = async (id) => {
    setPick(id);
    if (!game.isMine) await act('guess', { ownerId: id });
  };
  return html`
    <div class="kicker center">Photo ${game.entry.index + 1} of ${game.entry.total} · ${game.prompt.q}</div>
    <${Photo} url=${game.entry.url} key=${game.entry.url} />
    ${game.isMine && canAct ? html`<${Secret}>This photo is yours! Tap a name like you're guessing.</${Secret}>` : null}
    ${canAct
      ? html`<div class="label">Whose photo is this?</div>
          <${PlayerPicker} ids=${candidates} players=${players} value=${pick} me=${me} onPick=${choose} />`
      : html`<div class="label">Whose photo is this?</div>
          <${PlayerPicker} ids=${game.candidates} players=${players} me=${me} />`}
    <${Counter} count=${game.guessCount} total=${game.guesserCount} />
  `;
}

function Reveal({ ctx }) {
  const { game, players, me } = ctx;
  const owner = players[game.entry.owner];
  const rv = game.entryReveal;
  const right = rv.rows.filter((r) => r.correct);
  const wrong = rv.rows.filter((r) => !r.correct);
  return html`
    <div class="kicker center">Photo ${game.entry.index + 1} of ${game.entry.total}</div>
    <${Photo} url=${game.entry.url} />
    <div class="card center reveal-author pop">
      <div class="tiny muted">This photo belongs to</div>
      <${PlayerTag} p=${owner} me=${me} size="lg" />
    </div>
    <div class="card fade-in" style=${{ animationDelay: '0.8s' }}>
      ${right.length
        ? html`<div class="row tight wrap">✅ <span>Got it:</span> ${right.map((r) => html`<${PlayerTag} p=${players[r.pid]} me=${me} />`)}</div>`
        : html`<div>Nobody guessed it! 🕵️</div>`}
      ${wrong.length
        ? html`<div class="stack tight">
            ${wrong.map((r) => html`<div class="tiny">❌ ${players[r.pid]?.name} guessed ${players[r.guess]?.name}</div>`)}
            <div class="tiny">${owner?.name} fooled ${wrong.length} (+${50 * wrong.length})</div>
          </div>`
        : null}
    </div>
    <div class="card fade-in" style=${{ animationDelay: '1.1s' }}>
      <h3 class="h3">Scores</h3>
      <${Leaderboard} ids=${game.players} scores=${game.scores} deltas=${game.deltas} players=${players} me=${me} limit=${6} />
    </div>
  `;
}

function Fave({ ctx }) {
  const { game, players, canAct } = ctx;
  return html`
    <div class="card center">
      <div class="kicker">Photo of the round</div>
      <h2 class="h2">Vote for your favourite!</h2>
      <div class="tiny muted">${game.prompt.q}</div>
    </div>
    <div class="gallery">
      ${game.gallery.map((g) => html`<button type="button" key=${g.index}
          class=${cx('gitem', game.myFave === g.index && 'on', g.mine && 'mine')}
          disabled=${!canAct || g.mine} onClick=${() => act('fave', { index: g.index })}>
        <img src=${g.url} alt=${`Photo by ${players[g.owner]?.name ?? 'someone'}`} loading="lazy" />
        <span class="gcap"><${Avatar} p=${players[g.owner]} size="xs" /> ${players[g.owner]?.name}</span>
        ${g.mine ? html`<span class="tag">yours</span>` : null}
      </button>`)}
    </div>
    <${Waiting} ids=${game.players} done=${game.submitted} players=${players} />
  `;
}

function FaveReveal({ ctx }) {
  const { game, players, me } = ctx;
  const { counts, winners } = game.faveReveal;
  return html`
    <div class="card center">
      <div class="kicker">Photo of the round</div>
      ${!winners.length
        ? html`<h2 class="h2">No votes this round</h2>`
        : winners.length === 1
          ? html`<h2 class="h2">${players[game.gallery[winners[0]].owner]?.name} wins! 👑 +100</h2>`
          : winners.length === game.gallery.length
            ? html`<h2 class="h2">Everyone tied! 👑 +100 each</h2>`
            : html`<h2 class="h2">Tie! ${joinNames(winners.map((i) => players[game.gallery[i].owner]?.name))} 👑 +100 each</h2>`}
    </div>
    <div class="gallery">
      ${game.gallery.map((g) => html`<div key=${g.index} class=${cx('gitem static', winners.includes(g.index) && 'winner')}>
        <img src=${g.url} alt="" loading="lazy" />
        <span class="gcap"><${Avatar} p=${players[g.owner]} size="xs" /> ${players[g.owner]?.name}</span>
        <span class="votes">${winners.includes(g.index) ? '👑 ' : ''}${counts[g.index]} ❤️</span>
      </div>`)}
    </div>
    <div class="card">
      <h3 class="h3">Scores</h3>
      <${Leaderboard} ids=${game.players} scores=${game.scores} deltas=${game.deltas} players=${players} me=${me} />
    </div>
  `;
}
