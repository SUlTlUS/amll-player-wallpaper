import { useAtomValue } from "jotai";
import { type FC } from "react";
import { wsProtocolConnectedAddrsAtom } from "../../states/appAtoms.ts";
import {
	wallpaperAmllConnectedAtom,
	wallpaperMediaFallbackActiveAtom,
	wallpaperShowBridgeNoticeAtom,
} from "../../states/wallpaperAtoms.ts";
import styles from "./index.module.css";

export const WallpaperBridgeNotice: FC = () => {
	const connectedAddrs = useAtomValue(wsProtocolConnectedAddrsAtom);
	const amllConnected = useAtomValue(wallpaperAmllConnectedAtom);
	const showBridgeNotice = useAtomValue(wallpaperShowBridgeNoticeAtom);
	const fallbackActive = useAtomValue(wallpaperMediaFallbackActiveAtom);
	const bridgeConnected = connectedAddrs.size > 0;

	if (!showBridgeNotice || amllConnected) {
		return null;
	}

	return (
		<div
			className={`${styles.notice} ${fallbackActive ? styles.compact : ""}`}
			aria-live="polite"
		>
			<div className={styles.content}>
				{fallbackActive ? (
					<>
						<h1>系统媒体信息模式</h1>
						<p>
							{bridgeConnected
								? "AMLL 未连接，按钮会通过 Bridge 控制系统媒体"
								: "打开 Bridge 后按钮可控制系统媒体"}
						</p>
					</>
				) : (
					bridgeConnected ? (
						<>
							<h1>等待 AMLL 或系统媒体</h1>
							<p>让 AMLL 连接 ws://127.0.0.1:11444</p>
							<p>也可以直接播放支持系统媒体信息的播放器</p>
						</>
					) : (
						<>
							<h1>未连接 AMLL Bridge</h1>
							<p>请先打开壁纸目录中的 amll-player-wallpaper-bridge.exe</p>
							<p>然后让 AMLL 连接 ws://127.0.0.1:11444</p>
						</>
					)
				)}
			</div>
		</div>
	);
};
