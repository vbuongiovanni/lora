import { it } from 'vitest';
import { fullGame } from './full-game.ts';

it('plays 24 deals with two people, every client agreeing and no card leaked', { timeout: 90_000 }, () =>
  fullGame(2),
);
