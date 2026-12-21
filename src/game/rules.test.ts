import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRoundResult,
  calculateWinRate,
  createInitialGameState,
  determineOutcome,
  getOutcomeMessage,
  getTargetWins,
  MAX_HISTORY_ITEMS,
  pickCpuChoice,
  sanitizeSavedState,
} from './rules';

test('determineOutcome covers all 9 rock-paper-scissors combinations', () => {
  assert.equal(determineOutcome('rock', 'rock'), 'draw');
  assert.equal(determineOutcome('paper', 'paper'), 'draw');
  assert.equal(determineOutcome('scissors', 'scissors'), 'draw');

  assert.equal(determineOutcome('rock', 'scissors'), 'win');
  assert.equal(determineOutcome('paper', 'rock'), 'win');
  assert.equal(determineOutcome('scissors', 'paper'), 'win');

  assert.equal(determineOutcome('rock', 'paper'), 'lose');
  assert.equal(determineOutcome('paper', 'scissors'), 'lose');
  assert.equal(determineOutcome('scissors', 'rock'), 'lose');
});

test('pickCpuChoice maps RNG deterministically and clamps out-of-range values', () => {
  assert.equal(pickCpuChoice(() => 0), 'rock');
  assert.equal(pickCpuChoice(() => 0.34), 'paper');
  assert.equal(pickCpuChoice(() => 0.99), 'scissors');
  assert.equal(pickCpuChoice(() => 1.5), 'scissors');
  assert.equal(pickCpuChoice(() => -0.5), 'rock');
  assert.equal(pickCpuChoice(() => Number.NaN), 'rock');
});

test('applyRoundResult updates scores, streak, bestStreak, and history order', () => {
  let state = createInitialGameState();

  const r1 = applyRoundResult(state, 'rock', 'scissors');
  assert.equal(r1.outcome, 'win');
  assert.equal(r1.matchWinner, null);
  assert.equal(r1.nextState.playerScore, 1);
  assert.equal(r1.nextState.streak, 1);
  assert.equal(r1.nextState.bestStreak, 1);
  assert.equal(r1.nextState.history.length, 1);

  const r2 = applyRoundResult(r1.nextState, 'paper', 'rock');
  assert.equal(r2.nextState.playerScore, 2);
  assert.equal(r2.nextState.streak, 2);
  assert.equal(r2.nextState.bestStreak, 2);
  assert.equal(r2.nextState.history[0].id, 2);
  assert.equal(r2.nextState.history[1].id, 1);

  const r3 = applyRoundResult(r2.nextState, 'rock', 'rock');
  assert.equal(r3.outcome, 'draw');
  assert.equal(r3.nextState.draws, 1);
  assert.equal(r3.nextState.streak, 0);
  assert.equal(r3.nextState.bestStreak, 2);

  const r4 = applyRoundResult(r3.nextState, 'scissors', 'rock');
  assert.equal(r4.outcome, 'lose');
  assert.equal(r4.nextState.cpuScore, 1);
  assert.equal(r4.nextState.streak, 0);
  assert.equal(r4.nextState.bestStreak, 2);

  state = r4.nextState;
  for (let i = 0; i < 12; i++) {
    state = applyRoundResult(state, 'rock', 'scissors').nextState;
  }
  assert.equal(state.history.length, MAX_HISTORY_ITEMS);
});

test('match modes trigger matchWinner at the right win threshold', () => {
  assert.equal(getTargetWins('free'), null);
  assert.equal(getTargetWins('bo3'), 2);
  assert.equal(getTargetWins('bo5'), 3);

  let bo3 = createInitialGameState({ mode: 'bo3' });
  const w1 = applyRoundResult(bo3, 'rock', 'scissors');
  assert.equal(w1.matchWinner, null);
  const w2 = applyRoundResult(w1.nextState, 'paper', 'rock');
  assert.equal(w2.matchWinner, 'player');

  let bo5 = createInitialGameState({ mode: 'bo5' });
  bo5 = applyRoundResult(bo5, 'rock', 'paper').nextState;
  bo5 = applyRoundResult(bo5, 'rock', 'paper').nextState;
  const l3 = applyRoundResult(bo5, 'rock', 'paper');
  assert.equal(l3.matchWinner, 'cpu');
});

test('calculateWinRate handles zero and rounded percentages', () => {
  assert.equal(calculateWinRate(0, 0, 0), 0);
  assert.equal(calculateWinRate(2, 1, 1), 50);
  assert.equal(calculateWinRate(1, 2, 0), 33);
  assert.equal(calculateWinRate(3, 0, 0), 100);
});

test('sanitizeSavedState handles malformed input safely', () => {
  const empty = sanitizeSavedState(null);
  assert.equal(empty.playerScore, 0);
  assert.equal(empty.soundEnabled, true);
  assert.equal(empty.mode, 'free');

  const recovered = sanitizeSavedState({
    playerScore: 4.9,
    cpuScore: -3,
    draws: 'invalid',
    streak: 3,
    bestStreak: 1,
    mode: 'bo3',
    soundEnabled: false,
    history: [
      { id: 2, playerChoice: 'rock', cpuChoice: 'scissors', outcome: 'win' },
      { id: 9, playerChoice: 'lizard', cpuChoice: 'spock', outcome: 'win' },
    ],
    nextRecordId: 1,
  });

  assert.equal(recovered.playerScore, 4);
  assert.equal(recovered.cpuScore, 0);
  assert.equal(recovered.draws, 0);
  assert.equal(recovered.bestStreak, 3);
  assert.equal(recovered.mode, 'bo3');
  assert.equal(recovered.soundEnabled, false);
  assert.equal(recovered.history.length, 1);
  assert.equal(recovered.nextRecordId, 3);
});

test('getOutcomeMessage returns Arabic outcome strings', () => {
  assert.ok(getOutcomeMessage('win').includes('فزت'));
  assert.ok(getOutcomeMessage('lose').includes('الذكاء الاصطناعي'));
  assert.ok(getOutcomeMessage('draw').includes('تعادل'));
});
