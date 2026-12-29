mod security_shield;

use axum::{
    body::Body,
    extract::{Multipart, Path, Request, State},
    http::{header, HeaderName, HeaderValue, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use futures_util::TryStreamExt;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::{
    env,
    net::SocketAddr,
    path::{Path as StdPath, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::net::TcpStream;

struct CoreEdgeState {
    db: Mutex<Connection>,
    client: reqwest::Client,
    worker_base: String,
    office_base: String,
    search_base: String,
    gateway_base: String,
    gpu_llm_base: String,
    worker_port: u16,
    root_dir: PathBuf,
    started_at: Instant,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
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

fn fnv1a_hex(s: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{:016x}", h)
}

async fn health_handler(State(state): State<Arc<CoreEdgeState>>) -> impl IntoResponse {
    let worker_online = is_port_open(state.worker_port).await;
    (
        StatusCode::OK,
        [(
            HeaderName::from_static("x-powered-by-edge"),
            HeaderValue::from_static("deepernova-rust-core"),
        )],
        Json(json!({
            "status": "ok",
            "ok": true,
            "engine": "deepernova-rust-core",
            "mode": "phase-1-native-rust",
            "nativeModules": ["health", "serve-upload", "vision-upload", "public-stats", "v1-chat-direct", "apk-downloads"],
            "worker": state.worker_base,
            "workerOnline": worker_online,
            "uptimeSecs": state.started_at.elapsed().as_secs(),
            "timestamp": now_ms()
        })),
    )
}

// ============================================================================
// 1. NATIVE RUST PUBLIC ANALYTICS (/api/public-stats & /api/public-stats/visit)
// ============================================================================
async fn public_stats_get(State(state): State<Arc<CoreEdgeState>>) -> impl IntoResponse {
    let cutoff_24h = now_ms() - 86_400_000;
    let (total_visitors, active_ip_users, active_ips_24h, total_messages, total_tokens) = {
        let conn = state.db.lock().unwrap();
        let visitors: i64 = conn
            .query_row(
                "SELECT value FROM site_analytics_counters WHERE metric = 'total_page_views'",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let ip_users: i64 = conn
            .query_row("SELECT COUNT(*) FROM site_visitor_ips", [], |r| r.get(0))
            .unwrap_or(0);
        let ips_24h: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM site_visitor_ips WHERE lastSeenAt >= ?1",
                params![cutoff_24h],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let msg_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM chat_messages", [], |r| r.get(0))
            .unwrap_or(0);
        let job_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM chat_jobs", [], |r| r.get(0))
            .unwrap_or(0);
        let tokens: i64 = conn
            .query_row(
                "SELECT COALESCE(SUM(tokensUsed), 0) FROM users",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);
        (
            visitors,
            ip_users,
            ips_24h,
            msg_count + job_count,
            tokens.max(600_000),
        )
    };

    let up_mins = (state.started_at.elapsed().as_secs() / 60).max(1);
    (
        StatusCode::OK,
        [(
            HeaderName::from_static("x-powered-by-edge"),
            HeaderValue::from_static("deepernova-rust-core"),
        )],
        Json(json!({
            "success": true,
            "engine": "deepernova-rust-core",
            "stats": {
                "totalVisitors": total_visitors,
                "activeIpUsers": active_ip_users,
                "activeIps24h": active_ips_24h,
                "totalMessages": total_messages,
                "totalTokens": total_tokens,
                "serverStatus": "online",
                "uptime": format!("{}m", up_mins),
                "lastUpdated": now_ms()
            }
        })),
    )
}

async fn public_stats_visit(
    State(state): State<Arc<CoreEdgeState>>,
    headers: axum::http::HeaderMap,
) -> impl IntoResponse {
    let raw_ip = headers
        .get("cf-connecting-ip")
        .or_else(|| headers.get("x-forwarded-for"))
        .and_then(|v| v.to_str().ok())
        .unwrap_or("127.0.0.1")
        .split(',')
        .next()
        .unwrap_or("127.0.0.1")
        .trim()
        .to_string();
    let ip_hash = fnv1a_hex(&raw_ip);
    let now = now_ms();
    {
        let conn = state.db.lock().unwrap();
        let _ = conn.execute(
            "INSERT INTO site_analytics_counters (metric, value, updatedAt) VALUES ('total_page_views', 1, ?1)
             ON CONFLICT(metric) DO UPDATE SET value = value + 1, updatedAt = ?1",
            params![now],
        );
        let _ = conn.execute(
            "INSERT INTO site_visitor_ips (ipHash, maskedIp, visitCount, firstSeenAt, lastSeenAt)
             VALUES (?1, 'masked', 1, ?2, ?2)
             ON CONFLICT(ipHash) DO UPDATE SET visitCount = visitCount + 1, lastSeenAt = ?2",
            params![ip_hash, now],
        );
    }
    (
        StatusCode::OK,
        [(
            HeaderName::from_static("x-powered-by-edge"),
            HeaderValue::from_static("deepernova-rust-core"),
        )],
        Json(json!({ "success": true, "engine": "deepernova-rust-core" })),
    )
}

// ============================================================================
// 2. NATIVE RUST PHOTO/FILE UPLOAD (/api/vision/upload) & SERVE (/api/serve-upload/:filename)
// ============================================================================
fn mime_for_ext(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "pdf" => Some("application/pdf"),
        "txt" => Some("text/plain; charset=utf-8"),
        "json" => Some("application/json"),
        "csv" => Some("text/csv; charset=utf-8"),
        "html" => Some("text/html; charset=utf-8"),
        "md" => Some("text/markdown; charset=utf-8"),
        "pptx" => Some("application/vnd.openxmlformats-officedocument.presentationml.presentation"),
        "docx" => Some("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        _ => None,
    }
}

async fn vision_upload_handler(
    State(state): State<Arc<CoreEdgeState>>,
    mut multipart: Multipart,
) -> Response {
    let vault_dir = state.root_dir.join("server").join("data").join("chat-uploads");
    let _ = tokio::fs::create_dir_all(&vault_dir).await;

    while let Ok(Some(field)) = multipart.next_field().await {
        let orig_name = field.file_name().unwrap_or("upload.png").to_string();
        let ext = StdPath::new(&orig_name)
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_else(|| "png".to_string());
        if mime_for_ext(&ext).is_none() {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "success": false, "error": "Unsupported file type" })),
            )
                .into_response();
        }
        let Ok(bytes) = field.bytes().await else {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "success": false, "error": "Failed reading upload bytes" })),
            )
                .into_response();
        };
        let fname = format!("upload_{}_{}.{}", now_ms(), fnv1a_hex(&orig_name), ext);
        let dest = vault_dir.join(&fname);
        if let Err(e) = tokio::fs::write(&dest, &bytes).await {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "success": false, "error": e.to_string() })),
            )
                .into_response();
        }
        let public_url = format!("/api/serve-upload/{}", fname);
        return (
            StatusCode::OK,
            [(
                HeaderName::from_static("x-powered-by-edge"),
                HeaderValue::from_static("deepernova-rust-core"),
            )],
            Json(json!({
                "success": true,
                "engine": "deepernova-rust-core",
                "filename": fname,
                "originalName": orig_name,
                "size": bytes.len(),
                "url": public_url,
                "imageUrl": public_url
            })),
        )
            .into_response();
    }

    (
        StatusCode::BAD_REQUEST,
        Json(json!({ "success": false, "error": "No file field found" })),
    )
        .into_response()
}

