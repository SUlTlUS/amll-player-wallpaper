import { useAtomValue } from "jotai";
import { type FC } from "react";
import { wsProtocolConnectedAddrsAtom } from "../../states/appAtoms.ts";
import { wallpaperShowBridgeNoticeAtom } from "../../states/wallpaperAtoms.ts";
import styles from "./index.module.css";

export const WallpaperBridgeNotice: FC = () => {
	const connectedAddrs = useAtomValue(wsProtocolConnectedAddrsAtom);
	const showBridgeNotice = useAtomValue(wallpaperShowBridgeNoticeAtom);

	if (!showBridgeNotice || connectedAddrs.size > 0) {
		return null;
	}

	return (
		<div className={styles.notice} aria-live="polite">
			<div className={styles.content}>
				<h1>未连接 AMLL Bridge</h1>
				<p>请先打开壁纸目录中的 amll-player-wallpaper-bridge.exe</p>
				<p>然后让 AMLL 连接 ws://127.0.0.1:11444</p>
			</div>
		</div>
	);
};
