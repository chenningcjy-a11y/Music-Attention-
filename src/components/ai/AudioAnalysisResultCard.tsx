import React, { useState } from 'react';
import {
  AudioLines,
  Check,
  Copy,
  Disc3,
  Heart,
  Info,
  Music2,
  Sparkles,
  Tag,
  Timer,
} from 'lucide-react';
import { AiTaskRecord, AudioAnalysisResult } from '../../types/ai';

export interface AudioAnalysisResultPayload extends AudioAnalysisResult {
  providerName?: string;
  modelUsed?: string;
  analysisType?: 'comprehensive' | 'instruments' | 'rhythm-audio';
}

const ANALYSIS_TYPE_LABELS: Record<string, string> = {
  comprehensive: '综合风格与情绪分析',
  instruments: '真实音频乐器识别',
  'rhythm-audio': '真实音频节奏律动分析',
};

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
}

/**
 * Safely extracts structured AudioAnalysisResultPayload from an AiTaskRecord.
 * Falls back gracefully to parsing legacy resultSummary ("风格 · 情绪").
 */
export function extractAudioAnalysisFromTask(task: AiTaskRecord): {
  data: AudioAnalysisResultPayload | null;
  legacyGenre: string;
  legacyMood: string;
  legacyRhythm: string;
  isLegacySummaryOnly: boolean;
  summaryText: string;
} {
  const raw = task.resultData;
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const genre = asString(obj.genre);
    const mood = asString(obj.mood);
    const rhythmAndTempo = asString(obj.rhythmAndTempo);
    const curatedSummary = asString(obj.curatedSummary);
    const instruments = asStringArray(obj.instruments);
    const tags = asStringArray(obj.tags);
    const analyzedFromAudio = Boolean(obj.analyzedFromAudio);

    if (
      genre ||
      mood ||
      rhythmAndTempo ||
      curatedSummary ||
      instruments.length > 0 ||
      tags.length > 0
    ) {
      return {
        data: {
          genre: genre || '未标注',
          mood: mood || '未标注',
          rhythmAndTempo: rhythmAndTempo || '未标注',
          instruments,
          curatedSummary: curatedSummary || task.resultSummary || '',
          tags,
          analyzedFromAudio,
          providerName: asString(obj.providerName) || task.providerName,
          modelUsed: asString(obj.modelUsed) || task.modelName,
          analysisType:
            obj.analysisType === 'instruments' ||
            obj.analysisType === 'rhythm-audio' ||
            obj.analysisType === 'comprehensive'
              ? obj.analysisType
              : undefined,
        },
        legacyGenre: genre,
        legacyMood: mood,
        legacyRhythm: rhythmAndTempo,
        isLegacySummaryOnly: false,
        summaryText: task.resultSummary || curatedSummary,
      };
    }
  }

  const summary = (task.resultSummary || '').trim();
  if (!summary) {
    return {
      data: null,
      legacyGenre: '',
      legacyMood: '',
      legacyRhythm: '',
      isLegacySummaryOnly: true,
      summaryText: '',
    };
  }

  // Parse legacy format: "风格 · 情绪" or "风格：xxx · 情绪：yyy · 节奏：zzz"
  const parts = summary
    .split(/\s*[·|]\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  let legacyGenre = '';
  let legacyMood = '';
  let legacyRhythm = '';

  for (const part of parts) {
    if (part.startsWith('风格：') || part.startsWith('风格:')) {
      legacyGenre = part.replace(/^风格[：:]/, '').trim();
    } else if (part.startsWith('情绪：') || part.startsWith('情绪:')) {
      legacyMood = part.replace(/^情绪[：:]/, '').trim();
    } else if (part.startsWith('节奏：') || part.startsWith('节奏:')) {
      legacyRhythm = part.replace(/^节奏[：:]/, '').trim();
    }
  }

  if (!legacyGenre && !legacyMood && parts.length >= 2) {
    legacyGenre = parts[0];
    legacyMood = parts[1];
    if (parts.length >= 3) legacyRhythm = parts.slice(2).join(' · ');
  } else if (!legacyGenre && parts.length === 1) {
    legacyGenre = parts[0];
  }

  return {
    data: null,
    legacyGenre,
    legacyMood,
    legacyRhythm,
    isLegacySummaryOnly: true,
    summaryText: summary,
  };
}

