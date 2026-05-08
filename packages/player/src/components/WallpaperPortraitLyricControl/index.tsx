import {
	hideLyricViewAtom,
	PrebuiltToggleIconButton,
} from "@applemusic-like-lyrics/react-full";
import { useAtom } from "jotai";
import { type FC } from "react";
import styles from "./index.module.css";

export const WallpaperPortraitLyricControl: FC = () => {
	const [hideLyricView, setHideLyricView] = useAtom(hideLyricViewAtom);

	return (
		<div className={styles.lyricControl}>
			<PrebuiltToggleIconButton
				type="lyrics"
				checked={!hideLyricView}
				onClick={() => setHideLyricView((value) => !value)}
			/>
		</div>
	);
};
