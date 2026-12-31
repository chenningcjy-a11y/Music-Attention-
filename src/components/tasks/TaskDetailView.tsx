import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Disc3,
  Download,
  FileAudio,
  Film,
  Headphones,
  Layers,
  Loader2,
  Mic2,
  Music2,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import {
  claimAudioPlayback,
  isAudioClaimCurrent,
  registerAudioSource,
  releaseAudioPlayback,
} from '../../audio/playbackArbiter';
import { useConfirmDialog } from '../../context/ConfirmDialogContext';
import { useMusic } from '../../context/MusicContext';
import { useTaskCenter } from '../../context/TaskCenterContext';
import { getMvExportResult, getTrackStems } from '../../services/storage';
import {
  AudioAnalysisResultCard,
  extractAudioAnalysisFromTask,
} from '../ai/AudioAnalysisResultCard';
import { AiTaskCategory, AiTaskRecord, AiTaskStatus } from '../../types/ai';
import { TrackStemsRecord } from '../../types/music';
import {
  formatBitrate,
  formatFileSize,
  formatSampleRate,
  formatTime,
} from '../../utils/constants';

interface TaskDetailViewProps {
  task: AiTaskRecord;
  onBack: () => void;
}

const CATEGORY_LABELS: Record<AiTaskCategory, string> = {
  stem_separation: '人声与伴奏分离',
  mv_export: 'MV 与舞台视频导出',
  audio_analysis: 'AI 歌曲分析',
  lyrics_assistant: 'AI 歌词处理',
  dsp_tuning: 'AI 智能调音',
  audio_processing: 'AI 音频处理',
  intent_routing: 'AI 智能调度',
  custom: '自定义 AI 任务',
};

const STATUS_META: Record<
  AiTaskStatus,
  { label: string; colorClass: string }
> = {
  queued: { label: '等待队列', colorClass: 'text-amber-300' },
  running: { label: '正在执行', colorClass: 'text-sky-300' },
  paused: { label: '已暂停', colorClass: 'text-violet-300' },
  awaiting_confirmation: { label: '待确认', colorClass: 'text-amber-200' },
  completed: { label: '已完成', colorClass: 'text-emerald-300' },
  cancelled: { label: '已取消', colorClass: 'text-white/55' },
  interrupted: { label: '已中断', colorClass: 'text-amber-300' },
  needs_resubmit: { label: '等待重新执行', colorClass: 'text-amber-300' },
  error: { label: '执行失败', colorClass: 'text-rose-300' },
};

