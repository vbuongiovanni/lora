// Turn and contract limits, the pauses, and the race between a move and a timer (N7, N8, N17, N18, TR26).
import { describe, expect, it, vi } from 'vitest';
import {
  heldBrain,
  isMyTurn,
  moveFor,
  playOne,
  started,
  startWithClock,
  until,
  type Player,
} from './helpers.ts';

vi.mock('@lora/rules', async (original) => {
  const real = await original<typeof import('@lora/rules')>();
  return { ...real, shuffledDeck: (random: (max: number) => number) => (deck.sorted ? real.newDeck() : real.shuffledDeck(random)) };
});
const deck = vi.hoisted(() => ({ sorted: false }));

/** The player whose turn or choice it is, among four people. */
const actor = (players: Player[]): Player => players.find((player) => isMyTurn(player.view.view as never))!;

describe('turn and contract limits', () => {
  it('chooses a contract for a person after 120 seconds, not before (N17, N18)', async () => {
    const test = await startWithClock();
    const { players } = await started(test, 4);
    const chooser = actor(players);
    expect(chooser.view.timeLeftMs).toBe(120_000);
    const version = chooser.view.version;

    await test.clock.advance(119_999);
    await chooser.sync();
    expect(chooser.view.version).toBe(version);

    await test.clock.advance(1 + 300);
    const after = await chooser.nextView((m) => m.version > version);
    expect(after.events).toMatchObject([{ type: 'contractChosen', automatic: false }]);
    expect(after.view.phase).toBe('playing');
    expect(after.timeLeftMs).toBe(30_000);
  });

  it('plays one card for a person whose turn runs out, who keeps the seat (N8)', async () => {
    const test = await startWithClock();
    const { players } = await started(test, 4);
    await playOne(players);
    const slow = actor(players);
    const version = slow.view.version;
    await test.clock.advance(29_999);
    await slow.sync();
    expect(slow.view.version).toBe(version);
    await test.clock.advance(1 + 300);
    const after = await slow.nextView((m) => m.version > version);
    expect(after.events[0]).toMatchObject({ type: 'cardPlayed', seat: slow.view.view.seat });
    expect(after.seats[slow.view.view.seat]!.takenOver).toBe(false);
  });

  it('does not charge the player for the pause after a trick', async () => {
    const test = await startWithClock();
    const { players } = await started(test, 4, { limits: { turnSeconds: 10 } });
    for (let i = 0; i < 5; i++) await playOne(players); // A contract and one trick.
    const winner = actor(players);
    expect(winner.view.events.at(-1)).toMatchObject({ type: 'trickWon' });
    expect(winner.view.timeLeftMs).toBe(10_000);
    const version = winner.view.version;
    await test.clock.advance(1500 + 9999);
    await winner.sync();
    expect(winner.view.version).toBe(version);
    await test.clock.advance(1 + 300);
    await winner.nextView((m) => m.version > version);
  });

  it('waits 1 to 3 seconds before a computer moves, and pauses before the next deal', async () => {
    const test = await startWithClock({ timing: { botMinMs: 1000, botMaxMs: 3000, trickPauseMs: 0 } });
    const { host } = await started(test, 1);
    let previous = host.view.version;
    let dealt = 0;
    // Play on until the second deal, timing each step.
    let waited = 0;
    while (dealt < 1) {
      if (isMyTurn(host.view.view as never)) {
        host.send(moveFor(host.view));
        await host.nextView((m) => m.version > previous);
        previous = host.view.version;
        waited = 0;
        continue;
      }
      const ended = host.view.view.phase === 'awaitingDeal';
      await test.clock.advance(100);
      waited += 100;
      await host.sync();
      if (host.view.version === previous) continue;
      previous = host.view.version;
      const event = host.view.events[0]!;
      if (ended) {
        expect(event.type).toBe('dealStarted');
        expect(waited).toBe(5000);
        dealt++;
      } else if (event.type === 'cardPlayed' && event.seat !== 0) {
        expect(waited).toBeGreaterThanOrEqual(1000);
        expect(waited).toBeLessThanOrEqual(3000);
      }
      waited = 0;
    }
  });
});

