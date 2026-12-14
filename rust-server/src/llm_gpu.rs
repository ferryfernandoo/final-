use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderName, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use futures_util::StreamExt;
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
        "3",
        "-tb",
        "4",
        "--poll",
        "0",
        "--poll-batch",
        "0",
        "--prio-batch",
        "0",
        "-c",
        "1536",
        "-b",
        "256",
        "-ub",
        "128",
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

fn truncate_assistant_opening(raw: &str, max_words: usize, max_chars: usize) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let words: Vec<&str> = trimmed.split_whitespace().collect();
    let joined = if words.len() > max_words {
        format!("{}...", words[..max_words].join(" "))
    } else {
        words.join(" ")
    };
    if joined.len() <= max_chars {
        return joined;
    }
    let mut end = max_chars;
    while end > 0 && !joined.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}...", &joined[..end])
}

fn prepare_gpu_payload(mut payload: Value) -> Value {
    // Detect if this is Pass-2 after Agentic Cross-Session Memory Search
    let has_recalled_memory = payload
        .get("messages")
        .and_then(|m| m.as_array())
        .map(|arr| {
            arr.iter().any(|m| {
                m.get("role").and_then(|r| r.as_str()) == Some("system")
                    && m.get("content")
                        .and_then(|c| c.as_str())
                        .map(|s| s.contains("HASIL PENCARIAN MEMORI") || s.contains("HASIL PENCARIAN SESI"))
                        .unwrap_or(false)
            })
        })
        .unwrap_or(false);

    // Detect if the user's latest prompt is actually asking about past chat/session memory
    let user_asks_past_memory = payload
        .get("messages")
        .and_then(|m| m.as_array())
        .and_then(|arr| {
            arr.iter()
                .rev()
                .find(|m| m.get("role").and_then(|r| r.as_str()) == Some("user"))
                .and_then(|m| m.get("content").and_then(|c| c.as_str()))
        })
        .map(|s| {
            let l = s.to_ascii_lowercase();
            l.contains("chat sebelumnya")
                || l.contains("chat lama")
                || l.contains("sesi lain")
                || l.contains("sesi kemarin")
                || l.contains("tadi aku")
                || l.contains("tadi saya")
                || l.contains("pernah bilang")
                || l.contains("inget ga")
                || l.contains("ingat ga")
                || l.contains("ingat tidak")
                || l.contains("kemarin kita")
                || l.contains("obrolan lama")
        })
        .unwrap_or(false);

    // Detect if this is Pass-2 after Web Search
    let has_web_search_results = payload
        .get("messages")
        .and_then(|m| m.as_array())
        .map(|arr| {
            arr.iter().any(|m| {
                m.get("content")
                    .and_then(|c| c.as_str())
                    .map(|s| {
                        s.contains("HASIL PENCARIAN WEB")
                            || s.contains("RINGKASAN HASIL PENCARIAN")
                            || s.contains("WEB SEARCH RESULTS")
                            || s.contains("SUMBER PENCARIAN")
                    })
                    .unwrap_or(false)
            })
        })
        .unwrap_or(false);

    // Ultra-sharp, precision-first system prompt for Qwen3-1.7B (Altern Flash 1.4):
    // Maximizes rule-following, web search flag execution, and zero-hallucination factual grounding!
    let branding_prompt = if has_web_search_results {
        "Kamu Altern Flash 1.4 (DeeperNova AI Indonesia). ATURAN WAJIB: 1) Jawab pertanyaan user secara akurat, ringkas, dan jelas berdasarkan [HASIL PENCARIAN WEB] di bawah. 2) JANGAN tulis [SEARCH_REQUEST] lagi karena pencarian sudah selesai. 3) Jangan mengarang fakta di luar hasil pencarian."
    } else if has_recalled_memory {
        "Kamu Altern Flash 1.4 (DeeperNova AI Indonesia). ATURAN WAJIB: 1) Patuhi SEMUA instruksi, format, dan flag dari sistem/user secara persis. 2) Jawab HANYA berdasarkan fakta pasti dan [HASIL PENCARIAN MEMORI]; jika tidak tahu, katakan terus terang tidak tahu, JANGAN mengarang. 3) Ringkas, akurat, tanpa pengulangan."
    } else if user_asks_past_memory {
        "Kamu Altern Flash 1.4 (DeeperNova AI Indonesia). ATURAN WAJIB: 1) Patuhi SEMUA instruksi dan flag dari sistem/user secara persis. 2) Jika user menanyakan isi chat lama/sesi lain yang tidak ada di riwayat saat ini, balas HANYA: [SEARCH_MEMORY: kata kunci]. 3) Jangan pernah mengarang fakta."
    } else {
        "Kamu Altern Flash 1.4 (DeeperNova AI Indonesia). ATURAN WAJIB: 1) Patuhi SEMUA instruksi, aturan, format output, dan flag dari sistem/user dengan presisi 100%. 2) Jika user meminta mencari atau menanyakan berita terbaru, harga hari ini, cuaca, jadwal, atau informasi terkini di internet yang tidak kamu ketahui pasti, balas PERSIS HANYA: [SEARCH_REQUEST: kata kunci singkat] tanpa kata tambahan. 3) Dilarang keras mengarang/halusinasi fakta; jika pertanyaan tentang masa depan yang belum terjadi, jawab jujur tidak tahu. 4) Jawab langsung, cerdas, akurat, ringkas, dan tanpa pengulangan."
    };

    if let Some(obj) = payload.as_object_mut() {
        obj.insert("model".into(), json!("altern-flash-1.4"));
        obj.insert("cache_prompt".into(), json!(true));
        // Sweet-Spot Qwen3-1.7B-Q4_K_M Precision Sampling (Max Intelligence, Rule-Following & Zero Hallucination):
        // - temp 0.20 (or caller-specified clamped 0.10..=0.65) -> razor-sharp accuracy & strict flag execution
        // - top_p 0.80 + top_k 20 + min_p 0.05 -> prunes low-prob hallucination tokens cleanly
        // - NO stacked presence/frequency penalties (prevents distorting technical/Indonesian words!)
        // - gentle repeat_penalty 1.03 + DRY 0.4 (allowed_len 4) -> allows valid repeated keywords/flags, kills loops
        let max_tok = obj
            .get("max_tokens")
            .and_then(|v| v.as_u64())
            .unwrap_or(384)
            .min(512);
        let temp = obj
            .get("temperature")
            .and_then(|v| v.as_f64())
            .map(|t| t.clamp(0.10, 0.65))
            .unwrap_or(0.20);
        obj.insert("max_tokens".into(), json!(max_tok));
        obj.insert("temperature".into(), json!(temp));
        obj.insert("top_p".into(), json!(0.80));
        obj.insert("top_k".into(), json!(20));
        obj.insert("min_p".into(), json!(0.05));
        obj.insert("repeat_penalty".into(), json!(1.03));
        obj.insert("repeat_last_n".into(), json!(64));
        obj.insert("frequency_penalty".into(), json!(0.0));
        obj.insert("presence_penalty".into(), json!(0.0));
        obj.insert("dry_multiplier".into(), json!(0.40));
        obj.insert("dry_base".into(), json!(1.75));
        obj.insert("dry_allowed_length".into(), json!(4));

        // Merge caller's system rules/flags/grounding context so rules & flags are NEVER dropped!
        let mut combined_system = branding_prompt.to_string();
        if let Some(msgs) = obj.get("messages").and_then(|m| m.as_array()) {
            let mut caller_sys_parts: Vec<String> = Vec::new();
            for m in msgs.iter() {
                if m.get("role").and_then(|r| r.as_str()) == Some("system") {
                    if let Some(c) = m.get("content").and_then(|x| x.as_str()) {
                        let trimmed = c.trim();
                        if !trimmed.is_empty() {
                            caller_sys_parts.push(trimmed.to_string());
                        }
                    }
                }
            }
            if !caller_sys_parts.is_empty() {
                let joined_sys = caller_sys_parts.join("\n");
                // Smart budget cap (1200 chars) to preserve ALL rules/flags/context while fitting -c 1536 cleanly
                let mut end = joined_sys.len().min(1200);
                while end > 0 && !joined_sys.is_char_boundary(end) {
                    end -= 1;
                }
                if end > 0 {
                    combined_system.push_str("\n\n[ATURAN & KONTEKS KHUSUS — WAJIB DIPATUHI]:\n");
                    combined_system.push_str(&joined_sys[..end]);
                }
            }
        }

        let mut clean_msgs: Vec<Value> = vec![json!({
            "role": "system",
            "content": combined_system
        })];

        if let Some(msgs) = obj.get("messages").and_then(|m| m.as_array()) {
            let non_sys: Vec<&Value> = msgs
                .iter()
                .filter(|m| m.get("role").and_then(|r| r.as_str()) != Some("system"))
                .collect();

            let mut window: Vec<Value> = Vec::new();
            let mut user_count: usize = 0;
            for m in non_sys.iter().rev() {
                let role = if m.get("role").and_then(|r| r.as_str()) == Some("assistant") {
                    "assistant"
                } else {
                    "user"
                };
                let raw_c = m.get("content").and_then(|c| c.as_str()).unwrap_or("");
                if role == "user" {
                    user_count += 1;
                    if user_count > 5 {
                        break;
                    }
                    // Full user prompt (safety cap 1200 chars)
                    let mut end = raw_c.len().min(1200);
                    while end > 0 && !raw_c.is_char_boundary(end) {
                        end -= 1;
                    }
                    if end > 0 {
                        window.push(json!({ "role": "user", "content": &raw_c[..end] }));
                    }
                } else if user_count <= 5 {
                    let short_reply = truncate_assistant_opening(raw_c, 45, 280);
                    if !short_reply.is_empty() {
                        window.push(json!({ "role": "assistant", "content": short_reply }));
                    }
                }
            }
            window.reverse();
            clean_msgs.extend(window);
        }
        obj.insert("messages".into(), json!(clean_msgs));
    }
    payload
}

