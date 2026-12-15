mod security_shield;

use axum::{
    body::Body,
    extract::{Path, Query, Request, State},
    http::{header, HeaderName, HeaderValue, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use futures_util::TryStreamExt;
use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    env,
    net::SocketAddr,
    path::{Path as StdPath, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

struct OfficeState {
    db: Mutex<Connection>,
    client: reqwest::Client,
    puppeteer_worker: String,
    root_dir: PathBuf,
    started_at: Instant,
}

#[derive(Deserialize)]
struct OwnerQuery {
    #[serde(rename = "ownerKey")]
    owner_key: Option<String>,
    limit: Option<i64>,
}

#[derive(Deserialize)]
struct ProxyUrlQuery {
    url: String,
}

fn is_safe_public_http_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return None;
    }
    let after_scheme = trimmed.split("://").nth(1)?;
    let host_port = after_scheme.split('/').next().unwrap_or("");
    let host = host_port.split(':').next().unwrap_or("").to_ascii_lowercase();
    if host.is_empty()
        || host == "localhost"
        || host.ends_with(".local")
        || host.starts_with("127.")
        || host.starts_with("10.")
        || host.starts_with("192.168.")
        || host.starts_with("169.254.")
        || host.starts_with("172.16.")
        || host.starts_with("172.17.")
        || host.starts_with("172.18.")
        || host.starts_with("172.19.")
        || host.starts_with("172.2")
        || host.starts_with("172.30.")
        || host.starts_with("172.31.")
        || host.contains('[')
        || host == "::1"
    {
        return None;
    }
    Some(trimmed.to_string())
}

async fn client_proxy_handler(
    State(state): State<Arc<OfficeState>>,
    Query(q): Query<ProxyUrlQuery>,
) -> Response {
    let Some(safe_url) = is_safe_public_http_url(&q.url) else {
        return (StatusCode::FORBIDDEN, "Blocked unsafe URL").into_response();
    };

    let fetch_client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::limited(5))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .build()
        .unwrap_or_else(|_| state.client.clone());

    match fetch_client
        .get(&safe_url)
        .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
        .header("Accept-Language", "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7")
        .send()
        .await
    {
        Ok(up) => {
            let final_url = up.url().to_string();
            let ctype = up
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("text/html; charset=utf-8")
                .to_string();

            if ctype.to_ascii_lowercase().contains("text/html") {
                let html = up.text().await.unwrap_or_default();
                let base_tag = format!("<base href=\"{}\" target=\"_blank\" />", final_url.replace('"', "%22"));
                let remote_ctrl_script = r#"<script>(function(){window.addEventListener('message',function(e){var d=e&&e.data;if(!d||typeof d!=='object')return;if(d.type==='dpn_scroll'){window.scrollBy({top:Number(d.deltaY)||420,behavior:'smooth'});}else if(d.type==='dpn_click_ring'){var r=document.createElement('div');r.style.cssText='position:fixed;left:'+(d.xPct||40)+'%;top:'+(d.yPct||35)+'%;width:28px;height:28px;margin:-14px 0 0 -14px;border-radius:50%;border:3px solid #0890ff;background:rgba(8,144,255,0.22);pointer-events:none;z-index:2147483647;transition:transform .45s ease,opacity .45s ease;';document.body.appendChild(r);requestAnimationFrame(function(){r.style.transform='scale(2.4)';r.style.opacity='0';});setTimeout(function(){r.remove();},500);}});})();</script>"#;
                let with_base = if let Some(idx) = html.to_ascii_lowercase().find("<head>") {
                    format!("{}{}{}", &html[..idx + 6], base_tag, &html[idx + 6..])
                } else if let Some(idx) = html.to_ascii_lowercase().find("<head ") {
                    if let Some(gt) = html[idx..].find('>') {
                        let pos = idx + gt + 1;
                        format!("{}{}{}", &html[..pos], base_tag, &html[pos..])
                    } else {
                        format!("{}{}", base_tag, html)
                    }
                } else {
                    format!("{}{}", base_tag, html)
                };
                let injected = if let Some(b_idx) = with_base.to_ascii_lowercase().rfind("</body>") {
                    format!("{}{}{}", &with_base[..b_idx], remote_ctrl_script, &with_base[b_idx..])
                } else {
                    format!("{}{}", with_base, remote_ctrl_script)
                };
                let mut resp = Response::new(Body::from(injected));
                *resp.status_mut() = StatusCode::OK;
                let h = resp.headers_mut();
                h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8"));
                h.insert(HeaderName::from_static("x-powered-by-office"), HeaderValue::from_static("deepernova-rust-office"));
                resp
            } else {
                let bytes = up.bytes().await.unwrap_or_default();
                let mut resp = Response::new(Body::from(bytes));
                *resp.status_mut() = StatusCode::OK;
                if let Ok(hv) = HeaderValue::from_str(&ctype) {
                    resp.headers_mut().insert(header::CONTENT_TYPE, hv);
                }
                resp
            }
        }
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            format!("<html><body style='font-family:sans-serif;background:#0f172a;color:#e2e8f0;padding:24px'><h3>Gagal memuat halaman</h3><p>{}</p><a href='{}' target='_blank' style='color:#38bdf8'>Buka langsung di tab baru ↗</a></body></html>", e, safe_url),
        )
            .into_response(),
    }
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn resolve_owner_from_headers(headers: &axum::http::HeaderMap, q_owner: Option<&str>) -> String {
    if let Some(v) = headers.get("x-office-owner").and_then(|h| h.to_str().ok()) {
        if !v.trim().is_empty() {
            return v.trim().to_string();
        }
    }
    if let Some(v) = headers.get("x-device-id").and_then(|h| h.to_str().ok()) {
        if !v.trim().is_empty() {
            return v.trim().to_string();
        }
    }
    if let Some(v) = q_owner {
        if !v.trim().is_empty() {
            return v.trim().to_string();
        }
    }
    "guest_office".to_string()
}

