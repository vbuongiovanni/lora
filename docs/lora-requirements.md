# Lora card game requirements

Dec 31, 2026 · Requested by vince

Lora is a card game for four seats, played here on iOS and Android by one to four people, with computer players in the remaining seats. A game is 24 deals and the lowest total score wins. The default rules are Montenegrin, adjusted to how the project owner plays: six contracts, each chosen once by every player.

⚠️ The starting point for these rules is one detailed source, a 2008 forum post by a player writing from Montenegro. The project owner has since corrected and confirmed much of it. Rules marked Montenegro or Serbia still rest on those sources.

**How to read this:** the Gameplay section is for everyone. The sections after it are for the people who will build and test the app. They call the mini-games "contracts".

## Gameplay

**For reviewers:** this section describes the whole game in plain language, and you can review it without reading anything else. No knowledge of card games is needed. As you read, mark anything that differs from how you play. A short checklist is at the end.

### The basics

- Lora has four players, and each plays alone. There are no teams.
- One to four of them are people. The computer plays the rest.
- People can sit in the same room or be anywhere in the world, on iPhone or Android.
- The deck has 32 cards: 7, 8, 9, 10, Jack, Queen, King and Ace in each of the four suits.
- The **lowest score wins**. Most points are penalties, and scores can go below zero.

### How a game flows

1. Everyone is dealt 8 cards.
2. The player to the dealer's left looks at their cards and picks one of six mini-games.
3. Everyone plays that mini-game, starting with the player who picked it. Turns pass to the left.
4. Scores are added up, and the player to the dealer's left becomes the next dealer.
5. This repeats until every player has picked every mini-game once. That makes 24 rounds.

You can pick each mini-game only once, so part of the skill is saving each one for the right cards.

### How tricks work

Five of the six mini-games use tricks. A trick is one card from each player.

1. The first player puts down any card.
2. Going to the left, each player must play the same suit if they have it. If they don't, they can play anything.
3. The highest card **of the suit that was played first** takes all four cards. Ace is highest and 7 is lowest.
4. Whoever took the trick starts the next one.

**Example:** Ana plays the 10 of hearts and Boris plays the King of hearts. Ceca has no hearts and plays the Ace of spades. Dejan plays the 7 of hearts. Boris takes the trick, because the Ace of spades is the wrong suit.

### The six mini-games

| Mini-game | What you try to do | How it scores |
| --- | --- | --- |
| **Plus** | Take tricks | Each trick takes 1 point off your score. Taking none leaves your score unchanged. |
| **Minus** | Avoid tricks | Each trick costs 1 point. Taking none leaves your score unchanged. |
| **Kupe** (hearts) | Avoid hearts, or take all eight | Each heart costs 1 point. Taking all eight takes 8 off your score. |
| **Dame** (Queens) | Avoid Queens | Each Queen costs 2 points. |
| **Kralj kupa i zadnja ruka** (King of Hearts and last trick) | Avoid both | The King of hearts costs 4 and the last trick costs 4. Taking both costs 8. |
| **Lora** (the column game) | Get rid of all your cards first | See below. |

### The Lora mini-game

One of the mini-games has the same name as the whole game. It has no tricks. Players build four columns on the table, one per suit.

1. The first player puts down any card. Every column must now start with that same rank.
2. On your turn, add the next card up to a column, or start a new column. After Ace comes 7.
3. If you can't play, you pass and get 1 penalty point. If you can play, you must.
4. The round ends as soon as someone runs out of cards.

**Example:** Ana starts with the 10 of clubs. Every column now runs 10, Jack, Queen, King, Ace, 7, 8, 9. Boris can play the Jack of clubs or any other 10. If he has none of those, he passes and gets 1 point.

| When the round ends | Score |
| --- | --- |
| You ran out of cards with no penalty points | 8 off your score |
| You ran out of cards but still have penalty points | 0, so your score doesn't change |
| You still have cards | Your penalty points, plus 1 for each card left |

### Winning

After 24 rounds, the lowest total wins. If players tie for the lowest, they all win.

### Optional rules

Some groups play with extra rules. The person who creates a game can turn each one on or off before it starts, and everyone who joins can see which are on. All of them start off.

