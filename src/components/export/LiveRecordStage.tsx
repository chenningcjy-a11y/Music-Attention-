import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrayBufferTarget, Muxer as Mp4Muxer } from 'mp4-muxer';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Maximize2,
  Monitor,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { LiveRecordLayoutOverlay } from './LiveRecordLayoutOverlay';
import {
  loadSavedRecordLayout,
  RecordStageLayout,
  saveRecordLayout,
} from './recordLayout';
import { ChristmasAtmosphere } from '../christmas/ChristmasAtmosphere';
import { FullscreenThreeLineLyrics } from '../lyrics/FullscreenThreeLineLyrics';
import { DynamicBackground } from '../visualizers/DynamicBackground';
import { FullscreenCoverFluidStage } from '../visualizers/FullscreenCoverFluidStage';
import {
  getAudioBlob,
  getMvBlobById,
  saveAiTask,
  saveMvExportResult,
} from '../../services/storage';
import { AiTaskRecord, MvExportQuality } from '../../types/ai';
import {
  ChristmasOrnamentLevel,
  MvMidBreakRange,
  MvTheaterPhase,
  PersonalizationSettings,
  TrackColorPalette,
  TrackMetadata,
  TrackMvRecord,
} from '../../types/music';
import {
  DEFAULT_PERSONALIZATION,
  formatFileSize,
  formatTime,
  resolveFontFamilyCss,
  resolveLiquidTypography,
} from '../../utils/constants';
import { parseLrc } from '../../utils/lrcParser';
import {
  buildGlobalFontStack,
  CustomGlobalFontSetting,
  loadWebFontStylesheet,
} from '../../utils/webFonts';
import {
  computeSyncedMvTime,
  createDefaultMvTimeline,
  findTriggeredMidBreak,
  normalizeMidBreaks,
} from '../../utils/mvTimeline';
import {
  sanitizeFileName,
  triggerBlobDownload,
} from '../../utils/zipStoreBuilder';

export type LiveRecordBackgroundMode = 'stage' | 'black' | 'green';

export interface LiveRecordSessionConfig {
  track: TrackMetadata;
  mvRecord?: TrackMvRecord | null;
  includeMv: boolean;
  backgroundMode: LiveRecordBackgroundMode;
  preserveTimelineGaps: boolean;
  includeIntroGap: boolean;
  includeMidBreakGaps: boolean;
  includeOutroGap: boolean;
  startOffsetSec: number;
  clipDurationSec: number | null;
  quality: MvExportQuality;
  fps: number;
}

interface LiveRecordStageProps {
  config: LiveRecordSessionConfig;
  personalization: PersonalizationSettings;
  palette: TrackColorPalette;
  standalone?: boolean;
  onClose?: () => void;
  onSavedToTasks?: () => void;
}

type RecordPhase = 'ready' | 'starting' | 'recording' | 'saving' | 'done' | 'error';

const QUALITY_BITRATE: Record<MvExportQuality, number> = {
  '720p': 6_000_000,
  '1080p': 10_000_000,
  '1440p': 16_000_000,
  '2160p': 24_000_000,
};

const QUALITY_SIZE: Record<MvExportQuality, { w: number; h: number }> = {
  '720p': { w: 1280, h: 720 },
  '1080p': { w: 1920, h: 1080 },
  '1440p': { w: 2560, h: 1440 },
  '2160p': { w: 3840, h: 2160 },
};

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2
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
    if (candidate.trim().length > 0 && ctx.measureText(candidate).width > maxWidth && current.trim()) {
      lines.push(current.trim());
      current = tok.trimStart();
      if (lines.length === maxLines - 1) break;
    } else {
      current = candidate;
    }
  }
  const consumedLen = lines.join(hasSpaces ? ' ' : '').length;
  let rest = hasSpaces
    ? clean.slice(Math.min(clean.length, consumedLen)).trim()
    : clean.slice(Math.min(clean.length, consumedLen)).trim();
  if (lines.length < maxLines) {
    const tail = lines.length === 0 ? clean : rest || current.trim();
    if (tail) {
      let truncated = tail;
      if (ctx.measureText(truncated).width > maxWidth) {
        while (truncated.length > 1 && ctx.measureText(truncated + '…').width > maxWidth) {
          truncated = truncated.slice(0, -1);
        }
        truncated = truncated.trimEnd() + '…';
      }
      lines.push(truncated);
    }
  }
  return lines.slice(0, maxLines);
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number
) {
  if (srcW <= 0 || srcH <= 0) return;
  const srcRatio = srcW / srcH;
  const dstRatio = dw / dh;
  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;
  if (srcRatio > dstRatio) {
    sw = srcH * dstRatio;
    sx = (srcW - sw) / 2;
  } else {
    sh = srcW / dstRatio;
    sy = (srcH - sh) / 2;
  }
  ctx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
}

function pickBestRecorderMime(): { mimeType: string; ext: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: 'video/webm', ext: 'webm' };
  }
  const candidates: Array<{ mime: string; ext: 'mp4' | 'webm' }> = [
    { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { mime: 'video/mp4;codecs=avc1,mp4a.40.2', ext: 'mp4' },
    { mime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ];
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.mime)) {
        return { mimeType: c.mime, ext: c.ext };
      }
    } catch {
      // ignore unsupported query
    }
  }
  return { mimeType: 'video/webm', ext: 'webm' };
}

interface RealtimeMp4Support {
  videoCodec: string;
  hardwareAcceleration: HardwareAcceleration;
  audioCodec: string;
}

async function probeRealtimeMp4Config(
  width: number,
  height: number,
  fps: number,
  videoBitrate: number
): Promise<RealtimeMp4Support | null> {
  if (
    typeof VideoEncoder === 'undefined' ||
    typeof AudioEncoder === 'undefined' ||
    typeof VideoFrame === 'undefined' ||
    typeof AudioData === 'undefined'
  ) {
    return null;
  }
  const videoCandidates = [
    'avc1.640033',
    'avc1.64002a',
    'avc1.640028',
    'avc1.4d002a',
    'avc1.420028',
    'avc1.42E01E',
  ];
  const hwModes: HardwareAcceleration[] = ['prefer-hardware', 'no-preference'];

  let audioCodec: string | null = null;
  try {
    const aRes = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate: 48000,
      numberOfChannels: 2,
      bitrate: 192_000,
    });
    if (aRes.supported) audioCodec = 'mp4a.40.2';
  } catch {
    audioCodec = null;
  }
  if (!audioCodec) return null;

  for (const hw of hwModes) {
    for (const vCodec of videoCandidates) {
      try {
        const vRes = await VideoEncoder.isConfigSupported({
          codec: vCodec,
          width,
          height,
          bitrate: videoBitrate,
          framerate: fps,
          hardwareAcceleration: hw,
        });
        if (vRes.supported) {
          return { videoCodec: vCodec, hardwareAcceleration: hw, audioCodec };
        }
      } catch {
        // try next codec candidate
      }
    }
  }
  return null;
}

interface DecodedStereoAudio {
  left: Float32Array;
  right: Float32Array;
  length: number;
}

async function decodeAudioTo48kStereo(blob: Blob): Promise<DecodedStereoAudio> {
  const arr = await blob.arrayBuffer();
  const tempCtx = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await tempCtx.decodeAudioData(arr.slice(0));
  } finally {
    void tempCtx.close().catch(() => {});
  }

  const targetRate = 48000;
  let finalBuf = decoded;
  if (decoded.sampleRate !== targetRate) {
    const targetLen = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineAudioContext(2, targetLen, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    finalBuf = await offline.startRendering();
  }

  const left = new Float32Array(finalBuf.getChannelData(0));
  const right =
    finalBuf.numberOfChannels > 1
      ? new Float32Array(finalBuf.getChannelData(1))
      : new Float32Array(left);
  return { left, right, length: left.length };
}

async function ensureWebFontReady(
  fontFamily: string,
  customGlobalFont?: CustomGlobalFontSetting | null
): Promise<void> {
  try {
    if (customGlobalFont?.family) {
      await loadWebFontStylesheet(customGlobalFont.family, {
        cssUrl: customGlobalFont.cssUrl,
        timeoutMs: 4500,
      }).catch(() => {});
    }
    if (typeof document !== 'undefined' && document.fonts) {
      const weights = ['400', '500', '600', '700'];
      await Promise.race([
        Promise.allSettled(
          weights.map((w) => document.fonts.load(`${w} 34px ${fontFamily}`))
        ).then(() => document.fonts.ready),
        new Promise((r) => window.setTimeout(r, 2500)),
      ]);
    }
  } catch {
    // Non-blocking fallback
  }
}

interface ActiveMp4Session {
  active: boolean;
  muxer: Mp4Muxer<ArrayBufferTarget>;
  target: ArrayBufferTarget;
  videoEncoder: VideoEncoder;
  audioEncoder: AudioEncoder;
  width: number;
  height: number;
  fps: number;
  audio: DecodedStereoAudio;
  planarBuf: Float32Array;
  audioBufFill: number;
  totalAudioSamplesEncoded: number;
  songSampleCursor: number;
  lastVideoTsUs: number;
  lastFramePerf: number;
  frameCount: number;
  encodeError: Error | null;
}

const MP4_AUDIO_BLOCK = 1024;

function flushMp4AudioBlock(session: ActiveMp4Session, force: boolean) {
  if (session.audioBufFill === 0) return;
  if (!force && session.audioBufFill < MP4_AUDIO_BLOCK) return;
  const n = session.audioBufFill;
  const copy = new Float32Array(n * 2);
  copy.set(session.planarBuf.subarray(0, n), 0);
  copy.set(session.planarBuf.subarray(MP4_AUDIO_BLOCK, MP4_AUDIO_BLOCK + n), n);
  const data = new AudioData({
    format: 'f32-planar',
    sampleRate: 48000,
    numberOfFrames: n,
    numberOfChannels: 2,
    timestamp: Math.round((session.totalAudioSamplesEncoded * 1_000_000) / 48000),
    data: copy,
  });
  session.audioEncoder.encode(data);
  data.close();
  session.totalAudioSamplesEncoded += n;
  session.audioBufFill = 0;
}

