use std::{
    io::Write,
    net::SocketAddr,
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
    time::SystemTime,
};

use amll_player_core::AudioInfo;
use anyhow::Context;
use ffmpeg_next as ffmpeg;
use serde::*;
use serde_json::Value;
use tauri::{
    AppHandle, Manager, PhysicalSize, Runtime, Size, State, WebviewWindowBuilder, ipc::Channel,
    path::BaseDirectory, utils::config::WindowEffectsConfig, window::Effect,
};
use tokio::sync::RwLock;
use tracing::*;
#[cfg(target_os = "windows")]
use windows::Win32::{
    Foundation::{HWND as NativeHWND, RECT},
    UI::WindowsAndMessaging::{
        GA_ROOT, GWL_EXSTYLE, GWL_STYLE, GetAncestor, GetClassNameW, GetClientRect,
        GetWindowLongPtrW, GetWindowRect, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOZORDER,
        SWP_SHOWWINDOW, SetWindowLongPtrW, SetWindowPos, WS_BORDER, WS_CAPTION, WS_CHILD,
        WS_CLIPCHILDREN, WS_CLIPSIBLINGS, WS_DLGFRAME, WS_EX_APPWINDOW, WS_EX_NOACTIVATE,
        WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
    },
};
#[cfg(target_os = "windows")]
use windows_tauri::Win32::Foundation::HWND;

use crate::server::AMLLWebSocketServer;

mod player;
mod screen_capture;
mod server;

#[cfg(target_os = "windows")]
mod taskbar_lyric;
#[cfg(target_os = "windows")]
mod theme_watcher;

pub type AMLLWebSocketServerWrapper = RwLock<AMLLWebSocketServer>;
pub type AMLLWebSocketServerState<'r> = State<'r, AMLLWebSocketServerWrapper>;

static FORCE_WALLPAPER_MODE: AtomicBool = AtomicBool::new(false);

fn wallpaper_debug_log_paths() -> Vec<PathBuf> {
    let mut paths = Vec::new();

    if let Ok(exe_path) = std::env::current_exe()
        && let Some(exe_dir) = exe_path.parent()
    {
        paths.push(exe_dir.join("amll-player-wallpaper-debug.log"));
    }

    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        paths.push(
            PathBuf::from(local_app_data)
                .join("AMLL Player")
                .join("amll-player-wallpaper-debug.log"),
        );
    }

    paths.push(std::env::temp_dir().join("amll-player-wallpaper-debug.log"));
    paths
}

fn append_wallpaper_debug_log(message: impl AsRef<str>) {
    let line = format!("[{:?}] {}\n", SystemTime::now(), message.as_ref());

    for path in wallpaper_debug_log_paths() {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }

        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
        {
            let _ = file.write_all(line.as_bytes());
        }
    }
}

#[tauri::command]
fn wallpaper_debug_log(message: String) {
    append_wallpaper_debug_log(format!("frontend: {message}"));
}

fn is_wallpaper_mode() -> bool {
    if FORCE_WALLPAPER_MODE.load(Ordering::Relaxed) {
        return true;
    }

    let has_wallpaper_arg = std::env::args().any(|arg| {
        arg.eq_ignore_ascii_case("--wallpaper") || arg.eq_ignore_ascii_case("/wallpaper")
    });
    let has_wallpaper_env = std::env::var("AMLL_PLAYER_WALLPAPER")
        .map(|value| {
            let value = value.to_ascii_lowercase();
            matches!(value.as_str(), "1" | "true" | "yes" | "on")
        })
        .unwrap_or(false);
    let has_wallpaper_exe_name = std::env::current_exe()
        .ok()
        .and_then(|path| {
            path.file_stem()
                .map(|name| name.to_string_lossy().to_ascii_lowercase())
        })
        .map(|name| name.contains("wallpaper"))
        .unwrap_or(false);

    has_wallpaper_arg || has_wallpaper_env || has_wallpaper_exe_name
}

