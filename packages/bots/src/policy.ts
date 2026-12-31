// The quick strategy every seat follows inside a playout (TR36). It reads only the hand of the seat
// to play and what is on the table or already played, never another hand.
import { ACE_OF_HEARTS_BIT, HEARTS, HIGH, KING_OF_HEARTS_BIT, LOW, lowestCard, POP, QUEENS } from './bits.ts';
import { DAME, KRALJ, KUPE, LORA, PLUS, type Sim } from './engine.ts';

const QUEEN_BIT = 1 << 5;
const KING_BIT = 1 << 6;
const HEARTS_SUIT = 2;

/**
 * Chooses among `legal` (not empty) for the seat to play. `shooter` is a seat trying to take all
 * eight hearts in Kupe, or -1.
 */
export function policyCard(sim: Sim, legal: number, shooter: number): number {
  if ((legal & (legal - 1)) === 0) return lowestCard(legal);
  if (sim.contract === LORA) return loraCard(sim, legal);
  if (sim.contract === PLUS) return plusCard(sim, legal);
  // The others do not spend points to stop it: each only minimises its own score (B7).
  if (sim.turn === shooter && sim.contract === KUPE && stillAllHearts(sim, shooter)) return shootCard(sim, legal);
  return avoidCard(sim, legal);
}

function stillAllHearts(sim: Sim, seat: number): boolean {
  return (
    sim.hearts[(seat + 1) & 3] === 0 && sim.hearts[(seat + 2) & 3] === 0 && sim.hearts[(seat + 3) & 3] === 0
  );
}

/** Cards in other hands, which the seat to play cannot tell apart. */
function outstanding(sim: Sim): number {
  return ~(sim.played | sim.hands[sim.turn]!);
}

// Minus, Kupe, Dame, Kralj kupa: take as little as possible.

function avoidCard(sim: Sim, legal: number): number {
  const led = sim.ledSuit;
  if (sim.trickCount > 0) {
    const follow = (legal >>> (led << 3)) & 255;
    if (follow !== 0) return (led << 3) + avoidFollow(sim, follow);
    return discard(sim, legal);
  }
  return avoidLead(sim, legal);
}

/** Ranks of `suit` that cost points to whoever takes them. */
function penaltyRanks(contract: number, suit: number): number {
  if (contract === KUPE) return suit === HEARTS_SUIT ? 255 : 0;
  if (contract === DAME) return QUEEN_BIT;
  if (contract === KRALJ) return suit === HEARTS_SUIT ? KING_BIT : 0;
  return 0;
}

function trickCosts(sim: Sim): boolean {
  if (sim.contract === KUPE) return (sim.trickMask & HEARTS) !== 0;
  if (sim.contract === DAME) return (sim.trickMask & QUEENS) !== 0;
  if (sim.contract === KRALJ) return (sim.trickMask & KING_OF_HEARTS_BIT) !== 0 || sim.tricksDone === 7;
  return true;
}

function avoidFollow(sim: Sim, follow: number): number {
  const contract = sim.contract;
  const winning = sim.best & 7;
  const under = follow & ((1 << winning) - 1);
  const penalty = penaltyRanks(contract, sim.ledSuit);
  const last = sim.trickCount === 3;
  if (under !== 0) {
    // Hand the Queen or the King of hearts to whoever is winning.
    if (contract === DAME && (under & QUEEN_BIT) !== 0) return 5;
    if (contract === KRALJ && (under & penalty) !== 0) return 6;
    // Last to a free trick: it can be worth taking it to get rid of a high card.
    const over = follow & ~under & ~penalty;
    if (last && over !== 0 && contract !== KUPE && sim.tricksDone < 4 && !trickCosts(sim)) {
      const high = HIGH[over]!;
      const suitOut = (outstanding(sim) >>> (sim.ledSuit << 3)) & 255;
      if (high >= 6 && POP[suitOut & ((1 << high) - 1)]! >= 3) return high;
    }
    return HIGH[under]!;
  }
  const safe = (follow & ~penalty) !== 0 ? follow & ~penalty : follow;
  return last ? HIGH[safe]! : LOW[safe]!;
}

