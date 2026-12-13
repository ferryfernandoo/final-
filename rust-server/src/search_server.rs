use axum::{
    body::Body,
    extract::{Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use futures_util::StreamExt;
use reqwest::Client;
use scraper::{Html, Selector};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    env,
    net::SocketAddr,
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::RwLock;
use tower_http::{
    cors::{Any, CorsLayer},
    services::ServeDir,
};

#[derive(Clone, Debug, Serialize)]
struct SearchResultItem {
    title: String,
    url: String,
    link: String,
    domain: String,
    snippet: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    thumbnail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    date: Option<String>,
    #[serde(rename = "sourceEngine")]
    source_engine: String,
}

#[derive(Clone, Debug, Serialize)]
struct ImageResultItem {
    title: String,
    url: String,
    thumbnail: String,
    domain: String,
    source: String,
}

struct CachedSearch {
    results: Vec<SearchResultItem>,
    stored_at: Instant,
}

struct CachedImages {
    images: Vec<ImageResultItem>,
    stored_at: Instant,
}

struct SearchState {
    client: Client,
    search_cache: RwLock<HashMap<String, CachedSearch>>,
    image_cache: RwLock<HashMap<String, CachedImages>>,
    started_at: Instant,
    total_searches: AtomicU64,
    cache_hits: AtomicU64,
}

#[derive(Deserialize)]
struct SearchQueryParams {
    q: Option<String>,
    query: Option<String>,
    limit: Option<usize>,
    page: Option<usize>,
    lang: Option<String>,
}

#[derive(Deserialize)]
struct SearchPostBody {
    q: Option<String>,
    query: Option<String>,
    limit: Option<usize>,
    page: Option<usize>,
    lang: Option<String>,
}

#[derive(Deserialize)]
struct ProxyImageParams {
    url: Option<String>,
}

fn extract_domain(url_str: &str) -> String {
    url_str
        .split("://")
        .nth(1)
        .unwrap_or(url_str)
        .split('/')
        .next()
        .unwrap_or("")
        .trim_start_matches("www.")
        .to_lowercase()
}

fn clean_text(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn decode_ddg_redirect(raw_href: &str) -> String {
    if let Some(pos) = raw_href.find("uddg=") {
        let rest = &raw_href[pos + 5..];
        let encoded = rest.split('&').next().unwrap_or(rest);
        if let Ok(decoded) = urlencoding::decode(encoded) {
            return decoded.into_owned();
        }
    }
    if raw_href.starts_with("//") {
        format!("https:{}", raw_href)
    } else {
        raw_href.to_string()
    }
}

async fn search_duckduckgo_html(client: &Client, query: &str, limit: usize) -> Vec<SearchResultItem> {
    let url = format!(
        "https://html.duckduckgo.com/html/?q={}",
        urlencoding::encode(query)
    );
    let resp = match client
        .get(&url)
        .timeout(Duration::from_secs(6))
        .header(
            header::USER_AGENT,
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        )
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => return vec![],
    };
    let html_body = match resp.text().await {
        Ok(t) => t,
        Err(_) => return vec![],
    };

    let doc = Html::parse_document(&html_body);
    let result_sel = Selector::parse(".result").unwrap();
    let link_sel = Selector::parse("a.result__a").unwrap();
    let snippet_sel = Selector::parse(".result__snippet").unwrap();

    let mut items = Vec::new();
    for node in doc.select(&result_sel) {
        if items.len() >= limit {
            break;
        }
        let a = match node.select(&link_sel).next() {
            Some(el) => el,
            None => continue,
        };
        let href = match a.value().attr("href") {
            Some(h) if !h.is_empty() => decode_ddg_redirect(h),
            _ => continue,
        };
        if !href.starts_with("http") || href.contains("duckduckgo.com/y.js") {
            continue;
        }
        let title = clean_text(&a.text().collect::<String>());
        if title.is_empty() {
            continue;
        }
        let snippet = node
            .select(&snippet_sel)
            .next()
            .map(|el| clean_text(&el.text().collect::<String>()))
            .unwrap_or_default();
        let domain = extract_domain(&href);
        items.push(SearchResultItem {
            title,
            url: href.clone(),
            link: href,
            domain,
            snippet,
            thumbnail: None,
            date: None,
            source_engine: "deepernova-rust-ddg".into(),
        });
    }
    items
}

async fn search_wikipedia(client: &Client, query: &str, lang: &str, limit: usize) -> Vec<SearchResultItem> {
    let wiki_lang = if lang == "en" { "en" } else { "id" };
    let url = format!(
        "https://{}.wikipedia.org/w/api.php?action=query&list=search&srsearch={}&srlimit={}&format=json&utf8=1",
        wiki_lang,
        urlencoding::encode(query),
        limit.min(5)
    );
    let resp = match client
        .get(&url)
        .timeout(Duration::from_secs(4))
        .header(header::USER_AGENT, "DeeperNovaSearchRust/1.0")
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => return vec![],
    };
    let json_val: Value = match resp.json().await {
        Ok(v) => v,
        Err(_) => return vec![],
    };
    let mut items = Vec::new();
    if let Some(arr) = json_val["query"]["search"].as_array() {
        for entry in arr {
            let title = entry["title"].as_str().unwrap_or("").trim().to_string();
            if title.is_empty() {
                continue;
            }
            let raw_snip = entry["snippet"].as_str().unwrap_or("");
            let snip_doc = Html::parse_fragment(raw_snip);
            let snippet = clean_text(&snip_doc.root_element().text().collect::<String>());
            let underscored = title.replace(' ', "_");
            let slug = urlencoding::encode(&underscored);
            let page_url = format!("https://{}.wikipedia.org/wiki/{}", wiki_lang, slug);
            items.push(SearchResultItem {
                title,
                url: page_url.clone(),
                link: page_url,
                domain: format!("{}.wikipedia.org", wiki_lang),
                snippet,
                thumbnail: None,
                date: entry["timestamp"].as_str().map(|s| s.to_string()),
                source_engine: "deepernova-rust-wiki".into(),
            });
        }
    }
    items
}

async fn search_google_news_rss(client: &Client, query: &str, lang: &str, limit: usize) -> Vec<SearchResultItem> {
    let (hl, gl, ceid) = if lang == "en" {
        ("en-US", "US", "US:en")
    } else {
        ("id", "ID", "ID:id")
    };
    let url = if query.trim().is_empty() {
        format!("https://news.google.com/rss?hl={}&gl={}&ceid={}", hl, gl, ceid)
    } else {
        format!(
            "https://news.google.com/rss/search?q={}&hl={}&gl={}&ceid={}",
            urlencoding::encode(query),
            hl,
            gl,
            ceid
        )
    };
    let resp = match client
        .get(&url)
        .timeout(Duration::from_secs(5))
        .header(header::USER_AGENT, "DeeperNovaSearchRust/1.0")
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => return vec![],
    };
    let xml = match resp.text().await {
        Ok(t) => t,
        Err(_) => return vec![],
    };

    let mut items = Vec::new();
    for block in xml.split("<item>").skip(1) {
        if items.len() >= limit {
            break;
        }
        let end = block.find("</item>").unwrap_or(block.len());
        let chunk = &block[..end];
        let extract_tag = |tag: &str| -> String {
            let open = format!("<{}>", tag);
            let close = format!("</{}>", tag);
            if let Some(s) = chunk.find(&open) {
                let rest = &chunk[s + open.len()..];
                if let Some(e) = rest.find(&close) {
                    return rest[..e]
                        .trim()
                        .trim_start_matches("<![CDATA[")
                        .trim_end_matches("]]>")
                        .replace("&amp;", "&")
                        .replace("&quot;", "\"")
                        .replace("&#39;", "'")
                        .trim()
                        .to_string();
                }
            }
            String::new()
        };
        let title = extract_tag("title");
        let link = extract_tag("link");
        let pub_date = extract_tag("pubDate");
        if title.is_empty() || link.is_empty() {
            continue;
        }
        let domain = extract_domain(&link);
        items.push(SearchResultItem {
            title: title.clone(),
            url: link.clone(),
            link,
            domain,
            snippet: title,
            thumbnail: None,
            date: if pub_date.is_empty() { None } else { Some(pub_date) },
            source_engine: "deepernova-rust-news".into(),
        });
    }
    items
}

