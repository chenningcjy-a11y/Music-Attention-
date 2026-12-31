/**
 * Minimal, spec-compliant WebM/Matroska muxer supporting VP9 + Alpha transparency
 * (AlphaMode=1 + BlockGroup/BlockAdditions BlockAddID=1) alongside 48kHz stereo Opus audio.
 *
 * Writes exact Segment size, exact Duration metadata, Cluster timestamps, and Cues seek index
 * so exported .webm overlays import cleanly into DaVinci Resolve, Premiere Pro, After Effects,
 * CapCut/剪映, FFmpeg (-c:v libvpx-vp9), and modern browsers with true transparency.
 */

const textEncoder = new TextEncoder();

function encodeVintSize(value: number): Uint8Array {
  if (value < 0x7f) return new Uint8Array([0x80 | value]);
  if (value < 0x3fff) return new Uint8Array([0x40 | (value >>> 8), value & 0xff]);
  if (value < 0x1fffff) {
    return new Uint8Array([
      0x20 | (value >>> 16),
      (value >>> 8) & 0xff,
      value & 0xff,
    ]);
  }
  if (value < 0x0fffffff) {
    return new Uint8Array([
      0x10 | (value >>> 24),
      (value >>> 16) & 0xff,
      (value >>> 8) & 0xff,
      value & 0xff,
    ]);
  }
  // 8-byte VINT for large payloads
  const out = new Uint8Array(8);
  writeVint8(out, 0, value);
  return out;
}

function writeVint8(buf: Uint8Array, offset: number, value: number): void {
  const safe = Math.max(0, Math.floor(value));
  const hi = Math.floor(safe / 0x1_0000_0000);
  const lo = safe >>> 0;
  buf[offset] = 0x01 | (hi >>> 24);
  buf[offset + 1] = (hi >>> 16) & 0xff;
  buf[offset + 2] = (hi >>> 8) & 0xff;
  buf[offset + 3] = hi & 0xff;
  buf[offset + 4] = (lo >>> 24) & 0xff;
  buf[offset + 5] = (lo >>> 16) & 0xff;
  buf[offset + 6] = (lo >>> 8) & 0xff;
  buf[offset + 7] = lo & 0xff;
}

function uintToBytes(value: number): Uint8Array {
  const v = Math.max(0, Math.floor(value));
  if (v <= 0xff) return new Uint8Array([v]);
  if (v <= 0xffff) return new Uint8Array([(v >>> 8) & 0xff, v & 0xff]);
  if (v <= 0xffffff) return new Uint8Array([(v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]);
  if (v <= 0xffffffff) {
    return new Uint8Array([
      (v >>> 24) & 0xff,
      (v >>> 16) & 0xff,
      (v >>> 8) & 0xff,
      v & 0xff,
    ]);
  }
  const hi = Math.floor(v / 0x1_0000_0000);
  const lo = v >>> 0;
  const raw = [
    (hi >>> 24) & 0xff,
    (hi >>> 16) & 0xff,
    (hi >>> 8) & 0xff,
    hi & 0xff,
    (lo >>> 24) & 0xff,
    (lo >>> 16) & 0xff,
    (lo >>> 8) & 0xff,
    lo & 0xff,
  ];
  let start = 0;
  while (start < raw.length - 1 && raw[start] === 0) start++;
  return new Uint8Array(raw.slice(start));
}

function sint16ToBytes(value: number): Uint8Array {
  const clamped = Math.max(-32768, Math.min(32767, Math.round(value)));
  if (clamped >= -128 && clamped <= 127) {
    return new Uint8Array([clamped & 0xff]);
  }
  const buf = new Uint8Array(2);
  new DataView(buf.buffer).setInt16(0, clamped, false);
  return buf;
}

function float64ToBytes(value: number): Uint8Array {
  const buf = new Uint8Array(8);
  new DataView(buf.buffer).setFloat64(0, value, false);
  return buf;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (let i = 0; i < chunks.length; i++) total += chunks[i].byteLength;
  const out = new Uint8Array(total);
  let pos = 0;
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], pos);
    pos += chunks[i].byteLength;
  }
  return out;
}