#[cfg(target_os = "windows")]
fn wallpaper_engine_parent_hwnd() -> Option<HWND> {
    let mut args = std::env::args();
    while let Some(arg) = args.next() {
        if arg.eq_ignore_ascii_case("-parentHWND")
            || arg.eq_ignore_ascii_case("--parentHWND")
            || arg.eq_ignore_ascii_case("/parentHWND")
        {
            let Some(value) = args.next() else {
                append_wallpaper_debug_log("parentHWND argument found without value");
                return None;
            };

            let parsed = value
                .strip_prefix("0x")
                .or_else(|| value.strip_prefix("0X"))
                .map(|hex| usize::from_str_radix(hex, 16))
                .unwrap_or_else(|| value.parse::<usize>());

            return match parsed {
                Ok(handle) if handle != 0 => {
                    append_wallpaper_debug_log(format!(
                        "parsed Wallpaper Engine parentHWND={handle}"
                    ));
                    Some(HWND(handle as *mut core::ffi::c_void))
                }
                Ok(_) => {
                    append_wallpaper_debug_log("parentHWND value is zero");
                    None
                }
                Err(err) => {
                    append_wallpaper_debug_log(format!(
                        "failed to parse parentHWND value {value:?}: {err}"
                    ));
                    None
                }
            };
        }
    }

    None
}

#[cfg(target_os = "windows")]
fn is_wallpaper_engine_child_window() -> bool {
    let mut args = std::env::args();
    while let Some(arg) = args.next() {
        if arg.eq_ignore_ascii_case("-parentHWND")
            || arg.eq_ignore_ascii_case("--parentHWND")
            || arg.eq_ignore_ascii_case("/parentHWND")
        {
            return args.next().is_some();
        }
    }

    false
}

#[cfg(target_os = "windows")]
fn hwnd_class_name(hwnd: NativeHWND) -> String {
    if hwnd.is_invalid() {
        return String::new();
    }

    let mut buffer = [0u16; 256];
    let len = unsafe { GetClassNameW(hwnd, &mut buffer) };
    if len <= 0 {
        return String::new();
    }

    String::from_utf16_lossy(&buffer[..len as usize])
}

#[cfg(target_os = "windows")]
fn is_wallpaper_engine_editor_preview_parent(parent: HWND) -> bool {
    let parent_hwnd = NativeHWND(parent.0);
    let root_hwnd = unsafe { GetAncestor(parent_hwnd, GA_ROOT) };
    let parent_class = hwnd_class_name(parent_hwnd);
    let root_class = hwnd_class_name(root_hwnd);
    let is_editor_preview = root_class.eq_ignore_ascii_case("WPEUIPreview")
        || parent_class.eq_ignore_ascii_case("WPEUIPreview");

    append_wallpaper_debug_log(format!(
        "wallpaper parent hwnd classes: parent={parent:?}; parent_class={parent_class:?}; root={root_hwnd:?}; root_class={root_class:?}; editor_preview={is_editor_preview}"
    ));

    is_editor_preview
}

#[cfg(target_os = "windows")]
fn should_skip_wallpaper_engine_editor_preview() -> bool {
    wallpaper_engine_parent_hwnd()
        .map(is_wallpaper_engine_editor_preview_parent)
        .unwrap_or(false)
}

