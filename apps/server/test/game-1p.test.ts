import { it } from 'vitest';
import { fullGame } from './full-game.ts';

it('plays 24 deals with one person, every client agreeing and no card leaked', { timeout: 90_000 }, () =>
  fullGame(1),
);
