// The live games. Every change to a game goes through `commit`: the rules are applied to a draft,
// the draft is saved in one transaction with version + 1, and only then is it kept and sent
// (TR20, TR21, TR26). One process runs this synchronously, so two changes never interleave.
import { randomInt, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { contractInput, playInput } from '@lora/bots';
import {
  CLOSE,
  CODE_ALPHABET,
  LIMIT_RANGES,
  type ClientMessage,
  type CreateGameRequest,
  type HttpError,
  type Limits,
  type RejectCode,
  type RejectedMessage,
  type ServerMessage,
} from '@lora/protocol';
import {
  apply,
  createGame,
  DEFAULT_OPTIONS,
  legalMoves,
  RulesInvariantError,
  shuffledDeck,
  viewFor,
  type Action,
  type Card,
  type Contract,
  type GameEvent,
  type Options,
  type Seat,
  type SeatView,
} from '@lora/rules';
import type { Brain } from './brain.ts';
import type { Clock } from './clock.ts';
import { errorFields, type Log } from './log.ts';
import { messageFor } from './messages.ts';
import { RateLimiter } from './rate-limit.ts';
import { draftOf, isExpired, seatOf, type GameRecord, type Member, type Person, type Step } from './record.ts';
import { graceOnReturn, isDue, settle, type Timing } from './settle.ts';
import type { Guest, Storage } from './storage.ts';

/** One authenticated socket. */
export interface Peer {
  /** The address it connected from, for the capacity limits. */
  readonly address: string;
  send(message: ServerMessage): void;
  close(code: number): void;
}

/** What one small server takes on. Phones often share an address, so those caps are roomy. */
export interface Capacity {
  /** Games in play: started, not finished, not paused. */
  liveGames: number;
  liveGamesPerAddress: number;
  /** Authenticated sockets. */
  sockets: number;
  socketsPerAddress: number;
}

export const DEFAULT_CAPACITY: Capacity = {
  liveGames: 150,
  liveGamesPerAddress: 20,
  sockets: 1000,
  socketsPerAddress: 40,
};

export type EntryResult =
  | { ok: true; record: GameRecord; seat: Seat }
  | { ok: false; error: HttpError; gameId?: string };

export interface GamesDeps {
  storage: Storage;
  clock: Clock;
  brain: Brain;
  timing: Timing;
  capacity: Capacity;
  log: Log;
  publicBaseUrl: string;
  /** Sees every game message as it is sent; tests inspect them with it (TR72). */
  onSend?: ((to: { gameId: string; guestId: string }, message: ServerMessage) => void) | undefined;
}

interface Change {
  events?: readonly GameEvent[];
  /** TR13: answers this guest's move. */
  ack?: { guestId: string; moveId: string };
  /** The address a game that comes into play counts against. */
  owner?: string;
}

/** A computer's choice for one turn, searched for in the worker. */
interface Search {
  readonly turnVersion: number;
  readonly seat: Seat;
  readonly view: SeatView;
  done: boolean;
  /** Null if the computer failed. */
  choice: unknown;
}

type Move = Extract<ClientMessage, { type: 'playCard' | 'chooseContract' }>;

/**
 * Move IDs kept per seat for acknowledging a resend. Anything older is refused as stale, so it is
 * never played again.
 */
const RECENT_MOVES = 8;
const RETRY_MS = 1000;
const MAX_RETRY_MS = 60_000;
/** How often a lobby's settings may change (O7). */
const CONFIGURE_RATE = { limit: 2, windowMs: 1000 };

const random = (maxExclusive: number): number => randomInt(maxExclusive);
const randomCode = (): string =>
  Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

/** `partial` over `base`, ignoring keys that are undefined. */
function merge<T extends object>(base: T, partial: { [K in keyof T]?: T[K] | undefined } | undefined): T {
  const set = Object.entries(partial ?? {}).filter(([, value]) => value !== undefined);
  return { ...base, ...Object.fromEntries(set) };
}

const same = <T extends object>(a: T, b: T): boolean =>
  (Object.keys(a) as (keyof T)[]).every((key) => a[key] === b[key]);

const defaultLimits: Limits = {
  turnSeconds: LIMIT_RANGES.turnSeconds.default,
  contractSeconds: LIMIT_RANGES.contractSeconds.default,
  takeoverSeconds: LIMIT_RANGES.takeoverSeconds.default,
};

const newPerson = (guest: Guest): Person => ({
  kind: 'person',
  guestId: guest.id,
  name: guest.name,
  takenOver: false,
  left: false,
  takeover: null,
});

const people = (record: GameRecord): Person[] =>
  record.seats.filter((member): member is Person => member.kind === 'person');

export class Games {
  private readonly deps: GamesDeps;
  /** Unfinished games, and finished ones while somebody is connected. */
  private readonly records = new Map<string, GameRecord>();
  /** Unfinished games by guest, so that no request has to read through them all. */
  private readonly byGuest = new Map<string, Set<string>>();
  /** Games in play, with the address each counts against. */
  private readonly inPlay = new Map<string, string>();
  /** Connections by game and guest. Not saved: after a restart nobody is connected. */
  private readonly peers = new Map<string, Map<string, Peer>>();
  private readonly timers = new Map<string, unknown>();
  private readonly searches = new Map<string, Search>();
  /** Failures in a row, by game, to wait longer before each new try. */
  private readonly failures = new Map<string, number>();
  /** Games whose connections changed while saving failed. */
  private readonly unsettled = new Set<string>();
  private readonly configures: RateLimiter;
  private closing = false;

  constructor(deps: GamesDeps) {
    this.deps = deps;
    this.configures = new RateLimiter(CONFIGURE_RATE, () => deps.clock.now());
  }

  /** TR40: unfinished games come back with their clocks stopped. A bad one is skipped. */
  load(): void {
    const { storage, log, clock } = this.deps;
    for (const stored of storage.loadGames()) {
      try {
        const record = stored.read();
        if (isExpired(record, clock.now())) {
          storage.deleteGame(record.id, clock.now());
          continue;
        }
        if (record.status === 'playing') {
          // Downtime is not charged: keep what was left at the last save.
          if (record.step && 'at' in record.step.timer) {
            record.step.timer = { left: Math.max(0, record.step.timer.at - record.savedAt) };
          }
          for (const member of people(record)) {
            if (member.takeover && 'at' in member.takeover) {
              member.takeover = { left: Math.max(0, member.takeover.at - record.savedAt) };
            }
          }
          record.paused = true;
        }
        this.keep(record);
      } catch (error) {
        log('error', 'corruptGame', { gameId: stored.id, error: error instanceof Error ? error.name : 'unknown' });
      }
    }
    log('info', 'gamesLoaded', { count: this.records.size });
  }

  /** The game as it is in memory. */
  peek(gameId: string): GameRecord | undefined {
    return this.records.get(gameId);
  }

  // ---- HTTP: create, join, find -------------------------------------------------------------

  /** A guest is in at most one unfinished game, so this refuses while they are in another. */
  create(guest: Guest, request: CreateGameRequest, address: string): EntryResult {
    const current = this.activeGame(guest.id);
    if (current) return { ok: false, error: 'alreadyInGame', gameId: current.id };
    if (this.full(address)) return { ok: false, error: 'serverBusy' };
    const now = this.deps.clock.now();
    for (let attempt = 0; attempt < 50; attempt++) {
      const record: GameRecord = {
        id: randomUUID(),
        code: randomCode(),
        status: 'lobby',
        options: merge<Options>(DEFAULT_OPTIONS, request.options),
        limits: merge(defaultLimits, request.limits),
        seats: [newPerson(guest)],
        game: null,
        version: 1,
        turnVersion: 1,
        step: null,
        paused: false,
        recentMoves: [],
        createdAt: now,
        activityAt: now,
        finishedAt: null,
        savedAt: now,
      };
      try {
        if (this.deps.storage.insertGame(record) === 'codeTaken') continue;
      } catch (error) {
        this.deps.log('error', 'saveFailed', { gameId: record.id, ...errorFields(error) });
        return { ok: false, error: 'saveFailed' };
      }
      this.keep(record);
      this.deps.log('info', 'gameCreated', { gameId: record.id, version: record.version });
      return { ok: true, record, seat: 0 };
    }
    return { ok: false, error: 'noCodeAvailable' };
  }

  /** N14, N15: joins a lobby, or returns a guest to the seat they already have. */
  join(guest: Guest, code: string): EntryResult {
    const found = this.deps.storage.findCode(code.toUpperCase());
    if (!found) return { ok: false, error: 'codeNotFound' };
    const record = found.closed ? undefined : this.live(found.gameId);
    if (!record) return { ok: false, error: 'codeExpired' };

    const seat = seatOf(record, guest.id);
    const other = this.activeGame(guest.id, record.id);
    if (seat !== null) {
      const member = record.seats[seat] as Person;
      if (member.left && other) return { ok: false, error: 'alreadyInGame', gameId: other.id };
      if (member.name === guest.name) return { ok: true, record, seat };
      const draft = draftOf(record);
      (draft.seats[seat] as Person).name = guest.name;
      return this.commit(record, draft) ? { ok: true, record: draft, seat } : { ok: false, error: 'saveFailed' };
    }
    if (other) return { ok: false, error: 'alreadyInGame', gameId: other.id };
    if (record.status !== 'lobby') return { ok: false, error: 'gameStarted' };
    if (record.seats.length >= 4) return { ok: false, error: 'gameFull' };
    const draft = draftOf(record);
    draft.seats.push(newPerson(guest));
    if (!this.commit(record, draft)) return { ok: false, error: 'saveFailed' };
    return { ok: true, record: draft, seat: (draft.seats.length - 1) as Seat };
  }

  /**
   * N10, E4: the game the guest is in, or else the latest one they left and may return to, or else
   * the last one that finished, for its final screen.
   */
  myGame(guestId: string): { record: GameRecord; seat: Seat; left: boolean } | null {
    let record =
      this.activeGame(guestId) ??
      this.gamesOf(guestId)
        .filter((other) => other.status === 'playing')
        .sort((a, b) => b.activityAt - a.activityAt)[0];
    if (!record) {
      const last = this.deps.storage.lastFinished(guestId);
      record = last === undefined ? undefined : (this.records.get(last) ?? this.stored(last));
    }
    if (!record) return null;
    const seat = seatOf(record, guestId) as Seat;
    return { record, seat, left: (record.seats[seat] as Person).left };
  }

  // ---- Sockets ------------------------------------------------------------------------------

  /** Returns why the socket is refused, or null once it is connected and has its view. */
  connect(gameId: string, guest: Guest, peer: Peer): RejectCode | null {
    if (this.closing) return 'gameClosed';
    const record = this.live(gameId) ?? this.stored(gameId);
    const seat = record ? seatOf(record, guest.id) : null;
    if (!record || seat === null) return 'notInGame';
    const member = record.seats[seat] as Person;
    if (record.status === 'playing' && member.left && this.activeGame(guest.id, gameId)) return 'alreadyInGame';

    const connected = this.peers.get(gameId) ?? new Map<string, Peer>();
    this.peers.set(gameId, connected);
    const previous = connected.get(guest.id);
    connected.set(guest.id, peer);
    previous?.close(CLOSE.replaced);

    let saved = true;
    try {
      if (record.status === 'finished') {
        this.keep(record);
        this.sendState(record, guest.id, peer);
      } else {
        const draft = draftOf(record);
        graceOnReturn(draft, seat, this.deps.clock.now(), this.deps.timing);
        saved = this.commit(record, draft, { owner: peer.address });
      }
    } catch (error) {
      this.abandon(gameId, guest.id, peer, true);
      throw error;
    }
    if (saved) return null;
    this.abandon(gameId, guest.id, peer, previous !== undefined);
    return 'saveFailed';
  }

  /** Takes back a connection that could not be set up. */
  private abandon(gameId: string, guestId: string, peer: Peer, changed: boolean): void {
    this.drop(gameId, guestId, peer);
    if (changed && this.records.has(gameId)) {
      // Something about who is connected still has to be saved.
      this.unsettled.add(gameId);
      this.retryLater(gameId);
    }
  }

  /** Removes a connection; a finished game leaves memory with its last one. */
  private drop(gameId: string, guestId: string, peer: Peer): boolean {
    const connected = this.peers.get(gameId);
    if (connected?.get(guestId) !== peer) return false;
    connected.delete(guestId);
    if (connected.size === 0) {
      this.peers.delete(gameId);
      if (this.records.get(gameId)?.status === 'finished') this.forget(gameId);
    }
    return true;
  }

  /** A closed or silent connection (TR28). Starts the takeover clock (N9). */
  disconnect(gameId: string, guestId: string, peer: Peer): void {
    if (!this.drop(gameId, guestId, peer)) return;
    const record = this.records.get(gameId);
    if (this.closing || !record || record.status === 'finished') return;
    if (!this.commit(record, draftOf(record))) {
      this.unsettled.add(gameId);
      this.retryLater(gameId);
    }
  }

  handle(gameId: string, guestId: string, peer: Peer, message: ClientMessage, receivedAt: number): void {
    if (this.closing || this.peers.get(gameId)?.get(guestId) !== peer) return;
    const record = this.records.get(gameId);
    const seat = record ? seatOf(record, guestId) : null;
    if (!record || seat === null) return;
    switch (message.type) {
      case 'playCard':
      case 'chooseContract':
        return this.move(record, seat, guestId, peer, message, receivedAt);
      case 'start':
        return this.start(record, seat, guestId, peer);
      case 'configure': {
        if (record.status !== 'lobby') return this.refuse(record, guestId, peer, 'wrongPhase');
        if (seat !== 0) return this.refuse(record, guestId, peer, 'notHost'); // O7
        const draft = draftOf(record);
        draft.options = merge(draft.options, message.options);
        draft.limits = merge(draft.limits, message.limits);
        if (same(draft.options, record.options) && same(draft.limits, record.limits)) return;
        if (this.configures.take(record.id) > 0) return this.refuse(record, guestId, peer, 'rateLimited');
        if (!this.commit(record, draft)) peer.send({ type: 'rejected', code: 'saveFailed' });
        return;
      }
      case 'leave':
        return this.leave(record, seat, guestId, peer);
      default:
        // `auth` a second time; `ping` is answered by the socket layer.
        return this.refuse(record, guestId, peer, 'invalidMessage');
    }
  }

  private move(
    record: GameRecord,
    seat: Seat,
    guestId: string,
    peer: Peer,
    message: Move,
    receivedAt: number,
  ): void {
    const { moveId, version } = message;
    // TR13: a move already applied is acknowledged, never played again.
    if (record.recentMoves.some((move) => move.seat === seat && move.moveId === moveId)) {
      return this.sendState(record, guestId, peer, moveId);
    }
    if (record.status !== 'playing' || record.game === null) {
      return this.refuse(record, guestId, peer, 'wrongPhase', { moveId });
    }
    if (version < record.turnVersion || version > record.version) {
      return this.refuse(record, guestId, peer, 'staleVersion', { moveId });
    }
    const action: Action =
      message.type === 'playCard'
        ? { type: 'playCard', seat, card: message.card }
        : { type: 'chooseContract', seat, contract: message.contract };
    const result = apply(record.game, action);
    if (!result.ok) {
      const { error } = result;
      return this.refuse(record, guestId, peer, error.code as RejectCode, {
        moveId,
        ...(error.code === 'illegalCard' ? { reason: error.reason } : {}),
      });
    }
    const draft = draftOf(record);
    draft.game = result.state;
    draft.recentMoves = [
      ...draft.recentMoves.filter((move) => move.seat !== seat),
      ...draft.recentMoves.filter((move) => move.seat === seat).slice(1 - RECENT_MOVES),
      { seat, moveId },
    ];
    if (!this.commit(record, draft, { events: result.events, ack: { guestId, moveId } })) {
      peer.send({ type: 'rejected', code: 'saveFailed', moveId });
      return;
    }
    // TR60: from receiving the move to having sent every view.
    this.deps.log('info', 'move', {
      gameId: record.id,
      version: draft.version,
      ms: Math.round((performance.now() - receivedAt) * 100) / 100,
    });
  }

  /** A6: the creator starts when they like; computers fill the other seats (A4). */
  private start(record: GameRecord, seat: Seat, guestId: string, peer: Peer): void {
    if (record.status !== 'lobby') return this.refuse(record, guestId, peer, 'wrongPhase');
    if (seat !== 0) return this.refuse(record, guestId, peer, 'notHost');
    if (this.full(peer.address)) return this.refuse(record, guestId, peer, 'serverBusy');
    const fresh = createGame({ firstDealer: randomInt(4) as Seat, options: record.options }); // S4
    const dealt = apply(fresh, { type: 'deal', deck: shuffledDeck(random) }); // TR23
    if (!dealt.ok) throw new Error(`could not deal: ${dealt.error.code}`);
    const draft = draftOf(record);
    const computers = Array.from({ length: 4 - draft.seats.length }, (): Member => ({ kind: 'computer' }));
    draft.seats = [...draft.seats, ...computers];
    draft.status = 'playing';
    draft.game = dealt.state;
    if (!this.commit(record, draft, { events: dealt.events, owner: peer.address })) {
      peer.send({ type: 'rejected', code: 'saveFailed' });
      return;
    }
    this.deps.log('info', 'gameStarted', { gameId: record.id, version: draft.version });
  }

  /** Q7: out of a lobby; or, mid-game, a computer takes the seat at once. */
  private leave(record: GameRecord, seat: Seat, guestId: string, peer: Peer): void {
    if (record.status === 'finished') {
      this.drop(record.id, guestId, peer);
      return peer.close(CLOSE.left);
    }
    const connected = this.peers.get(record.id) as Map<string, Peer>;
    connected.delete(guestId);
    let saved: boolean;
    if (record.status === 'lobby' && record.seats.length === 1) {
      saved = this.remove(record.id); // An empty lobby closes.
    } else {
      const draft = draftOf(record);
      if (record.status === 'lobby') {
        // Join order decides the seats, so the next to join becomes the creator (Q7).
        draft.seats.splice(seat, 1);
      } else {
        const member = draft.seats[seat] as Person;
        member.left = true;
        member.takenOver = true;
        member.takeover = null;
      }
      saved = this.commit(record, draft);
    }
    if (saved) {
      peer.close(CLOSE.left);
    } else {
      connected.set(guestId, peer);
      peer.send({ type: 'rejected', code: 'saveFailed' });
    }
  }

  // ---- The one path for changes -------------------------------------------------------------

  /**
   * Saves `draft` as the next version of `previous`, and only then keeps and sends it. False if the
   * save failed: nothing about the draft is sent and memory is unchanged.
   */
  private commit(previous: GameRecord, draft: GameRecord, change: Change = {}): boolean {
    const { clock, timing, storage, log } = this.deps;
    const now = clock.now();
    draft.version = previous.version + 1;
    if (draft.game !== previous.game) draft.turnVersion = draft.version;
    if (draft.status === 'playing' && draft.game?.phase === 'gameOver') {
      draft.status = 'finished';
      draft.finishedAt = now;
    }
    const lead = change.events?.some((event) => event.type === 'trickWon') ? timing.trickPauseMs : 0;
    settle(draft, this.presence(draft.id), now, timing, lead, random);
    draft.activityAt = now;
    draft.savedAt = now;
    const newDeals = draft.game?.history.slice(previous.game?.history.length ?? 0) ?? [];
    try {
      storage.saveGame(draft, newDeals);
    } catch (error) {
      log('error', 'saveFailed', { gameId: draft.id, version: draft.version, ...errorFields(error) });
      return false;
    }
    this.keep(draft, change.owner);
    this.unsettled.delete(draft.id);
    this.failures.delete(draft.id);
    // Before sending, so that whatever goes wrong there cannot leave the game without its clock.
    this.guard(draft.id, () => this.schedule(draft.id));
    for (const [guestId, peer] of this.peers.get(draft.id) ?? []) {
      const ack = change.ack?.guestId === guestId ? change.ack.moveId : undefined;
      this.sendState(draft, guestId, peer, ack, change.events);
    }
    if (draft.status === 'finished' && previous.status !== 'finished') {
      log('info', 'gameFinished', { gameId: draft.id, version: draft.version });
      if (!this.peers.get(draft.id)?.size) this.forget(draft.id);
    }
    return true;
  }

  private presence(gameId: string): (guestId: string) => boolean {
    return (guestId) => this.peers.get(gameId)?.has(guestId) ?? false;
  }

  /** A failure here costs that player their connection, and nobody else anything. */
  private sendState(
    record: GameRecord,
    guestId: string,
    peer: Peer,
    ack?: string,
    events?: readonly GameEvent[],
  ): void {
    try {
      const seat = seatOf(record, guestId);
      if (seat === null) return;
      const context = {
        isPresent: this.presence(record.id),
        publicBaseUrl: this.deps.publicBaseUrl,
        now: this.deps.clock.now(),
      };
      const message = messageFor(record, seat, context, events, ack);
      this.deps.onSend?.({ gameId: record.id, guestId }, message);
      peer.send(message);
    } catch (error) {
      this.deps.log('error', 'sendFailed', { gameId: record.id, version: record.version, ...errorFields(error) });
      peer.close(CLOSE.internal);
    }
  }

  private refuse(
    record: GameRecord,
    guestId: string,
    peer: Peer,
    code: RejectCode,
    extra: Pick<RejectedMessage, 'moveId' | 'reason'> = {},
  ): void {
    peer.send({ type: 'rejected', code, ...extra });
    this.sendState(record, guestId, peer);
  }

  // ---- Timers and computer turns ------------------------------------------------------------

  private unschedule(gameId: string): void {
    const timer = this.timers.get(gameId);
    if (timer !== undefined) this.deps.clock.clearTimeout(timer);
    this.timers.delete(gameId);
  }

  private setTimer(gameId: string, delayMs: number): void {
    this.unschedule(gameId);
    this.timers.set(
      gameId,
      this.deps.clock.setTimeout(() => this.guard(gameId, () => this.fire(gameId)), delayMs),
    );
  }

  /** Waits twice as long after each failure in a row. */
  private retryLater(gameId: string): void {
    const failed = this.failures.get(gameId) ?? 0;
    this.failures.set(gameId, failed + 1);
    this.setTimer(gameId, Math.min(RETRY_MS * 2 ** failed, MAX_RETRY_MS));
  }

  /** A fault in one game must not stop the server, nor leave that game without a timer. */
  private guard(gameId: string, run: () => void): void {
    try {
      run();
    } catch (error) {
      const event = error instanceof RulesInvariantError ? 'rulesInvariant' : 'gameError';
      this.deps.log('error', event, { gameId, ...errorFields(error) });
      this.searches.delete(gameId);
      if (this.records.has(gameId)) this.retryLater(gameId);
    }
  }

  /** TR26: a search is only ever used for the turn it was started for. */
  private searchFor(record: GameRecord): Search | undefined {
    const search = this.searches.get(record.id);
    return search?.turnVersion === record.turnVersion ? search : undefined;
  }

  /**
   * When the computer's choice is shown: a computer's at the delay picked for it, however long the
   * search took; a person's time-out a fixed while after the deadline.
   */
  private releaseAt(step: Step & { timer: { at: number } }): number {
    return step.timer.at + (step.kind === 'person' ? this.deps.timing.timeoutReleaseMs : 0);
  }

  private schedule(gameId: string): void {
    this.unschedule(gameId);
    const record = this.records.get(gameId);
    if (this.closing || record?.status !== 'playing') return;
    const due: number[] = [];
    for (const member of people(record)) {
      if (member.takeover && 'at' in member.takeover) due.push(member.takeover.at);
    }
    const { step } = record;
    if (step && 'at' in step.timer) {
      if (step.kind === 'deal' || step.kind === 'pass') {
        due.push(step.timer.at);
      } else {
        // A computer's search starts with its turn; for a person, when their time is up.
        if (step.kind === 'bot' && !this.searchFor(record)) this.search(record);
        const search = this.searchFor(record);
        if (!search) due.push(step.timer.at);
        else if (search.done) due.push(this.releaseAt(step as Step & { timer: { at: number } }));
      }
    }
    if (due.length > 0) this.setTimer(gameId, Math.max(0, Math.min(...due) - this.deps.clock.now()));
  }

  /** Does whatever is due, then sets the next timer. */
  private fire(gameId: string): void {
    this.unschedule(gameId);
    const record = this.records.get(gameId);
    if (this.closing || !record) return;
    if (this.unsettled.has(gameId)) {
      if (!this.commit(record, draftOf(record))) this.retryLater(gameId);
      return;
    }
    const now = this.deps.clock.now();
    const gone = (member: Member): boolean =>
      member.kind === 'person' && member.takeover !== null && isDue(member.takeover, now);
    if (record.seats.some(gone)) {
      const draft = draftOf(record);
      for (const member of draft.seats) {
        if (!gone(member)) continue;
        (member as Person).takenOver = true; // N9
        (member as Person).takeover = null;
      }
      if (!this.commit(record, draft)) this.retryLater(gameId);
      return;
    }
    const { step } = record;
    if (record.status === 'playing' && step && 'at' in step.timer) {
      if (step.kind === 'deal' || step.kind === 'pass') {
        if (step.timer.at <= now) {
          const action: Action =
            step.kind === 'deal'
              ? { type: 'deal', deck: shuffledDeck(random) }
              : { type: 'pass', seat: step.seat as Seat };
          return this.advance(record, action);
        }
      } else {
        const search = this.searchFor(record);
        if (search?.done && this.releaseAt(step as Step & { timer: { at: number } }) <= now) {
          return this.release(record, search);
        }
        if (!search && step.timer.at <= now) this.search(record);
      }
    }
    this.schedule(gameId);
  }

  /** An action the server takes itself: the first of these that the rules accept. */
  private advance(record: GameRecord, ...actions: Action[]): void {
    if (record.game === null) return;
    let refused = '';
    for (const action of actions) {
      const result = apply(record.game, action);
      if (!result.ok) {
        refused = result.error.code;
        continue;
      }
      const draft = draftOf(record);
      draft.game = result.state;
      if (!this.commit(record, draft, { events: result.events })) this.retryLater(record.id);
      return;
    }
    this.deps.log('error', 'serverActionRefused', { gameId: record.id, version: record.version, code: refused });
    this.retryLater(record.id);
  }

  /** A computer's turn, or a person's that ran out (N8, N18): the same computer chooses. */
  private search(record: GameRecord): void {
    const seat = record.step?.seat;
    if (record.game === null || seat === null || seat === undefined) return;
    const { id, turnVersion } = record;
    const view = viewFor(record.game, seat);
    const search: Search = { turnVersion, seat, view, done: false, choice: null };
    this.searches.set(id, search);
    const started = performance.now();
    const decide = async (): Promise<unknown> =>
      this.deps.brain.decide(
        view.phase === 'choosingContract'
          ? { kind: 'contract', input: contractInput(view) }
          : { kind: 'card', input: playInput(view) },
      );
    void decide()
      .catch((error: unknown) => {
        this.deps.log('error', 'computerFailed', { gameId: id, ...errorFields(error) });
        return null;
      })
      .then((choice) => {
        search.done = true;
        search.choice = choice;
        const ms = Math.round(performance.now() - started);
        this.deps.log('info', 'computerMove', { gameId: id, version: turnVersion, ms });
        this.guard(id, () => this.fire(id));
      });
  }

  private release(record: GameRecord, { seat, view, choice }: Search): void {
    const asAction = (value: unknown): Action =>
      view.phase === 'choosingContract'
        ? { type: 'chooseContract', seat, contract: value as Contract }
        : { type: 'playCard', seat, card: value as Card };
    // Should the computer have failed, any legal choice keeps the game going.
    const moves = legalMoves(view);
    const choices: readonly unknown[] = moves.yourTurn ? moves.legal : view.contractsLeft[seat];
    const fallback = asAction(choices[randomInt(choices.length)]);
    this.advance(record, ...(choice === null ? [fallback] : [asAction(choice), fallback]));
  }

  // ---- Lifetime -----------------------------------------------------------------------------

  /** Keeps the record in memory, with the indexes that go with it. */
  private keep(record: GameRecord, owner?: string): void {
    const previous = this.records.get(record.id);
    if (previous) this.unindex(previous);
    this.records.set(record.id, record);
    if (record.status !== 'finished') {
      for (const { guestId } of people(record)) {
        const games = this.byGuest.get(guestId) ?? new Set<string>();
        this.byGuest.set(guestId, games.add(record.id));
      }
    }
    if (record.status === 'playing' && !record.paused) {
      // A game resumed after a pause is counted, but never refused.
      const first = this.peers.get(record.id)?.values().next().value;
      if (!this.inPlay.has(record.id)) this.inPlay.set(record.id, owner ?? first?.address ?? '');
    } else {
      this.inPlay.delete(record.id);
    }
  }

  private unindex(record: GameRecord): void {
    for (const { guestId } of people(record)) {
      const games = this.byGuest.get(guestId);
      games?.delete(record.id);
      if (games?.size === 0) this.byGuest.delete(guestId);
    }
  }

  /** Drops a game from memory; storage is not touched. */
  private forget(gameId: string): void {
    const record = this.records.get(gameId);
    if (record) this.unindex(record);
    this.unschedule(gameId);
    this.records.delete(gameId);
    this.inPlay.delete(gameId);
    this.searches.delete(gameId);
    this.failures.delete(gameId);
    this.unsettled.delete(gameId);
  }

  /** Whether another game in play would be one too many. */
  private full(address: string): boolean {
    const { liveGames, liveGamesPerAddress } = this.deps.capacity;
    if (this.inPlay.size >= liveGames) return true;
    let own = 0;
    for (const owner of this.inPlay.values()) if (owner === address) own++;
    return own >= liveGamesPerAddress;
  }

  /** A game in memory, unless it has just expired. */
  private live(gameId: string): GameRecord | undefined {
    const record = this.records.get(gameId);
    if (!record || this.peers.get(gameId)?.size || !isExpired(record, this.deps.clock.now())) return record;
    this.remove(gameId);
    return undefined;
  }

  /** A finished game read back from storage, to show its final screen. */
  private stored(gameId: string): GameRecord | undefined {
    const found = this.deps.storage.loadGame(gameId);
    if (!found) return undefined;
    try {
      const record = found.read();
      return record.status === 'finished' && !isExpired(record, this.deps.clock.now()) ? record : undefined;
    } catch (error) {
      this.deps.log('error', 'corruptGame', { gameId, error: error instanceof Error ? error.name : 'unknown' });
      return undefined;
    }
  }

  private remove(gameId: string): boolean {
    try {
      this.deps.storage.deleteGame(gameId, this.deps.clock.now());
    } catch (error) {
      this.deps.log('error', 'saveFailed', { gameId, ...errorFields(error) });
      return false;
    }
    this.forget(gameId);
    this.peers.delete(gameId);
    return true;
  }

  /** The unfinished games in which the guest holds a seat. */
  private gamesOf(guestId: string): GameRecord[] {
    return [...(this.byGuest.get(guestId) ?? [])]
      .map((id) => this.live(id))
      .filter((record) => record !== undefined);
  }

  /** An unfinished game in which the guest holds a seat they have not left. */
  private activeGame(guestId: string, exceptId?: string): GameRecord | undefined {
    return this.gamesOf(guestId).find(
      (record) => record.id !== exceptId && !(record.seats[seatOf(record, guestId) as Seat] as Person).left,
    );
  }

  /** Q1: games expire after 7 days without activity. */
  sweep(): void {
    for (const id of [...this.records.keys()]) this.live(id);
    this.deps.storage.purge(this.deps.clock.now());
  }

  /**
   * TR40: tell the clients, then stop every running clock and save what is left on it, all in one
   * transaction.
   */
  shutdown(): void {
    this.closing = true;
    for (const id of [...this.timers.keys()]) this.unschedule(id);
    for (const connected of this.peers.values()) {
      for (const peer of connected.values()) {
        peer.send({ type: 'closing' });
        peer.close(CLOSE.goingAway);
      }
    }
    this.peers.clear();
    const now = this.deps.clock.now();
    const drafts: GameRecord[] = [];
    for (const record of this.records.values()) {
      // A paused game was saved as it is.
      if (record.status !== 'playing' || record.paused) continue;
      const draft = draftOf(record);
      settle(draft, () => false, now, this.deps.timing, 0, random);
      draft.version += 1;
      draft.savedAt = now;
      drafts.push(draft);
    }
    if (drafts.length === 0) return;
    try {
      this.deps.storage.saveGames(drafts);
      for (const draft of drafts) this.keep(draft);
    } catch (error) {
      this.deps.log('error', 'saveFailed', { games: drafts.length, ...errorFields(error) });
    }
  }
}
