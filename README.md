# 🎉 Party Games

A hub of real-time party games you play on your phones, with an optional big-screen view for a TV.
Everyone joins a room with a 4-letter code (or by scanning the QR code), picks a name and an avatar, and the host chooses a game.

| Game | Players | How it works |
| --- | --- | --- |
| 🤥 **Fib Finder** | 2–10 | Players take turns in the spotlight. The spotlight player secretly answers a question about themselves truthfully ("Sam's childhood nickname was ___"), while everyone else answers the same question with a fake meant to sound like Sam. Everyone except Sam then tries to pick the real answer. You score for every player your fake fools and for finding the truth. A **Weird facts** mode swaps the personal questions for strange-but-true trivia. |
| 🗣️ **Who Said That?** | 3–12 | Players take turns asking a personal or hypothetical question. Everyone else answers anonymously, and the asker has to match each answer to its writer. |
| 🤞 **Two Truths & a Lie** | 3–12 | Everyone writes two truths and a lie about a topic (or a wildcard). For each set, everyone guesses who wrote it *and* which line is the lie. |
| 👑 **Most Likely To** | 3–16 | "Who's most likely to…" and everyone votes for a player. The winners get the title. |
| 📸 **Camera Roll Roulette** | 3–12 | A prompt appears ("a photo of a drink"), and everyone submits a picture from their camera roll. Each photo is shown one at a time and everyone guesses whose it is. Each round ends with a vote for the photo of the round. |
| 🥊 **Punchline Duel** | 3–12 | Everyone answers two prompts, and each prompt goes to exactly two players. Then each matchup is shown with no names attached, and everyone else votes for the funnier answer: +100 a vote, +250 for a Shutout (every vote), and nothing for a Jinx (both wrote the same thing). The last round counts double. |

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

The app runs at **https://partygames.strykerx.us** (Coolify project "Party Games"), built from this public repo with the `Dockerfile`. DNS comes from the `*.strykerx.us` wildcard.

### Redeploying

Coolify doesn't watch a public repo for pushes, so after pushing to `main`, redeploy with the [Coolify CLI](https://github.com/coollabsio/coolify-cli):

```sh
coolify deploy name "Party Games"
coolify app deployments logs 1tsczglk4hxmdrgajvnuedqz   # follow the build
```

Or click **Redeploy** in the Coolify dashboard. To have pushes deploy automatically, add the webhook URL from the app's **Webhooks** tab to the GitHub repo's webhooks.

### Setting it up from scratch

With the CLI (in Git Bash, set `MSYS_NO_PATHCONV=1` first so `/healthz` and `/app/data` aren't turned into Windows paths):

```sh
coolify projects create --name "Party Games"
coolify app create public --server-uuid <server> --project-uuid <project> --environment-name production \
  --git-repository https://github.com/quandaryescape/party-games --git-branch main \
  --build-pack dockerfile --ports-exposes 3000 --domains https://partygames.strykerx.us \
  --name "Party Games" --health-check-enabled --health-check-path /healthz
coolify app storage create <app> --type persistent --mount-path /app/data --name party-games-data
coolify app env create <app> --key PUBLIC_URL --value https://partygames.strykerx.us
coolify deploy uuid <app>
```

Or in the dashboard:

1. **DNS:** point the domain at your Coolify server (already covered by the `*.strykerx.us` wildcard).
2. **Create the resource:** open the project, choose **+ New → Resource → Public Repository** and paste `https://github.com/quandaryescape/party-games`.
3. **Pick** branch `main` and set **Build Pack** to **Dockerfile**.
4. **Configuration:**
   - **Domains:** `https://partygames.strykerx.us`
   - **Ports Exposes:** `3000`
   - **Persistent storage:** add a volume mounted at `/app/data` so prompt edits survive redeploys.
   - (Optional) **Environment variable** `EDIT_PIN` to require a PIN for saving prompt edits.
   - (Optional) **Environment variable** `PUBLIC_URL=https://partygames.strykerx.us`. Invite links and QR codes are built from this. Without it they use the address the request came in on, which already works behind Coolify's proxy.
5. **Deploy.** Coolify's proxy issues the HTTPS certificate and passes WebSockets through without extra setup.

Check that it's up at `https://partygames.strykerx.us/healthz`, which returns `{"ok":true,"rooms":…}`.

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
  content/*.json      built-in prompts for each game (classic / christmas / spicy);
                      Fib Finder has two: fibfinder_about.json and fibfinder.json (Weird facts)
public/
  index.html, css/    the single-page app shell and styles
  js/app.js           routing between home, lobby, game and TV screens
  js/screens/         home, lobby, prompt editor, game frame, TV screens
  js/games/           one file per game (phone and TV views)
test/smoke.js         end-to-end test with simulated players
```

There's no build step. The front end is Preact + htm served as native ES modules, and fonts are self-hosted from npm.
The server picks prompts without repeats until a room has used the whole pack.
