// One computer player against three opponents of a kind, with the seat and first dealer rotating.
import { nextSeat, type Seat } from '@lora/rules';
import type { BotConfig } from '../src/index.ts';
import { playGame } from './game.ts';
import { makePlayer, type PlayerKind } from './players.ts';

export interface MatchSpec {
  readonly opponent: PlayerKind;
  readonly seed: number;
  readonly config: Partial<BotConfig>;
}

/** Final totals of game `index`: the computer player first, then the seats to its left in order. */
export function matchGame(spec: MatchSpec, index: number): number[] {
  const botSeat = (index % 4) as Seat;
  const firstDealer = (Math.floor(index / 4) % 4) as Seat;
  const bot = makePlayer('bot', spec.config);
  const other = makePlayer(spec.opponent, spec.config);
  const players = [other, other, other, other] as [typeof bot, typeof bot, typeof bot, typeof bot];
  players[botSeat] = bot;
  const state = playGame({ players, firstDealer, seed: spec.seed * 100_003 + index });
  const seats = [botSeat];
  for (let i = 1; i < 4; i++) seats.push(nextSeat(seats[i - 1]!));
  return seats.map((seat) => state.totals[seat]);
}
