use axum::{
    extract::{Path, State},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    collections::HashMap,
    env,
    fs,
    net::SocketAddr,
    path::{Path as StdPath, PathBuf},
    process::Stdio,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    net::TcpStream,
    process::{Child, Command},
    sync::RwLock,
};
use tower_http::cors::{Any, CorsLayer};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn apply_hidden_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

#[derive(Clone, Debug)]
struct ServiceSpec {
    id: String,
    name: String,
    port: u16,
    program: String,
    args: Vec<String>,
    cwd: PathBuf,
    extra_env: Vec<(String, String)>,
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

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct TunnelState {
    backend_url: String,
    search_url: String,
    dte_url: String,
    adopted: bool,
    updated_at: u64,
}

struct TunnelChildren {
    backend: Option<Child>,
    search: Option<Child>,
    dte: Option<Child>,
}

struct ControllerState {
    root_dir: PathBuf,
    services: RwLock<HashMap<String, ManagedService>>,
    tunnels: RwLock<TunnelState>,
    tunnel_children: RwLock<TunnelChildren>,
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

fn now_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn build_service_specs(root_dir: &StdPath) -> Vec<ServiceSpec> {
    let rust_release = root_dir.join("rust-server").join("target").join("release");
    let exe = |name: &str| -> PathBuf {
        if cfg!(windows) {
            rust_release.join(format!("{}.exe", name))
        } else {
            rust_release.join(name)
        }
    };

    let core_edge_bin = exe("deepernova-rust-core");
    let has_core_edge = core_edge_bin.exists();

    let mut specs = vec![
        ServiceSpec {
            id: "gateway".into(),
            name: "DeeperNova Rust AI Gateway".into(),
            port: 3005,
            program: exe("deepernova-rust-gateway").to_string_lossy().to_string(),
            args: vec![],
            cwd: root_dir.join("rust-server"),
            extra_env: vec![],
            auto_start: true,
        },
        ServiceSpec {
            id: "office".into(),
            name: "DeeperNova Rust Office Agent Backend".into(),
            port: 3006,
            program: exe("deepernova-rust-office").to_string_lossy().to_string(),
            args: vec![],
            cwd: root_dir.to_path_buf(),
            extra_env: vec![
                ("RUST_OFFICE_PORT".into(), "3006".into()),
                ("NODE_WORKER_URL".into(), "http://127.0.0.1:3002".into()),
            ],
            auto_start: true,
        },
        ServiceSpec {
            id: "search".into(),
            name: "DeeperNova Rust Search Engine".into(),
            port: 4000,
            program: exe("deepernova-rust-search").to_string_lossy().to_string(),
            args: vec![],
            cwd: root_dir.join("rust-server"),
            extra_env: vec![],
            auto_start: true,
        },
        ServiceSpec {
            id: "dte".into(),
            name: "DeeperNova Rust Order DTE Backend".into(),
            port: 5000,
            program: exe("deepernova-rust-dte").to_string_lossy().to_string(),
            args: vec![],
            cwd: root_dir.join("rust-server"),
            extra_env: vec![(
                "DTE_SERVER_DIR".into(),
                root_dir.join("server").join("dte-data").to_string_lossy().to_string(),
            )],
            auto_start: true,
        },
        ServiceSpec {
            id: "dte-edge".into(),
            name: "DeeperNova Rust Order DTE Edge".into(),
            port: 5173,
            program: exe("deepernova-rust-dte-edge").to_string_lossy().to_string(),
            args: vec![],
            cwd: root_dir.join("rust-server"),
            extra_env: vec![],
            auto_start: true,
        },
        ServiceSpec {
            id: "llm-gpu".into(),
            name: "DeeperNova Rust GPU LLM (Altern Flash 1.4)".into(),
            port: 8000,
            program: exe("deepernova-rust-llm").to_string_lossy().to_string(),
            args: vec![],
            cwd: root_dir.to_path_buf(),
            extra_env: vec![],
            auto_start: true,
        },
    ];

    if has_core_edge {
        specs.push(ServiceSpec {
            id: "backend-worker".into(),
            name: "DeeperNova Node Legacy/Puppeteer Worker".into(),
            port: 3002,
            program: "node".into(),
            args: vec!["server/server.js".into()],
            cwd: root_dir.to_path_buf(),
            extra_env: vec![("PORT".into(), "3002".into())],
            auto_start: true,
        });
        specs.push(ServiceSpec {
            id: "core".into(),
            name: "DeeperNova Rust Core Edge (Strangler-Fig)".into(),
            port: 3001,
            program: core_edge_bin.to_string_lossy().to_string(),
            args: vec![],
            cwd: root_dir.to_path_buf(),
            extra_env: vec![
                ("RUST_CORE_PORT".into(), "3001".into()),
                ("NODE_WORKER_URL".into(), "http://127.0.0.1:3002".into()),
            ],
            auto_start: true,
        });
    } else {
        specs.push(ServiceSpec {
            id: "backend".into(),
            name: "DeeperNova Main Backend & Office Agent".into(),
            port: 3001,
            program: "node".into(),
            args: vec!["server/server.js".into()],
            cwd: root_dir.to_path_buf(),
            extra_env: vec![],
            auto_start: true,
        });
    }

    specs
}

async fn spawn_service(ms: &mut ManagedService) -> Result<u32, String> {
    if let Some(ref mut c) = ms.child {
        let _ = c.kill().await;
    }
    let cwd = if ms.spec.cwd.exists() {
        ms.spec.cwd.clone()
    } else {
        env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
    };
    let mut cmd = Command::new(&ms.spec.program);
    apply_hidden_window(&mut cmd);
    cmd.args(&ms.spec.args)
        .current_dir(&cwd)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    for (k, v) in &ms.spec.extra_env {
        cmd.env(k, v);
    }
    match cmd.spawn() {
        Ok(child) => {
            let pid = child.id().unwrap_or(0);
            ms.child = Some(child);
            ms.restarts += 1;
            println!(
                "🦀 [Orchestrator] Started {} (port {}) -> PID {}",
                ms.spec.name, ms.spec.port, pid
            );
            Ok(pid)
        }
        Err(e) => Err(format!("Failed to start {}: {}", ms.spec.id, e)),
    }
}

fn find_cloudflared(root_dir: &StdPath) -> String {
    let candidates = [
        root_dir.join("bin").join("cloudflared.exe"),
        PathBuf::from(r"C:\Program Files (x86)\cloudflared\cloudflared.exe"),
    ];
    for c in candidates {
        if c.exists() {
            return c.to_string_lossy().to_string();
        }
    }
    "cloudflared".into()
}

fn extract_trycloudflare_url(line: &str) -> Option<String> {
    let marker = "https://";
    let mut search = line;
    while let Some(idx) = search.find(marker) {
        let rest = &search[idx..];
        let end = rest
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '.' || c == ':' || c == '/'))
            .unwrap_or(rest.len());
        let candidate = rest[..end].trim_end_matches('/');
        if candidate.ends_with(".trycloudflare.com") {
            let host = candidate.trim_start_matches("https://").trim_end_matches(".trycloudflare.com");
            if host != "api" && host.contains('-') {
                return Some(candidate.to_string());
            }
        }
        search = &rest[marker.len()..];
    }
    None
}

