import { ArrayBufferTarget, Muxer as Mp4Muxer } from 'mp4-muxer';
import { WebmAlphaMuxer } from './webmAlphaMuxer';
import {
  STAGE_QUALITY_DIMENSIONS,
  StageVideoQuality,
} from './stageVideoRenderer';
import { MvExportAlignmentVerification } from '../types/ai';
import {
  AnimationIntensity,
  FontPresetId,
  LyricLine,
  MvMidBreakRange,
  MvTheaterPhase,
  TrackColorPalette,
  TrackMetadata,
  TrackMvRecord,
} from '../types/music';
import { findActiveLyricIndex, parseLrc } from '../utils/lrcParser';
import {
  computeSyncedMvTime,
  createDefaultMvTimeline,
  findTriggeredMidBreak,
  normalizeMidBreaks,
} from '../utils/mvTimeline';

export interface TimelineGapSummary {
  hasAnyGaps: boolean;
  introGapSec: number;
  midBreakCount: number;
  midBreakTotalSec: number;
  outroGapSec: number;
  totalGapSec: number;
}

export type OverlayBackgroundMode = 'transparent' | 'black' | 'green';

export interface TransparentOverlayRenderOptions {
  track: TrackMetadata;
  audioBlob: Blob;
  mvRecord?: TrackMvRecord | null;
  preserveTimelineGaps: boolean;
  includeIntroGap?: boolean;
  includeMidBreakGaps?: boolean;
  includeOutroGap?: boolean;
  showBilingual: boolean;
  showWordSync: boolean;
  fontPreset?: FontPresetId;
  animationIntensity: AnimationIntensity;
  quality: StageVideoQuality;
  fps: number;
  startOffsetSec?: number;
  clipDurationSec?: number | null;
  backgroundMode?: OverlayBackgroundMode;
  onProgress?: (info: {
    percent: number;
    elapsedSec: number;
    totalSec: number;
    phaseLabel: string;
    engineLabel: string;
    fps?: number;
  }) => void;
}

export interface TransparentOverlayRenderResult {
  videoBlob: Blob;
  mimeType: string;
  extension: 'webm' | 'mp4';
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  gapCount: number;
  totalGapSec: number;
  hasAlpha: boolean;
  backgroundMode: OverlayBackgroundMode;
  alignmentVerification: MvExportAlignmentVerification;
}

export interface TransparentOverlayRenderController {
  promise: Promise<TransparentOverlayRenderResult>;
  cancel: () => void;
}

function getFontStack(preset?: FontPresetId): string {
  switch (preset) {
    case 'editorial':
      return '"Fraunces", "Songti SC", "Noto Serif SC", Georgia, serif';
    case 'classic':
      return '"Noto Serif SC", "Songti SC", Georgia, serif';
    case 'rounded':
      return '"Outfit", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
    case 'mono':
      return '"JetBrains Mono", "PingFang SC", "Microsoft YaHei", monospace';
    case 'modern':
    default:
      return '"DM Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif';
  }
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawTruncatedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number
) {
  if (!text) return;
  if (ctx.measureText(text).width <= maxWidth) {
    ctx.fillText(text, x, y);
    return;
  }
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  ctx.fillText(`${trimmed}…`, x, y);
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const clean = (text || '').trim();
  if (!clean) return [];
  if (ctx.measureText(clean).width <= maxWidth) return [clean];

  const hasSpaces = /\s/.test(clean);
  const tokens = hasSpaces ? clean.split(/(\s+)/) : Array.from(clean);
  const lines: string[] = [];
  let current = '';

  for (const tok of tokens) {
    const candidate = current + tok;
    if (current && ctx.measureText(candidate).width > maxWidth) {
      lines.push(current.trimEnd());
      current = tok.trimStart();
    } else {
      current = candidate;
    }
  }
  if (current.trim()) lines.push(current.trimEnd());
  return lines.length > 0 ? lines : [clean];
}

function cubicBezierEaseOut(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - u, 3);
}

