# Wallpaper Engine Handoff

Last updated: 2026-05-12 (lyric source settings, bridge status messages, wallpaper atoms)

## Current Goal

This branch turns `packages/player` into a Wallpaper Engine web wallpaper with a standalone tray bridge.

The wallpaper must preserve the original AMLL cover, lyric progress, player state logic, and API behavior where possible. Wallpaper Engine-specific behavior should be layered around the existing player rather than replacing the core playback/lyric flow.

## Output

Build command:

```powershell
pnpm build:wallpaper
```

Wallpaper Engine package output:

```text
packages/player/dist-wallpaper-engine/AMLL Player Wallpaper
```

Main generated files:

- `wallpaper.html`
- `project.json`
- `README-CN.txt`
- `amll-player-wallpaper-bridge.exe`

The user will create or copy the Wallpaper Engine project path themselves. Do not hard-code their Steam or Wallpaper Engine directory.

## Architecture

The current implementation uses a web wallpaper plus a standalone bridge:

- Wallpaper Engine loads `wallpaper.html`.
- The web wallpaper connects to bridge WebSocket `ws://127.0.0.1:11445`.
- AMLL connects to bridge WebSocket `ws://127.0.0.1:11444`.
- With AMLL connected, the wallpaper uses full AMLL protocol data.
- Without AMLL connected, the wallpaper falls back to Wallpaper Engine's built-in system media information.
- If the bridge is running but AMLL is not connected, player buttons control Windows SMTC through the bridge.
- If the bridge is not running, fallback display still works, but control buttons cannot control SMTC.

Important bridge file:

```text
packages/player/src-tauri/src/wallpaper_bridge.rs
```

Important web wallpaper entry files:

```text
packages/player/src/WallpaperApp.tsx
packages/player/src/wallpaper.tsx
packages/player/src/WallpaperApp.module.css
packages/player/src/states/wallpaperAtoms.ts
```

## Current Components

Wallpaper-specific React components:

- `WallpaperBridgeMusicContext`: receives AMLL data from the bridge and sends control events back.
- `WallpaperMediaFallback`: reads Wallpaper Engine system media / audio APIs for fallback metadata, cover, progress, and FFT data.
- `WallpaperTtmlDbLyricContext`: when AMLL is disconnected, tries fallback lyric sources in the Wallpaper Engine-configured priority.
- `WallpaperLyricOffsetContext`: applies the Wallpaper Engine lyric playback offset before writing to `musicLyricLinesAtom`.
- `WallpaperEngineSettings`: reads Wallpaper Engine user properties.
- `WallpaperBridgeNotice`: shows bridge / fallback status text.
- `WallpaperDefaultCoverPicker`: lets the user choose a default cover directly in the wallpaper UI. (Legacy standalone; now rendered within `WallpaperSidePanel`.)
- `WallpaperSidePanel`: unified right-side panel that groups the cover picker and lyric source settings entry buttons together. Persists custom covers via IndexedDB (`amll-player-wallpaper`). Both buttons appear/disappear on hover as a single unit. Hidden when AMLL is connected.
- `WallpaperLyricSourceSettings` / `WallpaperLyricSourceDialog`: dialog UI for managing lyric source priority. Supports drag-reorder, enable/disable per source, status display, and adding external LRC/TTML sources via pipe-delimited input.
- `WallpaperLyricWrapper`: wraps the AMLL `PrebuiltLyricPlayer` with `BottomLyricInfo`, manages the `data-amll-lyrics-open` body attribute for wallpaper-specific CSS.
- `WallpaperPortraitLyricControl`: keeps the lyric toggle visible in portrait layout.

## Wallpaper State

Key atoms in `packages/player/src/states/wallpaperAtoms.ts`:

- `wallpaperDefaultCoverAtom` / `wallpaperDefaultCoverDisplayAtom` — cover URL used when no AMLL cover is available.
- `wallpaperCustomSongNameAtom` — fallback song name shown when idle.
- `wallpaperHidePlaybackControlsAtom` — toggles playback control visibility.
- `wallpaperShowBridgeNoticeAtom` — toggles the bridge status notice overlay.
- `wallpaperMediaFallbackActiveAtom` — `true` when system media fallback is providing data.
- `wallpaperAmllConnectedAtom` — `true` when the AMLL WS protocol client is connected through the bridge.
- `wallpaperLyricOffsetMsAtom` — lyric timing offset from Wallpaper Engine properties.
- `wallpaperShowTranslatedLyricsAtom` — controls whether translated lyric lines are shown; raw lyric data keeps translations.
- `wallpaperLyricSourcePriorityAtom` — ordered list of active lyric sources (built-in + external).
- `wallpaperLyricSourceOrderAtom` — full lyric source order, including disabled sources.
- `wallpaperExternalLyricSourcesAtom` — user-added external LRC/TTML sources.
- `wallpaperLyricSourceStatusAtom` — per-source lookup status (`idle | searching | found | not_found | error`).
- `wallpaperLowFreqBgAnimAtom` — toggles audio-driven low-frequency background reaction; ambient drift keeps moving.
- `wallpaperRawLyricLinesAtom` — raw `LyricLine[]` from fallback lyric sources before offset correction.

Storage keys:

- `amll-player-wallpaper.lyric-source-priority` (localStorage)
- `amll-player-wallpaper.lyric-source-order` (localStorage)
- `amll-player-wallpaper.external-lyric-sources` (localStorage)
- `amll-player-wallpaper.web-default-cover` (localStorage flag + IndexedDB blob in `amll-player-wallpaper` / `settings`)

## Wallpaper Engine Settings

Current generated `project.json` properties include:

- Theme color
- Show bridge notice
- Bridge startup hint
- Bridge operation guide
- Custom default song name
- Low-frequency background animation (enabled by default)
- Hide playback controls
- Show translated lyrics / 显示中文翻译歌词 (enabled by default)
- Lyric playback offset, currently `-5000..5000` ms

The settings text is bilingual Chinese / English.

## UI Requirements Already Handled

- Hide AirPlay/cast button.
- Hide playlist button.
- Hide top close button.
- Hide more/menu button.
- Keep the lyric button behavior tied to `hideLyricViewAtom`.
- In portrait layout, the lyric button should always be visible.
- In portrait layout, the lyric button should not use Windows taskbar safe distance.
- When playback controls are hidden in portrait layout, FFT/audio spectrum should avoid being covered by the Windows taskbar.
- The custom default cover picker and lyric source settings entry are grouped together in a unified right-side panel (`WallpaperSidePanel`). Both appear together on hover.
- The separate default-cover display layer was removed.
- Bridge shortcuts were removed from the web wallpaper UI.
- Bridge prompt can be enabled/disabled in Wallpaper Engine settings and defaults to enabled.
- The bridge notice now supports i18n via `wallpaper.notice.*` translation keys in locale files. Text follows the system language (detected by `i18next-browser-languagedetector` from the CEF browser environment).
- When Bridge is not connected, the notice includes the full Bridge setup guide (originally only in Wallpaper Engine properties `bridgehint`/`bridgeguide`).
- The wallpaper no longer overrides i18n language via `displayLanguageAtom`; it relies entirely on the LanguageDetector to match the system.

## Bridge / SMTC Notes

The bridge WebSocket protocol uses JSON messages over two ports:

- **Port 11445** (wallpaper-facing): the web wallpaper connects here. Receives AMLL protocol data forwarded from port 11444 and `bridgeStatus` messages. Sends control events (play/pause, next, previous, seek, shuffle, repeat).
- **Port 11444** (AMLL-facing): AMLL WS protocol clients connect here. The bridge forwards their data to wallpaper connections and caches recent state for new wallpaper connections.

Key message types on the wallpaper port:

- `bridgeStatus` — `{ connected: boolean }` indicating whether an AMLL protocol client is connected.
- `v2.Payload` messages — full AMLL playback/lyric state forwarded from the protocol connection.
- Control messages — `play`, `pause`, `next`, `previous`, `seek`, `shuffle`, `repeat` sent from wallpaper to bridge.

The bridge caches the latest `v2.Payload` per key, so newly connected wallpapers receive the current playback state immediately.

Wallpaper Engine web APIs can read system media information, timeline, playback state, thumbnail, and audio data. They are currently used for display fallback.

When Wallpaper Engine/SMTC sends new media properties, the web fallback clears any cached thumbnail for the previous media. If the new media does not send a thumbnail, `wallpaperDefaultCoverAtom` is used instead of leaving the old cover on screen.