#[cfg(target_os = "windows")]
fn fit_window_to_wallpaper_parent<R: Runtime>(
    win: &tauri::WebviewWindow<R>,
    parent: HWND,
) -> tauri::Result<()> {
    let hwnd = win.hwnd()?;
    let parent_hwnd = NativeHWND(parent.0);
    let child_hwnd = NativeHWND(hwnd.0);

    let mut rect = RECT::default();
    let client_rect_result = unsafe { GetClientRect(parent_hwnd, &mut rect) };
    let (width, height) = client_rect_result
        .as_ref()
        .map(|_| {
            (
                (rect.right - rect.left).max(1),
                (rect.bottom - rect.top).max(1),
            )
        })
        .unwrap_or((1280, 720));

    let set_size_result = win.set_size(Size::Physical(PhysicalSize::new(
        width as u32,
        height as u32,
    )));
    let set_pos_result = unsafe {
        SetWindowPos(
            child_hwnd,
            None,
            0,
            0,
            width,
            height,
            SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
        )
    };
    let mut child_client_rect = RECT::default();
    let child_client_rect_result = unsafe { GetClientRect(child_hwnd, &mut child_client_rect) };
    let mut child_window_rect = RECT::default();
    let child_window_rect_result = unsafe { GetWindowRect(child_hwnd, &mut child_window_rect) };

    append_wallpaper_debug_log(format!(
        "fit wallpaper child window: parent={parent:?}; hwnd={hwnd:?}; parent_client={client_rect_result:?}; parent_rect=({}, {}, {}, {}); set_size={set_size_result:?}; set_pos={set_pos_result:?}; child_client={child_client_rect_result:?}/({}, {}, {}, {}); child_window={child_window_rect_result:?}/({}, {}, {}, {}); inner_size={:?}",
        rect.left,
        rect.top,
        rect.right,
        rect.bottom,
        child_client_rect.left,
        child_client_rect.top,
        child_client_rect.right,
        child_client_rect.bottom,
        child_window_rect.left,
        child_window_rect.top,
        child_window_rect.right,
        child_window_rect.bottom,
        win.inner_size(),
    ));

    Ok(())
}

#[cfg(target_os = "windows")]
fn prepare_wallpaper_child_window<R: Runtime>(
    win: &tauri::WebviewWindow<R>,
    parent: HWND,
) -> tauri::Result<()> {
    let hwnd = win.hwnd()?;
    let child_hwnd = NativeHWND(hwnd.0);

    let old_style = unsafe { GetWindowLongPtrW(child_hwnd, GWL_STYLE) };
    let frame_style_bits = (WS_POPUP.0
        | WS_CAPTION.0
        | WS_BORDER.0
        | WS_DLGFRAME.0
        | WS_THICKFRAME.0
        | WS_SYSMENU.0
        | WS_MINIMIZEBOX.0
        | WS_MAXIMIZEBOX.0) as isize;
    let new_style = (old_style & !frame_style_bits)
        | WS_CHILD.0 as isize
        | WS_CLIPSIBLINGS.0 as isize
        | WS_CLIPCHILDREN.0 as isize;
    let set_style_result = unsafe { SetWindowLongPtrW(child_hwnd, GWL_STYLE, new_style) };
    let old_ex_style = unsafe { GetWindowLongPtrW(child_hwnd, GWL_EXSTYLE) };
    let new_ex_style = old_ex_style & !((WS_EX_APPWINDOW.0 | WS_EX_NOACTIVATE.0) as isize);
    let set_ex_style_result = unsafe { SetWindowLongPtrW(child_hwnd, GWL_EXSTYLE, new_ex_style) };
    let root_after = unsafe { GetAncestor(child_hwnd, GA_ROOT) };

    append_wallpaper_debug_log(format!(
        "prepare wallpaper child after build: parent={parent:?}; hwnd={hwnd:?}; old_style=0x{old_style:x}; new_style=0x{new_style:x}; set_style_result=0x{set_style_result:x}; old_ex_style=0x{old_ex_style:x}; new_ex_style=0x{new_ex_style:x}; set_ex_style_result=0x{set_ex_style_result:x}; root_after={root_after:?}; root_after_class={:?}",
        hwnd_class_name(root_after),
    ));

    fit_window_to_wallpaper_parent(win, parent)
}

pub fn run_wallpaper() {
    FORCE_WALLPAPER_MODE.store(true, Ordering::Relaxed);
    append_wallpaper_debug_log("run_wallpaper: forced wallpaper mode");
    run();
}