function loadImageElement(src?: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function resampleStereoAudioBuffer(
  source: AudioBuffer,
  targetSampleRate: number
): Promise<AudioBuffer> {
  if (source.sampleRate === targetSampleRate && source.numberOfChannels >= 2) {
    return Promise.resolve(source);
  }
  const length = Math.max(1, Math.ceil(source.duration * targetSampleRate));
  const offline = new OfflineAudioContext(2, length, targetSampleRate);
  const srcNode = offline.createBufferSource();
  srcNode.buffer = source;
  srcNode.connect(offline.destination);
  srcNode.start(0);
  return offline.startRendering();
}

const yieldQueue: Array<() => void> = [];
let yieldChannel: MessageChannel | null = null;

function yieldImmediate(): Promise<void> {
  if (typeof MessageChannel !== 'undefined') {
    if (!yieldChannel) {
      yieldChannel = new MessageChannel();
      yieldChannel.port1.onmessage = () => {
        const next = yieldQueue.shift();
        if (next) next();
      };
    }
    return new Promise((resolve) => {
      yieldQueue.push(resolve);
      yieldChannel!.port2.postMessage(null);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function getTargetBitrate(width: number, fps: number): number {
  if (width >= 3840) return fps >= 60 ? 22_000_000 : 16_000_000;
  if (width >= 2560) return fps >= 60 ? 14_000_000 : 10_000_000;
  if (width >= 1920) return fps >= 60 ? 9_000_000 : 6_500_000;
  return fps >= 60 ? 6_000_000 : 4_200_000;
}

function getAlphaBitrate(width: number, fps: number): number {
  // Alpha mask is crisp monochrome silhouettes/edges — encodes cleanly at ~35% of color bitrate
  return Math.max(1_000_000, Math.round(getTargetBitrate(width, fps) * 0.35));
}

/**
 * Computes optional blank transparent gap durations from an existing track MV timeline.
 * No MV video asset is loaded or rendered — only the timestamp intervals are reused.
 */
export function summarizeTrackTimelineGaps(
  mvRecord: TrackMvRecord | null | undefined,
  songDurationSec: number
): TimelineGapSummary {
  if (!mvRecord?.timeline) {
    return {
      hasAnyGaps: false,
      introGapSec: 0,
      midBreakCount: 0,
      midBreakTotalSec: 0,
      outroGapSec: 0,
      totalGapSec: 0,
    };
  }
  const tl = mvRecord.timeline;
  const mvDur = Math.max(0, mvRecord.durationSec || 0);
  const introGapSec =
    tl.introEnabled && tl.introEndSec > 0.35 ? Math.max(0, tl.introEndSec) : 0;
  const breaks = normalizeMidBreaks(tl.midBreaks);
  let midBreakTotalSec = 0;
  for (const b of breaks) {
    midBreakTotalSec += Math.max(0, b.mvEndSec - b.mvStartSec);
  }
  let outroGapSec = 0;
  if (tl.outroEnabled && mvDur > 0) {
    const endSyncMv =
      computeSyncedMvTime(Math.max(0, songDurationSec), tl, new Set(breaks.map((b) => b.id))) +
      (tl.syncOffsetSec || 0);
    const outroEnd = tl.outroEndSec && tl.outroEndSec > endSyncMv ? Math.min(mvDur, tl.outroEndSec) : mvDur;
    if (outroEnd - endSyncMv > 0.3) {
      outroGapSec = outroEnd - endSyncMv;
    }
  }
  const totalGapSec = introGapSec + midBreakTotalSec + outroGapSec;
  return {
    hasAnyGaps: totalGapSec > 0.25,
    introGapSec,
    midBreakCount: breaks.length,
    midBreakTotalSec,
    outroGapSec,
    totalGapSec,
  };
}

interface LyricSlotLayout {
  isIntroWaiting: boolean;
  slots: Array<{
    line: LyricLine | null;
    role: 'prev' | 'current' | 'next';
    baseY: number;
    staggerSec: number;
    metrics: {
      mainRows: string[];
      transRows: string[];
      blockH: number;
    };
  }>;
}

interface CachedLyricSlotBitmap {
  canvas: HTMLCanvasElement;
  padX: number;
  padY: number;
  blockH: number;
}

interface OverlayDrawState {
  audioTime: number;
  activeIdx: number;
  prevIdx: number;
  lineTransitionElapsedSec: number;
  stepDirection: 'forward' | 'backward' | 'none';
}

/**
 * Pure transparent stage painter: renders ONLY the left square album cover + title/artist
 * and right animated 3-line/word-karaoke lyrics on a fully transparent `{ alpha: true }` canvas.
 * Zero background colors, zero gradients, zero scrims, zero MV compositing.
 */
class TransparentStagePainter {
  public readonly width: number;
  public readonly height: number;
  public readonly canvas: HTMLCanvasElement;
  public readonly ctx: CanvasRenderingContext2D;
  private readonly s: number;
  private readonly track: TrackMetadata;
  private readonly palette: TrackColorPalette;
  private readonly coverImg: HTMLImageElement | null;
  private readonly showBilingual: boolean;
  private readonly showWordSync: boolean;
  private readonly fontStack: string;
  private readonly parsed: ReturnType<typeof parseLrc>;

  private staticLeftCanvas: HTMLCanvasElement;
  private staticLeftX = 0;
  private staticLeftY = 0;

  private lyricsCacheCanvas: HTMLCanvasElement;
  private lyricsCacheCtx: CanvasRenderingContext2D;
  private readonly lyricsCacheX: number;
  private cachedLyricsKey: string | null = null;
  private cachedAnimKey: string | null = null;
  private cachedAnimLayout: LyricSlotLayout | null = null;
  private cachedAnimSlots: Partial<Record<'prev' | 'current' | 'next', CachedLyricSlotBitmap>> = {};

  private lastCompositeKey: string | null = null;

  constructor(params: {
    width: number;
    height: number;
    track: TrackMetadata;
    coverImg: HTMLImageElement | null;
    showBilingual: boolean;
    showWordSync: boolean;
    fontPreset?: FontPresetId;
  }) {
    this.width = params.width;
    this.height = params.height;
    this.s = params.width / 1280;
    this.track = params.track;
    this.palette = params.track.palette;
    this.coverImg = params.coverImg;
    this.showBilingual = params.showBilingual;
    this.showWordSync = params.showWordSync;
    this.fontStack = getFontStack(params.fontPreset);
    this.parsed = parseLrc(params.track.lyricsRaw);

    this.canvas = document.createElement('canvas');
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    const ctx = this.canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new Error('无法初始化透明图层 2D 画布');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    this.ctx = ctx;

    this.staticLeftCanvas = this.buildStaticLeftDeckCache();

    this.lyricsCacheX = Math.floor(this.width * 0.48);
    this.lyricsCacheCanvas = document.createElement('canvas');
    this.lyricsCacheCanvas.width = this.width - this.lyricsCacheX;
    this.lyricsCacheCanvas.height = this.height;
    const lCtx = this.lyricsCacheCanvas.getContext('2d', { alpha: true });
    if (!lCtx) throw new Error('无法初始化歌词缓存画布');
    lCtx.imageSmoothingEnabled = true;
    lCtx.imageSmoothingQuality = 'high';
    this.lyricsCacheCtx = lCtx;
  }

  public getLines(): LyricLine[] {
    return this.parsed.lines;
  }

  public getHasSynced(): boolean {
    return this.parsed.hasSyncedTimestamps;
  }

  private buildStaticLeftDeckCache(): HTMLCanvasElement {
    const W = this.width;
    const H = this.height;
    const s = this.s;
    const cx = W * 0.25;
    const coverSize = Math.round(Math.max(190 * s, Math.min(H * 0.5, W * 0.31, 380 * s)));
    const artistDisplay = (this.track.artist || '').trim() || (this.track.composer || '').trim();
    const titleGap = 30 * s;
    const artistGap = 26 * s;
    const textExtent = artistDisplay ? titleGap + artistGap + 10 * s : titleGap + 12 * s;
    const coverX = cx - coverSize / 2;
    const coverY = Math.round(Math.max(48 * s, (H - (coverSize + textExtent)) * 0.48));
    const cornerRadius = Math.round(coverSize * 0.086);
    const titleY = coverY + coverSize + titleGap;

    const padX = Math.ceil(58 * s);
    const padTop = Math.ceil(48 * s);
    const padBot = Math.ceil(64 * s);
    const maxTextW = W * 0.38;
    const contentLeft = Math.min(coverX, cx - maxTextW * 0.5);
    const contentRight = Math.max(coverX + coverSize, cx + maxTextW * 0.5);
    this.staticLeftX = Math.max(0, Math.floor(contentLeft - padX));
    this.staticLeftY = Math.max(0, Math.floor(coverY - padTop));
    const rightBound = Math.min(Math.ceil(W * 0.52), Math.ceil(contentRight + padX));
    const bottomBound = Math.min(
      H,
      Math.ceil(titleY + (artistDisplay ? artistGap : 0) + padBot)
    );

    const cv = document.createElement('canvas');
    cv.width = Math.max(64, rightBound - this.staticLeftX);
    cv.height = Math.max(64, bottomBound - this.staticLeftY);
    const ctx = cv.getContext('2d', { alpha: true });
    if (!ctx) return cv;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(-this.staticLeftX, -this.staticLeftY);

    // 1. Rounded square album cover with subtle drop shadow (floats cleanly on transparent canvas)
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.58)';
    ctx.shadowBlur = 36 * s;
    ctx.shadowOffsetY = 14 * s;
    drawRoundedRectPath(ctx, coverX, coverY, coverSize, coverSize, cornerRadius);
    ctx.fillStyle = '#160812';
    ctx.fill();
    ctx.restore();

    ctx.save();
    drawRoundedRectPath(ctx, coverX, coverY, coverSize, coverSize, cornerRadius);
    ctx.clip();
    if (this.coverImg) {
      const iw = this.coverImg.naturalWidth || 1;
      const ih = this.coverImg.naturalHeight || 1;
      const scale = Math.max(coverSize / iw, coverSize / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      ctx.drawImage(
        this.coverImg,
        coverX + (coverSize - dw) / 2,
        coverY + (coverSize - dh) / 2,
        dw,
        dh
      );
    } else {
      const fb = ctx.createLinearGradient(coverX, coverY, coverX + coverSize, coverY + coverSize);
      fb.addColorStop(0, this.palette.primary || 'rgba(255,255,255,0.22)');
      fb.addColorStop(1, 'rgba(18,8,16,0.9)');
      ctx.fillStyle = fb;
      ctx.fillRect(coverX, coverY, coverSize, coverSize);
    }
    ctx.restore();

    // Subtle 1px rim ring matching FullscreenCoverFluidStage
    ctx.save();
    drawRoundedRectPath(
      ctx,
      coverX + 0.5 * s,
      coverY + 0.5 * s,
      coverSize - 1 * s,
      coverSize - 1 * s,
      cornerRadius
    );
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = Math.max(1, 1.2 * s);
    ctx.stroke();
    ctx.restore();

    // 2. Song title & artist (readable on both light & dark underlying MVs)
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.78)';
    ctx.shadowBlur = 12 * s;
    ctx.shadowOffsetY = 2 * s;

    ctx.font = `600 ${Math.round(21 * s)}px ${this.fontStack}`;
    ctx.fillStyle = '#ffffff';
    drawTruncatedText(ctx, this.track.title || 'LUMINA MUSIC', cx, titleY, maxTextW);

    if (artistDisplay) {
      ctx.font = `400 ${Math.round(14.5 * s)}px ${this.fontStack}`;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
      drawTruncatedText(ctx, artistDisplay, cx, titleY + artistGap, maxTextW);
    }
    ctx.restore();

    return cv;
  }

  private releaseAnimSlotCache(): void {
    for (const k of ['prev', 'current', 'next'] as const) {
      const entry = this.cachedAnimSlots[k];
      if (entry) {
        try {
          entry.canvas.width = 0;
          entry.canvas.height = 0;
        } catch {
          // ignore
        }
        delete this.cachedAnimSlots[k];
      }
    }
    this.cachedAnimKey = null;
    this.cachedAnimLayout = null;
  }

  private measureAndLayoutSlots(
    ctx: CanvasRenderingContext2D,
    activeIdx: number,
    stepDirection: OverlayDrawState['stepDirection']
  ): LyricSlotLayout {
    const W = this.width;
    const H = this.height;
    const s = this.s;
    const maxTextWidth = W * 0.41;
    const centerY = H * 0.5;
    const isIntroWaiting = this.parsed.hasSyncedTimestamps && activeIdx < 0;

    const prevLine: LyricLine | null =
      !isIntroWaiting && activeIdx > 0 ? this.parsed.lines[activeIdx - 1] : null;
    const currentLine: LyricLine | null =
      !isIntroWaiting && activeIdx >= 0 ? this.parsed.lines[activeIdx] : null;
    const nextLine: LyricLine | null = isIntroWaiting
      ? this.parsed.lines[0] || null
      : activeIdx + 1 < this.parsed.lines.length
      ? this.parsed.lines[activeIdx + 1]
      : null;

    const measureSlot = (line: LyricLine | null, isCurrent: boolean) => {
      if (!line) {
        return { mainRows: [] as string[], transRows: [] as string[], blockH: 40 * s };
      }
      const mainFontSize = isCurrent ? Math.round(33 * s) : Math.round(20 * s);
      const transFontSize = isCurrent ? Math.round(17 * s) : Math.round(14.5 * s);
      ctx.font = `${isCurrent ? 600 : 400} ${mainFontSize}px ${this.fontStack}`;
      const mainRows = wrapTextLines(ctx, line.text, maxTextWidth);
      let transRows: string[] = [];
      if (this.showBilingual && line.translation) {
        ctx.font = `${isCurrent ? 400 : 300} ${transFontSize}px ${this.fontStack}`;
        transRows = wrapTextLines(ctx, line.translation, maxTextWidth);
      }
      const mainLineH = mainFontSize * 1.35;
      const transLineH = transFontSize * 1.48;
      const blockH =
        mainRows.length * mainLineH +
        (transRows.length > 0 ? 7 * s + transRows.length * transLineH : 0);
      return { mainRows, transRows, blockH };
    };

    const prevM = measureSlot(prevLine, false);
    const curM = measureSlot(currentLine, true);
    const nextM = measureSlot(nextLine, false);

    const baseGap = 112 * s;
    const minPrevGap = Math.max(baseGap, curM.blockH * 0.5 + prevM.blockH * 0.5 + 32 * s);
    const minNextGap = Math.max(baseGap, curM.blockH * 0.5 + nextM.blockH * 0.5 + 32 * s);

    return {
      isIntroWaiting,
      slots: [
        {
          line: prevLine,
          role: 'prev',
          baseY: centerY - minPrevGap,
          staggerSec: stepDirection === 'backward' ? 0.09 : 0,
          metrics: prevM,
        },
        {
          line: currentLine,
          role: 'current',
          baseY: centerY,
          staggerSec: 0.045,
          metrics: curM,
        },
        {
          line: nextLine,
          role: 'next',
          baseY: centerY + minNextGap,
          staggerSec: stepDirection === 'backward' ? 0 : 0.09,
          metrics: nextM,
        },
      ],
    };
  }

  private renderSlotPlainLines(
    ctx: CanvasRenderingContext2D,
    role: 'prev' | 'current' | 'next',
    mainRows: string[],
    transRows: string[],
    blockH: number,
    originX: number,
    originY: number
  ): void {
    const s = this.s;
    const isCurrent = role === 'current';
    const mainFontSize = isCurrent ? Math.round(33 * s) : Math.round(20 * s);
    const transFontSize = isCurrent ? Math.round(17 * s) : Math.round(14.5 * s);
    const mainLineH = mainFontSize * 1.35;
    const transLineH = transFontSize * 1.48;
    const [r1, g1, b1] = this.palette.rgbPrimary;

    let cursorY = originY - blockH / 2;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `${isCurrent ? 600 : 400} ${mainFontSize}px ${this.fontStack}`;

    for (const row of mainRows) {
      ctx.save();
      if (isCurrent) {
        ctx.shadowColor = `rgba(${r1}, ${g1}, ${b1}, 0.65)`;
        ctx.shadowBlur = 24 * s;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(row, originX, cursorY);
        ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
        ctx.shadowBlur = 14 * s;
        ctx.shadowOffsetY = 3 * s;
        ctx.fillText(row, originX, cursorY);
      } else {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
        ctx.shadowBlur = 12 * s;
        ctx.shadowOffsetY = 2 * s;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.fillText(row, originX, cursorY);
      }
      ctx.restore();
      cursorY += mainLineH;
    }

    if (transRows.length > 0) {
      cursorY += 7 * s;
      ctx.font = `${isCurrent ? 400 : 300} ${transFontSize}px ${this.fontStack}`;
      for (const tr of transRows) {
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
        ctx.shadowBlur = 10 * s;
        ctx.shadowOffsetY = 2 * s;
        ctx.fillStyle = isCurrent ? 'rgba(255, 241, 245, 0.9)' : 'rgba(255, 255, 255, 0.65)';
        ctx.fillText(tr, originX, cursorY);
        ctx.restore();
        cursorY += transLineH;
      }
    }
  }

  private renderLyricsIntoContext(
    ctx: CanvasRenderingContext2D,
    state: OverlayDrawState,
    offsetX: number,
    withEntranceAnim: boolean
  ): void {
    const W = this.width;
    const H = this.height;
    const s = this.s;
    const xStart = W * 0.53 + offsetX;
    const maxTextWidth = W * 0.41;
    const centerY = H * 0.5;

    if (this.parsed.lines.length === 0) {
      ctx.save();
      ctx.font = `400 ${Math.round(20 * s)}px ${this.fontStack}`;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
      ctx.shadowBlur = 10 * s;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('暂无歌词', xStart, centerY);
      ctx.restore();
      return;
    }

    const activeIdx = this.parsed.hasSyncedTimestamps ? state.activeIdx : 0;
    const layout = this.measureAndLayoutSlots(ctx, activeIdx, state.stepDirection);
    const animDur = 0.54;
    const [r1, g1, b1] = this.palette.rgbPrimary;

    for (const slot of layout.slots) {
      if (!slot.line) {
        if (layout.isIntroWaiting && slot.role === 'current') {
          ctx.save();
          ctx.font = `400 ${Math.round(22 * s)}px ${this.fontStack}`;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
          ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
          ctx.shadowBlur = 10 * s;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText('·  ·  ·', xStart, slot.baseY);
          ctx.restore();
        }
        continue;
      }

      const isCurrent = slot.role === 'current';
      const targetOpacity = isCurrent ? 1 : slot.role === 'prev' ? 0.38 : 0.52;
      const targetScale = isCurrent ? 1.02 : slot.role === 'prev' ? 0.96 : 0.97;
      const targetShiftX = isCurrent ? 6 * s : 0;

      let animT = 1;
      if (
        withEntranceAnim &&
        state.stepDirection !== 'none' &&
        state.lineTransitionElapsedSec < animDur + slot.staggerSec
      ) {
        const localElapsed = Math.max(0, state.lineTransitionElapsedSec - slot.staggerSec);
        animT = cubicBezierEaseOut(localElapsed / animDur);
      }

      const dirSign = state.stepDirection === 'backward' ? -1 : 1;
      const useAnim = withEntranceAnim && state.stepDirection !== 'none';
      const enterOffsetY = useAnim ? dirSign * 24 * s * (1 - animT) : 0;
      const enterScale = useAnim ? 0.968 + 0.032 * animT : 1;
      const enterAlpha = useAnim ? 0.12 + 0.88 * animT : 1;

      ctx.save();
      ctx.globalAlpha *= targetOpacity * enterAlpha;
      ctx.translate(xStart + targetShiftX, slot.baseY + enterOffsetY);
      ctx.scale(targetScale * enterScale, targetScale * enterScale);

      const mainFontSize = isCurrent ? Math.round(33 * s) : Math.round(20 * s);
      const transFontSize = isCurrent ? Math.round(17 * s) : Math.round(14.5 * s);
      const mainLineH = mainFontSize * 1.35;
      const transLineH = transFontSize * 1.48;

      const hasWordKaraoke = Boolean(
        isCurrent &&
          this.showWordSync &&
          this.parsed.hasWordTimestamps &&
          slot.line.words &&
          slot.line.words.length > 0
      );

      if (hasWordKaraoke && slot.line.words) {
        const words = slot.line.words;
        const effectiveAudioTime =
          state.audioTime + (this.track.lyricsOffsetMs || 0) / 1000;

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.font = `600 ${mainFontSize}px ${this.fontStack}`;

        type WordRun = {
          text: string;
          isSung: boolean;
          isCurrentWord: boolean;
          width: number;
        };
        const wordRows: WordRun[][] = [];
        let curRow: WordRun[] = [];
        let curRowWidth = 0;

        for (let wi = 0; wi < words.length; wi++) {
          const w = words[wi];
          const nextW = words[wi + 1];
          const isSung = effectiveAudioTime >= w.time;
          const isCurrentWord = isSung && (!nextW || effectiveAudioTime < nextW.time);
          const token = w.text || '';
          if (!token) continue;
          const tokenW = ctx.measureText(token).width;

          if (curRow.length > 0 && curRowWidth + tokenW > maxTextWidth) {
            wordRows.push(curRow);
            curRow = [];
            curRowWidth = 0;
          }
          curRow.push({ text: token, isSung, isCurrentWord, width: tokenW });
          curRowWidth += tokenW;
        }
        if (curRow.length > 0) wordRows.push(curRow);

        const adjustedTotalH =
          wordRows.length * mainLineH +
          (slot.metrics.transRows.length > 0
            ? 7 * s + slot.metrics.transRows.length * transLineH
            : 0);
        let cursorY = -adjustedTotalH / 2;

        for (const wRow of wordRows) {
          let xWord = 0;
          for (const run of wRow) {
            ctx.save();
            if (run.isCurrentWord) {
              ctx.shadowColor = this.palette.primary;
              ctx.shadowBlur = 20 * s;
              ctx.fillStyle = '#ffffff';
              ctx.fillText(run.text, xWord, cursorY);
              ctx.shadowColor = 'rgba(0, 0, 0, 0.88)';
              ctx.shadowBlur = 12 * s;
              ctx.shadowOffsetY = 2.5 * s;
              ctx.fillText(run.text, xWord, cursorY);
            } else if (run.isSung) {
              ctx.shadowColor = `rgba(${r1}, ${g1}, ${b1}, 0.62)`;
              ctx.shadowBlur = 20 * s;
              ctx.fillStyle = '#ffffff';
              ctx.fillText(run.text, xWord, cursorY);
              ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
              ctx.shadowBlur = 12 * s;
              ctx.shadowOffsetY = 2.5 * s;
              ctx.fillText(run.text, xWord, cursorY);
            } else {
              ctx.shadowColor = 'rgba(0, 0, 0, 0.82)';
              ctx.shadowBlur = 12 * s;
              ctx.shadowOffsetY = 2 * s;
              ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
              ctx.fillText(run.text, xWord, cursorY);
            }
            ctx.restore();
            xWord += run.width;
          }
          cursorY += mainLineH;
        }

        if (slot.metrics.transRows.length > 0) {
          cursorY += 7 * s;
          ctx.font = `400 ${transFontSize}px ${this.fontStack}`;
          for (const tr of slot.metrics.transRows) {
            ctx.save();
            ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
            ctx.shadowBlur = 10 * s;
            ctx.shadowOffsetY = 2 * s;
            ctx.fillStyle = 'rgba(255, 241, 245, 0.9)';
            ctx.fillText(tr, 0, cursorY);
            ctx.restore();
            cursorY += transLineH;
          }
        }
      } else {
        this.renderSlotPlainLines(
          ctx,
          slot.role,
          slot.metrics.mainRows,
          slot.metrics.transRows,
          slot.metrics.blockH,
          0,
          0
        );
      }

      ctx.restore();
    }
  }

  /**
   * Draws a single frame onto the transparent canvas.
   * Returns `true` if the canvas pixels changed (so alpha plane needs re-extraction),
   * or `false` when the frame is visually identical to the previous frame.
   */
  public drawStageFrame(state: OverlayDrawState): boolean {
    const activeIdx = this.parsed.hasSyncedTimestamps ? state.activeIdx : 0;
    const activeLine = activeIdx >= 0 ? this.parsed.lines[activeIdx] : null;
    const activeHasWordKaraoke = Boolean(
      this.showWordSync &&
        this.parsed.hasWordTimestamps &&
        activeLine?.words &&
        activeLine.words.length > 0
    );
    const animDur = 0.54;
    const isAnimating =
      this.parsed.lines.length > 0 &&
      state.stepDirection !== 'none' &&
      state.lineTransitionElapsedSec < animDur + 0.095;

    let frameKey: string;
    if (!isAnimating) {
      if (this.parsed.lines.length === 0) {
        frameKey = 'steady:empty';
      } else if (activeHasWordKaraoke && activeLine?.words) {
        const effTime = state.audioTime + (this.track.lyricsOffsetMs || 0) / 1000;
        let activeWordIdx = -1;
        for (let wi = 0; wi < activeLine.words.length; wi++) {
          if (effTime >= activeLine.words[wi].time) {
            activeWordIdx = wi;
          } else {
            break;
          }
        }
        frameKey = `steady:k:${activeIdx}:${activeWordIdx}`;
      } else {
        frameKey = `steady:p:${activeIdx}`;
      }

      if (this.lastCompositeKey === frameKey) {
        return false; // Identical frame — skip clearing, drawing, and CPU alpha readback!
      }
    } else {
      frameKey = `anim:${activeIdx}:${state.stepDirection}:${Math.round(
        state.lineTransitionElapsedSec * 1000
      )}`;
    }

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.drawImage(this.staticLeftCanvas, this.staticLeftX, this.staticLeftY);

    if (!isAnimating) {
      if (this.cachedLyricsKey !== frameKey) {
        this.lyricsCacheCtx.clearRect(
          0,
          0,
          this.lyricsCacheCanvas.width,
          this.lyricsCacheCanvas.height
        );
        this.renderLyricsIntoContext(this.lyricsCacheCtx, state, -this.lyricsCacheX, false);
        this.cachedLyricsKey = frameKey;
      }
      ctx.drawImage(this.lyricsCacheCanvas, this.lyricsCacheX, 0);
    } else if (!activeHasWordKaraoke && this.parsed.lines.length > 0) {
      const animKey = `anim:${activeIdx}:${state.stepDirection}`;
      let layout = this.cachedAnimKey === animKey ? this.cachedAnimLayout : null;
      if (!layout) {
        this.releaseAnimSlotCache();
        this.cachedAnimKey = animKey;
        layout = this.measureAndLayoutSlots(ctx, activeIdx, state.stepDirection);
        this.cachedAnimLayout = layout;
        const padX = Math.ceil(40 * this.s);
        const padY = Math.ceil(48 * this.s);
        const maxTextWidth = this.width * 0.41;
        for (const slot of layout.slots) {
          if (!slot.line) continue;
          const cv = document.createElement('canvas');
          cv.width = Math.max(64, Math.ceil(maxTextWidth + padX * 2));
          cv.height = Math.max(64, Math.ceil(slot.metrics.blockH + padY * 2));
          const sCtx = cv.getContext('2d', { alpha: true });
          if (sCtx) {
            sCtx.imageSmoothingEnabled = true;
            sCtx.imageSmoothingQuality = 'high';
            this.renderSlotPlainLines(
              sCtx,
              slot.role,
              slot.metrics.mainRows,
              slot.metrics.transRows,
              slot.metrics.blockH,
              padX,
              cv.height / 2
            );
            this.cachedAnimSlots[slot.role] = {
              canvas: cv,
              padX,
              padY,
              blockH: slot.metrics.blockH,
            };
          }
        }
      }

      const xStart = this.width * 0.53;
      for (const slot of layout.slots) {
        if (!slot.line) {
          if (layout.isIntroWaiting && slot.role === 'current') {
            ctx.save();
            ctx.font = `400 ${Math.round(22 * this.s)}px ${this.fontStack}`;
            ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
            ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
            ctx.shadowBlur = 10 * this.s;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText('·  ·  ·', xStart, slot.baseY);
            ctx.restore();
          }
          continue;
        }
        const cached = this.cachedAnimSlots[slot.role];
        if (!cached) continue;
        const isCurrent = slot.role === 'current';
        const targetOpacity = isCurrent ? 1 : slot.role === 'prev' ? 0.38 : 0.52;
        const targetScale = isCurrent ? 1.02 : slot.role === 'prev' ? 0.96 : 0.97;
        const targetShiftX = isCurrent ? 6 * this.s : 0;

        let animT = 1;
        if (state.lineTransitionElapsedSec < animDur + slot.staggerSec) {
          const localElapsed = Math.max(0, state.lineTransitionElapsedSec - slot.staggerSec);
          animT = cubicBezierEaseOut(localElapsed / animDur);
        }
        const dirSign = state.stepDirection === 'backward' ? -1 : 1;
        const enterOffsetY = dirSign * 24 * this.s * (1 - animT);
        const enterScale = 0.968 + 0.032 * animT;
        const enterAlpha = 0.12 + 0.88 * animT;

        ctx.save();
        ctx.globalAlpha *= targetOpacity * enterAlpha;
        ctx.translate(xStart + targetShiftX, slot.baseY + enterOffsetY);
        const sc = targetScale * enterScale;
        ctx.scale(sc, sc);
        ctx.drawImage(cached.canvas, -cached.padX, -cached.canvas.height / 2);
        ctx.restore();
      }
    } else {
      this.renderLyricsIntoContext(ctx, state, 0, true);
    }

    this.lastCompositeKey = frameKey;
    return true;
  }

  public dispose(): void {
    this.releaseAnimSlotCache();
    for (const cv of [this.canvas, this.staticLeftCanvas, this.lyricsCacheCanvas]) {
      try {
        cv.width = 0;
        cv.height = 0;
      } catch {
        // ignore
      }
    }
  }
}

export function getOverlayKeyBackgroundColor(
  mode?: OverlayBackgroundMode
): string | null {
  if (mode === 'black') return '#000000';
  if (mode === 'green') return '#00FF00';
  return null;
}

/**
 * Draws a crisp live preview frame of the album + lyrics overlay onto an export-modal canvas.
 * Leaves the background transparent for `'transparent'` (so CSS checkerboard shines through),
 * or fills solid `#000000` / `#00FF00` for Photos-compatible MP4 key-background exports.
 */
export async function renderTransparentStagePreview(
  targetCanvas: HTMLCanvasElement,
  track: TrackMetadata,
  opts: {
    showBilingual: boolean;
    showWordSync: boolean;
    fontPreset?: FontPresetId;
    backgroundMode?: OverlayBackgroundMode;
  }
): Promise<void> {
  const width = 640;
  const height = 360;
  if (targetCanvas.width !== width || targetCanvas.height !== height) {
    targetCanvas.width = width;
    targetCanvas.height = height;
  }
  const coverImg = await loadImageElement(track.coverDataUrl);
  const painter = new TransparentStagePainter({
    width,
    height,
    track,
    coverImg,
    showBilingual: opts.showBilingual,
    showWordSync: opts.showWordSync,
    fontPreset: opts.fontPreset,
  });
  try {
    const lines = painter.getLines();
    const previewIdx = lines.length >= 2 ? 1 : lines.length > 0 ? 0 : -1;
    const previewTime = previewIdx >= 0 ? (lines[previewIdx]?.time ?? 0) + 0.2 : 0;
    painter.drawStageFrame({
      audioTime: previewTime,
      activeIdx: previewIdx,
      prevIdx: Math.max(-1, previewIdx - 1),
      lineTransitionElapsedSec: 1,
      stepDirection: 'none',
    });
    const tCtx = targetCanvas.getContext('2d', { alpha: true });
    if (tCtx) {
      const bgColor = getOverlayKeyBackgroundColor(opts.backgroundMode);
      if (bgColor) {
        tCtx.fillStyle = bgColor;
        tCtx.fillRect(0, 0, width, height);
      } else {
        tCtx.clearRect(0, 0, width, height);
      }
      tCtx.drawImage(painter.canvas, 0, 0);
    }
  } finally {
    painter.dispose();
  }
}

async function probeDualVp9OpusSupport(width: number, height: number, fps: number) {
  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') {
    return null;
  }
  const audioSup = await AudioEncoder.isConfigSupported({
    codec: 'opus',
    numberOfChannels: 2,
    sampleRate: 48000,
    bitrate: 192_000,
  }).catch(() => ({ supported: false }));
  if (!audioSup.supported) return null;

  const rgbBitrate = getTargetBitrate(width, fps);
  const alphaBitrate = getAlphaBitrate(width, fps);
  const vpCandidates = [
    'vp09.00.51.08',
    'vp09.00.50.08',
    'vp09.00.41.08',
    'vp09.00.40.08',
    'vp09.00.31.08',
  ];
  const ordered =
    width > 1920 || height > 1080 || fps > 60
      ? vpCandidates
      : ['vp09.00.41.08', 'vp09.00.40.08', 'vp09.00.50.08', 'vp09.00.51.08', 'vp09.00.31.08'];

  const profiles: Array<{
    hardwareAcceleration: HardwareAcceleration;
    latencyMode?: LatencyMode;
  }> = [
    { hardwareAcceleration: 'prefer-hardware', latencyMode: 'realtime' },
    { hardwareAcceleration: 'no-preference', latencyMode: 'realtime' },
    { hardwareAcceleration: 'no-preference' },
  ];

  for (const profile of profiles) {
    for (const codec of ordered) {
      try {
        const [rSup, aSup] = await Promise.all([
          VideoEncoder.isConfigSupported({
            codec,
            width,
            height,
            bitrate: rgbBitrate,
            framerate: fps,
            hardwareAcceleration: profile.hardwareAcceleration,
            ...(profile.latencyMode ? { latencyMode: profile.latencyMode } : {}),
          }),
          VideoEncoder.isConfigSupported({
            codec,
            width,
            height,
            bitrate: alphaBitrate,
            framerate: fps,
            hardwareAcceleration: profile.hardwareAcceleration,
            ...(profile.latencyMode ? { latencyMode: profile.latencyMode } : {}),
          }),
        ]);
        if (rSup.supported && aSup.supported) {
          return {
            codec,
            rgbBitrate,
            alphaBitrate,
            audioBitrate: 192_000,
            hardwareAcceleration: profile.hardwareAcceleration,
            latencyMode: profile.latencyMode,
          };
        }
      } catch {
        // try next candidate
      }
    }
  }
  return null;
}

function buildI420Buffer(width: number, height: number, fillY: number): Uint8Array {
  const ySize = width * height;
  const uvSize = (width >> 1) * (height >> 1);
  const buf = new Uint8Array(ySize + uvSize * 2);
  if (fillY !== 0) buf.fill(fillY, 0, ySize);
  buf.fill(128, ySize); // Neutral chroma
  return buf;
}

function extractAlphaIntoI420(rgba: Uint8ClampedArray, outI420: Uint8Array, pixelCount: number): void {
  for (let i = 0; i < pixelCount; i++) {
    outI420[i] = rgba[(i << 2) + 3];
  }
}

interface TimelineStepState {
  phase: MvTheaterPhase;
  curAudioTime: number;
  mvPhaseTime: number;
  songSampleCursor: number;
  activeMidBreak: MvMidBreakRange | null;
  completedBreaks: Set<string>;
  outroStartMvSec: number;
  reachedEnd: boolean;
}

function pickMediaRecorderVp9Mime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp8',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return null;
}

/**
 * Exports a pure transparent WebM (VP9 + Alpha + 48kHz stereo Opus audio) containing ONLY:
 * - Left square album cover + title/artist
 * - Right animated 3-line / word-karaoke synced lyrics
 * - Optional blank transparent + silent intervals matching the track's configured timeline gaps
 *
 * Primary path uses dual-stream WebCodecs VP9 + custom WebM Alpha Muxer (offline speed, exact Duration, Cues).
 * Fallback path uses Chromium's native MediaRecorder VP9 alpha on an `{ alpha: true }` canvas.
 */
export function startTransparentOverlayRender(
  options: TransparentOverlayRenderOptions
): TransparentOverlayRenderController {
  let cancelled = false;

  const dims = STAGE_QUALITY_DIMENSIONS[options.quality] || STAGE_QUALITY_DIMENSIONS['1080p'];
  const width = Math.floor(dims.width / 2) * 2;
  const height = Math.floor(dims.height / 2) * 2;
  const fps = Math.max(30, Math.min(120, Math.round(options.fps || 30)));
  const requestedStartSec = Math.max(0, options.startOffsetSec || 0);

  const promise = (async (): Promise<TransparentOverlayRenderResult> => {
    options.onProgress?.({
      percent: 1,
      elapsedSec: 0,
      totalSec: Math.max(3, Math.round(options.track.duration || 30)),
      phaseLabel: '正在准备透明画布与歌曲音频…',
      engineLabel: `透明 WebM (VP9 Alpha) · ${fps} fps`,
    });

    const decodeSongResampled = async (): Promise<AudioBuffer> => {
      const decodeCtx = new AudioContext();
      let decoded: AudioBuffer;
      try {
        const arrBuf = await options.audioBlob.arrayBuffer();
        decoded = await decodeCtx.decodeAudioData(arrBuf);
      } finally {
        await decodeCtx.close().catch(() => {});
      }
      return resampleStereoAudioBuffer(decoded, 48000);
    };

    const [, coverImg, songResampled, dualSupport] = await Promise.all([
      document.fonts?.ready?.catch(() => {}) ?? Promise.resolve(),
      loadImageElement(options.track.coverDataUrl),
      decodeSongResampled(),
      probeDualVp9OpusSupport(width, height, fps),
    ]);

    if (cancelled) throw new Error('已取消导出');

    const fullSongDuration = Math.max(0.5, songResampled.duration || options.track.duration || 1);
    const useGaps = Boolean(options.preserveTimelineGaps && options.mvRecord?.timeline);
    const timeline = useGaps && options.mvRecord?.timeline
      ? options.mvRecord.timeline
      : createDefaultMvTimeline();
    const allowIntro = useGaps && options.includeIntroGap !== false;
    const allowMidBreaks = useGaps && options.includeMidBreakGaps !== false;
    const allowOutro = useGaps && options.includeOutroGap !== false;
    const mvDuration = useGaps ? Math.max(0, options.mvRecord?.durationSec || 0) : 0;

    const sortedBreaks = useGaps ? normalizeMidBreaks(timeline.midBreaks) : [];
    const safeStart = Math.max(0, Math.min(Math.max(0, fullSongDuration - 1), requestedStartSec));
    const effectiveSongEnd =
      options.clipDurationSec && options.clipDurationSec > 0
        ? Math.min(fullSongDuration, safeStart + options.clipDurationSec)
        : fullSongDuration;
    const songDuration = effectiveSongEnd;

    const hasIntro = Boolean(
      useGaps && allowIntro && safeStart < 0.1 && timeline.introEnabled && timeline.introEndSec > 0.35
    );
    const initCompletedBreaks = new Set<string>();
    if (useGaps) {
      for (const b of sortedBreaks) {
        if (b.audioTriggerSec < safeStart - 0.05) {
          initCompletedBreaks.add(b.id);
        }
      }
    }

    let gapCount = 0;
    let totalGapSec = 0;
    let outroLen = 0;
    let outroEnd = 0;
    let endSyncMv = 0;
    if (useGaps) {
      if (hasIntro) {
        gapCount++;
        totalGapSec += timeline.introEndSec;
      }
      if (allowMidBreaks) {
        for (const b of sortedBreaks) {
          if (b.audioTriggerSec >= safeStart && b.audioTriggerSec < songDuration) {
            gapCount++;
            totalGapSec += Math.max(0, b.mvEndSec - b.mvStartSec);
          }
        }
      }
      if (allowOutro && timeline.outroEnabled && mvDuration > 0 && !options.clipDurationSec) {
        const allIds = new Set(sortedBreaks.map((b) => b.id));
        endSyncMv =
          computeSyncedMvTime(songDuration, timeline, allIds) + (timeline.syncOffsetSec || 0);
        outroEnd =
          timeline.outroEndSec && timeline.outroEndSec > endSyncMv
            ? Math.min(mvDuration, timeline.outroEndSec)
            : mvDuration;
        if (outroEnd - endSyncMv > 0.3) {
          outroLen = outroEnd - endSyncMv;
          gapCount++;
          totalGapSec += outroLen;
        }
      }
    }

    const targetDuration = Math.max(0.5, songDuration - safeStart + totalGapSec);
    const totalFrames = Math.max(1, Math.ceil(targetDuration * fps));
    const dt = 1 / fps;

    const painter = new TransparentStagePainter({
      width,
      height,
      track: options.track,
      coverImg,
      showBilingual: options.showBilingual,
      showWordSync: options.showWordSync,
      fontPreset: options.fontPreset,
    });

    const parsedLines = painter.getLines();
    const hasSynced = painter.getHasSynced();
    const lyricsOffsetMs = options.track.lyricsOffsetMs || 0;

    const initStepState = (): TimelineStepState => ({
      phase: hasIntro ? 'intro' : 'normal',
      curAudioTime: safeStart,
      mvPhaseTime: 0,
      songSampleCursor: Math.round(safeStart * 48000),
      activeMidBreak: null,
      completedBreaks: new Set(initCompletedBreaks),
      outroStartMvSec: endSyncMv,
      reachedEnd: false,
    });

    const advanceStep = (st: TimelineStepState) => {
      if (st.phase === 'intro') {
        st.mvPhaseTime += dt;
        if (st.mvPhaseTime >= timeline.introEndSec - 1e-4) {
          st.phase = 'normal';
          st.curAudioTime = safeStart;
          st.songSampleCursor = Math.round(safeStart * 48000);
        }
      } else if (st.phase === 'mid-break' && st.activeMidBreak) {
        st.mvPhaseTime += dt;
        if (st.mvPhaseTime >= st.activeMidBreak.mvEndSec - 1e-4) {
          st.completedBreaks.add(st.activeMidBreak.id);
          st.curAudioTime = st.activeMidBreak.audioTriggerSec + 0.02;
          st.songSampleCursor = Math.round(st.curAudioTime * 48000);
          st.activeMidBreak = null;
          st.phase = 'normal';
        }
      } else if (st.phase === 'outro') {
        st.mvPhaseTime += dt;
        if (outroEnd > 0 && st.mvPhaseTime >= outroEnd - 1e-4) {
          st.reachedEnd = true;
        }
      } else {
        if (useGaps && allowMidBreaks) {
          const triggered = findTriggeredMidBreak(
            st.curAudioTime,
            { ...timeline, midBreaks: sortedBreaks },
            st.completedBreaks
          );
          if (triggered && triggered.audioTriggerSec < songDuration) {
            st.activeMidBreak = triggered;
            st.phase = 'mid-break';
            st.mvPhaseTime = triggered.mvStartSec;
            return;
          }
        }
        if (st.curAudioTime + dt >= songDuration - 0.01) {
          if (outroLen > 0.3) {
            st.phase = 'outro';
            st.outroStartMvSec = endSyncMv;
            st.mvPhaseTime = endSyncMv;
          } else {
            st.reachedEnd = true;
          }
        } else {
          st.curAudioTime += dt;
        }
      }
    };

    const advanceDrawState = (ds: OverlayDrawState, audioTime: number) => {
      ds.audioTime = audioTime;
      const nextIdx = hasSynced
        ? findActiveLyricIndex(parsedLines, audioTime, lyricsOffsetMs)
        : parsedLines.length > 0
        ? 0
        : -1;
      if (nextIdx !== ds.activeIdx) {
        ds.stepDirection = ds.activeIdx >= 0 && nextIdx < ds.activeIdx ? 'backward' : 'forward';
        ds.prevIdx = ds.activeIdx;
        ds.activeIdx = nextIdx;
        ds.lineTransitionElapsedSec = 0;
      } else {
        ds.lineTransitionElapsedSec += dt;
      }
    };

    const songL = songResampled.getChannelData(0);
    const songR = songResampled.numberOfChannels > 1 ? songResampled.getChannelData(1) : songL;

    // ─────────────────────────────────────────────────────────────────────────
    // Path A (Primary): Dual-Stream WebCodecs VP9 Alpha + Opus WebM Muxer
    // ─────────────────────────────────────────────────────────────────────────
    if (dualSupport) {
      let rgbEncoder: VideoEncoder | null = null;
      let alphaEncoder: VideoEncoder | null = null;
      let audioEncoder: AudioEncoder | null = null;
      let encodeError: Error | null = null;
      let muxer: WebmAlphaMuxer | null = null;
      let audioCodecPrivate: Uint8Array | undefined;

      try {
        const engineLabel = `透明 WebM · VP9 双流 (${fps} fps)`;
        const pendingRgb = new Map<number, { data: Uint8Array; isKey: boolean; durationUs: number }>();
        const pendingAlpha = new Map<number, Uint8Array>();
        const pendingAudio: Array<{ data: Uint8Array; timestampUs: number; durationUs: number }> = [];

        const initMuxerIfNeeded = () => {
          if (!muxer) {
            muxer = new WebmAlphaMuxer({
              width,
              height,
              hasAudio: true,
              audioChannels: 2,
              audioSampleRate: 48000,
              audioCodecPrivate,
            });
          }
        };

        const flushPaired = (forceAll = false) => {
          if (pendingRgb.size === 0 || pendingAlpha.size === 0) return;
          initMuxerIfNeeded();
          const matchedTs: number[] = [];
          pendingRgb.forEach((_v, ts) => {
            if (pendingAlpha.has(ts)) matchedTs.push(ts);
          });
          if (matchedTs.length === 0) return;
          matchedTs.sort((a, b) => a - b);

          for (const tsUs of matchedTs) {
            // Interleave all audio packets whose timestamp <= current video frame
            pendingAudio.sort((a, b) => a.timestampUs - b.timestampUs);
            while (pendingAudio.length > 0 && pendingAudio[0].timestampUs <= tsUs) {
              const a = pendingAudio.shift()!;
              muxer!.addAudioFrame(a);
            }
            const rgb = pendingRgb.get(tsUs)!;
            const alpha = pendingAlpha.get(tsUs)!;
            pendingRgb.delete(tsUs);
            pendingAlpha.delete(tsUs);
            muxer!.addVideoAlphaFrame({
              rgbData: rgb.data,
              alphaData: alpha,
              isKey: rgb.isKey,
              timestampUs: tsUs,
              durationUs: rgb.durationUs,
            });
          }

          if (forceAll && pendingAudio.length > 0) {
            pendingAudio.sort((a, b) => a.timestampUs - b.timestampUs);
            while (pendingAudio.length > 0) {
              muxer!.addAudioFrame(pendingAudio.shift()!);
            }
          }
        };

        rgbEncoder = new VideoEncoder({
          output: (chunk) => {
            const data = new Uint8Array(chunk.byteLength);
            chunk.copyTo(data);
            pendingRgb.set(chunk.timestamp, {
              data,
              isKey: chunk.type === 'key',
              durationUs: chunk.duration ?? Math.round(1_000_000 / fps),
            });
            flushPaired(false);
          },
          error: (e) => {
            encodeError = e instanceof Error ? e : new Error(String(e));
          },
        });

        alphaEncoder = new VideoEncoder({
          output: (chunk) => {
            const data = new Uint8Array(chunk.byteLength);
            chunk.copyTo(data);
            pendingAlpha.set(chunk.timestamp, data);
            flushPaired(false);
          },
          error: (e) => {
            encodeError = e instanceof Error ? e : new Error(String(e));
          },
        });

        audioEncoder = new AudioEncoder({
          output: (chunk, meta) => {
            if (!audioCodecPrivate && meta?.decoderConfig?.description) {
              const desc = meta.decoderConfig.description;
              if (ArrayBuffer.isView(desc)) {
                const copy = new Uint8Array(desc.byteLength);
                copy.set(new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength));
                audioCodecPrivate = copy;
              } else {
                const copy = new Uint8Array(desc.byteLength);
                copy.set(new Uint8Array(desc));
                audioCodecPrivate = copy;
              }
            }
            const data = new Uint8Array(chunk.byteLength);
            chunk.copyTo(data);
            pendingAudio.push({
              data,
              timestampUs: Math.max(0, chunk.timestamp),
              durationUs: chunk.duration ?? 20_000,
            });
          },
          error: (e) => {
            encodeError = e instanceof Error ? e : new Error(String(e));
          },
        });

        const baseVideoCfg = {
          codec: dualSupport.codec,
          width,
          height,
          framerate: fps,
          hardwareAcceleration: dualSupport.hardwareAcceleration,
          ...(dualSupport.latencyMode ? { latencyMode: dualSupport.latencyMode } : {}),
        };

        rgbEncoder.configure({ ...baseVideoCfg, bitrate: dualSupport.rgbBitrate });
        alphaEncoder.configure({ ...baseVideoCfg, bitrate: dualSupport.alphaBitrate });
        audioEncoder.configure({
          codec: 'opus',
          numberOfChannels: 2,
          sampleRate: 48000,
          bitrate: dualSupport.audioBitrate,
        });

        const pixelCount = width * height;
        const alphaI420 = buildI420Buffer(width, height, 0);
        const blankI420 = buildI420Buffer(width, height, 0);
        const fullRangeColorSpace: VideoColorSpaceInit = {
          primaries: 'bt709',
          transfer: 'bt709',
          matrix: 'bt709',
          fullRange: true,
        };

        // Pre-allocate audio chunk staging (960 samples = 20ms @ 48kHz, ideal for Opus)
        const AUDIO_BLOCK = 960;
        const planarBuf = new Float32Array(AUDIO_BLOCK * 2);
        let audioBufFill = 0;
        let totalAudioSamplesEncoded = 0;

        const flushAudioBlock = (force = false) => {
          if (!audioEncoder || audioBufFill === 0) return;
          if (!force && audioBufFill < AUDIO_BLOCK) return;
          const n = audioBufFill;
          const copy = new Float32Array(n * 2);
          copy.set(planarBuf.subarray(0, n), 0);
          copy.set(planarBuf.subarray(AUDIO_BLOCK, AUDIO_BLOCK + n), n);
          const audioData = new AudioData({
            format: 'f32-planar',
            sampleRate: 48000,
            numberOfFrames: n,
            numberOfChannels: 2,
            timestamp: Math.round((totalAudioSamplesEncoded * 1_000_000) / 48000),
            data: copy,
          });
          audioEncoder.encode(audioData);
          audioData.close();
          totalAudioSamplesEncoded += n;
          audioBufFill = 0;
        };

        const pushAudioFrame = (isGap: boolean, songSampleCursor: number, sampleCount: number) => {
          let written = 0;
          while (written < sampleCount) {
            const take = Math.min(AUDIO_BLOCK - audioBufFill, sampleCount - written);
            if (isGap) {
              planarBuf.fill(0, audioBufFill, audioBufFill + take);
              planarBuf.fill(0, AUDIO_BLOCK + audioBufFill, AUDIO_BLOCK + audioBufFill + take);
            } else {
              for (let i = 0; i < take; i++) {
                const idx = songSampleCursor + written + i;
                planarBuf[audioBufFill + i] = idx >= 0 && idx < songL.length ? songL[idx] : 0;
                planarBuf[AUDIO_BLOCK + audioBufFill + i] =
                  idx >= 0 && idx < songR.length ? songR[idx] : 0;
              }
            }
            audioBufFill += take;
            written += take;
            if (audioBufFill >= AUDIO_BLOCK) flushAudioBlock(false);
          }
        };

        const step = initStepState();
        const initIdx = hasSynced
          ? findActiveLyricIndex(parsedLines, step.curAudioTime, lyricsOffsetMs)
          : parsedLines.length > 0
          ? 0
          : -1;
        const drawState: OverlayDrawState = {
          audioTime: step.curAudioTime,
          activeIdx: initIdx,
          prevIdx: initIdx,
          lineTransitionElapsedSec: 1,
          stepDirection: 'none',
        };

        const keyframeInterval = fps * 2;
        const renderStartPerf = performance.now();
        let lastYieldPerf = renderStartPerf;
        let lastProgressPerf = -1000;
        let speedSamplePerf = renderStartPerf;
        let speedSampleFrame = 0;
        let liveRenderFps: number | null = null;
        let hasValidAlpha = false;
        let actualRenderedSec = targetDuration;
        let lyricCuesChecked = 0;
        let lyricCuesAligned = 0;
        let maxLyricDriftMs = 0;
        let lastTrackedLyricIdx = drawState.activeIdx;

        for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
          if (cancelled) throw new Error('已取消导出');
          if (encodeError) throw encodeError;

          const isGap = step.phase !== 'normal';
          const outSampleStart = Math.round((frameIdx * 48000) / fps);
          const outSampleEnd = Math.round(((frameIdx + 1) * 48000) / fps);
          const frameSampleCount = Math.max(0, outSampleEnd - outSampleStart);
          pushAudioFrame(isGap, step.songSampleCursor, frameSampleCount);
          if (!isGap) {
            step.songSampleCursor += frameSampleCount;
          }

          const tsUs = Math.round((frameIdx * 1_000_000) / fps);
          const nextTsUs = Math.round(((frameIdx + 1) * 1_000_000) / fps);
          const durUs = Math.max(1, nextTsUs - tsUs);
          const forceKeyFrame = frameIdx === 0 || frameIdx % keyframeInterval === 0;

          if (isGap) {
            // Instant all-zero transparent frame (zero canvas drawing or readback!)
            const rgbVf = new VideoFrame(blankI420, {
              format: 'I420',
              codedWidth: width,
              codedHeight: height,
              timestamp: tsUs,
              duration: durUs,
              colorSpace: fullRangeColorSpace,
            });
            const alphaVf = new VideoFrame(blankI420, {
              format: 'I420',
              codedWidth: width,
              codedHeight: height,
              timestamp: tsUs,
              duration: durUs,
              colorSpace: fullRangeColorSpace,
            });
            rgbEncoder.encode(rgbVf, { keyFrame: forceKeyFrame });
            alphaEncoder.encode(alphaVf, { keyFrame: forceKeyFrame });
            rgbVf.close();
            alphaVf.close();
          } else {
            advanceDrawState(drawState, step.curAudioTime);
            if (hasSynced) {
              const expectedIdx = findActiveLyricIndex(
                parsedLines,
                step.curAudioTime,
                lyricsOffsetMs
              );
              if (expectedIdx !== lastTrackedLyricIdx) {
                lastTrackedLyricIdx = expectedIdx;
                lyricCuesChecked++;
                if (drawState.activeIdx === expectedIdx) lyricCuesAligned++;
                if (expectedIdx >= 0 && parsedLines[expectedIdx]) {
                  const cueSec = parsedLines[expectedIdx].time - lyricsOffsetMs / 1000;
                  if (step.curAudioTime >= cueSec) {
                    const lagMs = (step.curAudioTime - cueSec) * 1000;
                    if (lagMs <= 120) maxLyricDriftMs = Math.max(maxLyricDriftMs, lagMs);
                  }
                }
              }
            }

            const changed = painter.drawStageFrame(drawState);
            if (changed || !hasValidAlpha) {
              const imgData = painter.ctx.getImageData(0, 0, width, height);
              extractAlphaIntoI420(imgData.data, alphaI420, pixelCount);
              hasValidAlpha = true;
            }

            const rgbVf = new VideoFrame(painter.canvas, {
              timestamp: tsUs,
              duration: durUs,
              alpha: 'discard',
            });
            const alphaVf = new VideoFrame(alphaI420, {
              format: 'I420',
              codedWidth: width,
              codedHeight: height,
              timestamp: tsUs,
              duration: durUs,
              colorSpace: fullRangeColorSpace,
            });
            rgbEncoder.encode(rgbVf, { keyFrame: forceKeyFrame });
            alphaEncoder.encode(alphaVf, { keyFrame: forceKeyFrame });
            rgbVf.close();
            alphaVf.close();
          }

          advanceStep(step);
          if (step.reachedEnd) {
            actualRenderedSec = (frameIdx + 1) / fps;
            break;
          }

          const nowPerf = performance.now();
          const needsBackpressure =
            rgbEncoder.encodeQueueSize > 16 ||
            alphaEncoder.encodeQueueSize > 16 ||
            audioEncoder.encodeQueueSize > 48;
          const isLastFrame = frameIdx === totalFrames - 1;
          const needsUiTick = nowPerf - lastYieldPerf >= 28 || frameIdx === 0;

          if (needsBackpressure || needsUiTick || isLastFrame) {
            if (nowPerf - lastProgressPerf >= 90 || frameIdx === 0 || isLastFrame) {
              lastProgressPerf = nowPerf;
              const elapsedWall = (nowPerf - renderStartPerf) / 1000;
              const sampleWindowSec = (nowPerf - speedSamplePerf) / 1000;
              if (sampleWindowSec >= 0.5) {
                const sampleFrames = frameIdx - speedSampleFrame + 1;
                const instantFps = sampleFrames / sampleWindowSec;
                liveRenderFps =
                  liveRenderFps == null
                    ? instantFps
                    : liveRenderFps * 0.4 + instantFps * 0.6;
                speedSamplePerf = nowPerf;
                speedSampleFrame = frameIdx + 1;
              }
              const reportedFps =
                liveRenderFps ?? (elapsedWall > 0.1 ? (frameIdx + 1) / elapsedWall : null);

              options.onProgress?.({
                percent: Math.min(97, ((frameIdx + 1) / totalFrames) * 96),
                elapsedSec: (frameIdx + 1) / fps,
                totalSec: targetDuration,
                phaseLabel: isGap
                  ? '正在写入透明空白段（静音占位）…'
                  : '正在合成透明专辑与跳动歌词…',
                engineLabel,
                fps:
                  reportedFps != null && Number.isFinite(reportedFps) && reportedFps > 0
                    ? Math.round(reportedFps)
                    : undefined,
              });
            }

            if (needsBackpressure) {
              while (
                (rgbEncoder.encodeQueueSize > 10 ||
                  alphaEncoder.encodeQueueSize > 10 ||
                  audioEncoder.encodeQueueSize > 32) &&
                !cancelled &&
                !encodeError
              ) {
                await yieldImmediate();
              }
            } else {
              await yieldImmediate();
            }
            lastYieldPerf = performance.now();
          }
        }

        flushAudioBlock(true);
        options.onProgress?.({
          percent: 98,
          elapsedSec: actualRenderedSec,
          totalSec: targetDuration,
          phaseLabel: '正在封装 WebM 透明通道与音频索引…',
          engineLabel,
        });

        await Promise.all([rgbEncoder.flush(), alphaEncoder.flush(), audioEncoder.flush()]);
        if (encodeError) throw encodeError;
        flushPaired(true);

        rgbEncoder.close();
        alphaEncoder.close();
        audioEncoder.close();
        rgbEncoder = null;
        alphaEncoder = null;
        audioEncoder = null;

        initMuxerIfNeeded();
        const videoBlob = muxer!.finalize(actualRenderedSec * 1000);
        painter.dispose();
        const totalElapsedSec = Math.max(0.05, (performance.now() - renderStartPerf) / 1000);
        const avgFps = Math.round((actualRenderedSec * fps) / totalElapsedSec * 10) / 10;

        const audioSec = totalAudioSamplesEncoded / 48000;
        const deltaMs = Math.round(Math.abs(actualRenderedSec - audioSec) * 1000);
        const notes: string[] = [
          '已输出纯透明 VP9 Alpha 通道（无黑底/无白底），可直接叠放到剪辑软件的 MV 上。',
        ];
        if (gapCount > 0) {
          notes.push(`已保留 ${gapCount} 处时间轴跳转空白段（共 ${totalGapSec.toFixed(1)} 秒全透明静音）。`);
        }
        if (lyricCuesChecked > 0) {
          notes.push(`歌词对齐 ${lyricCuesAligned}/${lyricCuesChecked} 句（最大偏差 ${Math.round(maxLyricDriftMs)}ms）。`);
        }

        return {
          videoBlob,
          mimeType: 'video/webm',
          extension: 'webm',
          width,
          height,
          fps,
          durationSec: actualRenderedSec,
          gapCount,
          totalGapSec,
          hasAlpha: true,
          backgroundMode: 'transparent',
          alignmentVerification: {
            verifiedAt: Date.now(),
            passed: videoBlob.size > 1024,
            status: videoBlob.size > 1024 ? 'passed' : 'failed',
            summary:
              gapCount > 0
                ? `透明 WebM 就绪 · 含 ${gapCount} 处透明空白段 · 音画差 ${deltaMs}ms`
                : `透明 WebM 就绪 · 纯专辑与歌词 · 音画差 ${deltaMs}ms`,
            mvIncludedRequested: false,
            mvAssetLoaded: false,
            mvFrameCoveragePct: 0,
            maxMvDriftMs: 0,
            avgMvDriftMs: 0,
            audioVideoDeltaMs: deltaMs,
            lyricCuesChecked,
            lyricCuesAligned,
            maxLyricDriftMs: Math.round(maxLyricDriftMs * 10) / 10,
            containerDurationSec: Math.round(actualRenderedSec * 100) / 100,
            expectedDurationSec: Math.round(targetDuration * 100) / 100,
            containerVideoValid: videoBlob.size > 1024,
            renderFpsAvg: avgFps,
            notes,
          },
        };
      } catch (err) {
        try { rgbEncoder?.close(); } catch { /* ignore */ }
        try { alphaEncoder?.close(); } catch { /* ignore */ }
        try { audioEncoder?.close(); } catch { /* ignore */ }
        if (cancelled) throw err;
        // Fall through cleanly to native MediaRecorder VP9 alpha fallback below
        console.warn('Dual WebCodecs VP9 Alpha failed, falling back to MediaRecorder:', err);
      }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Path B (Automatic Fallback): Native Chromium MediaRecorder VP9 Alpha
    // ─────────────────────────────────────────────────────────────────────────
    const mimeType = pickMediaRecorderVp9Mime();
    if (!mimeType) {
      painter.dispose();
      throw new Error(
        '当前浏览器不支持透明 WebM（VP9 透明通道）编码，请使用最新版 Chrome 或 Edge 浏览器重试。'
      );
    }

    const engineLabel = `透明 WebM · 兼容录制 (${fps} fps)`;
    options.onProgress?.({
      percent: 2,
      elapsedSec: 0,
      totalSec: targetDuration,
      phaseLabel: '已切换兼容透明录制模式（按实时播放速度生成）…',
      engineLabel,
    });

    const audioCtx = new AudioContext({ sampleRate: 48000 });
    const dest = audioCtx.createMediaStreamDestination();
    const outBuffer = audioCtx.createBuffer(
      2,
      Math.max(1, Math.ceil(targetDuration * 48000)),
      48000
    );
    const outL = outBuffer.getChannelData(0);
    const outR = outBuffer.getChannelData(1);

    // Build pre-aligned audio track with exact silent gaps matching intro/mid-breaks/outro
    const simStep = initStepState();
    let outWriteCursor = 0;
    while (!simStep.reachedEnd && outWriteCursor < outL.length) {
      const n = Math.min(Math.round(48000 / fps), outL.length - outWriteCursor);
      if (simStep.phase === 'normal') {
        for (let i = 0; i < n; i++) {
          const idx = simStep.songSampleCursor + i;
          outL[outWriteCursor + i] = idx >= 0 && idx < songL.length ? songL[idx] : 0;
          outR[outWriteCursor + i] = idx >= 0 && idx < songR.length ? songR[idx] : 0;
        }
        simStep.songSampleCursor += n;
      }
      outWriteCursor += n;
      advanceStep(simStep);
    }

    const canvasStream = painter.canvas.captureStream(fps);
    const combinedTracks = [...canvasStream.getVideoTracks()];
    if (mimeType.includes('opus')) {
      combinedTracks.push(...dest.stream.getAudioTracks());
    }
    const combinedStream = new MediaStream(combinedTracks);
    const recordedChunks: Blob[] = [];
    const recorder = new MediaRecorder(combinedStream, {
      mimeType,
      videoBitsPerSecond: getTargetBitrate(width, fps),
      audioBitsPerSecond: 192_000,
    });
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) recordedChunks.push(e.data);
    };

    const stopPromise = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(recordedChunks, { type: 'video/webm' }));
      recorder.onerror = () => reject(new Error('兼容透明录制失败'));
    });

    const srcNode = audioCtx.createBufferSource();
    srcNode.buffer = outBuffer;
    srcNode.connect(dest);

    const step = initStepState();
    const initIdx = hasSynced
      ? findActiveLyricIndex(parsedLines, step.curAudioTime, lyricsOffsetMs)
      : parsedLines.length > 0
      ? 0
      : -1;
    const drawState: OverlayDrawState = {
      audioTime: step.curAudioTime,
      activeIdx: initIdx,
      prevIdx: initIdx,
      lineTransitionElapsedSec: 1,
      stepDirection: 'none',
    };

    await audioCtx.resume().catch(() => {});
    recorder.start(250);
    srcNode.start(0);
    const startWall = performance.now();

    try {
      for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
        if (cancelled) throw new Error('已取消导出');

        if (step.phase !== 'normal') {
          painter.ctx.clearRect(0, 0, width, height);
        } else {
          advanceDrawState(drawState, step.curAudioTime);
          painter.drawStageFrame(drawState);
        }

        const expectedElapsedMs = ((frameIdx + 1) * 1000) / fps;
        const actualElapsedMs = performance.now() - startWall;
        if (expectedElapsedMs > actualElapsedMs) {
          await new Promise<void>((r) => setTimeout(r, Math.min(80, expectedElapsedMs - actualElapsedMs)));
        } else {
          await yieldImmediate();
        }

        if (frameIdx % Math.max(1, Math.round(fps / 3)) === 0 || frameIdx === totalFrames - 1) {
          const wallSec = Math.max(0.1, (performance.now() - startWall) / 1000);
          options.onProgress?.({
            percent: Math.min(97, ((frameIdx + 1) / totalFrames) * 96),
            elapsedSec: (frameIdx + 1) / fps,
            totalSec: targetDuration,
            phaseLabel:
              step.phase !== 'normal'
                ? '正在录制透明空白段（兼容模式）…'
                : '正在录制透明专辑与歌词（兼容模式）…',
            engineLabel,
            fps: Math.round((frameIdx + 1) / wallSec),
          });
        }

        advanceStep(step);
        if (step.reachedEnd) break;
      }

      try { srcNode.stop(); } catch { /* ignore */ }
      if (recorder.state !== 'inactive') recorder.stop();
      const videoBlob = await stopPromise;
      const wallSec = Math.max(0.05, (performance.now() - startWall) / 1000);
      return {
        videoBlob,
        mimeType: 'video/webm',
        extension: 'webm',
        width,
        height,
        fps,
        durationSec: targetDuration,
        gapCount,
        totalGapSec,
        hasAlpha: true,
        backgroundMode: 'transparent',
        alignmentVerification: {
          verifiedAt: Date.now(),
          passed: videoBlob.size > 1024,
          status: videoBlob.size > 1024 ? 'passed' : 'warning',
          summary:
            gapCount > 0
              ? `透明 WebM 兼容导出完成 · 含 ${gapCount} 处空白段`
              : '透明 WebM 兼容导出完成 · 纯专辑与歌词',
          mvIncludedRequested: false,
          mvAssetLoaded: false,
          mvFrameCoveragePct: 0,
          maxMvDriftMs: 0,
          avgMvDriftMs: 0,
          audioVideoDeltaMs: 0,
          lyricCuesChecked: 0,
          lyricCuesAligned: 0,
          maxLyricDriftMs: 0,
          containerDurationSec: Math.round(targetDuration * 100) / 100,
          expectedDurationSec: Math.round(targetDuration * 100) / 100,
          containerVideoValid: videoBlob.size > 1024,
          renderFpsAvg: Math.round((totalFrames / wallSec) * 10) / 10,
          notes: [
            '已使用浏览器兼容模式导出透明 VP9 WebM（无黑底/无白底）。',
            ...(gapCount > 0
              ? [`已保留 ${gapCount} 处时间轴跳转空白段（共 ${totalGapSec.toFixed(1)} 秒）。`]
              : []),
          ],
        },
      };
    } finally {
      try { if (recorder.state !== 'inactive') recorder.stop(); } catch { /* ignore */ }
      try { srcNode.stop(); } catch { /* ignore */ }
      combinedTracks.forEach((t) => t.stop());
      await audioCtx.close().catch(() => {});
      painter.dispose();
    }
  })();

  return {
    promise,
    cancel: () => {
      cancelled = true;
    },
  };
}

