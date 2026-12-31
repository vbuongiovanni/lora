// Narrows a seat's view to what a computer player may use. Totals, history and earlier deals are not
// copied, so the search cannot reach them (B2).
import type { SeatView } from '@lora/rules';
import type { ContractInput, PlayInput, ScoringOptions } from './types.ts';

function scoringOptions(view: SeatView): ScoringOptions {
  const { plusPenalty, minusBonus, kingLastTrick } = view.options;
  return { plusPenalty, minusBonus, kingLastTrick };
}

export function playInput(view: SeatView): PlayInput {
  const { deal, seat } = view;
  if (view.phase !== 'playing' || deal === null || deal.contract === null || deal.turn !== seat) {
    throw new RangeError(`it is not seat ${seat}'s turn to play a card`);
  }
  return {
    seat,
    options: scoringOptions(view),
    contract: deal.contract,
    hand: deal.hand,
    handSizes: deal.handSizes,
    trick: deal.trick,
    tricks: deal.tricks,
    loraMoves: deal.loraMoves,
  };
}

export function contractInput(view: SeatView): ContractInput {
  const { deal, seat } = view;
  if (view.phase !== 'choosingContract' || deal === null || deal.chooser !== seat) {
    throw new RangeError(`it is not seat ${seat}'s turn to choose a contract`);
  }
  return { seat, options: scoringOptions(view), hand: deal.hand, available: view.contractsLeft[seat] };
}
