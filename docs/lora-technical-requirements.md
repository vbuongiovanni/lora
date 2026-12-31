# Lora technical requirements

Draft 4 · Dec 31, 2026 · Requested by vince

**Changed in draft 4:** the Google Cloud setup is defined in Terraform, with a deployment guide, at vince's request (TR56 to TR59).

**Changed in draft 3:** the server runs on Google Compute Engine, by vince's decision, after Cloud Run and Fly.io were set aside. Numbers missing from the TR list belonged to the Cloud Run design.

This file says how Lora should be built. What it should do is in [lora-requirements.md](lora-requirements.md), and IDs such as A8 or N9 refer to that file. IDs starting with TR are defined here.

**Status labels:** *Owner* was decided by vince. *Proposed* is a recommendation in this draft. *Open* questions are listed under Decisions needed.

## Summary

| Area | Choice | Status |
| --- | --- | --- |
| Backend | TypeScript on Node.js 26 LTS, in Docker | Owner (Node version proposed) |
| Hosting | One always-on server on Google Compute Engine | Owner |
| Cloud setup | Terraform, with a written deployment guide | Owner |
| Server size and region | `e2-small` (2 GB) in Belgium | Proposed |
| App | React Native with Expo, in TypeScript | Owner (Expo proposed) |
| Live connection | WebSocket carrying JSON | Proposed |
| Game state | In memory while live, with every move saved to SQLite on the server's disk and copied to Cloud Storage. No Redis. | Proposed |
| Rules | One pure TypeScript package, shared by the server, the computer players and the app | Owner |
| Identity | Anonymous guest per install, no sign-up | Proposed |

The main design constraint is that there is one server. That keeps the design simple, but every release restarts it, and every live game with it. So **no move is shown to anyone before it is saved**, and games resume by themselves after a restart.

## Decisions needed

None of these blocks the first build step, but Q4 blocks the second. The draft assumes each recommendation until vince decides.

| # | Question | Recommendation |
| --- | --- | --- |
| Q1 | Does a game pause when every person has disconnected? | Yes, and it expires after 7 days without activity. **Not confirmed, and different from the game requirements:** N8 and N9 currently have the computer play on, so a solo player who takes a long call could return to a finished game. |
| Q2 | Where does a player's name come from? The game requirements never say, but N16 needs one. | Typed once on first launch, 1 to 16 characters, changeable in settings. |
| Q3 | May computer players use what a discard reveals? If someone fails to follow hearts, they hold no hearts. B9 says unseen cards are spread at random, which read literally ignores this. | Yes. It uses only cards played in the same deal, which B2 allows. |
| Q4 | Which web domain will invitation links use? | Any domain vince owns. It is needed for the server's HTTPS certificate, so before phones can connect to it (TR49), and for invitations (N11). |
| Q5 | Which server size and region? | `e2-small` in Belgium, about $19 a month. Frankfurt is about $22. The size can be changed later with a few minutes' downtime. |

## App: React Native

Vince chose React Native on December 31, 2026. The reasons:

- **One app instead of two.** A1 asks for the same rules and features on both platforms. Native means writing, testing and fixing every screen twice, in Swift and in Kotlin.
- **One language.** The backend is TypeScript, so the app shares its message types and its rules package.
- **The game is not demanding.** It shows up to 32 cards, with simple movement and no physics or 3D.

The cost is regular framework upgrades, which can break dependencies, and occasional platform-specific bugs that need some native knowledge. This draft adds Expo, which supplies the build tools and common device features.

## Architecture

```
 iOS / Android app
   |  HTTPS: create, join, settings
   |  WSS:   moves up, game views down
   v
 One Compute Engine server
   |  Caddy: HTTPS, passes traffic on
   |  Lora server: live games in memory, rules package, computer players
   v
 SQLite file on a separate persistent disk
   |  copied about every second by Litestream
   v
 Cloud Storage (backup)
```

**How a move works**

1. The app sends a move with the game version it was looking at.
2. The server checks it with the rules package.
3. The new state, with version + 1, is saved to SQLite.
4. The server sends each player their own filtered view.

One process handles all moves in order, so two moves can never be applied to a game at the same time.

### Repository layout

One repository with npm workspaces:

