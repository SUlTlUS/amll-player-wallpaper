import { useAtomValue } from "jotai";
import { type FC } from "react";
import { useTranslation } from "react-i18next";
import { wsProtocolConnectedAddrsAtom } from "../../states/appAtoms.ts";
import {
	wallpaperAmllConnectedAtom,
	wallpaperMediaFallbackActiveAtom,
	wallpaperShowBridgeNoticeAtom,
} from "../../states/wallpaperAtoms.ts";
import styles from "./index.module.css";

export const WallpaperBridgeNotice: FC = () => {
	const { t } = useTranslation();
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
						<h1>{t("wallpaper.notice.fallbackTitle")}</h1>
						<p>
							{bridgeConnected
								? t("wallpaper.notice.fallbackBridgeDesc")
								: t("wallpaper.notice.fallbackNoBridgeDesc")}
						</p>
					</>
				) : bridgeConnected ? (
					<>
						<h1>{t("wallpaper.notice.waitingTitle")}</h1>
						<p>{t("wallpaper.notice.waitingDesc")}</p>
						<p>{t("wallpaper.notice.waitingDetail")}</p>
					</>
				) : (
					<>
						<h1>{t("wallpaper.notice.noBridgeTitle")}</h1>
						<p>{t("wallpaper.notice.noBridgeDesc")}</p>
						<p>{t("wallpaper.notice.noBridgeDetail")}</p>
						<div className={styles.guide}>
							<h2>{t("wallpaper.notice.bridgeGuideTitle")}</h2>
							<ul>
								<li>{t("wallpaper.notice.bridgeHint")}</li>
								<li>{t("wallpaper.notice.bridgeTray")}</li>
								<li>{t("wallpaper.notice.bridgeAddrs")}</li>
								<li>{t("wallpaper.notice.bridgeReady")}</li>
								<li>{t("wallpaper.notice.fallbackInfo")}</li>
								<li>{t("wallpaper.notice.smtcInfo")}</li>
								<li>{t("wallpaper.notice.lyricSourceInfo")}</li>
								<li>{t("wallpaper.notice.lyricOffsetInfo")}</li>
							</ul>
						</div>
					</>
				)}
			</div>
		</div>
	);
};
