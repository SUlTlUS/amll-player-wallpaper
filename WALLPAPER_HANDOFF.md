# Wallpaper Engine Handoff

Last updated: 2026-05-11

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
- `WallpaperTtmlDbLyricContext`: when AMLL is disconnected, tries AMLL TTML DB lyrics first, then falls back to direct NetEase web lyrics.
- `WallpaperLyricOffsetContext`: applies the Wallpaper Engine lyric playback offset before writing to `musicLyricLinesAtom`.
- `WallpaperEngineSettings`: reads Wallpaper Engine user properties.
- `WallpaperBridgeNotice`: shows bridge / fallback status text.
- `WallpaperDefaultCoverPicker`: lets the user choose a default cover directly in the wallpaper UI.
- `WallpaperPortraitLyricControl`: keeps the lyric toggle visible in portrait layout.

## Wallpaper Engine Settings

Current generated `project.json` properties include:

- Theme color
- Show bridge notice
- Bridge startup hint
- Bridge operation guide
- Custom default song name
- Hide playback controls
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
- The custom default cover picker is hidden until the mouse moves near it.
- The separate default-cover display layer was removed.
- Bridge shortcuts were removed from the web wallpaper UI.
- Bridge prompt can be enabled/disabled in Wallpaper Engine settings and defaults to enabled.

## Bridge / SMTC Notes

Wallpaper Engine web APIs can read system media information, timeline, playback state, thumbnail, and audio data. They are currently used for display fallback.

For media controls, the bridge uses Windows `GlobalSystemMediaTransportControlsSessionManager` when no AMLL client is connected. Current control coverage:

- Play / pause
- Previous / next
- Seek
- Shuffle
- Repeat

Volume control is not implemented through SMTC because the Windows SMTC API does not expose a reliable global volume setter for the active media session.

## Lyrics

Current lyric priority:

1. AMLL bridge data when AMLL is connected.
2. AMLL TTML DB lookup when AMLL is disconnected and Wallpaper Engine media fallback has a title.
3. Direct NetEase Cloud Music legacy web API lookup when TTML DB has no match or fails.
4. Empty/default display when no lyric source is available.

AMLL TTML DB source:

```text
https://amlldb.bikonoo.com/api/search-lyrics
https://amlldb.bikonoo.com/raw-lyrics/{file}
```

The TTML DB source was added because it supports direct browser access and works without the bridge.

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
- When direct NetEase fails, the wallpaper should keep working and simply show no NetEase lyrics.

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