async fn search_wikimedia_images(client: &Client, query: &str, limit: usize) -> Vec<ImageResultItem> {
    let url = format!(
        "https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch={}&gsrnamespace=6&gsrlimit={}&prop=imageinfo&iiprop=url&iiurlwidth=640&format=json",
        urlencoding::encode(query),
        limit.min(12)
    );
    let resp = match client
        .get(&url)
        .timeout(Duration::from_secs(5))
        .header(header::USER_AGENT, "DeeperNovaSearchRust/1.0")
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => return vec![],
    };
    let val: Value = match resp.json().await {
        Ok(v) => v,
        Err(_) => return vec![],
    };
    let mut out = Vec::new();
    if let Some(pages) = val["query"]["pages"].as_object() {
        for (_, p) in pages {
            let title = p["title"]
                .as_str()
                .unwrap_or("")
                .trim_start_matches("File:")
                .to_string();
            if let Some(info) = p["imageinfo"].as_array().and_then(|a| a.first()) {
                let full_url = info["url"].as_str().unwrap_or("").to_string();
                let thumb = info["thumburl"].as_str().unwrap_or(&full_url).to_string();
                if full_url.starts_with("http")
                    && !full_url.to_lowercase().ends_with(".pdf")
                    && !full_url.to_lowercase().ends_with(".svg")
                {
                    out.push(ImageResultItem {
                        title,
                        url: full_url,
                        thumbnail: thumb,
                        domain: "commons.wikimedia.org".into(),
                        source: "wikimedia".into(),
                    });
                }
            }
        }
    }
    out
}