fn extract_lhr_url(line: &str) -> Option<String> {
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
        if let Some(addr) = v.get("data").and_then(|d| d.get("address")).and_then(|a| a.as_str())
            .or_else(|| v.get("subject").and_then(|s| s.as_str()))
        {
            let clean = addr.trim();
            if clean.ends_with(".lhr.life") {
                return Some(if clean.starts_with("https://") {
                    clean.to_string()
                } else {
                    format!("https://{}", clean)
                });
            }
        }
    }
    for tok in line.split_whitespace() {
        let candidate = tok
            .trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != ':' && c != '/' && c != '.' && c != '-');
        if candidate.starts_with("https://") && candidate.ends_with(".lhr.life") {
            return Some(candidate.to_string());
        }
        if !candidate.contains("://") && candidate.ends_with(".lhr.life") && candidate.len() > 10 {
            return Some(format!("https://{}", candidate));
        }
    }
    None
}

async fn spawn_localhost_run_tunnel(port: u16, label: &str) -> Result<(String, Child), String> {
    let mut cmd = Command::new("ssh");
    apply_hidden_window(&mut cmd);
    cmd.args([
        "-T",
        "-o", "StrictHostKeyChecking=no",
        "-o", "ServerAliveInterval=25",
        "-o", "ServerAliveCountMax=3",
        "-o", "ConnectTimeout=10",
        "-R", &format!("80:127.0.0.1:{}", port),
        "nokey@localhost.run",
        "--",
        "--output",
        "json",
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::null());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("[{}] Failed to spawn localhost.run SSH fallback: {}", label, e))?;

    let stdout = child.stdout.take().ok_or("No stdout on ssh")?;
    let mut reader = BufReader::new(stdout).lines();

    let mut found_url: Option<String> = None;
    let deadline = Instant::now() + Duration::from_secs(18);
    while Instant::now() < deadline {
        let rem = deadline.saturating_duration_since(Instant::now());
        match tokio::time::timeout(rem, reader.next_line()).await {
            Ok(Ok(Some(line))) => {
                if let Some(u) = extract_lhr_url(&line) {
                    found_url = Some(u);
                    break;
                }
            }
            Ok(Ok(None)) => break,
            _ => break,
        }
    }

    tokio::spawn(async move {
        while let Ok(Some(_)) = reader.next_line().await {}
    });

    if let Some(url) = found_url {
        println!("🦀 [Orchestrator] Tunnel [{}] ONLINE (localhost.run fallback) -> {}", label, url);
        Ok((url, child))
    } else {
        let _ = child.kill().await;
        Err(format!("[{}] Timed out waiting for localhost.run URL", label))
    }
}

