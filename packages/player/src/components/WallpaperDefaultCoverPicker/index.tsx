import { ImageIcon, ResetIcon } from "@radix-ui/react-icons";
import { useAtomValue, useSetAtom } from "jotai";
import { type ChangeEvent, type FC, useEffect, useRef, useState } from "react";
import { wsProtocolConnectedAddrsAtom } from "../../states/appAtoms.ts";
import {
	WALLPAPER_BUILTIN_DEFAULT_COVER,
	WALLPAPER_WEB_DEFAULT_COVER_STORAGE_KEY,
	wallpaperDefaultCoverAtom,
	wallpaperDefaultCoverDisplayAtom,
} from "../../states/wallpaperAtoms.ts";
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

export const WallpaperDefaultCoverPicker: FC = () => {
	const connectedAddrs = useAtomValue(wsProtocolConnectedAddrsAtom);
	const setDefaultCover = useSetAtom(wallpaperDefaultCoverAtom);
	const setDefaultCoverDisplay = useSetAtom(wallpaperDefaultCoverDisplayAtom);
	const inputRef = useRef<HTMLInputElement | null>(null);
	const objectUrlRef = useRef("");
	const [hasCustomCover, setHasCustomCover] = useState(false);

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
		<div className={styles.picker}>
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
	);
};
