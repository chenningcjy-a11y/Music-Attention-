import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Film,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import { useConfirmDialog } from '../../context/ConfirmDialogContext';
import { useMusic } from '../../context/MusicContext';
import { useTaskCenter } from '../../context/TaskCenterContext';
import { getAudioBlob, getTrackMvs } from '../../services/storage';
import { MvExportDeliveryMode, MvExportQuality, MvExportTaskConfig } from '../../types/ai';
import { TrackMetadata, TrackMvRecord } from '../../types/music';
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

  // Defaults optimized for the cleanest, highest-quality everyday export
  const [deliveryMode, setDeliveryMode] = useState<MvExportDeliveryMode>('video-only');
  const [quality, setQuality] = useState<MvExportQuality>('1080p');
  const [targetFps, setTargetFps] = useState<number>(60);
  const [durationMode, setDurationMode] = useState<'full' | 'custom'>('full');
  const [customStartSec, setCustomStartSec] = useState<number>(0);
  const [customDurationSec, setCustomDurationSec] = useState<number>(30);

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [includeMvInVideo, setIncludeMvInVideo] = useState(true);
  const [includeMvIntro, setIncludeMvIntro] = useState(true);
  const [includeMvMidBreaks, setIncludeMvMidBreaks] = useState(true);
  const [includeMvOutro, setIncludeMvOutro] = useState(true);

  const [mvRecord, setMvRecord] = useState<TrackMvRecord | null>(null);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [loadingAssets, setLoadingAssets] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
        const active =
          mvs.find((m) => m.isActive && ((m.videoBlob && m.videoBlob.size > 0) || m.externalUrl)) ||
          mvs.find((m) => (m.videoBlob && m.videoBlob.size > 0) || m.externalUrl) ||
          mvs.find((m) => m.isActive) ||
          mvs[0] ||
          null;
        setMvRecord(active);
        const hasMv = Boolean(
          active && ((active.videoBlob && active.videoBlob.size > 0) || active.externalUrl)
        );
        setIncludeMvInVideo(hasMv);
        setIncludeMvIntro(
          Boolean(active?.timeline?.introEnabled && active.timeline.introEndSec > 0.35)
        );
        setIncludeMvMidBreaks(Boolean((active?.timeline?.midBreaks?.length || 0) > 0));
        setIncludeMvOutro(Boolean(active?.timeline?.outroEnabled));
      })
      .finally(() => {
        if (!cancelled) setLoadingAssets(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, track?.id]);

  // Close with Escape key
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  if (!open || !track) return null;

  const totalTrackDuration = Math.max(3, Math.round(track.duration || 30));
  const clampedStartSec = Math.max(
    0,
    Math.min(Math.max(0, totalTrackDuration - 3), Math.round(customStartSec || 0))
  );
  const maxCustomClipSec = Math.max(3, totalTrackDuration - clampedStartSec);
  const clampedDurationSec = Math.max(
    3,
    Math.min(maxCustomClipSec, Math.round(customDurationSec || 30))
  );

  const introConfigured = Boolean(
    mvRecord?.timeline?.introEnabled && mvRecord.timeline.introEndSec > 0.35
  );
  const midConfigured = Boolean((mvRecord?.timeline?.midBreaks?.length || 0) > 0);
  const outroConfigured = Boolean(mvRecord?.timeline?.outroEnabled);

  const existingMvTask = getLatestMvExportTaskForTrack(track.id);
  const activeQualityMeta =
    QUALITY_OPTIONS.find((q) => q.id === quality) || QUALITY_OPTIONS[1];

  const deliveryLabel =
    deliveryMode === 'video-only'
      ? '仅效果视频'
      : deliveryMode === 'local-dir'
      ? '本地文件夹'
      : '完整歌曲包 (.zip)';

  const handleOpenTaskCenter = (taskId?: string) => {
    setSelectedTaskId(taskId || null);
    setActivePage('tasks');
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

      const config: MvExportTaskConfig = {
        trackId: track.id,
        mvId: includeMvInVideo && mvRecord ? mvRecord.id : null,
        deliveryMode,
        quality,
        fps: targetFps,
        durationMode,
        startOffsetSec: durationMode === 'custom' ? clampedStartSec : 0,
        clipDurationSec: durationMode === 'custom' ? clampedDurationSec : null,
        includeMvInVideo: Boolean(includeMvInVideo && mvRecord),
        includeMvIntro: Boolean(includeMvInVideo && mvRecord && introConfigured && includeMvIntro),
        includeMvMidBreaks: Boolean(
          includeMvInVideo && mvRecord && midConfigured && includeMvMidBreaks
        ),
        includeMvOutro: Boolean(includeMvInVideo && mvRecord && outroConfigured && includeMvOutro),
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
        mvRecord: includeMvInVideo ? mvRecord : null,
        config,
        directoryHandle,
      });

      const safeName = sanitizeFileName(track.title, 'track');
      showToast(
        deliveryMode === 'video-only'
          ? `已开始合成「${safeName}」效果视频（${activeQualityMeta.label} · ${targetFps}fps）`
          : `已加入导出队列：「${safeName}」完整歌曲包`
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
        aria-label="下载效果视频"
        className="w-full sm:max-w-[440px] max-h-[92dvh] flex flex-col rounded-t-[28px] sm:rounded-[28px] bg-[#181014]/92 backdrop-blur-2xl border border-white/14 shadow-[0_30px_90px_rgba(0,0,0,0.68),inset_0_1px_0_rgba(255,255,255,0.14)] overflow-hidden"
      >
        {/* Subtle iOS sheet drag handle on mobile */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0">
          <div className="w-9 h-1 rounded-full bg-white/25" />
        </div>

        {/* Minimal iOS Header */}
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
              <p className="text-[12.5px] text-white/55 truncate mt-0.5">
                {track.artist} · {formatTime(totalTrackDuration)}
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
          {/* Compact Single-Line Existing Task Pill (shown only when relevant) */}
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
                    ? `后台导出中 ${existingMvTask.progress}%`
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
                          title: '删除已导出视频',
                          message: `确定删除「${track.title}」的已导出成品吗？`,
                          detail: '原曲与关联 MV 会完整保留，之后可随时重新导出。',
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

          {/* Core iOS Grouped Settings Card */}
          <div className="rounded-[20px] bg-white/[0.055] border border-white/10 divide-y divide-white/[0.08] overflow-hidden">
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
                  {targetFps} fps{targetFps === 60 ? ' · 丝滑' : ''}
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
          </div>

          {/* Collapsible Advanced Options (defaults collapsed for clean iOS feel) */}
          <div className="rounded-[20px] bg-white/[0.055] border border-white/10 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-2 text-[13px] hover:bg-white/[0.04] transition-colors cursor-pointer"
            >
              <span className="font-medium text-white/85">高级选项</span>
              <span className="flex items-center gap-1.5 text-[12px] text-white/48">
                <span>{deliveryLabel}</span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform duration-200 ${
                    showAdvanced ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>

            {showAdvanced && (
              <div className="px-3.5 pb-3.5 pt-2.5 border-t border-white/[0.08] space-y-3">
                {/* Delivery Mode */}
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

                {/* MV Inclusion & Segments (only if track has a linked MV) */}
                {mvRecord && (
                  <div className="space-y-2 pt-1">
                    <label className="flex items-center justify-between gap-2 text-[12.5px] text-white/85 cursor-pointer select-none">
                      <span>融入关联 MV 画面</span>
                      <input
                        type="checkbox"
                        checked={includeMvInVideo}
                        onChange={(e) => setIncludeMvInVideo(e.target.checked)}
                        className="w-4 h-4 rounded accent-[#e6b562] cursor-pointer"
                      />
                    </label>

                    {includeMvInVideo && (introConfigured || midConfigured || outroConfigured) && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {introConfigured && (
                          <button
                            type="button"
                            onClick={() => setIncludeMvIntro((v) => !v)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer border transition-colors ${
                              includeMvIntro
                                ? 'bg-white/16 border-white/24 text-white'
                                : 'bg-black/25 border-white/8 text-white/45'
                            }`}
                          >
                            前瞻
                          </button>
                        )}
                        {midConfigured && (
                          <button
                            type="button"
                            onClick={() => setIncludeMvMidBreaks((v) => !v)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer border transition-colors ${
                              includeMvMidBreaks
                                ? 'bg-white/16 border-white/24 text-white'
                                : 'bg-black/25 border-white/8 text-white/45'
                            }`}
                          >
                            中期剧情
                          </button>
                        )}
                        {outroConfigured && (
                          <button
                            type="button"
                            onClick={() => setIncludeMvOutro((v) => !v)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer border transition-colors ${
                              includeMvOutro
                                ? 'bg-white/16 border-white/24 text-white'
                                : 'bg-black/25 border-white/8 text-white/45'
                            }`}
                          >
                            尾声
                          </button>
                        )}
                      </div>
                    )}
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
                ? '下载效果视频'
                : deliveryMode === 'local-dir'
                ? '导出到本地文件夹'
                : '导出完整歌曲包'}
            </span>
          </button>

          <p className="text-center text-[11px] text-white/42 truncate">
            {loadingAssets
              ? '正在读取音视频…'
              : !audioBlob
              ? '未检测到本地音频文件'
              : `${activeQualityMeta.label} · ${targetFps}fps${
                  includeMvInVideo && mvRecord ? ' · 含 MV' : ''
                } · 后台合成不影响听歌`}
          </p>
        </div>
      </div>
    </div>,
    document.body
  );
};
