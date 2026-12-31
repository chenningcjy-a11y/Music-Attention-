import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Disc3,
  Film,
  FlaskConical,
  FolderHeart,
  Image,
  Layers,
  ListChecks,
  ListMusic,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Palette,
  Pause,
  Play,
  Search,
  SlidersHorizontal,
  Snowflake,
  Type,
  Wand2,
} from 'lucide-react';
import { ChristmasAtmosphere } from './components/christmas/ChristmasAtmosphere';
import {
  GoldenBellBow,
  HollyCornerSprig,
  MiniChristmasTree,
  SantaHatOrnament,
} from './components/christmas/ChristmasOrnaments';
import { ChristmasWipeIntro } from './components/christmas/ChristmasWipeIntro';
import type { ChristmasOrnamentLevel } from './types/music';
import { ErrorBoundary } from './components/ErrorBoundary';
import { QueueDrawer } from './components/QueueDrawer';
import { EmptyLibraryImportModal } from './components/settings/EmptyLibraryImportModal';
import { DynamicBackground } from './components/visualizers/DynamicBackground';
import { MvStageLayer } from './components/visualizers/MvStageLayer';
import { LiquidGlassButton } from './components/ui/LiquidGlassButton';
import { AiProvider } from './context/AiContext';
import { ConfirmDialogProvider } from './context/ConfirmDialogContext';
import { MusicProvider, useMusic, usePlaybackTime } from './context/MusicContext';
import { TaskCenterProvider, useTaskCenter } from './context/TaskCenterContext';
import { AiCenterPage } from './pages/AiCenterPage';
import { AiMvLyricsSyncPage } from './pages/AiMvLyricsSyncPage';
import { AiTasksPage } from './pages/AiTasksPage';
import { AudioDspPage } from './pages/AudioDspPage';
import { LibraryPage } from './pages/LibraryPage';
import { LyricsPage } from './pages/LyricsPage';
import {
  LiveRecordSessionConfig,
  LiveRecordStage,
} from './components/export/LiveRecordStage';
import { MvPage } from './pages/MvPage';
import { MvStandalonePage } from './pages/MvStandalonePage';
import { RecordStandalonePage } from './pages/RecordStandalonePage';
import { MusicLabPage } from './pages/MusicLabPage';
import { PlayerPage } from './pages/PlayerPage';
import { PlaylistsPage } from './pages/PlaylistsPage';
import { SettingsPage } from './pages/SettingsPage';
import { StemsLibraryPage } from './pages/StemsLibraryPage';
import { WebSongSearchPage } from './pages/WebSongSearchPage';
import { AlbumCoverSearchPage } from './pages/AlbumCoverSearchPage';
import { FontSearchPage } from './pages/FontSearchPage';
import { KaraokePage } from './pages/KaraokePage';
import { NavPage } from './types/music';
import {
  buildGlobalFontStack,
  loadWebFontStylesheet,
} from './utils/webFonts';

const NAV_ITEMS: {
  id: NavPage;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string; style?: React.CSSProperties }>;
}[] = [
  { id: 'player', label: '播放器主页', shortLabel: '播放', icon: Disc3 },
  { id: 'search', label: '全网搜歌', shortLabel: '搜歌', icon: Search },
  { id: 'album-cover', label: '专辑搜索', shortLabel: '封面', icon: Image },
  { id: 'library', label: '我的音乐', shortLabel: '音乐', icon: FolderHeart },
  { id: 'stems', label: '人声与伴奏', shortLabel: '音轨', icon: Layers },
  { id: 'playlists', label: '播放列表', shortLabel: '歌单', icon: ListMusic },
  { id: 'lyrics', label: '歌词中心', shortLabel: '歌词', icon: MessageSquareText },
  { id: 'mv', label: 'MV 剧场', shortLabel: 'MV', icon: Film },
  { id: 'ai-mv-sync', label: 'AI MV 对词', shortLabel: '对词', icon: Wand2 },
  { id: 'audio', label: '音质与音效', shortLabel: '音效', icon: SlidersHorizontal },
  { id: 'music-lab', label: '音乐实验室', shortLabel: '实验室', icon: FlaskConical },
  { id: 'ai', label: 'AI 智能中心', shortLabel: 'AI', icon: Bot },
  { id: 'tasks', label: 'AI 任务中心', shortLabel: '任务', icon: ListChecks },
  { id: 'fonts', label: '字体搜索', shortLabel: '字体', icon: Type },
  { id: 'settings', label: '个性化设置', shortLabel: '设置', icon: Palette },
];

