import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  FolderPlus,
  Lock,
  Music2,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import { useAi } from '../../context/AiContext';
import { useConfirmDialog } from '../../context/ConfirmDialogContext';
import { useMusic } from '../../context/MusicContext';
import { useTaskCenter } from '../../context/TaskCenterContext';
import {
  importLuminaBackupFiles,
  InspectedBackupBatch,
  inspectLuminaBackupFiles,
} from '../../services/backupService';
import { BackupSelectionOptions } from '../../types/music';

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

interface EmptyLibraryImportModalProps {
  onDismiss: () => void;
}

export const EmptyLibraryImportModal: React.FC<EmptyLibraryImportModalProps> = ({
  onDismiss,
}) => {
  const {
    activePalette,
    reloadAllLibraryData,
    importLocalFiles,
    showToast,
  } = useMusic();
  const { reloadTasksFromStorage } = useTaskCenter();
  const { refreshProviders, refreshStemServices } = useAi();
  const { confirmDanger } = useConfirmDialog();

  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [inspectedBatch, setInspectedBatch] = useState<InspectedBackupBatch | null>(null);
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [importOptions, setImportOptions] = useState<BackupSelectionOptions>({
    includeTracksMeta: true,
    includeTrackAudio: true,
    includePlaylists: true,
    includeMvTimelines: true,
    includeMvVideos: true,
    includeStems: true,
    includeAudioSettings: true,
    includePersonalization: true,
    includeAiData: true,
  });
  const [aiImportPassphrase, setAiImportPassphrase] = useState('');

  const hasAnyImportSelected = useMemo(() => {
    if (!inspectedBatch) return false;
    return (Object.keys(importOptions) as (keyof BackupSelectionOptions)[]).some(
      (key) => inspectedBatch.availableOptions[key] && importOptions[key]
    );
  }, [importOptions, inspectedBatch]);

  const handleSelectBackupFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (fileList.length === 0) return;

    setBusy(true);
    setErrorMsg(null);
    setProgress(`正在读取 ${fileList.length} 个备份文件清单...`);
    try {
      const inspected = await inspectLuminaBackupFiles(fileList);
      setInspectedBatch(inspected);
      setImportOptions({ ...inspected.availableOptions });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '解析备份文件失败，请确认文件格式为 .lumina 或 .json';
      setErrorMsg(msg);
      showToast(msg);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const handleSelectAudioFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await importLocalFiles(fileList);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '导入本地音频失败';
      setErrorMsg(msg);
      showToast(msg);
    } finally {
      e.target.value = '';
      setBusy(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!inspectedBatch) return;
    if (!hasAnyImportSelected) {
      showToast('请至少勾选一项要导入的数据');
      return;
    }
    if (importMode === 'replace') {
      const ok = await confirmDanger({
        title: '清空所选类别并写入备份',
        message:
          '您选择了「清空所选类别后写入」模式，当前本地已选类别中的旧数据将被清空后再写入备份内容，确定继续吗？',
        detail: '如无特殊需要，建议选择「智能合并与覆盖同项 (推荐)」。',
        confirmLabel: '确认清空并导入',
        tone: 'danger',
      });
      if (!ok) return;
    }

    setBusy(true);
    setErrorMsg(null);
    setProgress('正在零拷贝导入并自动保存...');
    try {
      await importLuminaBackupFiles(
        inspectedBatch,
        importOptions,
        importMode,
        (msg) => setProgress(msg),
        {
          aiVaultPassphrase: importOptions.includeAiData
            ? aiImportPassphrase.trim() || undefined
            : undefined,
        }
      );
      await reloadAllLibraryData();
      await reloadTasksFromStorage();
      await Promise.all([
        refreshProviders().catch(() => {}),
        refreshStemServices().catch(() => {}),
      ]);

      setAiImportPassphrase('');
      setInspectedBatch(null);
      showToast('导入完成并已自动保存');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '导入备份失败';
      setErrorMsg(msg);
      showToast(msg);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 backdrop-blur-md p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="empty-library-import-title"
    >
      <input
        ref={backupInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleSelectBackupFiles}
      />
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*,.mp3,.flac,.wav,.m4a,.ogg,.aac,.opus,.wma,.lrc"
        multiple
        className="hidden"
        onChange={handleSelectAudioFiles}
      />

      <div
        className={`relative w-full rounded-3xl bg-[#160711]/94 border border-white/15 shadow-[0_30px_90px_rgba(0,0,0,0.75)] backdrop-blur-2xl overflow-hidden flex flex-col max-h-[90vh] ${
          inspectedBatch ? 'max-w-2xl' : 'max-w-md'
        }`}
      >
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-px opacity-80"
          style={{
            background: `linear-gradient(90deg, transparent, ${activePalette.primary}, ${activePalette.secondary}, transparent)`,
          }}
        />

        <button
          type="button"
          onClick={onDismiss}
          disabled={busy}
          aria-label="关闭弹窗"
          className="absolute top-4 right-4 z-10 w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.14] border border-white/10 flex items-center justify-center text-white/65 hover:text-white transition-colors cursor-pointer disabled:opacity-40"
        >
          <X className="w-4 h-4" />
        </button>

        {!inspectedBatch ? (
          <div className="p-6 sm:p-8 text-center space-y-6">
            <div className="flex flex-col items-center space-y-3">
              <div
                className="w-16 h-16 rounded-2xl flex items-center justify-center shadow-xl border border-white/15"
                style={{
                  background: `linear-gradient(135deg, ${activePalette.primary}cc, ${activePalette.secondary}cc)`,
                }}
              >
                <Music2 className="w-8 h-8 text-white" />
              </div>
              <div className="space-y-1.5">
                <h2
                  id="empty-library-import-title"
                  className="font-display text-xl sm:text-2xl font-semibold text-white"
                >
                  当前曲库暂无歌曲
                </h2>
                <p className="text-xs sm:text-sm text-white/60 leading-relaxed max-w-xs mx-auto">
                  您可以直接导入之前导出的备份数据包（支持 .lumina 分卷 / .json），或添加本地音频文件开始聆听。
                </p>
              </div>
            </div>

            {progress && (
              <div className="p-3 rounded-xl bg-white/[0.08] border border-white/15 text-xs text-white flex items-center justify-center gap-2">
                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>{progress}</span>
              </div>
            )}

            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/35 text-xs text-rose-100 leading-relaxed text-left">
                {errorMsg}
              </div>
            )}

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => backupInputRef.current?.click()}
                className="w-full min-h-[46px] px-5 py-3 rounded-2xl text-sm font-semibold text-white flex items-center justify-center gap-2 shadow-lg transition-transform active:scale-[0.99] cursor-pointer disabled:opacity-55"
                style={{
                  background: `linear-gradient(135deg, ${activePalette.primary}, ${activePalette.secondary})`,
                }}
              >
                <Upload className="w-4 h-4 shrink-0" />
                <span>导入数据</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => audioInputRef.current?.click()}
                className="w-full min-h-[42px] px-4 py-2.5 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/12 text-xs font-medium text-white/90 flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-55"
              >
                <FolderPlus className="w-4 h-4 shrink-0" />
                <span>导入本地音频文件</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={onDismiss}
                className="w-full py-2 text-xs text-white/50 hover:text-white/80 transition-colors cursor-pointer disabled:opacity-40"
              >
                暂不导入，先进入界面
              </button>
            </div>
          </div>
        ) : (
          <div className="p-5 sm:p-6 overflow-y-auto lumina-scroll space-y-4">
            <div className="pr-8">
              <h2
                id="empty-library-import-title"
                className="font-display text-lg font-semibold text-white flex items-center gap-2"
              >
                <CheckCircle2
                  className="w-5 h-5 shrink-0"
                  style={{ color: activePalette.primary }}
                />
                <span>选择要导入的数据项</span>
              </h2>
              <p className="text-xs text-white/60 mt-1">
                {inspectedBatch.items.length === 1
                  ? `文件：${inspectedBatch.items[0].fileName}`
                  : `已批量选中 ${inspectedBatch.items.length} 个分卷文件`}
                （共 {formatFileSize(inspectedBatch.totalSizeBytes)}）
                {inspectedBatch.exportedAt
                  ? ` · 导出时间：${new Date(inspectedBatch.exportedAt).toLocaleString()}`
                  : ''}
              </p>
            </div>

            {progress && (
              <div className="p-3 rounded-xl bg-white/[0.08] border border-white/15 text-xs text-white flex items-center gap-2">
                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>{progress}</span>
              </div>
            )}

            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/35 text-xs text-rose-100 leading-relaxed">
                {errorMsg}
              </div>
            )}

            {inspectedBatch.missingSplitChunksWarning && (
              <div className="rounded-xl bg-amber-500/15 border border-amber-400/35 px-3.5 py-2.5 text-xs text-amber-100 leading-relaxed">
                {inspectedBatch.missingSplitChunksWarning}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setImportMode('merge')}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer ${
                  importMode === 'merge'
                    ? 'bg-white/20 border-white/35 text-white'
                    : 'bg-white/5 border-white/10 text-white/65 hover:text-white'
                }`}
              >
                智能合并与覆盖同项 (推荐)
              </button>
              <button
                type="button"
                onClick={() => setImportMode('replace')}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer ${
                  importMode === 'replace'
                    ? 'bg-rose-500/25 border-rose-400/50 text-rose-100'
                    : 'bg-white/5 border-white/10 text-white/65 hover:text-white'
                }`}
              >
                清空所选类别后写入
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(
                [
                  {
                    key: 'includeTracksMeta',
                    available: inspectedBatch.availableOptions.includeTracksMeta,
                    title: '歌曲信息与歌词调整',
                    desc: `包内含 ${inspectedBatch.manifest.tracksMetaCount} 首曲目、封面与歌词`,
                  },
                  {
                    key: 'includeTrackAudio',
                    available: inspectedBatch.availableOptions.includeTrackAudio,
                    title: '歌曲音频文件本体',
                    desc: `包内含 ${inspectedBatch.manifest.tracksAudioCount} 份音频文件`,
                  },
                  {
                    key: 'includePlaylists',
                    available: inspectedBatch.availableOptions.includePlaylists,
                    title: '播放列表与歌单排序',
                    desc: `包内含 ${inspectedBatch.manifest.playlistsCount} 个歌单`,
                  },
                  {
                    key: 'includeMvTimelines',
                    available: inspectedBatch.availableOptions.includeMvTimelines,
                    title: 'MV 时间轴与视效调整',
                    desc: `包内含 ${inspectedBatch.manifest.mvTimelinesCount} 条`,
                  },
                  {
                    key: 'includeMvVideos',
                    available: inspectedBatch.availableOptions.includeMvVideos,
                    title: 'MV 本地视频文件本体',
                    desc: `包内含 ${inspectedBatch.manifest.mvVideosCount} 个 MV 视频`,
                  },
                  {
                    key: 'includeStems',
                    available: inspectedBatch.availableOptions.includeStems,
                    title: 'AI 分离人声与伴奏音轨',
                    desc: `包内含 ${inspectedBatch.manifest.stemsCount} 组分离音轨`,
                  },
                  {
                    key: 'includeAudioSettings',
                    available: inspectedBatch.availableOptions.includeAudioSettings,
                    title: '音质、DSP 音效与预设方案',
                    desc: inspectedBatch.availableOptions.includeAudioSettings
                      ? `包含 ${inspectedBatch.manifest.savedAudioPresetsCount ?? 0} 套已保存方案`
                      : '此备份包未包含音效参数',
                  },
                  {
                    key: 'includePersonalization',
                    available: inspectedBatch.availableOptions.includePersonalization,
                    title: '个性化外观与播放偏好',
                    desc: inspectedBatch.manifest.hasPersonalization
                      ? '包含主题、字体与光效偏好'
                      : '此备份包未包含个性化偏好',
                  },
                  {
                    key: 'includeAiData',
                    available: inspectedBatch.availableOptions.includeAiData,
                    title: 'AI 智能中心配置与任务记录',
                    desc: `包含 ${inspectedBatch.manifest.aiProvidersCount} 个服务配置、${inspectedBatch.manifest.aiTasksCount} 条记录`,
                  },
                ] as {
                  key: keyof BackupSelectionOptions;
                  available: boolean;
                  title: string;
                  desc: string;
                }[]
              ).map((item) => (
                <label
                  key={item.key}
                  className={`flex items-start justify-between gap-3 p-3 rounded-xl border ${
                    item.available
                      ? 'bg-white/[0.05] border-white/12 hover:bg-white/[0.08] cursor-pointer'
                      : 'bg-white/[0.02] border-white/5 opacity-45 cursor-not-allowed'
                  }`}
                >
                  <div>
                    <span className="text-xs font-medium text-white block">
                      {item.title}
                    </span>
                    <span className="text-[11px] text-white/55 block mt-0.5 leading-relaxed">
                      {item.desc}
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!item.available}
                    checked={item.available && importOptions[item.key]}
                    onChange={(e) =>
                      setImportOptions((prev) => ({
                        ...prev,
                        [item.key]: e.target.checked,
                      }))
                    }
                    className="accent-rose-500 w-4 h-4 mt-0.5 shrink-0"
                  />
                </label>
              ))}
            </div>

            {importOptions.includeAiData && inspectedBatch.manifest.hasEncryptedAiKeys && (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/25 p-3.5 space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-emerald-100">
                  <Lock className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                  <span>
                    此数据包内含 {inspectedBatch.manifest.aiEncryptedKeysCount || ''} 把加密的 AI 密钥
                  </span>
                </div>
                <input
                  type="password"
                  value={aiImportPassphrase}
                  onChange={(e) => setAiImportPassphrase(e.target.value)}
                  autoComplete="current-password"
                  placeholder="输入解密密码（留空则跳过还原密钥）"
                  className="w-full px-3 py-2 rounded-xl bg-black/35 border border-white/15 text-xs text-white font-mono-tabular outline-none focus:border-white/40"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-white/10">
              <button
                type="button"
                disabled={busy}
                onClick={() => backupInputRef.current?.click()}
                className="text-xs text-white/60 hover:text-white cursor-pointer disabled:opacity-40"
              >
                重新选择文件
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setInspectedBatch(null);
                    setErrorMsg(null);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-white/8 hover:bg-white/14 text-xs text-white/80 cursor-pointer disabled:opacity-40"
                >
                  返回
                </button>
                <button
                  type="button"
                  disabled={busy || !hasAnyImportSelected}
                  onClick={handleConfirmImport}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  style={{
                    background: `linear-gradient(135deg, ${activePalette.primary}, ${activePalette.secondary})`,
                  }}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>确认导入并自动保存</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
