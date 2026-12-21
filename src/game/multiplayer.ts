import {
  CHOICES,
  determineOutcome,
  type ChoiceKey,
  type RoundOutcome,
} from './rules.ts';

export type PlayerRole = 'host' | 'guest';

export interface RoomRoundSnapshot {
  roundId: number;
  hostChoice: ChoiceKey;
  guestChoice: ChoiceKey;
  hostOutcome: RoundOutcome;
  guestOutcome: RoundOutcome;
  hostScore: number;
  guestScore: number;
  draws: number;
}

export interface RoomRecord {
  code: string;
  hostId: string;
  guestId: string | null;
  hostScore: number;
  guestScore: number;
  draws: number;
  hostChoice: ChoiceKey | null;
  guestChoice: ChoiceKey | null;
  roundId: number;
  isRevealing: boolean;
  updatedAt: number;
}

export type ClientToServerMessage =
  | { type: 'create_room' }
  | { type: 'join_room'; code: string }
  | { type: 'choice'; choice: ChoiceKey }
  | { type: 'reset' }
  | { type: 'leave_room' };

export type ServerToClientMessage =
  | {
      type: 'room_created';
      code: string;
      role: 'host';
    }
  | {
      type: 'room_joined';
      code: string;
      role: PlayerRole;
      opponentConnected: boolean;
      myScore: number;
      oppScore: number;
      draws: number;
    }
  | {
      type: 'opponent_joined';
      code: string;
    }
  | {
      type: 'opponent_ready';
      roundId: number;
    }
  | {
      type: 'choice_locked';
      choice: ChoiceKey;
      roundId: number;
    }
  | {
      type: 'round_result';
      roundId: number;
      myChoice: ChoiceKey;
      oppChoice: ChoiceKey;
      outcome: RoundOutcome;
      myScore: number;
      oppScore: number;
      draws: number;
    }
  | {
      type: 'scores_reset';
      myScore: 0;
      oppScore: 0;
      draws: 0;
    }
  | {
      type: 'opponent_left';
    }
  | {
      type: 'room_error';
      code: string;
      message: string;
    };

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 5;
export const ROOM_IDLE_TTL_MS = 1000 * 60 * 45;

export function normalizeRoomCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}

export function isValidChoice(value: unknown): value is ChoiceKey {
  return value === 'rock' || value === 'paper' || value === 'scissors';
}

export function generateRoomCode(
  existingCodes: ReadonlySet<string>,
  rng: () => number = Math.random,
): string {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
      const r = rng();
      const clamped = Number.isFinite(r) ? Math.min(Math.max(r, 0), 0.999999) : 0;
      const idx = Math.floor(clamped * ROOM_CODE_ALPHABET.length);
      code += ROOM_CODE_ALPHABET[idx];
    }
    if (!existingCodes.has(code)) {
      return code;
    }
  }
  return `R${Date.now().toString(36).slice(-4).toUpperCase()}`;
}

export function getMultiplayerOutcomeMessage(outcome: RoundOutcome): string {
  switch (outcome) {
    case 'win':
      return 'كفو! فزت في الجولة 🔥';
    case 'lose':
      return 'فاز خصمك في الجولة! 💥';
    case 'draw':
      return 'تعادل! نفس الحركة ⚡';
  }
}

export function parseClientMessage(raw: string): ClientToServerMessage | null {
  try {
    const parsed = JSON.parse(raw) as Partial<ClientToServerMessage> & {
      code?: unknown;
      choice?: unknown;
    };
    if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') {
      return null;
    }
    switch (parsed.type) {
      case 'create_room':
        return { type: 'create_room' };
      case 'join_room': {
        if (typeof parsed.code !== 'string') return null;
        const normalized = normalizeRoomCode(parsed.code);
        return { type: 'join_room', code: normalized };
      }
      case 'choice': {
        if (!isValidChoice(parsed.choice)) return null;
        return { type: 'choice', choice: parsed.choice };
      }
      case 'reset':
        return { type: 'reset' };
      case 'leave_room':
        return { type: 'leave_room' };
      default:
        return null;
    }
  } catch {
    return null;
  }
}

export interface RoomActionResult {
  ok: boolean;
  errorCode?: string;
  errorMessage?: string;
  roundSnapshot?: RoomRoundSnapshot;
  opponentNotifiedReady?: boolean;
}

export class RoomManager {
  private readonly rooms = new Map<string, RoomRecord>();
  private readonly clientRoom = new Map<string, string>();

  public get size(): number {
    return this.rooms.size;
  }

  public getRoom(code: string): RoomRecord | undefined {
    return this.rooms.get(code);
  }

  public getRoomForClient(clientId: string): RoomRecord | undefined {
    const code = this.clientRoom.get(clientId);
    if (!code) return undefined;
    return this.rooms.get(code);
  }

  public getPlayerRole(room: RoomRecord, clientId: string): PlayerRole | null {
    if (room.hostId === clientId) return 'host';
    if (room.guestId === clientId) return 'guest';
    return null;
  }

  public createRoom(hostId: string, now = Date.now(), rng?: () => number): RoomRecord {
    this.leaveRoom(hostId);
    const code = generateRoomCode(new Set(this.rooms.keys()), rng);
    const room: RoomRecord = {
      code,
      hostId,
      guestId: null,
      hostScore: 0,
      guestScore: 0,
      draws: 0,
      hostChoice: null,
      guestChoice: null,
      roundId: 1,
      isRevealing: false,
      updatedAt: now,
    };
    this.rooms.set(code, room);
    this.clientRoom.set(hostId, code);
    return room;
  }

