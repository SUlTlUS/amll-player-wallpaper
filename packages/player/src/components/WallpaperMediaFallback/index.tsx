import {
	fftDataAtom,
	isShuffleActiveAtom,
	lowFreqVolumeAtom,
	musicAlbumNameAtom,
	musicArtistsAtom,
	musicCoverAtom,
	musicCoverIsVideoAtom,
	musicDurationAtom,
	musicIdAtom,
	musicNameAtom,
	musicPlayingAtom,
	musicPlayingPositionAtom,
	musicVolumeAtom,
	RepeatMode,
	repeatModeAtom,
} from "@applemusic-like-lyrics/react-full";
import { useAtomValue, useStore } from "jotai";
import { type FC, useEffect, useRef } from "react";
import {
	wallpaperAmllConnectedAtom,
	wallpaperCustomSongNameAtom,
	wallpaperDefaultCoverAtom,
	wallpaperLowFreqBgAnimAtom,
	wallpaperMediaFallbackActiveAtom,
	wallpaperRawLyricLinesAtom,
} from "../../states/wallpaperAtoms.ts";

type WallpaperMediaPropertiesEvent = {
	albumArtist?: unknown;
	albumTitle?: unknown;
	artist?: unknown;
	subTitle?: unknown;
	title?: unknown;
};

type WallpaperMediaThumbnailEvent =
	| string
	| {
			image?: unknown;
			src?: unknown;
			thumbnail?: unknown;
			url?: unknown;
	  };

type WallpaperMediaPlaybackEvent =
	| number
	| string
	| {
			state?: unknown;
	  };

type WallpaperMediaTimelineEvent = {
	duration?: unknown;
	position?: unknown;
};

type WallpaperMediaStatusEvent =
	| boolean
	| {
			enabled?: unknown;
	  };

type WallpaperMediaIntegration = {
	PLAYBACK_PAUSED?: unknown;
	PLAYBACK_PLAYING?: unknown;
	PLAYBACK_STOPPED?: unknown;
	playback?: {
		PAUSED?: unknown;
		PLAYING?: unknown;
		STOPPED?: unknown;
	};
};

type WallpaperMediaHandlers = {
	audio?: (event: number[]) => void;
	playback?: (event: WallpaperMediaPlaybackEvent) => void;
	properties?: (event: WallpaperMediaPropertiesEvent) => void;
	status?: (event: WallpaperMediaStatusEvent) => void;
	thumbnail?: (event: WallpaperMediaThumbnailEvent) => void;
	timeline?: (event: WallpaperMediaTimelineEvent) => void;
};

type WallpaperMediaEventCache = {
	audio?: number[];
	playback?: WallpaperMediaPlaybackEvent;
	properties?: WallpaperMediaPropertiesEvent;
	status?: WallpaperMediaStatusEvent;
	thumbnail?: WallpaperMediaThumbnailEvent;
	timeline?: WallpaperMediaTimelineEvent;
};

type FallbackState = {
	enabled: boolean;
	mediaKey: string;
	playback?: WallpaperMediaPlaybackEvent;
	properties?: WallpaperMediaPropertiesEvent;
	thumbnail?: WallpaperMediaThumbnailEvent;
	timeline?: WallpaperMediaTimelineEvent;
	timelinePositionMs: number;
	timelineTimestamp: number;
};

declare global {
	interface Window {
		wallpaperMediaIntegration?: WallpaperMediaIntegration;
		wallpaperRegisterAudioListener?: (
			listener: (event: number[]) => void,
		) => void;
		wallpaperRegisterMediaPlaybackListener?: (
			listener: (event: WallpaperMediaPlaybackEvent) => void,
		) => void;
		wallpaperRegisterMediaPropertiesListener?: (
			listener: (event: WallpaperMediaPropertiesEvent) => void,
		) => void;
		wallpaperRegisterMediaStatusListener?: (
			listener: (event: WallpaperMediaStatusEvent) => void,
		) => void;
		wallpaperRegisterMediaThumbnailListener?: (
			listener: (event: WallpaperMediaThumbnailEvent) => void,
		) => void;
		wallpaperRegisterMediaTimelineListener?: (
			listener: (event: WallpaperMediaTimelineEvent) => void,
		) => void;
	}
}

