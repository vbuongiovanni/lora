# Decisions

Answers from vince on Dec 31, 2026. Where this file and the two requirement docs differ, this file wins.

| # | Decision |
| --- | --- |
| Q1 | A game pauses when every person has disconnected, and expires after 7 days without activity. This overrides N8 and N9 for that case (TR30). |
| Q2 | A player types a name on first launch, 1 to 16 characters, changeable in settings. |
| Q3 | Computer players use what the current deal reveals: a suit a player failed to follow, and in the Lora contract, that a player who passed held none of the cards playable at that moment. Nothing carries over between deals. |
| Q4 | Domain: to be chosen before staging. |
| Q5 | Server size and region are the developer's choice, kept very frugal. Working choice: `e2-small` in Belgium, checked against the measured cost of a computer move. |
| Q6 | Approved dependencies: TypeScript, Vitest, Node types, `ws`, `zod`, Expo and its standard modules. Anything else needs asking. |
| Q7 | Leaving mid-game gives the seat to a computer player at once; the person can return to it. If the creator leaves the lobby, the next person who joined becomes the creator. |
| Q8 | The developer designs the screens and cards: clean and simple. |
| Q9 | "Play again" with the same group is left out of the first version. |

## Assumptions, stated to vince and not objected to

- Seats follow join order, and computer players fill the rest.
- Limits: turn 10 to 120 seconds, contract choice 30 to 300 seconds, takeover 1 to 30 minutes.
- Contract names stay Serbian in both languages, with an English explanation.

## Server choices made while building

- A person who reconnects during their own turn gets at least 10 seconds (TR30), but at most three times per turn, so nobody can stall a game. Someone who leaves on purpose and returns keeps the time they had, and at least 10 seconds; if they leave again in the same turn, the computer plays at once and the 10 seconds are not given again.
- A person can be in one unfinished game at a time. A game they left on purpose does not count, and they can still return to it.
- One server allows 150 games in play and 1,000 connections, and 20 games and 40 connections per network address. All four are settings.

## Hosting choices

- The database disk is `pd-balanced`, about $0.60 a month more than the cheapest. A 10 GB `pd-standard` disk sustains about 15 writes a second, and every move is a write.
- One Google Cloud project per environment. Staging can be stopped when unused.
- IPv4 only for now, which also keeps large IPv6 ranges from being used to guess join codes.

## Notes on the requirements

- Some worked examples cannot arise in real play (in the Lora one, A has had 8 turns and C only 4). They are valid scoring cases, so they are tested directly against the scoring functions.
