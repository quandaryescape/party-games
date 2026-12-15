// End-to-end smoke test: boots the server, then bot players play every game.
//   npm test            (starts its own server on a random port)
//   URL=http://host npm test   (tests an already-running server)
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let URL = process.env.URL;
let server;
const EDIT_PIN = '4321';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'partygames-test-'));

async function boot() {
  if (URL) return;
  const port = 40000 + Math.floor(Math.random() * 5000);
  URL = `http://localhost:${port}`;
  server = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR, EDIT_PIN }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (d) => String(d).includes('listening') && resolve());
    server.on('exit', (code) => reject(new Error(`server exited ${code}`)));
  });
}

function bot(name) {
  const s = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
  s.name = name;
  s.state = null;
  s.on('state', (st) => (s.state = st));
  s.on('catalog', (c) => (s.catalog = c));
  return s;
}
const call = (s, ev, data = {}) => new Promise((res) => s.emit(ev, data, res));
const act = (s, type, data = {}) => call(s, 'game:action', { type, data });
async function ok(promise, what) {
  const r = await promise;
  assert.ok(r?.ok, `${what} failed: ${r?.error}`);
  return r;
}
async function until(s, pred, what = 'condition', ms = 4000) {
  const t0 = Date.now();
  while (!(s.state && pred(s.state))) {
    if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${what} (phase=${s.state?.game?.phase}, status=${s.state?.status})`);
    await sleep(15);
  }
  return s.state;
}
const phase = (s, p) => until(s, (st) => st.game?.phase === p, `phase ${p}`);
/** Wait until the host reaches phase p and every bot has received that same phase. */
async function phaseAll(all, p) {
  const st = await phase(all[0], p);
  for (const b of all) await until(b, (x) => x.game?.phaseId === st.game.phaseId, `sync ${b.name} to ${p}`);
  return st;
}
const g = (s) => s.state.game;

const PIXEL_JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7), Buffer.from([0xff, 0xd9])]);

async function setup(names) {
  const [hostName, ...rest] = names;
  const host = bot(hostName);
  const created = await ok(call(host, 'room:create', { name: hostName, avatar: '🦊' }), 'create');
  host.seat = created;
  const others = [];
  for (const n of rest) {
    const b = bot(n);
    b.seat = await ok(call(b, 'room:join', { code: created.code, name: n, avatar: '🐸' }), `join ${n}`);
    others.push(b);
  }
  const all = [host, ...others];
  await until(host, (st) => st.players.length === all.length, 'all players');
  await ok(call(host, 'host:settings', { timer: 'off', packs: { classic: true, christmas: true, spicy: true } }), 'settings');
  return { host, all, code: created.code };
}

async function startGame(host, gameId, gameSettings = {}) {
  await ok(call(host, 'host:select', { gameId }), 'select');
  if (Object.keys(gameSettings).length) await ok(call(host, 'host:settings', { game: gameSettings }), 'game settings');
  await ok(call(host, 'host:start'), 'start');
  await until(host, (st) => st.status === 'playing' && st.game?.id === gameId, `${gameId} running`);
}

async function finishGame(host, all) {
  await phaseAll(all, 'final');
  const ranking = g(host).ranking;
  assert.equal(ranking.length, all.length, 'ranking includes everyone');
  await ok(call(host, 'host:end'), 'end');
  await until(host, (st) => st.status === 'lobby', 'lobby');
  return ranking;
}

// ---------------------------------------------------------------------------

async function testFibFinder({ host, all }) {
  await startGame(host, 'fibfinder', { mode: 'facts', rounds: 3 });
  for (let round = 1; round <= 3; round++) {
    await phaseAll(all, 'write');
    assert.equal(g(host).round, round);
    const sug = await ok(act(all[1], 'lieForMe'), 'lieForMe');
    assert.ok(sug.suggestion, 'lie suggestion');
    // all[2] and all[3] write the same lie (different case/punctuation): it should merge.
    const lieFor = (b) => (b === all[2] ? 'Shared Lie!' : b === all[3] ? 'shared lie' : `${b.name} fib ${round}`);
    for (const b of all) await ok(act(b, 'lie', { text: lieFor(b) }), 'lie');
    await phaseAll(all, 'pick');
    const opts = g(host).options;
    assert.equal(opts.length, 4, 'truth + 3 unique lies');
    assert.ok(g(all[2]).options.some((o) => o.mine) && g(all[3]).options.some((o) => o.mine), 'both own the merged lie');
    for (const b of all) {
      const choice = g(b).options.find((o) => !o.mine);
      await ok(act(b, 'pick', { optionId: choice.id }), 'pick');
    }
    await phaseAll(all, 'reveal');
    const res = g(host).results;
    assert.ok(res.order.at(-1).truth, 'truth revealed last');
    if (round === 3) assert.equal(g(host).multiplier, 2, 'final round doubles');
    await ok(call(host, 'host:advance'), 'advance');
  }
  const ranking = await finishGame(host, all);
  console.log('  fib finder ✓', ranking.map((r) => r.score).join('/'));
}

async function testFibAbout({ host, all }) {
  await startGame(host, 'fibfinder', { mode: 'about', perPlayer: 1 });
  const byId = Object.fromEntries(all.map((b) => [b.state.me, b]));
  const subjects = new Set();
  const total = all.length;
  for (let round = 1; round <= total; round++) {
    await phaseAll(all, 'write');
    const st = g(host);
    assert.equal(st.totalRounds, total, 'one turn in the spotlight each');
    const subject = st.subject;
    assert.ok(subject && !subjects.has(subject), 'a new player is in the spotlight each round');
    subjects.add(subject);
    const me = byId[subject];
    assert.ok(st.prompt.q.includes(me.name) && st.prompt.q.includes('_____'), 'question names the spotlight player');
    const others = all.filter((b) => b !== me);
    assert.equal((await act(me, 'lie', { text: 'nope' })).ok, false, 'spotlight player writes the truth, not a fake');
    assert.equal((await act(others[0], 'truth', { text: 'nope' })).ok, false, 'only the spotlight player writes the truth');
    const [psychic, honest, fooled] = others;
    const truth = `Secret ${me.name} thing`;
    await ok(act(honest, 'lie', { text: `${honest.name} fake ${round}` }), 'lie');
    await ok(act(fooled, 'lie', { text: `${fooled.name} fake ${round}` }), 'lie');
    await ok(act(psychic, 'lie', { text: truth.toUpperCase() + '!' }), 'psychic lie');
    if (round === total) {
      // The spotlight player never answers: the round is skipped without points.
      assert.equal(g(host).phase, 'write', 'still waiting on the truth');
      const before = JSON.stringify(g(host).scores);
      await ok(call(host, 'host:advance'), 'skip');
      await phaseAll(all, 'skipped');
      assert.equal(JSON.stringify(g(host).scores), before, 'no points for a skipped round');
      await ok(call(host, 'host:advance'), 'advance');
      break;
    }
    await ok(act(me, 'truth', { text: truth }), 'truth');
    await phaseAll(all, 'pick');
    const options = g(honest).options;
    assert.equal(options.filter((o) => o.text === truth).length, 1, 'truth listed once');
    assert.equal(options.length, 5, 'truth + 2 fakes + house fakes for a small group');
    assert.ok(g(psychic).psychic, 'psychic flagged');
    assert.equal((await act(psychic, 'pick', { optionId: options[0].id })).ok, false, 'psychic does not pick');
    assert.equal((await act(me, 'pick', { optionId: options[0].id })).ok, false, 'spotlight player does not pick');
    assert.ok(g(me).options.some((o) => o.myTruth), 'spotlight player sees their answer marked');
    const scoresBefore = { ...g(host).scores };
    await ok(act(honest, 'pick', { optionId: options.find((o) => o.text === truth).id }), 'pick truth');
    await ok(act(fooled, 'pick', { optionId: g(fooled).options.find((o) => o.text === `${honest.name} fake ${round}`).id }), 'pick fake');
    await phaseAll(all, 'reveal');
    const m = g(host).multiplier;
    const gained = (b) => g(host).scores[b.state.me] - (scoresBefore[b.state.me] || 0);
    assert.equal(gained(psychic), 1000 * m, 'psychic scores the truth');
    assert.equal(gained(honest), 1500 * m, 'truth + fooled one');
    assert.equal(gained(fooled), 0);
    assert.equal(gained(me), 0, 'the spotlight player just tells the truth');
    assert.deepEqual(g(host).results.psychics, [psychic.state.me]);
    await ok(call(host, 'host:advance'), 'advance');
  }
  const ranking = await finishGame(host, all);
  console.log('  fib finder (about us) ✓', ranking.map((r) => r.score).join('/'));
}

async function testFibTruthRejected({ host, all }) {
  // Look the live prompt up in the built-in prompts file to find its real answer.
  const packs = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/content/fibfinder.json'), 'utf8'));
  await startGame(host, 'fibfinder', { mode: 'facts', rounds: 3 });
  await phase(host, 'write');
  const q = g(host).prompt.q;
  const item = [...packs.classic, ...packs.christmas, ...packs.spicy].find((p) => p.q === q);
  const r = await act(all[0], 'lie', { text: item.a.toUpperCase() + '!' });
  assert.equal(r.ok, false, 'truth should be rejected as a lie');
  await ok(call(host, 'host:end'), 'end');
  await until(host, (st) => st.status === 'lobby', 'lobby');
  console.log('  fib finder rejects the truth ✓');
}

async function testWhoSaid({ host, all }) {
  await startGame(host, 'whosaid', { laps: 1 });
  for (let turn = 1; turn <= all.length; turn++) {
    await phaseAll(all, 'ask');
    const asker = all.find((b) => b.state.me === g(host).askerId);
    assert.ok(g(asker).suggestions?.length === 3, 'asker sees ideas');
    assert.equal(g(all.find((b) => b !== asker)).suggestions, undefined, 'others do not');
    await ok(act(asker, 'shuffle'), 'shuffle');
    await ok(act(asker, 'question', { text: `Question number ${turn}?` }), 'question');
    await phaseAll(all, 'answer');
    const bad = await act(asker, 'answer', { text: 'nope' });
    assert.equal(bad.ok, false, 'asker cannot answer');
    for (const b of all) if (b !== asker) await ok(act(b, 'answer', { text: `${b.name} says hi` }), 'answer');
    await phaseAll(all, 'match');
    const { answers, candidates } = g(asker);
    assert.equal(answers.length, all.length - 1);
    // Cheat using answer text so the asker gets everything right.
    const assign = Object.fromEntries(answers.map((a) => [a.id, all.find((b) => a.text.startsWith(b.name)).state.me]));
    assert.equal(new Set(Object.values(assign)).size, candidates.length);
    const dupe = await act(asker, 'match', { assign: Object.fromEntries(answers.map((a) => [a.id, candidates[0]])) });
    assert.equal(dupe.ok, false, 'duplicate matches rejected');
    await ok(act(asker, 'match', { assign, favorite: answers[0].id }), 'match');
    await phaseAll(all, 'reveal');
    const rv = g(host).reveal;
    assert.equal(rv.correct, all.length - 1);
    assert.ok(rv.perfect);
    await ok(call(host, 'host:advance'), 'advance');
  }
  const ranking = await finishGame(host, all);
  assert.ok(ranking.every((r) => r.score >= 500), 'each asker scored a perfect round');
  console.log('  who said that ✓', ranking.map((r) => r.score).join('/'));
}

async function testTwoTruths({ host, all }) {
  await startGame(host, 'twotruths', { rounds: 1 });
  await phaseAll(all, 'write');
  for (const b of all) {
    await ok(act(b, 'write', { statements: [`${b.name} truth A`, `${b.name} truth B`, `${b.name} LIE`], lie: 2 }), 'write');
  }
  for (let i = 0; i < all.length; i++) {
    await phaseAll(all, 'guess');
    const set = g(host).set;
    assert.equal(set.index, i);
    const author = all.find((b) => g(b).isMine);
    assert.ok(author, 'someone owns the set');
    const lieIndex = set.statements.findIndex((s) => s.endsWith('LIE'));
    for (const b of all) {
      if (g(b).isMine) continue; // the author only pretends (client never sends it)
      const authorId = b === all[0] ? author.state.me : g(b).candidates.find((c) => c !== b.state.me);
      await ok(act(b, 'guess', { authorId, lieIndex: b === all[1] ? (lieIndex + 1) % 3 : lieIndex }), 'guess');
    }
    await phaseAll(all, 'reveal');
    assert.equal(g(host).set.lie, lieIndex, 'lie index survives shuffle');
    await ok(call(host, 'host:advance'), 'advance');
  }
  const ranking = await finishGame(host, all);
  console.log('  two truths ✓', ranking.map((r) => r.score).join('/'));
}

async function testMostLikely({ host, all }) {
  await ok(call(host, 'host:select', { gameId: 'mostlikely' }), 'select');
  await ok(call(host, 'host:settings', { game: { rounds: 5, showVoters: true, selfVote: false } }), 'ml settings');
  await ok(call(host, 'host:start'), 'start');
  for (let round = 1; round <= 5; round++) {
    await phaseAll(all, 'vote');
    const self = await act(all[0], 'vote', { target: all[0].state.me });
    assert.equal(self.ok, false, 'self vote blocked');
    for (const b of all) await ok(act(b, 'vote', { target: b === all[1] ? all[2].state.me : all[1].state.me }), 'vote');
    await phaseAll(all, 'reveal');
    const res = g(host).results;
    assert.deepEqual(res.winners, [all[1].state.me]);
    assert.equal(res.rows[0].voters.length, all.length - 1, 'voters shown');
    await ok(call(host, 'host:advance'), 'advance');
  }
  await phaseAll(all, 'final');
  assert.equal(g(host).titles[all[1].state.me].length, 5, 'titles collected');
  const ranking = await finishGame(host, all);
  console.log('  most likely to ✓', ranking.map((r) => r.score).join('/'));
}

async function testCameraRoll({ host, all }) {
  await startGame(host, 'cameraroll', { rounds: 3 });
  for (let round = 1; round <= 3; round++) {
    await phaseAll(all, 'upload');
    const bad = await act(all[0], 'photo', { file: Buffer.from('not an image at all, sorry') });
    assert.equal(bad.ok, false, 'non-image rejected');
    for (const b of all) {
      if (round === 2 && b === all[3]) await ok(act(b, 'pass'), 'pass');
      else await ok(act(b, 'photo', { file: PIXEL_JPEG }), 'photo');
    }
    await phaseAll(all, 'guess');
    const total = g(host).entry.total;
    assert.equal(total, round === 2 ? all.length - 1 : all.length);
    const res = await fetch(URL + g(host).entry.url);
    assert.equal(res.status, 200, 'image served');
    assert.equal(res.headers.get('content-type'), 'image/jpeg');
    for (let i = 0; i < total; i++) {
      await phaseAll(all, 'guess');
      for (const b of all) {
        if (g(b).isMine) continue;
        const cands = g(b).candidates.filter((c) => c !== b.state.me);
        await ok(act(b, 'guess', { ownerId: cands[0] }), 'guess');
      }
      await phaseAll(all, 'reveal');
      await ok(call(host, 'host:advance'), 'advance');
    }
    await phaseAll(all, 'fave');
    for (const b of all) {
      const pick = g(b).gallery.find((x) => !x.mine);
      await ok(act(b, 'fave', { index: pick.index }), 'fave');
    }
    await phaseAll(all, 'faveReveal');
    const oldUrl = g(host).gallery[0].url;
    await ok(call(host, 'host:advance'), 'advance');
    if (round < 3) {
      await phaseAll(all, 'upload');
      const gone = await fetch(URL + oldUrl);
      assert.equal(gone.status, 404, 'last round photos deleted');
    }
  }
  const ranking = await finishGame(host, all);
  console.log('  camera roll ✓', ranking.map((r) => r.score).join('/'));
}

async function testDuel({ host, all }) {
  await startGame(host, 'duel', { rounds: 2 });
  for (let round = 1; round <= 2; round++) {
    await phaseAll(all, 'write');
    // Everyone gets two prompts, and every prompt goes to exactly two players.
    const authors = {};
    const qToId = {};
    for (const b of all) {
      const mine = g(b).myDuels;
      assert.equal(mine.length, 2, 'two prompts each');
      for (const d of mine) {
        (authors[d.id] ||= []).push(b);
        qToId[d.q] = d.id;
      }
    }
    const ids = Object.keys(authors);
    assert.equal(ids.length, all.length, 'one prompt per player');
    for (const id of ids) assert.equal(authors[id].length, 2, 'each prompt goes to two players');
    const notMine = ids.find((id) => !authors[id].includes(all[0]));
    assert.equal((await act(all[0], 'answer', { duelId: notMine, text: 'x' })).ok, false, "can't answer someone else's prompt");
    // Round 2 adds a Jinx (same answer twice) and a forfeit (one answer missing).
    const jinx = round === 2 ? ids[0] : null;
    const forfeit = round === 2 ? ids.find((id) => !authors[id].some((b) => authors[jinx].includes(b))) : null;
    const lazy = forfeit ? authors[forfeit][1] : null;
    for (const [id, bs] of Object.entries(authors)) {
      for (const b of bs) {
        if (id === forfeit && b === lazy) continue;
        await ok(act(b, 'answer', { duelId: id, text: id === jinx ? (b === authors[id][0] ? 'Exactly the same thing' : 'exactly the SAME thing!') : `${b.name} on ${id}` }), 'answer');
      }
    }
    if (lazy) {
      assert.equal(g(host).phase, 'write', 'waiting on the missing answer');
      await ok(call(host, 'host:advance'), 'stop waiting');
    }
    let shutouts = 0;
    for (let n = 1; n <= all.length; n++) {
      await until(host, (st) => ['vote', 'result'].includes(st.game.phase) && st.game.duelNumber === n, `duel ${n}`);
      const st = g(host);
      const id = qToId[st.duel.q];
      const [a, b] = authors[id];
      const voters = all.filter((x) => x !== a && x !== b);
      const m = st.multiplier;
      assert.equal(m, round === 2 ? 2 : 1, 'last round counts double');
      const before = { ...st.scores };
      const gained = (x) => g(host).scores[x.state.me] - before[x.state.me];
      if (id === jinx) {
        assert.equal(st.phase, 'result');
        assert.equal(st.result.outcome, 'jinx');
        assert.ok(st.result.sides.every((x) => x.points === 0), 'nobody scores on a jinx');
      } else if (id === forfeit) {
        assert.equal(st.phase, 'result');
        assert.equal(st.result.outcome, 'forfeit');
        const winner = st.result.sides[st.result.winner];
        assert.notEqual(winner.author, lazy.state.me, 'the player who answered wins');
        assert.equal(winner.points, 100 * m * voters.length, 'forfeit = a clean sweep without the bonus');
      } else {
        await until(a, (x) => x.game.phase === 'vote' && x.game.duel.q === st.duel.q, 'author sees the duel');
        assert.ok(g(a).duel.inDuel, 'author knows it is their duel');
        assert.equal((await act(a, 'vote', { side: 0 })).ok, false, "authors can't vote in their own duel");
        const aSide = g(a).duel.answers.findIndex((x) => x.mine);
        assert.ok(aSide === 0 || aSide === 1, 'author sees which answer is theirs');
        const shutout = shutouts === 0;
        if (shutout) shutouts++;
        await ok(act(voters[0], 'vote', { side: aSide }), 'vote');
        await ok(act(voters[1], 'vote', { side: shutout ? aSide : 1 - aSide }), 'vote');
        await until(host, (x) => x.game.phase === 'result' && x.game.duel.q === st.duel.q, 'result');
        const res = g(host).result;
        if (shutout) {
          assert.equal(res.outcome, 'win');
          assert.ok(res.shutout, 'all votes to one side = shutout');
          assert.equal(gained(a), (200 + 250) * m);
          assert.equal(gained(b), 0);
        } else {
          assert.equal(res.outcome, 'tie');
          assert.equal(gained(a), 100 * m);
          assert.equal(gained(b), 100 * m);
        }
      }
      await ok(call(host, 'host:advance'), 'next duel');
    }
    if (round === 1) {
      await phaseAll(all, 'standings');
      await ok(call(host, 'host:advance'), 'next round');
    }
  }
  const ranking = await finishGame(host, all);
  console.log('  punchline duel ✓', ranking.map((r) => r.score).join('/'));
}

async function testHostToolsAndReconnect({ host, all, code }) {
  await startGame(host, 'mostlikely', { rounds: 5 });
  await phase(host, 'vote');
  // Host skips the vote while nobody has voted.
  await ok(call(host, 'host:advance'), 'skip');
  await phase(host, 'reveal');
  // A player drops and comes back with their seat.
  const dropper = all[2];
  const seat = dropper.seat;
  dropper.disconnect();
  await until(host, (st) => st.players.find((p) => p.id === seat.playerId)?.connected === false, 'disconnect seen');
  const back = bot(dropper.name);
  await ok(call(back, 'room:rejoin', { code, playerId: seat.playerId, secret: seat.secret }), 'rejoin');
  await until(back, (st) => st.game?.phase === 'reveal' && st.me === seat.playerId, 'rejoined state');
  const wrong = await call(bot('Mallory'), 'room:rejoin', { code, playerId: seat.playerId, secret: 'nope' });
  assert.equal(wrong.ok, false, 'bad secret rejected');
  all[2] = back;
  // Non-host cannot use host controls.
  const denied = await call(all[1], 'host:advance');
  assert.equal(denied.ok, false, 'non-host blocked');
  // Kick someone mid-game.
  const kickMe = bot('Temp');
  const tmp = await ok(call(kickMe, 'room:join', { code, name: 'Temp', avatar: '🐙' }), 'temp join');
  await ok(call(host, 'host:kick', { playerId: tmp.playerId }), 'kick');
  await until(host, (st) => !st.players.some((p) => p.id === tmp.playerId), 'kicked');
  kickMe.disconnect();
  await ok(call(host, 'host:end'), 'end');
  await until(host, (st) => st.status === 'lobby', 'lobby');
  console.log('  host skip, reconnect, kick ✓');
}

async function testPlayerCap() {
  const names = Array.from({ length: 11 }, (_, i) => `P${i + 1}`);
  const { host, all } = await setup(names);
  await startGame(host, 'fibfinder', { mode: 'facts', rounds: 3 });
  await phase(host, 'write');
  assert.equal(g(host).players.length, 10, 'fib finder caps at 10');
  const extra = all[10];
  await until(extra, (st) => st.game && st.game.inGame === false, 'spectator view');
  const r = await act(extra, 'lie', { text: 'let me in' });
  assert.equal(r.ok, false, 'spectator cannot act');
  for (const b of all) b.disconnect();
  console.log('  10-player cap ✓');
}

async function testDisplay({ code }) {
  const tv = bot('TV');
  await ok(call(tv, 'room:display', { code }), 'display');
  await until(tv, (st) => st.code === code && st.me === null, 'display state');
  tv.disconnect();
  console.log('  TV display ✓');
}

async function testPromptEditor({ host, all }) {
  if (!server) return console.log('  prompt editor (skipped: needs a server started by the test)');
  const savedFile = path.join(DATA_DIR, 'prompts', 'mostlikely.json');
  await until(host, () => host.catalog, 'catalog');
  assert.equal(host.catalog.editLocked, true, 'catalog says editing is PIN-locked');
  const fibSets = host.catalog.games.find((x) => x.id === 'fibfinder').prompts;
  assert.deepEqual(fibSets.map((p) => p.set), ['fibfinder_about', 'fibfinder'], 'fib finder has two prompt lists');
  assert.equal(fibSets[1].fields.length, 4, 'fact fields in catalog');

  const notHost = await call(all[1], 'host:prompts:get', { game: 'mostlikely' });
  assert.equal(notHost.ok, false, 'only the host can open the editor');

  const got = await ok(call(host, 'host:prompts:get', { game: 'mostlikely' }), 'get prompts');
  assert.equal(got.edited, false);
  assert.equal(got.locked, true);
  assert.ok(got.packs.classic.length >= 50, 'built-in classic prompts');
  assert.equal(typeof got.packs.classic[0], 'string', 'text prompts are plain strings');

  const packs = { classic: ['test prompt alpha', 'test prompt alpha'], christmas: [], spicy: [] };
  const noPin = await call(host, 'host:prompts:save', { game: 'mostlikely', packs });
  assert.match(noPin.error, /PIN/, 'save needs the PIN');
  const wrongPin = await call(host, 'host:prompts:save', { game: 'mostlikely', packs, pin: '0000' });
  assert.equal(wrongPin.error, 'Wrong edit PIN.');
  const badFact = await call(host, 'host:prompts:save', { game: 'fibfinder', pin: EDIT_PIN, packs: { classic: [{ q: 'No blank here', a: 'x' }] } });
  assert.match(badFact.error, /Classic #1: .*_____/, 'fact without a blank rejected');
  const lieIsTruth = await call(host, 'host:prompts:save', { game: 'fibfinder', pin: EDIT_PIN, packs: { classic: [{ q: 'A _____ fact', a: 'Flamingo', decoys: ['the flamingos'] }] } });
  assert.match(lieIsTruth.error, /same as the real answer/, 'decoy equal to the answer rejected');
  const empty = await call(host, 'host:prompts:save', { game: 'mostlikely', pin: EDIT_PIN, packs: { classic: [], christmas: [], spicy: [] } });
  assert.match(empty.error, /at least one/, 'cannot save an empty set');

  const saved = await ok(call(host, 'host:prompts:save', { game: 'mostlikely', packs, pin: EDIT_PIN }), 'save prompts');
  assert.equal(saved.edited, true);
  assert.deepEqual(saved.packs.classic, ['test prompt alpha'], 'duplicates dropped');
  assert.ok(fs.existsSync(savedFile), 'edits written to DATA_DIR');
  JSON.parse(fs.readFileSync(savedFile, 'utf8'));

  // A game now draws from the edited set (Christmas and Spicy are on but empty).
  await startGame(host, 'mostlikely', { rounds: 5 });
  await phaseAll(all, 'vote');
  assert.equal(g(host).prompt.q, 'test prompt alpha', 'game uses the edited prompt');
  const midGame = await call(host, 'host:prompts:get', { game: 'mostlikely' });
  assert.equal(midGame.ok, false, 'editor is closed during a game');
  await ok(call(host, 'host:end'), 'end');
  await until(host, (st) => st.status === 'lobby', 'lobby');

  const reset = await ok(call(host, 'host:prompts:reset', { game: 'mostlikely', pin: EDIT_PIN }), 'reset prompts');
  assert.equal(reset.edited, false);
  assert.ok(reset.packs.classic.length >= 50, 'built-in prompts back');
  assert.ok(!fs.existsSync(savedFile), 'saved edits removed');

  // Fib Finder objects round-trip, and blanks of any length are normalised.
  const fib = await ok(call(host, 'host:prompts:get', { game: 'fibfinder' }), 'get fib prompts');
  const fact = { q: 'Test fact ___ here.', a: 'answer', decoys: ['fake one', 'fake two'] };
  const fibSaved = await ok(call(host, 'host:prompts:save', { game: 'fibfinder', pin: EDIT_PIN, packs: { ...fib.packs, classic: [fact, ...fib.packs.classic] } }), 'save fib');
  assert.deepEqual(fibSaved.packs.classic[0], { q: 'Test fact _____ here.', a: 'answer', decoys: ['fake one', 'fake two'] });
  await ok(call(host, 'host:prompts:reset', { game: 'fibfinder', pin: EDIT_PIN }), 'reset fib');

  // Too many wrong PINs locks this client out for a while, even with the right one.
  for (let i = 0; i < 5; i++) await call(host, 'host:prompts:reset', { game: 'fibfinder', pin: 'nope' });
  const locked = await call(host, 'host:prompts:reset', { game: 'fibfinder', pin: EDIT_PIN });
  assert.match(locked.error, /Too many wrong PINs/);
  console.log('  prompt editor ✓');
}

async function main() {
  await boot();
  const health = await (await fetch(`${URL}/healthz`)).json();
  assert.ok(health.ok);
  const ctx = await setup(['Ann', 'Bob', 'Cat', 'Dan']);
  await testFibFinder(ctx);
  await testFibAbout(ctx);
  await testFibTruthRejected(ctx);
  await testWhoSaid(ctx);
  await testTwoTruths(ctx);
  await testMostLikely(ctx);
  await testCameraRoll(ctx);
  await testDuel(ctx);
  await testHostToolsAndReconnect(ctx);
  await testDisplay(ctx);
  await testPromptEditor(ctx);
  for (const b of ctx.all) b.disconnect();
  await testPlayerCap();
  console.log('\nAll smoke tests passed ✅');
}

main()
  .catch((err) => {
    console.error('\n❌', err);
    process.exitCode = 1;
  })
  .finally(() => {
    server?.kill();
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
    setTimeout(() => process.exit(), 200).unref();
  });
