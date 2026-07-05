import { execFileSync } from "node:child_process";
import {
	copyFileSync,
	cpSync,
	existsSync,
	mkdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const playerDir = resolve(scriptDir, "..");
const workspaceDir = resolve(playerDir, "..", "..");
const outDir = resolve(
	playerDir,
	"dist-wallpaper-engine",
	"AMLL Player Wallpaper",
);
const bridgeExeCandidates = [
	resolve(
		playerDir,
		"src-tauri",
		"target",
		"release",
		"amll-player-wallpaper-bridge.exe",
	),
	resolve(
		workspaceDir,
		"target",
		"release",
		"amll-player-wallpaper-bridge.exe",
	),
];
const bridgeExe = join(outDir, "amll-player-wallpaper-bridge.exe");
const previewSource = resolve(playerDir, "src-tauri", "icons", "512x512.png");
const previewTarget = join(outDir, "preview.png");
const projectJsonPath = join(outDir, "project.json");

function assertInside(parent, child) {
	const relativePath = relative(parent, child);
	if (
		relativePath === "" ||
		relativePath.startsWith("..") ||
		relativePath.startsWith("/") ||
		relativePath.startsWith("\\")
	) {
		throw new Error(`${child} is outside ${parent}`);
	}
}

console.log("Building AMLL Player web wallpaper...");
execFileSync("pnpm", ["build"], {
	cwd: playerDir,
	env: {
		...process.env,
		AMLL_WALLPAPER_WEB: "1",
	},
	stdio: "inherit",
	shell: process.platform === "win32",
});
console.log("Building AMLL Player wallpaper bridge...");
execFileSync(
	"cargo",
	["build", "--release", "--bin", "amll-player-wallpaper-bridge"],
	{
		cwd: resolve(playerDir, "src-tauri"),
		stdio: "inherit",
		shell: process.platform === "win32",
	},
);

const builtBridgeExe = bridgeExeCandidates.find((candidate) =>
	existsSync(candidate),
);
if (!builtBridgeExe) {
	throw new Error(
		"Unable to find target release executable: amll-player-wallpaper-bridge.exe",
	);
}

assertInside(playerDir, outDir);
try {
	rmSync(outDir, { force: true, recursive: true });
} catch (err) {
	if (err?.code !== "EPERM" && err?.code !== "EBUSY") {
		throw err;
	}
	console.warn(
		`Unable to clear locked output directory, updating files in place: ${outDir}`,
	);
}
mkdirSync(outDir, { recursive: true });

cpSync(resolve(playerDir, "dist"), outDir, { recursive: true });
try {
	copyFileSync(builtBridgeExe, bridgeExe);
} catch (err) {
	if (
		(err?.code !== "EPERM" && err?.code !== "EBUSY") ||
		!existsSync(bridgeExe)
	) {
		throw err;
	}
	console.warn(
		`Unable to update locked bridge executable, keeping existing file: ${bridgeExe}`,
	);
}
copyFileSync(previewSource, previewTarget);

const projectJson = {
	description:
		"AMLL Player packaged as a Wallpaper Engine web wallpaper. / AMLL Player Wallpaper Engine 网页壁纸。",
	file: "wallpaper.html",
	general: {
		properties: {
			schemecolor: {
				order: 0,
				text: "ui_browse_properties_scheme_color",
				type: "color",
				value: "0 0 0",
			},
			showbridgenotice: {
				order: 1,
				text: "显示启动提示 / Show bridge notice",
				type: "bool",
				value: true,
			},
			bridgehint: {
				order: 2,
				text: "Bridge 启动提示 / Bridge startup hint",
				type: "textinput",
				value: [
					"请先打开壁纸目录中的 amll-player-wallpaper-bridge.exe。",
					"",
					"Open amll-player-wallpaper-bridge.exe in this wallpaper folder first.",
				].join("\n"),
			},
			bridgeguide: {
				order: 3,
				text: "Bridge 操作指南 / Bridge operation guide",
				type: "textinput",
				value: [
					"Bridge 会在系统托盘运行。",
					"",
					"AMLL 连接 ws://127.0.0.1:11444。",
					"",
					"壁纸自动连接 ws://127.0.0.1:11445。",
					"",
					"成功后网页提示会消失。",
					"",
					"Bridge runs in the system tray.",
					"",
					"Connect AMLL to ws://127.0.0.1:11444.",
					"",
					"The wallpaper connects to ws://127.0.0.1:11445.",
					"",
					"The notice hides after Bridge is ready.",
					"",
					"未打开 Bridge 时，壁纸会自动使用 Wallpaper Engine 系统媒体信息作为降级显示。",
					"",
					"When Bridge is not running, the wallpaper falls back to Wallpaper Engine system media information.",
					"",
					"Bridge 已打开但 AMLL 未连接时，播放按钮会控制 Windows 系统媒体会话。",
					"",
					"When Bridge is running but AMLL is not connected, playback buttons control the Windows system media session.",
					"",
					"AMLL 未连接时，壁纸会尝试通过系统媒体歌名从 AMLL TTML DB 获取逐词歌词。",
					"",
					"When AMLL is not connected, the wallpaper tries to fetch lyrics using the configured source priority.",
					"",
					"歌词源优先级可以在网页右侧的歌词源入口中调整。",
					"",
					"The lyric source priority can be changed from the lyric source button on the right side of the web page.",
					"",
					"歌词偏移量：正数让歌词晚一点显示，负数让歌词早一点显示。",
					"",
					"Lyric offset: positive values delay lyrics, negative values show lyrics earlier.",
				].join("\n"),
			},
			customsongname: {
				order: 4,
				text: "自定义歌名 / Custom song name",
				type: "textinput",
				value: "Waiting for AMLL bridge...",
			},
			lowfreqbganim: {
				order: 5,
				text: "低频背景动效 / Low-freq background animation",
				type: "bool",
				value: true,
			},
			hideplaybackcontrols: {
				order: 6,
				text: "隐藏播放控件 / Hide playback controls",
				type: "bool",
				value: false,
			},
			showtranslatedlyrics: {
				order: 7,
				text: "显示中文翻译歌词 / Show translated lyrics",
				type: "bool",
				value: true,
			},
			lyricplaybackoffset: {
				order: 8,
				text: "歌词播放进度偏移量（毫秒） / Lyric playback offset (ms)",
				type: "slider",
				min: -5000,
				max: 5000,
				value: 0,
			},
		},
	},
	preview: "preview.png",
	tags: ["Music"],
	title: "AMLL Player Wallpaper",
	type: "web",
	version: 0,
	visibility: "private",
};

writeFileSync(projectJsonPath, `${JSON.stringify(projectJson, null, "\t")}\n`);

writeFileSync(
	join(outDir, "README-CN.txt"),
	`\uFEFF${[
		"AMLL Player Wallpaper Engine 网页壁纸 / Web wallpaper.",
		"",
		"Wallpaper Engine 会以网页壁纸方式加载 wallpaper.html。",
		"Wallpaper Engine loads wallpaper.html as a web wallpaper.",
		"",
		"使用前请先打开壁纸目录中的 amll-player-wallpaper-bridge.exe。",
		"Before using the wallpaper, open amll-player-wallpaper-bridge.exe in this wallpaper folder.",
		"",
		"Bridge 会在系统托盘运行，右键托盘图标并选择 Exit Bridge 可以关闭。",
		"Bridge runs in the system tray. Right-click its tray icon and choose Exit Bridge to close it.",
		"",
		"Bridge 保留原 AMLL WS Protocol 监听地址：127.0.0.1:11444。",
		"Bridge keeps the original AMLL WS Protocol listener at 127.0.0.1:11444.",
		"",
		"网页壁纸连接 Bridge 的地址：127.0.0.1:11445。",
		"The web wallpaper connects to Bridge at 127.0.0.1:11445.",
		"",
		"未打开 Bridge 时，壁纸会自动读取 Wallpaper Engine 的系统媒体信息作为降级显示。",
		"When Bridge is not running, the wallpaper automatically falls back to Wallpaper Engine system media information.",
		"",
		"Bridge 已打开但 AMLL 未连接时，播放按钮会控制 Windows 系统媒体会话。",
		"When Bridge is running but AMLL is not connected, playback buttons control the Windows system media session.",
		"",
		"AMLL 未连接时，壁纸会尝试通过系统媒体歌名从 AMLL TTML DB 获取逐词歌词。",
		"When AMLL is not connected, the wallpaper tries to fetch lyrics using the configured source priority.",
		"",
		"当前可选歌词源：AMLL TTML DB、QQ 音乐、网易云。可在网页右侧的歌词源入口中调整优先级。",
		"Available lyric sources: AMLL TTML DB, QQ Music, and NetEase. The priority can be changed from the lyric source button on the right side of the web page.",
		"",
		"歌词播放进度偏移量单位为毫秒，正数让歌词晚一点显示，负数让歌词早一点显示。",
		"The lyric playback offset is in milliseconds. Positive values delay lyrics, negative values show lyrics earlier.",
		"",
		"默认封面图在网页右下角选择，选择后会保存到本地浏览器存储。",
		"Choose the default cover from the bottom-right button on the web page. The selected image is saved in local browser storage.",
		"",
		"Wallpaper Engine 属性：显示启动提示、Bridge 启动提示、Bridge 操作指南、自定义歌名、低频背景动效、隐藏播放控件、显示中文翻译歌词、歌词播放进度偏移量。",
		"Wallpaper Engine properties: Show bridge notice, Bridge startup hint, Bridge operation guide, Custom song name, Low-freq background animation, Hide playback controls, Show translated lyrics, Lyric playback offset.",
		"",
		"未连接 Bridge 且没有系统媒体信息时，网页会显示大字提示，不再尝试从 WebView 启动外部程序。",
		"When Bridge is disconnected and no system media information is available, the web page shows a large notice and does not try to launch external programs from the WebView.",
		"",
	].join("\r\n")}`,
);

console.log(`Wallpaper Engine project written to: ${outDir}`);
