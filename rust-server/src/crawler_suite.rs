use reqwest::Client;
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc,
    },
    time::Duration,
};
use tokio::sync::broadcast;

use crate::{compute_content_hash, extract_domain, normalize_canonical_url, now_ms};

/// Shared telemetry & broadcast channel for the 5-Engine Rust Crawler Suite
pub struct CrawlerSuiteTelemetry {
    pub ws_tx: broadcast::Sender<String>,
    pub news_crawled: AtomicU64,
    pub tokoh_crawled: AtomicU64,
    pub geo_crawled: AtomicU64,
    pub images_crawled: AtomicU64,
    pub blocked_spam: AtomicU64,
    pub news_last_run: AtomicU64,
    pub tokoh_last_run: AtomicU64,
    pub geo_last_run: AtomicU64,
    pub images_last_run: AtomicU64,
    pub tokoh_queue: AtomicU64,
    pub geo_queue: AtomicU64,
    pub images_queue: AtomicU64,
}

impl CrawlerSuiteTelemetry {
    pub fn new() -> Self {
        let (ws_tx, _) = broadcast::channel(256);
        Self {
            ws_tx,
            news_crawled: AtomicU64::new(0),
            tokoh_crawled: AtomicU64::new(0),
            geo_crawled: AtomicU64::new(0),
            images_crawled: AtomicU64::new(0),
            blocked_spam: AtomicU64::new(0),
            news_last_run: AtomicU64::new(0),
            tokoh_last_run: AtomicU64::new(0),
            geo_last_run: AtomicU64::new(0),
            images_last_run: AtomicU64::new(0),
            tokoh_queue: AtomicU64::new(0),
            geo_queue: AtomicU64::new(0),
            images_queue: AtomicU64::new(0),
        }
    }

    pub fn broadcast(&self, msg_type: &str, data: Value) {
        if self.ws_tx.receiver_count() == 0 {
            return;
        }
        let payload = json!({ "type": msg_type, "data": data }).to_string();
        let _ = self.ws_tx.send(payload);
    }
}

// ============================================================================
// 🛡️ TRUST GATEKEEPER (Rust Port of trustGatekeeper.js)
// Zero-Tolerance Anti-Judol / Anti-Slot / Anti-Porno / Anti-Spam + Authority Scoring
// ============================================================================

const SPAM_KEYWORDS: &[&str] = &[
    // Indonesian Online Gambling, Slot & Togel
    "slot gacor", "slot88", "slot777", "slot138", "slot188", "slot303", "slot365", "slot388",
    "judi online", "situs judi", "bandar judi", "agen judi", "judi slot", "judi bola", "judol",
    "togel hongkong", "togel singapore", "togel sydney", "totomacau", "toto macau", "bandar togel",
    "live draw hk", "live draw sgp", "prediksi togel", "syair togel", "keluaran hk", "pengeluaran hk",
    "maxwin", "rtp slot", "bocoran slot", "scatter hitam", "mahjong ways", "gates of olympus",
    "starlight princess", "sweet bonanza", "depo pulsa", "deposit pulsa", "slot deposit qris",
    "slot deposit dana", "link alternatif slot", "pola gacor", "anti rungkad", "freebet",
    "sbobet", "poker88", "dominoqq", "bandarq", "kasino online", "casino online", "dewaslot",
    "mposlot", "asiktoto", "olxtoto", "indotogel", "situs toto", "dewanaga", "rokokbet",
    // Adult & Pornography
    "bokep", "ngentot", "colmek", "open bo", "vcs bugil", "video porno", "film porno",
    "situs porno", "nonton bokep", "pornhub", "xvideos", "xnxx", "xhamster", "brazzers",
    "redtube", "youporn", "chaturbate", "stripchat", "onlyfans-leak", "hentai-haven", "rule34",
    // Fraud / Malware
    "crypto-drainer", "pinjol-ilegal", "saldo-dana-gratis-penipuan", "free-download-crack",
];

const JOURNALISM_CRACKDOWN_TERMS: &[&str] = &[
    "polisi", "polri", "polda", "polres", "kapolri", "bareskrim", "tangkap", "ciduk",
    "ringkus", "gerebek", "bongkar", "tersangka", "pelaku", "kominfo", "kemkominfo",
    "blokir", "berantas", "satgas", "operasi", "sidang", "vonis", "hukum", "penjara",
    "edukasi", "waspada", "korban", "kementerian", "komdigi",
];

const SUSPICIOUS_TLDS: &[&str] = &[
    ".xxx", ".porn", ".adult", ".sex", ".sexy", ".cam", ".gq", ".cf", ".tk", ".ml", ".loan",
    ".click", ".buzz",
];

const TIER_1_AUTHORITY_DOMAINS: &[&str] = &[
    "deepernova.com", "wikipedia.org", "wikimedia.org", "wikidata.org", "arxiv.org",
    "nature.com", "science.org", "nasa.gov", "who.int", "un.org", "worldbank.org",
    "britannica.com", "github.com", "stackoverflow.com", "developer.mozilla.org",
    "openai.com", "anthropic.com", "huggingface.co", "nvidia.com", "microsoft.com",
    "reuters.com", "apnews.com", "bbc.com", "bbc.co.uk", "nytimes.com", "theguardian.com",
    "dw.com", "france24.com", "aljazeera.com", "detik.com", "kompas.com", "antaranews.com",
    "tempo.co", "cnnindonesia.com", "cnbcindonesia.com", "liputan6.com", "republika.co.id",
    "kumparan.com", "sindonews.com", "okezone.com", "suara.com", "jawapos.com", "rri.co.id",
    "bmkg.go.id", "kominfo.go.id", "setkab.go.id", "bi.go.id", "bps.go.id", "brin.go.id",
];