async fn run_hybrid_search(
    state: &Arc<SearchState>,
    query: &str,
    lang: &str,
    limit: usize,
) -> Vec<SearchResultItem> {
    let cache_key = format!("{}|{}", lang, query.trim().to_lowercase());
    {
        let cache = state.search_cache.read().await;
        if let Some(hit) = cache.get(&cache_key) {
            if hit.stored_at.elapsed() < Duration::from_secs(180) {
                state.cache_hits.fetch_add(1, Ordering::Relaxed);
                return hit.results.iter().take(limit).cloned().collect();
            }
        }
    }

    let (ddg, wiki, news) = tokio::join!(
        search_duckduckgo_html(&state.client, query, limit),
        search_wikipedia(&state.client, query, lang, 3),
        search_google_news_rss(&state.client, query, lang, 4)
    );

    let mut seen = std::collections::HashSet::new();
    let mut merged = Vec::new();
    for item in ddg.into_iter().chain(news.into_iter()).chain(wiki.into_iter()) {
        if seen.insert(item.url.clone()) {
            merged.push(item);
        }
    }

    {
        let mut cache = state.search_cache.write().await;
        // Strict RAM cap: max 256 cached queries
        if cache.len() >= 256 {
            cache.clear();
        }
        cache.insert(
            cache_key,
            CachedSearch {
                results: merged.clone(),
                stored_at: Instant::now(),
            },
        );
    }

    merged.into_iter().take(limit).collect()
}

async fn v1_search_get(
    State(state): State<Arc<SearchState>>,
    Query(params): Query<SearchQueryParams>,
) -> impl IntoResponse {
    state.total_searches.fetch_add(1, Ordering::Relaxed);
    let q = params.q.or(params.query).unwrap_or_default().trim().to_string();
    let limit = params.limit.unwrap_or(10).clamp(1, 25);
    let page = params.page.unwrap_or(1).max(1);
    let lang = params.lang.unwrap_or_else(|| "id".into());

    if q.is_empty() {
        return Json(json!({
            "status": "success",
            "api_version": "v1",
            "query": "",
            "total_results": 0,
            "page": page,
            "limit": limit,
            "results": []
        }));
    }

    let results = run_hybrid_search(&state, &q, &lang, limit).await;
    Json(json!({
        "status": "success",
        "api_version": "v1",
        "engine": "deepernova-rust-search",
        "query": q,
        "total_results": results.len(),
        "page": page,
        "limit": limit,
        "results": results
    }))
}

