import { RotateCcw, Trophy, Zap } from 'lucide-react';
import type { GameMode } from '../game/rules';

interface MatchOverModalProps {
  winner: 'player' | 'cpu';
  playerScore: number;
  cpuScore: number;
  draws: number;
  mode: GameMode;
  onPlayAgain: () => void;
  onSwitchToFree: () => void;
}

export function MatchOverModal({
  winner,
  playerScore,
  cpuScore,
  draws,
  mode,
  onPlayAgain,
  onSwitchToFree,
}: MatchOverModalProps) {
  const isVictory = winner === 'player';
  const modeLabel = mode === 'bo3' ? 'أول 2 انتصارات' : 'أول 3 انتصارات';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="match-over-title"
      className="fixed inset-0 z-30 flex items-center justify-center bg-[#05060f]/80 p-4"
    >
      <div className="cyber-card modal-enter w-full max-w-sm rounded-[26px] p-6 text-center">
        <div
          className={`mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full border-2 ${
            isVictory
              ? 'border-[#00ff88]/80 bg-[#00ff88]/15 text-[#00ff88]'
              : 'border-[#ff007f]/80 bg-[#ff007f]/15 text-[#ff4da6]'
          }`}
        >
          {isVictory ? <Trophy size={28} /> : <Zap size={28} />}
        </div>

        <h2
          id="match-over-title"
          className={`text-2xl font-black ${isVictory ? 'win-text' : 'lose-text'}`}
        >
          {isVictory ? 'انتصرت في المواجهة!' : 'حسمها الذكاء الاصطناعي'}
        </h2>
        <p className="mt-1 text-sm text-[#b8c0ff]">{modeLabel}</p>

        <div className="my-5 flex items-center justify-around rounded-2xl border border-white/10 bg-black/40 px-4 py-3.5">
          <div>
            <div className="text-xs font-semibold text-[#b8c0ff]">أنت</div>
            <div className="score-cyan text-3xl font-black tabular-nums">
              {playerScore}
            </div>
          </div>
          <div className="text-sm font-bold text-white/50">تعادل {draws}</div>
          <div>
            <div className="text-xs font-semibold text-[#b8c0ff]">الذكاء</div>
            <div className="score-pink text-3xl font-black tabular-nums">
              {cpuScore}
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            data-start="true"
            onClick={onPlayAgain}
            className="focus-ring flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-[#00f3ff] px-5 py-3 text-base font-black text-[#090a16] transition-transform duration-150 hover:scale-[1.02] active:scale-[0.98]"
          >
            <RotateCcw size={18} />
            <span>العب مجدداً</span>
          </button>
          <button
            type="button"
            onClick={onSwitchToFree}
            className="ctrl-btn focus-ring min-h-11 w-full cursor-pointer rounded-2xl px-4 py-2.5 text-sm font-bold text-white"
          >
            العودة إلى اللعب الحر
          </button>
        </div>
      </div>
    </div>
  );
}