pub fn is_spam_url_or_text(url: &str, title: &str, snippet: &str) -> bool {
    let lower_url = url.to_ascii_lowercase();
    let domain = extract_domain(&lower_url);

    // 1. Suspicious TLDs
    for tld in SUSPICIOUS_TLDS {
        if domain.ends_with(tld) {
            return true;
        }
    }

    // 2. Check normalized URL + title + snippet
    let combined = format!(
        "{} {} {}",
        lower_url.replace(['-', '_', '/', '.', '?', '=', '&'], " "),
        title.to_ascii_lowercase(),
        snippet.to_ascii_lowercase()
    );

    let mut matched_spam = false;
    for kw in SPAM_KEYWORDS {
        if combined.contains(kw) {
            matched_spam = true;
            break;
        }
    }
    if !matched_spam {
        return false;
    }

    // 3. Allow legitimate news reporting on gambling/crime crackdowns from reputable domains
    let (trust, verified) = domain_trust_score(&domain);
    if verified == 1 && trust >= 75.0 {
        for term in JOURNALISM_CRACKDOWN_TERMS {
            if combined.contains(term) {
                return false;
            }
        }
    }

    true
}

pub fn domain_trust_score(domain: &str) -> (f64, i32) {
    let d = domain.to_ascii_lowercase();
    if d.ends_with(".go.id") || d.ends_with(".ac.id") || d.ends_with(".edu") || d.ends_with(".gov") {
        return (96.0, 1);
    }
    for t1 in TIER_1_AUTHORITY_DOMAINS {
        if d == *t1 || d.ends_with(&format!(".{}", t1)) {
            return (95.0, 1);
        }
    }
    if d.ends_with(".or.id") || d.ends_with(".org") {
        return (78.0, 1);
    }
    (55.0, 0)
}

// ============================================================================
// 📰 ENGINE 2: BREAKING NEWS RSS CRAWLER (50+ Indonesian & Global Feeds)
// ============================================================================

const NEWS_RSS_FEEDS: &[&str] = &[
    // CNN & CNBC Indonesia
    "https://www.cnnindonesia.com/nasional/rss",
    "https://www.cnnindonesia.com/ekonomi/rss",
    "https://www.cnnindonesia.com/teknologi/rss",
    "https://www.cnnindonesia.com/internasional/rss",
    "https://www.cnnindonesia.com/olahraga/rss",
    "https://www.cnbcindonesia.com/news/rss",
    "https://www.cnbcindonesia.com/market/rss",
    "https://www.cnbcindonesia.com/tech/rss",
    // Antara News
    "https://www.antaranews.com/rss/terkini.xml",
    "https://www.antaranews.com/rss/top-news.xml",
    "https://www.antaranews.com/rss/nasional.xml",
    "https://www.antaranews.com/rss/ekonomi.xml",
    "https://www.antaranews.com/rss/tekno.xml",
    "https://www.antaranews.com/rss/olahraga.xml",
    "https://www.antaranews.com/rss/dunia.xml",
    // Tempo, Sindo, Okezone, Republika, Kumparan
    "https://rss.tempo.co/nasional",
    "https://rss.tempo.co/bisnis",
    "https://rss.tempo.co/tekno",
    "https://nasional.sindonews.com/rss",
    "https://ekbis.sindonews.com/rss",
    "https://tekno.sindonews.com/rss",
    "https://www.republika.co.id/rss",
    "https://kumparan.com/rss",
    // Liputan6, Merdeka, Suara, Jawa Pos, Pikiran Rakyat, RRI
    "https://feed.liputan6.com/rss/news",
    "https://feed.liputan6.com/rss/bisnis",
    "https://feed.liputan6.com/rss/tekno",
    "https://www.merdeka.com/feed",
    "https://www.suara.com/rss/news",
    "https://www.suara.com/rss/tekno",
    "https://www.jawapos.com/nasional/rss",
    "https://www.pikiran-rakyat.com/feed",
    "https://www.rri.co.id/rss/terkini",
    // Sports & Government
    "https://sport.detik.com/sepakbola/rss",
    "https://www.bola.net/feed/",
    "https://setkab.go.id/feed",
    // International (ID & EN)
    "https://feeds.bbci.co.uk/indonesia/rss.xml",
    "https://rss.dw.com/xml/rss-ind-all",
    "https://feeds.bbci.co.uk/news/world/rss.xml",
    "https://feeds.bbci.co.uk/news/technology/rss.xml",
    "https://www.aljazeera.com/xml/rss/all.xml",
    "https://www.theguardian.com/world/rss",
    "https://www.theguardian.com/technology/rss",
    "https://www.france24.com/en/rss",
    "https://techcrunch.com/feed/",
    "https://www.theverge.com/rss/index.xml",
    "https://feeds.arstechnica.com/arstechnica/index",
];

