use axum::{
    extract::{Path, State},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use serde::Serialize;
use serde_json::json;
use std::{
    collections::HashMap,
    env,
    net::SocketAddr,
    path::PathBuf,
    process::Stdio,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{
    net::TcpStream,
    process::{Child, Command},
    sync::RwLock,
};
use tower_http::cors::{Any, CorsLayer};

#[derive(Clone, Debug)]
struct ServiceSpec {
    id: String,
    name: String,
    port: u16,
    program: String,
    args: Vec<String>,
    cwd: PathBuf,
    auto_start: bool,
}

#[derive(Serialize)]
struct ServiceStatus {
    id: String,
    name: String,
    port: u16,
    online: bool,
    pid: Option<u32>,
    restarts: u64,
    auto_start: bool,
}

struct ManagedService {
    spec: ServiceSpec,
    child: Option<Child>,
    restarts: u64,
}

struct ControllerState {
    services: RwLock<HashMap<String, ManagedService>>,
    started_at: Instant,
}

async fn is_port_open(port: u16) -> bool {
    tokio::time::timeout(
        Duration::from_millis(450),
        TcpStream::connect(("127.0.0.1", port)),
    )
    .await
    .map(|r| r.is_ok())
    .unwrap_or(false)
}

fn build_service_specs(root_dir: &PathBuf) -> Vec<ServiceSpec> {
    let rust_release = root_dir.join("rust-server").join("target").join("release");
    let exe = |name: &str| -> String {
        if cfg!(windows) {
            rust_release.join(format!("{}.exe", name)).to_string_lossy().to_string()
        } else {
            rust_release.join(name).to_string_lossy().to_string()
        }
    };

    vec![
        ServiceSpec {
            id: "gateway".into(),
            name: "DeeperNova Rust AI Gateway".into(),
            port: 3005,
            program: exe("deepernova-rust-gateway"),
            args: vec![],
            cwd: root_dir.join("rust-server"),
            auto_start: true,
        },
        ServiceSpec {
            id: "search".into(),
            name: "DeeperNova Rust Search Engine".into(),
            port: 4000,
            program: exe("deepernova-rust-search"),
            args: vec![],
            cwd: root_dir.join("rust-server"),
            auto_start: true,
        },
        ServiceSpec {
            id: "backend".into(),
            name: "DeeperNova Main Backend & Office Agent".into(),
            port: 3001,
            program: "node".into(),
            args: vec!["server/server.js".into()],
            cwd: root_dir.clone(),
            auto_start: true,
        },
    ]
}

async fn spawn_service(ms: &mut ManagedService) -> Result<u32, String> {
    if let Some(ref mut c) = ms.child {
        let _ = c.kill().await;
    }
    let mut cmd = Command::new(&ms.spec.program);
    cmd.args(&ms.spec.args)
        .current_dir(&ms.spec.cwd)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    match cmd.spawn() {
        Ok(child) => {
            let pid = child.id().unwrap_or(0);
            ms.child = Some(child);
            ms.restarts += 1;
            println!(
                "🦀 [Controller] Started {} (port {}) -> PID {}",
                ms.spec.name, ms.spec.port, pid
            );
            Ok(pid)
        }
        Err(e) => Err(format!("Failed to start {}: {}", ms.spec.id, e)),
    }
}

async fn status_handler(State(state): State<Arc<ControllerState>>) -> impl IntoResponse {
    let mut list = Vec::new();
    let specs: Vec<(String, String, u16, Option<u32>, u64, bool)> = {
        let map = state.services.read().await;
        map.values()
            .map(|ms| {
                (
                    ms.spec.id.clone(),
                    ms.spec.name.clone(),
                    ms.spec.port,
                    ms.child.as_ref().and_then(|c| c.id()),
                    ms.restarts,
                    ms.spec.auto_start,
                )
            })
            .collect()
    };

    for (id, name, port, pid, restarts, auto_start) in specs {
        let online = is_port_open(port).await;
        list.push(ServiceStatus {
            id,
            name,
            port,
            online,
            pid,
            restarts,
            auto_start,
        });
    }
    list.sort_by_key(|s| s.port);

    Json(json!({
        "status": "ok",
        "engine": "deepernova-rust-controller",
        "version": "1.0.0",
        "uptime_secs": state.started_at.elapsed().as_secs(),
        "services": list
    }))
}

async fn start_all_handler(State(state): State<Arc<ControllerState>>) -> impl IntoResponse {
    let mut results = Vec::new();
    let mut map = state.services.write().await;
    for ms in map.values_mut() {
        if is_port_open(ms.spec.port).await {
            results.push(json!({ "id": ms.spec.id, "status": "already_online", "port": ms.spec.port }));
            continue;
        }
        match spawn_service(ms).await {
            Ok(pid) => results.push(json!({ "id": ms.spec.id, "status": "started", "pid": pid, "port": ms.spec.port })),
            Err(e) => results.push(json!({ "id": ms.spec.id, "status": "error", "error": e })),
        }
    }
    Json(json!({ "success": true, "results": results }))
}

async fn stop_all_handler(State(state): State<Arc<ControllerState>>) -> impl IntoResponse {
    let mut stopped = Vec::new();
    let mut map = state.services.write().await;
    for ms in map.values_mut() {
        if let Some(ref mut c) = ms.child {
            let _ = c.kill().await;
            stopped.push(ms.spec.id.clone());
        }
        ms.child = None;
    }
    Json(json!({ "success": true, "stopped": stopped }))
}

async fn restart_one_handler(
    State(state): State<Arc<ControllerState>>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mut map = state.services.write().await;
    if let Some(ms) = map.get_mut(&id) {
        match spawn_service(ms).await {
            Ok(pid) => Json(json!({ "success": true, "id": id, "pid": pid, "port": ms.spec.port })),
            Err(e) => Json(json!({ "success": false, "id": id, "error": e })),
        }
    } else {
        Json(json!({ "success": false, "error": format!("Unknown service '{}'", id) }))
    }
}

#[tokio::main]
async fn main() {
    let root_dir = env::current_dir()
        .map(|p| {
            if p.ends_with("rust-server") {
                p.parent().unwrap_or(&p).to_path_buf()
            } else {
                p
            }
        })
        .unwrap_or_else(|_| PathBuf::from("."));

    let supervised = env::args().any(|a| a == "--supervised");
    let port: u16 = env::var("RUST_CONTROLLER_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(3099);

    let mut map = HashMap::new();
    for spec in build_service_specs(&root_dir) {
        map.insert(
            spec.id.clone(),
            ManagedService {
                spec,
                child: None,
                restarts: 0,
            },
        );
    }

    let state = Arc::new(ControllerState {
        services: RwLock::new(map),
        started_at: Instant::now(),
    });

    if supervised {
        let watchdog_state = Arc::clone(&state);
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_secs(15));
            loop {
                ticker.tick().await;
                let mut map = watchdog_state.services.write().await;
                for ms in map.values_mut() {
                    if !ms.spec.auto_start {
                        continue;
                    }
                    if !is_port_open(ms.spec.port).await {
                        let _ = spawn_service(ms).await;
                    }
                }
            }
        });
    }

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let app = Router::new()
        .route("/health", get(status_handler))
        .route("/api/datacenter/status", get(status_handler))
        .route("/api/datacenter/start-all", post(start_all_handler))
        .route("/api/datacenter/stop-all", post(stop_all_handler))
        .route("/api/datacenter/restart/:id", post(restart_one_handler))
        .layer(cors)
        .with_state(state);

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    println!(
        "🦀 [DeeperNova Rust Master Controller] Listening on http://{} (supervised={})",
        addr, supervised
    );
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind controller port");
    axum::serve(listener, app).await.expect("Controller error");
}
