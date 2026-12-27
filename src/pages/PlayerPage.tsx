import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  Eye,
  EyeOff,
  FileMusic,
  Film,
  Heart,
  ListMusic,
  Maximize2,
  Mic2,
  Minimize2,
  Minus,
  MoveDiagonal2,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  Repeat1,
  RotateCcw,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { TrackInfoEditModal } from '../components/TrackInfoEditModal';
import { TrackPackageExportModal } from '../components/export/TrackPackageExportModal';
import { FullscreenThreeLineLyrics } from '../components/lyrics/FullscreenThreeLineLyrics';
import { LyricsEditorModal } from '../components/lyrics/LyricsEditorModal';
import { LyricsSearchModal } from '../components/lyrics/LyricsSearchModal';
import { LyricsView } from '../components/lyrics/LyricsView';
import { FullscreenCoverFluidStage } from '../components/visualizers/FullscreenCoverFluidStage';
import { LiquidWaveCanvas } from '../components/visualizers/LiquidWaveCanvas';
import { LiquidGlassButton } from '../components/ui/LiquidGlassButton';
import {
  GoldenBellBow,
  HollyCornerSprig,
  MiniChristmasTree,
  SantaHatOrnament,
} from '../components/christmas/ChristmasOrnaments';
import { useMusic, usePlaybackTime } from '../context/MusicContext';
import {
  formatBitrate,
  formatSampleRate,
  formatTime,
  resolveLiquidTypography,
} from '../utils/constants';

