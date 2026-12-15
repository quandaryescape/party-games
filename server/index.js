import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { Server } from 'socket.io';
import { AVATARS, catalog, createRoom, getImage, getRoom, resetDecks, roomStats } from './rooms.js';
import { checkAllPrompts, checkPin, editLocked, getEditable, resetPacks, savePacks } from './prompts.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

app.get('/healthz', (_req, res) => res.json({ ok: true, ...roomStats() }));

// Front-end libraries are served from node_modules so the site needs no CDN.
app.get('/vendor/preact.js', (_req, res) => {
  res.type('application/javascript');
  res.setHeader('Cache-Control', 'public, max-age=604800');
  res.sendFile(path.join(ROOT, 'node_modules/htm/preact/standalone.module.js'));
});
app.use('/fonts/fredoka', express.static(path.join(ROOT, 'node_modules/@fontsource/fredoka/files'), { maxAge: '30d', immutable: true }));
app.use('/fonts/nunito', express.static(path.join(ROOT, 'node_modules/@fontsource/nunito/files'), { maxAge: '30d', immutable: true }));

function publicOrigin(req) {
  return PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
}

app.get('/qr/:code.svg', async (req, res) => {
  const code = String(req.params.code || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6);
  if (!code) return res.status(400).end();
  const svg = await QRCode.toString(`${publicOrigin(req)}/?room=${code}`, {
    type: 'svg',
    margin: 1,
    color: { dark: '#14102bff', light: '#ffffffff' },
  });
  res.type('image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(svg);
});

app.get('/img/:id', (req, res) => {
  const img = getImage(req.params.id);
  if (!img) return res.status(404).end();
  res.type(img.mime);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.send(img.buf);
});

app.use(
  express.static(path.join(ROOT, 'public'), {
    setHeaders(res) {
      // Always revalidate (cheap 304s via ETag) so a redeploy never leaves
      // phones running a mix of old and new modules.
      res.setHeader('Cache-Control', 'no-cache');
    },
  }),
);
app.get(['/tv', '/tv/:code'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(ROOT, 'public/index.html'));
});

const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: MAX_IMAGE_BYTES + 64 * 1024,
  pingInterval: 20_000,
  pingTimeout: 25_000,
});

checkAllPrompts(); // fail fast on a broken prompts JSON file
const CATALOG = catalog();

function handler(socket, fn) {
  return async (data, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    try {
      const result = await fn(data ?? {});
      reply({ ok: true, ...(result || {}) });
    } catch (err) {
      // Plain Errors carry a player-facing message; anything else is a bug.
      const isBug = !(err instanceof Error) || err instanceof TypeError || err instanceof ReferenceError || err instanceof RangeError;
      if (isBug) console.error(err);
      reply({ ok: false, error: isBug ? 'Something went wrong — try again.' : err.message });
    }
  };
}

function leaveCurrent(socket) {
  const room = getRoom(socket.data.roomCode);
  if (room) {
    room.detachSocket(socket);
    socket.leave(room.code);
  }
  socket.data.roomCode = null;
  socket.data.playerId = null;
  socket.data.display = false;
}