fn strip_cdata_and_html(raw: &str) -> String {
    let mut s = raw
        .trim()
        .trim_start_matches("<![CDATA[")
        .trim_end_matches("]]>")
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ");
    // Strip HTML tags quickly
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for ch in s.chars() {
        if ch == '<' {
            in_tag = true;
        } else if ch == '>' {
            in_tag = false;
            out.push(' ');
        } else if !in_tag {
            out.push(ch);
        }
    }
    s = out.split_whitespace().collect::<Vec<_>>().join(" ");
    s
}

fn extract_xml_tag(chunk: &str, tag: &str) -> String {
    let open = format!("<{}", tag);
    let close = format!("</{}>", tag);
    if let Some(start) = chunk.find(&open) {
        let after_open = &chunk[start + open.len()..];
        if let Some(gt) = after_open.find('>') {
            let content = &after_open[gt + 1..];
            if let Some(end) = content.find(&close) {
                return strip_cdata_and_html(&content[..end]);
            }
        }
    }
    String::new()
}

fn extract_rss_image(chunk: &str) -> Option<String> {
    for marker in ["url=\"http", "src=\"http", "url='http", "src='http"] {
        if let Some(pos) = chunk.find(marker) {
            let start = pos + marker.len() - 4;
            let quote = marker.as_bytes()[marker.len() - 5] as char;
            let rest = &chunk[start..];
            if let Some(end) = rest.find(quote) {
                let candidate = &rest[..end];
                let lower = candidate.to_ascii_lowercase();
                if lower.contains(".jpg")
                    || lower.contains(".jpeg")
                    || lower.contains(".png")
                    || lower.contains(".webp")
                    || lower.contains("image")
                    || lower.contains("img")
                    || lower.contains("akcdn")
                    || lower.contains("cdn")
                {
                    return Some(candidate.to_string());
                }
            }
        }
    }
    None
}

struct RssArticle {
    url: String,
    domain: String,
    title: String,
    description: String,
    image_url: Option<String>,
    trust_score: f64,
    is_verified: i32,
}

async fn fetch_rss_feed(client: &Client, feed_url: &str) -> Vec<RssArticle> {
    let resp = match client
        .get(feed_url)
        .timeout(Duration::from_secs(7))
        .header(
            reqwest::header::USER_AGENT,
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 DeeperNova-NewsBot/2.0",
        )
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => return Vec::new(),
    };
    let xml = match resp.text().await {
        Ok(t) => t,
        Err(_) => return Vec::new(),
    };

    let mut out = Vec::new();
    let delimiter = if xml.contains("<item>") || xml.contains("<item ") {
        "<item"
    } else {
        "<entry"
    };

    for block in xml.split(delimiter).skip(1).take(15) {
        let end = block
            .find("</item>")
            .or_else(|| block.find("</entry>"))
            .unwrap_or(block.len());
        let chunk = &block[..end];
        let title = extract_xml_tag(chunk, "title");
        let mut link = extract_xml_tag(chunk, "link");
        if link.is_empty() {
            if let Some(h) = chunk.find("href=\"http") {
                let rest = &chunk[h + 6..];
                if let Some(q) = rest.find('"') {
                    link = rest[..q].to_string();
                }
            }
        }
        if title.len() < 8 || !link.starts_with("http") {
            continue;
        }
        let desc = {
            let d = extract_xml_tag(chunk, "description");
            if d.is_empty() {
                extract_xml_tag(chunk, "summary")
            } else {
                d
            }
        };
        let canon = normalize_canonical_url(&link);
        if is_spam_url_or_text(&canon, &title, &desc) {
            continue;
        }
        let domain = extract_domain(&canon);
        let (trust_score, is_verified) = domain_trust_score(&domain);
        let image_url = extract_rss_image(chunk);
        out.push(RssArticle {
            url: canon,
            domain,
            title: title.chars().take(240).collect(),
            description: desc.chars().take(400).collect(),
            image_url,
            trust_score,
            is_verified,
        });
    }
    out
}