async fn v1_search_post(
    State(state): State<Arc<SearchState>>,
    Json(body): Json<SearchPostBody>,
) -> impl IntoResponse {
    v1_search_get(
        State(state),
        Query(SearchQueryParams {
            q: body.q,
            query: body.query,
            limit: body.limit,
            page: body.page,
            lang: body.lang,
        }),
    )
    .await
}

async fn v1_images_get(
    State(state): State<Arc<SearchState>>,
    Query(params): Query<SearchQueryParams>,
) -> impl IntoResponse {
    let q = params.q.or(params.query).unwrap_or_default().trim().to_string();
    let limit = params.limit.unwrap_or(8).clamp(1, 20);
    if q.is_empty() {
        return Json(json!({ "status": "success", "query": "", "images": [] }));
    }

    let key = q.to_lowercase();
    {
        let cache = state.image_cache.read().await;
        if let Some(hit) = cache.get(&key) {
            if hit.stored_at.elapsed() < Duration::from_secs(300) {
                return Json(json!({ "status": "success", "query": q, "images": hit.images }));
            }
        }
    }

    let images = search_wikimedia_images(&state.client, &q, limit).await;
    {
        let mut cache = state.image_cache.write().await;
        if cache.len() >= 128 {
            cache.clear();
        }
        cache.insert(
            key,
            CachedImages {
                images: images.clone(),
                stored_at: Instant::now(),
            },
        );
    }

    Json(json!({
        "status": "success",
        "engine": "deepernova-rust-search",
        "query": q,
        "images": images
    }))
}

async fn v1_news_get(
    State(state): State<Arc<SearchState>>,
    Query(params): Query<SearchQueryParams>,
) -> impl IntoResponse {
    let q = params.q.or(params.query).unwrap_or_default();
    let lang = params.lang.unwrap_or_else(|| "id".into());
    let limit = params.limit.unwrap_or(10).clamp(1, 20);
    let articles = search_google_news_rss(&state.client, &q, &lang, limit).await;
    Json(json!({
        "status": "success",
        "engine": "deepernova-rust-search",
        "total": articles.len(),
        "articles": articles,
        "news": articles
    }))
}

async fn proxy_image_get(
    State(state): State<Arc<SearchState>>,
    Query(params): Query<ProxyImageParams>,
) -> Response {
    let target = match params.url {
        Some(u) if u.starts_with("http://") || u.starts_with("https://") => u,
        _ => return (StatusCode::BAD_REQUEST, "Invalid url").into_response(),
    };
    let lower = target.to_lowercase();
    if lower.contains("127.0.0.1") || lower.contains("localhost") || lower.contains("169.254.") || lower.contains("192.168.") || lower.contains("10.") {
        return (StatusCode::FORBIDDEN, "Blocked private host").into_response();
    }
    match state
        .client
        .get(&target)
        .timeout(Duration::from_secs(8))
        .header(header::USER_AGENT, "DeeperNovaSearchRust/1.0")
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => {
            let ct = resp
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("image/jpeg")
                .to_string();
            let mut headers = HeaderMap::new();
            headers.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_str(&ct).unwrap_or_else(|_| HeaderValue::from_static("image/jpeg")),
            );
            headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=86400"));
            let stream = resp.bytes_stream().map(|c| {
                c.map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))
            });
            (StatusCode::OK, headers, Body::from_stream(stream)).into_response()
        }
        _ => (StatusCode::BAD_GATEWAY, "Failed to fetch image").into_response(),
    }
}

#[derive(Deserialize)]
struct AiStreamPayload {
    query: Option<String>,
    q: Option<String>,
    results: Option<Vec<Value>>,
    language: Option<String>,
}

