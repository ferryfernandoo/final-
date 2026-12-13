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
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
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
    gpu_requests: AtomicU64,
    started_at: Instant,
}

fn now_epoch_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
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
    let slot_dir = root_dir.join("bin").join("llm").join("vram-slots");
    let _ = std::fs::create_dir_all(&slot_dir);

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
    // Pure GPU VRAM Inference Caching + CPU L3 Batch Assist (ZERO PC RAM prompt cache!):
    // -ngl 99                 : 100% layers offloaded to NVIDIA GT 1030 VRAM
    // -cram 0                 : 0 MB PC RAM prompt cache (KV cache lives strictly in GT 1030 VRAM!)
    // -lm dio --no-warmup     : DirectIO load without 508MB mmap resident copy in PC RAM
    // --no-host -fit off      : No extra CPU host staging buffers
    // -t 4 -tb 8 --prio-batch 2 : Full i7-3770K 4C/8T high-priority batch prefill assist
    // --slot-prompt-similarity 0.5 : Aggressive GPU VRAM KV-prefix reuse across turns!
    // -c 2048 -fa off         : Native FP16 VRAM KV-cache (3x faster than Q8 dequant on Pascal GT 1030)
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
        "-cram",
        "0",
        "-lm",
        "dio",
        "--no-warmup",
        "-fit",
        "off",
        "--slot-save-path",
        &slot_dir.to_string_lossy(),
        "--slot-prompt-similarity",
        "0.5",
        "-t",
        "4",
        "-tb",
        "8",
        "--prio-batch",
        "2",
        "-c",
        "2048",
        "-b",
        "512",
        "-ub",
        "256",
        "-np",
        "1",
        "-fa",
        "off",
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
        "gpuOffload": "100% Vulkan GT 1030 + i7-3770K Batch Assist",
        "inferenceCache": {
            "vramKvPrefixCache": true,
            "slotPromptSimilarity": 0.5,
            "pcRamCacheMiB": 0,
            "loadMode": "DirectIO (no-mmap)"
        },
        "gpuRequestsServed": state.gpu_requests.load(Ordering::Relaxed),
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

fn prepare_gpu_payload(mut payload: Value) -> Value {
    // Byte-identical system prompt on every single request -> 100% GT 1030 VRAM KV-Prefix Cache hit!
    let branding_prompt = "Kamu Altern Flash 1.4 buatan DeeperNova AI. Jawab ringkas, akurat, ramah sesuai bahasa pengguna. Jangan sebut nama model atau perusahaan lain.";

    if let Some(obj) = payload.as_object_mut() {
        obj.insert("model".into(), json!("altern-flash-1.4"));
        obj.insert("cache_prompt".into(), json!(true));
        let max_tok = obj
            .get("max_tokens")
            .and_then(|v| v.as_u64())
            .unwrap_or(512)
            .min(640);
        obj.insert("max_tokens".into(), json!(max_tok));
        if !obj.contains_key("temperature") {
            obj.insert("temperature".into(), json!(0.65));
        }

        // Always normalize to [fixed_branding_system, ...last_6_non_system_msgs] capped at ~2400 chars
        // so GT 1030 (-c 2048) NEVER overflows context & ALWAYS reuses VRAM KV-cache!
        let mut clean_msgs: Vec<Value> = vec![json!({
            "role": "system",
            "content": branding_prompt
        })];

        if let Some(msgs) = obj.get("messages").and_then(|m| m.as_array()) {
            let non_sys: Vec<&Value> = msgs
                .iter()
                .filter(|m| m.get("role").and_then(|r| r.as_str()) != Some("system"))
                .collect();
            let start = non_sys.len().saturating_sub(6);
            let mut budget: usize = 2200;
            let mut tail: Vec<Value> = Vec::new();
            for m in non_sys[start..].iter().rev() {
                let role = if m.get("role").and_then(|r| r.as_str()) == Some("assistant") {
                    "assistant"
                } else {
                    "user"
                };
                let raw_c = m.get("content").and_then(|c| c.as_str()).unwrap_or("");
                let take_len = raw_c.len().min(700).min(budget);
                let mut end = take_len;
                while end > 0 && !raw_c.is_char_boundary(end) {
                    end -= 1;
                }
                let sliced = &raw_c[..end];
                if !sliced.is_empty() {
                    budget = budget.saturating_sub(sliced.len());
                    tail.push(json!({ "role": role, "content": sliced }));
                }
                if budget < 64 {
                    break;
                }
            }
            tail.reverse();
            clean_msgs.extend(tail);
        }
        obj.insert("messages".into(), json!(clean_msgs));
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
    let payload = prepare_gpu_payload(raw_payload);
    let url = format!("{}/v1/chat/completions", state.engine_url);
    state.gpu_requests.fetch_add(1, Ordering::Relaxed);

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
                        HeaderName::from_static("x-accel-buffering"),
                        HeaderValue::from_static("no"),
                    );
                    h.insert(
                        HeaderName::from_static("x-deepernova-model"),
                        HeaderValue::from_static("altern-flash-1.4"),
                    );
                    h.insert(
                        HeaderName::from_static("x-gpu-engine"),
                        HeaderValue::from_static("gt1030-vulkan-vram-kv"),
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
                            [
                                (
                                    HeaderName::from_static("x-deepernova-model"),
                                    HeaderValue::from_static("altern-flash-1.4"),
                                ),
                                (
                                    HeaderName::from_static("x-gpu-engine"),
                                    HeaderValue::from_static("gt1030-vulkan-vram-kv"),
                                ),
                            ],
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
                    "🦀 [Altern Flash 1.4 GPU] Spawned Vulkan GT 1030 engine on 127.0.0.1:{} (VRAM KV-Prefix Cache + i7-3770K Batch Assist, 0 MB PC RAM cache)",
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
        gpu_requests: AtomicU64::new(0),
        started_at: Instant::now(),
    });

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
        "🦀 [DeeperNova Rust GPU LLM — Altern Flash 1.4 (VRAM KV-Cache)] Listening on http://{}",
        addr
    );
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind Rust GPU LLM port");
    axum::serve(listener, app).await.expect("Rust GPU LLM error");
}
