export type ChoiceKey = 'rock' | 'paper' | 'scissors';

export type RoundOutcome = 'win' | 'lose' | 'draw';

export type GameMode = 'free' | 'bo3' | 'bo5';

export interface ChoiceDefinition {
  key: ChoiceKey;
  emoji: string;
  name: string;
  beats: ChoiceKey;
  shortcut: string;
}

export interface RoundRecord {
  id: number;
  playerChoice: ChoiceKey;
  cpuChoice: ChoiceKey;
  outcome: RoundOutcome;
}

export interface GameState {
  playerScore: number;
  cpuScore: number;
  draws: number;
  streak: number;
  bestStreak: number;
  mode: GameMode;
  soundEnabled: boolean;
  history: RoundRecord[];
  nextRecordId: number;
}

export interface MatchResolution {
  nextState: GameState;
  outcome: RoundOutcome;
  matchWinner: 'player' | 'cpu' | null;
}

export const STORAGE_KEY = 'rps_neon_cyber_state_v1';
export const MAX_HISTORY_ITEMS = 8;

export const CHOICE_KEYS: readonly ChoiceKey[] = ['rock', 'paper', 'scissors'];

export const CHOICES: Record<ChoiceKey, ChoiceDefinition> = {
  rock: {
    key: 'rock',
    emoji: '✊',
    name: 'حجرة',
    beats: 'scissors',
    shortcut: '1',
  },
  paper: {
    key: 'paper',
    emoji: '✋',
    name: 'ورقة',
    beats: 'rock',
    shortcut: '2',
  },
  scissors: {
    key: 'scissors',
    emoji: '✌️',
    name: 'مقص',
    beats: 'paper',
    shortcut: '3',
  },
};

export interface ModeDefinition {
  key: GameMode;
  label: string;
  targetWins: number | null;
}

export const GAME_MODES: readonly ModeDefinition[] = [
  { key: 'free', label: 'لعب حر', targetWins: null },
  { key: 'bo3', label: 'أول 2', targetWins: 2 },
  { key: 'bo5', label: 'أول 3', targetWins: 3 },
];

export const INITIAL_RESULT_TEXT = 'اختر حركتك لتبدأ التحدي!';
export const RESOLVING_TEXT = 'استعد...';
export const RESET_TEXT = 'تم تصفير النتيجة، ابدأ من جديد!';

export function createInitialGameState(
  overrides: Partial<Pick<GameState, 'mode' | 'soundEnabled' | 'bestStreak'>> = {},
): GameState {
  return {
    playerScore: 0,
    cpuScore: 0,
    draws: 0,
    streak: 0,
    bestStreak: overrides.bestStreak ?? 0,
    mode: overrides.mode ?? 'free',
    soundEnabled: overrides.soundEnabled ?? true,
    history: [],
    nextRecordId: 1,
  };
}

export function getTargetWins(mode: GameMode): number | null {
  switch (mode) {
    case 'bo3':
      return 2;
    case 'bo5':
      return 3;
    case 'free':
    default:
      return null;
  }
}

export function determineOutcome(
  playerChoice: ChoiceKey,
  cpuChoice: ChoiceKey,
): RoundOutcome {
  if (playerChoice === cpuChoice) {
    return 'draw';
  }
  return CHOICES[playerChoice].beats === cpuChoice ? 'win' : 'lose';
}

export function pickCpuChoice(rng: () => number = Math.random): ChoiceKey {
  const raw = rng();
  const clamped = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 0.999999) : 0;
  const index = Math.floor(clamped * CHOICE_KEYS.length);
  return CHOICE_KEYS[index];
}

export function getOutcomeMessage(outcome: RoundOutcome): string {
  switch (outcome) {
    case 'win':
      return 'فزت في الجولة! 🔥';
    case 'lose':
      return 'فاز الذكاء الاصطناعي! 💥';
    case 'draw':
      return 'تعادل! جولة متقاربة ⚡';
  }
}