describe('a move racing a timer (TR26)', () => {
  it('lets a move that arrives first win, and drops the timer’s action', async () => {
    const { brain, asked } = heldBrain();
    const test = await startWithClock({ brain });
    const { players } = await started(test, 4);
    await playOne(players);
    const slow = actor(players);
    const version = slow.view.version;
    await test.clock.advance(30_000); // Time is up and the computer is thinking.
    await until(() => asked.length === 1, 'the computer to be asked');

    slow.send(moveFor(slow.view, (count) => count - 1));
    const after = await slow.nextView((m) => m.version > version);
    asked[0]!();
    await slow.sync();
    expect(slow.view.version).toBe(after.version);
    expect(slow.view.view.deal!.trick).toHaveLength(1);
    expect(slow.inbox.filter((m) => m.type === 'rejected')).toEqual([]);
  });

  it('refuses a move that arrives after the timer has acted', async () => {
    const test = await startWithClock();
    const { players } = await started(test, 4);
    await playOne(players);
    const slow = actor(players);
    const late = moveFor(slow.view);
    const version = slow.view.version;
    await test.clock.advance(30_300);
    await slow.nextView((m) => m.version > version);
    slow.send(late);
    expect(await slow.next((m) => m.type === 'rejected')).toMatchObject({ code: 'staleVersion' });
    await slow.nextView();
    expect(slow.view.view.deal!.trick).toHaveLength(1);
  });
});

describe('a computer’s search that outlives its turn (TR26)', () => {
  it('is not used for the same seat’s next turn', async () => {
    deck.sorted = true;
    const { brain, asked } = heldBrain();
    const test = await startWithClock({ brain });
    const { players, game } = await started(test, 4);
    deck.sorted = false;
    const leader = actor(players);
    const version = () => test.server.games.peek(game.gameId)!.version;
    leader.send({ type: 'chooseContract', moveId: 'contract-1', version: leader.view.version, contract: 'minus' });
    await leader.nextView((m) => m.view.phase === 'playing');

    await test.clock.advance(30_000); // The first turn runs out; the search starts.
    await until(() => asked.length === 1, 'the first search');
    for (let i = 0; i < 4; i++) await playOne(players); // The person moves first, and wins the trick.
    expect(actor(players)).toBe(leader);

    await test.clock.advance(31_500 + 300); // The same seat's next turn runs out as well.
    await until(() => asked.length === 2, 'the second search');
    const before = version();
    const held = leader.view.view.deal!.hand;
    asked[0]!(held[1]); // The old search answers with a card that is legal now.
    await test.clock.advance(0);
    await leader.sync();
    expect(version()).toBe(before);
    asked[1]!(held[2]);
    await leader.nextView((m) => m.version > before);
    expect(leader.view.view.deal!.trick).toMatchObject([{ card: held[2] }]);
  });
});

describe('what timing gives away (B4)', () => {
  it('starts a computer’s search when its turn begins and releases the move at the chosen delay', async () => {
    const { brain, asked } = heldBrain();
    const test = await startWithClock({ brain });
    const { players } = await started(test, 4);
    const chooser = actor(players);
    const other = players.find((player) => player !== chooser)!;
    const before = chooser.view.version;
    chooser.send({ type: 'leave' }); // The seat is a computer's from now on.
    await until(() => asked.length === 1, 'the search to start at once');
    await test.clock.advance(1500);
    asked[0]!(); // The search took a while.
    await test.clock.advance(499);
    await other.sync();
    expect(other.view.view.phase).toBe('choosingContract');
    await test.clock.advance(1);
    await other.nextView((m) => m.version > before && m.view.phase === 'playing');
  });

  it('releases a time-out 300 ms after the deadline, however fast the search', async () => {
    const test = await startWithClock();
    const { players } = await started(test, 4);
    await playOne(players);
    const slow = actor(players);
    const version = slow.view.version;
    await test.clock.advance(30_000 + 299);
    await slow.sync();
    expect(slow.view.version).toBe(version);
    await test.clock.advance(1);
    await slow.nextView((m) => m.version > version);
  });

  it('lets a move win in the moment between the deadline and the release', async () => {
    const test = await startWithClock();
    const { players } = await started(test, 4);
    await playOne(players);
    const slow = actor(players);
    await test.clock.advance(30_100);
    slow.send(moveFor(slow.view, (count) => count - 1));
    const after = await slow.nextView((m) => m.ack !== undefined);
    await test.clock.advance(1000);
    await slow.sync();
    expect(slow.view.version).toBe(after.version);
  });
});