pub fn spawn_news_rss_crawler(
    client: Client,
    db_path: PathBuf,
    paused: Arc<AtomicBool>,
    telemetry: Arc<CrawlerSuiteTelemetry>,
) {
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(2)).await;
        let mut feed_offset: usize = 0;

        loop {
            if paused.load(Ordering::Relaxed) {
                tokio::time::sleep(Duration::from_secs(2)).await;
                continue;
            }

            let batch_size = 12;
            let mut batch_feeds = Vec::with_capacity(batch_size);
            for i in 0..batch_size {
                batch_feeds.push(NEWS_RSS_FEEDS[(feed_offset + i) % NEWS_RSS_FEEDS.len()]);
            }
            feed_offset = (feed_offset + batch_size) % NEWS_RSS_FEEDS.len();

            let futs = batch_feeds.into_iter().map(|u| {
                let c = client.clone();
                async move { fetch_rss_feed(&c, u).await }
            });
            let feed_results = futures_util::future::join_all(futs).await;
            let articles: Vec<RssArticle> = feed_results.into_iter().flatten().collect();

            if !articles.is_empty() {
                let db_save = db_path.clone();
                let tel = telemetry.clone();
                let saved_info: Vec<(String, String, String)> = tokio::task::spawn_blocking(move || {
                    let mut inserted_logs = Vec::new();
                    let conn = match rusqlite::Connection::open(&db_save) {
                        Ok(c) => c,
                        Err(_) => return inserted_logs,
                    };
                    let _ = conn.execute_batch("PRAGMA busy_timeout = 5000; PRAGMA cache_size = -8000;");
                    let now = now_ms();
                    let mut p_stmt = match conn.prepare(
                        "INSERT OR IGNORE INTO pages (
                            url, domain, title, description, headings, content,
                            lang, word_count, content_hash, status_code, latency_ms,
                            pagerank, crawled_at, published_at, lead_image_url,
                            trust_score, category, reading_time_min, schema_type, is_verified_trust
                        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'id', ?7, ?8, 200, 65, 2.5, ?9, ?9, ?10, ?11, 'news', 2, 'NewsArticle', ?12)"
                    ) {
                        Ok(s) => s,
                        Err(_) => return inserted_logs,
                    };
                    let mut fts_stmt = conn.prepare(
                        "INSERT INTO fts_pages (rowid, title, description, headings, content, domain) VALUES (?1, ?2, ?3, ?4, ?5, ?6)"
                    ).ok();
                    let mut img_stmt = conn.prepare(
                        "INSERT OR IGNORE INTO images (page_id, page_url, domain, image_url, alt_text, title, context_text, is_logo, width, height, created_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, 800, 450, ?8)"
                    ).ok();
                    let mut fts_img_stmt = conn.prepare(
                        "INSERT INTO fts_images (rowid, alt_text, title, context_text, domain) VALUES (?1, ?2, ?3, ?4, ?5)"
                    ).ok();

                    for art in &articles {
                        let chash = compute_content_hash(&art.domain, &art.title, &art.description);
                        let dup: bool = conn
                            .query_row("SELECT 1 FROM pages WHERE content_hash = ?1 LIMIT 1", rusqlite::params![&chash], |_| Ok(true))
                            .unwrap_or(false);
                        if dup {
                            continue;
                        }
                        let wc = art.description.split_whitespace().count() as i64 + art.title.split_whitespace().count() as i64;
                        if let Ok(changed) = p_stmt.execute(rusqlite::params![
                            &art.url, &art.domain, &art.title, &art.description, &art.title, &art.description,
                            wc, &chash, now, &art.image_url, art.trust_score, art.is_verified
                        ]) {
                            if changed == 1 {
                                let rowid = conn.last_insert_rowid();
                                if let Some(ref mut fs) = fts_stmt {
                                    let _ = fs.execute(rusqlite::params![rowid, &art.title, &art.description, &art.title, &art.description, &art.domain]);
                                }
                                if let Some(ref img_u) = art.image_url {
                                    if let Some(ref mut ist) = img_stmt {
                                        if let Ok(ic) = ist.execute(rusqlite::params![
                                            rowid, &art.url, &art.domain, img_u, &art.title, &art.title, &art.description, now
                                        ]) {
                                            if ic == 1 {
                                                let i_rowid = conn.last_insert_rowid();
                                                if let Some(ref mut fis) = fts_img_stmt {
                                                    let _ = fis.execute(rusqlite::params![i_rowid, &art.title, &art.title, &art.description, &art.domain]);
                                                }
                                                tel.images_crawled.fetch_add(1, Ordering::Relaxed);
                                            }
                                        }
                                    }
                                }
                                inserted_logs.push((art.url.clone(), art.domain.clone(), art.title.clone()));
                            }
                        }
                    }
                    inserted_logs
                })
                .await
                .unwrap_or_default();

                let count = saved_info.len() as u64;
                telemetry.news_last_run.store(now_ms() as u64, Ordering::Relaxed);
                if count > 0 {
                    telemetry.news_crawled.fetch_add(count, Ordering::Relaxed);
                    for (url, domain, title) in saved_info.into_iter().take(5) {
                        telemetry.broadcast(
                            "crawl_log",
                            json!({
                                "url": url,
                                "domain": domain,
                                "title": format!("[NEWS] {}", title),
                                "status": 200,
                                "latencyMs": 65,
                                "timestamp": now_ms(),
                                "source": "news-rss"
                            }),
                        );
                    }
                }
            }

            tokio::time::sleep(Duration::from_secs(12)).await;
        }
    });
}

// ============================================================================
// 🌟 ENGINE 3: TOKOH & CELEBRITY CRAWLER (celebrity_entities)
// ============================================================================

const TOKOH_CATEGORIES: &[(&str, &str)] = &[
    ("id", "Kategori:Pahlawan_Nasional_Indonesia"),
    ("id", "Kategori:Presiden_Indonesia"),
    ("id", "Kategori:Wakil_Presiden_Indonesia"),
    ("id", "Kategori:Menteri_Indonesia"),
    ("id", "Kategori:Gubernur_di_Indonesia"),
    ("id", "Kategori:Pemeran_pria_Indonesia"),
    ("id", "Kategori:Pemeran_perempuan_Indonesia"),
    ("id", "Kategori:Penyanyi_Indonesia"),
    ("id", "Kategori:Musisi_Indonesia"),
    ("id", "Kategori:Pengusaha_Indonesia"),
    ("id", "Kategori:Sastrawan_Indonesia"),
    ("id", "Kategori:Ilmuwan_Indonesia"),
    ("id", "Kategori:Pemain_sepak_bola_Indonesia"),
    ("id", "Kategori:Pebulu_tangkis_Indonesia"),
    ("id", "Kategori:Sutradara_Indonesia"),
    ("id", "Kategori:Ulama_Indonesia"),
    ("en", "Category:Nobel_laureates"),
    ("en", "Category:Computer_scientists"),
    ("en", "Category:Artificial_intelligence_researchers"),
    ("en", "Category:Chief_executives"),
    ("en", "Category:Association_football_players"),
    ("en", "Category:Formula_One_drivers"),
];

