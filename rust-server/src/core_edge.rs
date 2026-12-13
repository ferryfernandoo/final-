use axum::{
    body::Body,
    extract::{Path, Request, State},
    http::{header, HeaderName, HeaderValue, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use futures_util::TryStreamExt;
use serde_json::json;
use std::{
    env,
    net::SocketAddr,
    path::{Path as StdPath, PathBuf},
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::net::TcpStream;

struct CoreEdgeState {
    client: reqwest::Client,
    worker_base: String,
    office_base: String,
    worker_port: u16,
    root_dir: PathBuf,
    started_at: Instant,
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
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
            "mode": "strangler-fig",
            "worker": state.worker_base,
            "workerOnline": worker_online,
            "uptimeSecs": state.started_at.elapsed().as_secs(),
            "timestamp": now_ms()
        })),
    )
}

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
    let upstream_base = if path_and_query.starts_with("/api/office-agent") {
        &state.office_base
    } else {
        &state.worker_base
    };
    let target_url = format!("{}{}", upstream_base, path_and_query);

    let mut upstream_req = state.client.request(req_method, &target_url);

    // Forward all headers (except hop-by-hop & host), preserving Cookie, Authorization, Origin, etc.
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

    // Stream request body directly (handles JSON, multipart, 50MB uploads without extra copies)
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
                            // CRITICAL: use append() so multiple Set-Cookie headers are preserved intact!
                            headers.append(ax_name, ax_val);
                        }
                    }
                }
                headers.insert(
                    HeaderName::from_static("x-powered-by-edge"),
                    HeaderValue::from_static("deepernova-rust-core"),
                );
            }

            // Zero-copy streaming response (SSE / audio / large files stream immediately!)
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

    let worker_port: u16 = worker_base
        .rsplit(':')
        .next()
        .and_then(|p| p.parse().ok())
        .unwrap_or(3002);

    // No overall request timeout so SSE streams (Chat Jobs, Codex, Office Agent) stay open indefinitely
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .pool_max_idle_per_host(32)
        .build()
        .expect("Failed to build HTTP client");

    let state = Arc::new(CoreEdgeState {
        client,
        worker_base: worker_base.clone(),
        office_base: office_base.clone(),
        worker_port,
        root_dir,
        started_at: Instant::now(),
    });

    let app = Router::new()
        .route("/health", get(health_handler))
        .route("/api/ping", get(health_handler))
        .route("/api/serve-upload/:filename", get(serve_upload_handler))
        .fallback(proxy_to_worker)
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    println!(
        "🦀 [DeeperNova Rust Core Edge] Listening on http://{} -> worker {}",
        addr, worker_base
    );

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind Rust Core Edge port");
    axum::serve(listener, app).await.expect("Core Edge error");
}
