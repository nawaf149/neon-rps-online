import type { RealtimeChannel } from '@supabase/supabase-js';
import {
  AlertTriangle,
  Bot,
  Check,
  Copy,
  Lock,
  LogOut,
  Plus,
  Rocket,
  RotateCcw,
  ShieldCheck,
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
  computeCommitHash,
  evaluateRoundIntegrity,
  generateSalt,
  getSupabaseChannelName,
  isValidHexHash,
  REVEAL_TIMEOUT_MS,
  shortHash,
  type CommitPayload,
  type RevealPayload,
} from '../game/commitReveal';
import {
  generateRoomCode,
  getMultiplayerOutcomeMessage,
  normalizeRoomCode,
} from '../game/multiplayer';
import {
  CHOICE_KEYS,
  CHOICES,
  type ChoiceKey,
  type RoundOutcome,
} from '../game/rules';
import { getSupabaseStatus } from '../game/supabaseClient';

interface OnlineArenaProps {
  soundEnabled: boolean;
  onToggleSound: () => void;
  onBurst: (colors: readonly string[], count?: number, spread?: number) => void;
  onStateChange?: (state: 'lobby' | 'playing' | 'resolving') => void;
  onSwitchToCpu?: () => void;
}

interface PresenceMeta {
  playerId: string;
  joinedAt: number;
}

interface MyRoundData {
  roundId: number;
  choice: ChoiceKey;
  salt: string;
  hash: string;
  revealSent: boolean;
}

interface OppRoundData {
  roundId: number;
  hash: string | null;
  reveal: RevealPayload | null;
}

const WIN_CONFETTI_COLORS = ['#00f3ff', '#00ff88', '#ffdd00', '#ffffff'];
const DRAW_SPARK_COLORS = ['#ffdd00', '#00f3ff', '#ffffff'];
const LOSE_SPARK_COLORS = ['#ff007f', '#9d4edd'];

const REVEAL_SHAKE_MS = 900;
const REVEAL_SECOND_TICK_MS = 350;
const POST_ROUND_RESET_MS = 1900;
const POST_CHEAT_RESET_MS = 2600;
const JOIN_TIMEOUT_MS = 7000;

