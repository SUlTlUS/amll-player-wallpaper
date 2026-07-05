import {
	PlayerControlsType,
	lyricBackgroundStaticModeAtom,
	playerControlsTypeAtom,
	showBottomControlAtom,
	showVolumeControlAtom,
} from "@applemusic-like-lyrics/react-full";
import { useAtomValue, useSetAtom } from "jotai";
import { type FC, useEffect, useRef } from "react";
import {
	WALLPAPER_BUILTIN_DEFAULT_COVER,
	WALLPAPER_DEFAULT_SONG_NAME,
	WALLPAPER_WEB_DEFAULT_COVER_STORAGE_KEY,
	wallpaperCustomSongNameAtom,
	wallpaperDefaultCoverAtom,
	wallpaperDefaultCoverDisplayAtom,
	wallpaperHidePlaybackControlsAtom,
	wallpaperLowFreqBgAnimAtom,
	wallpaperLyricOffsetMsAtom,
	wallpaperShowTranslatedLyricsAtom,
	wallpaperShowBridgeNoticeAtom,
} from "../../states/wallpaperAtoms.ts";

type WallpaperProperty<T> = {
	file?: unknown;
	isbound?: boolean;
	path?: unknown;
	value?: T;
};

type WallpaperUserProperties = {
	defaultcover?: WallpaperProperty<unknown>;
	showbridgenotice?: WallpaperProperty<boolean | number | string>;
	customsongname?: WallpaperProperty<string>;
	lowfreqbganim?: WallpaperProperty<boolean | number | string>;
	hideplaybackcontrols?: WallpaperProperty<boolean | number | string>;
	showtranslatedlyrics?: WallpaperProperty<boolean | number | string>;
	lyricplaybackoffset?: WallpaperProperty<number | string>;
};

type WallpaperPropertyHandler = (properties: WallpaperUserProperties) => void;

declare global {
	interface Window {
		wallpaperPropertyListener?: {
			applyUserProperties?: WallpaperPropertyHandler;
		};
	}
}

let activePropertyHandler: WallpaperPropertyHandler | undefined;
let pendingProperties: WallpaperUserProperties[] = [];

if (typeof window !== "undefined") {
	window.wallpaperPropertyListener = {
		applyUserProperties: (properties) => {
			if (activePropertyHandler) {
				activePropertyHandler(properties);
			} else {
				pendingProperties.push(properties);
			}
		},
	};
}

function safeDecodeURIComponent(segment: string): string {
	if (!/%[0-9A-Fa-f]{2}/.test(segment)) {
		return segment;
	}
	try {
		return decodeURIComponent(segment);
	} catch {
		return segment;
	}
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
				return encodeURIComponent(safeDecodeURIComponent(segment));
			})
			.join("/")
	);
}

function normalizeWallpaperFile(value: unknown) {
	const raw = typeof value === "string" ? value.trim() : "";
	if (!raw) return WALLPAPER_BUILTIN_DEFAULT_COVER;

	const normalizedRaw = raw.replace(/\\/g, "/");
	if (
		normalizedRaw === "default-cover.png" ||
		normalizedRaw === "./default-cover.png"
	) {
		return WALLPAPER_BUILTIN_DEFAULT_COVER;
	}

	if (/^(blob:|data:)/i.test(raw)) {
		return raw;
	}

	if (/^https?:/i.test(raw)) {
		return encodeURI(raw).replace(
			/[#()']/g,
			(char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
		);
	}

	if (/^file:/i.test(raw)) {
		const filePath = raw.replace(/^file:\/+/i, "");
		return `file:///${encodePathSegments(filePath)}`;
	}

	if (/^[a-zA-Z]:\//.test(normalizedRaw) || normalizedRaw.startsWith("//")) {
		return `file:///${encodePathSegments(normalizedRaw)}`;
	}

	return encodePathSegments(normalizedRaw);
}

function getStringValue(value: unknown): string | undefined {
	if (typeof value === "string") {
		return value;
	}
	return undefined;
}

function getObjectValue(value: unknown): Record<string, unknown> | undefined {
	if (value && typeof value === "object" && !Array.isArray(value)) {
		return value as Record<string, unknown>;
	}
	return undefined;
}

function getNumberValue(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value)) {
		return value;
	}
	if (typeof value === "string" && value.trim()) {
		const numberValue = Number(value.trim());
		return Number.isFinite(numberValue) ? numberValue : undefined;
	}
	return undefined;
}

