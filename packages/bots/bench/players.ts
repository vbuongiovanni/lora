// The players the computer player is measured against.
//
// random: a random legal card, and a random unused contract (B5).
//
// greedy (B13): plays only to keep this trick's points as low as possible. A card that cannot win the
// trick as it stands costs 0. A card that would be winning costs the trick's points (in Plus, gains
// them), weighted, unless it is last to play, by how likely it is to stay the winner: fewer unseen
// higher cards means more likely. Equal cards are picked between at random, including every discard.
// In the Lora contract there is no trick: a turn's points are settled before the card is picked (a
// pass costs 1, any playable card 0), so every legal card is equal and it picks at random. At
// contract choice there is no current trick either, so it picks a random unused contract.
//
// quick: the strategy the computer player uses inside its playouts, with no search, and a random
// contract. A stronger yardstick than the two above, for choosing the number of samples.
import { legalMoves, suitOf, type Card, type Contract, type RandomInt, type SeatView } from '@lora/rules';
import { chooseCard, chooseContract, contractInput, playInput, type BotConfig } from '../src/index.ts';
import { Sim } from '../src/engine.ts';
import { loadPosition } from '../src/knowledge.ts';
import { policyCard } from '../src/policy.ts';

export interface Player {
  contract(view: SeatView, random: RandomInt): Contract;
  card(view: SeatView, random: RandomInt): Card;
}

export type PlayerKind = 'bot' | 'random' | 'greedy' | 'quick';

function legalCards(view: SeatView): readonly Card[] {
  const moves = legalMoves(view);
  if (!moves.yourTurn || moves.legal.length === 0) throw new Error('no card to play');
  return moves.legal;
}

function pick<T>(items: readonly T[], random: RandomInt): T {
  return items[random(items.length)] as T;
}

const randomContract = (view: SeatView, random: RandomInt): Contract =>
  pick(view.contractsLeft[view.seat], random);

export const randomPlayer: Player = {
  contract: randomContract,
  card: (view, random) => pick(legalCards(view), random),
};

function trickPoints(view: SeatView, cards: readonly Card[]): number {
  const deal = view.deal!;
  const hearts = cards.filter((card) => suitOf(card) === 2).length;
  switch (deal.contract) {
    case 'kupe':
      return hearts;
    case 'dame':
      return 2 * cards.filter((card) => (card & 7) === 5).length;
    case 'kraljKupa':
      return (cards.includes(22) ? 4 : 0) + (deal.tricks.length === 7 ? 4 : 0);
    default:
      return 1;
  }
}

function greedyCost(view: SeatView, card: Card): number {
  const deal = view.deal!;
  const onTable = deal.trick.map((play) => play.card);
  const led = onTable[0];
  const wins =
    led === undefined || (suitOf(card) === suitOf(led) && onTable.every((c) => suitOf(c) !== suitOf(led) || card > c));
  if (!wins) return 0;
  const seen = new Set([...deal.hand, ...onTable, ...deal.tricks.flatMap((t) => t.plays.map((p) => p.card))]);
  let higherUnseen = 0;
  for (let other = card + 1; other < (suitOf(card) + 1) * 8; other++) if (!seen.has(other)) higherUnseen++;
  const last = onTable.length === 3;
  const stays = last ? 1 : 1 / (1 + higherUnseen);
  if (deal.contract === 'plus') return -stays;
  const now = trickPoints(view, [...onTable, card]);
  // Later cards can still add points to a trick that has none yet.
  return last ? now : (now + 1) * stays;
}

export const greedyPlayer: Player = {
  contract: randomContract,
  card(view, random) {
    const legal = legalCards(view);
    if (view.deal!.contract === 'lora') return pick(legal, random);
    const costs = legal.map((card) => greedyCost(view, card));
    const lowest = Math.min(...costs);
    return pick(
      legal.filter((_, i) => costs[i] === lowest),
      random,
    );
  },
};

const quickSim = new Sim();

export const quickPlayer: Player = {
  contract: randomContract,
  card(view) {
    loadPosition(quickSim, playInput(view));
    return policyCard(quickSim, quickSim.legal(), -1);
  },
};

export function botPlayer(config: Partial<BotConfig> = {}): Player {
  return {
    contract: (view, random) => chooseContract(contractInput(view), random, config),
    card: (view, random) => chooseCard(playInput(view), random, config),
  };
}

export function makePlayer(kind: PlayerKind, config: Partial<BotConfig>): Player {
  if (kind === 'bot') return botPlayer(config);
  return kind === 'random' ? randomPlayer : kind === 'greedy' ? greedyPlayer : quickPlayer;
}