/** Throws away the card most likely to cause trouble later. */
function discard(sim: Sim, legal: number): number {
  const contract = sim.contract;
  if (contract === DAME) {
    const queens = legal & QUEENS;
    if (queens !== 0) return lowestCard(queens);
  } else if (contract === KRALJ) {
    if ((legal & KING_OF_HEARTS_BIT) !== 0) return 22;
    if ((legal & ACE_OF_HEARTS_BIT) !== 0 && (sim.played & KING_OF_HEARTS_BIT) === 0) return 23;
  } else if (contract === KUPE) {
    const hearts = (legal & HEARTS) >>> 16;
    if (hearts !== 0) return 16 + HIGH[hearts]!;
  }
  const out = outstanding(sim);
  let choice = -1;
  let worst = -1000;
  for (let suit = 0; suit < 4; suit++) {
    const mine = (legal >>> (suit << 3)) & 255;
    if (mine === 0) continue;
    const high = HIGH[mine]!;
    const others = (out >>> (suit << 3)) & 255;
    const lower = POP[others & ((1 << high) - 1)]!;
    // High cards with many below them, in short suits, are the ones that get caught.
    let danger = 4 * lower - 2 * POP[others >>> (high + 1)]! + high - POP[mine]!;
    if (contract === DAME && (others & QUEEN_BIT) !== 0 && high > 5) danger += 6;
    if (danger > worst) {
      worst = danger;
      choice = (suit << 3) + high;
    }
  }
  return choice;
}

/** Leads the card most likely to be beaten. */
function avoidLead(sim: Sim, legal: number): number {
  const contract = sim.contract;
  const out = outstanding(sim);
  let choice = -1;
  let least = 1000;
  for (let suit = 0; suit < 4; suit++) {
    const mine = (legal >>> (suit << 3)) & 255;
    if (mine === 0) continue;
    const low = LOW[mine]!;
    const others = (out >>> (suit << 3)) & 255;
    const lower = POP[others & ((1 << low) - 1)]!;
    const higher = POP[others >>> (low + 1)]!;
    // With nothing higher out the lead takes the trick for certain.
    let risk = higher === 0 ? 60 + lower : 6 * lower - 4 * higher + low + POP[mine]!;
    if (contract === DAME) {
      if (low === 5) risk += 40;
      else if (low > 5 && (others & QUEEN_BIT) !== 0) risk += 12;
    } else if (contract === KRALJ && suit === HEARTS_SUIT && (sim.played & KING_OF_HEARTS_BIT) === 0) {
      if (low >= 6) risk += 40;
    }
    if (risk < least) {
      least = risk;
      choice = (suit << 3) + low;
    }
  }
  return choice;
}

// Plus: take as many tricks as possible.

function plusCard(sim: Sim, legal: number): number {
  const out = outstanding(sim);
  if (sim.trickCount > 0) {
    const led = sim.ledSuit;
    const follow = (legal >>> (led << 3)) & 255;
    if (follow !== 0) {
      const over = follow & ~((2 << (sim.best & 7)) - 1);
      if (over === 0) return (led << 3) + LOW[follow]!;
      if (sim.trickCount === 3) return (led << 3) + LOW[over]!;
      return (led << 3) + HIGH[over]!;
    }
    // Nothing can win: throw the card with the least chance of ever winning.
    let choice = -1;
    let worst = -1000;
    for (let suit = 0; suit < 4; suit++) {
      const mine = (legal >>> (suit << 3)) & 255;
      if (mine === 0) continue;
      const low = LOW[mine]!;
      const others = (out >>> (suit << 3)) & 255;
      const beatenBy = 4 * POP[others >>> (low + 1)]! - low - POP[mine]!;
      if (beatenBy > worst) {
        worst = beatenBy;
        choice = (suit << 3) + low;
      }
    }
    return choice;
  }

  // Cash certain winners, longest suit first; otherwise give up a low card from the longest suit.
  let winner = -1;
  let winnerLength = -1;
  let long = -1;
  let longScore = -1000;
  for (let suit = 0; suit < 4; suit++) {
    const mine = (legal >>> (suit << 3)) & 255;
    if (mine === 0) continue;
    const high = HIGH[mine]!;
    const others = (out >>> (suit << 3)) & 255;
    const length = POP[mine]!;
    if (others >>> (high + 1) === 0 && length > winnerLength) {
      winner = (suit << 3) + high;
      winnerLength = length;
    }
    const score = 8 * length + high - POP[others]!;
    if (score > longScore) {
      longScore = score;
      long = (suit << 3) + LOW[mine]!;
    }
  }
  return winner >= 0 ? winner : long;
}

