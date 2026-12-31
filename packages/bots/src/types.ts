import type { Card, Contract, Options, Seat, SeatView } from '@lora/rules';

/** The options that change a deal's scores. The rule of 50 needs totals, which a computer never sees (B2). */
export type ScoringOptions = Pick<Options, 'plusPenalty' | 'minusBonus' | 'kingLastTrick'>;

/** Everything a computer player may use to choose a card (B2): its own hand and this deal's public facts. */
export interface PlayInput extends Pick<
  NonNullable<SeatView['deal']>,
  'hand' | 'handSizes' | 'trick' | 'tricks' | 'loraMoves'
> {
  readonly seat: Seat;
  readonly options: ScoringOptions;
  readonly contract: Contract;
}

/** Everything a computer player may use to choose a contract. */
export interface ContractInput {
  readonly seat: Seat;
  readonly options: ScoringOptions;
  readonly hand: readonly Card[];
  /** This seat's unused contracts (C3). */
  readonly available: readonly Contract[];
}

export interface BotConfig {
  /** Random deals tried for each card choice. */
  readonly samples: number;
  /** Random deals tried for each contract choice. */
  readonly contractSamples: number;
}
