import {
	DotsVerticalIcon,
	DragHandleDots2Icon,
	GearIcon,
} from "@radix-ui/react-icons";
import { useAtom, useAtomValue } from "jotai";
import { type FC, useEffect, useMemo, useRef, useState } from "react";
import { wsProtocolConnectedAddrsAtom } from "../../states/appAtoms.ts";
import {
	WALLPAPER_BUILTIN_LYRIC_SOURCES,
	WALLPAPER_WEB_EXTERNAL_LYRIC_SOURCES_STORAGE_KEY,
	WALLPAPER_WEB_LYRIC_SOURCE_ORDER_STORAGE_KEY,
	WALLPAPER_WEB_LYRIC_SOURCE_PRIORITY_STORAGE_KEY,
	type WallpaperExternalLyricSource,
	type WallpaperLyricSource,
	wallpaperExternalLyricSourcesAtom,
	wallpaperLyricSourceOrderAtom,
	wallpaperLyricSourcePriorityAtom,
	wallpaperLyricSourceStatusAtom,
} from "../../states/wallpaperAtoms.ts";
import styles from "./index.module.css";

type SourceInfo = {
	desc: string;
	id: WallpaperLyricSource;
	name: string;
};

const BUILTIN_SOURCE_INFO: Record<
	(typeof WALLPAPER_BUILTIN_LYRIC_SOURCES)[number],
	SourceInfo
> = {
	netease: {
		desc: "网易云音乐原文和翻译 LRC",
		id: "netease",
		name: "网易云音乐歌词源",
	},
	qq: {
		desc: "QQ 音乐原文和翻译 LRC",
		id: "qq",
		name: "QQ 音乐歌词源",
	},
	ttml: {
		desc: "AMLL TTML DB 逐词歌词",
		id: "ttml",
		name: "AMLL TTML DB",
	},
};

function getExternalSourceId(source: WallpaperLyricSource) {
	return source.startsWith("external:") ? source.slice("external:".length) : "";
}

function getSourceInfo(
	source: WallpaperLyricSource,
	externalSources: WallpaperExternalLyricSource[],
): SourceInfo {
	if (source in BUILTIN_SOURCE_INFO) {
		return BUILTIN_SOURCE_INFO[source as keyof typeof BUILTIN_SOURCE_INFO];
	}

	const externalId = getExternalSourceId(source);
	const externalSource = externalSources.find((item) => item.id === externalId);
	return {
		desc: externalSource?.desc || externalSource?.url || "外部歌词源",
		id: source,
		name: externalSource?.name || externalId || source,
	};
}

function getAllSources(externalSources: WallpaperExternalLyricSource[]) {
	return [
		...WALLPAPER_BUILTIN_LYRIC_SOURCES,
		...externalSources.map((source) => `external:${source.id}` as const),
	];
}

function getOrderedSources(
	priority: WallpaperLyricSource[],
	order: WallpaperLyricSource[],
	externalSources: WallpaperExternalLyricSource[],
) {
	const allSources = getAllSources(externalSources);
	return [
		...order.filter((source) => allSources.includes(source)),
		...priority.filter(
			(source) => allSources.includes(source) && !order.includes(source),
		),
		...allSources.filter(
			(source) => !order.includes(source) && !priority.includes(source),
		),
	];
}

function persistPriority(priority: WallpaperLyricSource[]) {
	try {
		localStorage.setItem(
			WALLPAPER_WEB_LYRIC_SOURCE_PRIORITY_STORAGE_KEY,
			JSON.stringify(priority),
		);
	} catch (err) {
		console.warn("Failed to save lyric source priority", err);
	}
}

function persistSourceOrder(order: WallpaperLyricSource[]) {
	try {
		localStorage.setItem(
			WALLPAPER_WEB_LYRIC_SOURCE_ORDER_STORAGE_KEY,
			JSON.stringify(order),
		);
	} catch (err) {
		console.warn("Failed to save lyric source order", err);
	}
}

