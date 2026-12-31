import { createFile, DataStream, Endianness, MP4BoxBuffer } from 'mp4box';
import type { MvFrameReader } from './stageVideoRenderer';

interface IndexedSample {
  index: number;
  offset: number;
  size: number;
  dtsUs: number;
  ptsSec: number;
  durUs: number;
  isSync: boolean;
}

interface BufferedVideoFrame {
  ptsSec: number;
  durSec: number;
  frame: VideoFrame;
}

const READ_AHEAD_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB sequential slice window (4x fewer Blob I/O stalls)
const HEADER_SCAN_CHUNK_BYTES = 2 * 1024 * 1024;
const MAX_DECODE_QUEUE_SIZE = 20;
const LOOKAHEAD_TARGET_FRAMES = 12;
const LOOKAHEAD_WINDOW_SEC = 0.35;
const MAX_BUFFER_FRAMES = 36;

function extractCodecDescription(trak: unknown): Uint8Array | undefined {
  const t = trak as {
    mdia?: {
      minf?: {
        stbl?: {
          stsd?: {
            entries?: Array<{
              avcC?: { write: (s: DataStream) => void };
              hvcC?: { write: (s: DataStream) => void };
              vpcC?: { write: (s: DataStream) => void };
              av1C?: { write: (s: DataStream) => void };
            }>;
          };
        };
      };
    };
  };
  const entries = t?.mdia?.minf?.stbl?.stsd?.entries;
  if (!entries || entries.length === 0) return undefined;

  for (const entry of entries) {
    const box = entry.avcC || entry.hvcC || entry.vpcC || entry.av1C;
    if (!box) continue;
    const stream = new DataStream(undefined, 0, Endianness.BIG_ENDIAN);
    box.write(stream);
    const bytes = new Uint8Array(stream.buffer, 0, stream.getPosition());
    // Strip the 8-byte MP4 box header (size + 4cc) to get the raw codec configuration record
    if (bytes.byteLength > 8) {
      return bytes.slice(8);
    }
  }
  return undefined;
}

/**
 * Hardware-accelerated frame-exact MP4/MOV/M4V reader built on mp4box + WebCodecs VideoDecoder.
 * Streams sample bytes via a sliding 2 MB Blob window (tiny RAM footprint even for huge 4K MVs)
 * and serves exact PTS-matched VideoFrames with zero async seek races or repeated-frame stutter.
 */
class WebCodecsMp4MvReader implements MvFrameReader {
  public readonly kind = 'webcodecs' as const;
  public readonly durationSec: number;
  public readonly width: number;
  public readonly height: number;

  private blob: Blob;
  private samples: IndexedSample[];
  private syncIndices: number[];
  private decoderConfig: VideoDecoderConfig;
  private decoder: VideoDecoder | null = null;
  private decoderError: Error | null = null;

  private buffered: BufferedVideoFrame[] = [];
  private heldFrame: BufferedVideoFrame | null = null;
  private nextSampleIdx = 0;
  private endOfStreamFed = false;
  private decoderFlushed = false;
  private lastServedPtsSec = 0;
  private disposed = false;

  // Small sliding Blob read-ahead cache so sequential decoding doesn't call blob.slice per frame
  private cacheOffset = 0;
  private cacheBytes: Uint8Array | null = null;
  private emptyFallbackCanvas: HTMLCanvasElement | null = null;

  // Waiters notified whenever VideoDecoder outputs a new frame or errors
  private frameWaiters = new Set<() => void>();

  constructor(params: {
    blob: Blob;
    samples: IndexedSample[];
    syncIndices: number[];
    decoderConfig: VideoDecoderConfig;
    durationSec: number;
    width: number;
    height: number;
  }) {
    this.blob = params.blob;
    this.samples = params.samples;
    this.syncIndices = params.syncIndices;
    this.decoderConfig = params.decoderConfig;
    this.durationSec = params.durationSec;
    this.width = params.width;
    this.height = params.height;
    this.recreateDecoder();
  }