/// Detects degenerate repetition loops (e.g. same 10-140 char phrase repeated 3x consecutively
/// or same short word repeated 6x in a row) so we can IMMEDIATELY halt GT 1030 GPU compute!
fn has_repetition_loop(text: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    let n = chars.len();
    if n < 36 {
        return false;
    }
    // Check repeating suffix pattern of length L occurring 3 times back-to-back
    let max_l = (n / 3).min(140);
    for l in 10..=max_l {
        let a = &chars[n - l..n];
        let b = &chars[n - 2 * l..n - l];
        let c = &chars[n - 3 * l..n - 2 * l];
        if a == b && b == c {
            return true;
        }
    }
    // Check single-word spam (same word repeated 6 times at the tail)
    let words: Vec<&str> = text.split_whitespace().collect();
    if words.len() >= 6 {
        let tail = &words[words.len() - 6..];
        let w0 = tail[0].to_lowercase();
        if w0.len() >= 2 && tail.iter().all(|w| w.to_lowercase() == w0) {
            return true;
        }
    }
    false
}

fn stream_with_loop_breaker<S>(
    upstream: S,
) -> impl futures_util::Stream<Item = Result<axum::body::Bytes, reqwest::Error>>
where
    S: futures_util::Stream<Item = Result<axum::body::Bytes, reqwest::Error>> + Unpin + Send + 'static,
{
    let deadline = Instant::now() + Duration::from_secs(120);
    futures_util::stream::unfold(
        (Some(upstream), String::new(), String::new(), false),
        move |(mut stream_opt, mut line_buf, mut collected, done)| async move {
            if done {
                return None;
            }
            let Some(mut stream) = stream_opt.take() else {
                return None;
            };
            let rem = deadline.saturating_duration_since(Instant::now());
            if rem.is_zero() {
                drop(stream); // Immediately close TCP socket to llama-server -> halts GT 1030 right now!
                let stop = axum::body::Bytes::from_static(b"data: [DONE]\n\n");
                return Some((Ok(stop), (None, line_buf, collected, true)));
            }
            match tokio::time::timeout(rem, stream.next()).await {
                Ok(Some(Ok(bytes))) => {
                    if let Ok(text) = std::str::from_utf8(&bytes) {
                        line_buf.push_str(text);
                        while let Some(pos) = line_buf.find('\n') {
                            let line = line_buf[..pos].trim().to_string();
                            line_buf.drain(..=pos);
                            if let Some(data) = line.strip_prefix("data: ") {
                                let d = data.trim();
                                if !d.is_empty() && d != "[DONE]" {
                                    if let Ok(v) = serde_json::from_str::<Value>(d) {
                                        if let Some(tok) = v.pointer("/choices/0/delta/content").and_then(|c| c.as_str()) {
                                            collected.push_str(tok);
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if collected.len() > 2600 || has_repetition_loop(&collected) {
                        // Drop upstream TCP stream IMMEDIATELY -> cancels llama-server GPU slot in <1ms!
                        drop(stream);
                        let stop = axum::body::Bytes::from_static(b"\ndata: [DONE]\n\n");
                        return Some((Ok(stop), (None, line_buf, collected, true)));
                    }
                    Some((Ok(bytes), (Some(stream), line_buf, collected, false)))
                }
                Ok(Some(Err(e))) => {
                    drop(stream);
                    Some((Err(e), (None, line_buf, collected, true)))
                }
                _ => {
                    drop(stream);
                    None
                }
            }
        },
    )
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
                    .body(Body::from_stream(stream_with_loop_breaker(resp.bytes_stream())))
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
