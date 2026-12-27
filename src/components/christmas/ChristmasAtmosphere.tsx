import React, { useEffect, useRef } from 'react';
import { AnimationIntensity, ChristmasOrnamentLevel } from '../../types/music';
import {
  GoldenBellBow,
  HangingBauble,
  HollyCornerSprig,
  MiniChristmasTree,
} from './ChristmasOrnaments';

interface ChristmasAtmosphereProps {
  level?: ChristmasOrnamentLevel;
  animationIntensity?: AnimationIntensity;
  reducedMotion?: boolean;
  isFullscreen?: boolean;
}

type FlakeKind = 'dot' | 'bokeh' | 'star' | 'crystal';

interface AmbientFlake {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  phase: number;
  swayAmp: number;
  swaySpeed: number;
  alpha: number;
  rot: number;
  vRot: number;
  kind: FlakeKind;
}

interface ShootingStar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  len: number;
}

interface CursorSparkle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  maxLife: number;
  gold: boolean;
}

const LEVEL_1_BULBS = [8, 20, 32, 44, 56, 68, 80, 92];

const GARLAND_BULBS: Array<{ x: number; y: number; color: string; glow: string }> = [
  { x: 4, y: 12, color: '#f4d392', glow: 'rgba(244,211,146,0.75)' },
  { x: 11, y: 26, color: '#e45260', glow: 'rgba(220,72,85,0.72)' },
  { x: 19, y: 31, color: '#6fd195', glow: 'rgba(72,186,118,0.68)' },
  { x: 27, y: 24, color: '#ffe5a3', glow: 'rgba(244,211,146,0.78)' },
  { x: 34, y: 13, color: '#e45260', glow: 'rgba(220,72,85,0.72)' },
  { x: 42, y: 25, color: '#f4d392', glow: 'rgba(244,211,146,0.76)' },
  { x: 50, y: 31, color: '#ffdf8c', glow: 'rgba(246,214,136,0.85)' },
  { x: 58, y: 25, color: '#e45260', glow: 'rgba(220,72,85,0.72)' },
  { x: 66, y: 13, color: '#6fd195', glow: 'rgba(72,186,118,0.68)' },
  { x: 73, y: 24, color: '#f4d392', glow: 'rgba(244,211,146,0.78)' },
  { x: 81, y: 31, color: '#e45260', glow: 'rgba(220,72,85,0.72)' },
  { x: 89, y: 26, color: '#ffe5a3', glow: 'rgba(244,211,146,0.78)' },
  { x: 96, y: 12, color: '#6fd195', glow: 'rgba(72,186,118,0.68)' },
];

const LEVEL_3_BAUBLES: Array<{
  left: string;
  variant: 'crimson' | 'gold' | 'emerald';
  len: number;
  delay: string;
  topOffset: string;
  hideOnMobile?: boolean;
}> = [
  { left: '16%', variant: 'crimson', len: 18, delay: '0s', topOffset: '22px' },
  { left: '34%', variant: 'gold', len: 12, delay: '0.7s', topOffset: '10px', hideOnMobile: true },
  { left: '66%', variant: 'emerald', len: 14, delay: '1.3s', topOffset: '11px', hideOnMobile: true },
  { left: '84%', variant: 'gold', len: 20, delay: '0.4s', topOffset: '21px' },
  { left: '50%', variant: 'crimson', len: 16, delay: '1.9s', topOffset: '24px' },
];

