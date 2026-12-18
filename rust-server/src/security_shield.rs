use axum::{
    extract::Request,
    http::{header, HeaderName, HeaderValue, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

struct IpBucket {
    count: u32,
    sensitive_count: u32,
    window_start: Instant,
    strikes: u32,
    banned_until: Option<Instant>,
}

static SHIELD_BUCKETS: OnceLock<Mutex<HashMap<String, IpBucket>>> = OnceLock::new();

fn buckets() -> &'static Mutex<HashMap<String, IpBucket>> {
    SHIELD_BUCKETS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn extract_client_ip(req: &Request) -> String {
    let h = req.headers();
    if let Some(ip) = h.get("cf-connecting-ip").and_then(|v| v.to_str().ok()) {
        let s = ip.trim();
        if !s.is_empty() {
            return s.to_string();
        }
    }
    if let Some(xff) = h.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        if let Some(first) = xff.split(',').next() {
            let s = first.trim();
            if !s.is_empty() {
                return s.to_string();
            }
        }
    }
    "127.0.0.1".to_string()
}

fn is_localhost_ip(ip: &str) -> bool {
    ip == "127.0.0.1" || ip == "::1" || ip == "localhost"
}

fn decode_twice_lower(raw: &str) -> String {
    let mut s = raw.to_ascii_lowercase();
    for _ in 0..2 {
        s = s
            .replace("%25", "%")
            .replace("%2e", ".")
            .replace("%2f", "/")
            .replace("%5c", "\\")
            .replace("%3c", "<")
            .replace("%3e", ">")
            .replace("%24", "$")
            .replace("%7b", "{")
            .replace("%7d", "}")
            .replace("%20", " ");
    }
    s
}

fn is_scanner_user_agent(ua: &str) -> bool {
    let u = ua.to_ascii_lowercase();
    for bot in [
        "sqlmap", "nikto", "nuclei", "acunetix", "nessus", "masscan",
        "zgrab", "dirbuster", "gobuster", "ffuf", "wpscan", "burpsuite",
        "commix", "xsstrike", "dalfox", "hydra", "medusa", "metasploit",
        "havij", "arachni", "feroxbuster", "jaeles",
    ] {
        if u.contains(bot) {
            return true;
        }
    }
    false
}

fn is_exploit_probe(path: &str, query: &str) -> bool {
    let p = decode_twice_lower(path);
    let q = decode_twice_lower(query);
    let combined = format!("{}?{}", p, q);

    // 1. NUL bytes & Path Traversal (including double-encoded bypasses)
    if combined.contains("%00")
        || combined.contains('\0')
        || p.contains("..")
        || p.contains("..\\")
        || p.contains("/etc/passwd")
        || p.contains("/proc/self")
        || p.contains("win.ini")
    {
        return true;
    }

    // 2. Sensitive server file & recon probes
    for bad in [
        "/.env",
        "/.git",
        "/.htaccess",
        "/.ds_store",
        "/database.sqlite",
        "/deepernova.db",
        "/backup.sql",
        "/dump.sql",
        "/id_rsa",
        "/web.config",
        "/server-status",
        "/actuator",
        "/phpinfo",
        "/composer.json",
        "/cargo.toml",
        "/package-lock.json",
        "/wp-login.php",
        "/wp-admin",
        "/phpmyadmin",
        "/xmlrpc.php",
        "/.aws/credentials",
        "/.ssh/",
    ] {
        if p.contains(bad) {
            return true;
        }
    }

    // 3. Prototype Pollution, RCE, JNDI/Log4Shell, Cloud Metadata SSRF, GraphQL introspection, SQLi & XSS
    for sig in [
        "__proto__",
        "constructor[",
        "constructor.",
        "${jndi:",
        "child_process",
        "169.254.169.254",
        "__schema",
    ] {
        if combined.contains(sig) {
            return true;
        }
    }

    if !q.is_empty() {
        for sig in [
            "union%20select",
            "union+select",
            "union select",
            "waitfor%20delay",
            "benchmark(",
            "sleep(",
            "<script",
            "%3cscript",
            "javascript:",
        ] {
            if q.contains(sig) {
                return true;
            }
        }
    }

    false
}

fn is_sensitive_path(path: &str) -> bool {
    let p = path.to_ascii_lowercase();
    p.starts_with("/api/auth/")
        || p.starts_with("/api/billing/")
        || p.starts_with("/api/office-agent/vault")
        || p.starts_with("/api/admin/")
}

pub async fn shield_middleware(req: Request, next: Next) -> Response {
    let method_str = req.method().as_str().to_ascii_uppercase();
    if method_str == "TRACE" || method_str == "TRACK" || method_str == "CONNECT" {
        return (
            StatusCode::METHOD_NOT_ALLOWED,
            Json(json!({
                "error": "HTTP method blocked by DeeperNova Rust Security Shield",
                "code": "METHOD_BLOCKED"
            })),
        )
            .into_response();
    }

    let path = req.uri().path().to_string();
    let query = req.uri().query().unwrap_or("").to_string();
    if path.len() + query.len() > 4096 {
        return (
            StatusCode::URI_TOO_LONG,
            Json(json!({
                "error": "URI too long - blocked by DeeperNova Rust Security Shield",
                "code": "URI_TOO_LONG"
            })),
        )
            .into_response();
    }

    // 0a. HTTP Request Smuggling (CL.TE / TE.CL) & Header Flood guard
    let hdrs = req.headers();
    if hdrs.contains_key(header::CONTENT_LENGTH) && hdrs.contains_key(header::TRANSFER_ENCODING) {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Ambiguous framing headers blocked", "code": "SMUGGLING_BLOCKED" })),
        )
            .into_response();
    }
    if hdrs.len() > 64 || hdrs.values().any(|v| v.as_bytes().len() > 8192) {
        return (
            StatusCode::REQUEST_HEADER_FIELDS_TOO_LARGE,
            Json(json!({ "error": "Request headers too large", "code": "HEADER_LIMIT" })),
        )
            .into_response();
    }

    // 0b. Automated AI/vuln scanner User-Agent & Header Injection guard
    if let Some(ua) = hdrs.get(header::USER_AGENT).and_then(|v| v.to_str().ok()) {
        if is_scanner_user_agent(ua) || ua.contains("${jndi:") || ua.contains('\0') {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "Automated scanner blocked by DeeperNova Aegis L10", "code": "SCANNER_BLOCKED" })),
            )
                .into_response();
        }
    }
    for key in ["referer", "x-forwarded-host", "origin"] {
        if let Some(val) = hdrs.get(key).and_then(|v| v.to_str().ok()) {
            let low = val.to_ascii_lowercase();
            if low.contains("${jndi:") || low.contains("169.254.169.254") || low.contains('\0') {
                return (
                    StatusCode::FORBIDDEN,
                    Json(json!({ "error": "Malicious header blocked by DeeperNova Aegis L10", "code": "HEADER_INJECTION" })),
                )
                    .into_response();
            }
        }
    }

    let ip = extract_client_ip(&req);
    let local = is_localhost_ip(&ip);
    let now = Instant::now();

    // 1. Check WAF exploit probe first
    if is_exploit_probe(&path, &query) {
        if !local {
            if let Ok(mut map) = buckets().lock() {
                if map.len() > 8000 {
                    map.retain(|_, b| now.duration_since(b.window_start) < Duration::from_secs(600));
                }
                let entry = map.entry(ip.clone()).or_insert_with(|| IpBucket {
                    count: 0,
                    sensitive_count: 0,
                    window_start: now,
                    strikes: 0,
                    banned_until: None,
                });
                entry.strikes += 1;
                if entry.strikes >= 5 {
                    entry.banned_until = Some(now + Duration::from_secs(600));
                }
            }
        }
        return (
            StatusCode::FORBIDDEN,
            Json(json!({
                "error": "Blocked by DeeperNova Rust Security Shield",
                "code": "WAF_BLOCKED"
            })),
        )
            .into_response();
    }

    // 2. Per-IP sliding-window rate limiter & auto-ban (skip loopback internal health checks)
    if !local {
        let sensitive = is_sensitive_path(&path);
        let mut blocked_status: Option<StatusCode> = None;
        if let Ok(mut map) = buckets().lock() {
            if map.len() > 8000 {
                map.retain(|_, b| now.duration_since(b.window_start) < Duration::from_secs(120));
            }
            let entry = map.entry(ip.clone()).or_insert_with(|| IpBucket {
                count: 0,
                sensitive_count: 0,
                window_start: now,
                strikes: 0,
                banned_until: None,
            });

            if let Some(until) = entry.banned_until {
                if now < until {
                    blocked_status = Some(StatusCode::FORBIDDEN);
                } else {
                    entry.banned_until = None;
                    entry.strikes = 0;
                }
            }

            if blocked_status.is_none() {
                if now.duration_since(entry.window_start) >= Duration::from_secs(60) {
                    entry.window_start = now;
                    entry.count = 0;
                    entry.sensitive_count = 0;
                }
                entry.count += 1;
                if sensitive {
                    entry.sensitive_count += 1;
                }
                if (sensitive && entry.sensitive_count > 40) || entry.count > 260 {
                    blocked_status = Some(StatusCode::TOO_MANY_REQUESTS);
                }
            }
        }
        if let Some(st) = blocked_status {
            return (
                st,
                Json(json!({
                    "error": if st == StatusCode::FORBIDDEN {
                        "IP temporarily banned by DeeperNova Security Shield"
                    } else {
                        "Terlalu banyak permintaan. Coba lagi dalam 1 menit."
                    },
                    "code": if st == StatusCode::FORBIDDEN { "IP_BANNED" } else { "RATE_LIMITED" }
                })),
            )
                .into_response();
        }
    }

    // 3. Execute downstream handler & attach strict zero-trust security headers
    let mut resp = next.run(req).await;
    let h = resp.headers_mut();
    h.entry(header::STRICT_TRANSPORT_SECURITY)
        .or_insert_with(|| HeaderValue::from_static("max-age=63072000; includeSubDomains; preload"));
    h.entry(header::X_CONTENT_TYPE_OPTIONS)
        .or_insert_with(|| HeaderValue::from_static("nosniff"));
    h.entry(header::X_FRAME_OPTIONS)
        .or_insert_with(|| HeaderValue::from_static("SAMEORIGIN"));
    h.entry(header::REFERRER_POLICY)
        .or_insert_with(|| HeaderValue::from_static("strict-origin-when-cross-origin"));
    h.entry(HeaderName::from_static("permissions-policy"))
        .or_insert_with(|| HeaderValue::from_static("camera=(self), microphone=(self), geolocation=()"));
    h.entry(HeaderName::from_static("x-permitted-cross-domain-policies"))
        .or_insert_with(|| HeaderValue::from_static("none"));
    h.entry(HeaderName::from_static("cross-origin-opener-policy"))
        .or_insert_with(|| HeaderValue::from_static("same-origin-allow-popups"));
    h.insert(
        HeaderName::from_static("x-deepernova-shield"),
        HeaderValue::from_static("Rust-Aegis-L10-256bit"),
    );
    resp
}
