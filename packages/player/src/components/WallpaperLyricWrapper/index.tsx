import {
	isLyricPageOpenedAtom,
	PrebuiltLyricPlayer,
} from "@applemusic-like-lyrics/react-full";
import classnames from "classnames";
import { useAtomValue } from "jotai";
import { type FC, useLayoutEffect } from "react";
import { BottomLyricInfo } from "../BottomLyricInfo";
import styles from "../AMLLWrapper/index.module.css";
import "@applemusic-like-lyrics/core/style.css";
import "@applemusic-like-lyrics/react-full/style.css";

export const WallpaperLyricWrapper: FC = () => {
	const isLyricPageOpened = useAtomValue(isLyricPageOpenedAtom);

	useLayoutEffect(() => {
		if (isLyricPageOpened) {
			document.body.dataset.amllLyricsOpen = "";
		} else {
			delete document.body.dataset.amllLyricsOpen;
		}
	}, [isLyricPageOpened]);

	return (
		<div
			className={classnames(styles.lyricPage, isLyricPageOpened && styles.opened)}
			id="amll-lyric-player-wrapper"
		>
			<PrebuiltLyricPlayer
				id="amll-lyric-player"
				style={{ width: "100%", height: "100%" }}
				bottomLineSlot={<BottomLyricInfo />}
			/>
		</div>
	);
};

export default WallpaperLyricWrapper;
