import { BaseGame } from './base.js';
import { cleanText, closeEnough, normalize, pick, randomId, shuffle } from '../util.js';

const opts = (...values) => values.map((v) => ({ value: v, label: String(v) }));

/**
 * Fib Finder has two modes:
 *  - "about" (default): players take turns in the spotlight. The spotlight
 *    player answers a question about themselves truthfully while everyone else
 *    answers the same question with a fake that sounds like them. Then the
 *    room tries to pick out the real answer.
 *  - "facts": strange-but-true trivia with a blank; everyone writes a fake.
 */
export class FibFinder extends BaseGame {
  static meta = {
    id: 'fibfinder',
    name: 'Fib Finder',
    emoji: '🤥',
    color: '#8c7bff',
    tagline: 'Take turns in the spotlight: tell the truth about yourself while everyone else fakes your answer.',
    howTo: [
      'Each round, one player is in the spotlight with a question about themselves, like "Sam\'s childhood nickname was ___".',
      'Sam secretly writes the real answer. Everyone else gets the same question and writes a fake answer that sounds like Sam.',
      'All the answers are mixed together, and everyone except Sam picks the one they think is real.',
      'Each player your fake fools: +500. Picking the real answer: +1000. The last round counts double.',
      'Everyone gets a turn in the spotlight. Prefer trivia? Switch the mode to Weird facts.',
    ],
    minPlayers: 2,
    maxPlayers: 10,
    promptSets: [
      { set: 'fibfinder_about', label: 'About-us questions' },
      { set: 'fibfinder', label: 'Weird facts' },
    ],
    settings: [
      {
        key: 'mode',
        label: 'Mode',
        type: 'select',
        options: [
          { value: 'about', label: '🙋 About us' },
          { value: 'facts', label: '🤓 Weird facts' },
        ],
        default: 'about',
      },
      { key: 'perPlayer', label: 'Turns in the spotlight (each)', type: 'select', options: opts(1, 2, 3), default: 1, when: { mode: 'about' } },
      { key: 'rounds', label: 'Rounds', type: 'select', options: opts(3, 4, 5, 6, 7, 8, 10), default: 5, when: { mode: 'facts' } },
    ],
  };

  get about() {
    return this.mode === 'about';
  }

  start() {
    this.mode = this.settings.mode === 'facts' ? 'facts' : 'about';
    this.perPlayer = Math.max(1, Math.min(3, Number(this.settings.perPlayer) || 1));
    this.turns = new Map(); // pid -> spotlight turns taken
    this.order = shuffle([...this.players]);
    if (!this.about) this.totalRounds = this.settings.rounds;
    this.startRound();
  }

  get multiplier() {
    return this.round === this.totalRounds && this.totalRounds >= 3 ? 2 : 1;
  }

  // ---- whose turn ------------------------------------------------------------

  onPlayerAdded(pid) {
    if (this.order && !this.order.includes(pid)) this.order.push(pid);
  }

  /** Spotlight turns still owed to players in the game. */
  turnsLeft() {
    return this.players.reduce((n, p) => n + Math.max(0, this.perPlayer - (this.turns.get(p) || 0)), 0);
  }

  nextSubject() {
    const fewest = Math.min(...this.players.map((p) => this.turns.get(p) || 0));
    return this.order.find((p) => this.players.includes(p) && (this.turns.get(p) || 0) === fewest);
  }

  onPlayerRemoved() {
    if (this.about && this.turns) this.totalRounds = this.round + this.turnsLeft();
  }

  // ---- rounds ----------------------------------------------------------------

  startRound() {
    this.syncPlayers();
    this.round += 1;
    if (this.about) {
      const subject = this.nextSubject();
      this.turns.set(subject, (this.turns.get(subject) || 0) + 1);
      this.totalRounds = this.round + this.turnsLeft();
      const item = this.draw('fibfinder_about');
      const name = this.room.players.get(subject)?.name || 'Someone';
      this.prompt = { q: item.q.replaceAll('{name}', name), a: null, alt: [], decoys: item.decoys || [], pack: item.pack, subject };
    } else {
      this.prompt = { ...this.draw(), subject: null };
    }
    this.lies = new Map();
    this.psychics = new Set();
    this.options = [];
    this.picks = new Map();
    this.results = null;
    this.deltas = {};
    this.setPhase('write', 75, () => this.toPick());
  }

