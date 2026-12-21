import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateRoomCode,
  normalizeRoomCode,
  parseClientMessage,
  ROOM_CODE_LENGTH,
  RoomManager,
} from './multiplayer';

test('normalizeRoomCode trims, uppercases, and strips invalid characters', () => {
  assert.equal(normalizeRoomCode(' ab-3x! '), 'AB3X');
  assert.equal(normalizeRoomCode('abcde123'), 'ABCDE1');
});

test('generateRoomCode returns unambiguous length-5 code avoiding collisions', () => {
  const existing = new Set<string>(['AAAAA']);
  const code = generateRoomCode(existing, () => 0);
  assert.equal(code.length, ROOM_CODE_LENGTH);
  assert.notEqual(code, 'AAAAA');
});

test('parseClientMessage validates message shapes strictly', () => {
  assert.deepEqual(parseClientMessage('{"type":"create_room"}'), { type: 'create_room' });
  assert.deepEqual(parseClientMessage('{"type":"join_room","code":" ab12z "}'), {
    type: 'join_room',
    code: 'AB12Z',
  });
  assert.deepEqual(parseClientMessage('{"type":"choice","choice":"rock"}'), {
    type: 'choice',
    choice: 'rock',
  });
  assert.equal(parseClientMessage('{"type":"choice","choice":"lizard"}'), null);
  assert.equal(parseClientMessage('not json'), null);
  assert.equal(parseClientMessage('{"type":"unknown"}'), null);
});

test('RoomManager handles create, join, secret locking, simultaneous resolve, and reset', () => {
  const manager = new RoomManager();
  const room = manager.createRoom('host-1', 1000, () => 0.1);
  assert.equal(room.code.length, ROOM_CODE_LENGTH);
  assert.equal(manager.size, 1);

  const missing = manager.joinRoom('guest-1', 'ZZZZZ');
  assert.equal(missing.ok, false);
  assert.equal(missing.errorCode, 'NOT_FOUND');

  // Cannot submit choice before opponent joins
  const earlyChoice = manager.submitChoice('host-1', 'rock');
  assert.equal(earlyChoice.ok, false);
  assert.equal(earlyChoice.errorCode, 'WAITING_OPPONENT');

  const joined = manager.joinRoom('guest-1', room.code.toLowerCase());
  assert.equal(joined.ok, true);

  // Third player rejected
  const third = manager.joinRoom('guest-2', room.code);
  assert.equal(third.ok, false);
  assert.equal(third.errorCode, 'ROOM_FULL');

  // Host locks rock (no snapshot yet, secret kept server-side)
  const hostMove = manager.submitChoice('host-1', 'rock');
  assert.equal(hostMove.ok, true);
  assert.equal(hostMove.opponentNotifiedReady, true);
  assert.equal(hostMove.roundSnapshot, undefined);

  // Duplicate submission blocked
  const dup = manager.submitChoice('host-1', 'paper');
  assert.equal(dup.ok, false);
  assert.equal(dup.errorCode, 'ALREADY_CHOSEN');

  // Guest locks scissors -> resolves simultaneously
  const guestMove = manager.submitChoice('guest-1', 'scissors');
  assert.equal(guestMove.ok, true);
  assert.ok(guestMove.roundSnapshot);
  assert.equal(guestMove.roundSnapshot.hostOutcome, 'win');
  assert.equal(guestMove.roundSnapshot.guestOutcome, 'lose');
  assert.equal(guestMove.roundSnapshot.hostScore, 1);
  assert.equal(guestMove.roundSnapshot.guestScore, 0);
  assert.equal(guestMove.roundSnapshot.draws, 0);

  // Draw round
  manager.submitChoice('host-1', 'paper');
  const drawRes = manager.submitChoice('guest-1', 'paper');
  assert.equal(drawRes.roundSnapshot?.hostOutcome, 'draw');
  assert.equal(drawRes.roundSnapshot?.draws, 1);

  // Reset clears both scores and draws
  const reset = manager.resetRoom('guest-1');
  assert.ok(reset);
  assert.equal(reset.hostScore, 0);
  assert.equal(reset.guestScore, 0);
  assert.equal(reset.draws, 0);
});

test('RoomManager handles guest disconnect and host disconnect cleanly', () => {
  const manager = new RoomManager();
  const room = manager.createRoom('host-1');
  manager.joinRoom('guest-1', room.code);

  // Guest leaves -> host remains in room
  const guestLeave = manager.leaveRoom('guest-1');
  assert.equal(guestLeave.remainingClientId, 'host-1');
  assert.equal(manager.size, 1);
  assert.equal(manager.getRoom(room.code)?.guestId, null);

  // Host leaves -> room removed
  manager.joinRoom('guest-2', room.code);
  const hostLeave = manager.leaveRoom('host-1');
  assert.equal(hostLeave.remainingClientId, 'guest-2');
  assert.equal(manager.size, 0);
});

test('RoomManager prunes idle rooms after TTL', () => {
  const manager = new RoomManager();
  manager.createRoom('host-1', 100);
  manager.createRoom('host-2', 5000);
  const pruned = manager.pruneIdleRooms(2000, 1000);
  assert.equal(pruned, 1);
  assert.equal(manager.size, 1);
});