| Optional rule | What it changes |
| --- | --- |
| **Plus penalty** | Taking no tricks in Plus costs 8. |
| **Minus bonus** | Taking no tricks in Minus takes 8 off your score. |
| **King in the last trick** | Taking the King of hearts in the last trick costs 16 instead of 8. |
| **Rule of 50** | A total of exactly 50 after a round goes back to 0. |

### Playing with other people

- Everyone uses their own device, even in the same room, so nobody sees anyone else's cards.
- Everyone needs an internet connection.
- One person starts a game and gets a short join code. Friends type in the code, or open an invitation, to join.
- You play only with people you invite. There is no play with strangers for now.
- You have 30 seconds for each turn. If time runs out, the computer plays one card for you. You have 120 seconds to pick a mini-game, and then the computer picks for you. The person who creates the game can change both times.
- On your turn, the cards you can play are highlighted and the rest are darkened.
- The app is in Serbian and English.
- All computer players are equally good. Each tries to get its best score for the whole round, not just the current trick. It remembers which cards have been played in the round, and forgets them when the round ends.
- If you lose your connection, the computer plays a card for you each time your turn runs out. After 9 minutes, it takes over your seat until you return. The person who creates the game can change that time too. You keep your score.
- Computer players are clearly labeled, and they can't see anyone's cards but their own.

### Reviewer checklist

The project owner has already confirmed the mini-games, their names and scores, the direction of play and what happens in a tie.

- [ ] Is anything above unclear, or different from how you play?
- [ ] Does everything under "Playing with other people" suit you, such as the time limits?

## Confirmed by the project owner

- The app runs on iOS and Android, and players on either can share a game.
- One to four people play. The game’s algorithm plays every other seat.
- People can play in the same room or anywhere in the world.
- The rules follow the variants commonly played in Montenegro.
- The Jack of Clubs contract is left out.
- In Plus and Minus, a player who takes no tricks scores 0. The post's 8-point penalty and bonus are optional rules.
- The 16 points for the King of Hearts in the last trick, and the rule of 50, are optional rules.
- In the Lora contract, going out with no points scores −8, and going out with points scores 0.
- In the Lora contract, each pass and each card left costs 1. Completing a column has no effect on points.
- The player to the dealer's left chooses the contract, and turns pass to the left (clockwise).
- Every optional rule starts off.
- Players tied for the lowest total all win.
- The 16-point starting-rank finish in the post is left out.
- The column-building contract is called Lora. The Montenegrin post calls it Slagalica.
- Every person uses their own device, including in the same room.
- An internet connection is required.
- People join by invitation or with a join code, similar to Jackbox. Play with strangers is left out for now.
- The app is offered in Serbian, in the Latin alphabet, and English.
- Each heart costs 1, taking all eight takes 8 off, and each Queen costs 2.
- Scores have no upper or lower limit.
- Computer players have one difficulty level. They play for the best score over the whole deal, not just the current trick. They remember cards played earlier in the same deal, but nothing from earlier deals.
- On a player's turn, playable cards are highlighted and unplayable cards are darkened.
- The turn limit before the computer plays for someone is configurable, and starts at 30 seconds. The person who creates the game sets it.
- Choosing a contract has a separate configurable limit that starts at 120 seconds.
- A computer player takes over a disconnected person's seat after a configurable time that starts at 540 seconds.

## Open questions

None. Every rule question so far has been answered by the project owner.

## Variants and recommended defaults

The owner's rules come first, then the Montenegrin post. Serbian rules fill the remaining gaps, because they are the closest well-documented version. The Serbian column combines [Pagat](https://www.pagat.com/compendium/lora.html) and [Igrajmo](https://lora.igrajmo.online/pravila.html).

