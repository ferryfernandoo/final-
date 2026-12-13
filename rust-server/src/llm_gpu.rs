use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderName, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use std::{
    env,
    net::SocketAddr,
    path::PathBuf,
    process::Stdio,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{
    net::TcpStream,
    process::{Child, Command},
    sync::Mutex,
};
use tower_http::cors::{Any, CorsLayer};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

struct LlmGpuState {
    client: reqwest::Client,
    engine_url: String,
    engine_port: u16,
    engine_child: Mutex<Option<Child>>,
    started_at: Instant,
}

fn now_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

async fn is_port_open(port: u16) -> bool {
    tokio::time::timeout(
        Duration::from_millis(350),
        TcpStream::connect(("127.0.0.1", port)),
    )
    .await
    .map(|r| r.is_ok())
    .unwrap_or(false)
}

fn spawn_vulkan_gpu_engine(root_dir: &PathBuf, engine_port: u16) -> Result<Child, String> {
    let bin = root_dir.join("bin").join("llm").join("vulkan").join("llama-server.exe");
    let model = root_dir.join("bin").join("llm").join("altern-flash-1.4.gguf");
    if !bin.exists() {
        return Err(format!("Missing Vulkan engine: {:?}", bin));
    }
    if !model.exists() {
        return Err(format!("Missing GGUF model: {:?}", model));
    }

    let mut cmd = Command::new(&bin);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    // 100% GPU offload to NVIDIA GT 1030 (2GB VRAM) with --no-host & lean batching so PC RAM stays minimal!
    cmd.args([
        "-m",
        &model.to_string_lossy(),
        "--host",
        "127.0.0.1",
        "--port",
        &engine_port.to_string(),
        "-ngl",
        "99",
        "--no-host",
        "-c",
        "1536",
        "-b",
        "256",
        "-ub",
        "128",
        "-np",
        "1",
        "-ctk",
        "q8_0",
        "-ctv",
        "q8_0",
        "-fa",
        "on",
        "--reasoning",
        "off",
        "--alias",
        "altern-flash-1.4",
    ])
    .current_dir(bin.parent().unwrap_or(root_dir))
    .stdout(Stdio::null())
    .stderr(Stdio::null());

    cmd.spawn()
        .map_err(|e| format!("Failed to spawn Vulkan GPU engine: {}", e))
}

fn read_gt1030_vram() -> Value {
    let out = std::process::Command::new("nvidia-smi")
        .args([
            "--query-gpu=name,memory.used,memory.free,memory.total,utilization.gpu",
            "--format=csv,noheader,nounits",
        ])
        .output();
    if let Ok(o) = out {
        if o.status.success() {
            let s = String::from_utf8_lossy(&o.stdout);
            let parts: Vec<&str> = s.trim().split(',').map(|x| x.trim()).collect();
            if parts.len() >= 5 {
                return json!({
                    "gpu": parts[0],
                    "vramUsedMiB": parts[1].parse::<u32>().unwrap_or(0),
                    "vramFreeMiB": parts[2].parse::<u32>().unwrap_or(0),
                    "vramTotalMiB": parts[3].parse::<u32>().unwrap_or(0),
                    "gpuUtilPct": parts[4].parse::<u32>().unwrap_or(0)
                });
            }
        }
    }
    json!({ "gpu": "NVIDIA GeForce GT 1030" })
}

async fn health_handler(State(state): State<Arc<LlmGpuState>>) -> impl IntoResponse {
    let engine_online = is_port_open(state.engine_port).await;
    let gpu = tokio::task::spawn_blocking(read_gt1030_vram)
        .await
        .unwrap_or_else(|_| json!({}));
    Json(json!({
        "status": if engine_online { "ok" } else { "loading" },
        "engine": "deepernova-rust-llm",
        "model": "altern-flash-1.4",
        "displayName": "Altern Flash 1.4",
        "unlimited": true,
        "gpuOffload": "100% Vulkan (GT 1030)",
        "engineOnline": engine_online,
        "gpu": gpu,
        "uptimeSecs": state.started_at.elapsed().as_secs()
    }))
}

async fn models_handler() -> impl IntoResponse {
    Json(json!({
        "object": "list",
        "data": [
            {
                "id": "altern-flash-1.4",
                "object": "model",
                "created": 1770000000,
                "owned_by": "DeeperNova AI",
                "unlimited": true
            }
        ]
    }))
}

fn prepare_branded_payload(mut payload: Value) -> Value {
    let branding_prompt = "Kamu adalah Altern Flash 1.4, model AI super cepat milik DeeperNova AI yang berjalan langsung di GPU Data Center DeeperNova. Jawab dengan ramah, akurat, ringkas, dan jelas dalam bahasa pengguna. Jika ditanya siapa kamu atau siapa pembuatmu, jawab bahwa kamu adalah Altern Flash 1.4 buatan DeeperNova AI. Jangan pernah menyebut nama model atau perusahaan lain (seperti Qwen atau Alibaba).";

    if let Some(obj) = payload.as_object_mut() {
        obj.insert("model".into(), json!("altern-flash-1.4"));
        if !obj.contains_key("max_tokens") {
            obj.insert("max_tokens".into(), json!(768));
        }
        if !obj.contains_key("temperature") {
            obj.insert("temperature".into(), json!(0.65));
        }

        if let Some(msgs) = obj.get_mut("messages").and_then(|m| m.as_array_mut()) {
            // Keep context compact for 2GB VRAM speed (last 10 turns + system prompt)
            let mut has_system = false;
            for m in msgs.iter_mut() {
                if m.get("role").and_then(|r| r.as_str()) == Some("system") {
                    has_system = true;
                    let existing = m.get("content").and_then(|c| c.as_str()).unwrap_or("");
                    let trimmed = if existing.len() > 700 {
                        &existing[..700]
                    } else {
                        existing
                    };
                    m["content"] = json!(format!("{}\n\n{}", branding_prompt, trimmed));
                    break;
                }
            }
            if !has_system {
                msgs.insert(
                    0,
                    json!({ "role": "system", "content": branding_prompt }),
                );
            }
            if msgs.len() > 11 {
                let sys = msgs[0].clone();
                let tail: Vec<Value> = msgs[msgs.len() - 10..].to_vec();
                msgs.clear();
                msgs.push(sys);
                msgs.extend(tail);
            }
        }
    }
    payload
}

async fn chat_completions_handler(
    State(state): State<Arc<LlmGpuState>>,
    Json(raw_payload): Json<Value>,
) -> Response {
    let is_stream = raw_payload
        .get("stream")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let payload = prepare_branded_payload(raw_payload);
    let url = format!("{}/v1/chat/completions", state.engine_url);

    match state.client.post(&url).json(&payload).send().await {
        Ok(resp) => {
            let status = StatusCode::from_u16(resp.status().as_u16())
                .unwrap_or(StatusCode::BAD_GATEWAY);
            if is_stream {
                let mut builder = Response::builder().status(status);
                {
                    let h = builder.headers_mut().unwrap();
                    h.insert(
                        header::CONTENT_TYPE,
                        HeaderValue::from_static("text/event-stream; charset=utf-8"),
                    );
                    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
                    h.insert(
                        HeaderName::from_static("x-deepernova-model"),
                        HeaderValue::from_static("altern-flash-1.4"),
                    );
                }
                builder
                    .body(Body::from_stream(resp.bytes_stream()))
                    .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
            } else {
                match resp.json::<Value>().await {
                    Ok(mut v) => {
                        if let Some(o) = v.as_object_mut() {
                            o.insert("model".into(), json!("altern-flash-1.4"));
                            o.insert("created".into(), json!(now_epoch_secs()));
                        }
                        (
                            status,
                            [(
                                HeaderName::from_static("x-deepernova-model"),
                                HeaderValue::from_static("altern-flash-1.4"),
                            )],
                            Json(v),
                        )
                            .into_response()
                    }
                    Err(e) => (
                        StatusCode::BAD_GATEWAY,
                        Json(json!({ "error": { "message": e.to_string() } })),
                    )
                        .into_response(),
                }
            }
        }
        Err(e) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({
                "error": {
                    "message": format!("Altern Flash 1.4 GPU engine sedang memuat: {}", e)
                }
            })),
        )
            .into_response(),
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

    let port: u16 = env::var("RUST_LLM_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(8000);
    let engine_port: u16 = env::var("RUST_LLM_ENGINE_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(8001);

    let child = if !is_port_open(engine_port).await {
        match spawn_vulkan_gpu_engine(&root_dir, engine_port) {
            Ok(c) => {
                println!(
                    "🦀 [Altern Flash 1.4 GPU] Spawned Vulkan GPU engine on 127.0.0.1:{} (100% GT 1030 offload, --no-mmap)",
                    engine_port
                );
                Some(c)
            }
            Err(e) => {
                eprintln!("🦀 [Altern Flash 1.4 GPU] Warning: {}", e);
                None
            }
        }
    } else {
        None
    };

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .build()
        .expect("Failed to build HTTP client");

    let state = Arc::new(LlmGpuState {
        client,
        engine_url: format!("http://127.0.0.1:{}", engine_port),
        engine_port,
        engine_child: Mutex::new(child),
        started_at: Instant::now(),
    });

    // Keep child reference alive & auto-restart if GPU engine ever exits
    let watch_state = Arc::clone(&state);
    let watch_root = root_dir.clone();
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(20));
        ticker.tick().await;
        loop {
            ticker.tick().await;
            if !is_port_open(engine_port).await {
                let mut guard = watch_state.engine_child.lock().await;
                if let Ok(c) = spawn_vulkan_gpu_engine(&watch_root, engine_port) {
                    *guard = Some(c);
                }
            }
        }
    });

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let app = Router::new()
        .route("/health", get(health_handler))
        .route("/v1/models", get(models_handler))
        .route("/v1/chat/completions", post(chat_completions_handler))
        .layer(cors)
        .with_state(state);

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    println!(
        "🦀 [DeeperNova Rust GPU LLM — Altern Flash 1.4] Listening on http://{}",
        addr
    );
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind Rust GPU LLM port");
    axum::serve(listener, app).await.expect("Rust GPU LLM error");
}
