// What one guest is sent. Game state leaves the server only through viewFor (TR4, A8).
import type { LobbyMessage, SeatInfo, ViewMessage } from '@lora/protocol';
import { viewFor, type GameEvent, type Seat } from '@lora/rules';
import type { GameRecord, Member } from './record.ts';
import { timeLeftMs } from './settle.ts';

/** B3: a computer has no name; the app labels it. */
const COMPUTER: SeatInfo = { kind: 'computer', name: null, connected: true, takenOver: false };

function seatInfo(member: Member, isPresent: (guestId: string) => boolean): SeatInfo {
  if (member.kind === 'computer') return COMPUTER;
  return {
    kind: 'person',
    name: member.name,
    connected: isPresent(member.guestId),
    takenOver: member.takenOver,
  };
}

/** N16: the people in join order, then the seats the computer will play. */
function seats(record: GameRecord, isPresent: (guestId: string) => boolean): SeatInfo[] {
  return Array.from({ length: 4 }, (_, seat) => {
    const member = record.seats[seat];
    return member === undefined ? COMPUTER : seatInfo(member, isPresent);
  });
}

export function inviteUrl(publicBaseUrl: string, code: string): string {
  return `${publicBaseUrl.replace(/\/+$/, '')}/j/${code}`;
}

export interface MessageContext {
  readonly isPresent: (guestId: string) => boolean;
  readonly publicBaseUrl: string;
  readonly now: number;
}

export function messageFor(
  record: GameRecord,
  seat: Seat,
  context: MessageContext,
  events: readonly GameEvent[] = [],
  ack?: string,
): LobbyMessage | ViewMessage {
  if (record.game === null) {
    return {
      type: 'lobby',
      gameId: record.id,
      version: record.version,
      code: record.code,
      inviteUrl: inviteUrl(context.publicBaseUrl, record.code),
      you: seat,
      seats: seats(record, context.isPresent) as LobbyMessage['seats'],
      options: record.options,
      limits: record.limits,
    };
  }
  return {
    type: 'view',
    gameId: record.id,
    version: record.version,
    // The rules types are readonly; the message types are not.
    view: viewFor(record.game, seat) as ViewMessage['view'],
    seats: seats(record, context.isPresent),
    limits: record.limits,
    timeLeftMs: timeLeftMs(record, context.now),
    events: events as ViewMessage['events'],
    ...(ack === undefined ? {} : { ack }),
  };
}
