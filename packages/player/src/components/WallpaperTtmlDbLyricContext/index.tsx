import { parseLrc, parseTTML } from "@applemusic-like-lyrics/lyric";
import {
	musicArtistsAtom,
	musicDurationAtom,
	musicNameAtom,
} from "@applemusic-like-lyrics/react-full";
import { useAtomValue, useStore } from "jotai";
import { type FC, useEffect } from "react";
import {
	wallpaperAmllConnectedAtom,
	wallpaperMediaFallbackActiveAtom,
	wallpaperRawLyricLinesAtom,
} from "../../states/wallpaperAtoms.ts";

type ParsedLyricLine = ReturnType<typeof parseTTML>["lines"][number];

type SearchResult = {
	album?: unknown;
	albums?: unknown;
	artist?: unknown;
	artists?: unknown;
	file?: unknown;
	id?: unknown;
	score?: unknown;
	title?: unknown;
	titles?: unknown;
};

type NeteaseSong = {
	alia?: unknown;
	alias?: unknown;
	ar?: unknown;
	artists?: unknown;
	duration?: unknown;
	dt?: unknown;
	id?: unknown;
	name?: unknown;
};

type NeteaseSearchResponse = {
	result?: {
		songs?: unknown;
	};
};

type NeteaseLyricResponse = {
	lrc?: {
		lyric?: unknown;
	};
	tlyric?: {
		lyric?: unknown;
	};
};

const AMLL_TTML_DB_ORIGIN = "https://amlldb.bikonoo.com";
const NETEASE_MUSIC_ORIGIN = "https://music.163.com";
const lyricCache = new Map<string, ParsedLyricLine[] | null>();

function normalizeText(value: string) {
	return value
		.normalize("NFKC")
		.toLowerCase()
		.replace(/[\s"'`‘’“”()[\]{}.,，。!！?？:：;；/\\_-]+/g, "");
}

function readString(value: unknown) {
	return typeof value === "string" ? value.trim() : "";
}

function readStringList(value: unknown) {
	if (Array.isArray(value)) {
		return value.map(readString).filter(Boolean);
	}

	const text = readString(value);
	return text ? [text] : [];
}

function readObject(value: unknown): Record<string, unknown> | undefined {
	if (value && typeof value === "object" && !Array.isArray(value)) {
		return value as Record<string, unknown>;
	}
	return undefined;
}

function readNumber(value: unknown) {
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function getFileName(result: SearchResult) {
	const file = readString(result.file) || readString(result.id);
	return file.endsWith(".ttml") ? file : "";
}

function buildSearchBodies(title: string, artists: string[]) {
	const artistText = artists.join(" ");
	const titleVariants = new Set([
		title,
		title.replace(/\s*\([^)]*\)\s*$/g, "").trim(),
		title.replace(/\s*\[[^\]]*]\s*$/g, "").trim(),
	]);

	const bodies: Array<{ query: string; type: "all" | "title" }> = [];
	for (const titleVariant of titleVariants) {
		if (titleVariant) {
			bodies.push({ query: titleVariant, type: "title" });
		}
	}

	if (artistText) {
		bodies.push({ query: `${title} ${artistText}`, type: "all" });
	}

	return bodies;
}

function scoreResult(result: SearchResult, title: string, artists: string[]) {
	const normalizedTitle = normalizeText(title);
	const normalizedArtists = artists.map(normalizeText).filter(Boolean);
	const titleCandidates = [
		readString(result.title),
		...readStringList(result.titles),
	].map(normalizeText);
	const artistCandidates = [
		readString(result.artist),
		...readStringList(result.artists),
	].map(normalizeText);

	let score = typeof result.score === "number" ? result.score : 0;

	if (titleCandidates.some((candidate) => candidate === normalizedTitle)) {
		score += 800;
	} else if (
		titleCandidates.some(
			(candidate) =>
				candidate.includes(normalizedTitle) || normalizedTitle.includes(candidate),
		)
	) {
		score += 260;
	}

	if (
		normalizedArtists.length > 0 &&
		artistCandidates.some((candidate) =>
			normalizedArtists.some(
				(artist) => candidate.includes(artist) || artist.includes(candidate),
			),
		)
	) {
		score += 360;
	}

	if (getFileName(result)) {
		score += 100;
	}

	return score;
}

async function searchLyrics(
	title: string,
	artists: string[],
	signal: AbortSignal,
) {
	const resultMap = new Map<string, SearchResult>();

	for (const body of buildSearchBodies(title, artists)) {
		const response = await fetch(`${AMLL_TTML_DB_ORIGIN}/api/search-lyrics`, {
			body: JSON.stringify(body),
			headers: {
				"Content-Type": "application/json",
			},
			method: "POST",
			signal,
		});

		if (!response.ok) {
			continue;
		}

		const results = (await response.json()) as unknown;
		if (!Array.isArray(results)) {
			continue;
		}

		for (const result of results) {
			if (!result || typeof result !== "object") {
				continue;
			}
			const searchResult = result as SearchResult;
			const file = getFileName(searchResult);
			if (file && !resultMap.has(file)) {
				resultMap.set(file, searchResult);
			}
		}
	}

	return [...resultMap.values()].sort(
		(a, b) => scoreResult(b, title, artists) - scoreResult(a, title, artists),
	);
}

async function fetchTtmlLyrics(
	title: string,
	artists: string[],
	signal: AbortSignal,
) {
	const results = await searchLyrics(title, artists, signal);

	for (const result of results) {
		const file = getFileName(result);
		if (!file) {
			continue;
		}

		const response = await fetch(
			`${AMLL_TTML_DB_ORIGIN}/raw-lyrics/${encodeURIComponent(file)}`,
			{ signal },
		);
		if (!response.ok) {
			continue;
		}

		let lines: ParsedLyricLine[] = [];
		try {
			const text = await response.text();
			lines = parseTTML(text).lines.map((line) => ({
				...line,
				words: line.words.map((word) => ({ ...word, obscene: false })),
			}));
		} catch (err) {
			console.warn("Failed to parse AMLL TTML DB lyric", file, err);
			continue;
		}

		if (lines.length > 0) {
			return lines;
		}
	}

	return null;
}

function getNeteaseSongId(song: NeteaseSong) {
	const id = song.id;
	if (typeof id === "number" && Number.isFinite(id)) {
		return String(id);
	}
	return readString(id);
}

function getNeteaseSongArtists(song: NeteaseSong) {
	const candidates = Array.isArray(song.artists)
		? song.artists
		: Array.isArray(song.ar)
			? song.ar
			: [];

	return candidates
		.map((artist) => readString(readObject(artist)?.name) || readString(artist))
		.filter(Boolean);
}

function getNeteaseSongDuration(song: NeteaseSong) {
	return readNumber(song.duration) || readNumber(song.dt);
}

function buildNeteaseSearchQueries(title: string, artists: string[]) {
	const artistText = artists.join(" ");
	return [
		`${title} ${artistText}`.trim(),
		title,
		title.replace(/\s*\([^)]*\)\s*$/g, "").trim(),
		title.replace(/\s*\[[^\]]*]\s*$/g, "").trim(),
	].filter((query, index, queries) => query && queries.indexOf(query) === index);
}