function elem(idBytes: number[], payload: Uint8Array): Uint8Array {
  const id = new Uint8Array(idBytes);
  const size = encodeVintSize(payload.byteLength);
  const out = new Uint8Array(id.byteLength + size.byteLength + payload.byteLength);
  out.set(id, 0);
  out.set(size, id.byteLength);
  out.set(payload, id.byteLength + size.byteLength);
  return out;
}

function elemMaster(idBytes: number[], children: Uint8Array[]): Uint8Array {
  return elem(idBytes, concatBytes(children));
}

function elemUint(idBytes: number[], value: number): Uint8Array {
  return elem(idBytes, uintToBytes(value));
}

function elemString(idBytes: number[], value: string): Uint8Array {
  return elem(idBytes, textEncoder.encode(value));
}

function elemFloat64(idBytes: number[], value: number): Uint8Array {
  return elem(idBytes, float64ToBytes(value));
}

function buildOpusHead(channels: number, sampleRate: number): Uint8Array {
  const head = new Uint8Array(19);
  head.set(textEncoder.encode('OpusHead'), 0);
  head[8] = 1; // Version
  head[9] = Math.max(1, Math.min(255, channels));
  const dv = new DataView(head.buffer);
  dv.setUint16(10, 312, true); // Pre-skip (6.5ms @ 48kHz, little-endian)
  dv.setUint32(12, Math.round(sampleRate), true); // Input sample rate (little-endian)
  dv.setInt16(16, 0, true); // Output gain
  head[18] = 0; // Channel mapping family
  return head;
}

export interface WebmAlphaMuxerOptions {
  width: number;
  height: number;
  hasAudio: boolean;
  audioChannels?: number;
  audioSampleRate?: number;
  audioCodecPrivate?: Uint8Array;
}

interface CueEntry {
  timeMs: number;
  clusterOffsetInSegment: number;
}

const MAX_CLUSTER_DURATION_MS = 2000;

export class WebmAlphaMuxer {
  private parts: Uint8Array[] = [];
  private totalBytes = 0;
  private segmentSizeHeader: Uint8Array;
  private segmentDataStartOffset = 0;
  private durationValueBytes: Uint8Array;

  private activeClusterSizeHeader: Uint8Array | null = null;
  private activeClusterDataStart = 0;
  private activeClusterTimeMs = -1;

  private cues: CueEntry[] = [];
  private maxTimestampMs = 0;
  private lastVideoTsMs = -1;
  private finalized = false;