// Learn more about Tauri commands at https://tauri.app/v1/guides/features/command
#[tauri::command]
async fn ws_reopen_connection(
    addr: &str,
    ws: AMLLWebSocketServerState<'_>,
    channel: Channel<ws_protocol::v2::Payload>,
    drop_audio_data: Option<bool>,
) -> Result<(), String> {
    let drop_audio_data = drop_audio_data.unwrap_or(false);
    if is_wallpaper_mode() {
        append_wallpaper_debug_log(format!(
            "ws_reopen_connection: addr={addr}; drop_audio_data={drop_audio_data}"
        ));
    }
    ws.write()
        .await
        .reopen(addr.to_string(), channel, drop_audio_data);
    Ok(())
}

#[tauri::command]
async fn ws_close_connection(ws: AMLLWebSocketServerState<'_>) -> Result<(), String> {
    ws.write().await.close().await;
    Ok(())
}

#[tauri::command]
async fn ws_get_connections(ws: AMLLWebSocketServerState<'_>) -> Result<Vec<SocketAddr>, String> {
    let server_guard = ws.read().await;
    let connections = server_guard.get_connections().await;
    Ok(connections)
}

#[tauri::command]
async fn ws_broadcast_payload(
    ws: AMLLWebSocketServerState<'_>,
    payload: ws_protocol::v2::Payload,
) -> Result<(), String> {
    ws.write().await.broadcast_payload(payload).await;
    Ok(())
}

#[tauri::command]
fn restart_app<R: Runtime>(app: AppHandle<R>) {
    tauri::process::restart(&app.env())
}

#[tauri::command]
fn set_window_always_on_top<R: Runtime>(enabled: bool, app: AppHandle<R>) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        if let Some(window) = app.get_webview_window("main") {
            window.set_always_on_top(enabled).map_err(|e| e.to_string())
        } else {
            Err("Main window not found.".to_string())
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (enabled, app);
        Err("Unsupported on this platform.".to_string())
    }
}

#[derive(Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MusicInfo {
    pub name: String,
    pub artist: String,
    pub album: String,
    pub lyric_format: String,
    pub lyric: String,
    pub comment: String,
    pub cover: Vec<u8>,
    pub duration: f64,
}

impl From<AudioInfo> for MusicInfo {
    fn from(v: AudioInfo) -> Self {
        Self {
            name: v.name,
            artist: v.artist,
            album: v.album,
            lyric_format: if v.lyric.is_empty() {
                "".into()
            } else {
                "lrc".into()
            },
            lyric: v.lyric,
            comment: v.comment,
            cover: v.cover.unwrap_or_default(),
            duration: v.duration,
        }
    }
}

#[tauri::command]
async fn resolve_content_uri(
    file_path: tauri_plugin_fs::FilePath,
    fs: State<'_, tauri_plugin_fs::Fs<tauri::Wry>>,
    app: AppHandle,
) -> Result<String, String> {
    // If it's already a real filesystem path, return it directly
    if let Some(p) = file_path.as_path() {
        return Ok(p.to_string_lossy().into_owned());
    }

    // For content:// URIs (Android), use the fs plugin to open via ContentResolver,
    // then copy to app data dir so FFmpeg can access the real file path.
    let uri_string = match &file_path {
        tauri_plugin_fs::FilePath::Url(u) => u.to_string(),
        tauri_plugin_fs::FilePath::Path(p) => p.to_string_lossy().into_owned(),
    };

    // Determine file extension from URI
    let ext = uri_string
        .rsplit('/')
        .next()
        .and_then(|segment| {
            let decoded = urlencoding::decode(segment).unwrap_or(segment.into());
            let name = decoded.rsplit('/').next().unwrap_or(&decoded);
            name.rsplit('.').next().map(|e| e.to_lowercase())
        })
        .filter(|e| {
            ["mp3", "flac", "wav", "m4a", "aac", "ogg", "wma", "opus"].contains(&e.as_str())
        })
        .unwrap_or_else(|| "audio".to_string());

    // Create a hash-based filename to avoid duplicates
    let uri_hash = format!("{:x}", md5::compute(uri_string.as_bytes()));
    let filename = format!("{uri_hash}.{ext}");

    // Build target directory: app_data_dir/music_cache/
    let data_dir = app
        .path()
        .resolve("music_cache", BaseDirectory::AppData)
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    std::fs::create_dir_all(&data_dir)
        .map_err(|e| format!("Failed to create music_cache dir: {e}"))?;

    let target_path = data_dir.join(&filename);

    // If already cached, return directly
    if target_path.exists() {
        return Ok(target_path.to_string_lossy().into_owned());
    }

    // Open the content:// URI via tauri-plugin-fs (uses ContentResolver on Android)
    let mut open_opts = tauri_plugin_fs::OpenOptions::new();
    open_opts.read(true);
    let mut src_file = fs
        .open(file_path, open_opts)
        .map_err(|e| format!("Failed to open content URI: {e}"))?;

    let mut dst_file = std::fs::File::create(&target_path)
        .map_err(|e| format!("Failed to create cache file: {e}"))?;

    std::io::copy(&mut src_file, &mut dst_file).map_err(|e| {
        // Clean up partial file on failure
        let _ = std::fs::remove_file(&target_path);
        format!("Failed to copy file: {e}")
    })?;

    info!("Resolved content URI to: {}", target_path.display());
    Ok(target_path.to_string_lossy().into_owned())
}