async fn try_spawn_cloudflared_once(root_dir: &StdPath, port: u16, label: &str) -> Result<(String, Child), (String, bool)> {
    let bin = find_cloudflared(root_dir);
    let mut cmd = Command::new(&bin);
    apply_hidden_window(&mut cmd);
    cmd.args([
        "tunnel",
        "--url",
        &format!("http://127.0.0.1:{}", port),
        "--protocol",
        "http2",
        "--no-autoupdate",
    ])
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| (format!("[{}] Failed to spawn cloudflared: {}", label, e), false))?;

    let stderr = child.stderr.take().ok_or(("No stderr on cloudflared".to_string(), false))?;
    let mut reader = BufReader::new(stderr).lines();

    let mut found_url: Option<String> = None;
    let mut rate_limited = false;
    let deadline = Instant::now() + Duration::from_secs(24);

    while Instant::now() < deadline {
        let rem = deadline.saturating_duration_since(Instant::now());
        match tokio::time::timeout(rem, reader.next_line()).await {
            Ok(Ok(Some(line))) => {
                if line.contains("429 Too Many Requests") || line.contains("error code: 1015") {
                    rate_limited = true;
                    break;
                }
                if found_url.is_none() {
                    if let Some(u) = extract_trycloudflare_url(&line) {
                        found_url = Some(u);
                    }
                }
                if found_url.is_some()
                    && (line.contains("Registered tunnel connection") || line.contains("connIndex="))
                {
                    break;
                }
            }
            Ok(Ok(None)) => break,
            _ => break,
        }
    }

    // Drain remaining stderr in background so cloudflared never blocks on pipe buffer
    tokio::spawn(async move {
        while let Ok(Some(_)) = reader.next_line().await {}
    });

    if let Some(url) = found_url {
        let host = url.trim_start_matches("https://").split('/').next().unwrap_or("");
        let doh_client = reqwest::Client::builder()
            .timeout(Duration::from_secs(4))
            .build()
            .unwrap_or_default();
        let mut dns_ok = false;
        // Wait up to 14s (7 x 2s) across both 1.1.1.1 and dns.google so slow DNS publish never falsely triggers lhr.life
        for _ in 0..7 {
            tokio::time::sleep(Duration::from_secs(2)).await;
            for doh_url in [
                format!("https://1.1.1.1/dns-query?name={}&type=A", host),
                format!("https://dns.google/resolve?name={}&type=A", host),
            ] {
                if let Ok(resp) = doh_client
                    .get(&doh_url)
                    .header("Accept", "application/dns-json")
                    .send()
                    .await
                {
                    if let Ok(v) = resp.json::<serde_json::Value>().await {
                        if v.get("Status").and_then(|s| s.as_u64()) == Some(0)
                            && v.get("Answer").and_then(|a| a.as_array()).map(|a| !a.is_empty()).unwrap_or(false)
                        {
                            dns_ok = true;
                            break;
                        }
                    }
                }
            }
            if dns_ok {
                break;
            }
        }
        if dns_ok {
            println!("🦀 [Orchestrator] Tunnel [{}] ONLINE (Cloudflare DNS verified) -> {}", label, url);
            return Ok((url, child));
        }
        let _ = child.kill().await;
        Err(("Cloudflare DNS NXDOMAIN".to_string(), false))
    } else {
        let _ = child.kill().await;
        Err(("No trycloudflare URL".to_string(), rate_limited))
    }
}

