import { GearIcon, ImageIcon, ResetIcon } from "@radix-ui/react-icons";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { type ChangeEvent, type FC, useEffect, useRef, useState } from "react";
import { wsProtocolConnectedAddrsAtom } from "../../states/appAtoms.ts";
import {
	WALLPAPER_BUILTIN_DEFAULT_COVER,
	WALLPAPER_BUILTIN_LYRIC_SOURCES,
	WALLPAPER_WEB_DEFAULT_COVER_STORAGE_KEY,
	WALLPAPER_WEB_EXTERNAL_LYRIC_SOURCES_STORAGE_KEY,
	WALLPAPER_WEB_LYRIC_SOURCE_ORDER_STORAGE_KEY,
	WALLPAPER_WEB_LYRIC_SOURCE_PRIORITY_STORAGE_KEY,
	type WallpaperExternalLyricSource,
	type WallpaperLyricSource,
	wallpaperDefaultCoverAtom,
	wallpaperDefaultCoverDisplayAtom,
	wallpaperExternalLyricSourcesAtom,
	wallpaperLyricSourceOrderAtom,
	wallpaperLyricSourcePriorityAtom,
} from "../../states/wallpaperAtoms.ts";
import { WallpaperLyricSourceDialog } from "../WallpaperLyricSourceSettings/index.tsx";
import styles from "./index.module.css";

const DB_NAME = "amll-player-wallpaper";
const STORE_NAME = "settings";
const COVER_KEY = "web-default-cover";

type SavedCover = {
	blob: Blob;
	id: typeof COVER_KEY;
	name: string;
	updatedAt: number;
};

function openDatabase() {
	return new Promise<IDBDatabase>((resolve, reject) => {
		if (!("indexedDB" in window)) {
			reject(new Error("IndexedDB is unavailable"));
			return;
		}

		const request = indexedDB.open(DB_NAME, 1);
		request.onerror = () => reject(request.error);
		request.onsuccess = () => resolve(request.result);
		request.onupgradeneeded = () => {
			const db = request.result;
			if (!db.objectStoreNames.contains(STORE_NAME)) {
				db.createObjectStore(STORE_NAME, { keyPath: "id" });
			}
		};
	});
}

async function readSavedCover() {
	const db = await openDatabase();
	return new Promise<SavedCover | undefined>((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, "readonly");
		const request = tx.objectStore(STORE_NAME).get(COVER_KEY);
		request.onerror = () => reject(request.error);
		request.onsuccess = () => resolve(request.result as SavedCover | undefined);
		tx.oncomplete = () => db.close();
		tx.onerror = () => reject(tx.error);
	});
}

async function saveCover(file: File) {
	const db = await openDatabase();
	return new Promise<void>((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, "readwrite");
		tx.objectStore(STORE_NAME).put({
			blob: file,
			id: COVER_KEY,
			name: file.name,
			updatedAt: Date.now(),
		} satisfies SavedCover);
		tx.oncomplete = () => {
			db.close();
			resolve();
		};
		tx.onerror = () => reject(tx.error);
	});
}

async function clearSavedCover() {
	const db = await openDatabase();
	return new Promise<void>((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, "readwrite");
		tx.objectStore(STORE_NAME).delete(COVER_KEY);
		tx.oncomplete = () => {
			db.close();
			resolve();
		};
		tx.onerror = () => reject(tx.error);
	});
}