#[tauri::command]
async fn read_local_music_metadata(
    file_path: tauri_plugin_fs::FilePath,
    fs: State<'_, tauri_plugin_fs::Fs<tauri::Wry>>,
) -> Result<MusicInfo, String> {
    let path_clone = file_path
        .as_path()
        .context("Invalid file path")
        .map_err(|e| e.to_string())?
        .to_path_buf();

    let audio_info = tokio::task::spawn_blocking(move || -> anyhow::Result<AudioInfo> {
        let mut input_ctx = ffmpeg::format::input(&path_clone)
            .with_context(|| format!("无法打开文件: {}", path_clone.display()))?;
        let mut info = amll_player_core::utils::read_audio_info(&mut input_ctx);
        if let Some(stream) = input_ctx.streams().best(ffmpeg::media::Type::Audio) {
            let time_base = stream.time_base();
            let duration = stream.duration();
            info.duration = duration as f64 * time_base.0 as f64 / time_base.1 as f64;
        }
        Ok(info)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;

    let mut music_info: MusicInfo = audio_info.into();

    if let Some(file_path_ref) = file_path.as_path()
        && music_info.lyric.is_empty()
    {
        const LYRIC_FILE_EXTENSIONS: &[&str] = &["ttml", "lys", "yrc", "qrc", "eslrc", "lrc"];
        for ext in LYRIC_FILE_EXTENSIONS {
            let lyric_file_path = file_path_ref.with_extension(ext);
            if lyric_file_path.exists() {
                if let Ok(lyric) = fs.read_to_string(&lyric_file_path) {
                    music_info.lyric_format = ext.to_string();
                    music_info.lyric = lyric;
                    break;
                } else {
                    warn!("歌词文件存在但读取失败: {}", lyric_file_path.display());
                }
            }
        }
    }

    Ok(music_info)
}

async fn create_common_win<'a>(
    app: &'a AppHandle,
    url: tauri::WebviewUrl,
    label: &str,
    wallpaper_mode: bool,
) -> tauri::WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let win = WebviewWindowBuilder::new(app, label, url);
    #[cfg(target_os = "windows")]
    let wallpaper_parent_hwnd = if wallpaper_mode {
        wallpaper_engine_parent_hwnd()
    } else {
        None
    };
    #[cfg(target_os = "windows")]
    let win = win.transparent(!wallpaper_mode);
    #[cfg(target_os = "windows")]
    let win = if let Some(parent) = wallpaper_parent_hwnd {
        append_wallpaper_debug_log(format!(
            "creating wallpaper window with parent_raw={parent:?}"
        ));
        win.parent_raw(parent)
    } else {
        win
    };
    #[cfg(not(desktop))]
    let win = win;

    #[cfg(desktop)]
    let win = {
        #[cfg(target_os = "windows")]
        let win = if wallpaper_parent_hwnd.is_some() {
            win
        } else {
            win.center()
        };
        #[cfg(not(target_os = "windows"))]
        let win = if wallpaper_mode { win } else { win.center() };

        win.inner_size(
            if wallpaper_mode { 1280.0 } else { 800.0 },
            if wallpaper_mode { 720.0 } else { 600.0 },
        )
        .effects(WindowEffectsConfig {
            effects: if wallpaper_mode {
                Vec::new()
            } else {
                vec![Effect::Tabbed, Effect::Mica]
            },
            ..Default::default()
        })
        .theme(None)
        .title({
            if wallpaper_mode {
                "AMLL Player Wallpaper"
            } else {
                #[cfg(target_os = "macos")]
                {
                    ""
                }
                #[cfg(not(target_os = "macos"))]
                {
                    "AMLL Player"
                }
            }
        })
        .visible({
            if wallpaper_mode {
                true
            } else {
                #[cfg(target_os = "macos")]
                {
                    true
                }
                #[cfg(not(target_os = "macos"))]
                {
                    false
                }
            }
        })
        .decorations({
            if wallpaper_mode {
                #[cfg(target_os = "windows")]
                {
                    wallpaper_parent_hwnd.is_none()
                }
                #[cfg(not(target_os = "windows"))]
                {
                    true
                }
            } else {
                #[cfg(target_os = "macos")]
                {
                    true
                }
                #[cfg(not(target_os = "macos"))]
                {
                    false
                }
            }
        })
        .skip_taskbar({
            #[cfg(target_os = "windows")]
            {
                wallpaper_parent_hwnd.is_some()
            }
            #[cfg(not(target_os = "windows"))]
            {
                false
            }
        })
        .resizable({
            #[cfg(target_os = "windows")]
            {
                wallpaper_parent_hwnd.is_none()
            }
            #[cfg(not(target_os = "windows"))]
            {
                true
            }
        })
        .maximizable({
            #[cfg(target_os = "windows")]
            {
                wallpaper_parent_hwnd.is_none()
            }
            #[cfg(not(target_os = "windows"))]
            {
                true
            }
        })
        .minimizable({
            #[cfg(target_os = "windows")]
            {
                wallpaper_parent_hwnd.is_none()
            }
            #[cfg(not(target_os = "windows"))]
            {
                true
            }
        })
        .focusable({
            if wallpaper_mode {
                true
            } else {
                #[cfg(target_os = "windows")]
                {
                    true
                }
                #[cfg(not(target_os = "windows"))]
                {
                    true
                }
            }
        })
    };

    #[cfg(target_os = "macos")]
    let win = win.title_bar_style(tauri::TitleBarStyle::Overlay);

    win
}

