import { BaseGame } from './base.js';
import { cleanText, normalize, randomId, shuffle } from '../util.js';

const opts = (...values) => values.map((v) => ({ value: v, label: String(v) }));
const ANSWER_MAX = 80;
const VOTE = 100;
const SHUTOUT = 250;

/** A Jinx is the same answer, ignoring case, spaces and punctuation (no typo tolerance). */
const sameAnswer = (a, b) => {
  const key = (x) => normalize(x).replace(/ /g, '');
  return !!key(a) && key(a) === key(b);
};

/**
 * Punchline Duel: everyone answers two prompts. Each prompt goes to exactly
 * two players, then the rest of the room votes for the better answer without
 * knowing who wrote which.
 */
export class PunchlineDuel extends BaseGame {
  static meta = {
    id: 'duel',
    name: 'Punchline Duel',
    emoji: '🥊',
    color: '#ff7ad9',
    tagline: 'Two players, one prompt, one winner. Write the funnier answer and let the room decide.',
    howTo: [
      "Everyone gets two prompts. Each prompt goes to exactly two players, and you won't know who you're up against.",
      'Then the duels begin: each prompt is shown with its two answers, no names attached.',
      'Everyone who is not in the duel votes for the answer they like more. Each vote is worth +100.',
      "Take every vote (with at least two voters) for a Shutout bonus of +250. If you and your opponent write the same answer, it's a Jinx: nobody scores.",
      'The last round counts double.',
    ],
    minPlayers: 3,
    maxPlayers: 12,
    settings: [{ key: 'rounds', label: 'Rounds', type: 'select', options: opts(1, 2, 3), default: 2 }],
  };

  start() {
    this.totalRounds = Number(this.settings.rounds) || 2;
    this.startRound();
  }

  get multiplier() {
    return this.round === this.totalRounds && this.totalRounds >= 2 ? 2 : 1;
  }

  // ---- writing ----------------------------------------------------------------

  startRound() {
    this.syncPlayers();
    this.round += 1;
    // Sit everyone in a circle: prompt i goes to seat i and the next seat, so
    // each player gets two prompts against two different opponents.
    const seats = shuffle([...this.players]);
    this.duels = seats.map((pid, i) => {
      const item = this.draw();
      return {
        id: randomId(6),
        q: item.q,
        pack: item.pack,
        authors: [pid, seats[(i + 1) % seats.length]],
        answers: [null, null],
        order: shuffle([0, 1]), // display position -> author index, so A/B don't give anyone away
      };
    });
    this.duelOrder = [];
    this.duelIndex = -1;
    this.duel = null;
    this.votes = new Map();
    this.result = null;
    this.deltas = {};
    this.roundDeltas = {};
    this.setPhase('write', 90, () => this.startDuels());
  }

  myDuels(pid) {
    return (this.duels || []).filter((d) => d.authors.includes(pid));
  }

  /** Players who have answered all of their prompts. */
  written() {
    const done = new Set();
    for (const pid of this.players) {
      const mine = this.myDuels(pid);
      if (mine.length && mine.every((d) => d.answers[d.authors.indexOf(pid)])) done.add(pid);
    }
    return done;
  }

  submitAnswer(pid, duelId, raw) {
    if (this.phase !== 'write') throw new Error('Too late, answers are locked!');
    const duel = this.duels.find((d) => d.id === duelId);
    const idx = duel ? duel.authors.indexOf(pid) : -1;
    if (idx < 0) throw new Error("That prompt isn't yours.");
    const text = cleanText(raw, ANSWER_MAX);
    if (!text) throw new Error('Type an answer first.');
    duel.answers[idx] = text;
    this.checkProgress();
  }

  // ---- duels ------------------------------------------------------------------

  startDuels() {
    this.duelOrder = shuffle([...this.duels]);
    this.duelIndex = -1;
    this.nextDuel();
  }

  voters() {
    return this.duel ? this.players.filter((p) => !this.duel.authors.includes(p)) : [];
  }

  nextDuel() {
    while (++this.duelIndex < this.duelOrder.length) {
      const d = this.duelOrder[this.duelIndex];
      const answered = d.answers.filter(Boolean).length;
      if (!answered) continue; // nobody wrote anything: skip it quietly
      this.duel = d;
      this.votes = new Map();
      if (answered === 1) return this.resolve('forfeit');
      if (sameAnswer(d.answers[0], d.answers[1])) return this.resolve('jinx');
      if (!this.voters().some((p) => this.isConnected(p))) return this.resolve();
      return this.setPhase('vote', 20, () => this.resolve());
    }
    this.duel = null;
    if (this.round >= this.totalRounds) this.finish();
    else this.setPhase('standings');
  }

