use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    env,
    net::SocketAddr,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::RwLock;
use tower_http::cors::{Any, CorsLayer};

#[derive(Clone, Debug)]
struct ProviderRoute {
    id: String,
    provider: String,
    endpoint: String,
    api_key: Option<String>,
    default_model: String,
    priority: u8,
    extra_headers: Vec<(String, String)>,
}

#[derive(Clone, Debug, Default, Serialize)]
struct RouteHealth {
    id: String,
    provider: String,
    default_model: String,
    priority: u8,
    total_ok: u64,
    total_err: u64,
    consecutive_failures: u32,
    avg_latency_ms: u64,
    cooldown_remaining_secs: u64,
    last_error: Option<String>,
}

struct RouteRuntime {
    route: ProviderRoute,
    total_ok: u64,
    total_err: u64,
    consecutive_failures: u32,
    avg_latency_ms: u64,
    cooldown_until: Option<Instant>,
    last_error: Option<String>,
}

struct AppState {
    client: Client,
    routes: RwLock<Vec<RouteRuntime>>,
    started_at: Instant,
    total_requests: AtomicU64,
    total_failovers: AtomicU64,
}

#[derive(Deserialize)]
struct ChatRequest {
    model: Option<String>,
    messages: Value,
    #[serde(default)]
    stream: Option<bool>,
    temperature: Option<f64>,
    max_tokens: Option<u32>,
    top_p: Option<f64>,
}

fn split_env_keys(var_name: &str) -> Vec<String> {
    env::var(var_name)
        .unwrap_or_default()
        .split(|c| c == ',' || c == ';' || c == '\n')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && !s.starts_with("your_") && s.len() >= 8)
        .collect()
}

