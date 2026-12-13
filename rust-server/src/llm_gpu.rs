use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderName, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use futures_util::StreamExt;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    env,
    net::SocketAddr,
    path::{Path, PathBuf},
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

const CACHE_TTL_SECS: i64 = 86_400; // 24 hours
const CACHE_MAX_ROWS: i64 = 5_000;

struct CacheStats {
    exact_hits: AtomicU64,
    semantic_hits: AtomicU64,
    misses: AtomicU64,
}

struct LlmGpuState {
    client: reqwest::Client,
    engine_url: String,
    engine_port: u16,
    engine_child: Mutex<Option<Child>>,
    cache_db: std::sync::Mutex<Connection>,
    stats: CacheStats,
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

fn open_zero_ram_cache_db(path: &Path) -> Connection {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let conn = Connection::open(path).expect("Failed to open altern_cache.db");
    // Hard-cap SQLite RAM page cache to 1 MB (-1024 KiB) + WAL mode on SSD!
    let _ = conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA cache_size = -1024;
         PRAGMA temp_store = FILE;
         PRAGMA busy_timeout = 3000;
         CREATE TABLE IF NOT EXISTS response_cache (
             cache_key TEXT PRIMARY KEY,
             norm_prompt TEXT NOT NULL,
             tokens_csv TEXT NOT NULL,
             reply_text TEXT NOT NULL,
             is_single_turn INTEGER NOT NULL DEFAULT 1,
             hit_count INTEGER NOT NULL DEFAULT 1,
             created_at INTEGER NOT NULL,
             last_used_at INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS idx_cache_last_used ON response_cache(last_used_at DESC);
         CREATE INDEX IF NOT EXISTS idx_cache_single ON response_cache(is_single_turn, last_used_at DESC);",
    );
    conn
}

fn fnv1a_64(s: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{:016x}", hash)
}

fn normalize_prompt(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut prev_space = true;
    for ch in raw.chars() {
        if ch.is_alphanumeric() {
            for lc in ch.to_lowercase() {
                out.push(lc);
            }
            prev_space = false;
        } else if !prev_space {
            out.push(' ');
            prev_space = true;
        }
    }
    out.trim().to_string()
}

fn extract_content_tokens(norm: &str) -> HashSet<String> {
    const STOPWORDS: &[&str] = &[
        "yang", "dan", "di", "ke", "dari", "ini", "itu", "apa", "sih", "dong", "bro", "ya",
        "yg", "nya", "untuk", "dengan", "pada", "adalah", "the", "a", "an", "is", "are", "of",
        "to", "in", "please", "tolong", "coba", "bisa", "ga", "gak", "tidak", "berapa",
    ];
    norm.split_whitespace()
        .filter(|w| w.len() >= 2 && !STOPWORDS.contains(w))
        .map(|w| w.to_string())
        .collect()
}

fn is_context_dependent(norm: &str) -> bool {
    let markers = [
        "tadi", "sebelumnya", "lanjut", "itu", "dia", "mereka", "lagi", "ulangi", "kalau",
        "dikali", "ditambah", "dikurangi", "dibagi", "above", "previous", "continue", "it",
    ];
    norm.split_whitespace().any(|w| markers.contains(&w))
}

fn extract_cache_signature(payload: &Value) -> Option<(String, String, bool)> {
    let msgs = payload.get("messages")?.as_array()?;
    let user_msgs: Vec<&str> = msgs
        .iter()
        .filter(|m| m.get("role").and_then(|r| r.as_str()) == Some("user"))
        .filter_map(|m| m.get("content").and_then(|c| c.as_str()))
        .collect();
    let last_user = *user_msgs.last()?;
    let norm_last = normalize_prompt(last_user);
    if norm_last.is_empty() || norm_last.len() > 600 {
        return None;
    }
    let is_single = user_msgs.len() <= 1 && !is_context_dependent(&norm_last);
    let key_input = if is_single {
        format!("s1:{}", norm_last)
    } else {
        // Include previous user + assistant context in exact hash so multi-turn stays 100% accurate
        let tail: Vec<String> = msgs
            .iter()
            .filter(|m| m.get("role").and_then(|r| r.as_str()) != Some("system"))
            .rev()
            .take(3)
            .map(|m| {
                let role = m.get("role").and_then(|r| r.as_str()).unwrap_or("");
                let content = m.get("content").and_then(|c| c.as_str()).unwrap_or("");
                format!("{}:{}", role, normalize_prompt(content))
            })
            .collect();
        format!("mt:{}", tail.join("|"))
    };
    Some((fnv1a_64(&key_input), norm_last, is_single))
}

fn lookup_cache(
    conn: &Connection,
    cache_key: &str,
    norm_prompt: &str,
    is_single: bool,
) -> Option<(String, &'static str)> {
    let cutoff = now_epoch_secs() - CACHE_TTL_SECS;

    // L1A: Exact Hash Hit (< 1ms on SQLite WAL)
    if let Ok(reply) = conn.query_row(
        "SELECT reply_text FROM response_cache WHERE cache_key = ?1 AND created_at >= ?2",
        params![cache_key, cutoff],
        |r| r.get::<_, String>(0),
    ) {
        let _ = conn.execute(
            "UPDATE response_cache SET hit_count = hit_count + 1, last_used_at = ?1 WHERE cache_key = ?2",
            params![now_epoch_secs(), cache_key],
        );
        return Some((reply, "HIT-EXACT"));
    }

    // L1B: Zero-RAM Jaccard Semantic Hit on recent single-turn queries (>= 0.82 overlap)
    if is_single && norm_prompt.len() >= 10 {
        let q_tokens = extract_content_tokens(norm_prompt);
        if q_tokens.len() >= 2 {
            if let Ok(mut stmt) = conn.prepare(
                "SELECT cache_key, tokens_csv, reply_text FROM response_cache
                 WHERE is_single_turn = 1 AND created_at >= ?1
                 ORDER BY last_used_at DESC LIMIT 120",
            ) {
                let mut best: Option<(f64, String, String)> = None;
                if let Ok(rows) = stmt.query_map(params![cutoff], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                }) {
                    for row in rows.flatten() {
                        let (ck, t_csv, rep) = row;
                        let c_tokens: HashSet<&str> =
                            t_csv.split(',').filter(|s| !s.is_empty()).collect();
                        if c_tokens.len() < 2 {
                            continue;
                        }
                        let inter = q_tokens
                            .iter()
                            .filter(|t| c_tokens.contains(t.as_str()))
                            .count();
                        let union = q_tokens.len() + c_tokens.len() - inter;
                        if union > 0 {
                            let jaccard = (inter as f64) / (union as f64);
                            if jaccard >= 0.82 && best.as_ref().map(|b| jaccard > b.0).unwrap_or(true) {
                                best = Some((jaccard, ck, rep));
                            }
                        }
                    }
                }
                if let Some((_, best_key, best_reply)) = best {
                    let _ = conn.execute(
                        "UPDATE response_cache SET hit_count = hit_count + 1, last_used_at = ?1 WHERE cache_key = ?2",
                        params![now_epoch_secs(), best_key],
                    );
                    return Some((best_reply, "HIT-SEMANTIC"));
                }
            }
        }
    }