const ZERO_FFT_DATA = Array.from({ length: 64 }, () => 0);
const LOW_FREQ_BACKGROUND_THRESHOLD = 0.28;
const LOW_FREQ_BACKGROUND_GAIN = 0.75;
const LOW_FREQ_BACKGROUND_DISABLED_VOLUME = 0;
const TIMELINE_STALE_TOLERANCE_MS = 800;
const DEFAULT_COVER_GRACE_MS = 1500;

function releaseObjectUrl(url: string) {
	if (!url.startsWith("blob:")) return;
	setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function encodePathSegments(path: string) {
	const normalized = path.replace(/\\/g, "/");
	const prefix = normalized.startsWith("/") ? "/" : "";
	const segments = normalized.replace(/^\/+/, "").split("/");
	return (
		prefix +
		segments
			.map((segment, index) => {
				if (index === 0 && /^[a-zA-Z]:$/.test(segment)) {
					return segment;
				}
				return encodeURIComponent(segment);
			})
			.join("/")
	);
}

function normalizeCoverUri(url: string) {
	const raw = url.trim();
	if (!raw) return "";
	const normalized = raw.replace(/\\/g, "/");

	if (/^(blob:|data:|file:|https?:)/i.test(raw)) {
		return raw;
	}

	if (/^[a-zA-Z]:\//.test(normalized) || normalized.startsWith("//")) {
		return `file:///${encodePathSegments(normalized)}`;
	}

	return raw;
}

function preloadImage(url: string) {
	return new Promise<string>((resolve, reject) => {
		const image = new Image();
		let settled = false;
		const fail = () => {
			if (settled) return;
			settled = true;
			reject(new Error(`Failed to load cover image: ${url}`));
		};
		const timeoutId = setTimeout(fail, 5000);

		image.onload = () => {
			if (settled) return;
			settled = true;
			clearTimeout(timeoutId);
			resolve(url);
		};
		image.onerror = () => {
			clearTimeout(timeoutId);
			fail();
		};

		try {
			image.src = url;
		} catch {
			clearTimeout(timeoutId);
			fail();
		}
	});
}

async function resolveCoverUrl(url: string) {
	url = normalizeCoverUri(url);
	if (/^(blob:|data:)/i.test(url)) {
		await preloadImage(url);
		return { objectUrl: "", url };
	}

	try {
		const response = await fetch(url, { credentials: "omit" });
		if (!response.ok) {
			throw new Error(`HTTP ${response.status}`);
		}

		const blob = await response.blob();
		const objectUrl = URL.createObjectURL(blob);
		await preloadImage(objectUrl);
		return { objectUrl, url: objectUrl };
	} catch (err) {
		console.warn("Failed to convert media thumbnail to blob URL", err);
		await preloadImage(url);
		return { objectUrl: "", url };
	}
}

let activeHandlers: WallpaperMediaHandlers | undefined;
const pendingEvents: WallpaperMediaEventCache = {};
const registeredListeners = {
	audio: false,
	playback: false,
	properties: false,
	status: false,
	thumbnail: false,
	timeline: false,
};

function dispatchWallpaperMediaEvent<T extends keyof WallpaperMediaHandlers>(
	type: T,
	event: Parameters<NonNullable<WallpaperMediaHandlers[T]>>[0],
) {
	pendingEvents[type] = event as WallpaperMediaEventCache[T];
	(activeHandlers?.[type] as ((value: typeof event) => void) | undefined)?.(
		event,
	);
}

function tryRegisterWallpaperMediaListeners() {
	if (typeof window === "undefined") return;

	if (
		!registeredListeners.properties &&
		typeof window.wallpaperRegisterMediaPropertiesListener === "function"
	) {
		registeredListeners.properties = true;
		window.wallpaperRegisterMediaPropertiesListener((event) =>
			dispatchWallpaperMediaEvent("properties", event),
		);
	}

	if (
		!registeredListeners.thumbnail &&
		typeof window.wallpaperRegisterMediaThumbnailListener === "function"
	) {
		registeredListeners.thumbnail = true;
		window.wallpaperRegisterMediaThumbnailListener((event) =>
			dispatchWallpaperMediaEvent("thumbnail", event),
		);
	}

	if (
		!registeredListeners.playback &&
		typeof window.wallpaperRegisterMediaPlaybackListener === "function"
	) {
		registeredListeners.playback = true;
		window.wallpaperRegisterMediaPlaybackListener((event) =>
			dispatchWallpaperMediaEvent("playback", event),
		);
	}

	if (
		!registeredListeners.timeline &&
		typeof window.wallpaperRegisterMediaTimelineListener === "function"
	) {
		registeredListeners.timeline = true;
		window.wallpaperRegisterMediaTimelineListener((event) =>
			dispatchWallpaperMediaEvent("timeline", event),
		);
	}

	if (
		!registeredListeners.status &&
		typeof window.wallpaperRegisterMediaStatusListener === "function"
	) {
		registeredListeners.status = true;
		window.wallpaperRegisterMediaStatusListener((event) =>
			dispatchWallpaperMediaEvent("status", event),
		);
	}

	if (
		!registeredListeners.audio &&
		typeof window.wallpaperRegisterAudioListener === "function"
	) {
		registeredListeners.audio = true;
		window.wallpaperRegisterAudioListener((event) =>
			dispatchWallpaperMediaEvent("audio", event),
		);
	}
}

tryRegisterWallpaperMediaListeners();

function readString(value: unknown) {
	return typeof value === "string" ? value.trim() : "";
}

function readNumber(value: unknown) {
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function secondsToMs(value: unknown) {
	return Math.max(0, Math.round(readNumber(value) * 1000));
}

function getPlaybackState(event: WallpaperMediaPlaybackEvent | undefined) {
	if (!event || typeof event !== "object") return event;
	return event.state;
}

function getPlaybackConstant(name: "PLAYING" | "PAUSED" | "STOPPED"): unknown {
	if (typeof window === "undefined") return undefined;

	const integration = window.wallpaperMediaIntegration;
	const rootConstants = integration as Record<string, unknown> | undefined;
	return rootConstants?.[`PLAYBACK_${name}`] ?? integration?.playback?.[name];
}

function isPlaybackState(
	event: WallpaperMediaPlaybackEvent | undefined,
	name: "PLAYING" | "PAUSED" | "STOPPED",
) {
	const state = getPlaybackState(event);
	const constant = getPlaybackConstant(name);

	if (constant !== undefined) {
		return state === constant;
	}

	if (typeof state === "string") {
		return state.toLowerCase() === name.toLowerCase();
	}

	if (typeof state === "number") {
		if (name === "STOPPED") return state === 0;
		if (name === "PLAYING") return state === 1;
		if (name === "PAUSED") return state === 2;
	}

	return false;
}

function getThumbnailValue(event: WallpaperMediaThumbnailEvent | undefined) {
	if (typeof event === "string") return event.trim();
	if (!event || typeof event !== "object") return "";

	return (
		readString(event.thumbnail) ||
		readString(event.image) ||
		readString(event.src) ||
		readString(event.url)
	);
}

function getMediaPropertiesKey(
	event: WallpaperMediaPropertiesEvent | undefined,
) {
	if (!event) return "";
	return [
		readString(event.title),
		readString(event.artist) || readString(event.albumArtist),
		readString(event.albumTitle),
	].join("\u0000");
}

function normalizeThumbnail(value: string) {
	if (!value) return "";

	if (
		/^(blob:|data:|file:|https?:)/i.test(value) ||
		value.startsWith("./") ||
		value.startsWith("/") ||
		value.startsWith("../")
	) {
		return value;
	}

	return `data:image/png;base64,${value}`;
}

function splitArtists(value: string) {
	return value
		.split(/\s*(?:;|,|&)\s*/g)
		.map((artist) => artist.trim())
		.filter(Boolean)
		.map((artist, index) => ({
			id: `wallpaper-media-artist-${index}`,
			name: artist,
		}));
}

function clampPosition(positionMs: number, durationMs: number) {
	if (durationMs > 0) {
		return Math.min(positionMs, durationMs);
	}
	return positionMs;
}

function normalizeAudioBins(event: number[]) {
	const bins = event.slice(0, 64).map((value) => {
		if (!Number.isFinite(value)) return 0;
		const normalized = value <= 1 ? value * 255 : value;
		return Math.max(0, Math.min(255, normalized));
	});

	while (bins.length < 64) {
		bins.push(0);
	}

	return bins;
}

function calculateLowFreqVolume(bins: number[]) {
	const value = ((bins[0] || 0) + (bins[1] || 0)) / 510;
	if (value <= LOW_FREQ_BACKGROUND_THRESHOLD) {
		return 0;
	}

	const normalized =
		(value - LOW_FREQ_BACKGROUND_THRESHOLD) /
		(1 - LOW_FREQ_BACKGROUND_THRESHOLD);
	return Math.max(
		0,
		Math.min(1, normalized * normalized * LOW_FREQ_BACKGROUND_GAIN),
	);
}

export const WallpaperMediaFallback: FC = () => {
	const amllConnected = useAtomValue(wallpaperAmllConnectedAtom);
	const defaultCover = useAtomValue(wallpaperDefaultCoverAtom);
	const customSongName = useAtomValue(wallpaperCustomSongNameAtom);
	const lowFreqBgAnim = useAtomValue(wallpaperLowFreqBgAnimAtom);
	const store = useStore();
	const amllConnectedRef = useRef(false);
	const defaultCoverRef = useRef(defaultCover);
	const customSongNameRef = useRef(customSongName);
	const lowFreqBgAnimRef = useRef(lowFreqBgAnim);
	const fallbackActiveRef = useRef(false);
	const hasMediaCoverRef = useRef(false);
	const coverObjectUrlRef = useRef("");
	const coverRequestIdRef = useRef(0);
	const coverSourceRef = useRef("");
	const defaultCoverTimerRef = useRef<
		ReturnType<typeof setTimeout> | undefined
	>(undefined);
	const fallbackStateRef = useRef<FallbackState>({
		enabled: true,
		mediaKey: "",
		timelinePositionMs: 0,
		timelineTimestamp: performance.now(),
	});

	useEffect(() => {
		lowFreqBgAnimRef.current = lowFreqBgAnim;
		if (!lowFreqBgAnim) {
			store.set(lowFreqVolumeAtom, LOW_FREQ_BACKGROUND_DISABLED_VOLUME);
		}
	}, [lowFreqBgAnim, store]);

	useEffect(() => {
		defaultCoverRef.current = defaultCover;
		if (
			!amllConnectedRef.current &&
			!fallbackActiveRef.current &&
			!hasMediaCoverRef.current
		) {
			store.set(musicCoverIsVideoAtom, false);
			store.set(musicCoverAtom, defaultCover);
		}
	}, [defaultCover, store]);

	useEffect(() => {
		customSongNameRef.current = customSongName;
		if (!amllConnectedRef.current && !fallbackActiveRef.current) {
			store.set(musicNameAtom, customSongName);
		}
	}, [customSongName, store]);

	useEffect(() => {
		const clearDefaultCoverTimer = () => {
			if (!defaultCoverTimerRef.current) return;
			clearTimeout(defaultCoverTimerRef.current);
			defaultCoverTimerRef.current = undefined;
		};

		const scheduleDefaultCover = (requestId: number) => {
			if (defaultCoverTimerRef.current) return;
			defaultCoverTimerRef.current = setTimeout(() => {
				defaultCoverTimerRef.current = undefined;
				if (
					amllConnectedRef.current ||
					requestId !== coverRequestIdRef.current ||
					hasMediaCoverRef.current ||
					getThumbnailValue(fallbackStateRef.current.thumbnail)
				) {
					return;
				}

				const oldObjectUrl = coverObjectUrlRef.current;
				coverObjectUrlRef.current = "";
				store.set(musicCoverAtom, defaultCoverRef.current);
				releaseObjectUrl(oldObjectUrl);
			}, DEFAULT_COVER_GRACE_MS);
		};

		const resetToDefault = () => {
			clearDefaultCoverTimer();
			const oldObjectUrl = coverObjectUrlRef.current;
			coverObjectUrlRef.current = "";
			fallbackActiveRef.current = false;
			hasMediaCoverRef.current = false;
			coverSourceRef.current = "";
			coverRequestIdRef.current++;
			store.set(wallpaperMediaFallbackActiveAtom, false);
			store.set(musicNameAtom, customSongNameRef.current);
			store.set(musicAlbumNameAtom, "");
			store.set(musicCoverIsVideoAtom, false);
			store.set(musicCoverAtom, defaultCoverRef.current);
			store.set(musicArtistsAtom, []);
			store.set(musicIdAtom, "");
			store.set(musicDurationAtom, 0);
			store.set(musicPlayingPositionAtom, 0);
			store.set(musicPlayingAtom, false);
			store.set(wallpaperRawLyricLinesAtom, []);
			store.set(musicVolumeAtom, 1);
			store.set(isShuffleActiveAtom, false);
			store.set(repeatModeAtom, RepeatMode.Off);
			store.set(lowFreqVolumeAtom, LOW_FREQ_BACKGROUND_DISABLED_VOLUME);
			releaseObjectUrl(oldObjectUrl);
		};

		const getCurrentPosition = () => {
			const state = fallbackStateRef.current;
			const durationMs = secondsToMs(state.timeline?.duration);
			const basePositionMs = clampPosition(
				state.timelinePositionMs,
				durationMs,
			);

			if (!isPlaybackState(state.playback, "PLAYING")) {
				return basePositionMs;
			}

			return clampPosition(
				basePositionMs + (performance.now() - state.timelineTimestamp),
				durationMs,
			);
		};

		const applyFallback = () => {
			if (amllConnectedRef.current) {
				return;
			}

			const state = fallbackStateRef.current;
			const playbackStopped = isPlaybackState(state.playback, "STOPPED");
			const title = readString(state.properties?.title);
			const artist =
				readString(state.properties?.artist) ||
				readString(state.properties?.albumArtist);
			const albumTitle = readString(state.properties?.albumTitle);
			const thumbnailValue = getThumbnailValue(state.thumbnail);
			const normalizedThumbnail = normalizeThumbnail(thumbnailValue);
			const durationMs = secondsToMs(state.timeline?.duration);
			const hasMedia =
				state.enabled &&
				!playbackStopped &&
				Boolean(title || artist || albumTitle || thumbnailValue || durationMs);

			if (!hasMedia) {
				resetToDefault();
				return;
			}

			fallbackActiveRef.current = true;
			store.set(wallpaperMediaFallbackActiveAtom, true);
			store.set(
				musicIdAtom,
				`wallpaper-media:${title}:${artist}:${albumTitle}`,
			);
			store.set(musicNameAtom, title || customSongNameRef.current);
			store.set(musicAlbumNameAtom, albumTitle);
			store.set(musicArtistsAtom, splitArtists(artist));
			store.set(musicDurationAtom, durationMs);
			store.set(musicPlayingPositionAtom, getCurrentPosition() | 0);
			store.set(musicPlayingAtom, isPlaybackState(state.playback, "PLAYING"));
			store.set(musicCoverIsVideoAtom, false);
			if (normalizedThumbnail) {
				clearDefaultCoverTimer();
				if (coverSourceRef.current !== normalizedThumbnail) {
					const requestId = ++coverRequestIdRef.current;
					coverSourceRef.current = normalizedThumbnail;
					void resolveCoverUrl(normalizedThumbnail)
						.then(({ objectUrl, url }) => {
							if (
								amllConnectedRef.current ||
								requestId !== coverRequestIdRef.current
							) {
								releaseObjectUrl(objectUrl);
								return;
							}

							const oldObjectUrl = coverObjectUrlRef.current;
							coverObjectUrlRef.current = objectUrl;
							hasMediaCoverRef.current = true;
							clearDefaultCoverTimer();
							store.set(musicCoverAtom, url);
							releaseObjectUrl(oldObjectUrl);
						})
						.catch((err) => {
							if (requestId !== coverRequestIdRef.current) return;
							console.warn("Failed to load media thumbnail", err);
							hasMediaCoverRef.current = false;
							coverSourceRef.current = "";
							scheduleDefaultCover(requestId);
						});
				}
			} else if (!hasMediaCoverRef.current) {
				coverSourceRef.current = "";
				scheduleDefaultCover(coverRequestIdRef.current);
			}
			store.set(musicVolumeAtom, 1);
			store.set(isShuffleActiveAtom, false);
			store.set(repeatModeAtom, RepeatMode.Off);
		};

		const handlers: WallpaperMediaHandlers = {
			properties: (event) => {
				const state = fallbackStateRef.current;
				const mediaKey = getMediaPropertiesKey(event);
				if (mediaKey && mediaKey !== state.mediaKey) {
					state.mediaKey = mediaKey;
					state.thumbnail = undefined;
					hasMediaCoverRef.current = false;
					coverSourceRef.current = "";
					coverRequestIdRef.current++;
					clearDefaultCoverTimer();
				}
				state.properties = event;
				applyFallback();
			},
			thumbnail: (event) => {
				fallbackStateRef.current.thumbnail = event;
				applyFallback();
			},
			playback: (event) => {
				const state = fallbackStateRef.current;
				state.playback = event;
				state.timelineTimestamp = performance.now();
				applyFallback();
			},
			timeline: (event) => {
				const state = fallbackStateRef.current;
				const eventPositionMs = secondsToMs(event.position);
				const currentPosition = getCurrentPosition();
				const positionDelta = eventPositionMs - currentPosition;
				state.timeline = event;
				if (
					positionDelta >= -TIMELINE_STALE_TOLERANCE_MS ||
					Math.abs(positionDelta) > 8000
				) {
					state.timelinePositionMs = eventPositionMs;
				}
				state.timelineTimestamp = performance.now();
				applyFallback();
			},
			status: (event) => {
				fallbackStateRef.current.enabled =
					typeof event === "boolean" ? event : event.enabled !== false;
				applyFallback();
			},
			audio: (event) => {
				if (amllConnectedRef.current) return;
				const bins = normalizeAudioBins(event);
				store.set(fftDataAtom, bins);
				store.set(
					lowFreqVolumeAtom,
					lowFreqBgAnimRef.current
						? calculateLowFreqVolume(bins)
						: LOW_FREQ_BACKGROUND_DISABLED_VOLUME,
				);
			},
		};

		activeHandlers = handlers;
		tryRegisterWallpaperMediaListeners();

		for (const [type, event] of Object.entries(pendingEvents)) {
			(
				handlers[type as keyof WallpaperMediaHandlers] as
					| ((value: typeof event) => void)
					| undefined
			)?.(event);
		}

		applyFallback();

		return () => {
			clearDefaultCoverTimer();
			if (activeHandlers === handlers) {
				activeHandlers = undefined;
			}
			store.set(wallpaperMediaFallbackActiveAtom, false);
			store.set(fftDataAtom, ZERO_FFT_DATA);
			store.set(lowFreqVolumeAtom, 1);
			releaseObjectUrl(coverObjectUrlRef.current);
			coverObjectUrlRef.current = "";
		};
	}, [store]);

	useEffect(() => {
		amllConnectedRef.current = amllConnected;

		if (amllConnectedRef.current) {
			fallbackActiveRef.current = false;
			store.set(wallpaperMediaFallbackActiveAtom, false);
		} else {
			activeHandlers?.properties?.(
				fallbackStateRef.current.properties ??
					({} satisfies WallpaperMediaPropertiesEvent),
			);
		}
	}, [amllConnected, store]);

	useEffect(() => {
		let frameId = 0;

		const updatePosition = () => {
			const state = fallbackStateRef.current;
			if (
				!amllConnectedRef.current &&
				fallbackActiveRef.current &&
				isPlaybackState(state.playback, "PLAYING")
			) {
				const durationMs = secondsToMs(state.timeline?.duration);
				const nextPosition = clampPosition(
					state.timelinePositionMs +
						(performance.now() - state.timelineTimestamp),
					durationMs,
				);
				store.set(musicPlayingPositionAtom, nextPosition | 0);
			}
			frameId = requestAnimationFrame(updatePosition);
		};

		frameId = requestAnimationFrame(updatePosition);
		return () => cancelAnimationFrame(frameId);
	}, [store]);

	return null;
};