fn build_routes_from_env() -> Vec<RouteRuntime> {
    let mut routes: Vec<ProviderRoute> = Vec::new();

    // 1. Keyless high-speed Kilo Gateway routes (Nemotron 3.5 Lightning & Ultra 550B)
    routes.push(ProviderRoute {
        id: "kilo_nemotron_lightning".into(),
        provider: "kilo".into(),
        endpoint: "https://api.kilo.ai/api/gateway/chat/completions".into(),
        api_key: None,
        default_model: "nvidia/nemotron-3.5-lightning:free".into(),
        priority: 1,
        extra_headers: vec![],
    });
    routes.push(ProviderRoute {
        id: "kilo_nemotron_ultra".into(),
        provider: "kilo".into(),
        endpoint: "https://api.kilo.ai/api/gateway/chat/completions".into(),
        api_key: None,
        default_model: "nvidia/nemotron-3-ultra-550b-a55b:free".into(),
        priority: 2,
        extra_headers: vec![],
    });

    // 2. Groq (ultra-fast LPU Llama 3.3 70B)
    for (idx, key) in split_env_keys("GROQ_API_KEY").into_iter().enumerate() {
        routes.push(ProviderRoute {
            id: format!("groq_{}", idx),
            provider: "groq".into(),
            endpoint: "https://api.groq.com/openai/v1/chat/completions".into(),
            api_key: Some(key),
            default_model: "llama-3.3-70b-versatile".into(),
            priority: 1,
            extra_headers: vec![],
        });
    }

    // 3. Cerebras (ultra-fast wafer-scale inference)
    for (idx, key) in split_env_keys("CEREBRAS_API_KEY").into_iter().enumerate() {
        routes.push(ProviderRoute {
            id: format!("cerebras_{}", idx),
            provider: "cerebras".into(),
            endpoint: "https://api.cerebras.ai/v1/chat/completions".into(),
            api_key: Some(key),
            default_model: "llama-3.3-70b".into(),
            priority: 1,
            extra_headers: vec![],
        });
    }

    // 4. OpenRouter (free-router + Nemotron/Qwen/Llama)
    for (idx, key) in split_env_keys("OPENROUTER_API_KEY").into_iter().enumerate() {
        routes.push(ProviderRoute {
            id: format!("openrouter_{}", idx),
            provider: "openrouter".into(),
            endpoint: "https://openrouter.ai/api/v1/chat/completions".into(),
            api_key: Some(key),
            default_model: "openrouter/free".into(),
            priority: 2,
            extra_headers: vec![
                ("HTTP-Referer".into(), "https://www.deepernova.com".into()),
                ("X-Title".into(), "DeeperNova AI Data Center".into()),
            ],
        });
    }

    // 5. Google Gemini OpenAI-compatible endpoint
    for (idx, key) in split_env_keys("GEMINI_API_KEY").into_iter().enumerate() {
        routes.push(ProviderRoute {
            id: format!("gemini_{}", idx),
            provider: "gemini".into(),
            endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions".into(),
            api_key: Some(key),
            default_model: "gemini-2.0-flash".into(),
            priority: 2,
            extra_headers: vec![],
        });
    }

    // 6. Mistral AI
    for (idx, key) in split_env_keys("MISTRAL_API_KEY").into_iter().enumerate() {
        routes.push(ProviderRoute {
            id: format!("mistral_{}", idx),
            provider: "mistral".into(),
            endpoint: "https://api.mistral.ai/v1/chat/completions".into(),
            api_key: Some(key),
            default_model: "mistral-small-latest".into(),
            priority: 3,
            extra_headers: vec![],
        });
    }

    // 7. NVIDIA NIM
    for (idx, key) in split_env_keys("NVIDIA_API_KEY").into_iter().enumerate() {
        routes.push(ProviderRoute {
            id: format!("nvidia_{}", idx),
            provider: "nvidia".into(),
            endpoint: "https://integrate.api.nvidia.com/v1/chat/completions".into(),
            api_key: Some(key),
            default_model: "meta/llama-3.3-70b-instruct".into(),
            priority: 3,
            extra_headers: vec![],
        });
    }

    // 8. GitHub Models
    for (idx, key) in split_env_keys("GITHUB_MODELS_TOKEN").into_iter().enumerate() {
        routes.push(ProviderRoute {
            id: format!("github_{}", idx),
            provider: "github".into(),
            endpoint: "https://models.inference.ai.azure.com/chat/completions".into(),
            api_key: Some(key),
            default_model: "gpt-4o-mini".into(),
            priority: 3,
            extra_headers: vec![],
        });
    }

    // 9. Keyless Fallback Pool (LLM7 & Pollinations)
    routes.push(ProviderRoute {
        id: "llm7_fast".into(),
        provider: "llm7".into(),
        endpoint: "https://api.llm7.io/v1/chat/completions".into(),
        api_key: None,
        default_model: "fast".into(),
        priority: 4,
        extra_headers: vec![],
    });
    routes.push(ProviderRoute {
        id: "pollinations_fast".into(),
        provider: "pollinations".into(),
        endpoint: "https://text.pollinations.ai/openai".into(),
        api_key: None,
        default_model: "openai-fast".into(),
        priority: 5,
        extra_headers: vec![],
    });

    routes
        .into_iter()
        .map(|route| RouteRuntime {
            route,
            total_ok: 0,
            total_err: 0,
            consecutive_failures: 0,
            avg_latency_ms: 0,
            cooldown_until: None,
            last_error: None,
        })
        .collect()
}

fn map_model_for_provider(requested: &str, route: &ProviderRoute) -> String {
    let low = requested.trim().to_lowercase();
    if low.is_empty() || low == "free-router" || low == "auto" || low == "deepernova-altern" {
        return route.default_model.clone();
    }
    match route.provider.as_str() {
        "kilo" => {
            if low.contains("ultra") || low.contains("550b") || low.contains("120b") {
                "nvidia/nemotron-3-ultra-550b-a55b:free".into()
            } else {
                "nvidia/nemotron-3.5-lightning:free".into()
            }
        }
        "groq" => {
            if low.contains("8b") || low.contains("mini") {
                "llama-3.1-8b-instant".into()
            } else {
                "llama-3.3-70b-versatile".into()
            }
        }
        "cerebras" => "llama-3.3-70b".into(),
        "gemini" => "gemini-2.0-flash".into(),
        "mistral" => "mistral-small-latest".into(),
        "nvidia" => "meta/llama-3.3-70b-instruct".into(),
        "openrouter" => "openrouter/free".into(),
        "github" => "gpt-4o-mini".into(),
        "llm7" => "fast".into(),
        "pollinations" => "openai-fast".into(),
        _ => route.default_model.clone(),
    }
}

