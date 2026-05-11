import "@radix-ui/themes/styles.css";
import { Theme } from "@radix-ui/themes";
import { isLyricPageOpenedAtom } from "@applemusic-like-lyrics/react-full";
import { useAtomValue, useSetAtom } from "jotai";
import { StrictMode, useEffect, useLayoutEffect } from "react";
import { useTranslation } from "react-i18next";
import { WallpaperBridgeNotice } from "./components/WallpaperBridgeNotice/index.tsx";
import { WallpaperBridgeMusicContext } from "./components/WallpaperBridgeMusicContext/index.tsx";
import { WallpaperDefaultCoverPicker } from "./components/WallpaperDefaultCoverPicker/index.tsx";
import { WallpaperEngineSettings } from "./components/WallpaperEngineSettings/index.tsx";
import { WallpaperLyricOffsetContext } from "./components/WallpaperLyricOffsetContext/index.tsx";
import { WallpaperMediaFallback } from "./components/WallpaperMediaFallback/index.tsx";
import { WallpaperPortraitLyricControl } from "./components/WallpaperPortraitLyricControl/index.tsx";
import { WallpaperTtmlDbLyricContext } from "./components/WallpaperTtmlDbLyricContext/index.tsx";
import WallpaperLyricWrapper from "./components/WallpaperLyricWrapper/index.tsx";
import {
	displayLanguageAtom,
	hasBackgroundAtom,
	isDarkThemeAtom,
} from "./states/appAtoms.ts";
import { wallpaperHidePlaybackControlsAtom } from "./states/wallpaperAtoms.ts";
import styles from "./WallpaperApp.module.css";

function WallpaperApp() {
	const setLyricPageOpened = useSetAtom(isLyricPageOpenedAtom);
	const displayLanguage = useAtomValue(displayLanguageAtom);
	const isDarkTheme = useAtomValue(isDarkThemeAtom);
	const hasBackground = useAtomValue(hasBackgroundAtom);
	const hidePlaybackControls = useAtomValue(wallpaperHidePlaybackControlsAtom);
	const { i18n } = useTranslation();

	useLayoutEffect(() => {
		i18n.changeLanguage(displayLanguage);
	}, [displayLanguage, i18n]);

	useEffect(() => {
		setLyricPageOpened(true);
	}, [setLyricPageOpened]);

	return (
		<>
			<WallpaperEngineSettings />
			<WallpaperBridgeMusicContext />
			<WallpaperMediaFallback />
			<WallpaperTtmlDbLyricContext />
			<WallpaperLyricOffsetContext />
			<StrictMode>
				<Theme
					appearance={isDarkTheme ? "dark" : "light"}
					panelBackground="solid"
					hasBackground={hasBackground}
					className={styles.radixTheme}
				>
					<div
						className={styles.wallpaperStage}
						data-hide-playback-controls={hidePlaybackControls ? "true" : "false"}
					>
						<WallpaperLyricWrapper />
						<WallpaperBridgeNotice />
						<WallpaperDefaultCoverPicker />
						<WallpaperPortraitLyricControl />
					</div>
				</Theme>
			</StrictMode>
		</>
	);
}

export default WallpaperApp;