| ID | Rule | Montenegrin post | Serbian sources | Recommended default |
| --- | --- | --- | --- | --- |
| V1 | Contracts | Six, 24 deals | Seven, 28 deals; adds Jack of Clubs for +8 | Montenegrin; leaving out Jack of Clubs is confirmed by the owner |
| V2 | Who picks | Player to the dealer’s right, each contract once | Fixed order (Pagat) or player’s choice (Igrajmo) | Player to the dealer's left, each contract once (owner) |
| V3 | Taking no tricks | +8 in Plus, −8 in Minus | No special score | No special score (owner); the post's version is options O1 and O2 |
| V4 | K♥ in the last trick | +16 | +8 | +8; the post's +16 is option O3 (owner) |
| V5 | Cost of a pass | +1 | Free (Pagat) or +1 (Igrajmo) | Montenegrin |
| V6 | Going out in the Lora contract | −8 with no points; −16 on the starting rank; no bonus with points | −8; Igrajmo removes it after any pass | −8 with no points, 0 with points (owner); −16 left out (owner) |
| V7 | Closing a column | Removes one point | No effect | No effect; the post's rule is left out (owner) |
| V8 | Total of exactly 50 | Goes back to 0 | No such rule | No reset; the post's rule is option O4 (owner) |
| V9 | Hiding a playable card in the Lora contract | +10 | Not allowed | Not allowed; the app blocks it, so the penalty is never needed |
| V10 | Direction and first lead | Not stated | Counterclockwise; player to the dealer’s right leads | Clockwise (owner); the player who chose the contract leads |
| V11 | Dealer after each deal | Not stated | Moves right when players choose contracts | Moves left, to match the direction of play |
| V12 | Ending a trick deal early | Not stated | Igrajmo stops once all penalty cards are taken | Stop early; scores cannot change |

Croatian Lora has eight contracts and opposite score signs (Pagat). It is left out of this version, as is three-player Lora, because computer players always fill the four seats.

## Game rule requirements

Each requirement can be checked as pass or fail. The Basis column says where it comes from:

- **Montenegro**: the Montenegrin post.
- **Serbia**: Serbian sources, used where the post is silent.
- **Owner**: stated or accepted by the project owner.
- **Derived**: follows from other rules.

### Setup and deal

| ID | Requirement | Basis |
| --- | --- | --- |
| S1 | Every game has exactly four seats, each scored separately. | Montenegro |
| S2 | The deck has 32 unique cards: ranks 7 to Ace in clubs, diamonds, hearts and spades. | Montenegro |
| S3 | In trick contracts, ranks run from high to low: A, K, Q, J, 10, 9, 8, 7. There is no trump suit. | Montenegro; no trump from Serbia |
| S4 | The first dealer is chosen at random. The post has players agree on one. | Owner |
| S5 | Before every deal the full deck is shuffled at random, and each player receives 8 cards. | Serbia |
| S6 | Turns pass clockwise, to the player on the left. | Owner |
| S7 | After every deal, the player to the dealer's left becomes dealer. | Derived |
| S8 | All totals start at 0. | Derived |

### Contract selection

| ID | Requirement | Basis |
| --- | --- | --- |
| C1 | The six contracts are Plus, Minus, Kupe, Dame, Kralj kupa i zadnja ruka, and Lora. | Montenegro; the name Lora from the owner |
| C2 | The player to the dealer's left chooses the contract, after seeing their own cards and before any card is played. | Owner |
| C3 | Each player chooses each contract exactly once per game. Used contracts cannot be selected. | Montenegro |
| C4 | A player with one contract left is given it automatically. | Derived |
| C5 | The player who chose the contract plays the first card. | Serbia (V10) |
| C6 | All players see the chosen contract before the first card is played, and can see which contracts each player has left. | Owner |

### Legal moves in trick contracts

| ID | Requirement | Basis |
| --- | --- | --- |
| T1 | The leader of a trick may play any card, including a heart or a penalty card. | Serbia |
| T2 | Every other player must play a card of the suit led if they hold one. | Serbia |
| T3 | A player with no card of the suit led may play any card. | Serbia |
| T4 | No player is required to beat the cards already played. | Serbia |
| T5 | The highest card of the suit led wins the trick. Cards of other suits never win. | Serbia |
| T6 | The winner of a trick leads the next one. | Serbia |
| T7 | Plus, Minus, and Kralj kupa i zadnja ruka always run for all eight tricks. | Derived |
| T8 | Kupe ends after the trick in which the eighth heart is taken, and Dame after the fourth Queen. | Serbia (V12) |

### Legal moves in the Lora contract

