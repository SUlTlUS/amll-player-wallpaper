import "@radix-ui/themes/styles.css";
import { Theme } from "@radix-ui/themes";
import { isLyricPageOpenedAtom } from "@applemusic-like-lyrics/react-full";
import { useAtomValue, useSetAtom } from "jotai";
import { StrictMode, useEffect } from "react";
import { WallpaperBridgeNotice } from "./components/WallpaperBridgeNotice/index.tsx";
import { WallpaperBridgeMusicContext } from "./components/WallpaperBridgeMusicContext/index.tsx";
import { WallpaperEngineSettings } from "./components/WallpaperEngineSettings/index.tsx";
import { WallpaperLyricOffsetContext } from "./components/WallpaperLyricOffsetContext/index.tsx";
import { WallpaperSidePanel } from "./components/WallpaperSidePanel/index.tsx";
import { WallpaperMediaFallback } from "./components/WallpaperMediaFallback/index.tsx";
import { WallpaperPortraitLyricControl } from "./components/WallpaperPortraitLyricControl/index.tsx";
import { WallpaperTtmlDbLyricContext } from "./components/WallpaperTtmlDbLyricContext/index.tsx";
import WallpaperLyricWrapper from "./components/WallpaperLyricWrapper/index.tsx";
import {
	hasBackgroundAtom,
	isDarkThemeAtom,
} from "./states/appAtoms.ts";
import { wallpaperHidePlaybackControlsAtom, wallpaperLowFreqBgAnimAtom } from "./states/wallpaperAtoms.ts";
import styles from "./WallpaperApp.module.css";

function WallpaperApp() {
	const setLyricPageOpened = useSetAtom(isLyricPageOpenedAtom);
	const isDarkTheme = useAtomValue(isDarkThemeAtom);
	const hasBackground = useAtomValue(hasBackgroundAtom);
	const hidePlaybackControls = useAtomValue(wallpaperHidePlaybackControlsAtom);
	const lowFreqBgAnim = useAtomValue(wallpaperLowFreqBgAnimAtom);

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
						data-low-freq-bg-anim={lowFreqBgAnim ? "true" : "false"}
					>
						<WallpaperLyricWrapper />
						<WallpaperBridgeNotice />
						<WallpaperSidePanel />
						<WallpaperPortraitLyricControl />
					</div>
				</Theme>
			</StrictMode>
		</>
	);
}

export default WallpaperApp;