async fn recreate_window(app: &AppHandle, label: &str, path: Option<&str>) {
    info!("Recreating window: {}", label);
    let wallpaper_mode = is_wallpaper_mode() && label == "main";
    #[cfg(target_os = "windows")]
    let wallpaper_engine_child_window = wallpaper_mode && is_wallpaper_engine_child_window();
    #[cfg(not(target_os = "windows"))]
    let wallpaper_engine_child_window = false;

    if let Some(win) = app.get_webview_window(label) {
        #[cfg(desktop)]
        {
            if wallpaper_engine_child_window {
                #[cfg(target_os = "windows")]
                if let Some(parent) = wallpaper_engine_parent_hwnd() {
                    let _ = prepare_wallpaper_child_window(&win, parent);
                }
                append_wallpaper_debug_log(
                    "existing wallpaper child window prepared without focus",
                );
            } else {
                let _ = win.show();
                let _ = win.set_focus();
            }
        }
        return;
    }
    #[cfg(debug_assertions)]
    let url = {
        let path = path.unwrap_or(if wallpaper_mode { "wallpaper.html" } else { "" });
        tauri::WebviewUrl::External(
            app.config()
                .build
                .dev_url
                .clone()
                .unwrap()
                .join(path)
                .expect("Failed to create external URL"),
        )
    };
    if wallpaper_mode {
        append_wallpaper_debug_log(format!(
            "recreate_window: label={label}; path={path:?}; wallpaper_mode={wallpaper_mode}; wallpaper_engine_child_window={wallpaper_engine_child_window}"
        ));
    }
    #[cfg(not(debug_assertions))]
    let url = tauri::WebviewUrl::App(
        path.unwrap_or(if wallpaper_mode {
            "wallpaper.html"
        } else {
            "index.html"
        })
        .into(),
    );
    let win = create_common_win(app, url, label, wallpaper_mode).await;

    let win = win.build().expect("can't show original window");
    if wallpaper_engine_child_window {
        let mut hwnd_available = win.hwnd().is_ok();
        for attempt in 1..=10 {
            if hwnd_available {
                break;
            }

            append_wallpaper_debug_log(format!(
                "wallpaper child hwnd unavailable after build, retry {attempt}"
            ));
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            hwnd_available = win.hwnd().is_ok();
        }

        if !hwnd_available {
            let hwnd_result = win.hwnd();
            append_wallpaper_debug_log(format!(
                "wallpaper child hwnd unavailable, exiting to avoid blocking Wallpaper Engine: {hwnd_result:?}"
            ));
            std::process::exit(1);
        }
    }

    #[cfg(target_os = "windows")]
    let fit_wallpaper_result = if wallpaper_engine_child_window {
        wallpaper_engine_parent_hwnd()
            .map(|parent| prepare_wallpaper_child_window(&win, parent))
            .unwrap_or(Ok(()))
    } else {
        Ok(())
    };
    #[cfg(not(target_os = "windows"))]
    let fit_wallpaper_result: tauri::Result<()> = Ok(());

    if wallpaper_mode {
        append_wallpaper_debug_log(format!(
            "window built: inner_size={:?}; outer_position={:?}; visible={:?}; focused={:?}; fit_wallpaper={fit_wallpaper_result:?}",
            win.inner_size(),
            win.outer_position(),
            win.is_visible(),
            win.is_focused(),
        ));

        #[cfg(target_os = "windows")]
        append_wallpaper_debug_log(format!("window hwnd={:?}", win.hwnd()));
    }

    #[cfg(desktop)]
    {
        if wallpaper_mode {
            let show_result = if wallpaper_engine_child_window {
                Ok(())
            } else {
                win.show()
            };
            let focus_result = if wallpaper_engine_child_window {
                Ok(())
            } else {
                win.set_focus()
            };
            append_wallpaper_debug_log(format!(
                "window show/focus: show={show_result:?}; focus={focus_result:?}; visible={:?}; focused={:?}",
                win.is_visible(),
                win.is_focused(),
            ));
        } else {
            let _ = win.set_focus();
            if let Ok(orig_size) = win.inner_size() {
                let _ = win.set_size(Size::Physical(PhysicalSize::new(0, 0)));
                let _ = win.set_size(orig_size);
            }
        }
    }

    info!("Created window: {}", label);
}