| ID | Requirement | Basis |
| --- | --- | --- |
| L1 | The first player must play a card and may choose any card. Its rank is the starting rank for all four suits. | Montenegro |
| L2 | A suit is opened only by its card of the starting rank. | Serbia |
| L3 | An open column is extended only by the next rank up. The order is 7, 8, 9, 10, J, Q, K, A, then 7 again. | Montenegro |
| L4 | A column is complete at eight cards and accepts no more. Completing it has no effect on points. | Montenegro |
| L5 | On each turn a player plays exactly one card or passes. | Serbia |
| L6 | A player who has a playable card must play one, and may choose which. | Serbia (V9) |
| L7 | A player with no playable card passes and gains one point. | Montenegro |
| L8 | The deal ends as soon as one player has no cards left. | Montenegro |

### Scoring

| ID | Requirement | Basis |
| --- | --- | --- |
| P1 | Plus: −1 per trick taken. A player who takes none scores 0. The scores sum to −8 unless O1 is on. | Montenegro; no-trick score from the owner |
| P2 | Minus: +1 per trick taken. A player who takes none scores 0. The scores sum to +8 unless O2 is on. | Montenegro; no-trick score from the owner |
| P3 | Kupe: +1 per heart taken. The scores sum to +8 unless P4 applies. | Owner |
| P4 | Kupe: a player who takes all eight hearts scores −8 instead, and the others score 0. | Owner; others' 0 is derived |
| P5 | Dame: +2 per Queen taken, with no bonus for all four. The scores sum to +8. | Owner; no bonus from Montenegro |
| P6 | Kralj kupa i zadnja ruka: +4 for taking the K♥ and +4 for winning the last trick. One player may score both. The scores sum to +8 unless O3 applies. | Montenegro |
| P7 | Kralj kupa i zadnja ruka: a player who takes the K♥ in the last trick scores +8 in total, unless O3 is on. | Derived |
| P8 | Lora contract: a player who goes out with no points scores −8. | Owner |
| P9 | Lora contract: a player who goes out with one or more points scores 0. | Owner |
| P10 | Lora contract: every other player scores their points plus 1 per card left in hand. | Owner |
| P11 | After each deal, its scores are added to the totals. | Montenegro |
| P12 | Deal scores and totals have no upper or lower limit. No total ends the game early or removes a player. | Owner; no early end is derived |

### Rule options

| ID | Requirement | Basis |
| --- | --- | --- |
| O1 | Plus penalty: when on, a player who takes no tricks in Plus scores +8 instead of 0. | Owner |
| O2 | Minus bonus: when on, a player who takes no tricks in Minus scores −8 instead of 0. | Owner |
| O3 | King in the last trick: when on, a player who takes the K♥ in the last trick scores +16 instead of +8. | Owner |
| O4 | Rule of 50: when on, a total of exactly 50 after any deal becomes 0. Totals above 50 do not change. | Owner |
| O5 | Each option can be turned on or off separately, and any combination is valid. | Derived |
| O6 | All options start off. | Owner |
| O7 | Only the person who creates the game can change options, and only before the first deal. | Owner |
| O8 | Everyone who has joined sees which options are on, before and during the game. | Owner |

### End of game

| ID | Requirement | Basis |
| --- | --- | --- |
| E1 | The game ends after 24 deals. | Montenegro |
| E2 | The player with the lowest total wins. | Montenegro |
| E3 | Players tied on the lowest total all win. The final screen names each of them as a winner. | Owner |
| E4 | The final screen ranks all four players and shows the score of every deal. | Owner |

### Edge cases

| ID | Case | Required behavior | Basis |
| --- | --- | --- | --- |
| X1 | One player takes all eight tricks in Plus | They score −8 and each other player scores 0, or +8 each with O1 on. | Derived |
| X2 | One player takes all eight tricks in Minus | They score +8 and each other player scores 0, or −8 each with O2 on. | Derived |
| X3 | With O3 on, a player takes the K♥ early and also wins the last trick | They score +8, not +16. | Derived |
| X4 | One player takes seven hearts and another takes one | They score +7 and +1. | Derived |
| X5 | A penalty card is discarded on another suit | It counts against the winner of the trick, not the player who discarded it. | Derived |
| X6 | All four players pass in a row | This cannot happen, because the next card of an unfinished column is always in someone’s hand. Treat it as a software error. | Derived |
| X7 | With O4 on, a total reaches 50 on the final deal | It becomes 0 before the winner is decided. | Derived |
| X8 | A player tries an illegal card | The move is refused, the game does not change, and the reason is shown. | Owner |