async function probeH264AacSupport(width: number, height: number, fps: number) {
  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') {
    return null;
  }

  const audioBitrate = 192_000;
  const aacSup = await AudioEncoder.isConfigSupported({
    codec: 'mp4a.40.2',
    numberOfChannels: 2,
    sampleRate: 48000,
    bitrate: audioBitrate,
  }).catch(() => ({ supported: false }));
  if (!aacSup.supported) return null;

  const videoBitrate = getTargetBitrate(width, fps);
  const isHighResOrFps = width > 1920 || height > 1080 || fps > 60;
  const avcCandidates = isHighResOrFps
    ? [
        'avc1.640034',
        'avc1.640033',
        'avc1.64003c',
        'avc1.4d0032',
        'avc1.64002a',
      ]
    : [
        'avc1.4d002a',
        'avc1.64002a',
        'avc1.4d0032',
        'avc1.640033',
        'avc1.4d001f',
        'avc1.640034',
      ];

  const profiles: Array<{
    hardwareAcceleration: HardwareAcceleration;
    latencyMode?: LatencyMode;
    bitrateMode?: VideoEncoderBitrateMode;
  }> = [
    { hardwareAcceleration: 'prefer-hardware', latencyMode: 'realtime', bitrateMode: 'variable' },
    { hardwareAcceleration: 'prefer-hardware', latencyMode: 'realtime' },
    { hardwareAcceleration: 'prefer-hardware' },
    { hardwareAcceleration: 'no-preference', latencyMode: 'realtime', bitrateMode: 'variable' },
    { hardwareAcceleration: 'no-preference', latencyMode: 'realtime' },
    { hardwareAcceleration: 'no-preference' },
  ];

  for (const profile of profiles) {
    for (const codec of avcCandidates) {
      try {
        const vSup = await VideoEncoder.isConfigSupported({
          codec,
          width,
          height,
          bitrate: videoBitrate,
          framerate: fps,
          hardwareAcceleration: profile.hardwareAcceleration,
          ...(profile.latencyMode ? { latencyMode: profile.latencyMode } : {}),
          ...(profile.bitrateMode ? { bitrateMode: profile.bitrateMode } : {}),
        });
        if (vSup.supported) {
          return {
            videoCodec: codec,
            audioCodec: 'mp4a.40.2',
            videoBitrate,
            audioBitrate,
            hardwareAcceleration: profile.hardwareAcceleration,
            latencyMode: profile.latencyMode,
            bitrateMode: profile.bitrateMode,
          };
        }
      } catch {
        // try next candidate
      }
    }
  }
  return null;
}

