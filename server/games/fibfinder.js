import { BaseGame } from './base.js';
import { cleanText, closeEnough, normalize, pick, randomId, shuffle } from '../util.js';

const roundOptions = [3, 4, 5, 6, 7, 8, 10].map((v) => ({ value: v, label: String(v) }));

export class FibFinder extends BaseGame {
  static meta = {
    id: 'fibfinder',
    name: 'Fib Finder',
    emoji: '🤥',
    color: '#8c7bff',
    tagline: 'Write fake answers to strange-but-true trivia, then find the real one.',
    howTo: [
      'A strange-but-true fact appears with a word missing.',
      'Everyone secretly writes a fake answer that sounds believable.',
      'All the fakes get mixed in with the real answer. Pick the one you think is true.',
      'Find the truth: +1000. Each friend who falls for your lie: +500. The last round counts double.',
    ],
    minPlayers: 2,
    maxPlayers: 10,
    settings: [{ key: 'rounds', label: 'Rounds', type: 'select', options: roundOptions, default: 5 }],
  };

  start() {
    this.totalRounds = this.settings.rounds;
    this.startRound();
  }

  get multiplier() {
    return this.round === this.totalRounds && this.totalRounds >= 3 ? 2 : 1;
  }

  startRound() {
    this.syncPlayers();
    this.round += 1;
    this.prompt = this.draw();
    this.lies = new Map();
    this.options = [];
    this.picks = new Map();
    this.results = null;
    this.deltas = {};
    this.setPhase('write', 75, () => this.toPick());
  }

  truths() {
    return [this.prompt.a, ...(this.prompt.alt || [])];
  }

  action(pid, type, data) {
    switch (type) {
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

  submitLie(pid, raw) {
    if (this.phase !== 'write') throw new Error('Too late — answers are locked!');
    const text = cleanText(raw, 60);
    if (!text) throw new Error('Type a fake answer first.');
    if (closeEnough(text, this.truths())) {
      throw new Error("Whoa — that's actually the real answer! 🤫 Write a lie instead.");
    }
    this.lies.set(pid, { text, key: normalize(text) || text.toLowerCase() });
    this.checkProgress();
  }

  lieForMe() {
    if (this.phase !== 'write') throw new Error('Too late — answers are locked!');
    const taken = new Set([...this.lies.values()].map((l) => l.key));
    const ideas = (this.prompt.decoys || []).filter((d) => !taken.has(normalize(d)));
    if (!ideas.length) throw new Error("I'm out of ideas — you'll have to wing it!");
    return { suggestion: pick(ideas) };
  }

  submitPick(pid, optionId) {
    if (this.phase !== 'pick') throw new Error('Not time to pick yet.');
    const option = this.options.find((o) => o.id === optionId);
    if (!option) throw new Error('Pick one of the answers.');
    if (option.authors.includes(pid)) throw new Error("That's your own lie! 😉");
    this.picks.set(pid, optionId);
    this.checkProgress();
  }

  checkProgress() {
    if (this.phase === 'write' && this.allIn(this.lies, this.players)) this.toPick();
    else if (this.phase === 'pick' && this.allIn(this.picks, this.players)) this.toReveal();
  }

  toPick() {
    const byKey = new Map();
    const options = [{ id: randomId(6), text: this.prompt.a, truth: true, house: false, authors: [] }];
    byKey.set(normalize(this.prompt.a), options[0]);
    for (const [pid, lie] of this.lies) {
      let option = byKey.get(lie.key);
      if (!option) {
        option = { id: randomId(6), text: lie.text, truth: false, house: false, authors: [] };
        byKey.set(lie.key, option);
        options.push(option);
      }
      option.authors.push(pid);
    }
    // Small groups get a couple of house lies so there's always a real choice.
    const target = this.players.length <= 3 ? 5 : 4;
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
    for (const r of results) {
      if (r.truth) {
        r.points = TRUTH;
        for (const p of r.pickers) this.addPoints(p, TRUTH, deltas);
      } else if (!r.house && r.pickers.length) {
        r.points = FOOL * r.pickers.length;
        for (const a of r.authors) this.addPoints(a, r.points, deltas);
      }
    }
    const fooling = results.filter((r) => !r.truth && r.pickers.length).sort((a, b) => a.pickers.length - b.pickers.length);
    const truth = results.find((r) => r.truth);
    const ignored = results.filter((r) => !r.truth && !r.pickers.length);
    this.results = { order: [...fooling, truth], ignored };
    this.deltas = deltas;
    this.setPhase('reveal');
  }

  next() {
    if (this.phase !== 'reveal') return;
    if (this.round >= this.totalRounds) this.finish();
    else this.startRound();
  }

  view(pid) {
    const v = { ...this.baseView(pid), multiplier: this.multiplier };
    if (this.phase === 'final') return { ...v, ranking: this.ranking() };
    v.prompt = { q: this.prompt.q, pack: this.prompt.pack };
    if (this.phase === 'write') {
      v.submitted = [...this.lies.keys()];
      v.myLie = this.lies.get(pid)?.text ?? null;
    } else if (this.phase === 'pick') {
      v.options = this.options.map((o) => ({ id: o.id, text: o.text, mine: o.authors.includes(pid) }));
      v.submitted = [...this.picks.keys()];
      v.myPick = this.picks.get(pid) ?? null;
    } else if (this.phase === 'reveal') {
      v.answer = this.prompt.a;
      v.results = this.results;
      v.deltas = this.deltas;
      v.myPick = this.picks.get(pid) ?? null;
    }
    return v;
  }
}