fn known_tokoh_aliases(name_lower: &str) -> &'static str {
    match name_lower {
        "soekarno" => "Bung Karno, Putra Sang Fajar, Proklamator, Ir Soekarno",
        "mohammad hatta" => "Bung Hatta, Bapak Koperasi Indonesia, Proklamator",
        "b. j. habibie" | "bacharuddin jusuf habibie" => "Habibie, Eyang Habibie, Mr. Crack, Bapak Teknologi Indonesia",
        "abdurrahman wahid" => "Gus Dur, Bapak Pluralisme Indonesia",
        "joko widodo" => "Jokowi, Pak Jokowi",
        "prabowo subianto" => "Prabowo, Pak Prabowo, Jenderal Prabowo",
        "gibran rakabuming raka" => "Gibran, Wapres Gibran",
        "sri mulyani indrawati" => "Sri Mulyani, Menkeu Sri Mulyani",
        "ki hajar dewantara" => "Ki Hadjar Dewantara, Bapak Pendidikan Nasional",
        "raden ajeng kartini" => "R.A. Kartini, Ibu Kartini, Kartini",
        "jenderal soedirman" => "Panglima Besar Soedirman, Pak Dirman",
        "elon musk" => "Elon, CEO Tesla, SpaceX",
        "albert einstein" => "Einstein, Bapak Relativitas",
        "nikola tesla" => "Tesla, Master of Lightning",
        "cristiano ronaldo" => "CR7, Ronaldo",
        "lionel messi" => "La Pulga, Leo Messi",
        _ => "",
    }
}

async fn fetch_wiki_category_members(client: &Client, lang: &str, category: &str, limit: usize) -> Vec<String> {
    let url = format!(
        "https://{}.wikipedia.org/w/api.php?action=query&list=categorymembers&cmtitle={}&cmtype=page&cmlimit={}&format=json",
        lang,
        urlencoding::encode(category),
        limit
    );
    let resp = match client
        .get(&url)
        .timeout(Duration::from_secs(6))
        .header(reqwest::header::USER_AGENT, "DeeperNovaSearchRust/2.0 (https://www.deepernova.com)")
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => return Vec::new(),
    };
    let val: Value = match resp.json().await {
        Ok(v) => v,
        Err(_) => return Vec::new(),
    };
    val["query"]["categorymembers"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|m| m["title"].as_str())
                .filter(|t| !t.contains(':'))
                .map(|t| t.to_string())
                .collect()
        })
        .unwrap_or_default()
}

async fn fetch_wiki_summary(client: &Client, lang: &str, title: &str) -> Option<Value> {
    let underscored = title.replace(' ', "_");
    let slug = urlencoding::encode(&underscored);
    let url = format!("https://{}.wikipedia.org/api/rest_v1/page/summary/{}", lang, slug);
    let resp = client
        .get(&url)
        .timeout(Duration::from_secs(6))
        .header(reqwest::header::USER_AGENT, "DeeperNovaSearchRust/2.0 (https://www.deepernova.com)")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    resp.json::<Value>().await.ok()
}

