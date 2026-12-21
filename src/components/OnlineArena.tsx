import {
  Check,
  Copy,
  LogOut,
  Plus,
  Rocket,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { cyberAudio } from '../game/audio';
import {
  getMultiplayerOutcomeMessage,
  normalizeRoomCode,
  type ClientToServerMessage,
  type ServerToClientMessage,
} from '../game/multiplayer';
import {
  CHOICE_KEYS,
  CHOICES,
  type ChoiceKey,
  type RoundOutcome,
} from '../game/rules';

interface OnlineArenaProps {
  soundEnabled: boolean;
  onToggleSound: () => void;
  onBurst: (colors: readonly string[], count?: number, spread?: number) => void;
  onStateChange?: (state: 'lobby' | 'playing' | 'resolving') => void;
}

const WIN_CONFETTI_COLORS = ['#00f3ff', '#00ff88', '#ffdd00', '#ffffff'];
const DRAW_SPARK_COLORS = ['#ffdd00', '#00f3ff', '#ffffff'];
const LOSE_SPARK_COLORS = ['#ff007f', '#9d4edd'];

const REVEAL_SHAKE_MS = 900;
const REVEAL_SECOND_TICK_MS = 350;
const POST_ROUND_RESET_MS = 1800;
const CONNECT_TIMEOUT_MS = 4500;
const MAX_CONNECT_ATTEMPTS = 3;
const RETRY_DELAY_MS = 500;

export function OnlineArena({
  soundEnabled,
  onToggleSound,
  onBurst,
  onStateChange,
}: OnlineArenaProps) {
  const [screen, setScreen] = useState<'lobby' | 'room'>('lobby');
  const [roomCode, setRoomCode] = useState('');
  const [joinInput, setJoinInput] = useState('');
  const [lobbyStatus, setLobbyStatus] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);

  const [opponentConnected, setOpponentConnected] = useState(false);
  const [myScore, setMyScore] = useState(0);
  const [oppScore, setOppScore] = useState(0);
  const [draws, setDraws] = useState(0);

  const [myChoice, setMyChoice] = useState<ChoiceKey | null>(null);
  const [opponentReady, setOpponentReady] = useState(false);
  const [isRevealing, setIsRevealing] = useState(false);
  const [lastOutcome, setLastOutcome] = useState<RoundOutcome | null>(null);

  const [playerHand, setPlayerHand] = useState('✊');
  const [oppHand, setOppHand] = useState('❓');
  const [playerTag, setPlayerTag] = useState('اختيارك');
  const [oppTag, setOppTag] = useState('في الانتظار...');
  const [resultText, setResultText] = useState('اختر حركتك الآن!');
  const [copied, setCopied] = useState(false);
  const [popKey, setPopKey] = useState(0);
  const [myBumpKey, setMyBumpKey] = useState(0);
  const [oppBumpKey, setOppBumpKey] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const pendingActionRef = useRef<ClientToServerMessage | null>(null);
  const shakeTickTimerRef = useRef<number | null>(null);
  const revealTimerRef = useRef<number | null>(null);
  const postRoundTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const connectTimerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const intentionalCloseRef = useRef(false);
  const myChoiceRef = useRef<ChoiceKey | null>(null);
  const onBurstRef = useRef(onBurst);

  myChoiceRef.current = myChoice;
  onBurstRef.current = onBurst;

  const clearConnectionTimers = useCallback(() => {
    if (connectTimerRef.current !== null) {
      window.clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const clearTimers = useCallback(() => {
    if (shakeTickTimerRef.current !== null) {
      window.clearTimeout(shakeTickTimerRef.current);
      shakeTickTimerRef.current = null;
    }
    if (revealTimerRef.current !== null) {
      window.clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
    if (postRoundTimerRef.current !== null) {
      window.clearTimeout(postRoundTimerRef.current);
      postRoundTimerRef.current = null;
    }
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    clearConnectionTimers();
  }, [clearConnectionTimers]);

  useEffect(() => {
    if (screen === 'lobby') {
      onStateChange?.('lobby');
    } else if (isRevealing) {
      onStateChange?.('resolving');
    } else {
      onStateChange?.('playing');
    }
  }, [isRevealing, onStateChange, screen]);

  const closeSocket = useCallback(() => {
    intentionalCloseRef.current = true;
    clearConnectionTimers();
    const ws = wsRef.current;
    wsRef.current = null;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'leave_room' } satisfies ClientToServerMessage));
        }
        ws.close();
      } catch {
        // Ignore close errors.
      }
    }
  }, [clearConnectionTimers]);

  useEffect(() => {
    return () => {
      clearTimers();
      closeSocket();
    };
  }, [clearTimers, closeSocket]);

  const handleServerMessage = useCallback(
    (msg: ServerToClientMessage) => {
      switch (msg.type) {
        case 'room_created': {
          setIsConnecting(false);
          setLobbyStatus('');
          setRoomCode(msg.code);
          setScreen('room');
          setOpponentConnected(false);
          setMyScore(0);
          setOppScore(0);
          setDraws(0);
          setMyChoice(null);
          setOpponentReady(false);
          setIsRevealing(false);
          setLastOutcome(null);
          setPlayerHand('✊');
          setOppHand('❓');
          setPlayerTag('اختيارك');
          setOppTag('في الانتظار...');
          setResultText(`بانتظار دخول خويك بالرمز: ${msg.code}`);
          cyberAudio.playReset();
          break;
        }

        case 'room_joined': {
          setIsConnecting(false);
          setLobbyStatus('');
          setRoomCode(msg.code);
          setScreen('room');
          setOpponentConnected(msg.opponentConnected);
          setMyScore(msg.myScore);
          setOppScore(msg.oppScore);
          setDraws(msg.draws);
          setMyChoice(null);
          setOpponentReady(false);
          setIsRevealing(false);
          setLastOutcome(null);
          setPlayerHand('✊');
          setOppHand(msg.opponentConnected ? '✊' : '❓');
          setPlayerTag('اختيارك');
          setOppTag(msg.opponentConnected ? 'متصل' : 'في الانتظار...');
          setResultText(
            msg.opponentConnected
              ? 'تم الاتصال! اختر حركتك الآن 🔥'
              : `بانتظار دخول خويك بالرمز: ${msg.code}`,
          );
          cyberAudio.playWin();
          break;
        }

        case 'opponent_joined': {
          setOpponentConnected(true);
          setMyChoice(null);
          setOpponentReady(false);
          setIsRevealing(false);
          setLastOutcome(null);
          setPlayerHand('✊');
          setOppHand('✊');
          setPlayerTag('اختيارك');
          setOppTag('متصل');
          setResultText('تم الاتصال! اختر حركتك الآن 🔥');
          cyberAudio.playWin();
          break;
        }

        case 'choice_locked': {
          setMyChoice(msg.choice);
          setPlayerHand('🔒');
          setPlayerTag('جاهز ✅');
          setResultText((prev) =>
            prev === 'جاري كشف النتيجة...' || prev === '1... 2... 3!'
              ? prev
              : 'تم الاختيار! بانتظار خصمك...',
          );
          cyberAudio.playShakeTick(1);
          break;
        }

        case 'opponent_ready': {
          setOpponentReady(true);
          setOppTag('جاهز ✅');
          if (!myChoiceRef.current) {
            setResultText('خصمك اختار! دورك الحين ⚡');
          } else {
            setResultText('جاري كشف النتيجة...');
          }
          cyberAudio.playShakeTick(2);
          break;
        }

        case 'round_result': {
          clearTimers();
          setIsRevealing(true);
          setOpponentReady(false);
          setLastOutcome(null);
          setPlayerHand('✊');
          setOppHand('✊');
          setPlayerTag('اختيارك');
          setOppTag('خصمك');
          setResultText('1... 2... 3!');

          cyberAudio.playShakeTick(1);
          shakeTickTimerRef.current = window.setTimeout(() => {
            cyberAudio.playShakeTick(2);
          }, REVEAL_SECOND_TICK_MS);

          revealTimerRef.current = window.setTimeout(() => {
            setIsRevealing(false);
            setPlayerHand(CHOICES[msg.myChoice].emoji);
            setOppHand(CHOICES[msg.oppChoice].emoji);
            setLastOutcome(msg.outcome);
            setMyScore(msg.myScore);
            setOppScore(msg.oppScore);
            setDraws(msg.draws);
            setPopKey((k) => k + 1);
            setResultText(getMultiplayerOutcomeMessage(msg.outcome));

            if (msg.outcome === 'win') {
              setMyBumpKey((k) => k + 1);
              onBurstRef.current(WIN_CONFETTI_COLORS, 70, 14);
              cyberAudio.playWin();
            } else if (msg.outcome === 'lose') {
              setOppBumpKey((k) => k + 1);
              onBurstRef.current(LOSE_SPARK_COLORS, 26, 10);
              cyberAudio.playLose();
            } else {
              onBurstRef.current(DRAW_SPARK_COLORS, 18, 9);
              cyberAudio.playDraw();
            }

            postRoundTimerRef.current = window.setTimeout(() => {
              setMyChoice(null);
              setOpponentReady(false);
              setPlayerTag('اختيارك');
              setOppTag('متصل');
              setLastOutcome(null);
              setResultText('اختر حركتك للجولة التالية!');
            }, POST_ROUND_RESET_MS);
          }, REVEAL_SHAKE_MS);
          break;
        }

        case 'scores_reset': {
          clearTimers();
          setIsRevealing(false);
          setMyScore(0);
          setOppScore(0);
          setDraws(0);
          setMyChoice(null);
          setOpponentReady(false);
          setLastOutcome(null);
          setPlayerHand('✊');
          setOppHand(opponentConnected ? '✊' : '❓');
          setPlayerTag('اختيارك');
          setOppTag(opponentConnected ? 'متصل' : 'في الانتظار...');
          setResultText('تم تصفير النتيجة! ابدأوا من جديد');
          cyberAudio.playReset();
          break;
        }

        case 'opponent_left': {
          clearTimers();
          setIsRevealing(false);
          setOpponentConnected(false);
          setOpponentReady(false);
          setMyChoice(null);
          setLastOutcome(null);
          setPlayerHand('✊');
          setOppHand('❓');
          setPlayerTag('اختيارك');
          setOppTag('منفصل');
          setResultText('انفصل اللاعب الآخر عن الغرفة.');
          cyberAudio.playLose();
          break;
        }

        case 'room_error': {
          setIsConnecting(false);
          if (screen === 'lobby') {
            setLobbyStatus(msg.message);
          } else {
            setResultText(msg.message);
          }
          break;
        }
      }
    },
    [clearTimers, opponentConnected, screen],
  );

  const handleServerMessageRef = useRef(handleServerMessage);
  handleServerMessageRef.current = handleServerMessage;

  const ensureSocketAndSend = useCallback(
    (action: ClientToServerMessage) => {
      const existing = wsRef.current;
      if (existing && existing.readyState === WebSocket.OPEN) {
        existing.send(JSON.stringify(action));
        return;
      }

      clearConnectionTimers();
      pendingActionRef.current = action;
      intentionalCloseRef.current = false;

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;

      const attemptConnect = (attempt: number) => {
        if (intentionalCloseRef.current) return;

        if (attempt > 1) {
          setLobbyStatus(
            `جاري إعادة محاولة الاتصال (${attempt}/${MAX_CONNECT_ATTEMPTS})...`,
          );
        }

        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;
        let settled = false;

        const scheduleRetry = () => {
          if (settled || intentionalCloseRef.current) return;
          settled = true;
          clearConnectionTimers();
          if (wsRef.current === ws) {
            wsRef.current = null;
          }
          try {
            ws.close();
          } catch {
            // Ignore close errors on failed attempts.
          }

          if (attempt < MAX_CONNECT_ATTEMPTS) {
            retryTimerRef.current = window.setTimeout(() => {
              attemptConnect(attempt + 1);
            }, RETRY_DELAY_MS);
          } else {
            setIsConnecting(false);
            setLobbyStatus('تعذر الاتصال بخادم اللعب، حاول مجدداً.');
          }
        };

        connectTimerRef.current = window.setTimeout(() => {
          if (!settled && ws.readyState !== WebSocket.OPEN) {
            scheduleRetry();
          }
        }, CONNECT_TIMEOUT_MS);

        ws.onopen = () => {
          if (settled) {
            ws.close();
            return;
          }
          settled = true;
          clearConnectionTimers();
          const pending = pendingActionRef.current;
          pendingActionRef.current = null;
          if (pending && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(pending));
          }
        };

        ws.onmessage = (event) => {
          try {
            const parsed = JSON.parse(String(event.data)) as ServerToClientMessage;
            handleServerMessageRef.current(parsed);
          } catch {
            // Ignore malformed server frames.
          }
        };

        ws.onerror = () => {
          if (!settled) {
            scheduleRetry();
          }
        };

        ws.onclose = () => {
          if (!settled) {
            scheduleRetry();
            return;
          }
          if (wsRef.current === ws) {
            wsRef.current = null;
          }
          if (!intentionalCloseRef.current) {
            setIsConnecting(false);
            setOpponentConnected(false);
            setResultText('انقطع الاتصال بالخادم، أعد الدخول للغرفة.');
          }
        };
      };

      attemptConnect(1);
    },
    [clearConnectionTimers],
  );

  const handleCreateRoom = () => {
    setLobbyStatus('جاري إنشاء الغرفة...');
    setIsConnecting(true);
    ensureSocketAndSend({ type: 'create_room' });
  };

  const handleJoinRoom = (event?: FormEvent) => {
    event?.preventDefault();
    const cleaned = normalizeRoomCode(joinInput);
    if (!cleaned) {
      setLobbyStatus('اكتب رمز الغرفة أولاً!');
      return;
    }
    setLobbyStatus('جاري الاتصال بالغرفة...');
    setIsConnecting(true);
    ensureSocketAndSend({ type: 'join_room', code: cleaned });
  };

  const handleChoice = useCallback(
    (choice: ChoiceKey) => {
      if (!opponentConnected || myChoice || isRevealing) {
        return;
      }
      setMyChoice(choice);
      setPlayerHand('🔒');
      setPlayerTag('جاهز ✅');
      setResultText(
        opponentReady ? 'جاري كشف النتيجة...' : 'تم الاختيار! بانتظار خصمك...',
      );
      ensureSocketAndSend({ type: 'choice', choice });
    },
    [ensureSocketAndSend, isRevealing, myChoice, opponentConnected, opponentReady],
  );

  const handleReset = () => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({ type: 'reset' } satisfies ClientToServerMessage),
      );
    }
  };

  const handleLeave = () => {
    clearTimers();
    closeSocket();
    setScreen('lobby');
    setRoomCode('');
    setLobbyStatus('');
    setIsConnecting(false);
    setOpponentConnected(false);
    setMyChoice(null);
    setOpponentReady(false);
    setIsRevealing(false);
    setLastOutcome(null);
    setMyScore(0);
    setOppScore(0);
    setDraws(0);
  };

  const handleCopyCode = async () => {
    if (!roomCode) return;
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 1400);
    } catch {
      setCopied(false);
    }
  };

  useEffect(() => {
    if (screen !== 'room') return;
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
      if (event.key === '1') {
        handleChoice('rock');
      } else if (event.key === '2') {
        handleChoice('paper');
      } else if (event.key === '3') {
        handleChoice('scissors');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleChoice, screen]);

  if (screen === 'lobby') {
    return (
      <div className="flex flex-col gap-4" data-testid="online-lobby">
        <div className="flex flex-col gap-3 rounded-[20px] border border-white/10 bg-black/40 p-5">
          <button
            type="button"
            disabled={isConnecting}
            onClick={handleCreateRoom}
            className="btn-create focus-ring inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] px-5 py-3 text-base font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Plus size={19} strokeWidth={2.6} aria-hidden="true" />
            <span>إنشاء غرفة جديدة</span>
          </button>
          {lobbyStatus && (
            <p
              role="status"
              aria-live="polite"
              data-testid="lobby-status"
              className="text-sm font-bold text-[#ffdd00]"
            >
              {lobbyStatus}
            </p>
          )}
        </div>

        <form
          onSubmit={handleJoinRoom}
          className="flex flex-col gap-3 rounded-[20px] border border-white/10 bg-black/40 p-5"
        >
          <label htmlFor="join-code-input" className="sr-only">
            رمز الغرفة
          </label>
          <input
            id="join-code-input"
            type="text"
            dir="ltr"
            autoComplete="off"
            maxLength={6}
            value={joinInput}
            onChange={(e) => setJoinInput(normalizeRoomCode(e.target.value))}
            placeholder="أدخل رمز الغرفة هنا"
            className="room-input w-full rounded-[14px] px-4 py-3 text-center text-xl font-black uppercase"
          />
          <button
            type="submit"
            disabled={isConnecting}
            className="btn-join focus-ring inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] px-5 py-3 text-base font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Rocket size={18} aria-hidden="true" />
            <span>انضمام للغرفة</span>
          </button>
        </form>

        <div className="flex items-center justify-center pt-1">
          <button
            type="button"
            id="sound-btn"
            aria-pressed={soundEnabled}
            onClick={onToggleSound}
            className="ctrl-btn focus-ring inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-[14px] px-4 py-2 text-xs font-bold whitespace-nowrap text-white"
          >
            {soundEnabled ? (
              <Volume2 size={15} aria-hidden="true" />
            ) : (
              <VolumeX size={15} aria-hidden="true" />
            )}
            <span>{soundEnabled ? 'الصوت: يعمل' : 'الصوت: صامت'}</span>
          </button>
        </div>
      </div>
    );
  }

  const playerOrbStateClass =
    lastOutcome === 'win'
      ? 'hand-orb-win'
      : lastOutcome === 'lose'
        ? 'hand-orb-lose'
        : lastOutcome === 'draw'
          ? 'hand-orb-draw'
          : myChoice !== null && !isRevealing
            ? 'ready-glow'
            : '';

  const oppOrbStateClass =
    lastOutcome === 'lose'
      ? 'hand-orb-win'
      : lastOutcome === 'win'
        ? 'hand-orb-lose'
        : lastOutcome === 'draw'
          ? 'hand-orb-draw'
          : opponentReady && !isRevealing
            ? 'ready-glow'
            : '';

  const resultToneClass =
    lastOutcome === 'win'
      ? 'win-text scale-[1.04]'
      : lastOutcome === 'lose'
        ? 'lose-text'
        : lastOutcome === 'draw'
          ? 'draw-text'
          : 'text-white';

  const canPick = opponentConnected && !myChoice && !isRevealing;

  return (
    <div data-testid="online-room">
      <div className="mb-4 flex items-center justify-center">
        <button
          type="button"
          onClick={handleCopyCode}
          data-testid="room-code-badge"
          title="اضغط لنسخ الرمز"
          className="room-code-btn focus-ring inline-flex min-h-10 cursor-pointer items-center gap-2.5 rounded-full px-4 py-1.5 text-sm font-extrabold"
        >
          <span>رمز الغرفة:</span>
          <strong dir="ltr" data-testid="display-room-code" className="tracking-[0.14em] tabular-nums">
            {copied ? 'تم النسخ!' : roomCode}
          </strong>
          {copied ? (
            <Check size={15} strokeWidth={2.8} aria-hidden="true" />
          ) : (
            <Copy size={15} aria-hidden="true" />
          )}
        </button>
      </div>

      <section
        aria-label="لوحة النتائج"
        className="mb-5 flex items-center justify-between rounded-[20px] border border-white/10 bg-black/40 px-4 py-3.5 sm:px-6"
      >
        <div className="flex-1">
          <div className="mb-0.5 text-sm font-semibold text-[#b8c0ff]">أنت</div>
          <div
            key={`mp-p-${myBumpKey}`}
            data-testid="player-score"
            className={`score-cyan text-[2.25rem] leading-none font-black tabular-nums ${
              myBumpKey > 0 ? 'score-bump' : ''
            }`}
          >
            {myScore}
          </div>
        </div>

        <div className="vs-badge rounded-xl px-3.5 py-1.5 text-sm font-black tracking-wider text-white">
          VS
        </div>

        <div className="flex-1">
          <div className="mb-0.5 text-sm font-semibold text-[#b8c0ff]">خصمك</div>
          <div
            key={`mp-o-${oppBumpKey}`}
            data-testid="opponent-score"
            className={`score-pink text-[2.25rem] leading-none font-black tabular-nums ${
              oppBumpKey > 0 ? 'score-bump' : ''
            }`}
          >
            {oppScore}
          </div>
        </div>
      </section>

      <section
        aria-label="ساحة المواجهة"
        className="mb-4 flex min-h-[168px] items-center justify-around rounded-3xl border border-white/10 bg-white/[0.03] px-3 py-6 sm:min-h-[184px] sm:px-5"
      >
        <div className="flex flex-col items-center gap-2">
          <div
            key={`mp-ph-${popKey}`}
            data-testid="player-hand"
            aria-label={`اختيارك: ${playerHand}`}
            className={`hand-orb-player flex h-24 w-24 items-center justify-center rounded-full border-2 bg-black/45 text-[3.8rem] leading-none transition-all duration-300 sm:h-28 sm:w-28 sm:text-[4.5rem] ${
              isRevealing ? 'shake-player' : popKey > 0 && lastOutcome ? 'pop-in' : ''
            } ${playerOrbStateClass}`}
          >
            {playerHand}
          </div>
          <span data-testid="player-tag" className="text-sm font-semibold text-[#c9cfff]">
            {playerTag}
          </span>
        </div>

        <div className="flex flex-col items-center gap-2">
          <div
            key={`mp-oh-${popKey}`}
            data-testid="opponent-hand"
            aria-label={`اختيار الخصم: ${oppHand}`}
            className={`hand-orb-cpu flex h-24 w-24 items-center justify-center rounded-full border-2 bg-black/45 text-[3.8rem] leading-none transition-all duration-300 sm:h-28 sm:w-28 sm:text-[4.5rem] ${
              isRevealing ? 'shake-cpu' : popKey > 0 && lastOutcome ? 'pop-in' : ''
            } ${oppOrbStateClass}`}
          >
            {oppHand}
          </div>
          <span data-testid="opponent-tag" className="text-sm font-semibold text-[#c9cfff]">
            {oppTag}
          </span>
        </div>
      </section>

      <div
        role="status"
        aria-live="polite"
        data-testid="result-text"
        className={`mb-5 flex min-h-[46px] items-center justify-center text-xl font-extrabold transition-all duration-200 sm:text-[1.4rem] ${resultToneClass}`}
      >
        {resultText}
      </div>

      <section
        aria-label="خيارات اللعب"
        className="mb-5 grid grid-cols-3 gap-3 sm:gap-4"
      >
        {CHOICE_KEYS.map((key) => {
          const item = CHOICES[key];
          const isSelected = myChoice === key;
          return (
            <button
              key={key}
              type="button"
              data-choice={key}
              disabled={!canPick}
              onClick={() => handleChoice(key)}
              aria-label={`${item.name} (مفتاح ${item.shortcut})`}
              className={`choice-btn focus-ring flex min-h-[108px] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[22px] px-2 py-4 text-white disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[116px] ${
                isSelected ? 'choice-btn-selected' : ''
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

      {(myScore > 0 || oppScore > 0 || draws > 0) && (
        <div
          data-testid="online-draws-summary"
          className="mb-4 text-xs font-semibold text-[#c9cfff] tabular-nums"
        >
          الجولات: {myScore + oppScore + draws} · التعادلات: {draws}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          id="reset-btn"
          disabled={!opponentConnected && myScore === 0 && oppScore === 0}
          onClick={handleReset}
          className="ctrl-btn focus-ring inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-[14px] px-4 py-2.5 text-sm font-bold whitespace-nowrap text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RotateCcw size={16} aria-hidden="true" />
          <span>تصفير النتيجة</span>
        </button>
        <button
          type="button"
          id="sound-btn"
          aria-pressed={soundEnabled}
          onClick={onToggleSound}
          className="ctrl-btn focus-ring inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-[14px] px-4 py-2.5 text-sm font-bold whitespace-nowrap text-white"
        >
          {soundEnabled ? (
            <Volume2 size={16} aria-hidden="true" />
          ) : (
            <VolumeX size={16} aria-hidden="true" />
          )}
          <span>{soundEnabled ? 'الصوت: يعمل' : 'الصوت: صامت'}</span>
        </button>
        <button
          type="button"
          id="leave-btn"
          onClick={handleLeave}
          className="ctrl-btn focus-ring inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-[14px] px-4 py-2.5 text-sm font-bold whitespace-nowrap text-white"
        >
          <LogOut size={16} aria-hidden="true" />
          <span>خروج</span>
        </button>
      </div>
    </div>
  );
}