async fn health_handler(State(state): State<Arc<OfficeState>>) -> impl IntoResponse {
    let (bots, messages, audits) = {
        let conn = state.db.lock().unwrap();
        let b: i64 = conn
            .query_row("SELECT COUNT(*) FROM office_bots", [], |r| r.get(0))
            .unwrap_or(0);
        let m: i64 = conn
            .query_row("SELECT COUNT(*) FROM office_bot_messages", [], |r| r.get(0))
            .unwrap_or(0);
        let a: i64 = conn
            .query_row("SELECT COUNT(*) FROM office_audit_logs", [], |r| r.get(0))
            .unwrap_or(0);
        (b, m, a)
    };

    (
        StatusCode::OK,
        [(
            HeaderName::from_static("x-powered-by-office"),
            HeaderValue::from_static("deepernova-rust-office"),
        )],
        Json(json!({
            "status": "ok",
            "ok": true,
            "engine": "deepernova-rust-office",
            "puppeteerWorker": state.puppeteer_worker,
            "dbStats": { "bots": bots, "messages": messages, "auditLogs": audits },
            "uptimeSecs": state.started_at.elapsed().as_secs(),
            "timestamp": now_ms()
        })),
    )
}

async fn audit_handler(
    State(state): State<Arc<OfficeState>>,
    headers: axum::http::HeaderMap,
    Query(q): Query<OwnerQuery>,
) -> impl IntoResponse {
    // If authenticated session cookie exists, proxy to worker so req.user.id is resolved accurately
    if headers.contains_key(header::COOKIE) {
        return proxy_simple_get(&state, &headers, "/api/office-agent/audit", q.limit).await;
    }
    let owner = resolve_owner_from_headers(&headers, q.owner_key.as_deref());
    let limit = q.limit.unwrap_or(80).clamp(1, 300);

    let logs: Vec<Value> = {
        let conn = state.db.lock().unwrap();
        let mut stmt = match conn.prepare(
            "SELECT id, ownerKey, botId, sourceType, provider, actionName, status, summary, detailJson, createdAt
             FROM office_audit_logs WHERE ownerKey = ?1 ORDER BY createdAt DESC LIMIT ?2",
        ) {
            Ok(s) => s,
            Err(_) => return (StatusCode::OK, Json(json!({ "success": true, "logs": [] }))).into_response(),
        };
        stmt.query_map(params![owner, limit], |row| {
            Ok(json!({
                "id": row.get::<_, String>(0).unwrap_or_default(),
                "ownerKey": row.get::<_, String>(1).unwrap_or_default(),
                "botId": row.get::<_, Option<String>>(2).unwrap_or(None),
                "sourceType": row.get::<_, Option<String>>(3).unwrap_or(None),
                "provider": row.get::<_, Option<String>>(4).unwrap_or(None),
                "actionName": row.get::<_, Option<String>>(5).unwrap_or(None),
                "status": row.get::<_, Option<String>>(6).unwrap_or(None),
                "summary": row.get::<_, Option<String>>(7).unwrap_or(None),
                "detailJson": row.get::<_, Option<String>>(8).unwrap_or(None),
                "createdAt": row.get::<_, i64>(9).unwrap_or(0)
            }))
        })
        .ok()
        .map(|it| it.filter_map(Result::ok).collect())
        .unwrap_or_default()
    };

    (
        StatusCode::OK,
        [(
            HeaderName::from_static("x-powered-by-office"),
            HeaderValue::from_static("deepernova-rust-office"),
        )],
        Json(json!({ "success": true, "logs": logs, "engine": "deepernova-rust-office" })),
    )
        .into_response()
}