async fn serve_upload_handler(
    State(state): State<Arc<CoreEdgeState>>,
    Path(raw_filename): Path<String>,
) -> Response {
    let filename = StdPath::new(&raw_filename)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    if filename.is_empty() || filename != raw_filename || filename.contains("..") {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "Access denied" }))).into_response();
    }

    let ext = StdPath::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let Some(content_type) = mime_for_ext(&ext) else {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "File type not allowed" })),
        )
            .into_response();
    };

    let candidates = [
        state.root_dir.join("server").join("data").join("chat-uploads").join(filename),
        state.root_dir.join("server").join("uploads").join(filename),
        env::temp_dir().join("deepernova-uploads").join(filename),
    ];

    for path in candidates {
        if let Ok(bytes) = tokio::fs::read(&path).await {
            let mut resp = Response::new(Body::from(bytes));
            *resp.status_mut() = StatusCode::OK;
            let headers = resp.headers_mut();
            headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
            headers.insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=31536000, immutable"),
            );
            headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
            headers.insert(
                HeaderName::from_static("x-powered-by-edge"),
                HeaderValue::from_static("deepernova-rust-core"),
            );
            return resp;
        }
    }

    (
        StatusCode::NOT_FOUND,
        Json(json!({ "error": "File not found", "file": filename })),
    )
        .into_response()
}

