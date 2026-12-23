# enc-dec.app playback research (2026-12-23)

Status: research + verified implementation ready locally, NOT pushed/deployed.
Paused here so the approach can be judged before continuing.

## Problem found (live playback test, 2026-12-23)

Current flow: melana-beta `src/lib/streaming/client.ts` `getStream()` ->
`GET https://melana-rs.onrender.com/sources/movie|tv/{tmdb}` (Rust proxier
`reold/melana-proxier-rs`), which aggregated only Vidfast + Vidlink
(both via enc-dec.app `enc-vidfast`/`dec-vidfast`, `enc-vidlink`).

Sample-id test against live melana-rs:

| id | /sources | streams | proxy leg (first stream) |
|---|---|---|---|
| movie 550 | 200 | 3 mwVault MP4 (360/480/720p hevc) | 502 |
| movie 27205 | 200 | 4 mwVault MP4 | 502 |
| movie 603 | 200 | 4 mwVault MP4 | 502 |
| tv 1399 S1E1 | 200 | 2 mwVault MP4 | 429 |
| tv 1396 S1E1 | 200 | 2 mwVault MP4 | 429 |
| tv 94997 S1E1 | 200 | 2 mwVault MP4 | 429 |

MP4 via spadik.vercel.app also 502. So source fetch works, playback leg
is broken — that is the bug to fix, not just source freshness.

## enc-dec.app current surface

