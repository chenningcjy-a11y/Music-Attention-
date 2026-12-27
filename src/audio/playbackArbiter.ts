/**
 * Global mutually exclusive audio playback arbiter.
 * Ensures only one audio source across the entire app (main player + MV theater,
 * stems library preview, task detail stem preview, web song search preview)
 * can actively play or finish an async play request at any given time.
 */

export type AudioSourceId =
  | 'main-player'
  | 'stems-library'
  | 'task-detail'
  | 'web-search';

type StopCallback = () => void;

const handlers = new Map<AudioSourceId, StopCallback>();
let activeSource: AudioSourceId | null = null;
let globalToken = 0;

/**
 * Registers a stop callback for a playback source.
 * Returns an unsubscribe function that should be called on unmount.
 */
export function registerAudioSource(
  id: AudioSourceId,
  onForceStop: StopCallback
): () => void {
  handlers.set(id, onForceStop);
  return () => {
    if (handlers.get(id) === onForceStop) {
      handlers.delete(id);
    }
    if (activeSource === id) {
      activeSource = null;
    }
  };
}

/**
 * Claims exclusive playback ownership for `sourceId`.
 * Immediately stops & silences all other registered audio sources synchronously
 * and returns a monotonic claim token that callers can verify after async loads.
 */
export function claimAudioPlayback(sourceId: AudioSourceId): number {
  const token = ++globalToken;
  activeSource = sourceId;
  handlers.forEach((stop, id) => {
    if (id !== sourceId) {
      try {
        stop();
      } catch (err) {
        console.warn(`Failed to stop audio source "${id}":`, err);
      }
    }
  });
  return token;
}

/**
 * Forces a specific source to release ownership if it currently holds it.
 */
export function releaseAudioPlayback(sourceId: AudioSourceId): void {
  if (activeSource === sourceId) {
    activeSource = null;
  }
}

/**
 * Stops all registered sources other than the optionally excluded one.
 */
export function stopOtherAudioSources(excludeId?: AudioSourceId): void {
  handlers.forEach((stop, id) => {
    if (id !== excludeId) {
      try {
        stop();
      } catch (err) {
        console.warn(`Failed to stop audio source "${id}":`, err);
      }
    }
  });
}

/**
 * Stops the main player source if registered.
 */
export function stopMainPlayerSource(): void {
  const stop = handlers.get('main-player');
  if (stop) {
    try {
      stop();
    } catch (err) {
      console.warn('Failed to stop main player source:', err);
    }
  }
}

/**
 * Checks whether a claim token returned by `claimAudioPlayback` is still the latest
 * active ownership claim for `sourceId`.
 */
export function isAudioClaimCurrent(
  sourceId: AudioSourceId,
  token: number
): boolean {
  return activeSource === sourceId && globalToken === token;
}

/**
 * Returns the currently active source id, or null if none is claiming playback.
 */
export function getActiveAudioSource(): AudioSourceId | null {
  return activeSource;
}