| Path | Contents |
| --- | --- |
| `packages/rules` | Deck, legal moves, contracts, scoring, options. No network, clock or randomness of its own. |
| `packages/bots` | Computer players. Depends only on `rules`. |
| `packages/protocol` | Message schemas and types. |
| `apps/server` | HTTP, WebSocket, storage, timers. |
| `apps/mobile` | The React Native app. |
| `infra` | Terraform files and the deployment guide. |

## Rules package

| ID | Requirement | Covers |
| --- | --- | --- |
| TR1 | The core is a pure function: state + action gives a new state or a named error. Shuffles and time are passed in, never read inside. | X8 |
| TR2 | Given the same starting state and actions, it always gives the same result. | N6 |
| TR3 | It exposes the legal moves for a seat, and a reason code for every card that is not legal. It needs only what that seat can see, so the app runs it to highlight cards and turns the code into Serbian or English text. The server runs it again to enforce the move. | A9, A11, A13 |
| TR4 | It exposes a view for one seat, containing only what A7 allows. This is the only way state leaves the server. | A7, A8 |
| TR5 | Saved state carries a schema version, and newer code can read state saved by the previous release. | TR40 |

## Protocol

HTTPS is used for actions outside a game, and a WebSocket for everything inside one.

| Call | Purpose |
| --- | --- |
| `POST /v1/guests` | Create a guest and return its token |
| `POST /v1/games` | Create a game with its options and timers; return the join code |
| `POST /v1/games/join` | Join or rejoin by code |
| `GET /v1/me/game` | Find the game this guest is in, if any |
| `GET /v1/config` | Oldest supported app version |
| `WSS /v1/games/{id}/socket` | Live play |
| `GET /j/{code}` | Invitation page (TR32) |

| ID | Requirement | Covers |
| --- | --- | --- |
| TR10 | Messages are JSON, checked against a schema on arrival. Invalid messages are refused and never reach the rules. | |
| TR11 | The schemas are also published as JSON Schema, so the backend does not depend on the app being TypeScript. | |
| TR12 | From the app: `auth`, `start`, `chooseContract`, `playCard`, `leave`, `ping`. From the server: `lobby`, `view`, `rejected`, `closing`, `pong`. Passing in the Lora contract is done by the server, because a player with no playable card has no choice to make (L7). | |
| TR13 | Each move carries a unique move ID and the game version. Resending a move after a dropped connection never plays it twice. | |
| TR14 | Every `view` is a complete picture for that player: hand, table, scores, contracts left, whose turn, and time left. It also lists what just happened, for animation. Reconnecting needs only the latest view, not a replay. | N6, N10 |
| TR15 | Time left is sent as a duration, not a clock time, so a wrong phone clock does not matter. | N7, N17 |
| TR16 | The guest token is sent in the `auth` message and never in a URL, so it does not end up in logs. | |

## Game state

| Table | Holds | Kept for |
| --- | --- | --- |
| `guests` | Token hash, display name, language | 12 months after last use |
| `games` | Options, timers, seats, current deal with all hands, totals, version, deadlines | 7 days without activity, or 30 days after finishing |
| `deals` | One summary per finished deal, for the final screen (E4) | With its game |
| `codes` | Join code to game ID | Until the game ends or expires |

| ID | Requirement | Covers |
| --- | --- | --- |
| TR20 | SQLite is the source of truth, and memory is a copy of it. A move is sent to players only after it is saved to disk (`WAL` mode, `synchronous = FULL`). | |
| TR21 | All changes from one action, such as the last card of a trick plus its score, are saved in a single transaction. | |
| TR22 | Storage sits behind a small interface in `apps/server`, so moving to Postgres later does not touch the rules, protocol or app. | |
| TR23 | Cards are shuffled with a Fisher-Yates shuffle using Node's cryptographic random source. | S5 |
| TR24 | Join codes use 20 letters, leaving out A, E, I, O, U and Y to avoid spelling words. That gives 160,000 codes. A uniqueness rule in the database stops two open games sharing one. | N13 |

Four-letter codes can be guessed, so TR33 limits attempts.

### Why not Redis

Redis isn't needed. It is useful when several servers must share live state, and here one process holds every game. SQLite already gives the persistence: each move is on disk before anyone sees it, and a restarted server reloads its games from there. Redis would add a second service to run, back up and pay for, and by default it can lose recent writes in a crash. Revisit this only if Lora outgrows one server.

## Timers, disconnects and computer turns

