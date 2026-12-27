import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, Snowflake, X } from 'lucide-react';
import snowmanMeadowImg from '../../assets/images/christmas_snowman_running_1798271376910.jpg';
import meadowTwilightImg from '../../assets/images/christmas_meadow_twilight_1798271378724.jpg';
import lanternForestImg from '../../assets/images/christmas_lantern_forest_1798271376479.jpg';

type IntroPhase = 'entry' | 'wipe' | 'revealing' | 'revealed' | 'dissolving';

interface ChristmasScene {
  id: 'snowman' | 'tree' | 'lantern';
  caption: string;
  image: string;
  glows: { x: number; y: number; r: number; color: string; speed: number }[];
  kickTrail?: { x: number; y: number };
}

const CHRISTMAS_SCENES: ChristmasScene[] = [
  {
    id: 'snowman',
    caption: '雪人奔过霜草坡',
    image: snowmanMeadowImg,
    glows: [
      { x: 0.14, y: 0.25, r: 0.17, color: '246, 206, 128', speed: 1.05 },
      { x: 0.26, y: 0.34, r: 0.13, color: '242, 194, 112', speed: 0.85 },
      { x: 0.76, y: 0.44, r: 0.12, color: '246, 196, 110', speed: 1.1 },
      { x: 0.92, y: 0.30, r: 0.18, color: '246, 206, 128', speed: 0.95 },
    ],
    kickTrail: { x: 0.41, y: 0.72 },
  },
  {
    id: 'tree',
    caption: '暮雪松林与圣诞树',
    image: meadowTwilightImg,
    glows: [
      { x: 0.29, y: 0.42, r: 0.24, color: '246, 208, 132', speed: 0.9 },
      { x: 0.29, y: 0.14, r: 0.11, color: '255, 240, 194', speed: 1.35 },
      { x: 0.70, y: 0.62, r: 0.13, color: '244, 190, 104', speed: 1.05 },
    ],
  },
  {
    id: 'lantern',
    caption: '黄铜烛灯与红莓松枝',
    image: lanternForestImg,
    glows: [
      { x: 0.69, y: 0.76, r: 0.20, color: '246, 198, 108', speed: 1.2 },
      { x: 0.66, y: 0.37, r: 0.20, color: '245, 206, 128', speed: 0.85 },
      { x: 0.22, y: 0.38, r: 0.18, color: '192, 214, 232', speed: 0.6 },
    ],
  },
];

const WIPE_THRESHOLD = 0.8;
const REVEAL_HOLD_MS = 2000;
const GRID_COLS = 48;
const GRID_ROWS = 27;

interface SnowParticle {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  depth: number;
  phase: number;
  alpha: number;
}

interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  maxLife: number;
  warm: boolean;
}

interface DissolveParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  ax: number;
  ay: number;
  diag: number; // 0 = top-right, 1 = bottom-left
  size: number;
  r: number;
  g: number;
  b: number;
  kind: 'photo' | 'gold' | 'frost' | 'crimson';
  life: number;
  maxLife: number;
  active: boolean;
  swirlFreq: number;
  swirlAmp: number;
  phase: number;
  twinkle: number;
}

interface ChristmasWipeIntroProps {
  onClose: () => void;
  reducedMotion?: boolean;
}

function createFrostGrainCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  if (!g) return c;
  const imgData = g.createImageData(c.width, c.height);
  const data = imgData.data;
  for (let i = 0; i < data.length; i += 4) {
    const n = 224 + Math.floor(Math.random() * 31);
    data[i] = n;
    data[i + 1] = Math.min(255, n + 2);
    data[i + 2] = Math.min(255, n + 2);
    data[i + 3] = 8 + Math.floor(Math.random() * 24);
  }
  g.putImageData(imgData, 0, 0);
  g.strokeStyle = 'rgba(255, 248, 236, 0.14)';
  g.lineWidth = 0.7;
  for (let i = 0; i < 16; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const len = 18 + Math.random() * 52;
    const ang = Math.random() * Math.PI;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    g.stroke();
  }
  return c;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export const ChristmasWipeIntro: React.FC<ChristmasWipeIntroProps> = ({
  onClose,
  reducedMotion = false,
}) => {
  const [phase, setPhase] = useState<IntroPhase>('entry');
  const [wipePercent, setWipePercent] = useState(0);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState<boolean>(
    typeof document !== 'undefined' && Boolean(document.fullscreenElement)
  );
  const [fadeOutReduced, setFadeOutReduced] = useState(false);

  const frostCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const livingCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dissolveBaseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dissolveParticleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const frostGrainRef = useRef<HTMLCanvasElement | null>(null);
  const sceneImagesRef = useRef<Record<string, HTMLImageElement>>({});
  const wipedGridRef = useRef<Uint8Array>(new Uint8Array(GRID_COLS * GRID_ROWS));
  const wipedCountRef = useRef(0);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const wipeDoneRef = useRef(false);
  const phaseRef = useRef<IntroPhase>(phase);
  phaseRef.current = phase;
  const dissolveStartedRef = useRef(false);
  const revealTimerRef = useRef<number | null>(null);
  const autoDissolveTimerRef = useRef<number | null>(null);
  const activeScene = CHRISTMAS_SCENES[0];

  const pointerTargetRef = useRef({ x: 0, y: 0 });
  const pointerSmoothRef = useRef({ x: 0, y: 0 });
  const sparkQueueRef = useRef<SparkParticle[]>([]);
  const stageImgWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onFsChange = () => {
      setIsNativeFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      if (revealTimerRef.current !== null) window.clearTimeout(revealTimerRef.current);
      if (autoDissolveTimerRef.current !== null) window.clearTimeout(autoDissolveTimerRef.current);
    };
  }, []);

  // Preload Christmas artwork assets
  useEffect(() => {
    CHRISTMAS_SCENES.forEach((scene) => {
      const img = new Image();
      img.decoding = 'async';
      img.src = scene.image;
      img.onload = () => {
        sceneImagesRef.current[scene.id] = img;
        if (phaseRef.current === 'wipe' && scene.id === activeScene.id) {
          paintFrostLayer();
        }
      };
      if (img.complete && img.naturalWidth > 0) {
        sceneImagesRef.current[scene.id] = img;
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Paint real frosted-glass layer using blurred snapshot of active photo + icy grain
  const paintFrostLayer = useCallback(() => {
    const canvas = frostCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, width, height);

    const img = sceneImagesRef.current[activeScene.id];
    if (img && img.naturalWidth > 0) {
      ctx.save();
      if ('filter' in ctx) {
        ctx.filter = 'blur(26px) brightness(0.92) saturate(0.88)';
      }
      const pad = 48;
      const scale = Math.max((width + pad * 2) / img.naturalWidth, (height + pad * 2) / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      ctx.drawImage(img, (width - dw) / 2, (height - dh) / 2, dw, dh);
      ctx.restore();
    } else {
      const bg = ctx.createLinearGradient(0, 0, width, height);
      bg.addColorStop(0, '#2a1512');
      bg.addColorStop(0.5, '#3b1c17');
      bg.addColorStop(1, '#1c0c0a');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);
    }

    // Translucent warm-winter frosted condensation veil
    const veil = ctx.createRadialGradient(
      width * 0.5,
      height * 0.45,
      Math.min(width, height) * 0.12,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.78
    );
    veil.addColorStop(0, 'rgba(244, 236, 228, 0.50)');
    veil.addColorStop(0.65, 'rgba(232, 222, 214, 0.62)');
    veil.addColorStop(1, 'rgba(212, 200, 194, 0.76)');
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, width, height);

    const sheen = ctx.createLinearGradient(0, 0, width, height);
    sheen.addColorStop(0, 'rgba(255, 248, 238, 0.22)');
    sheen.addColorStop(0.32, 'rgba(255, 255, 255, 0.04)');
    sheen.addColorStop(0.58, 'rgba(255, 244, 224, 0.12)');
    sheen.addColorStop(1, 'rgba(240, 232, 225, 0.08)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, width, height);

    if (!frostGrainRef.current) {
      frostGrainRef.current = createFrostGrainCanvas();
    }
    const pattern = ctx.createPattern(frostGrainRef.current, 'repeat');
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, width, height);
    }

    const corners = [
      [0, 0],
      [width, 0],
      [0, height],
      [width, height],
    ];
    for (const [cx, cy] of corners) {
      const r = Math.min(width, height) * 0.42;
      const cg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      cg.addColorStop(0, 'rgba(252, 245, 236, 0.36)');
      cg.addColorStop(1, 'rgba(252, 245, 236, 0)');
      ctx.fillStyle = cg;
      ctx.fillRect(0, 0, width, height);
    }
  }, [activeScene.id]);

  useEffect(() => {
    if (phase !== 'wipe') return;
    wipedGridRef.current.fill(0);
    wipedCountRef.current = 0;
    wipeDoneRef.current = false;
    setWipePercent(0);
    paintFrostLayer();

    const onResize = () => {
      if (phaseRef.current === 'wipe') {
        wipedGridRef.current.fill(0);
        wipedCountRef.current = 0;
        setWipePercent(0);
        paintFrostLayer();
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [phase, paintFrostLayer]);

  const handleExitWithDissolve = useCallback(() => {
    if (revealTimerRef.current !== null) {
      window.clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
    if (autoDissolveTimerRef.current !== null) {
      window.clearTimeout(autoDissolveTimerRef.current);
      autoDissolveTimerRef.current = null;
    }
    if (phaseRef.current === 'entry') {
      setFadeOutReduced(true);
      window.setTimeout(() => onClose(), 340);
      return;
    }
    if (reducedMotion) {
      setFadeOutReduced(true);
      window.setTimeout(() => onClose(), 380);
      return;
    }
    if (phaseRef.current === 'dissolving') return;
    dissolveStartedRef.current = false;
    setPhase('dissolving');
  }, [onClose, reducedMotion]);

  // Trigger auto-dissolve exactly 2 seconds after the frosted glass has vanished
  useEffect(() => {
    if (phase !== 'revealed') return;
    if (autoDissolveTimerRef.current !== null) {
      window.clearTimeout(autoDissolveTimerRef.current);
    }
    autoDissolveTimerRef.current = window.setTimeout(() => {
      autoDissolveTimerRef.current = null;
      handleExitWithDissolve();
    }, REVEAL_HOLD_MS);

    return () => {
      if (autoDissolveTimerRef.current !== null) {
        window.clearTimeout(autoDissolveTimerRef.current);
        autoDissolveTimerRef.current = null;
      }
    };
  }, [phase, handleExitWithDissolve]);

  const triggerAutoReveal = useCallback(() => {
    if (wipeDoneRef.current) return;
    wipeDoneRef.current = true;
    setWipePercent(100);
    setPhase('revealing');

    const w = window.innerWidth;
    const h = window.innerHeight;
    for (let i = 0; i < 46; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 20 + Math.random() * 72;
      sparkQueueRef.current.push({
        x: w * (0.2 + Math.random() * 0.6),
        y: h * (0.2 + Math.random() * 0.6),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 12,
        r: 1.5 + Math.random() * 3.2,
        life: 0,
        maxLife: 1.1 + Math.random() * 1.2,
        warm: Math.random() < 0.55,
      });
    }

    if (revealTimerRef.current !== null) window.clearTimeout(revealTimerRef.current);
    revealTimerRef.current = window.setTimeout(() => {
      revealTimerRef.current = null;
      if (phaseRef.current === 'revealing') {
        setPhase('revealed');
      }
    }, 900);
  }, []);

  const markWipedArea = useCallback(
    (x: number, y: number, radius: number) => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const grid = wipedGridRef.current;

      const minCol = Math.max(0, Math.floor(((x - radius * 0.78) / w) * GRID_COLS));
      const maxCol = Math.min(GRID_COLS - 1, Math.ceil(((x + radius * 0.78) / w) * GRID_COLS));
      const minRow = Math.max(0, Math.floor(((y - radius * 0.78) / h) * GRID_ROWS));
      const maxRow = Math.min(GRID_ROWS - 1, Math.ceil(((y + radius * 0.78) / h) * GRID_ROWS));

      const rSq = (radius * 0.82) ** 2;
      for (let row = minRow; row <= maxRow; row++) {
        const cy = ((row + 0.5) / GRID_ROWS) * h;
        for (let col = minCol; col <= maxCol; col++) {
          const idx = row * GRID_COLS + col;
          if (grid[idx] === 1) continue;
          const cx = ((col + 0.5) / GRID_COLS) * w;
          const dx = cx - x;
          const dy = cy - y;
          if (dx * dx + dy * dy <= rSq) {
            grid[idx] = 1;
            wipedCountRef.current += 1;
          }
        }
      }

      const ratio = wipedCountRef.current / (GRID_COLS * GRID_ROWS);
      setWipePercent(Math.min(100, Math.round(ratio * 100)));
      if (ratio >= WIPE_THRESHOLD) {
        triggerAutoReveal();
      }
    },
    [triggerAutoReveal]
  );

  const eraseFrostAt = useCallback(
    (x: number, y: number) => {
      const canvas = frostCanvasRef.current;
      if (!canvas || wipeDoneRef.current) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const brushRadius = Math.max(66, Math.min(120, Math.min(window.innerWidth, window.innerHeight) * 0.125));
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';

      const prev = lastPointRef.current;
      const steps = prev
        ? Math.max(1, Math.ceil(Math.hypot(x - prev.x, y - prev.y) / (brushRadius * 0.24)))
        : 1;

      for (let s = 1; s <= steps; s++) {
        const t = prev ? s / steps : 1;
        const px = prev ? prev.x + (x - prev.x) * t : x;
        const py = prev ? prev.y + (y - prev.y) * t : y;

        const grad = ctx.createRadialGradient(px, py, brushRadius * 0.18, px, py, brushRadius);
        grad.addColorStop(0, 'rgba(0, 0, 0, 1)');
        grad.addColorStop(0.58, 'rgba(0, 0, 0, 0.92)');
        grad.addColorStop(0.84, 'rgba(0, 0, 0, 0.42)');
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, brushRadius, 0, Math.PI * 2);
        ctx.fill();

        markWipedArea(px, py, brushRadius);
      }

      ctx.restore();
      lastPointRef.current = { x, y };

      if (!reducedMotion && sparkQueueRef.current.length < 180) {
        for (let i = 0; i < 3; i++) {
          sparkQueueRef.current.push({
            x: x + (Math.random() - 0.5) * 44,
            y: y + (Math.random() - 0.5) * 44,
            vx: (Math.random() - 0.5) * 28,
            vy: -14 - Math.random() * 26,
            r: 1.2 + Math.random() * 2.4,
            life: 0,
            maxLife: 0.65 + Math.random() * 0.55,
            warm: Math.random() < 0.42,
          });
        }
      }
    },
    [markWipedArea, reducedMotion]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (phase !== 'wipe' || wipeDoneRef.current) return;
    isDrawingRef.current = true;
    lastPointRef.current = null;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    eraseFrostAt(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    pointerTargetRef.current = {
      x: (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2,
      y: (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2,
    };

    if (phase === 'wipe' && isDrawingRef.current) {
      eraseFrostAt(e.clientX, e.clientY);
    } else if (phase === 'revealed' && !reducedMotion && Math.random() < 0.55) {
      if (sparkQueueRef.current.length < 160) {
        sparkQueueRef.current.push({
          x: e.clientX + (Math.random() - 0.5) * 18,
          y: e.clientY + (Math.random() - 0.5) * 18,
          vx: (Math.random() - 0.5) * 16,
          vy: -10 - Math.random() * 18,
          r: 1 + Math.random() * 2,
          life: 0,
          maxLife: 0.8 + Math.random() * 0.5,
          warm: Math.random() < 0.55,
        });
      }
    }
  };

  const handlePointerUp = () => {
    isDrawingRef.current = false;
    lastPointRef.current = null;
  };

  // Real-time 60fps living winter atmosphere canvas (3-layer snowfall, breathing warm lights, running snowman snow-kick spray)
  useEffect(() => {
    if (phase === 'entry' || phase === 'dissolving') return;
    const canvas = livingCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let width = window.innerWidth;
    let height = window.innerHeight;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const makeSnow = (scatterY: boolean): SnowParticle => {
      const rRoll = Math.random();
      const depth = rRoll < 0.58 ? 0 : rRoll < 0.88 ? 1 : 2;
      return {
        x: Math.random() * (width + 60) - 30,
        y: scatterY ? Math.random() * height : -18 - Math.random() * 50,
        r:
          depth === 0
            ? 0.9 + Math.random() * 1.3
            : depth === 1
            ? 1.8 + Math.random() * 2.1
            : 4.0 + Math.random() * 4.5,
        vx: depth === 0 ? 8 + Math.random() * 10 : depth === 1 ? 18 + Math.random() * 20 : 28 + Math.random() * 22,
        vy: depth === 0 ? 18 + Math.random() * 22 : depth === 1 ? 36 + Math.random() * 34 : 52 + Math.random() * 40,
        depth,
        phase: Math.random() * Math.PI * 2,
        alpha: depth === 0 ? 0.35 + Math.random() * 0.25 : depth === 1 ? 0.55 + Math.random() * 0.3 : 0.22 + Math.random() * 0.18,
      };
    };

    const snowCount = reducedMotion ? 28 : 92;
    const snowflakes: SnowParticle[] = Array.from({ length: snowCount }, () =>
      makeSnow(true)
    );
    const kickParticles: SparkParticle[] = [];

    let rafId = 0;
    let lastTs = performance.now();
    let elapsed = 0;

    const tick = (now: number) => {
      const dt = Math.min((now - lastTs) / 1000, 0.05);
      lastTs = now;
      elapsed += dt;

      const sm = pointerSmoothRef.current;
      const tg = pointerTargetRef.current;
      sm.x += (tg.x - sm.x) * Math.min(1, dt * 3.2);
      sm.y += (tg.y - sm.y) * Math.min(1, dt * 3.2);

      // Gentle smooth cinema glide across the running snowman meadow (zero shaking)
      const imgWrap = stageImgWrapRef.current;
      if (imgWrap && !reducedMotion) {
        const driftX = Math.sin(elapsed * 0.32) * 24 - sm.x * 16;
        const driftY = Math.cos(elapsed * 0.22) * 7 - sm.y * 10;
        const breatheScale = 1.078 + Math.sin(elapsed * 0.26) * 0.016;
        imgWrap.style.transform = `translate3d(${driftX.toFixed(2)}px, ${driftY.toFixed(2)}px, 0) scale(${breatheScale.toFixed(4)})`;
      }

      ctx.clearRect(0, 0, width, height);

      // Soft breathing golden fairy-light & cabin window halos
      for (const glow of activeScene.glows) {
        const pulse = reducedMotion
          ? 0.65
          : 0.56 + 0.44 * Math.sin(elapsed * glow.speed + glow.x * 8);
        const gx = glow.x * width - sm.x * 10;
        const gy = glow.y * height - sm.y * 7;
        const gr = glow.r * Math.min(width, height) * (0.94 + pulse * 0.12);
        const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
        grad.addColorStop(0, `rgba(${glow.color}, ${(0.22 * pulse).toFixed(3)})`);
        grad.addColorStop(0.5, `rgba(${glow.color}, ${(0.08 * pulse).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${glow.color}, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(gx, gy, gr, 0, Math.PI * 2);
        ctx.fill();
      }

      // Real-time sparkling snow-kick spray trailing smoothly behind the running snowman
      if (activeScene.kickTrail && !reducedMotion) {
        if (Math.random() < 0.78 && kickParticles.length < 60) {
          kickParticles.push({
            x: width * activeScene.kickTrail.x + (Math.random() - 0.5) * 34 - sm.x * 12,
            y: height * activeScene.kickTrail.y + (Math.random() - 0.5) * 26 - sm.y * 8,
            vx: -52 - Math.random() * 72,
            vy: -18 - Math.random() * 46,
            r: 1.2 + Math.random() * 2.8,
            life: 0,
            maxLife: 0.85 + Math.random() * 0.85,
            warm: Math.random() < 0.28,
          });
        }
        for (let i = kickParticles.length - 1; i >= 0; i--) {
          const p = kickParticles[i];
          p.life += dt;
          if (p.life >= p.maxLife) {
            kickParticles.splice(i, 1);
            continue;
          }
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.vy += 28 * dt;
          const fade = Math.sin((p.life / p.maxLife) * Math.PI);
          ctx.fillStyle = p.warm
            ? `rgba(252, 224, 152, ${(fade * 0.7).toFixed(3)})`
            : `rgba(246, 250, 252, ${(fade * 0.75).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * (0.65 + fade * 0.5), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Multi-depth curved parallax snowfall
      for (let i = 0; i < snowflakes.length; i++) {
        const f = snowflakes[i];
        if (!reducedMotion) {
          const windWave = Math.sin(elapsed * 0.52 + f.phase) * (12 + f.depth * 10);
          f.x += (f.vx * 1.05 + windWave) * dt;
          f.y += f.vy * dt;
          if (f.y > height + 24 || f.x > width + 40 || f.x < -40) {
            const reset = makeSnow(false);
            if (Math.random() < 0.35) {
              reset.x = -16;
              reset.y = Math.random() * height * 0.8;
            }
            snowflakes[i] = reset;
            continue;
          }
        }

        if (f.depth === 2) {
          const bg = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r);
          bg.addColorStop(0, `rgba(255, 250, 240, ${f.alpha})`);
          bg.addColorStop(0.55, `rgba(244, 238, 228, ${f.alpha * 0.42})`);
          bg.addColorStop(1, 'rgba(244, 238, 228, 0)');
          ctx.fillStyle = bg;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = `rgba(248, 246, 242, ${f.alpha})`;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Interactive wipe / cursor sparkles
      const sparks = sparkQueueRef.current;
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.life += dt;
        if (s.life >= s.maxLife) {
          sparks.splice(i, 1);
          continue;
        }
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.vx *= 0.985;
        s.vy *= 0.985;
        const progress = s.life / s.maxLife;
        const alpha = Math.sin(progress * Math.PI) * 0.92;
        const r = s.r * (0.7 + (1 - progress) * 0.6);
        const sg = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, r * 2.6);
        if (s.warm) {
          sg.addColorStop(0, `rgba(252, 222, 148, ${alpha})`);
          sg.addColorStop(1, 'rgba(252, 222, 148, 0)');
        } else {
          sg.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
          sg.addColorStop(1, 'rgba(242, 238, 230, 0)');
        }
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(s.x, s.y, r * 2.6, 0, Math.PI * 2);
        ctx.fill();
      }

      rafId = window.requestAnimationFrame(tick);
    };

    window.addEventListener('resize', resize);
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [phase, reducedMotion, activeScene]);

  // Luxury Top-Right → Bottom-Left Diagonal Particle Dissolve into Main Player
  useEffect(() => {
    if (phase !== 'dissolving') return;
    if (dissolveStartedRef.current) return;
    dissolveStartedRef.current = true;

    const baseCanvas = dissolveBaseCanvasRef.current;
    const partCanvas = dissolveParticleCanvasRef.current;
    if (!baseCanvas || !partCanvas) {
      onClose();
      return;
    }

    const baseCtx = baseCanvas.getContext('2d');
    const partCtx = partCanvas.getContext('2d');
    if (!baseCtx || !partCtx) {
      onClose();
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const width = window.innerWidth;
    const height = window.innerHeight;
    baseCanvas.width = Math.max(1, Math.floor(width * dpr));
    baseCanvas.height = Math.max(1, Math.floor(height * dpr));
    baseCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    partCanvas.width = Math.max(1, Math.floor(width * dpr));
    partCanvas.height = Math.max(1, Math.floor(height * dpr));
    partCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const img = sceneImagesRef.current[activeScene.id];
    const snapshot = document.createElement('canvas');
    snapshot.width = Math.max(1, Math.floor(width));
    snapshot.height = Math.max(1, Math.floor(height));
    const snapCtx = snapshot.getContext('2d');

    if (snapCtx) {
      if (img && img.naturalWidth > 0) {
        const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight) * 1.078;
        const dw = img.naturalWidth * scale;
        const dh = img.naturalHeight * scale;
        snapCtx.drawImage(img, (width - dw) / 2, (height - dh) / 2, dw, dh);
      } else {
        const g = snapCtx.createLinearGradient(width, 0, 0, height);
        g.addColorStop(0, '#3a1816');
        g.addColorStop(0.5, '#24100d');
        g.addColorStop(1, '#120706');
        snapCtx.fillStyle = g;
        snapCtx.fillRect(0, 0, width, height);
      }
    }

    // Downsample snapshot to seed rich scene-colored + champagne-gold + diamond-frost + crimson particles
    const sampleCols = Math.min(72, Math.max(42, Math.floor(width / 20)));
    const sampleRows = Math.min(44, Math.max(26, Math.floor(height / 20)));
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = sampleCols;
    sampleCanvas.height = sampleRows;
    const sampleCtx = sampleCanvas.getContext('2d');
    let pixels: Uint8ClampedArray | null = null;
    if (sampleCtx) {
      sampleCtx.drawImage(snapshot, 0, 0, sampleCols, sampleRows);
      try {
        pixels = sampleCtx.getImageData(0, 0, sampleCols, sampleRows).data;
      } catch {
        pixels = null;
      }
    }

    const particles: DissolveParticle[] = [];
    const cellW = width / sampleCols;
    const cellH = height / sampleRows;

    for (let row = 0; row < sampleRows; row++) {
      for (let col = 0; col < sampleCols; col++) {
        if (Math.random() > 0.78) continue;

        const baseX = (col + Math.random()) * cellW;
        const baseY = (row + Math.random()) * cellH;
        const nx = baseX / Math.max(1, width);
        const ny = baseY / Math.max(1, height);

        // 0.0 at top-right (1,0) -> 1.0 at bottom-left (0,1)
        const rawDiag = (1 - nx + ny) * 0.5;
        const jitter = (Math.random() - 0.5) * 0.14;
        const diag = Math.max(0, Math.min(1, rawDiag + jitter));

        let pr = 230;
        let pg = 181;
        let pb = 98;
        if (pixels) {
          const i = (row * sampleCols + col) * 4;
          pr = pixels[i];
          pg = pixels[i + 1];
          pb = pixels[i + 2];
        }

        const roll = Math.random();
        let kind: DissolveParticle['kind'] = 'photo';
        let r = pr;
        let g = pg;
        let b = pb;
        let size = 1.8 + Math.random() * 2.8;

        if (roll < 0.38) {
          kind = 'gold';
          r = 244 + Math.floor(Math.random() * 11);
          g = 198 + Math.floor(Math.random() * 34);
          b = 112 + Math.floor(Math.random() * 44);
          size = 1.6 + Math.random() * 3.2;
        } else if (roll < 0.56) {
          kind = 'frost';
          r = 246 + Math.floor(Math.random() * 9);
          g = 244 + Math.floor(Math.random() * 11);
          b = 240 + Math.floor(Math.random() * 15);
          size = 1.4 + Math.random() * 2.6;
        } else if (roll < 0.67) {
          kind = 'crimson';
          r = 216 + Math.floor(Math.random() * 28);
          g = 68 + Math.floor(Math.random() * 34);
          b = 76 + Math.floor(Math.random() * 32);
          size = 1.7 + Math.random() * 2.6;
        }

        // Sweep gracefully downward-left with subtle wind curl
        const speedMag = 80 + Math.random() * 195;
        const angle = (126 + Math.random() * 46) * (Math.PI / 180);

        particles.push({
          x: baseX,
          y: baseY,
          vx: Math.cos(angle) * speedMag,
          vy: Math.sin(angle) * speedMag - Math.random() * 26,
          ax: -42 - Math.random() * 68,
          ay: 26 + Math.random() * 68,
          diag,
          size,
          r,
          g,
          b,
          kind,
          life: 0,
          maxLife: 0.78 + Math.random() * 0.94,
          active: false,
          swirlFreq: 2.2 + Math.random() * 3.8,
          swirlAmp: 12 + Math.random() * 30,
          phase: Math.random() * Math.PI * 2,
          twinkle: 0.72 + Math.random() * 0.28,
        });
      }
    }

    const sweepDuration = 1.85;
    const totalDuration = 2.68;
    let elapsed = 0;
    let lastTs = performance.now();
    let rafId = 0;

    const maxProj = width + height;
    const edgeFeather = Math.max(150, Math.min(width, height) * 0.34);
    const dirLen = Math.hypot(width, height);
    const ux = -width / dirLen;
    const uy = height / dirLen;

    const tick = (now: number) => {
      const dt = Math.min((now - lastTs) / 1000, 0.05);
      lastTs = now;
      elapsed += dt;

      const waveLinear = Math.min(1, elapsed / sweepDuration);
      const waveProg = easeInOutCubic(waveLinear);
      const waveDist = -edgeFeather + waveProg * (maxProj + edgeFeather * 2);
      const frontPos = waveDist * (dirLen / maxProj);

      const gStartX = width + ux * (frontPos - edgeFeather * 0.55);
      const gStartY = uy * (frontPos - edgeFeather * 0.55);
      const gEndX = width + ux * (frontPos + edgeFeather * 0.85);
      const gEndY = uy * (frontPos + edgeFeather * 0.85);

      baseCtx.clearRect(0, 0, width, height);
      if (waveLinear < 1) {
        baseCtx.save();
        baseCtx.globalCompositeOperation = 'source-over';
        baseCtx.drawImage(snapshot, 0, 0, width, height);

        baseCtx.globalCompositeOperation = 'destination-out';
        const maskGrad = baseCtx.createLinearGradient(gStartX, gStartY, gEndX, gEndY);
        maskGrad.addColorStop(0, 'rgba(0,0,0,1)');
        maskGrad.addColorStop(0.5, 'rgba(0,0,0,0.82)');
        maskGrad.addColorStop(0.82, 'rgba(0,0,0,0.22)');
        maskGrad.addColorStop(1, 'rgba(0,0,0,0)');
        baseCtx.fillStyle = maskGrad;
        baseCtx.fillRect(0, 0, width, height);
        baseCtx.restore();

        // Narrow warm candlelight-gold light ribbon strictly along the advancing dissolve edge
        baseCtx.save();
        const edgeGrad = baseCtx.createLinearGradient(gStartX, gStartY, gEndX, gEndY);
        edgeGrad.addColorStop(0, 'rgba(246, 206, 128, 0)');
        edgeGrad.addColorStop(0.46, 'rgba(246, 206, 128, 0.24)');
        edgeGrad.addColorStop(0.68, 'rgba(255, 245, 218, 0.36)');
        edgeGrad.addColorStop(0.84, 'rgba(216, 78, 86, 0.14)');
        edgeGrad.addColorStop(1, 'rgba(246, 206, 128, 0)');
        baseCtx.globalCompositeOperation = 'screen';
        baseCtx.fillStyle = edgeGrad;
        baseCtx.fillRect(0, 0, width, height);
        baseCtx.restore();
      }

      partCtx.clearRect(0, 0, width, height);
      const triggerDiag = waveProg * 1.16 - 0.04;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (!p.active) {
          if (p.diag <= triggerDiag) p.active = true;
          else continue;
        }

        p.life += dt;
        if (p.life >= p.maxLife) continue;

        p.vx += p.ax * dt;
        p.vy += p.ay * dt;
        const swirl = Math.sin(p.life * p.swirlFreq + p.phase) * p.swirlAmp * dt;
        p.x += p.vx * dt + swirl * 0.7;
        p.y += p.vy * dt - swirl * 0.4;

        const lifeRatio = p.life / p.maxLife;
        const fade =
          lifeRatio < 0.12
            ? lifeRatio / 0.12
            : Math.pow(1 - (lifeRatio - 0.12) / 0.88, 1.45);
        const flicker = 0.72 + 0.28 * Math.sin(elapsed * 14 + p.phase);
        const alpha = fade * flicker * p.twinkle;
        const curSize = p.size * (0.45 + 0.85 * (1 - lifeRatio * 0.55));

        if (p.kind === 'gold' || p.kind === 'frost' || p.kind === 'crimson') {
          const haloR = curSize * (p.kind === 'gold' ? 3.3 : 2.6);
          const grad = partCtx.createRadialGradient(p.x, p.y, 0, p.x, p.y, haloR);
          grad.addColorStop(0, `rgba(${p.r}, ${p.g}, ${p.b}, ${alpha.toFixed(3)})`);
          grad.addColorStop(0.42, `rgba(${p.r}, ${p.g}, ${p.b}, ${(alpha * 0.42).toFixed(3)})`);
          grad.addColorStop(1, `rgba(${p.r}, ${p.g}, ${p.b}, 0)`);
          partCtx.fillStyle = grad;
          partCtx.beginPath();
          partCtx.arc(p.x, p.y, haloR, 0, Math.PI * 2);
          partCtx.fill();

          if (p.kind === 'gold' && curSize > 2.1) {
            partCtx.fillStyle = `rgba(255, 250, 232, ${(alpha * 0.9).toFixed(3)})`;
            partCtx.beginPath();
            partCtx.arc(p.x, p.y, curSize * 0.42, 0, Math.PI * 2);
            partCtx.fill();
          }
        } else {
          partCtx.fillStyle = `rgba(${p.r}, ${p.g}, ${p.b}, ${(alpha * 0.92).toFixed(3)})`;
          partCtx.beginPath();
          partCtx.arc(p.x, p.y, curSize, 0, Math.PI * 2);
          partCtx.fill();
        }
      }

      if (elapsed >= totalDuration) {
        onClose();
        return;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [phase, onClose, activeScene.id]);

  const handleEnterFullscreenAndStart = () => {
    try {
      const el = document.documentElement;
      if (el.requestFullscreen && !document.fullscreenElement) {
        void el.requestFullscreen().catch(() => {});
      }
    } catch {
      // Safe fallback inside restricted iframes
    }
    setPhase('wipe');
  };

  const handleToggleFullscreen = () => {
    try {
      if (document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {});
      } else {
        void document.documentElement.requestFullscreen?.().catch(() => {});
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && phaseRef.current !== 'dissolving') {
        handleExitWithDissolve();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleExitWithDissolve]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="圣诞全屏画境体验"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className={`fixed inset-0 z-[100] overflow-hidden select-none transition-opacity duration-350 ${
        phase === 'dissolving' ? 'bg-transparent pointer-events-none' : 'bg-[#120806]'
      } ${fadeOutReduced ? 'opacity-0 pointer-events-none' : 'opacity-100'} ${
        phase === 'wipe' ? 'touch-none cursor-crosshair' : ''
      }`}
    >
      {/* Entry Gate — Warm timber candlelight frosted invitation */}
      {phase === 'entry' && (
        <div className="relative w-full h-full flex items-center justify-center p-6">
          <img
            src={snowmanMeadowImg}
            alt="圣诞冬日雪人草坪"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-42"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(ellipse 80% 70% at 50% 42%, rgba(92, 30, 32, 0.34) 0%, rgba(18, 8, 6, 0.90) 100%)',
            }}
          />

          <div className="relative z-10 max-w-lg w-full rounded-3xl border border-[#e6b562]/30 bg-[#1c0c0a]/76 backdrop-blur-2xl px-8 py-10 sm:px-11 sm:py-12 text-center shadow-[0_32px_90px_rgba(0,0,0,0.68)]">
            <div className="inline-flex items-center justify-center gap-2 text-xs tracking-[0.14em] text-[#f0cf8c]/92 mb-5">
              <Snowflake className="w-3.5 h-3.5 text-[#e6b562]" />
              <span>12 月 25 日 · 圣诞限定画境</span>
            </div>

            <h1 className="font-serif-editorial text-3xl sm:text-4xl font-semibold text-[#fbf3e4] leading-tight [text-wrap:balance]">
              轻启冬夜，擦亮霜窗
            </h1>

            <p className="mt-4 text-sm text-[#e8dcd0]/80 leading-relaxed max-w-sm mx-auto">
              进入全屏后，用鼠标或指尖拂去毛玻璃霜雾；达 80% 自动散尽，纯净展示雪人奔跑画境 2 秒后化作粒子消散进入播放器。
            </p>

            <div className="mt-8 flex flex-col items-center gap-3.5">
              <button
                type="button"
                onClick={handleEnterFullscreenAndStart}
                className="min-h-[48px] px-7 py-3 rounded-2xl text-sm font-semibold text-[#201106] flex items-center justify-center gap-2.5 shadow-[0_12px_36px_rgba(230,181,98,0.3)] transition-all duration-200 hover:scale-[1.02] active:scale-[0.98] cursor-pointer whitespace-nowrap"
                style={{
                  background:
                    'linear-gradient(135deg, #f6dfa8 0%, #e6b562 55%, #cf9842 100%)',
                }}
              >
                <Maximize2 className="w-4 h-4 shrink-0" />
                <span>进入全屏</span>
              </button>

              <button
                type="button"
                onClick={handleExitWithDissolve}
                className="text-xs text-[#e8dcd0]/62 hover:text-[#fbf3e4] transition-colors py-1.5 cursor-pointer whitespace-nowrap"
              >
                跳过开场，直接进入播放器
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Active Fullscreen Living Christmas Stage & Frosted Wipe Layer */}
      {phase !== 'entry' && phase !== 'dissolving' && (
        <>
          <div
            ref={stageImgWrapRef}
            className="absolute inset-0 will-change-transform"
            style={{ transform: 'translate3d(0, 0, 0) scale(1.078)' }}
          >
            <img
              src={activeScene.image}
              alt={activeScene.caption}
              referrerPolicy="no-referrer"
              draggable={false}
              className="absolute inset-0 w-full h-full object-cover"
            />
          </div>

          <canvas
            ref={livingCanvasRef}
            aria-hidden="true"
            className="absolute inset-0 w-full h-full pointer-events-none"
          />

          {(phase === 'wipe' || phase === 'revealing') && (
            <canvas
              ref={frostCanvasRef}
              className={`absolute inset-0 w-full h-full transition-all duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                phase === 'revealing'
                  ? 'opacity-0 scale-105 blur-md pointer-events-none'
                  : 'opacity-100 scale-100'
              }`}
            />
          )}

          {/* Wipe-Phase Minimal Progress Indicator */}
          {phase === 'wipe' && (
            <>
              <div className="absolute top-6 left-1/2 -translate-x-1/2 z-20 pointer-events-none flex flex-col items-center gap-2 px-4">
                <div className="flex items-center gap-3 text-xs tracking-wide text-[#24120c] font-medium bg-[#fff8ee]/72 backdrop-blur-xl px-4 py-2 rounded-full border border-white/80 shadow-lg">
                  <Snowflake className="w-3.5 h-3.5 text-[#b8323e] shrink-0" />
                  <span className="tabular-nums whitespace-nowrap">
                    霜雾已擦拭 {wipePercent}%
                  </span>
                  <span aria-hidden="true" className="text-[#24120c]/30">
                    ·
                  </span>
                  <span className="whitespace-nowrap text-[#24120c]/75">
                    达 80% 自动散尽
                  </span>
                </div>
                <div className="w-56 h-1 rounded-full bg-white/48 overflow-hidden shadow-sm">
                  <div
                    className="h-full rounded-full transition-all duration-150"
                    style={{
                      width: `${Math.min(100, (wipePercent / 80) * 100)}%`,
                      background: 'linear-gradient(90deg, #c83b46, #e6b562)',
                    }}
                  />
                </div>
              </div>

              <div className="absolute bottom-7 inset-x-0 z-20 flex flex-col sm:flex-row items-center justify-center gap-3 px-4 pointer-events-none">
                <span className="text-xs font-medium text-[#24120c] bg-[#fff8ee]/70 backdrop-blur-xl px-4 py-2 rounded-full border border-white/80 shadow-md whitespace-nowrap">
                  在屏幕上拖动或滑动手指，拂去毛玻璃
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerAutoReveal();
                  }}
                  className="pointer-events-auto text-xs font-medium text-[#24120c] bg-[#fff8ee]/82 hover:bg-white/95 backdrop-blur-xl px-4 py-2 rounded-full border border-white/90 shadow-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  一键散尽
                </button>
              </div>
            </>
          )}

          {/* Subtle Top-Right Fullscreen & Close Controls (zero bottom toolbar on reveal) */}
          <div className="absolute top-5 right-5 z-20 flex items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleToggleFullscreen();
              }}
              title={isNativeFullscreen ? '退出浏览器全屏' : '进入浏览器全屏'}
              aria-label={isNativeFullscreen ? '退出浏览器全屏' : '进入浏览器全屏'}
              className="w-10 h-10 rounded-full bg-[#180a08]/55 hover:bg-[#180a08]/78 backdrop-blur-xl border border-white/15 text-white/85 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              {isNativeFullscreen ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleExitWithDissolve();
              }}
              title="立即粒子消散并进入播放器"
              aria-label="进入播放器"
              className="w-10 h-10 rounded-full bg-[#180a08]/55 hover:bg-[#180a08]/78 backdrop-blur-xl border border-white/15 text-white/85 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </>
      )}

      {/* Luxury Top-Right → Bottom-Left Particle Dissolve Layer (exposes live main player underneath) */}
      {phase === 'dissolving' && (
        <>
          <canvas
            ref={dissolveBaseCanvasRef}
            aria-hidden="true"
            className="absolute inset-0 w-full h-full pointer-events-none"
          />
          <canvas
            ref={dissolveParticleCanvasRef}
            aria-hidden="true"
            className="absolute inset-0 w-full h-full pointer-events-none"
          />
        </>
      )}
    </div>
  );
};
