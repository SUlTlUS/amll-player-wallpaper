#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

use std::{collections::HashMap, fs::File, net::SocketAddr, sync::Arc, time::Duration};

use futures::{SinkExt, StreamExt, stream::SplitSink};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::RwLock,
};
use tokio_tungstenite::{WebSocketStream, accept_async, tungstenite::Message};
use tracing::{error, info, warn};
use ws_protocol::{v1, v2};

type WsSink = SplitSink<WebSocketStream<TcpStream>, Message>;
type ProtocolConnections = Arc<RwLock<HashMap<SocketAddr, ProtocolConnection>>>;
type WallpaperConnections = Arc<RwLock<HashMap<SocketAddr, WsSink>>>;
type StateCache = Arc<RwLock<HashMap<&'static str, v2::Payload>>>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ProtocolType {
    Unknown,
    BinaryV1,
    HybridV2,
}

struct ProtocolConnection {
    sink: WsSink,
    protocol: ProtocolType,
}

#[derive(Clone)]
struct BridgeState {
    protocol_connections: ProtocolConnections,
    wallpaper_connections: WallpaperConnections,
    state_cache: StateCache,
}

fn init_logging() {
    let log_file = File::create("amll-player-wallpaper-bridge.log");
    if let Ok(log_file) = log_file {
        tracing_subscriber::fmt()
            .map_writer(move |_| log_file.try_clone().expect("clone bridge log file"))
            .with_ansi(false)
            .with_thread_names(true)
            .with_timer(tracing_subscriber::fmt::time::uptime())
            .init();
    } else {
        tracing_subscriber::fmt()
            .with_thread_names(true)
            .with_timer(tracing_subscriber::fmt::time::uptime())
            .init();
    }
}

fn main() -> anyhow::Result<()> {
    init_logging();
    info!("AMLL Player Wallpaper bridge is starting");

    tauri::Builder::default()
        .setup(|app| {
            setup_tray(app)?;
            start_bridge_servers();
            Ok(())
        })
        .run(tauri::generate_context!())?;
    Ok(())
}

fn setup_tray(app: &mut tauri::App) -> tauri::Result<()> {
    let title = MenuItem::with_id(
        app,
        "title",
        "AMLL Player Wallpaper Bridge",
        false,
        None::<&str>,
    )?;
    let protocol_status = MenuItem::with_id(
        app,
        "protocol_status",
        "AMLL: ws://127.0.0.1:11444",
        false,
        None::<&str>,
    )?;
    let wallpaper_status = MenuItem::with_id(
        app,
        "wallpaper_status",
        "Wallpaper UI: ws://127.0.0.1:11445",
        false,
        None::<&str>,
    )?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Exit Bridge", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &title,
            &protocol_status,
            &wallpaper_status,
            &separator,
            &quit,
        ],
    )?;

    let mut tray = TrayIconBuilder::with_id("amll-player-wallpaper-bridge")
        .tooltip("AMLL Player Wallpaper Bridge")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            if event.id() == "quit" {
                info!("AMLL Player Wallpaper bridge is exiting from tray menu");
                app.exit(0);
            }
        });

    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }

    tray.build(app)?;
    Ok(())
}

fn start_bridge_servers() {
    let state = BridgeState {
        protocol_connections: Arc::new(RwLock::new(HashMap::with_capacity(8))),
        wallpaper_connections: Arc::new(RwLock::new(HashMap::with_capacity(4))),
        state_cache: Arc::new(RwLock::new(HashMap::with_capacity(8))),
    };

    let protocol_state = state.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(err) = listen_protocol_clients(protocol_state, "127.0.0.1:11444").await {
            error!("AMLL protocol listener stopped: {err:?}");
        }
    });

    let wallpaper_state = state.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(err) = listen_wallpaper_clients(wallpaper_state, "127.0.0.1:11445").await {
            error!("Wallpaper UI bridge listener stopped: {err:?}");
        }
    });
}