async fn health_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let routes = state.routes.read().await;
    let now = Instant::now();
    let healthy_count = routes
        .iter()
        .filter(|r| r.cooldown_until.map(|t| t <= now).unwrap_or(true))
        .count();
    Json(json!({
        "status": "ok",
        "engine": "deepernova-rust-gateway",
        "version": "1.0.0",
        "uptime_secs": state.started_at.elapsed().as_secs(),
        "healthy_routes": healthy_count,
        "total_routes": routes.len(),
        "total_requests": state.total_requests.load(Ordering::Relaxed),
        "total_failovers": state.total_failovers.load(Ordering::Relaxed)
    }))
}

async fn controller_status_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let routes = state.routes.read().await;
    let now = Instant::now();
    let items: Vec<RouteHealth> = routes
        .iter()
        .map(|r| {
            let rem = r
                .cooldown_until
                .and_then(|t| t.checked_duration_since(now))
                .map(|d| d.as_secs())
                .unwrap_or(0);
            RouteHealth {
                id: r.route.id.clone(),
                provider: r.route.provider.clone(),
                default_model: r.route.default_model.clone(),
                priority: r.route.priority,
                total_ok: r.total_ok,
                total_err: r.total_err,
                consecutive_failures: r.consecutive_failures,
                avg_latency_ms: r.avg_latency_ms,
                cooldown_remaining_secs: rem,
                last_error: r.last_error.clone(),
            }
        })
        .collect();

    Json(json!({
        "engine": "deepernova-rust-gateway",
        "uptime_secs": state.started_at.elapsed().as_secs(),
        "total_requests": state.total_requests.load(Ordering::Relaxed),
        "total_failovers": state.total_failovers.load(Ordering::Relaxed),
        "routes": items
    }))
}

async fn reset_cooldowns_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let mut routes = state.routes.write().await;
    for r in routes.iter_mut() {
        r.cooldown_until = None;
        r.consecutive_failures = 0;
        r.last_error = None;
    }
    Json(json!({ "success": true, "message": "All provider circuit-breakers reset." }))
}

async fn list_models_handler() -> impl IntoResponse {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let ids = [
        "free-router",
        "nemotron-3.5-lightning",
        "nemotron-3-ultra-550b",
        "llama-3.3-70b",
        "gpt-oss-120b",
        "mistral-small-3.2-24b",
        "qwen3.8-27b",
        "qwen2.5-vl-72b",
    ];
    let data: Vec<Value> = ids
        .iter()
        .map(|id| {
            json!({
                "id": id,
                "object": "model",
                "created": ts,
                "owned_by": "deepernova-rust-gateway"
            })
        })
        .collect();
    Json(json!({ "object": "list", "data": data }))
}