function scoreNeteaseSong(
	song: NeteaseSong,
	title: string,
	artists: string[],
	duration: number,
) {
	const normalizedTitle = normalizeText(title);
	const normalizedArtists = artists.map(normalizeText).filter(Boolean);
	const songTitle = normalizeText(readString(song.name));
	const songAliases = readStringList(song.alias ?? song.alia).map(normalizeText);
	const songArtists = getNeteaseSongArtists(song).map(normalizeText);
	const songDuration = getNeteaseSongDuration(song);
	let score = 0;

	if (songTitle === normalizedTitle) {
		score += 900;
	} else if (
		songTitle.includes(normalizedTitle) ||
		normalizedTitle.includes(songTitle)
	) {
		score += 300;
	}

	if (
		songAliases.some(
			(alias) => alias === normalizedTitle || alias.includes(normalizedTitle),
		)
	) {
		score += 160;
	}

	if (
		normalizedArtists.length > 0 &&
		songArtists.some((candidate) =>
			normalizedArtists.some(
				(artist) => candidate.includes(artist) || artist.includes(candidate),
			),
		)
	) {
		score += 360;
	}

	if (duration > 0 && songDuration > 0) {
		const diff = Math.abs(songDuration - duration);
		if (diff <= 1000) {
			score += 180;
		} else if (diff <= 3000) {
			score += 90;
		} else if (diff <= 8000) {
			score += 30;
		}
	}

	if (getNeteaseSongId(song)) {
		score += 20;
	}

	return score;
}

async function searchNeteaseSongs(
	title: string,
	artists: string[],
	duration: number,
	signal: AbortSignal,
) {
	const resultMap = new Map<string, NeteaseSong>();

	for (const query of buildNeteaseSearchQueries(title, artists)) {
		const url = new URL("/api/search/get/", NETEASE_MUSIC_ORIGIN);
		url.searchParams.set("s", query);
		url.searchParams.set("type", "1");
		url.searchParams.set("limit", "10");
		url.searchParams.set("offset", "0");

		const response = await fetch(url, {
			credentials: "omit",
			signal,
		});

		if (!response.ok) {
			continue;
		}

		const data = (await response.json()) as NeteaseSearchResponse;
		const songs = data.result?.songs;
		if (!Array.isArray(songs)) {
			continue;
		}

		for (const song of songs) {
			if (!song || typeof song !== "object") {
				continue;
			}
			const neteaseSong = song as NeteaseSong;
			const id = getNeteaseSongId(neteaseSong);
			if (id && !resultMap.has(id)) {
				resultMap.set(id, neteaseSong);
			}
		}
	}

	return [...resultMap.values()].sort(
		(a, b) =>
			scoreNeteaseSong(b, title, artists, duration) -
			scoreNeteaseSong(a, title, artists, duration),
	);
}