const PersistentMvStage: React.FC<{
  src: string;
  mvId?: string;
  isPlaying: boolean;
  muted: boolean;
  volume: number;
  audioOnly: boolean;
  reducedMotion?: boolean;
}> = React.memo(({ src, mvId, isPlaying, muted, volume, audioOnly, reducedMotion }) => {
  const {
    mvTargetTime,
    mvVideoMuted,
    mvAudioGain,
    mvTransitionSeq,
    mvTransitionKind,
    getExpectedMvTargetTime,
  } = usePlaybackTime();
  return (
    <MvStageLayer
      src={src}
      mvId={mvId}
      isPlaying={isPlaying}
      targetTime={mvTargetTime}
      transitionSeq={mvTransitionSeq}
      transitionKind={mvTransitionKind}
      getExpectedTargetTime={getExpectedMvTargetTime}
      playbackRate={1}
      muted={mvVideoMuted || muted}
      audioGain={mvAudioGain}
      volume={volume}
      fullViewport={true}
      audioOnly={audioOnly}
      reducedMotion={reducedMotion}
    />
  );
});

const LuminaShell: React.FC = () => {
  const {
    activePage,
    setActivePage,
    tracks,
    isLibraryLoaded,
    currentTrack,
    isPlaying,
    togglePlayPause,
    activePalette,
    personalization,
    toastMessage,
    isFullscreen,
    isBrowserFullscreen,
    toggleFullscreen,
    exitFullscreen,
    exitBrowserFullscreen,
    activeMv,
    activeMvVideoUrl,
    standaloneMvConnected,
    muted,
    volume,
    stemMetas,
    pauseMainPlayer,
  } = useMusic();
  const { runningCount, queuedCount, reloadTasksFromStorage } = useTaskCenter();
  const activeTaskCount = runningCount + queuedCount;
  const stemTrackCount = useMemo(() => Object.keys(stemMetas).length, [stemMetas]);
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const lastFsClickRef = useRef<number>(0);
  const fsSingleTimerRef = useRef<number | null>(null);
  const isPureImmersive = activePage === 'karaoke';
  const isLockedStage = activePage === 'player' || activePage === 'lyrics';
  const isChristmasTheme = personalization.seasonalTheme === 'christmas';
  const xmasLevel: ChristmasOrnamentLevel =
    personalization.christmasOrnamentLevel === 1 || personalization.christmasOrnamentLevel === 3
      ? personalization.christmasOrnamentLevel
      : 2;
  const [showChristmasIntro, setShowChristmasIntro] = useState<boolean>(() => {
    return (
      personalization.seasonalTheme === 'christmas' &&
      personalization.christmasIntroEnabled === true
    );
  });
  const [dismissedEmptyImport, setDismissedEmptyImport] = useState<boolean>(false);
  const [liveRecordConfig, setLiveRecordConfig] =
    useState<LiveRecordSessionConfig | null>(null);

  useEffect(() => {
    const onOpenLiveRecord = (ev: Event) => {
      const detail = (ev as CustomEvent<LiveRecordSessionConfig>).detail;
      if (!detail || !detail.track) return;
      pauseMainPlayer();
      setLiveRecordConfig(detail);
    };
    window.addEventListener('lumina:open-live-record', onOpenLiveRecord);
    return () => window.removeEventListener('lumina:open-live-record', onOpenLiveRecord);
  }, [pauseMainPlayer]);

  useEffect(() => {
    if (tracks.length > 0 && dismissedEmptyImport) {
      setDismissedEmptyImport(false);
    }
  }, [tracks.length, dismissedEmptyImport]);

  useEffect(() => {
    const onReplayIntro = () => {
      setShowChristmasIntro(true);
    };
    window.addEventListener('lumina:replay-christmas-intro', onReplayIntro);
    return () => window.removeEventListener('lumina:replay-christmas-intro', onReplayIntro);
  }, []);

  useEffect(() => {
    return () => {
      if (fsSingleTimerRef.current !== null) {
        window.clearTimeout(fsSingleTimerRef.current);
      }
    };
  }, []);

  const handleUnifiedFullscreenClick = () => {
    const now = Date.now();
    const isRapidClick = now - lastFsClickRef.current < 340;
    lastFsClickRef.current = now;

    if (fsSingleTimerRef.current !== null) {
      window.clearTimeout(fsSingleTimerRef.current);
      fsSingleTimerRef.current = null;
    }

    if (isRapidClick) {
      lastFsClickRef.current = 0;
      void exitFullscreen();
      void exitBrowserFullscreen();
      return;
    }

    // Call requestFullscreen synchronously inside user gesture when entering browser fullscreen
    if (!isBrowserFullscreen) {
      void toggleFullscreen();
      return;
    }

    // Already in browser fullscreen: brief wait distinguishes single-click (enter page fullscreen)
    // from rapid double-click (exit browser fullscreen)
    fsSingleTimerRef.current = window.setTimeout(() => {
      fsSingleTimerRef.current = null;
      void toggleFullscreen();
    }, 280);
  };

  useEffect(() => {
    if (mainScrollRef.current && !isLockedStage) {
      mainScrollRef.current.scrollTop = 0;
    }
  }, [activePage, isLockedStage]);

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

  const hexToRgbTuple = (hex: string, fallback: string) => {
    const clean = hex.replace('#', '').trim();
    if (clean.length === 3) {
      const r = parseInt(clean[0] + clean[0], 16);
      const g = parseInt(clean[1] + clean[1], 16);
      const b = parseInt(clean[2] + clean[2], 16);
      return Number.isFinite(r + g + b) ? `${r}, ${g}, ${b}` : fallback;
    }
    if (clean.length === 6) {
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      return Number.isFinite(r + g + b) ? `${r}, ${g}, ${b}` : fallback;
    }
    return fallback;
  };

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty(
      '--lg-btn-primary-rgb',
      hexToRgbTuple(activePalette.primary, '232, 67, 127')
    );
    root.style.setProperty(
      '--lg-btn-secondary-rgb',
      hexToRgbTuple(activePalette.secondary, '138, 118, 255')
    );
  }, [activePalette.primary, activePalette.secondary]);

  const customGlobalFont = personalization.customGlobalFont || null;
  const customFontStack = customGlobalFont?.family
    ? buildGlobalFontStack(customGlobalFont)
    : null;

  useEffect(() => {
    const root = document.documentElement;
    if (customGlobalFont?.family && customFontStack) {
      loadWebFontStylesheet(customGlobalFont.family, {
        cssUrl: customGlobalFont.cssUrl,
        timeoutMs: 6000,
      }).catch(() => {});
      root.setAttribute('data-custom-font', 'true');
      root.style.setProperty('--font-display', customFontStack);
      root.style.setProperty('--font-sans', customFontStack);
      root.style.setProperty('--lumina-global-font', customFontStack);
    } else {
      root.removeAttribute('data-custom-font');
      root.style.removeProperty('--font-display');
      root.style.removeProperty('--font-sans');
      root.style.removeProperty('--lumina-global-font');
    }
  }, [customGlobalFont, customFontStack]);

  useEffect(() => {
    const root = document.documentElement;
    if (personalization.enableGlassBlur === false) {
      root.setAttribute('data-perf-blur', 'off');
    } else {
      root.removeAttribute('data-perf-blur');
    }
  }, [personalization.enableGlassBlur]);

  const hasActiveMvStage = Boolean(
    personalization.mvBackgroundEnabled !== false &&
      activeMv &&
      activeMvVideoUrl &&
      !personalization.mvStandaloneOnly &&
      !standaloneMvConnected
  );
  const showMvVisually =
    hasActiveMvStage &&
    !isPureImmersive &&
    ((isFullscreen && activePage === 'player') ||
      Boolean(personalization.mvShowOnMainPage));
  const needsHiddenMvAudio = Boolean(
    activeMv &&
      ((!personalization.mvSkipIntro && activeMv.timeline.introEnabled) ||
        (!personalization.mvSkipMidBreak && (activeMv.timeline.midBreaks?.length || 0) > 0) ||
        (!personalization.mvSkipOutro && activeMv.timeline.outroEnabled))
  );

  return (
    <div
      className={`relative flex flex-col md:flex-row h-full w-full overflow-hidden ${fontClass}`}
    >
      {/* Real-time Audio-Reactive Liquid Fluid Background */}
      <DynamicBackground
        palette={activePalette}
        isPlaying={isPlaying}
        dynamicGlow={personalization.dynamicBackgroundGlow}
        glowIntensity={personalization.glowIntensity}
        animationIntensity={personalization.animationIntensity}
        reducedMotion={Boolean(personalization.reducedMotion)}
        showBlobs={personalization.showBackgroundBlobs !== false}
        showRipples={personalization.showBackgroundRipples !== false}
        isFullscreen={isFullscreen}
        paused={isFullscreen && showMvVisually}
      />

      {/* Seasonal Christmas Atmosphere (1-3 richness levels) */}
      {isChristmasTheme && !isPureImmersive && (
        <ChristmasAtmosphere
          level={xmasLevel}
          animationIntensity={personalization.animationIntensity}
          reducedMotion={Boolean(personalization.reducedMotion)}
          isFullscreen={isFullscreen}
        />
      )}

      {/* Persistent MV Stage / Audio Layer: visible in fullscreen player (or main player when enabled), audio-only elsewhere only when un-skipped theater phases need sound */}
      {hasActiveMvStage && activeMv && activeMvVideoUrl && (
        <>
          <PersistentMvStage
            src={activeMvVideoUrl}
            mvId={activeMv.id}
            isPlaying={!showMvVisually && !needsHiddenMvAudio ? false : isPlaying}
            muted={muted}
            volume={volume}
            audioOnly={!showMvVisually}
            reducedMotion={Boolean(personalization.reducedMotion)}
          />
          {showMvVisually && !isFullscreen && (
            <div
              aria-hidden="true"
              className="fixed inset-0 z-0 pointer-events-none select-none bg-black/14"
            />
          )}
        </>
      )}

      {/* Desktop & Landscape Tablet Left Glass Navigation Rail */}
      {!isFullscreen && !isPureImmersive && (
        <aside
          className={`hidden md:flex flex-col justify-between w-20 lg:w-60 shrink-0 h-full overflow-hidden border-r p-3 lg:p-4 pb-[76px] lg:pb-[76px] z-20 transition-colors duration-300 ${
            personalization.mvShowOnMainPage &&
            personalization.mvBackgroundEnabled !== false &&
            activeMv &&
            activeMvVideoUrl
              ? 'bg-black/[0.05] backdrop-blur-[2px] border-white/[0.08] [text-shadow:0_1px_4px_rgba(0,0,0,0.65)]'
              : 'bg-black/25 backdrop-blur-lg border-white/10'
          }`}
        >
        <div className="flex-1 min-h-0 flex flex-col gap-3">
          {/* Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActivePage('player')}
            className="w-full shrink-0 flex items-center justify-center lg:justify-start gap-3 px-2 py-2 cursor-pointer relative"
          >
            <div className="relative shrink-0">
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 shadow-lg"
                style={{
                  background: `linear-gradient(135deg, ${activePalette.primary}, ${activePalette.secondary})`,
                }}
              >
                <Disc3 className="w-5 h-5 text-white" />
              </div>
              {isChristmasTheme && (
                <SantaHatOrnament
                  className={`absolute -top-3.5 -left-2.5 -rotate-[18deg] z-10 ${
                    xmasLevel === 3 ? 'w-8' : xmasLevel === 2 ? 'w-7' : 'w-6 opacity-90'
                  } h-auto`}
                />
              )}
            </div>
            <span className="hidden lg:inline font-display text-lg font-bold tracking-tight text-white whitespace-nowrap">
              LUMINA MUSIC
            </span>
            {isChristmasTheme && xmasLevel >= 2 && (
              <MiniChristmasTree
                twinkle={!personalization.reducedMotion}
                className={`hidden lg:block ml-auto -mr-1 shrink-0 ${
                  xmasLevel === 3 ? 'w-6' : 'w-5 opacity-85'
                } h-auto`}
              />
            )}
          </button>

          {/* Navigation Items */}
          <nav
            aria-label="主导航"
            className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden lumina-scroll space-y-1 pr-0.5"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActivePage(item.id)}
                  title={item.label}
                  className={`w-full min-h-[38px] flex items-center justify-center lg:justify-start gap-3 px-3 py-1.5 rounded-2xl text-sm font-medium transition-all cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-white/14 text-white shadow-sm border border-white/12'
                      : 'text-white/60 hover:text-white hover:bg-white/[0.06] border border-transparent'
                  }`}
                >
                  <Icon
                    className="w-[18px] h-[18px] shrink-0"
                    style={active ? { color: activePalette.primary } : undefined}
                  />
                  <span
                    data-lg-target="nav"
                    className="hidden lg:inline truncate flex-1 text-left"
                  >
                    {item.label}
                  </span>
                  {item.id === 'tasks' && activeTaskCount > 0 && (
                    <span className="hidden lg:inline font-mono-tabular text-xs font-semibold text-white/85">
                      {activeTaskCount}
                    </span>
                  )}
                  {item.id === 'stems' && stemTrackCount > 0 && (
                    <span className="hidden lg:inline font-mono-tabular text-xs font-semibold text-white/75">
                      {stemTrackCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="shrink-0 pt-2 space-y-2.5">
          {/* Mini Docked Now-Playing Control on Sidebar when away from Player */}
          {currentTrack && activePage !== 'player' && (
            <div className="relative rounded-2xl bg-white/[0.06] border border-white/10 p-2 flex items-center gap-2.5">
              {isChristmasTheme && xmasLevel >= 2 && (
                <HollyCornerSprig
                  className={`absolute -top-2.5 -right-2 z-10 ${
                    xmasLevel === 3 ? 'w-8' : 'w-6 opacity-85'
                  } h-auto`}
                />
              )}
              <button
                type="button"
                onClick={() => setActivePage('player')}
                className="w-9 h-9 rounded-xl overflow-hidden shrink-0 bg-white/10 cursor-pointer"
              >
                {currentTrack.coverDataUrl && (
                  <img
                    src={currentTrack.coverDataUrl}
                    alt={currentTrack.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                )}
              </button>
              <button
                type="button"
                onClick={() => setActivePage('player')}
                className="hidden lg:block flex-1 min-w-0 text-left cursor-pointer"
              >
                <p className="text-xs font-medium text-white truncate">
                  {currentTrack.title}
                </p>
                <p className="text-[11px] text-white/55 truncate">
                  {currentTrack.artist}
                </p>
              </button>
              <button
                type="button"
                onClick={togglePlayPause}
                aria-label={isPlaying ? '暂停' : '播放'}
                className="hidden lg:flex w-8 h-8 rounded-full items-center justify-center text-white shrink-0 cursor-pointer"
                style={{ backgroundColor: activePalette.primary }}
              >
                {isPlaying ? (
                  <Pause className="w-3.5 h-3.5" fill="currentColor" />
                ) : (
                  <Play className="w-3.5 h-3.5 ml-0.5" fill="currentColor" />
                )}
              </button>
            </div>
          )}
          {/* Subtle Christmas Fullscreen Wipe Replay Trigger when Christmas Theme is Active */}
          {isChristmasTheme && (
            <button
              type="button"
              onClick={() => setShowChristmasIntro(true)}
              title="打开圣诞全屏擦拭画境"
              className={`relative w-full min-h-[38px] flex items-center justify-center lg:justify-start gap-2.5 px-3 py-1.5 rounded-2xl border text-xs font-medium text-[#f6dfa8] transition-all cursor-pointer whitespace-nowrap ${
                xmasLevel === 3
                  ? 'bg-[#c83b46]/28 hover:bg-[#c83b46]/38 border-[#f2cf8c]/55 shadow-[0_0_20px_rgba(230,181,98,0.22)]'
                  : 'bg-[#e6b562]/14 hover:bg-[#e6b562]/24 border-[#e6b562]/30'
              }`}
            >
              <Snowflake className="w-4 h-4 shrink-0 text-[#f2cf8c]" />
              <span className="hidden lg:inline truncate">圣诞霜窗画境</span>
              {xmasLevel >= 2 && (
                <GoldenBellBow
                  className={`hidden lg:block absolute -top-3 -right-1.5 ${
                    xmasLevel === 3 ? 'w-8' : 'w-6 opacity-90'
                  } h-auto`}
                />
              )}
            </button>
          )}
        </div>
        </aside>
      )}

      {/* Main Content Stage */}
      <main
        ref={mainScrollRef}
        className={`flex-1 h-full min-w-0 min-h-0 relative z-10 ${
          isLockedStage
            ? `overflow-hidden ${isFullscreen ? 'pb-0' : 'pb-14 md:pb-0'}`
            : 'overflow-y-auto overflow-x-hidden lumina-scroll'
        }`}
      >
        {activePage === 'player' && <PlayerPage />}
        {activePage === 'search' && <WebSongSearchPage />}
        {activePage === 'album-cover' && <AlbumCoverSearchPage />}
        {activePage === 'library' && <LibraryPage />}
        {activePage === 'stems' && <StemsLibraryPage />}
        {activePage === 'playlists' && <PlaylistsPage />}
        {activePage === 'lyrics' && <LyricsPage />}
        {activePage === 'mv' && <MvPage />}
        {activePage === 'ai-mv-sync' && <AiMvLyricsSyncPage />}
        {activePage === 'audio' && <AudioDspPage />}
        {activePage === 'music-lab' && <MusicLabPage />}
        {activePage === 'ai' && <AiCenterPage />}
        {activePage === 'tasks' && <AiTasksPage />}
        {activePage === 'fonts' && <FontSearchPage />}
        {activePage === 'karaoke' && <KaraokePage />}
        {activePage === 'settings' && <SettingsPage />}
      </main>

      {/* Floating Exit Fullscreen Control (for non-player pages) */}
      {isFullscreen && activePage !== 'player' && (
        <button
          type="button"
          onClick={exitFullscreen}
          aria-label="退出全屏"
          title="退出全屏 (ESC)"
          className="fixed top-4 right-4 z-40 min-h-[44px] px-3.5 py-2 rounded-2xl bg-black/45 hover:bg-black/65 backdrop-blur-xl border border-white/15 text-xs font-medium text-white/85 hover:text-white flex items-center gap-1.5 shadow-xl transition-all cursor-pointer"
        >
          <Minimize2 className="w-4 h-4" />
          <span>退出全屏</span>
        </button>
      )}

      {/* Unified Floating Bottom-Left Fullscreen Control (iOS 27 Liquid Glass) */}
      {!isFullscreen && !isPureImmersive && (
        <div className="fixed bottom-16 md:bottom-4 left-3 z-30 flex items-center">
          <div className="relative">
            {isChristmasTheme && xmasLevel === 3 && (
              <SantaHatOrnament className="absolute -top-3.5 -left-2 w-7 h-auto -rotate-[16deg] z-20" />
            )}
            <LiquidGlassButton
              onClick={handleUnifiedFullscreenClick}
              texture={personalization.liquidButtonTexture || 'crystal'}
              tint={personalization.liquidButtonTint || 'cover'}
              motion={personalization.liquidButtonMotion || 'jelly'}
              active={isBrowserFullscreen}
              size="md"
              title={
                isBrowserFullscreen
                  ? '点击进入全屏展示，快速双击退出浏览器全屏'
                  : '点击开启浏览器全屏，再次点击进入全屏展示，快速双击退出浏览器全屏'
              }
              aria-label="全屏展示"
            >
              <Maximize2 className="w-3.5 h-3.5 shrink-0" />
              <span>全屏展示</span>
            </LiquidGlassButton>
          </div>
        </div>
      )}

      {/* Mobile Portrait Fixed Bottom Navigation Bar (compact <= 10% viewport height) */}
      {!isFullscreen && !isPureImmersive && (
        <nav
          aria-label="底部导航"
          className={`md:hidden fixed bottom-0 left-0 right-0 z-30 h-14 border-t flex items-center overflow-x-auto lumina-scroll px-1 transition-colors duration-300 ${
            personalization.mvShowOnMainPage &&
            personalization.mvBackgroundEnabled !== false &&
            activeMv &&
            activeMvVideoUrl
              ? 'bg-black/[0.18] backdrop-blur-[6px] border-white/10 [text-shadow:0_1px_3px_rgba(0,0,0,0.7)]'
              : 'bg-[#14050c]/88 backdrop-blur-xl border-white/12'
          }`}
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActivePage(item.id)}
                className="h-full min-w-[54px] shrink-0 flex flex-col items-center justify-center gap-0.5 cursor-pointer relative px-1"
                style={{
                  color: active ? activePalette.primary : 'rgba(255,255,255,0.58)',
                }}
              >
                <Icon className="w-[17px] h-[17px]" />
                <span className="text-[10px] font-medium whitespace-nowrap">
                  {item.id === 'tasks' && activeTaskCount > 0
                    ? `${item.shortLabel}(${activeTaskCount})`
                    : item.shortLabel}
                </span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Slide-over Queue Drawer */}
      <QueueDrawer />

      {/* Non-intrusive Toast Notification */}
      {toastMessage && (
        <div className="fixed top-4 right-4 z-[90] max-w-sm px-4 py-2.5 rounded-2xl bg-[#1f0914]/92 backdrop-blur-xl border border-white/15 text-xs text-white shadow-2xl pointer-events-none">
          {toastMessage}
        </div>
      )}

      {/* Empty Library Import Data Prompt */}
      {isLibraryLoaded && tracks.length === 0 && !dismissedEmptyImport && (
        <EmptyLibraryImportModal
          onDismiss={() => setDismissedEmptyImport(true)}
        />
      )}

      {/* Fullscreen Frosted-Glass Wipe Christmas Opening Experience with Diagonal Particle Dissolve */}
      {showChristmasIntro && (
        <ChristmasWipeIntro
          onClose={() => setShowChristmasIntro(false)}
          reducedMotion={Boolean(personalization.reducedMotion)}
        />
      )}

      {/* In-app Dedicated Live Screen-Recording Playback Stage */}
      {liveRecordConfig && (
        <LiveRecordStage
          config={liveRecordConfig}
          personalization={personalization}
          palette={liveRecordConfig.track.palette || activePalette}
          onClose={() => setLiveRecordConfig(null)}
          onSavedToTasks={() => void reloadTasksFromStorage()}
        />
      )}
    </div>
  );
};

export default function App() {
  const searchParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const isMvStandalone = searchParams?.get('mvTheater') === '1';
  const isRecordStandalone = searchParams?.get('recordStage') === '1';

  if (isRecordStandalone) {
    return (
      <ErrorBoundary>
        <RecordStandalonePage />
      </ErrorBoundary>
    );
  }

  if (isMvStandalone) {
    return (
      <ErrorBoundary>
        <MvStandalonePage />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <ConfirmDialogProvider>
        <MusicProvider>
          <TaskCenterProvider>
            <AiProvider>
              <LuminaShell />
            </AiProvider>
          </TaskCenterProvider>
        </MusicProvider>
      </ConfirmDialogProvider>
    </ErrorBoundary>
  );
}