function drawCrystalSnowflake(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  rot: number,
  alpha: number
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.strokeStyle = `rgba(255, 249, 238, ${alpha})`;
  ctx.lineWidth = Math.max(0.85, radius * 0.14);
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -radius);
    ctx.moveTo(0, -radius * 0.56);
    ctx.lineTo(-radius * 0.28, -radius * 0.78);
    ctx.moveTo(0, -radius * 0.56);
    ctx.lineTo(radius * 0.28, -radius * 0.78);
    ctx.stroke();
    ctx.rotate(Math.PI / 3);
  }
  ctx.restore();
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  alpha: number
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = `rgba(255, 232, 168, ${alpha})`;
  ctx.beginPath();
  ctx.moveTo(0, -r * 2.1);
  ctx.quadraticCurveTo(0, 0, r * 2.1, 0);
  ctx.quadraticCurveTo(0, 0, 0, r * 2.1);
  ctx.quadraticCurveTo(0, 0, -r * 2.1, 0);
  ctx.quadraticCurveTo(0, 0, 0, -r * 2.1);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export const ChristmasAtmosphere: React.FC<ChristmasAtmosphereProps> = React.memo(
  ({
    level = 2,
    animationIntensity = 'balanced',
    reducedMotion = false,
    isFullscreen = false,
  }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      let width = window.innerWidth;
      let height = window.innerHeight;

      const intensityScale =
        animationIntensity === 'high' ? 1.25 : animationIntensity === 'low' ? 0.72 : 1;
      const baseByLevel = level === 1 ? 24 : level === 2 ? 56 : 98;
      const flakeCount = reducedMotion
        ? Math.min(baseByLevel, level === 3 ? 34 : 18)
        : Math.round(baseByLevel * intensityScale);

      const createFlake = (scatterY: boolean): AmbientFlake => {
        const roll = Math.random();
        let kind: FlakeKind = 'dot';
        if (level === 3) {
          if (roll < 0.14) kind = 'crystal';
          else if (roll < 0.30) kind = 'star';
          else if (roll < 0.50) kind = 'bokeh';
        } else if (level === 2) {
          if (roll < 0.12) kind = 'star';
          else if (roll < 0.30) kind = 'bokeh';
        } else {
          if (roll < 0.16) kind = 'bokeh';
        }

        return {
          x: Math.random() * width,
          y: scatterY ? Math.random() * height : -18 - Math.random() * 50,
          r:
            kind === 'crystal'
              ? 4.6 + Math.random() * 5.2
              : kind === 'bokeh'
              ? 2.2 + Math.random() * (level === 3 ? 4.4 : 3)
              : kind === 'star'
              ? 1.5 + Math.random() * 2.1
              : 0.9 + Math.random() * 2.2,
          vy:
            kind === 'bokeh'
              ? 5 + Math.random() * 11
              : kind === 'crystal'
              ? 15 + Math.random() * 20
              : kind === 'star'
              ? 7 + Math.random() * 13
              : 14 + Math.random() * 26,
          vx: (Math.random() - 0.35) * (level === 3 ? 11 : 7),
          phase: Math.random() * Math.PI * 2,
          swayAmp: kind === 'crystal' ? 18 + Math.random() * 24 : 11 + Math.random() * 20,
          swaySpeed: 0.35 + Math.random() * 0.65,
          alpha:
            kind === 'bokeh'
              ? (level === 3 ? 0.18 : 0.13) + Math.random() * 0.18
              : kind === 'crystal'
              ? 0.30 + Math.random() * 0.38
              : kind === 'star'
              ? 0.32 + Math.random() * 0.42
              : 0.18 + Math.random() * 0.38,
          rot: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 0.9,
          kind,
        };
      };

      const resize = () => {
        width = window.innerWidth;
        height = window.innerHeight;
        canvas.width = Math.max(1, Math.floor(width * dpr));
        canvas.height = Math.max(1, Math.floor(height * dpr));
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      };

      resize();
      const flakes: AmbientFlake[] = Array.from({ length: flakeCount }, () =>
        createFlake(true)
      );

      // Static render for reducedMotion users
      if (reducedMotion) {
        ctx.clearRect(0, 0, width, height);
        for (const f of flakes) {
          if (f.kind === 'crystal') {
            drawCrystalSnowflake(ctx, f.x, f.y, f.r, f.rot, f.alpha * 0.85);
          } else if (f.kind === 'star') {
            drawFourPointStar(ctx, f.x, f.y, f.r, f.alpha * 0.8);
          } else if (f.kind === 'bokeh') {
            ctx.fillStyle = `rgba(240, 198, 120, ${f.alpha * 0.85})`;
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.fillStyle = `rgba(248, 245, 238, ${f.alpha * 0.8})`;
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        window.addEventListener('resize', resize);
        return () => window.removeEventListener('resize', resize);
      }

      // Level 3 interactive snow & gold stardust trail + shooting stars
      const cursorSparkles: CursorSparkle[] = [];
      let lastSparkleTs = 0;
      const onPointerMove = (e: PointerEvent) => {
        if (level !== 3 || document.hidden) return;
        const now = performance.now();
        if (now - lastSparkleTs < 26) return;
        lastSparkleTs = now;
        const burst = Math.random() < 0.45 ? 2 : 1;
        for (let i = 0; i < burst; i++) {
          if (cursorSparkles.length > 72) cursorSparkles.shift();
          const gold = Math.random() < 0.58;
          cursorSparkles.push({
            x: e.clientX + (Math.random() - 0.5) * 10,
            y: e.clientY + (Math.random() - 0.5) * 10,
            vx: (Math.random() - 0.5) * 34,
            vy: 14 + Math.random() * 28,
            r: gold ? 1.4 + Math.random() * 2.1 : 1.1 + Math.random() * 1.8,
            life: 0,
            maxLife: 0.65 + Math.random() * 0.45,
            gold,
          });
        }
      };

      if (level === 3) {
        window.addEventListener('pointermove', onPointerMove, { passive: true });
      }

      const shootingStars: ShootingStar[] = [];
      let nextStarTimer = 2.6 + Math.random() * 2.4;

      let rafId = 0;
      let lastTs = performance.now();
      let elapsed = 0;

      const tick = (now: number) => {
        const dt = Math.min((now - lastTs) / 1000, 0.05);
        lastTs = now;
        elapsed += dt;

        if (!document.hidden) {
          ctx.clearRect(0, 0, width, height);

          // Level 3: gentle warm aurora shimmer ribbon across upper horizon
          if (level === 3) {
            const waveX = width * (0.28 + 0.44 * (0.5 + 0.5 * Math.sin(elapsed * 0.28)));
            const grad = ctx.createRadialGradient(
              waveX,
              height * 0.08,
              10,
              waveX,
              height * 0.14,
              Math.max(width, height) * 0.42
            );
            grad.addColorStop(0, 'rgba(246, 206, 126, 0.13)');
            grad.addColorStop(0.45, 'rgba(196, 56, 68, 0.08)');
            grad.addColorStop(0.75, 'rgba(58, 128, 86, 0.05)');
            grad.addColorStop(1, 'rgba(22, 10, 8, 0)');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, width, height * 0.58);
          }

          // Falling flakes, bokeh, stars, and rotating crystals
          for (let i = 0; i < flakes.length; i++) {
            const f = flakes[i];
            f.y += f.vy * dt;
            f.x += f.vx * dt + Math.sin(elapsed * f.swaySpeed + f.phase) * f.swayAmp * dt * 0.45;
            if (f.kind === 'crystal') {
              f.rot += f.vRot * dt;
            }

            if (f.y > height + 24 || f.x < -30 || f.x > width + 30) {
              flakes[i] = createFlake(false);
              continue;
            }

            const twinkle =
              f.kind === 'star'
                ? 0.38 + 0.62 * Math.pow(0.5 + 0.5 * Math.sin(elapsed * 2.6 + f.phase), 2)
                : f.kind === 'bokeh'
                ? 0.72 + 0.28 * Math.sin(elapsed * 1.45 + f.phase)
                : 0.84 + 0.16 * Math.sin(elapsed * 1.0 + f.phase);
            const a = f.alpha * twinkle;

            if (f.kind === 'crystal') {
              drawCrystalSnowflake(ctx, f.x, f.y, f.r, f.rot, a);
            } else if (f.kind === 'star') {
              drawFourPointStar(ctx, f.x, f.y, f.r, a);
            } else if (f.kind === 'bokeh') {
              const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r * 3.1);
              grad.addColorStop(0, `rgba(248, 214, 138, ${a})`);
              grad.addColorStop(0.45, `rgba(220, 174, 96, ${a * 0.36})`);
              grad.addColorStop(1, 'rgba(217, 174, 98, 0)');
              ctx.fillStyle = grad;
              ctx.beginPath();
              ctx.arc(f.x, f.y, f.r * 3.1, 0, Math.PI * 2);
              ctx.fill();
            } else {
              ctx.fillStyle = `rgba(250, 246, 238, ${a})`;
              ctx.beginPath();
              ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
              ctx.fill();
            }
          }

          // Level 3: periodic champagne-gold shooting stars across upper sky
          if (level === 3) {
            nextStarTimer -= dt;
            if (nextStarTimer <= 0) {
              nextStarTimer = 3.8 + Math.random() * 4.5;
              const startX = width * (0.45 + Math.random() * 0.55);
              const startY = Math.random() * height * 0.25;
              shootingStars.push({
                x: startX,
                y: startY,
                vx: -(240 + Math.random() * 140),
                vy: 115 + Math.random() * 75,
                life: 0,
                maxLife: 0.9 + Math.random() * 0.45,
                len: 90 + Math.random() * 70,
              });
            }

            for (let i = shootingStars.length - 1; i >= 0; i--) {
              const s = shootingStars[i];
              s.life += dt;
              s.x += s.vx * dt;
              s.y += s.vy * dt;
              if (s.life >= s.maxLife) {
                shootingStars.splice(i, 1);
                continue;
              }
              const p = s.life / s.maxLife;
              const fade = Math.sin(p * Math.PI);
              const mag = Math.hypot(s.vx, s.vy) || 1;
              const tx = s.x - (s.vx / mag) * s.len;
              const ty = s.y - (s.vy / mag) * s.len;
              const grad = ctx.createLinearGradient(s.x, s.y, tx, ty);
              grad.addColorStop(0, `rgba(255, 242, 200, ${0.82 * fade})`);
              grad.addColorStop(0.35, `rgba(236, 188, 102, ${0.42 * fade})`);
              grad.addColorStop(1, 'rgba(236, 188, 102, 0)');
              ctx.strokeStyle = grad;
              ctx.lineWidth = 2;
              ctx.lineCap = 'round';
              ctx.beginPath();
              ctx.moveTo(s.x, s.y);
              ctx.lineTo(tx, ty);
              ctx.stroke();

              drawFourPointStar(ctx, s.x, s.y, 2.2, 0.9 * fade);
            }

            // Interactive cursor snow & gold dust trail
            for (let i = cursorSparkles.length - 1; i >= 0; i--) {
              const sp = cursorSparkles[i];
              sp.life += dt;
              sp.x += sp.vx * dt;
              sp.y += sp.vy * dt;
              sp.vx *= 0.96;
              if (sp.life >= sp.maxLife) {
                cursorSparkles.splice(i, 1);
                continue;
              }
              const alpha = (1 - sp.life / sp.maxLife) * 0.85;
              if (sp.gold) {
                drawFourPointStar(ctx, sp.x, sp.y, sp.r * 0.85, alpha);
              } else {
                ctx.fillStyle = `rgba(255, 248, 236, ${alpha * 0.78})`;
                ctx.beginPath();
                ctx.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2);
                ctx.fill();
              }
            }
          }
        }

        rafId = window.requestAnimationFrame(tick);
      };

      window.addEventListener('resize', resize);
      rafId = window.requestAnimationFrame(tick);

      return () => {
        window.cancelAnimationFrame(rafId);
        window.removeEventListener('resize', resize);
        if (level === 3) {
          window.removeEventListener('pointermove', onPointerMove);
        }
      };
    }, [level, animationIntensity, reducedMotion]);

    const canopyStyle =
      level === 3
        ? {
            background:
              'radial-gradient(ellipse 92% 110% at 50% -12%, rgba(244, 198, 108, 0.28) 0%, rgba(190, 48, 60, 0.22) 40%, rgba(36, 94, 58, 0.14) 68%, rgba(22, 10, 8, 0) 100%)',
          }
        : level === 2
        ? {
            background:
              'radial-gradient(ellipse 84% 105% at 50% -16%, rgba(236, 188, 104, 0.21) 0%, rgba(176, 48, 58, 0.17) 44%, rgba(22, 10, 8, 0) 100%)',
          }
        : {
            background:
              'radial-gradient(ellipse 74% 96% at 50% -20%, rgba(230, 181, 98, 0.14) 0%, rgba(160, 46, 56, 0.11) 46%, rgba(22, 10, 8, 0) 100%)',
          };

    return (
      <>
        {/* Upper warm timber candlelight crimson-gold canopy glow */}
        <div
          aria-hidden="true"
          className={`fixed inset-x-0 top-0 pointer-events-none z-[1] select-none ${
            level === 3 ? 'h-72' : level === 2 ? 'h-56' : 'h-44'
          }`}
          style={canopyStyle}
        />

        {/* Lower cozy hearth warmth & subtle snow glow at levels 2-3 */}
        {level >= 2 && (
          <div
            aria-hidden="true"
            className="fixed inset-x-0 bottom-0 h-44 pointer-events-none z-[1] select-none"
            style={{
              background:
                level === 3
                  ? 'radial-gradient(ellipse 85% 95% at 50% 115%, rgba(246, 224, 178, 0.16) 0%, rgba(196, 56, 68, 0.14) 44%, rgba(22, 10, 8, 0) 100%)'
                  : 'radial-gradient(ellipse 75% 85% at 50% 120%, rgba(230, 181, 98, 0.11) 0%, rgba(150, 42, 52, 0.08) 46%, rgba(22, 10, 8, 0) 100%)',
            }}
          />
        )}

        {/* Ambient snowfall, bokeh, stars, crystals, aurora & cursor sparkles */}
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="fixed inset-0 w-full h-full pointer-events-none z-[2] select-none"
        />

        {/* Top Festive String Lights / Garland (hidden in fullscreen showcase) */}
        {!isFullscreen && level === 1 && (
          <div
            aria-hidden="true"
            className="fixed top-0 inset-x-0 h-6 pointer-events-none z-30 overflow-hidden select-none"
          >
            <div
              className="w-full h-[1.5px]"
              style={{
                background:
                  'linear-gradient(90deg, rgba(230,181,98,0.08) 0%, rgba(230,181,98,0.48) 24%, rgba(200,59,70,0.42) 50%, rgba(230,181,98,0.48) 76%, rgba(230,181,98,0.08) 100%)',
              }}
            />
            {LEVEL_1_BULBS.map((pct, idx) => {
              const isHolly = idx % 2 === 1;
              return (
                <span
                  key={pct}
                  className="lumina-xmas-bulb absolute top-[2px] -translate-x-1/2 rounded-full"
                  style={{
                    left: `${pct}%`,
                    width: isHolly ? '4.5px' : '5px',
                    height: isHolly ? '4.5px' : '5px',
                    backgroundColor: isHolly ? '#dc5863' : '#f4d392',
                    boxShadow: isHolly
                      ? '0 0 10px 2px rgba(200, 59, 70, 0.58)'
                      : '0 0 11px 2px rgba(244, 211, 146, 0.65)',
                    animationDelay: `${(idx * 0.45).toFixed(2)}s`,
                  }}
                />
              );
            })}
          </div>
        )}

        {/* Level 2 & 3: Draped Festive Pine Garland + Glowing Multi-Color Fairy Lights */}
        {!isFullscreen && level >= 2 && (
          <div
            aria-hidden="true"
            className={`fixed top-0 inset-x-0 pointer-events-none z-30 select-none ${
              level === 3 ? 'h-24' : 'h-12'
            }`}
          >
            <svg
              viewBox="0 0 1440 44"
              preserveAspectRatio="none"
              className="w-full h-11 block"
            >
              {/* Subtle frosted pine shadow swag on Level 3 */}
              {level === 3 && (
                <path
                  d="M0,4 Q240,42 480,8 Q720,42 960,8 Q1200,42 1440,4"
                  fill="none"
                  stroke="rgba(34, 82, 52, 0.68)"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray="10 8"
                />
              )}
              {level === 3 && (
                <path
                  d="M0,3 Q240,40 480,7 Q720,40 960,7 Q1200,40 1440,3"
                  fill="none"
                  stroke="rgba(252, 244, 228, 0.25)"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeDasharray="6 18"
                />
              )}
              {/* Golden catenary wire */}
              <path
                d="M0,4 Q240,42 480,8 Q720,42 960,8 Q1200,42 1440,4"
                fill="none"
                stroke={level === 3 ? 'rgba(244, 206, 128, 0.72)' : 'rgba(232, 188, 108, 0.52)'}
                strokeWidth={level === 3 ? '2' : '1.4'}
              />
            </svg>

            {/* Draped glowing bulbs */}
            {GARLAND_BULBS.map((b, idx) => (
              <span
                key={`${b.x}-${idx}`}
                className="lumina-xmas-bulb absolute -translate-x-1/2 rounded-full"
                style={{
                  left: `${b.x}%`,
                  top: `${b.y}px`,
                  width: level === 3 ? '7px' : '5.5px',
                  height: level === 3 ? '7px' : '5.5px',
                  backgroundColor: b.color,
                  boxShadow:
                    level === 3
                      ? `0 0 14px 4px ${b.glow}, 0 0 26px 6px rgba(246,214,136,0.28)`
                      : `0 0 11px 2.5px ${b.glow}`,
                  animationDelay: `${(idx * 0.34).toFixed(2)}s`,
                }}
              />
            ))}

            {/* Level 3: swaying hanging glass baubles along the garland */}
            {level === 3 &&
              LEVEL_3_BAUBLES.map((item) => (
                <div
                  key={item.left}
                  className={`absolute -translate-x-1/2 ${
                    item.hideOnMobile ? 'hidden sm:block' : 'block'
                  }`}
                  style={{ left: item.left, top: item.topOffset }}
                >
                  <HangingBauble
                    variant={item.variant}
                    stringLength={item.len}
                    delay={item.delay}
                    className="w-7 sm:w-8 h-auto opacity-92"
                  />
                </div>
              ))}
          </div>
        )}

        {/* Corner & Foreground Cozy Festive Ornaments (non-blocking, hidden in fullscreen) */}
        {!isFullscreen && level >= 2 && (
          <>
            {/* Top-right golden bell & velvet bow */}
            <div
              aria-hidden="true"
              className={`fixed top-1 right-2 sm:right-4 z-30 pointer-events-none select-none lumina-xmas-sway ${
                level === 3 ? 'w-14 sm:w-[70px] opacity-95' : 'w-11 sm:w-14 opacity-82'
              }`}
              style={{ transformOrigin: '50% 0%' }}
            >
              <GoldenBellBow className="w-full h-auto" />
            </div>

            {/* Level 3: top-left holly framing + center subtle bell bow */}
            {level === 3 && (
              <>
                <div
                  aria-hidden="true"
                  className="hidden sm:block fixed top-0 left-[232px] z-30 pointer-events-none select-none w-12 opacity-90"
                >
                  <HollyCornerSprig className="w-full h-auto -rotate-12" />
                </div>
                <div
                  aria-hidden="true"
                  className="hidden md:block fixed top-0.5 left-1/2 -translate-x-1/2 z-30 pointer-events-none select-none w-12 opacity-90 lumina-xmas-sway"
                  style={{ transformOrigin: '50% 0%', animationDelay: '0.8s' }}
                >
                  <GoldenBellBow className="w-full h-auto" />
                </div>
              </>
            )}

            {/* Bottom-right cozy glowing Christmas tree cluster */}
            <div
              aria-hidden="true"
              className={`fixed bottom-12 md:bottom-0 right-1 sm:right-4 z-[3] pointer-events-none select-none flex items-end ${
                level === 3 ? 'opacity-82' : 'opacity-46'
              }`}
            >
              {level === 3 && (
                <MiniChristmasTree
                  twinkle={!reducedMotion}
                  className="hidden sm:block w-14 sm:w-16 h-auto -mr-5 mb-0.5 opacity-85 drop-shadow-[0_0_24px_rgba(246,210,126,0.28)]"
                />
              )}
              <MiniChristmasTree
                twinkle={!reducedMotion}
                className={`${
                  level === 3 ? 'w-20 sm:w-24' : 'w-14 sm:w-20'
                } h-auto drop-shadow-[0_0_28px_rgba(246,210,126,0.25)]`}
              />
            </div>

            {/* Bottom-left frosted holly accent on Level 3 */}
            {level === 3 && (
              <div
                aria-hidden="true"
                className="hidden md:block fixed bottom-0 left-[218px] z-[3] pointer-events-none select-none w-14 opacity-72"
              >
                <HollyCornerSprig className="w-full h-auto rotate-12" />
              </div>
            )}
          </>
        )}
      </>
    );
  }
);
