/**
 * Chromecast (Google Cast CAF sender) support.
 *
 * Feasibility (verified 2026-12-23): playback URLs handed to hls.js are
 * already public HTTPS proxy URLs — HLS manifests via melana-rs
 * (segments rewritten to spadik), mp4/subtitles via spadik — and both
 * proxies send `Access-Control-Allow-Origin: *`. A Cast receiver can
 * therefore fetch the exact same URL the browser plays; no extra
 * server work is needed. Uses the Default Media Receiver (CC1AD845),
 * which plays HLS + MP4 and WebVTT text tracks.
 *
 * Limits:
 * - Sender SDK exists only in Chrome/Edge (desktop + Android). iOS
 *   Safari has no Cast sender; the button stays hidden there (AirPlay
 *   is a separate, native iOS path).
 * - Subtitles: only WebVTT tracks are passed to the receiver; SRT
 *   tracks are skipped (CAF default receiver doesn't render SRT), and
 *   OpenSubtitles tracks are not cast (they're fetched as text locally,
 *   no public URL). Subtitle delay does not apply on the receiver.
 * - The receiver fetches through the same proxies, so Render free-tier
 *   spin-down / proxy rate limits affect cast startup the same way.
 */

const CAST_SDK_URL =
  "https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1";
const DEFAULT_RECEIVER_APP_ID = "CC1AD845";

export interface CastMediaRequest {
  /** Publicly reachable proxied stream URL (hls manifest or mp4). */
  url: string;
  contentType: string;
  title: string;
  subtitle?: string;
  posterUrl?: string | null;
  /** Seconds to start at (local playback position). */
  startTime: number;
  /** Optional WebVTT subtitle track (public proxied URL). */
  subtitleTrack?: { url: string; label: string } | null;
}

export type CastState = "unavailable" | "available" | "connecting" | "casting";

type StateListener = (state: CastState) => void;

let sdkPromise: Promise<boolean> | null = null;
let state: CastState = "unavailable";
const listeners = new Set<StateListener>();

function setState(next: CastState) {
  if (state === next) return;
  state = next;
  for (const listener of listeners) listener(state);
}

export function onCastStateChange(listener: StateListener): () => void {
  listeners.add(listener);
  listener(state);
  return () => listeners.delete(listener);
}

function castContext(): any | null {
  const cast = (window as any).cast;
  return cast?.framework?.CastContext?.getInstance?.() ?? null;
}

/**
 * Lazily load the Cast sender SDK. Resolves true only when the Cast
 * framework is actually usable in this browser — callers must not show
 * a cast button otherwise (no fake UI).
 */
export function initCast(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (sdkPromise) return sdkPromise;

  sdkPromise = new Promise<boolean>((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    // The SDK calls this global once loaded; isAvailable=false on
    // browsers/platforms without Cast support.
    (window as any).__onGCastApiAvailable = (isAvailable: boolean) => {
      if (!isAvailable) return done(false);
      try {
        const context = castContext();
        if (!context) return done(false);
        context.setOptions({
          receiverApplicationId: DEFAULT_RECEIVER_APP_ID,
          autoJoinPolicy: (window as any).chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED,
        });
        context.addEventListener(
          (window as any).cast.framework.CastContextEventType.SESSION_STATE_CHANGED,
          (event: any) => {
            const SessionState = (window as any).cast.framework.SessionState;
            if (
              event.sessionState === SessionState.SESSION_STARTED ||
              event.sessionState === SessionState.SESSION_RESUMED
            ) {
              setState("casting");
            } else if (
              event.sessionState === SessionState.SESSION_STARTING
            ) {
              setState("connecting");
            } else if (
              event.sessionState === SessionState.SESSION_ENDED ||
              event.sessionState === SessionState.SESSION_START_FAILED
            ) {
              setState("available");
            }
          },
        );
        setState("available");
        done(true);
      } catch {
        done(false);
      }
    };

    const script = document.createElement("script");
    script.src = CAST_SDK_URL;
    script.async = true;
    script.onerror = () => done(false);
    document.head.appendChild(script);
    // Don't hang forever on browsers that silently ignore the SDK.
    setTimeout(() => done(false), 8000);
  });

  return sdkPromise;
}

/** Open the device picker and load media on the chosen receiver. */
export async function castMedia(request: CastMediaRequest): Promise<void> {
  const context = castContext();
  const chromeCast = (window as any).chrome?.cast;
  if (!context || !chromeCast) throw new Error("Cast is not available in this browser.");

  setState("connecting");
  try {
    await context.requestSession();
    const session = context.getCurrentSession();
    if (!session) throw new Error("No Cast session was started.");

    const mediaInfo = new chromeCast.media.MediaInfo(request.url, request.contentType);
    mediaInfo.streamType = chromeCast.media.StreamType.BUFFERED;

    const metadata = new chromeCast.media.MovieMediaMetadata();
    metadata.title = request.title;
    if (request.subtitle) metadata.subtitle = request.subtitle;
    if (request.posterUrl) {
      metadata.images = [new chromeCast.Image(request.posterUrl)];
    }
    mediaInfo.metadata = metadata;

    if (request.subtitleTrack) {
      const track = new chromeCast.media.Track(1, chromeCast.media.TrackType.TEXT);
      track.trackContentId = request.subtitleTrack.url;
      track.trackContentType = "text/vtt";
      track.subtype = chromeCast.media.TextTrackType.SUBTITLES;
      track.name = request.subtitleTrack.label;
      mediaInfo.tracks = [track];
    }

    const loadRequest = new chromeCast.media.LoadRequest(mediaInfo);
    loadRequest.autoplay = true;
    loadRequest.currentTime = Math.max(0, request.startTime || 0);
    if (request.subtitleTrack) loadRequest.activeTrackIds = [1];

    await session.loadMedia(loadRequest);
    setState("casting");
  } catch (error) {
    if (state === "connecting") setState("available");
    throw error;
  }
}

/** Current receiver playback position in seconds, or null if not casting. */
export function castCurrentTime(): number | null {
  const session = castContext()?.getCurrentSession?.();
  const media = session?.getMediaSession?.();
  if (!media) return null;
  try {
    const time = media.getEstimatedTime();
    return Number.isFinite(time) ? time : null;
  } catch {
    return null;
  }
}

export function castPlay(): void {
  const media = castContext()?.getCurrentSession?.()?.getMediaSession?.();
  media?.play?.(new (window as any).chrome.cast.media.PlayRequest());
}

export function castPause(): void {
  const media = castContext()?.getCurrentSession?.()?.getMediaSession?.();
  media?.pause?.(new (window as any).chrome.cast.media.PauseRequest());
}

export function castSeek(seconds: number): void {
  const media = castContext()?.getCurrentSession?.()?.getMediaSession?.();
  if (!media) return;
  const request = new (window as any).chrome.cast.media.SeekRequest();
  request.currentTime = Math.max(0, seconds);
  media.seek(request);
}

/** Stop casting; returns the receiver position so local playback can resume there. */
export function stopCasting(): number | null {
  const position = castCurrentTime();
  const context = castContext();
  try {
    context?.endCurrentSession?.(true);
  } catch {}
  setState("available");
  return position;
}