async fn spawn_cloudflared_tunnel(root_dir: &StdPath, port: u16, label: &str) -> Result<(String, Child), String> {
    for attempt in 1..=2 {
        match try_spawn_cloudflared_once(root_dir, port, label).await {
            Ok(ok) => return Ok(ok),
            Err((reason, rate_limited)) => {
                if rate_limited {
                    println!("🦀 [Orchestrator] Tunnel [{}] Cloudflare 429/1015 -> switching to localhost.run fallback...", label);
                    break;
                }
                if attempt == 1 {
                    println!("🦀 [Orchestrator] Tunnel [{}] {} on attempt 1 -> retrying cloudflared once...", label, reason);
                    tokio::time::sleep(Duration::from_secs(1)).await;
                } else {
                    println!("🦀 [Orchestrator] Tunnel [{}] {} on attempt 2 -> switching to localhost.run fallback...", label, reason);
                }
            }
        }
    }
    spawn_localhost_run_tunnel(port, label).await
}

fn replace_all_tunnel_urls(content: &str, new_url: &str) -> String {
    let mut out = String::with_capacity(content.len());
    let mut rest = content;
    let prefix = "https://";
    while let Some(idx) = rest.find(prefix) {
        out.push_str(&rest[..idx]);
        let after_prefix = &rest[idx + prefix.len()..];
        let host_end = after_prefix
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '.'))
            .unwrap_or(after_prefix.len());
        let host = &after_prefix[..host_end];
        if host.ends_with(".trycloudflare.com") || host.ends_with(".lhr.life") {
            out.push_str(new_url);
        } else {
            out.push_str(prefix);
            out.push_str(host);
        }
        rest = &after_prefix[host_end..];
    }
    out.push_str(rest);
    out
}