function persistExternalSources(sources: WallpaperExternalLyricSource[]) {
	try {
		localStorage.setItem(
			WALLPAPER_WEB_EXTERNAL_LYRIC_SOURCES_STORAGE_KEY,
			JSON.stringify(sources),
		);
	} catch (err) {
		console.warn("Failed to save external lyric sources", err);
	}
}

function readStoredExternalSources() {
	try {
		const raw = localStorage.getItem(
			WALLPAPER_WEB_EXTERNAL_LYRIC_SOURCES_STORAGE_KEY,
		);
		if (!raw) return [];

		const parsed = JSON.parse(raw) as unknown;
		if (!Array.isArray(parsed)) return [];

		return parsed.filter((source): source is WallpaperExternalLyricSource => {
			if (!source || typeof source !== "object") return false;
			const item = source as Record<string, unknown>;
			return (
				typeof item.id === "string" &&
				typeof item.name === "string" &&
				typeof item.desc === "string" &&
				typeof item.url === "string" &&
				(item.type === "lrc" || item.type === "ttml")
			);
		});
	} catch {
		return [];
	}
}

function readStoredPriority(externalSources: WallpaperExternalLyricSource[]) {
	try {
		const raw = localStorage.getItem(
			WALLPAPER_WEB_LYRIC_SOURCE_PRIORITY_STORAGE_KEY,
		);
		if (!raw) return undefined;

		const parsed = JSON.parse(raw) as unknown;
		if (!Array.isArray(parsed)) return undefined;

		const knownSources = getAllSources(externalSources);
		return parsed.filter(
			(source): source is WallpaperLyricSource =>
				typeof source === "string" &&
				knownSources.includes(source as WallpaperLyricSource),
		);
	} catch {
		return undefined;
	}
}

function readStoredSourceOrder(
	externalSources: WallpaperExternalLyricSource[],
) {
	try {
		const raw = localStorage.getItem(
			WALLPAPER_WEB_LYRIC_SOURCE_ORDER_STORAGE_KEY,
		);
		if (!raw) return undefined;

		const parsed = JSON.parse(raw) as unknown;
		if (!Array.isArray(parsed)) return undefined;

		const knownSources = getAllSources(externalSources);
		return parsed.filter(
			(source): source is WallpaperLyricSource =>
				typeof source === "string" &&
				knownSources.includes(source as WallpaperLyricSource),
		);
	} catch {
		return undefined;
	}
}

function reorderSources(
	sources: WallpaperLyricSource[],
	source: WallpaperLyricSource,
	target: WallpaperLyricSource,
) {
	const fromIndex = sources.indexOf(source);
	const toIndex = sources.indexOf(target);
	if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
		return sources;
	}

	const nextSources = [...sources];
	const [movedSource] = nextSources.splice(fromIndex, 1);
	nextSources.splice(toIndex, 0, movedSource);
	return nextSources;
}

function getSourceStatusText(status: string | undefined, isEnabled: boolean) {
	if (!isEnabled) {
		return "已停用";
	}

	switch (status) {
		case "found":
			return "已找到";
		case "searching":
			return "查找中";
		case "not_found":
		case "error":
			return "未找到";
		default:
			return "等待查找";
	}
}

function parseExternalSourceInput(
	value: string,
): WallpaperExternalLyricSource | undefined {
	const [id, name, desc, type, ...urlParts] = value
		.split("|")
		.map((part) => part.trim());
	const url = urlParts.join("|").trim();

	if (
		!/^[a-zA-Z0-9_-]+$/.test(id) ||
		!name ||
		!url ||
		(type !== "lrc" && type !== "ttml")
	) {
		return undefined;
	}

	return {
		desc,
		id,
		name,
		type,
		url,
	};
}