export const WallpaperSidePanel: FC = () => {
	const connectedAddrs = useAtomValue(wsProtocolConnectedAddrsAtom);
	const setDefaultCover = useSetAtom(wallpaperDefaultCoverAtom);
	const setDefaultCoverDisplay = useSetAtom(wallpaperDefaultCoverDisplayAtom);
	const [, setExternalSources] = useAtom(wallpaperExternalLyricSourcesAtom);
	const [, setSourceOrder] = useAtom(wallpaperLyricSourceOrderAtom);
	const [, setSourcePriority] = useAtom(wallpaperLyricSourcePriorityAtom);
	const inputRef = useRef<HTMLInputElement | null>(null);
	const objectUrlRef = useRef("");
	const [hasCustomCover, setHasCustomCover] = useState(false);
	const [lyricDialogOpen, setLyricDialogOpen] = useState(false);
	const lyricSettingsLoadedRef = useRef(false);

	useEffect(() => {
		if (lyricSettingsLoadedRef.current) return;
		lyricSettingsLoadedRef.current = true;

		try {
			let validExternalSources: WallpaperExternalLyricSource[] = [];
			const rawExternal = localStorage.getItem(
				WALLPAPER_WEB_EXTERNAL_LYRIC_SOURCES_STORAGE_KEY,
			);
			if (rawExternal) {
				const parsed = JSON.parse(rawExternal) as unknown;
				if (Array.isArray(parsed)) {
					validExternalSources = parsed.filter(
						(source): source is WallpaperExternalLyricSource => {
							if (!source || typeof source !== "object") return false;
							const item = source as Record<string, unknown>;
							return (
								typeof item.id === "string" &&
								typeof item.name === "string" &&
								typeof item.desc === "string" &&
								typeof item.url === "string" &&
								(item.type === "lrc" || item.type === "ttml")
							);
						},
					);
				}
			}
			setExternalSources(validExternalSources);

			const allSources = [
				...WALLPAPER_BUILTIN_LYRIC_SOURCES,
				...validExternalSources.map((s) => `external:${s.id}` as const),
			];

			const rawPriority = localStorage.getItem(
				WALLPAPER_WEB_LYRIC_SOURCE_PRIORITY_STORAGE_KEY,
			);
			let validPriority: WallpaperLyricSource[] | undefined;
			if (rawPriority) {
				const parsedPriority = JSON.parse(rawPriority) as unknown;
				if (Array.isArray(parsedPriority)) {
					validPriority = parsedPriority.filter(
						(source): source is WallpaperLyricSource =>
							typeof source === "string" &&
							allSources.includes(source as WallpaperLyricSource),
					);
					if (validPriority.length > 0) {
						setSourcePriority(validPriority);
					}
				}
			}

			const rawOrder = localStorage.getItem(
				WALLPAPER_WEB_LYRIC_SOURCE_ORDER_STORAGE_KEY,
			);
			if (rawOrder) {
				const parsedOrder = JSON.parse(rawOrder) as unknown;
				if (Array.isArray(parsedOrder)) {
					const validOrder = parsedOrder.filter(
						(source): source is WallpaperLyricSource =>
							typeof source === "string" &&
							allSources.includes(source as WallpaperLyricSource),
					);
					if (validOrder.length > 0) {
						setSourceOrder(validOrder);
					}
				}
			} else if (validPriority && validPriority.length > 0) {
				setSourceOrder([
					...validPriority,
					...allSources.filter((source) => !validPriority.includes(source)),
				]);
			}
		} catch {
			// localStorage unavailable or corrupted
		}
	}, [setExternalSources, setSourceOrder, setSourcePriority]);

	const applyCoverBlob = (blob: Blob) => {
		if (objectUrlRef.current) {
			URL.revokeObjectURL(objectUrlRef.current);
		}
		const objectUrl = URL.createObjectURL(blob);
		objectUrlRef.current = objectUrl;
		setDefaultCoverDisplay(objectUrl);
		setDefaultCover(objectUrl);
		setHasCustomCover(true);
	};

	useEffect(() => {
		let canceled = false;

		try {
			setHasCustomCover(
				localStorage.getItem(WALLPAPER_WEB_DEFAULT_COVER_STORAGE_KEY) === "1",
			);
		} catch {
			setHasCustomCover(false);
		}

		readSavedCover()
			.then((savedCover) => {
				if (!canceled && savedCover?.blob) {
					applyCoverBlob(savedCover.blob);
				}
			})
			.catch((err) => {
				console.warn("Failed to load web-selected wallpaper cover", err);
			});

		return () => {
			canceled = true;
			if (objectUrlRef.current) {
				URL.revokeObjectURL(objectUrlRef.current);
			}
		};
	}, []);

	const handleSelectCover = async (evt: ChangeEvent<HTMLInputElement>) => {
		const file = evt.currentTarget.files?.[0];
		evt.currentTarget.value = "";
		if (!file) return;

		if (!file.type.startsWith("image/")) {
			console.warn("Selected wallpaper cover is not an image", file.type);
			return;
		}

		applyCoverBlob(file);
		try {
			await saveCover(file);
			localStorage.setItem(WALLPAPER_WEB_DEFAULT_COVER_STORAGE_KEY, "1");
		} catch (err) {
			console.warn("Failed to persist web-selected wallpaper cover", err);
		}
	};

	const handleResetCover = async () => {
		if (objectUrlRef.current) {
			URL.revokeObjectURL(objectUrlRef.current);
			objectUrlRef.current = "";
		}
		setDefaultCoverDisplay(WALLPAPER_BUILTIN_DEFAULT_COVER);
		setDefaultCover(WALLPAPER_BUILTIN_DEFAULT_COVER);
		setHasCustomCover(false);

		try {
			localStorage.removeItem(WALLPAPER_WEB_DEFAULT_COVER_STORAGE_KEY);
			await clearSavedCover();
		} catch (err) {
			console.warn("Failed to clear web-selected wallpaper cover", err);
		}
	};

	if (connectedAddrs.size > 0) {
		return null;
	}

	return (
		<>
			<div className={styles.panel}>
				<div className={styles.row}>
					<input
						ref={inputRef}
						className={styles.input}
						type="file"
						accept="image/*"
						onChange={handleSelectCover}
					/>
					<button
						type="button"
						className={styles.button}
						onClick={() => inputRef.current?.click()}
						title="选择默认封面 / Choose default cover"
					>
						<ImageIcon aria-hidden />
						<span>选择封面 / Choose cover</span>
					</button>
					{hasCustomCover && (
						<button
							type="button"
							className={styles.iconButton}
							onClick={handleResetCover}
							title="重置封面 / Reset cover"
						>
							<ResetIcon aria-hidden />
						</button>
					)}
				</div>
				<button
					type="button"
					className={styles.button}
					onClick={() => setLyricDialogOpen(true)}
					title="歌词源设置 / Lyric source settings"
				>
					<GearIcon aria-hidden />
					<span>歌词源 / Lyrics</span>
				</button>
			</div>
			{lyricDialogOpen && (
				<WallpaperLyricSourceDialog onClose={() => setLyricDialogOpen(false)} />
			)}
		</>
	);
};