fn sync_configs_and_push(root_dir: &StdPath, backend_url: &str, search_url: &str, dte_url: &str) {
    // 0. INSTANT ZERO-REDEPLOY LIVE TUNNEL UPDATE (<300ms!) via unlisted GitHub Gist
    // Vercel Edge functions (api/_tunnel.js) read this immediately on any 502/503 without waiting for a 25s rebuild!
    let gist_payload = json!({
        "backendUrl": backend_url,
        "searchUrl": search_url,
        "dteUrl": dte_url,
        "updatedAt": now_epoch_secs()
    });
    let tmp_gist_path = std::env::temp_dir().join("deepernova_tunnel.json");
    if fs::write(&tmp_gist_path, serde_json::to_string(&gist_payload).unwrap_or_default()).is_ok() {
        let gh_status = std::process::Command::new("gh")
            .args([
                "gist",
                "edit",
                "6ba3a43b802d2b1aa3c13b60952e3195",
                "-f",
                "deepernova_tunnel.json",
                &tmp_gist_path.to_string_lossy(),
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        if matches!(gh_status, Ok(s) if s.success()) {
            println!("🦀 [Orchestrator] Live Gist tunnel registry updated instantly (<300ms): {}", backend_url);
        } else {
            eprintln!("🦀 [Orchestrator] Gist tunnel registry update warning (continuing git push)");
        }
    }

    // 1. active_tunnel.json
    let active_json = json!({
        "backend": backend_url,
        "search": search_url,
        "orderDte": dte_url,
        "backendUrl": backend_url,
        "searchEngineUrl": search_url,
        "dteUrl": dte_url,
        "aiUrl": backend_url,
        "backendPort": 3001,
        "searchEnginePort": 4000,
        "dtePort": 5173,
        "mode": "RUST_ORCHESTRATOR_LIVE",
        "status": "LIVE",
        "updatedAt": now_epoch_secs()
    });
    let _ = fs::write(
        root_dir.join("active_tunnel.json"),
        serde_json::to_string_pretty(&active_json).unwrap_or_default(),
    );

    // 2. Patch vercel.json in-place by replacing previous tunnel URLs cleanly
    let old_active = fs::read_to_string(root_dir.join("vercel.json")).ok();
    if let Some(v_raw) = old_active {
        if let Ok(mut v_val) = serde_json::from_str::<serde_json::Value>(&v_raw) {
            if let Some(rewrites) = v_val.get_mut("rewrites").and_then(|r| r.as_array_mut()) {
                for rw in rewrites.iter_mut() {
                    let src = rw.get("source").and_then(|s| s.as_str()).unwrap_or("");
                    if let Some(dest) = rw.get("destination").and_then(|d| d.as_str()) {
                        if dest.contains(".trycloudflare.com") || dest.contains(".lhr.life") {
                            let is_dte_route = dest.contains("/_dte/")
                                || src.starts_with("/api/dte")
                                || src.starts_with("/api/items")
                                || src.starts_with("/api/admin")
                                || src.starts_with("/api/requests")
                                || src.starts_with("/uploads/")
                                || src == "/api/auth/:path*"
                                || (src == "/api/ping" && dest.contains("/api/ping"));
                            let target_base = if src == "/api/search"
                                || src.starts_with("/api/v1/search")
                                || src.starts_with("/api/v1/images")
                                || src.starts_with("/api/images")
                                || src.starts_with("/api/suggestions")
                                || src.starts_with("/api/v1/health")
                                || src.starts_with("/api/v1/news")
                                || src.starts_with("/api/tunnel/info")
                                || src.starts_with("/api/ai/")
                                || src.starts_with("/api/news")
                                || src.starts_with("/api/tokoh")
                                || src.starts_with("/api/geo")
                                || src.starts_with("/api/crawl")
                                || src.starts_with("/api/economics")
                                || src.starts_with("/api/proxy-image")
                            {
                                search_url
                            } else if is_dte_route {
                                dte_url
                            } else {
                                backend_url
                            };
                            let mut updated = replace_all_tunnel_urls(dest, target_base);
                            // When DTE rides on the main Backend tunnel, ALWAYS guarantee /_dte/ prefix is intact!
                            if is_dte_route && dte_url == backend_url && !updated.contains("/_dte/") {
                                if let Some(after_host) = updated.strip_prefix(target_base) {
                                    updated = format!("{}/_dte{}", target_base, after_host);
                                }
                            }
                            rw["destination"] = json!(updated);
                        }
                    }
                }
            }
            if let Ok(pretty) = serde_json::to_string_pretty(&v_val) {
                let _ = fs::write(root_dir.join("vercel.json"), pretty);
            }
        }
    }

    // 3. Patch Edge proxy files & src/apiConfig.js
    let backend_files = [
        "src/apiConfig.js",
        "api/chat.js",
        "api/agent/_proxy.js",
        "api/chat/jobs/_proxy.js",
        "api/subagent/orchestrate.js",
        "api/auth/me.js",
        "api/conversations.js",
        "api/chat/stop.js",
    ];
    for rel in backend_files {
        let p = root_dir.join(rel);
        if let Ok(raw) = fs::read_to_string(&p) {
            let next = replace_all_tunnel_urls(&raw, backend_url);
            if next != raw {
                let _ = fs::write(&p, next);
            }
        }
    }
    let status_p = root_dir.join("api/status.js");
    if let Ok(raw) = fs::read_to_string(&status_p) {
        let next = replace_all_tunnel_urls(&raw, search_url);
        if next != raw {
            let _ = fs::write(&status_p, next);
        }
    }

    // 4. Git commit & push to origin/main (triggers Vercel Auto-Deploy)
    let root_str = root_dir.to_string_lossy().to_string();
    let _ = std::process::Command::new("git")
        .args([
            "add",
            "vercel.json",
            "active_tunnel.json",
            "src/apiConfig.js",
            "api/chat.js",
            "api/agent/_proxy.js",
            "api/chat/jobs/_proxy.js",
            "api/subagent/orchestrate.js",
            "api/status.js",
            "api/auth/me.js",
            "api/conversations.js",
            "api/chat/stop.js",
        ])
        .current_dir(&root_str)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();

    let _ = std::process::Command::new("git")
        .args([
            "commit",
            "-m",
            "chore(rust-orchestrator): auto-sync live Cloudflare tunnels to Vercel",
        ])
        .current_dir(&root_str)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();

    let mut push = std::process::Command::new("git")
        .args(["push", "origin", "main"])
        .current_dir(&root_str)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();

    if !push.as_ref().map(|s| s.success()).unwrap_or(false) {
        let _ = std::process::Command::new("git")
            .args(["pull", "--rebase", "--autostash", "origin", "main"])
            .current_dir(&root_str)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        push = std::process::Command::new("git")
            .args(["push", "origin", "main"])
            .current_dir(&root_str)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }

    if push.map(|s| s.success()).unwrap_or(false) {
        println!("🦀 [Orchestrator] Synced live tunnels & pushed to origin/main (Vercel deploying)!");
    }
}

fn load_existing_tunnels(root_dir: &StdPath) -> Option<TunnelState> {
    let raw = fs::read_to_string(root_dir.join("active_tunnel.json")).ok()?;
    let v: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let b = v.get("backendUrl").or_else(|| v.get("backend")).and_then(|s| s.as_str())?.to_string();
    let s = v.get("searchEngineUrl").or_else(|| v.get("search")).and_then(|s| s.as_str())?.to_string();
    let d = v.get("dteUrl").or_else(|| v.get("orderDte")).and_then(|s| s.as_str())?.to_string();
    if b.starts_with("https://") && s.starts_with("https://") && d.starts_with("https://") {
        Some(TunnelState {
            backend_url: b,
            search_url: s,
            dte_url: d,
            adopted: true,
            updated_at: now_epoch_secs(),
        })
    } else {
        None
    }
}

async fn check_url_alive(client: &reqwest::Client, url: &str) -> bool {
    if !url.starts_with("https://") {
        return false;
    }
    match tokio::time::timeout(Duration::from_secs(6), client.get(url).send()).await {
        Ok(Ok(resp)) => resp.status().as_u16() < 500,
        _ => false,
    }
}

async fn refresh_all_tunnels(state: &Arc<ControllerState>) -> Result<TunnelState, String> {
    // Kill any previously managed tunnel children
    {
        let mut tc = state.tunnel_children.write().await;
        if let Some(ref mut c) = tc.backend { let _ = c.kill().await; }
        if let Some(ref mut c) = tc.search { let _ = c.kill().await; }
        if let Some(ref mut c) = tc.dte { let _ = c.kill().await; }
        tc.backend = None;
        tc.search = None;
        tc.dte = None;
    }

    let root = state.root_dir.clone();
    // Single UNIFIED tunnel on port :3001 (Rust Core Edge routes Backend :3002, Office :3006,
    // Search :4000, and DTE /_dte/). Eliminates localhost.run 2-tunnel subdomain collisions & halves CF 429 load!
    let (b_url, b_child) = spawn_cloudflared_tunnel(&root, 3001, "Unified").await?;
    let s_url = b_url.clone();
    let d_url = b_url.clone();

    {
        let mut tc = state.tunnel_children.write().await;
        tc.backend = Some(b_child);
        tc.search = None;
        tc.dte = None;
    }

    let next_state = TunnelState {
        backend_url: b_url.clone(),
        search_url: s_url.clone(),
        dte_url: d_url.clone(),
        adopted: false,
        updated_at: now_epoch_secs(),
    };
    *state.tunnels.write().await = next_state.clone();

    let root_sync = state.root_dir.clone();
    tokio::task::spawn_blocking(move || {
        sync_configs_and_push(&root_sync, &b_url, &s_url, &d_url);
    });

    Ok(next_state)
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
    let tunnels = state.tunnels.read().await.clone();

    Json(json!({
        "status": "ok",
        "engine": "deepernova-rust-controller",
        "version": "2.0.0",
        "uptime_secs": state.started_at.elapsed().as_secs(),
        "services": list,
        "tunnels": tunnels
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

async fn refresh_tunnels_handler(State(state): State<Arc<ControllerState>>) -> impl IntoResponse {
    match refresh_all_tunnels(&state).await {
        Ok(t) => Json(json!({ "success": true, "tunnels": t })),
        Err(e) => Json(json!({ "success": false, "error": e })),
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

    let no_watchdog = env::args().any(|a| a == "--no-watchdog");
    let fresh_tunnels = env::args().any(|a| a == "--fresh-tunnels");
    let manage_tunnels = !env::args().any(|a| a == "--no-tunnels");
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

    let initial_tunnels = load_existing_tunnels(&root_dir).unwrap_or_default();
    let state = Arc::new(ControllerState {
        root_dir: root_dir.clone(),
        services: RwLock::new(map),
        tunnels: RwLock::new(initial_tunnels),
        tunnel_children: RwLock::new(TunnelChildren {
            backend: None,
            search: None,
            dte: None,
        }),
        started_at: Instant::now(),
    });

    // Ensure all local services are online on boot
    {
        let mut map = state.services.write().await;
        for ms in map.values_mut() {
            if ms.spec.auto_start && !is_port_open(ms.spec.port).await {
                let _ = spawn_service(ms).await;
            }
        }
    }

    // Adopt or spawn Cloudflare Tunnels in background
    if manage_tunnels {
        let tunnel_state = Arc::clone(&state);
        tokio::spawn(async move {
            let client = reqwest::Client::builder()
                .timeout(Duration::from_secs(6))
                .build()
                .unwrap_or_default();

            let mut need_fresh = fresh_tunnels;
            if !need_fresh {
                let cur = tunnel_state.tunnels.read().await.clone();
                let b_ok = check_url_alive(&client, &format!("{}/health", cur.backend_url)).await;
                let s_ok = check_url_alive(&client, &format!("{}/api/v1/health", cur.search_url)).await;
                let d_ok = check_url_alive(&client, &format!("{}/api/ping", cur.dte_url)).await;
                if b_ok && s_ok && d_ok {
                    println!(
                        "🦀 [Orchestrator] Adopted live tunnels (zero downtime): Backend={}, Search={}, DTE={}",
                        cur.backend_url, cur.search_url, cur.dte_url
                    );
                } else {
                    need_fresh = true;
                }
            }

            if need_fresh {
                if let Err(e) = refresh_all_tunnels(&tunnel_state).await {
                    eprintln!("🦀 [Orchestrator] Initial tunnel spawn warning: {}", e);
                }
            }

            // Tunnel health watchdog every 45s
            // Check actual cloudflared child process liveness first so local ISP DNS hiccups
            // on *.trycloudflare.com NEVER kill healthy tunnels or cause 502 rotation loops!
            let mut ticker = tokio::time::interval(Duration::from_secs(20));
            ticker.tick().await;
            let mut consecutive_adopted_fails: u32 = 0;
            let mut consecutive_lhr_fails: u32 = 0;
            loop {
                ticker.tick().await;
                let cur = tunnel_state.tunnels.read().await.clone();

                let (has_managed, all_children_alive) = {
                    let mut tc = tunnel_state.tunnel_children.write().await;
                    let b_managed = tc.backend.is_some();
                    if b_managed {
                        let b_alive = tc.backend.as_mut().map(|c| matches!(c.try_wait(), Ok(None))).unwrap_or(false);
                        let s_alive = tc.search.as_mut().map(|c| matches!(c.try_wait(), Ok(None))).unwrap_or(true);
                        let d_alive = tc.dte.as_mut().map(|c| matches!(c.try_wait(), Ok(None))).unwrap_or(true);
                        (true, b_alive && s_alive && d_alive)
                    } else {
                        (false, false)
                    }
                };

                if has_managed {
                    if !all_children_alive {
                        consecutive_lhr_fails = 0;
                        println!("🦀 [Orchestrator] Managed tunnel process exited -> refreshing unified tunnel...");
                        let _ = refresh_all_tunnels(&tunnel_state).await;
                    } else if cur.backend_url.contains(".lhr.life") {
                        // Require 3 consecutive probe failures before rotating (stops 1-hiccup Vercel rebuild storms!)
                        let b_ok = check_url_alive(&client, &format!("{}/health", cur.backend_url)).await;
                        let age_secs = now_epoch_secs().saturating_sub(cur.updated_at);
                        if !b_ok {
                            consecutive_lhr_fails += 1;
                            println!("🦀 [Orchestrator] *.lhr.life health hiccup ({}/3)...", consecutive_lhr_fails);
                            if consecutive_lhr_fails >= 3 {
                                consecutive_lhr_fails = 0;
                                println!("🦀 [Orchestrator] Unified *.lhr.life tunnel confirmed down (3x) -> refreshing...");
                                let _ = refresh_all_tunnels(&tunnel_state).await;
                            }
                        } else if age_secs >= 1800 {
                            // Try upgrading back to Cloudflare every 30 min (not 10m!) to respect CF 429 cooldown
                            consecutive_lhr_fails = 0;
                            println!("🦀 [Orchestrator] Upgrading *.lhr.life tunnel back to Cloudflare...");
                            let _ = refresh_all_tunnels(&tunnel_state).await;
                        } else {
                            consecutive_lhr_fails = 0;
                        }
                    } else {
                        consecutive_lhr_fails = 0;
                    }
                    continue;
                }

                // Adopted tunnels (no direct child handle): require 3 consecutive external probe failures
                let b_ok = check_url_alive(&client, &format!("{}/health", cur.backend_url)).await;
                let s_ok = check_url_alive(&client, &format!("{}/api/crawler/status", cur.search_url)).await;
                let d_ok = check_url_alive(&client, &format!("{}/", cur.dte_url)).await;
                if b_ok && s_ok && d_ok {
                    consecutive_adopted_fails = 0;
                } else {
                    consecutive_adopted_fails += 1;
                    if consecutive_adopted_fails >= 3 {
                        consecutive_adopted_fails = 0;
                        println!("🦀 [Orchestrator] Adopted tunnel health drop (3x, b={}, s={}, d={}) -> refreshing...", b_ok, s_ok, d_ok);
                        let _ = refresh_all_tunnels(&tunnel_state).await;
                    }
                }
            }
        });
    }

    // Local services watchdog every 15s
    if !no_watchdog {
        let watchdog_state = Arc::clone(&state);
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_secs(15));
            ticker.tick().await;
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
        .route("/api/datacenter/tunnels/refresh", post(refresh_tunnels_handler))
        .layer(cors)
        .with_state(state);

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    println!(
        "🦀 [DeeperNova Rust Master Orchestrator v2] Listening on http://{} (watchdog={}, tunnels={})",
        addr, !no_watchdog, manage_tunnels
    );
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind controller port");
    axum::serve(listener, app).await.expect("Controller error");
}