  public joinRoom(
    guestId: string,
    rawCode: string,
    now = Date.now(),
  ): { ok: true; room: RoomRecord } | { ok: false; errorCode: string; errorMessage: string } {
    const code = normalizeRoomCode(rawCode);
    if (!code) {
      return {
        ok: false,
        errorCode: 'EMPTY_CODE',
        errorMessage: 'اكتب رمز الغرفة أولاً!',
      };
    }

    const room = this.rooms.get(code);
    if (!room) {
      return {
        ok: false,
        errorCode: 'NOT_FOUND',
        errorMessage: 'تعذر إيجاد الغرفة، تأكد من الرمز!',
      };
    }

    if (room.hostId === guestId) {
      return { ok: true, room };
    }

    if (room.guestId && room.guestId !== guestId) {
      return {
        ok: false,
        errorCode: 'ROOM_FULL',
        errorMessage: 'الغرفة ممتلئة بلاعبين بالفعل.',
      };
    }

    this.leaveRoom(guestId);
    room.guestId = guestId;
    room.hostChoice = null;
    room.guestChoice = null;
    room.isRevealing = false;
    room.updatedAt = now;
    this.clientRoom.set(guestId, code);
    return { ok: true, room };
  }

  public submitChoice(
    clientId: string,
    choice: ChoiceKey,
    now = Date.now(),
  ): RoomActionResult {
    const room = this.getRoomForClient(clientId);
    if (!room) {
      return {
        ok: false,
        errorCode: 'NO_ROOM',
        errorMessage: 'أنت غير متصل بأي غرفة حالياً.',
      };
    }

    if (!room.guestId) {
      return {
        ok: false,
        errorCode: 'WAITING_OPPONENT',
        errorMessage: 'انتظر انضمام خصمك أولاً.',
      };
    }

    if (room.isRevealing) {
      return {
        ok: false,
        errorCode: 'REVEALING',
        errorMessage: 'جاري كشف نتيجة الجولة الحالية.',
      };
    }

    const role = this.getPlayerRole(room, clientId);
    if (!role) {
      return {
        ok: false,
        errorCode: 'NOT_MEMBER',
        errorMessage: 'لا يمكنك اللعب في هذه الغرفة.',
      };
    }

    if (role === 'host') {
      if (room.hostChoice !== null) {
        return { ok: false, errorCode: 'ALREADY_CHOSEN', errorMessage: 'لقد اخترت حركتك بالفعل.' };
      }
      room.hostChoice = choice;
    } else {
      if (room.guestChoice !== null) {
        return { ok: false, errorCode: 'ALREADY_CHOSEN', errorMessage: 'لقد اخترت حركتك بالفعل.' };
      }
      room.guestChoice = choice;
    }

    room.updatedAt = now;

    if (room.hostChoice && room.guestChoice) {
      const hostChoice = room.hostChoice;
      const guestChoice = room.guestChoice;
      const hostOutcome = determineOutcome(hostChoice, guestChoice);
      const guestOutcome: RoundOutcome =
        hostOutcome === 'win' ? 'lose' : hostOutcome === 'lose' ? 'win' : 'draw';

      if (hostOutcome === 'win') {
        room.hostScore += 1;
      } else if (hostOutcome === 'lose') {
        room.guestScore += 1;
      } else {
        room.draws += 1;
      }

      const resolvedRoundId = room.roundId;
      room.roundId += 1;
      room.hostChoice = null;
      room.guestChoice = null;
      room.isRevealing = false;

      return {
        ok: true,
        roundSnapshot: {
          roundId: resolvedRoundId,
          hostChoice,
          guestChoice,
          hostOutcome,
          guestOutcome,
          hostScore: room.hostScore,
          guestScore: room.guestScore,
          draws: room.draws,
        },
      };
    }

    return {
      ok: true,
      opponentNotifiedReady: true,
    };
  }

  public resetRoom(clientId: string, now = Date.now()): RoomRecord | null {
    const room = this.getRoomForClient(clientId);
    if (!room) return null;
    room.hostScore = 0;
    room.guestScore = 0;
    room.draws = 0;
    room.hostChoice = null;
    room.guestChoice = null;
    room.isRevealing = false;
    room.roundId += 1;
    room.updatedAt = now;
    return room;
  }

  public leaveRoom(clientId: string): { remainingClientId: string | null; roomCode: string | null } {
    const code = this.clientRoom.get(clientId);
    if (!code) {
      return { remainingClientId: null, roomCode: null };
    }

    this.clientRoom.delete(clientId);
    const room = this.rooms.get(code);
    if (!room) {
      return { remainingClientId: null, roomCode: code };
    }

    room.hostChoice = null;
    room.guestChoice = null;
    room.isRevealing = false;

    if (room.hostId === clientId) {
      const remaining = room.guestId;
      if (remaining) {
        this.clientRoom.delete(remaining);
      }
      this.rooms.delete(code);
      return { remainingClientId: remaining, roomCode: code };
    }

    if (room.guestId === clientId) {
      room.guestId = null;
      room.updatedAt = Date.now();
      return { remainingClientId: room.hostId, roomCode: code };
    }

    return { remainingClientId: null, roomCode: code };
  }

  public pruneIdleRooms(now = Date.now(), ttlMs = ROOM_IDLE_TTL_MS): number {
    let removed = 0;
    for (const [code, room] of this.rooms.entries()) {
      if (now - room.updatedAt > ttlMs) {
        this.clientRoom.delete(room.hostId);
        if (room.guestId) {
          this.clientRoom.delete(room.guestId);
        }
        this.rooms.delete(code);
        removed++;
      }
    }
    return removed;
  }
}

export function getChoiceEmoji(choice: ChoiceKey): string {
  return CHOICES[choice].emoji;
}
