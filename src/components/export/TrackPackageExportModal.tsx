import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Film,
  Monitor,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import { useConfirmDialog } from '../../context/ConfirmDialogContext';
import { useMusic } from '../../context/MusicContext';
import { useTaskCenter } from '../../context/TaskCenterContext';
import { getAudioBlob, getTrackMvs } from '../../services/storage';
import {
  OverlayBackgroundMode,
  renderTransparentStagePreview,
  summarizeTrackTimelineGaps,
} from '../../services/transparentOverlayRenderer';
import { MvExportDeliveryMode, MvExportQuality, MvExportTaskConfig } from '../../types/ai';
import { TrackMetadata, TrackMvRecord } from '../../types/music';
import {
  LiveRecordBackgroundMode,
  LiveRecordSessionConfig,
} from './LiveRecordStage';
import { formatFileSize, formatTime } from '../../utils/constants';
import {
  pickDirectoryHandle,
  sanitizeFileName,
  supportsDirectoryPicker,
} from '../../utils/zipStoreBuilder';

interface TrackPackageExportModalProps {
  open: boolean;
  track: TrackMetadata | null;
  onClose: () => void;
}

const QUALITY_OPTIONS: Array<{ id: MvExportQuality; label: string; res: string }> = [
  { id: '720p', label: '720P', res: '1280×720' },
  { id: '1080p', label: '1080P', res: '1920×1080' },
  { id: '1440p', label: '2K', res: '2560×1440' },
  { id: '2160p', label: '4K', res: '3840×2160' },
];

const FPS_OPTIONS = [30, 60, 90, 120] as const;

type OverlayExportFormat = 'transparent-webm' | 'mp4-black' | 'mp4-green';

type ExportWorkflowMode = 'record' | 'offline';

const LIVE_RECORD_BG_OPTIONS: Array<{
  id: LiveRecordBackgroundMode;
  label: string;
  subtitle: string;
  hint: string;
}> = [
  {
    id: 'stage',
    label: '原版动态背景',
    subtitle: '实时录屏 · 原样播放录制（含当前视觉与字体设置）',
    hint: '和你在播放器里看到的完全一致，直接录屏保存，无需逐帧合成',
  },
  {
    id: 'black',
    label: '纯黑底',
    subtitle: '实时录屏 · 纯黑背景 · 含歌曲立体声音频',
    hint: '录完相册直接可播；导入剪辑软件选「滤色」即可一键去黑底',
  },
  {
    id: 'green',
    label: '绿幕底',
    subtitle: '实时录屏 · 绿幕背景 · 含歌曲立体声音频',
    hint: '录完相册直接可播；导入剪辑软件选「色度抠图」即可一键去绿底',
  },
];

const FORMAT_OPTIONS: Array<{
  id: OverlayExportFormat;
  label: string;
  bgMode: OverlayBackgroundMode;
  subtitle: string;
  hint: string;
  cta: string;
}> = [
  {
    id: 'transparent-webm',
    label: '透明 WebM',
    bgMode: 'transparent',
    subtitle: 'WebM · VP9 透明通道 · 含歌曲音频',
    hint: '棋盘格为真透明，供网页预览或电脑剪辑软件使用（手机/系统相册无法直接播放 .webm）',
    cta: '开始导出透明 WebM',
  },
  {
    id: 'mp4-black',
    label: 'MP4 黑底',
    bgMode: 'black',
    subtitle: 'MP4 · H.264 + AAC · 相册可直接播放',
    hint: '支持存手机/电脑相册直接观看；剪映等软件叠加到 MV 后选「滤色」即可一键去黑底',
    cta: '开始导出相册版 MP4',
  },
  {
    id: 'mp4-green',
    label: 'MP4 绿幕',
    bgMode: 'green',
    subtitle: 'MP4 · H.264 + AAC · 相册可直接播放',
    hint: '支持存手机/电脑相册直接观看；剪映等软件叠加到 MV 后选「色度抠图」即可一键去绿底',
    cta: '开始导出相册版 MP4',
  },
];