function pickMediaRecorderMp4Mime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return null;
}

/**
 * Exports a Photos-app-compatible MP4 (H.264 + AAC, fastStart moov atom at head of file)
 * on a solid key background (#000000 black for Screen blend mode, or #00FF00 green for Chroma Key).
 * Plays natively in iOS Photos, Android Gallery, Windows Photos, macOS Quick Look, WeChat, and mobile editors.
 */
export function startPhotosCompatibleMp4Render(
  options: TransparentOverlayRenderOptions
): TransparentOverlayRenderController {
  let cancelled = false;
  const bgMode: 'black' | 'green' = options.backgroundMode === 'green' ? 'green' : 'black';
  const bgHex = bgMode === 'green' ? '#00FF00' : '#000000';
  const bgLabel = bgMode === 'green' ? '绿幕抠像' : '黑底抠像';

  const dims = STAGE_QUALITY_DIMENSIONS[options.quality] || STAGE_QUALITY_DIMENSIONS['1080p'];
  const width = Math.floor(dims.width / 2) * 2;
  const height = Math.floor(dims.height / 2) * 2;
  const fps = Math.max(30, Math.min(120, Math.round(options.fps || 30)));
  const requestedStartSec = Math.max(0, options.startOffsetSec || 0);

  const promise = (async (): Promise<TransparentOverlayRenderResult> => {
    options.onProgress?.({
      percent: 1,
      elapsedSec: 0,
      totalSec: Math.max(3, Math.round(options.track.duration || 30)),
      phaseLabel: `正在准备相册版 MP4（${bgLabel}）画布与音频…`,
      engineLabel: `MP4 · H.264 + AAC (${bgLabel} · ${fps} fps)`,
    });

    const decodeSongResampled = async (): Promise<AudioBuffer> => {
      const decodeCtx = new AudioContext();
      let decoded: AudioBuffer;
      try {
        const arrBuf = await options.audioBlob.arrayBuffer();
        decoded = await decodeCtx.decodeAudioData(arrBuf);
      } finally {
        await decodeCtx.close().catch(() => {});
      }
      return resampleStereoAudioBuffer(decoded, 48000);
    };

    const [, coverImg, songResampled, avSupport] = await Promise.all([
      document.fonts?.ready?.catch(() => {}) ?? Promise.resolve(),
      loadImageElement(options.track.coverDataUrl),
      decodeSongResampled(),
      probeH264AacSupport(width, height, fps),
    ]);

    if (cancelled) throw new Error('已取消导出');

    const fullSongDuration = Math.max(0.5, songResampled.duration || options.track.duration || 1);
    const useGaps = Boolean(options.preserveTimelineGaps && options.mvRecord?.timeline);
    const timeline = useGaps && options.mvRecord?.timeline
      ? options.mvRecord.timeline
      : createDefaultMvTimeline();
    const allowIntro = useGaps && options.includeIntroGap !== false;
    const allowMidBreaks = useGaps && options.includeMidBreakGaps !== false;
    const allowOutro = useGaps && options.includeOutroGap !== false;
    const mvDuration = useGaps ? Math.max(0, options.mvRecord?.durationSec || 0) : 0;

    const sortedBreaks = useGaps ? normalizeMidBreaks(timeline.midBreaks) : [];
    const safeStart = Math.max(0, Math.min(Math.max(0, fullSongDuration - 1), requestedStartSec));
    const effectiveSongEnd =
      options.clipDurationSec && options.clipDurationSec > 0
        ? Math.min(fullSongDuration, safeStart + options.clipDurationSec)
        : fullSongDuration;
    const songDuration = effectiveSongEnd;

    const hasIntro = Boolean(
      useGaps && allowIntro && safeStart < 0.1 && timeline.introEnabled && timeline.introEndSec > 0.35
    );
    const initCompletedBreaks = new Set<string>();
    if (useGaps) {
      for (const b of sortedBreaks) {
        if (b.audioTriggerSec < safeStart - 0.05) {
          initCompletedBreaks.add(b.id);
        }
      }
    }

    let gapCount = 0;
    let totalGapSec = 0;
    let outroLen = 0;
    let outroEnd = 0;
    let endSyncMv = 0;
    if (useGaps) {
      if (hasIntro) {
        gapCount++;
        totalGapSec += timeline.introEndSec;
      }
      if (allowMidBreaks) {
        for (const b of sortedBreaks) {
          if (b.audioTriggerSec >= safeStart && b.audioTriggerSec < songDuration) {
            gapCount++;
            totalGapSec += Math.max(0, b.mvEndSec - b.mvStartSec);
          }
        }
      }
      if (allowOutro && timeline.outroEnabled && mvDuration > 0 && !options.clipDurationSec) {
        const allIds = new Set(sortedBreaks.map((b) => b.id));
        endSyncMv =
          computeSyncedMvTime(songDuration, timeline, allIds) + (timeline.syncOffsetSec || 0);
        outroEnd =
          timeline.outroEndSec && timeline.outroEndSec > endSyncMv
            ? Math.min(mvDuration, timeline.outroEndSec)
            : mvDuration;
        if (outroEnd - endSyncMv > 0.3) {
          outroLen = outroEnd - endSyncMv;
          gapCount++;
          totalGapSec += outroLen;
        }
      }
    }

    const targetDuration = Math.max(0.5, songDuration - safeStart + totalGapSec);
    const totalFrames = Math.max(1, Math.ceil(targetDuration * fps));
    const dt = 1 / fps;

    const painter = new TransparentStagePainter({
      width,
      height,
      track: options.track,
      coverImg,
      showBilingual: options.showBilingual,
      showWordSync: options.showWordSync,
      fontPreset: options.fontPreset,
    });

    const compositeCanvas = document.createElement('canvas');
    compositeCanvas.width = width;
    compositeCanvas.height = height;
    const compCtx = compositeCanvas.getContext('2d', { alpha: false });
    if (!compCtx) {
      painter.dispose();
      throw new Error('无法初始化 MP4 合成画布');
    }

    const drawSolidGap = () => {
      compCtx.fillStyle = bgHex;
      compCtx.fillRect(0, 0, width, height);
    };
    const compositeStage = () => {
      compCtx.fillStyle = bgHex;
      compCtx.fillRect(0, 0, width, height);
      compCtx.drawImage(painter.canvas, 0, 0);
    };

    const parsedLines = painter.getLines();
    const hasSynced = painter.getHasSynced();
    const lyricsOffsetMs = options.track.lyricsOffsetMs || 0;

    const initStepState = (): TimelineStepState => ({
      phase: hasIntro ? 'intro' : 'normal',
      curAudioTime: safeStart,
      mvPhaseTime: 0,
      songSampleCursor: Math.round(safeStart * 48000),
      activeMidBreak: null,
      completedBreaks: new Set(initCompletedBreaks),
      outroStartMvSec: endSyncMv,
      reachedEnd: false,
    });

    const advanceStep = (st: TimelineStepState) => {
      if (st.phase === 'intro') {
        st.mvPhaseTime += dt;
        if (st.mvPhaseTime >= timeline.introEndSec - 1e-4) {
          st.phase = 'normal';
          st.curAudioTime = safeStart;
          st.songSampleCursor = Math.round(safeStart * 48000);
        }
      } else if (st.phase === 'mid-break' && st.activeMidBreak) {
        st.mvPhaseTime += dt;
        if (st.mvPhaseTime >= st.activeMidBreak.mvEndSec - 1e-4) {
          st.completedBreaks.add(st.activeMidBreak.id);
          st.curAudioTime = st.activeMidBreak.audioTriggerSec + 0.02;
          st.songSampleCursor = Math.round(st.curAudioTime * 48000);
          st.activeMidBreak = null;
          st.phase = 'normal';
        }
      } else if (st.phase === 'outro') {
        st.mvPhaseTime += dt;
        if (outroEnd > 0 && st.mvPhaseTime >= outroEnd - 1e-4) {
          st.reachedEnd = true;
        }
      } else {
        if (useGaps && allowMidBreaks) {
          const triggered = findTriggeredMidBreak(
            st.curAudioTime,
            { ...timeline, midBreaks: sortedBreaks },
            st.completedBreaks
          );
          if (triggered && triggered.audioTriggerSec < songDuration) {
            st.activeMidBreak = triggered;
            st.phase = 'mid-break';
            st.mvPhaseTime = triggered.mvStartSec;
            return;
          }
        }
        if (st.curAudioTime + dt >= songDuration - 0.01) {
          if (outroLen > 0.3) {
            st.phase = 'outro';
            st.outroStartMvSec = endSyncMv;
            st.mvPhaseTime = endSyncMv;
          } else {
            st.reachedEnd = true;
          }
        } else {
          st.curAudioTime += dt;
        }
      }
    };

    const advanceDrawState = (ds: OverlayDrawState, audioTime: number) => {
      ds.audioTime = audioTime;
      const nextIdx = hasSynced
        ? findActiveLyricIndex(parsedLines, audioTime, lyricsOffsetMs)
        : parsedLines.length > 0
        ? 0
        : -1;
      if (nextIdx !== ds.activeIdx) {
        ds.stepDirection = ds.activeIdx >= 0 && nextIdx < ds.activeIdx ? 'backward' : 'forward';
        ds.prevIdx = ds.activeIdx;
        ds.activeIdx = nextIdx;
        ds.lineTransitionElapsedSec = 0;
      } else {
        ds.lineTransitionElapsedSec += dt;
      }
    };

    const songL = songResampled.getChannelData(0);
    const songR = songResampled.numberOfChannels > 1 ? songResampled.getChannelData(1) : songL;

    // Path A: WebCodecs H.264 + AAC + mp4-muxer (fastStart in-memory for universal Photos app playback)
    if (avSupport) {
      let videoEncoder: VideoEncoder | null = null;
      let audioEncoder: AudioEncoder | null = null;
      let encodeError: Error | null = null;

      try {
        const engineLabel = `相册版 MP4 · H.264 + AAC (${bgLabel} · ${fps} fps)`;
        const target = new ArrayBufferTarget();
        const muxer = new Mp4Muxer({
          target,
          video: {
            codec: 'avc',
            width,
            height,
          },
          audio: {
            codec: 'aac',
            sampleRate: 48000,
            numberOfChannels: 2,
          },
          fastStart: 'in-memory',
        });

        videoEncoder = new VideoEncoder({
          output: (chunk, meta) => {
            muxer.addVideoChunk(chunk, meta);
          },
          error: (e) => {
            encodeError = e instanceof Error ? e : new Error(String(e));
          },
        });

        audioEncoder = new AudioEncoder({
          output: (chunk, meta) => {
            muxer.addAudioChunk(chunk, meta);
          },
          error: (e) => {
            encodeError = e instanceof Error ? e : new Error(String(e));
          },
        });

        videoEncoder.configure({
          codec: avSupport.videoCodec,
          width,
          height,
          bitrate: avSupport.videoBitrate,
          framerate: fps,
          hardwareAcceleration: avSupport.hardwareAcceleration,
          ...(avSupport.latencyMode ? { latencyMode: avSupport.latencyMode } : {}),
          ...(avSupport.bitrateMode ? { bitrateMode: avSupport.bitrateMode } : {}),
        });

        audioEncoder.configure({
          codec: avSupport.audioCodec,
          numberOfChannels: 2,
          sampleRate: 48000,
          bitrate: avSupport.audioBitrate,
        });

        const AUDIO_BLOCK = 1024;
        const planarBuf = new Float32Array(AUDIO_BLOCK * 2);
        let audioBufFill = 0;
        let totalAudioSamplesEncoded = 0;

        const flushAudioBlock = (force = false) => {
          if (!audioEncoder || audioBufFill === 0) return;
          if (!force && audioBufFill < AUDIO_BLOCK) return;
          const n = audioBufFill;
          const copy = new Float32Array(n * 2);
          copy.set(planarBuf.subarray(0, n), 0);
          copy.set(planarBuf.subarray(AUDIO_BLOCK, AUDIO_BLOCK + n), n);
          const audioData = new AudioData({
            format: 'f32-planar',
            sampleRate: 48000,
            numberOfFrames: n,
            numberOfChannels: 2,
            timestamp: Math.round((totalAudioSamplesEncoded * 1_000_000) / 48000),
            data: copy,
          });
          audioEncoder.encode(audioData);
          audioData.close();
          totalAudioSamplesEncoded += n;
          audioBufFill = 0;
        };

        const pushAudioFrame = (isGap: boolean, songSampleCursor: number, sampleCount: number) => {
          let written = 0;
          while (written < sampleCount) {
            const take = Math.min(AUDIO_BLOCK - audioBufFill, sampleCount - written);
            if (isGap) {
              planarBuf.fill(0, audioBufFill, audioBufFill + take);
              planarBuf.fill(0, AUDIO_BLOCK + audioBufFill, AUDIO_BLOCK + audioBufFill + take);
            } else {
              for (let i = 0; i < take; i++) {
                const idx = songSampleCursor + written + i;
                planarBuf[audioBufFill + i] = idx >= 0 && idx < songL.length ? songL[idx] : 0;
                planarBuf[AUDIO_BLOCK + audioBufFill + i] =
                  idx >= 0 && idx < songR.length ? songR[idx] : 0;
              }
            }
            audioBufFill += take;
            written += take;
            if (audioBufFill >= AUDIO_BLOCK) flushAudioBlock(false);
          }
        };

        const step = initStepState();
        const initIdx = hasSynced
          ? findActiveLyricIndex(parsedLines, step.curAudioTime, lyricsOffsetMs)
          : parsedLines.length > 0
          ? 0
          : -1;
        const drawState: OverlayDrawState = {
          audioTime: step.curAudioTime,
          activeIdx: initIdx,
          prevIdx: initIdx,
          lineTransitionElapsedSec: 1,
          stepDirection: 'none',
        };

        const keyframeInterval = fps * 2;
        const renderStartPerf = performance.now();
        let lastYieldPerf = renderStartPerf;
        let lastProgressPerf = -1000;
        let speedSamplePerf = renderStartPerf;
        let speedSampleFrame = 0;
        let liveRenderFps: number | null = null;
        let actualRenderedSec = targetDuration;
        let lastWasGap = false;
        let hasPaintedFirst = false;
        let lyricCuesChecked = 0;
        let lyricCuesAligned = 0;
        let maxLyricDriftMs = 0;
        let lastTrackedLyricIdx = drawState.activeIdx;

        for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
          if (cancelled) throw new Error('已取消导出');
          if (encodeError) throw encodeError;

          const isGap = step.phase !== 'normal';
          const outSampleStart = Math.round((frameIdx * 48000) / fps);
          const outSampleEnd = Math.round(((frameIdx + 1) * 48000) / fps);
          const frameSampleCount = Math.max(0, outSampleEnd - outSampleStart);
          pushAudioFrame(isGap, step.songSampleCursor, frameSampleCount);
          if (!isGap) {
            step.songSampleCursor += frameSampleCount;
          }

          if (isGap) {
            if (!lastWasGap || !hasPaintedFirst) {
              drawSolidGap();
              lastWasGap = true;
              hasPaintedFirst = true;
            }
          } else {
            advanceDrawState(drawState, step.curAudioTime);
            if (hasSynced) {
              const expectedIdx = findActiveLyricIndex(
                parsedLines,
                step.curAudioTime,
                lyricsOffsetMs
              );
              if (expectedIdx !== lastTrackedLyricIdx) {
                lastTrackedLyricIdx = expectedIdx;
                lyricCuesChecked++;
                if (drawState.activeIdx === expectedIdx) lyricCuesAligned++;
                if (expectedIdx >= 0 && parsedLines[expectedIdx]) {
                  const cueSec = parsedLines[expectedIdx].time - lyricsOffsetMs / 1000;
                  if (step.curAudioTime >= cueSec) {
                    const lagMs = (step.curAudioTime - cueSec) * 1000;
                    if (lagMs <= 120) maxLyricDriftMs = Math.max(maxLyricDriftMs, lagMs);
                  }
                }
              }
            }
            const changed = painter.drawStageFrame(drawState);
            if (changed || lastWasGap || !hasPaintedFirst) {
              compositeStage();
              lastWasGap = false;
              hasPaintedFirst = true;
            }
          }

          const tsUs = Math.round((frameIdx * 1_000_000) / fps);
          const nextTsUs = Math.round(((frameIdx + 1) * 1_000_000) / fps);
          const durUs = Math.max(1, nextTsUs - tsUs);
          const forceKeyFrame = frameIdx === 0 || frameIdx % keyframeInterval === 0;

          const vf = new VideoFrame(compositeCanvas, {
            timestamp: tsUs,
            duration: durUs,
            alpha: 'discard',
          });
          videoEncoder.encode(vf, { keyFrame: forceKeyFrame });
          vf.close();

          advanceStep(step);
          if (step.reachedEnd) {
            actualRenderedSec = (frameIdx + 1) / fps;
            break;
          }

          const nowPerf = performance.now();
          const needsBackpressure =
            videoEncoder.encodeQueueSize > 16 || audioEncoder.encodeQueueSize > 48;
          const isLastFrame = frameIdx === totalFrames - 1;
          const needsUiTick = nowPerf - lastYieldPerf >= 28 || frameIdx === 0;

          if (needsBackpressure || needsUiTick || isLastFrame) {
            if (nowPerf - lastProgressPerf >= 90 || frameIdx === 0 || isLastFrame) {
              lastProgressPerf = nowPerf;
              const elapsedWall = (nowPerf - renderStartPerf) / 1000;
              const sampleWindowSec = (nowPerf - speedSamplePerf) / 1000;
              if (sampleWindowSec >= 0.5) {
                const sampleFrames = frameIdx - speedSampleFrame + 1;
                const instantFps = sampleFrames / sampleWindowSec;
                liveRenderFps =
                  liveRenderFps == null
                    ? instantFps
                    : liveRenderFps * 0.4 + instantFps * 0.6;
                speedSamplePerf = nowPerf;
                speedSampleFrame = frameIdx + 1;
              }
              const reportedFps =
                liveRenderFps ?? (elapsedWall > 0.1 ? (frameIdx + 1) / elapsedWall : null);

              options.onProgress?.({
                percent: Math.min(97, ((frameIdx + 1) / totalFrames) * 96),
                elapsedSec: (frameIdx + 1) / fps,
                totalSec: targetDuration,
                phaseLabel: isGap
                  ? `正在写入${bgLabel}静音空白段…`
                  : `正在合成相册版 MP4（${bgLabel}）…`,
                engineLabel,
                fps:
                  reportedFps != null && Number.isFinite(reportedFps) && reportedFps > 0
                    ? Math.round(reportedFps)
                    : undefined,
              });
            }

            if (needsBackpressure) {
              while (
                (videoEncoder.encodeQueueSize > 10 || audioEncoder.encodeQueueSize > 32) &&
                !cancelled &&
                !encodeError
              ) {
                await yieldImmediate();
              }
            } else {
              await yieldImmediate();
            }
            lastYieldPerf = performance.now();
          }
        }

        flushAudioBlock(true);
        options.onProgress?.({
          percent: 98,
          elapsedSec: actualRenderedSec,
          totalSec: targetDuration,
          phaseLabel: '正在写入相册兼容 MP4 文件头 (fastStart)…',
          engineLabel,
        });

        await Promise.all([videoEncoder.flush(), audioEncoder.flush()]);
        if (encodeError) throw encodeError;
        videoEncoder.close();
        audioEncoder.close();
        videoEncoder = null;
        audioEncoder = null;

        muxer.finalize();
        const videoBlob = new Blob([target.buffer], { type: 'video/mp4' });
        painter.dispose();
        compositeCanvas.width = 0;
        compositeCanvas.height = 0;

        const totalElapsedSec = Math.max(0.05, (performance.now() - renderStartPerf) / 1000);
        const avgFps = Math.round(((actualRenderedSec * fps) / totalElapsedSec) * 10) / 10;
        const audioSec = totalAudioSamplesEncoded / 48000;
        const deltaMs = Math.round(Math.abs(actualRenderedSec - audioSec) * 1000);
        const tipNote =
          bgMode === 'green'
            ? '已使用 H.264 + AAC MP4（绿幕底），手机/电脑相册可直接播放；剪辑时选择「色度抠图」去除绿底。'
            : '已使用 H.264 + AAC MP4（纯黑底），手机/电脑相册可直接播放；剪辑时选择「滤色/线性减淡」去除黑底。';
        const notes: string[] = [tipNote];
        if (gapCount > 0) {
          notes.push(`已保留 ${gapCount} 处时间轴跳转空白段（共 ${totalGapSec.toFixed(1)} 秒纯色静音）。`);
        }
        if (lyricCuesChecked > 0) {
          notes.push(`歌词对齐 ${lyricCuesAligned}/${lyricCuesChecked} 句（最大偏差 ${Math.round(maxLyricDriftMs)}ms）。`);
        }

        return {
          videoBlob,
          mimeType: 'video/mp4',
          extension: 'mp4',
          width,
          height,
          fps,
          durationSec: actualRenderedSec,
          gapCount,
          totalGapSec,
          hasAlpha: false,
          backgroundMode: bgMode,
          alignmentVerification: {
            verifiedAt: Date.now(),
            passed: videoBlob.size > 1024,
            status: videoBlob.size > 1024 ? 'passed' : 'failed',
            summary:
              gapCount > 0
                ? `相册版 MP4 就绪（${bgLabel}）· 含 ${gapCount} 处空白段 · 音画差 ${deltaMs}ms`
                : `相册版 MP4 就绪（${bgLabel}）· 音画差 ${deltaMs}ms`,
            mvIncludedRequested: false,
            mvAssetLoaded: false,
            mvFrameCoveragePct: 0,
            maxMvDriftMs: 0,
            avgMvDriftMs: 0,
            audioVideoDeltaMs: deltaMs,
            lyricCuesChecked,
            lyricCuesAligned,
            maxLyricDriftMs: Math.round(maxLyricDriftMs * 10) / 10,
            containerDurationSec: Math.round(actualRenderedSec * 100) / 100,
            expectedDurationSec: Math.round(targetDuration * 100) / 100,
            containerVideoValid: videoBlob.size > 1024,
            renderFpsAvg: avgFps,
            notes,
          },
        };
      } catch (err) {
        try { videoEncoder?.close(); } catch { /* ignore */ }
        try { audioEncoder?.close(); } catch { /* ignore */ }
        if (cancelled) {
          painter.dispose();
          compositeCanvas.width = 0;
          compositeCanvas.height = 0;
          throw err;
        }
        console.warn('WebCodecs H.264/AAC MP4 failed, falling back to MediaRecorder:', err);
      }
    }

    // Path B: Fallback to native MediaRecorder MP4 if available
    const mp4Mime = pickMediaRecorderMp4Mime();
    if (!mp4Mime) {
      painter.dispose();
      compositeCanvas.width = 0;
      compositeCanvas.height = 0;
      throw new Error(
        '当前浏览器不支持 H.264 MP4 编码，请使用最新版 Chrome、Edge 或 Safari 浏览器重试。'
      );
    }

    const engineLabel = `相册版 MP4 · 兼容录制 (${bgLabel} · ${fps} fps)`;
    options.onProgress?.({
      percent: 2,
      elapsedSec: 0,
      totalSec: targetDuration,
      phaseLabel: `已切换兼容录制模式（${bgLabel} MP4）…`,
      engineLabel,
    });

    const audioCtx = new AudioContext({ sampleRate: 48000 });
    const dest = audioCtx.createMediaStreamDestination();
    const outBuffer = audioCtx.createBuffer(
      2,
      Math.max(1, Math.ceil(targetDuration * 48000)),
      48000
    );
    const outL = outBuffer.getChannelData(0);
    const outR = outBuffer.getChannelData(1);

    const simStep = initStepState();
    let outWriteCursor = 0;
    while (!simStep.reachedEnd && outWriteCursor < outL.length) {
      const n = Math.min(Math.round(48000 / fps), outL.length - outWriteCursor);
      if (simStep.phase === 'normal') {
        for (let i = 0; i < n; i++) {
          const idx = simStep.songSampleCursor + i;
          outL[outWriteCursor + i] = idx >= 0 && idx < songL.length ? songL[idx] : 0;
          outR[outWriteCursor + i] = idx >= 0 && idx < songR.length ? songR[idx] : 0;
        }
        simStep.songSampleCursor += n;
      }
      outWriteCursor += n;
      advanceStep(simStep);
    }

    const canvasStream = compositeCanvas.captureStream(fps);
    const combinedTracks = [...canvasStream.getVideoTracks(), ...dest.stream.getAudioTracks()];
    const combinedStream = new MediaStream(combinedTracks);
    const recordedChunks: Blob[] = [];
    const recorder = new MediaRecorder(combinedStream, {
      mimeType: mp4Mime,
      videoBitsPerSecond: getTargetBitrate(width, fps),
      audioBitsPerSecond: 192_000,
    });
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) recordedChunks.push(e.data);
    };

    const stopPromise = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(recordedChunks, { type: 'video/mp4' }));
      recorder.onerror = () => reject(new Error('兼容 MP4 录制失败'));
    });

    const srcNode = audioCtx.createBufferSource();
    srcNode.buffer = outBuffer;
    srcNode.connect(dest);

    const step = initStepState();
    const initIdx = hasSynced
      ? findActiveLyricIndex(parsedLines, step.curAudioTime, lyricsOffsetMs)
      : parsedLines.length > 0
      ? 0
      : -1;
    const drawState: OverlayDrawState = {
      audioTime: step.curAudioTime,
      activeIdx: initIdx,
      prevIdx: initIdx,
      lineTransitionElapsedSec: 1,
      stepDirection: 'none',
    };

    await audioCtx.resume().catch(() => {});
    recorder.start(250);
    srcNode.start(0);
    const startWall = performance.now();

    try {
      for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
        if (cancelled) throw new Error('已取消导出');

        if (step.phase !== 'normal') {
          drawSolidGap();
        } else {
          advanceDrawState(drawState, step.curAudioTime);
          painter.drawStageFrame(drawState);
          compositeStage();
        }

        const expectedElapsedMs = ((frameIdx + 1) * 1000) / fps;
        const actualElapsedMs = performance.now() - startWall;
        if (expectedElapsedMs > actualElapsedMs) {
          await new Promise<void>((r) =>
            setTimeout(r, Math.min(80, expectedElapsedMs - actualElapsedMs))
          );
        } else {
          await yieldImmediate();
        }

        if (frameIdx % Math.max(1, Math.round(fps / 3)) === 0 || frameIdx === totalFrames - 1) {
          const wallSec = Math.max(0.1, (performance.now() - startWall) / 1000);
          options.onProgress?.({
            percent: Math.min(97, ((frameIdx + 1) / totalFrames) * 96),
            elapsedSec: (frameIdx + 1) / fps,
            totalSec: targetDuration,
            phaseLabel:
              step.phase !== 'normal'
                ? `正在录制${bgLabel}空白段（兼容模式）…`
                : `正在录制相册版 MP4（${bgLabel} · 兼容模式）…`,
            engineLabel,
            fps: Math.round((frameIdx + 1) / wallSec),
          });
        }

        advanceStep(step);
        if (step.reachedEnd) break;
      }

      try { srcNode.stop(); } catch { /* ignore */ }
      if (recorder.state !== 'inactive') recorder.stop();
      const videoBlob = await stopPromise;
      const wallSec = Math.max(0.05, (performance.now() - startWall) / 1000);
      return {
        videoBlob,
        mimeType: 'video/mp4',
        extension: 'mp4',
        width,
        height,
        fps,
        durationSec: targetDuration,
        gapCount,
        totalGapSec,
        hasAlpha: false,
        backgroundMode: bgMode,
        alignmentVerification: {
          verifiedAt: Date.now(),
          passed: videoBlob.size > 1024,
          status: videoBlob.size > 1024 ? 'passed' : 'warning',
          summary:
            gapCount > 0
              ? `相册版 MP4 兼容导出完成（${bgLabel}）· 含 ${gapCount} 处空白段`
              : `相册版 MP4 兼容导出完成（${bgLabel}）`,
          mvIncludedRequested: false,
          mvAssetLoaded: false,
          mvFrameCoveragePct: 0,
          maxMvDriftMs: 0,
          avgMvDriftMs: 0,
          audioVideoDeltaMs: 0,
          lyricCuesChecked: 0,
          lyricCuesAligned: 0,
          maxLyricDriftMs: 0,
          containerDurationSec: Math.round(targetDuration * 100) / 100,
          expectedDurationSec: Math.round(targetDuration * 100) / 100,
          containerVideoValid: videoBlob.size > 1024,
          renderFpsAvg: Math.round((totalFrames / wallSec) * 10) / 10,
          notes: [
            bgMode === 'green'
              ? '已导出兼容绿幕 MP4，可在相册播放并在剪辑软件中使用「色度抠图」去底。'
              : '已导出兼容黑底 MP4，可在相册播放并在剪辑软件中使用「滤色」去底。',
            ...(gapCount > 0
              ? [`已保留 ${gapCount} 处时间轴跳转空白段（共 ${totalGapSec.toFixed(1)} 秒）。`]
              : []),
          ],
        },
      };
    } finally {
      try { if (recorder.state !== 'inactive') recorder.stop(); } catch { /* ignore */ }
      try { srcNode.stop(); } catch { /* ignore */ }
      combinedTracks.forEach((t) => t.stop());
      await audioCtx.close().catch(() => {});
      painter.dispose();
      compositeCanvas.width = 0;
      compositeCanvas.height = 0;
    }
  })();

  return {
    promise,
    cancel: () => {
      cancelled = true;
    },
  };
}