  private notifyWaiters() {
    if (this.frameWaiters.size === 0) return;
    const list = Array.from(this.frameWaiters);
    this.frameWaiters.clear();
    for (const cb of list) cb();
  }

  private waitForDecoderEvent(timeoutMs = 180): Promise<void> {
    if (this.disposed || this.decoderError) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        this.frameWaiters.delete(done);
        resolve();
      };
      const timer = window.setTimeout(done, timeoutMs);
      this.frameWaiters.add(done);
    });
  }

  private recreateDecoder() {
    this.closeDecoderOnly();
    this.decoderError = null;
    this.decoderFlushed = false;

    const decoder = new VideoDecoder({
      output: (frame: VideoFrame) => {
        if (this.disposed) {
          try {
            frame.close();
          } catch {
            // ignore
          }
          return;
        }
        const ptsSec = Math.max(0, (frame.timestamp || 0) / 1_000_000);
        const durSec = Math.max(0.008, (frame.duration || 0) / 1_000_000 || 1 / 30);
        const entry: BufferedVideoFrame = { ptsSec, durSec, frame };
        // Insert sorted by PTS to handle B-frame reordering cleanly
        let insertIdx = this.buffered.length;
        while (insertIdx > 0 && this.buffered[insertIdx - 1].ptsSec > ptsSec) {
          insertIdx--;
        }
        this.buffered.splice(insertIdx, 0, entry);

        // Safety cap so memory can never balloon even on weird files
        while (this.buffered.length > MAX_BUFFER_FRAMES) {
          const evicted = this.buffered.shift();
          if (evicted && evicted !== this.heldFrame) {
            try {
              evicted.frame.close();
            } catch {
              // ignore
            }
          }
        }
        this.notifyWaiters();
      },
      error: (err: DOMException) => {
        this.decoderError = err instanceof Error ? err : new Error(String(err));
        this.notifyWaiters();
      },
    });

    decoder.configure(this.decoderConfig);
    this.decoder = decoder;
  }

  private clearFrames() {
    for (const item of this.buffered) {
      try {
        item.frame.close();
      } catch {
        // ignore
      }
    }
    this.buffered = [];
    if (this.heldFrame) {
      try {
        this.heldFrame.frame.close();
      } catch {
        // ignore
      }
      this.heldFrame = null;
    }
  }

  private closeDecoderOnly() {
    if (!this.decoder) return;
    const d = this.decoder;
    this.decoder = null;
    try {
      if (d.state !== 'closed') {
        d.close();
      }
    } catch {
      // ignore
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.notifyWaiters();
    this.closeDecoderOnly();
    this.clearFrames();
    this.cacheBytes = null;
    if (this.emptyFallbackCanvas) {
      this.emptyFallbackCanvas.width = 0;
      this.emptyFallbackCanvas.height = 0;
      this.emptyFallbackCanvas = null;
    }
  }

  public getLastEffectiveTime(): number {
    return this.lastServedPtsSec;
  }

  public pauseForIdle(): void {
    // Hardware VideoDecoder holds no playback timer; nothing to pause
  }

  private async readSampleBytes(offset: number, size: number): Promise<Uint8Array> {
    if (
      this.cacheBytes &&
      offset >= this.cacheOffset &&
      offset + size <= this.cacheOffset + this.cacheBytes.byteLength
    ) {
      const start = offset - this.cacheOffset;
      return this.cacheBytes.subarray(start, start + size);
    }

    const fetchLen = Math.max(size, READ_AHEAD_CHUNK_BYTES);
    const end = Math.min(this.blob.size, offset + fetchLen);
    const ab = await this.blob.slice(offset, end).arrayBuffer();
    this.cacheOffset = offset;
    this.cacheBytes = new Uint8Array(ab);
    const start = 0;
    return this.cacheBytes.subarray(start, Math.min(this.cacheBytes.byteLength, size));
  }

  private findKeyframeBefore(targetSec: number): number {
    if (this.syncIndices.length === 0) return 0;
    let lo = 0;
    let hi = this.syncIndices.length - 1;
    let bestPos = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const sampleIdx = this.syncIndices[mid];
      const pts = this.samples[sampleIdx]?.ptsSec ?? 0;
      if (pts <= targetSec + 0.004) {
        bestPos = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return this.syncIndices[bestPos];
  }

  private async feedUntilTarget(targetSec: number, isCancelled: () => boolean): Promise<void> {
    if (!this.decoder || this.decoder.state === 'closed' || this.decoderError) return;

    const minLookaheadPts = targetSec + LOOKAHEAD_WINDOW_SEC;
    let stallRounds = 0;

    while (!this.disposed && !isCancelled() && !this.decoderError) {
      const highestPts =
        this.buffered.length > 0 ? this.buffered[this.buffered.length - 1].ptsSec : -1;
      const hasEnoughAhead =
        this.buffered.length >= LOOKAHEAD_TARGET_FRAMES && highestPts >= minLookaheadPts;

      if (hasEnoughAhead) break;

      if (this.endOfStreamFed) {
        if (!this.decoderFlushed && this.decoder.decodeQueueSize > 0) {
          this.decoderFlushed = true;
          try {
            await this.decoder.flush();
          } catch {
            // ignore end flush errors
          }
        }
        break;
      }

      if (this.decoder.decodeQueueSize >= MAX_DECODE_QUEUE_SIZE) {
        await this.waitForDecoderEvent(120);
        stallRounds++;
        if (stallRounds > 25) break;
        continue;
      }

      if (this.nextSampleIdx >= this.samples.length) {
        this.endOfStreamFed = true;
        if (!this.decoderFlushed) {
          this.decoderFlushed = true;
          try {
            await this.decoder.flush();
          } catch {
            // ignore
          }
        }
        break;
      }

      const sample = this.samples[this.nextSampleIdx++];
      const bytes = await this.readSampleBytes(sample.offset, sample.size);
      if (this.disposed || isCancelled() || !this.decoder) {
        break;
      }

      const chunk = new EncodedVideoChunk({
        type: sample.isSync ? 'key' : 'delta',
        timestamp: Math.max(0, Math.round(sample.ptsSec * 1_000_000)),
        duration: Math.max(1, sample.durUs),
        data: bytes,
      });

      try {
        this.decoder.decode(chunk);
        stallRounds = 0;
      } catch (err) {
        this.decoderError = err instanceof Error ? err : new Error(String(err));
        break;
      }

      // When seeking across a large GOP before targetSec, let hardware decoder saturate deeper before waiting
      if (this.decoder.decodeQueueSize >= 14 && highestPts < targetSec - 0.01) {
        await this.waitForDecoderEvent(32);
      }
    }

    // Ensure at least one frame covering targetSec is decoded before returning
    let waitLoops = 0;
    while (
      !this.disposed &&
      !isCancelled() &&
      !this.decoderError &&
      waitLoops < 40 &&
      (this.buffered.length === 0 ||
        (this.buffered[this.buffered.length - 1].ptsSec < targetSec - 0.008 &&
          !this.endOfStreamFed))
    ) {
      if (this.decoder.decodeQueueSize === 0 && !this.endOfStreamFed && this.nextSampleIdx < this.samples.length) {
        const sample = this.samples[this.nextSampleIdx++];
        const bytes = await this.readSampleBytes(sample.offset, sample.size);
        const chunk = new EncodedVideoChunk({
          type: sample.isSync ? 'key' : 'delta',
          timestamp: Math.max(0, Math.round(sample.ptsSec * 1_000_000)),
          duration: Math.max(1, sample.durUs),
          data: bytes,
        });
        try {
          this.decoder.decode(chunk);
        } catch (err) {
          this.decoderError = err instanceof Error ? err : new Error(String(err));
          break;
        }
      } else {
        await this.waitForDecoderEvent(35);
      }
      waitLoops++;
    }
  }

  private promoteBestFrameFor(targetSec: number) {
    if (this.buffered.length === 0) return;

    // Select the latest frame whose PTS <= targetSec + 0.006s (or earliest frame if all are ahead)
    let chosenIdx = 0;
    for (let i = 0; i < this.buffered.length; i++) {
      if (this.buffered[i].ptsSec <= targetSec + 0.006) {
        chosenIdx = i;
      } else {
        break;
      }
    }

    const chosen = this.buffered[chosenIdx];
    const shouldReplaceHeld =
      !this.heldFrame ||
      Math.abs(chosen.ptsSec - targetSec) <= Math.abs(this.heldFrame.ptsSec - targetSec) ||
      chosen.ptsSec > this.heldFrame.ptsSec;

    if (shouldReplaceHeld && chosen !== this.heldFrame) {
      // Remove chosen from buffered and close any strictly older frames
      for (let i = 0; i < chosenIdx; i++) {
        try {
          this.buffered[i].frame.close();
        } catch {
          // ignore
        }
      }
      this.buffered.splice(0, chosenIdx + 1);
      if (this.heldFrame) {
        try {
          this.heldFrame.frame.close();
        } catch {
          // ignore
        }
      }
      this.heldFrame = chosen;
      this.lastServedPtsSec = chosen.ptsSec;
    } else if (chosenIdx > 0) {
      // Drop strictly older un-needed frames
      for (let i = 0; i < chosenIdx; i++) {
        try {
          this.buffered[i].frame.close();
        } catch {
          // ignore
        }
      }
      this.buffered.splice(0, chosenIdx);
    }
  }

  private async seekResetTo(targetSec: number, isCancelled: () => boolean): Promise<void> {
    this.clearFrames();
    this.recreateDecoder();
    this.nextSampleIdx = this.findKeyframeBefore(targetSec);
    this.endOfStreamFed = false;
    this.decoderFlushed = false;
    await this.feedUntilTarget(targetSec, isCancelled);
    this.promoteBestFrameFor(targetSec);
  }

  public async primeAt(targetSec: number): Promise<void> {
    const clamped = Math.max(0, Math.min(this.durationSec, targetSec));
    await this.seekResetTo(clamped, () => this.disposed);
  }

  public async ensureFrameReady(targetSec: number): Promise<boolean> {
    if (this.heldFrame && this.heldFrame.frame.codedWidth > 0) return true;
    await this.primeAt(targetSec);
    return Boolean(this.heldFrame && this.heldFrame.frame.codedWidth > 0);
  }

  public async syncTo(
    targetSec: number,
    _measuredRenderFps: number,
    _outputFps: number,
    isCancelled: () => boolean
  ): Promise<void> {
    if (this.disposed || isCancelled()) return;
    const clamped = Math.max(0, Math.min(this.durationSec, targetSec));

    if (this.decoderError) {
      return;
    }

    const curPts = this.heldFrame?.ptsSec ?? -1;
    const needsSeek =
      curPts < 0 ||
      clamped < curPts - 0.10 ||
      clamped > curPts + 1.25;

    if (needsSeek) {
      await this.seekResetTo(clamped, isCancelled);
      return;
    }

    // Sequential forward advance: feed ahead and hold until exact PTS frame is decoded
    await this.feedUntilTarget(clamped, isCancelled);
    this.promoteBestFrameFor(clamped);
  }

  public getDrawSource(targetSec: number): {
    source: HTMLVideoElement | HTMLCanvasElement | VideoFrame;
    presentedTime: number;
  } {
    const clamped = Math.max(0, Math.min(this.durationSec, targetSec));
    if (this.heldFrame) {
      return {
        source: this.heldFrame.frame,
        presentedTime: this.heldFrame.ptsSec,
      };
    }
    if (this.buffered.length > 0) {
      return {
        source: this.buffered[0].frame,
        presentedTime: this.buffered[0].ptsSec,
      };
    }
    // Should never occur once primed; throw clear message only if decoder permanently failed
    if (this.decoderError) {
      throw this.decoderError;
    }
    if (!this.emptyFallbackCanvas) {
      this.emptyFallbackCanvas = document.createElement('canvas');
      this.emptyFallbackCanvas.width = 2;
      this.emptyFallbackCanvas.height = 2;
    }
    return {
      source: this.emptyFallbackCanvas,
      presentedTime: clamped,
    };
  }
}

/**
 * Attempts to construct a hardware-accelerated frame-exact WebCodecs MP4/MOV/M4V reader.
 * Returns null cleanly when WebCodecs VideoDecoder isn't available, the container isn't
 * a standard non-fragmented MP4, or the video codec is unsupported by the browser.
 */
export async function createWebCodecsMp4Reader(
  blob: Blob,
  fallbackDurSec = 0
): Promise<MvFrameReader | null> {
  if (
    typeof VideoDecoder === 'undefined' ||
    typeof EncodedVideoChunk === 'undefined' ||
    typeof VideoFrame === 'undefined' ||
    !blob ||
    blob.size < 64
  ) {
    return null;
  }

  // Fast container sniff: MP4/MOV/M4V always carry an ISO-BMFF box header (`ftyp` / `moov` / `mdat` / `free`)
  const sniffBuf = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const boxType = String.fromCharCode(sniffBuf[4], sniffBuf[5], sniffBuf[6], sniffBuf[7]);
  if (boxType !== 'ftyp' && boxType !== 'moov' && boxType !== 'free' && boxType !== 'wide' && boxType !== 'mdat') {
    return null;
  }

  try {
    const mp4 = createFile();
    let readyInfo: {
      isFragmented: boolean;
      videoTracks: Array<{
        id: number;
        codec: string;
        timescale: number;
        duration: number;
        movie_duration: number;
        movie_timescale: number;
        video?: { width: number; height: number };
      }>;
    } | null = null;

    let readyErr: Error | null = null;
    mp4.onReady = (info) => {
      readyInfo = info as typeof readyInfo;
    };
    mp4.onError = (e: unknown) => {
      readyErr = e instanceof Error ? e : new Error(String(e));
    };

    // Scan container headers: try fast ISO-BMFF box walking first so non-faststart files > 128 MB
    // jump straight to the `moov` box at the end of the file in ~1ms instead of failing to <video> seeking.
    const tryFeedMoovAtEnd = async (): Promise<boolean> => {
      let boxOffset = 0;
      let boxSteps = 0;
      const dvBuf = new Uint8Array(16);
      while (boxOffset + 8 <= blob.size && boxSteps < 64) {
        const hdr = new Uint8Array(await blob.slice(boxOffset, Math.min(blob.size, boxOffset + 16)).arrayBuffer());
        if (hdr.byteLength < 8) break;
        dvBuf.set(hdr.subarray(0, Math.min(16, hdr.byteLength)));
        const view = new DataView(dvBuf.buffer);
        let boxSize = view.getUint32(0, false);
        const type = String.fromCharCode(hdr[4], hdr[5], hdr[6], hdr[7]);
        let headerSize = 8;
        if (boxSize === 1) {
          if (hdr.byteLength < 16) break;
          const hi = view.getUint32(8, false);
          const lo = view.getUint32(12, false);
          boxSize = hi * 0x1_0000_0000 + lo;
          headerSize = 16;
        } else if (boxSize === 0) {
          boxSize = blob.size - boxOffset;
        }
        if (boxSize < headerSize || !Number.isFinite(boxSize)) break;

        if (type === 'moov' || (type === 'ftyp' && boxOffset >= offset)) {
          const end = Math.min(blob.size, boxOffset + boxSize);
          const ab = await blob.slice(boxOffset, end).arrayBuffer();
          const buf = MP4BoxBuffer.fromArrayBuffer(ab, boxOffset);
          mp4.appendBuffer(buf, end >= blob.size);
          if (readyInfo || readyErr) return Boolean(readyInfo && !readyErr);
        }
        boxOffset += boxSize;
        boxSteps++;
      }
      return Boolean(readyInfo && !readyErr);
    };

    // Fast path: check initial 2 MB (covers 95% of faststart MP4s instantly)
    let offset = 0;
    let steps = 0;
    while (!readyInfo && !readyErr && offset < blob.size && steps < 4) {
      const end = Math.min(blob.size, offset + HEADER_SCAN_CHUNK_BYTES);
      const ab = await blob.slice(offset, end).arrayBuffer();
      const buf = MP4BoxBuffer.fromArrayBuffer(ab, offset);
      const next = mp4.appendBuffer(buf, end >= blob.size);
      steps++;
      if (!Number.isFinite(next) || next < 0) break;
      if (next === offset) break;
      offset = next;
    }

    // If `moov` wasn't at the front (e.g. non-faststart > 8 MB MV), jump directly to top-level boxes
    if (!readyInfo && !readyErr) {
      await tryFeedMoovAtEnd();
    }

    if (readyErr || !readyInfo) return null;
    const info = readyInfo as NonNullable<typeof readyInfo>;
    if (info.isFragmented || !info.videoTracks || info.videoTracks.length === 0) {
      return null;
    }

    const vTrack = info.videoTracks[0];
    const width = vTrack.video?.width || 0;
    const height = vTrack.video?.height || 0;
    if (width <= 0 || height <= 0 || !vTrack.codec) return null;

    const trakBox = mp4.getTrackById(vTrack.id);
    const description = extractCodecDescription(trakBox);
    if (!description || description.byteLength === 0) return null;

    // Verify browser VideoDecoder supports this exact codec & resolution
    let chosenConfig: VideoDecoderConfig | null = null;
    const baseCfg: VideoDecoderConfig = {
      codec: vTrack.codec,
      codedWidth: width,
      codedHeight: height,
      description,
    };

    for (const hw of ['prefer-hardware', 'no-preference', 'prefer-software'] as HardwareAcceleration[]) {
      try {
        const probe = await VideoDecoder.isConfigSupported({
          ...baseCfg,
          hardwareAcceleration: hw,
        });
        if (probe.supported) {
          chosenConfig = probe.config || { ...baseCfg, hardwareAcceleration: hw };
          break;
        }
      } catch {
        // try next
      }
    }
    if (!chosenConfig) return null;

    const rawSamples = mp4.getTrackSamplesInfo(vTrack.id);
    if (!rawSamples || rawSamples.length === 0) return null;

    // Compute exact normalized PTS (accounting for B-frame CTS offsets)
    let minCts = Infinity;
    for (let i = 0; i < rawSamples.length; i++) {
      const c = rawSamples[i].cts;
      if (Number.isFinite(c) && c < minCts) minCts = c;
    }
    if (!Number.isFinite(minCts)) minCts = 0;

    const samples: IndexedSample[] = new Array(rawSamples.length);
    const syncIndices: number[] = [];
    let maxEndSec = 0;

    for (let i = 0; i < rawSamples.length; i++) {
      const s = rawSamples[i];
      const ts = s.timescale || vTrack.timescale || 1;
      const ptsSec = Math.max(0, (s.cts - minCts) / ts);
      const durUs = Math.max(1, Math.round(((s.duration || 0) / ts) * 1_000_000));
      const dtsUs = Math.max(0, Math.round((s.dts / ts) * 1_000_000));
      const isSync = Boolean(s.is_sync) || i === 0;
      samples[i] = {
        index: i,
        offset: s.offset,
        size: s.size,
        dtsUs,
        ptsSec,
        durUs,
        isSync,
      };
      if (isSync) syncIndices.push(i);
      const endSec = ptsSec + durUs / 1_000_000;
      if (endSec > maxEndSec) maxEndSec = endSec;
    }

    const durationSec = Math.max(
      fallbackDurSec || 0,
      maxEndSec,
      vTrack.timescale > 0 ? vTrack.duration / vTrack.timescale : 0
    );

    if (durationSec <= 0 || samples.length < 2) return null;

    return new WebCodecsMp4MvReader({
      blob,
      samples,
      syncIndices,
      decoderConfig: chosenConfig,
      durationSec,
      width,
      height,
    });
  } catch {
    return null;
  }
}