export const PlayerPage: React.FC = () => {
  const {
    currentTrack,
    isPlaying,
    shuffle,
    repeat,
    showLyricsInPlayer,
    isFullscreen,
    toggleFullscreen,
    exitFullscreen,
    setIsQueueOpen,
    setActivePage,
    activePalette,
    personalization,
    togglePlayPause,
    playNext,
    playPrev,
    seekTo,
    toggleShuffle,
    cycleRepeat,
    toggleFavorite,
    updateTrackInfo,
    updateTrackCover,
    updateTrackLyrics,
    translateTrackLyrics,
    isTranslatingLyrics,
    updateLyricsOffset,
    showToast,
    activeMv,
    activeMvVideoUrl,
    mvPhase,
    standaloneMvConnected,
    skipMvPhase,
    seekMvTimeline,
    openWebSongSearch,
    audioSettings,
    currentTrackStemMeta,
    updateAudioSettings,
  } = useMusic();

  const liquidTypo = resolveLiquidTypography(personalization);
  const isLiquidLyricsActive =
    liquidTypo.enabled &&
    (liquidTypo.placementMode === 'all' || liquidTypo.targets.lyrics);

  const {
    currentTime,
    duration,
    mvPhaseTime,
    mvUiOpacity,
    mvVideoMuted,
    mvAudioGain,
    mvSkipLabel,
    mvSkipSubLabel,
    mvTargetTime,
    seekJumpSeq,
    seekJumpDirection,
  } = usePlaybackTime();

  const currentTrackId = currentTrack?.id;
  const handleChangeCover = useCallback(
    (file: File) => {
      if (currentTrackId) {
        void updateTrackCover(currentTrackId, file);
      }
    },
    [currentTrackId, updateTrackCover]
  );

  const [searchOpen, setSearchOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [trackInfoEditOpen, setTrackInfoEditOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [stemVolumeOpen, setStemVolumeOpen] = useState(false);
  const stemVolumePopoverRef = useRef<HTMLDivElement | null>(null);
  const stemVolumeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [showExitHint, setShowExitHint] = useState(false);
  const [hideFullscreenUi, setHideFullscreenUi] = useState(false);
  const [isCoverResizeMode, setIsCoverResizeMode] = useState(false);
  const [isDraggingCoverResize, setIsDraggingCoverResize] = useState(false);
  const [hiddenCoverScale, setHiddenCoverScale] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('lumina_fs_hidden_cover_scale'));
      if (Number.isFinite(saved) && saved >= 0.45 && saved <= 1.35) {
        return saved;
      }
    } catch {
      // ignore storage failure
    }
    return 1;
  });
  const [fsPaneMetrics, setFsPaneMetrics] = useState<{
    paneW: number;
    paneH: number;
    vw: number;
    vh: number;
  }>(() => ({
    paneW: typeof window !== 'undefined' ? window.innerWidth / 2 : 640,
    paneH: typeof window !== 'undefined' ? window.innerHeight : 800,
    vw: typeof window !== 'undefined' ? window.innerWidth : 1280,
    vh: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));
  const [showMvSkipOnTap, setShowMvSkipOnTap] = useState(false);
  const [scrubProgress, setScrubProgress] = useState<number | null>(null);
  const [scrubMvProgress, setScrubMvProgress] = useState<number | null>(null);
  const isPointerScrubbingRef = useRef(false);
  const lastCommittedSeekRef = useRef<{ t: number; at: number }>({ t: -1, at: 0 });
  const idleTimerRef = useRef<number | null>(null);
  const mvSkipTimerRef = useRef<number | null>(null);
  const exitSequenceTimerRef = useRef<number | null>(null);
  const fullscreenRootRef = useRef<HTMLDivElement | null>(null);
  const fsLeftPaneRef = useRef<HTMLElement | null>(null);
  const lastHandledSeekJumpSeqRef = useRef<number>(seekJumpSeq);
  const [seekJumpBurst, setSeekJumpBurst] = useState<number>(0);
  const [playRippleSeq, setPlayRippleSeq] = useState<number>(0);
  const [skipAnim, setSkipAnim] = useState<{ dir: 'prev' | 'next'; seq: number } | null>(null);
  const [mainHoverScrub, setMainHoverScrub] = useState<{ pct: number; time: number } | null>(null);
  const [fsHoverScrub, setFsHoverScrub] = useState<{ pct: number; time: number } | null>(null);
  const skipAnimTimerRef = useRef<number | null>(null);

  const triggerPlayWithRipple = useCallback(() => {
    if (!personalization.reducedMotion) {
      setPlayRippleSeq((s) => s + 1);
    }
    togglePlayPause();
  }, [personalization.reducedMotion, togglePlayPause]);

  useEffect(() => {
    if (!currentTrackStemMeta) {
      setStemVolumeOpen(false);
    }
  }, [currentTrackId, currentTrackStemMeta]);

  useEffect(() => {
    if (!stemVolumeOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (stemVolumePopoverRef.current?.contains(target)) return;
      if (stemVolumeBtnRef.current?.contains(target)) return;
      setStemVolumeOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setStemVolumeOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [stemVolumeOpen]);

  const triggerSkipWithAnim = useCallback(
    (dir: 'prev' | 'next') => {
      if (!personalization.reducedMotion) {
        const seq = Date.now();
        setSkipAnim({ dir, seq });
        if (skipAnimTimerRef.current) window.clearTimeout(skipAnimTimerRef.current);
        skipAnimTimerRef.current = window.setTimeout(() => {
          setSkipAnim((cur) => (cur?.seq === seq ? null : cur));
        }, 560);
      }
      if (dir === 'prev') {
        playPrev();
      } else {
        playNext(true);
      }
    },
    [personalization.reducedMotion, playPrev, playNext]
  );

  useEffect(() => {
    return () => {
      if (skipAnimTimerRef.current) window.clearTimeout(skipAnimTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (
      seekJumpSeq > 0 &&
      seekJumpSeq !== lastHandledSeekJumpSeqRef.current &&
      seekJumpDirection !== 'none' &&
      !personalization.reducedMotion
    ) {
      lastHandledSeekJumpSeqRef.current = seekJumpSeq;
      setSeekJumpBurst(seekJumpSeq);
      const timer = window.setTimeout(() => {
        setSeekJumpBurst((cur) => (cur === seekJumpSeq ? 0 : cur));
      }, 540);
      return () => window.clearTimeout(timer);
    }
    lastHandledSeekJumpSeqRef.current = seekJumpSeq;
  }, [seekJumpSeq, seekJumpDirection, personalization.reducedMotion]);

  const commitAudioSeek = useCallback(
    (val: number) => {
      const clamped = Math.max(0, Number.isFinite(val) ? val : 0);
      const now = performance.now();
      if (
        Math.abs(clamped - lastCommittedSeekRef.current.t) < 0.08 &&
        now - lastCommittedSeekRef.current.at < 250
      ) {
        return;
      }
      lastCommittedSeekRef.current = { t: clamped, at: now };
      seekTo(clamped);
    },
    [seekTo]
  );

  const handleScrubPointerDown = useCallback(() => {
    isPointerScrubbingRef.current = true;
  }, []);

  const handleScrubCommit = useCallback(
    (rawVal: string) => {
      const val = parseFloat(rawVal);
      isPointerScrubbingRef.current = false;
      setScrubProgress(null);
      if (Number.isFinite(val)) {
        commitAudioSeek(val);
      }
    },
    [commitAudioSeek]
  );

  const handleScrubChange = useCallback(
    (rawVal: string) => {
      const val = parseFloat(rawVal);
      if (!Number.isFinite(val)) return;
      setScrubProgress(val);
      // Commit immediately only when adjusted via keyboard (not during continuous pointer/touch drag)
      if (!isPointerScrubbingRef.current) {
        commitAudioSeek(val);
        setScrubProgress(null);
      }
    },
    [commitAudioSeek]
  );

  const handleMvScrubCommit = useCallback(
    (rawVal: string) => {
      const val = parseFloat(rawVal);
      isPointerScrubbingRef.current = false;
      setScrubMvProgress(null);
      if (Number.isFinite(val)) {
        seekMvTimeline(val);
      }
    },
    [seekMvTimeline]
  );

  const handleMvScrubChange = useCallback(
    (rawVal: string) => {
      const val = parseFloat(rawVal);
      if (!Number.isFinite(val)) return;
      setScrubMvProgress(val);
      if (!isPointerScrubbingRef.current) {
        seekMvTimeline(val);
        setScrubMvProgress(null);
      }
    },
    [seekMvTimeline]
  );
  const currentRgbRef = useRef<{
    primary: [number, number, number];
    secondary: [number, number, number];
  }>({
    primary: [...activePalette.rgbPrimary],
    secondary: [...activePalette.rgbSecondary],
  });

  // Measure left fullscreen pane & viewport so album cover transitions use exact px values
  useEffect(() => {
    if (!isFullscreen) return;
    const measure = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const paneRect = fsLeftPaneRef.current?.getBoundingClientRect();
      setFsPaneMetrics({
        paneW: paneRect && paneRect.width > 0 ? paneRect.width : vw >= 768 ? vw / 2 : vw,
        paneH: paneRect && paneRect.height > 0 ? paneRect.height : vh,
        vw,
        vh,
      });
    };
    measure();
    const ro =
      typeof ResizeObserver !== 'undefined' && fsLeftPaneRef.current
        ? new ResizeObserver(measure)
        : null;
    if (ro && fsLeftPaneRef.current) ro.observe(fsLeftPaneRef.current);
    window.addEventListener('resize', measure, { passive: true });
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [isFullscreen]);

  // Persist user's chosen hidden-UI cover scale
  useEffect(() => {
    try {
      localStorage.setItem('lumina_fs_hidden_cover_scale', String(hiddenCoverScale));
    } catch {
      // ignore storage failure
    }
  }, [hiddenCoverScale]);

  // Reset hidden UI & resize mode whenever leaving fullscreen
  useEffect(() => {
    if (!isFullscreen) {
      setHideFullscreenUi(false);
      setIsCoverResizeMode(false);
      setIsDraggingCoverResize(false);
      if (exitSequenceTimerRef.current) {
        window.clearTimeout(exitSequenceTimerRef.current);
        exitSequenceTimerRef.current = null;
      }
    }
  }, [isFullscreen]);

  // Clean up pending exit sequence timer on unmount
  useEffect(() => {
    return () => {
      if (exitSequenceTimerRef.current) {
        window.clearTimeout(exitSequenceTimerRef.current);
        exitSequenceTimerRef.current = null;
      }
    };
  }, []);

  const handleToggleHideUi = useCallback(() => {
    setHideFullscreenUi((prev) => {
      const next = !prev;
      if (!next) {
        setIsCoverResizeMode(false);
        setIsDraggingCoverResize(false);
      }
      return next;
    });
  }, []);

  const handleExitFullscreenFromBar = useCallback(() => {
    if (hideFullscreenUi) {
      // First restore UI (and close resize mode), then exit fullscreen
      setIsCoverResizeMode(false);
      setIsDraggingCoverResize(false);
      setHideFullscreenUi(false);
      if (exitSequenceTimerRef.current) {
        window.clearTimeout(exitSequenceTimerRef.current);
      }
      exitSequenceTimerRef.current = window.setTimeout(() => {
        exitSequenceTimerRef.current = null;
        void exitFullscreen();
      }, 380);
      return;
    }
    void exitFullscreen();
  }, [hideFullscreenUi, exitFullscreen]);

  // Hide tap-revealed skip button whenever leaving MV theater phase or fullscreen
  useEffect(() => {
    if (!isFullscreen || mvPhase === 'normal') {
      setShowMvSkipOnTap(false);
      if (mvSkipTimerRef.current) {
        window.clearTimeout(mvSkipTimerRef.current);
        mvSkipTimerRef.current = null;
      }
    }
  }, [isFullscreen, mvPhase]);

  // Reveal subtle exit affordance on interaction ONLY during normal music phase (never during MV-only playback)
  useEffect(() => {
    if (!isFullscreen || mvPhase !== 'normal') {
      setShowExitHint(false);
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
      return;
    }

    const revealTemporarily = () => {
      setShowExitHint(true);
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = window.setTimeout(() => {
        setShowExitHint(false);
      }, 2400);
    };

    window.addEventListener('pointermove', revealTemporarily, { passive: true });
    window.addEventListener('pointerdown', revealTemporarily, { passive: true });
    window.addEventListener('touchstart', revealTemporarily, { passive: true });

    return () => {
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
      window.removeEventListener('pointermove', revealTemporarily);
      window.removeEventListener('pointerdown', revealTemporarily);
      window.removeEventListener('touchstart', revealTemporarily);
    };
  }, [isFullscreen, mvPhase]);

  // Smooth 1.4s RGB palette interpolation via CSS vars on fullscreen container
  useEffect(() => {
    const el = fullscreenRootRef.current;
    if (!isFullscreen || !el) return;

    const startPrimary: [number, number, number] = [...currentRgbRef.current.primary];
    const startSecondary: [number, number, number] = [
      ...currentRgbRef.current.secondary,
    ];
    const targetPrimary = activePalette.rgbPrimary;
    const targetSecondary = activePalette.rgbSecondary;

    const applyVars = (
      p: [number, number, number],
      s: [number, number, number]
    ) => {
      const pR = Math.round(p[0]);
      const pG = Math.round(p[1]);
      const pB = Math.round(p[2]);
      const sR = Math.round(s[0]);
      const sG = Math.round(s[1]);
      const sB = Math.round(s[2]);
      el.style.setProperty('--fs-primary', `rgb(${pR}, ${pG}, ${pB})`);
      el.style.setProperty('--fs-secondary', `rgb(${sR}, ${sG}, ${sB})`);
      el.style.setProperty('--fs-primary-rgb', `${pR}, ${pG}, ${pB}`);
      el.style.setProperty('--fs-secondary-rgb', `${sR}, ${sG}, ${sB}`);
    };

    const durationMs = 1400;
    const startTime = performance.now();
    let rafId = 0;

    const step = (now: number) => {
      const rawT = Math.min(1, (now - startTime) / durationMs);
      // Cubic ease-in-out
      const t =
        rawT < 0.5
          ? 4 * rawT * rawT * rawT
          : 1 - Math.pow(-2 * rawT + 2, 3) / 2;

      const curP: [number, number, number] = [
        startPrimary[0] + (targetPrimary[0] - startPrimary[0]) * t,
        startPrimary[1] + (targetPrimary[1] - startPrimary[1]) * t,
        startPrimary[2] + (targetPrimary[2] - startPrimary[2]) * t,
      ];
      const curS: [number, number, number] = [
        startSecondary[0] + (targetSecondary[0] - startSecondary[0]) * t,
        startSecondary[1] + (targetSecondary[1] - startSecondary[1]) * t,
        startSecondary[2] + (targetSecondary[2] - startSecondary[2]) * t,
      ];

      currentRgbRef.current = { primary: curP, secondary: curS };
      applyVars(curP, curS);

      if (rawT < 1) {
        rafId = requestAnimationFrame(step);
      }
    };

    applyVars(startPrimary, startSecondary);
    rafId = requestAnimationFrame(step);

    return () => cancelAnimationFrame(rafId);
  }, [isFullscreen, activePalette]);

  const handleImportLrc = async (file: File) => {
    if (!currentTrack) return;
    try {
      const text = await file.text();
      await updateTrackLyrics(currentTrack.id, text);
    } catch {
      showToast('读取 .lrc 歌词文件失败');
    }
  };

  const effectiveDuration = duration > 0 ? duration : currentTrack?.duration || 0;
  const displayTime = scrubProgress ?? currentTime;
  const progressPct =
    effectiveDuration > 0 ? Math.min(100, (displayTime / effectiveDuration) * 100) : 0;

  if (isFullscreen) {
    const triggerMvSkipOverlay = () => {
      if (mvPhase === 'normal' || !mvSkipLabel) return;
      setShowMvSkipOnTap(true);
      if (mvSkipTimerRef.current) window.clearTimeout(mvSkipTimerRef.current);
      mvSkipTimerRef.current = window.setTimeout(() => {
        setShowMvSkipOnTap(false);
      }, 3500);
    };

    return (
      <div
        ref={fullscreenRootRef}
        onClick={(e) => {
          if (mvPhase !== 'normal' && !(e.target as HTMLElement).closest('button, a, input')) {
            triggerMvSkipOverlay();
          }
        }}
        className="relative h-full w-full overflow-hidden"
      >

        {/* Top-Left Corner Skip Intro / Mid-Break / Outro Button (iOS 27 Liquid Glass) */}
        {mvPhase !== 'normal' && mvSkipLabel && showMvSkipOnTap && (
          <div className="fixed top-5 left-5 z-40 flex items-center">
            <LiquidGlassButton
              size="lg"
              texture={personalization.liquidButtonTexture || 'crystal'}
              tint={personalization.liquidButtonTint || 'cover'}
              motion={personalization.liquidButtonMotion || 'jelly'}
              onClick={() => {
                setShowMvSkipOnTap(false);
                skipMvPhase();
              }}
            >
              <SkipForward className="w-4 h-4 shrink-0" />
              <span>{mvSkipLabel}</span>
            </LiquidGlassButton>
          </div>
        )}

        {/* Transient top-right Hide/Show UI, Cover Resize & Exit Fullscreen buttons (iOS 27 Liquid Glass) */}
        {(mvPhase === 'normal' || mvPhase === 'intro') && (
          <div
            className={`fixed top-5 right-5 z-40 flex items-center gap-2.5 transition-opacity duration-300 ${
              showExitHint || isCoverResizeMode || (mvPhase === 'intro' && showMvSkipOnTap)
                ? 'opacity-100'
                : 'opacity-0 pointer-events-none'
            }`}
          >
            {mvPhase === 'normal' && hideFullscreenUi && (
              <LiquidGlassButton
                size="lg"
                texture={personalization.liquidButtonTexture || 'crystal'}
                tint={personalization.liquidButtonTint || 'cover'}
                motion={personalization.liquidButtonMotion || 'jelly'}
                onClick={() => {
                  setIsCoverResizeMode((prev) => !prev);
                  setIsDraggingCoverResize(false);
                }}
                aria-label={isCoverResizeMode ? '关闭封面大小调节' : '调节专辑封面大小'}
                title={isCoverResizeMode ? '完成调节并锁定大小' : '开启专辑封面大小调节（位置固定居中）'}
              >
                {isCoverResizeMode ? (
                  <Check className="w-4 h-4 shrink-0 text-emerald-300" />
                ) : (
                  <MoveDiagonal2 className="w-4 h-4 shrink-0" />
                )}
                <span>{isCoverResizeMode ? '完成调节' : '调节大小'}</span>
              </LiquidGlassButton>
            )}

            {mvPhase === 'normal' && (
              <LiquidGlassButton
                size="lg"
                texture={personalization.liquidButtonTexture || 'crystal'}
                tint={personalization.liquidButtonTint || 'cover'}
                motion={personalization.liquidButtonMotion || 'jelly'}
                onClick={handleToggleHideUi}
                aria-label={hideFullscreenUi ? '显示 UI' : '隐藏 UI'}
                title={hideFullscreenUi ? '显示进度栏与播放控制' : '隐藏进度栏与播放控制'}
              >
                {hideFullscreenUi ? (
                  <Eye className="w-4 h-4 shrink-0" />
                ) : (
                  <EyeOff className="w-4 h-4 shrink-0" />
                )}
                <span>{hideFullscreenUi ? '显示 UI' : '隐藏 UI'}</span>
              </LiquidGlassButton>
            )}

            <LiquidGlassButton
              size="lg"
              texture={personalization.liquidButtonTexture || 'crystal'}
              tint={personalization.liquidButtonTint || 'cover'}
              motion={personalization.liquidButtonMotion || 'jelly'}
              onClick={handleExitFullscreenFromBar}
              aria-label="退出全屏"
              title="退出全屏 (ESC)"
            >
              <Minimize2 className="w-4 h-4 shrink-0" />
              <span>退出全屏</span>
            </LiquidGlassButton>
          </div>
        )}

        {/* Strict 50 / 50 Left-Right Split Layout (fades smoothly out during Intro/Mid-Break/Outro) */}
        <div
          className="relative z-20 h-full w-full grid grid-cols-1 grid-rows-[auto_minmax(0,1fr)] md:grid-rows-1 md:grid-cols-2"
          style={{
            opacity: mvUiOpacity,
            transition: 'opacity 180ms cubic-bezier(0.22, 1, 0.36, 1)',
            willChange: 'opacity',
            pointerEvents: mvUiOpacity < 0.15 ? 'none' : 'auto',
          }}
        >
          {/* LEFT HALF: Keep flex alignment permanently centered so cover shrinks/grows fluidly in both directions */}
          {(() => {
            const { paneW, paneH, vw, vh } = fsPaneMetrics;
            const isDesktop = vw >= 768;
            const hPad = vw >= 1024 ? 112 : vw >= 640 ? 80 : 48;
            const availW = Math.max(180, paneW - hPad);
            const normalCoverPx = Math.round(
              Math.max(150, Math.min(340, vh * 0.35, vw * 0.30, availW))
            );
            const hiddenBasePx = Math.round(
              Math.max(
                210,
                Math.min(
                  availW,
                  isDesktop ? Math.min(paneH * 0.72, vh * 0.68) : vh * 0.44
                )
              )
            );
            const minHiddenPx = Math.round(Math.max(140, hiddenBasePx * 0.45));
            const maxHiddenPx = Math.round(
              Math.max(
                hiddenBasePx,
                Math.min(availW, isDesktop ? Math.min(paneH * 0.84, vh * 0.80) : vh * 0.56)
              )
            );
            const hiddenCoverPx = Math.round(
              Math.max(minHiddenPx, Math.min(maxHiddenPx, hiddenBasePx * hiddenCoverScale))
            );
            const activeCoverPx = hideFullscreenUi ? hiddenCoverPx : normalCoverPx;
            const handleResizeDelta = (deltaPx: number) => {
              const nextPx = Math.max(
                minHiddenPx,
                Math.min(maxHiddenPx, hiddenCoverPx + deltaPx)
              );
              const nextScale = hiddenBasePx > 0 ? nextPx / hiddenBasePx : 1;
              setHiddenCoverScale(Math.max(0.4, Math.min(1.45, nextScale)));
            };
            const scalePct = Math.round(
              hiddenBasePx > 0 ? (hiddenCoverPx / hiddenBasePx) * 100 : 100
            );
            const reduced = Boolean(personalization.reducedMotion);

            return (
              <section
                ref={fsLeftPaneRef}
                className="relative h-full min-h-0 flex flex-col items-center justify-center px-6 sm:px-10 lg:px-14 py-5 sm:py-7 lg:py-8"
              >
                {/* Upper area: Cover + Title/Artist always centered smoothly */}
                <div className="w-full flex flex-col items-center justify-center shrink-0">
                  <FullscreenCoverFluidStage
                    coverUrl={currentTrack?.coverDataUrl}
                    title={currentTrack?.title || 'LUMINA MUSIC'}
                    trackId={currentTrack?.id}
                    seekJumpSeq={seekJumpSeq}
                    seekJumpDirection={seekJumpDirection}
                    reducedMotion={reduced}
                    expanded={hideFullscreenUi}
                    sizePx={activeCoverPx}
                    resizable={hideFullscreenUi && isCoverResizeMode && mvPhase === 'normal'}
                    isDraggingResize={isDraggingCoverResize}
                    onResizeDelta={handleResizeDelta}
                    onResizeStart={() => setIsDraggingCoverResize(true)}
                    onResizeEnd={() => setIsDraggingCoverResize(false)}
                  />

                  {/* Song Name & Artist right below Square Album Cover */}
                  <div
                    className="w-full text-center px-2 shrink-0 drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]"
                    style={{
                      maxWidth: hideFullscreenUi ? '560px' : '390px',
                      paddingTop: hideFullscreenUi ? '16px' : '12px',
                      transition: reduced
                        ? 'none'
                        : 'max-width 520ms cubic-bezier(0.22, 1, 0.36, 1), padding-top 520ms cubic-bezier(0.22, 1, 0.36, 1)',
                    }}
                  >
                    <h2
                      data-lg-target="title"
                      className="lumina-lg-title-main font-display text-lg sm:text-xl font-semibold text-white truncate"
                    >
                      {currentTrack ? currentTrack.title : 'LUMINA MUSIC'}
                    </h2>
                    <p
                      data-lg-target="title-sub"
                      className="lumina-lg-title-sub text-xs sm:text-sm text-white/80 truncate mt-0.5"
                    >
                      {currentTrack ? currentTrack.artist : '等待播放曲目'}
                    </p>
                  </div>
                </div>

                {/* Floating fine-tune bar shown only while Resize Mode is active in Hidden UI */}
                {hideFullscreenUi && isCoverResizeMode && mvPhase === 'normal' && (
                  <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 w-[min(92%,360px)] rounded-2xl bg-black/65 backdrop-blur-xl border border-white/18 px-4 py-2.5 shadow-2xl space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-white/75">
                      <span>拖动封面四角或滑动调节大小</span>
                      <span className="font-mono-tabular font-semibold text-white">
                        {scalePct}%
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleResizeDelta(-24)}
                        aria-label="缩小专辑封面"
                        className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer shrink-0"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="range"
                        min={minHiddenPx}
                        max={maxHiddenPx}
                        step={1}
                        value={hiddenCoverPx}
                        onChange={(e) => {
                          const nextPx = Number(e.target.value);
                          if (Number.isFinite(nextPx) && hiddenBasePx > 0) {
                            setHiddenCoverScale(
                              Math.max(0.4, Math.min(1.45, nextPx / hiddenBasePx))
                            );
                          }
                        }}
                        aria-label="专辑封面大小滑块"
                        className="lumina-range flex-1"
                      />
                      <button
                        type="button"
                        onClick={() => handleResizeDelta(24)}
                        aria-label="放大专辑封面"
                        className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setHiddenCoverScale(1)}
                        title="重置默认大小"
                        aria-label="重置默认大小"
                        className="px-2 h-7 rounded-lg bg-white/10 hover:bg-white/20 flex items-center gap-1 text-[11px] text-white/90 cursor-pointer shrink-0"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>还原</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Lower area of left half: Progress bar + [Prev | Play/Pause | Next] */}
                <div
                  aria-hidden={hideFullscreenUi}
                  className={`w-full max-w-[390px] shrink-0 overflow-hidden ${
                    hideFullscreenUi ? 'pointer-events-none' : ''
                  }`}
                  style={{
                    height: hideFullscreenUi ? '0px' : '136px',
                    marginTop: hideFullscreenUi ? '0px' : '22px',
                    opacity: hideFullscreenUi ? 0 : 1,
                    transform: hideFullscreenUi
                      ? 'translateY(14px) scale(0.96)'
                      : 'translateY(0) scale(1)',
                    transition: reduced
                      ? 'none'
                      : 'height 520ms cubic-bezier(0.22, 1, 0.36, 1), margin-top 520ms cubic-bezier(0.22, 1, 0.36, 1), opacity 360ms ease, transform 520ms cubic-bezier(0.22, 1, 0.36, 1)',
                    willChange: 'height, opacity, transform',
                  }}
                >
                  <div className="pt-2 pb-1 space-y-5">
                    {/* Fullscreen Minimalist Luminous Progress Bar */}
                    <div className="w-full">
                      <div
                        className="group/bar relative flex items-center h-[30px]"
                        onPointerMove={(e) => {
                          if (!currentTrack || effectiveDuration <= 0) return;
                          const rect = e.currentTarget.getBoundingClientRect();
                          const pct = Math.max(
                            0,
                            Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))
                          );
                          setFsHoverScrub({ pct: pct * 100, time: pct * effectiveDuration });
                        }}
                        onPointerLeave={() => setFsHoverScrub(null)}
                      >
                        {fsHoverScrub && scrubProgress === null && (
                          <div
                            className="pointer-events-none absolute -top-6 -translate-x-1/2 px-2 py-0.5 rounded-md bg-black/70 backdrop-blur-md border border-white/15 text-[10px] font-mono-tabular text-white/95 shadow-lg transition-opacity duration-150"
                            style={{ left: `${Math.max(6, Math.min(94, fsHoverScrub.pct))}%` }}
                          >
                            {formatTime(fsHoverScrub.time)}
                          </div>
                        )}

                        {/* Hairline track that thickens gently on hover/drag */}
                        <div className="relative w-full h-[3px] group-hover/bar:h-[6px] rounded-full bg-white/[0.16] overflow-hidden transition-[height] duration-200 ease-out pointer-events-none">
                          {/* Subtle directional track-change sweep */}
                          {skipAnim && (
                            <span
                              key={`fs-sweep-${skipAnim.seq}`}
                              aria-hidden="true"
                              className={`absolute inset-y-0 w-1/2 rounded-full ${
                                skipAnim.dir === 'next'
                                  ? 'lumina-track-sweep-fwd'
                                  : 'lumina-track-sweep-bwd'
                              }`}
                              style={{
                                background:
                                  'linear-gradient(90deg, transparent, rgba(255,255,255,0.85), transparent)',
                              }}
                            />
                          )}
                          {/* Hover preview ghost fill */}
                          {fsHoverScrub && scrubProgress === null && (
                            <div
                              className="absolute inset-y-0 left-0 rounded-full bg-white/15"
                              style={{ width: `${fsHoverScrub.pct}%` }}
                            />
                          )}
                          {/* Active luminous fill */}
                          <div
                            className={`absolute inset-y-0 left-0 rounded-full overflow-hidden ${
                              seekJumpBurst && scrubProgress === null
                                ? 'transition-[width] duration-[460ms] ease-[cubic-bezier(0.22,1.25,0.36,1)]'
                                : ''
                            }`}
                            style={{
                              width: `${progressPct}%`,
                              background:
                                'linear-gradient(90deg, var(--fs-primary, #e8437f), var(--fs-secondary, #8b3dff))',
                            }}
                          >
                            {isPlaying && !personalization.reducedMotion && (
                              <span
                                aria-hidden="true"
                                className="absolute inset-y-0 left-0 w-1/2 lumina-progress-shimmer"
                                style={{
                                  background:
                                    'linear-gradient(90deg, transparent, rgba(255,255,255,0.52), transparent)',
                                }}
                              />
                            )}
                          </div>
                        </div>

                        {/* Glowing leading droplet head */}
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-white transition-transform duration-200 ease-[cubic-bezier(0.22,1.35,0.36,1)] ${
                            scrubProgress !== null
                              ? 'scale-125'
                              : 'scale-50 group-hover/bar:scale-110'
                          }`}
                          style={{
                            left: `${progressPct}%`,
                            boxShadow:
                              seekJumpBurst && scrubProgress === null
                                ? '0 0 18px rgba(var(--fs-primary-rgb, 232, 67, 127), 0.95), 0 0 6px rgba(255,255,255,0.9)'
                                : '0 0 12px rgba(var(--fs-primary-rgb, 232, 67, 127), 0.75), 0 0 4px rgba(255,255,255,0.8)',
                          }}
                        />

                        {seekJumpBurst > 0 && scrubProgress === null && (
                          <span
                            key={`fs-comet-${seekJumpBurst}`}
                            aria-hidden="true"
                            className="absolute top-1/2 -translate-x-full -translate-y-1/2 w-8 h-3 rounded-full pointer-events-none lumina-seek-jump-comet"
                            style={{
                              left: `${progressPct}%`,
                              background:
                                'radial-gradient(circle, rgba(255,255,255,0.95) 0%, rgba(var(--fs-primary-rgb, 232, 67, 127), 0.55) 55%, transparent 100%)',
                            }}
                          />
                        )}

                        <input
                          type="range"
                          min={0}
                          max={effectiveDuration || 100}
                          step={0.1}
                          value={Math.min(displayTime, effectiveDuration || 100)}
                          disabled={!currentTrack}
                          onPointerDown={handleScrubPointerDown}
                          onTouchStart={handleScrubPointerDown}
                          onChange={(e) => handleScrubChange(e.target.value)}
                          onPointerUp={(e) => handleScrubCommit(e.currentTarget.value)}
                          onPointerCancel={(e) => handleScrubCommit(e.currentTarget.value)}
                          onTouchEnd={(e) => handleScrubCommit(e.currentTarget.value)}
                          aria-label="播放进度"
                          className="lumina-range lumina-range-sleek w-full absolute inset-0 z-10"
                        />
                      </div>
                      <div className="flex justify-between text-[11px] font-mono-tabular mt-0.5 tracking-wide">
                        <span className="text-white/80">{formatTime(displayTime)}</span>
                        <span className="text-white/45">{formatTime(effectiveDuration)}</span>
                      </div>
                    </div>

                    {/* Fullscreen Minimalist Transport Controls */}
                    <div className="flex items-center justify-center gap-7 sm:gap-9">
                      <button
                        type="button"
                        onClick={() => triggerSkipWithAnim('prev')}
                        title="上一首"
                        aria-label="上一首"
                        className="relative group/skip w-12 h-12 flex items-center justify-center rounded-full text-white/75 hover:text-white hover:bg-white/[0.08] active:scale-90 transition-all duration-200 cursor-pointer"
                      >
                        <SkipBack
                          key={skipAnim?.dir === 'prev' ? `fs-prev-${skipAnim.seq}` : 'fs-prev-idle'}
                          className={`w-[22px] h-[22px] transition-transform duration-200 group-hover/skip:-translate-x-0.5 ${
                            skipAnim?.dir === 'prev' ? 'lumina-skip-nudge-prev' : ''
                          }`}
                          fill="currentColor"
                        />
                      </button>

                      <button
                        type="button"
                        onClick={triggerPlayWithRipple}
                        title={isPlaying ? '暂停' : '播放'}
                        aria-label={isPlaying ? '暂停' : '播放'}
                        className="relative w-14 h-14 flex items-center justify-center rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/18 backdrop-blur-md text-white transition-all duration-200 hover:scale-105 active:scale-92 cursor-pointer"
                      >
                        {isPlaying && !personalization.reducedMotion && (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute -inset-1 rounded-full lumina-play-aura"
                            style={{
                              boxShadow:
                                '0 0 22px rgba(var(--fs-primary-rgb, 232, 67, 127), 0.45)',
                            }}
                          />
                        )}
                        {playRippleSeq > 0 && !personalization.reducedMotion && (
                          <span
                            key={`fs-ripple-${playRippleSeq}`}
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 rounded-full border border-white/55 lumina-btn-ripple"
                          />
                        )}
                        <span className="relative w-6 h-6 flex items-center justify-center">
                          <Pause
                            className={`absolute w-6 h-6 transition-all duration-250 ease-[cubic-bezier(0.22,1.35,0.36,1)] ${
                              isPlaying
                                ? 'opacity-100 scale-100 rotate-0'
                                : 'opacity-0 scale-50 -rotate-45'
                            }`}
                            fill="currentColor"
                          />
                          <Play
                            className={`absolute w-6 h-6 ml-0.5 transition-all duration-250 ease-[cubic-bezier(0.22,1.35,0.36,1)] ${
                              isPlaying
                                ? 'opacity-0 scale-50 rotate-45'
                                : 'opacity-100 scale-100 rotate-0'
                            }`}
                            fill="currentColor"
                          />
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => triggerSkipWithAnim('next')}
                        title="下一首"
                        aria-label="下一首"
                        className="relative group/skip w-12 h-12 flex items-center justify-center rounded-full text-white/75 hover:text-white hover:bg-white/[0.08] active:scale-90 transition-all duration-200 cursor-pointer"
                      >
                        <SkipForward
                          key={skipAnim?.dir === 'next' ? `fs-next-${skipAnim.seq}` : 'fs-next-idle'}
                          className={`w-[22px] h-[22px] transition-transform duration-200 group-hover/skip:translate-x-0.5 ${
                            skipAnim?.dir === 'next' ? 'lumina-skip-nudge-next' : ''
                          }`}
                          fill="currentColor"
                        />
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            );
          })()}

          {/* RIGHT HALF: Vertically Centered 3-Line Real-Time Synced Lyrics */}
          <section className="relative h-full min-h-0 min-w-0 flex items-center justify-center px-6 sm:px-10 lg:px-14 py-6 sm:py-10">
            <FullscreenThreeLineLyrics
              lyricsRaw={currentTrack?.lyricsRaw}
              currentTime={currentTime}
              offsetMs={currentTrack?.lyricsOffsetMs || 0}
              liquidGlassActive={isLiquidLyricsActive}
              jumpStyle={personalization.lyricJumpStyle || 'silk'}
              reducedMotion={Boolean(personalization.reducedMotion)}
            />
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex flex-col h-full w-full overflow-hidden">
      {/* Top-Left Skip Phase Pill/Button when MV Theater Intro/Mid-Break/Outro is running while not fullscreen */}
      {mvSkipLabel && (
        <div className="fixed top-4 left-4 md:left-24 lg:left-64 z-40">
          <button
            type="button"
            onClick={skipMvPhase}
            className="min-h-[42px] px-4 py-2 rounded-2xl bg-black/75 hover:bg-black/90 backdrop-blur-xl border border-white/25 text-xs sm:text-sm font-semibold text-white shadow-2xl flex items-center gap-2 cursor-pointer"
          >
            <SkipForward className="w-4 h-4" />
            <span>{mvSkipLabel}</span>
            {mvSkipSubLabel && (
              <span className="text-xs font-normal text-white/65">
                · {mvSkipSubLabel}
              </span>
            )}
          </button>
        </div>
      )}

      {/* Main dual-column workspace */}
      <div
        className={`relative z-10 flex-1 min-h-0 w-full mx-auto grid items-center ${
          showLyricsInPlayer
            ? 'px-4 sm:px-6 lg:px-10 pt-2 sm:pt-3 pb-20 sm:pb-24 grid-cols-1 md:grid-cols-12 gap-6 lg:gap-10'
            : 'max-w-2xl px-4 sm:px-6 lg:px-10 pt-2 sm:pt-3 pb-20 sm:pb-24 grid-cols-1 gap-6 lg:gap-10'
        }`}
      >
        {/* Left Column: Vinyl Stage + Track Info + Transport Controls */}
        <section
          className={`relative flex flex-col items-center justify-center min-w-0 min-h-0 ${
            showLyricsInPlayer ? 'md:col-span-6 lg:col-span-5' : 'w-full'
          }`}
        >
          {/* Stationary rounded-rectangle album cover matching fullscreen playback */}
          <div className="relative flex items-center justify-center">
            {personalization.seasonalTheme === 'christmas' && (() => {
              const lvl =
                personalization.christmasOrnamentLevel === 1 ||
                personalization.christmasOrnamentLevel === 3
                  ? personalization.christmasOrnamentLevel
                  : 2;
              return (
                <>
                  <SantaHatOrnament
                    className={`absolute -top-5 left-3 sm:left-4 z-20 -rotate-[14deg] ${
                      lvl === 3 ? 'w-16 sm:w-20' : lvl === 2 ? 'w-14 sm:w-16' : 'w-11 sm:w-12 opacity-88'
                    } h-auto`}
                  />
                  {lvl >= 2 && (
                    <GoldenBellBow
                      className={`absolute -top-3 right-3 sm:right-4 z-20 lumina-xmas-sway ${
                        lvl === 3 ? 'w-14 sm:w-16' : 'w-11 sm:w-12 opacity-90'
                      } h-auto`}
                    />
                  )}
                  {lvl === 3 && (
                    <MiniChristmasTree
                      twinkle={!personalization.reducedMotion}
                      className="hidden sm:block absolute -bottom-2 -left-10 z-10 w-14 h-auto opacity-90 drop-shadow-[0_0_20px_rgba(246,210,126,0.28)]"
                    />
                  )}
                </>
              );
            })()}
            <FullscreenCoverFluidStage
              coverUrl={currentTrack?.coverDataUrl}
              title={currentTrack?.title || 'LUMINA MUSIC'}
              trackId={currentTrack?.id}
              seekJumpSeq={seekJumpSeq}
              seekJumpDirection={seekJumpDirection}
              reducedMotion={Boolean(personalization.reducedMotion)}
              onChangeCover={currentTrack ? handleChangeCover : undefined}
            />
          </div>

          {/* Track Identity & Genuine Technical Metadata */}
          <div className="w-full text-center px-2 max-w-md mt-2 space-y-1.5">
            <div className="flex items-center justify-center gap-2">
              <h1
                data-lg-target="title"
                className="lumina-lg-title-main font-display font-semibold text-white truncate max-w-full text-xl sm:text-2xl lg:text-[26px]"
              >
                {currentTrack ? currentTrack.title : '暂无播放曲目'}
              </h1>
              {currentTrack && (
                <button
                  type="button"
                  onClick={() => setTrackInfoEditOpen(true)}
                  title="修改文件名（歌曲名称与人物）"
                  aria-label="修改文件名（歌曲名称与人物）"
                  className="p-1.5 rounded-lg text-white/45 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <p
              data-lg-target="title-sub"
              className="lumina-lg-title-sub truncate text-sm text-white/70"
            >
              {currentTrack
                ? `${currentTrack.artist} · ${currentTrack.album}`
                : '前往「我的音乐」导入本地音频文件'}
            </p>

            {currentTrack && (
              <p className="text-xs text-white/45 font-mono-tabular truncate">
                {currentTrack.format}
                {currentTrack.sampleRate
                  ? ` · ${formatSampleRate(currentTrack.sampleRate)}`
                  : ''}
                {currentTrack.bitsPerSample ? ` · ${currentTrack.bitsPerSample}-bit` : ''}
                {currentTrack.bitrate ? ` · ${formatBitrate(currentTrack.bitrate)}` : ''}
              </p>
            )}
          </div>

            {/* Control Deck */}
          <div className="w-full max-w-md mt-4 px-2">
            {/* Progress Scrubber (or MV Theater Phase Scrubber when active) */}
            {mvPhase !== 'normal' && activeMv ? (
              <div className="w-full">
                <div className="relative flex items-center h-7">
                  <div className="absolute left-0 right-0 h-1.5 rounded-full bg-white/15 pointer-events-none" />
                  <div
                    className="absolute left-0 h-1.5 rounded-full pointer-events-none"
                    style={{
                      width: `${
                        (activeMv.durationSec || 1) > 0
                          ? Math.min(
                              100,
                              ((scrubMvProgress ?? mvPhaseTime) /
                                Math.max(1, activeMv.durationSec || 1)) *
                                100
                            )
                          : 0
                      }%`,
                      background: `linear-gradient(90deg, ${activePalette.primary}, ${activePalette.secondary})`,
                    }}
                  />
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, activeMv.durationSec || 100)}
                    step={0.1}
                    value={Math.min(
                      scrubMvProgress ?? mvPhaseTime,
                      Math.max(1, activeMv.durationSec || 100)
                    )}
                    onPointerDown={handleScrubPointerDown}
                    onTouchStart={handleScrubPointerDown}
                    onChange={(e) => handleMvScrubChange(e.target.value)}
                    onPointerUp={(e) => handleMvScrubCommit(e.currentTarget.value)}
                    onPointerCancel={(e) => handleMvScrubCommit(e.currentTarget.value)}
                    onTouchEnd={(e) => handleMvScrubCommit(e.currentTarget.value)}
                    aria-label="MV 剧情进度条"
                    className="lumina-range w-full relative z-10"
                  />
                </div>
                <div className="flex justify-between text-[11px] text-white/65 font-mono-tabular mt-1">
                  <span>MV {formatTime(scrubMvProgress ?? mvPhaseTime)}</span>
                  <span>{formatTime(activeMv.durationSec || 0)}</span>
                </div>
              </div>
            ) : (
              <div className="w-full">
                <div
                  className="group/bar relative flex items-center h-[30px]"
                  onPointerMove={(e) => {
                    if (!currentTrack || effectiveDuration <= 0) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pct = Math.max(
                      0,
                      Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))
                    );
                    setMainHoverScrub({ pct: pct * 100, time: pct * effectiveDuration });
                  }}
                  onPointerLeave={() => setMainHoverScrub(null)}
                >
                  {mainHoverScrub && scrubProgress === null && (
                    <div
                      className="pointer-events-none absolute -top-6 -translate-x-1/2 px-2 py-0.5 rounded-md bg-black/75 backdrop-blur-md border border-white/15 text-[10px] font-mono-tabular text-white/95 shadow-lg transition-opacity duration-150"
                      style={{ left: `${Math.max(6, Math.min(94, mainHoverScrub.pct))}%` }}
                    >
                      {formatTime(mainHoverScrub.time)}
                    </div>
                  )}

                  {/* Minimalist track: crisp 4px at rest, swells smoothly to 6px on hover */}
                  <div className="relative w-full h-[4px] group-hover/bar:h-[6px] rounded-full bg-white/[0.14] overflow-hidden transition-[height] duration-200 ease-out pointer-events-none">
                    {skipAnim && (
                      <span
                        key={`main-sweep-${skipAnim.seq}`}
                        aria-hidden="true"
                        className={`absolute inset-y-0 w-1/2 rounded-full ${
                          skipAnim.dir === 'next'
                            ? 'lumina-track-sweep-fwd'
                            : 'lumina-track-sweep-bwd'
                        }`}
                        style={{
                          background:
                            'linear-gradient(90deg, transparent, rgba(255,255,255,0.85), transparent)',
                        }}
                      />
                    )}
                    {mainHoverScrub && scrubProgress === null && (
                      <div
                        className="absolute inset-y-0 left-0 rounded-full bg-white/14"
                        style={{ width: `${mainHoverScrub.pct}%` }}
                      />
                    )}
                    <div
                      className={`absolute inset-y-0 left-0 rounded-full overflow-hidden ${
                        seekJumpBurst && scrubProgress === null
                          ? 'transition-[width] duration-[460ms] ease-[cubic-bezier(0.22,1.25,0.36,1)]'
                          : ''
                      }`}
                      style={{
                        width: `${progressPct}%`,
                        background: `linear-gradient(90deg, ${activePalette.primary}, ${activePalette.secondary})`,
                      }}
                    >
                      {isPlaying && !personalization.reducedMotion && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-0 left-0 w-1/2 lumina-progress-shimmer"
                          style={{
                            background:
                              'linear-gradient(90deg, transparent, rgba(255,255,255,0.48), transparent)',
                          }}
                        />
                      )}
                    </div>
                  </div>

                  {/* Minimalist luminous droplet head */}
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-white transition-transform duration-200 ease-[cubic-bezier(0.22,1.35,0.36,1)] ${
                      scrubProgress !== null
                        ? 'scale-120'
                        : 'scale-65 group-hover/bar:scale-105'
                    }`}
                    style={{
                      left: `${progressPct}%`,
                      boxShadow: `0 0 12px ${activePalette.primary}b8, 0 0 4px rgba(255,255,255,0.85)`,
                    }}
                  />

                  {seekJumpBurst > 0 && scrubProgress === null && (
                    <span
                      key={`main-comet-${seekJumpBurst}`}
                      aria-hidden="true"
                      className="absolute top-1/2 -translate-x-full -translate-y-1/2 w-8 h-3 rounded-full pointer-events-none lumina-seek-jump-comet"
                      style={{
                        left: `${progressPct}%`,
                        background: `radial-gradient(circle, rgba(255,255,255,0.95) 0%, ${activePalette.primary}99 55%, transparent 100%)`,
                      }}
                    />
                  )}

                  <input
                    type="range"
                    min={0}
                    max={effectiveDuration || 100}
                    step={0.1}
                    value={Math.min(displayTime, effectiveDuration || 100)}
                    disabled={!currentTrack}
                    onPointerDown={handleScrubPointerDown}
                    onTouchStart={handleScrubPointerDown}
                    onChange={(e) => handleScrubChange(e.target.value)}
                    onPointerUp={(e) => handleScrubCommit(e.currentTarget.value)}
                    onPointerCancel={(e) => handleScrubCommit(e.currentTarget.value)}
                    onTouchEnd={(e) => handleScrubCommit(e.currentTarget.value)}
                    aria-label="播放进度"
                    className="lumina-range lumina-range-sleek w-full absolute inset-0 z-10"
                  />
                </div>
                <div className="flex justify-between text-[11px] font-mono-tabular mt-0.5 tracking-wide">
                  <span className="text-white/80">{formatTime(displayTime)}</span>
                  <span className="text-white/45">{formatTime(effectiveDuration)}</span>
                </div>
              </div>
            )}

            {/* Minimalist Primary Transport Controls */}
            <div className="w-full mt-3 flex items-center justify-between px-1">
              <button
                type="button"
                onClick={toggleShuffle}
                title={
                  shuffle
                    ? '不重复随机已开启（整队列播完前不重复）'
                    : '开启不重复随机播放'
                }
                aria-label="随机播放"
                className="relative min-w-[42px] min-h-[42px] flex items-center justify-center rounded-full transition-all duration-200 cursor-pointer hover:bg-white/[0.07] active:scale-90"
                style={{ color: shuffle ? activePalette.primary : 'rgba(255,255,255,0.55)' }}
              >
                <Shuffle className="w-[17px] h-[17px]" />
                {shuffle && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-1.5 w-1 h-1 rounded-full"
                    style={{
                      backgroundColor: activePalette.primary,
                      boxShadow: `0 0 6px ${activePalette.primary}`,
                    }}
                  />
                )}
              </button>

              <button
                type="button"
                onClick={() => triggerSkipWithAnim('prev')}
                title="上一首"
                aria-label="上一首"
                className="group/skip min-w-[46px] min-h-[46px] flex items-center justify-center rounded-full text-white/82 hover:text-white hover:bg-white/[0.08] active:scale-90 transition-all duration-200 cursor-pointer"
              >
                <SkipBack
                  key={skipAnim?.dir === 'prev' ? `main-prev-${skipAnim.seq}` : 'main-prev-idle'}
                  className={`w-[22px] h-[22px] transition-transform duration-200 group-hover/skip:-translate-x-0.5 ${
                    skipAnim?.dir === 'prev' ? 'lumina-skip-nudge-prev' : ''
                  }`}
                  fill="currentColor"
                />
              </button>

              {/* Minimalist Luminous Pearl Play/Pause Button with Spring Icon Morph */}
              <button
                type="button"
                onClick={triggerPlayWithRipple}
                title={isPlaying ? '暂停' : '播放'}
                aria-label={isPlaying ? '暂停' : '播放'}
                className="relative rounded-full flex items-center justify-center transition-all duration-200 active:scale-90 hover:scale-[1.06] cursor-pointer w-[58px] h-[58px] sm:w-[62px] sm:h-[62px] bg-white/[0.96] text-[#140811]"
                style={{
                  boxShadow: isPlaying
                    ? `0 12px 32px -6px ${activePalette.primary}90, 0 4px 14px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,1)`
                    : '0 10px 26px -6px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,1)',
                }}
              >
                {isPlaying && !personalization.reducedMotion && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-1.5 rounded-full lumina-play-aura"
                    style={{
                      boxShadow: `0 0 28px ${activePalette.primary}66`,
                    }}
                  />
                )}
                {playRippleSeq > 0 && !personalization.reducedMotion && (
                  <span
                    key={`main-ripple-${playRippleSeq}`}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-full border border-white/70 lumina-btn-ripple"
                  />
                )}
                <span className="relative w-6 h-6 sm:w-7 sm:h-7 flex items-center justify-center">
                  <Pause
                    className={`absolute w-6 h-6 sm:w-[26px] sm:h-[26px] transition-all duration-250 ease-[cubic-bezier(0.22,1.35,0.36,1)] ${
                      isPlaying
                        ? 'opacity-100 scale-100 rotate-0'
                        : 'opacity-0 scale-50 -rotate-45'
                    }`}
                    fill="currentColor"
                  />
                  <Play
                    className={`absolute w-6 h-6 sm:w-[26px] sm:h-[26px] ml-0.5 transition-all duration-250 ease-[cubic-bezier(0.22,1.35,0.36,1)] ${
                      isPlaying
                        ? 'opacity-0 scale-50 rotate-45'
                        : 'opacity-100 scale-100 rotate-0'
                    }`}
                    fill="currentColor"
                  />
                </span>
              </button>

              <button
                type="button"
                onClick={() => triggerSkipWithAnim('next')}
                title="下一首"
                aria-label="下一首"
                className="group/skip min-w-[46px] min-h-[46px] flex items-center justify-center rounded-full text-white/82 hover:text-white hover:bg-white/[0.08] active:scale-90 transition-all duration-200 cursor-pointer"
              >
                <SkipForward
                  key={skipAnim?.dir === 'next' ? `main-next-${skipAnim.seq}` : 'main-next-idle'}
                  className={`w-[22px] h-[22px] transition-transform duration-200 group-hover/skip:translate-x-0.5 ${
                    skipAnim?.dir === 'next' ? 'lumina-skip-nudge-next' : ''
                  }`}
                  fill="currentColor"
                />
              </button>

              <button
                type="button"
                onClick={cycleRepeat}
                title={
                  repeat === 'one'
                    ? '单曲循环'
                    : repeat === 'all'
                    ? '列表循环'
                    : '顺序播放'
                }
                aria-label="循环模式"
                className="relative min-w-[42px] min-h-[42px] flex items-center justify-center rounded-full transition-all duration-200 cursor-pointer hover:bg-white/[0.07] active:scale-90"
                style={{
                  color: repeat !== 'off' ? activePalette.primary : 'rgba(255,255,255,0.55)',
                }}
              >
                {repeat === 'one' ? (
                  <Repeat1 className="w-[17px] h-[17px]" />
                ) : (
                  <Repeat className="w-[17px] h-[17px]" />
                )}
                {repeat !== 'off' && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-1.5 w-1 h-1 rounded-full"
                    style={{
                      backgroundColor: activePalette.primary,
                      boxShadow: `0 0 6px ${activePalette.primary}`,
                    }}
                  />
                )}
              </button>
            </div>

            {/* Secondary Action Strip: Uniform compact icon buttons */}
            <div className="relative w-full max-w-full mt-2.5 flex flex-wrap items-center justify-center gap-1.5 px-1">
              {stemVolumeOpen && currentTrack && currentTrackStemMeta && (
                <div
                  ref={stemVolumePopoverRef}
                  role="dialog"
                  aria-label="人声与伴奏音量调节"
                  className="absolute bottom-[calc(100%+10px)] left-1/2 -translate-x-1/2 z-30 w-[min(92vw,304px)] p-3.5 rounded-2xl bg-[#181014]/95 backdrop-blur-2xl border border-white/14 shadow-[0_18px_50px_rgba(0,0,0,0.6)] space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <SlidersHorizontal
                        className="w-3.5 h-3.5 shrink-0"
                        style={{ color: activePalette.primary }}
                      />
                      <span className="text-xs font-semibold text-white truncate">
                        人声与伴奏音量
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setStemVolumeOpen(false)}
                      aria-label="关闭音量调节"
                      className="w-6 h-6 rounded-lg flex items-center justify-center text-white/55 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Quick mode segmented switcher */}
                  {(() => {
                    const isOrig = !audioSettings.stemModeActive;
                    const isVocalOnly =
                      audioSettings.stemModeActive &&
                      !audioSettings.vocalMuted &&
                      audioSettings.instrumentalMuted;
                    const isInstOnly =
                      audioSettings.stemModeActive &&
                      audioSettings.vocalMuted &&
                      !audioSettings.instrumentalMuted;
                    const isMix =
                      audioSettings.stemModeActive &&
                      !audioSettings.vocalMuted &&
                      !audioSettings.instrumentalMuted;
                    const modeItems: Array<{
                      key: 'orig' | 'mix' | 'vocal' | 'inst';
                      label: string;
                      active: boolean;
                      onClick: () => void;
                    }> = [
                      {
                        key: 'orig',
                        label: '原声',
                        active: isOrig,
                        onClick: () => updateAudioSettings({ stemModeActive: false }),
                      },
                      {
                        key: 'mix',
                        label: '混合',
                        active: isMix,
                        onClick: () =>
                          updateAudioSettings({
                            stemModeActive: true,
                            vocalMuted: false,
                            instrumentalMuted: false,
                            vocalGain: audioSettings.vocalGain > 0 ? audioSettings.vocalGain : 100,
                            instrumentalGain:
                              audioSettings.instrumentalGain > 0
                                ? audioSettings.instrumentalGain
                                : 100,
                          }),
                      },
                      {
                        key: 'vocal',
                        label: '纯人声',
                        active: isVocalOnly,
                        onClick: () =>
                          updateAudioSettings({
                            stemModeActive: true,
                            vocalMuted: false,
                            instrumentalMuted: true,
                            vocalGain: audioSettings.vocalGain > 0 ? audioSettings.vocalGain : 100,
                          }),
                      },
                      {
                        key: 'inst',
                        label: '纯伴奏',
                        active: isInstOnly,
                        onClick: () =>
                          updateAudioSettings({
                            stemModeActive: true,
                            vocalMuted: true,
                            instrumentalMuted: false,
                            instrumentalGain:
                              audioSettings.instrumentalGain > 0
                                ? audioSettings.instrumentalGain
                                : 100,
                          }),
                      },
                    ];

                    return (
                      <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-white/[0.06] border border-white/10">
                        {modeItems.map((item) => (
                          <button
                            key={item.key}
                            type="button"
                            onClick={item.onClick}
                            className={`h-7 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${
                              item.active
                                ? 'bg-white/18 text-white shadow-sm'
                                : 'text-white/55 hover:text-white/85 hover:bg-white/[0.06]'
                            }`}
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    );
                  })()}

                  {/* Vocal Gain Slider */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          updateAudioSettings({
                            stemModeActive: true,
                            vocalMuted: !audioSettings.vocalMuted,
                            vocalGain:
                              audioSettings.vocalMuted && audioSettings.vocalGain === 0
                                ? 100
                                : audioSettings.vocalGain,
                          })
                        }
                        className="flex items-center gap-1.5 text-white/80 hover:text-white transition-colors cursor-pointer"
                        title={audioSettings.vocalMuted ? '取消人声静音' : '静音人声'}
                      >
                        {audioSettings.vocalMuted || audioSettings.vocalGain === 0 ? (
                          <VolumeX className="w-3.5 h-3.5 text-white/45" />
                        ) : (
                          <Volume2
                            className="w-3.5 h-3.5"
                            style={{ color: activePalette.primary }}
                          />
                        )}
                        <span>人声</span>
                      </button>
                      <span className="font-mono-tabular text-white/65">
                        {audioSettings.vocalMuted ? '已静音' : `${Math.round(audioSettings.vocalGain)}%`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={200}
                      step={1}
                      value={audioSettings.vocalMuted ? 0 : Math.round(audioSettings.vocalGain)}
                      onChange={(e) => {
                        const value = Number(e.target.value);
                        updateAudioSettings({
                          stemModeActive: true,
                          vocalGain: value,
                          vocalMuted: value === 0,
                        });
                      }}
                      aria-label="人声音量"
                      className="w-full h-1.5 rounded-full bg-white/15 appearance-none cursor-pointer"
                      style={{ accentColor: activePalette.primary }}
                    />
                  </div>

                  {/* Instrumental Gain Slider */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          updateAudioSettings({
                            stemModeActive: true,
                            instrumentalMuted: !audioSettings.instrumentalMuted,
                            instrumentalGain:
                              audioSettings.instrumentalMuted &&
                              audioSettings.instrumentalGain === 0
                                ? 100
                                : audioSettings.instrumentalGain,
                          })
                        }
                        className="flex items-center gap-1.5 text-white/80 hover:text-white transition-colors cursor-pointer"
                        title={audioSettings.instrumentalMuted ? '取消伴奏静音' : '静音伴奏'}
                      >
                        {audioSettings.instrumentalMuted || audioSettings.instrumentalGain === 0 ? (
                          <VolumeX className="w-3.5 h-3.5 text-white/45" />
                        ) : (
                          <Volume2
                            className="w-3.5 h-3.5"
                            style={{ color: activePalette.secondary }}
                          />
                        )}
                        <span>伴奏</span>
                      </button>
                      <span className="font-mono-tabular text-white/65">
                        {audioSettings.instrumentalMuted
                          ? '已静音'
                          : `${Math.round(audioSettings.instrumentalGain)}%`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={200}
                      step={1}
                      value={
                        audioSettings.instrumentalMuted
                          ? 0
                          : Math.round(audioSettings.instrumentalGain)
                      }
                      onChange={(e) => {
                        const value = Number(e.target.value);
                        updateAudioSettings({
                          stemModeActive: true,
                          instrumentalGain: value,
                          instrumentalMuted: value === 0,
                        });
                      }}
                      aria-label="伴奏音量"
                      className="w-full h-1.5 rounded-full bg-white/15 appearance-none cursor-pointer"
                      style={{ accentColor: activePalette.secondary }}
                    />
                  </div>

                  {audioSettings.stemModeActive &&
                    (audioSettings.vocalMuted || audioSettings.vocalGain === 0) &&
                    (audioSettings.instrumentalMuted || audioSettings.instrumentalGain === 0) && (
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-amber-500/12 border border-amber-400/25 text-[11px] text-amber-200/90">
                        <span>人声与伴奏均已静音</span>
                        <button
                          type="button"
                          onClick={() =>
                            updateAudioSettings({
                              stemModeActive: true,
                              vocalMuted: false,
                              instrumentalMuted: false,
                              vocalGain: 100,
                              instrumentalGain: 100,
                            })
                          }
                          className="font-semibold text-amber-100 underline underline-offset-2 cursor-pointer shrink-0"
                        >
                          恢复
                        </button>
                      </div>
                    )}
                </div>
              )}

              <button
                type="button"
                disabled={!currentTrack}
                onClick={() => {
                  if (currentTrack) setExportModalOpen(true);
                }}
                title={currentTrack ? '下载同款效果视频与歌曲包' : '请先选择或导入一首歌曲'}
                aria-label="下载"
                className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-white/65 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Download className="w-[18px] h-[18px]" />
              </button>

              {!currentTrack && (
                <>
                  <button
                    type="button"
                    onClick={() => openWebSongSearch('')}
                    className="min-h-[38px] px-3 rounded-xl text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
                    style={{
                      background: `linear-gradient(135deg, ${activePalette.primary}, ${activePalette.secondary})`,
                    }}
                  >
                    <Search className="w-3.5 h-3.5" />
                    全网搜歌
                  </button>
                  <button
                    type="button"
                    onClick={() => setActivePage('library')}
                    className="min-h-[38px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-white flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <FileMusic className="w-3.5 h-3.5" />
                    导入歌曲
                  </button>
                </>
              )}

              {currentTrack && (
                <button
                  type="button"
                  onClick={() => toggleFavorite(currentTrack.id)}
                  title={currentTrack.favorite ? '取消收藏' : '收藏歌曲'}
                  aria-label="收藏歌曲"
                  className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                  style={{
                    color: currentTrack.favorite
                      ? activePalette.primary
                      : 'rgba(255,255,255,0.65)',
                  }}
                >
                  <Heart
                    className="w-[18px] h-[18px]"
                    fill={currentTrack.favorite ? 'currentColor' : 'none'}
                  />
                </button>
              )}

              <button
                type="button"
                disabled={!currentTrack}
                onClick={() => {
                  if (currentTrack) setSearchOpen(true);
                }}
                title="搜索歌词"
                aria-label="搜索歌词"
                className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-white/65 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Search className="w-[18px] h-[18px]" />
              </button>

              <button
                type="button"
                onClick={() => setIsQueueOpen(true)}
                title="播放队列"
                aria-label="打开播放队列"
                className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-white/65 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
              >
                <ListMusic className="w-[18px] h-[18px]" />
              </button>

              <button
                type="button"
                onClick={() => setActivePage('mv')}
                title="MV 剧场与独立网页播放"
                aria-label="MV 剧场"
                className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                style={{
                  color: activeMv
                    ? activePalette.primary
                    : 'rgba(255,255,255,0.65)',
                }}
              >
                <Film className="w-[18px] h-[18px]" />
              </button>

              {currentTrack && (
                <button
                  type="button"
                  onClick={() => setActivePage('karaoke')}
                  title="开启 K 歌模式（实时音准条与逐句打分）"
                  aria-label="K 歌"
                  className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-white/65 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                >
                  <Mic2 className="w-[18px] h-[18px]" />
                </button>
              )}

              {currentTrack && currentTrackStemMeta && (
                <button
                  ref={stemVolumeBtnRef}
                  type="button"
                  onClick={() => setStemVolumeOpen((open) => !open)}
                  title="调节人声与伴奏音量"
                  aria-label="调节人声与伴奏音量"
                  aria-expanded={stemVolumeOpen}
                  className="relative min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                  style={{
                    color:
                      stemVolumeOpen || audioSettings.stemModeActive
                        ? activePalette.primary
                        : 'rgba(255,255,255,0.65)',
                  }}
                >
                  <SlidersHorizontal className="w-[18px] h-[18px]" />
                  {audioSettings.stemModeActive && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-1 w-1 h-1 rounded-full"
                      style={{
                        backgroundColor: activePalette.primary,
                        boxShadow: `0 0 6px ${activePalette.primary}`,
                      }}
                    />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={toggleFullscreen}
                title="全屏展示"
                aria-label="全屏展示"
                className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-white/65 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
              >
                <Maximize2 className="w-[18px] h-[18px]" />
              </button>
            </div>
          </div>
        </section>

        {/* Right Column: Glassmorphic Real-Time Synced Lyrics Panel */}
        {showLyricsInPlayer && (
          <section
            className="relative md:col-span-6 lg:col-span-7 min-w-0 min-h-0 flex flex-col backdrop-blur-lg rounded-3xl bg-white/[0.045] border border-white/10 p-5 sm:p-7 shadow-[0_24px_70px_rgba(0,0,0,0.45)] h-[320px] md:h-[calc(100dvh-140px)] max-h-[680px]"
            style={{ transform: 'translateZ(0)', contain: 'layout style' }}
          >
            {personalization.seasonalTheme === 'christmas' && (() => {
              const lvl =
                personalization.christmasOrnamentLevel === 1 ||
                personalization.christmasOrnamentLevel === 3
                  ? personalization.christmasOrnamentLevel
                  : 2;
              if (lvl === 1) {
                return (
                  <HollyCornerSprig className="absolute -top-2.5 -right-2 z-20 w-9 h-auto opacity-82" />
                );
              }
              return (
                <>
                  <SantaHatOrnament
                    className={`absolute -top-4 -left-3 z-20 -rotate-[16deg] ${
                      lvl === 3 ? 'w-12 sm:w-14' : 'w-10 opacity-90'
                    } h-auto`}
                  />
                  <GoldenBellBow
                    className={`absolute -top-3.5 -right-3 z-20 ${
                      lvl === 3 ? 'w-14 sm:w-16 lumina-xmas-sway' : 'w-11 opacity-92'
                    } h-auto`}
                  />
                  {lvl === 3 && (
                    <>
                      <HollyCornerSprig className="absolute -bottom-2.5 -left-2 z-20 w-11 h-auto rotate-12 opacity-88" />
                      <MiniChristmasTree
                        twinkle={!personalization.reducedMotion}
                        className="absolute -bottom-2 right-2 z-10 w-11 sm:w-12 h-auto opacity-82 drop-shadow-[0_0_16px_rgba(246,210,126,0.28)]"
                      />
                    </>
                  )}
                </>
              );
            })()}
            <LyricsView
              lyricsRaw={currentTrack?.lyricsRaw}
              currentTime={currentTime}
              offsetMs={currentTrack?.lyricsOffsetMs || 0}
              palette={activePalette}
              showBilingual={personalization.showBilingualLyrics}
              showWordSync={personalization.showWordSync}
              jumpStyle={personalization.lyricJumpStyle || 'silk'}
              onSeek={seekTo}
              onAdjustOffset={
                currentTrack
                  ? (ms) => updateLyricsOffset(currentTrack.id, ms)
                  : undefined
              }
              onImportLrcFile={currentTrack ? handleImportLrc : undefined}
              onOpenSearchOnline={currentTrack ? () => setSearchOpen(true) : undefined}
              onOpenEditor={currentTrack ? () => setEditorOpen(true) : undefined}
              onTranslateLyrics={
                currentTrack ? () => translateTrackLyrics(currentTrack.id) : undefined
              }
              isTranslating={isTranslatingLyrics}
              compact
              immersive={false}
              liquidGlassActive={isLiquidLyricsActive}
              hideToolbar
              reducedMotion={Boolean(personalization.reducedMotion)}
            />
          </section>
        )}
      </div>



      <LyricsSearchModal
        open={searchOpen}
        track={currentTrack}
        palette={activePalette}
        onClose={() => setSearchOpen(false)}
        onApplyLyrics={(raw) => {
          if (currentTrack) updateTrackLyrics(currentTrack.id, raw);
        }}
      />

      <LyricsEditorModal
        open={editorOpen}
        track={currentTrack}
        currentTime={currentTime}
        palette={activePalette}
        onClose={() => setEditorOpen(false)}
        onSave={(raw) => {
          if (currentTrack) updateTrackLyrics(currentTrack.id, raw);
        }}
      />

      <TrackInfoEditModal
        open={trackInfoEditOpen}
        track={currentTrack}
        palette={activePalette}
        onClose={() => setTrackInfoEditOpen(false)}
        onSave={updateTrackInfo}
      />

      <TrackPackageExportModal
        open={exportModalOpen}
        track={currentTrack}
        onClose={() => setExportModalOpen(false)}
      />
    </div>
  );
};
