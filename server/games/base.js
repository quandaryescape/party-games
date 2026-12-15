import { buildDeck } from '../util.js';
import { getPacks, getDefaultPacks } from '../prompts.js';

const TIMER_FACTORS = { off: 0, relaxed: 1.6, normal: 1, quick: 0.7 };

/**
 * Shared plumbing for every game: participants, scores, phases, timers,
 * prompt decks. Subclasses implement start(), action(), view() and the
 * per-phase transitions.
 */
export class BaseGame {
  static meta = { id: 'base', name: 'Base', minPlayers: 2, maxPlayers: 16, settings: [] };

  constructor(room, settings) {
    this.room = room;
    this.settings = settings;
    this.players = [];
    this.scores = {};
    this.phase = 'starting';
    this.phaseId = 0;
    this.round = 0;
    this.totalRounds = 0;
    this.endsAt = null;
    this.timer = null;
    this.expireFn = null;
    this.decks = {}; // prompt list id -> shuffled prompts still to draw
    this.syncPlayers();
  }

  get meta() {
    return this.constructor.meta;
  }

  // ---- players -----------------------------------------------------------

  isPlaying(pid) {
    return this.players.includes(pid);
  }

  isConnected(pid) {
    return !!this.room.players.get(pid)?.connected;
  }

  activePlayers() {
    return this.players.filter((p) => this.isConnected(p));
  }

  /** Adds anyone who joined the room since the last sync (up to the cap). */
  syncPlayers() {
    for (const p of this.room.orderedPlayers()) {
      if (this.players.includes(p.id)) continue;
      if (this.players.length >= this.meta.maxPlayers) break;
      this.players.push(p.id);
      this.scores[p.id] ??= 0;
      this.onPlayerAdded(p.id);
    }
  }

  onPlayerAdded(_pid) {}

  removePlayer(pid) {
    if (!this.players.includes(pid)) return;
    this.players = this.players.filter((x) => x !== pid);
    delete this.scores[pid];
    this.onPlayerRemoved(pid);
    this.checkProgress();
  }

  onPlayerRemoved(_pid) {}

  /** Called after submissions and (dis)connections; advance when everyone is done. */
  checkProgress() {}

  /** True when every connected player in `eligible` has an entry in `map`. */
  allIn(map, eligible) {
    const active = eligible.filter((p) => this.isConnected(p));
    return active.length > 0 && active.every((p) => map.has(p));
  }

  // ---- content -----------------------------------------------------------

  /** Next prompt from `set` (defaults to the game's own prompt list), without repeats. */
  draw(set = this.meta.id) {
    const used = this.room.usedFor(set);
    let deck = this.decks[set];
    if (!deck?.length) {
      const packs = getPacks(set);
      const enabled = this.room.settings.packs;
      // If the chosen packs were edited down to nothing, fall back to the other
      // family-friendly packs, then to the built-in prompts.
      deck = buildDeck(packs, enabled, used);
      if (!deck.length) deck = buildDeck(packs, { classic: true, christmas: true, spicy: !!enabled.spicy }, used);
      if (!deck.length) deck = buildDeck(getDefaultPacks(set), { classic: true }, used);
      this.decks[set] = deck;
    }
    const item = deck.shift();
    used.add(item.key);
    return item;
  }

  // ---- phases & timers ---------------------------------------------------

  /**
   * Switch phase. `seconds` is the base duration (scaled by the room's timer
   * setting). `onExpire` runs when time runs out or the host skips ahead.
   */
  setPhase(phase, seconds = 0, onExpire = null) {
    this.clearTimer();
    this.phase = phase;
    this.phaseId = this.room.nextPhaseId();
    this.expireFn = onExpire;
    const factor = TIMER_FACTORS[this.room.settings.timer] ?? 1;
    if (seconds && factor && onExpire) {
      const ms = Math.round(seconds * factor * 1000);
      const id = this.phaseId;
      this.endsAt = Date.now() + ms;
      this.timer = setTimeout(() => {
        this.timer = null;
        if (this.phaseId !== id) return;
        this.expire();
      }, ms);
    }
    this.room.broadcast();
  }

  expire() {
    const fn = this.expireFn;
    this.clearTimer();
    this.expireFn = null;
    if (fn) {
      try {
        fn();
      } catch (err) {
        console.error(`[${this.meta.id}] phase expire failed`, err);
      }
    }
    this.room.broadcast();
  }

  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.endsAt = null;
  }

  /** Host pressed the big "next / skip" button. */
  hostAdvance() {
    if (this.phase === 'final') return;
    if (this.expireFn) this.expire();
    else this.next();
  }

  next() {}

  finish() {
    this.clearTimer();
    this.expireFn = null;
    this.phase = 'final';
    this.phaseId = this.room.nextPhaseId();
    this.room.broadcast();
  }

  // ---- scoring -----------------------------------------------------------

  addPoints(pid, pts, deltas) {
    if (!pts) return;
    this.scores[pid] = (this.scores[pid] || 0) + pts;
    if (deltas) deltas[pid] = (deltas[pid] || 0) + pts;
  }

  ranking() {
    return [...this.players]
      .map((id) => ({ id, score: this.scores[id] || 0 }))
      .sort((a, b) => b.score - a.score);
  }

  // ---- views -------------------------------------------------------------

  baseView(pid) {
    return {
      id: this.meta.id,
      phase: this.phase,
      phaseId: this.phaseId,
      round: this.round,
      totalRounds: this.totalRounds,
      endsAt: this.endsAt,
      canSkip: !!this.expireFn,
      players: this.players,
      scores: this.scores,
      inGame: pid ? this.players.includes(pid) : false,
    };
  }

  dispose() {
    this.clearTimer();
    this.expireFn = null;
  }
}