## App requirements

### Platforms and players

| ID | Requirement | Basis |
| --- | --- | --- |
| A1 | The app runs on iOS and Android with the same rules and features. | Owner |
| A2 | Any mix of iOS and Android players can share one game. | Owner |
| A3 | A game starts with one, two, three or four people. | Owner |
| A4 | Computer players fill every seat not taken by a person when the game starts. | Owner |
| A5 | Every game needs an internet connection, including one person against three computer players. Without a connection, the app says so and does not start a game. | Owner |
| A6 | The person who creates a game can start it at any time, without waiting for all seats to fill. | Owner |
| A7 | A player sees only their own hand, the cards on the table, the number of cards in other hands, and the scores. | Owner |
| A8 | A player's device never receives the cards in other hands, so they cannot be read by tampering with the app. | Owner |
| A9 | On a player's turn, every card they may legally play is highlighted and every other card in their hand is darkened. | Owner |
| A10 | Darkened cards stay readable, and the difference does not rely on color alone. | Owner |
| A11 | Tapping a darkened card does not play it, and shows why it cannot be played. | Owner |
| A12 | When it is not a player's turn, no card is highlighted or darkened. | Owner |
| A13 | All text in the app is available in Serbian and English. | Owner |
| A14 | Serbian text uses the Latin alphabet. | Owner |
| A15 | The app starts in the phone's language if that is Serbian or English, and otherwise in English. Each player can change it in settings. | Owner |
| A16 | Players in one game can each use a different language. | Owner |

### Same room and remote play

| ID | Requirement | Basis |
| --- | --- | --- |
| N1 | People in the same room can play one game together. | Owner |
| N2 | People in different countries can play one game together. | Owner |
| N3 | One game can mix people in the same room with people elsewhere. | Owner |
| N4 | Each person plays on their own device, including in the same room. Two people cannot share one device in a game. | Owner |
| N5 | The person who creates a game gets a join code. Anyone who enters it in the app joins that game. | Owner |
| N6 | All devices show the same cards on the table, turn, contract and scores. | Derived |
| N7 | Each turn has a time limit, set by the person who creates the game before it starts. The default is 30 seconds. | Owner |
| N8 | When the turn limit runs out, the computer plays one legal move for that person, who keeps their seat. This also applies while they are disconnected, until N9 takes effect. | Owner; while disconnected is derived |
| N9 | If a person stays disconnected for longer than the takeover time, a computer player takes over. The person gets the seat and score back when they return. The person who creates the game sets the takeover time before it starts. The default is 540 seconds (9 minutes). | Owner |
| N10 | Closing and reopening the app returns the person to a game in progress. | Owner |
| N11 | The person who creates a game can also send an invitation that opens the game directly, without typing the code. | Owner |
| N12 | There is no way to find, or be matched with, a game without an invitation or code. | Owner |
| N13 | Join codes are four letters, ignore upper and lower case, and are unique among open games. | Owner |
| N14 | A code stops accepting new people once the game starts or four people have joined. A person returning to their own seat can still use it. | Owner |
| N15 | A wrong, expired or full code shows a message saying which it is, and the person can try again. | Owner |
| N16 | Before the game starts, everyone who has joined sees who else is in, and which seats the computer will play. | Owner |
| N17 | Choosing a contract has its own time limit, set by the person who creates the game before it starts. The default is 120 seconds. | Owner |
| N18 | When the contract limit runs out, the computer chooses one of that person's unused contracts for them. | Owner |

### Computer players

