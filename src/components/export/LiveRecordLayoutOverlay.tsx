import React, { useEffect, useRef, useState } from 'react';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  ArrowUpDown,
  ChevronDown,
  Eye,
  EyeOff,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Type,
  X,
} from 'lucide-react';
import {
  cloneRecordLayout,
  DEFAULT_RECORD_LAYOUT,
  getContainedVideoRect,
  getNormalizedItemBox,
  RECORD_LAYOUT_META,
  RecordLayoutItemId,
  RecordStageLayout,
  RenderedRect,
} from './recordLayout';

interface LiveRecordLayoutOverlayProps {
  layout: RecordStageLayout;
  onChangeLayout: (next: RecordStageLayout) => void;
  titleText: string;
  onChangeTitleText: (val: string) => void;
  artistText: string;
  onChangeArtistText: (val: string) => void;
  trackTitle: string;
  trackAlbum?: string;
  primaryColor: string;
  secondaryColor: string;
  canStart: boolean;
  onCloseEditor: () => void;
  onStartRecord: () => void;
}

type DragState =
  | {
      kind: 'move';
      id: RecordLayoutItemId;
      startClientX: number;
      startClientY: number;
      origX: number;
      origY: number;
    }
  | {
      kind: 'resize';
      id: RecordLayoutItemId;
      startClientX: number;
      startClientY: number;
      origScale: number;
      minScale: number;
      maxScale: number;
    };

const SNAP_THRESHOLD = 0.016;

