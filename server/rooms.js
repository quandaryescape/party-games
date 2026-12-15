import { GAMES, catalog } from './games/index.js';
import { cleanText, randomId, roomCode } from './util.js';

export const MAX_ROOM_PLAYERS = 16;
const HOST_GRACE_MS = 30_000;
const PROGRESS_GRACE_MS = 8_000;
const IDLE_ROOM_MS = 30 * 60_000;
const MAX_ROOM_AGE_MS = 24 * 60 * 60_000;

export const AVATARS = [
  '🦊', '🐸', '🐼', '🦄', '🐙', '🐧', '🦖', '🐝', '🐯', '🐨', '🦉', '🐷',
  '🐵', '🦀', '🐳', '🦩', '🐢', '🦥', '🐻', '🐰', '🦁', '🐮', '👽', '🤖',
  '👻', '🎃', '🍕', '🌮', '🍩', '🌵', '⛄', '🎅',
];
const COLORS = [
  '#ff5d73', '#ffb347', '#ffe156', '#7bdc6b', '#38d6c4', '#4fb3ff', '#8c7bff', '#e07bff',
  '#ff8fc7', '#c9a27e', '#a6e3ff', '#b7f27a', '#ff9a62', '#9aa7ff', '#f2f2f2', '#6fe0a0',
];

const rooms = new Map();
const images = new Map(); // imageId -> { buf, mime, room }

export function getRoom(code) {
  return rooms.get(String(code || '').toUpperCase());
}

export function getImage(id) {
  return images.get(id);
}

export function createRoom(io) {
  let code;
  do code = roomCode(); while (rooms.has(code));
  const room = new Room(io, code);
  rooms.set(code, room);
  return room;
}

/** After prompts change, games of that type rebuild their deck on the next draw. */
export function resetDecks(gameId) {
  for (const room of rooms.values()) {
    if (room.game?.meta.id === gameId) room.game.deck = [];
  }
}

export function roomStats() {
  let players = 0;
  for (const r of rooms.values()) players += r.players.size;
  return { rooms: rooms.size, players, images: images.size };
}

// Periodic cleanup of abandoned rooms.
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    const live = room.connectedCount() > 0 || room.displays.size > 0;
    if (live) room.lastActivity = now;
    if ((!live && now - room.lastActivity > IDLE_ROOM_MS) || now - room.createdAt > MAX_ROOM_AGE_MS) {
      room.destroy();
    }
  }
}, 60_000).unref();

export class Room {
  constructor(io, code) {
    this.io = io;
    this.code = code;
    this.players = new Map();
    this.hostId = null;
    this.displays = new Set();
    this.selectedGame = Object.keys(GAMES)[0];
    this.settings = {
      packs: { classic: true, christmas: false, spicy: false },
      timer: 'normal',
      games: Object.fromEntries(
        Object.values(GAMES).map((G) => [
          G.meta.id,
          Object.fromEntries(G.meta.settings.map((s) => [s.key, s.default])),
        ]),
      ),
    };
    this.game = null;
    this.lastResults = null;
    this.used = new Map();
    this.imageIds = new Set();
    this.createdAt = Date.now();
    this.lastActivity = Date.now();
    this.pending = false;
    this.hostTimer = null;
    this.phaseSeq = 0;
  }

  /** Room-wide counter so phase ids never repeat, even across games. */
  nextPhaseId() {
    this.phaseSeq += 1;
    return this.phaseSeq;
  }

  // ---- players -----------------------------------------------------------

  orderedPlayers() {
    return [...this.players.values()].sort((a, b) => a.joinedAt - b.joinedAt);
  }

  connectedCount() {
    let n = 0;
    for (const p of this.players.values()) if (p.connected) n++;
    return n;
  }