  truths() {
    return this.prompt.a ? [this.prompt.a, ...(this.prompt.alt || [])] : [];
  }

  /** Everyone except the spotlight player (all players in Weird facts). */
  liars() {
    return this.players.filter((p) => p !== this.prompt.subject);
  }

  /** Players choosing an answer: no spotlight player, no one whose fake was the truth. */
  guessers() {
    return this.liars().filter((p) => !this.psychics.has(p));
  }

  action(pid, type, data) {
    switch (type) {
      case 'truth':
        return this.submitTruth(pid, data.text);
      case 'lie':
        return this.submitLie(pid, data.text);
      case 'lieForMe':
        return this.lieForMe();
      case 'pick':
        return this.submitPick(pid, data.optionId);
      default:
        throw new Error('Unknown action.');
    }
  }

  submitTruth(pid, raw) {
    if (this.phase !== 'write') throw new Error('Too late, answers are locked!');
    if (!this.about || pid !== this.prompt.subject) throw new Error("It's not your turn in the spotlight. Write a fake instead!");
    const text = cleanText(raw, 60);
    if (!text) throw new Error('Type your real answer first.');
    this.prompt.a = text;
    this.checkProgress();
  }

  submitLie(pid, raw) {
    if (this.phase !== 'write') throw new Error('Too late, answers are locked!');
    if (pid === this.prompt.subject) throw new Error("It's your turn! Write your real answer.");
    const text = cleanText(raw, 60);
    if (!text) throw new Error('Type a fake answer first.');
    if (!this.about && closeEnough(text, this.truths())) {
      throw new Error("Whoa, that's actually the real answer! 🤫 Write a fake one instead.");
    }
    // In "About us" the real answer stays secret: a fake that matches it counts as finding the truth.
    this.lies.set(pid, { text, key: normalize(text) || text.toLowerCase() });
    this.checkProgress();
  }

  lieForMe() {
    if (this.phase !== 'write') throw new Error('Too late, answers are locked!');
    const taken = new Set([...this.lies.values()].map((l) => l.key));
    const ideas = (this.prompt.decoys || []).filter((d) => !taken.has(normalize(d)) && !closeEnough(d, this.truths()));
    if (!ideas.length) throw new Error("I'm out of ideas. You'll have to wing it!");
    return { suggestion: pick(ideas) };
  }

  submitPick(pid, optionId) {
    if (this.phase !== 'pick') throw new Error('Not time to pick yet.');
    if (pid === this.prompt.subject) throw new Error('You know the answer. Let everyone else guess!');
    if (this.psychics.has(pid)) throw new Error('You already found the truth!');
    const option = this.options.find((o) => o.id === optionId);
    if (!option) throw new Error('Pick one of the answers.');
    if (option.authors.includes(pid)) throw new Error("That's your own fake! 😉");
    this.picks.set(pid, optionId);
    this.checkProgress();
  }

  /** Who has finished writing this round (the spotlight player counts once they've answered). */
  written() {
    const done = new Set(this.lies.keys());
    if (this.prompt.subject && this.prompt.a) done.add(this.prompt.subject);
    return done;
  }

  checkProgress() {
    if (this.phase === 'write' && this.allIn(this.written(), this.players)) this.toPick();
    else if (this.phase === 'pick' && this.allIn(this.picks, this.guessers())) this.toReveal();
  }

