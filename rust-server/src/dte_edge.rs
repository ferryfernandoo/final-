mod security_shield;

use axum::{
    body::Body,
    extract::State,
    http::{header, Request, StatusCode},
    response::{IntoResponse, Response},
    routing::{any, get},
    Json, Router,
};
use futures_util::StreamExt;
use reqwest::Client;
use serde_json::json;
use std::{
    env,
    net::SocketAddr,
    path::PathBuf,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tower_http::{
    cors::{Any, CorsLayer},
    services::{ServeDir, ServeFile},
};

struct DteEdgeState {
    client: Client,
    backend_origin: String,
}

async fn ping_handler() -> impl IntoResponse {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    Json(json!({
        "status": "ok",
        "datacenter": "Deepernova Rust Edge Data Center",
        "engine": "deepernova-rust-dte-edge",
        "timestamp": ts
    }))
}

async fn proxy_to_dte_backend(
    State(state): State<Arc<DteEdgeState>>,
    req: Request<Body>,
) -> Response {
    let method = req.method().clone();
    let path_and_query = req
        .uri()
        .path_and_query()
        .map(|pq| pq.as_str())
        .unwrap_or("/");
    let target_url = format!("{}{}", state.backend_origin, path_and_query);

    let mut req_builder = state
        .client
        .request(method, &target_url)
        .timeout(Duration::from_secs(20));

    for (name, val) in req.headers() {
        if name != header::HOST && name != header::CONTENT_LENGTH {
            req_builder = req_builder.header(name, val);
        }
    }

    let body_bytes = axum::body::to_bytes(req.into_body(), 50 * 1024 * 1024)
        .await
        .unwrap_or_default();
    if !body_bytes.is_empty() {
        req_builder = req_builder.body(body_bytes);
    }

    match req_builder.send().await {
        Ok(resp) => {
            let status = resp.status();
            let mut resp_builder = Response::builder().status(status);
            for (k, v) in resp.headers() {
                let kl = k.as_str().to_ascii_lowercase();
                if k != header::TRANSFER_ENCODING
                    && k != header::CONNECTION
                    && !kl.starts_with("access-control-")
                {
                    resp_builder = resp_builder.header(k, v);
                }
            }
            let stream = resp.bytes_stream().map(|c| {
                c.map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))
            });
            resp_builder
                .body(Body::from_stream(stream))
                .unwrap_or_else(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Proxy build error").into_response())
        }
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": format!("DTE Backend unavailable: {}", e) })),
        )
            .into_response(),
    }
}

#[tokio::main]
async fn main() {
    let port: u16 = env::var("RUST_DTE_EDGE_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(5173);
    let backend_origin = env::var("DTE_BACKEND_ORIGIN")
        .unwrap_or_else(|_| "http://127.0.0.1:5000".into());

    let client = Client::builder()
        .pool_max_idle_per_host(8)
        .tcp_nodelay(true)
        .build()
        .expect("Failed to build client");

    let state = Arc::new(DteEdgeState {
        client,
        backend_origin,
    });

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let dist_dir = PathBuf::from("../dist/dte");
    let alt_dir = PathBuf::from(r"F:\order dte\user\dist");
    let static_root = if dist_dir.exists() { dist_dir } else { alt_dir };

    let mut app = Router::new()
        .route("/api/ping", get(ping_handler))
        .route("/api/*path", any(proxy_to_dte_backend))
        .route("/uploads/*path", any(proxy_to_dte_backend))
        .layer(axum::middleware::from_fn(security_shield::shield_middleware))
        .layer(cors)
        .with_state(state);

    if static_root.exists() {
        let index_html = static_root.join("index.html");
        app = app.fallback_service(
            ServeDir::new(static_root).not_found_service(ServeFile::new(index_html)),
        );
    }

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    println!("🦀 [DeeperNova Rust DTE Edge] Listening on http://{} (~5 MB RAM)", addr);
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind DTE edge port");
    axum::serve(listener, app).await.expect("DTE edge error");
}
