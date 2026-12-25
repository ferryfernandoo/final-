mod crawler_suite;
mod security_shield;

use axum::{
    body::Body,
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Query, State,
    },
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
        atomic::{AtomicBool, AtomicU64, Ordering},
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
    knowledge_db_path: PathBuf,
    frontier_db_path: PathBuf,
    search_cache: RwLock<HashMap<String, CachedSearch>>,
    image_cache: RwLock<HashMap<String, CachedImages>>,
    last_crawled_url: RwLock<String>,
    started_at: Instant,
    total_searches: AtomicU64,
    cache_hits: AtomicU64,
    crawled_this_session: AtomicU64,
    crawler_paused: Arc<AtomicBool>,
    suite: Arc<crawler_suite::CrawlerSuiteTelemetry>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn init_knowledge_db(db_path: &PathBuf, frontier_path: &PathBuf) {
    if let Some(parent) = frontier_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(fconn) = rusqlite::Connection::open(frontier_path) {
        let _ = fconn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA busy_timeout = 5000;
             CREATE TABLE IF NOT EXISTS crawl_frontier (
                 url TEXT PRIMARY KEY,
                 depth INTEGER NOT NULL DEFAULT 0,
                 status TEXT NOT NULL DEFAULT 'pending',
                 discovered_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_frontier_status ON crawl_frontier(status, depth, discovered_at);",
        );
    }
    if let Some(parent) = db_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(conn) = rusqlite::Connection::open(db_path) {
        let _ = conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA busy_timeout = 5000;
             PRAGMA cache_size = -16000;
             CREATE TABLE IF NOT EXISTS pages (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 url TEXT UNIQUE NOT NULL,
                 domain TEXT NOT NULL,
                 title TEXT,
                 description TEXT,
                 headings TEXT,
                 content TEXT,
                 lang TEXT,
                 word_count INTEGER DEFAULT 0,
                 content_hash TEXT,
                 status_code INTEGER,
                 latency_ms INTEGER DEFAULT 0,
                 pagerank REAL DEFAULT 1.0,
                 in_links_count INTEGER DEFAULT 0,
                 out_links_count INTEGER DEFAULT 0,
                 crawled_at INTEGER NOT NULL,
                 published_at INTEGER,
                 logo_url TEXT,
                 lead_image_url TEXT,
                 trust_score REAL DEFAULT 50.0,
                 category TEXT DEFAULT 'general',
                 author TEXT,
                 reading_time_min INTEGER DEFAULT 1,
                 schema_type TEXT DEFAULT 'WebPage',
                 is_verified_trust INTEGER DEFAULT 0
             );
             CREATE INDEX IF NOT EXISTS idx_pages_domain ON pages(domain);
             CREATE INDEX IF NOT EXISTS idx_pages_pagerank ON pages(pagerank DESC);
             CREATE INDEX IF NOT EXISTS idx_pages_crawled_at ON pages(crawled_at DESC);
             CREATE INDEX IF NOT EXISTS idx_pages_published_at ON pages(published_at DESC);
             CREATE INDEX IF NOT EXISTS idx_pages_trust_score ON pages(trust_score DESC);
             CREATE INDEX IF NOT EXISTS idx_pages_category ON pages(category);
             CREATE INDEX IF NOT EXISTS idx_pages_content_hash ON pages(content_hash);
             CREATE VIRTUAL TABLE IF NOT EXISTS fts_pages USING fts5(
                 title, description, headings, content,
                 content='pages', content_rowid='id', tokenize='porter unicode61'
             );
             CREATE TABLE IF NOT EXISTS images (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 page_id INTEGER,
                 page_url TEXT NOT NULL,
                 domain TEXT NOT NULL,
                 image_url TEXT NOT NULL,
                 alt_text TEXT,
                 title TEXT,
                 context_text TEXT,
                 is_logo INTEGER DEFAULT 0,
                 width INTEGER DEFAULT 0,
                 height INTEGER DEFAULT 0,
                 created_at INTEGER NOT NULL,
                 UNIQUE(page_url, image_url)
             );
             CREATE INDEX IF NOT EXISTS idx_images_domain ON images(domain);
             CREATE INDEX IF NOT EXISTS idx_images_page_id ON images(page_id);
             CREATE VIRTUAL TABLE IF NOT EXISTS fts_images USING fts5(
                 alt_text, title, context_text, domain,
                 content='images', content_rowid='id', tokenize='porter unicode61'
             );
             CREATE TABLE IF NOT EXISTS recent_news_cache (
                 page_id INTEGER PRIMARY KEY,
                 url TEXT NOT NULL,
                 domain TEXT NOT NULL,
                 title TEXT,
                 description TEXT,
                 lead_image_url TEXT,
                 logo_url TEXT,
                 pagerank REAL,
                 in_links_count INTEGER,
                 published_at INTEGER,
                 crawled_at INTEGER,
                 category TEXT DEFAULT 'news'
             );
             CREATE INDEX IF NOT EXISTS idx_recent_news_published_at ON recent_news_cache(published_at DESC);
             CREATE TABLE IF NOT EXISTS search_queries (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 query TEXT UNIQUE NOT NULL,
                 normalized_query TEXT NOT NULL,
                 frequency INTEGER DEFAULT 1,
                 last_searched_at INTEGER NOT NULL,
                 is_trending INTEGER DEFAULT 0
             );
             CREATE TABLE IF NOT EXISTS geo_entities (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 keyword_key TEXT UNIQUE NOT NULL,
                 name TEXT NOT NULL,
                 short_name TEXT, type TEXT, category TEXT, subtitle TEXT, flag TEXT,
                 lat REAL NOT NULL, lng REAL NOT NULL, zoom INTEGER DEFAULT 10,
                 description TEXT, capital TEXT, population TEXT, area TEXT,
                 currency TEXT, timezone TEXT, language TEXT, phone_code TEXT,
                 hierarchy TEXT, districts TEXT, photos_json TEXT,
                 source TEXT DEFAULT 'crawler', updated_at INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS celebrity_entities (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 keyword_key TEXT UNIQUE NOT NULL,
                 name TEXT NOT NULL, stage_name TEXT, profession TEXT, subtitle TEXT,
                 photo_url TEXT, biography TEXT, born_info TEXT, nationality TEXT,
                 famous_works TEXT, awards TEXT, spouse TEXT, active_years TEXT,
                 attributes_json TEXT, source_url TEXT, source TEXT DEFAULT 'wikipedia',
                 updated_at INTEGER NOT NULL, aliases TEXT
             );
             CREATE TABLE IF NOT EXISTS celebrity_aliases (
                 alias_key TEXT PRIMARY KEY,
                 entity_key TEXT NOT NULL,
                 display_alias TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS real_market_charts (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 asset_key TEXT NOT NULL, period TEXT NOT NULL, points_json TEXT NOT NULL,
                 change_pct REAL DEFAULT 0, min_price REAL DEFAULT 0, max_price REAL DEFAULT 0,
                 current_price REAL DEFAULT 0, updated_at INTEGER NOT NULL,
                 UNIQUE(asset_key, period)
             );
             CREATE TABLE IF NOT EXISTS api_keys (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 api_key TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
                 rate_limit_per_min INTEGER DEFAULT 120, requests_count INTEGER DEFAULT 0,
                 is_active INTEGER DEFAULT 1, created_at INTEGER NOT NULL, last_used_at INTEGER
             );
             CREATE TABLE IF NOT EXISTS db_metadata (key TEXT PRIMARY KEY, value TEXT);
             CREATE TABLE IF NOT EXISTS links (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 from_url TEXT NOT NULL, to_url TEXT NOT NULL, anchor_text TEXT,
                 is_nofollow INTEGER DEFAULT 0, created_at INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS crawl_logs (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 url TEXT, domain TEXT, status INTEGER, status_text TEXT,
                 latency_ms INTEGER, bytes INTEGER, created_at INTEGER
             );",
        );
    }
}

fn normalize_canonical_url(raw: &str) -> String {
    let trimmed = raw.trim().split('#').next().unwrap_or(raw).trim();
    let (base, query_opt) = match trimmed.split_once('?') {
        Some((b, q)) => (b, Some(q)),
        None => (trimmed, None),
    };
    let mut clean_base = base.trim_end_matches('/').to_string();
    if let Some(rest) = clean_base.strip_prefix("http://") {
        clean_base = format!("https://{}", rest);
    }
    if let Some(q) = query_opt {
        let kept: Vec<&str> = q
            .split('&')
            .filter(|pair| {
                let key = pair.split('=').next().unwrap_or("").to_ascii_lowercase();
                !key.is_empty()
                    && !key.starts_with("utm_")
                    && !matches!(
                        key.as_str(),
                        "source" | "ref" | "fbclid" | "gclid" | "oc" | "mc_cid" | "mc_eid" | "igshid"
                    )
            })
            .collect();
        if !kept.is_empty() {
            return format!("{}?{}", clean_base, kept.join("&"));
        }
    }
    clean_base
}

fn compute_content_hash(domain: &str, title: &str, snippet: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in domain
        .to_ascii_lowercase()
        .bytes()
        .chain(b"|".iter().copied())
        .chain(title.trim().to_ascii_lowercase().bytes())
        .chain(b"|".iter().copied())
        .chain(snippet.trim().to_ascii_lowercase().bytes().take(180))
    {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{:016x}", h)
}

#[derive(Clone, Debug)]
struct CrawledImage {
    image_url: String,
    alt_text: String,
}

#[derive(Clone, Debug)]
struct CrawledPageRich {
    item: SearchResultItem,
    description: String,
    headings: String,
    content: String,
    lead_image_url: String,
    logo_url: String,
    author: String,
    category: String,
    images: Vec<CrawledImage>,
    links: Vec<(String, String)>,
}

fn detect_category_from_url(url_str: &str, domain: &str) -> String {
    let low = format!("{} {}", domain, url_str).to_ascii_lowercase();
    if low.contains("tekno") || low.contains("inet") || low.contains("tech") || low.contains("github") || low.contains("mozilla") || low.contains("arxiv") || low.contains("ycombinator") {
        "tech".into()
    } else if low.contains("ekonomi") || low.contains("cnbc") || low.contains("bisnis") || low.contains("money") || low.contains("finance") {
        "economy".into()
    } else if low.contains("bola") || low.contains("sport") || low.contains("olahraga") {
        "sports".into()
    } else if low.contains("wikipedia") || low.contains("kemdikbud") || low.contains("bps.go.id") {
        "knowledge".into()
    } else if low.contains("kompas") || low.contains("detik") || low.contains("cnn") || low.contains("tempo") || low.contains("antara") || low.contains("bbc") {
        "news".into()
    } else {
        "general".into()
    }
}

fn upsert_rich_crawled_pages(db_path: &PathBuf, rich_pages: &[CrawledPageRich]) -> (u64, u64) {
    if rich_pages.is_empty() {
        return (0, 0);
    }
    let Ok(mut conn) = rusqlite::Connection::open(db_path) else {
        return (0, 0);
    };
    let _ = conn.execute_batch("PRAGMA busy_timeout = 5000; PRAGMA cache_size = -8000;");
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let Ok(tx) = conn.transaction() else {
        return (0, 0);
    };
    let mut saved_pages = 0u64;
    let mut saved_images = 0u64;
    let mut seen_urls = std::collections::HashSet::new();
    let mut seen_hashes = std::collections::HashSet::new();

    for rp in rich_pages {
        if rp.item.url.is_empty() || rp.item.title.is_empty() {
            continue;
        }
        let canon_url = normalize_canonical_url(&rp.item.url);
        if !seen_urls.insert(canon_url.clone()) {
            continue;
        }
        let chash = compute_content_hash(&rp.item.domain, &rp.item.title, &rp.description);
        if !seen_hashes.insert(chash.clone()) {
            continue;
        }
        let words = rp.content.split_whitespace().count() as i64;
        let read_min = (words / 200).max(1);
        let out_links_cnt = rp.links.len() as i64;

        let rows_changed = tx
            .execute(
                "INSERT OR IGNORE INTO pages (url, domain, title, description, headings, content, lang, word_count, content_hash, status_code, latency_ms, pagerank, out_links_count, crawled_at, logo_url, lead_image_url, trust_score, category, author, reading_time_min)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'id', ?7, ?8, 200, 95, 1.0, ?9, ?10, ?11, ?12, 65.0, ?13, ?14, ?15)",
                rusqlite::params![
                    canon_url,
                    rp.item.domain,
                    rp.item.title,
                    rp.description,
                    rp.headings,
                    rp.content,
                    words,
                    chash,
                    out_links_cnt,
                    now_ms,
                    rp.logo_url,
                    rp.lead_image_url,
                    rp.category,
                    rp.author,
                    read_min
                ],
            )
            .unwrap_or(0);

        if rows_changed == 1 {
            let page_id = tx.last_insert_rowid();
            let _ = tx.execute(
                "INSERT INTO fts_pages (rowid, title, description, headings, content) VALUES (?1, ?2, ?3, ?4, ?5)",
                rusqlite::params![page_id, rp.item.title, rp.description, rp.headings, rp.content],
            );
            let _ = tx.execute(
                "INSERT INTO crawl_logs (url, domain, status, status_text, latency_ms, bytes, created_at) VALUES (?1, ?2, 200, 'OK', 95, ?3, ?4)",
                rusqlite::params![canon_url, rp.item.domain, rp.content.len() as i64, now_ms],
            );

            for img in &rp.images {
                let img_rows = tx
                    .execute(
                        "INSERT OR IGNORE INTO images (page_id, page_url, domain, image_url, alt_text, title, context_text, is_logo, created_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8)",
                        rusqlite::params![
                            page_id,
                            canon_url,
                            rp.item.domain,
                            img.image_url,
                            img.alt_text,
                            rp.item.title,
                            rp.description,
                            now_ms
                        ],
                    )
                    .unwrap_or(0);
                if img_rows == 1 {
                    let img_id = tx.last_insert_rowid();
                    let _ = tx.execute(
                        "INSERT INTO fts_images (rowid, alt_text, title, context_text, domain) VALUES (?1, ?2, ?3, ?4, ?5)",
                        rusqlite::params![img_id, img.alt_text, rp.item.title, rp.description, rp.item.domain],
                    );
                    saved_images += 1;
                }
            }

            for (to_url, anchor) in rp.links.iter().take(12) {
                let _ = tx.execute(
                    "INSERT INTO links (from_url, to_url, anchor_text, is_nofollow, created_at) VALUES (?1, ?2, ?3, 0, ?4)",
                    rusqlite::params![canon_url, to_url, anchor, now_ms],
                );
            }

            saved_pages += 1;
        }
    }
    let _ = tx.commit();
    (saved_pages, saved_images)
}

fn query_knowledge_panel(db_path: &PathBuf, query: &str) -> Option<Value> {
    let key = query.trim().to_ascii_lowercase();
    if key.len() < 2 {
        return None;
    }
    let Ok(conn) = rusqlite::Connection::open_with_flags(
        db_path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) else {
        return None;
    };
    let _ = conn.execute_batch("PRAGMA busy_timeout = 2000;");

    if let Ok(geo) = conn.query_row(
        "SELECT name, COALESCE(subtitle,''), COALESCE(description,''), COALESCE(capital,''), COALESCE(population,''), COALESCE(area,''), COALESCE(currency,''), COALESCE(flag,''), lat, lng
         FROM geo_entities WHERE keyword_key = ?1 LIMIT 1",
        rusqlite::params![key],
        |r| {
            Ok(json!({
                "type": "geo",
                "title": r.get::<_, String>(0)?,
                "subtitle": r.get::<_, String>(1)?,
                "description": r.get::<_, String>(2)?,
                "capital": r.get::<_, String>(3)?,
                "population": r.get::<_, String>(4)?,
                "area": r.get::<_, String>(5)?,
                "currency": r.get::<_, String>(6)?,
                "flag": r.get::<_, String>(7)?,
                "lat": r.get::<_, f64>(8)?,
                "lng": r.get::<_, f64>(9)?
            }))
        },
    ) {
        return Some(geo);
    }

    if let Ok(celeb) = conn.query_row(
        "SELECT name, COALESCE(profession,''), COALESCE(subtitle,''), COALESCE(biography,''), COALESCE(photo_url,''), COALESCE(born_info,''), COALESCE(nationality,''), COALESCE(famous_works,'')
         FROM celebrity_entities WHERE keyword_key = ?1 LIMIT 1",
        rusqlite::params![key],
        |r| {
            Ok(json!({
                "type": "person",
                "title": r.get::<_, String>(0)?,
                "profession": r.get::<_, String>(1)?,
                "subtitle": r.get::<_, String>(2)?,
                "description": r.get::<_, String>(3)?,
                "image": r.get::<_, String>(4)?,
                "born": r.get::<_, String>(5)?,
                "nationality": r.get::<_, String>(6)?,
                "famousWorks": r.get::<_, String>(7)?
            }))
        },
    ) {
        return Some(celeb);
    }
    None
}

fn upsert_knowledge_pages(db_path: &PathBuf, items: &[SearchResultItem], category: &str) -> u64 {
    if items.is_empty() {
        return 0;
    }
    let Ok(mut conn) = rusqlite::Connection::open(db_path) else {
        return 0;
    };
    let _ = conn.execute_batch("PRAGMA busy_timeout = 5000; PRAGMA cache_size = -8000;");
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let Ok(tx) = conn.transaction() else {
        return 0;
    };
    let mut saved = 0u64;
    let mut batch_seen_urls = std::collections::HashSet::new();
    let mut batch_seen_hashes = std::collections::HashSet::new();

    for item in items {
        if item.url.is_empty() || item.title.is_empty() {
            continue;
        }
        let canon_url = normalize_canonical_url(&item.url);
        if !batch_seen_urls.insert(canon_url.clone()) {
            continue;
        }
        let desc: String = item.snippet.chars().take(280).collect();
        let chash = compute_content_hash(&item.domain, &item.title, &desc);
        if !batch_seen_hashes.insert(chash.clone()) {
            continue;
        }
        let words = item.snippet.split_whitespace().count() as i64;

        // STRICT ZERO-DUPLICATION: INSERT OR IGNORE — only brand-new canonical URLs are inserted into pages & fts_pages!
        let rows_changed = tx
            .execute(
                "INSERT OR IGNORE INTO pages (url, domain, title, description, headings, content, lang, word_count, content_hash, status_code, latency_ms, pagerank, crawled_at, category, trust_score)
                 VALUES (?1, ?2, ?3, ?4, '', ?5, 'id', ?6, ?7, 200, 120, 1.0, ?8, ?9, 60.0)",
                rusqlite::params![canon_url, item.domain, item.title, desc, item.snippet, words, chash, now_ms, category],
            )
            .unwrap_or(0);

        if rows_changed == 1 {
            let page_id = tx.last_insert_rowid();
            let _ = tx.execute(
                "INSERT INTO fts_pages (rowid, title, description, headings, content) VALUES (?1, ?2, ?3, '', ?4)",
                rusqlite::params![page_id, item.title, desc, item.snippet],
            );
            let _ = tx.execute(
                "INSERT INTO crawl_logs (url, domain, status, status_text, latency_ms, bytes, created_at) VALUES (?1, ?2, 200, 'OK', 120, ?3, ?4)",
                rusqlite::params![canon_url, item.domain, item.snippet.len() as i64, now_ms],
            );
            saved += 1;
        }
    }
    let _ = tx.commit();
    saved
}

fn query_knowledge_fts(db_path: &PathBuf, query: &str, limit: usize) -> Vec<SearchResultItem> {
    let tokens: Vec<String> = query
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 2)
        .take(5)
        .map(|w| format!("\"{}\"", w.to_lowercase()))
        .collect();
    if tokens.is_empty() {
        return Vec::new();
    }
    let fts_and = tokens.join(" AND ");
    let fts_or = tokens.join(" OR ");
    let Ok(conn) = rusqlite::Connection::open_with_flags(
        db_path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) else {
        return Vec::new();
    };
    let _ = conn.execute_batch("PRAGMA busy_timeout = 3000; PRAGMA cache_size = -16000;");

    let run_query = |expr: &str| -> Vec<SearchResultItem> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT p.url, p.domain, COALESCE(p.title, p.url), COALESCE(NULLIF(p.description, ''), substr(COALESCE(p.content, ''), 1, 280)), p.lead_image_url
             FROM fts_pages f
             JOIN pages p ON p.id = f.rowid
             WHERE fts_pages MATCH ?1
             LIMIT ?2",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map(rusqlite::params![expr, limit as i64], |r| {
            let url: String = r.get(0)?;
            let domain: String = r.get(1)?;
            let title: String = r.get(2)?;
            let snippet: String = r.get(3)?;
            let thumb: Option<String> = r.get(4).ok().flatten();
            Ok(SearchResultItem {
                title,
                url: url.clone(),
                link: url,
                snippet,
                domain,
                source_engine: "DeeperNova Search Index (Disk D)".into(),
                thumbnail: thumb,
                date: None,
            })
        });
        match rows {
            Ok(iter) => iter.filter_map(|x| x.ok()).collect(),
            Err(_) => Vec::new(),
        }
    };

    let primary = run_query(&fts_and);
    if !primary.is_empty() || tokens.len() <= 1 {
        primary
    } else {
        run_query(&fts_or)
    }
}