async fn listen_protocol_clients(state: BridgeState, addr: &str) -> anyhow::Result<()> {
    loop {
        match TcpListener::bind(addr).await {
            Ok(listener) => {
                info!("AMLL protocol listening on ws://{addr}");
                while let Ok((stream, _)) = listener.accept().await {
                    let state = state.clone();
                    tokio::spawn(async move {
                        if let Err(err) = accept_protocol_client(state, stream).await {
                            warn!("AMLL protocol client failed: {err:?}");
                        }
                    });
                }
            }
            Err(err) => {
                error!("Failed to bind AMLL protocol listener ws://{addr}: {err:?}");
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        }
    }
}

async fn listen_wallpaper_clients(state: BridgeState, addr: &str) -> anyhow::Result<()> {
    loop {
        match TcpListener::bind(addr).await {
            Ok(listener) => {
                info!("Wallpaper UI bridge listening on ws://{addr}");
                while let Ok((stream, _)) = listener.accept().await {
                    let state = state.clone();
                    tokio::spawn(async move {
                        if let Err(err) = accept_wallpaper_client(state, stream).await {
                            warn!("Wallpaper UI client failed: {err:?}");
                        }
                    });
                }
            }
            Err(err) => {
                error!("Failed to bind Wallpaper UI bridge ws://{addr}: {err:?}");
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        }
    }
}

async fn accept_protocol_client(state: BridgeState, stream: TcpStream) -> anyhow::Result<()> {
    let addr = stream.peer_addr()?;
    info!("AMLL protocol client connected: {addr}");

    let ws = accept_async(stream).await?;
    let (write_sink, mut read_stream) = ws.split();
    let mut temp_sink = Some(write_sink);

    let Some(Ok(first_message)) = read_stream.next().await else {
        return Ok(());
    };

    let protocol = match first_message {
        Message::Text(ref text) => {
            let message = serde_json::from_str::<v2::MessageV2>(text)?;
            if message.payload == v2::Payload::Initialize {
                ProtocolType::HybridV2
            } else {
                warn!("First V2 message from {addr} was not initialize");
                return Ok(());
            }
        }
        Message::Binary(data) => {
            process_v1_message(&state, Message::Binary(data)).await?;
            ProtocolType::BinaryV1
        }
        _ => ProtocolType::Unknown,
    };

    if protocol == ProtocolType::Unknown {
        return Ok(());
    }

    if let Some(sink) = temp_sink.take() {
        state
            .protocol_connections
            .write()
            .await
            .insert(addr, ProtocolConnection { sink, protocol });
    }
    broadcast_wallpaper_payload(&state, &v2::Payload::Ping).await;

    while let Some(message) = read_stream.next().await {
        let message = message?;
        match protocol {
            ProtocolType::BinaryV1 => process_v1_message(&state, message).await?,
            ProtocolType::HybridV2 => process_v2_message(&state, message).await?,
            ProtocolType::Unknown => {}
        }
    }

    state.protocol_connections.write().await.remove(&addr);
    info!("AMLL protocol client disconnected: {addr}");
    Ok(())
}

async fn accept_wallpaper_client(state: BridgeState, stream: TcpStream) -> anyhow::Result<()> {
    let addr = stream.peer_addr()?;
    info!("Wallpaper UI connected: {addr}");

    let ws = accept_async(stream).await?;
    let (mut write_sink, mut read_stream) = ws.split();

    for payload in cached_payloads(&state).await {
        write_sink
            .send(Message::Text(serde_json::to_string(&payload)?.into()))
            .await?;
    }

    state
        .wallpaper_connections
        .write()
        .await
        .insert(addr, write_sink);

    while let Some(message) = read_stream.next().await {
        let message = message?;
        let Message::Text(text) = message else {
            continue;
        };

        let payload = serde_json::from_str::<v2::MessageV2>(&text)?.payload;
        match payload {
            v2::Payload::Command(_) | v2::Payload::Ping | v2::Payload::Pong => {
                broadcast_protocol_payload(&state, &payload).await;
            }
            v2::Payload::Initialize | v2::Payload::State(_) => {}
        }
    }

    state.wallpaper_connections.write().await.remove(&addr);
    info!("Wallpaper UI disconnected: {addr}");
    Ok(())
}

async fn process_v1_message(state: &BridgeState, message: Message) -> anyhow::Result<()> {
    let Message::Binary(data) = message else {
        return Ok(());
    };

    let payload: v2::Payload = v1::parse_body(&data)?.into();
    process_protocol_payload(state, payload).await
}

async fn process_v2_message(state: &BridgeState, message: Message) -> anyhow::Result<()> {
    let payload = match message {
        Message::Text(text) => serde_json::from_str::<v2::MessageV2>(&text)?.payload,
        Message::Binary(data) => v2::parse_binary_v2(&data)?.into(),
        _ => return Ok(()),
    };

    process_protocol_payload(state, payload).await
}

async fn process_protocol_payload(state: &BridgeState, payload: v2::Payload) -> anyhow::Result<()> {
    if let Some(key) = state_cache_key(&payload) {
        state.state_cache.write().await.insert(key, payload.clone());
    }

    broadcast_wallpaper_payload(state, &payload).await;
    Ok(())
}

fn state_cache_key(payload: &v2::Payload) -> Option<&'static str> {
    let v2::Payload::State(state) = payload else {
        return None;
    };

    Some(match state {
        v2::StateUpdate::SetMusic(_) => "music",
        v2::StateUpdate::SetCover(_) => "cover",
        v2::StateUpdate::SetLyric(_) => "lyric",
        v2::StateUpdate::Progress { .. } => "progress",
        v2::StateUpdate::Volume { .. } => "volume",
        v2::StateUpdate::Paused | v2::StateUpdate::Resumed => "playing",
        v2::StateUpdate::ModeChanged { .. } => "mode",
        v2::StateUpdate::AudioData { .. } => return None,
    })
}

async fn cached_payloads(state: &BridgeState) -> Vec<v2::Payload> {
    let cache = state.state_cache.read().await;
    [
        "music", "cover", "lyric", "progress", "volume", "playing", "mode",
    ]
    .into_iter()
    .filter_map(|key| cache.get(key).cloned())
    .collect()
}

async fn broadcast_wallpaper_payload(state: &BridgeState, payload: &v2::Payload) {
    let Ok(text) = serde_json::to_string(payload) else {
        return;
    };

    let mut disconnected = Vec::new();
    let mut connections = state.wallpaper_connections.write().await;
    for (addr, sink) in connections.iter_mut() {
        if let Err(err) = sink.send(Message::Text(text.clone().into())).await {
            warn!("Failed to send payload to Wallpaper UI {addr}: {err:?}");
            disconnected.push(*addr);
        }
    }
    for addr in disconnected {
        connections.remove(&addr);
    }
}

async fn broadcast_protocol_payload(state: &BridgeState, payload: &v2::Payload) {
    let v2_message = serde_json::to_string(payload)
        .ok()
        .map(|text| Message::Text(text.into()));
    let v1_message = v1::Body::try_from(payload.clone())
        .ok()
        .and_then(|body| v1::to_body(&body).ok())
        .map(|body| Message::Binary(body.into()));

    let mut disconnected = Vec::new();
    let mut connections = state.protocol_connections.write().await;
    for (addr, connection) in connections.iter_mut() {
        let message = match connection.protocol {
            ProtocolType::BinaryV1 => v1_message.as_ref(),
            ProtocolType::HybridV2 => v2_message.as_ref(),
            ProtocolType::Unknown => None,
        };

        let Some(message) = message else {
            continue;
        };

        if let Err(err) = connection.sink.send(message.clone()).await {
            warn!("Failed to send command to AMLL protocol client {addr}: {err:?}");
            disconnected.push(*addr);
        }
    }
    for addr in disconnected {
        connections.remove(&addr);
    }
}
