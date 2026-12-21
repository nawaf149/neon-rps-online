import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCommitPayload,
  computeCommitHash,
  evaluateRoundIntegrity,
  generateSalt,
  getSupabaseChannelName,
  shortHash,
  verifyCommitReveal,
} from './commitReveal';

test('getSupabaseChannelName uses rps-room-<CODE> format', () => {
  assert.equal(getSupabaseChannelName('ab12c'), 'rps-room-AB12C');
  assert.equal(getSupabaseChannelName(' ZX99Q '), 'rps-room-ZX99Q');
});

test('generateSalt produces random 32-char hex salts', () => {
  const s1 = generateSalt();
  const s2 = generateSalt();
  assert.match(s1, /^[a-f0-9]{32}$/);
  assert.match(s2, /^[a-f0-9]{32}$/);
  assert.notEqual(s1, s2);
});

test('buildCommitPayload formats choice:salt:roundId exactly', () => {
  assert.equal(buildCommitPayload('rock', 'abc123', 4), 'rock:abc123:4');
});

test('computeCommitHash and verifyCommitReveal accept matching commit and reject tampering', async () => {
  const salt = generateSalt();
  const hash = await computeCommitHash('paper', salt, 2);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(shortHash(hash), `${hash.slice(0, 6)}…`);

  assert.equal(await verifyCommitReveal(hash, 'paper', salt, 2), true);
  assert.equal(await verifyCommitReveal(hash, 'rock', salt, 2), false);
  assert.equal(await verifyCommitReveal(hash, 'paper', `${salt}x`, 2), false);
  assert.equal(await verifyCommitReveal(hash, 'paper', salt, 3), false);
  assert.equal(await verifyCommitReveal(hash, 'lizard', salt, 2), false);
  assert.equal(await verifyCommitReveal('not-a-hash', 'paper', salt, 2), false);
});

test('evaluateRoundIntegrity validates honest round and cancels cheat/timeout attempts', async () => {
  const mySalt = generateSalt();
  const oppSalt = generateSalt();
  const myCommitHash = await computeCommitHash('rock', mySalt, 1);
  const oppCommitHash = await computeCommitHash('scissors', oppSalt, 1);

  const honest = await evaluateRoundIntegrity({
    roundId: 1,
    myCommitHash,
    myChoice: 'rock',
    mySalt,
    oppCommitHash,
    oppReveal: {
      senderId: 'p2',
      roundId: 1,
      choice: 'scissors',
      salt: oppSalt,
    },
  });
  assert.equal(honest.valid, true);
  if (honest.valid) {
    assert.equal(honest.outcome, 'win');
  }

  // Opponent tries to switch scissors -> paper after committing
  const cheat = await evaluateRoundIntegrity({
    roundId: 1,
    myCommitHash,
    myChoice: 'rock',
    mySalt,
    oppCommitHash,
    oppReveal: {
      senderId: 'p2',
      roundId: 1,
      choice: 'paper',
      salt: oppSalt,
    },
  });
  assert.equal(cheat.valid, false);
  if (!cheat.valid) {
    assert.equal(cheat.reason, 'mismatch_opponent');
  }

  // Timeout before reveal
  const timeout = await evaluateRoundIntegrity({
    roundId: 1,
    myCommitHash,
    myChoice: 'rock',
    mySalt,
    oppCommitHash,
    oppReveal: null,
    timedOut: true,
  });
  assert.equal(timeout.valid, false);
  if (!timeout.valid) {
    assert.equal(timeout.reason, 'timeout');
  }
});