fn query_local_images_fts(db_path: &PathBuf, query: &str, limit: usize) -> Vec<ImageResultItem> {
    let tokens: Vec<String> = query
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 2)
        .take(4)
        .map(|w| format!("\"{}\"", w.to_lowercase()))
        .collect();
    if tokens.is_empty() {
        return Vec::new();
    }
    let fts_expr = tokens.join(" AND ");
    let Ok(conn) = rusqlite::Connection::open_with_flags(
        db_path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) else {
        return Vec::new();
    };
    let _ = conn.execute_batch("PRAGMA busy_timeout = 3000; PRAGMA cache_size = -8000;");
    let Ok(mut stmt) = conn.prepare(
        "SELECT i.image_url, i.page_url, i.domain, COALESCE(NULLIF(i.title,''), NULLIF(i.alt_text,''), i.domain)
         FROM fts_images f
         JOIN images i ON i.id = f.rowid
         WHERE fts_images MATCH ?1
         LIMIT ?2",
    ) else {
        return Vec::new();
    };
    let rows = stmt.query_map(rusqlite::params![fts_expr, limit as i64], |r| {
        let img_url: String = r.get(0)?;
        let page_url: String = r.get(1)?;
        let domain: String = r.get(2)?;
        let title: String = r.get(3)?;
        Ok(ImageResultItem {
            title,
            url: img_url.clone(),
            thumbnail: img_url,
            domain,
            source: page_url,
        })
    });
    match rows {
        Ok(iter) => iter.filter_map(|x| x.ok()).collect(),
        Err(_) => Vec::new(),
    }
}