  toPick() {
    if (!this.prompt.a) {
      // The spotlight player never answered (or left), so there's nothing to find.
      this.setPhase('skipped');
      return;
    }
    const byKey = new Map();
    const truth = { id: randomId(6), text: this.prompt.a, truth: true, house: false, authors: [] };
    const options = [truth];
    byKey.set(normalize(this.prompt.a), truth);
    this.psychics = new Set();
    for (const [pid, lie] of this.lies) {
      if (!this.players.includes(pid)) continue;
      if (this.about && closeEnough(lie.text, this.truths())) {
        this.psychics.add(pid);
        continue;
      }
      let option = byKey.get(lie.key);
      if (!option) {
        option = { id: randomId(6), text: lie.text, truth: false, house: false, authors: [] };
        byKey.set(lie.key, option);
        options.push(option);
      }
      option.authors.push(pid);
    }
    // Small groups get a couple of house fakes so there's always a real choice.
    const target = this.liars().length <= 3 ? 5 : 4;
    for (const decoy of shuffle(this.prompt.decoys || [])) {
      if (options.length >= target) break;
      const key = normalize(decoy);
      if (byKey.has(key) || closeEnough(decoy, this.truths())) continue;
      const option = { id: randomId(6), text: decoy, truth: false, house: true, authors: [] };
      byKey.set(key, option);
      options.push(option);
    }
    this.options = shuffle(options);
    this.picks = new Map();
    if (!this.guessers().length) {
      this.toReveal();
      return;
    }
    this.setPhase('pick', 40, () => this.toReveal());
  }

  toReveal() {
    const mult = this.multiplier;
    const TRUTH = 1000 * mult;
    const FOOL = 500 * mult;
    const deltas = {};
    const results = this.options.map((o) => ({
      id: o.id,
      text: o.text,
      truth: o.truth,
      house: o.house,
      authors: o.authors.filter((a) => this.players.includes(a)),
      pickers: [...this.picks].filter(([, oid]) => oid === o.id).map(([pid]) => pid),
      points: 0,
    }));
    const psychics = [...this.psychics].filter((p) => this.players.includes(p));
    for (const r of results) {
      if (r.truth) {
        r.points = TRUTH;
        for (const p of [...r.pickers, ...psychics]) this.addPoints(p, TRUTH, deltas);
      } else if (!r.house && r.pickers.length) {
        r.points = FOOL * r.pickers.length;
        for (const a of r.authors) this.addPoints(a, r.points, deltas);
      }
    }
    const fooling = results.filter((r) => !r.truth && r.pickers.length).sort((a, b) => a.pickers.length - b.pickers.length);
    const truth = results.find((r) => r.truth);
    const ignored = results.filter((r) => !r.truth && !r.pickers.length);
    this.results = { order: [...fooling, truth], ignored, psychics };
    this.deltas = deltas;
    this.setPhase('reveal');
  }

  next() {
    if (this.phase !== 'reveal' && this.phase !== 'skipped') return;
    const done = this.about ? this.turnsLeft() === 0 : this.round >= this.totalRounds;
    if (done) this.finish();
    else this.startRound();
  }

  view(pid) {
    const v = { ...this.baseView(pid), mode: this.mode, multiplier: this.multiplier };
    if (this.phase === 'final') return { ...v, ranking: this.ranking() };
    v.prompt = { q: this.prompt.q, pack: this.prompt.pack };
    v.subject = this.prompt.subject;
    const isSubject = !!pid && pid === this.prompt.subject;
    if (this.phase === 'write') {
      v.submitted = [...this.written()];
      v.myLie = this.lies.get(pid)?.text ?? null;
      if (isSubject) v.myTruth = this.prompt.a;
    } else if (this.phase === 'pick') {
      v.options = this.options.map((o) => ({ id: o.id, text: o.text, mine: o.authors.includes(pid), myTruth: isSubject && o.truth }));
      v.waitingFor = this.guessers();
      v.submitted = [...this.picks.keys()];
      v.myPick = this.picks.get(pid) ?? null;
      v.psychic = this.psychics.has(pid);
    } else if (this.phase === 'reveal') {
      v.answer = this.prompt.a;
      v.results = this.results;
      v.deltas = this.deltas;
      v.myPick = this.picks.get(pid) ?? null;
    }
    return v;
  }
}