  submitVote(pid, side) {
    if (this.phase !== 'vote') throw new Error('Voting is closed.');
    if (this.duel.authors.includes(pid)) throw new Error("It's your duel! You can't vote in it.");
    if (!this.players.includes(pid)) throw new Error("You'll get to vote from the next round.");
    const pos = Number(side);
    if (pos !== 0 && pos !== 1) throw new Error('Pick one of the two answers.');
    this.votes.set(pid, this.duel.order[pos]);
    this.checkProgress();
  }

  resolve(kind) {
    const d = this.duel;
    const mult = this.multiplier;
    const sides = d.authors.map((author, i) => ({ author, text: d.answers[i], voters: [], points: 0 }));
    let outcome = kind;
    let winner = null;
    let shutout = false;
    if (kind === 'forfeit') {
      winner = d.answers[0] ? 0 : 1;
      // Answering when your opponent didn't is worth a clean sweep of the room, minus the bonus.
      sides[winner].points = VOTE * mult * Math.max(1, this.voters().length);
    } else if (kind !== 'jinx') {
      for (const [voter, idx] of this.votes) if (this.players.includes(voter)) sides[idx].voters.push(voter);
      const [a, b] = sides.map((s) => s.voters.length);
      for (const s of sides) s.points = s.voters.length * VOTE * mult;
      if (a + b === 0) outcome = 'novotes';
      else if (a === b) outcome = 'tie';
      else {
        outcome = 'win';
        winner = a > b ? 0 : 1;
        if (a + b >= 2 && sides[1 - winner].voters.length === 0) {
          shutout = true;
          sides[winner].points += SHUTOUT * mult;
        }
      }
    }
    const deltas = {};
    for (const s of sides) {
      if (!this.players.includes(s.author)) continue;
      this.addPoints(s.author, s.points, deltas);
      if (s.points) this.roundDeltas[s.author] = (this.roundDeltas[s.author] || 0) + s.points;
    }
    // Shown in display order (A, B), same as during the vote.
    this.result = {
      outcome,
      shutout,
      winner: winner === null ? null : d.order.indexOf(winner),
      sides: d.order.map((i) => sides[i]),
    };
    this.deltas = deltas;
    this.setPhase('result');
  }

  // ---- flow -------------------------------------------------------------------

  action(pid, type, data) {
    if (type === 'answer') return this.submitAnswer(pid, data.duelId, data.text);
    if (type === 'vote') return this.submitVote(pid, data.side);
    throw new Error('Unknown action.');
  }

  checkProgress() {
    if (this.phase === 'write' && this.allIn(this.written(), this.players)) this.startDuels();
    else if (this.phase === 'vote' && this.allIn(this.votes, this.voters())) this.resolve();
  }

  next() {
    if (this.phase === 'result') this.nextDuel();
    else if (this.phase === 'standings') this.startRound();
  }

  view(pid) {
    const v = { ...this.baseView(pid), multiplier: this.multiplier };
    if (this.phase === 'final') return { ...v, ranking: this.ranking() };
    if (this.phase === 'write') {
      v.myDuels = this.myDuels(pid).map((d) => ({ id: d.id, q: d.q, pack: d.pack, answer: d.answers[d.authors.indexOf(pid)] }));
      v.submitted = [...this.written()];
      return v;
    }
    if (this.phase === 'standings') {
      v.deltas = this.roundDeltas;
      return v;
    }
    const d = this.duel;
    v.duelNumber = this.duelIndex + 1;
    v.duelCount = this.duelOrder.length;
    v.duel = {
      q: d.q,
      pack: d.pack,
      inDuel: d.authors.includes(pid),
      answers: d.order.map((i) => ({ text: d.answers[i], mine: d.authors[i] === pid })),
    };
    if (this.phase === 'vote') {
      v.waitingFor = this.voters();
      v.submitted = [...this.votes.keys()];
      v.myVote = this.votes.has(pid) ? d.order.indexOf(this.votes.get(pid)) : null;
    } else if (this.phase === 'result') {
      v.result = this.result;
      v.deltas = this.deltas;
    }
    return v;
  }
}