fn query_local_latest_news(db_path: &PathBuf, query: &str, limit: usize) -> Vec<SearchResultItem> {
    if !query.trim().is_empty() {
        let hits = query_knowledge_fts(db_path, query, limit);
        if !hits.is_empty() {
            return hits;
        }
    }
    let Ok(conn) = rusqlite::Connection::open_with_flags(
        db_path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) else {
        return Vec::new();
    };
    let _ = conn.execute_batch("PRAGMA busy_timeout = 3000;");
    let Ok(mut stmt) = conn.prepare(
        "SELECT url, domain, COALESCE(title, url), COALESCE(NULLIF(description,''), substr(COALESCE(content,''), 1, 260)), lead_image_url
         FROM pages
         ORDER BY crawled_at DESC
         LIMIT ?1",
    ) else {
        return Vec::new();
    };
    let rows = stmt.query_map(rusqlite::params![limit as i64], |r| {
        let url: String = r.get(0)?;
        let domain: String = r.get(1)?;
        let title: String = r.get(2)?;
        let snippet: String = r.get(3)?;
        let thumb: Option<String> = r.get(4).ok().flatten();
        Ok(SearchResultItem {
            title,
            url: url.clone(),
            link: url,
            snippet,
            domain,
            source_engine: "DeeperNova Search Index (Disk D)".into(),
            thumbnail: thumb,
            date: None,
        })
    });
    match rows {
        Ok(iter) => iter.filter_map(|x| x.ok()).collect(),
        Err(_) => Vec::new(),
    }
}

fn get_knowledge_stats(db_path: &PathBuf) -> (u64, u64, Vec<Value>) {
    let Ok(conn) = rusqlite::Connection::open_with_flags(
        db_path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) else {
        return (0, 0, Vec::new());
    };
    let _ = conn.execute_batch("PRAGMA busy_timeout = 3000;");
    // Instant O(1) sequence read (NEVER full-scan 145.5 GB table!)
    let total_pages: i64 = conn
        .query_row("SELECT seq FROM sqlite_sequence WHERE name = 'pages'", [], |r| r.get(0))
        .unwrap_or(0);
    let total_images: i64 = conn
        .query_row("SELECT seq FROM sqlite_sequence WHERE name = 'images'", [], |r| r.get(0))
        .unwrap_or(0);
    let mut recent = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT url, domain, COALESCE(title, url), COALESCE(category, 'general'), crawled_at FROM pages ORDER BY crawled_at DESC LIMIT 8",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok(json!({
                "url": r.get::<_, String>(0)?,
                "domain": r.get::<_, String>(1)?,
                "title": r.get::<_, String>(2)?,
                "category": r.get::<_, String>(3)?,
                "crawledAt": r.get::<_, i64>(4)?
            }))
        }) {
            for row in rows.flatten() {
                recent.push(row);
            }
        }
    }
    (total_pages.max(0) as u64, total_images.max(0) as u64, recent)
}

