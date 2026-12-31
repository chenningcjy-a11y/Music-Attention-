export type RecordLayoutItemId = 'cover' | 'title' | 'artist' | 'lyrics';

export interface RecordLayoutItem {
  /** Normalized horizontal center (0..1) inside the 16:9 video frame */
  x: number;
  /** Normalized vertical center (0..1) inside the 16:9 video frame */
  y: number;
  /** Uniform scale multiplier (0.45..2.2) */
  scale: number;
  /** Whether the element is visible in preview and recording */
  visible: boolean;
}

export interface RecordStageLayout {
  cover: RecordLayoutItem;
  title: RecordLayoutItem;
  artist: RecordLayoutItem;
  lyrics: RecordLayoutItem;
}

export const RECORD_LAYOUT_STORAGE_KEY = 'lumina_live_record_layout_v1';

export const DEFAULT_RECORD_LAYOUT: RecordStageLayout = {
  cover: { x: 0.265, y: 0.44, scale: 1.0, visible: true },
  title: { x: 0.265, y: 0.72, scale: 1.0, visible: true },
  artist: { x: 0.265, y: 0.768, scale: 1.0, visible: true },
  lyrics: { x: 0.735, y: 0.5, scale: 1.0, visible: true },
};

export const RECORD_LAYOUT_META: Array<{
  id: RecordLayoutItemId;
  label: string;
  sizeLabel: string;
  minScale: number;
  maxScale: number;
}> = [
  { id: 'cover', label: '专辑封面', sizeLabel: '封面大小', minScale: 0.45, maxScale: 1.9 },
  { id: 'title', label: '标题/专辑名', sizeLabel: '字体大小', minScale: 0.5, maxScale: 2.4 },
  { id: 'artist', label: '制作人/歌手', sizeLabel: '字体大小', minScale: 0.5, maxScale: 2.4 },
  { id: 'lyrics', label: '同步歌词', sizeLabel: '字体大小', minScale: 0.5, maxScale: 2.0 },
];

function clampNum(val: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function sanitizeItem(raw: Partial<RecordLayoutItem> | undefined, fallback: RecordLayoutItem): RecordLayoutItem {
  if (!raw) return { ...fallback };
  return {
    x: clampNum(Number(raw.x), 0.05, 0.95, fallback.x),
    y: clampNum(Number(raw.y), 0.05, 0.95, fallback.y),
    scale: clampNum(Number(raw.scale), 0.45, 2.4, fallback.scale),
    visible: typeof raw.visible === 'boolean' ? raw.visible : fallback.visible,
  };
}

export function loadSavedRecordLayout(): RecordStageLayout {
  if (typeof window === 'undefined') return cloneRecordLayout(DEFAULT_RECORD_LAYOUT);
  try {
    const raw = window.localStorage.getItem(RECORD_LAYOUT_STORAGE_KEY);
    if (!raw) return cloneRecordLayout(DEFAULT_RECORD_LAYOUT);
    const parsed = JSON.parse(raw) as Partial<RecordStageLayout>;
    return {
      cover: sanitizeItem(parsed.cover, DEFAULT_RECORD_LAYOUT.cover),
      title: sanitizeItem(parsed.title, DEFAULT_RECORD_LAYOUT.title),
      artist: sanitizeItem(parsed.artist, DEFAULT_RECORD_LAYOUT.artist),
      lyrics: sanitizeItem(parsed.lyrics, DEFAULT_RECORD_LAYOUT.lyrics),
    };
  } catch {
    return cloneRecordLayout(DEFAULT_RECORD_LAYOUT);
  }
}

export function saveRecordLayout(layout: RecordStageLayout): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RECORD_LAYOUT_STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // ignore storage quota errors
  }
}

export function cloneRecordLayout(layout: RecordStageLayout): RecordStageLayout {
  return {
    cover: { ...layout.cover },
    title: { ...layout.title },
    artist: { ...layout.artist },
    lyrics: { ...layout.lyrics },
  };
}

export interface NormalizedBox {
  x: number; // left (0..1)
  y: number; // top (0..1)
  w: number; // width (0..1)
  h: number; // height (0..1)
}

/**
 * Computes approximate normalized bounding box inside the 16:9 frame
 * so drag handles and resize corners align accurately with the rendered canvas.
 */
export function getNormalizedItemBox(
  id: RecordLayoutItemId,
  item: RecordLayoutItem
): NormalizedBox {
  if (id === 'cover') {
    const h = (310 / 720) * item.scale;
    const w = (310 / 1280) * item.scale;
    return { x: item.x - w / 2, y: item.y - h / 2, w, h };
  }
  if (id === 'title') {
    const w = clampNum(0.32 * item.scale, 0.14, 0.88, 0.32);
    const h = clampNum((42 / 720) * item.scale, 0.04, 0.22, 0.06);
    return { x: item.x - w / 2, y: item.y - h / 2, w, h };
  }
  if (id === 'artist') {
    const w = clampNum(0.28 * item.scale, 0.12, 0.84, 0.28);
    const h = clampNum((28 / 720) * item.scale, 0.032, 0.18, 0.04);
    return { x: item.x - w / 2, y: item.y - h / 2, w, h };
  }
  // lyrics
  const w = clampNum(0.41 * Math.min(1.45, Math.max(0.75, item.scale * 0.92 + 0.08)), 0.28, 0.86, 0.41);
  const h = clampNum(0.46 * Math.min(1.45, Math.max(0.72, item.scale)), 0.26, 0.82, 0.46);
  return { x: item.x - w / 2, y: item.y - h / 2, w, h };
}

export interface RenderedRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Computes the exact visible 16:9 image rectangle inside an `object-contain` canvas element.
 */
export function getContainedVideoRect(
  containerRect: DOMRect | null,
  videoAspect = 16 / 9
): RenderedRect {
  if (!containerRect || containerRect.width <= 0 || containerRect.height <= 0) {
    return { left: 0, top: 0, width: 1280, height: 720 };
  }
  const cAspect = containerRect.width / containerRect.height;
  if (cAspect > videoAspect) {
    const h = containerRect.height;
    const w = h * videoAspect;
    return {
      left: (containerRect.width - w) / 2,
      top: 0,
      width: w,
      height: h,
    };
  }
  const w = containerRect.width;
  const h = w / videoAspect;
  return {
    left: 0,
    top: (containerRect.height - h) / 2,
    width: w,
    height: h,
  };
}