Current playing covers should win over the custom default cover for both visible cover art and AMLL background color extraction. Bridge URI/data covers and Wallpaper Engine media thumbnails are preloaded and converted to blob URLs when possible before writing `musicCoverAtom`; stale async cover requests are discarded by request id, and old blob URLs are revoked after a delay so the background renderer is not left sampling the previous/default cover. For SMTC fallback, new media properties do not immediately write the default cover; the old cover is kept briefly so a following thumbnail event can win without racing the AMLL background renderer's async `setAlbum` call. Do not include volatile SMTC `subTitle` in the fallback media identity key, because some players change it during playback and would otherwise clear the current thumbnail.

For media controls, the bridge uses Windows `GlobalSystemMediaTransportControlsSessionManager` when no AMLL client is connected. Current control coverage:

- Play / pause
- Previous / next
- Seek
- Shuffle
- Repeat

Volume control is not implemented through SMTC because the Windows SMTC API does not expose a reliable global volume setter for the active media session.

## Bridge Notice i18n

The `WallpaperBridgeNotice` component uses `react-i18next` for bilingual support. Translation keys are under `wallpaper.notice.*` in each locale file.

Current keys:

- `noBridgeTitle` / `noBridgeDesc` / `noBridgeDetail` — shown when Bridge is not running
- `waitingTitle` / `waitingDesc` / `waitingDetail` — shown when Bridge is running but nothing is playing
- `fallbackTitle` / `fallbackBridgeDesc` / `fallbackNoBridgeDesc` — compact mode when system media is active
- `bridgeGuideTitle` — guide section header
- `bridgeHint` / `bridgeTray` / `bridgeAddrs` / `bridgeReady` — setup steps
- `fallbackInfo` / `smtcInfo` / `lyricSourceInfo` / `lyricOffsetInfo` — operational tips

Locales updated: `zh-CN`, `en-US`. Other locales (`zh-TW`, `ja-JP`, `vi-VN`) fall back to `en-US` via the i18n fallback chain.

The wallpaper intentionally does NOT override the i18n language with `displayLanguageAtom`; it relies on `i18next-browser-languagedetector` to auto-detect the CEF browser language.

## Lyrics

Current lyric priority:

1. AMLL bridge data when AMLL is connected.
2. Webpage-configured fallback source priority when AMLL is disconnected and Wallpaper Engine media fallback has a title.
3. Empty/default display when no fallback lyric source is available.

Default fallback lyric source priority:

```text
AMLL TTML DB > QQ Music > NetEase
```

Webpage storage key:

```text
amll-player-wallpaper.lyric-source-priority
```

Preset values:

```text
ttml,qq,netease
ttml,netease,qq
qq,ttml,netease
qq,netease,ttml
netease,ttml,qq
netease,qq,ttml
```

The current direct sources:

1. AMLL TTML DB lookup.
2. Direct QQ Music legacy web API lookup.
3. Direct NetEase Cloud Music legacy web API lookup.
4. External LRC/TTML source entries added from the webpage settings panel.
5. Empty/default display when no lyric source is available.

External lyric source storage key:

```text
amll-player-wallpaper.external-lyric-sources
```

External source input format in the webpage panel:

```text
id|name|desc|type|url
```

Supported external `type` values:

```text
lrc
ttml
```

External URLs can use `{title}`, `{artist}`, `{artists}`, and `{duration}` placeholders.

AMLL TTML DB source:

```text
https://amlldb.bikonoo.com/api/search-lyrics
https://amlldb.bikonoo.com/raw-lyrics/{file}
```

The TTML DB source was added because it supports direct browser access and works without the bridge.

Direct QQ Music legacy web source:

```text
https://u.y.qq.com/cgi-bin/musicu.fcg
https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid={mid}&musicid={id}&format=json&g_tk=5381
```

This was added from `https://www.showby.top/archives/641`.

Important behavior:

- The search endpoint returns song `mid` and `id`.
- The lyric endpoint returns base64 LRC in `lyric` and base64 translated LRC in `trans`.
- Browser CORS may block this source because QQ Music currently responds with an allow-origin value for `https://y.qq.com`.
- If QQ Music fails, the wallpaper continues to the next configured source.

Direct NetEase legacy web source:

```text
https://music.163.com/api/search/get/?s={query}&type=1&limit=10&offset=0
https://music.163.com/api/song/lyric?os=pc&id={songId}&lv=-1&tv=-1
```

This was added from `https://www.showby.top/archives/624`.

Important behavior:

- TTML DB remains first because it can provide better AMLL/TTML word-by-word data.
- NetEase direct source is only a fallback and usually provides LRC line-level timing plus translated LRC.
- Direct browser access may fail in Wallpaper Engine if NetEase blocks CORS or changes the legacy endpoint.
- When direct NetEase fails, the wallpaper should keep working and continue to the next configured source.