pub fn spawn_tokoh_crawler(
    client: Client,
    db_path: PathBuf,
    paused: Arc<AtomicBool>,
    telemetry: Arc<CrawlerSuiteTelemetry>,
) {
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(4)).await;
        let mut cat_idx: usize = 0;
        let mut queue: VecDeque<(String, String)> = VecDeque::new();

        loop {
            if paused.load(Ordering::Relaxed) {
                tokio::time::sleep(Duration::from_secs(2)).await;
                continue;
            }

            if queue.len() < 12 {
                let (lang, cat) = TOKOH_CATEGORIES[cat_idx % TOKOH_CATEGORIES.len()];
                cat_idx = (cat_idx + 1) % TOKOH_CATEGORIES.len();
                let members = fetch_wiki_category_members(&client, lang, cat, 30).await;
                for m in members {
                    queue.push_back((lang.to_string(), m));
                }
            }
            telemetry.tokoh_queue.store(queue.len() as u64, Ordering::Relaxed);

            let mut batch = Vec::new();
            for _ in 0..4 {
                if let Some(item) = queue.pop_front() {
                    batch.push(item);
                }
            }
            if batch.is_empty() {
                tokio::time::sleep(Duration::from_secs(5)).await;
                continue;
            }

            let futs = batch.into_iter().map(|(lang, title)| {
                let c = client.clone();
                async move { (lang.clone(), title.clone(), fetch_wiki_summary(&c, &lang, &title).await) }
            });
            let results = futures_util::future::join_all(futs).await;

            let mut indexed_items = Vec::new();
            for (lang, _orig_title, sum_opt) in results {
                let sum = match sum_opt {
                    Some(v) => v,
                    None => continue,
                };
                let name = sum["title"].as_str().unwrap_or("").trim().to_string();
                let bio = sum["extract"].as_str().unwrap_or("").trim().to_string();
                if name.len() < 3 || bio.len() < 30 {
                    continue;
                }
                let subtitle = sum["description"].as_str().unwrap_or("Tokoh Publik").trim().to_string();
                let photo = sum["originalimage"]["source"]
                    .as_str()
                    .or_else(|| sum["thumbnail"]["source"].as_str())
                    .unwrap_or("")
                    .to_string();
                let source_url = sum["content_urls"]["desktop"]["page"]
                    .as_str()
                    .unwrap_or("")
                    .to_string();
                let keyword_key = name.to_ascii_lowercase();
                let aliases = known_tokoh_aliases(&keyword_key).to_string();
                let nationality = if lang == "id" { "Indonesia" } else { "Internasional" }.to_string();
                indexed_items.push((keyword_key, name, subtitle, photo, bio, nationality, source_url, aliases));
            }

            if !indexed_items.is_empty() {
                let db_save = db_path.clone();
                let to_save = indexed_items.clone();
                let saved = tokio::task::spawn_blocking(move || {
                    let conn = match rusqlite::Connection::open(&db_save) {
                        Ok(c) => c,
                        Err(_) => return 0u64,
                    };
                    let _ = conn.execute_batch("PRAGMA busy_timeout = 5000; PRAGMA cache_size = -8000;");
                    let now = now_ms();
                    let mut count = 0u64;
                    if let Ok(mut stmt) = conn.prepare(
                        "INSERT OR REPLACE INTO celebrity_entities (
                            keyword_key, name, stage_name, profession, subtitle, photo_url,
                            biography, nationality, source_url, source, updated_at, aliases
                        ) VALUES (?1, ?2, ?2, ?3, ?3, ?4, ?5, ?6, ?7, 'rust-tokoh-crawler', ?8, ?9)"
                    ) {
                        for (kk, name, sub, photo, bio, nat, surl, aliases) in &to_save {
                            if stmt.execute(rusqlite::params![kk, name, sub, photo, bio, nat, surl, now, aliases]).is_ok() {
                                count += 1;
                            }
                        }
                    }
                    count
                })
                .await
                .unwrap_or(0);

                telemetry.tokoh_last_run.store(now_ms() as u64, Ordering::Relaxed);
                if saved > 0 {
                    let total = telemetry.tokoh_crawled.fetch_add(saved, Ordering::Relaxed) + saved;
                    for (_kk, name, sub, photo, bio, nat, surl, _al) in indexed_items {
                        telemetry.broadcast(
                            "tokoh_indexed",
                            json!({
                                "name": name,
                                "profession": sub,
                                "subtitle": sub,
                                "photo_url": photo,
                                "biography": bio,
                                "nationality": nat,
                                "source_url": surl,
                                "updated_at": now_ms()
                            }),
                        );
                    }
                    telemetry.broadcast(
                        "tokoh_crawl_update",
                        json!({
                            "crawlRate": 1.2,
                            "queueRemaining": queue.len(),
                            "totalTokohCrawled": total
                        }),
                    );
                }
            }

            tokio::time::sleep(Duration::from_secs(4)).await;
        }
    });
}

// ============================================================================
// 🗺️ ENGINE 4: GEO & PLACE CRAWLER (geo_entities)
// ============================================================================

const GEO_CATEGORIES: &[(&str, &str, &str, &str)] = &[
    ("id", "Kategori:Provinsi_di_Indonesia", "Provinsi di Indonesia", "🇮🇩"),
    ("id", "Kategori:Kota_di_Indonesia", "Kota Otonom Indonesia", "🏙️"),
    ("id", "Kategori:Kabupaten_di_Indonesia", "Kabupaten di Indonesia", "🏛️"),
    ("id", "Kategori:Tempat_wisata_di_Indonesia", "Destinasi Wisata Indonesia", "🏖️"),
    ("id", "Kategori:Tempat_wisata_di_Bali", "Wisata Pulau Bali", "🏖️"),
    ("id", "Kategori:Tempat_wisata_di_Yogyakarta", "Wisata Yogyakarta", "🛕"),
    ("id", "Kategori:Gunung_berapi_di_Indonesia", "Gunung Berapi Indonesia", "🌋"),
    ("id", "Kategori:Danau_di_Indonesia", "Danau & Perairan Indonesia", "🌊"),
    ("id", "Kategori:Pantai_di_Indonesia", "Pantai & Pesisir Indonesia", "🏝️"),
    ("id", "Kategori:Candi_di_Indonesia", "Candi & Situs Bersejarah", "🛕"),
    ("id", "Kategori:Taman_nasional_di_Indonesia", "Taman Nasional & Konservasi", "🌿"),
    ("id", "Kategori:Museum_di_Indonesia", "Museum & Budaya Indonesia", "🏛️"),
    ("en", "Category:Capitals_in_Asia", "World Capital (Asia)", "🌏"),
    ("en", "Category:Capitals_in_Europe", "World Capital (Europe)", "🌍"),
    ("en", "Category:World_Heritage_Sites_in_Indonesia", "UNESCO World Heritage (RI)", "🏛️"),
];

