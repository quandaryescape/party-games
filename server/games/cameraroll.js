import { BaseGame } from './base.js';
import { shuffle } from '../util.js';

const MAX_BYTES = 3 * 1024 * 1024;

function sniffImage(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif';
  return null;
}

export class CameraRoll extends BaseGame {
  static meta = {
    id: 'cameraroll',
    name: 'Camera Roll Roulette',
    emoji: '📸',
    color: '#4fb3ff',
    tagline: 'Everyone shares a photo that fits the prompt. Guess whose photo is whose.',
    howTo: [
      'A prompt appears, like "the last photo you took of food".',
      'Everyone picks a matching photo from their camera roll, or passes if they have nothing.',
      "Photos are shown one at a time, and everyone guesses whose it is. If it's yours, act natural.",
      'Correct guess: +100. Each person who guesses wrong on your photo: +50. Each round ends with a vote for the best photo (+100).',
    ],
    minPlayers: 3,
    maxPlayers: 12,
    settings: [
      {
        key: 'rounds',
        label: 'Rounds',
        type: 'select',
        options: [3, 4, 5, 6, 8].map((v) => ({ value: v, label: String(v) })),
        default: 4,
      },
    ],
  };

  start() {
    this.totalRounds = this.settings.rounds;
    this.startRound();
  }

  startRound() {
    this.room.clearImages();
    this.syncPlayers();
    this.round += 1;
    this.prompt = this.draw();
    this.photos = new Map(); // pid -> imageId
    this.passes = new Set();
    this.entries = [];
    this.index = 0;
    this.guesses = new Map();
    this.faves = new Map();
    this.entryReveal = null;
    this.faveReveal = null;
    this.deltas = {};
    this.setPhase('upload', 150, () => this.toGuessing());
  }

  get current() {
    return this.entries[this.index];
  }

  owners() {
    return this.entries.map((e) => e.owner).filter((p) => this.players.includes(p));
  }

  done() {
    return new Set([...this.photos.keys(), ...this.passes]);
  }

  action(pid, type, data) {
    switch (type) {
      case 'photo': {
        if (this.phase !== 'upload') throw new Error('Uploads are closed for this round.');
        const buf = data.file;
        if (!Buffer.isBuffer(buf)) throw new Error('That upload did not come through — try again.');
        if (buf.length > MAX_BYTES) throw new Error('That photo is too big.');
        const mime = sniffImage(buf);
        if (!mime) throw new Error("That file isn't a photo we can show.");
        const old = this.photos.get(pid);
        if (old) this.room.dropImage(old);
        this.photos.set(pid, this.room.storeImage(buf, mime));
        this.passes.delete(pid);
        this.checkProgress();
        return;
      }
      case 'pass': {
        if (this.phase !== 'upload') throw new Error('Uploads are closed for this round.');
        const old = this.photos.get(pid);
        if (old) this.room.dropImage(old);
        this.photos.delete(pid);
        this.passes.add(pid);
        this.checkProgress();
        return;
      }
      case 'guess': {
        if (this.phase !== 'guess') throw new Error('Guessing is closed.');
        if (pid === this.current.owner) return; // owner is just blending in
        if (!this.owners().includes(data.ownerId) || data.ownerId === pid) throw new Error('Pick whose photo you think it is.');
        this.guesses.set(pid, data.ownerId);
        this.checkProgress();
        return;
      }
      case 'fave': {
        if (this.phase !== 'fave') throw new Error('Voting is closed.');
        const entry = this.entries[Number(data.index)];
        if (!entry) throw new Error('Pick a photo.');
        if (entry.owner === pid) throw new Error("You can't vote for your own photo!");
        this.faves.set(pid, Number(data.index));
        this.checkProgress();
        return;
      }
      default:
        throw new Error('Unknown action.');
    }
  }

  guessers() {
    return this.players.filter((p) => p !== this.current?.owner);
  }

  faveVoters() {
    // Anyone with at least one photo that isn't theirs to vote for.
    return this.players.filter((p) => this.entries.some((e) => e.owner !== p));
  }

  checkProgress() {
    if (this.phase === 'upload' && this.allIn(this.done(), this.players)) this.toGuessing();
    else if (this.phase === 'guess' && this.allIn(this.guesses, this.guessers())) this.revealEntry();
    else if (this.phase === 'fave' && this.allIn(this.faves, this.faveVoters())) this.revealFaves();
  }