io.on('connection', (socket) => {
  socket.emit('catalog', { games: CATALOG, avatars: AVATARS, editLocked: editLocked() });

  const current = () => {
    const room = getRoom(socket.data.roomCode);
    if (!room) throw new Error('You are not in a room.');
    return room;
  };
  const currentPlayer = () => {
    const room = current();
    const pid = socket.data.playerId;
    if (!pid || !room.players.has(pid)) throw new Error('You are not a player in this room.');
    return { room, pid };
  };
  const asHost = () => {
    const { room, pid } = currentPlayer();
    if (room.hostId !== pid) throw new Error('Only the host can do that.');
    return { room, pid };
  };
  const seat = (room, player) => ({
    code: room.code,
    playerId: player.id,
    secret: player.secret,
  });

  socket.on('room:create', handler(socket, ({ name, avatar }) => {
    leaveCurrent(socket);
    const room = createRoom(io);
    try {
      const player = room.addPlayer({ name, avatar });
      room.attachSocket(player, socket);
      return seat(room, player);
    } catch (err) {
      room.destroy();
      throw err;
    }
  }));

  socket.on('room:join', handler(socket, ({ code, name, avatar }) => {
    const room = getRoom(code);
    if (!room) throw new Error(`No room called ${String(code || '').toUpperCase() || '...'} — check the code.`);
    leaveCurrent(socket);
    const player = room.addPlayer({ name, avatar });
    room.attachSocket(player, socket);
    return seat(room, player);
  }));

  socket.on('room:rejoin', handler(socket, ({ code, playerId, secret }) => {
    const room = getRoom(code);
    const player = room?.players.get(playerId);
    if (!room || !player || player.secret !== secret) throw new Error('That game has ended.');
    if (socket.data.playerId !== playerId) leaveCurrent(socket);
    room.attachSocket(player, socket);
    return seat(room, player);
  }));

  socket.on('room:display', handler(socket, ({ code }) => {
    const room = getRoom(code);
    if (!room) throw new Error('No room with that code.');
    leaveCurrent(socket);
    room.addDisplay(socket);
    return { code: room.code };
  }));

  socket.on('room:leave', handler(socket, () => {
    const room = getRoom(socket.data.roomCode);
    if (room && socket.data.playerId) room.removePlayer(socket.data.playerId, 'left');
    else leaveCurrent(socket);
  }));

  socket.on('player:profile', handler(socket, (data) => {
    const { room, pid } = currentPlayer();
    room.updateProfile(pid, data);
  }));

  socket.on('host:select', handler(socket, ({ gameId }) => asHost().room.selectGame(gameId)));
  socket.on('host:settings', handler(socket, (patch) => asHost().room.updateSettings(patch)));
  socket.on('host:start', handler(socket, () => asHost().room.startGame()));
  socket.on('host:end', handler(socket, () => asHost().room.endGame()));
  socket.on('host:advance', handler(socket, () => asHost().room.game?.hostAdvance()));
  socket.on('host:kick', handler(socket, ({ playerId }) => {
    const { room, pid } = asHost();
    if (playerId === pid) throw new Error("You can't kick yourself.");
    room.removePlayer(playerId, 'kicked');
  }));
  socket.on('host:transfer', handler(socket, ({ playerId }) => asHost().room.makeHost(playerId)));

  // ---- prompt editor (lobby only; changes apply to every room) ----
  const clientKey = () => String(socket.handshake.headers['x-forwarded-for'] || '').split(',')[0].trim() || socket.handshake.address;
  const asEditor = () => {
    const host = asHost();
    if (host.room.game) throw new Error('Finish the current game before editing prompts.');
    return host;
  };
  socket.on('host:prompts:get', handler(socket, ({ game }) => {
    asEditor();
    return { ...getEditable(String(game || '')), locked: editLocked() };
  }));
  socket.on('host:prompts:save', handler(socket, ({ game, packs, pin }) => {
    asEditor();
    checkPin(pin, clientKey());
    const result = savePacks(String(game || ''), packs);
    resetDecks(result.game);
    console.log(`Prompts for ${result.game} were edited.`);
    return { ...result, locked: editLocked() };
  }));
  socket.on('host:prompts:reset', handler(socket, ({ game, pin }) => {
    asEditor();
    checkPin(pin, clientKey());
    const result = resetPacks(String(game || ''));
    resetDecks(result.game);
    console.log(`Prompts for ${result.game} were reset to the defaults.`);
    return { ...result, locked: editLocked() };
  }));

  socket.on('game:action', handler(socket, async ({ type, data }) => {
    const { room, pid } = currentPlayer();
    if (!room.game) throw new Error('No game is running.');
    if (!room.game.isPlaying(pid)) throw new Error("You'll join in from the next round.");
    const result = await room.game.action(pid, String(type || ''), data ?? {});
    room.broadcast();
    return result;
  }));

  socket.on('disconnect', () => {
    const room = getRoom(socket.data.roomCode);
    room?.detachSocket(socket);
  });
});

server.listen(PORT, () => {
  console.log(`Party Games listening on http://localhost:${PORT}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    io.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}