## Pending NetEaseCloudMusicApi Option

The user also asked about the Apifox `/lyric/new` documentation.

Current conclusion:

- `https://s.apifox.cn/68f2bb45-64dd-47ee-993b-0e77d2cd7520/api-78955633` is documentation, not the runtime API endpoint.
- The actual endpoint is from a running `NeteaseCloudMusicApi` service, typically `http://127.0.0.1:3000/lyric/new?id={songId}`.

This has not been implemented yet. It is separate from the already-added direct `music.163.com/api/*` fallback.

Recommended next implementation:

1. Add a Wallpaper Engine text property for `NeteaseCloudMusicApi` base URL, defaulting to `http://127.0.0.1:3000` or empty if disabled by default is preferred.
2. Add a web-only NetEase lyric context that first tries direct `fetch`.
3. Search song ID through `/cloudsearch?keywords={title}&type=1&limit=10`.
4. Pick the closest title/artist/duration match.
5. Fetch `/lyric/new?id={id}`.
6. Parse `yrc.lyric` for word-by-word lyrics when available.
7. Fall back to `lrc.lyric` plus `tlyric.lyric` / `romalrc.lyric` when YRC is unavailable.
8. Keep AMLL TTML DB above this source unless the user explicitly changes priority.

If bridge proxy is added later, avoid creating a second WebSocket. Reuse the existing wallpaper bridge connection and add custom request/response messages.

## Useful NetEase Parser Reference

The user referenced `https://github.com/amll-dev/AMLL-WS-Connector`.

Useful parser behavior from that project:

- YRC line pattern:

```text
[(lineStart),(lineDuration)](wordStart,wordDuration,0)word...
```

- Word pattern:

```text
(wordStart,wordDuration,0)wordText
```

- LRC timestamps should be converted from `[mm:ss.xxx]` to milliseconds.
- Translation and romanization can be merged by matching line order.

## Build / Verification Notes

Known passing checks from the current work:

```powershell
cargo check --manifest-path packages/player/src-tauri/Cargo.toml --bin amll-player-wallpaper-bridge
pnpm build:wallpaper
```

Run these again after changing bridge or wallpaper code.

If only this handoff document changes, no build is required.

## Low-Frequency Background Animation

The wallpaper supports a subtle ambient background animation (slow-moving radial gradients) to add visual depth without distracting from lyrics.

- Controlled via `wallpaperLowFreqBgAnimAtom` (default: `true`).
- Toggled in Wallpaper Engine properties as "低频背景动效 / Low-freq background animation".
- Wallpaper Engine bool values are normalized from boolean, number, and string forms before updating atoms.
- The AMLL background renderer stays animated; this switch must not enable `lyricBackgroundStaticModeAtom`.
- When disabled, bridge audio data and Wallpaper Engine media fallback keep updating `fftDataAtom`, but force `lowFreqVolumeAtom` to `0` so only the low-frequency background reaction is removed.
- The wallpaper stage `::before` ambient drift animation is always enabled and is not tied to this switch.

## Known Pitfalls

- Do not restore the old application-wallpaper/Tauri-window approach. It caused hidden windows, focus problems, editor hangs, black screen, and process lifetime issues in Wallpaper Engine.
- Do not re-add bridge shortcut buttons in the web UI. The user requested all bridge shortcuts removed from the wallpaper page.
- Do not hard-code the user's Wallpaper Engine project directory.
- Do not hide all player controls globally. Only AirPlay/cast, playlist, more/menu, and top close are intentionally hidden.
- Be careful with generated files under `dist-wallpaper-engine`; they change hash names after every build.
- If the bridge executable is running while building, the build script may skip replacing the locked exe and update the rest in place.

## Current Dirty Worktree Context

The worktree intentionally has many Wallpaper Engine-related changes and generated files. Treat them as current work, not unrelated cleanup.

Especially do not revert:

- `packages/player/src-tauri/src/wallpaper_bridge.rs`
- `packages/player/src/WallpaperApp.tsx`
- `packages/player/src/components/Wallpaper*`
- `packages/player/src/states/wallpaperAtoms.ts`
- `packages/player/scripts/build-wallpaper-engine.mjs`
- `packages/player/dist-wallpaper-engine/AMLL Player Wallpaper/*`