function pairSubLyric(
	line: ParsedLyricLine,
	lines: ParsedLyricLine[],
	key: "translatedLyric" | "romanLyric",
) {
	const lineText = line.words
		.map((word) => word.word)
		.join("")
		.trim();
	if (!lineText || line.words.length === 0) {
		return;
	}

	let nearestLine: ParsedLyricLine | undefined;
	for (const mainLine of lines) {
		const mainText = mainLine.words
			.map((word) => word.word)
			.join("")
			.trim();
		if (!mainText) {
			continue;
		}

		if (mainLine.startTime === line.startTime) {
			nearestLine = mainLine;
			break;
		}

		if (
			!nearestLine ||
			Math.abs(nearestLine.startTime - line.startTime) >
				Math.abs(mainLine.startTime - line.startTime)
		) {
			nearestLine = mainLine;
		}
	}

	if (nearestLine) {
		nearestLine[key] = nearestLine[key] ? `${nearestLine[key]}${lineText}` : lineText;
	}
}

function toCompatibleLyricLines(lines: ParsedLyricLine[]) {
	return lines.map((line) => ({
		...line,
		words: line.words.map((word) => ({ ...word, obscene: false })),
	}));
}

function parseNeteaseLrcLyrics(lyric: string, translatedLyric: string) {
	const lines = toCompatibleLyricLines(parseLrc(lyric));

	if (translatedLyric) {
		for (const line of parseLrc(translatedLyric)) {
			pairSubLyric(line, lines, "translatedLyric");
		}
	}

	return lines.filter(
		(line) =>
			line.words
				.map((word) => word.word)
				.join("")
				.trim().length > 0,
	);
}

async function fetchNeteaseDirectLyrics(
	title: string,
	artists: string[],
	duration: number,
	signal: AbortSignal,
) {
	const songs = await searchNeteaseSongs(title, artists, duration, signal);

	for (const song of songs) {
		const id = getNeteaseSongId(song);
		if (!id) {
			continue;
		}

		const url = new URL("/api/song/lyric", NETEASE_MUSIC_ORIGIN);
		url.searchParams.set("os", "pc");
		url.searchParams.set("id", id);
		url.searchParams.set("lv", "-1");
		url.searchParams.set("tv", "-1");

		const response = await fetch(url, {
			credentials: "omit",
			signal,
		});

		if (!response.ok) {
			continue;
		}

		const data = (await response.json()) as NeteaseLyricResponse;
		const lyric = readString(data.lrc?.lyric);
		const translatedLyric = readString(data.tlyric?.lyric);
		if (!lyric) {
			continue;
		}

		const lines = parseNeteaseLrcLyrics(lyric, translatedLyric);
		if (lines.length > 0) {
			console.info("Using direct NetEase lyrics", {
				id,
				name: readString(song.name),
			});
			return lines;
		}
	}

	return null;
}

async function fetchFallbackLyrics(
	title: string,
	artists: string[],
	duration: number,
	signal: AbortSignal,
) {
	try {
		const ttmlLines = await fetchTtmlLyrics(title, artists, signal);
		if (ttmlLines && ttmlLines.length > 0) {
			return ttmlLines;
		}
	} catch (err) {
		if (signal.aborted) throw err;
		console.warn("Failed to fetch AMLL TTML DB lyrics", err);
	}

	try {
		return await fetchNeteaseDirectLyrics(title, artists, duration, signal);
	} catch (err) {
		if (signal.aborted) throw err;
		console.warn("Failed to fetch direct NetEase lyrics", err);
	}

	return null;
}

export const WallpaperTtmlDbLyricContext: FC = () => {
	const amllConnected = useAtomValue(wallpaperAmllConnectedAtom);
	const fallbackActive = useAtomValue(wallpaperMediaFallbackActiveAtom);
	const musicName = useAtomValue(musicNameAtom);
	const musicArtists = useAtomValue(musicArtistsAtom);
	const musicDuration = useAtomValue(musicDurationAtom);
	const store = useStore();
	const artistNames = musicArtists
		.map((artist) => artist.name.trim())
		.filter(Boolean);
	const title = musicName.trim();
	const artistKey = artistNames.join(" / ");
	const cacheKey = `${normalizeText(title)}|${artistNames.map(normalizeText).join(",")}|${musicDuration}`;

	useEffect(() => {
		if (amllConnected || !fallbackActive || !title) {
			return;
		}

		const controller = new AbortController();
		const cachedLines = lyricCache.get(cacheKey);
		store.set(wallpaperRawLyricLinesAtom, cachedLines ?? []);

		if (cachedLines !== undefined) {
			return;
		}

		const timer = setTimeout(() => {
			void fetchFallbackLyrics(
				title,
				artistNames,
				musicDuration,
				controller.signal,
			)
				.then((lines) => {
					if (controller.signal.aborted) return;
					lyricCache.set(cacheKey, lines);
					store.set(wallpaperRawLyricLinesAtom, lines ?? []);
				})
				.catch((err) => {
					if (controller.signal.aborted) return;
					console.warn("Failed to fetch AMLL TTML DB lyrics", err);
					lyricCache.set(cacheKey, null);
					store.set(wallpaperRawLyricLinesAtom, []);
				});
		}, 500);

		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	}, [amllConnected, artistKey, cacheKey, fallbackActive, store, title]);

	return null;
};
