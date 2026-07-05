import type { LyricLine } from "@applemusic-like-lyrics/core";
import { musicLyricLinesAtom } from "@applemusic-like-lyrics/react-full";
import { useAtomValue, useSetAtom } from "jotai";
import { type FC, useEffect, useMemo } from "react";
import {
	wallpaperLyricOffsetMsAtom,
	wallpaperRawLyricLinesAtom,
	wallpaperShowTranslatedLyricsAtom,
} from "../../states/wallpaperAtoms.ts";

function offsetTime(value: number, offsetMs: number) {
	return value + offsetMs;
}

function applyLyricOffset(lines: LyricLine[], offsetMs: number) {
	if (offsetMs === 0 || lines.length === 0) {
		return lines;
	}

	return lines.map((line) => {
		const startTime = offsetTime(line.startTime, offsetMs);
		const endTime = Math.max(startTime, offsetTime(line.endTime, offsetMs));

		return {
			...line,
			startTime,
			endTime,
			words: line.words.map((word) => {
				const wordStartTime = offsetTime(word.startTime, offsetMs);
				const wordEndTime = Math.max(
					wordStartTime,
					offsetTime(word.endTime, offsetMs),
				);

				return {
					...word,
					startTime: wordStartTime,
					endTime: wordEndTime,
				};
			}),
		};
	});
}

function applyTranslatedLyricVisibility(
	lines: LyricLine[],
	showTranslatedLyrics: boolean,
) {
	if (showTranslatedLyrics || lines.length === 0) {
		return lines;
	}

	return lines.map((line) => ({
		...line,
		translatedLyric: "",
	}));
}

export const WallpaperLyricOffsetContext: FC = () => {
	const rawLyricLines = useAtomValue(wallpaperRawLyricLinesAtom);
	const lyricOffsetMs = useAtomValue(wallpaperLyricOffsetMsAtom);
	const showTranslatedLyrics = useAtomValue(wallpaperShowTranslatedLyricsAtom);
	const setMusicLyricLines = useSetAtom(musicLyricLinesAtom);
	const lyricLines = useMemo(
		() =>
			applyTranslatedLyricVisibility(
				applyLyricOffset(rawLyricLines, lyricOffsetMs),
				showTranslatedLyrics,
			),
		[lyricOffsetMs, rawLyricLines, showTranslatedLyrics],
	);

	useEffect(() => {
		setMusicLyricLines(lyricLines);
	}, [lyricLines, setMusicLyricLines]);

	return null;
};
