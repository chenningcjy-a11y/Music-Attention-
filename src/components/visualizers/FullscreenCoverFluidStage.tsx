import React, { useEffect, useRef, useState } from 'react';
import { Camera, Disc3 } from 'lucide-react';
import type { JumpDirection } from '../../utils/motionTransitions';

interface FullscreenCoverFluidStageProps {
  coverUrl?: string;
  title: string;
  trackId?: string;
  seekJumpSeq?: number;
  seekJumpDirection?: JumpDirection;
  reducedMotion?: boolean;
  expanded?: boolean;
  sizePx?: number;
  resizable?: boolean;
  isDraggingResize?: boolean;
  onResizeDelta?: (deltaPx: number) => void;
  onResizeStart?: () => void;
  onResizeEnd?: () => void;
  onChangeCover?: (file: File) => void;
}

export const FullscreenCoverFluidStage: React.FC<FullscreenCoverFluidStageProps> = React.memo(({
  coverUrl,
  title,
  seekJumpSeq = 0,
  seekJumpDirection = 'none',
  reducedMotion = false,
  expanded = false,
  sizePx,
  resizable = false,
  isDraggingResize = false,
  onResizeDelta,
  onResizeStart,
  onResizeEnd,
  onChangeCover,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    centerX: number;
    centerY: number;
    lastDist: number;
    pointerId: number;
  } | null>(null);
  // Double-buffered cover swap so switching songs never flashes a blank/dark frame
  const [shownCover, setShownCover] = useState<string | undefined>(coverUrl);
  const [incomingCover, setIncomingCover] = useState<string | undefined>(undefined);
  const [incomingReady, setIncomingReady] = useState(false);
  const lastHandledJumpSeqRef = useRef(seekJumpSeq);
  const [jumpBurst, setJumpBurst] = useState<{
    seq: number;
    dir: JumpDirection;
  } | null>(null);

  useEffect(() => {
    if (
      seekJumpSeq > 0 &&
      seekJumpSeq !== lastHandledJumpSeqRef.current &&
      seekJumpDirection !== 'none' &&
      !reducedMotion
    ) {
      lastHandledJumpSeqRef.current = seekJumpSeq;
      setJumpBurst({ seq: seekJumpSeq, dir: seekJumpDirection });
      const timer = window.setTimeout(() => {
        setJumpBurst((cur) => (cur?.seq === seekJumpSeq ? null : cur));
      }, 560);
      return () => window.clearTimeout(timer);
    }
    lastHandledJumpSeqRef.current = seekJumpSeq;
  }, [seekJumpSeq, seekJumpDirection, reducedMotion]);

  useEffect(() => {
    if (!coverUrl) {
      setShownCover(undefined);
      setIncomingCover(undefined);
      setIncomingReady(false);
      return;
    }
    if (coverUrl === shownCover) {
      setIncomingCover(undefined);
      setIncomingReady(false);
      return;
    }
    if (!shownCover) {
      setShownCover(coverUrl);
      return;
    }
    setIncomingReady(false);
    setIncomingCover(coverUrl);
  }, [coverUrl, shownCover]);

  const handleIncomingLoad = () => {
    setIncomingReady(true);
    if (incomingCover) {
      const committed = incomingCover;
      window.setTimeout(() => {
        setShownCover(committed);
        setIncomingCover((cur) => (cur === committed ? undefined : cur));
        setIncomingReady(false);
      }, 280);
    }
  };

  const jumpClass =
    jumpBurst?.dir === 'forward'
      ? 'lumina-cover-jump-forward'
      : jumpBurst?.dir === 'backward'
      ? 'lumina-cover-jump-backward'
      : '';

  const handleResizePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!resizable || !onResizeDelta || !frameRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = frameRef.current.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const dist = Math.hypot(e.clientX - centerX, e.clientY - centerY);
    dragStateRef.current = {
      centerX,
      centerY,
      lastDist: dist,
      pointerId: e.pointerId,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    onResizeStart?.();
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !onResizeDelta) return;
    e.preventDefault();
    e.stopPropagation();
    const dist = Math.hypot(e.clientX - drag.centerX, e.clientY - drag.centerY);
    const deltaDist = dist - drag.lastDist;
    if (Math.abs(deltaDist) >= 0.25) {
      drag.lastDist = dist;
      // Multiply by 2 so square expands/shrinks symmetrically around its fixed center
      onResizeDelta(deltaDist * 2);
    }
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStateRef.current = null;
    onResizeEnd?.();
  };

  const handleWheelResize = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!resizable || !onResizeDelta) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.deltaY < 0 ? 18 : -18;
    onResizeDelta(step);
  };

  const useExplicitSize = typeof sizePx === 'number' && Number.isFinite(sizePx) && sizePx > 0;
  const smoothTransition =
    isDraggingResize || reducedMotion
      ? 'none'
      : 'width 520ms cubic-bezier(0.22, 1.12, 0.36, 1), height 520ms cubic-bezier(0.22, 1.12, 0.36, 1), border-radius 520ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 520ms cubic-bezier(0.22, 1, 0.36, 1)';

  return (
    <div
      className="relative flex items-center justify-center select-none group shrink-0"
      onWheel={resizable ? handleWheelResize : undefined}
    >
      {/* Outer wrapper holds resize handles cleanly without clipping the rounded cover image */}
      <div
        ref={frameRef}
        className={`relative shrink-0 ${
          useExplicitSize
            ? ''
            : expanded
            ? 'w-[min(100%,46vh)] md:w-[min(100%,70vh)] aspect-square'
            : 'w-[clamp(150px,min(35vh,30vw),340px)] aspect-square'
        }`}
        style={
          useExplicitSize
            ? {
                width: `${sizePx}px`,
                height: `${sizePx}px`,
                transition: smoothTransition,
                willChange: 'width, height',
              }
            : undefined
        }
      >
        {/* Stationary album cover frame with subtle GPU spring response on long playback time-jumps */}
        <div
          key={jumpBurst ? `cover-jump-${jumpBurst.seq}` : 'cover-idle'}
          className={`relative w-full h-full overflow-hidden bg-[#160812] ${
            resizable ? 'ring-2 ring-white/45 ring-offset-2 ring-offset-transparent' : ''
          } ${jumpClass}`}
          style={{
            borderRadius: expanded ? '34px' : '28px',
            boxShadow: expanded
              ? '0 32px 90px rgba(0, 0, 0, 0.72), 0 12px 32px rgba(0, 0, 0, 0.48)'
              : '0 24px 64px rgba(0, 0, 0, 0.65), 0 8px 24px rgba(0, 0, 0, 0.42)',
            transition: smoothTransition,
            transform: 'translateZ(0)',
          }}
        >
        {!shownCover && !incomingCover && (
          <div
            className="absolute inset-0 flex items-center justify-center"
            style={{
              background:
                'linear-gradient(145deg, rgba(255,255,255,0.08), rgba(0,0,0,0.55))',
            }}
          >
            <Disc3 className="w-16 h-16 text-white/35" />
          </div>
        )}

        {shownCover && (
          <img
            src={shownCover}
            alt={title}
            referrerPolicy="no-referrer"
            draggable={false}
            onError={() => setShownCover(undefined)}
            className="absolute inset-0 w-full h-full object-cover block"
          />
        )}

        {incomingCover && (
          <img
            src={incomingCover}
            alt={title}
            referrerPolicy="no-referrer"
            draggable={false}
            onLoad={handleIncomingLoad}
            onError={() => {
              setIncomingCover(undefined);
              setIncomingReady(false);
            }}
            className="absolute inset-0 w-full h-full object-cover block"
            style={{
              opacity: incomingReady ? 1 : 0,
              transition: 'opacity 260ms ease-out',
              willChange: 'opacity',
            }}
          />
        )}

        {jumpBurst && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-1/2 lumina-cover-jump-sheen"
            style={{
              background:
                'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.22) 50%, transparent 100%)',
            }}
          />
        )}

        {onChangeCover && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onChangeCover(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="更换专辑封面"
              aria-label="更换专辑封面"
              className="absolute right-3 bottom-3 w-9 h-9 rounded-full bg-black/55 hover:bg-black/75 border border-white/20 text-white/90 flex items-center justify-center backdrop-blur-md opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
            >
              <Camera className="w-4 h-4" />
            </button>
          </>
        )}
        </div>

        {/* Interactive 4-corner symmetric resize handles (shown only when resizable is active) */}
        {resizable && (
          <>
            {(
              [
                {
                  key: 'nw',
                  pos: '-top-2.5 -left-2.5',
                  cursor: 'cursor-nwse-resize',
                  label: '拖动左上角调节大小',
                },
                {
                  key: 'ne',
                  pos: '-top-2.5 -right-2.5',
                  cursor: 'cursor-nesw-resize',
                  label: '拖动右上角调节大小',
                },
                {
                  key: 'sw',
                  pos: '-bottom-2.5 -left-2.5',
                  cursor: 'cursor-nesw-resize',
                  label: '拖动左下角调节大小',
                },
                {
                  key: 'se',
                  pos: '-bottom-2.5 -right-2.5',
                  cursor: 'cursor-nwse-resize',
                  label: '拖动右下角调节大小',
                },
              ] as const
            ).map((handle) => (
              <button
                key={handle.key}
                type="button"
                aria-label={handle.label}
                title={handle.label}
                onPointerDown={handleResizePointerDown}
                onPointerMove={handleResizePointerMove}
                onPointerUp={handleResizePointerUp}
                onPointerCancel={handleResizePointerUp}
                style={{ touchAction: 'none' }}
                className={`absolute ${handle.pos} w-7 h-7 rounded-full bg-white/95 hover:bg-white shadow-[0_4px_16px_rgba(0,0,0,0.55)] border-2 border-black/30 flex items-center justify-center z-30 transition-transform hover:scale-110 active:scale-95 ${handle.cursor}`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-black/55" />
              </button>
            ))}
          </>
        )}
      </div>
    </div>
  );
});