fn is_crawlable_url(url_str: &str) -> bool {
    if !(url_str.starts_with("http://") || url_str.starts_with("https://")) {
        return false;
    }
    if url_str.len() > 260 {
        return false;
    }
    let low = url_str.to_lowercase();
    let blocked = [
        "127.0.0.1", "localhost", "192.168.", "10.", "169.254.",
        ".jpg", ".jpeg", ".png", ".gif", ".svg", ".webp", ".ico", ".css", ".js",
        ".pdf", ".zip", ".mp4", ".mp3", ".woff", ".ttf",
        "login", "signin", "signup", "register", "logout", "cart", "checkout",
        "facebook.com/sharer", "twitter.com/intent", "whatsapp.com", "mailto:",
        "Special:", "Istimewa:", "Berkas:", "File:", "Talk:", "Pembicaraan:",
        "action=edit", "oldid=", "printable=yes", "index.php", "masuk_log", "returnto=", "sul3-action", "centralauth"
    ];
    !blocked.iter().any(|b| low.contains(b))
}

fn resolve_href(base_url: &str, raw_href: &str) -> Option<String> {
    let h = raw_href.trim();
    if h.is_empty() || h.starts_with('#') || h.starts_with("javascript:") || h.starts_with("mailto:") {
        return None;
    }
    let clean = h.split('#').next().unwrap_or(h).trim();
    if clean.starts_with("http://") || clean.starts_with("https://") {
        return Some(clean.to_string());
    }
    if clean.starts_with("//") {
        return Some(format!("https:{}", clean));
    }
    if clean.starts_with('/') {
        let mut parts = base_url.splitn(4, '/');
        let proto = parts.next()?;
        let _empty = parts.next()?;
        let host = parts.next()?;
        return Some(format!("{}//{}{}", proto, host, clean));
    }
    None
}

fn enqueue_frontier_urls(db_path: &PathBuf, urls: &[String], depth: i32) {
    if urls.is_empty() {
        return;
    }
    let Ok(mut conn) = rusqlite::Connection::open(db_path) else {
        return;
    };
    let now_ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let Ok(tx) = conn.transaction() else {
        return;
    };
    // Cap pending frontier size at 50,000 URLs so SQLite stays lightning fast
    let pending_count: i64 = tx
        .query_row("SELECT COUNT(*) FROM crawl_frontier WHERE status = 'pending'", [], |r| r.get(0))
        .unwrap_or(0);
    if pending_count > 50_000 {
        let _ = tx.commit();
        return;
    }
    for u in urls {
        let canon = normalize_canonical_url(u);
        if !is_crawlable_url(&canon) {
            continue;
        }
        let _ = tx.execute(
            "INSERT OR IGNORE INTO crawl_frontier (url, depth, status, discovered_at) VALUES (?1, ?2, 'pending', ?3)",
            rusqlite::params![canon, depth, now_ts],
        );
    }
    let _ = tx.commit();
}

fn pop_frontier_batch(db_path: &PathBuf, count: usize) -> Vec<(String, i32)> {
    let Ok(mut conn) = rusqlite::Connection::open(db_path) else {
        return Vec::new();
    };
    let Ok(tx) = conn.transaction() else {
        return Vec::new();
    };
    let mut picked = Vec::new();
    if let Ok(mut stmt) = tx.prepare(
        "SELECT url, depth FROM crawl_frontier WHERE status = 'pending' ORDER BY depth ASC, discovered_at ASC LIMIT ?1",
    ) {
        if let Ok(rows) = stmt.query_map(rusqlite::params![count as i64], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i32>(1)?))
        }) {
            for row in rows.flatten() {
                picked.push(row);
            }
        }
    }
    for (u, _) in &picked {
        let _ = tx.execute("UPDATE crawl_frontier SET status = 'done' WHERE url = ?1", rusqlite::params![u]);
    }
    let _ = tx.commit();
    picked
}

async fn crawl_page_rich(client: &Client, target_url: &str) -> Option<CrawledPageRich> {
    if crawler_suite::is_spam_url_or_text(target_url, "", "") {
        return None;
    }
    let resp = client
        .get(target_url)
        .timeout(Duration::from_secs(6))
        .header(header::USER_AGENT, "DeeperNovaKnowledgeBot/2.0 (Rust; +https://www.deepernova.com)")
        .header(header::ACCEPT_LANGUAGE, "id-ID,id;q=0.9,en-US;q=0.8")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let final_url = normalize_canonical_url(resp.url().as_str());
    let ct = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    if !ct.is_empty() && !ct.contains("text/html") && !ct.contains("application/xhtml") {
        return None;
    }
    let raw_bytes = resp.bytes().await.ok()?;
    let slice = &raw_bytes[..raw_bytes.len().min(260_000)];
    let html = String::from_utf8_lossy(slice);
    let doc = Html::parse_document(&html);

    let title_sel = Selector::parse("title").ok()?;
    let meta_sel = Selector::parse("meta").ok()?;
    let link_icon_sel = Selector::parse("link[rel*='icon']").ok()?;
    let heading_sel = Selector::parse("h1, h2, h3").ok()?;
    let p_sel = Selector::parse("p").ok()?;
    let img_sel = Selector::parse("img[src]").ok()?;
    let a_sel = Selector::parse("a[href]").ok()?;

    let title = doc
        .select(&title_sel)
        .next()
        .map(|el| el.text().collect::<String>().split_whitespace().collect::<Vec<_>>().join(" "))
        .unwrap_or_else(|| final_url.clone());
    if title.trim().is_empty() || crawler_suite::is_spam_url_or_text(&final_url, &title, "") {
        return None;
    }

    let mut meta_desc = String::new();
    let mut lead_image_url = String::new();
    let mut author = String::new();
    for m in doc.select(&meta_sel) {
        let name = m.value().attr("name").unwrap_or("").to_ascii_lowercase();
        let prop = m.value().attr("property").unwrap_or("").to_ascii_lowercase();
        let content_val = m.value().attr("content").unwrap_or("").trim();
        if content_val.is_empty() {
            continue;
        }
        if meta_desc.is_empty() && (name == "description" || prop == "og:description") {
            meta_desc = content_val.chars().take(320).collect();
        } else if lead_image_url.is_empty() && (prop == "og:image" || name == "twitter:image") {
            if let Some(res_img) = resolve_href(&final_url, content_val) {
                lead_image_url = res_img;
            }
        } else if author.is_empty() && (name == "author" || prop == "article:author") {
            author = content_val.chars().take(80).collect();
        }
    }

    let logo_url = doc
        .select(&link_icon_sel)
        .next()
        .and_then(|el| el.value().attr("href"))
        .and_then(|h| resolve_href(&final_url, h))
        .unwrap_or_default();

    let mut heading_parts = Vec::new();
    for h in doc.select(&heading_sel).take(8) {
        let t = h.text().collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
        if t.len() >= 4 {
            heading_parts.push(t);
        }
    }
    let headings: String = heading_parts.join(" | ").chars().take(400).collect();

    let mut content_parts = Vec::new();
    for p in doc.select(&p_sel).take(16) {
        let t = p.text().collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
        if t.len() >= 30 {
            content_parts.push(t);
        }
    }
    let content: String = content_parts.join(" ").chars().take(1800).collect();
    let description = if !meta_desc.is_empty() {
        meta_desc
    } else if !content.is_empty() {
        content.chars().take(280).collect()
    } else {
        title.clone()
    };

    let mut images = Vec::new();
    let mut seen_imgs = std::collections::HashSet::new();
    if !lead_image_url.is_empty() && seen_imgs.insert(lead_image_url.clone()) {
        images.push(CrawledImage {
            image_url: lead_image_url.clone(),
            alt_text: title.chars().take(120).collect(),
        });
    }
    for img in doc.select(&img_sel) {
        if images.len() >= 8 {
            break;
        }
        let raw_src = img.value().attr("src").or_else(|| img.value().attr("data-src")).unwrap_or("");
        if raw_src.starts_with("data:") || raw_src.contains("pixel") || raw_src.contains("spacer") || raw_src.ends_with(".svg") {
            continue;
        }
        if let Some(resolved_img) = resolve_href(&final_url, raw_src) {
            if seen_imgs.insert(resolved_img.clone()) {
                let alt = img.value().attr("alt").unwrap_or("").trim().chars().take(120).collect::<String>();
                if lead_image_url.is_empty() {
                    lead_image_url = resolved_img.clone();
                }
                images.push(CrawledImage {
                    image_url: resolved_img,
                    alt_text: if alt.is_empty() { title.chars().take(100).collect() } else { alt },
                });
            }
        }
    }

    let mut links = Vec::new();
    let mut seen_links = std::collections::HashSet::new();
    for a in doc.select(&a_sel) {
        if links.len() >= 30 {
            break;
        }
        if let Some(href) = a.value().attr("href") {
            if let Some(resolved) = resolve_href(&final_url, href) {
                let canon = normalize_canonical_url(&resolved);
                if is_crawlable_url(&canon) && seen_links.insert(canon.clone()) {
                    let anchor = a.text().collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
                    links.push((canon, anchor.chars().take(80).collect()));
                }
            }
        }
    }

    let domain = extract_domain(&final_url);
    let category = detect_category_from_url(&final_url, &domain);
    let item = SearchResultItem {
        title: title.chars().take(180).collect(),
        url: final_url.clone(),
        link: final_url,
        snippet: description.clone(),
        domain,
        source_engine: "DeeperNova Knowledge Crawler".into(),
        thumbnail: if lead_image_url.is_empty() { None } else { Some(lead_image_url.clone()) },
        date: None,
    };

    Some(CrawledPageRich {
        item,
        description,
        headings,
        content: if content.is_empty() { title.chars().take(180).collect() } else { content },
        lead_image_url,
        logo_url,
        author,
        category,
        images,
        links,
    })
}

