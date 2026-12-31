// Positions where the right card or contract is plain.
import { newDeck, rankOf, viewFor, type Card, type Contract, type Seat } from '@lora/rules';
import { describe, expect, it } from 'vitest';
import { chooseCard, chooseContract, playInput, seededRandom, type PlayInput } from '../src/index.ts';
import { card, cards, mustApply, NO_OPTIONS, position, randomMove, startDeal } from './helpers.ts';

/** The cards chosen over several seeds. */
function choices(input: PlayInput): Set<Card> {
  return new Set(Array.from({ length: 10 }, (_, seed) => chooseCard(input, seededRandom(seed))));
}

function contracts(hand: string, available: readonly Contract[]): Set<Contract> {
  const input = { seat: 0 as const, options: NO_OPTIONS, hand: cards(hand), available };
  return new Set(Array.from({ length: 10 }, (_, seed) => chooseContract(input, seededRandom(seed))));
}

describe('card tactics', () => {
  it('Plus: takes the trick when last to play', () => {
    const input = position({ contract: 'plus', hand: '7S AS 7C 8C 7D 8D 7H 8H', trick: [1, 'KS 9S 8S'] });
    expect(choices(input)).toEqual(new Set([card('AS')]));
  });

  it('Minus: throws away the Ace, not the 7, when it cannot follow', () => {
    const input = position({ contract: 'minus', hand: '7D AD 7C 8C 9C 7H 8H 9H', trick: [1, 'KS 9S 8S'] });
    expect([...choices(input)].map(rankOf)).not.toContain(0);
    expect([...choices(input)]).toContain(card('AD'));
  });

  it('Dame: ducks under the Queen', () => {
    const input = position({ contract: 'dame', hand: '7S AS 7C 8C 9C 7D 8D 9D', trick: [1, 'QS 9S 8S'] });
    expect(choices(input)).toEqual(new Set([card('7S')]));
  });

  it('Dame: hands the Queen to a higher card', () => {
    const input = position({ contract: 'dame', hand: '7S QS 7C 8C 9C 7D 8D 9D', trick: [1, 'AS 9S 8S'] });
    expect(choices(input)).toEqual(new Set([card('QS')]));
  });

  it('Kralj kupa: gives the King of hearts to the Ace', () => {
    const input = position({ contract: 'kraljKupa', hand: '7H KH 7C 8C 9C 7D 8D 9D', trick: [1, 'AH 9H 8H'] });
    expect(choices(input)).toEqual(new Set([card('KH')]));
  });

  it('Kupe: ducks a heart trick when the rest cannot be won', () => {
    const input = position({ contract: 'kupe', hand: '7H AH 7S 8S 7C 8C 7D 8D', trick: [1, '9H JH 10H'] });
    expect(choices(input)).toEqual(new Set([card('7H')]));
  });

  it('Kupe: takes hearts on purpose when all eight can be had', () => {
    // Seat 0 can duck with the 7, or win and then draw the last heart out.
    const input = position({ contract: 'kupe', hand: '7H QH KH AH AS KS AC AD', trick: [1, '9H JH 8H'] });
    for (const chosen of choices(input)) expect(cards('QH KH AH')).toContain(chosen);
  });

  it('Lora: opens on the rank that lets the hand go out', () => {
    const input = position({ contract: 'lora', hand: '9C 10C 9D 10D 9H 10H 9S 10S' });
    for (const chosen of choices(input)) expect(rankOf(chosen)).toBe(2);
  });

  it('Lora: advances its own column and keeps the card that only helps others', () => {
    // Spades have reached the 9 and seat 0 also holds the King. Its 10 of hearts leads nowhere.
    const placed = cards('7S 8S 9S 7H 8H 9H');
    const input: PlayInput = {
      ...position({ contract: 'lora', hand: '10S KS 10H 7C 8C 9C 10C JC' }),
      loraMoves: placed.map((c, i) => ({ seat: ((i + 1) % 4) as Seat, card: c })),
      handSizes: [8, 6, 6, 6],
    };
    expect([...choices(input)]).not.toContain(card('10H'));
  });
});

describe('going for all eight hearts (B10)', () => {
  it('gets them from the first card', () => {
    const mine = cards('9H QH KH AH AS KS AC AD');
    const rest = newDeck().filter((c) => !mine.includes(c));
    const random = seededRandom(31);
    let all = 0;
    for (let deal = 0; deal < 20; deal++) {
      const others = [...rest].sort(() => random(3) - 1);
      // Seat 0 is the chooser when the first dealer is 3.
      let state = startDeal(() => 3, 'kupe', {}, [...mine, ...others]);
      while (state.phase === 'playing') {
        const seat = state.deal!.turn;
        state =
          seat === 0
            ? mustApply(state, { type: 'playCard', seat, card: chooseCard(playInput(viewFor(state, 0)), random) })
            : mustApply(state, randomMove(state, random));
      }
      if (state.history[0]!.scores[0] === -8) all++;
    }
    expect(all).toBeGreaterThan(15);
  });

  it('counts on it when choosing', () => {
    expect(contracts('9H QH KH AH AS KS AC AD', ['minus', 'kupe', 'dame', 'kraljKupa'])).toEqual(new Set(['kupe']));
  });
});

describe('contract choice', () => {
  it('takes Plus with every top card', () => {
    const top = 'KC AC KD AD KH AH KS AS';
    expect(contracts(top, ['plus', 'minus'])).toEqual(new Set(['plus']));
  });

  it('counts the optional rules: with low cards only, the Minus bonus beats Plus', () => {
    const input = {
      seat: 0 as const,
      options: { ...NO_OPTIONS, minusBonus: true },
      hand: cards('7C 8C 7D 8D 7H 8H 7S 8S'),
      available: ['plus', 'minus'] as const,
    };
    expect(chooseContract(input, seededRandom(1))).toBe('minus');
  });

  it('avoids Dame and King of hearts holding only the dangerous cards', () => {
    expect(contracts('QS KS AS QH KH AH AC AD', ['dame', 'kraljKupa', 'plus'])).toEqual(new Set(['plus']));
  });
});
