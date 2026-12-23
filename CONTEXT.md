# Melana Beta — Context

SvelteKit 2 + Svelte 5 + Tailwind 4 frontend for Melana (movie/TV discovery
via TMDB, HLS playback via melana-rs proxier + spadik fast proxy).
Build: `PUBLIC_TMDB_API_KEY=<key> bun run build` (adapter-static).
Check: `bun run check`.

## 2026-12-23 — performance quick wins

- `src/app.html`: preconnect + dns-prefetch for image.tmdb.org,
  api.themoviedb.org, melana-rs.onrender.com, spadik.vercel.app
  (proxy origins were already preconnected; TMDB origins were not).
- TMDB posters: shared `tmdbPosterSrcSet()` helper in
  `src/lib/tmdb/client.ts` (w185/w342/w500/w780). Poster grid already had
  srcset; now uses the helper + `decoding="async"`. Details sheet poster
  dropped w500 → w342 base with srcset (`sizes` 128px desktop / 96px
  mobile, matching rendered width); cast profiles stay w185 + lazy/async.
- Verified: build passes, svelte-check 0 errors/warnings.

## 2026-12-23 — Chromecast button (watch page)

- Feasible because playback URLs are already public HTTPS proxy URLs
  (HLS manifest via melana-rs with segments rewritten to spadik; mp4 /
  subtitles via spadik) and both proxies send
  `Access-Control-Allow-Origin: *` (verified by curl). A Cast receiver
  fetches the same URL the browser plays; no server change needed.
- `src/lib/streaming/cast.ts`: lazy-loads Google Cast CAF sender SDK,
  Default Media Receiver (CC1AD845). Button in watch title row renders
  only when SDK reports availability (Chrome/Edge desktop + Android);
  hidden on iOS Safari (no sender API — AirPlay is separate/native).
  Casts current stream at local position with title/poster metadata,
  pauses local video; stop-casting resumes local at receiver position.
  Basic play/pause/seek helpers exported for future UI.
- Limits: only WebVTT embedded subtitle tracks are sent to receiver
  (SRT skipped, OpenSubtitles has no public URL, subtitle delay does
  not apply on receiver). Receiver startup inherits proxy latency /
  Render free-tier spin-down. DASH sources show no cast button.
- Verified: `PUBLIC_TMDB_API_KEY=dummy bun run build` passes;
  svelte-check 0 errors/warnings. Not tested against a physical
  Chromecast from this VM.