// Kupe, taking all eight hearts.

function shootCard(sim: Sim, legal: number): number {
  const out = outstanding(sim);
  if (sim.trickCount > 0) {
    const led = sim.ledSuit;
    const follow = (legal >>> (led << 3)) & 255;
    if (follow !== 0) {
      const over = follow & ~((2 << (sim.best & 7)) - 1);
      if (over === 0) return (led << 3) + LOW[follow]!;
      // Last to play takes it cheaply; earlier, the highest card holds it.
      return (led << 3) + (sim.trickCount === 3 ? LOW[over]! : HIGH[over]!);
    }
    // Keep every heart and throw the least useful other card.
    const spare = legal & ~HEARTS;
    if (spare === 0) return lowestCard(legal);
    let choice = -1;
    let worst = -1000;
    for (let suit = 0; suit < 4; suit++) {
      const mine = (spare >>> (suit << 3)) & 255;
      if (mine === 0) continue;
      const low = LOW[mine]!;
      const beatenBy = 4 * POP[((out >>> (suit << 3)) & 255) >>> (low + 1)]! - low;
      if (beatenBy > worst) {
        worst = beatenBy;
        choice = (suit << 3) + low;
      }
    }
    return choice;
  }

  // Lead certain winners, hearts first; otherwise the highest card of the longest suit.
  let winner = -1;
  let long = -1;
  let longScore = -1;
  for (let step = 0; step < 4; step++) {
    const suit = (HEARTS_SUIT + step) & 3;
    const mine = (legal >>> (suit << 3)) & 255;
    if (mine === 0) continue;
    const high = HIGH[mine]!;
    if (winner < 0 && ((out >>> (suit << 3)) & 255) >>> (high + 1) === 0) winner = (suit << 3) + high;
    const score = 8 * POP[mine]! + high;
    if (score > longScore) {
      longScore = score;
      long = (suit << 3) + high;
    }
  }
  return winner >= 0 ? winner : long;
}

// Lora: go out first and leave the others unable to play.

function rotateToStart(ranks: number, start: number): number {
  return ((ranks >>> start) | (ranks << (8 - start))) & 255;
}

function loraCard(sim: Sim, legal: number): number {
  if (sim.startRank < 0) return loraOpening(sim, legal);
  const hand = sim.hands[sim.turn]!;
  const start = sim.startRank;
  let choice = -1;
  let best = -1000;
  for (let suit = 0; suit < 4; suit++) {
    const ranks = (legal >>> (suit << 3)) & 255;
    if (ranks === 0) continue;
    // One card per column is playable at a time.
    const card = (suit << 3) + LOW[ranks]!;
    const value = loraValue((hand >>> (suit << 3)) & 255, start, sim.columns[suit]!);
    if (value > best) {
      best = value;
      choice = card;
    }
  }
  return choice;
}

/** How much it helps to play the card `position` steps up a column, given this hand's suit. */
function loraValue(ranks: number, start: number, position: number): number {
  const later = rotateToStart(ranks, start) >>> (position + 1);
  // Holding nothing further up, keep it back: playing it only helps the others. A nearly full
  // column helps them least.
  if (later === 0) return position - 20;
  // Play first what leads to a card far up the column, which others must help to reach. A card
  // followed directly by our own can wait.
  const gap = LOW[later]!;
  return 4 * HIGH[later]! + 3 * POP[later]! + (gap > 0 ? 6 + gap : 0);
}

/** The first card sets every column's starting rank: pick the one that lets this hand finish soonest. */
function loraOpening(sim: Sim, legal: number): number {
  const hand = sim.hands[sim.turn]!;
  let choice = -1;
  let best = -1000;
  for (let rest = legal; rest !== 0; rest &= rest - 1) {
    const card = lowestCard(rest);
    const start = card & 7;
    let value = loraValue((hand >>> (card & 24)) & 255, start, 0) / 4;
    for (let suit = 0; suit < 4; suit++) {
      const turned = rotateToStart((hand >>> (suit << 3)) & 255, start);
      // Cards high up the column wait longest; cards at the start can be played at once.
      if (turned !== 0) value -= HIGH[turned]!;
      value += 2 * (turned & 1);
    }
    if (value > best) {
      best = value;
      choice = card;
    }
  }
  return choice;
}