  addPlayer({ name, avatar }) {
    name = cleanText(name, 16);
    if (!name) throw new Error('Pick a name first.');
    const lower = name.toLowerCase();
    const existing = [...this.players.values()].find((p) => p.name.toLowerCase() === lower);
    if (existing) {
      // Someone lost their session (new browser / cleared storage): let them take
      // their old seat back, but only if that seat is currently empty.
      if (!existing.connected) return existing;
      throw new Error('Someone here already has that name.');
    }
    if (this.players.size >= MAX_ROOM_PLAYERS) throw new Error(`This room is full (${MAX_ROOM_PLAYERS} players max).`);

    const usedAvatars = new Set([...this.players.values()].map((p) => p.avatar));
    if (!AVATARS.includes(avatar) || usedAvatars.has(avatar)) {
      avatar = AVATARS.find((a) => !usedAvatars.has(a)) || AVATARS[0];
    }
    const usedColors = new Set([...this.players.values()].map((p) => p.color));
    const color = COLORS.find((c) => !usedColors.has(c)) || COLORS[this.players.size % COLORS.length];

    const player = {
      id: randomId(8),
      secret: randomId(18),
      name,
      avatar,
      color,
      connected: false,
      sockets: new Set(),
      joinedAt: Date.now(),
    };
    this.players.set(player.id, player);
    if (!this.hostId) this.hostId = player.id;
    return player;
  }

  updateProfile(pid, { name, avatar }) {
    const p = this.players.get(pid);
    if (!p) return;
    if (name !== undefined) {
      const n = cleanText(name, 16);
      if (!n) throw new Error('Name cannot be empty.');
      const clash = [...this.players.values()].some((o) => o.id !== pid && o.name.toLowerCase() === n.toLowerCase());
      if (clash) throw new Error('Someone here already has that name.');
      p.name = n;
    }
    if (avatar !== undefined && AVATARS.includes(avatar)) {
      const clash = [...this.players.values()].some((o) => o.id !== pid && o.avatar === avatar);
      if (clash) throw new Error('Someone already picked that one.');
      p.avatar = avatar;
    }
    this.broadcast();
  }

  attachSocket(player, socket) {
    player.sockets.add(socket.id);
    player.connected = true;
    socket.join(this.code);
    socket.data.roomCode = this.code;
    socket.data.playerId = player.id;
    this.lastActivity = Date.now();
    if (this.hostId === player.id && this.hostTimer) {
      clearTimeout(this.hostTimer);
      this.hostTimer = null;
    }
    if (!this.hostId || !this.players.has(this.hostId)) this.hostId = player.id;
    this.game?.checkProgress();
    this.broadcast();
  }

  detachSocket(socket) {
    if (this.displays.delete(socket.id)) return;
    const player = this.players.get(socket.data.playerId);
    if (!player) return;
    player.sockets.delete(socket.id);
    if (player.sockets.size) return;
    player.connected = false;
    this.lastActivity = Date.now();
    this.broadcast();

    // Give phones a moment to come back (screen lock, app switch) before the
    // game stops waiting on them.
    setTimeout(() => {
      if (!player.connected && this.players.has(player.id)) this.game?.checkProgress();
    }, PROGRESS_GRACE_MS).unref?.();

    if (player.id === this.hostId) {
      clearTimeout(this.hostTimer);
      this.hostTimer = setTimeout(() => {
        this.hostTimer = null;
        const host = this.players.get(this.hostId);
        if (host && !host.connected) this.passHost();
      }, HOST_GRACE_MS);
      this.hostTimer.unref?.();
    }
  }

  passHost(excludeId = this.hostId) {
    const next = this.orderedPlayers().find((p) => p.connected && p.id !== excludeId)
      || this.orderedPlayers().find((p) => p.id !== excludeId);
    this.hostId = next ? next.id : null;
    this.broadcast();
  }

  makeHost(pid) {
    if (this.players.has(pid)) {
      this.hostId = pid;
      this.broadcast();
    }
  }

  removePlayer(pid, reason = 'left') {
    const player = this.players.get(pid);
    if (!player) return;
    for (const sid of player.sockets) {
      const s = this.io.sockets.sockets.get(sid);
      if (s) {
        if (reason === 'kicked') s.emit('kicked');
        s.leave(this.code);
        s.data.roomCode = null;
        s.data.playerId = null;
      }
    }
    this.players.delete(pid);
    this.game?.removePlayer(pid);
    if (this.hostId === pid) this.passHost(pid);
    if (!this.players.size && !this.displays.size) this.destroy();
    else this.broadcast();
  }