| ID | Requirement | Basis |
| --- | --- | --- |
| B1 | Computer players follow every rule that people do, including choosing contracts. | Derived |
| B2 | A computer player decides using only its own hand, the current contract, the cards on the table, the cards already played in the same deal, the number of cards in each hand, and each player's points so far in the deal. It does not use anything from earlier deals. | Owner |
| B3 | Computer players are clearly labeled. | Owner |
| B4 | A computer player takes between 1 and 3 seconds per move, so people can follow the play. | Owner |
| B5 | Over 1,000 games against three opponents that pick random legal moves, a computer player has the lowest average score of the four. | Owner |
| B6 | There is one difficulty level, with no setting to change it. | Owner |
| B7 | On each turn, it plays the legal card that gives it the lowest expected score for the whole deal, not for the current trick alone. | Owner |
| B8 | It may take a trick it could avoid, or lose one it could win, when that lowers its expected score for the deal. | Derived |
| B9 | It estimates the expected score by assuming the cards it has not seen in this deal are spread at random among the other players. | Owner |
| B10 | In Kupe, it tries to take all eight hearts when that gives a lower expected score than avoiding them. | Derived |
| B11 | When choosing a contract, it picks the unused one with the lowest expected score for its hand. | Owner |
| B12 | When several cards or contracts have the same expected score, it picks one of them at random. | Owner |
| B13 | Over 1,000 games, one computer player has a lower average score than three opponents that only minimize their points in the current trick. | Owner |

## Worked examples

These results should come out exactly as shown with all options off. Players A, B, C and D sit in turn order.

| Situation | A | B | C | D | Rules |
| --- | --- | --- | --- | --- | --- |
| Plus: tricks taken 3, 0, 4, 1 | −3 | 0 | −4 | −1 | P1 |
| Minus: tricks taken 3, 0, 4, 1 | +3 | 0 | +4 | +1 | P2 |
| Kupe: C takes all eight | 0 | 0 | −8 | 0 | P4 |
| Dame: B takes three, D takes one | 0 | +6 | 0 | +2 | P5 |
| A takes the K♥ in trick 3, B wins the last trick | +4 | +4 | 0 | 0 | P6 |
| D takes the K♥ in the last trick | 0 | 0 | 0 | +8 | P7 |
| Lora contract: A goes out without passing; B has 2 cards and 3 passes; C has 4 cards and no passes; D has 1 card and 2 passes | −8 | +5 | +4 | +3 | P8, P10 |
| Same, but A passed once | 0 | +5 | +4 | +3 | P9 |
| Totals 44, 47, 10, −3 before a deal that scores +6, +5, 0, −3 | 50 | 52 | 10 | −6 | P11, P12 |

With an option on:

| Option on | Situation | A | B | C | D |
| --- | --- | --- | --- | --- | --- |
| O1 | Plus: tricks taken 3, 0, 4, 1 | −3 | +8 | −4 | −1 |
| O2 | Minus: tricks taken 3, 0, 4, 1 | +3 | −8 | +4 | +1 |
| O3 | D takes the K♥ in the last trick | 0 | 0 | 0 | +16 |
| O4 | Totals 44, 47, 10, −3 before a deal that scores +6, +5, 0, −3 | 0 | 52 | 10 | −6 |

**Trick example.** A leads the 10♥. B plays the K♥, C has no hearts and plays the A♠, and D plays the 7♥. B wins, because the A♠ is not in the suit led. B leads next (T3, T5, T6).

**Lora contract example.** A starts with the Q♦, so every column runs Q, K, A, 7, 8, 9, 10, J. B may play only the K♦, Q♣, Q♥ or Q♠. If B holds none of these, B passes and gains one point (L2, L3, L7).

## Sources

All pages were read on December 31, 2026, some from stored copies.

- [Elite Madzone forum: Lorum](https://www.elitemadzone.org/t58676-1-Kartaska-igra-Lorum). The post by Vlakash (June 5, 2008) describes Lora as played in Montenegro and is the basis for the default rules. Other posters in the thread describe versions from Novi Sad and Doboj.
- [Pagat: Lora / Lórum](https://www.pagat.com/compendium/lora.html). The most complete reference for Serbian and Croatian rules. It does not describe a Montenegrin version.
- [Igrajmo: Lora rules](https://lora.igrajmo.online/pravila.html). A Serbian-language site where people play Lora online.

These were also read, and none describes Montenegrin rules: [MyCity forum](https://www.mycity.rs/Drustvene-igre/Lore.html), [Igre sa kartama](https://igresakartama.com/lora/), [Legalbet](https://legalbet.rs/kazino-skola/lora-kompletna-pravila-za-popularnu-kartasku-igru/), [Igre Games](https://igre.games/en/lora-lore-lorum-kartaska-igra/) and [Gamerules.com](https://gamerules.com/rules/lora/).