async fn journey_handler(
    State(state): State<Arc<OfficeState>>,
    headers: axum::http::HeaderMap,
    Query(q): Query<OwnerQuery>,
) -> impl IntoResponse {
    if headers.contains_key(header::COOKIE) {
        return proxy_simple_get(&state, &headers, "/api/office-agent/journey", q.limit).await;
    }
    let owner = resolve_owner_from_headers(&headers, q.owner_key.as_deref());
    let limit = q.limit.unwrap_or(80).clamp(1, 300);

    let logs: Vec<Value> = {
        let conn = state.db.lock().unwrap();
        let mut stmt = match conn.prepare(
            "SELECT id, ownerKey, actorBotId, actorName, actorColor, targetName, category, summary, detailJson, createdAt
             FROM office_journey_logs WHERE ownerKey = ?1 ORDER BY createdAt DESC LIMIT ?2",
        ) {
            Ok(s) => s,
            Err(_) => return (StatusCode::OK, Json(json!({ "success": true, "logs": [] }))).into_response(),
        };
        stmt.query_map(params![owner, limit], |row| {
            Ok(json!({
                "id": row.get::<_, String>(0).unwrap_or_default(),
                "ownerKey": row.get::<_, String>(1).unwrap_or_default(),
                "actorBotId": row.get::<_, Option<String>>(2).unwrap_or(None),
                "actorName": row.get::<_, Option<String>>(3).unwrap_or(None),
                "actorColor": row.get::<_, Option<String>>(4).unwrap_or(None),
                "targetName": row.get::<_, Option<String>>(5).unwrap_or(None),
                "category": row.get::<_, Option<String>>(6).unwrap_or(None),
                "summary": row.get::<_, Option<String>>(7).unwrap_or(None),
                "detailJson": row.get::<_, Option<String>>(8).unwrap_or(None),
                "createdAt": row.get::<_, i64>(9).unwrap_or(0)
            }))
        })
        .ok()
        .map(|it| it.filter_map(Result::ok).collect())
        .unwrap_or_default()
    };

    (
        StatusCode::OK,
        [(
            HeaderName::from_static("x-powered-by-office"),
            HeaderValue::from_static("deepernova-rust-office"),
        )],
        Json(json!({ "success": true, "logs": logs, "engine": "deepernova-rust-office" })),
    )
        .into_response()
}

async fn media_handler(
    State(state): State<Arc<OfficeState>>,
    Path(raw_id): Path<String>,
) -> Response {
    let fname = StdPath::new(&raw_id)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    if fname.is_empty() || fname != raw_id || fname.contains("..") {
        return (StatusCode::FORBIDDEN, "Forbidden").into_response();
    }
    let candidates = [
        state.root_dir.join("server").join("data").join("office-agent").join("media").join(fname),
        state.root_dir.join("server").join("temp").join("office-media").join(fname),
    ];
    for p in candidates {
        if let Ok(bytes) = tokio::fs::read(&p).await {
            let ext = StdPath::new(fname)
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let ctype = match ext.as_str() {
                "png" => "image/png",
                "jpg" | "jpeg" => "image/jpeg",
                "webp" => "image/webp",
                "gif" => "image/gif",
                "svg" => "image/svg+xml",
                "mp4" => "video/mp4",
                _ => "application/octet-stream",
            };
            let mut resp = Response::new(Body::from(bytes));
            *resp.status_mut() = StatusCode::OK;
            let h = resp.headers_mut();
            h.insert(header::CONTENT_TYPE, HeaderValue::from_static(ctype));
            h.insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=86400"));
            h.insert(
                HeaderName::from_static("x-powered-by-office"),
                HeaderValue::from_static("deepernova-rust-office"),
            );
            return resp;
        }
    }
    // Fallback to Puppeteer worker if media is stored in a custom sandbox directory
    let url = format!("{}/api/office-agent/media/{}", state.puppeteer_worker, fname);
    match state.client.get(&url).send().await {
        Ok(up) => build_streaming_response(up),
        Err(_) => (StatusCode::NOT_FOUND, "Media not found").into_response(),
    }
}