function pushMp4AudioSamples(
  session: ActiveMp4Session,
  isGap: boolean,
  songSampleStart: number,
  sampleCount: number
) {
  if (sampleCount <= 0) return;
  const { left, right, length } = session.audio;
  let written = 0;
  while (written < sampleCount) {
    const take = Math.min(MP4_AUDIO_BLOCK - session.audioBufFill, sampleCount - written);
    if (isGap) {
      session.planarBuf.fill(0, session.audioBufFill, session.audioBufFill + take);
      session.planarBuf.fill(
        0,
        MP4_AUDIO_BLOCK + session.audioBufFill,
        MP4_AUDIO_BLOCK + session.audioBufFill + take
      );
    } else {
      for (let i = 0; i < take; i++) {
        const idx = songSampleStart + written + i;
        const lv = idx >= 0 && idx < length ? left[idx] : 0;
        const rv = idx >= 0 && idx < length ? right[idx] : 0;
        session.planarBuf[session.audioBufFill + i] = lv > 0.999 ? 0.999 : lv < -0.999 ? -0.999 : lv;
        session.planarBuf[MP4_AUDIO_BLOCK + session.audioBufFill + i] =
          rv > 0.999 ? 0.999 : rv < -0.999 ? -0.999 : rv;
      }
    }
    session.audioBufFill += take;
    written += take;
    if (session.audioBufFill >= MP4_AUDIO_BLOCK) {
      flushMp4AudioBlock(session, false);
    }
  }
}

export function buildLiveRecordUrl(config: LiveRecordSessionConfig): string {
  const params = new URLSearchParams();
  params.set('recordStage', '1');
  params.set('trackId', config.track.id);
  params.set('bg', config.backgroundMode);
  params.set('mv', config.includeMv ? '1' : '0');
  params.set('gaps', config.preserveTimelineGaps ? '1' : '0');
  params.set('intro', config.includeIntroGap ? '1' : '0');
  params.set('mid', config.includeMidBreakGaps ? '1' : '0');
  params.set('outro', config.includeOutroGap ? '1' : '0');
  params.set('start', String(Math.max(0, Math.round(config.startOffsetSec || 0))));
  params.set('dur', config.clipDurationSec ? String(Math.round(config.clipDurationSec)) : '0');
  params.set('q', config.quality);
  params.set('fps', String(config.fps));
  if (config.mvRecord?.id) {
    params.set('mvId', config.mvRecord.id);
  }
  return `/?${params.toString()}`;
}

function stripLrcTranslations(raw?: string): string | undefined {
  if (!raw) return raw;
  const parsed = parseLrc(raw);
  if (!parsed.lines.length) return raw;
  return parsed.lines
    .map((line) => {
      const m = Math.floor(line.time / 60);
      const s = line.time - m * 60;
      const mm = String(m).padStart(2, '0');
      const ss = s.toFixed(2).padStart(5, '0');
      return `[${mm}:${ss}]${line.text}`;
    })
    .join('\n');
}

