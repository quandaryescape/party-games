import { BaseGame } from './base.js';
import { cleanText, shuffle } from '../util.js';

export class TwoTruths extends BaseGame {
  static meta = {
    id: 'twotruths',
    name: 'Two Truths & a Lie',
    emoji: '🎭',
    color: '#ffb347',
    tagline: 'Everyone writes two truths and a lie. Guess who wrote each set, and spot the lie.',
    howTo: [
      'Everyone gets the same topic (or a wildcard) and secretly writes two true facts about themselves and one lie.',
      'The sets are shown one at a time, with no names attached.',
      "For each set, guess who wrote it and which statement is the lie. If it's your own set, tap anything to keep your cover.",
      'Right author: +100. Spot the lie: +100. Your lie fools someone: +50 for each person fooled.',
    ],
    minPlayers: 3,
    maxPlayers: 12,
    settings: [
      {
        key: 'rounds',
        label: 'Rounds',
        type: 'select',
        options: [
          { value: 1, label: '1 (everyone writes once)' },
          { value: 2, label: '2' },
          { value: 3, label: '3' },
        ],
        default: 1,
      },
    ],
  };

  start() {
    this.totalRounds = this.settings.rounds;
    this.startRound();
  }

  startRound() {
    this.syncPlayers();
    this.round += 1;
    this.topic = this.draw();
    this.entries = new Map();
    this.sets = [];
    this.setIndex = 0;
    this.guesses = new Map();
    this.setReveal = null;
    this.deltas = {};
    this.setPhase('write', 180, () => this.toGuessing());
  }

  get current() {
    return this.sets[this.setIndex];
  }

  guessers() {
    const author = this.current?.author;
    return this.players.filter((p) => p !== author);
  }

  action(pid, type, data) {
    if (type === 'write') {
      if (this.phase !== 'write') throw new Error('Writing time is over.');
      const statements = Array.isArray(data.statements) ? data.statements.map((s) => cleanText(s, 140)) : [];
      if (statements.length !== 3 || statements.some((s) => s.length < 3)) {
        throw new Error('Fill in all three statements.');
      }
      const lie = Number(data.lie);
      if (![0, 1, 2].includes(lie)) throw new Error('Mark which one is the lie.');
      this.entries.set(pid, { statements, lie });
      this.checkProgress();
      return;
    }
    if (type === 'guess') {
      if (this.phase !== 'guess') throw new Error('Guessing is closed.');
      if (pid === this.current.author) return; // the author is just blending in
      const authorId = data.authorId;
      const lieIndex = Number(data.lieIndex);
      if (!this.authors.includes(authorId) || authorId === pid) throw new Error('Pick who you think wrote it.');
      if (![0, 1, 2].includes(lieIndex)) throw new Error('Pick which one is the lie.');
      this.guesses.set(pid, { authorId, lieIndex });
      this.checkProgress();
      return;
    }
    throw new Error('Unknown action.');
  }

  checkProgress() {
    if (this.phase === 'write' && this.allIn(this.entries, this.players)) this.toGuessing();
    else if (this.phase === 'guess' && this.allIn(this.guesses, this.guessers())) this.revealSet();
  }

  onPlayerRemoved(pid) {
    if (this.phase === 'guess' || this.phase === 'reveal') {
      // Drop that player's upcoming sets; keep the one on screen.
      this.sets = this.sets.filter((s, i) => i <= this.setIndex || s.author !== pid);
    }
  }

  toGuessing() {
    const subs = shuffle([...this.entries].filter(([pid]) => this.players.includes(pid)));
    if (!subs.length) {
      this.sets = [];
      this.setPhase('empty');
      return;
    }
    this.authors = subs.map(([pid]) => pid);
    this.sets = subs.map(([author, e]) => {
      const order = shuffle([0, 1, 2]);
      return { author, statements: order.map((i) => e.statements[i]), lie: order.indexOf(e.lie) };
    });
    this.setIndex = 0;
    this.startSet();
  }

  startSet() {
    this.guesses = new Map();
    this.setReveal = null;
    this.deltas = {};
    this.setPhase('guess', 50, () => this.revealSet());
  }

  revealSet() {
    const set = this.current;
    const deltas = {};
    const rows = [];
    for (const [pid, g] of this.guesses) {
      if (!this.players.includes(pid)) continue;
      const authorOk = g.authorId === set.author;
      const lieOk = g.lieIndex === set.lie;
      if (authorOk) this.addPoints(pid, 100, deltas);
      if (lieOk) this.addPoints(pid, 100, deltas);
      rows.push({ pid, authorId: g.authorId, lieIndex: g.lieIndex, authorOk, lieOk });
    }
    const fooled = rows.filter((r) => !r.lieOk).length;
    if (this.players.includes(set.author)) this.addPoints(set.author, 50 * fooled, deltas);
    this.setReveal = { rows, fooled, guessed: rows.length };
    this.deltas = deltas;
    this.setPhase('reveal');
  }

  next() {
    if (this.phase === 'reveal' && this.setIndex < this.sets.length - 1) {
      this.setIndex += 1;
      this.startSet();
    } else if (this.phase === 'reveal' || this.phase === 'empty') {
      if (this.round < this.totalRounds) this.startRound();
      else this.finish();
    }
  }

  view(pid) {
    const v = { ...this.baseView(pid) };
    if (this.phase === 'final') return { ...v, ranking: this.ranking() };
    v.topic = { title: this.topic.t, hint: this.topic.h, pack: this.topic.pack };
    if (this.phase === 'write') {
      v.submitted = [...this.entries.keys()];
      v.mine = this.entries.get(pid) ?? null;
    }
    if (this.phase === 'guess' || this.phase === 'reveal') {
      const set = this.current;
      v.set = { index: this.setIndex, total: this.sets.length, statements: set.statements };
      v.isMine = set.author === pid;
      v.candidates = this.authors.filter((a) => this.players.includes(a));
      v.myGuess = this.guesses.get(pid) ?? null;
      if (this.phase === 'guess') {
        v.guessCount = this.guesses.size;
        v.guesserCount = this.guessers().filter((p) => this.isConnected(p)).length;
      } else {
        v.set.author = set.author;
        v.set.lie = set.lie;
        v.setReveal = this.setReveal;
        v.deltas = this.deltas;
      }
    }
    return v;
  }
}
