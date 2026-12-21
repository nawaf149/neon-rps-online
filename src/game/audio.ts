class CyberAudioEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  private getContext(): AudioContext | null {
    if (typeof window === 'undefined') {
      return null;
    }
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtor) {
        return null;
      }
      try {
        this.ctx = new AudioCtor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType = 'sine',
    volume = 0.09,
    delaySec = 0,
  ): void {
    if (!this.enabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    try {
      const startTime = ctx.currentTime + delaySec;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, startTime);

      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.linearRampToValueAtTime(volume, startTime + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startTime);
      osc.stop(startTime + duration + 0.02);
    } catch {
      // Ignore Web Audio failures in restricted headless environments.
    }
  }

  public playShakeTick(step: 1 | 2): void {
    this.playTone(step === 1 ? 300 : 380, 0.12, 'triangle', 0.075);
  }

  public playWin(): void {
    this.playTone(523.25, 0.15, 'sine', 0.11, 0);
    this.playTone(659.25, 0.24, 'sine', 0.11, 0.11);
    this.playTone(783.99, 0.22, 'triangle', 0.08, 0.21);
  }

  public playLose(): void {
    this.playTone(220, 0.22, 'sawtooth', 0.065, 0);
    this.playTone(175, 0.28, 'sawtooth', 0.065, 0.14);
  }

  public playDraw(): void {
    this.playTone(440, 0.22, 'sine', 0.09, 0);
    this.playTone(440, 0.14, 'triangle', 0.05, 0.1);
  }

  public playReset(): void {
    this.playTone(500, 0.1, 'sine', 0.075);
  }

  public playMatchVictory(): void {
    this.playTone(523.25, 0.14, 'sine', 0.11, 0);
    this.playTone(659.25, 0.14, 'sine', 0.11, 0.1);
    this.playTone(783.99, 0.18, 'sine', 0.11, 0.2);
    this.playTone(1046.5, 0.36, 'triangle', 0.1, 0.31);
  }

  public playMatchDefeat(): void {
    this.playTone(246.94, 0.22, 'sawtooth', 0.065, 0);
    this.playTone(196, 0.24, 'sawtooth', 0.065, 0.16);
    this.playTone(146.83, 0.4, 'sawtooth', 0.06, 0.33);
  }
}

export const cyberAudio = new CyberAudioEngine();