export const LiveRecordStage: React.FC<LiveRecordStageProps> = ({
  config,
  personalization = DEFAULT_PERSONALIZATION,
  palette,
  standalone = false,
  onClose,
  onSavedToTasks,
}) => {
  const { track, mvRecord, includeMv, backgroundMode } = config;
  const stageRef = useRef<HTMLDivElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioBlobRef = useRef<Blob | null>(null);
  const mvVideoRef = useRef<HTMLVideoElement | null>(null);
  const coverImgRef = useRef<HTMLImageElement | null>(null);
  const mp4SessionRef = useRef<ActiveMp4Session | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const analyserDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const monitorGainRef = useRef<GainNode | null>(null);
  const recordDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const displayStreamRef = useRef<MediaStream | null>(null);
  const canvasStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const rafRef = useRef<number | null>(null);
  const isStoppingRef = useRef(false);
  const recStartPerfRef = useRef(0);
  const lastFramePerfRef = useRef(0);
  const lastLyricIdxRef = useRef(-1);
  const lyricTransitionPerfRef = useRef(0);
  const snowSeedsRef = useRef(
    Array.from({ length: 42 }, (_, i) => ({
      x: (Math.sin(i * 12.9898) * 43758.5453) % 1,
      y: (Math.sin(i * 78.233) * 19341.123) % 1,
      r: 1.5 + (i % 4) * 0.9,
      s: 0.03 + (i % 5) * 0.014,
      drift: (i % 2 === 0 ? 1 : -1) * (0.008 + (i % 3) * 0.005),
      phase: i * 0.7,
    })).map((p) => ({ ...p, x: Math.abs(p.x), y: Math.abs(p.y) }))
  );

  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [mvVideoUrl, setMvVideoUrl] = useState<string | null>(null);
  const [assetsReady, setAssetsReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [phase, setPhase] = useState<RecordPhase>('ready');
  const [activeRecordMode, setActiveRecordMode] = useState<'canvas' | 'screen'>('canvas');
  const [showLayoutEditor, setShowLayoutEditor] = useState(false);
  const [layout, setLayout] = useState<RecordStageLayout>(() => loadSavedRecordLayout());
  const layoutRef = useRef<RecordStageLayout>(layout);
  layoutRef.current = layout;
  const [titleText, setTitleText] = useState<string>(track.title || 'LUMINA MUSIC');
  const [artistText, setArtistText] = useState<string>(track.artist || '未知艺术家');
  const titleTextRef = useRef<string>(titleText);
  titleTextRef.current = titleText;
  const artistTextRef = useRef<string>(artistText);
  artistTextRef.current = artistText;

  const handleLayoutChange = useCallback((next: RecordStageLayout) => {
    setLayout(next);
    layoutRef.current = next;
    saveRecordLayout(next);
  }, []);

  const [statusError, setStatusError] = useState<string | null>(null);
  const [isScreenApiBlocked, setIsScreenApiBlocked] = useState(false);
  const [monitorMuted, setMonitorMuted] = useState(false);

  const [displayTime, setDisplayTime] = useState<number>(Math.max(0, config.startOffsetSec || 0));
  const [recordedElapsedSec, setRecordedElapsedSec] = useState<number>(0);
  const [mvPhase, setMvPhase] = useState<MvTheaterPhase>('normal');
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const resultUrlRef = useRef<string | null>(null);
  resultUrlRef.current = resultUrl;
  const [resultFileName, setResultFileName] = useState<string>('');
  const [resultMimeType, setResultMimeType] = useState<string>('video/mp4');
  const [resultDurationSec, setResultDurationSec] = useState<number>(0);

  const timelineStateRef = useRef<{
    phase: MvTheaterPhase;
    mvPhaseTime: number;
    activeBreak: MvMidBreakRange | null;
    completedBreaks: Set<string>;
    outroStartMvSec: number;
    outroEndMvSec: number;
    songEndSec: number;
    reachedEnd: boolean;
  }>({
    phase: 'normal',
    mvPhaseTime: 0,
    activeBreak: null,
    completedBreaks: new Set(),
    outroStartMvSec: 0,
    outroEndMvSec: 0,
    songEndSec: Math.max(1, track.duration || 30),
    reachedEnd: false,
  });

  const standaloneUrl = useMemo(() => buildLiveRecordUrl(config), [config]);
  const liquidTypo = useMemo(
    () => resolveLiquidTypography(personalization),
    [personalization]
  );
  const isLiquidLyricsActive =
    liquidTypo.enabled &&
    (liquidTypo.placementMode === 'all' || liquidTypo.targets.lyrics);
  const isChristmasTheme =
    backgroundMode === 'stage' &&
    !includeMv &&
    personalization.seasonalTheme === 'christmas';
  const xmasLevel: ChristmasOrnamentLevel =
    personalization.christmasOrnamentLevel === 1 || personalization.christmasOrnamentLevel === 3
      ? personalization.christmasOrnamentLevel
      : 2;

  const effectiveLyricsRaw = useMemo(
    () =>
      personalization.showBilingualLyrics === false
        ? stripLrcTranslations(track.lyricsRaw)
        : track.lyricsRaw,
    [personalization.showBilingualLyrics, track.lyricsRaw]
  );

  const parsedLyrics = useMemo(() => parseLrc(effectiveLyricsRaw), [effectiveLyricsRaw]);

  useEffect(() => {
    coverImgRef.current = null;
    if (!track.coverDataUrl) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      coverImgRef.current = img;
    };
    img.src = track.coverDataUrl;
  }, [track.coverDataUrl]);

  // Exact same font stack used by the main player (custom global font → liquid font → preset font)
  const resolvedFontFamily = useMemo(() => {
    if (personalization.customGlobalFont?.family) {
      return buildGlobalFontStack(personalization.customGlobalFont);
    }
    if (liquidTypo.enabled && liquidTypo.fontPreset && liquidTypo.fontPreset !== 'follow') {
      return resolveFontFamilyCss(liquidTypo.fontPreset);
    }
    return resolveFontFamilyCss(personalization.fontPreset || 'modern');
  }, [
    liquidTypo.enabled,
    liquidTypo.fontPreset,
    personalization.customGlobalFont,
    personalization.fontPreset,
  ]);

  useEffect(() => {
    void ensureWebFontReady(resolvedFontFamily, personalization.customGlobalFont);
  }, [personalization.customGlobalFont, resolvedFontFamily]);

  const paletteRgbTuple = useMemo(() => {
    const clean = (palette.primary || '#e8437f').replace('#', '').trim();
    if (clean.length === 6) {
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      if (Number.isFinite(r + g + b)) return `${r}, ${g}, ${b}`;
    }
    return '232, 67, 127';
  }, [palette.primary]);

  // Load audio blob + optional MV blob from IndexedDB
  useEffect(() => {
    let active = true;
    let createdAudioUrl: string | null = null;
    let createdMvUrl: string | null = null;

    setAssetsReady(false);
    setLoadError(null);

    Promise.all([
      getAudioBlob(track.id),
      includeMv && mvRecord
        ? mvRecord.videoBlob
          ? Promise.resolve(mvRecord.videoBlob)
          : mvRecord.sourceType === 'local'
          ? getMvBlobById(mvRecord.id)
          : Promise.resolve(undefined)
        : Promise.resolve(undefined),
    ])
      .then(([aBlob, mvBlob]) => {
        if (!active) return;
        if (!aBlob) {
          audioBlobRef.current = null;
          setLoadError('未找到该曲目的本地音频文件');
          return;
        }
        audioBlobRef.current = aBlob;
        createdAudioUrl = URL.createObjectURL(aBlob);
        setAudioUrl(createdAudioUrl);

        if (includeMv && mvRecord) {
          if (mvBlob) {
            createdMvUrl = URL.createObjectURL(mvBlob);
            setMvVideoUrl(createdMvUrl);
          } else if (mvRecord.externalUrl) {
            setMvVideoUrl(mvRecord.externalUrl);
          } else {
            setMvVideoUrl(null);
          }
        } else {
          setMvVideoUrl(null);
        }
        setAssetsReady(true);
      })
      .catch((err) => {
        if (active) {
          setLoadError(err instanceof Error ? err.message : '加载音视频素材失败');
        }
      });

    return () => {
      active = false;
      if (createdAudioUrl) URL.revokeObjectURL(createdAudioUrl);
      if (createdMvUrl) URL.revokeObjectURL(createdMvUrl);
    };
  }, [includeMv, mvRecord, track.id]);

  // Sync monitor mute gain cleanly without affecting the recorded audio track
  useEffect(() => {
    if (monitorGainRef.current && audioCtxRef.current) {
      monitorGainRef.current.gain.setValueAtTime(
        monitorMuted ? 0 : 1,
        audioCtxRef.current.currentTime
      );
    }
  }, [monitorMuted]);

  const cleanupStreams = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    try {
      audioElRef.current?.pause();
    } catch {
      // ignore
    }
    try {
      mvVideoRef.current?.pause();
    } catch {
      // ignore
    }
    if (displayStreamRef.current) {
      displayStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      displayStreamRef.current = null;
    }
    if (canvasStreamRef.current) {
      canvasStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      canvasStreamRef.current = null;
    }
    if (screenVideoRef.current) {
      try {
        screenVideoRef.current.pause();
        screenVideoRef.current.srcObject = null;
      } catch {
        // ignore
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      cleanupStreams();
      if (mp4SessionRef.current) {
        mp4SessionRef.current.active = false;
        try {
          mp4SessionRef.current.videoEncoder.close();
        } catch {
          // ignore
        }
        try {
          mp4SessionRef.current.audioEncoder.close();
        } catch {
          // ignore
        }
        mp4SessionRef.current = null;
      }
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      } catch {
        // ignore
      }
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
      if (resultUrlRef.current) {
        URL.revokeObjectURL(resultUrlRef.current);
        resultUrlRef.current = null;
      }
    };
  }, [cleanupStreams]);

  const ensureAudioGraph = useCallback(async () => {
    const audioEl = audioElRef.current;
    if (!audioEl) throw new Error('播放器音频节点未就绪');
    if (!audioCtxRef.current) {
      const ctx = new AudioContext({ sampleRate: 48000 });
      const src = ctx.createMediaElementSource(audioEl);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.82;
      const gain = ctx.createGain();
      gain.gain.value = monitorMuted ? 0 : 1;
      const dest = ctx.createMediaStreamDestination();
      src.connect(analyser);
      analyser.connect(gain);
      gain.connect(ctx.destination);
      analyser.connect(dest);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      analyserDataRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      monitorGainRef.current = gain;
      recordDestRef.current = dest;
    }
    if (audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume().catch(() => {});
    }
    return recordDestRef.current!.stream;
  }, [monitorMuted]);

  const initTimelineState = useCallback(
    (fullSongDuration: number) => {
      const safeStart = Math.max(
        0,
        Math.min(Math.max(0, fullSongDuration - 1), config.startOffsetSec || 0)
      );
      const songEndSec =
        config.clipDurationSec && config.clipDurationSec > 0
          ? Math.min(fullSongDuration, safeStart + config.clipDurationSec)
          : fullSongDuration;

      const useGaps = Boolean(config.preserveTimelineGaps && mvRecord?.timeline);
      const tl = useGaps && mvRecord?.timeline ? mvRecord.timeline : createDefaultMvTimeline();
      const sortedBreaks = useGaps ? normalizeMidBreaks(tl.midBreaks) : [];
      const hasIntro = Boolean(
        useGaps &&
          config.includeIntroGap &&
          safeStart < 0.1 &&
          tl.introEnabled &&
          tl.introEndSec > 0.35
      );

      const completedBreaks = new Set<string>();
      for (const b of sortedBreaks) {
        if (b.audioTriggerSec < safeStart - 0.05) {
          completedBreaks.add(b.id);
        }
      }

      let outroStartMvSec = 0;
      let outroEndMvSec = 0;
      const mvDur = useGaps ? Math.max(0, mvRecord?.durationSec || 0) : 0;
      if (useGaps && config.includeOutroGap && tl.outroEnabled && mvDur > 0 && !config.clipDurationSec) {
        const allIds = new Set(sortedBreaks.map((b) => b.id));
        const endSync =
          computeSyncedMvTime(songEndSec, tl, allIds) + (tl.syncOffsetSec || 0);
        const outroEnd =
          tl.outroEndSec && tl.outroEndSec > endSync
            ? Math.min(mvDur, tl.outroEndSec)
            : mvDur;
        if (outroEnd - endSync > 0.3) {
          outroStartMvSec = endSync;
          outroEndMvSec = outroEnd;
        }
      }

      timelineStateRef.current = {
        phase: hasIntro ? 'intro' : 'normal',
        mvPhaseTime: 0,
        activeBreak: null,
        completedBreaks,
        outroStartMvSec,
        outroEndMvSec,
        songEndSec,
        reachedEnd: false,
      };
      setMvPhase(hasIntro ? 'intro' : 'normal');
      setDisplayTime(safeStart);
      return { safeStart, useGaps, tl, sortedBreaks, hasIntro };
    },
    [
      config.clipDurationSec,
      config.includeIntroGap,
      config.includeMidBreakGaps,
      config.includeOutroGap,
      config.preserveTimelineGaps,
      config.startOffsetSec,
      mvRecord,
    ]
  );

  const finalizeRecording = useCallback(
    async (
      mimeType: string,
      ext: 'mp4' | 'webm',
      explicitBlob?: Blob,
      explicitDurationSec?: number,
      explicitWidth?: number,
      explicitHeight?: number
    ) => {
      const chunks = recordedChunksRef.current;
      const blob = explicitBlob || new Blob(chunks, { type: mimeType || `video/${ext}` });
      const elapsedSec =
        explicitDurationSec && explicitDurationSec > 0
          ? explicitDurationSec
          : Math.max(0.5, (performance.now() - recStartPerfRef.current) / 1000);
      const safeTitle = sanitizeFileName(track.title, 'track');
      const modeTag =
        backgroundMode === 'green'
          ? '绿幕录屏'
          : backgroundMode === 'black'
          ? '黑底录屏'
          : includeMv
          ? 'MV录屏'
          : '舞台录屏';
      const fileName = `${safeTitle} - ${modeTag}.${ext}`;

      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
      const previewUrl = URL.createObjectURL(blob);
      setResultBlob(blob);
      setResultUrl(previewUrl);
      setResultFileName(fileName);
      setResultMimeType(blob.type || mimeType);
      setResultDurationSec(elapsedSec);
      setPhase('done');

      // Trigger immediate browser download
      triggerBlobDownload(blob, fileName);

      // Persist copy into Task Center for preview & re-download
      try {
        const now = Date.now();
        const taskId = `task-rec-${now}-${Math.random().toString(36).slice(2, 7)}`;
        const dim = stageRef.current?.getBoundingClientRect();
        const recW = explicitWidth || Math.round(dim?.width || 1920);
        const recH = explicitHeight || Math.round(dim?.height || 1080);
        await saveMvExportResult({
          taskId,
          fileName,
          mimeType: blob.type || mimeType,
          sizeBytes: blob.size,
          blob,
          createdAt: now,
        });
        const record: AiTaskRecord = {
          id: taskId,
          taskName: `${modeTag} · ${track.title}`,
          category: 'mv_export',
          providerName: '网页实时录屏',
          modelName: `${ext.toUpperCase()} · ${config.fps} fps`,
          sourceTrackId: track.id,
          sourceTrackTitle: track.title,
          sourceTrackArtist: track.artist,
          sourceTrackAlbum: track.album,
          sourceTrackCoverUrl: track.coverDataUrl,
          trackTitle: track.title,
          engineMode: 'local',
          engineLabel: `实时录屏 (${modeTag})`,
          createdAt: now,
          startedAt: now - Math.round(elapsedSec * 1000),
          finishedAt: now,
          status: 'completed',
          progress: 100,
          stageLabel: `录屏完成并已触发下载：${fileName}`,
          resultSummary: `${recW}×${recH} · ${ext.toUpperCase()} · ${formatTime(
            elapsedSec
          )} · ${formatFileSize(blob.size)}`,
          mvExportConfig: {
            trackId: track.id,
            mvId: includeMv && mvRecord ? mvRecord.id : null,
            deliveryMode: 'video-only',
            quality: config.quality,
            fps: config.fps,
            durationMode: config.clipDurationSec ? 'custom' : 'full',
            startOffsetSec: config.startOffsetSec,
            clipDurationSec: config.clipDurationSec,
            includeMvInVideo: includeMv,
            includeMvIntro: config.includeIntroGap,
            includeMvMidBreaks: config.includeMidBreakGaps,
            includeMvOutro: config.includeOutroGap,
            showBilingual: personalization.showBilingualLyrics,
            showWordSync: personalization.showWordSync,
            fontPreset: personalization.fontPreset,
            animationIntensity: personalization.animationIntensity,
            exportFormat:
              backgroundMode === 'green'
                ? 'mp4-green'
                : backgroundMode === 'black'
                ? 'mp4-black'
                : 'legacy-stage',
            preserveTimelineGaps: config.preserveTimelineGaps,
          },
          mvExportResult: {
            fileName,
            mimeType: blob.type || mimeType,
            sizeBytes: blob.size,
            durationSec: elapsedSec,
            width: recW,
            height: recH,
            fps: config.fps,
            deliveryMode: 'video-only',
            hasAlpha: false,
            backgroundMode:
              backgroundMode === 'green'
                ? 'green'
                : backgroundMode === 'black'
                ? 'black'
                : undefined,
            createdAt: now,
          },
        };
        await saveAiTask(record);
        onSavedToTasks?.();
      } catch {
        // Non-blocking: user already received direct download
      }
    },
    [
      backgroundMode,
      config.clipDurationSec,
      config.fps,
      config.includeIntroGap,
      config.includeMidBreakGaps,
      config.includeOutroGap,
      config.preserveTimelineGaps,
      config.quality,
      config.startOffsetSec,
      includeMv,
      mvRecord,
      onSavedToTasks,
      personalization.animationIntensity,
      personalization.fontPreset,
      personalization.showBilingualLyrics,
      personalization.showWordSync,
      resultUrl,
      track.album,
      track.artist,
      track.coverDataUrl,
      track.id,
      track.title,
    ]
  );

  const stopRecording = useCallback(() => {
    if (isStoppingRef.current) return;
    isStoppingRef.current = true;
    setPhase('saving');
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    try {
      audioElRef.current?.pause();
    } catch {
      // ignore
    }
    try {
      mvVideoRef.current?.pause();
    } catch {
      // ignore
    }

    const session = mp4SessionRef.current;
    if (session && session.active) {
      session.active = false;
      mp4SessionRef.current = null;
      const recordedDur = Math.max(0.5, (performance.now() - recStartPerfRef.current) / 1000);
      cleanupStreams();

      void (async () => {
        try {
          if (session.encodeError) throw session.encodeError;
          // Flush final partial PCM audio block so audio spans exact full video duration
          flushMp4AudioBlock(session, true);
          await Promise.all([
            session.videoEncoder.flush(),
            session.audioEncoder.flush(),
          ]);
          if (session.encodeError) throw session.encodeError;
          session.muxer.finalize();
          const mp4Blob = new Blob([session.target.buffer], { type: 'video/mp4' });
          const exactDur = Math.max(
            session.totalAudioSamplesEncoded / 48000,
            session.lastVideoTsUs / 1_000_000,
            recordedDur
          );
          await finalizeRecording(
            'video/mp4',
            'mp4',
            mp4Blob,
            exactDur,
            session.width,
            session.height
          );
        } catch (err) {
          setStatusError(err instanceof Error ? err.message : 'MP4 封装失败，请重试。');
          setPhase('error');
        } finally {
          try {
            session.videoEncoder.close();
          } catch {
            // ignore
          }
          try {
            session.audioEncoder.close();
          } catch {
            // ignore
          }
        }
      })();
      return;
    }

    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        cleanupStreams();
      }
    } else {
      cleanupStreams();
    }
  }, [cleanupStreams, finalizeRecording]);

  const drawLiveCanvasFrame = useCallback(
    (nowPerf: number, songTimeSec: number, curMvPhase: MvTheaterPhase) => {
      const canvas = captureCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const W = canvas.width;
      const H = canvas.height;
      const scale = H / 720;
      const elapsedSec = (nowPerf - recStartPerfRef.current) / 1000;

      // Read lightweight real-time bass/energy level from Web Audio analyser
      let bass = 0;
      let energy = 0;
      const analyser = analyserRef.current;
      const buf = analyserDataRef.current;
      if (analyser && buf) {
        analyser.getByteFrequencyData(buf);
        let bSum = 0;
        for (let i = 0; i < 8; i++) bSum += buf[i];
        bass = bSum / (8 * 255);
        let eSum = 0;
        for (let i = 0; i < 32; i++) eSum += buf[i];
        energy = eSum / (32 * 255);
      }

      // 1. Background layer
      const mvEl = mvVideoRef.current;
      const hasReadyMv = Boolean(includeMv && mvEl && mvEl.readyState >= 2);
      if (hasReadyMv && mvEl) {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, W, H);
        drawCoverImage(ctx, mvEl, mvEl.videoWidth, mvEl.videoHeight, 0, 0, W, H);
        if (curMvPhase === 'normal') {
          ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
          ctx.fillRect(0, 0, W, H);
        }
      } else if (backgroundMode === 'green') {
        ctx.fillStyle = '#00FF00';
        ctx.fillRect(0, 0, W, H);
      } else if (backgroundMode === 'black') {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, W, H);
      } else {
        // Dynamic fluid glowing stage background matching normal playback
        const deep = palette.deep || '#14080f';
        const baseGrad = ctx.createLinearGradient(0, 0, W, H);
        baseGrad.addColorStop(0, deep);
        baseGrad.addColorStop(0.5, '#0b050b');
        baseGrad.addColorStop(1, deep);
        ctx.fillStyle = baseGrad;
        ctx.fillRect(0, 0, W, H);

        if (personalization.showBackgroundBlobs !== false) {
          const glowAlpha = Math.max(
            0.22,
            Math.min(0.85, ((personalization.glowIntensity ?? 75) / 100) * 0.62)
          );
          const motionMult = personalization.reducedMotion ? 0 : 1;
          const speed =
            personalization.animationIntensity === 'low'
              ? 0.22
              : personalization.animationIntensity === 'high'
              ? 0.55
              : 0.36;
          const t = elapsedSec * speed * motionMult;
          const [pr, pg, pb] = palette.rgbPrimary || [232, 67, 127];
          const [sr, sg, sb] = palette.rgbSecondary || [139, 61, 255];

          const b1x = W * (0.28 + Math.sin(t * 0.9) * 0.08);
          const b1y = H * (0.34 + Math.cos(t * 0.7) * 0.09);
          const b1r = Math.max(W, H) * (0.42 + bass * 0.08);
          const g1 = ctx.createRadialGradient(b1x, b1y, 0, b1x, b1y, b1r);
          g1.addColorStop(0, `rgba(${pr}, ${pg}, ${pb}, ${(glowAlpha + bass * 0.14).toFixed(3)})`);
          g1.addColorStop(0.55, `rgba(${pr}, ${pg}, ${pb}, ${(glowAlpha * 0.24).toFixed(3)})`);
          g1.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g1;
          ctx.fillRect(0, 0, W, H);

          const b2x = W * (0.74 + Math.cos(t * 0.8) * 0.07);
          const b2y = H * (0.64 + Math.sin(t * 0.65) * 0.08);
          const b2r = Math.max(W, H) * (0.4 + energy * 0.07);
          const g2 = ctx.createRadialGradient(b2x, b2y, 0, b2x, b2y, b2r);
          g2.addColorStop(0, `rgba(${sr}, ${sg}, ${sb}, ${(glowAlpha * 0.92).toFixed(3)})`);
          g2.addColorStop(0.55, `rgba(${sr}, ${sg}, ${sb}, ${(glowAlpha * 0.2).toFixed(3)})`);
          g2.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g2;
          ctx.fillRect(0, 0, W, H);
        }

        if (personalization.showBackgroundRipples !== false && !personalization.reducedMotion) {
          const [pr, pg, pb] = palette.rgbPrimary || [232, 67, 127];
          for (let i = 0; i < 2; i++) {
            const p = (elapsedSec * 0.22 + i * 0.5) % 1;
            const rr = (120 + p * 440 + bass * 50) * scale;
            ctx.beginPath();
            ctx.arc(W * 0.26, H * 0.45, rr, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(${pr}, ${pg}, ${pb}, ${((1 - p) * (0.08 + bass * 0.08)).toFixed(3)})`;
            ctx.lineWidth = 1.5 * scale;
            ctx.stroke();
          }
        }

        if (isChristmasTheme && !personalization.reducedMotion) {
          ctx.fillStyle = 'rgba(255, 248, 232, 0.55)';
          const count = xmasLevel === 3 ? 42 : xmasLevel === 2 ? 26 : 14;
          for (let i = 0; i < count; i++) {
            const s = snowSeedsRef.current[i];
            const sy = ((s.y + elapsedSec * s.s) % 1.04) * H - 10 * scale;
            const sx = ((s.x + Math.sin(elapsedSec * 0.9 + s.phase) * 0.025 + 1) % 1) * W;
            ctx.beginPath();
            ctx.arc(sx, sy, s.r * scale, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Leave clean blank gap during intro/mid-break/outro phases
      if (curMvPhase !== 'normal') {
        return;
      }

      const fontFamily = resolvedFontFamily;
      const fontScale = liquidTypo.enabled
        ? Math.max(0.75, Math.min(1.4, (liquidTypo.fontScalePct || 100) / 100))
        : 1;
      const activeWeight = liquidTypo.enabled
        ? Math.max(300, Math.min(800, Math.round((liquidTypo.fontWeight || 600) / 100) * 100))
        : 600;
      const ctxWithSpacing = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
      const trackingEm = liquidTypo.enabled ? liquidTypo.letterSpacingEm || 0 : -0.01;
      const primaryRgb = palette.rgbPrimary || [232, 67, 127];

      const curLayout = layoutRef.current;

      // 2. Album Cover (independently draggable, resizable, hideable)
      if (curLayout.cover.visible) {
        const leftCx = W * curLayout.cover.x;
        const coverCy = H * curLayout.cover.y;
        const coverSize = Math.round(
          310 *
            scale *
            curLayout.cover.scale *
            (1 + (personalization.reducedMotion ? 0 : bass * 0.022))
        );
        const coverX = leftCx - coverSize / 2;
        const coverY = coverCy - coverSize / 2;
        const coverRadius = Math.round(28 * scale * curLayout.cover.scale);

        ctx.save();
        if (backgroundMode !== 'green') {
          ctx.shadowColor = 'rgba(0, 0, 0, 0.62)';
          ctx.shadowBlur = 42 * scale;
          ctx.shadowOffsetY = 18 * scale;
        }
        drawRoundRect(ctx, coverX, coverY, coverSize, coverSize, coverRadius);
        ctx.fillStyle = '#1b1318';
        ctx.fill();
        ctx.restore();

        ctx.save();
        drawRoundRect(ctx, coverX, coverY, coverSize, coverSize, coverRadius);
        ctx.clip();
        const coverImg = coverImgRef.current;
        if (coverImg && coverImg.naturalWidth > 0) {
          drawCoverImage(ctx, coverImg, coverImg.naturalWidth, coverImg.naturalHeight, coverX, coverY, coverSize, coverSize);
        } else {
          const fg = ctx.createLinearGradient(coverX, coverY, coverX + coverSize, coverY + coverSize);
          fg.addColorStop(0, palette.primary || '#e8437f');
          fg.addColorStop(1, palette.secondary || '#8b3dff');
          ctx.fillStyle = fg;
          ctx.fillRect(coverX, coverY, coverSize, coverSize);
        }
        ctx.restore();

        ctx.save();
        drawRoundRect(ctx, coverX, coverY, coverSize, coverSize, coverRadius);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.lineWidth = Math.max(1, 1.5 * scale);
        ctx.stroke();
        ctx.restore();
      }

      // 3. Title / Album Name (independently draggable, resizable, hideable)
      if (curLayout.title.visible) {
        const titleCx = W * curLayout.title.x;
        const titleCy = H * curLayout.title.y;
        const titleFontSize = Math.round(24 * scale * fontScale * curLayout.title.scale);
        const titleMaxW = Math.min(W * 0.9, W * 0.42 * Math.max(0.8, curLayout.title.scale));
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (backgroundMode !== 'green') {
          ctx.shadowColor = 'rgba(0,0,0,0.85)';
          ctx.shadowBlur = 12 * scale;
        }
        ctx.fillStyle = '#ffffff';
        ctx.font = `600 ${titleFontSize}px ${fontFamily}`;
        if ('letterSpacing' in ctxWithSpacing) {
          ctxWithSpacing.letterSpacing = `${trackingEm}em`;
        }
        const displayTitle = (titleTextRef.current || track.title || 'LUMINA MUSIC').trim();
        const titleLine = wrapCanvasLines(ctx, displayTitle, titleMaxW, 1)[0] || '';
        ctx.fillText(titleLine, titleCx, titleCy);
        ctx.restore();
      }

      // 4. Artist / Producer (independently draggable, resizable, hideable)
      if (curLayout.artist.visible) {
        const artistCx = W * curLayout.artist.x;
        const artistCy = H * curLayout.artist.y;
        const artistFontSize = Math.round(14 * scale * fontScale * curLayout.artist.scale);
        const artistMaxW = Math.min(W * 0.9, W * 0.38 * Math.max(0.8, curLayout.artist.scale));
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (backgroundMode !== 'green') {
          ctx.shadowColor = 'rgba(0,0,0,0.85)';
          ctx.shadowBlur = 10 * scale;
        }
        ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
        ctx.font = `400 ${artistFontSize}px ${fontFamily}`;
        const displayArtist = (artistTextRef.current || track.artist || '未知艺术家').trim();
        const artistLine = wrapCanvasLines(ctx, displayArtist, artistMaxW, 1)[0] || '';
        ctx.fillText(artistLine, artistCx, artistCy);
        ctx.restore();
      }

      // 5. Synced 3-Line Lyrics (independently draggable, resizable, hideable)
      if (!curLayout.lyrics.visible) {
        return;
      }
      const lines = parsedLyrics.lines;
      const lyScale = curLayout.lyrics.scale;
      const lyBoxW = Math.min(W * 0.88, W * 0.4 * Math.min(1.45, Math.max(0.75, lyScale * 0.92 + 0.08)));
      const rightX = Math.max(W * 0.04, Math.min(W - lyBoxW - W * 0.04, W * curLayout.lyrics.x - lyBoxW / 2));
      const rightMaxW = lyBoxW;
      const centerY = H * curLayout.lyrics.y;

      if (lines.length === 0) {
        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        ctx.font = `400 ${Math.round(20 * scale * fontScale * lyScale)}px ${fontFamily}`;
        ctx.fillText('纯音乐 · 请欣赏', rightX, centerY);
        ctx.restore();
        return;
      }

      const adjTime = songTimeSec + (track.lyricsOffsetMs || 0) / 1000;
      let activeIdx = 0;
      if (parsedLyrics.hasSyncedTimestamps) {
        activeIdx = -1;
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].time <= adjTime) {
            activeIdx = i;
          } else {
            break;
          }
        }
        if (activeIdx < 0) activeIdx = 0;
      }

      if (activeIdx !== lastLyricIdxRef.current) {
        lastLyricIdxRef.current = activeIdx;
        lyricTransitionPerfRef.current = nowPerf;
      }
      const transElapsed = personalization.reducedMotion
        ? 1
        : Math.min(1, Math.max(0, (nowPerf - lyricTransitionPerfRef.current) / 480));
      const easeOut = 1 - Math.pow(1 - transElapsed, 3);
      const jumpStyle = personalization.lyricJumpStyle || 'silk';
      const slideOffset =
        jumpStyle === 'spring'
          ? (1 - easeOut) * 26 * scale - Math.sin(transElapsed * Math.PI) * 5 * scale
          : jumpStyle === 'bloom'
          ? (1 - easeOut) * 10 * scale
          : (1 - easeOut) * 20 * scale;

      const slotStep = 116 * scale * Math.min(1.4, Math.max(0.75, lyScale));
      const slots: Array<{ idx: number; yOffset: number; role: 'prev' | 'active' | 'next' }> = [
        { idx: activeIdx - 1, yOffset: -slotStep + slideOffset * 0.5, role: 'prev' },
        { idx: activeIdx, yOffset: slideOffset, role: 'active' },
        { idx: activeIdx + 1, yOffset: slotStep + slideOffset * 0.5, role: 'next' },
      ];

      ctx.save();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      for (const slot of slots) {
        const line = lines[slot.idx];
        if (!line) continue;
        const isActive = slot.role === 'active';
        const fontSize = Math.round((isActive ? 34 : 20) * scale * fontScale * lyScale);
        const weight = isActive ? activeWeight : 400;
        const alpha = isActive
          ? 0.65 + easeOut * 0.35
          : slot.role === 'prev'
          ? 0.35
          : 0.48;
        const xShift = isActive ? 6 * scale : 0;

        ctx.save();
        ctx.font = `${weight} ${fontSize}px ${fontFamily}`;
        if ('letterSpacing' in ctxWithSpacing) {
          ctxWithSpacing.letterSpacing = `${trackingEm}em`;
        }
        ctx.globalAlpha = alpha;
        if (backgroundMode !== 'green') {
          if (isActive) {
            ctx.shadowColor = `rgba(${primaryRgb[0]}, ${primaryRgb[1]}, ${primaryRgb[2]}, 0.65)`;
            ctx.shadowBlur = 28 * scale;
          } else {
            ctx.shadowColor = 'rgba(0,0,0,0.8)';
            ctx.shadowBlur = 12 * scale;
          }
        }
        ctx.fillStyle = isActive ? '#ffffff' : 'rgba(255,255,255,0.8)';

        const mainWrapped = wrapCanvasLines(ctx, line.text, rightMaxW, 2);
        const showTrans = Boolean(
          personalization.showBilingualLyrics !== false && line.translation
        );
        const transSize = Math.round((isActive ? 18 : 15) * scale * fontScale * lyScale);
        const lineGap = fontSize * 1.35;
        const totalHeight =
          mainWrapped.length * lineGap + (showTrans ? transSize * 1.55 : 0);
        let yCursor = centerY + slot.yOffset - totalHeight / 2 + lineGap / 2;

        for (const textLine of mainWrapped) {
          ctx.fillText(textLine, rightX + xShift, yCursor);
          if (isActive && backgroundMode !== 'green') {
            ctx.save();
            ctx.shadowColor = 'rgba(0,0,0,0.85)';
            ctx.shadowBlur = 16 * scale;
            ctx.fillText(textLine, rightX + xShift, yCursor);
            ctx.restore();
          }
          yCursor += lineGap;
        }

        if (showTrans && line.translation) {
          ctx.font = `${isActive ? 400 : 300} ${transSize}px ${fontFamily}`;
          ctx.fillStyle = isActive
            ? 'rgba(255, 241, 242, 0.88)'
            : 'rgba(255, 255, 255, 0.6)';
          if (backgroundMode !== 'green') {
            ctx.shadowColor = 'rgba(0,0,0,0.8)';
            ctx.shadowBlur = 10 * scale;
          }
          const trLine = wrapCanvasLines(ctx, line.translation, rightMaxW, 1)[0] || '';
          ctx.fillText(trLine, rightX + xShift, yCursor - lineGap * 0.1 + transSize * 0.6);
        }
        ctx.restore();
      }
      ctx.restore();
    },
    [
      backgroundMode,
      includeMv,
      isChristmasTheme,
      liquidTypo.enabled,
      liquidTypo.fontScalePct,
      liquidTypo.fontWeight,
      liquidTypo.letterSpacingEm,
      palette.deep,
      palette.primary,
      palette.rgbPrimary,
      palette.rgbSecondary,
      palette.secondary,
      parsedLyrics.hasSyncedTimestamps,
      parsedLyrics.lines,
      personalization.animationIntensity,
      personalization.glowIntensity,
      personalization.lyricJumpStyle,
      personalization.reducedMotion,
      personalization.showBackgroundBlobs,
      personalization.showBackgroundRipples,
      personalization.showBilingualLyrics,
      resolvedFontFamily,
      track.artist,
      track.coverDataUrl,
      track.lyricsOffsetMs,
      track.title,
      xmasLevel,
    ]
  );

  // Live WYSIWYG preview loop whenever user opens the pre-recording layout editor
  useEffect(() => {
    if (!showLayoutEditor || phase !== 'ready') return;
    const canvas = captureCanvasRef.current;
    if (!canvas) return;
    canvas.width = 1280;
    canvas.height = 720;

    // Show a realistic 3-line lyrics sample so the user can align and resize comfortably
    const sampleLyricTime =
      parsedLyrics.lines.length >= 2
        ? Math.max(0, parsedLyrics.lines[1].time - (track.lyricsOffsetMs || 0) / 1000 + 0.05)
        : Math.max(0, config.startOffsetSec || 0);

    let rafId: number | null = null;
    const paint = () => {
      drawLiveCanvasFrame(performance.now(), sampleLyricTime, 'normal');
      rafId = requestAnimationFrame(paint);
    };
    paint();
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [
    config.startOffsetSec,
    drawLiveCanvasFrame,
    parsedLyrics.lines,
    phase,
    showLayoutEditor,
    track.lyricsOffsetMs,
  ]);

  const startLiveRecording = useCallback(
    async (mode: 'canvas' | 'screen') => {
      if (!assetsReady || !audioElRef.current) return;
      setStatusError(null);
      setIsScreenApiBlocked(false);
      isStoppingRef.current = false;
      setActiveRecordMode(mode);
      lastLyricIdxRef.current = -1;

      if (mode === 'screen' && !navigator.mediaDevices?.getDisplayMedia) {
        setIsScreenApiBlocked(true);
        setStatusError('当前预览窗口不支持系统录屏，请直接点击「开始录制并播放」在当前页完成录制。');
        return;
      }

      setPhase('starting');

      // Guarantee the user's exact custom/preset webfont is loaded before painting frame 1
      await ensureWebFontReady(resolvedFontFamily, personalization.customGlobalFont);

      let videoTrack: MediaStreamTrack | null = null;
      let screenStream: MediaStream | null = null;

      if (mode === 'screen') {
        try {
          screenStream = await navigator.mediaDevices.getDisplayMedia({
            video: {
              frameRate: { ideal: config.fps, max: Math.max(60, config.fps) },
              displaySurface: 'browser',
            },
            audio: false,
            preferCurrentTab: true,
            selfBrowserSurface: 'include',
            surfaceSwitching: 'exclude',
          } as DisplayMediaStreamOptions);
        } catch (err) {
          const name = err instanceof DOMException ? err.name : '';
          const msg = err instanceof Error ? err.message : '';
          if (name === 'SecurityError' || /permissions policy|disallowed/i.test(msg)) {
            setIsScreenApiBlocked(true);
            setStatusError(
              '当前预览窗口限制了系统录屏权限，请直接点「开始录制并播放」在当前页无缝录制。'
            );
          } else if (name === 'NotAllowedError') {
            setIsScreenApiBlocked(true);
            setStatusError(
              '未授予系统录屏权限，可以直接点「开始录制并播放」无需弹窗直接录制。'
            );
          } else {
            setStatusError(msg || '无法启动系统录屏，请改用「开始录制并播放」。');
          }
          setPhase('ready');
          return;
        }

        displayStreamRef.current = screenStream;
        videoTrack = screenStream.getVideoTracks()[0] || null;
        if (!videoTrack) {
          cleanupStreams();
          setStatusError('未获取到录屏画面轨，请重试。');
          setPhase('ready');
          return;
        }

        try {
          const winAny = window as unknown as {
            CropTarget?: { fromElement: (el: Element) => Promise<unknown> };
          };
          const trackAny = videoTrack as unknown as {
            cropTo?: (target: unknown) => Promise<void>;
          };
          if (winAny.CropTarget?.fromElement && trackAny.cropTo && stageRef.current) {
            const cropTarget = await winAny.CropTarget.fromElement(stageRef.current);
            await trackAny.cropTo(cropTarget);
          }
        } catch {
          // Non-fatal: falls back to full tab capture cleanly
        }
      }

      // Connect local monitoring audio graph (also drives real-time audio-reactive background)
      let audioStream: MediaStream;
      try {
        audioStream = await ensureAudioGraph();
      } catch (err) {
        cleanupStreams();
        setStatusError(err instanceof Error ? err.message : '音频录制初始化失败');
        setPhase('ready');
        return;
      }

      const szRaw = QUALITY_SIZE[config.quality] || QUALITY_SIZE['1080p'];
      const targetW = szRaw.w & ~1;
      const targetH = szRaw.h & ~1;
      const targetFps = Math.min(60, Math.max(24, config.fps || 30));
      const targetBitrate = QUALITY_BITRATE[config.quality] || 10_000_000;

      if (mode === 'canvas') {
        const canvas = captureCanvasRef.current;
        if (!canvas) {
          cleanupStreams();
          setStatusError('未能初始化画布，请重试。');
          setPhase('ready');
          return;
        }
        canvas.width = targetW;
        canvas.height = targetH;
        drawLiveCanvasFrame(performance.now(), Math.max(0, config.startOffsetSec || 0), 'normal');
      } else if (screenVideoRef.current && screenStream) {
        screenVideoRef.current.srcObject = screenStream;
        await screenVideoRef.current.play().catch(() => {});
        const scCanvas = screenCanvasRef.current;
        if (scCanvas) {
          scCanvas.width = targetW;
          scCanvas.height = targetH;
        }
      }

      // Primary path: Real-time WebCodecs H.264 + AAC into mp4-muxer (fastStart: 'in-memory')
      // Produces a 100% standards-compliant MP4 with exact full duration in Photos / Gallery!
      let mp4Session: ActiveMp4Session | null = null;
      const srcBlob = audioBlobRef.current;
      if (srcBlob) {
        try {
          const [support, decodedAudio] = await Promise.all([
            probeRealtimeMp4Config(targetW, targetH, targetFps, targetBitrate),
            decodeAudioTo48kStereo(srcBlob),
          ]);
          if (support) {
            const target = new ArrayBufferTarget();
            const muxer = new Mp4Muxer({
              target,
              video: {
                codec: 'avc',
                width: targetW,
                height: targetH,
              },
              audio: {
                codec: 'aac',
                sampleRate: 48000,
                numberOfChannels: 2,
              },
              fastStart: 'in-memory',
            });

            const session: ActiveMp4Session = {
              active: true,
              muxer,
              target,
              videoEncoder: null as unknown as VideoEncoder,
              audioEncoder: null as unknown as AudioEncoder,
              width: targetW,
              height: targetH,
              fps: targetFps,
              audio: decodedAudio,
              planarBuf: new Float32Array(MP4_AUDIO_BLOCK * 2),
              audioBufFill: 0,
              totalAudioSamplesEncoded: 0,
              songSampleCursor: 0,
              lastVideoTsUs: -1,
              lastFramePerf: 0,
              frameCount: 0,
              encodeError: null,
            };

            session.videoEncoder = new VideoEncoder({
              output: (chunk, meta) => {
                muxer.addVideoChunk(chunk, meta);
              },
              error: (e) => {
                session.encodeError = e instanceof Error ? e : new Error(String(e));
              },
            });
            session.audioEncoder = new AudioEncoder({
              output: (chunk, meta) => {
                muxer.addAudioChunk(chunk, meta);
              },
              error: (e) => {
                session.encodeError = e instanceof Error ? e : new Error(String(e));
              },
            });

            session.videoEncoder.configure({
              codec: support.videoCodec,
              width: targetW,
              height: targetH,
              bitrate: targetBitrate,
              framerate: targetFps,
              hardwareAcceleration: support.hardwareAcceleration,
              latencyMode: 'realtime',
            });
            session.audioEncoder.configure({
              codec: support.audioCodec,
              numberOfChannels: 2,
              sampleRate: 48000,
              bitrate: 192_000,
            });

            mp4Session = session;
            mp4SessionRef.current = session;
          }
        } catch {
          mp4Session = null;
          mp4SessionRef.current = null;
        }
      }

      // Fallback path (only if WebCodecs unavailable): MediaRecorder WITHOUT 250ms timeslice
      // so the browser writes the complete container duration header on stop.
      if (!mp4Session) {
        if (mode === 'canvas') {
          const canvas = captureCanvasRef.current;
          if (!canvas || typeof canvas.captureStream !== 'function') {
            cleanupStreams();
            setStatusError('当前浏览器不支持页面内实时录制，请更换新版 Chrome / Edge / Safari。');
            setPhase('ready');
            return;
          }
          const cStream = canvas.captureStream(targetFps);
          canvasStreamRef.current = cStream;
          videoTrack = cStream.getVideoTracks()[0] || null;
          if (!videoTrack) {
            cleanupStreams();
            setStatusError('未能创建录制画面流，请重试。');
            setPhase('ready');
            return;
          }
        }
        if (!videoTrack) {
          cleanupStreams();
          setStatusError('未获取到录制画面轨，请重试。');
          setPhase('ready');
          return;
        }

        const combinedStream = new MediaStream([
          videoTrack,
          ...audioStream.getAudioTracks(),
        ]);
        const chosen = pickBestRecorderMime();
        recordedChunksRef.current = [];

        let recorder: MediaRecorder;
        try {
          recorder = new MediaRecorder(combinedStream, {
            mimeType: chosen.mimeType,
            videoBitsPerSecond: targetBitrate,
            audioBitsPerSecond: 192_000,
          });
        } catch {
          recorder = new MediaRecorder(combinedStream);
        }
        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            recordedChunksRef.current.push(ev.data);
          }
        };
        recorder.onerror = () => {
          cleanupStreams();
          setStatusError('录制过程中出现异常，请重试。');
          setPhase('error');
        };
        recorder.onstop = () => {
          const finalMime = recorder.mimeType || chosen.mimeType;
          const finalExt: 'mp4' | 'webm' = finalMime.includes('mp4') ? 'mp4' : 'webm';
          cleanupStreams();
          void finalizeRecording(finalMime, finalExt);
        };

        // Start WITHOUT timeslice so full container duration header is written cleanly
        recorder.start();
      }

      if (mode === 'screen' && videoTrack) {
        videoTrack.addEventListener('ended', () => {
          stopRecording();
        });
      }

      const audioEl = audioElRef.current;
      const mvEl = mvVideoRef.current;
      const fullSongDuration =
        audioEl.duration && Number.isFinite(audioEl.duration)
          ? audioEl.duration
          : Math.max(1, track.duration || 30);

      const { safeStart, useGaps, tl, sortedBreaks, hasIntro } = initTimelineState(fullSongDuration);
      const skipAllMidBreaks = !config.includeMidBreakGaps;
      if (mp4SessionRef.current) {
        mp4SessionRef.current.songSampleCursor = Math.round(safeStart * 48000);
      }
      audioEl.currentTime = safeStart;
      if (mvEl && includeMv && mvRecord) {
        const initMvTime = hasIntro
          ? 0
          : computeSyncedMvTime(
              safeStart,
              tl,
              timelineStateRef.current.completedBreaks,
              skipAllMidBreaks
            ) + (tl.syncOffsetSec || 0);
        try {
          mvEl.currentTime = Math.max(0, initMvTime);
        } catch {
          // ignore seek before ready
        }
      }

      try {
        if (!hasIntro) {
          await audioEl.play();
        }
        if (mvEl && includeMv && mvVideoUrl) {
          mvEl.muted = !(hasIntro && !monitorMuted);
          await mvEl.play().catch(() => {});
        }
      } catch (err) {
        setStatusError(err instanceof Error ? err.message : '无法开始播放音频');
      }

      // Start clock right AFTER playback begins so t=0 aligns cleanly with sample 0
      recStartPerfRef.current = performance.now();
      lastFramePerfRef.current = recStartPerfRef.current;
      setRecordedElapsedSec(0);
      setPhase('recording');

      const frameIntervalMs = 1000 / targetFps;
      const frameDurationUs = Math.round(1_000_000 / targetFps);

      const encodeLiveFrameAndAudio = (nowPerf: number, curPhase: MvTheaterPhase) => {
        const session = mp4SessionRef.current;
        if (!session || !session.active || session.encodeError) return;
        const elapsedSec = Math.max(0, (nowPerf - recStartPerfRef.current) / 1000);

        // 1. Push strictly contiguous stereo PCM samples from decoded AudioBuffer
        // (never re-derive offset from coarse audioEl.currentTime, which causes tremolo/crackling)
        const desiredAudioSamples = Math.round(elapsedSec * 48000);
        const needSamples = desiredAudioSamples - session.totalAudioSamplesEncoded - session.audioBufFill;
        if (needSamples > 0) {
          const isGap = curPhase !== 'normal';
          pushMp4AudioSamples(session, isGap, session.songSampleCursor, needSamples);
          if (!isGap) {
            session.songSampleCursor += needSamples;
          }
        }

        // 2. Encode video frame throttled to targetFps with strictly monotonic timestamps
        if (session.frameCount > 0 && nowPerf - session.lastFramePerf < frameIntervalMs * 0.9) {
          return;
        }
        if (session.videoEncoder.encodeQueueSize > 6) {
          return;
        }

        let sourceCanvas: HTMLCanvasElement | null = null;
        if (mode === 'canvas') {
          sourceCanvas = captureCanvasRef.current;
        } else {
          const sv = screenVideoRef.current;
          const sc = screenCanvasRef.current;
          if (sv && sc && sv.readyState >= 2 && sv.videoWidth > 0 && sv.videoHeight > 0) {
            const sctx = sc.getContext('2d');
            if (sctx) {
              sctx.fillStyle = backgroundMode === 'green' ? '#00FF00' : '#000000';
              sctx.fillRect(0, 0, sc.width, sc.height);
              drawCoverImage(sctx, sv, sv.videoWidth, sv.videoHeight, 0, 0, sc.width, sc.height);
              sourceCanvas = sc;
            }
          }
        }
        if (!sourceCanvas) return;

        const rawTsUs = Math.round(elapsedSec * 1_000_000);
        const tsUs = session.lastVideoTsUs < 0 ? 0 : Math.max(session.lastVideoTsUs + 1000, rawTsUs);
        session.lastVideoTsUs = tsUs;
        session.lastFramePerf = nowPerf;

        const frame = new VideoFrame(sourceCanvas, {
          timestamp: tsUs,
          duration: frameDurationUs,
        });
        const isKeyFrame = session.frameCount % Math.max(1, targetFps * 2) === 0;
        session.videoEncoder.encode(frame, { keyFrame: isKeyFrame });
        frame.close();
        session.frameCount += 1;
      };

      const tick = (nowPerf: number) => {
        if (isStoppingRef.current) return;
        const dt = Math.min(0.1, Math.max(0, (nowPerf - lastFramePerfRef.current) / 1000));
        lastFramePerfRef.current = nowPerf;
        setRecordedElapsedSec((nowPerf - recStartPerfRef.current) / 1000);

        const st = timelineStateRef.current;
        const aEl = audioElRef.current;
        const vEl = mvVideoRef.current;

        if (!aEl) {
          stopRecording();
          return;
        }

        if (st.phase === 'intro') {
          st.mvPhaseTime += dt;
          if (st.mvPhaseTime >= tl.introEndSec - 0.05) {
            st.phase = 'normal';
            setMvPhase('normal');
            if (mp4SessionRef.current) {
              mp4SessionRef.current.songSampleCursor = Math.round(safeStart * 48000);
            }
            aEl.currentTime = safeStart;
            void aEl.play().catch(() => {});
            if (vEl && includeMv) vEl.muted = true;
          }
        } else if (st.phase === 'mid-break' && st.activeBreak) {
          st.mvPhaseTime += dt;
          if (st.mvPhaseTime >= st.activeBreak.mvEndSec - 0.05) {
            st.completedBreaks.add(st.activeBreak.id);
            const resumeTime = st.activeBreak.audioTriggerSec + 0.02;
            st.activeBreak = null;
            st.phase = 'normal';
            setMvPhase('normal');
            if (mp4SessionRef.current) {
              mp4SessionRef.current.songSampleCursor = Math.round(resumeTime * 48000);
            }
            aEl.currentTime = resumeTime;
            void aEl.play().catch(() => {});
            if (vEl && includeMv) vEl.muted = true;
          }
        } else if (st.phase === 'outro') {
          st.mvPhaseTime += dt;
          if (st.outroEndMvSec > 0 && st.mvPhaseTime >= st.outroEndMvSec - 0.05) {
            st.reachedEnd = true;
            stopRecording();
            return;
          }
        } else {
          const cur = aEl.currentTime;
          setDisplayTime(cur);

          if (useGaps && config.includeMidBreakGaps) {
            const triggered = findTriggeredMidBreak(
              cur,
              { ...tl, midBreaks: sortedBreaks },
              st.completedBreaks
            );
            if (triggered && triggered.audioTriggerSec < st.songEndSec) {
              st.activeBreak = triggered;
              st.phase = 'mid-break';
              st.mvPhaseTime = triggered.mvStartSec;
              setMvPhase('mid-break');
              aEl.pause();
              if (vEl && includeMv) {
                try {
                  vEl.currentTime = triggered.mvStartSec;
                } catch {
                  // ignore
                }
                vEl.muted = monitorMuted;
              }
              if (mode === 'canvas') {
                drawLiveCanvasFrame(nowPerf, cur, 'mid-break');
              }
              encodeLiveFrameAndAudio(nowPerf, 'mid-break');
              rafRef.current = requestAnimationFrame(tick);
              return;
            }
          }

          if (vEl && includeMv && mvRecord) {
            const expectedMv =
              computeSyncedMvTime(cur, tl, st.completedBreaks, skipAllMidBreaks) +
              (tl.syncOffsetSec || 0);
            if (Math.abs(vEl.currentTime - expectedMv) > 0.35) {
              try {
                vEl.currentTime = Math.max(0, expectedMv);
              } catch {
                // ignore
              }
            }
          }

          if (aEl.ended || cur >= st.songEndSec - 0.05) {
            if (st.outroEndMvSec > st.outroStartMvSec + 0.3) {
              st.phase = 'outro';
              st.mvPhaseTime = st.outroStartMvSec;
              setMvPhase('outro');
              aEl.pause();
              if (vEl && includeMv) vEl.muted = monitorMuted;
            } else {
              st.reachedEnd = true;
              stopRecording();
              return;
            }
          }
        }

        if (mode === 'canvas') {
          drawLiveCanvasFrame(nowPerf, aEl.currentTime || 0, st.phase);
        }
        encodeLiveFrameAndAudio(nowPerf, st.phase);

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [
      assetsReady,
      backgroundMode,
      cleanupStreams,
      config.fps,
      config.includeMidBreakGaps,
      config.quality,
      config.startOffsetSec,
      drawLiveCanvasFrame,
      ensureAudioGraph,
      finalizeRecording,
      includeMv,
      initTimelineState,
      monitorMuted,
      mvRecord,
      mvVideoUrl,
      personalization.customGlobalFont,
      resolvedFontFamily,
      stopRecording,
      track.duration,
    ]
  );

  const handleRequestBrowserFullscreen = () => {
    try {
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen?.();
      } else {
        void document.exitFullscreen?.();
      }
    } catch {
      // ignore
    }
  };

  const handleRetryRecord = () => {
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    setResultBlob(null);
    setResultUrl(null);
    setStatusError(null);
    setPhase('ready');
  };

  const isBlankGap = mvPhase !== 'normal' && !includeMv;
  const targetDurationSec = useMemo(() => {
    const full = Math.max(1, track.duration || 30);
    const start = Math.max(0, Math.min(full - 1, config.startOffsetSec || 0));
    return config.clipDurationSec && config.clipDurationSec > 0
      ? Math.min(full - start, config.clipDurationSec)
      : full - start;
  }, [config.clipDurationSec, config.startOffsetSec, track.duration]);

  const fontClass =
    personalization.fontPreset === 'editorial'
      ? 'font-serif-editorial'
      : personalization.fontPreset === 'rounded'
      ? 'font-sans-rounded'
      : personalization.fontPreset === 'mono'
      ? 'font-mono-audiophile'
      : personalization.fontPreset === 'classic'
      ? 'font-sans-classic'
      : 'font-sans-modern';

  return (
    <div
      className={`fixed inset-0 z-[120] overflow-hidden select-none ${fontClass} ${
        backgroundMode === 'green' ? 'bg-[#00FF00]' : 'bg-black'
      }`}
      style={{ '--fs-primary-rgb': paletteRgbTuple } as React.CSSProperties}
    >
      {/* Hidden audio driver connected cleanly to Web Audio recording destination */}
      {audioUrl && <audio ref={audioElRef} src={audioUrl} preload="auto" />}

      {/* Clean Pure Recording Stage (exact visual appearance of normal playback) */}
      <div
        ref={stageRef}
        className={`relative w-full h-full overflow-hidden ${
          backgroundMode === 'green' ? 'bg-[#00FF00]' : 'bg-black'
        }`}
      >
        {/* Background Layer: MV / Solid Key / User's Exact Dynamic Fluid Background */}
        {includeMv && mvVideoUrl ? (
          <>
            <video
              ref={mvVideoRef}
              src={mvVideoUrl}
              playsInline
              muted
              className="absolute inset-0 w-full h-full object-cover"
            />
            {mvPhase === 'normal' && (
              <div className="absolute inset-0 bg-black/32 pointer-events-none" />
            )}
          </>
        ) : backgroundMode === 'stage' ? (
          <>
            <DynamicBackground
              palette={palette}
              isPlaying={phase === 'recording'}
              dynamicGlow={personalization.dynamicBackgroundGlow}
              glowIntensity={personalization.glowIntensity}
              animationIntensity={personalization.animationIntensity}
              reducedMotion={Boolean(personalization.reducedMotion)}
              showBlobs={personalization.showBackgroundBlobs !== false}
              showRipples={personalization.showBackgroundRipples !== false}
              isFullscreen={true}
            />
            {isChristmasTheme && (
              <ChristmasAtmosphere
                level={xmasLevel}
                animationIntensity={personalization.animationIntensity}
                reducedMotion={Boolean(personalization.reducedMotion)}
                isFullscreen={true}
              />
            )}
          </>
        ) : null}

        {/* Foreground: Exact Album Cover + Title/Artist + 3-Line Synced Lyrics */}
        <div
          className={`relative z-10 w-full h-full grid grid-cols-1 md:grid-cols-2 items-center transition-opacity duration-500 ${
            isBlankGap || (includeMv && mvPhase !== 'normal')
              ? 'opacity-0 pointer-events-none'
              : 'opacity-100'
          }`}
        >
          {/* Left Half: Album Cover + Title + Artist */}
          <section className="h-full min-h-0 flex flex-col items-center justify-center px-6 sm:px-10 lg:px-14 py-6">
            <div className="w-full flex flex-col items-center justify-center shrink-0">
              <FullscreenCoverFluidStage
                coverUrl={track.coverDataUrl}
                title={track.title || 'LUMINA MUSIC'}
                trackId={track.id}
                expanded={true}
                reducedMotion={Boolean(personalization.reducedMotion)}
              />
              <div className="w-full max-w-[520px] text-center px-2 pt-4 shrink-0 drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]">
                <h2
                  data-lg-target="title"
                  className="lumina-lg-title-main font-display text-lg sm:text-2xl font-semibold text-white truncate"
                >
                  {track.title}
                </h2>
                <p
                  data-lg-target="title-sub"
                  className="lumina-lg-title-sub text-xs sm:text-sm text-white/82 truncate mt-1"
                >
                  {track.artist || '未知艺术家'}
                </p>
              </div>
            </div>
          </section>

          {/* Right Half: Synced 3-Line Lyrics (honoring user's exact font/jump/liquid settings) */}
          <section className="h-full min-h-0 min-w-0 flex items-center justify-center px-6 sm:px-10 lg:px-14 py-6 sm:py-10">
            <FullscreenThreeLineLyrics
              lyricsRaw={effectiveLyricsRaw}
              currentTime={displayTime}
              offsetMs={track.lyricsOffsetMs || 0}
              liquidGlassActive={isLiquidLyricsActive}
              jumpStyle={personalization.lyricJumpStyle || 'silk'}
              reducedMotion={Boolean(personalization.reducedMotion)}
            />
          </section>
        </div>
      </div>

      {/* Live In-Page Real-Time Capture Canvas (visible in layout preview AND during canvas recording) */}
      <canvas
        ref={captureCanvasRef}
        className={`fixed inset-0 z-[125] w-full h-full object-contain transition-opacity ${
          (showLayoutEditor && phase === 'ready') ||
          (activeRecordMode === 'canvas' && (phase === 'recording' || phase === 'saving'))
            ? 'opacity-100 pointer-events-auto bg-black'
            : 'opacity-0 pointer-events-none'
        }`}
      />
      {/* Interactive Drag-and-Drop / Resize Editor Overlay (hidden completely while recording) */}
      {showLayoutEditor && phase === 'ready' && (
        <LiveRecordLayoutOverlay
          layout={layout}
          onChangeLayout={handleLayoutChange}
          titleText={titleText}
          onChangeTitleText={setTitleText}
          artistText={artistText}
          onChangeArtistText={setArtistText}
          trackTitle={track.title || ''}
          trackAlbum={track.album}
          primaryColor={palette.primary}
          secondaryColor={palette.secondary}
          canStart={assetsReady}
          onCloseEditor={() => setShowLayoutEditor(false)}
          onStartRecord={() => void startLiveRecording('canvas')}
        />
      )}
      {/* Hidden helpers for screen-capture WebCodecs MP4 encoding */}
      <video ref={screenVideoRef} muted playsInline autoPlay className="hidden" />
      <canvas ref={screenCanvasRef} className="hidden" />

      {/* Subtle Hover-Only Control Pill While Recording (keeps screen clean) */}
      {phase === 'recording' && (
        <div className="fixed top-3 right-3 z-[130] flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/55 hover:bg-black/82 backdrop-blur-md border border-white/15 text-[11px] text-white/80 opacity-25 hover:opacity-100 transition-opacity">
          <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
          <span className="font-mono-tabular">
            {formatTime(recordedElapsedSec)} / {formatTime(targetDurationSec)}
          </span>
          <button
            type="button"
            onClick={() => setMonitorMuted((m) => !m)}
            title={monitorMuted ? '取消静音监听' : '静音监听（不影响录制声音）'}
            className="p-1 rounded-full hover:bg-white/15 text-white/80 cursor-pointer"
          >
            {monitorMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={stopRecording}
            className="px-2 py-0.5 rounded-full bg-rose-500/80 hover:bg-rose-500 text-white font-medium flex items-center gap-1 cursor-pointer"
          >
            <Square className="w-2.5 h-2.5" fill="currentColor" />
            <span>结束并保存</span>
          </button>
        </div>
      )}

      {/* Ready / Starting Control Overlay */}
      {(phase === 'ready' || phase === 'starting') && !showLayoutEditor && (
        <div className="fixed inset-x-0 bottom-6 z-[130] flex justify-center px-4">
          <div className="w-full max-w-[560px] rounded-[24px] bg-[#160f14]/88 backdrop-blur-2xl border border-white/16 shadow-[0_24px_70px_rgba(0,0,0,0.72)] p-4 sm:p-5 space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <h3 className="text-[15px] font-semibold text-white truncate">
                  独立录屏播放页 · {track.title}
                </h3>
                <p className="text-[12px] text-white/60 leading-relaxed">
                  按你当前的播放设置原速播放，直接录下画面与纯净歌曲音频，播完自动下载。
                </p>
              </div>
              {!standalone && onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="关闭录屏页"
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/75 shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {(loadError || statusError) && (
              <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-amber-500/12 border border-amber-400/28 text-[12px] text-amber-100">
                <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <span>{loadError || statusError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!assetsReady || phase === 'starting'}
                onClick={() => void startLiveRecording('canvas')}
                className="flex-1 min-w-[180px] h-11 px-4 rounded-xl text-[13.5px] font-semibold text-white flex items-center justify-center gap-2 shadow-lg cursor-pointer disabled:opacity-45"
                style={{
                  background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})`,
                }}
              >
                <Play className="w-4 h-4 shrink-0" fill="currentColor" />
                <span>
                  {phase === 'starting' && activeRecordMode === 'canvas'
                    ? '正在启动录制…'
                    : '开始录制并播放'}
                </span>
              </button>

              <button
                type="button"
                disabled={phase === 'starting'}
                onClick={() => setShowLayoutEditor(true)}
                title="提前打开录制画面，拖放与缩放专辑封面、标题/专辑名、制作人/歌手和歌词"
                className="h-11 px-3.5 rounded-xl bg-white/12 hover:bg-white/20 border border-white/18 text-[12.5px] font-medium text-white flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-45"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>画面预览调整</span>
              </button>

              <button
                type="button"
                disabled={!assetsReady || phase === 'starting'}
                onClick={() => void startLiveRecording('screen')}
                title={
                  isScreenApiBlocked
                    ? '当前窗口受限于浏览器权限，请直接使用左侧「开始录制并播放」'
                    : '使用系统录屏直接捕获当前画面（含完整 CSS 特效）'
                }
                className="h-11 px-3.5 rounded-xl bg-white/10 hover:bg-white/18 border border-white/16 text-[12.5px] font-medium text-white flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-45"
              >
                <Monitor className="w-3.5 h-3.5 shrink-0" />
                <span>{phase === 'starting' && activeRecordMode === 'screen' ? '等待授权…' : '系统录屏'}</span>
              </button>

              {!standalone && (
                <a
                  href={standaloneUrl}
                  target="_blank"
                  rel="opener"
                  title="仅在已发布或可直接访问的站点下打开独立标签页"
                  className="h-11 px-3 rounded-xl bg-white/[0.06] hover:bg-white/14 border border-white/12 text-[12px] font-medium text-white/75 hover:text-white flex items-center gap-1 whitespace-nowrap transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  <span>独立页</span>
                </a>
              )}

              <button
                type="button"
                onClick={handleRequestBrowserFullscreen}
                title="切换浏览器全屏"
                className="h-11 w-11 rounded-xl bg-white/10 hover:bg-white/18 border border-white/14 flex items-center justify-center text-white/80 cursor-pointer shrink-0"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-between text-[11px] text-white/46 px-0.5">
              <span>
                {backgroundMode === 'stage'
                  ? '原版动态背景'
                  : backgroundMode === 'green'
                  ? '纯绿幕底'
                  : '纯黑底'}
                {includeMv ? ' · 含 MV' : ' · 纯专辑与歌词'} · 约 {formatTime(targetDurationSec)}
              </span>
              <button
                type="button"
                onClick={() => setMonitorMuted((m) => !m)}
                className="flex items-center gap-1 hover:text-white/80 cursor-pointer"
              >
                {monitorMuted ? (
                  <>
                    <VolumeX className="w-3.5 h-3.5" />
                    <span>播放时静音（仍录原声）</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>播放时开启监听</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Saving Overlay */}
      {phase === 'saving' && (
        <div className="fixed inset-0 z-[130] bg-black/70 backdrop-blur-md flex items-center justify-center p-4">
          <div className="rounded-3xl bg-[#181014]/92 border border-white/14 px-7 py-6 text-center space-y-2 shadow-2xl">
            <p className="text-base font-semibold text-white">正在封装并下载录屏文件…</p>
            <p className="text-xs text-white/55">马上就好，请稍候</p>
          </div>
        </div>
      )}

      {/* Completed Preview & Re-download Overlay */}
      {(phase === 'done' || phase === 'error') && (
        <div className="fixed inset-0 z-[130] bg-black/80 backdrop-blur-xl flex items-center justify-center p-4">
          <div className="w-full max-w-[600px] rounded-[28px] bg-[#181014]/95 border border-white/15 p-5 sm:p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                {phase === 'done' ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-300 shrink-0" />
                ) : (
                  <AlertCircle className="w-5 h-5 text-rose-300 shrink-0" />
                )}
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-white truncate">
                    {phase === 'done' ? '录屏完成并已开始下载' : '录屏未完成'}
                  </h3>
                  <p className="text-xs text-white/55 truncate mt-0.5">
                    {phase === 'done'
                      ? `${resultFileName} · ${formatTime(resultDurationSec)} · ${
                          resultBlob ? formatFileSize(resultBlob.size) : ''
                        }`
                      : statusError || '请重试'}
                  </p>
                </div>
              </div>
              {!standalone && onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/70 shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {phase === 'done' && resultUrl && (
              <div className="space-y-1.5">
                <div className="aspect-video w-full rounded-2xl overflow-hidden bg-black border border-white/12">
                  <video
                    src={resultUrl}
                    controls
                    playsInline
                    className="w-full h-full object-contain block"
                  />
                </div>
                <p className="text-[11px] text-white/48">
                  {resultMimeType.includes('mp4')
                    ? '已封装为标准 MP4（含完整时长与拖动索引），手机/电脑相册可完整播放。'
                    : '当前浏览器录屏输出为 WebM 格式（已自动保存到任务中心与下载目录）。'}
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleRetryRecord}
                className="h-10 px-4 rounded-xl bg-white/10 hover:bg-white/18 border border-white/14 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>重新录制</span>
              </button>
              {phase === 'done' && resultBlob && (
                <button
                  type="button"
                  onClick={() => triggerBlobDownload(resultBlob, resultFileName)}
                  className="h-10 px-4 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                  style={{
                    background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})`,
                  }}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>再次下载</span>
                </button>
              )}
              {!standalone && onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="h-10 px-4 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-medium text-white cursor-pointer"
                >
                  完成返回
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
