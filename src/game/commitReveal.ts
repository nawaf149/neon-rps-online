import { determineOutcome, type ChoiceKey, type RoundOutcome } from './rules.ts';

export const REVEAL_TIMEOUT_MS = 12000;
export const ROOM_CHANNEL_PREFIX = 'rps-room-';

export interface CommitPayload {
  senderId: string;
  roundId: number;
  hash: string;
}

export interface RevealPayload {
  senderId: string;
  roundId: number;
  choice: ChoiceKey;
  salt: string;
}

export type IntegrityStatus =
  | {
      valid: true;
      outcome: RoundOutcome;
    }
  | {
      valid: false;
      reason: 'mismatch_opponent' | 'mismatch_self' | 'invalid_choice' | 'timeout';
      message: string;
    };

export function getSupabaseChannelName(roomCode: string): string {
  return `${ROOM_CHANNEL_PREFIX}${roomCode.trim().toUpperCase()}`;
}

export function isValidRpsChoice(value: unknown): value is ChoiceKey {
  return value === 'rock' || value === 'paper' || value === 'scissors';
}

export function isValidHexHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
}

export function generateSalt(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function buildCommitPayload(
  choice: ChoiceKey,
  salt: string,
  roundId: number,
): string {
  return `${choice}:${salt}:${roundId}`;
}

export async function computeCommitHash(
  choice: ChoiceKey,
  salt: string,
  roundId: number,
): Promise<string> {
  const payload = buildCommitPayload(choice, salt, roundId);
  const encoded = new TextEncoder().encode(payload);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i++) {
    hex += view[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyCommitReveal(
  expectedHash: string,
  choice: unknown,
  salt: unknown,
  roundId: number,
): Promise<boolean> {
  if (!isValidHexHash(expectedHash)) return false;
  if (!isValidRpsChoice(choice)) return false;
  if (typeof salt !== 'string' || salt.length < 8) return false;
  if (!Number.isInteger(roundId) || roundId <= 0) return false;

  const computed = await computeCommitHash(choice, salt, roundId);
  return constantTimeEquals(computed, expectedHash.toLowerCase());
}

export async function evaluateRoundIntegrity(params: {
  roundId: number;
  myCommitHash: string;
  myChoice: ChoiceKey;
  mySalt: string;
  oppCommitHash: string;
  oppReveal: RevealPayload | null;
  timedOut?: boolean;
}): Promise<IntegrityStatus> {
  if (params.timedOut || !params.oppReveal) {
    return {
      valid: false,
      reason: 'timeout',
      message: 'تم إلغاء الجولة: تأخر الخصم في الكشف (محاولة غش محتملة) ⚠️',
    };
  }

  const selfValid = await verifyCommitReveal(
    params.myCommitHash,
    params.myChoice,
    params.mySalt,
    params.roundId,
  );
  if (!selfValid) {
    return {
      valid: false,
      reason: 'mismatch_self',
      message: 'تم إلغاء الجولة: خطأ في التحقق من التشفير المحلي ⚠️',
    };
  }

  if (!isValidRpsChoice(params.oppReveal.choice)) {
    return {
      valid: false,
      reason: 'invalid_choice',
      message: 'تم إلغاء الجولة: اختيار الخصم غير صالح (محاولة غش محتملة) ⚠️',
    };
  }

  const oppValid = await verifyCommitReveal(
    params.oppCommitHash,
    params.oppReveal.choice,
    params.oppReveal.salt,
    params.roundId,
  );
  if (!oppValid) {
    return {
      valid: false,
      reason: 'mismatch_opponent',
      message: 'تم إلغاء الجولة: عدم تطابق SHA-256 للخصم (محاولة غش محتملة) ⚠️',
    };
  }

  return {
    valid: true,
    outcome: determineOutcome(params.myChoice, params.oppReveal.choice),
  };
}

export function shortHash(hash: string): string {
  if (hash.length < 10) return hash;
  return `${hash.slice(0, 6)}…`;
}
