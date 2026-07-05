import { atom } from "jotai";
import type { LyricLine } from "@applemusic-like-lyrics/core";

export type WallpaperBuiltinLyricSource = "ttml" | "qq" | "netease";
export type WallpaperExternalLyricSource = {
	desc: string;
	id: string;
	name: string;
	type: "lrc" | "ttml";
	url: string;
};
export type WallpaperLyricSource =
	| WallpaperBuiltinLyricSource
	| `external:${string}`;
export type WallpaperLyricSourceStatus =
	| "idle"
	| "searching"
	| "found"
	| "not_found"
	| "error";

export const WALLPAPER_BUILTIN_DEFAULT_COVER = "./default-cover.png";
export const WALLPAPER_DEFAULT_SONG_NAME = "Waiting for AMLL bridge...";
export const WALLPAPER_DEFAULT_LYRIC_SOURCE_PRIORITY: WallpaperBuiltinLyricSource[] =
	["ttml", "qq", "netease"];
export const WALLPAPER_BUILTIN_LYRIC_SOURCES: WallpaperBuiltinLyricSource[] = [
	"ttml",
	"qq",
	"netease",
];
export const WALLPAPER_WEB_LYRIC_SOURCE_PRIORITY_STORAGE_KEY =
	"amll-player-wallpaper.lyric-source-priority";
export const WALLPAPER_WEB_LYRIC_SOURCE_ORDER_STORAGE_KEY =
	"amll-player-wallpaper.lyric-source-order";
export const WALLPAPER_WEB_EXTERNAL_LYRIC_SOURCES_STORAGE_KEY =
	"amll-player-wallpaper.external-lyric-sources";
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
export const wallpaperShowTranslatedLyricsAtom = atom(true);
export const wallpaperLyricSourcePriorityAtom = atom<WallpaperLyricSource[]>([
	...WALLPAPER_DEFAULT_LYRIC_SOURCE_PRIORITY,
]);
export const wallpaperLyricSourceOrderAtom = atom<WallpaperLyricSource[]>([
	...WALLPAPER_DEFAULT_LYRIC_SOURCE_PRIORITY,
]);
export const wallpaperExternalLyricSourcesAtom = atom<
	WallpaperExternalLyricSource[]
>([]);
export const wallpaperLyricSourceStatusAtom = atom<
	Record<string, WallpaperLyricSourceStatus>
>({});
export const wallpaperLowFreqBgAnimAtom = atom(true);
export const wallpaperRawLyricLinesAtom = atom<LyricLine[]>([]);