export const LiveRecordLayoutOverlay: React.FC<LiveRecordLayoutOverlayProps> = ({
  layout,
  onChangeLayout,
  titleText,
  onChangeTitleText,
  artistText,
  onChangeArtistText,
  trackTitle,
  trackAlbum,
  primaryColor,
  secondaryColor,
  canStart,
  onCloseEditor,
  onStartRecord,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [selectedId, setSelectedId] = useState<RecordLayoutItemId>('cover');
  const [videoRect, setVideoRect] = useState<RenderedRect>({
    left: 0,
    top: 0,
    width: 1280,
    height: 720,
  });
  const [snapGuideX, setSnapGuideX] = useState<number | null>(null);
  const [snapGuideY, setSnapGuideY] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [dockPos, setDockPos] = useState<'bottom' | 'top'>('bottom');
  const [showTextPopover, setShowTextPopover] = useState(false);
  const dragRef = useRef<DragState | null>(null);

  const shortLabels: Record<RecordLayoutItemId, string> = {
    cover: '封面',
    title: '标题',
    artist: '制作人',
    lyrics: '歌词',
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      setVideoRect(getContainedVideoRect(el.getBoundingClientRect(), 16 / 9));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const rw = Math.max(1, videoRect.width);
      const rh = Math.max(1, videoRect.height);
      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;

      if (drag.kind === 'move') {
        let nx = Math.max(0.05, Math.min(0.95, drag.origX + dx / rw));
        let ny = Math.max(0.05, Math.min(0.95, drag.origY + dy / rh));
        let sx: number | null = null;
        let sy: number | null = null;

        if (Math.abs(nx - 0.5) < SNAP_THRESHOLD) {
          nx = 0.5;
          sx = 0.5;
        }
        if (Math.abs(ny - 0.5) < SNAP_THRESHOLD) {
          ny = 0.5;
          sy = 0.5;
        }

        // Also snap title/artist cleanly to cover horizontal center
        if (drag.id !== 'cover' && drag.id !== 'lyrics') {
          if (Math.abs(nx - layout.cover.x) < SNAP_THRESHOLD) {
            nx = layout.cover.x;
            sx = layout.cover.x;
          }
        }

        setSnapGuideX(sx);
        setSnapGuideY(sy);

        const next = cloneRecordLayout(layout);
        next[drag.id].x = nx;
        next[drag.id].y = ny;
        onChangeLayout(next);
      } else {
        const deltaRatio = (dx / rw + dy / rh) * 1.45;
        const nextScale = Math.max(
          drag.minScale,
          Math.min(drag.maxScale, Number((drag.origScale + deltaRatio).toFixed(2)))
        );
        const next = cloneRecordLayout(layout);
        next[drag.id].scale = nextScale;
        onChangeLayout(next);
      }
    };

    const onPointerUp = () => {
      if (dragRef.current) {
        dragRef.current = null;
        setSnapGuideX(null);
        setSnapGuideY(null);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [layout, onChangeLayout, videoRect.height, videoRect.width]);

  const activeMeta =
    RECORD_LAYOUT_META.find((m) => m.id === selectedId) || RECORD_LAYOUT_META[0];
  const activeItem = layout[selectedId];

  const updateSelected = (patch: Partial<RecordStageLayout[RecordLayoutItemId]>) => {
    const next = cloneRecordLayout(layout);
    next[selectedId] = { ...next[selectedId], ...patch };
    onChangeLayout(next);
  };

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-[132] select-none touch-none pointer-events-none"
    >
      {/* Interactive 16:9 Stage Overlay (exact match to encoded video bounds) */}
      <div
        className="absolute pointer-events-auto"
        style={{
          left: videoRect.left,
          top: videoRect.top,
          width: videoRect.width,
          height: videoRect.height,
        }}
      >
        {/* Snap Alignment Guides */}
        {snapGuideX !== null && (
          <div
            className="absolute top-0 bottom-0 w-px bg-amber-300/80 shadow-[0_0_8px_rgba(252,211,77,0.85)] pointer-events-none"
            style={{ left: `${snapGuideX * 100}%` }}
          />
        )}
        {snapGuideY !== null && (
          <div
            className="absolute left-0 right-0 h-px bg-amber-300/80 shadow-[0_0_8px_rgba(252,211,77,0.85)] pointer-events-none"
            style={{ top: `${snapGuideY * 100}%` }}
          />
        )}

        {/* Draggable & Resizable Element Handles */}
        {RECORD_LAYOUT_META.map((meta) => {
          const item = layout[meta.id];
          if (!item.visible) return null;
          const box = getNormalizedItemBox(meta.id, item);
          const isSelected = selectedId === meta.id;

          return (
            <div
              key={meta.id}
              onPointerDown={(e) => {
                e.stopPropagation();
                setSelectedId(meta.id);
                dragRef.current = {
                  kind: 'move',
                  id: meta.id,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origX: item.x,
                  origY: item.y,
                };
              }}
              className={`absolute rounded-lg cursor-move transition-colors ${
                isSelected
                  ? 'border-2 border-white/95 bg-white/[0.06] shadow-[0_0_0_1px_rgba(0,0,0,0.45)]'
                  : 'border border-dashed border-white/40 hover:border-white/75'
              }`}
              style={{
                left: `${Math.max(0, box.x) * 100}%`,
                top: `${Math.max(0, box.y) * 100}%`,
                width: `${Math.min(1, box.w) * 100}%`,
                height: `${Math.min(1, box.h) * 100}%`,
              }}
            >
              {/* Small label tag on top-left */}
              <span
                className={`absolute -top-5 left-0 px-1.5 py-0.5 rounded text-[10px] font-medium whitespace-nowrap pointer-events-none ${
                  isSelected
                    ? 'bg-white text-black shadow'
                    : 'bg-black/65 text-white/80'
                }`}
              >
                {meta.label}
              </span>

              {/* Bottom-right Corner Resize Handle */}
              {isSelected && (
                <button
                  type="button"
                  aria-label={`调整${meta.label}大小`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    dragRef.current = {
                      kind: 'resize',
                      id: meta.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origScale: item.scale,
                      minScale: meta.minScale,
                      maxScale: meta.maxScale,
                    };
                  }}
                  className="absolute -bottom-2 -right-2 w-4 h-4 rounded-full bg-white border-2 border-black shadow-lg cursor-nwse-resize"
                />
              )}
            </div>
          );
        })}
      </div>

      {/* Minimal Floating Control Pill (collapsed or ultra-slim single row) */}
      {collapsed ? (
        <div
          className={`fixed ${
            dockPos === 'bottom' ? 'bottom-2.5' : 'top-2.5'
          } right-3 flex items-center gap-1.5 pointer-events-auto touch-auto`}
        >
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            className="h-8 px-2.5 rounded-full bg-[#120d11]/78 hover:bg-[#120d11]/92 backdrop-blur-xl border border-white/18 text-[11px] font-medium text-white/90 flex items-center gap-1.5 shadow-lg cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>工具条</span>
          </button>
          <button
            type="button"
            disabled={!canStart}
            onClick={() => {
              onCloseEditor();
              onStartRecord();
            }}
            className="h-8 px-3 rounded-full text-[11px] font-semibold text-white flex items-center gap-1 shadow-lg cursor-pointer disabled:opacity-45"
            style={{
              background: `linear-gradient(135deg, ${primaryColor}, ${secondaryColor})`,
            }}
          >
            <Play className="w-3 h-3" fill="currentColor" />
            <span>录制</span>
          </button>
        </div>
      ) : (
        <div
          className={`fixed inset-x-0 ${
            dockPos === 'bottom' ? 'bottom-2.5' : 'top-2.5'
          } flex flex-col items-center gap-1.5 px-2 pointer-events-none`}
        >
          {/* On-demand tiny text editor popover (only visible when clicking "文字") */}
          {showTextPopover && (selectedId === 'title' || selectedId === 'artist') && (
            <div className="pointer-events-auto touch-auto flex flex-wrap items-center gap-1.5 px-2 py-1.5 rounded-full bg-[#120d11]/88 backdrop-blur-xl border border-white/18 shadow-xl max-w-[92vw]">
              {selectedId === 'title' ? (
                <>
                  <input
                    type="text"
                    value={titleText}
                    onChange={(e) => onChangeTitleText(e.target.value)}
                    placeholder="标题或专辑名"
                    className="w-40 sm:w-48 h-6 px-2 rounded-full bg-black/45 border border-white/15 text-[11px] text-white outline-none focus:border-white/40"
                  />
                  <button
                    type="button"
                    onClick={() => onChangeTitleText(trackTitle)}
                    className="h-6 px-2 rounded-full bg-white/12 hover:bg-white/22 text-[10px] text-white/90 cursor-pointer"
                  >
                    歌曲名
                  </button>
                  {trackAlbum && (
                    <button
                      type="button"
                      onClick={() => onChangeTitleText(trackAlbum)}
                      className="h-6 px-2 rounded-full bg-white/12 hover:bg-white/22 text-[10px] text-white/90 cursor-pointer"
                    >
                      专辑名
                    </button>
                  )}
                </>
              ) : (
                <>
                  <span className="text-[10px] text-white/60 pl-1 shrink-0">制作人/歌手</span>
                  <input
                    type="text"
                    value={artistText}
                    onChange={(e) => onChangeArtistText(e.target.value)}
                    placeholder="输入制作人或歌手"
                    className="w-40 sm:w-48 h-6 px-2 rounded-full bg-black/45 border border-white/15 text-[11px] text-white outline-none focus:border-white/40"
                  />
                </>
              )}
              <button
                type="button"
                onClick={() => setShowTextPopover(false)}
                aria-label="关闭文字编辑"
                className="w-5 h-5 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/75 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {/* Single-row ultra-slim floating toolbar */}
          <div className="pointer-events-auto touch-auto max-w-[96vw] overflow-x-auto lumina-scroll flex items-center gap-1 px-1.5 py-1 rounded-full bg-[#120d11]/78 backdrop-blur-xl border border-white/16 shadow-[0_8px_28px_rgba(0,0,0,0.55)]">
            {/* Element selector tabs */}
            <div className="flex items-center gap-0.5 shrink-0">
              {RECORD_LAYOUT_META.map((meta) => {
                const active = selectedId === meta.id;
                const hidden = !layout[meta.id].visible;
                return (
                  <button
                    key={meta.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(meta.id);
                      if (meta.id !== 'title' && meta.id !== 'artist') {
                        setShowTextPopover(false);
                      }
                    }}
                    title={meta.label}
                    className={`h-7 px-2 rounded-full text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                      active
                        ? 'bg-white/24 text-white'
                        : 'text-white/60 hover:text-white hover:bg-white/10'
                    } ${hidden ? 'opacity-45 line-through' : ''}`}
                  >
                    {shortLabels[meta.id]}
                  </button>
                );
              })}
            </div>

            <div className="w-px h-4 bg-white/15 shrink-0 mx-0.5" />

            {/* Compact scale slider */}
            <div className="flex items-center gap-1.5 px-1 shrink-0" title={activeMeta.sizeLabel}>
              <input
                type="range"
                min={activeMeta.minScale}
                max={activeMeta.maxScale}
                step={0.02}
                value={activeItem.scale}
                onChange={(e) =>
                  updateSelected({ scale: parseFloat(e.target.value) })
                }
                aria-label={activeMeta.sizeLabel}
                className="w-16 sm:w-20 h-1 accent-white cursor-pointer"
              />
              <span className="w-9 text-right text-[10.5px] font-mono-tabular text-white/85">
                {Math.round(activeItem.scale * 100)}%
              </span>
            </div>

            <div className="w-px h-4 bg-white/15 shrink-0 mx-0.5" />

            {/* Icon-only quick actions */}
            <div className="flex items-center gap-0.5 shrink-0">
              {(selectedId === 'title' || selectedId === 'artist') && (
                <button
                  type="button"
                  onClick={() => setShowTextPopover((v) => !v)}
                  title="修改文字内容"
                  className={`h-7 px-1.5 rounded-full flex items-center gap-1 text-[10.5px] cursor-pointer transition-colors ${
                    showTextPopover
                      ? 'bg-white/24 text-white'
                      : 'text-white/75 hover:text-white hover:bg-white/12'
                  }`}
                >
                  <Type className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">文字</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => updateSelected({ x: 0.5 })}
                title="水平居中"
                className="w-7 h-7 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/12 cursor-pointer"
              >
                <AlignCenterHorizontal className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => updateSelected({ y: 0.5 })}
                title="垂直居中"
                className="w-7 h-7 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/12 cursor-pointer"
              >
                <AlignCenterVertical className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => updateSelected({ visible: !activeItem.visible })}
                title={activeItem.visible ? '隐藏该元素' : '显示该元素'}
                className="w-7 h-7 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/12 cursor-pointer"
              >
                {activeItem.visible ? (
                  <Eye className="w-3.5 h-3.5" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5 text-amber-300" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onChangeLayout(cloneRecordLayout(DEFAULT_RECORD_LAYOUT))}
                title="恢复默认位置和大小"
                className="w-7 h-7 rounded-full flex items-center justify-center text-white/65 hover:text-white hover:bg-white/12 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => setDockPos((p) => (p === 'bottom' ? 'top' : 'bottom'))}
                title={dockPos === 'bottom' ? '移到顶部' : '移到底部'}
                className="w-7 h-7 rounded-full flex items-center justify-center text-white/65 hover:text-white hover:bg-white/12 cursor-pointer"
              >
                <ArrowUpDown className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowTextPopover(false);
                  setCollapsed(true);
                }}
                title="收起工具条"
                className="w-7 h-7 rounded-full flex items-center justify-center text-white/65 hover:text-white hover:bg-white/12 cursor-pointer"
              >
                <ChevronDown className={`w-3.5 h-3.5 ${dockPos === 'top' ? 'rotate-180' : ''}`} />
              </button>
            </div>

            <div className="w-px h-4 bg-white/15 shrink-0 mx-0.5" />

            {/* Return + Start Record */}
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onCloseEditor}
                title="返回录制选项"
                className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/80 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!canStart}
                onClick={() => {
                  onCloseEditor();
                  onStartRecord();
                }}
                className="h-7 px-2.5 rounded-full text-[11px] font-semibold text-white flex items-center gap-1 shadow cursor-pointer disabled:opacity-45 whitespace-nowrap"
                style={{
                  background: `linear-gradient(135deg, ${primaryColor}, ${secondaryColor})`,
                }}
              >
                <Play className="w-3 h-3" fill="currentColor" />
                <span>录制</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