pub fn spawn_geo_crawler(
    client: Client,
    db_path: PathBuf,
    paused: Arc<AtomicBool>,
    telemetry: Arc<CrawlerSuiteTelemetry>,
) {
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(6)).await;
        let mut cat_idx: usize = 0;
        let mut queue: VecDeque<(String, String, String, String)> = VecDeque::new();

        loop {
            if paused.load(Ordering::Relaxed) {
                tokio::time::sleep(Duration::from_secs(2)).await;
                continue;
            }

            if queue.len() < 12 {
                let (lang, cat, label, flag) = GEO_CATEGORIES[cat_idx % GEO_CATEGORIES.len()];
                cat_idx = (cat_idx + 1) % GEO_CATEGORIES.len();
                let members = fetch_wiki_category_members(&client, lang, cat, 30).await;
                for m in members {
                    queue.push_back((lang.to_string(), m, label.to_string(), flag.to_string()));
                }
            }
            telemetry.geo_queue.store(queue.len() as u64, Ordering::Relaxed);

            let mut batch = Vec::new();
            for _ in 0..4 {
                if let Some(item) = queue.pop_front() {
                    batch.push(item);
                }
            }
            if batch.is_empty() {
                tokio::time::sleep(Duration::from_secs(5)).await;
                continue;
            }

            let futs = batch.into_iter().map(|(lang, title, cat_label, flag)| {
                let c = client.clone();
                async move { (cat_label, flag, fetch_wiki_summary(&c, &lang, &title).await) }
            });
            let results = futures_util::future::join_all(futs).await;

            let mut geo_items = Vec::new();
            for (cat_label, flag, sum_opt) in results {
                let sum = match sum_opt {
                    Some(v) => v,
                    None => continue,
                };
                let name = sum["title"].as_str().unwrap_or("").trim().to_string();
                let desc = sum["extract"].as_str().unwrap_or("").trim().to_string();
                if name.len() < 2 || desc.len() < 25 {
                    continue;
                }
                let lat = sum["coordinates"]["lat"].as_f64().unwrap_or(-2.5489);
                let lng = sum["coordinates"]["lon"].as_f64().unwrap_or(118.0149);
                let subtitle = sum["description"].as_str().unwrap_or(&cat_label).trim().to_string();
                let photo = sum["originalimage"]["source"]
                    .as_str()
                    .or_else(|| sum["thumbnail"]["source"].as_str())
                    .unwrap_or("")
                    .to_string();
                let photos_json = if photo.is_empty() {
                    "[]".to_string()
                } else {
                    json!([photo]).to_string()
                };
                let keyword_key = name.to_ascii_lowercase();
                geo_items.push((keyword_key, name, cat_label, subtitle, flag, lat, lng, desc, photos_json));
            }

            if !geo_items.is_empty() {
                let db_save = db_path.clone();
                let to_save = geo_items.clone();
                let saved = tokio::task::spawn_blocking(move || {
                    let conn = match rusqlite::Connection::open(&db_save) {
                        Ok(c) => c,
                        Err(_) => return 0u64,
                    };
                    let _ = conn.execute_batch("PRAGMA busy_timeout = 5000; PRAGMA cache_size = -8000;");
                    let now = now_ms();
                    let mut count = 0u64;
                    if let Ok(mut stmt) = conn.prepare(
                        "INSERT OR REPLACE INTO geo_entities (
                            keyword_key, name, short_name, type, category, subtitle, flag,
                            lat, lng, zoom, description, photos_json, source, updated_at
                        ) VALUES (?1, ?2, ?2, 'place', ?3, ?4, ?5, ?6, ?7, 11, ?8, ?9, 'rust-geo-crawler', ?10)"
                    ) {
                        for (kk, name, cat, sub, flag, lat, lng, desc, photos) in &to_save {
                            if stmt.execute(rusqlite::params![kk, name, cat, sub, flag, lat, lng, desc, photos, now]).is_ok() {
                                count += 1;
                            }
                        }
                    }
                    count
                })
                .await
                .unwrap_or(0);

                telemetry.geo_last_run.store(now_ms() as u64, Ordering::Relaxed);
                if saved > 0 {
                    let total = telemetry.geo_crawled.fetch_add(saved, Ordering::Relaxed) + saved;
                    for (_kk, name, cat, sub, flag, lat, lng, desc, photos) in geo_items {
                        telemetry.broadcast(
                            "geo_indexed",
                            json!({
                                "name": name,
                                "category": cat,
                                "subtitle": sub,
                                "flag": flag,
                                "lat": lat,
                                "lng": lng,
                                "description": desc,
                                "photos_json": photos,
                                "updated_at": now_ms()
                            }),
                        );
                    }
                    telemetry.broadcast(
                        "geo_crawl_update",
                        json!({
                            "crawlRate": 1.1,
                            "queueRemaining": queue.len(),
                            "totalGeoCrawled": total
                        }),
                    );
                }
            }

            tokio::time::sleep(Duration::from_secs(4)).await;
        }
    });
}

// ============================================================================
// 📸 ENGINE 5: HIGH-RES IMAGE CRAWLER (Wikimedia Commons → images + fts_images)
// ============================================================================

const IMAGE_COMMONS_CATEGORIES: &[(&str, &str)] = &[
    ("Category:Featured_pictures_on_Wikimedia_Commons", "Featured Photography"),
    ("Category:Landscapes_of_Indonesia", "Landscapes & Indonesia"),
    ("Category:Mountains_of_Indonesia", "Mountains & Volcanoes"),
    ("Category:Beaches_of_Indonesia", "Beaches & Oceans"),
    ("Category:Artificial_intelligence", "Technology & AI"),
    ("Category:Robotics", "Robotics & Automation"),
    ("Category:Space_exploration", "Astronomy & Space"),
    ("Category:Cities_in_Indonesia", "Urban Architecture"),
    ("Category:Flora_of_Indonesia", "Nature & Wildlife"),
    ("Category:Fauna_of_Indonesia", "Nature & Wildlife"),
];

