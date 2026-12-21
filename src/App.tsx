import {
  Bot,
  Check,
  Minus,
  RotateCcw,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { MatchOverModal } from './components/MatchOverModal';
import { OnlineArena } from './components/OnlineArena';
import { PWAInstallControl } from './components/PWAInstallControl';
import {
  ParticleCanvas,
  type ParticleCanvasHandle,
} from './components/ParticleCanvas';
import { cyberAudio } from './game/audio';
import {
  applyRoundResult,
  calculateWinRate,
  CHOICE_KEYS,
  CHOICES,
  createInitialGameState,
  GAME_MODES,
  getOutcomeMessage,
  INITIAL_RESULT_TEXT,
  loadSavedState,
  persistState,
  pickCpuChoice,
  RESET_TEXT,
  RESOLVING_TEXT,
  type ChoiceKey,
  type GameMode,
  type GameState,
  type RoundOutcome,
} from './game/rules';

const WIN_CONFETTI_COLORS = ['#00f3ff', '#00ff88', '#ffdd00', '#ffffff'];
const DRAW_SPARK_COLORS = ['#ffdd00', '#00f3ff', '#ffffff'];
const LOSE_SPARK_COLORS = ['#ff007f', '#9d4edd'];

const ROUND_RESOLVE_MS = 900;
const SECOND_TICK_MS = 350;

type ArenaMode = 'online' | 'cpu';

export default function App() {
  const [arenaMode, setArenaMode] = useState<ArenaMode>('online');
  const [onlineState, setOnlineState] = useState<'lobby' | 'playing' | 'resolving'>('lobby');
  const [gameState, setGameState] = useState<GameState>(() => loadSavedState());
  const [isResolving, setIsResolving] = useState(false);
  const [playerHand, setPlayerHand] = useState<string>('✊');
  const [cpuHand, setCpuHand] = useState<string>('✊');
  const [lastOutcome, setLastOutcome] = useState<RoundOutcome | null>(null);
  const [selectedChoice, setSelectedChoice] = useState<ChoiceKey | null>(null);
  const [resultText, setResultText] = useState<string>(INITIAL_RESULT_TEXT);
  const [popKey, setPopKey] = useState<number>(0);
  const [playerBumpKey, setPlayerBumpKey] = useState<number>(0);
  const [cpuBumpKey, setCpuBumpKey] = useState<number>(0);
  const [matchWinner, setMatchWinner] = useState<'player' | 'cpu' | null>(null);

  const particleRef = useRef<ParticleCanvasHandle | null>(null);
  const gameStateRef = useRef<GameState>(gameState);
  const isResolvingRef = useRef(isResolving);
  const matchWinnerRef = useRef(matchWinner);
  const tickTimerRef = useRef<number | null>(null);
  const resolveTimerRef = useRef<number | null>(null);

  gameStateRef.current = gameState;
  isResolvingRef.current = isResolving;
  matchWinnerRef.current = matchWinner;

  const clearPendingTimers = useCallback(() => {
    if (tickTimerRef.current !== null) {
      window.clearTimeout(tickTimerRef.current);
      tickTimerRef.current = null;
    }
    if (resolveTimerRef.current !== null) {
      window.clearTimeout(resolveTimerRef.current);
      resolveTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    cyberAudio.setEnabled(gameState.soundEnabled);
    persistState(gameState);
  }, [gameState]);

  useEffect(() => {
    if (arenaMode === 'online') {
      document.body.dataset.state = onlineState;
    } else {
      document.body.dataset.state = matchWinner
        ? 'gameover'
        : isResolving
          ? 'resolving'
          : 'playing';
    }
  }, [arenaMode, isResolving, matchWinner, onlineState]);

  const handleBurst = useCallback(
    (colors: readonly string[], count?: number, spread?: number) => {
      particleRef.current?.burst(colors, count, spread);
    },
    [],
  );

  useEffect(() => {
    return () => {
      clearPendingTimers();
    };
  }, [clearPendingTimers]);

  const playRound = useCallback(
    (choice: ChoiceKey) => {
      if (isResolvingRef.current || matchWinnerRef.current !== null) {
        return;
      }

      clearPendingTimers();
      isResolvingRef.current = true;
      setIsResolving(true);
      setSelectedChoice(choice);
      setLastOutcome(null);
      setPlayerHand('✊');
      setCpuHand('✊');
      setResultText(RESOLVING_TEXT);

      cyberAudio.playShakeTick(1);
      tickTimerRef.current = window.setTimeout(() => {
        cyberAudio.playShakeTick(2);
      }, SECOND_TICK_MS);

      resolveTimerRef.current = window.setTimeout(() => {
        const cpuChoice = pickCpuChoice();
        const resolution = applyRoundResult(
          gameStateRef.current,
          choice,
          cpuChoice,
        );

        setPlayerHand(CHOICES[choice].emoji);
        setCpuHand(CHOICES[cpuChoice].emoji);
        setLastOutcome(resolution.outcome);
        setResultText(getOutcomeMessage(resolution.outcome));
        setPopKey((k) => k + 1);
        setGameState(resolution.nextState);

        if (resolution.outcome === 'win') {
          setPlayerBumpKey((k) => k + 1);
          particleRef.current?.burst(WIN_CONFETTI_COLORS, 65, 14);
          cyberAudio.playWin();
        } else if (resolution.outcome === 'lose') {
          setCpuBumpKey((k) => k + 1);
          particleRef.current?.burst(LOSE_SPARK_COLORS, 24, 10);
          cyberAudio.playLose();
        } else {
          particleRef.current?.burst(DRAW_SPARK_COLORS, 18, 9);
          cyberAudio.playDraw();
        }

        isResolvingRef.current = false;
        setIsResolving(false);

        if (resolution.matchWinner) {
          setMatchWinner(resolution.matchWinner);
          if (resolution.matchWinner === 'player') {
            particleRef.current?.burst(WIN_CONFETTI_COLORS, 90, 16);
            cyberAudio.playMatchVictory();
          } else {
            cyberAudio.playMatchDefeat();
          }
        }
      }, ROUND_RESOLVE_MS);
    },
    [clearPendingTimers],
  );

  const resetScore = useCallback(
    (nextMode?: GameMode) => {
      clearPendingTimers();
      isResolvingRef.current = false;
      setIsResolving(false);
      setMatchWinner(null);
      setLastOutcome(null);
      setSelectedChoice(null);
      setPlayerHand('✊');
      setCpuHand('✊');
      setResultText(RESET_TEXT);
      setGameState((prev) =>
        createInitialGameState({
          mode: nextMode ?? prev.mode,
          soundEnabled: prev.soundEnabled,
          bestStreak: prev.bestStreak,
        }),
      );
      cyberAudio.playReset();
    },
    [clearPendingTimers],
  );

  const handleModeChange = useCallback(
    (mode: GameMode) => {
      if (mode === gameStateRef.current.mode && matchWinnerRef.current === null) {
        return;
      }
      resetScore(mode);
      setResultText(INITIAL_RESULT_TEXT);
    },
    [resetScore],
  );

  const toggleSound = useCallback(() => {
    setGameState((prev) => {
      const nextEnabled = !prev.soundEnabled;
      cyberAudio.setEnabled(nextEnabled);
      if (nextEnabled) {
        cyberAudio.playReset();
      }
      return { ...prev, soundEnabled: nextEnabled };
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      if (event.key === 'm' || event.key === 'M' || event.key === 'ة') {
        toggleSound();
        return;
      }

      if (arenaMode !== 'cpu') {
        return;
      }

      if (matchWinnerRef.current !== null) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          resetScore();
        }
        return;
      }

      if (event.key === '1') {
        playRound('rock');
      } else if (event.key === '2') {
        playRound('paper');
      } else if (event.key === '3') {
        playRound('scissors');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [arenaMode, playRound, resetScore, toggleSound]);

  const winRate = calculateWinRate(
    gameState.playerScore,
    gameState.cpuScore,
    gameState.draws,
  );
  const totalRounds =
    gameState.playerScore + gameState.cpuScore + gameState.draws;

  const playerOrbStateClass =
    lastOutcome === 'win'
      ? 'hand-orb-win'
      : lastOutcome === 'lose'
        ? 'hand-orb-lose'
        : lastOutcome === 'draw'
          ? 'hand-orb-draw'
          : '';

  const cpuOrbStateClass =
    lastOutcome === 'lose'
      ? 'hand-orb-win'
      : lastOutcome === 'win'
        ? 'hand-orb-lose'
        : lastOutcome === 'draw'
          ? 'hand-orb-draw'
          : '';

  const resultToneClass =
    lastOutcome === 'win'
      ? 'win-text scale-[1.04]'
      : lastOutcome === 'lose'
        ? 'lose-text'
        : lastOutcome === 'draw'
          ? 'draw-text'
          : 'text-white';

  return (
    <div className="relative flex min-h-dvh w-full items-center justify-center px-4 py-6 sm:px-6 sm:py-10">
      <div className="cyber-grid" aria-hidden="true" />
      <div className="cyber-vignette" aria-hidden="true" />
      <ParticleCanvas ref={particleRef} />

      <main className="cyber-card relative z-10 w-full max-w-[600px] rounded-[30px] px-5 py-7 text-center sm:px-7 sm:py-8">
        <header className="mb-5">
          <h1 className="neon-title text-3xl font-black tracking-wide sm:text-[2.15rem]">
            {arenaMode === 'online' ? 'حجرة ورقة مقص أونلاين' : 'حجرة ورقة مقص'}
          </h1>

          <div
            className="mt-3 inline-flex items-center gap-1 rounded-2xl border border-white/10 bg-black/35 p-1"
            role="tablist"
            aria-label="نوع المواجهة"
          >
            <button
              type="button"
              role="tab"
              aria-selected={arenaMode === 'online'}
              data-testid="tab-online"
              onClick={() => setArenaMode('online')}
              className={`focus-ring inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-bold whitespace-nowrap transition-colors ${
                arenaMode === 'online'
                  ? 'mode-btn-active'
                  : 'border-transparent text-[#b8c0ff] hover:text-white'
              }`}
            >
              <Users size={14} aria-hidden="true" />
              <span>أونلاين</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={arenaMode === 'cpu'}
              data-testid="tab-cpu"
              onClick={() => setArenaMode('cpu')}
              className={`focus-ring inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-bold whitespace-nowrap transition-colors ${
                arenaMode === 'cpu'
                  ? 'mode-btn-active'
                  : 'border-transparent text-[#b8c0ff] hover:text-white'
              }`}
            >
              <Bot size={14} aria-hidden="true" />
              <span>ضد الذكاء</span>
            </button>
          </div>

          <div className="mt-2.5 flex items-center justify-center">
            <PWAInstallControl />
          </div>

          {arenaMode === 'cpu' && (
            <>
              <div
                className="mt-3 flex flex-wrap items-center justify-center gap-1.5"
                role="tablist"
                aria-label="نمط اللعب"
              >
                {GAME_MODES.map((m) => {
                  const active = gameState.mode === m.key;
                  return (
                    <button
                      key={m.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => handleModeChange(m.key)}
                      className={`focus-ring min-h-8 cursor-pointer rounded-xl border px-3 py-1 text-xs font-bold whitespace-nowrap transition-colors ${
                        active
                          ? 'mode-btn-active'
                          : 'border-white/10 bg-white/[0.04] text-[#b8c0ff] hover:border-white/25 hover:text-white'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
              {gameState.mode !== 'free' && (
                <p className="mt-2 text-xs font-semibold text-[#c9cfff]/80">
                  أول من يصل إلى {gameState.mode === 'bo3' ? '2' : '3'} انتصارات يحسم المواجهة
                </p>
              )}
            </>
          )}
        </header>

        {arenaMode === 'online' ? (
          <OnlineArena
            soundEnabled={gameState.soundEnabled}
            onToggleSound={toggleSound}
            onBurst={handleBurst}
            onStateChange={setOnlineState}
            onSwitchToCpu={() => setArenaMode('cpu')}
          />
        ) : (
          <>

        <section
          aria-label="لوحة النتائج"
          className="mb-5 flex items-center justify-between rounded-[20px] border border-white/10 bg-black/40 px-4 py-3.5 sm:px-6"
        >
          <div className="flex-1">
            <div className="mb-0.5 text-sm font-semibold text-[#b8c0ff]">أنت</div>
            <div
              key={`p-${playerBumpKey}`}
              data-testid="player-score"
              className={`score-cyan text-[2.25rem] leading-none font-black tabular-nums ${
                playerBumpKey > 0 ? 'score-bump' : ''
              }`}
            >
              {gameState.playerScore}
            </div>
          </div>

          <div className="vs-badge rounded-xl px-3.5 py-1.5 text-sm font-black tracking-wider text-white">
            VS
          </div>

          <div className="flex-1">
            <div className="mb-0.5 text-sm font-semibold text-[#b8c0ff]">
              الذكاء
            </div>
            <div
              key={`c-${cpuBumpKey}`}
              data-testid="cpu-score"
              className={`score-pink text-[2.25rem] leading-none font-black tabular-nums ${
                cpuBumpKey > 0 ? 'score-bump' : ''
              }`}
            >
              {gameState.cpuScore}
            </div>
          </div>
        </section>

        <section
          aria-label="ساحة المواجهة"
          className="mb-4 flex min-h-[168px] items-center justify-around rounded-3xl border border-white/10 bg-white/[0.03] px-3 py-6 sm:min-h-[184px] sm:px-5"
        >
          <div className="flex flex-col items-center gap-2">
            <div
              key={`ph-${popKey}`}
              data-testid="player-hand"
              aria-label={`اختيارك: ${playerHand}`}
              className={`hand-orb-player flex h-24 w-24 items-center justify-center rounded-full border-2 bg-black/45 text-[3.8rem] leading-none transition-all duration-300 sm:h-28 sm:w-28 sm:text-[4.5rem] ${
                isResolving ? 'shake-player' : popKey > 0 ? 'pop-in' : ''
              } ${playerOrbStateClass}`}
            >
              {playerHand}
            </div>
            <span className="text-sm font-semibold text-[#c9cfff]">اختيارك</span>
          </div>

          <div className="flex flex-col items-center gap-2">
            <div
              key={`ch-${popKey}`}
              data-testid="cpu-hand"
              aria-label={`اختيار الخصم: ${cpuHand}`}
              className={`hand-orb-cpu flex h-24 w-24 items-center justify-center rounded-full border-2 bg-black/45 text-[3.8rem] leading-none transition-all duration-300 sm:h-28 sm:w-28 sm:text-[4.5rem] ${
                isResolving ? 'shake-cpu' : popKey > 0 ? 'pop-in' : ''
              } ${cpuOrbStateClass}`}
            >
              {cpuHand}
            </div>
            <span className="text-sm font-semibold text-[#c9cfff]">الخصم</span>
          </div>
        </section>

        <div
          role="status"
          aria-live="polite"
          data-testid="result-text"
          className={`mb-5 flex min-h-[46px] items-center justify-center text-xl font-extrabold transition-all duration-200 sm:text-[1.45rem] ${resultToneClass}`}
        >
          {resultText}
        </div>

        <section
          aria-label="خيارات اللعب"
          className="mb-5 grid grid-cols-3 gap-3 sm:gap-4"
        >
          {CHOICE_KEYS.map((key) => {
            const item = CHOICES[key];
            const isSelected = isResolving && selectedChoice === key;
            return (
              <button
                key={key}
                type="button"
                data-choice={key}
                disabled={isResolving || matchWinner !== null}
                onClick={() => playRound(key)}
                aria-label={`${item.name} (مفتاح ${item.shortcut})`}
                className={`choice-btn focus-ring flex min-h-[108px] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[22px] px-2 py-4 text-white disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[116px] ${
                  isSelected ? 'choice-btn-active' : ''
                }`}
              >
                <span className="choice-emoji flex h-12 w-12 items-center justify-center text-[2.45rem] leading-none sm:h-14 sm:w-14 sm:text-[2.7rem]">
                  {item.emoji}
                </span>
                <span className="text-base font-extrabold whitespace-nowrap">
                  {item.name}
                </span>
              </button>
            );
          })}
        </section>

        {totalRounds > 0 && (
          <div
            data-testid="stats-summary"
            className="mb-3.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs font-semibold text-[#c9cfff] tabular-nums"
          >
            <span>الجولات: {totalRounds}</span>
            <span aria-hidden="true">·</span>
            <span>نسبة الفوز: {winRate}%</span>
            <span aria-hidden="true">·</span>
            <span>السلسلة: {gameState.streak}</span>
            {gameState.bestStreak > 1 && (
              <>
                <span aria-hidden="true">·</span>
                <span>أفضل سلسلة: {gameState.bestStreak}</span>
              </>
            )}
          </div>
        )}

        {gameState.history.length > 0 && (
          <div
            aria-label="سجل الجولات الأخيرة"
            className="mb-5 flex flex-wrap items-center justify-center gap-2"
          >
            {gameState.history.map((record) => {
              const mark =
                record.outcome === 'win'
                  ? 'فوز'
                  : record.outcome === 'lose'
                    ? 'خسارة'
                    : 'تعادل';
              const toneClass =
                record.outcome === 'win'
                  ? 'history-win'
                  : record.outcome === 'lose'
                    ? 'history-lose'
                    : 'history-draw';
              return (
                <span
                  key={record.id}
                  title={`${CHOICES[record.playerChoice].name} ضد ${CHOICES[record.cpuChoice].name} — ${mark}`}
                  aria-label={`${CHOICES[record.playerChoice].name} ضد ${CHOICES[record.cpuChoice].name}: ${mark}`}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-bold ${toneClass}`}
                >
                  <span aria-hidden="true">{CHOICES[record.playerChoice].emoji}</span>
                  {record.outcome === 'win' ? (
                    <Check size={12} strokeWidth={3} aria-hidden="true" />
                  ) : record.outcome === 'lose' ? (
                    <X size={12} strokeWidth={3} aria-hidden="true" />
                  ) : (
                    <Minus size={12} strokeWidth={3} aria-hidden="true" />
                  )}
                </span>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            id="reset-btn"
            onClick={() => resetScore()}
            className="ctrl-btn focus-ring inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-[14px] px-5 py-2.5 text-sm font-bold whitespace-nowrap text-white"
          >
            <RotateCcw size={16} aria-hidden="true" />
            <span>إعادة النتيجة</span>
          </button>
          <button
            type="button"
            id="sound-btn"
            aria-pressed={gameState.soundEnabled}
            onClick={toggleSound}
            className="ctrl-btn focus-ring inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-[14px] px-5 py-2.5 text-sm font-bold whitespace-nowrap text-white"
          >
            {gameState.soundEnabled ? (
              <Volume2 size={16} aria-hidden="true" />
            ) : (
              <VolumeX size={16} aria-hidden="true" />
            )}
            <span>{gameState.soundEnabled ? 'الصوت: يعمل' : 'الصوت: صامت'}</span>
          </button>
        </div>

        <p className="mt-4 text-xs font-semibold text-white/60">
          اختصارات لوحة المفاتيح: 1 حجرة · 2 ورقة · 3 مقص · M الصوت
        </p>
          </>
        )}
      </main>

      {arenaMode === 'cpu' && matchWinner !== null && (
        <MatchOverModal
          winner={matchWinner}
          playerScore={gameState.playerScore}
          cpuScore={gameState.cpuScore}
          draws={gameState.draws}
          mode={gameState.mode}
          onPlayAgain={() => resetScore()}
          onSwitchToFree={() => handleModeChange('free')}
        />
      )}
    </div>
  );
}