function getBooleanValue(value: unknown): boolean | undefined {
	if (typeof value === "boolean") {
		return value;
	}
	if (typeof value === "number" && Number.isFinite(value)) {
		return value !== 0;
	}
	if (typeof value === "string") {
		const normalized = value.trim().toLowerCase();
		if (!normalized) {
			return undefined;
		}
		if (["1", "true", "yes", "on", "enabled"].includes(normalized)) {
			return true;
		}
		if (["0", "false", "no", "off", "disabled"].includes(normalized)) {
			return false;
		}
	}
	return undefined;
}

function getWallpaperFileValue(
	property: WallpaperProperty<unknown> | undefined,
) {
	if (!property) {
		return undefined;
	}

	const valueObject = getObjectValue(property.value);
	return (
		getStringValue(property.file) ??
		getStringValue(property.path) ??
		getStringValue(valueObject?.file) ??
		getStringValue(valueObject?.path) ??
		getStringValue(valueObject?.value) ??
		getStringValue(property.value)
	);
}

function hasWebSelectedDefaultCover() {
	try {
		return (
			localStorage.getItem(WALLPAPER_WEB_DEFAULT_COVER_STORAGE_KEY) === "1"
		);
	} catch {
		return false;
	}
}

export const WallpaperEngineSettings: FC = () => {
	const coverLoadTokenRef = useRef(0);
	const coverObjectUrlRef = useRef("");
	const setDefaultCover = useSetAtom(wallpaperDefaultCoverAtom);
	const setDefaultCoverDisplay = useSetAtom(wallpaperDefaultCoverDisplayAtom);
	const setCustomSongName = useSetAtom(wallpaperCustomSongNameAtom);
	const setHidePlaybackControls = useSetAtom(wallpaperHidePlaybackControlsAtom);
	const setLyricOffsetMs = useSetAtom(wallpaperLyricOffsetMsAtom);
	const setShowTranslatedLyrics = useSetAtom(wallpaperShowTranslatedLyricsAtom);
	const setShowBridgeNotice = useSetAtom(wallpaperShowBridgeNoticeAtom);
	const setLowFreqBgAnim = useSetAtom(wallpaperLowFreqBgAnimAtom);
	const setPlayerControlsType = useSetAtom(playerControlsTypeAtom);
	const setLyricBackgroundStaticMode = useSetAtom(
		lyricBackgroundStaticModeAtom,
	);
	const setShowBottomControl = useSetAtom(showBottomControlAtom);
	const setShowVolumeControl = useSetAtom(showVolumeControlAtom);
	const hidePlaybackControls = useAtomValue(wallpaperHidePlaybackControlsAtom);

	useEffect(() => {
		return () => {
			if (coverObjectUrlRef.current) {
				URL.revokeObjectURL(coverObjectUrlRef.current);
			}
		};
	}, []);

	useEffect(() => {
		const handleProperties: WallpaperPropertyHandler = (properties) => {
			const defaultCover = getWallpaperFileValue(properties.defaultcover);
			if (defaultCover !== undefined && !hasWebSelectedDefaultCover()) {
				const normalizedCover = normalizeWallpaperFile(defaultCover);
				const loadToken = ++coverLoadTokenRef.current;

				console.info("Wallpaper default cover property", {
					property: properties.defaultcover,
					normalizedCover,
				});

				const applyCover = (
					displayCover: string,
					playerCover = displayCover,
					objectUrl = "",
				) => {
					if (coverLoadTokenRef.current !== loadToken) {
						if (objectUrl) {
							URL.revokeObjectURL(objectUrl);
						}
						return;
					}

					if (
						coverObjectUrlRef.current &&
						coverObjectUrlRef.current !== objectUrl
					) {
						URL.revokeObjectURL(coverObjectUrlRef.current);
					}
					coverObjectUrlRef.current = objectUrl;
					setDefaultCoverDisplay(displayCover);
					setDefaultCover(playerCover);
				};

				const applyFallbackCover = () => {
					if (coverLoadTokenRef.current === loadToken) {
						console.warn(
							"Failed to load custom wallpaper cover, falling back to default",
							normalizedCover,
						);
						applyCover(WALLPAPER_BUILTIN_DEFAULT_COVER);
					}
				};

				const preloadCover = (
					displayCover: string,
					playerCover = displayCover,
					objectUrl = "",
				) => {
					const image = new Image();
					let settled = false;
					const fail = () => {
						if (settled) return;
						settled = true;
						if (objectUrl) {
							URL.revokeObjectURL(objectUrl);
						}
						applyFallbackCover();
					};
					const timeoutId = setTimeout(fail, 5000);

					image.onload = () => {
						if (settled) return;
						settled = true;
						clearTimeout(timeoutId);
						applyCover(displayCover, playerCover, objectUrl);
					};
					image.onerror = () => {
						clearTimeout(timeoutId);
						fail();
					};

					try {
						image.src = displayCover;
					} catch {
						clearTimeout(timeoutId);
						fail();
					}
				};

				if (/^(data:|blob:)/i.test(normalizedCover)) {
					applyCover(normalizedCover);
				} else if (/^file:/i.test(normalizedCover)) {
					void fetch(normalizedCover)
						.then((response) => {
							if (!response.ok) {
								throw new Error(`HTTP ${response.status}`);
							}
							return response.blob();
						})
						.then((blob) => {
							const objectUrl = URL.createObjectURL(blob);
							preloadCover(objectUrl, objectUrl);
						})
						.catch((err) => {
							console.warn(
								"Failed to convert custom wallpaper cover to blob URL",
								err,
							);
							preloadCover(normalizedCover, WALLPAPER_BUILTIN_DEFAULT_COVER);
						});
				} else {
					preloadCover(normalizedCover);
				}
			}

			const customSongName = properties.customsongname?.value;
			if (customSongName !== undefined) {
				const name = customSongName.trim() || WALLPAPER_DEFAULT_SONG_NAME;
				setCustomSongName(name);
			}

			const showBridgeNotice = getBooleanValue(
				properties.showbridgenotice?.value,
			);
			if (showBridgeNotice !== undefined) {
				setShowBridgeNotice(showBridgeNotice);
			}

			const lowFreqBgAnim = getBooleanValue(properties.lowfreqbganim?.value);
			if (lowFreqBgAnim !== undefined) {
				setLowFreqBgAnim(lowFreqBgAnim);
			}

			const hidePlaybackControls = getBooleanValue(
				properties.hideplaybackcontrols?.value,
			);
			if (hidePlaybackControls !== undefined) {
				setHidePlaybackControls(hidePlaybackControls);
			}

			const showTranslatedLyrics = getBooleanValue(
				properties.showtranslatedlyrics?.value,
			);
			if (showTranslatedLyrics !== undefined) {
				setShowTranslatedLyrics(showTranslatedLyrics);
			}

			const lyricPlaybackOffset = getNumberValue(
				properties.lyricplaybackoffset?.value,
			);
			if (lyricPlaybackOffset !== undefined) {
				setLyricOffsetMs(
					Math.max(-5000, Math.min(5000, Math.round(lyricPlaybackOffset))),
				);
			}
		};

		activePropertyHandler = handleProperties;
		for (const properties of pendingProperties) {
			handleProperties(properties);
		}
		pendingProperties = [];

		return () => {
			if (activePropertyHandler === handleProperties) {
				activePropertyHandler = undefined;
			}
		};
	}, [
		setCustomSongName,
		setDefaultCover,
		setDefaultCoverDisplay,
		setHidePlaybackControls,
		setLowFreqBgAnim,
		setLyricOffsetMs,
		setShowTranslatedLyrics,
		setShowBridgeNotice,
	]);

	useEffect(() => {
		setPlayerControlsType(
			hidePlaybackControls
				? PlayerControlsType.FFT
				: PlayerControlsType.Controls,
		);
		setShowBottomControl(true);
		setShowVolumeControl(!hidePlaybackControls);
		setLyricBackgroundStaticMode(false);
	}, [
		hidePlaybackControls,
		setLyricBackgroundStaticMode,
		setPlayerControlsType,
		setShowBottomControl,
		setShowVolumeControl,
	]);

	return null;
};