pub fn spawn_image_crawler(
    client: Client,
    db_path: PathBuf,
    paused: Arc<AtomicBool>,
    telemetry: Arc<CrawlerSuiteTelemetry>,
) {
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(5)).await;
        let mut cat_idx: usize = 0;

        loop {
            if paused.load(Ordering::Relaxed) {
                tokio::time::sleep(Duration::from_secs(2)).await;
                continue;
            }

            let (cat_title, cat_label) = IMAGE_COMMONS_CATEGORIES[cat_idx % IMAGE_COMMONS_CATEGORIES.len()];
            cat_idx = (cat_idx + 1) % IMAGE_COMMONS_CATEGORIES.len();

            let api_url = format!(
                "https://commons.wikimedia.org/w/api.php?action=query&generator=categorymembers&gcmtitle={}&gcmtype=file&gcmlimit=20&prop=imageinfo&iiprop=url|size&iiurlwidth=900&format=json",
                urlencoding::encode(cat_title)
            );

            let mut harvested = Vec::new();
            if let Ok(resp) = client
                .get(&api_url)
                .timeout(Duration::from_secs(8))
                .header(reqwest::header::USER_AGENT, "DeeperNovaSearchRust/2.0 (https://www.deepernova.com)")
                .send()
                .await
            {
                if let Ok(val) = resp.json::<Value>().await {
                    if let Some(pages) = val["query"]["pages"].as_object() {
                        for (_pid, page) in pages {
                            let raw_title = page["title"].as_str().unwrap_or("");
                            let clean_t = raw_title
                                .trim_start_matches("File:")
                                .replace('_', " ");
                            let clean_t = clean_t
                                .rsplit_once('.')
                                .map(|(base, _)| base)
                                .unwrap_or(&clean_t)
                                .trim()
                                .to_string();
                            let info = match page["imageinfo"].as_array().and_then(|a| a.first()) {
                                Some(i) => i,
                                None => continue,
                            };
                            let img_url = info["thumburl"]
                                .as_str()
                                .or_else(|| info["url"].as_str())
                                .unwrap_or("")
                                .to_string();
                            let lower_u = img_url.to_ascii_lowercase();
                            if img_url.is_empty() || lower_u.ends_with(".svg") || lower_u.ends_with(".ogg") || lower_u.ends_with(".webm") {
                                continue;
                            }
                            let width = info["thumbwidth"].as_i64().or_else(|| info["width"].as_i64()).unwrap_or(900);
                            let height = info["thumbheight"].as_i64().or_else(|| info["height"].as_i64()).unwrap_or(600);
                            let page_url = info["descriptionurl"]
                                .as_str()
                                .unwrap_or("https://commons.wikimedia.org")
                                .to_string();
                            harvested.push((img_url, clean_t, page_url, width, height, cat_label.to_string()));
                        }
                    }
                }
            }

            telemetry.images_queue.store(harvested.len() as u64, Ordering::Relaxed);

            if !harvested.is_empty() {
                let db_save = db_path.clone();
                let to_save = harvested.clone();
                let saved = tokio::task::spawn_blocking(move || {
                    let conn = match rusqlite::Connection::open(&db_save) {
                        Ok(c) => c,
                        Err(_) => return 0u64,
                    };
                    let _ = conn.execute_batch("PRAGMA busy_timeout = 5000; PRAGMA cache_size = -8000;");
                    let now = now_ms();
                    let mut count = 0u64;
                    let mut ist = match conn.prepare(
                        "INSERT OR IGNORE INTO images (
                            page_id, page_url, domain, image_url, alt_text, title,
                            context_text, is_logo, width, height, created_at
                        ) VALUES (0, ?1, 'commons.wikimedia.org', ?2, ?3, ?3, ?4, 0, ?5, ?6, ?7)"
                    ) {
                        Ok(s) => s,
                        Err(_) => return 0,
                    };
                    let mut fis = conn.prepare(
                        "INSERT INTO fts_images (rowid, alt_text, title, context_text, domain) VALUES (?1, ?2, ?3, ?4, 'commons.wikimedia.org')"
                    ).ok();

                    for (img_url, title, page_url, w, h, cat) in &to_save {
                        if let Ok(changed) = ist.execute(rusqlite::params![page_url, img_url, title, cat, w, h, now]) {
                            if changed == 1 {
                                let rowid = conn.last_insert_rowid();
                                if let Some(ref mut f) = fis {
                                    let _ = f.execute(rusqlite::params![rowid, title, title, cat]);
                                }
                                count += 1;
                            }
                        }
                    }
                    count
                })
                .await
                .unwrap_or(0);

                telemetry.images_last_run.store(now_ms() as u64, Ordering::Relaxed);
                if saved > 0 {
                    let total = telemetry.images_crawled.fetch_add(saved, Ordering::Relaxed) + saved;
                    for (img_url, title, page_url, w, h, cat) in harvested.into_iter().take(6) {
                        telemetry.broadcast(
                            "image_indexed",
                            json!({
                                "url": img_url,
                                "image_url": img_url,
                                "title": title,
                                "alt_text": title,
                                "domain": "commons.wikimedia.org",
                                "page_url": page_url,
                                "width": w,
                                "height": h,
                                "category": cat
                            }),
                        );
                    }
                    telemetry.broadcast(
                        "image_crawl_update",
                        json!({
                            "crawlRate": 2.5,
                            "queueRemaining": 0,
                            "totalImages": total
                        }),
                    );
                }
            }

            tokio::time::sleep(Duration::from_secs(8)).await;
        }
    });
}