| ID | Requirement | Covers |
| --- | --- | --- |
| TR25 | Every deadline (turn, contract choice, takeover, computer's next move) is saved with the game. The server sets in-memory timers from them. | N7, N9, N17 |
| TR26 | When a deadline passes, the server acts through the same path as a player's move. A move that arrives first wins, and the timer's action is dropped. | N8, N18 |
| TR28 | The app and server exchange a ping every 10 seconds. After 25 seconds of silence, or when the connection closes, the seat is marked disconnected and its takeover clock starts. | N9 |
| TR30 | When no person is connected, all clocks stop, and resume with the time they had left when someone returns. A person who takes back a seat gets at least 10 seconds for their turn. *Proposed; differs from N8 and N9.* | Q1 |

TR30 is now purely about the player's experience. An always-on server could equally play on without anyone connected, so Q1 can go either way at no extra cost.

## Identity, joining and security

| ID | Requirement | Covers |
| --- | --- | --- |
| TR31 | On first launch the app gets a random guest token and keeps it in the iOS Keychain or Android Keystore. There is no email or password. A seat belongs to the guest, so a code alone cannot take over someone's seat. Reinstalling may lose the seat. | N10, N14 |
| TR32 | An invitation is an `https://<domain>/j/{code}` link using iOS Universal Links and Android App Links. If the app is not installed, the page shows the code and store links. After installing, the person types the code. | N11 |
| TR33 | A guest or network address may try 10 wrong codes in 10 minutes, then waits. Creating guests and games is also rate limited. | N12, N15 |
| TR34 | The server decides everything. The app sends only the wish to play a card, and nothing it claims about score, turn or legality is trusted. | A8, X8 |
| TR35 | Hands and tokens are never written to logs. | A8 |

Two limits to accept: people in one game can still tell each other their cards by voice, and modified apps can automate a player's own moves.

## Computer players

| ID | Requirement | Covers |
| --- | --- | --- |
| TR36 | To choose, the computer deals the unseen cards at random many times, plays each deal out with a simple strategy, and picks the move with the lowest average score. It receives the same filtered view as a person in that seat, so it cannot see hidden cards. | B2, B7, B9 |
| TR37 | Random deals match the known card counts and, if Q3 is yes, suits a player has shown they lack. | B9, Q3 |
| TR38 | A card choice uses at most 50 ms of processor time on average and 250 ms at worst. A contract choice may use 1 second. It runs in a worker thread, so it never blocks other games. | B4 |
| TR39 | The visible delay of 1 to 3 seconds is added on top, using the saved deadline. | B4 |

**These set the server's capacity, not the connections.** A solo game has three computer players, or roughly 0.4 computer moves a second. At 50 ms each, that is 2% of one processor core per game. Whether 50 ms is enough to pass B5 and B13 is unproven, so it is tested first (see Build order). The Hosting section shows what this means for server size.

## Hosting

One Compute Engine server runs three containers with Docker Compose: Caddy, the Lora server, and Litestream. Compute Engine provides the machine, disk and network. HTTPS, releases and backups are ours to set up, and are covered below.

### Server size

By the estimate above, each solo game uses about 2% of one virtual processor. Google documents these sustained shares:

| Machine | Sustained processor | Solo games at once (estimate) | Server price per month, Belgium / Frankfurt |
| --- | --- | --- | --- |
| **`e2-small`, 2 GB** | Half of one | 25 | $13.45 / $15.76 |
| `e2-medium`, 4 GB | One | 50 | $26.91 / $31.51 |
| `e2-standard-2`, 8 GB | Two | 100 | $53.81 / $63.02 |

Games with more people need less, because they have fewer computer players. The estimate rests on 50 ms per computer move, which is untested, so real numbers may differ a lot. The load test (TR75) decides.

### What can interrupt a game

| Event | What players see |
| --- | --- |
| A release | "Reconnecting" for a few seconds, then the same game (TR40) |
| Google's planned maintenance | Usually nothing. The server is moved to other hardware while it keeps running. |
| The hardware fails | Google restarts the server automatically, typically within 3 minutes and at most about 5.5. Games then resume. |
| The disk is lost | Unlikely: Google keeps several copies and states better than 99.999% durability. Games are down until someone restores the backup (TR48). |

### Requirements

| ID | Requirement |
| --- | --- |
| TR40 | On a release or restart, the server sends `closing`, closes connections and stops. When it starts again it loads unfinished games. Clocks don't run while it is down, and each turn restarts with at least 10 seconds. Players see "Reconnecting" and then the same game. |
| TR41 | The app reconnects on its own with increasing, randomized waits, starting under 1 second. It shows a notice only after 3 seconds. |
| TR42 | Exactly one Lora server process runs, because two would each have their own separate games. |
| TR43 | The Lora container listens on `PORT`, keeps all its data under one configurable folder, runs as a non-root user, handles `SIGTERM`, and uses nothing specific to Google. |
| TR44 | The server, disk and image registry are in `europe-west1` (Belgium), assuming most players are in or near Europe. |
| TR45 | A merge to the main branch builds an image and deploys it to staging. Production needs a manual approval. GitHub signs in to Google with short-lived credentials (Workload Identity Federation), not a stored key. |
| TR46 | An alert fires when processor use stays above 70% of the machine's sustained share for 15 minutes. That is the signal to move to a bigger machine. |
| TR47 | Litestream copies the database to a Cloud Storage bucket continuously and keeps 7 days of history. If the disk is lost, up to a few seconds of moves can be lost with it. The disk also has a daily snapshot, kept for 7 days. |
| TR48 | Restoring from the bucket onto a new server is a written procedure, practiced before launch and every 6 months. |
| TR49 | Caddy obtains and renews the HTTPS certificate by itself, for a domain pointing at the server's fixed IP address. |
| TR50 | A release replaces only the Lora container. Caddy's settings are changed separately, because reloading them also closes WebSocket connections. |
| TR51 | If the new version fails its health check within 30 seconds, the release puts the previous version back. Database changes must therefore work with the previous version too. |
| TR52 | Only ports 80 and 443 are open to the internet. Administrators connect through Google's Identity-Aware Proxy, not an open SSH port. |
| TR53 | The server uses a Linux version with long-term support and installs security updates automatically. Restarts for updates happen at a set quiet hour. |
| TR54 | The database is on its own disk, separate from the operating system, so the server can be rebuilt without touching it. |
| TR55 | Containers start again by themselves after a crash or a server restart. |
| TR56 | Terraform defines everything Lora uses in Google Cloud: server, disks, fixed IP address, firewall, service accounts, image registry, backup bucket, disk snapshots, GitHub sign-in, uptime check and alerts. Nothing is set up by hand, except the first steps listed in the guide. |
| TR57 | Staging and production use the same Terraform files with different settings, such as server size and domain. Terraform's record of what exists (its state) is kept in a private, versioned Cloud Storage bucket with locking. Passwords and keys are never written in the files. |
| TR58 | Terraform changes the infrastructure, and the release process in TR45 ships new versions of the server. A normal release doesn't run Terraform. Changes show a plan for review before they are applied, and Terraform refuses to delete the database disk or backup bucket. |
| TR59 | A deployment guide, `infra/README.md`, covers first-time setup (Google Cloud project, billing, domain), changing the infrastructure, releasing, going back a version, and restoring a backup (TR48). Someone new to the project can follow it from an empty Google Cloud project to a running server. |

Google no longer accepts new servers that use its built-in "deploy a container" option (since July 31, 2026), so older tutorials that rely on it won't work. The Terraform files start Docker with a startup script instead.

**Growing.** One server can grow to a bigger machine, but not to several. Going beyond one would need a shared database and a way to send each game's players to the same server. That is not worth building now.

### Expected cost

US dollars, before tax, on-demand prices. Server and disk prices come from a third-party price tracker, so check Google's calculator before relying on them.

| Item | Belgium | Frankfurt |
| --- | --- | --- |
| `e2-small` server | $13.45 | $15.76 |
| Public IP address | $3.65 | $3.65 |
| Two 10 GB disks | $2.00 | $2.40 |
| **Total per month** | **About $19** | **About $22** |

Backups, network traffic and stored images are not included and should be small at this size. Google doesn't charge for the uptime checks or alerts described here at present. Staging adds a second small server, which can be stopped when unused.

## App requirements

| ID | Requirement | Covers |
| --- | --- | --- |
| TR80 | Use the current stable Expo SDK when work starts. That is SDK 58 today; SDK 59 is in beta, with a stable release planned for early January. | |
| TR81 | The app only displays the server's view. It may move a tapped card at once, but puts it back if the server refuses. | N6 |
| TR82 | All text is in translation files for `sr-Latn` and `en`. A missing translation fails the build. | A13–A16 |
| TR83 | Every card has a screen reader label, and playable cards differ by position or outline as well as brightness. | A10 |
| TR84 | On returning to the foreground, the app reconnects at once and shows the current game. | N10 |
| TR85 | An app too old for the server shows an "update needed" screen instead of failing. | |
| TR86 | Portrait phone layout first. Tablets run the same layout, scaled. | |

Phones suspend apps in the background, so a player who switches away soon counts as disconnected. Telling them it is their turn would need push notifications, which are not in the requirements and are left out.

## Quality targets

| ID | Target |
| --- | --- |
| TR60 | From receiving a move to sending every connected player's view: under 100 ms for 95% of moves. Network distance adds to this. |
| TR61 | After a player's own connection drops, with network available, they are back in the game within 3 seconds in 95% of cases. After a release, everyone is back within 30 seconds; this is a target to measure, not a known figure. |
| TR62 | Killing the server process mid-game loses no accepted move, and the game resumes. Losing the disk loses at most a few seconds of moves. |
| TR63 | 25 solo games at once for 30 minutes on the launch server without missing TR60. This is an assumed launch size. |

## Testing

| ID | Requirement | Covers |
| --- | --- | --- |
| TR70 | Every worked example in the game requirements is an automated test. | P1–P12, O1–O4 |
| TR71 | Thousands of random full games check that the cards always total 32, scores match the sums in P1–P6, no state is stuck, and all games end after 24 deals. | E1, X6 |
| TR72 | A test inspects every message sent to each player and fails if it contains a card that player should not know. | A8 |
| TR73 | The 1,000-game computer player tests run nightly and before a release, not on every change. | B5, B13 |
| TR74 | Integration tests run the real container and cover a move racing a timer, a resent move, the process killed mid-game, and a restore from backup. | TR13, TR26, TR40, TR48 |
| TR75 | A load test with simulated players checks TR60 and TR63 on a server of the launch size, since a developer's computer hides the processor limit. | |

## Monitoring

- Structured logs with game ID and version, following TR35.
- Alerts for server errors, rejected saves, slow moves, and any X6 "all four passed" error.
- A Google Cloud uptime check from outside, every minute, with an alert to vince's phone or email.
- Alerts for low disk space and low memory.
- A monthly budget alert on the Google Cloud project.
- An alert if the backup copy falls more than 1 minute behind.
- Crash reporting in the app, without names or hands.

## Build order

1. **Rules and computer players**, played from a command line. This proves the scoring, and tests the riskiest number, TR38.
2. **Terraform and server** on staging, with the deployment guide and simulated players. This proves reconnecting, timers, releases and restoring a backup.
3. **App**: create, join, play, reconnect, both languages.
4. **Invitations and store release.**

**Start early:** the domain (Q4), a Google Cloud project with billing, an Apple Developer account and a Google Play account. A personal Google Play account created after November 13, 2023 must run a closed test with at least 12 testers for 14 days in a row before it can apply to publish.

## Out of scope

Matchmaking, accounts and sign-in, friends lists, chat, push notifications, statistics across games, offline play, spectators, payments and a web version.

## Sources

Read on December 31, 2026, some from stored copies.

- Compute Engine: [shared processors](https://docs.cloud.google.com/docs/compute-area/vcpus), [persistent disks](https://docs.cloud.google.com/compute/docs/disks/persistent-disks), [maintenance and restarts](https://docs.cloud.google.com/compute/docs/instances/host-maintenance-overview), [end of container deployment option](https://docs.cloud.google.com/compute/docs/containers/prepare-for-container-agent-shutdown), [monitoring prices](https://cloud.google.com/monitoring/pricing), [IP address prices](https://cloud.google.com/vpc/network-pricing)
- Price tracker: [e2-small](https://gcloud-compute.com/e2-small.html), [e2-medium](https://gcloud-compute.com/e2-medium.html), [e2-standard-2](https://gcloud-compute.com/e2-standard-2.html), [disks](https://gcloud-compute.com/diskpricing.html)
- Caddy: [passing on WebSockets](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)
- Litestream: [configuration](https://litestream.io/reference/config/), [tips and caveats](https://litestream.io/tips/), [Cloud Storage](https://litestream.io/guides/gcs/)
- [Node.js releases](https://nodejs.org/about/releases/)
- Expo: [SDK 58](https://expo.dev/changelog/sdk-58), [SDK 59 beta](https://expo.dev/changelog/sdk-59-beta)
- [App Links and Universal Links](https://firebase.google.com/support/guides/app-links-universal-links)
- [Google Play testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465)