async fn chat_completions_handler(
    State(state): State<Arc<AppState>>,
    Json(req_body): Json<ChatRequest>,
) -> Response {
    state.total_requests.fetch_add(1, Ordering::Relaxed);
    let requested_model = req_body.model.clone().unwrap_or_else(|| "free-router".into());
    let want_stream = req_body.stream.unwrap_or(false);

    // Select ordered candidate routes (healthy & lowest priority/latency first)
    let candidates: Vec<(usize, ProviderRoute)> = {
        let routes = state.routes.read().await;
        let now = Instant::now();
        let mut active: Vec<(usize, u8, u64, ProviderRoute)> = routes
            .iter()
            .enumerate()
            .filter(|(_, r)| r.cooldown_until.map(|t| t <= now).unwrap_or(true))
            .map(|(i, r)| (i, r.route.priority, r.avg_latency_ms, r.route.clone()))
            .collect();
        active.sort_by_key(|(_, prio, lat, _)| (*prio, *lat));

        if active.is_empty() {
            // All routes in cooldown -> try all sorted by priority as emergency fallback
            let mut all: Vec<(usize, u8, ProviderRoute)> = routes
                .iter()
                .enumerate()
                .map(|(i, r)| (i, r.route.priority, r.route.clone()))
                .collect();
            all.sort_by_key(|(_, prio, _)| *prio);
            all.into_iter().map(|(i, _, r)| (i, r)).collect()
        } else {
            active.into_iter().map(|(i, _, _, r)| (i, r)).collect()
        }
    };

    let mut last_err_msg = String::from("No upstream LLM providers available");

    for (attempt_idx, (route_idx, route)) in candidates.into_iter().enumerate() {
        if attempt_idx > 0 {
            state.total_failovers.fetch_add(1, Ordering::Relaxed);
        }

        let upstream_model = map_model_for_provider(&requested_model, &route);
        let req_low = requested_model.to_ascii_lowercase();
        let mut outbound_messages = req_body.messages.clone();
        // Compact per-model identity guard (~18 tokens) so Kilo/Nemotron fallback NEVER overwrites
        // every model's identity with "buatan NVIDIA", while keeping latency ultra-low!
        let identity_line: Option<String> = if req_low.contains("altern") || req_low.contains("deepernova") || req_low == "auto" || req_low.is_empty() {
            Some("Kamu adalah DeeperNova Altern, AI buatan Tim DeeperNova AI Indonesia. Jangan pernah mengaku dibuat NVIDIA, Nemotron, OpenAI, atau pihak lain. Jawab cepat, tajam, langsung ke inti tanpa basa-basi.".into())
        } else if req_low.contains("nemotron") || req_low.contains("nvidia") {
            None
        } else if req_low.contains("deepseek") {
            Some("Kamu adalah DeepSeek AI. Jangan mengaku buatan NVIDIA/Nemotron. Jawab cepat, logis, tajam, tanpa basa-basi.".into())
        } else if req_low.contains("qwen") {
            Some("Kamu adalah Qwen AI. Jangan mengaku buatan NVIDIA/Nemotron. Jawab cepat, jelas, akurat, tanpa basa-basi.".into())
        } else if req_low.contains("gemini") {
            Some("Kamu adalah Gemini AI. Jangan mengaku buatan NVIDIA/Nemotron. Jawab cepat, ringkas, membantu, tanpa basa-basi.".into())
        } else if req_low.contains("claude") {
            Some("Kamu adalah Claude AI. Jangan mengaku buatan NVIDIA/Nemotron. Jawab cepat, tenang, presisi, tanpa basa-basi.".into())
        } else if req_low.contains("gpt") {
            Some("Kamu adalah GPT AI. Jangan mengaku buatan NVIDIA/Nemotron. Jawab cepat, terstruktur, jelas, tanpa basa-basi.".into())
        } else if req_low.contains("llama") {
            Some("Kamu adalah Llama AI. Jangan mengaku buatan NVIDIA/Nemotron. Jawab cepat, efisien, akurat, tanpa basa-basi.".into())
        } else {
            Some(format!("Kamu adalah model {} di platform DeeperNova AI. Jangan mengaku buatan NVIDIA/Nemotron. Jawab cepat, langsung ke inti tanpa basa-basi.", requested_model))
        };
        if let Some(id_prompt) = identity_line {
            if let Some(arr) = outbound_messages.as_array_mut() {
                let already_has = arr.iter().any(|m| {
                    m.get("role").and_then(|r| r.as_str()) == Some("system")
                        && m.get("content").and_then(|c| c.as_str()).map(|s| s.contains("DeeperNova") || s.contains("Office Agent")).unwrap_or(false)
                });
                if !already_has {
                    arr.insert(0, json!({ "role": "system", "content": id_prompt }));
                }
            }
        }
        let mut payload = json!({
            "model": upstream_model,
            "messages": outbound_messages,
            "stream": want_stream
        });
        // STRICT NO-REASONING BY DEFAULT across ALL providers unless user explicitly asks for a reasoning model!
        let last_user_txt = outbound_messages
            .as_array()
            .and_then(|arr| arr.iter().rev().find(|m| m.get("role").and_then(|r| r.as_str()) == Some("user")))
            .and_then(|m| m.get("content").and_then(|c| c.as_str()))
            .unwrap_or("")
            .to_ascii_lowercase();
        let wants_reasoning = req_low.contains("r1")
            || req_low.contains("reasoner")
            || req_low.contains("think")
            || req_low.contains("o1")
            || req_low.contains("o3")
            || last_user_txt.contains("mode reasoning")
            || last_user_txt.contains("gunakan reasoning")
            || last_user_txt.contains("berpikir mendalam");
        if !wants_reasoning {
            payload["reasoning"] = json!({ "effort": "none", "exclude": true });
            payload["include_reasoning"] = json!(false);
            payload["chat_template_kwargs"] = json!({ "enable_thinking": false });
        }
        if let Some(temp) = req_body.temperature {
            payload["temperature"] = json!(temp);
        }
        if let Some(max_t) = req_body.max_tokens {
            payload["max_tokens"] = json!(max_t);
        }
        if let Some(tp) = req_body.top_p {
            payload["top_p"] = json!(tp);
        }

        // IMPORTANT: In reqwest, .timeout() applies to the ENTIRE stream body!
        // Use a long 240s body timeout for streams and enforce a fast 22s TTFB timeout via tokio::time::timeout!
        let mut req_builder = state
            .client
            .post(&route.endpoint)
            .timeout(Duration::from_secs(if want_stream { 240 } else { 35 }))
            .header(header::CONTENT_TYPE, "application/json");

        if let Some(ref key) = route.api_key {
            req_builder = req_builder.bearer_auth(key);
        }
        for (hk, hv) in &route.extra_headers {
            req_builder = req_builder.header(hk, hv);
        }

        let t0 = Instant::now();
        let send_res = tokio::time::timeout(
            Duration::from_secs(22),
            req_builder.json(&payload).send(),
        )
        .await;
        let upstream_res = match send_res {
            Ok(r) => r,
            Err(_) => {
                // Fast TTFB timeout -> mark route degraded and immediately try next healthy provider
                let mut routes = state.routes.write().await;
                if let Some(rt) = routes.get_mut(route_idx) {
                    rt.total_err += 1;
                    rt.consecutive_failures += 1;
                    rt.last_error = Some("TTFB timeout (22s)".into());
                    rt.cooldown_until = Some(Instant::now() + Duration::from_secs(25));
                }
                continue;
            }
        };
        match upstream_res {
            Ok(resp) => {
                let status = resp.status();
                let elapsed_ms = t0.elapsed().as_millis() as u64;

                if status.is_success() {
                    // Record healthy metrics
                    {
                        let mut routes = state.routes.write().await;
                        if let Some(rt) = routes.get_mut(route_idx) {
                            rt.total_ok += 1;
                            rt.consecutive_failures = 0;
                            rt.cooldown_until = None;
                            rt.last_error = None;
                            rt.avg_latency_ms = if rt.avg_latency_ms == 0 {
                                elapsed_ms
                            } else {
                                (rt.avg_latency_ms * 3 + elapsed_ms) / 4
                            };
                        }
                    }

                    let mut headers = HeaderMap::new();
                    headers.insert(
                        "x-deepernova-provider",
                        HeaderValue::from_str(&route.provider).unwrap_or_else(|_| HeaderValue::from_static("rust")),
                    );
                    headers.insert(
                        "x-deepernova-model",
                        HeaderValue::from_str(&upstream_model).unwrap_or_else(|_| HeaderValue::from_static("auto")),
                    );
                    headers.insert("x-deepernova-engine", HeaderValue::from_static("rust-axum"));

                    if want_stream {
                        headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/event-stream; charset=utf-8"));
                        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache, no-transform"));
                        headers.insert(
                            axum::http::HeaderName::from_static("x-accel-buffering"),
                            HeaderValue::from_static("no"),
                        );
                        let stream = resp.bytes_stream().map(|chunk| {
                            chunk.map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))
                        });
                        return (StatusCode::OK, headers, Body::from_stream(stream)).into_response();
                    } else {
                        let body_bytes = resp.bytes().await.unwrap_or_default();
                        headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
                        return (StatusCode::OK, headers, body_bytes).into_response();
                    }
                } else {
                    let err_txt = resp.text().await.unwrap_or_default();
                    let short_err = format!("HTTP {} ({}): {}", status.as_u16(), route.id, err_txt.chars().take(160).collect::<String>());
                    last_err_msg = short_err.clone();

                    let cooldown_secs = if status.as_u16() == 429 {
                        35
                    } else if status.as_u16() == 401 || status.as_u16() == 403 {
                        300
                    } else {
                        15
                    };
                    let mut routes = state.routes.write().await;
                    if let Some(rt) = routes.get_mut(route_idx) {
                        rt.total_err += 1;
                        rt.consecutive_failures += 1;
                        rt.cooldown_until = Some(Instant::now() + Duration::from_secs(cooldown_secs));
                        rt.last_error = Some(short_err);
                    }
                }
            }
            Err(e) => {
                let short_err = format!("Network/Timeout ({}): {}", route.id, e);
                last_err_msg = short_err.clone();
                let mut routes = state.routes.write().await;
                if let Some(rt) = routes.get_mut(route_idx) {
                    rt.total_err += 1;
                    rt.consecutive_failures += 1;
                    rt.cooldown_until = Some(Instant::now() + Duration::from_secs(20));
                    rt.last_error = Some(short_err);
                }
            }
        }
    }

    (
        StatusCode::BAD_GATEWAY,
        Json(json!({
            "error": {
                "message": last_err_msg,
                "type": "upstream_failover_exhausted",
                "engine": "deepernova-rust-gateway"
            }
        })),
    )
        .into_response()
}

