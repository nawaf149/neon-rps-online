import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

export interface ParticleCanvasHandle {
  burst: (colors: readonly string[], count?: number, spread?: number) => void;
}

interface PooledParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  gravity: number;
}

const POOL_SIZE = 180;

export const ParticleCanvas = forwardRef<ParticleCanvasHandle>(
  function ParticleCanvas(_, ref) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const poolRef = useRef<PooledParticle[]>([]);
    const cursorRef = useRef(0);
    const rafRef = useRef<number | null>(null);
    const activeCountRef = useRef(0);
    const reducedMotionRef = useRef(false);

    useEffect(() => {
      if (poolRef.current.length === 0) {
        poolRef.current = Array.from({ length: POOL_SIZE }, () => ({
          active: false,
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          size: 4,
          color: '#00f3ff',
          alpha: 0,
          gravity: 0.28,
        }));
      }

      const mql = window.matchMedia?.('(prefers-reduced-motion: reduce)');
      reducedMotionRef.current = mql ? mql.matches : false;
      const handleMotionChange = (e: MediaQueryListEvent) => {
        reducedMotionRef.current = e.matches;
      };
      mql?.addEventListener?.('change', handleMotionChange);

      const canvas = canvasRef.current;
      if (!canvas) {
        return () => {
          mql?.removeEventListener?.('change', handleMotionChange);
        };
      }

      const resize = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = window.innerWidth;
        const h = window.innerHeight;
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
      };

      resize();
      window.addEventListener('resize', resize);

      return () => {
        window.removeEventListener('resize', resize);
        mql?.removeEventListener?.('change', handleMotionChange);
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
      };
    }, []);

    const startLoop = () => {
      if (rafRef.current !== null) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const step = () => {
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
        let remaining = 0;
        const pool = poolRef.current;

        for (let i = 0; i < pool.length; i++) {
          const p = pool[i];
          if (!p.active) continue;

          p.x += p.vx;
          p.y += p.vy;
          p.vy += p.gravity;
          p.alpha -= 0.017;

          if (p.alpha <= 0.02) {
            p.active = false;
            continue;
          }

          remaining++;
          ctx.globalAlpha = p.alpha;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.globalAlpha = 1;
        activeCountRef.current = remaining;

        if (remaining > 0) {
          rafRef.current = requestAnimationFrame(step);
        } else {
          rafRef.current = null;
          ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
        }
      };

      rafRef.current = requestAnimationFrame(step);
    };

    useImperativeHandle(ref, () => ({
      burst(colors: readonly string[], count = 65, spread = 14) {
        if (reducedMotionRef.current || colors.length === 0) {
          return;
        }
        const pool = poolRef.current;
        if (pool.length === 0) return;

        const originX = window.innerWidth / 2;
        const originY = window.innerHeight / 2 - 48;

        for (let i = 0; i < count; i++) {
          const p = pool[cursorRef.current];
          cursorRef.current = (cursorRef.current + 1) % POOL_SIZE;
          p.active = true;
          p.x = originX;
          p.y = originY;
          p.vx = (Math.random() - 0.5) * spread;
          p.vy = (Math.random() - 0.72) * spread;
          p.size = Math.random() * 6.5 + 3.5;
          p.color = colors[Math.floor(Math.random() * colors.length)];
          p.alpha = 1;
          p.gravity = 0.27;
        }

        activeCountRef.current = Math.min(POOL_SIZE, activeCountRef.current + count);
        startLoop();
      },
    }));

    return (
      <canvas
        ref={canvasRef}
        data-testid="particle-canvas"
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-20"
      />
    );
  },
);