function createPlayerId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function OnlineArena({
  soundEnabled,
  onToggleSound,
  onBurst,
  onStateChange,
  onSwitchToCpu,
}: OnlineArenaProps) {
  const supabaseStatus = getSupabaseStatus();

  const [screen, setScreen] = useState<'lobby' | 'room'>('lobby');
  const [roomCode, setRoomCode] = useState('');
  const [joinInput, setJoinInput] = useState('');
  const [lobbyStatus, setLobbyStatus] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);

  const [opponentConnected, setOpponentConnected] = useState(false);
  const [roundId, setRoundId] = useState(1);
  const [myScore, setMyScore] = useState(0);
  const [oppScore, setOppScore] = useState(0);
  const [draws, setDraws] = useState(0);

  const [myChoice, setMyChoice] = useState<ChoiceKey | null>(null);
  const [myCommitShort, setMyCommitShort] = useState('');
  const [opponentReady, setOpponentReady] = useState(false);
  const [isRevealing, setIsRevealing] = useState(false);
  const [lastOutcome, setLastOutcome] = useState<RoundOutcome | 'cheat' | null>(
    null,
  );
  const [integrityNote, setIntegrityNote] = useState('');

  const [playerHand, setPlayerHand] = useState('✊');
  const [oppHand, setOppHand] = useState('❓');
  const [playerTag, setPlayerTag] = useState('اختيارك');
  const [oppTag, setOppTag] = useState('في الانتظار...');
  const [resultText, setResultText] = useState('اختر حركتك الآن!');
  const [copied, setCopied] = useState(false);
  const [popKey, setPopKey] = useState(0);
  const [myBumpKey, setMyBumpKey] = useState(0);
  const [oppBumpKey, setOppBumpKey] = useState(0);

  const playerIdRef = useRef<string>(createPlayerId());
  const channelRef = useRef<RealtimeChannel | null>(null);
  const roundIdRef = useRef(1);
  const myRoundRef = useRef<MyRoundData | null>(null);
  const oppRoundRef = useRef<OppRoundData | null>(null);
  const resolvingRoundRef = useRef<number | null>(null);
  const hadOpponentRef = useRef(false);
  const isJoiningRef = useRef(false);

  const shakeTickTimerRef = useRef<number | null>(null);
  const revealTimerRef = useRef<number | null>(null);
  const postRoundTimerRef = useRef<number | null>(null);
  const revealTimeoutRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const joinTimeoutRef = useRef<number | null>(null);
  const onBurstRef = useRef(onBurst);

  onBurstRef.current = onBurst;

  const clearRoundTimers = useCallback(() => {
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
    if (revealTimeoutRef.current !== null) {
      window.clearTimeout(revealTimeoutRef.current);
      revealTimeoutRef.current = null;
    }
  }, []);

  const clearAllTimers = useCallback(() => {
    clearRoundTimers();
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    if (joinTimeoutRef.current !== null) {
      window.clearTimeout(joinTimeoutRef.current);
      joinTimeoutRef.current = null;
    }
  }, [clearRoundTimers]);

  const leaveChannel = useCallback(async () => {
    const channel = channelRef.current;
    channelRef.current = null;
    hadOpponentRef.current = false;
    isJoiningRef.current = false;
    if (!channel) return;

    try {
      await channel.untrack();
    } catch {
      // Ignore untrack error.
    }
    const client = getSupabaseStatus().client;
    if (client) {
      try {
        await client.removeChannel(channel);
      } catch {
        // Ignore removeChannel error.
      }
    }
  }, []);

  useEffect(() => {
    if (screen === 'lobby') {
      onStateChange?.('lobby');
    } else if (isRevealing) {
      onStateChange?.('resolving');
    } else {
      onStateChange?.('playing');
    }
  }, [isRevealing, onStateChange, screen]);

  useEffect(() => {
    return () => {
      clearAllTimers();
      void leaveChannel();
    };
  }, [clearAllTimers, leaveChannel]);

  const advanceToNextRound = useCallback(
    (nextRoundNumber: number, keepConnectedMessage = true) => {
      roundIdRef.current = nextRoundNumber;
      myRoundRef.current = null;
      oppRoundRef.current = null;
      resolvingRoundRef.current = null;
      setRoundId(nextRoundNumber);
      setMyChoice(null);
      setMyCommitShort('');
      setOpponentReady(false);
      setIsRevealing(false);
      setLastOutcome(null);
      setIntegrityNote('');
      setPlayerTag('اختيارك');
      setOppTag(hadOpponentRef.current ? 'متصل' : 'في الانتظار...');
      if (keepConnectedMessage) {
        setResultText('اختر حركتك للجولة التالية!');
      }
    },
    [],
  );

  const cancelRoundAsCheat = useCallback(
    (activeRoundId: number, message: string) => {
      if (resolvingRoundRef.current === activeRoundId) return;
      resolvingRoundRef.current = activeRoundId;
      clearRoundTimers();
      setIsRevealing(false);
      setLastOutcome('cheat');
      setIntegrityNote('أُلغيت الجولة — لم تُحتسب أي نقطة');
      setResultText(message);
      setPlayerHand('⚠️');
      setOppHand('⚠️');
      cyberAudio.playLose();

      postRoundTimerRef.current = window.setTimeout(() => {
        advanceToNextRound(activeRoundId + 1);
      }, POST_CHEAT_RESET_MS);
    },
    [advanceToNextRound, clearRoundTimers],
  );

  const attemptResolveRound = useCallback(
    async (activeRoundId: number) => {
      const myData = myRoundRef.current;
      const oppData = oppRoundRef.current;
      if (!myData || !oppData || myData.roundId !== activeRoundId || oppData.roundId !== activeRoundId) {
        return;
      }
      if (!oppData.hash || !oppData.reveal) return;
      if (resolvingRoundRef.current === activeRoundId) return;

      resolvingRoundRef.current = activeRoundId;
      if (revealTimeoutRef.current !== null) {
        window.clearTimeout(revealTimeoutRef.current);
        revealTimeoutRef.current = null;
      }

      const integrity = await evaluateRoundIntegrity({
        roundId: activeRoundId,
        myCommitHash: myData.hash,
        myChoice: myData.choice,
        mySalt: myData.salt,
        oppCommitHash: oppData.hash,
        oppReveal: oppData.reveal,
      });

      if (!integrity.valid) {
        resolvingRoundRef.current = null;
        cancelRoundAsCheat(activeRoundId, integrity.message);
        return;
      }

      const oppChoice = oppData.reveal.choice;
      setIsRevealing(true);
      setOpponentReady(false);
      setLastOutcome(null);
      setPlayerHand('✊');
      setOppHand('✊');
      setPlayerTag('اختيارك');
      setOppTag('خصمك');
      setIntegrityNote('تم التحقق من SHA-256 ✓');
      setResultText('1... 2... 3!');

      cyberAudio.playShakeTick(1);
      shakeTickTimerRef.current = window.setTimeout(() => {
        cyberAudio.playShakeTick(2);
      }, REVEAL_SECOND_TICK_MS);

      revealTimerRef.current = window.setTimeout(() => {
        setIsRevealing(false);
        setPlayerHand(CHOICES[myData.choice].emoji);
        setOppHand(CHOICES[oppChoice].emoji);
        setLastOutcome(integrity.outcome);
        setPopKey((k) => k + 1);
        setResultText(getMultiplayerOutcomeMessage(integrity.outcome));

        if (integrity.outcome === 'win') {
          setMyScore((s) => s + 1);
          setMyBumpKey((k) => k + 1);
          onBurstRef.current(WIN_CONFETTI_COLORS, 70, 14);
          cyberAudio.playWin();
        } else if (integrity.outcome === 'lose') {
          setOppScore((s) => s + 1);
          setOppBumpKey((k) => k + 1);
          onBurstRef.current(LOSE_SPARK_COLORS, 26, 10);
          cyberAudio.playLose();
        } else {
          setDraws((d) => d + 1);
          onBurstRef.current(DRAW_SPARK_COLORS, 18, 9);
          cyberAudio.playDraw();
        }

        postRoundTimerRef.current = window.setTimeout(() => {
          advanceToNextRound(activeRoundId + 1);
        }, POST_ROUND_RESET_MS);
      }, REVEAL_SHAKE_MS);
    },
    [advanceToNextRound, cancelRoundAsCheat],
  );

  const sendRevealIfReady = useCallback(async () => {
    const channel = channelRef.current;
    const myData = myRoundRef.current;
    const oppData = oppRoundRef.current;
    const activeRoundId = roundIdRef.current;

    if (
      !channel ||
      !myData ||
      !oppData ||
      !oppData.hash ||
      myData.roundId !== activeRoundId ||
      oppData.roundId !== activeRoundId ||
      myData.revealSent
    ) {
      return;
    }

    myData.revealSent = true;
    setIntegrityNote('تم استلام التشفيرين — جاري التحقق والكشف...');
    setResultText('جاري التحقق من التشفير...');

    if (revealTimeoutRef.current !== null) {
      window.clearTimeout(revealTimeoutRef.current);
    }
    revealTimeoutRef.current = window.setTimeout(() => {
      if (resolvingRoundRef.current !== activeRoundId) {
        cancelRoundAsCheat(
          activeRoundId,
          'تم إلغاء الجولة: تأخر الخصم في الكشف (محاولة غش محتملة) ⚠️',
        );
      }
    }, REVEAL_TIMEOUT_MS);

    const payload: RevealPayload = {
      senderId: playerIdRef.current,
      roundId: activeRoundId,
      choice: myData.choice,
      salt: myData.salt,
    };

    try {
      await channel.send({
        type: 'broadcast',
        event: 'reveal',
        payload,
      });
    } catch {
      cancelRoundAsCheat(
        activeRoundId,
        'تم إلغاء الجولة بسبب انقطاع إرسال الكشف.',
      );
      return;
    }

    if (oppData.reveal) {
      void attemptResolveRound(activeRoundId);
    }
  }, [attemptResolveRound, cancelRoundAsCheat]);

  const sendRevealIfReadyRef = useRef(sendRevealIfReady);
  sendRevealIfReadyRef.current = sendRevealIfReady;
  const attemptResolveRoundRef = useRef(attemptResolveRound);
  attemptResolveRoundRef.current = attemptResolveRound;
  const cancelRoundAsCheatRef = useRef(cancelRoundAsCheat);
  cancelRoundAsCheatRef.current = cancelRoundAsCheat;
  const clearRoundTimersRef = useRef(clearRoundTimers);
  clearRoundTimersRef.current = clearRoundTimers;

  const applyResetState = useCallback(() => {
    clearRoundTimersRef.current();
    roundIdRef.current = 1;
    myRoundRef.current = null;
    oppRoundRef.current = null;
    resolvingRoundRef.current = null;
    setRoundId(1);
    setMyScore(0);
    setOppScore(0);
    setDraws(0);
    setMyChoice(null);
    setMyCommitShort('');
    setOpponentReady(false);
    setIsRevealing(false);
    setLastOutcome(null);
    setIntegrityNote('');
    setPlayerHand('✊');
    setOppHand(hadOpponentRef.current ? '✊' : '❓');
    setPlayerTag('اختيارك');
    setOppTag(hadOpponentRef.current ? 'متصل' : 'في الانتظار...');
    setResultText('تم تصفير النتيجة! ابدأوا من جديد');
    cyberAudio.playReset();
  }, []);

  const connectToRoom = useCallback(
    async (rawCode: string, isCreator: boolean) => {
      const { client, isConfigured } = getSupabaseStatus();
      if (!client || !isConfigured) {
        setLobbyStatus(
          'أضف VITE_SUPABASE_URL و VITE_SUPABASE_ANON_KEY أولاً لتفعيل الأونلاين.',
        );
        return;
      }

      const code = normalizeRoomCode(rawCode);
      if (!code) {
        setLobbyStatus('اكتب رمز الغرفة أولاً!');
        return;
      }

      await leaveChannel();
      clearRoundTimers();

      const myId = playerIdRef.current;
      const joinedAt = Date.now();
      const channelName = getSupabaseChannelName(code);

      setIsConnecting(true);
      isJoiningRef.current = true;
      setLobbyStatus(isCreator ? 'جاري إنشاء الغرفة...' : 'جاري الاتصال بالغرفة...');

      const channel = client.channel(channelName, {
        config: {
          broadcast: { self: false, ack: true },
          presence: { key: myId },
        },
      });
      channelRef.current = channel;

      joinTimeoutRef.current = window.setTimeout(() => {
        if (isJoiningRef.current) {
          isJoiningRef.current = false;
          setIsConnecting(false);
          setLobbyStatus('انتهت مهلة الاتصال بـ Supabase Realtime، حاول مجدداً.');
          void leaveChannel();
        }
      }, JOIN_TIMEOUT_MS);

      channel.on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState<PresenceMeta>();
        const members: PresenceMeta[] = [];

        for (const [key, entries] of Object.entries(state)) {
          if (!entries || entries.length === 0) continue;
          const entry = entries[0];
          members.push({
            playerId: entry.playerId || key,
            joinedAt: typeof entry.joinedAt === 'number' ? entry.joinedAt : 0,
          });
        }

        members.sort((a, b) => {
          if (a.joinedAt !== b.joinedAt) return a.joinedAt - b.joinedAt;
          return a.playerId.localeCompare(b.playerId);
        });

        const myRank = members.findIndex((m) => m.playerId === myId);
        if (members.length > 2 && myRank >= 2) {
          if (joinTimeoutRef.current !== null) {
            window.clearTimeout(joinTimeoutRef.current);
            joinTimeoutRef.current = null;
          }
          setIsConnecting(false);
          setScreen('lobby');
          setLobbyStatus('الغرفة ممتلئة بلاعبين بالفعل (الحد الأقصى 2).');
          void leaveChannel();
          return;
        }

        const otherConnected = members.some((m) => m.playerId !== myId);
        if (otherConnected) {
          if (!hadOpponentRef.current) {
            hadOpponentRef.current = true;
            setOpponentConnected(true);
            setOppHand('✊');
            setOppTag('متصل');
            setResultText('تم الاتصال! اختر حركتك الآن 🔥');
            cyberAudio.playWin();
          }
        } else if (hadOpponentRef.current) {
          hadOpponentRef.current = false;
          clearRoundTimersRef.current();
          myRoundRef.current = null;
          oppRoundRef.current = null;
          resolvingRoundRef.current = null;
          setOpponentConnected(false);
          setOpponentReady(false);
          setMyChoice(null);
          setMyCommitShort('');
          setIsRevealing(false);
          setLastOutcome(null);
          setIntegrityNote('');
          setPlayerHand('✊');
          setOppHand('❓');
          setPlayerTag('اختيارك');
          setOppTag('منفصل');
          setResultText('انفصل اللاعب الآخر عن الغرفة.');
          cyberAudio.playLose();
        }
      });

      channel.on('broadcast', { event: 'commit' }, ({ payload }) => {
        const data = payload as Partial<CommitPayload> | undefined;
        if (!data || data.senderId === myId) return;
        if (typeof data.roundId !== 'number' || !isValidHexHash(data.hash)) {
          cancelRoundAsCheatRef.current(
            roundIdRef.current,
            'تم إلغاء الجولة: تنسيق تشفير غير صالح (محاولة غش محتملة) ⚠️',
          );
          return;
        }
        if (data.roundId !== roundIdRef.current) return;
        if (oppRoundRef.current?.roundId === data.roundId && oppRoundRef.current.hash) {
          return;
        }

        oppRoundRef.current = {
          roundId: data.roundId,
          hash: data.hash,
          reveal: null,
        };
        setOpponentReady(true);
        setOppTag('جاهز ✅');
        if (!myRoundRef.current) {
          setResultText('خصمك اختار (مشفر)! دورك الحين ⚡');
          setIntegrityNote(`استُلم commit الخصم: #${shortHash(data.hash)}`);
        } else {
          void sendRevealIfReadyRef.current();
        }
        cyberAudio.playShakeTick(2);
      });

      channel.on('broadcast', { event: 'reveal' }, ({ payload }) => {
        const data = payload as Partial<RevealPayload> | undefined;
        if (!data || data.senderId === myId) return;
        if (data.roundId !== roundIdRef.current) return;
        const oppData = oppRoundRef.current;
        if (!oppData || oppData.roundId !== data.roundId || !oppData.hash) {
          cancelRoundAsCheatRef.current(
            roundIdRef.current,
            'تم إلغاء الجولة: وصل كشف بدون commit مسبق (محاولة غش محتملة) ⚠️',
          );
          return;
        }
        if (oppData.reveal) return;

        oppData.reveal = {
          senderId: String(data.senderId),
          roundId: data.roundId,
          choice: data.choice as ChoiceKey,
          salt: String(data.salt ?? ''),
        };

        void attemptResolveRoundRef.current(data.roundId);
      });

      channel.on('broadcast', { event: 'reset' }, ({ payload }) => {
        if ((payload as { senderId?: string } | undefined)?.senderId === myId) {
          return;
        }
        applyResetState();
      });

      channel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          if (joinTimeoutRef.current !== null) {
            window.clearTimeout(joinTimeoutRef.current);
            joinTimeoutRef.current = null;
          }
          isJoiningRef.current = false;

          try {
            await channel.track({ playerId: myId, joinedAt });
          } catch {
            // Presence track retry handled silently.
          }

          setIsConnecting(false);
          setLobbyStatus('');
          setRoomCode(code);
          setScreen('room');
          setRoundId(1);
          roundIdRef.current = 1;
          myRoundRef.current = null;
          oppRoundRef.current = null;
          resolvingRoundRef.current = null;
          setMyScore(0);
          setOppScore(0);
          setDraws(0);
          setMyChoice(null);
          setMyCommitShort('');
          setOpponentReady(false);
          setIsRevealing(false);
          setLastOutcome(null);
          setIntegrityNote('حماية Commit–Reveal (SHA-256) مفعّلة');
          setPlayerHand('✊');
          setOppHand(hadOpponentRef.current ? '✊' : '❓');
          setPlayerTag('اختيارك');
          setOppTag(hadOpponentRef.current ? 'متصل' : 'في الانتظار...');
          setResultText(
            hadOpponentRef.current
              ? 'تم الاتصال! اختر حركتك الآن 🔥'
              : `بانتظار دخول خويك بالرمز: ${code}`,
          );
          cyberAudio.playReset();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          if (joinTimeoutRef.current !== null) {
            window.clearTimeout(joinTimeoutRef.current);
            joinTimeoutRef.current = null;
          }
          isJoiningRef.current = false;
          setIsConnecting(false);
          setLobbyStatus('تعذر الاتصال بغرفة Supabase Realtime، حاول مجدداً.');
          void leaveChannel();
        }
      });
    },
    [applyResetState, clearRoundTimers, leaveChannel],
  );

  const handleCreateRoom = () => {
    const newCode = generateRoomCode(new Set());
    void connectToRoom(newCode, true);
  };

  const handleJoinRoom = (event?: FormEvent) => {
    event?.preventDefault();
    const cleaned = normalizeRoomCode(joinInput);
    if (!cleaned) {
      setLobbyStatus('اكتب رمز الغرفة أولاً!');
      return;
    }
    void connectToRoom(cleaned, false);
  };

  const handleChoice = useCallback(
    async (choice: ChoiceKey) => {
      const channel = channelRef.current;
      if (
        !channel ||
        !opponentConnected ||
        myRoundRef.current !== null ||
        isRevealing
      ) {
        return;
      }

      const activeRoundId = roundIdRef.current;
      const salt = generateSalt();
      const hash = await computeCommitHash(choice, salt, activeRoundId);

      // Lock locally immediately so choice cannot be changed after committing.
      myRoundRef.current = {
        roundId: activeRoundId,
        choice,
        salt,
        hash,
        revealSent: false,
      };
      setMyChoice(choice);
      setMyCommitShort(shortHash(hash));
      setPlayerHand('🔒');
      setPlayerTag('جاهز ✅');
      setIntegrityNote(`تم إرسال commit: #${shortHash(hash)}`);
      setResultText(
        oppRoundRef.current?.hash
          ? 'جاري التحقق من التشفير...'
          : 'تم قفل اختيارك! بانتظار خصمك...',
      );
      cyberAudio.playShakeTick(1);

      try {
        await channel.send({
          type: 'broadcast',
          event: 'commit',
          payload: {
            senderId: playerIdRef.current,
            roundId: activeRoundId,
            hash,
          } satisfies CommitPayload,
        });
      } catch {
        cancelRoundAsCheat(activeRoundId, 'تعذر إرسال التشفير، أعد المحاولة.');
        return;
      }

      if (oppRoundRef.current?.roundId === activeRoundId && oppRoundRef.current.hash) {
        void sendRevealIfReady();
      }
    },
    [cancelRoundAsCheat, isRevealing, opponentConnected, sendRevealIfReady],
  );

  const handleReset = async () => {
    applyResetState();
    const channel = channelRef.current;
    if (channel) {
      try {
        await channel.send({
          type: 'broadcast',
          event: 'reset',
          payload: { senderId: playerIdRef.current },
        });
      } catch {
        // Ignore broadcast errors on reset.
      }
    }
  };

  const handleLeave = () => {
    clearAllTimers();
    void leaveChannel();
    setScreen('lobby');
    setRoomCode('');
    setLobbyStatus('');
    setIsConnecting(false);
    setOpponentConnected(false);
    setMyChoice(null);
    setMyCommitShort('');
    setOpponentReady(false);
    setIsRevealing(false);
    setLastOutcome(null);
    setIntegrityNote('');
    setRoundId(1);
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
        void handleChoice('rock');
      } else if (event.key === '2') {
        void handleChoice('paper');
      } else if (event.key === '3') {
        void handleChoice('scissors');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleChoice, screen]);

  if (screen === 'lobby') {
    return (
      <div className="flex flex-col gap-4" data-testid="online-lobby">
        {!supabaseStatus.isConfigured && (
          <div
            role="alert"
            data-testid="supabase-missing-alert"
            className="rounded-[20px] border border-[#ffdd00]/50 bg-[#ffdd00]/10 p-4 text-right text-sm leading-relaxed text-[#fff2b2]"
          >
            <div className="mb-1.5 flex items-center gap-2 font-extrabold text-[#ffdd00]">
              <AlertTriangle size={18} aria-hidden="true" />
              <span>يلزم إعداد Supabase Realtime لتشغيل الغرف أونلاين</span>
            </div>
            <p className="text-xs text-[#fff6cc]/90">
              أضف المتغيرين{' '}
              <code dir="ltr" className="font-mono font-bold text-[#00f3ff]">
                VITE_SUPABASE_URL
              </code>{' '}
              و{' '}
              <code dir="ltr" className="font-mono font-bold text-[#00f3ff]">
                VITE_SUPABASE_ANON_KEY
              </code>{' '}
              في إعدادات البيئة لتفعيل اللعب المباشر بين لاعبين مع حماية Commit–Reveal.
            </p>
            {onSwitchToCpu && (
              <div className="mt-3 flex justify-start">
                <button
                  type="button"
                  onClick={onSwitchToCpu}
                  className="ctrl-btn focus-ring inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl border-[#00f3ff]/45 bg-[#00f3ff]/12 px-3.5 py-1.5 text-xs font-bold text-white"
                >
                  <Bot size={14} aria-hidden="true" />
                  <span>العب الآن ضد الذكاء</span>
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-col gap-3 rounded-[20px] border border-white/10 bg-black/40 p-5">
          <button
            type="button"
            disabled={isConnecting || !supabaseStatus.isConfigured}
            onClick={handleCreateRoom}
            className="btn-create focus-ring inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] px-5 py-3 text-base font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-50"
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
            maxLength={5}
            disabled={!supabaseStatus.isConfigured}
            value={joinInput}
            onChange={(e) => setJoinInput(normalizeRoomCode(e.target.value).slice(0, 5))}
            placeholder="أدخل رمز الغرفة (5 أحرف)"
            className="room-input w-full rounded-[14px] px-4 py-3 text-center text-xl font-black uppercase disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={isConnecting || !supabaseStatus.isConfigured}
            className="btn-join focus-ring inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] px-5 py-3 text-base font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Rocket size={18} aria-hidden="true" />
            <span>انضمام للغرفة</span>
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1 text-xs font-semibold text-[#c9cfff]/80">
          <ShieldCheck size={14} className="text-[#00ff88]" aria-hidden="true" />
          <span>حماية ضد الغش بتشفير Commit–Reveal (SHA-256)</span>
        </div>

        <div className="flex items-center justify-center">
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
          : lastOutcome === 'cheat'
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
          : lastOutcome === 'cheat'
            ? 'hand-orb-draw'
            : opponentReady && !isRevealing
              ? 'ready-glow'
              : '';

  const resultToneClass =
    lastOutcome === 'win'
      ? 'win-text scale-[1.04]'
      : lastOutcome === 'lose'
        ? 'lose-text'
        : lastOutcome === 'draw' || lastOutcome === 'cheat'
          ? 'draw-text'
          : 'text-white';

  const canPick = opponentConnected && !myChoice && !isRevealing && lastOutcome !== 'cheat';

  return (
    <div data-testid="online-room">
      <div className="mb-4 flex flex-wrap items-center justify-center gap-2.5">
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
        <span className="text-xs font-semibold text-[#c9cfff]/80 tabular-nums">
          الجولة #{roundId}
        </span>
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
              isRevealing ? 'shake-player' : popKey > 0 && lastOutcome && lastOutcome !== 'cheat' ? 'pop-in' : ''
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
              isRevealing ? 'shake-cpu' : popKey > 0 && lastOutcome && lastOutcome !== 'cheat' ? 'pop-in' : ''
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
        className={`mb-1.5 flex min-h-[44px] items-center justify-center text-lg font-extrabold transition-all duration-200 sm:text-[1.3rem] ${resultToneClass}`}
      >
        {resultText}
      </div>

      {integrityNote && (
        <p className="mb-4 flex items-center justify-center gap-1.5 text-xs font-semibold text-[#c9cfff]/80">
          {lastOutcome === 'cheat' ? (
            <AlertTriangle size={13} className="text-[#ffdd00]" aria-hidden="true" />
          ) : (
            <Lock size={12} className="text-[#00ff88]" aria-hidden="true" />
          )}
          <span dir="auto">{integrityNote}</span>
          {myCommitShort && lastOutcome === null && !integrityNote.includes('#') && (
            <span dir="ltr" className="font-mono text-[#00f3ff]">
              #{myCommitShort}
            </span>
          )}
        </p>
      )}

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
              onClick={() => void handleChoice(key)}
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
          الجولات المحسوبة: {myScore + oppScore + draws} · التعادلات: {draws}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          id="reset-btn"
          disabled={!opponentConnected && myScore === 0 && oppScore === 0 && draws === 0}
          onClick={() => void handleReset()}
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