  constructor(options: WebmAlphaMuxerOptions) {
    const channels = options.audioChannels ?? 2;
    const sampleRate = options.audioSampleRate ?? 48000;

    // 1. EBML Header
    const ebmlHeader = elemMaster([0x1a, 0x45, 0xdf, 0xa3], [
      elemUint([0x42, 0x86], 1), // EBMLVersion
      elemUint([0x42, 0xf7], 1), // EBMLReadVersion
      elemUint([0x42, 0xf2], 4), // EBMLMaxIDLength
      elemUint([0x42, 0xf3], 8), // EBMLMaxSizeLength
      elemString([0x42, 0x82], 'webm'), // DocType
      elemUint([0x42, 0x87], 4), // DocTypeVersion
      elemUint([0x42, 0x85], 2), // DocTypeReadVersion
    ]);
    this.push(ebmlHeader);

    // 2. Segment Header (patched on finalize with exact payload size)
    this.push(new Uint8Array([0x18, 0x53, 0x80, 0x67]));
    this.segmentSizeHeader = new Uint8Array(8);
    writeVint8(this.segmentSizeHeader, 0, 0);
    this.push(this.segmentSizeHeader);
    this.segmentDataStartOffset = this.totalBytes;

    // 3. Info (Duration float64 value bytes kept for accurate patching on finalize)
    this.durationValueBytes = float64ToBytes(0);
    const infoElem = elemMaster([0x15, 0x49, 0xa9, 0x66], [
      elemUint([0x2a, 0xd7, 0xb1], 1_000_000), // TimestampScale = 1ms
      elemString([0x4d, 0x80], 'LUMINA-MUSIC'), // MuxingApp
      elemString([0x57, 0x41], 'LUMINA-MUSIC'), // WritingApp
      elem([0x44, 0x89], this.durationValueBytes), // Duration (ms)
    ]);
    this.push(infoElem);

    // 4. Tracks
    const videoTrack = elemMaster([0xae], [
      elemUint([0xd7], 1), // TrackNumber = 1
      elemUint([0x73, 0xc5], 1), // TrackUID = 1
      elemUint([0x83], 1), // TrackType = video
      elemUint([0x9c], 0), // FlagLacing = 0
      elemString([0x86], 'V_VP9'), // CodecID
      elemMaster([0xe0], [
        elemUint([0xb0], options.width), // PixelWidth
        elemUint([0xba], options.height), // PixelHeight
        elemUint([0x53, 0xc0], 1), // AlphaMode = 1 (VP9 Alpha via BlockAdditional)
      ]),
    ]);

    const trackEntries: Uint8Array[] = [videoTrack];
    if (options.hasAudio) {
      const codecPrivate =
        options.audioCodecPrivate && options.audioCodecPrivate.byteLength > 0
          ? options.audioCodecPrivate
          : buildOpusHead(channels, sampleRate);
      trackEntries.push(
        elemMaster([0xae], [
          elemUint([0xd7], 2), // TrackNumber = 2
          elemUint([0x73, 0xc5], 2), // TrackUID = 2
          elemUint([0x83], 2), // TrackType = audio
          elemString([0x86], 'A_OPUS'), // CodecID
          elemUint([0x56, 0xaa], 6_500_000), // CodecDelay = 6.5ms
          elemUint([0x56, 0xbb], 80_000_000), // SeekPreRoll = 80ms
          elem([0x63, 0xa2], codecPrivate), // CodecPrivate
          elemMaster([0xe1], [
            elemFloat64([0xb5], sampleRate), // SamplingFrequency
            elemUint([0x9f], channels), // Channels
          ]),
        ])
      );
    }

    this.push(elemMaster([0x16, 0x54, 0xae, 0x6b], trackEntries));
  }

  private push(chunk: Uint8Array): void {
    this.parts.push(chunk);
    this.totalBytes += chunk.byteLength;
  }

  private flushCluster(): void {
    if (!this.activeClusterSizeHeader) return;
    const payloadSize = this.totalBytes - this.activeClusterDataStart;
    writeVint8(this.activeClusterSizeHeader, 0, payloadSize);
    this.activeClusterSizeHeader = null;
  }

  private ensureCluster(timeMs: number, forceNew: boolean, recordCue: boolean): void {
    const safeMs = Math.max(0, Math.round(timeMs));
    const needNew =
      !this.activeClusterSizeHeader ||
      forceNew ||
      safeMs < this.activeClusterTimeMs ||
      safeMs - this.activeClusterTimeMs >= MAX_CLUSTER_DURATION_MS;

    if (needNew) {
      this.flushCluster();
      const clusterOffset = this.totalBytes - this.segmentDataStartOffset;
      this.push(new Uint8Array([0x1f, 0x43, 0xb6, 0x75])); // Cluster ID
      const sizeHdr = new Uint8Array(8);
      writeVint8(sizeHdr, 0, 0);
      this.push(sizeHdr);
      this.activeClusterSizeHeader = sizeHdr;
      this.activeClusterDataStart = this.totalBytes;
      this.activeClusterTimeMs = safeMs;
      this.push(elemUint([0xe7], safeMs)); // Cluster Timestamp
      if (recordCue) {
        this.cues.push({ timeMs: safeMs, clusterOffsetInSegment: clusterOffset });
      }
    }
  }

