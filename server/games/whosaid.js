import { BaseGame } from './base.js';
import { cleanText, randomId, shuffle } from '../util.js';

export class WhoSaid extends BaseGame {
  static meta = {
    id: 'whosaid',
    name: 'Who Said That?',
    emoji: '🕵️',
    color: '#38d6c4',
    tagline: 'One player asks, everyone answers. Can the asker tell who said what?',
    howTo: [
      'Each turn one player is the Asker. They write a personal or "what would you do" question, or pick a suggested one.',
      'Everyone else answers anonymously.',
      'The Asker matches each answer to the person who wrote it, and stars their favourite answer.',
      'Asker: +100 per correct match, +200 bonus for a perfect round. Starred answer: +100 to whoever wrote it.',
    ],
    minPlayers: 3,
    maxPlayers: 12,
    settings: [
      {
        key: 'laps',
        label: 'Turns as Asker',
        type: 'select',
        options: [
          { value: 1, label: '1 each' },
          { value: 2, label: '2 each' },
          { value: 3, label: '3 each' },
        ],
        default: 1,
      },
    ],
  };

  start() {
    this.queue = [];
    for (let i = 0; i < this.settings.laps; i++) this.queue.push(...shuffle(this.players));
    this.totalRounds = this.queue.length;
    this.startTurn();
  }

  onPlayerAdded(pid) {
    if (!this.queue) return;
    this.queue.push(pid);
    this.totalRounds = this.round + this.queue.length;
  }

  onPlayerRemoved(pid) {
    this.queue = this.queue.filter((p) => p !== pid);
    this.totalRounds = this.round + this.queue.length;
    if (pid === this.askerId && ['ask', 'answer', 'match'].includes(this.phase)) {
      if (this.queue.length) this.startTurn();
      else this.finish();
    }
  }

  answerers() {
    return this.players.filter((p) => p !== this.askerId);
  }

  startTurn() {
    this.syncPlayers();
    const idx = this.queue.findIndex((p) => this.players.includes(p) && this.isConnected(p));
    if (idx === -1) return this.finish();
    this.askerId = this.queue.splice(idx, 1)[0];
    this.round += 1;
    this.totalRounds = this.round + this.queue.length;
    this.question = null;
    this.answers = new Map();
    this.answerList = [];
    this.reveal = null;
    this.deltas = {};
    this.suggestions = this.drawSuggestions();
    this.setPhase('ask', 90, () => this.setQuestion(this.suggestions[0]));
  }

  drawSuggestions() {
    const out = [];
    for (let i = 0; i < 3; i++) out.push(this.draw().q);
    return out;
  }

  action(pid, type, data) {
    switch (type) {
      case 'shuffle':
        this.mustAsk(pid);
        this.suggestions = this.drawSuggestions();
        return;
      case 'question': {
        this.mustAsk(pid);
        const text = cleanText(data.text, 150);
        if (text.length < 5) throw new Error('Write a full question.');
        return this.setQuestion(text);
      }
      case 'answer': {
        if (this.phase !== 'answer') throw new Error('Answers are locked.');
        if (pid === this.askerId) throw new Error("You're asking this one!");
        const text = cleanText(data.text, 100);
        if (!text) throw new Error('Type an answer first.');
        this.answers.set(pid, text);
        this.checkProgress();
        return;
      }
      case 'match':
        if (this.phase !== 'match') throw new Error('Not matching right now.');
        if (pid !== this.askerId) throw new Error('Only the Asker matches answers.');
        return this.finishMatch(data.assign || {}, data.favorite || null, true);
      default:
        throw new Error('Unknown action.');
    }
  }

  mustAsk(pid) {
    if (this.phase !== 'ask') throw new Error('The question is already set.');
    if (pid !== this.askerId) throw new Error("It's not your turn to ask.");
  }

  setQuestion(text) {
    this.question = text;
    this.setPhase('answer', 75, () => this.toMatch());
  }

  checkProgress() {
    if (this.phase === 'answer' && this.allIn(this.answers, this.answerers())) this.toMatch();
  }

  toMatch() {
    this.answerList = shuffle(
      [...this.answers]
        .filter(([pid]) => this.players.includes(pid))
        .map(([pid, text]) => ({ id: randomId(6), text, author: pid })),
    );
    if (!this.answerList.length) {
      this.reveal = { rows: [], correct: 0, total: 0, perfect: false, favorite: null };
      this.setPhase('reveal');
      return;
    }
    this.setPhase('match', 150, () => this.finishMatch({}, null, false));
  }

  finishMatch(assign, favorite, strict) {
    const authors = new Set(this.answerList.map((a) => a.author));
    const used = new Set();
    for (const a of this.answerList) {
      const guess = assign[a.id];
      if (guess == null) continue;
      if (!authors.has(guess)) throw new Error('That player did not answer this round.');
      if (used.has(guess)) throw new Error('Each person can only be matched once.');
      used.add(guess);
    }
    if (strict && used.size < this.answerList.length) throw new Error('Match every answer first.');

    const deltas = {};
    let correct = 0;
    const rows = this.answerList.map((a) => {
      const guess = assign[a.id] ?? null;
      const ok = guess === a.author;
      if (ok) correct++;
      return { id: a.id, text: a.text, author: a.author, guess, correct: ok };
    });
    this.addPoints(this.askerId, correct * 100, deltas);
    const perfect = rows.length >= 3 && correct === rows.length;
    if (perfect) this.addPoints(this.askerId, 200, deltas);
    const fav = this.answerList.find((a) => a.id === favorite);
    if (fav) this.addPoints(fav.author, 100, deltas);
    this.reveal = { rows, correct, total: rows.length, perfect, favorite: fav?.id ?? null };
    this.deltas = deltas;
    this.setPhase('reveal');
  }

  next() {
    if (this.phase !== 'reveal') return;
    if (this.queue.some((p) => this.players.includes(p))) this.startTurn();
    else this.finish();
  }

  view(pid) {
    const v = { ...this.baseView(pid) };
    if (this.phase === 'final') return { ...v, ranking: this.ranking() };
    v.askerId = this.askerId;
    v.question = this.question;
    if (this.phase === 'ask' && pid === this.askerId) v.suggestions = this.suggestions;
    if (this.phase === 'answer') {
      v.submitted = [...this.answers.keys()];
      v.waitingOn = this.answerers();
      v.myAnswer = this.answers.get(pid) ?? null;
    }
    if (this.phase === 'match') {
      v.answers = this.answerList.map((a) => ({ id: a.id, text: a.text, mine: a.author === pid }));
      v.candidates = this.players.filter((p) => this.answerList.some((a) => a.author === p));
    }
    if (this.phase === 'reveal') {
      v.reveal = this.reveal;
      v.deltas = this.deltas;
    }
    return v;
  }
}