Site/repo (smy778/EncDecEndpoints, samples/*.py read as text) now lists:
Vidlink, Videasy, Vidfast, Cinejoy, Cinesrc, Nexa, Flixcloud, Megaplay,
Vidcore, Vidup, Hexa, KissKH, MeowTV, OneTouchTV, MegaUp, RapidShare,
Byse, Abyss. Rate limit 75 req/s. All are enc/dec helpers; the actual
stream fetch still goes to each provider's own API.

## Verified live (2026-12-23, from VM)

### MeowTV — WORKS end-to-end, chosen source
- `POST https://api.meowtv.ru/streams/ticket` (Origin/Referer meowtv.ru)
  -> `{ticket}`; send as `X-Stream-Ticket`.
- `GET https://api.meowtv.ru/streams/movie/{tmdb}?s={server}` or
  `/streams/tv/{tmdb}/{season}/{episode}?s={server}`,
  servers: english, acme, dcloud, tik, hindi.
- `POST https://enc-dec.app/api/dec-meowtv` body `{"data": <upstream json>}`
  -> `{status:200, result:{language, url, headers}}`. url is HLS.
- TMDB-id only. No title/year/imdb needed. Direct egress, no WAF/proxy pool.
- Playback test: movie 550, movie 27205, tv 1399 S1E1, tv 1396 S1E1 —
  english server: manifest HTTP 200 `application/vnd.apple.mpegurl`,
  first segment HTTP 206 (4096B range). Other 4 servers HTTP 410 for
  those ids (drop silently). Single-variant playlist (no
  `#EXT-X-STREAM-INF` ladder observed).

### Checked, NOT verified — do not ship yet
- Vidcore (`vidcore.io`, `enc-vidcore?stage=1|2`, `dec-vidcore`) and
  Vidup (`vidup.to`, same shape): page fetch Cloudflare-blocked from VM
  (146-byte block page, no token). wreq fingerprint in proxier may pass;
  unverified.
- Hexa (`enc-hexa`/`dec-hexa`, cap.hexa.su challenge, TMDB-id only):
  challenge host timed out (30s) from VM.
- Nexa (`enc-nexa?url=`, `dec-nexa {text,server}`): providers.nexa.mov
  status lists andromeda/nova/flux/kyoto/tokyo/hokkaido/fuji, but enc-dec
  rejects them: `Encryption error: Unknown server: andromeda` (enc-dec
  lags provider). Anime servers need anilist ids anyway.
- Videasy (`api.wecollege.net/{server}/sources`, seed + `dec-videasy
  {text,id,seed}`, servers miami/boise/vegas/.../delhi-hindi, some 4K):
  needs title+year+imdbId the client does not currently pass to
  /sources; seed endpoint returned non-JSON from VM. Promising second
  source if client passes metadata.

## Chosen layer

Server-side in melana-proxier-rs `/sources` aggregation (consistent with
existing Vidfast/Vidlink), not client-side: keeps enc-dec calls, ticket
handling and origin headers in one place; melana-beta needs no change
(streams already normalized `{name, origin, url, type, tracks}`).
MeowTV HLS prepended so `streams[0]` default is adaptive HLS, not the
broken fixed MP4.

## Implementation state (local, unpushed)

- Work copy: `~/workspace/.work/` on the VM (src/main.rs rebased onto
  proxier head `e7c3d20` boot commit; `handle_meowtv()` added, joined
  concurrently in `handle_sources`, CONTEXT.md section drafted).
- `cargo test --locked`: 4/4 pass. Note wreq has no `json` feature —
  parse via `text()` + serde_json (already done in work copy).
- Not yet: release build of rebased copy, local binary smoke of
  `/sources/movie/550` (VM egress: wreq direct may fail where python
  requests via proxy succeeded — verify), push, Render deploy (Aadhi).

## Exact next steps

1. In `~/workspace/.work`: `cargo build --release --locked`, run binary,
   smoke `/sources/movie/550` + `/sources/tv/1399/1/1`; expect MeowTV
   english HLS first. If VM egress blocks wreq, note it and rely on
   python-verified flow + Render smoke after deploy.
2. Re-check proxier head via GitHub connector; if moved, re-apply
   `handle_meowtv` + join + prepend + CONTEXT.md section onto new head.
3. Push `src/main.rs` + `CONTEXT.md` only via connector snapshot;
   Aadhi deploys Render; re-run sample-id table against live melana-rs
   incl. manifest+segment via proxy path.
4. Later, optional: Videasy as second source (client passes
   title/year/imdb), Vidcore/Vidup if wreq passes Cloudflare on Render.

## Update 2026-12-23 (later): MeowTV shipped + iOS decode fix

- Proxier MeowTV pushed `96d7c97`, Render auto-deployed. Live sample test:
  movie 27205/603, TV 1399/1396/94997 S1E1 — MeowTV HLS first,
  manifest 200 mpegurl via proxy, first segment 206. Movie 550 manifest
  initially 302 in test harness (redirect; follows fine in browser),
  later 200. MeowTV server availability varies per request
  (english/acme/dcloud/hindi rotate; 410s dropped).
- iOS bug (iPhone 15, iOS 27 Safari): MeowTV selected but "cannot decode
  the selected stream format". Root cause: iOS 17+ ManagedMediaSource
  makes `Hls.isSupported()` true, so hls.js MSE path was used and hit
  fatal MEDIA_ERROR on MeowTV single-variant TS playlists. Stream itself
  is H.264 (PMT 0x1b) + AAC in MPEG-TS — decodable natively.
  Fix: prefer native HLS on Apple touch devices; on fatal stream error
  advance to next untried server instead of dead-ending.
- Other enc-dec providers (Vidcore/Vidup/Hexa/Videasy/Nexa) still
  unverified; not added. Retest from server side later.

## Update 2026-12-23 (more sources)
Priority by enc-dec req/min: Cinejoy >> Hexa > Abyss > Videasy.
- Cinejoy SHIPPED + verified live (movie 550: Light/Nebula/Polaris HLS).
  Needs title param; frontend passes it. Now first in /sources order.
- Hexa SHIPPED + verified (550/27205/603/1399/1396 manifest 200 seg 206).
- Vidcore/Vidup/Videasy: CF 403 on Render direct + proxy pool; enc-dec
  dec offline vidcore/vidup/nexa/vidfast. Code in, drops silently,
  `_provider_errors` diagnostics in response.
- Dropdown bug: duplicate names (Hexa x3) broke keyed each; frontend
  uniquifies names in client.ts.
- Temporary /test/probe endpoint used for server-side iteration, removed.
