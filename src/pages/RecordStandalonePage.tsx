import React, { useEffect, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import {
  LiveRecordBackgroundMode,
  LiveRecordSessionConfig,
  LiveRecordStage,
} from '../components/export/LiveRecordStage';
import {
  getTrackById,
  getTrackMvs,
  loadPersonalization,
} from '../services/storage';
import { MvExportQuality } from '../types/ai';
import { PersonalizationSettings } from '../types/music';
import { DEFAULT_PALETTE, DEFAULT_PERSONALIZATION } from '../utils/constants';

export const RecordStandalonePage: React.FC = () => {
  const [config, setConfig] = useState<LiveRecordSessionConfig | null>(null);
  const [personalization, setPersonalization] = useState<PersonalizationSettings>(
    DEFAULT_PERSONALIZATION
  );
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const trackId = params.get('trackId') || '';
    const bgRaw = params.get('bg') || 'stage';
    const backgroundMode: LiveRecordBackgroundMode =
      bgRaw === 'green' || bgRaw === 'black' ? bgRaw : 'stage';
    const includeMv = params.get('mv') === '1';
    const preserveTimelineGaps = params.get('gaps') === '1';
    const includeIntroGap = params.get('intro') !== '0';
    const includeMidBreakGaps = params.get('mid') !== '0';
    const includeOutroGap = params.get('outro') !== '0';
    const startOffsetSec = Math.max(0, Number(params.get('start') || 0) || 0);
    const rawDur = Number(params.get('dur') || 0) || 0;
    const clipDurationSec = rawDur > 0 ? rawDur : null;
    const qRaw = params.get('q') || '1080p';
    const quality: MvExportQuality =
      qRaw === '720p' || qRaw === '1440p' || qRaw === '2160p' ? qRaw : '1080p';
    const fps = Math.max(24, Math.min(120, Number(params.get('fps') || 30) || 30));
    const preferredMvId = params.get('mvId');

    if (!trackId) {
      setErrorMsg('缺少曲目参数，请从播放器导出弹窗打开独立录屏页。');
      setLoading(false);
      return;
    }

    Promise.all([getTrackById(trackId), getTrackMvs(trackId), loadPersonalization()])
      .then(([track, mvs, prefs]) => {
        if (!active) return;
        if (!track) {
          setErrorMsg('本地曲库中未找到该曲目，请返回播放器重试。');
          setLoading(false);
          return;
        }
        const mvRecord =
          (preferredMvId ? mvs.find((m) => m.id === preferredMvId) : null) ||
          mvs.find((m) => m.isActive && m.timeline) ||
          mvs.find((m) => m.timeline) ||
          mvs[0] ||
          null;

        setPersonalization(prefs);
        setConfig({
          track,
          mvRecord,
          includeMv: Boolean(includeMv && mvRecord),
          backgroundMode,
          preserveTimelineGaps: Boolean(preserveTimelineGaps && mvRecord?.timeline),
          includeIntroGap,
          includeMidBreakGaps,
          includeOutroGap,
          startOffsetSec,
          clipDurationSec,
          quality,
          fps,
        });
        setLoading(false);
      })
      .catch((err) => {
        if (active) {
          setErrorMsg(err instanceof Error ? err.message : '加载录屏页面失败');
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="fixed inset-0 bg-black flex flex-col items-center justify-center gap-3 text-white/75 text-sm">
        <Loader2 className="w-6 h-6 animate-spin text-white" />
        <span>正在准备独立录屏播放页…</span>
      </div>
    );
  }

  if (errorMsg || !config) {
    return (
      <div className="fixed inset-0 bg-[#12090e] flex flex-col items-center justify-center gap-3 p-6 text-center text-white">
        <AlertCircle className="w-8 h-8 text-amber-300" />
        <p className="text-base font-semibold">无法加载独立录屏页</p>
        <p className="text-xs text-white/60 max-w-sm">{errorMsg}</p>
      </div>
    );
  }

  return (
    <LiveRecordStage
      config={config}
      personalization={personalization}
      palette={config.track.palette || DEFAULT_PALETTE}
      standalone={true}
    />
  );
};
