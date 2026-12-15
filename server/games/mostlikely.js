import { BaseGame } from './base.js';

const roundOptions = [5, 8, 10, 12, 15, 20].map((v) => ({ value: v, label: String(v) }));

export class MostLikely extends BaseGame {
  static meta = {
    id: 'mostlikely',
    name: 'Most Likely To',
    emoji: '👉',
    color: '#ff5d73',
    tagline: "Who's most likely to…? Vote, find out what the group thinks of you, and collect titles.",
    howTo: [
      'A "Who\'s most likely to…" prompt appears.',
      'Everyone votes for the player who fits it best. You can vote for yourself unless the host turns that off.',
      'Whoever gets the most votes wins the title. Voting with the majority earns +100.',
      'At the end, everyone sees the full list of titles they collected.',
    ],
    minPlayers: 3,
    maxPlayers: 16,
    settings: [
      { key: 'rounds', label: 'Rounds', type: 'select', options: roundOptions, default: 10 },
      { key: 'showVoters', label: 'Show who voted for whom', type: 'toggle', default: false },
      { key: 'selfVote', label: 'Allow voting for yourself', type: 'toggle', default: true },
    ],
  };

  start() {
    this.totalRounds = this.settings.rounds;
    this.titles = {};
    this.startRound();
  }

  startRound() {
    this.syncPlayers();
    this.round += 1;
    this.prompt = this.draw();
    this.votes = new Map();
    this.results = null;
    this.deltas = {};
    this.setPhase('vote', 30, () => this.toReveal());
  }

  action(pid, type, data) {
    if (type !== 'vote') throw new Error('Unknown action.');
    if (this.phase !== 'vote') throw new Error('Voting is closed.');
    const target = data.target;
    if (!this.players.includes(target)) throw new Error('Vote for someone in the game.');
    if (!this.settings.selfVote && target === pid) throw new Error('No voting for yourself this game!');
    this.votes.set(pid, target);
    this.checkProgress();
  }

  checkProgress() {
    if (this.phase === 'vote' && this.allIn(this.votes, this.players)) this.toReveal();
  }

  toReveal() {
    const tally = new Map();
    for (const [voter, target] of this.votes) {
      if (!this.players.includes(voter) || !this.players.includes(target)) continue;
      if (!tally.has(target)) tally.set(target, []);
      tally.get(target).push(voter);
    }
    const rows = [...tally]
      .map(([pid, voters]) => ({ pid, votes: voters.length, voters }))
      .sort((a, b) => b.votes - a.votes);
    const top = rows[0]?.votes || 0;
    const winners = top ? rows.filter((r) => r.votes === top).map((r) => r.pid) : [];
    const deltas = {};
    for (const [voter, target] of this.votes) {
      if (winners.includes(target) && this.players.includes(voter)) this.addPoints(voter, 100, deltas);
    }
    for (const w of winners) (this.titles[w] ||= []).push(this.prompt.q);
    if (!this.settings.showVoters) for (const r of rows) r.voters = [];
    this.results = { rows, winners, totalVotes: this.votes.size };
    this.deltas = deltas;
    this.setPhase('reveal');
  }

  next() {
    if (this.phase !== 'reveal') return;
    if (this.round >= this.totalRounds) this.finish();
    else this.startRound();
  }

  onPlayerRemoved(pid) {
    delete this.titles?.[pid];
  }

  view(pid) {
    const v = { ...this.baseView(pid), selfVote: this.settings.selfVote, showVoters: this.settings.showVoters };
    if (this.phase === 'final') return { ...v, ranking: this.ranking(), titles: this.titles };
    v.prompt = { q: this.prompt.q, pack: this.prompt.pack };
    if (this.phase === 'vote') {
      v.submitted = [...this.votes.keys()];
      v.myVote = this.votes.get(pid) ?? null;
    } else if (this.phase === 'reveal') {
      v.results = this.results;
      v.deltas = this.deltas;
      v.myVote = this.votes.get(pid) ?? null;
    }
    return v;
  }
}