interface AudioAnalysisResultCardProps {
  data?: AudioAnalysisResultPayload | null;
  fallbackSummary?: string;
  legacyGenre?: string;
  legacyMood?: string;
  legacyRhythm?: string;
  providerLabel?: string;
  modelLabel?: string;
  trackTitle?: string;
  accentPrimary: string;
  accentSecondary: string;
  className?: string;
}

export const AudioAnalysisResultCard: React.FC<AudioAnalysisResultCardProps> = ({
  data,
  fallbackSummary,
  legacyGenre,
  legacyMood,
  legacyRhythm,
  providerLabel,
  modelLabel,
  trackTitle,
  accentPrimary,
  accentSecondary,
  className = '',
}) => {
  const [copied, setCopied] = useState(false);

  const genre = data?.genre || legacyGenre || '';
  const mood = data?.mood || legacyMood || '';
  const rhythm = data?.rhythmAndTempo || legacyRhythm || '';
  const instruments = data?.instruments || [];
  const tags = data?.tags || [];
  const curatedSummary = data?.curatedSummary || fallbackSummary || '';
  const hasFullData = Boolean(data);
  const providerText = data?.providerName || providerLabel || '';
  const modelText = data?.modelUsed || modelLabel || '';
  const analysisTypeLabel = data?.analysisType
    ? ANALYSIS_TYPE_LABELS[data.analysisType]
    : '';

  const buildReportText = () => {
    const lines: string[] = [];
    if (trackTitle) lines.push(`曲目：${trackTitle}`);
    if (genre) lines.push(`音乐风格：${genre}`);
    if (mood) lines.push(`核心情绪：${mood}`);
    if (rhythm) lines.push(`节奏与律动：${rhythm}`);
    if (instruments.length > 0) lines.push(`乐器编配：${instruments.join('、')}`);
    if (curatedSummary) lines.push(`\n综合乐评：\n${curatedSummary}`);
    if (tags.length > 0) lines.push(`\n特征标签：${tags.map((t) => `#${t}`).join(' ')}`);
    return lines.join('\n');
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(buildReportText());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  return (
    <div
      className={`rounded-3xl border p-5 sm:p-6 space-y-5 relative overflow-hidden ${className}`}
      style={{
        borderColor: `${accentPrimary}55`,
        background: `linear-gradient(145deg, ${accentPrimary}18 0%, ${accentSecondary}12 45%, rgba(12, 8, 18, 0.72) 100%)`,
        boxShadow: `0 0 0 1px rgba(255,255,255,0.04) inset, 0 18px 42px -18px ${accentPrimary}55`,
      }}
    >
      {/* Decorative highlight glow */}
      <div
        className="pointer-events-none absolute -top-16 -right-16 w-48 h-48 rounded-full opacity-25 blur-3xl"
        style={{
          background: `radial-gradient(circle, ${accentPrimary}, transparent 70%)`,
        }}
      />

      {/* Header */}
      <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border border-white/15"
            style={{
              background: `linear-gradient(135deg, ${accentPrimary}66, ${accentSecondary}55)`,
            }}
          >
            <Sparkles className="w-5 h-5 text-white" />
          </div>
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base sm:text-lg font-semibold text-white">
                AI 歌曲分析结果
              </h3>
              {hasFullData ? (
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
                    data?.analyzedFromAudio
                      ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                      : 'bg-sky-500/20 border-sky-400/40 text-sky-200'
                  }`}
                >
                  <AudioLines className="w-3 h-3" />
                  <span>
                    {data?.analyzedFromAudio
                      ? '真实音频波形分析'
                      : '元信息与歌词推理'}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium border bg-amber-500/20 border-amber-400/40 text-amber-200">
                  <Info className="w-3 h-3" />
                  <span>历史摘要记录</span>
                </span>
              )}
            </div>
            <p className="text-xs text-white/60 truncate">
              {[providerText, modelText, analysisTypeLabel].filter(Boolean).join(' · ') ||
                '已完成智能分析'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleCopy()}
          className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/18 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap self-start sm:self-center shrink-0 transition-colors"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-300" />
              <span className="text-emerald-200">已复制报告</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>复制分析报告</span>
            </>
          )}
        </button>
      </div>

      {/* Primary Highlighted Attribute Cards */}
      {(genre || mood || rhythm) && (
        <div className="relative grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-2xl bg-gradient-to-br from-rose-500/20 to-rose-900/10 border border-rose-400/35 p-4 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-rose-200/90">
              <Disc3 className="w-3.5 h-3.5" />
              <span>音乐风格</span>
            </div>
            <p className="text-base sm:text-lg font-bold text-white leading-snug break-words">
              {genre || '未标注'}
            </p>
          </div>

          <div className="rounded-2xl bg-gradient-to-br from-violet-500/20 to-violet-900/10 border border-violet-400/35 p-4 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-violet-200/90">
              <Heart className="w-3.5 h-3.5" />
              <span>核心情绪</span>
            </div>
            <p className="text-base sm:text-lg font-bold text-white leading-snug break-words">
              {mood || '未标注'}
            </p>
          </div>

          <div className="rounded-2xl bg-gradient-to-br from-sky-500/20 to-sky-900/10 border border-sky-400/35 p-4 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-sky-200/90">
              <Timer className="w-3.5 h-3.5" />
              <span>节奏与律动</span>
            </div>
            <p className="text-sm sm:text-base font-bold text-white leading-snug break-words">
              {rhythm || (hasFullData ? '未标注' : '重新分析可获取详情')}
            </p>
          </div>
        </div>
      )}

      {/* Instruments */}
      {instruments.length > 0 && (
        <div className="relative space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-white/75">
            <Music2 className="w-3.5 h-3.5 text-emerald-300" />
            <span>识别要素 / 乐器编配</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {instruments.map((inst, idx) => (
              <span
                key={`${inst}-${idx}`}
                className="px-3 py-1 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-xs font-medium text-emerald-100"
              >
                {inst}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Highlighted Curated Summary */}
      {curatedSummary && (
        <div
          className="relative rounded-2xl bg-black/35 border border-white/12 p-4 space-y-1.5"
          style={{
            borderLeftWidth: '3px',
            borderLeftColor: accentPrimary,
          }}
        >
          <span className="text-[11px] font-semibold tracking-wide text-white/65 block">
            综合乐评与档案整理
          </span>
          <p className="text-sm text-white/95 leading-relaxed whitespace-pre-wrap">
            {curatedSummary}
          </p>
        </div>
      )}

      {/* Tags */}
      {tags.length > 0 && (
        <div className="relative flex flex-wrap items-center gap-2 pt-1">
          <Tag className="w-3.5 h-3.5 text-white/50 shrink-0" />
          {tags.map((t, idx) => (
            <span
              key={`${t}-${idx}`}
              className="px-2.5 py-0.5 rounded-lg bg-white/[0.08] border border-white/15 text-[11px] text-white/85"
            >
              #{t.replace(/^#/, '')}
            </span>
          ))}
        </div>
      )}

      {/* Helpful note for pre-upgrade legacy records */}
      {!hasFullData && (
        <div className="relative rounded-xl bg-amber-500/10 border border-amber-400/25 px-3.5 py-2.5 text-xs text-amber-100/90 flex items-start gap-2">
          <Info className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <span>
            该条记录生成于旧版本，仅保存了简要摘要。在「AI 工具箱 → 音乐分析」中重新执行分析后，这里将完整高亮保存乐器编配、节奏律动、综合乐评与特征标签。
          </span>
        </div>
      )}
    </div>
  );
};