export function applyRoundResult(
  state: GameState,
  playerChoice: ChoiceKey,
  cpuChoice: ChoiceKey,
): MatchResolution {
  const outcome = determineOutcome(playerChoice, cpuChoice);

  const playerScore = outcome === 'win' ? state.playerScore + 1 : state.playerScore;
  const cpuScore = outcome === 'lose' ? state.cpuScore + 1 : state.cpuScore;
  const draws = outcome === 'draw' ? state.draws + 1 : state.draws;
  const streak = outcome === 'win' ? state.streak + 1 : 0;
  const bestStreak = Math.max(state.bestStreak, streak);

  const record: RoundRecord = {
    id: state.nextRecordId,
    playerChoice,
    cpuChoice,
    outcome,
  };

  const history = [record, ...state.history].slice(0, MAX_HISTORY_ITEMS);

  const nextState: GameState = {
    ...state,
    playerScore,
    cpuScore,
    draws,
    streak,
    bestStreak,
    history,
    nextRecordId: state.nextRecordId + 1,
  };

  const targetWins = getTargetWins(state.mode);
  let matchWinner: 'player' | 'cpu' | null = null;
  if (targetWins !== null) {
    if (playerScore >= targetWins) {
      matchWinner = 'player';
    } else if (cpuScore >= targetWins) {
      matchWinner = 'cpu';
    }
  }

  return { nextState, outcome, matchWinner };
}

export function calculateWinRate(playerScore: number, cpuScore: number, draws: number): number {
  const total = playerScore + cpuScore + draws;
  if (total <= 0) {
    return 0;
  }
  return Math.round((playerScore / total) * 100);
}

function isChoiceKey(value: unknown): value is ChoiceKey {
  return value === 'rock' || value === 'paper' || value === 'scissors';
}

function isRoundOutcome(value: unknown): value is RoundOutcome {
  return value === 'win' || value === 'lose' || value === 'draw';
}

function isGameMode(value: unknown): value is GameMode {
  return value === 'free' || value === 'bo3' || value === 'bo5';
}

function toSafeNonNegInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.floor(value);
}

export function sanitizeSavedState(raw: unknown): GameState {
  if (!raw || typeof raw !== 'object') {
    return createInitialGameState();
  }

  const candidate = raw as Partial<GameState>;
  const playerScore = toSafeNonNegInt(candidate.playerScore);
  const cpuScore = toSafeNonNegInt(candidate.cpuScore);
  const draws = toSafeNonNegInt(candidate.draws);
  const streak = toSafeNonNegInt(candidate.streak);
  const bestStreak = Math.max(toSafeNonNegInt(candidate.bestStreak), streak);
  const mode: GameMode = isGameMode(candidate.mode) ? candidate.mode : 'free';
  const soundEnabled =
    typeof candidate.soundEnabled === 'boolean' ? candidate.soundEnabled : true;

  const history: RoundRecord[] = [];
  let maxId = 0;
  if (Array.isArray(candidate.history)) {
    for (const item of candidate.history) {
      if (history.length >= MAX_HISTORY_ITEMS) break;
      if (!item || typeof item !== 'object') continue;
      const rec = item as Partial<RoundRecord>;
      if (
        typeof rec.id === 'number' &&
        Number.isFinite(rec.id) &&
        rec.id > 0 &&
        isChoiceKey(rec.playerChoice) &&
        isChoiceKey(rec.cpuChoice) &&
        isRoundOutcome(rec.outcome)
      ) {
        const safeId = Math.floor(rec.id);
        history.push({
          id: safeId,
          playerChoice: rec.playerChoice,
          cpuChoice: rec.cpuChoice,
          outcome: rec.outcome,
        });
        if (safeId > maxId) maxId = safeId;
      }
    }
  }

  const nextRecordId = Math.max(toSafeNonNegInt(candidate.nextRecordId), maxId + 1, 1);

  return {
    playerScore,
    cpuScore,
    draws,
    streak,
    bestStreak,
    mode,
    soundEnabled,
    history,
    nextRecordId,
  };
}

export function loadSavedState(): GameState {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return createInitialGameState();
    }
    const serialized = window.localStorage.getItem(STORAGE_KEY);
    if (!serialized) {
      return createInitialGameState();
    }
    return sanitizeSavedState(JSON.parse(serialized));
  } catch {
    return createInitialGameState();
  }
}

export function persistState(state: GameState): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or privacy-mode failures cleanly.
  }
}
