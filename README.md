# 🎉 Party Games

A hub of real-time party games you play on your phones, with an optional big-screen view for a TV.
Everyone joins a room with a 4-letter code (or by scanning the QR code), picks a name and an avatar, and the host chooses a game.

| Game | Players | How it works |
| --- | --- | --- |
| 🤥 **Fib Finder** | 2–10 | A strange-but-true fact has a blank. Everyone writes a believable lie for the blank, then tries to pick the real answer from all the lies. You score for finding the truth and for every player your lie fools. |
| 🗣️ **Who Said That?** | 3–12 | Players take turns asking a personal or hypothetical question. Everyone else answers anonymously, and the asker has to match each answer to its writer. |
| 🤞 **Two Truths & a Lie** | 3–12 | Everyone writes two truths and a lie about a topic (or a wildcard). For each set, everyone guesses who wrote it *and* which line is the lie. |
| 👑 **Most Likely To** | 3–16 | "Who's most likely to…" and everyone votes for a player. The winners get the title. |
| 📸 **Camera Roll Roulette** | 3–12 | A prompt appears ("a photo of a drink"), and everyone submits a picture from their camera roll. Each photo is shown one at a time and everyone guesses whose it is. Each round ends with a vote for the photo of the round. |

Every game has three prompt packs the host can mix: **🎲 Classic**, **🎄 Christmas** and **🌶️ Spicy 18+**.
Spicy is off by default, and turning it on asks the host to confirm that everyone playing is 18 or older.
The host can also set the timer (off / relaxed / normal / quick) and options for each game, such as the number of rounds.

## Editing prompts

All prompts live in JSON files, one per game, in [`server/content/`](server/content). There are two ways to change them:

- **In the app:** in the lobby, the host taps **✏️ Edit … prompts** under the game's settings. You can add, rewrite, delete and search prompts, export them to a file, or import a file. **Save for everyone** stores the edited list on the server and every room uses it from then on. **Reset to built-in** goes back to the files in the repo.
- **In the repo:** edit `server/content/<game>.json` and redeploy. Each file starts with a `_help` line describing its format. The server checks every file at startup and refuses to start, with a clear message, if one is broken.

Saved edits go to `DATA_DIR/prompts/<game>.json` (`/app/data` in Docker). A game with saved edits ignores its repo file until you reset it, so changes to the repo file won't show up for that game until then.

Anyone hosting a room can edit prompts. To lock this down, set an `EDIT_PIN` environment variable. Saving or resetting then needs that PIN, and five wrong guesses lock that device out for 10 minutes.

## Playing

- **Phones:** open the site, start a room, and share the code, the invite link or the QR code. Each phone shows everything the player needs, so a TV isn't required.
- **TV / big screen (optional):** open `/tv` on a laptop or smart-TV browser and enter the room code. It shows the room code and QR code in the lobby, then the prompts, reveals and scores during the game. It never shows anything secret.
- The first player in the room is the host. If the host drops for more than 30 seconds, the host role passes to another player. The host can also hand it over or remove players from the lobby.
- Anyone who reloads the page or loses signal rejoins their seat automatically. Joining again with the same name also reclaims a disconnected seat.
- Players who join mid-game watch until the next game starts.

## Running locally

Requires Node.js 20 or newer.

```sh
npm install
npm start        # http://localhost:3000
npm run dev      # same, restarts on server changes
npm test         # end-to-end test: boots the server and plays every game with bots
```

## Deploying on Coolify

The repo includes a `Dockerfile`, so Coolify can build it directly.

1. **DNS:** point `partygames.strykerx.com` at your Coolify server, with an `A` record to the server's IP (skip this if you already have a wildcard record).
2. **Create the resource:** in Coolify, open your project and choose **+ New → Resource**.
   - For a **private** repo, choose **Private Repository (with GitHub App)**. If you haven't connected GitHub yet, Coolify walks you through creating its GitHub App under **Sources**. Give it access to this repository.
   - Alternatively, choose **Private Repository (with Deploy Key)** and add the key Coolify shows you to the repo's *Settings → Deploy keys*.
3. **Pick the repo**, branch `main`, and set **Build Pack** to **Dockerfile**.
4. **Configuration:**
   - **Domains:** `https://partygames.strykerx.com`
   - **Ports Exposes:** `3000`
   - **Persistent storage:** add a volume mounted at `/app/data` so prompt edits survive redeploys.
   - (Optional) **Environment variable** `EDIT_PIN` to require a PIN for saving prompt edits.
   - (Optional) **Environment variable** `PUBLIC_URL=https://partygames.strykerx.com`. Invite links and QR codes are built from this. Without it they use the address the request came in on, which already works behind Coolify's proxy.
5. **Deploy.** Coolify's proxy issues the HTTPS certificate and passes WebSockets through without extra setup. With the GitHub App, pushes to `main` redeploy automatically.

Check that it's up at `https://partygames.strykerx.com/healthz`, which returns `{"ok":true,"rooms":…}`.

### Things to know

- **Games live in memory.** Rooms, scores and uploaded photos are not stored anywhere, so **a redeploy or restart ends any games in progress**. Avoid redeploying mid-party. Only prompt edits are saved to disk.
- **Run a single instance.** Rooms live in one process, so don't scale to more than one replica.
- **Photos:** phones shrink pictures before upload (which also strips location data), with a 3 MB limit. Photos are only reachable through unguessable links and are deleted when the next round starts, when the game ends, or when the room closes.
- **Cleanup:** rooms close after 30 minutes with nobody connected, and every room closes after 24 hours. Rooms hold up to 16 people, and each game has its own player cap (Fib Finder allows 10).
- **Memory:** a few rooms of Camera Roll Roulette use tens of MB at most. A 256 MB container limit is plenty.

## Project layout

```
server/
  index.js            Express + Socket.IO server, HTTP routes
  rooms.js            rooms, players, host handling, photo store
  prompts.js          loads, validates and saves prompts; edit PIN
  games/              one file per game (server-side rules and scoring)
  content/*.json      built-in prompts for each game (classic / christmas / spicy)
public/
  index.html, css/    the single-page app shell and styles
  js/app.js           routing between home, lobby, game and TV screens
  js/screens/         home, lobby, prompt editor, game frame, TV screens
  js/games/           one file per game (phone and TV views)
test/smoke.js         end-to-end test with simulated players
```

There's no build step. The front end is Preact + htm served as native ES modules, and fonts are self-hosted from npm.
The server picks prompts without repeats until a room has used the whole pack.
