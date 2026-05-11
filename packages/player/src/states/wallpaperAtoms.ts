import { atom } from "jotai";
import type { LyricLine } from "@applemusic-like-lyrics/core";

export const WALLPAPER_BUILTIN_DEFAULT_COVER = "./default-cover.png";
export const WALLPAPER_DEFAULT_SONG_NAME = "Waiting for AMLL bridge...";
export const WALLPAPER_WEB_DEFAULT_COVER_STORAGE_KEY =
	"amll-player-wallpaper.web-default-cover";

export const wallpaperDefaultCoverAtom = atom(WALLPAPER_BUILTIN_DEFAULT_COVER);
export const wallpaperDefaultCoverDisplayAtom = atom(
	WALLPAPER_BUILTIN_DEFAULT_COVER,
);
export const wallpaperCustomSongNameAtom = atom(WALLPAPER_DEFAULT_SONG_NAME);
export const wallpaperHidePlaybackControlsAtom = atom(false);
export const wallpaperShowBridgeNoticeAtom = atom(true);
export const wallpaperMediaFallbackActiveAtom = atom(false);
export const wallpaperAmllConnectedAtom = atom(false);
export const wallpaperLyricOffsetMsAtom = atom(0);
export const wallpaperRawLyricLinesAtom = atom<LyricLine[]>([]);