async fn proxy_simple_get(
    state: &Arc<OfficeState>,
    headers: &axum::http::HeaderMap,
    path: &str,
    limit: Option<i64>,
) -> Response {
    let url = match limit {
        Some(l) => format!("{}{}?limit={}", state.puppeteer_worker, path, l),
        None => format!("{}{}", state.puppeteer_worker, path),
    };
    let mut req = state.client.get(&url);
    for (k, v) in headers.iter() {
        let low = k.as_str().to_ascii_lowercase();
        if is_hop_by_hop(&low) {
            continue;
        }
        if let (Ok(rn), Ok(rv)) = (
            reqwest::header::HeaderName::from_bytes(k.as_str().as_bytes()),
            reqwest::header::HeaderValue::from_bytes(v.as_bytes()),
        ) {
            req = req.header(rn, rv);
        }
    }
    match req.send().await {
        Ok(up) => build_streaming_response(up),
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "success": false, "error": e.to_string() })),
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

fn build_streaming_response(up: reqwest::Response) -> Response {
    let status = StatusCode::from_u16(up.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let mut builder = Response::builder().status(status);
    {
        let h = builder.headers_mut().unwrap();
        for (k, v) in up.headers().iter() {
            let low = k.as_str().to_ascii_lowercase();
            if is_hop_by_hop(&low) {
                continue;
            }
            if let (Ok(an), Ok(av)) = (
                HeaderName::from_bytes(k.as_str().as_bytes()),
                HeaderValue::from_bytes(v.as_bytes()),
            ) {
                h.append(an, av);
            }
        }
        h.insert(
            HeaderName::from_static("x-powered-by-office"),
            HeaderValue::from_static("deepernova-rust-office"),
        );
    }
    builder
        .body(Body::from_stream(up.bytes_stream()))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn proxy_to_puppeteer_worker(
    State(state): State<Arc<OfficeState>>,
    req: Request,
) -> Response {
    let Ok(method) = reqwest::Method::from_bytes(req.method().as_str().as_bytes()) else {
        return (StatusCode::BAD_REQUEST, "Unsupported method").into_response();
    };
    let pq = req.uri().path_and_query().map(|x| x.as_str()).unwrap_or("/");
    let target_url = format!("{}{}", state.puppeteer_worker, pq);
    let mut up_req = state.client.request(method, &target_url);

    for (k, v) in req.headers().iter() {
        let low = k.as_str().to_ascii_lowercase();
        if is_hop_by_hop(&low) {
            continue;
        }
        if let (Ok(rn), Ok(rv)) = (
            reqwest::header::HeaderName::from_bytes(k.as_str().as_bytes()),
            reqwest::header::HeaderValue::from_bytes(v.as_bytes()),
        ) {
            up_req = up_req.header(rn, rv);
        }
    }

    if req.method() != Method::GET && req.method() != Method::HEAD {
        let stream = req
            .into_body()
            .into_data_stream()
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()));
        up_req = up_req.body(reqwest::Body::wrap_stream(stream));
    }

    match up_req.send().await {
        Ok(up) => build_streaming_response(up),
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({
                "success": false,
                "engine": "deepernova-rust-office",
                "error": format!("Puppeteer worker unreachable: {}", e)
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

    let port: u16 = env::var("RUST_OFFICE_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(3006);

    let puppeteer_worker = env::var("NODE_WORKER_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:3002".to_string())
        .trim_end_matches('/')
        .to_string();

    let db_path = root_dir.join("server").join("deepernova.db");
    let conn = Connection::open(&db_path).expect("Failed to open server/deepernova.db");
    let _ = conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .pool_max_idle_per_host(32)
        .build()
        .expect("Failed to build HTTP client");

    let state = Arc::new(OfficeState {
        db: Mutex::new(conn),
        client,
        puppeteer_worker: puppeteer_worker.clone(),
        root_dir,
        started_at: Instant::now(),
    });

    let app = Router::new()
        .route("/health", get(health_handler))
        .route("/api/office-agent/health", get(health_handler))
        .route("/api/office-agent/audit", get(audit_handler))
        .route("/api/office-agent/journey", get(journey_handler))
        .route("/api/office-agent/media/:mediaId", get(media_handler))
        .route("/api/office-agent/client-proxy", get(client_proxy_handler))
        .fallback(proxy_to_puppeteer_worker)
        .layer(axum::middleware::from_fn(security_shield::shield_middleware))
        .with_state(state);

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    println!(
        "🦀 [DeeperNova Rust Office Agent Backend] Listening on http://{} (SQLite: {:?}, Worker: {})",
        addr, db_path, puppeteer_worker
    );

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind Rust Office Agent port");
    axum::serve(listener, app).await.expect("Rust Office Agent error");
}
