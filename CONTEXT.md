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