export const TrackPackageExportModal: React.FC<TrackPackageExportModalProps> = ({
  open,
  track,
  onClose,
}) => {
  const { activePalette, personalization, setActivePage, showToast } = useMusic();
  const { confirmDanger } = useConfirmDialog();
  const {
    enqueueMvExportTask,
    getLatestMvExportTaskForTrack,
    resumeTask,
    downloadMvExportResult,
    deleteTaskMvExportResult,
    setSelectedTaskId,
  } = useTaskCenter();

  const [exportMode, setExportMode] = useState<ExportWorkflowMode>('record');
  const [liveRecordBg, setLiveRecordBg] = useState<LiveRecordBackgroundMode>('stage');
  const [includeMvInRecord, setIncludeMvInRecord] = useState<boolean>(true);
  const [exportFormat, setExportFormat] = useState<OverlayExportFormat>('mp4-black');
  const [deliveryMode, setDeliveryMode] = useState<MvExportDeliveryMode>('video-only');
  const [quality, setQuality] = useState<MvExportQuality>('1080p');
  const [targetFps, setTargetFps] = useState<number>(30);
  const [durationMode, setDurationMode] = useState<'full' | 'custom'>('full');
  const [customStartSec, setCustomStartSec] = useState<number>(0);
  const [customDurationSec, setCustomDurationSec] = useState<number>(30);

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [preserveTimelineGaps, setPreserveTimelineGaps] = useState(true);
  const [includeIntroGap, setIncludeIntroGap] = useState(true);
  const [includeMidBreakGaps, setIncludeMidBreakGaps] = useState(true);
  const [includeOutroGap, setIncludeOutroGap] = useState(true);

  const [mvRecord, setMvRecord] = useState<TrackMvRecord | null>(null);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [loadingAssets, setLoadingAssets] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dirPickerSupported = useMemo(() => supportsDirectoryPicker(), []);

  useEffect(() => {
    if (!open || !track) return;
    let cancelled = false;
    setErrorMsg(null);
    setSubmitting(false);
    setShowAdvanced(false);
    setLoadingAssets(true);

    Promise.all([getAudioBlob(track.id), getTrackMvs(track.id)])
      .then(([aBlob, mvs]) => {
        if (cancelled) return;
        setAudioBlob(aBlob || null);
        // Only read lightweight timeline timestamps for optional transparent blank-gap alignment
        const active =
          mvs.find((m) => m.isActive && m.timeline) ||
          mvs.find((m) => m.timeline) ||
          mvs[0] ||
          null;
        setMvRecord(active);
        setIncludeMvInRecord(
          Boolean(
            active &&
              (active.sourceType === 'local' || active.externalUrl) &&
              personalization.mvBackgroundEnabled !== false
          )
        );
        setPreserveTimelineGaps(true);
        setIncludeIntroGap(
          Boolean(active?.timeline?.introEnabled && active.timeline.introEndSec > 0.35)
        );
        setIncludeMidBreakGaps(Boolean((active?.timeline?.midBreaks?.length || 0) > 0));
        setIncludeOutroGap(Boolean(active?.timeline?.outroEnabled));
      })
      .finally(() => {
        if (!cancelled) setLoadingAssets(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, track?.id]);

  const activeFormatMeta =
    FORMAT_OPTIONS.find((f) => f.id === exportFormat) || FORMAT_OPTIONS[1];
  const activeRecordBgMeta =
    LIVE_RECORD_BG_OPTIONS.find((b) => b.id === liveRecordBg) || LIVE_RECORD_BG_OPTIONS[0];
  const hasMvAsset = Boolean(
    mvRecord && (mvRecord.sourceType === 'local' || mvRecord.externalUrl)
  );
  const previewBgMode: OverlayBackgroundMode =
    exportMode === 'record'
      ? liveRecordBg === 'green'
        ? 'green'
        : 'black'
      : activeFormatMeta.bgMode;

  // Render live album + lyrics preview matching the selected background mode
  useEffect(() => {
    if (!open || !track || !previewCanvasRef.current) return;
    let cancelled = false;
    void renderTransparentStagePreview(previewCanvasRef.current, track, {
      showBilingual: personalization.showBilingualLyrics,
      showWordSync: personalization.showWordSync,
      fontPreset: personalization.fontPreset,
      backgroundMode: previewBgMode,
    }).catch(() => {
      if (!cancelled) {
        // Preview render failure is non-blocking
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    open,
    track?.id,
    track?.coverDataUrl,
    track?.lyricsRaw,
    previewBgMode,
    exportMode,
    liveRecordBg,
    personalization.showBilingualLyrics,
    personalization.showWordSync,
    personalization.fontPreset,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  const totalTrackDuration = track ? Math.max(3, Math.round(track.duration || 30)) : 30;
  const gapSummary = useMemo(
    () => summarizeTrackTimelineGaps(mvRecord, totalTrackDuration),
    [mvRecord, totalTrackDuration]
  );

  if (!open || !track) return null;

  const clampedStartSec = Math.max(
    0,
    Math.min(Math.max(0, totalTrackDuration - 3), Math.round(customStartSec || 0))
  );
  const maxCustomClipSec = Math.max(3, totalTrackDuration - clampedStartSec);
  const clampedDurationSec = Math.max(
    3,
    Math.min(maxCustomClipSec, Math.round(customDurationSec || 30))
  );

  const existingMvTask = getLatestMvExportTaskForTrack(track.id);
  const activeQualityMeta =
    QUALITY_OPTIONS.find((q) => q.id === quality) || QUALITY_OPTIONS[1];

  const deliveryLabel =
    deliveryMode === 'video-only'
      ? '仅视频'
      : deliveryMode === 'local-dir'
      ? '本地文件夹'
      : '歌曲包 (.zip)';

  const handleOpenTaskCenter = (taskId?: string) => {
    setSelectedTaskId(taskId || null);
    setActivePage('tasks');
    onClose();
  };

  const buildLiveRecordConfig = (): LiveRecordSessionConfig => {
    const shouldIncludeIntro = Boolean(gapSummary.introGapSec > 0.35 && includeIntroGap);
    const shouldIncludeMid = Boolean(gapSummary.midBreakCount > 0 && includeMidBreakGaps);
    const shouldIncludeOutro = Boolean(gapSummary.outroGapSec > 0.3 && includeOutroGap);
    const useGaps = Boolean(
      gapSummary.hasAnyGaps && (shouldIncludeIntro || shouldIncludeMid || shouldIncludeOutro)
    );
    const shouldIncludeMv = Boolean(liveRecordBg === 'stage' && hasMvAsset && includeMvInRecord);
    return {
      track,
      mvRecord: shouldIncludeMv || gapSummary.hasAnyGaps ? mvRecord : null,
      includeMv: shouldIncludeMv,
      backgroundMode: liveRecordBg,
      preserveTimelineGaps: Boolean(gapSummary.hasAnyGaps && (shouldIncludeMv || useGaps)),
      includeIntroGap: shouldIncludeIntro,
      includeMidBreakGaps: shouldIncludeMid,
      includeOutroGap: shouldIncludeOutro,
      startOffsetSec: durationMode === 'custom' ? clampedStartSec : 0,
      clipDurationSec: durationMode === 'custom' ? clampedDurationSec : null,
      quality,
      fps: targetFps,
    };
  };

  const liveRecordConfig = buildLiveRecordConfig();

  const handleOpenLiveRecordStage = () => {
    if (!audioBlob) {
      setErrorMsg('未检测到当前曲目的本地音频文件');
      return;
    }
    setErrorMsg(null);
    window.dispatchEvent(
      new CustomEvent<LiveRecordSessionConfig>('lumina:open-live-record', {
        detail: liveRecordConfig,
      })
    );
    onClose();
  };

  const handleResumeExisting = async () => {
    if (!existingMvTask) return;
    await resumeTask(existingMvTask.id);
    onClose();
  };

  const handleSubmitExport = async () => {
    if (!track || !audioBlob || submitting) {
      if (!audioBlob) {
        setErrorMsg('未检测到当前曲目的本地音频文件');
      }
      return;
    }

    setErrorMsg(null);
    setSubmitting(true);

    try {
      let directoryHandle: FileSystemDirectoryHandle | null = null;
      if (deliveryMode === 'local-dir') {
        try {
          directoryHandle = await pickDirectoryHandle();
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            setSubmitting(false);
            return;
          }
          throw err;
        }
      }

      const useGaps = Boolean(gapSummary.hasAnyGaps && preserveTimelineGaps);
      const config: MvExportTaskConfig = {
        trackId: track.id,
        mvId: useGaps && mvRecord ? mvRecord.id : null,
        deliveryMode,
        quality,
        fps: targetFps,
        durationMode,
        startOffsetSec: durationMode === 'custom' ? clampedStartSec : 0,
        clipDurationSec: durationMode === 'custom' ? clampedDurationSec : null,
        exportFormat,
        preserveTimelineGaps: useGaps,
        includeMvInVideo: false,
        includeMvIntro: Boolean(useGaps && gapSummary.introGapSec > 0.35 && includeIntroGap),
        includeMvMidBreaks: Boolean(useGaps && gapSummary.midBreakCount > 0 && includeMidBreakGaps),
        includeMvOutro: Boolean(useGaps && gapSummary.outroGapSec > 0.3 && includeOutroGap),
        showBilingual: personalization.showBilingualLyrics,
        showWordSync: personalization.showWordSync,
        fontPreset: personalization.fontPreset,
        liquidTypography: personalization.liquidTypography,
        animationIntensity: personalization.animationIntensity,
        mvUiFadeInSec: personalization.mvUiFadeInSec,
        mvUiFadeOutSec: personalization.mvUiFadeOutSec,
      };

      await enqueueMvExportTask({
        track,
        mvRecord: useGaps ? mvRecord : null,
        config,
        directoryHandle,
      });

      const safeName = sanitizeFileName(track.title, 'track');
      showToast(
        deliveryMode === 'video-only'
          ? `已开始导出「${safeName}」${activeFormatMeta.label}（${activeQualityMeta.label} · ${targetFps}fps）`
          : `已加入导出队列：「${safeName}」${activeFormatMeta.label}歌曲包`
      );
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '创建导出任务失败');
      setSubmitting(false);
    }
  };

  const canDownloadCached =
    existingMvTask?.status === 'completed' &&
    Boolean(existingMvTask.mvExportResult && !existingMvTask.mvExportResult.cacheDeletedAt);

  const isTaskResumable =
    existingMvTask?.status === 'paused' || existingMvTask?.status === 'interrupted';

  const isTaskActive =
    existingMvTask?.status === 'running' || existingMvTask?.status === 'queued';

  const activeGapSec =
    (gapSummary.introGapSec > 0.35 && includeIntroGap ? gapSummary.introGapSec : 0) +
    (gapSummary.midBreakCount > 0 && includeMidBreakGaps ? gapSummary.midBreakTotalSec : 0) +
    (gapSummary.outroGapSec > 0.3 && includeOutroGap ? gapSummary.outroGapSec : 0);
  const totalGapCount =
    (gapSummary.introGapSec > 0.35 ? 1 : 0) +
    gapSummary.midBreakCount +
    (gapSummary.outroGapSec > 0.3 ? 1 : 0);

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/62 backdrop-blur-md p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="导出专辑歌词叠加视频"
        className="w-full sm:max-w-[460px] max-h-[92dvh] flex flex-col rounded-t-[28px] sm:rounded-[28px] bg-[#181014]/92 backdrop-blur-2xl border border-white/14 shadow-[0_30px_90px_rgba(0,0,0,0.68),inset_0_1px_0_rgba(255,255,255,0.14)] overflow-hidden"
      >
        {/* Subtle drag handle on mobile */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0">
          <div className="w-9 h-1 rounded-full bg-white/25" />
        </div>

        {/* Minimal Header */}
        <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-[14px] overflow-hidden shrink-0 bg-white/10 border border-white/12 shadow-md flex items-center justify-center">
              {track.coverDataUrl ? (
                <img
                  src={track.coverDataUrl}
                  alt={track.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Film className="w-5 h-5 text-white/75" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-[17px] font-semibold text-white tracking-tight truncate">
                {track.title}
              </h2>
              <p className="text-[12px] text-white/52 truncate mt-0.5">
                {exportMode === 'record'
                  ? activeRecordBgMeta.subtitle
                  : activeFormatMeta.subtitle}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/18 flex items-center justify-center text-white/70 hover:text-white transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto lumina-scroll px-5 pb-4 space-y-3.5">
          {/* Primary Mode Switcher: Live Screen Recording (Default) vs Offline Synthesis */}
          <div className="grid grid-cols-2 p-1 rounded-[14px] bg-black/38 border border-white/10">
            <button
              type="button"
              onClick={() => setExportMode('record')}
              className={`py-2 rounded-[10px] text-[12.5px] font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                exportMode === 'record'
                  ? 'bg-white/20 text-white shadow-[0_1px_6px_rgba(0,0,0,0.4)]'
                  : 'text-white/55 hover:text-white/85'
              }`}
            >
              <Monitor className="w-3.5 h-3.5 shrink-0" />
              <span>实时录屏下载</span>
            </button>
            <button
              type="button"
              onClick={() => setExportMode('offline')}
              className={`py-2 rounded-[10px] text-[12.5px] font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                exportMode === 'offline'
                  ? 'bg-white/20 text-white shadow-[0_1px_6px_rgba(0,0,0,0.4)]'
                  : 'text-white/55 hover:text-white/85'
              }`}
            >
              <Film className="w-3.5 h-3.5 shrink-0" />
              <span>后台离线合成</span>
            </button>
          </div>

          {/* Live Preview Matching Selected Background Mode */}
          <div className="space-y-1.5">
            <div
              className={`relative aspect-video w-full rounded-[18px] overflow-hidden border border-white/12 ${
                exportMode === 'offline' && exportFormat === 'transparent-webm'
                  ? 'bg-[#23262b] bg-[linear-gradient(45deg,#2e3239_25%,transparent_25%),linear-gradient(-45deg,#2e3239_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#2e3239_75%),linear-gradient(-45deg,transparent_75%,#2e3239_75%)] bg-[length:20px_20px] bg-[position:0_0,0_10px,10px_-10px,-10px_0]'
                  : (exportMode === 'record' && liveRecordBg === 'green') ||
                    (exportMode === 'offline' && exportFormat === 'mp4-green')
                  ? 'bg-[#00FF00]'
                  : 'bg-black'
              }`}
            >
              {exportMode === 'record' && liveRecordBg === 'stage' && (
                <div
                  aria-hidden="true"
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    background: `radial-gradient(circle at 28% 32%, ${activePalette.primary}88 0%, transparent 56%), radial-gradient(circle at 74% 68%, ${activePalette.secondary}7a 0%, transparent 58%), ${activePalette.deep || '#14080f'}`,
                  }}
                />
              )}
              <canvas
                ref={previewCanvasRef}
                width={640}
                height={360}
                className={`relative z-10 w-full h-full block object-contain ${
                  exportMode === 'record' && liveRecordBg === 'stage' ? 'mix-blend-screen' : ''
                }`}
              />
            </div>
            <p className="text-[11px] text-white/50 flex items-center justify-between gap-2 px-0.5">
              <span className="truncate">
                {exportMode === 'record'
                  ? activeRecordBgMeta.hint
                  : activeFormatMeta.hint}
              </span>
              <span className="font-mono-tabular shrink-0">
                {formatTime(totalTrackDuration)}
              </span>
            </p>
          </div>

          {/* Existing Task Bar (only shown when relevant) */}
          {existingMvTask && (isTaskActive || isTaskResumable || canDownloadCached) && (
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-white/[0.06] border border-white/10">
              <div className="flex items-center gap-2 min-w-0 text-xs">
                {canDownloadCached ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                ) : (
                  <Film className="w-4 h-4 text-amber-300 shrink-0" />
                )}
                <span className="text-white/90 font-medium truncate">
                  {isTaskActive
                    ? `后台导出中 ${existingMvTask.progress}%${
                        existingMvTask.renderSpeedFps
                          ? ` · ${existingMvTask.renderSpeedFps} 帧/秒`
                          : ''
                      }`
                    : isTaskResumable
                    ? `上次未完成 ${existingMvTask.progress}%`
                    : `已就绪${
                        existingMvTask.mvExportResult?.sizeBytes
                          ? ` · ${formatFileSize(existingMvTask.mvExportResult.sizeBytes)}`
                          : ''
                      }`}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {isTaskResumable && (
                  <button
                    type="button"
                    onClick={() => void handleResumeExisting()}
                    className="px-2.5 py-1 rounded-full bg-white/16 hover:bg-white/24 text-[11px] font-medium text-white flex items-center gap-1 cursor-pointer"
                  >
                    <Play className="w-3 h-3" fill="currentColor" />
                    <span>继续</span>
                  </button>
                )}
                {canDownloadCached && (
                  <>
                    <button
                      type="button"
                      onClick={() => void downloadMvExportResult(existingMvTask.id)}
                      className="px-2.5 py-1 rounded-full bg-emerald-500/25 hover:bg-emerald-500/35 text-[11px] font-medium text-emerald-100 cursor-pointer"
                    >
                      下载
                    </button>
                    <button
                      type="button"
                      aria-label="删除已缓存视频"
                      onClick={async () => {
                        const ok = await confirmDanger({
                          title: '删除已导出文件',
                          message: `确定删除「${track.title}」的已导出成品吗？`,
                          detail: '原曲与时间轴会完整保留，之后可随时重新导出。',
                          confirmLabel: '删除',
                        });
                        if (ok) await deleteTaskMvExportResult(existingMvTask.id);
                      }}
                      className="w-6 h-6 rounded-full hover:bg-white/12 flex items-center justify-center text-white/50 hover:text-rose-200 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </>
                )}
                {isTaskActive && (
                  <button
                    type="button"
                    onClick={() => handleOpenTaskCenter(existingMvTask.id)}
                    className="px-2.5 py-1 rounded-full bg-white/14 hover:bg-white/22 text-[11px] font-medium text-white/90 cursor-pointer"
                  >
                    查看
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Core Grouped Settings */}
          <div className="rounded-[20px] bg-white/[0.055] border border-white/10 divide-y divide-white/[0.08] overflow-hidden">
            {/* Format & Background */}
            {exportMode === 'record' ? (
              <div className="p-3.5 space-y-2.5">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="font-medium text-white/90">录制背景</span>
                  <span className="text-[11.5px] text-white/50">
                    {liveRecordBg === 'stage'
                      ? '与播放器一致'
                      : '录完可一键去底'}
                  </span>
                </div>
                <div className="grid grid-cols-3 p-1 rounded-[12px] bg-black/32">
                  {LIVE_RECORD_BG_OPTIONS.map((opt) => {
                    const active = liveRecordBg === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setLiveRecordBg(opt.id)}
                        className={`py-1.5 rounded-[9px] text-[12px] font-semibold transition-all cursor-pointer ${
                          active
                            ? 'bg-white/20 text-white shadow-[0_1px_4px_rgba(0,0,0,0.38)]'
                            : 'text-white/55 hover:text-white/85'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                {liveRecordBg === 'stage' && hasMvAsset && (
                  <label className="flex items-center justify-between gap-2 pt-1 text-[12.5px] text-white/85 cursor-pointer select-none">
                    <span>播放时包含 MV 背景视频</span>
                    <input
                      type="checkbox"
                      checked={includeMvInRecord}
                      onChange={(e) => setIncludeMvInRecord(e.target.checked)}
                      className="w-4 h-4 rounded accent-[#e6b562] cursor-pointer"
                    />
                  </label>
                )}
              </div>
            ) : (
              <div className="p-3.5 space-y-2.5">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="font-medium text-white/90">导出格式</span>
                  <span className="text-[11.5px] text-white/50">
                    {exportFormat === 'transparent-webm'
                      ? '电脑剪辑 · 真透明'
                      : '相册可播 · 一键去底'}
                  </span>
                </div>
                <div className="grid grid-cols-3 p-1 rounded-[12px] bg-black/32">
                  {FORMAT_OPTIONS.map((fmt) => {
                    const active = exportFormat === fmt.id;
                    return (
                      <button
                        key={fmt.id}
                        type="button"
                        onClick={() => setExportFormat(fmt.id)}
                        className={`py-1.5 rounded-[9px] text-[12.5px] font-semibold transition-all cursor-pointer ${
                          active
                            ? 'bg-white/20 text-white shadow-[0_1px_4px_rgba(0,0,0,0.38)]'
                            : 'text-white/55 hover:text-white/85'
                        }`}
                      >
                        {fmt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Quality */}
            <div className="p-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-[13px]">
                <span className="font-medium text-white/90">画质</span>
                <span className="font-mono-tabular text-[12px] text-white/48">
                  {activeQualityMeta.res}
                </span>
              </div>
              <div className="grid grid-cols-4 p-1 rounded-[12px] bg-black/32">
                {QUALITY_OPTIONS.map((q) => {
                  const active = quality === q.id;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setQuality(q.id)}
                      className={`py-1.5 rounded-[9px] text-[12.5px] font-semibold font-mono-tabular transition-all cursor-pointer ${
                        active
                          ? 'bg-white/20 text-white shadow-[0_1px_4px_rgba(0,0,0,0.38)]'
                          : 'text-white/55 hover:text-white/85'
                      }`}
                    >
                      {q.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Frame Rate */}
            <div className="p-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-[13px]">
                <span className="font-medium text-white/90">帧率</span>
                <span className="font-mono-tabular text-[12px] text-white/48">
                  {targetFps} fps{targetFps === 30 ? ' · 流畅推荐' : targetFps === 60 ? ' · 高帧率' : ''}
                </span>
              </div>
              <div className="grid grid-cols-4 p-1 rounded-[12px] bg-black/32">
                {FPS_OPTIONS.map((fpsVal) => {
                  const active = targetFps === fpsVal;
                  return (
                    <button
                      key={fpsVal}
                      type="button"
                      onClick={() => setTargetFps(fpsVal)}
                      className={`py-1.5 rounded-[9px] text-[12.5px] font-semibold font-mono-tabular transition-all cursor-pointer ${
                        active
                          ? 'bg-white/20 text-white shadow-[0_1px_4px_rgba(0,0,0,0.38)]'
                          : 'text-white/55 hover:text-white/85'
                      }`}
                    >
                      {fpsVal}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Duration */}
            <div className="p-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-[13px]">
                <span className="font-medium text-white/90">导出时长</span>
                <span className="font-mono-tabular text-[12px] text-white/48">
                  {durationMode === 'full'
                    ? formatTime(totalTrackDuration)
                    : `${formatTime(clampedStartSec)} – ${formatTime(clampedStartSec + clampedDurationSec)}`}
                </span>
              </div>
              <div className="grid grid-cols-2 p-1 rounded-[12px] bg-black/32">
                <button
                  type="button"
                  onClick={() => setDurationMode('full')}
                  className={`py-1.5 rounded-[9px] text-[12.5px] font-medium transition-all cursor-pointer ${
                    durationMode === 'full'
                      ? 'bg-white/20 text-white shadow-[0_1px_4px_rgba(0,0,0,0.38)]'
                      : 'text-white/55 hover:text-white/85'
                  }`}
                >
                  完整全曲
                </button>
                <button
                  type="button"
                  onClick={() => setDurationMode('custom')}
                  className={`py-1.5 rounded-[9px] text-[12.5px] font-medium transition-all cursor-pointer ${
                    durationMode === 'custom'
                      ? 'bg-white/20 text-white shadow-[0_1px_4px_rgba(0,0,0,0.38)]'
                      : 'text-white/55 hover:text-white/85'
                  }`}
                >
                  自定义片段
                </button>
              </div>

              {durationMode === 'custom' && (
                <div className="pt-1 space-y-2.5">
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="block text-[11px] text-white/50">开始 (秒)</span>
                      <input
                        type="number"
                        min={0}
                        max={Math.max(0, totalTrackDuration - 3)}
                        step={1}
                        value={customStartSec}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10);
                          setCustomStartSec(Number.isNaN(v) ? 0 : Math.max(0, v));
                        }}
                        onBlur={() => setCustomStartSec(clampedStartSec)}
                        className="w-full rounded-xl bg-black/35 border border-white/12 px-3 py-2 text-[13px] font-mono-tabular text-white outline-none focus:border-white/35"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11px] text-white/50">时长 (秒)</span>
                      <input
                        type="number"
                        min={3}
                        max={maxCustomClipSec}
                        step={1}
                        value={customDurationSec}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10);
                          setCustomDurationSec(Number.isNaN(v) ? 3 : Math.max(1, v));
                        }}
                        onBlur={() => setCustomDurationSec(clampedDurationSec)}
                        className="w-full rounded-xl bg-black/35 border border-white/12 px-3 py-2 text-[13px] font-mono-tabular text-white outline-none focus:border-white/35"
                      />
                    </label>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {[15, 30, 60].map((sec) => {
                      const val = Math.min(maxCustomClipSec, sec);
                      const active = clampedDurationSec === val;
                      return (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => setCustomDurationSec(val)}
                          className={`flex-1 py-1 rounded-lg text-[11px] font-mono-tabular cursor-pointer transition-colors ${
                            active
                              ? 'bg-white/18 text-white'
                              : 'bg-white/[0.05] text-white/55 hover:text-white'
                          }`}
                        >
                          {sec} 秒
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Visible Skip Intro / Mid-Break / Outro MV Selector */}
            {gapSummary.hasAnyGaps && (
              <div className="p-3.5 space-y-2.5">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="font-medium text-white/90">跳过 MV 前 / 中 / 后段</span>
                  <span className="text-[11.5px] font-mono-tabular text-white/50">
                    {(() => {
                      const skippedCount =
                        (gapSummary.introGapSec > 0.35 && !includeIntroGap ? 1 : 0) +
                        (gapSummary.midBreakCount > 0 && !includeMidBreakGaps ? 1 : 0) +
                        (gapSummary.outroGapSec > 0.3 && !includeOutroGap ? 1 : 0);
                      return skippedCount > 0 ? `已跳过 ${skippedCount} 项` : '全部录制';
                    })()}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {gapSummary.introGapSec > 0.35 && (
                    <button
                      type="button"
                      onClick={() => {
                        setIncludeIntroGap((v) => {
                          const next = !v;
                          setPreserveTimelineGaps(next || includeMidBreakGaps || includeOutroGap);
                          return next;
                        });
                      }}
                      className={`px-3 py-1.5 rounded-[10px] text-[12px] font-medium cursor-pointer border transition-all ${
                        !includeIntroGap
                          ? 'bg-amber-400/20 border-amber-300/45 text-amber-100'
                          : 'bg-black/28 border-white/10 text-white/65 hover:text-white'
                      }`}
                    >
                      {!includeIntroGap ? '✓ 已跳过前奏' : '跳过前奏'} ({gapSummary.introGapSec.toFixed(1)}s)
                    </button>
                  )}
                  {gapSummary.midBreakCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setIncludeMidBreakGaps((v) => {
                          const next = !v;
                          setPreserveTimelineGaps(includeIntroGap || next || includeOutroGap);
                          return next;
                        });
                      }}
                      className={`px-3 py-1.5 rounded-[10px] text-[12px] font-medium cursor-pointer border transition-all ${
                        !includeMidBreakGaps
                          ? 'bg-amber-400/20 border-amber-300/45 text-amber-100'
                          : 'bg-black/28 border-white/10 text-white/65 hover:text-white'
                      }`}
                    >
                      {!includeMidBreakGaps ? '✓ 已跳过中段' : '跳过中段'} ({gapSummary.midBreakCount} 处 · {gapSummary.midBreakTotalSec.toFixed(1)}s)
                    </button>
                  )}
                  {gapSummary.outroGapSec > 0.3 && (
                    <button
                      type="button"
                      onClick={() => {
                        setIncludeOutroGap((v) => {
                          const next = !v;
                          setPreserveTimelineGaps(includeIntroGap || includeMidBreakGaps || next);
                          return next;
                        });
                      }}
                      className={`px-3 py-1.5 rounded-[10px] text-[12px] font-medium cursor-pointer border transition-all ${
                        !includeOutroGap
                          ? 'bg-amber-400/20 border-amber-300/45 text-amber-100'
                          : 'bg-black/28 border-white/10 text-white/65 hover:text-white'
                      }`}
                    >
                      {!includeOutroGap ? '✓ 已跳过尾声' : '跳过尾声'} ({gapSummary.outroGapSec.toFixed(1)}s)
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-white/46 leading-relaxed">
                  {exportMode === 'record'
                    ? '选中后录制时将直接跳过对应的 MV 片段，不录制该段画面和声音；未选中则正常录制。'
                    : '选中后导出时不保留对应的跳转空白段；未选中则保留静音空白以便对齐。'}
                </p>
              </div>
            )}
          </div>

          {/* Collapsible Advanced Options */}
          <div className="rounded-[20px] bg-white/[0.055] border border-white/10 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-2 text-[13px] hover:bg-white/[0.04] transition-colors cursor-pointer"
            >
              <span className="font-medium text-white/85">高级选项</span>
              <span className="flex items-center gap-1.5 text-[12px] text-white/48">
                <span>
                  {gapSummary.hasAnyGaps && preserveTimelineGaps
                    ? `${deliveryLabel} · 含空白段`
                    : deliveryLabel}
                </span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform duration-200 ${
                    showAdvanced ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>

            {showAdvanced && (
              <div className="px-3.5 pb-3.5 pt-2.5 border-t border-white/[0.08] space-y-3">
                {/* Delivery Mode (offline synthesis only) */}
                {exportMode === 'offline' && (
                  <div className="space-y-2">
                    <span className="block text-[12px] text-white/55">下载方式</span>
                    <div className={`grid gap-1.5 ${dirPickerSupported ? 'grid-cols-3' : 'grid-cols-2'}`}>
                      {(
                        [
                          { id: 'video-only', label: '仅视频' },
                          { id: 'zip-folder', label: '歌曲包' },
                          ...(dirPickerSupported
                            ? ([{ id: 'local-dir', label: '本地文件夹' }] as const)
                            : []),
                        ] as Array<{ id: MvExportDeliveryMode; label: string }>
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => setDeliveryMode(mode.id)}
                          className={`py-2 px-2 rounded-xl text-[12px] font-medium transition-colors cursor-pointer border ${
                            deliveryMode === mode.id
                              ? 'bg-white/18 border-white/25 text-white'
                              : 'bg-black/25 border-white/8 text-white/55 hover:text-white'
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Link to Task Center */}
                <button
                  type="button"
                  onClick={() => handleOpenTaskCenter()}
                  className="w-full pt-2 border-t border-white/[0.08] flex items-center justify-between text-[12px] text-white/60 hover:text-white transition-colors cursor-pointer"
                >
                  <span>管理后台导出任务</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="px-3.5 py-2.5 rounded-2xl bg-rose-500/15 border border-rose-400/28 text-[12px] text-rose-100">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Sticky Primary Action Footer */}
        <div className="px-5 pt-2 pb-5 shrink-0 space-y-2">
          {exportMode === 'record' ? (
            <>
              <button
                type="button"
                disabled={loadingAssets || !audioBlob}
                onClick={handleOpenLiveRecordStage}
                className="w-full h-12 rounded-2xl text-[15px] font-semibold text-white flex items-center justify-center gap-2 shadow-lg transition-transform active:scale-[0.985] disabled:opacity-45 cursor-pointer"
                style={{
                  background: `linear-gradient(135deg, ${activePalette.primary}, ${activePalette.secondary})`,
                }}
              >
                <Monitor className="w-4 h-4 shrink-0" />
                <span>打开录屏播放页</span>
              </button>

              <p className="text-center text-[11px] text-white/46 truncate">
                {loadingAssets
                  ? '正在读取音频与时间轴…'
                  : !audioBlob
                  ? '未检测到本地音频文件'
                  : '当前页直接打开并实时录制 · 自动下载并存入任务中心'}
              </p>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={loadingAssets || !audioBlob || submitting}
                onClick={() => void handleSubmitExport()}
                className="w-full h-12 rounded-2xl text-[15px] font-semibold text-white flex items-center justify-center gap-2 shadow-lg transition-transform active:scale-[0.985] disabled:opacity-45 cursor-pointer"
                style={{
                  background: `linear-gradient(135deg, ${activePalette.primary}, ${activePalette.secondary})`,
                }}
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>
                  {submitting
                    ? '正在提交…'
                    : deliveryMode === 'video-only'
                    ? activeFormatMeta.cta
                    : deliveryMode === 'local-dir'
                    ? '导出到本地文件夹'
                    : '导出完整歌曲包'}
                </span>
              </button>

              <p className="text-center text-[11px] text-white/42 truncate">
                {loadingAssets
                  ? '正在读取音频与时间轴…'
                  : !audioBlob
                  ? '未检测到本地音频文件'
                  : `${activeQualityMeta.label} · ${targetFps}fps · ${
                      exportFormat === 'transparent-webm'
                        ? '纯透明无背景 · 供网页/剪辑软件'
                        : 'H.264 MP4 · 手机/电脑相册直接观看'
                    } · 后台合成不影响听歌`}
              </p>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