#[tauri::command]
async fn open_screenshot_window(app: AppHandle) {
    recreate_window(&app, "screenshot", Some("screenshot.html")).await;
}

fn init_logging() {
    #[cfg(not(debug_assertions))]
    {
        let log_file = std::fs::File::create("amll-player.log");
        if let Ok(log_file) = log_file {
            tracing_subscriber::fmt()
                .map_writer(move |_| log_file)
                .with_thread_names(true)
                .with_ansi(false)
                .with_timer(tracing_subscriber::fmt::time::uptime())
                .init();
        } else {
            tracing_subscriber::fmt()
                .with_thread_names(true)
                .with_timer(tracing_subscriber::fmt::time::uptime())
                .init();
        }
    }
    #[cfg(debug_assertions)]
    {
        tracing_subscriber::fmt()
            .with_env_filter("amll_player=trace,wry=info,taskbar_lyric=trace")
            .with_thread_names(true)
            .with_timer(tracing_subscriber::fmt::time::uptime())
            .init();
    }
    std::panic::set_hook(Box::new(move |info| {
        error!("Fatal error occurred! AMLL Player will exit now.");
        error!("Error: {info}");
        error!("{info:#?}");
    }));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    init_logging();
    info!("AMLL Player is starting!");
    if is_wallpaper_mode() {
        append_wallpaper_debug_log(format!(
            "run: args={:?}; current_dir={:?}; current_exe={:?}",
            std::env::args().collect::<Vec<_>>(),
            std::env::current_dir(),
            std::env::current_exe(),
        ));
    }
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();

    let builder = tauri::Builder::default().plugin(tauri_plugin_opener::init());

    #[cfg(not(mobile))]
    let pubkey = {
        if let Some(Value::Object(updater_config)) = context.config().plugins.0.get("updater") {
            if let Some(Value::String(pubkey)) = updater_config.get("pubkey") {
                pubkey.clone()
            } else {
                "".into()
            }
        } else {
            "".into()
        }
    };
    #[cfg(not(mobile))]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().pubkey(pubkey).build());

    #[cfg(mobile)]
    {
        context
            .config_mut()
            .app
            .windows
            .push(tauri::utils::config::WindowConfig {
                ..Default::default()
            })
    }

    ffmpeg::init().expect("初始化 ffmpeg 失败");

    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![
            ws_reopen_connection,
            ws_get_connections,
            ws_broadcast_payload,
            ws_close_connection,
            open_screenshot_window,
            screen_capture::take_screenshot,
            player::local_player_send_msg,
            player::set_media_controls_enabled,
            resolve_content_uri,
            read_local_music_metadata,
            restart_app,
            wallpaper_debug_log,
            #[cfg(target_os = "windows")]
            set_window_always_on_top,
            #[cfg(target_os = "windows")]
            taskbar_lyric::mouse_forward::set_click_interception,
            #[cfg(target_os = "windows")]
            taskbar_lyric::mouse_forward::set_forwarding_enabled,
            #[cfg(target_os = "windows")]
            taskbar_lyric::mouse_forward::stop_mouse_hook,
            #[cfg(target_os = "windows")]
            taskbar_lyric::close_taskbar_lyric,
            #[cfg(target_os = "windows")]
            taskbar_lyric::open_taskbar_lyric,
            #[cfg(target_os = "windows")]
            taskbar_lyric::open_taskbar_lyric_devtools,
            #[cfg(target_os = "windows")]
            theme_watcher::get_system_theme
        ])
        .setup(|app| {
            player::init_local_player(app.handle().clone());

            #[cfg(target_os = "windows")]
            app.manage(taskbar_lyric::TaskbarLyricState::default());

            #[cfg(target_os = "windows")]
            {
                match theme_watcher::ThemeWatcher::new(app.handle().clone()) {
                    Ok(watcher) => {
                        app.manage(watcher);
                    }
                    Err(e) => {
                        warn!("启动系统主题监听失败: {e}");
                    }
                }
            }

            #[cfg(desktop)]
            let _ = app
                .handle()
                .plugin(tauri_plugin_global_shortcut::Builder::new().build());
            app.manage::<AMLLWebSocketServerWrapper>(RwLock::new(AMLLWebSocketServer::new(
                app.handle().clone(),
            )));
            #[cfg(not(mobile))]
            {
                if is_wallpaper_mode() {
                    #[cfg(target_os = "windows")]
                    if should_skip_wallpaper_engine_editor_preview() {
                        append_wallpaper_debug_log(
                            "setup: Wallpaper Engine editor preview detected; exiting before WebView window creation",
                        );
                        std::process::exit(0);
                    }
                    append_wallpaper_debug_log("setup: creating wallpaper window immediately");
                    tauri::async_runtime::block_on(recreate_window(app.handle(), "main", None));
                } else {
                    tauri::async_runtime::block_on(recreate_window(app.handle(), "main", None));
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(target_os = "windows")]
            if let tauri::WindowEvent::Destroyed = event
                && window.label() == "main"
                && let Some(taskbar_win) = window.app_handle().get_webview_window("taskbar-lyric")
            {
                let _ = taskbar_win.destroy();
            }
        })
        .run(context)
        .expect("error while running tauri application");
}