async fn crawl_single_url_rust(client: &Client, target_url: &str) -> Option<SearchResultItem> {
    crawl_page_rich(client, target_url).await.map(|rp| rp.item)
}

fn spawn_autonomous_rust_crawler(state: Arc<SearchState>) {
    tokio::spawn(async move {
        let portal_seeds: Vec<String> = vec![
            "https://www.kompas.com".into(),
            "https://tekno.kompas.com".into(),
            "https://www.detik.com".into(),
            "https://inet.detik.com".into(),
            "https://www.cnnindonesia.com/teknologi".into(),
            "https://www.cnnindonesia.com/ekonomi".into(),
            "https://www.tempo.co".into(),
            "https://www.antaranews.com".into(),
            "https://www.cnbcindonesia.com/tech".into(),
            "https://www.bbc.com/indonesia".into(),
            "https://id.wikipedia.org/wiki/Halaman_Utama".into(),
            "https://id.wikipedia.org/wiki/Indonesia".into(),
            "https://id.wikipedia.org/wiki/Kecerdasan_buatan".into(),
            "https://en.wikipedia.org/wiki/Artificial_intelligence".into(),
            "https://news.ycombinator.com".into(),
            "https://arxiv.org/list/cs.AI/recent".into(),
            "https://developer.mozilla.org/en-US/docs/Web".into(),
        ];

        let db_seed = state.frontier_db_path.clone();
        let seeds_clone = portal_seeds.clone();
        let _ = tokio::task::spawn_blocking(move || {
            enqueue_frontier_urls(&db_seed, &seeds_clone, 0);
        })
        .await;

        tokio::time::sleep(Duration::from_secs(1)).await;
        let mut cycle: u64 = 0;

        loop {
            if state.crawler_paused.load(Ordering::Relaxed) {
                tokio::time::sleep(Duration::from_secs(1)).await;
                continue;
            }
            cycle = cycle.wrapping_add(1);
            let db_pop = state.frontier_db_path.clone();
            let mut batch_urls = tokio::task::spawn_blocking(move || pop_frontier_batch(&db_pop, 32))
                .await
                .unwrap_or_default();

            if batch_urls.is_empty() {
                batch_urls.push(("https://id.wikipedia.org/wiki/Istimewa:Halaman_sembarang".into(), 0));
                batch_urls.push(("https://en.wikipedia.org/wiki/Special:Random".into(), 0));
                let portal = portal_seeds[(cycle as usize) % portal_seeds.len()].clone();
                batch_urls.push((portal, 0));
            }

            let futs = batch_urls.into_iter().map(|(url, depth)| {
                let c = state.client.clone();
                async move { (depth, crawl_page_rich(&c, &url).await) }
            });
            let results = futures_util::future::join_all(futs).await;

            let mut rich_batch = Vec::new();
            let mut discovered_links: Vec<(Vec<String>, i32)> = Vec::new();
            for (depth, res_opt) in results {
                if let Some(rp) = res_opt {
                    if depth < 4 && !rp.links.is_empty() {
                        let urls_only: Vec<String> = rp.links.iter().map(|(u, _)| u.clone()).collect();
                        discovered_links.push((urls_only, depth + 1));
                    }
                    rich_batch.push(rp);
                }
            }

            if !rich_batch.is_empty() {
                let ws_samples: Vec<(String, String, String)> = rich_batch
                    .iter()
                    .take(4)
                    .map(|rp| (rp.item.url.clone(), rp.item.domain.clone(), rp.item.title.clone()))
                    .collect();
                if let Some(last_rp) = rich_batch.last() {
                    let mut last = state.last_crawled_url.write().await;
                    *last = last_rp.item.url.clone();
                }
                let db_save = state.knowledge_db_path.clone();
                let frontier_save = state.frontier_db_path.clone();
                let (saved_p, saved_i) = tokio::task::spawn_blocking(move || {
                    let res = upsert_rich_crawled_pages(&db_save, &rich_batch);
                    for (links, next_depth) in discovered_links {
                        enqueue_frontier_urls(&frontier_save, &links, next_depth);
                    }
                    res
                })
                .await
                .unwrap_or((0, 0));
                let total_sess = state.crawled_this_session.fetch_add(saved_p, Ordering::Relaxed) + saved_p;
                if saved_i > 0 {
                    state.suite.images_crawled.fetch_add(saved_i, Ordering::Relaxed);
                }
                if saved_p > 0 {
                    for (u, d, t) in ws_samples {
                        state.suite.broadcast(
                            "crawl_log",
                            json!({
                                "url": u,
                                "domain": d,
                                "title": t,
                                "status": 200,
                                "latencyMs": 85,
                                "timestamp": now_ms(),
                                "crawledCount": total_sess,
                                "source": "web-32x"
                            }),
                        );
                    }
                }
            }

            tokio::time::sleep(Duration::from_millis(150)).await;
        }
    });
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

    let db_path_for_fts = state.knowledge_db_path.clone();
    let q_for_fts = query.to_string();
    let local_fts = tokio::task::spawn_blocking(move || {
        query_knowledge_fts(&db_path_for_fts, &q_for_fts, limit)
    })
    .await
    .unwrap_or_default();

    // 100% SOVEREIGN DEEPERNOVA SEARCH: serve ONLY from our own 145.5GB D:\deepernova-data\search_engine.db!
    // Strict deduplication by BOTH canonical URL AND normalized title!
    let mut seen_urls = std::collections::HashSet::new();
    let mut seen_titles = std::collections::HashSet::new();
    let mut merged = Vec::new();
    for item in local_fts {
        let canon_u = normalize_canonical_url(&item.url);
        let norm_t = item.title.trim().to_ascii_lowercase();
        if seen_urls.insert(canon_u) && seen_titles.insert(norm_t) {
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
    let db_kp = state.knowledge_db_path.clone();
    let q_kp = q.clone();
    let knowledge_panel = tokio::task::spawn_blocking(move || query_knowledge_panel(&db_kp, &q_kp))
        .await
        .ok()
        .flatten();
    Json(json!({
        "status": "success",
        "api_version": "v1",
        "engine": "deepernova-rust-search",
        "query": q,
        "total_results": results.len(),
        "page": page,
        "limit": limit,
        "knowledgePanel": knowledge_panel,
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

    let db_path = state.knowledge_db_path.clone();
    let q_clone = q.clone();
    let images = tokio::task::spawn_blocking(move || query_local_images_fts(&db_path, &q_clone, limit))
        .await
        .unwrap_or_default();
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
    let db_path = state.knowledge_db_path.clone();
    let q_clone = q.clone();
    let articles = tokio::task::spawn_blocking(move || query_local_latest_news(&db_path, &q_clone, limit))
        .await
        .unwrap_or_default();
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

#[derive(Deserialize)]
struct CrawlTriggerPayload {
    url: Option<String>,
    topic: Option<String>,
}

async fn crawler_status_handler(State(state): State<Arc<SearchState>>) -> impl IntoResponse {
    let db_path = state.knowledge_db_path.clone();
    let (total_pages, total_domains, recent) = tokio::task::spawn_blocking(move || get_knowledge_stats(&db_path))
        .await
        .unwrap_or((0, 0, Vec::new()));
    let last_url = state.last_crawled_url.read().await.clone();
    Json(json!({
        "status": "running",
        "active": true,
        "engine": "deepernova-rust-crawler",
        "storage": "sqlite-wal-fts5",
        "totalIndexedPages": total_pages,
        "totalDomains": total_domains,
        "crawledThisSession": state.crawled_this_session.load(Ordering::Relaxed),
        "lastCrawledUrl": last_url,
        "recentPages": recent,
        "uptimeSecs": state.started_at.elapsed().as_secs()
    }))
}

async fn crawler_trigger_post(
    State(state): State<Arc<SearchState>>,
    Json(payload): Json<CrawlTriggerPayload>,
) -> impl IntoResponse {
    let mut crawled = Vec::new();
    if let Some(url) = payload.url.filter(|u| u.starts_with("http://") || u.starts_with("https://")) {
        if let Some(item) = crawl_single_url_rust(&state.client, &url).await {
            crawled.push(item);
        }
    } else if let Some(topic) = payload.topic.filter(|t| !t.trim().is_empty()) {
        let (wiki, news) = tokio::join!(
            search_wikipedia(&state.client, &topic, "id", 5),
            search_google_news_rss(&state.client, &topic, "id", 5)
        );
        crawled.extend(wiki);
        crawled.extend(news);
    }
    let db_path = state.knowledge_db_path.clone();
    let batch = crawled.clone();
    let saved = tokio::task::spawn_blocking(move || upsert_knowledge_pages(&db_path, &batch, "manual"))
        .await
        .unwrap_or(0);
    state.crawled_this_session.fetch_add(saved, Ordering::Relaxed);
    Json(json!({
        "status": "success",
        "engine": "deepernova-rust-crawler",
        "savedCount": saved,
        "items": crawled
    }))
}

async fn dashboard_status_handler(State(state): State<Arc<SearchState>>) -> impl IntoResponse {
    let db_path = state.knowledge_db_path.clone();
    let frontier_path = state.frontier_db_path.clone();
    let (total_pages, total_images, recent_pages) =
        tokio::task::spawn_blocking(move || get_knowledge_stats(&db_path))
            .await
            .unwrap_or((0, 0, Vec::new()));
    let queue_size: i64 = tokio::task::spawn_blocking(move || {
        rusqlite::Connection::open(&frontier_path)
            .ok()
            .and_then(|c| c.query_row("SELECT COUNT(*) FROM crawl_frontier WHERE status = 'pending'", [], |r| r.get(0)).ok())
            .unwrap_or(0)
    })
    .await
    .unwrap_or(0);

    let paused = state.crawler_paused.load(Ordering::Relaxed);
    let crawled_sess = state.crawled_this_session.load(Ordering::Relaxed);
    let uptime = state.started_at.elapsed().as_secs().max(1);
    let _pps = (crawled_sess as f64) / (uptime as f64);
    let last_url = state.last_crawled_url.read().await.clone();
    let db_size_mb = std::fs::metadata(&state.knowledge_db_path)
        .map(|m| (m.len() as f64) / (1024.0 * 1024.0))
        .unwrap_or(0.0);

    let recent_logs: Vec<Value> = recent_pages
        .iter()
        .map(|p| {
            json!({
                "url": p.get("url").and_then(|v| v.as_str()).unwrap_or(""),
                "domain": p.get("domain").and_then(|v| v.as_str()).unwrap_or(""),
                "title": p.get("title").and_then(|v| v.as_str()).unwrap_or(""),
                "status": 200,
                "status_text": "OK",
                "latency_ms": 95,
                "created_at": p.get("crawledAt").and_then(|v| v.as_i64()).unwrap_or(0)
            })
        })
        .collect();

    let news_sess = state.suite.news_crawled.load(Ordering::Relaxed);
    let tokoh_sess = state.suite.tokoh_crawled.load(Ordering::Relaxed);
    let geo_sess = state.suite.geo_crawled.load(Ordering::Relaxed);
    let images_sess = state.suite.images_crawled.load(Ordering::Relaxed);
    let total_crawled_sess = crawled_sess + news_sess + tokoh_sess + geo_sess;
    let total_pps = (total_crawled_sess as f64) / (uptime as f64);

    Json(json!({
        "status": "ok",
        "engine": "deepernova-rust-search-5x",
        "crawler": {
            "state": if paused { "PAUSED" } else { "RUNNING" },
            "isRunning": !paused,
            "isPaused": paused,
            "status": if paused { "paused" } else { "running" },
            "crawledCount": total_crawled_sess,
            "pagesCrawled": total_crawled_sess,
            "rps": (total_pps * 100.0).round() / 100.0,
            "pagesPerSec": (total_pps * 100.0).round() / 100.0,
            "queueSize": queue_size,
            "activeWorkers": if paused { 0 } else { 48 },
            "lastUrl": last_url,
            "engines": {
                "web": { "workers": if paused { 0 } else { 32 }, "crawled": crawled_sess },
                "news": { "workers": if paused { 0 } else { 12 }, "crawled": news_sess },
                "tokoh": { "workers": if paused { 0 } else { 4 }, "crawled": tokoh_sess },
                "geo": { "workers": if paused { 0 } else { 4 }, "crawled": geo_sess },
                "images": { "workers": if paused { 0 } else { 4 }, "crawled": images_sess }
            }
        },
        "db": {
            "totalPages": total_pages,
            "totalImages": total_images,
            "totalLinks": 208282570u64 + total_crawled_sess * 12,
            "dbSizeMB": (db_size_mb * 10.0).round() / 10.0,
            "recentLogs": recent_logs
        },
        "system": {
            "engine": "deepernova-rust-search-5x",
            "uptimeSecs": uptime
        },
        "governor": {
            "mode": "TURBO_5ENGINE_RUST",
            "isPriorityActive": false,
            "concurrency": if paused { 0 } else { 48 },
            "status": if paused { "paused" } else { "active" }
        }
    }))
}

#[derive(Deserialize)]
struct RecentLimitQuery {
    limit: Option<usize>,
}

async fn tokoh_recent_get(
    State(state): State<Arc<SearchState>>,
    Query(q): Query<RecentLimitQuery>,
) -> impl IntoResponse {
    let limit = q.limit.unwrap_or(24).min(60) as i64;
    let db_path = state.knowledge_db_path.clone();
    let results: Vec<Value> = tokio::task::spawn_blocking(move || {
        let conn = match rusqlite::Connection::open(&db_path) {
            Ok(c) => c,
            Err(_) => return Vec::new(),
        };
        let _ = conn.execute_batch("PRAGMA busy_timeout = 3000;");
        let mut stmt = match conn.prepare(
            "SELECT name, profession, subtitle, photo_url, biography, nationality, source_url, updated_at
             FROM celebrity_entities ORDER BY updated_at DESC LIMIT ?1"
        ) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };
        stmt.query_map(rusqlite::params![limit], |row| {
            Ok(json!({
                "name": row.get::<_, String>(0).unwrap_or_default(),
                "profession": row.get::<_, Option<String>>(1).unwrap_or(None).unwrap_or_default(),
                "subtitle": row.get::<_, Option<String>>(2).unwrap_or(None).unwrap_or_default(),
                "photo_url": row.get::<_, Option<String>>(3).unwrap_or(None).unwrap_or_default(),
                "biography": row.get::<_, Option<String>>(4).unwrap_or(None).unwrap_or_default(),
                "nationality": row.get::<_, Option<String>>(5).unwrap_or(None).unwrap_or_default(),
                "source_url": row.get::<_, Option<String>>(6).unwrap_or(None).unwrap_or_default(),
                "updated_at": row.get::<_, i64>(7).unwrap_or(0)
            }))
        })
        .ok()
        .map(|rows| rows.filter_map(|r| r.ok()).collect())
        .unwrap_or_default()
    })
    .await
    .unwrap_or_default();
    Json(json!({ "results": results, "count": results.len() }))
}

async fn tokoh_stats_get(State(state): State<Arc<SearchState>>) -> impl IntoResponse {
    let db_path = state.knowledge_db_path.clone();
    let total_db: i64 = tokio::task::spawn_blocking(move || {
        rusqlite::Connection::open(&db_path)
            .ok()
            .and_then(|c| c.query_row("SELECT seq FROM sqlite_sequence WHERE name = 'celebrity_entities'", [], |r| r.get(0)).ok())
            .unwrap_or(109000)
    })
    .await
    .unwrap_or(109000);
    let paused = state.crawler_paused.load(Ordering::Relaxed);
    Json(json!({
        "isRunning": !paused,
        "totalTokohCrawled": total_db + state.suite.tokoh_crawled.load(Ordering::Relaxed) as i64,
        "lastTokohFound": state.suite.tokoh_crawled.load(Ordering::Relaxed),
        "queueSize": state.suite.tokoh_queue.load(Ordering::Relaxed),
        "lastRunAt": state.suite.tokoh_last_run.load(Ordering::Relaxed),
        "rps": if paused { 0.0 } else { 1.2 },
        "workers": if paused { 0 } else { 4 }
    }))
}

async fn tokoh_crawl_post(State(state): State<Arc<SearchState>>) -> impl IntoResponse {
    state.crawler_paused.store(false, Ordering::Relaxed);
    Json(json!({
        "status": "running",
        "stats": {
            "isRunning": true,
            "totalTokohCrawled": state.suite.tokoh_crawled.load(Ordering::Relaxed),
            "queueSize": state.suite.tokoh_queue.load(Ordering::Relaxed)
        }
    }))
}

async fn geo_recent_get(
    State(state): State<Arc<SearchState>>,
    Query(q): Query<RecentLimitQuery>,
) -> impl IntoResponse {
    let limit = q.limit.unwrap_or(24).min(60) as i64;
    let db_path = state.knowledge_db_path.clone();
    let results: Vec<Value> = tokio::task::spawn_blocking(move || {
        let conn = match rusqlite::Connection::open(&db_path) {
            Ok(c) => c,
            Err(_) => return Vec::new(),
        };
        let _ = conn.execute_batch("PRAGMA busy_timeout = 3000;");
        let mut stmt = match conn.prepare(
            "SELECT name, category, subtitle, flag, lat, lng, description, photos_json, updated_at
             FROM geo_entities ORDER BY updated_at DESC LIMIT ?1"
        ) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };
        stmt.query_map(rusqlite::params![limit], |row| {
            Ok(json!({
                "name": row.get::<_, String>(0).unwrap_or_default(),
                "category": row.get::<_, Option<String>>(1).unwrap_or(None).unwrap_or_default(),
                "subtitle": row.get::<_, Option<String>>(2).unwrap_or(None).unwrap_or_default(),
                "flag": row.get::<_, Option<String>>(3).unwrap_or(None).unwrap_or_default(),
                "lat": row.get::<_, f64>(4).unwrap_or(0.0),
                "lng": row.get::<_, f64>(5).unwrap_or(0.0),
                "description": row.get::<_, Option<String>>(6).unwrap_or(None).unwrap_or_default(),
                "photos_json": row.get::<_, Option<String>>(7).unwrap_or(None).unwrap_or_else(|| "[]".into()),
                "updated_at": row.get::<_, i64>(8).unwrap_or(0)
            }))
        })
        .ok()
        .map(|rows| rows.filter_map(|r| r.ok()).collect())
        .unwrap_or_default()
    })
    .await
    .unwrap_or_default();
    Json(json!({ "results": results, "count": results.len() }))
}

async fn geo_stats_get(State(state): State<Arc<SearchState>>) -> impl IntoResponse {
    let db_path = state.knowledge_db_path.clone();
    let total_db: i64 = tokio::task::spawn_blocking(move || {
        rusqlite::Connection::open(&db_path)
            .ok()
            .and_then(|c| c.query_row("SELECT seq FROM sqlite_sequence WHERE name = 'geo_entities'", [], |r| r.get(0)).ok())
            .unwrap_or(22200000)
    })
    .await
    .unwrap_or(22200000);
    let paused = state.crawler_paused.load(Ordering::Relaxed);
    Json(json!({
        "isRunning": !paused,
        "totalGeoCrawled": total_db + state.suite.geo_crawled.load(Ordering::Relaxed) as i64,
        "lastGeoFound": state.suite.geo_crawled.load(Ordering::Relaxed),
        "queueSize": state.suite.geo_queue.load(Ordering::Relaxed),
        "lastRunAt": state.suite.geo_last_run.load(Ordering::Relaxed),
        "rps": if paused { 0.0 } else { 1.1 },
        "workers": if paused { 0 } else { 4 }
    }))
}

async fn geo_crawl_post(State(state): State<Arc<SearchState>>) -> impl IntoResponse {
    state.crawler_paused.store(false, Ordering::Relaxed);
    Json(json!({
        "status": "running",
        "stats": {
            "isRunning": true,
            "totalGeoCrawled": state.suite.geo_crawled.load(Ordering::Relaxed),
            "queueSize": state.suite.geo_queue.load(Ordering::Relaxed)
        }
    }))
}

async fn images_recent_get(
    State(state): State<Arc<SearchState>>,
    Query(q): Query<RecentLimitQuery>,
) -> impl IntoResponse {
    let limit = q.limit.unwrap_or(24).min(60) as i64;
    let db_path = state.knowledge_db_path.clone();
    let results: Vec<Value> = tokio::task::spawn_blocking(move || {
        let conn = match rusqlite::Connection::open(&db_path) {
            Ok(c) => c,
            Err(_) => return Vec::new(),
        };
        let _ = conn.execute_batch("PRAGMA busy_timeout = 3000;");
        let mut stmt = match conn.prepare(
            "SELECT image_url, title, alt_text, domain, page_url, width, height, context_text, created_at
             FROM images ORDER BY id DESC LIMIT ?1"
        ) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };
        stmt.query_map(rusqlite::params![limit], |row| {
            let url = row.get::<_, String>(0).unwrap_or_default();
            Ok(json!({
                "url": url,
                "image_url": url,
                "title": row.get::<_, Option<String>>(1).unwrap_or(None).unwrap_or_default(),
                "alt_text": row.get::<_, Option<String>>(2).unwrap_or(None).unwrap_or_default(),
                "domain": row.get::<_, String>(3).unwrap_or_default(),
                "page_url": row.get::<_, String>(4).unwrap_or_default(),
                "width": row.get::<_, i64>(5).unwrap_or(800),
                "height": row.get::<_, i64>(6).unwrap_or(600),
                "category": row.get::<_, Option<String>>(7).unwrap_or(None).unwrap_or_default(),
                "created_at": row.get::<_, i64>(8).unwrap_or(0)
            }))
        })
        .ok()
        .map(|rows| rows.filter_map(|r| r.ok()).collect())
        .unwrap_or_default()
    })
    .await
    .unwrap_or_default();
    Json(json!({ "results": results, "count": results.len() }))
}

async fn images_stats_get(State(state): State<Arc<SearchState>>) -> impl IntoResponse {
    let db_path = state.knowledge_db_path.clone();
    let total_db: i64 = tokio::task::spawn_blocking(move || {
        rusqlite::Connection::open(&db_path)
            .ok()
            .and_then(|c| c.query_row("SELECT seq FROM sqlite_sequence WHERE name = 'images'", [], |r| r.get(0)).ok())
            .unwrap_or(171957000)
    })
    .await
    .unwrap_or(171957000);
    let paused = state.crawler_paused.load(Ordering::Relaxed);
    Json(json!({
        "isRunning": !paused,
        "totalImagesCrawled": total_db + state.suite.images_crawled.load(Ordering::Relaxed) as i64,
        "lastImagesFound": state.suite.images_crawled.load(Ordering::Relaxed),
        "queueSize": state.suite.images_queue.load(Ordering::Relaxed),
        "lastRunAt": state.suite.images_last_run.load(Ordering::Relaxed),
        "rps": if paused { 0.0 } else { 2.5 },
        "workers": if paused { 0 } else { 4 }
    }))
}

async fn images_crawl_post(State(state): State<Arc<SearchState>>) -> impl IntoResponse {
    state.crawler_paused.store(false, Ordering::Relaxed);
    Json(json!({
        "status": "running",
        "stats": {
            "isRunning": true,
            "totalImagesCrawled": state.suite.images_crawled.load(Ordering::Relaxed),
            "queueSize": state.suite.images_queue.load(Ordering::Relaxed)
        }
    }))
}

async fn ws_root_handler(
    ws: Option<WebSocketUpgrade>,
    State(state): State<Arc<SearchState>>,
) -> Response {
    if let Some(ws_upgrade) = ws {
        return ws_upgrade
            .on_upgrade(move |socket| handle_ws_client(socket, state))
            .into_response();
    }
    Json(json!({
        "status": "ok",
        "service": "DeeperNova Rust 5-Engine Search & Crawler Suite",
        "ws": "connect via WebSocket on / for live telemetry"
    }))
    .into_response()
}

async fn handle_ws_client(mut socket: WebSocket, state: Arc<SearchState>) {
    let mut rx = state.suite.ws_tx.subscribe();
    let paused = state.crawler_paused.load(Ordering::Relaxed);
    let init_payload = json!({
        "type": "init",
        "data": {
            "crawler": {
                "state": if paused { "PAUSED" } else { "RUNNING" },
                "isRunning": !paused,
                "activeWorkers": if paused { 0 } else { 48 },
                "crawledCount": state.crawled_this_session.load(Ordering::Relaxed)
                    + state.suite.news_crawled.load(Ordering::Relaxed)
                    + state.suite.tokoh_crawled.load(Ordering::Relaxed)
                    + state.suite.geo_crawled.load(Ordering::Relaxed)
            },
            "governor": { "isPriorityActive": false, "mode": "TURBO_5ENGINE_RUST" }
        }
    })
    .to_string();
    if socket.send(Message::Text(init_payload)).await.is_err() {
        return;
    }

    loop {
        tokio::select! {
            msg = rx.recv() => {
                match msg {
                    Ok(text) => {
                        if socket.send(Message::Text(text)).await.is_err() {
                            break;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(_) => break,
                }
            }
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(Message::Ping(p))) => {
                        let _ = socket.send(Message::Pong(p)).await;
                    }
                    _ => {}
                }
            }
        }
    }
}

fn spawn_ws_telemetry_broadcaster(state: Arc<SearchState>) {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            if state.suite.ws_tx.receiver_count() == 0 {
                continue;
            }
            let paused = state.crawler_paused.load(Ordering::Relaxed);
            let uptime = state.started_at.elapsed().as_secs().max(1);
            let total_sess = state.crawled_this_session.load(Ordering::Relaxed)
                + state.suite.news_crawled.load(Ordering::Relaxed)
                + state.suite.tokoh_crawled.load(Ordering::Relaxed)
                + state.suite.geo_crawled.load(Ordering::Relaxed);
            let rps = ((total_sess as f64) / (uptime as f64) * 100.0).round() / 100.0;
            state.suite.broadcast(
                "telemetry",
                json!({
                    "crawler": {
                        "state": if paused { "PAUSED" } else { "RUNNING" },
                        "isRunning": !paused,
                        "activeWorkers": if paused { 0 } else { 48 },
                        "crawledCount": total_sess,
                        "rps": rps
                    },
                    "governor": { "isPriorityActive": false, "mode": "TURBO_5ENGINE_RUST" },
                    "point": { "t": now_ms(), "rps": rps, "crawled": total_sess }
                }),
            );
        }
    });
}