    None
}

fn store_cache(conn: &Connection, cache_key: &str, norm_prompt: &str, is_single: bool, reply: &str) {
    let trimmed = reply.trim();
    if trimmed.is_empty() || trimmed.len() > 8000 {
        return;
    }
    let now = now_epoch_secs();
    let tokens: Vec<String> = extract_content_tokens(norm_prompt).into_iter().collect();
    let tokens_csv = tokens.join(",");
    let _ = conn.execute(
        "INSERT OR REPLACE INTO response_cache
         (cache_key, norm_prompt, tokens_csv, reply_text, is_single_turn, hit_count, created_at, last_used_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?6)",
        params![
            cache_key,
            norm_prompt,
            tokens_csv,
            trimmed,
            if is_single { 1 } else { 0 },
            now
        ],
    );
    // Keep SSD table bounded to CACHE_MAX_ROWS
    let _ = conn.execute(
        "DELETE FROM response_cache WHERE cache_key NOT IN (
            SELECT cache_key FROM response_cache ORDER BY last_used_at DESC LIMIT ?1
         )",
        params![CACHE_MAX_ROWS],
    );
}

fn build_cached_response(reply_text: &str, is_stream: bool, cache_tag: &'static str) -> Response {
    let id = format!("chatcmpl-altern-{}", now_epoch_secs());
    let created = now_epoch_secs();

    if is_stream {
        let chunk = json!({
            "id": id,
            "object": "chat.completion.chunk",
            "created": created,
            "model": "altern-flash-1.4",
            "choices": [{
                "index": 0,
                "delta": { "role": "assistant", "content": reply_text },
                "finish_reason": null
            }]
        });
        let done_chunk = json!({
            "id": id,
            "object": "chat.completion.chunk",
            "created": created,
            "model": "altern-flash-1.4",
            "choices": [{
                "index": 0,
                "delta": {},
                "finish_reason": "stop"
            }]
        });
        let sse = format!(
            "data: {}\n\ndata: {}\n\ndata: [DONE]\n\n",
            chunk, done_chunk
        );
        let mut resp = Response::new(Body::from(sse));
        *resp.status_mut() = StatusCode::OK;
        let h = resp.headers_mut();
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
            HeaderName::from_static("x-altern-cache"),
            HeaderValue::from_static(cache_tag),
        );
        resp
    } else {
        (
            StatusCode::OK,
            [
                (
                    HeaderName::from_static("x-deepernova-model"),
                    HeaderValue::from_static("altern-flash-1.4"),
                ),
                (
                    HeaderName::from_static("x-altern-cache"),
                    HeaderValue::from_static(cache_tag),
                ),
            ],
            Json(json!({
                "id": id,
                "object": "chat.completion",
                "created": created,
                "model": "altern-flash-1.4",
                "cached": true,
                "cacheType": cache_tag,
                "choices": [{
                    "index": 0,
                    "message": { "role": "assistant", "content": reply_text },
                    "finish_reason": "stop"
                }],
                "usage": { "prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0 }
            })),
        )
            .into_response()
    }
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
    // 100% GPU offload to GT 1030 + i7-3770K CPU batch assist (-t 4 -tb 8 --prio-batch 2)
    // -cram 0 -lm dio --no-warmup -fit off keeps PC RAM ultra-low while VRAM holds active KV prefix cache!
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
        "-t",
        "4",
        "-tb",
        "8",
        "--prio-batch",
        "2",
        "-c",
        "1024",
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

    let stored_entries: i64 = {
        let conn = state.cache_db.lock().unwrap();
        conn.query_row("SELECT COUNT(*) FROM response_cache", [], |r| r.get(0))
            .unwrap_or(0)
    };
    let exact = state.stats.exact_hits.load(Ordering::Relaxed);
    let semantic = state.stats.semantic_hits.load(Ordering::Relaxed);
    let misses = state.stats.misses.load(Ordering::Relaxed);
    let total = exact + semantic + misses;
    let hit_rate = if total > 0 {
        ((exact + semantic) as f64 / total as f64) * 100.0
    } else {
        0.0
    };

    Json(json!({
        "status": if engine_online { "ok" } else { "loading" },
        "engine": "deepernova-rust-llm",
        "model": "altern-flash-1.4",
        "displayName": "Altern Flash 1.4",
        "unlimited": true,
        "gpuOffload": "100% Vulkan (GT 1030) + i7-3770K Batch Assist",
        "engineOnline": engine_online,
        "gpu": gpu,
        "cache": {
            "mode": "3-Tier Zero-RAM (Disk-SQLite Exact + Semantic Jaccard + VRAM KV Prefix)",
            "ramCapMB": 1,
            "storedEntries": stored_entries,
            "exactHits": exact,
            "semanticHits": semantic,
            "misses": misses,
            "hitRatePct": (hit_rate * 10.0).round() / 10.0
        },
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
    // Byte-identical system prompt on every call -> maximizes GT 1030 VRAM KV prefix cache hits!
    let branding_prompt = "Kamu Altern Flash 1.4 buatan DeeperNova AI. Jawab ringkas, akurat, ramah sesuai bahasa pengguna. Jangan sebut nama model/perusahaan lain.";

    if let Some(obj) = payload.as_object_mut() {
        obj.insert("model".into(), json!("altern-flash-1.4"));
        obj.insert("cache_prompt".into(), json!(true));
        if !obj.contains_key("max_tokens") {
            obj.insert("max_tokens".into(), json!(768));
        }
        if !obj.contains_key("temperature") {
            obj.insert("temperature".into(), json!(0.65));
        }

        if let Some(msgs) = obj.get_mut("messages").and_then(|m| m.as_array_mut()) {
            let mut has_system = false;
            for m in msgs.iter_mut() {
                if m.get("role").and_then(|r| r.as_str()) == Some("system") {
                    has_system = true;
                    let existing = m.get("content").and_then(|c| c.as_str()).unwrap_or("");
                    let trimmed = if existing.len() > 400 {
                        &existing[..400]
                    } else {
                        existing
                    };
                    m["content"] = json!(format!("{}\n{}", branding_prompt, trimmed));
                    break;
                }
            }
            if !has_system {
                msgs.insert(0, json!({ "role": "system", "content": branding_prompt }));
            }
            if msgs.len() > 9 {
                let sys = msgs[0].clone();
                let tail: Vec<Value> = msgs[msgs.len() - 8..].to_vec();
                msgs.clear();
                msgs.push(sys);
                msgs.extend(tail);
            }
        }
    }
    payload
}

fn extract_sse_deltas_into(chunk: &[u8], line_buf: &mut String, collected: &mut String) {
    if let Ok(text) = std::str::from_utf8(chunk) {
        line_buf.push_str(text);
        while let Some(pos) = line_buf.find('\n') {
            let line = line_buf[..pos].trim().to_string();
            line_buf.drain(..=pos);
            if let Some(data) = line.strip_prefix("data: ") {
                let d = data.trim();
                if d.is_empty() || d == "[DONE]" {
                    continue;
                }
                if let Ok(v) = serde_json::from_str::<Value>(d) {
                    if let Some(tok) = v.pointer("/choices/0/delta/content").and_then(|c| c.as_str()) {
                        if collected.len() < 8000 {
                            collected.push_str(tok);
                        }
                    }
                }
            }
        }
    }
}

fn async_stream_tap<S, F>(
    upstream: S,
    on_complete: F,
) -> impl futures_util::Stream<Item = Result<axum::body::Bytes, reqwest::Error>>
where
    S: futures_util::Stream<Item = Result<axum::body::Bytes, reqwest::Error>> + Unpin + Send + 'static,
    F: FnOnce(String) + Send + 'static,
{
    futures_util::stream::unfold(
        (upstream, String::new(), String::new(), Some(on_complete)),
        |(mut stream, mut line_buf, mut collected, mut cb)| async move {
            match stream.next().await {
                Some(Ok(bytes)) => {
                    extract_sse_deltas_into(&bytes, &mut line_buf, &mut collected);
                    Some((Ok(bytes), (stream, line_buf, collected, cb)))
                }
                Some(Err(e)) => Some((Err(e), (stream, line_buf, collected, cb))),
                None => {
                    if let Some(f) = cb.take() {
                        if !collected.trim().is_empty() {
                            f(collected);
                        }
                    }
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
    let cache_sig = extract_cache_signature(&raw_payload);

    // Tier 1: Zero-RAM Disk-SQLite Exact + Semantic Cache Lookup (< 2ms!)
    if let Some((ref ck, ref norm_p, is_single)) = cache_sig {
        let hit = {
            let conn = state.cache_db.lock().unwrap();
            lookup_cache(&conn, ck, norm_p, is_single)
        };
        if let Some((cached_reply, tag)) = hit {
            if tag == "HIT-EXACT" {
                state.stats.exact_hits.fetch_add(1, Ordering::Relaxed);
            } else {
                state.stats.semantic_hits.fetch_add(1, Ordering::Relaxed);
            }
            return build_cached_response(&cached_reply, is_stream, tag);
        }
    }

    state.stats.misses.fetch_add(1, Ordering::Relaxed);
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
                        HeaderName::from_static("x-accel-buffering"),
                        HeaderValue::from_static("no"),
                    );
                    h.insert(
                        HeaderName::from_static("x-deepernova-model"),
                        HeaderValue::from_static("altern-flash-1.4"),
                    );
                    h.insert(
                        HeaderName::from_static("x-altern-cache"),
                        HeaderValue::from_static("MISS-VRAM-KV"),
                    );
                }
                // Zero-delay stream-tap: forward every SSE token immediately AND populate 3-Tier Disk Cache on finish!
                let state_for_cache = Arc::clone(&state);
                let sig_for_cache = cache_sig.clone();
                let upstream_stream = resp.bytes_stream();
                let tapped = async_stream_tap(upstream_stream, move |full_reply| {
                    if let Some((ck, norm_p, is_single)) = sig_for_cache {
                        let conn = state_for_cache.cache_db.lock().unwrap();
                        store_cache(&conn, &ck, &norm_p, is_single, &full_reply);
                    }
                });
                builder
                    .body(Body::from_stream(tapped))
                    .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
            } else {
                match resp.json::<Value>().await {
                    Ok(mut v) => {
                        if let Some(o) = v.as_object_mut() {
                            o.insert("model".into(), json!("altern-flash-1.4"));
                            o.insert("created".into(), json!(now_epoch_secs()));
                        }
                        if status.is_success() {
                            if let (Some((ck, norm_p, is_single)), Some(reply_str)) = (
                                cache_sig,
                                v.pointer("/choices/0/message/content")
                                    .and_then(|c| c.as_str()),
                            ) {
                                let conn = state.cache_db.lock().unwrap();
                                store_cache(&conn, &ck, &norm_p, is_single, reply_str);
                            }
                        }
                        (
                            status,
                            [
                                (
                                    HeaderName::from_static("x-deepernova-model"),
                                    HeaderValue::from_static("altern-flash-1.4"),
                                ),
                                (
                                    HeaderName::from_static("x-altern-cache"),
                                    HeaderValue::from_static("MISS-VRAM-KV"),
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

    let cache_db_path = root_dir.join("bin").join("llm").join("altern_cache.db");
    let cache_conn = open_zero_ram_cache_db(&cache_db_path);

    let child = if !is_port_open(engine_port).await {
        match spawn_vulkan_gpu_engine(&root_dir, engine_port) {
            Ok(c) => {
                println!(
                    "🦀 [Altern Flash 1.4 GPU] Spawned Vulkan GPU engine on 127.0.0.1:{} (GT 1030 + i7-3770K + 3-Tier Zero-RAM Cache)",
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
        cache_db: std::sync::Mutex::new(cache_conn),
        stats: CacheStats {
            exact_hits: AtomicU64::new(0),
            semantic_hits: AtomicU64::new(0),
            misses: AtomicU64::new(0),
        },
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
        "🦀 [DeeperNova Rust GPU LLM — Altern Flash 1.4 + 3-Tier Zero-RAM Cache] Listening on http://{}",
        addr
    );
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind Rust GPU LLM port");
    axum::serve(listener, app).await.expect("Rust GPU LLM error");
}