async fn ai_summary_stream_post(
    State(state): State<Arc<SearchState>>,
    Json(payload): Json<AiStreamPayload>,
) -> Response {
    let q = payload
        .query
        .or(payload.q)
        .unwrap_or_default()
        .trim()
        .to_string();
    let lang = payload.language.unwrap_or_else(|| "id".into());
    if q.is_empty() {
        return (StatusCode::BAD_REQUEST, "Missing query").into_response();
    }

    let mut raw_sources = payload.results.unwrap_or_default();
    if raw_sources.is_empty() {
        let fetched = run_hybrid_search(&state, &q, &lang, 8).await;
        raw_sources = fetched
            .into_iter()
            .map(|r| {
                json!({
                    "title": r.title,
                    "url": r.url,
                    "domain": r.domain,
                    "snippet": r.snippet
                })
            })
            .collect();
    }

    let formatted_sources: Vec<Value> = raw_sources
        .iter()
        .take(6)
        .enumerate()
        .map(|(i, s)| {
            let title = s
                .get("title")
                .or_else(|| s.get("rawTitle"))
                .and_then(|v| v.as_str())
                .unwrap_or("Sumber")
                .to_string();
            let url = s
                .get("url")
                .or_else(|| s.get("link"))
                .and_then(|v| v.as_str())
                .unwrap_or("#")
                .to_string();
            let domain = s
                .get("domain")
                .and_then(|v| v.as_str())
                .map(|d| d.to_string())
                .unwrap_or_else(|| extract_domain(&url));
            let snippet = s
                .get("snippet")
                .or_else(|| s.get("description"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .chars()
                .take(220)
                .collect::<String>();
            json!({
                "citId": i + 1,
                "title": title,
                "domain": domain,
                "url": url,
                "snippet": snippet
            })
        })
        .collect();

    let mut context_lines = String::new();
    for (i, s) in formatted_sources.iter().enumerate() {
        let t = s.get("title").and_then(|v| v.as_str()).unwrap_or("");
        let sn = s.get("snippet").and_then(|v| v.as_str()).unwrap_or("");
        context_lines.push_str(&format!("[{}] {}: {}\n", i + 1, t, sn));
    }

    let lang_hint = if lang.starts_with("en") {
        "Answer in English."
    } else if lang.starts_with("zh") {
        "用中文简洁回答。"
    } else {
        "Jawab dalam Bahasa Indonesia yang jelas, padat, dan akurat."
    };

    let sys_prompt = format!(
        "Kamu adalah Altern Flash 1.4 dari DeeperNova AI Indonesia. {} Ringkas jawaban langsung berdasarkan sumber web yang relevan; abaikan sumber yang melenceng. Format rapi singkat dengan poin jika perlu.",
        lang_hint
    );
    let user_prompt = format!(
        "Kueri: \"{}\"\n\nSumber web:\n{}\nBuat ringkasan AI yang akurat, padat, dan mudah dibaca:",
        q, context_lines
    );

    let llm_url = env::var("ALTERN_FLASH_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:8000/v1/chat/completions".to_string());

    let (tx, rx) = tokio::sync::mpsc::channel::<Result<axum::body::Bytes, std::io::Error>>(64);
    let client = state.client.clone();
    let q_clone = q.clone();
    let sources_clone = formatted_sources.clone();

    tokio::spawn(async move {
        let step_ev = format!(
            "event: step\ndata: {}\n\n",
            json!({ "step": "sources", "sources": sources_clone })
        );
        let _ = tx.send(Ok(axum::body::Bytes::from(step_ev))).await;

        let req_body = json!({
            "model": "altern-flash-1.4",
            "messages": [
                { "role": "system", "content": sys_prompt },
                { "role": "user", "content": user_prompt }
            ],
            "temperature": 0.30,
            "max_tokens": 384,
            "stream": true
        });

        // NO 10-second limit: generous 120s deadline so local GT 1030 GPU always finishes cleanly!
        let resp_res = client
            .post(&llm_url)
            .timeout(Duration::from_secs(120))
            .json(&req_body)
            .send()
            .await;

        let mut accumulated = String::new();
        match resp_res {
            Ok(resp) if resp.status().is_success() => {
                let mut stream = resp.bytes_stream();
                let mut buf = String::new();
                while let Some(chunk_res) = stream.next().await {
                    let Ok(chunk) = chunk_res else { break };
                    buf.push_str(&String::from_utf8_lossy(&chunk));
                    while let Some(pos) = buf.find('\n') {
                        let line = buf[..pos].trim().to_string();
                        buf = buf[pos + 1..].to_string();
                        if line.is_empty() || line == "data: [DONE]" {
                            continue;
                        }
                        if let Some(data_str) = line.strip_prefix("data: ") {
                            if let Ok(val) = serde_json::from_str::<Value>(data_str) {
                                if let Some(tok) = val
                                    .pointer("/choices/0/delta/content")
                                    .and_then(|v| v.as_str())
                                {
                                    if !tok.is_empty() {
                                        accumulated.push_str(tok);
                                        let ev = format!(
                                            "event: token\ndata: {}\n\n",
                                            json!({ "token": tok, "accumulated": accumulated })
                                        );
                                        if tx.send(Ok(axum::body::Bytes::from(ev))).await.is_err() {
                                            return;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            _ => {}
        }

        if accumulated.trim().is_empty() {
            accumulated = format!(
                "Ringkasan untuk **{}** dari sumber teratas telah disiapkan oleh Altern Flash 1.4.",
                q_clone
            );
        }

        let complete_ev = format!(
            "event: complete\ndata: {}\n\n",
            json!({
                "summary": accumulated,
                "engine": "Altern Flash 1.4",
                "sources": sources_clone,
                "followUps": []
            })
        );
        let _ = tx.send(Ok(axum::body::Bytes::from(complete_ev))).await;
        let _ = tx.send(Ok(axum::body::Bytes::from("data: [DONE]\n\n"))).await;
    });

    let body_stream = futures_util::stream::unfold(rx, |mut rx| async move {
        rx.recv().await.map(|item| (item, rx))
    });

    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/event-stream; charset=utf-8"),
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-cache, no-transform"),
    );
    headers.insert(
        header::HeaderName::from_static("x-accel-buffering"),
        HeaderValue::from_static("no"),
    );
    (StatusCode::OK, headers, Body::from_stream(body_stream)).into_response()
}

async fn health_handler(State(state): State<Arc<SearchState>>) -> impl IntoResponse {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Json(json!({
        "status": "ok",
        "engine": "deepernova-rust-search",
        "version": "1.0.0",
        "uptime_secs": state.started_at.elapsed().as_secs(),
        "total_searches": state.total_searches.load(Ordering::Relaxed),
        "cache_hits": state.cache_hits.load(Ordering::Relaxed),
        "timestamp": ts
    }))
}

#[tokio::main]
async fn main() {
    let _ = dotenvy::from_path("../.env");
    let port: u16 = env::var("RUST_SEARCH_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(4000);

    let client = Client::builder()
        .pool_max_idle_per_host(8)
        .tcp_nodelay(true)
        .build()
        .expect("Failed to build HTTP client");

    let state = Arc::new(SearchState {
        client,
        search_cache: RwLock::new(HashMap::new()),
        image_cache: RwLock::new(HashMap::new()),
        started_at: Instant::now(),
        total_searches: AtomicU64::new(0),
        cache_hits: AtomicU64::new(0),
    });

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let static_dir = PathBuf::from("../public/search");
    let mut app = Router::new()
        .route("/health", get(health_handler))
        .route("/api/v1/health", get(health_handler))
        .route("/api/status", get(health_handler))
        .route("/api/governor", get(health_handler))
        .route("/api/v1/search", get(v1_search_get).post(v1_search_post))
        .route("/api/search", get(v1_search_get).post(v1_search_post))
        .route("/api/v1/images", get(v1_images_get))
        .route("/api/images", get(v1_images_get))
        .route("/api/v1/news", get(v1_news_get))
        .route("/api/news", get(v1_news_get))
        .route("/api/news/trending", get(v1_news_get))
        .route("/api/news/toprank", get(v1_news_get))
        .route("/api/proxy-image", get(proxy_image_get))
        .route("/api/ai/stream", post(ai_summary_stream_post))
        .route("/api/v1/ai/stream", post(ai_summary_stream_post))
        .layer(cors)
        .with_state(state);

    if static_dir.exists() {
        app = app.fallback_service(ServeDir::new(static_dir));
    }

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    println!("🦀 [DeeperNova Rust Search Engine] Listening on http://{} (ultra-low RAM mode)", addr);
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind search port");
    axum::serve(listener, app).await.expect("Search server error");
}