  addDisplay(socket) {
    this.displays.add(socket.id);
    socket.join(this.code);
    socket.data.roomCode = this.code;
    socket.data.display = true;
    this.broadcast();
  }

  // ---- settings & lifecycle ----------------------------------------------

  usedFor(gameId) {
    if (!this.used.has(gameId)) this.used.set(gameId, new Set());
    return this.used.get(gameId);
  }

  selectGame(gameId) {
    if (!GAMES[gameId]) throw new Error('Unknown game.');
    if (this.game) throw new Error('Finish the current game first.');
    this.selectedGame = gameId;
    this.broadcast();
  }

  updateSettings(patch = {}) {
    if (patch.packs && typeof patch.packs === 'object') {
      const next = { ...this.settings.packs };
      for (const k of ['classic', 'christmas', 'spicy']) {
        if (k in patch.packs) next[k] = !!patch.packs[k];
      }
      if (!next.classic && !next.christmas && !next.spicy) throw new Error('Keep at least one prompt pack on.');
      this.settings.packs = next;
      // New packs => rebuild any in-progress deck lazily.
      if (this.game) this.game.deck = [];
    }
    if (patch.timer && ['off', 'relaxed', 'normal', 'quick'].includes(patch.timer)) {
      this.settings.timer = patch.timer;
    }
    if (patch.game && typeof patch.game === 'object') {
      const G = GAMES[this.selectedGame];
      const target = this.settings.games[G.meta.id];
      for (const def of G.meta.settings) {
        if (!(def.key in patch.game)) continue;
        const v = patch.game[def.key];
        if (def.type === 'toggle') target[def.key] = !!v;
        else if (def.type === 'select' && def.options.some((o) => o.value === v)) target[def.key] = v;
      }
    }
    this.broadcast();
  }

  startGame() {
    const G = GAMES[this.selectedGame];
    const ready = this.orderedPlayers().filter((p) => p.connected).length;
    if (ready < G.meta.minPlayers) {
      throw new Error(`${G.meta.name} needs at least ${G.meta.minPlayers} players.`);
    }
    this.clearImages();
    this.game?.dispose();
    this.game = new G(this, { ...this.settings.games[G.meta.id] });
    this.game.start();
    this.broadcast();
  }

  endGame() {
    if (!this.game) return;
    const g = this.game;
    if (g.phase === 'final' || g.round > 0) {
      this.lastResults = { gameId: g.meta.id, ranking: g.ranking() };
    }
    g.dispose();
    this.game = null;
    this.clearImages();
    this.broadcast();
  }

  // ---- photos (Camera Roll Roulette) -------------------------------------

  storeImage(buf, mime) {
    const id = randomId(18);
    images.set(id, { buf, mime, room: this.code });
    this.imageIds.add(id);
    return id;
  }

  dropImage(id) {
    images.delete(id);
    this.imageIds.delete(id);
  }

  clearImages() {
    for (const id of this.imageIds) images.delete(id);
    this.imageIds.clear();
  }

  // ---- sync ----------------------------------------------------------------

  publicView() {
    return {
      code: this.code,
      hostId: this.hostId,
      players: this.orderedPlayers().map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        color: p.color,
        connected: p.connected,
      })),
      selectedGame: this.selectedGame,
      settings: this.settings,
      status: this.game ? 'playing' : 'lobby',
      lastResults: this.lastResults,
    };
  }

  broadcast() {
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      this.flush();
    });
  }

  flush() {
    if (!rooms.has(this.code)) return;
    const base = this.publicView();
    const now = Date.now();
    const send = (sid, pid) => {
      let game = null;
      try {
        game = this.game ? this.game.view(pid) : null;
      } catch (err) {
        console.error('view failed', err);
      }
      this.io.to(sid).emit('state', { ...base, me: pid, game, now });
    };
    for (const p of this.players.values()) for (const sid of p.sockets) send(sid, p.id);
    for (const sid of this.displays) send(sid, null);
  }

  destroy() {
    this.game?.dispose();
    this.game = null;
    this.clearImages();
    clearTimeout(this.hostTimer);
    rooms.delete(this.code);
    this.io.to(this.code).emit('room:closed');
  }
}

export { catalog };
