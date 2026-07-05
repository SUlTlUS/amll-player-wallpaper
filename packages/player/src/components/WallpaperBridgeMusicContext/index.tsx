import { FFTPlayer } from "@applemusic-like-lyrics/fft";
import { parseTTML } from "@applemusic-like-lyrics/lyric";
import {
	fftDataAtom,
	fftDataRangeAtom,
	hideLyricViewAtom,
	isShuffleActiveAtom,
	isLyricPageOpenedAtom,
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
	onChangeVolumeAtom,
	onClickControlThumbAtom,
	onCycleRepeatModeAtom,
	onLyricLineClickAtom,
	onPlayOrResumeAtom,
	onRequestNextSongAtom,
	onRequestPrevSongAtom,
	onSeekPositionAtom,
	onToggleShuffleAtom,
	RepeatMode,
	repeatModeAtom,
} from "@applemusic-like-lyrics/react-full";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { type FC, useEffect, useRef } from "react";
import { wsProtocolConnectedAddrsAtom } from "../../states/appAtoms.ts";
import {
	wallpaperAmllConnectedAtom,
	wallpaperCustomSongNameAtom,
	wallpaperDefaultCoverAtom,
	wallpaperLowFreqBgAnimAtom,
	wallpaperLyricOffsetMsAtom,
	wallpaperRawLyricLinesAtom,
} from "../../states/wallpaperAtoms.ts";

interface WSArtist {
	id: string;
	name: string;
}

interface WSLyricWord {
	startTime: number;
	endTime: number;
	word: string;
	romanWord?: string;
}

interface WSLyricLine {
	startTime: number;
	endTime: number;
	words: WSLyricWord[];
	isBG: boolean;
	isDuet: boolean;
	translatedLyric: string;
	romanLyric: string;
}

interface WSMusicInfo {
	musicId: string;
	musicName: string;
	albumId: string;
	albumName: string;
	artists: WSArtist[];
	duration: number;
}

interface WSImageData {
	mimeType?: string | null;
	data: string;
}

type WSAlbumCover =
	| { source: "uri"; url: string }
	| { source: "data"; image: WSImageData };

type WSLyricContent =
	| { format: "structured"; lines: WSLyricLine[] }
	| { format: "ttml"; data: string };

type WSCommand =
	| { command: "pause" }
	| { command: "resume" }
	| { command: "forwardSong" }
	| { command: "backwardSong" }
	| { command: "setVolume"; volume: number }
	| { command: "seekPlayProgress"; progress: number }
	| { command: "setRepeatMode"; mode: RepeatMode }
	| { command: "setShuffleMode"; enabled: boolean };

type WSStateUpdate =
	| ({ update: "setMusic" } & WSMusicInfo)
	| ({ update: "setCover" } & WSAlbumCover)
	| ({ update: "setLyric" } & WSLyricContent)
	| { update: "progress"; progress: number }
	| { update: "volume"; volume: number }
	| { update: "paused" }
	| { update: "resumed" }
	| { update: "audioData"; data: number[] }
	| { update: "modeChanged"; repeat: RepeatMode; shuffle: boolean };

type WSPayload =
	| { type: "initialize" }
	| { type: "ping" }
	| { type: "pong" }
	| { type: "command"; value: WSCommand }
	| { type: "bridgeStatus"; value: { amllConnected: boolean } }
	| { type: "state"; value: WSStateUpdate };

const BRIDGE_URL = "ws://127.0.0.1:11445";
const LOW_FREQ_BACKGROUND_DISABLED_VOLUME = 0;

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

async function resolveCoverUri(url: string) {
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
		console.warn("Failed to convert cover URI to blob URL", err);
		await preloadImage(url);
		return { objectUrl: "", url };
	}
}

async function resolveCoverData(image: WSImageData) {
	if (!image.data) return undefined;

	const binaryString = atob(image.data);
	const bytes = new Uint8Array(binaryString.length);
	for (let i = 0; i < binaryString.length; i++) {
		bytes[i] = binaryString.charCodeAt(i);
	}

	const blob = new Blob([bytes], {
		type: image.mimeType || "image/png",
	});
	const objectUrl = URL.createObjectURL(blob);
	await preloadImage(objectUrl);
	return { objectUrl, url: objectUrl };
}

function getBridgeMusicKey(state: WSMusicInfo) {
	return [
		state.musicId,
		state.musicName,
		state.albumName,
		state.artists.map((artist) => artist.name).join("/"),
	].join("\u0000");
}