// ============================================================================
// 3. NATIVE RUST DIRECT CHAT ROUTER (/v1/chat/completions -> GT 1030 :8000 or Rust Gateway :3005)
// ============================================================================
async fn direct_v1_chat_completions(
    State(state): State<Arc<CoreEdgeState>>,
    Json(payload): Json<Value>,
) -> Response {
    let model_low = payload
        .get("model")
        .and_then(|m| m.as_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let is_local_flash = model_low.contains("altern-flash");
    let target = if is_local_flash {
        format!("{}/v1/chat/completions", state.gpu_llm_base)
    } else {
        format!("{}/v1/chat/completions", state.gateway_base)
    };

    match state.client.post(&target).json(&payload).send().await {
        Ok(up) => {
            let status = StatusCode::from_u16(up.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
            let mut builder = Response::builder().status(status);
            {
                let h = builder.headers_mut().unwrap();
                for (name, value) in up.headers().iter() {
                    let lower = name.as_str().to_ascii_lowercase();
                    if is_hop_by_hop(&lower) {
                        continue;
                    }
                    if let (Ok(an), Ok(av)) = (
                        HeaderName::from_bytes(name.as_str().as_bytes()),
                        HeaderValue::from_bytes(value.as_bytes()),
                    ) {
                        h.append(an, av);
                    }
                }
                h.insert(
                    HeaderName::from_static("x-powered-by-edge"),
                    HeaderValue::from_static("deepernova-rust-core-direct"),
                );
            }
            builder
                .body(Body::from_stream(up.bytes_stream()))
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": { "message": e.to_string() } })),
        )
            .into_response(),
    }
}

fn is_hop_by_hop(name: &str) -> bool {
    matches!(
        name,
        "connection"
            | "keep-alive"
            | "proxy-authenticate"
            | "proxy-authorization"
            | "te"
            | "trailer"
            | "transfer-encoding"
            | "upgrade"
            | "host"
    )
}

async fn proxy_to_worker(
    State(state): State<Arc<CoreEdgeState>>,
    req: Request,
) -> Response {
    let method_str = req.method().as_str();
    let req_method = match reqwest::Method::from_bytes(method_str.as_bytes()) {
        Ok(m) => m,
        Err(_) => return (StatusCode::BAD_REQUEST, "Unsupported HTTP method").into_response(),
    };

    let path_and_query = req
        .uri()
        .path_and_query()
        .map(|pq| pq.as_str())
        .unwrap_or("/");
    let is_search_route = path_and_query == "/api/search"
        || path_and_query.starts_with("/api/search?")
        || path_and_query.starts_with("/api/v1/search")
        || path_and_query.starts_with("/api/v1/images")
        || path_and_query.starts_with("/api/v1/news")
        || path_and_query.starts_with("/api/v1/health")
        || path_and_query.starts_with("/api/v1/crawler")
        || path_and_query.starts_with("/api/crawler")
        || path_and_query.starts_with("/api/suggestions/trending")
        || path_and_query.starts_with("/api/images/crawl")
        || path_and_query.starts_with("/api/images/recent")
        || path_and_query.starts_with("/api/images/stats")
        || path_and_query.starts_with("/api/tunnel/info")
        || path_and_query.starts_with("/api/ai/")
        || path_and_query == "/api/news"
        || path_and_query.starts_with("/api/news/")
        || path_and_query.starts_with("/api/news?")
        || path_and_query == "/api/tokoh"
        || path_and_query.starts_with("/api/tokoh/")
        || path_and_query.starts_with("/api/tokoh?")
        || path_and_query == "/api/geo"
        || path_and_query.starts_with("/api/geo/")
        || path_and_query.starts_with("/api/geo?")
        || path_and_query == "/api/crawl"
        || path_and_query.starts_with("/api/crawl/")
        || path_and_query == "/api/economics"
        || path_and_query.starts_with("/api/economics/")
        || path_and_query.starts_with("/api/proxy-image");

    let upstream_base = if path_and_query.starts_with("/api/office-agent") {
        &state.office_base
    } else if is_search_route {
        &state.search_base
    } else {
        &state.worker_base
    };
    let target_url = format!("{}{}", upstream_base, path_and_query);

    let mut upstream_req = state.client.request(req_method, &target_url);

    for (name, value) in req.headers().iter() {
        let lower = name.as_str().to_ascii_lowercase();
        if is_hop_by_hop(&lower) {
            continue;
        }
        if let Ok(req_name) = reqwest::header::HeaderName::from_bytes(name.as_str().as_bytes()) {
            if let Ok(req_val) = reqwest::header::HeaderValue::from_bytes(value.as_bytes()) {
                upstream_req = upstream_req.header(req_name, req_val);
            }
        }
    }

    if req.method() != Method::GET && req.method() != Method::HEAD {
        let stream = req
            .into_body()
            .into_data_stream()
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()));
        upstream_req = upstream_req.body(reqwest::Body::wrap_stream(stream));
    }

    match upstream_req.send().await {
        Ok(upstream_resp) => {
            let status = StatusCode::from_u16(upstream_resp.status().as_u16())
                .unwrap_or(StatusCode::BAD_GATEWAY);

            let mut resp_builder = Response::builder().status(status);
            {
                let headers = resp_builder.headers_mut().unwrap();
                for (name, value) in upstream_resp.headers().iter() {
                    let lower = name.as_str().to_ascii_lowercase();
                    if is_hop_by_hop(&lower) {
                        continue;
                    }
                    if let Ok(ax_name) = HeaderName::from_bytes(name.as_str().as_bytes()) {
                        if let Ok(ax_val) = HeaderValue::from_bytes(value.as_bytes()) {
                            headers.append(ax_name, ax_val);
                        }
                    }
                }
                headers.insert(
                    HeaderName::from_static("x-powered-by-edge"),
                    HeaderValue::from_static("deepernova-rust-core"),
                );
            }

            let body_stream = upstream_resp.bytes_stream();
            resp_builder
                .body(Body::from_stream(body_stream))
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({
                "error": "Core worker temporarily unreachable",
                "engine": "deepernova-rust-core",
                "detail": e.to_string()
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

    let port: u16 = env::var("RUST_CORE_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(3001);

    let worker_base = env::var("NODE_WORKER_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:3002".to_string())
        .trim_end_matches('/')
        .to_string();

    let office_base = env::var("RUST_OFFICE_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:3006".to_string())
        .trim_end_matches('/')
        .to_string();

    let search_base = env::var("RUST_SEARCH_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:4000".to_string())
        .trim_end_matches('/')
        .to_string();

    let gateway_base = env::var("RUST_GATEWAY_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:3005".to_string())
        .trim_end_matches('/')
        .to_string();

    let gpu_llm_base = env::var("RUST_LLM_URL_BASE")
        .unwrap_or_else(|_| "http://127.0.0.1:8000".to_string())
        .trim_end_matches('/')
        .to_string();

    let worker_port: u16 = worker_base
        .rsplit(':')
        .next()
        .and_then(|p| p.parse().ok())
        .unwrap_or(3002);

    let db_path = root_dir.join("server").join("deepernova.db");
    let conn = Connection::open(&db_path).expect("Failed to open server/deepernova.db");
    let _ = conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA cache_size = -1024; PRAGMA busy_timeout = 5000;");

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .pool_max_idle_per_host(32)
        .no_gzip()
        .no_brotli()
        .no_deflate()
        .build()
        .expect("Failed to build HTTP client");

    let state = Arc::new(CoreEdgeState {
        db: Mutex::new(conn),
        client,
        worker_base: worker_base.clone(),
        office_base,
        search_base,
        gateway_base,
        gpu_llm_base,
        worker_port,
        root_dir,
        started_at: Instant::now(),
    });

    let app = Router::new()
        .route("/health", get(health_handler))
        .route("/api/ping", get(health_handler))
        .route("/api/public-stats", get(public_stats_get))
        .route("/api/public-stats/visit", post(public_stats_visit))
        .route("/api/vision/upload", post(vision_upload_handler))
        .route("/api/serve-upload/:filename", get(serve_upload_handler))
        .route("/v1/chat/completions", post(direct_v1_chat_completions))
        .fallback(proxy_to_worker)
        .layer(axum::middleware::from_fn(security_shield::shield_middleware))
        .with_state(state);

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    println!(
        "🦀 [DeeperNova Rust Core Edge — Phase 1 Native] Listening on http://{} (SQLite: {:?})",
        addr, db_path
    );

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind Rust Core Edge port");
    axum::serve(listener, app).await.expect("Core Edge error");
}
