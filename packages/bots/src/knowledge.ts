// What a deal's public history says about the cards a seat cannot hold (Q3).
import { maskOf } from './bits.ts';
import { contractIndex, LORA, type Sim } from './engine.ts';
import type { PlayInput } from './types.ts';

export interface Position {
  /** Cards this seat has not seen: they are in the other hands. */
  readonly unseen: number;
  /** For each seat, cards it is known not to hold. Index by seat. */
  readonly excluded: Int32Array;
}

/**
 * Loads `sim` with everything public plus this seat's hand, by replaying the deal, and returns what
 * the replay shows about the other seats. Their hands are left empty.
 */
export function loadPosition(sim: Sim, input: PlayInput): Position {
  const contract = contractIndex(input.contract);
  const excluded = new Int32Array(4);

  if (contract === LORA) {
    sim.reset(contract, input.options, input.loraMoves[0]?.seat ?? input.seat);
    for (const move of input.loraMoves) {
      sim.turn = move.seat;
      if (move.card === null) {
        // L6: a seat that passed held none of the cards playable then. Cards only leave hands.
        excluded[move.seat] = excluded[move.seat]! | sim.open;
        sim.pass();
      } else {
        sim.play(move.card);
      }
    }
  } else {
    const first = input.tricks[0]?.plays[0] ?? input.trick[0];
    sim.reset(contract, input.options, first?.seat ?? input.seat);
    const replay = (plays: PlayInput['trick']): void => {
      for (const play of plays) {
        // T2: a seat that did not follow suit has none of it left.
        if (sim.trickCount > 0 && play.card >> 3 !== sim.ledSuit) {
          excluded[play.seat] = excluded[play.seat]! | (0xff << (sim.ledSuit << 3));
        }
        sim.turn = play.seat;
        sim.play(play.card);
      }
    };
    for (const trick of input.tricks) replay(trick.plays);
    replay(input.trick);
  }

  sim.turn = input.seat;
  sim.over = false;
  const hand = maskOf(input.hand);
  sim.hands[input.seat] = hand;
  return { unseen: ~(sim.played | hand), excluded };
}