function formatTimestamp(ts?: number): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export const TaskDetailView: React.FC<TaskDetailViewProps> = ({
  task,
  onBack,
}) => {
  const {
    activePalette,
    tracks,
    importTrackAndStemsToPlayer,
    pauseMainPlayer,
    showToast,
  } = useMusic();
  const { confirmDanger } = useConfirmDialog();
  const {
    pauseTask,
    resumeTask,
    cancelTask,
    retryTask,
    enqueueMvExportTask,
    downloadMvExportResult,
    deleteTaskRecord,
    deleteTaskStemResult,
    deleteTaskMvExportResult,
  } = useTaskCenter();

  const [stemRecord, setStemRecord] = useState<TrackStemsRecord | null>(null);
  const [loadingStems, setLoadingStems] = useState(false);

  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const previewSeqRef = useRef<number>(0);
  const [previewPlaying, setPreviewPlaying] = useState<
    'vocal' | 'instrumental' | null
  >(null);
  const [copiedResultText, setCopiedResultText] = useState(false);

  const sourceTrackStillInLibrary = Boolean(
    task.sourceTrackId && tracks.some((t) => t.id === task.sourceTrackId)
  );

  // Hydrate separated stems strictly by task.sourceTrackId (NEVER currentTrack)
  useEffect(() => {
    let active = true;
    if (task.category !== 'stem_separation' || !task.sourceTrackId) {
      setStemRecord(null);
      return;
    }
    setLoadingStems(true);
    getTrackStems(task.sourceTrackId)
      .then((rec) => {
        if (active) setStemRecord(rec || null);
      })
      .finally(() => {
        if (active) setLoadingStems(false);
      });
    return () => {
      active = false;
    };
  }, [task.category, task.sourceTrackId, task.status, task.stemMeta]);

  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoPreviewError, setVideoPreviewError] = useState(false);
  const [exportingMp4Mode, setExportingMp4Mode] = useState<'black' | 'green' | null>(null);

  const isCompletedVideoCached = Boolean(
    task.category === 'mv_export' &&
      task.status === 'completed' &&
      task.mvExportResult &&
      !task.mvExportResult.cacheDeletedAt &&
      (task.mvExportResult.mimeType.includes('webm') ||
        task.mvExportResult.mimeType.includes('mp4') ||
        task.mvExportResult.fileName.toLowerCase().endsWith('.webm') ||
        task.mvExportResult.fileName.toLowerCase().endsWith('.mp4'))
  );
  const isWebmResult = Boolean(
    task.mvExportResult &&
      (task.mvExportResult.mimeType.includes('webm') ||
        task.mvExportResult.fileName.toLowerCase().endsWith('.webm'))
  );
  const isMp4BlackConfig = task.mvExportConfig?.exportFormat === 'mp4-black';
  const isMp4GreenConfig = task.mvExportConfig?.exportFormat === 'mp4-green';
  const isPhotosMp4Result = Boolean(
    isMp4BlackConfig ||
      isMp4GreenConfig ||
      task.mvExportResult?.backgroundMode === 'black' ||
      task.mvExportResult?.backgroundMode === 'green'
  );
  const isTransparentWebmResult = Boolean(
    !isPhotosMp4Result &&
      (task.mvExportConfig?.exportFormat === 'transparent-webm' ||
        task.mvExportResult?.hasAlpha ||
        isWebmResult)
  );

  useEffect(() => {
    setVideoPreviewError(false);
    if (!isCompletedVideoCached) {
      setVideoPreviewUrl(null);
      return;
    }
    let active = true;
    let createdUrl: string | null = null;
    getMvExportResult(task.id).then((rec) => {
      if (!active || !rec?.blob) return;
      createdUrl = URL.createObjectURL(rec.blob);
      setVideoPreviewUrl(createdUrl);
    });
    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [isCompletedVideoCached, task.id]);

  const handleExportPhotosMp4FromWebm = async (mode: 'black' | 'green') => {
    if (!task.mvExportConfig || exportingMp4Mode) return;
    const trackId = task.sourceTrackId || task.mvExportConfig.trackId;
    const targetTrack = tracks.find((t) => t.id === trackId);
    if (!targetTrack) {
      showToast('曲库中未找到原曲，无法重新生成相册版 MP4');
      return;
    }
    setExportingMp4Mode(mode);
    try {
      await enqueueMvExportTask({
        track: targetTrack,
        mvRecord: null,
        config: {
          ...task.mvExportConfig,
          exportFormat: mode === 'green' ? 'mp4-green' : 'mp4-black',
          deliveryMode: 'video-only',
          includeMvInVideo: false,
        },
      });
      showToast(
        mode === 'green'
          ? `已开始导出「${targetTrack.title}」相册版 MP4（绿幕）`
          : `已开始导出「${targetTrack.title}」相册版 MP4（黑底）`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '创建相册版 MP4 导出失败');
    } finally {
      setExportingMp4Mode(null);
    }
  };

  // Register with global playback arbiter so main player or any other preview stops this immediately
  useEffect(() => {
    return registerAudioSource('task-detail', () => {
      previewSeqRef.current++;
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
      }
      setPreviewPlaying(null);
    });
  }, []);

  // Clean up independent preview player on unmount or task change
  useEffect(() => {
    return () => {
      previewSeqRef.current++;
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
        previewAudioRef.current.src = '';
      }
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      releaseAudioPlayback('task-detail');
    };
  }, [task.id]);

  const togglePreviewStem = async (stemType: 'vocal' | 'instrumental') => {
    if (!stemRecord) return;
    const audio =
      previewAudioRef.current || (previewAudioRef.current = new Audio());

    if (previewPlaying === stemType && !audio.paused) {
      previewSeqRef.current++;
      audio.pause();
      setPreviewPlaying(null);
      releaseAudioPlayback('task-detail');
      return;
    }

    const seq = ++previewSeqRef.current;
    const claimToken = claimAudioPlayback('task-detail');
    pauseMainPlayer();
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    const blob =
      stemType === 'vocal' ? stemRecord.vocalBlob : stemRecord.instrumentalBlob;
    const url = URL.createObjectURL(blob);
    previewUrlRef.current = url;
    audio.src = url;
    audio.onended = () => {
      setPreviewPlaying(null);
      releaseAudioPlayback('task-detail');
    };
    try {
      await audio.play();
      if (seq !== previewSeqRef.current || !isAudioClaimCurrent('task-detail', claimToken)) {
        audio.pause();
        setPreviewPlaying(null);
        return;
      }
      setPreviewPlaying(stemType);
    } catch {
      if (seq === previewSeqRef.current) {
        showToast('无法播放试听音轨，请检查浏览器音频权限');
        setPreviewPlaying(null);
      }
    }
  };

  const stMeta = STATUS_META[task.status];
  const baseTitle = task.sourceTrackTitle || task.trackTitle || task.taskName;
  const safeFileBase = baseTitle.replace(/[\\/:*?"<>|]/g, '_');

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/8 hover:bg-white/14 border border-white/12 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>返回任务列表</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {(task.category === 'stem_separation' ||
            task.category === 'mv_export') &&
            (task.status === 'running' || task.status === 'queued') && (
              <button
                type="button"
                onClick={() => void pauseTask(task.id)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/16 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Pause className="w-3.5 h-3.5" />
                <span>暂停任务</span>
              </button>
            )}

          {(task.status === 'paused' ||
            (task.category === 'mv_export' &&
              task.status === 'interrupted')) && (
            <button
              type="button"
              onClick={() => void resumeTask(task.id)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              style={{
                background: `linear-gradient(135deg, ${activePalette.primary}, ${activePalette.secondary})`,
              }}
            >
              <Play className="w-3.5 h-3.5" fill="currentColor" />
              <span>
                {task.category === 'mv_export' ? '继续导出' : '继续执行'}
              </span>
            </button>
          )}

          {(task.status === 'running' ||
            task.status === 'queued' ||
            task.status === 'paused') && (
            <button
              type="button"
              onClick={async () => {
                const ok = await confirmDanger({
                  title: '取消当前任务',
                  message: `确定要取消任务「${baseTitle}」吗？`,
                  detail:
                    task.category === 'mv_export'
                      ? '取消后将终止合成并清理临时导出断点。'
                      : '取消后当前处理进度将不会保留。',
                  confirmLabel: '确认取消任务',
                  tone: 'warning',
                });
                if (ok) await cancelTask(task.id);
              }}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-600/85 hover:bg-rose-500 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Square className="w-3.5 h-3.5" fill="currentColor" />
              <span>取消任务</span>
            </button>
          )}

          {(task.status === 'error' ||
            task.status === 'interrupted' ||
            task.status === 'needs_resubmit' ||
            task.status === 'cancelled') && (
            <button
              type="button"
              onClick={async () => {
                if (
                  task.category === 'mv_export' &&
                  task.status === 'interrupted' &&
                  task.hasResumableCheckpoint
                ) {
                  const ok = await confirmDanger({
                    title: '放弃断点并从头重新导出',
                    message: `当前任务已有 ${task.progress}% 的断点缓存，确定要清空断点从头重新导出吗？`,
                    detail: '如果只是接着刚才继续下载，请点击「继续导出」。',
                    confirmLabel: '确认从头导出',
                    tone: 'warning',
                  });
                  if (!ok) return;
                }
                await retryTask(task.id);
              }}
              className={
                task.category === 'mv_export' && task.status === 'interrupted'
                  ? 'min-h-[40px] px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/16 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap'
                  : 'min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap'
              }
              style={
                task.category === 'mv_export' && task.status === 'interrupted'
                  ? undefined
                  : {
                      background: `linear-gradient(135deg, ${activePalette.primary}, ${activePalette.secondary})`,
                    }
              }
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>
                {task.category === 'mv_export'
                  ? task.status === 'interrupted'
                    ? '从头重新导出'
                    : '重新导出'
                  : task.status === 'needs_resubmit'
                  ? '重新提交任务'
                  : '重试任务'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={async () => {
              const ok = await confirmDanger({
                title: '删除任务记录',
                message: `确定要删除任务「${baseTitle}」的历史记录吗？`,
                detail:
                  task.category === 'mv_export'
                    ? '删除后将同时清理该任务关联的导出 MV 成品与断点缓存；曲库中的原曲和原始 MV 视频保留。'
                    : '仅删除该任务记录，曲库中的原始歌曲不会被删除。',
                confirmLabel: '确认删除',
              });
              if (!ok) return;
              await deleteTaskRecord(task.id);
              onBack();
            }}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-rose-500/20 border border-white/12 text-xs text-white/75 hover:text-rose-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>删除任务记录</span>
          </button>
        </div>
      </div>

      {/* Primary Immutable Source & Status Card */}
      <section className="rounded-3xl bg-white/[0.045] backdrop-blur-xl border border-white/10 p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="w-20 h-20 rounded-2xl overflow-hidden shrink-0 bg-gradient-to-br from-rose-900/50 via-purple-900/50 to-black/70 border border-white/15 flex items-center justify-center">
            {task.sourceTrackCoverUrl ? (
              <img
                src={task.sourceTrackCoverUrl}
                alt={baseTitle}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <Disc3 className="w-8 h-8 text-white/50" />
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-white/55">
              <span>{CATEGORY_LABELS[task.category]}</span>
              <span aria-hidden="true">·</span>
              <span className={`font-medium ${stMeta.colorClass}`}>
                {stMeta.label}
              </span>
              {task.stepLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular text-white/75">
                    步骤 {task.stepLabel}
                  </span>
                </>
              )}
            </div>

            <h2 className="font-display text-xl sm:text-2xl font-semibold text-white truncate">
              {baseTitle}
            </h2>

            <p className="text-xs sm:text-sm text-white/65 truncate">
              {task.sourceTrackArtist || '未知艺术家'}
              {task.sourceTrackAlbum ? ` · ${task.sourceTrackAlbum}` : ''}
            </p>

            <p className="text-[11px] font-mono-tabular text-white/40 truncate">
              Task ID: {task.id}
              {task.sourceTrackId ? ` · Track ID: ${task.sourceTrackId}` : ''}
            </p>
          </div>
        </div>

        {/* Real Progress Strip */}
        <div className="space-y-2 pt-2 border-t border-white/10">
          <div className="flex items-center justify-between text-xs gap-3">
            <span className="text-white/85 flex items-center gap-1.5 min-w-0 truncate">
              {task.status === 'running' && (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-sky-300" />
              )}
              {task.status === 'completed' && (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-300" />
              )}
              {(task.status === 'error' ||
                task.status === 'interrupted' ||
                task.status === 'needs_resubmit') && (
                <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-300" />
              )}
              <span className="truncate">
                {task.stageLabel || stMeta.label}
              </span>
            </span>

            <div className="flex items-center gap-3 shrink-0 font-mono-tabular text-white/80">
              {task.renderSpeedFps != null &&
                task.renderSpeedFps > 0 &&
                task.status === 'running' && (
                  <span className="text-sky-200/90">
                    {task.renderSpeedFps} 帧/秒
                  </span>
                )}
              {task.estimatedRemainingSec != null &&
                task.estimatedRemainingSec > 0 &&
                task.status === 'running' && (
                  <span className="text-white/55">
                    预计剩余约 {task.estimatedRemainingSec}s
                  </span>
                )}
              <span className="font-semibold">{task.progress}%</span>
            </div>
          </div>

          <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${Math.max(task.status === 'queued' ? 2 : 0, task.progress)}%`,
                background:
                  task.status === 'error'
                    ? '#f43f5e'
                    : task.status === 'completed'
                    ? '#10b981'
                    : `linear-gradient(90deg, ${activePalette.primary}, ${activePalette.secondary})`,
              }}
            />
          </div>
        </div>

        {/* Metadata Grid */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-3 border-t border-white/10 text-xs">
          <div>
            <span className="text-white/45 block">分离模型 / AI 模型</span>
            <span className="text-white font-medium mt-1 block truncate">
              {task.modelName} ({task.providerName})
            </span>
          </div>
          <div>
            <span className="text-white/45 block">执行引擎</span>
            <span className="text-white font-medium mt-1 block truncate">
              {task.engineLabel || '默认引擎'}
            </span>
          </div>
          <div>
            <span className="text-white/45 block">源文件参数</span>
            <span className="text-white font-mono-tabular mt-1 block truncate">
              {task.sourceFileInfo
                ? `${task.sourceFileInfo.format} · ${formatFileSize(
                    task.sourceFileInfo.fileSizeBytes
                  )} · ${formatTime(task.sourceFileInfo.durationSec)}`
                : '—'}
            </span>
          </div>
          <div>
            <span className="text-white/45 block">采样率 / 码率</span>
            <span className="text-white font-mono-tabular mt-1 block truncate">
              {task.sourceFileInfo
                ? `${formatSampleRate(
                    task.sourceFileInfo.sampleRate
                  )} · ${formatBitrate(task.sourceFileInfo.bitrate)}`
                : '—'}
            </span>
          </div>
          <div>
            <span className="text-white/45 block">创建时间</span>
            <span className="text-white/80 font-mono-tabular mt-1 block">
              {formatTimestamp(task.createdAt || task.startedAt)}
            </span>
          </div>
          <div>
            <span className="text-white/45 block">开始时间</span>
            <span className="text-white/80 font-mono-tabular mt-1 block">
              {formatTimestamp(task.startedAt)}
            </span>
          </div>
          <div>
            <span className="text-white/45 block">完成时间</span>
            <span className="text-white/80 font-mono-tabular mt-1 block">
              {formatTimestamp(task.finishedAt)}
            </span>
          </div>
          <div>
            <span className="text-white/45 block">原始音频标识</span>
            <span className="text-white/70 font-mono-tabular mt-1 block truncate">
              {task.sourceFileInfo?.fileIdentifier || task.sourceTrackId || '—'}
            </span>
          </div>
        </div>

        {/* Error Message */}
        {task.errorMessage && (
          <div className="rounded-2xl bg-rose-500/12 border border-rose-400/25 p-4 flex items-start gap-2.5 text-xs text-rose-100">
            <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-medium">错误与中断说明</p>
              <p className="text-rose-200/90 leading-relaxed">
                {task.errorMessage}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Highlighted AI Song Analysis Result Panel */}
      {task.category === 'audio_analysis' &&
        (task.status === 'completed' ||
          Boolean(task.resultData) ||
          Boolean(task.resultSummary)) &&
        (() => {
          const parsed = extractAudioAnalysisFromTask(task);
          return (
            <AudioAnalysisResultCard
              data={parsed.data}
              fallbackSummary={parsed.summaryText}
              legacyGenre={parsed.legacyGenre}
              legacyMood={parsed.legacyMood}
              legacyRhythm={parsed.legacyRhythm}
              providerLabel={task.providerName}
              modelLabel={task.modelName}
              trackTitle={baseTitle}
              accentPrimary={activePalette.primary}
              accentSecondary={activePalette.secondary}
            />
          );
        })()}

      {/* Highlighted General AI Result Panel (Lyrics / DSP / Assistant / Custom) */}
      {task.category !== 'audio_analysis' &&
        task.category !== 'stem_separation' &&
        task.category !== 'mv_export' &&
        (Boolean(task.resultSummary) || Boolean(task.resultData)) &&
        (() => {
          const rawObj =
            task.resultData && typeof task.resultData === 'object'
              ? (task.resultData as Record<string, unknown>)
              : null;
          const lyricsText =
            rawObj && typeof rawObj.bilingualLyrics === 'string'
              ? rawObj.bilingualLyrics.trim()
              : '';
          const explanationText =
            rawObj && typeof rawObj.explanation === 'string'
              ? rawObj.explanation.trim()
              : '';
          const displaySummary =
            explanationText || task.resultSummary || '任务已完成并生成结果';
          const copyContent = lyricsText
            ? `${displaySummary}\n\n${lyricsText}`
            : displaySummary;

          return (
            <section
              className="rounded-3xl border p-5 sm:p-6 space-y-4"
              style={{
                borderColor: `${activePalette.primary}50`,
                background: `linear-gradient(145deg, ${activePalette.primary}16 0%, rgba(12, 8, 18, 0.72) 100%)`,
                boxShadow: `0 16px 36px -20px ${activePalette.primary}55`,
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div
                    className="w-9 h-9 rounded-xl flex items-center justify-center border border-white/15"
                    style={{
                      background: `linear-gradient(135deg, ${activePalette.primary}66, ${activePalette.secondary}55)`,
                    }}
                  >
                    <Sparkles className="w-4 h-4 text-white" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-white">
                      任务执行结果
                    </h3>
                    <p className="text-xs text-white/55">
                      {CATEGORY_LABELS[task.category]} · {task.providerName} ·{' '}
                      {task.modelName}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(copyContent);
                      setCopiedResultText(true);
                      window.setTimeout(() => setCopiedResultText(false), 1800);
                    } catch {
                      // ignore clipboard restriction
                    }
                  }}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/18 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedResultText ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-300" />
                      <span className="text-emerald-200">已复制</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>复制结果</span>
                    </>
                  )}
                </button>
              </div>

              <div
                className="rounded-2xl bg-black/35 border border-white/12 p-4"
                style={{
                  borderLeftWidth: '3px',
                  borderLeftColor: activePalette.primary,
                }}
              >
                <p className="text-sm text-white/95 leading-relaxed whitespace-pre-wrap">
                  {displaySummary}
                </p>
              </div>

              {lyricsText && (
                <div className="space-y-2">
                  <span className="text-xs font-medium text-white/65 block">
                    生成歌词内容
                  </span>
                  <pre className="whitespace-pre-wrap font-sans text-xs sm:text-sm text-white/90 leading-relaxed max-h-80 overflow-y-auto lumina-scroll bg-black/35 p-4 rounded-2xl border border-white/12">
                    {lyricsText}
                  </pre>
                </div>
              )}
            </section>
          );
        })()}

      {/* MV Export Configuration, Checkpoint Status & Result Panel */}
      {task.category === 'mv_export' && (
        <section className="rounded-3xl bg-white/[0.045] backdrop-blur-xl border border-white/10 p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Film className="w-5 h-5 text-rose-300 shrink-0" />
              <div>
                <h3 className="text-base font-semibold text-white">
                  {isPhotosMp4Result
                    ? isMp4GreenConfig || task.mvExportResult?.backgroundMode === 'green'
                      ? '相册版 MP4 成品（绿幕抠像）'
                      : '相册版 MP4 成品（黑底抠像）'
                    : isTransparentWebmResult
                    ? '透明 WebM 叠加层成品'
                    : 'MV 导出参数与断点/成品管理'}
                </h3>
                <p className="text-xs text-white/55 mt-0.5">
                  {isPhotosMp4Result
                    ? isMp4GreenConfig || task.mvExportResult?.backgroundMode === 'green'
                      ? 'H.264 + AAC，支持手机/电脑相册直接观看；剪映等软件选「色度抠图」去绿底'
                      : 'H.264 + AAC，支持手机/电脑相册直接观看；剪映等软件选「滤色」去黑底'
                    : isTransparentWebmResult
                    ? 'VP9 透明通道 + 48kHz 歌曲音频（无黑底/无白底），供网页预览或电脑剪辑软件使用'
                    : '配置前瞻、中期、后期片段与分辨率参数；编码关键帧每 6 秒自动落盘持久化'}
                </p>
              </div>
            </div>

            {task.status === 'completed' && task.mvExportResult && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!task.mvExportResult.cacheDeletedAt ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void downloadMvExportResult(task.id)}
                      className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      style={{
                        background: `linear-gradient(135deg, ${activePalette.primary}, ${activePalette.secondary})`,
                      }}
                    >
                      <Download className="w-4 h-4" />
                      <span>下载导出文件</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const sizeLabel =
                          task.mvExportResult && task.mvExportResult.sizeBytes > 0
                            ? formatFileSize(task.mvExportResult.sizeBytes)
                            : '缓存文件';
                        const ok = await confirmDanger({
                          title: '删除已下载的 MV 成品',
                          message: `确定要删除「${task.mvExportResult?.fileName || baseTitle}」（${sizeLabel}）吗？`,
                          detail:
                            '删除后将立即释放该导出文件占用的本地存储与内存，不再占用浏览器空间；曲库中的原曲与原始 MV 源文件保留。',
                          confirmLabel: '确认删除并释放内存',
                        });
                        if (ok) await deleteTaskMvExportResult(task.id);
                      }}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-xs font-medium text-rose-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>删除已下载 MV（释放内存）</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => void retryTask(task.id)}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/16 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>缓存已删除 · 重新导出 MV</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {task.mvExportConfig && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="rounded-2xl bg-black/25 border border-white/8 p-3.5 space-y-1">
                <span className="text-white/45 block">画质与帧率</span>
                <span className="text-white font-mono-tabular font-semibold block">
                  {task.mvExportConfig.quality.toUpperCase()} · {task.mvExportConfig.fps} fps
                </span>
              </div>
              <div className="rounded-2xl bg-black/25 border border-white/8 p-3.5 space-y-1">
                <span className="text-white/45 block">交付方式</span>
                <span className="text-white font-medium block">
                  {task.mvExportConfig.deliveryMode === 'zip-folder'
                    ? '完整歌曲文件夹 (.zip)'
                    : task.mvExportConfig.deliveryMode === 'local-dir'
                    ? '写入系统本地文件夹'
                    : '仅导出效果视频'}
                </span>
              </div>
              <div className="rounded-2xl bg-black/25 border border-white/8 p-3.5 space-y-1">
                <span className="text-white/45 block">导出片段范围</span>
                <span className="text-white font-mono-tabular font-medium block">
                  {task.mvExportConfig.durationMode === 'custom'
                    ? `${formatTime(task.mvExportConfig.startOffsetSec)} 起 · ${
                        task.mvExportConfig.clipDurationSec || 0
                      }s`
                    : '完整全曲'}
                </span>
              </div>
              <div className="rounded-2xl bg-black/25 border border-white/8 p-3.5 space-y-1">
                <span className="text-white/45 block">
                  {isTransparentWebmResult || isPhotosMp4Result
                    ? '背景与空白段'
                    : 'MV 剧情分段设置'}
                </span>
                <span className="text-white font-medium flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                  <span className="truncate">
                    {isPhotosMp4Result
                      ? `${
                          isMp4GreenConfig || task.mvExportResult?.backgroundMode === 'green'
                            ? '绿幕 MP4'
                            : '黑底 MP4'
                        }${task.mvExportConfig.preserveTimelineGaps ? ' · 保留空白段' : ' · 纯专辑歌词'}`
                      : isTransparentWebmResult
                      ? task.mvExportConfig.preserveTimelineGaps
                        ? '透明背景 · 保留空白段'
                        : '透明背景 · 纯专辑歌词'
                      : !task.mvExportConfig.includeMvInVideo
                      ? '纯网页封面舞台'
                      : `前瞻:${task.mvExportConfig.includeMvIntro ? '含' : '跳'} · 中期:${
                          task.mvExportConfig.includeMvMidBreaks ? '含' : '跳'
                        } · 后期:${task.mvExportConfig.includeMvOutro ? '含' : '跳'}`}
                  </span>
                </span>
              </div>
            </div>
          )}

          {(task.status === 'paused' || task.status === 'interrupted') && (
            <div className="rounded-2xl bg-amber-500/10 border border-amber-400/25 px-4 py-3 text-xs text-amber-100 leading-relaxed">
              {task.hasResumableCheckpoint
                ? `已校验本地 WebCodecs 编码断点（${task.progress}%${
                    task.mvExportConfig?.includeMvInVideo ? ' · 确认已载入 MV 视频流' : ''
                  }）。点击上方「继续导出」即可从断点无缝续传。`
                : '暂未检测到已载入完整 MV 的有效断点。点击上方「继续导出」将自动清理无效缓存并重新从头合成（强制载入 MV），确保成片必含完整 MV 画面。'}
            </div>
          )}

          {task.status === 'completed' && task.mvExportResult && (
            <div className="space-y-3">
              <div
                className={`rounded-2xl border px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs ${
                  task.mvExportResult.cacheDeletedAt
                    ? 'bg-white/[0.04] border-white/12 text-white/70'
                    : 'bg-emerald-500/10 border-emerald-400/25 text-emerald-100'
                }`}
              >
                <span className="font-medium truncate">
                  {task.mvExportResult.cacheDeletedAt
                    ? `原成品：${task.mvExportResult.fileName}（本地缓存已删除，已释放内存）`
                    : `成品文件：${task.mvExportResult.fileName}`}
                </span>
                <span className="font-mono-tabular opacity-85 shrink-0">
                  {task.mvExportResult.width}×{task.mvExportResult.height} ·{' '}
                  {task.mvExportResult.fps} fps ·{' '}
                  {formatTime(task.mvExportResult.durationSec)} ·{' '}
                  {task.mvExportResult.cacheDeletedAt
                    ? '已释放内存'
                    : formatFileSize(task.mvExportResult.sizeBytes)}
                </span>
              </div>

              {videoPreviewUrl && (
                <div className="space-y-2.5">
                  <div
                    className={`relative aspect-video w-full max-w-2xl rounded-2xl overflow-hidden border border-white/12 ${
                      isTransparentWebmResult
                        ? 'bg-[#23262b] bg-[linear-gradient(45deg,#2e3239_25%,transparent_25%),linear-gradient(-45deg,#2e3239_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#2e3239_75%),linear-gradient(-45deg,transparent_75%,#2e3239_75%)] bg-[length:20px_20px] bg-[position:0_0,0_10px,10px_-10px,-10px_0]'
                        : isMp4GreenConfig || task.mvExportResult?.backgroundMode === 'green'
                        ? 'bg-[#00FF00]'
                        : 'bg-black'
                    }`}
                  >
                    {videoPreviewError ? (
                      <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-black/70 text-xs text-white/75 space-y-1.5">
                        <AlertTriangle className="w-5 h-5 text-amber-300" />
                        <p className="font-medium text-white">当前浏览器不支持直接解码预览此 .webm 透明视频</p>
                        <p className="text-white/55">
                          可改用下方按钮导出「相册版 MP4（黑底/绿幕）」，网页与手机/电脑相册均可直接播放。
                        </p>
                      </div>
                    ) : (
                      <video
                        src={videoPreviewUrl}
                        controls
                        playsInline
                        onError={() => setVideoPreviewError(true)}
                        className="w-full h-full block object-contain"
                      />
                    )}
                  </div>

                  <p className="text-[11px] text-white/48">
                    {isTransparentWebmResult
                      ? '透明通道预览（棋盘格为完全透明，无黑底/无白底）'
                      : isMp4GreenConfig || task.mvExportResult?.backgroundMode === 'green'
                      ? '相册版 MP4 预览（绿幕底，手机/电脑相册可直接播放，剪辑时选「色度抠图」去绿底）'
                      : isPhotosMp4Result
                      ? '相册版 MP4 预览（黑底，手机/电脑相册可直接播放，剪辑时选「滤色」去黑底）'
                      : '导出视频预览'}
                    {typeof task.mvExportResult.gapCount === 'number' &&
                    task.mvExportResult.gapCount > 0
                      ? ` · 含 ${task.mvExportResult.gapCount} 处空白段 (${(
                          task.mvExportResult.totalGapSec || 0
                        ).toFixed(1)}s)`
                      : ''}
                  </p>

                  {isTransparentWebmResult && (
                    <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-2xl bg-amber-500/10 border border-amber-400/22 text-xs text-amber-100">
                      <span className="leading-relaxed">
                        手机 / 系统相册不支持直接播放 .webm 透明文件；如需存相册观看，请另存一份 MP4：
                      </span>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={exportingMp4Mode !== null || !sourceTrackStillInLibrary}
                          onClick={() => void handleExportPhotosMp4FromWebm('black')}
                          className="px-3 py-1.5 rounded-xl bg-white/14 hover:bg-white/22 border border-white/20 text-[11.5px] font-medium text-white cursor-pointer disabled:opacity-45"
                        >
                          {exportingMp4Mode === 'black' ? '正在提交…' : '导出相册版 MP4（黑底）'}
                        </button>
                        <button
                          type="button"
                          disabled={exportingMp4Mode !== null || !sourceTrackStillInLibrary}
                          onClick={() => void handleExportPhotosMp4FromWebm('green')}
                          className="px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/30 text-[11.5px] font-medium text-emerald-100 cursor-pointer disabled:opacity-45"
                        >
                          {exportingMp4Mode === 'green' ? '正在提交…' : '导出相册版 MP4（绿幕）'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {task.mvExportResult.alignmentVerification && (() => {
                const v = task.mvExportResult!.alignmentVerification!;
                const isFailed = v.status === 'failed';
                const isWarn = v.status === 'warning';
                const boxClass = isFailed
                  ? 'bg-rose-500/10 border-rose-400/30 text-rose-100'
                  : isWarn
                  ? 'bg-amber-500/10 border-amber-400/30 text-amber-100'
                  : 'bg-emerald-500/10 border-emerald-400/25 text-emerald-100';
                const badgeClass = isFailed
                  ? 'bg-rose-500/20 text-rose-200 border-rose-400/35'
                  : isWarn
                  ? 'bg-amber-500/20 text-amber-200 border-amber-400/35'
                  : 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35';
                const badgeText = isFailed
                  ? '校验未通过'
                  : isWarn
                  ? '存在轻微偏差'
                  : '对齐校验通过';
                return (
                  <div className={`rounded-2xl border p-4 space-y-3 ${boxClass}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        {isFailed ? (
                          <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
                        ) : isWarn ? (
                          <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                        ) : (
                          <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" />
                        )}
                        <span>MV / 音频 / 歌词自动对齐校验报告</span>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-medium ${badgeClass}`}
                      >
                        {badgeText}
                      </span>
                    </div>

                    <p className="text-xs opacity-90">{v.summary}</p>

                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px]">
                      <div className="rounded-xl bg-black/25 border border-white/10 px-2.5 py-2">
                        <span className="text-white/45 block">MV 画面装载率</span>
                        <span className="font-mono-tabular font-semibold text-white">
                          {v.mvIncludedRequested ? `${v.mvFrameCoveragePct}%` : '纯舞台'}
                        </span>
                      </div>
                      <div className="rounded-xl bg-black/25 border border-white/10 px-2.5 py-2">
                        <span className="text-white/45 block">MV 同步偏差</span>
                        <span className="font-mono-tabular font-semibold text-white">
                          {v.mvIncludedRequested
                            ? `${v.avgMvDriftMs} / ${v.maxMvDriftMs} ms`
                            : '—'}
                        </span>
                      </div>
                      <div className="rounded-xl bg-black/25 border border-white/10 px-2.5 py-2">
                        <span className="text-white/45 block">音画时长差</span>
                        <span className="font-mono-tabular font-semibold text-white">
                          {v.audioVideoDeltaMs} ms
                        </span>
                      </div>
                      <div className="rounded-xl bg-black/25 border border-white/10 px-2.5 py-2">
                        <span className="text-white/45 block">同步歌词踩点</span>
                        <span className="font-mono-tabular font-semibold text-white">
                          {v.lyricCuesChecked > 0
                            ? `${v.lyricCuesAligned}/${v.lyricCuesChecked} (${v.maxLyricDriftMs}ms)`
                            : '无时间轴'}
                        </span>
                      </div>
                      <div className="rounded-xl bg-black/25 border border-white/10 px-2.5 py-2">
                        <span className="text-white/45 block">容器实测时长</span>
                        <span className="font-mono-tabular font-semibold text-white">
                          {v.containerDurationSec}s / {v.expectedDurationSec}s
                        </span>
                      </div>
                      <div className="rounded-xl bg-black/25 border border-white/10 px-2.5 py-2">
                        <span className="text-white/45 block">平均渲染速率</span>
                        <span className="font-mono-tabular font-semibold text-white">
                          {v.renderFpsAvg} fps
                        </span>
                      </div>
                    </div>

                    {v.notes.length > 0 && (
                      <ul className="space-y-1 text-[11px] text-white/80 list-disc list-inside">
                        {v.notes.map((n, idx) => (
                          <li key={idx}>{n}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })()}

              {task.mvExportResult.manifestPaths &&
                task.mvExportResult.manifestPaths.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {task.mvExportResult.manifestPaths.map((item) => (
                      <div
                        key={item.path}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-black/25 border border-white/8 text-xs"
                      >
                        <span className="text-white/85 truncate" title={item.path}>
                          {item.path}
                        </span>
                        <span className="font-mono-tabular text-white/50 shrink-0">
                          {item.sizeText}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
            </div>
          )}
        </section>
      )}

      {/* Stem Separation Results Panel (Decoupled from currentTrack!) */}
      {task.category === 'stem_separation' && task.status === 'completed' && (
        <section className="rounded-3xl bg-white/[0.045] backdrop-blur-xl border border-white/10 p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-white">
                分离结果音轨（独立绑定至原曲：{baseTitle}）
              </h3>
              <p className="text-xs text-white/55 mt-0.5">
                试听操作仅在此详情页内独立播放，不会更改主播放器当前播放曲目；如需混音请点击「导入播放器」
              </p>
            </div>

            {stemRecord && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={!sourceTrackStillInLibrary}
                  onClick={() =>
                    task.sourceTrackId &&
                    void importTrackAndStemsToPlayer(task.sourceTrackId)
                  }
                  title={
                    sourceTrackStillInLibrary
                      ? '加载原曲与分离双轨至主播放器'
                      : '曲库中已找不到该原曲'
                  }
                  className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                  style={{
                    background: `linear-gradient(135deg, ${activePalette.primary}, ${activePalette.secondary})`,
                  }}
                >
                  <Headphones className="w-4 h-4" />
                  <span>导入播放器</span>
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    const ok = await confirmDanger({
                      title: '删除分离音轨结果',
                      message: `确定要删除「${baseTitle}」的人声与伴奏分离缓存吗？`,
                      detail: '删除后将释放分离 WAV 音轨占用的本地存储与内存，曲库原曲仍保留。',
                      confirmLabel: '确认删除分离结果',
                    });
                    if (ok) await deleteTaskStemResult(task.id);
                  }}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/25 text-xs text-rose-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>删除分离结果</span>
                </button>
              </div>
            )}
          </div>

          {loadingStems ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-white/60">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>正在读取分离音轨缓存…</span>
            </div>
          ) : !stemRecord ? (
            <div className="rounded-2xl bg-black/25 border border-white/10 p-5 text-xs text-white/65 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <FileAudio className="w-4 h-4 text-white/45 shrink-0" />
                <span>该任务的分离音轨缓存已被清理。原始歌曲仍保留在曲库中。</span>
              </div>
              {sourceTrackStillInLibrary && (
                <button
                  type="button"
                  onClick={() => void retryTask(task.id)}
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/18 text-white cursor-pointer whitespace-nowrap"
                >
                  重新分离
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {(task.stemMeta?.qualityPreset ||
                task.stemMeta?.aiAdvisorSummary ||
                stemRecord.aiAdvisorSummary) && (
                <div className="rounded-2xl bg-fuchsia-500/10 border border-fuchsia-400/25 px-4 py-3 text-xs text-fuchsia-100/90 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 font-medium text-white">
                    <span>声学分离优化方案</span>
                    {task.stemMeta?.qualityPreset && (
                      <span className="px-2 py-0.5 rounded-md bg-white/10 text-[11px] font-mono-tabular">
                        {task.stemMeta.qualityPreset === 'ultra-clean'
                          ? '高纯净降噪 (高重叠窗)'
                          : task.stemMeta.qualityPreset === 'preserve-harmony'
                          ? '保留和声与空间混响'
                          : '均衡标准'}
                      </span>
                    )}
                  </div>
                  {(task.stemMeta?.aiAdvisorSummary || stemRecord.aiAdvisorSummary) && (
                    <p className="text-fuchsia-100/80 leading-relaxed">
                      {task.stemMeta?.aiAdvisorSummary || stemRecord.aiAdvisorSummary}
                    </p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Vocal Track */}
              <div className="rounded-2xl bg-gradient-to-br from-fuchsia-500/[0.12] to-transparent border border-fuchsia-400/25 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Mic2 className="w-4 h-4 text-fuchsia-300" />
                    <span className="text-sm font-semibold text-white">
                      Vocal：人声音轨
                    </span>
                  </div>
                  <span className="text-xs font-mono-tabular text-fuchsia-200/80">
                    {formatFileSize(stemRecord.vocalBlob.size)} ·{' '}
                    {stemRecord.vocalBlob.type.includes('flac') ? 'FLAC' : 'WAV'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void togglePreviewStem('vocal')}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-fuchsia-500/25 hover:bg-fuchsia-500/35 border border-fuchsia-400/35 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {previewPlaying === 'vocal' ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        <span>停止试听人声</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>试听人声</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      triggerBlobDownload(
                        stemRecord.vocalBlob,
                        `${safeFileBase}-Vocal.${
                          stemRecord.vocalBlob.type.includes('flac') ? 'flac' : 'wav'
                        }`
                      )
                    }
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/16 border border-white/15 text-xs text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>下载人声</span>
                  </button>
                </div>
              </div>

              {/* Instrumental Track */}
              <div className="rounded-2xl bg-gradient-to-br from-indigo-500/[0.14] to-transparent border border-indigo-400/25 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Music2 className="w-4 h-4 text-indigo-300" />
                    <span className="text-sm font-semibold text-white">
                      Instrumental：伴奏音轨
                    </span>
                  </div>
                  <span className="text-xs font-mono-tabular text-indigo-200/80">
                    {formatFileSize(stemRecord.instrumentalBlob.size)} ·{' '}
                    {stemRecord.instrumentalBlob.type.includes('flac') ? 'FLAC' : 'WAV'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void togglePreviewStem('instrumental')}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-indigo-500/25 hover:bg-indigo-500/35 border border-indigo-400/35 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {previewPlaying === 'instrumental' ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        <span>停止试听伴奏</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>试听伴奏</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      triggerBlobDownload(
                        stemRecord.instrumentalBlob,
                        `${safeFileBase}-Instrumental.${
                          stemRecord.instrumentalBlob.type.includes('flac') ? 'flac' : 'wav'
                        }`
                      )
                    }
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/16 border border-white/15 text-xs text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>下载伴奏</span>
                  </button>
                </div>
              </div>
            </div>
            </div>
          )}
        </section>
      )}

      {/* Stage Timeline Log */}
      <section className="rounded-3xl bg-white/[0.045] backdrop-blur-xl border border-white/10 p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-2">
          <Clock className="w-4 h-4 text-white/70" />
          <h3 className="text-sm font-semibold text-white">任务处理阶段日志</h3>
        </div>

        {(!task.stageLogs || task.stageLogs.length === 0) ? (
          <p className="text-xs text-white/50">
            {task.resultSummary || task.stageLabel || '暂无详细阶段记录'}
          </p>
        ) : (
          <div className="divide-y divide-white/8 text-xs">
            {task.stageLogs.map((log, i) => (
              <div
                key={`${log.timestamp}-${i}`}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-mono-tabular text-white/45 shrink-0">
                    {new Date(log.timestamp).toLocaleTimeString('zh-CN', {
                      hour12: false,
                    })}
                  </span>
                  <span className="text-white/90 font-medium truncate">
                    {log.stage}
                  </span>
                </div>
                {log.detail && (
                  <span className="text-white/55 truncate sm:max-w-md">
                    {log.detail}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