  /**
   * Appends a VP9 color frame paired with its grayscale VP9 alpha-plane frame.
   * Uses BlockGroup + BlockAdditions (BlockAddID=1) per the official WebM VP9 alpha spec.
   */
  public addVideoAlphaFrame(params: {
    rgbData: Uint8Array;
    alphaData: Uint8Array;
    isKey: boolean;
    timestampUs: number;
    durationUs?: number;
  }): void {
    if (this.finalized) return;
    const tsMs = Math.max(0, Math.round(params.timestampUs / 1000));
    const endMs = tsMs + Math.max(1, Math.round((params.durationUs ?? 33_333) / 1000));
    if (endMs > this.maxTimestampMs) this.maxTimestampMs = endMs;

    this.ensureCluster(tsMs, params.isKey, params.isKey);
    const relMs = Math.max(-32768, Math.min(32767, tsMs - this.activeClusterTimeMs));

    const blockHeader = new Uint8Array(4);
    blockHeader[0] = 0x81; // Track 1 VINT
    new DataView(blockHeader.buffer).setInt16(1, relMs, false);
    blockHeader[3] = 0x00; // Flags (no lacing)

    const blockPayload = concatBytes([blockHeader, params.rgbData]);
    const children: Uint8Array[] = [elem([0xa1], blockPayload)];

    // BlockAdditions -> BlockMore -> BlockAddID(1) + BlockAdditional(alpha VP9 payload)
    const blockAdditions = elemMaster([0x75, 0xa1], [
      elemMaster([0xa6], [
        elemUint([0xee], 1),
        elem([0xa5], params.alphaData),
      ]),
    ]);
    children.push(blockAdditions);

    // ReferenceBlock omitted on keyframes, negative signed delta on inter-frames
    if (!params.isKey && this.lastVideoTsMs >= 0) {
      const refDeltaMs = Math.min(-1, this.lastVideoTsMs - tsMs);
      children.push(elem([0xfb], sint16ToBytes(refDeltaMs)));
    }

    this.push(elemMaster([0xa0], children));
    this.lastVideoTsMs = tsMs;
  }

  /**
   * Appends a stereo Opus audio packet into Track 2 using SimpleBlock.
   */
  public addAudioFrame(params: {
    data: Uint8Array;
    timestampUs: number;
    durationUs?: number;
  }): void {
    if (this.finalized) return;
    const tsMs = Math.max(0, Math.round(params.timestampUs / 1000));
    const endMs = tsMs + Math.max(1, Math.round((params.durationUs ?? 20_000) / 1000));
    if (endMs > this.maxTimestampMs) this.maxTimestampMs = endMs;

    this.ensureCluster(tsMs, false, false);
    const relMs = Math.max(-32768, Math.min(32767, tsMs - this.activeClusterTimeMs));

    const header = new Uint8Array(4);
    header[0] = 0x82; // Track 2 VINT
    new DataView(header.buffer).setInt16(1, relMs, false);
    header[3] = 0x80; // Keyframe flag (Opus frames are independently decodable)

    const simpleBlockPayload = concatBytes([header, params.data]);
    this.push(elem([0xa3], simpleBlockPayload));
  }

  /**
   * Finalizes the active cluster, appends Cues seek index, patches exact Duration & Segment size,
   * and returns the complete transparent WebM Blob.
   */
  public finalize(explicitDurationMs?: number): Blob {
    if (!this.finalized) {
      this.finalized = true;
      this.flushCluster();

      if (this.cues.length > 0) {
        const cuePoints = this.cues.map((c) =>
          elemMaster([0xbb], [
            elemUint([0xb3], c.timeMs),
            elemMaster([0xb7], [
              elemUint([0xf7], 1), // CueTrack = 1 (video)
              elemUint([0xf1], c.clusterOffsetInSegment),
            ]),
          ])
        );
        this.push(elemMaster([0x1c, 0x53, 0xbb, 0x6b], cuePoints));
      }

      const finalDurationMs = Math.max(
        this.maxTimestampMs,
        explicitDurationMs && Number.isFinite(explicitDurationMs) ? explicitDurationMs : 0
      );
      new DataView(this.durationValueBytes.buffer).setFloat64(0, finalDurationMs, false);

      const segmentPayloadSize = this.totalBytes - this.segmentDataStartOffset;
      writeVint8(this.segmentSizeHeader, 0, segmentPayloadSize);
    }

    return new Blob(this.parts as BlobPart[], { type: 'video/webm' });
  }
}