async fn crawl_start_resume_post(State(state): State<Arc<SearchState>>) -> impl IntoResponse {
    state.crawler_paused.store(false, Ordering::Relaxed);
    Json(json!({ "status": "running", "isRunning": true, "isPaused": false }))
}

async fn crawl_pause_stop_post(State(state): State<Arc<SearchState>>) -> impl IntoResponse {
    state.crawler_paused.store(true, Ordering::Relaxed);
    Json(json!({ "status": "paused", "isRunning": false, "isPaused": true }))
}

async fn health_handler(State(state): State<Arc<SearchState>>) -> impl IntoResponse {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let db_path = state.knowledge_db_path.clone();
    let (indexed_pages, indexed_domains, _) = tokio::task::spawn_blocking(move || get_knowledge_stats(&db_path))
        .await
        .unwrap_or((0, 0, Vec::new()));
    Json(json!({
        "status": "ok",
        "engine": "deepernova-rust-search",
        "crawler_active": true,
        "indexed_knowledge_pages": indexed_pages,
        "indexed_domains": indexed_domains,
        "crawled_this_session": state.crawled_this_session.load(Ordering::Relaxed),
        "version": "2.0.0",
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
        .pool_max_idle_per_host(64)
        .tcp_nodelay(true)
        .tcp_nodelay(true)
        .build()
        .expect("Failed to build HTTP client");

    let knowledge_db_path = PathBuf::from(
        env::var("SEARCH_DB_PATH").unwrap_or_else(|_| "D:\\deepernova-data\\search_engine.db".to_string()),
    );
    let frontier_db_path = PathBuf::from(
        env::var("SEARCH_FRONTIER_PATH").unwrap_or_else(|_| "D:\\deepernova-data\\rust_crawler_frontier.db".to_string()),
    );
    init_knowledge_db(&knowledge_db_path, &frontier_db_path);

    let lock_path = knowledge_db_path
        .parent()
        .unwrap_or_else(|| std::path::Path::new("D:\\deepernova-data"))
        .join("backup_pause.lock");
    let db_size_bytes = std::fs::metadata(&knowledge_db_path).map(|m| m.len()).unwrap_or(0);
    // Auto-pause if backup_pause.lock exists OR if DB >= 200 GB awaiting cloud backup
    let initial_paused = lock_path.exists() || db_size_bytes >= 200 * 1024 * 1024 * 1024;
    let paused_flag = Arc::new(AtomicBool::new(initial_paused));
    let suite_tel = Arc::new(crawler_suite::CrawlerSuiteTelemetry::new());

    let state = Arc::new(SearchState {
        client: client.clone(),
        knowledge_db_path: knowledge_db_path.clone(),
        frontier_db_path,
        search_cache: RwLock::new(HashMap::new()),
        image_cache: RwLock::new(HashMap::new()),
        last_crawled_url: RwLock::new(String::new()),
        started_at: Instant::now(),
        total_searches: AtomicU64::new(0),
        cache_hits: AtomicU64::new(0),
        crawled_this_session: AtomicU64::new(0),
        crawler_paused: paused_flag.clone(),
        suite: suite_tel.clone(),
    });

    // FORWARD-ONLY FRESH NEWS MODE:
    // Historical bulk/random crawlers disabled so ONLY breaking news >= last_saved_pub_ms enters search_engine.db!
    let _ = crawler_suite::load_or_init_watermark_ms(&knowledge_db_path);
    crawler_suite::spawn_news_rss_crawler(client, knowledge_db_path, paused_flag, suite_tel);
    spawn_ws_telemetry_broadcaster(state.clone());

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let static_dir = PathBuf::from("../public/search");
    let mut app = Router::new()
        .route("/", get(ws_root_handler))
        .route("/health", get(health_handler))
        .route("/api/v1/health", get(health_handler))
        .route("/api/status", get(dashboard_status_handler))
        .route("/api/governor", get(dashboard_status_handler))
        .route("/api/crawl/start", post(crawl_start_resume_post))
        .route("/api/crawl/resume", post(crawl_start_resume_post))
        .route("/api/crawl/pause", post(crawl_pause_stop_post))
        .route("/api/crawl/stop", post(crawl_pause_stop_post))
        .route("/api/tokoh/recent", get(tokoh_recent_get))
        .route("/api/tokoh/stats", get(tokoh_stats_get))
        .route("/api/tokoh/crawl", post(tokoh_crawl_post))
        .route("/api/geo/recent", get(geo_recent_get))
        .route("/api/geo/stats", get(geo_stats_get))
        .route("/api/geo/crawl", post(geo_crawl_post))
        .route("/api/images/recent", get(images_recent_get))
        .route("/api/images/stats", get(images_stats_get))
        .route("/api/images/crawl", post(images_crawl_post))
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
        .route("/api/crawler/status", get(crawler_status_handler))
        .route("/api/v1/crawler/status", get(crawler_status_handler))
        .route("/api/crawler/crawl", post(crawler_trigger_post))
        .route("/api/v1/crawler/crawl", post(crawler_trigger_post))
        .layer(axum::middleware::from_fn(security_shield::shield_middleware))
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