export const WallpaperBridgeMusicContext: FC = () => {
	const setConnectedAddrs = useSetAtom(wsProtocolConnectedAddrsAtom);
	const setAmllConnected = useSetAtom(wallpaperAmllConnectedAtom);
	const setIsLyricPageOpened = useSetAtom(isLyricPageOpenedAtom);
	const defaultCover = useAtomValue(wallpaperDefaultCoverAtom);
	const customSongName = useAtomValue(wallpaperCustomSongNameAtom);
	const fftDataRange = useAtomValue(fftDataRangeAtom);
	const lowFreqBgAnim = useAtomValue(wallpaperLowFreqBgAnimAtom);
	const store = useStore();
	const socketRef = useRef<WebSocket | null>(null);
	const fftPlayer = useRef<FFTPlayer | undefined>(undefined);
	const defaultCoverRef = useRef(defaultCover);
	const customSongNameRef = useRef(customSongName);
	const lowFreqBgAnimRef = useRef(lowFreqBgAnim);
	const hasReceivedCoverRef = useRef(false);
	const hasReceivedMusicRef = useRef(false);
	const amllConnectedRef = useRef(false);
	const lastMusicIdRef = useRef("");

	useEffect(() => {
		lowFreqBgAnimRef.current = lowFreqBgAnim;
		if (!lowFreqBgAnim) {
			store.set(lowFreqVolumeAtom, LOW_FREQ_BACKGROUND_DISABLED_VOLUME);
		}
	}, [lowFreqBgAnim, store]);

	useEffect(() => {
		defaultCoverRef.current = defaultCover;
		if (!amllConnectedRef.current && !hasReceivedCoverRef.current) {
			store.set(musicCoverIsVideoAtom, false);
			store.set(musicCoverAtom, defaultCover);
		}
	}, [defaultCover, store]);

	useEffect(() => {
		customSongNameRef.current = customSongName;
		if (!hasReceivedMusicRef.current) {
			store.set(musicNameAtom, customSongName);
		}
	}, [customSongName, store]);

	useEffect(() => {
		let canceled = false;
		let curValue = 1;
		let lastFrameTime = 0;
		const gradient: number[] = [];
		const fft = new FFTPlayer();
		const result = new Float32Array(64);

		fft.setFreqRange(fftDataRange[0], fftDataRange[1]);
		fftPlayer.current = fft;
		store.set(
			fftDataAtom,
			Array.from({ length: 64 }, () => 0),
		);
		store.set(
			lowFreqVolumeAtom,
			lowFreqBgAnimRef.current ? 1 : LOW_FREQ_BACKGROUND_DISABLED_VOLUME,
		);

		const amplitudeToLevel = (amplitude: number) => {
			const normalizedAmplitude = amplitude / 255;
			return 0.5 * Math.log10(normalizedAmplitude + 1);
		};

		const calculateLowFreqVolume = (fftData: ArrayLike<number>) => {
			const windowSize = 10;
			const volume =
				(amplitudeToLevel(fftData[0] || 0) +
					amplitudeToLevel(fftData[1] || 0)) *
				0.5;

			if (gradient.length < windowSize && !gradient.includes(volume)) {
				gradient.push(volume);
				return 0;
			}

			gradient.shift();
			gradient.push(volume);

			const maxInInterval = Math.max(...gradient) ** 2;
			const minInInterval = Math.min(...gradient);
			const difference = maxInInterval - minInInterval;
			return difference > 0.35 ? maxInInterval : minInInterval * 0.5 ** 2;
		};

		const onFFTFrame = (time: number) => {
			if (canceled) return;

			if (amllConnectedRef.current) {
				fft.read(result);
				store.set(fftDataAtom, [...result]);

				const delta = lastFrameTime ? time - lastFrameTime : 16;
				const value = calculateLowFreqVolume(result);
				curValue =
					curValue < value
						? Math.min(value, curValue + (value - curValue) * 0.003 * delta)
						: Math.max(value, curValue + (value - curValue) * 0.003 * delta);

				store.set(
					lowFreqVolumeAtom,
					lowFreqBgAnimRef.current
						? Number.isNaN(curValue)
							? 1
							: curValue
						: LOW_FREQ_BACKGROUND_DISABLED_VOLUME,
				);
				lastFrameTime = time;
			} else {
				lastFrameTime = time;
			}
			requestAnimationFrame(onFFTFrame);
		};

		requestAnimationFrame(onFFTFrame);

		return () => {
			canceled = true;
			fftPlayer.current?.free();
			fftPlayer.current = undefined;
			store.set(
				fftDataAtom,
				Array.from({ length: 64 }, () => 0),
			);
			store.set(lowFreqVolumeAtom, 1);
		};
	}, [fftDataRange, store]);

	useEffect(() => {
		let canceled = false;
		let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
		let curCoverBlobUrl = "";
		let coverRequestId = 0;

		const sendPayload = (payload: WSPayload) => {
			const socket = socketRef.current;
			if (socket?.readyState === WebSocket.OPEN) {
				socket.send(JSON.stringify(payload));
			}
		};

		const sendWSCommand = (command: WSCommand) => {
			sendPayload({ type: "command", value: command });
		};

		const toEmit = <T,>(onEmit: T) => ({ onEmit });
		store.set(
			onToggleShuffleAtom,
			toEmit(() => {
				const currentShuffle = store.get(isShuffleActiveAtom);
				sendWSCommand({
					command: "setShuffleMode",
					enabled: !currentShuffle,
				});
			}),
		);
		store.set(
			onCycleRepeatModeAtom,
			toEmit(() => {
				const currentRepeat = store.get(repeatModeAtom);
				const nextMode: RepeatMode =
					currentRepeat === RepeatMode.Off
						? RepeatMode.All
						: currentRepeat === RepeatMode.All
							? RepeatMode.One
							: RepeatMode.Off;
				sendWSCommand({ command: "setRepeatMode", mode: nextMode });
			}),
		);
		store.set(
			onRequestNextSongAtom,
			toEmit(() => sendWSCommand({ command: "forwardSong" })),
		);
		store.set(
			onRequestPrevSongAtom,
			toEmit(() => sendWSCommand({ command: "backwardSong" })),
		);
		store.set(
			onPlayOrResumeAtom,
			toEmit(() => {
				const command = store.get(musicPlayingAtom) ? "pause" : "resume";
				sendWSCommand({ command });
			}),
		);
		store.set(
			onSeekPositionAtom,
			toEmit((progress) => {
				sendWSCommand({
					command: "seekPlayProgress",
					progress: progress | 0,
				});
			}),
		);
		store.set(
			onLyricLineClickAtom,
			toEmit((evt, playerRef) => {
				sendWSCommand({
					command: "seekPlayProgress",
					progress:
						Math.max(
							0,
							evt.line.getLine().startTime -
								store.get(wallpaperLyricOffsetMsAtom),
						) | 0,
				});
				playerRef?.lyricPlayer?.resetScroll();
			}),
		);
		store.set(
			onChangeVolumeAtom,
			toEmit((volume) => {
				sendWSCommand({ command: "setVolume", volume });
			}),
		);
		store.set(
			onClickControlThumbAtom,
			toEmit(() => setIsLyricPageOpened(false)),
		);

		const resetToWaiting = () => {
			amllConnectedRef.current = false;
			hasReceivedCoverRef.current = false;
			hasReceivedMusicRef.current = false;
			lastMusicIdRef.current = "";
			coverRequestId++;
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
		};

		const handlePayload = (payload: WSPayload) => {
			if (payload.type === "ping") {
				sendPayload({ type: "pong" });
				return;
			}

			if (payload.type === "bridgeStatus") {
				amllConnectedRef.current = payload.value.amllConnected;
				setAmllConnected(payload.value.amllConnected);
				if (!payload.value.amllConnected) {
					resetToWaiting();
				}
				return;
			}

			if (payload.type !== "state") {
				return;
			}

			const state = payload.value;
			switch (state.update) {
				case "setMusic": {
					const musicKey = getBridgeMusicKey(state);
					const isSameMusic = lastMusicIdRef.current === musicKey;
					lastMusicIdRef.current = musicKey;
					hasReceivedMusicRef.current = Boolean(state.musicName.trim());
					if (!isSameMusic) {
						hasReceivedCoverRef.current = false;
						coverRequestId++;
					}
					store.set(musicIdAtom, state.musicId);
					store.set(
						musicNameAtom,
						state.musicName.trim() || customSongNameRef.current,
					);
					store.set(musicAlbumNameAtom, state.albumName);
					store.set(musicDurationAtom, state.duration);
					store.set(
						musicArtistsAtom,
						state.artists.map((artist) => ({
							id: artist.id,
							name: artist.name,
						})),
					);
					store.set(musicPlayingPositionAtom, 0);
					break;
				}
				case "setCover": {
					store.set(musicCoverIsVideoAtom, false);
					const requestId = ++coverRequestId;

					const applyCover = (coverUrl: string, objectUrl = "") => {
						if (canceled || requestId !== coverRequestId) {
							releaseObjectUrl(objectUrl);
							return;
						}

						const oldCoverBlobUrl = curCoverBlobUrl;
						curCoverBlobUrl = objectUrl;
						hasReceivedCoverRef.current = true;
						store.set(musicCoverAtom, coverUrl);
						releaseObjectUrl(oldCoverBlobUrl);
					};

					if (state.source === "uri") {
						if (!state.url) {
							hasReceivedCoverRef.current = false;
							store.set(musicCoverAtom, defaultCoverRef.current);
							break;
						}
						void resolveCoverUri(state.url)
							.then(({ objectUrl, url }) => applyCover(url, objectUrl))
							.catch((err) => {
								if (canceled || requestId !== coverRequestId) return;
								console.warn("Failed to load bridge cover URI", err);
								hasReceivedCoverRef.current = false;
								store.set(musicCoverAtom, defaultCoverRef.current);
							});
					} else {
						void resolveCoverData(state.image)
							.then((cover) => {
								if (!cover) {
									if (canceled || requestId !== coverRequestId) return;
									hasReceivedCoverRef.current = false;
									store.set(musicCoverAtom, defaultCoverRef.current);
									return;
								}
								applyCover(cover.url, cover.objectUrl);
							})
							.catch((err) => {
								if (canceled || requestId !== coverRequestId) return;
								console.warn("Failed to load bridge cover data", err);
								hasReceivedCoverRef.current = false;
								store.set(musicCoverAtom, defaultCoverRef.current);
							});
					}
					break;
				}
				case "setLyric": {
					const lines =
						state.format === "structured"
							? state.lines
							: parseTTML(state.data).lines;
					const processed = lines.map((line) => ({
						...line,
						words: line.words.map((word) => ({ ...word, obscene: false })),
					}));
					if (processed.length === 0) {
						store.set(hideLyricViewAtom, true);
					}
					store.set(wallpaperRawLyricLinesAtom, processed);
					break;
				}
				case "progress":
					store.set(musicPlayingPositionAtom, state.progress);
					break;
				case "volume":
					store.set(musicVolumeAtom, state.volume);
					break;
				case "paused":
					store.set(musicPlayingAtom, false);
					break;
				case "resumed":
					store.set(musicPlayingAtom, true);
					break;
				case "modeChanged":
					store.set(repeatModeAtom, state.repeat);
					store.set(isShuffleActiveAtom, state.shuffle);
					break;
				case "audioData":
					fftPlayer.current?.pushDataI16(
						48000,
						2,
						new Int16Array(new Uint8Array(state.data).buffer),
					);
					break;
			}
		};

		const connect = () => {
			if (canceled) return;

			const socket = new WebSocket(BRIDGE_URL);
			let didOpen = false;
			socketRef.current = socket;

			socket.onopen = () => {
				didOpen = true;
				setConnectedAddrs(new Set([BRIDGE_URL]));
				setAmllConnected(false);
				sendPayload({ type: "initialize" });
			};

			socket.onmessage = (evt) => {
				try {
					handlePayload(JSON.parse(evt.data));
				} catch (err) {
					console.error("Failed to handle AMLL bridge payload", err);
				}
			};

			socket.onclose = () => {
				if (socketRef.current === socket) {
					socketRef.current = null;
				}
				setConnectedAddrs(new Set());
				setAmllConnected(false);
				if (didOpen) {
					resetToWaiting();
				}
				if (!canceled) {
					reconnectTimer = setTimeout(connect, 1000);
				}
			};

			socket.onerror = () => {
				socket.close();
			};
		};

		resetToWaiting();
		connect();

		return () => {
			canceled = true;
			if (reconnectTimer) clearTimeout(reconnectTimer);
			socketRef.current?.close();
			socketRef.current = null;
			setConnectedAddrs(new Set());
			setAmllConnected(false);

			const doNothing = { onEmit: () => {} };
			store.set(onRequestNextSongAtom, doNothing);
			store.set(onRequestPrevSongAtom, doNothing);
			store.set(onPlayOrResumeAtom, doNothing);
			store.set(onSeekPositionAtom, doNothing);
			store.set(onLyricLineClickAtom, doNothing);
			store.set(onChangeVolumeAtom, doNothing);
			store.set(onClickControlThumbAtom, doNothing);
			store.set(onToggleShuffleAtom, doNothing);
			store.set(onCycleRepeatModeAtom, doNothing);

			if (curCoverBlobUrl) {
				releaseObjectUrl(curCoverBlobUrl);
			}
		};
	}, [setAmllConnected, setConnectedAddrs, setIsLyricPageOpened, store]);

	return null;
};