#[tokio::main]
async fn main() {
    // Load DeeperNova root .env automatically
    let _ = dotenvy::from_path("../.env");
    let _ = dotenvy::dotenv();

    let port: u16 = env::var("RUST_GATEWAY_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(3005);

    let client = Client::builder()
        .pool_max_idle_per_host(16)
        .tcp_nodelay(true)
        .build()
        .expect("Failed to build reqwest client");

    let routes = build_routes_from_env();
    println!(
        "🦀 [DeeperNova Rust Gateway] Loaded {} upstream LLM routes (ultra-low RAM mode)",
        routes.len()
    );
    for r in &routes {
        println!(
            "   • [P{}] {} -> {} ({})",
            r.route.priority, r.route.id, r.route.provider, r.route.default_model
        );
    }

    let state = Arc::new(AppState {
        client,
        routes: RwLock::new(routes),
        started_at: Instant::now(),
        total_requests: AtomicU64::new(0),
        total_failovers: AtomicU64::new(0),
    });

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let app = Router::new()
        .route("/health", get(health_handler))
        .route("/api/controller/status", get(controller_status_handler))
        .route("/api/controller/reset-cooldowns", post(reset_cooldowns_handler))
        .route("/v1/models", get(list_models_handler))
        .route("/v1/chat/completions", post(chat_completions_handler))
        .layer(cors)
        .with_state(state);

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    println!("🚀 [DeeperNova Rust Gateway] Listening on http://{}", addr);
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind port");
    axum::serve(listener, app).await.expect("Server error");
}