export const WallpaperLyricSourceDialog: FC<{ onClose: () => void }> = ({
	onClose,
}) => {
	const sourceStatuses = useAtomValue(wallpaperLyricSourceStatusAtom);
	const [sourcePriority, setSourcePriority] = useAtom(
		wallpaperLyricSourcePriorityAtom,
	);
	const [sourceOrder, setSourceOrder] = useAtom(wallpaperLyricSourceOrderAtom);
	const [externalSources, setExternalSources] = useAtom(
		wallpaperExternalLyricSourcesAtom,
	);
	const [externalSourceInput, setExternalSourceInput] = useState("");
	const [draggingSource, setDraggingSource] =
		useState<WallpaperLyricSource | null>(null);
	const orderedSources = useMemo(
		() => getOrderedSources(sourcePriority, sourceOrder, externalSources),
		[sourcePriority, sourceOrder, externalSources],
	);

	const updatePriority = (nextPriority: WallpaperLyricSource[]) => {
		setSourcePriority(nextPriority);
		persistPriority(nextPriority);
	};

	const updateSourceOrder = (nextOrder: WallpaperLyricSource[]) => {
		setSourceOrder(nextOrder);
		persistSourceOrder(nextOrder);
	};

	const toggleSource = (source: WallpaperLyricSource) => {
		if (sourcePriority.includes(source)) {
			updatePriority(sourcePriority.filter((item) => item !== source));
			return;
		}

		updatePriority(
			orderedSources.filter(
				(item) => sourcePriority.includes(item) || item === source,
			),
		);
	};

	const moveSourceToTop = (source: WallpaperLyricSource) => {
		if (!sourcePriority.includes(source)) {
			return;
		}
		updatePriority([
			source,
			...sourcePriority.filter((item) => item !== source),
		]);
	};

	const removeExternalSource = (source: WallpaperLyricSource) => {
		const id = getExternalSourceId(source);
		if (!id) return;

		const nextExternalSources = externalSources.filter(
			(item) => item.id !== id,
		);
		const nextPriority = sourcePriority.filter((item) => item !== source);
		const nextOrder = sourceOrder.filter((item) => item !== source);
		setExternalSources(nextExternalSources);
		setSourcePriority(nextPriority);
		setSourceOrder(nextOrder);
		persistExternalSources(nextExternalSources);
		persistPriority(nextPriority);
		persistSourceOrder(nextOrder);
	};

	const handleDrop = (target: WallpaperLyricSource) => {
		if (!draggingSource) {
			return;
		}

		const nextOrderedSources = reorderSources(
			orderedSources,
			draggingSource,
			target,
		);
		const enabledSources = new Set(sourcePriority);
		updateSourceOrder(nextOrderedSources);
		updatePriority(
			nextOrderedSources.filter((source) => enabledSources.has(source)),
		);
		setDraggingSource(null);
	};

	const handleAddExternalSource = () => {
		const source = parseExternalSourceInput(externalSourceInput);
		if (!source) {
			console.warn(
				"Invalid external lyric source. Expected id|name|desc|type|url",
			);
			return;
		}

		if (
			WALLPAPER_BUILTIN_LYRIC_SOURCES.includes(
				source.id as (typeof WALLPAPER_BUILTIN_LYRIC_SOURCES)[number],
			) ||
			externalSources.some((item) => item.id === source.id)
		) {
			console.warn("Duplicated external lyric source id", source.id);
			return;
		}

		const sourceId = `external:${source.id}` as const;
		const nextExternalSources = [...externalSources, source];
		const nextPriority = [...sourcePriority, sourceId];
		const nextOrder = [...orderedSources, sourceId];
		setExternalSources(nextExternalSources);
		setSourcePriority(nextPriority);
		setSourceOrder(nextOrder);
		persistExternalSources(nextExternalSources);
		persistPriority(nextPriority);
		persistSourceOrder(nextOrder);
		setExternalSourceInput("");
	};

	return (
		<div className={styles.backdrop} onMouseDown={() => onClose()}>
			<section
				className={styles.dialog}
				aria-label="歌词源设置"
				onMouseDown={(evt) => evt.stopPropagation()}
			>
				<header className={styles.header}>歌词源设置</header>
				<p className={styles.description}>
					越靠前的歌词源优先级越高，会获取全部源的歌词然后显示最高优先级的歌词
				</p>
				<div className={styles.sourceList}>
					{orderedSources.map((source) => {
						const sourceInfo = getSourceInfo(source, externalSources);
						const isEnabled = sourcePriority.includes(source);
						const statusText = getSourceStatusText(
							sourceStatuses[source],
							isEnabled,
						);
						const canRemove = source.startsWith("external:");

						return (
							<div
								key={source}
								className={styles.sourceRow}
								data-enabled={isEnabled ? "true" : "false"}
								draggable
								onDragStart={() => setDraggingSource(source)}
								onDragOver={(evt) => evt.preventDefault()}
								onDrop={() => handleDrop(source)}
							>
								<DragHandleDots2Icon className={styles.dragIcon} aria-hidden />
								<div className={styles.sourceText}>
									<div className={styles.sourceName}>{sourceInfo.name}</div>
									<div
										className={styles.sourceStatus}
										data-status={sourceStatuses[source] || "idle"}
									>
										{statusText}
									</div>
									<div className={styles.sourceDesc}>{sourceInfo.desc}</div>
								</div>
								<button
									type="button"
									className={styles.switch}
									role="switch"
									aria-checked={isEnabled}
									onClick={() => toggleSource(source)}
									title={isEnabled ? "停用歌词源" : "启用歌词源"}
								>
									<span />
								</button>
								<button
									type="button"
									className={styles.moreButton}
									onClick={() =>
										canRemove
											? removeExternalSource(source)
											: moveSourceToTop(source)
									}
									title={canRemove ? "移除外部歌词源" : "置顶歌词源"}
								>
									<DotsVerticalIcon aria-hidden />
								</button>
							</div>
						);
					})}
				</div>
				<div className={styles.externalSection}>
					<label className={styles.externalLabel} htmlFor="external-lyric">
						添加外部歌词源
					</label>
					<div className={styles.externalForm}>
						<input
							id="external-lyric"
							className={styles.externalInput}
							value={externalSourceInput}
							onChange={(evt) => setExternalSourceInput(evt.target.value)}
							placeholder="id|name|desc|type|url"
						/>
						<button
							type="button"
							className={styles.addButton}
							onClick={handleAddExternalSource}
						>
							添加
						</button>
					</div>
				</div>
				<footer className={styles.footer}>
					<button
						type="button"
						className={styles.doneButton}
						onClick={() => onClose()}
					>
						完成
					</button>
				</footer>
			</section>
		</div>
	);
};