  onPlayerRemoved(pid) {
    const img = this.photos?.get(pid);
    if (this.phase === 'upload' && img) {
      this.room.dropImage(img);
      this.photos.delete(pid);
    }
    if (this.phase === 'guess' || this.phase === 'reveal') {
      this.entries = this.entries.filter((e, i) => i <= this.index || e.owner !== pid);
    }
  }

  toGuessing() {
    const entries = shuffle([...this.photos].filter(([pid]) => this.players.includes(pid)));
    this.entries = entries.map(([owner, imageId]) => ({ owner, imageId }));
    if (this.entries.length < 2) {
      this.setPhase('skipped');
      return;
    }
    this.index = 0;
    this.startEntry();
  }

  startEntry() {
    this.guesses = new Map();
    this.entryReveal = null;
    this.deltas = {};
    this.setPhase('guess', 30, () => this.revealEntry());
  }

  revealEntry() {
    const entry = this.current;
    const deltas = {};
    const rows = [];
    for (const [pid, guess] of this.guesses) {
      if (!this.players.includes(pid)) continue;
      const ok = guess === entry.owner;
      if (ok) this.addPoints(pid, 100, deltas);
      rows.push({ pid, guess, correct: ok });
    }
    const fooled = rows.filter((r) => !r.correct).length;
    if (this.players.includes(entry.owner)) this.addPoints(entry.owner, 50 * fooled, deltas);
    this.entryReveal = { rows, fooled };
    this.deltas = deltas;
    this.setPhase('reveal');
  }

  startFaves() {
    this.faves = new Map();
    this.deltas = {};
    this.setPhase('fave', 30, () => this.revealFaves());
  }

  revealFaves() {
    const counts = this.entries.map(() => 0);
    for (const [pid, idx] of this.faves) if (this.players.includes(pid)) counts[idx] += 1;
    const top = Math.max(0, ...counts);
    const winners = top ? counts.map((c, i) => (c === top ? i : -1)).filter((i) => i >= 0) : [];
    const deltas = {};
    for (const i of winners) {
      const owner = this.entries[i].owner;
      if (this.players.includes(owner)) this.addPoints(owner, 100, deltas);
    }
    this.faveReveal = { counts, winners };
    this.deltas = deltas;
    this.setPhase('faveReveal');
  }

  next() {
    if (this.phase === 'reveal') {
      if (this.index < this.entries.length - 1) {
        this.index += 1;
        this.startEntry();
      } else {
        this.startFaves();
      }
      return;
    }
    if (this.phase === 'faveReveal' || this.phase === 'skipped') {
      if (this.round >= this.totalRounds) this.finish();
      else this.startRound();
    }
  }

  url(entry) {
    return `/img/${entry.imageId}`;
  }

  view(pid) {
    const v = { ...this.baseView(pid) };
    if (this.phase === 'final') return { ...v, ranking: this.ranking() };
    v.prompt = { q: this.prompt.q, pack: this.prompt.pack };
    if (this.phase === 'upload') {
      v.submitted = [...this.done()];
      v.myStatus = this.photos.has(pid) ? 'photo' : this.passes.has(pid) ? 'pass' : null;
      v.myPhoto = this.photos.has(pid) ? `/img/${this.photos.get(pid)}` : null;
    }
    if (this.phase === 'guess' || this.phase === 'reveal') {
      const e = this.current;
      v.entry = { index: this.index, total: this.entries.length, url: this.url(e) };
      v.isMine = e.owner === pid;
      v.candidates = this.owners();
      v.myGuess = this.guesses.get(pid) ?? null;
      if (this.phase === 'guess') {
        v.guessCount = this.guesses.size;
        v.guesserCount = this.guessers().filter((p) => this.isConnected(p)).length;
      } else {
        v.entry.owner = e.owner;
        v.entryReveal = this.entryReveal;
        v.deltas = this.deltas;
      }
    }
    if (this.phase === 'fave' || this.phase === 'faveReveal') {
      v.gallery = this.entries.map((e, i) => ({
        index: i,
        url: this.url(e),
        mine: e.owner === pid,
        owner: e.owner, // every owner was already revealed one by one
      }));
      v.myFave = this.faves.get(pid) ?? null;
      if (this.phase === 'fave') v.submitted = [...this.faves.keys()];
      else {
        v.faveReveal = this.faveReveal;
        v.deltas = this.deltas;
      }
    }
    return v;
  }
}
