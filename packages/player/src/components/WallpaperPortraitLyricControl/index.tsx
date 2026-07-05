import {
	hideLyricViewAtom,
	PrebuiltToggleIconButton,
	PrebuiltToggleIconButtonType,
} from "@applemusic-like-lyrics/react-full";
import { useAtom } from "jotai";
import { type FC } from "react";
import styles from "./index.module.css";

export const WallpaperPortraitLyricControl: FC = () => {
	const [hideLyricView, setHideLyricView] = useAtom(hideLyricViewAtom);

	return (
		<div className={styles.lyricControl}>
			<PrebuiltToggleIconButton
				type={PrebuiltToggleIconButtonType.Lyrics}
				checked={!hideLyricView}
				onClick={() => setHideLyricView((value) => !value)}
			/>
		</div>
	);
};