export const WallpaperLyricSourceSettings: FC = () => {
	const connectedAddrs = useAtomValue(wsProtocolConnectedAddrsAtom);
	const [isOpen, setIsOpen] = useState(false);
	const [, setExternalSources] = useAtom(wallpaperExternalLyricSourcesAtom);
	const [, setSourcePriority] = useAtom(wallpaperLyricSourcePriorityAtom);
	const [, setSourceOrder] = useAtom(wallpaperLyricSourceOrderAtom);
	const hasLoadedSettingsRef = useRef(false);

	useEffect(() => {
		if (hasLoadedSettingsRef.current) return;
		hasLoadedSettingsRef.current = true;

		const storedExternalSources = readStoredExternalSources();
		setExternalSources(storedExternalSources);

		const storedPriority = readStoredPriority(storedExternalSources);
		if (storedPriority) {
			setSourcePriority(storedPriority);
		}

		const storedOrder = readStoredSourceOrder(storedExternalSources);
		if (storedOrder) {
			setSourceOrder(storedOrder);
		} else if (storedPriority) {
			setSourceOrder(
				getOrderedSources(
					storedPriority,
					storedPriority,
					storedExternalSources,
				),
			);
		}
	}, [setExternalSources, setSourceOrder, setSourcePriority]);

	if (connectedAddrs.size > 0) {
		return null;
	}

	return (
		<>
			<div className={styles.entry}>
				<button
					type="button"
					className={styles.entryButton}
					onClick={() => setIsOpen(true)}
					title="歌词源设置 / Lyric source settings"
				>
					<GearIcon aria-hidden />
					<span>歌词源 / Lyrics</span>
				</button>
			</div>
			{isOpen && (
				<WallpaperLyricSourceDialog onClose={() => setIsOpen(false)} />
			)}
		</>
	);
};
