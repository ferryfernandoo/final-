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
// 🌍 ENGINE 2: GASPOL WORLDWIDE BREAKING NEWS CRAWLER (220+ GLOBAL FEEDS)
// Covers: Indonesia, SE Asia, East Asia, South Asia, Europe, Americas,
// Middle East, Africa, Oceania, Global Tech/AI/Finance/Crypto/Science/Sports.
// Strictly Forward-Only (>= start of last_saved_wib_date), 64x Feeds / 48x HTML!
// ============================================================================

const NEWS_RSS_FEEDS: &[&str] = &[
    // --- INDONESIA (All Major National, Regional, Business, Tech & Sports) ---
    "https://rss.detik.com/index.php/detikcom",
    "https://news.detik.com/berita/rss",
    "https://finance.detik.com/rss",
    "https://inet.detik.com/rss",
    "https://sport.detik.com/rss",
    "https://sport.detik.com/sepakbola/rss",
    "https://oto.detik.com/rss",
    "https://health.detik.com/rss",
    "https://hot.detik.com/rss",
    "https://travel.detik.com/rss",
    "https://food.detik.com/rss",
    "https://www.detik.com/edu/rss",
    "https://www.cnnindonesia.com/nasional/rss",
    "https://www.cnnindonesia.com/ekonomi/rss",
    "https://www.cnnindonesia.com/teknologi/rss",
    "https://www.cnnindonesia.com/internasional/rss",
    "https://www.cnnindonesia.com/olahraga/rss",
    "https://www.cnnindonesia.com/hiburan/rss",
    "https://www.cnnindonesia.com/gaya-hidup/rss",
    "https://www.cnnindonesia.com/otomotif/rss",
    "https://www.cnbcindonesia.com/news/rss",
    "https://www.cnbcindonesia.com/market/rss",
    "https://www.cnbcindonesia.com/tech/rss",
    "https://www.cnbcindonesia.com/entrepreneur/rss",
    "https://www.cnbcindonesia.com/syariah/rss",
    "https://www.cnbcindonesia.com/lifestyle/rss",
    "https://www.antaranews.com/rss/terkini.xml",
    "https://www.antaranews.com/rss/top-news.xml",
    "https://www.antaranews.com/rss/nasional.xml",
    "https://www.antaranews.com/rss/ekonomi.xml",
    "https://www.antaranews.com/rss/tekno.xml",
    "https://www.antaranews.com/rss/olahraga.xml",
    "https://www.antaranews.com/rss/dunia.xml",
    "https://www.antaranews.com/rss/metro.xml",
    "https://www.antaranews.com/rss/politik.xml",
    "https://www.antaranews.com/rss/hukum.xml",
    "https://www.antaranews.com/rss/hiburan.xml",
    "https://www.antaranews.com/rss/otomotif.xml",
    "https://rss.tempo.co/nasional",
    "https://rss.tempo.co/bisnis",
    "https://rss.tempo.co/tekno",
    "https://rss.tempo.co/dunia",
    "https://rss.tempo.co/metro",
    "https://rss.tempo.co/bola",
    "https://rss.tempo.co/otomotif",
    "https://nasional.sindonews.com/rss",
    "https://ekbis.sindonews.com/rss",
    "https://tekno.sindonews.com/rss",
    "https://international.sindonews.com/rss",
    "https://sports.sindonews.com/rss",
    "https://sindikasi.okezone.com/index.php/rss/0/RSS2.0",
    "https://sindikasi.okezone.com/index.php/rss/1/RSS2.0",
    "https://sindikasi.okezone.com/index.php/rss/11/RSS2.0",
    "https://sindikasi.okezone.com/index.php/rss/16/RSS2.0",
    "https://www.republika.co.id/rss",
    "https://www.republika.co.id/rss/nasional",
    "https://www.republika.co.id/rss/ekonomi",
    "https://www.republika.co.id/rss/internasional",
    "https://kumparan.com/rss",
    "https://www.viva.co.id/get/all",
    "https://www.tribunnews.com/rss",
    "https://feed.liputan6.com/rss/news",
    "https://feed.liputan6.com/rss/bisnis",
    "https://feed.liputan6.com/rss/tekno",
    "https://feed.liputan6.com/rss/bola",
    "https://feed.liputan6.com/rss/global",
    "https://www.merdeka.com/feed",
    "https://www.suara.com/rss/news",
    "https://www.suara.com/rss/bisnis",
    "https://www.suara.com/rss/tekno",
    "https://www.suara.com/rss/bola",
    "https://www.jawapos.com/nasional/rss",
    "https://www.jawapos.com/ekonomi/rss",
    "https://www.jawapos.com/internasional/rss",
    "https://www.pikiran-rakyat.com/feed",
    "https://www.rri.co.id/rss/terkini",
    "https://www.bola.net/feed/",
    "https://www.bola.com/feed",
    "https://setkab.go.id/feed",
    "https://feeds.bbci.co.uk/indonesia/rss.xml",
    "https://rss.dw.com/xml/rss-ind-all",

    // --- SOUTHEAST ASIA (SG, MY, TH, VN, PH) ---
    "https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml",
    "https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6511",
    "https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6936",
    "https://www.straitstimes.com/news/asia/rss.xml",
    "https://www.straitstimes.com/news/world/rss.xml",
    "https://www.straitstimes.com/news/business/rss.xml",
    "https://www.bangkokpost.com/rss/data/topstories.xml",
    "https://e.vnexpress.net/rss/news.rss",
    "https://e.vnexpress.net/rss/business.rss",
    "https://www.rappler.com/feed/",
    "https://www.thestar.com.my/rss/News/Nation",
    "https://www.thestar.com.my/rss/Business/Business-News",
    "https://news.google.com/rss?hl=en-SG&gl=SG&ceid=SG:en",
    "https://news.google.com/rss?hl=en-MY&gl=MY&ceid=MY:en",
    "https://news.google.com/rss?hl=en-PH&gl=PH&ceid=PH:en",

    // --- EAST ASIA (Japan, South Korea, China, Taiwan, Hong Kong) ---
    "https://www3.nhk.or.jp/rss/news/cat0.xml",
    "https://www.japantimes.co.jp/feed/",
    "https://www.koreaherald.com/rss/020000000000.xml",
    "https://www.scmp.com/rss/91/feed",
    "https://www.scmp.com/rss/4/feed",
    "https://www.scmp.com/rss/36/feed",
    "https://www.taipeitimes.com/xml/index.rss",
    "https://news.google.com/rss?hl=ja&gl=JP&ceid=JP:ja",
    "https://news.google.com/rss?hl=ko&gl=KR&ceid=KR:ko",
    "https://news.google.com/rss?hl=zh-TW&gl=TW&ceid=TW:zh-Hant",
    "https://news.google.com/rss?hl=zh-HK&gl=HK&ceid=HK:zh-Hant",

    // --- SOUTH ASIA (India, Pakistan, Bangladesh) ---
    "https://www.thehindu.com/news/national/feeder/default.rss",
    "https://www.thehindu.com/news/international/feeder/default.rss",
    "https://www.thehindu.com/business/feeder/default.rss",
    "https://timesofindia.indiatimes.com/rssfeedstopstories.cms",
    "https://feeds.feedburner.com/ndtvnews-top-stories",
    "https://www.dawn.com/feeds/home",
    "https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en",

    // --- EUROPE (UK, Germany, France, Italy, Spain, Ukraine, EU) ---
    "https://feeds.bbci.co.uk/news/world/rss.xml",
    "https://feeds.bbci.co.uk/news/uk/rss.xml",
    "https://feeds.bbci.co.uk/news/world/europe/rss.xml",
    "https://feeds.bbci.co.uk/news/business/rss.xml",
    "https://feeds.bbci.co.uk/news/technology/rss.xml",
    "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml",
    "https://feeds.bbci.co.uk/sport/rss.xml",
    "https://www.theguardian.com/world/rss",
    "https://www.theguardian.com/world/europe-news/rss",
    "https://www.theguardian.com/technology/rss",
    "https://www.theguardian.com/business/rss",
    "https://www.theguardian.com/science/rss",
    "https://www.france24.com/en/rss",
    "https://www.france24.com/en/europe/rss",
    "https://rss.dw.com/xml/rss-en-all",
    "https://rss.dw.com/xml/rss-en-world",
    "https://rss.dw.com/xml/rss-en-bus",
    "https://www.euronews.com/rss?level=theme&name=news",
    "https://www.spiegel.de/international/index.rss",
    "https://www.lemonde.fr/en/rss/une.xml",
    "https://english.elpais.com/rss/elpais/inenglish.xml",
    "https://feeds.skynews.com/feeds/rss/world.xml",
    "https://feeds.skynews.com/feeds/rss/technology.xml",
    "https://news.google.com/rss?hl=en-GB&gl=GB&ceid=GB:en",
    "https://news.google.com/rss?hl=de&gl=DE&ceid=DE:de",
    "https://news.google.com/rss?hl=fr&gl=FR&ceid=FR:fr",
    "https://news.google.com/rss?hl=es&gl=ES&ceid=ES:es",
    "https://news.google.com/rss?hl=it&gl=IT&ceid=IT:it",
    "https://news.google.com/rss?hl=nl&gl=NL&ceid=NL:nl",

    // --- NORTH & SOUTH AMERICA (USA, Canada, Brazil, Mexico, Argentina) ---
    "https://rss.nytimes.com/services/xml/rss/nyt/World.xml",
    "https://rss.nytimes.com/services/xml/rss/nyt/US.xml",
    "https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml",
    "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml",
    "https://rss.nytimes.com/services/xml/rss/nyt/Science.xml",
    "https://feeds.npr.org/1001/rss.xml",
    "https://feeds.npr.org/1004/rss.xml",
    "https://feeds.npr.org/1019/rss.xml",
    "https://www.cnbc.com/id/100003114/device/rss/rss.html",
    "https://www.cnbc.com/id/100727362/device/rss/rss.html",
    "https://www.cnbc.com/id/19854910/device/rss/rss.html",
    "https://www.cbc.ca/webfeed/rss/rss-world",
    "https://www.cbc.ca/webfeed/rss/rss-business",
    "https://www.cbc.ca/webfeed/rss/rss-technology",
    "https://en.mercopress.com/rss/",
    "https://www.batimes.com.ar/feed",
    "https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en",
    "https://news.google.com/rss?hl=en-CA&gl=CA&ceid=CA:en",
    "https://news.google.com/rss?hl=pt-BR&gl=BR&ceid=BR:pt-419",
    "https://news.google.com/rss?hl=es-419&gl=MX&ceid=MX:es-419",
    "https://news.google.com/rss?hl=es-419&gl=AR&ceid=AR:es-419",

    // --- MIDDLE EAST & AFRICA (UAE, Saudi, Qatar, Egypt, South Africa, Nigeria, Kenya) ---
    "https://www.aljazeera.com/xml/rss/all.xml",
    "https://www.arabnews.com/rss.xml",
    "https://www.timesofisrael.com/feed/",
    "https://www.middleeasteye.net/rss",
    "https://www.africanews.com/feed/rss",
    "https://allafrica.com/tools/headlines/rdf/latest/headlines.rdf",
    "https://www.dailymaverick.co.za/dmrss/",
    "https://feeds.bbci.co.uk/news/world/middle_east/rss.xml",
    "https://feeds.bbci.co.uk/news/world/africa/rss.xml",
    "https://news.google.com/rss?hl=en-ZA&gl=ZA&ceid=ZA:en",
    "https://news.google.com/rss?hl=en-NG&gl=NG&ceid=NG:en",
    "https://news.google.com/rss?hl=en-KE&gl=KE&ceid=KE:en",
    "https://news.google.com/rss?hl=ar&gl=SA&ceid=SA:ar",
    "https://news.google.com/rss?hl=ar&gl=EG&ceid=EG:ar",

    // --- OCEANIA (Australia, New Zealand) ---
    "https://www.abc.net.au/news/feed/2942460/rss.xml",
    "https://www.abc.net.au/news/feed/51120/rss.xml",
    "https://www.smh.com.au/rss/world.xml",
    "https://www.rnz.co.nz/rss/world.xml",
    "https://news.google.com/rss?hl=en-AU&gl=AU&ceid=AU:en",
    "https://news.google.com/rss?hl=en-NZ&gl=NZ&ceid=NZ:en",

    // --- GLOBAL TECH, AI, FINANCE, CRYPTO, SCIENCE & SPORTS ---
    "https://techcrunch.com/feed/",
    "https://www.theverge.com/rss/index.xml",
    "https://feeds.arstechnica.com/arstechnica/index",
    "https://www.wired.com/feed/rss",
    "https://venturebeat.com/feed/",
    "https://www.technologyreview.com/feed/",
    "https://hnrss.org/newest?points=15",
    "https://www.coindesk.com/arc/outboundfeeds/rss/",
    "https://cointelegraph.com/rss",
    "https://feeds.content.dowjones.io/public/rss/mw_topstories",
    "https://www.sciencedaily.com/rss/top/science.xml",
    "https://www.space.com/feeds/all",
    "https://www.nature.com/nature.rss",
    "https://www.espn.com/espn/rss/news",

    // --- GOOGLE NEWS LIVE 24H TOPIC STREAMS (ID & GLOBAL EN) ---
    "https://news.google.com/rss?hl=id&gl=ID&ceid=ID:id",
    "https://news.google.com/rss/search?q=Indonesia+when:1d&hl=id&gl=ID&ceid=ID:id",
    "https://news.google.com/rss/search?q=ekonomi+OR+saham+OR+IHSG+when:1d&hl=id&gl=ID&ceid=ID:id",
    "https://news.google.com/rss/search?q=teknologi+OR+AI+OR+startup+when:1d&hl=id&gl=ID&ceid=ID:id",
    "https://news.google.com/rss/search?q=politik+OR+pemerintah+OR+presiden+when:1d&hl=id&gl=ID&ceid=ID:id",
    "https://news.google.com/rss/search?q=sepakbola+OR+timnas+OR+liga+when:1d&hl=id&gl=ID&ceid=ID:id",
    "https://news.google.com/rss/search?q=kripto+OR+bitcoin+OR+emas+when:1d&hl=id&gl=ID&ceid=ID:id",
    "https://news.google.com/rss/search?q=internasional+OR+dunia+when:1d&hl=id&gl=ID&ceid=ID:id",
    "https://news.google.com/rss/search?q=artificial+intelligence+OR+LLM+OR+OpenAI+OR+NVIDIA+when:1d&hl=en-US&gl=US&ceid=US:en",
    "https://news.google.com/rss/search?q=global+economy+OR+stock+market+OR+gold+OR+oil+when:1d&hl=en-US&gl=US&ceid=US:en",
    "https://news.google.com/rss/search?q=geopolitics+OR+war+OR+UN+OR+diplomacy+when:1d&hl=en-US&gl=US&ceid=US:en",
    "https://news.google.com/rss/search?q=science+OR+space+OR+climate+OR+medicine+when:1d&hl=en-US&gl=US&ceid=US:en",
    "https://news.google.com/rss/search?q=cybersecurity+OR+software+OR+cloud+when:1d&hl=en-US&gl=US&ceid=US:en",
    "https://news.google.com/rss/search?q=football+OR+NBA+OR+F1+OR+sports+when:1d&hl=en-US&gl=US&ceid=US:en",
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
    full_content: String,
    image_url: Option<String>,
    trust_score: f64,
    is_verified: i32,
    published_ms: i64,
}

fn wib_day_start_ms(ms: i64) -> i64 {
    let (y, m, d) = civil_from_ms(ms);
    (days_from_civil(y, m, d) * 86400 - 7 * 3600) * 1000
}

fn extract_clean_article_text(html: &str) -> (String, Option<String>) {
    // Extract og:image if present
    let mut og_img = None;
    for needle in ["property=\"og:image\" content=\"", "content=\"", "name=\"twitter:image\" content=\""] {
        if needle == "content=\"" {
            continue;
        }
        if let Some(pos) = html.find(needle) {
            let rest = &html[pos + needle.len()..];
            if let Some(end) = rest.find('"') {
                let candidate = &rest[..end];
                if candidate.starts_with("http") {
                    og_img = Some(candidate.to_string());
                    break;
                }
            }
        }
    }
    // Extract readable paragraphs from <p>...</p>
    let mut paragraphs = Vec::new();
    let mut total_chars = 0usize;
    for seg in html.split("<p").skip(1) {
        if let Some(gt) = seg.find('>') {
            let body = &seg[gt + 1..];
            if let Some(end) = body.find("</p>") {
                let clean = strip_cdata_and_html(&body[..end]);
                if clean.len() >= 45 && !clean.to_ascii_lowercase().contains("cookie") && !clean.to_ascii_lowercase().contains("javascript") {
                    total_chars += clean.len();
                    paragraphs.push(clean);
                    if total_chars >= 9000 || paragraphs.len() >= 35 {
                        break;
                    }
                }
            }
        }
    }
    (paragraphs.join("\n\n"), og_img)
}

async fn enrich_article_full_text(client: &Client, mut art: RssArticle) -> RssArticle {
    // Skip slow redirect-only Google News wrapper fetches to keep turbo velocity blistering fast
    if art.domain.contains("news.google.com") {
        art.full_content = art.description.clone();
        return art;
    }
    if let Ok(resp) = client
        .get(&art.url)
        .timeout(Duration::from_secs(4))
        .header(
            reqwest::header::USER_AGENT,
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 DeeperNova-NewsBot/3.0",
        )
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(html) = resp.text().await {
                let (body, og_img) = extract_clean_article_text(&html);
                if body.len() > art.description.len() {
                    art.full_content = body.chars().take(10000).collect();
                } else {
                    art.full_content = art.description.clone();
                }
                if art.image_url.is_none() {
                    art.image_url = og_img;
                }
                return art;
            }
        }
    }
    art.full_content = art.description.clone();
    art
}

fn days_from_civil(y: i32, m: u32, d: u32) -> i64 {
    let y = y as i64 - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u32;
    let mp = if m > 2 { m - 3 } else { m + 9 };
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + (doe as i64) - 719468
}

fn civil_from_ms(ms: i64) -> (i32, u32, u32) {
    // Convert UTC ms to WIB (+07:00) calendar date for URL date sanity check
    let z = ((ms + 7 * 3600 * 1000).div_euclid(86_400_000)) + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u32;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = (y + if m <= 2 { 1 } else { 0 }) as i32;
    (year, m, d)
}

fn month_from_abbrev(s: &str) -> Option<u32> {
    match &s.to_ascii_lowercase()[..s.len().min(3)] {
        "jan" => Some(1),
        "feb" => Some(2),
        "mar" => Some(3),
        "apr" => Some(4),
        "may" | "mei" => Some(5),
        "jun" => Some(6),
        "jul" => Some(7),
        "aug" | "agu" => Some(8),
        "sep" => Some(9),
        "oct" | "okt" => Some(10),
        "nov" => Some(11),
        "dec" | "des" => Some(12),
        _ => None,
    }
}

fn parse_tz_offset_secs(tz: &str) -> i64 {
    let t = tz.trim();
    if t.is_empty() || t.eq_ignore_ascii_case("Z") || t.eq_ignore_ascii_case("GMT") || t.eq_ignore_ascii_case("UTC") {
        return 0;
    }
    if t.eq_ignore_ascii_case("WIB") {
        return 7 * 3600;
    }
    if t.eq_ignore_ascii_case("WITA") {
        return 8 * 3600;
    }
    if t.eq_ignore_ascii_case("WIT") {
        return 9 * 3600;
    }
    if t.starts_with('+') || t.starts_with('-') {
        let sign: i64 = if t.starts_with('-') { -1 } else { 1 };
        let digits: String = t[1..].chars().filter(|c| c.is_ascii_digit()).collect();
        if digits.len() >= 4 {
            let hh: i64 = digits[0..2].parse().unwrap_or(0);
            let mm: i64 = digits[2..4].parse().unwrap_or(0);
            return sign * (hh * 3600 + mm * 60);
        } else if digits.len() == 2 {
            let hh: i64 = digits[0..2].parse().unwrap_or(0);
            return sign * hh * 3600;
        }
    }
    0
}

fn parse_rss_datetime_ms(raw: &str) -> Option<i64> {
    let s = raw.trim();
    if s.len() < 10 {
        return None;
    }
    // 1) ISO 8601 / RFC 3339: YYYY-MM-DD[T ]HH:MM(:SS)?(Z|+HH:MM)?
    let bytes = s.as_bytes();
    if bytes.len() >= 10 && bytes[4] == b'-' && bytes[7] == b'-' {
        let year: i32 = s[0..4].parse().ok()?;
        let month: u32 = s[5..7].parse().ok()?;
        let day: u32 = s[8..10].parse().ok()?;
        if !(2020..=2100).contains(&year) || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
            return None;
        }
        let mut hour: i64 = 0;
        let mut min: i64 = 0;
        let mut sec: i64 = 0;
        let mut tz_off: i64 = 0;
        if s.len() >= 16 && (bytes[10] == b'T' || bytes[10] == b't' || bytes[10] == b' ') {
            hour = s[11..13].parse().unwrap_or(0);
            min = s[14..16].parse().unwrap_or(0);
            let mut rest = &s[16..];
            if rest.starts_with(':') && rest.len() >= 3 {
                sec = rest[1..3].parse().unwrap_or(0);
                rest = &rest[3..];
            }
            if rest.starts_with('.') {
                let idx = rest[1..].find(|c: char| !c.is_ascii_digit()).map(|i| i + 1).unwrap_or(rest.len());
                rest = &rest[idx..];
            }
            tz_off = parse_tz_offset_secs(rest);
        }
        let epoch_secs = days_from_civil(year, month, day) * 86400 + hour * 3600 + min * 60 + sec - tz_off;
        return Some(epoch_secs * 1000);
    }

    // 2) RFC 2822: "[Fri,] 25 Dec 2026 21:40:12 +0700"
    let after_comma = match s.find(',') {
        Some(idx) => s[idx + 1..].trim(),
        None => s,
    };
    let parts: Vec<&str> = after_comma.split_whitespace().collect();
    if parts.len() >= 4 {
        let day: u32 = parts[0].parse().ok()?;
        let month: u32 = month_from_abbrev(parts[1])?;
        let mut year: i32 = parts[2].parse().ok()?;
        if year < 100 {
            year += 2000;
        }
        if !(2020..=2100).contains(&year) || !(1..=31).contains(&day) {
            return None;
        }
        let tparts: Vec<&str> = parts[3].split(':').collect();
        let hour: i64 = tparts.first().and_then(|x| x.parse().ok()).unwrap_or(0);
        let min: i64 = tparts.get(1).and_then(|x| x.parse().ok()).unwrap_or(0);
        let sec: i64 = tparts.get(2).and_then(|x| x.parse().ok()).unwrap_or(0);
        let tz_off = if parts.len() >= 5 { parse_tz_offset_secs(parts[4]) } else { 0 };
        let epoch_secs = days_from_civil(year, month, day) * 86400 + hour * 3600 + min * 60 + sec - tz_off;
        return Some(epoch_secs * 1000);
    }
    None
}

fn extract_rss_published_ms(chunk: &str) -> Option<i64> {
    for tag in ["pubDate", "published", "updated", "dc:date", "atom:updated"] {
        let val = extract_xml_tag(chunk, tag);
        if !val.is_empty() {
            if let Some(ms) = parse_rss_datetime_ms(&val) {
                return Some(ms);
            }
        }
    }
    None
}

fn url_has_older_date(url: &str, min_ms: i64) -> bool {
    let (cy, cm, cd) = civil_from_ms(min_ms);
    let segs: Vec<&str> = url.split('/').collect();
    for i in 0..segs.len() {
        let s = segs[i];
        if s.len() == 4 && s.chars().all(|c| c.is_ascii_digit()) {
            if let Ok(y) = s.parse::<i32>() {
                if (1995..=2100).contains(&y) {
                    if y < cy {
                        return true;
                    }
                    if y == cy && i + 1 < segs.len() {
                        let ms = segs[i + 1];
                        if (1..=2).contains(&ms.len()) && ms.chars().all(|c| c.is_ascii_digit()) {
                            if let Ok(m) = ms.parse::<u32>() {
                                if (1..=12).contains(&m) {
                                    if m < cm {
                                        return true;
                                    }
                                    if m == cm && i + 2 < segs.len() {
                                        let ds = segs[i + 2];
                                        if (1..=2).contains(&ds.len()) && ds.chars().all(|c| c.is_ascii_digit()) {
                                            if let Ok(d) = ds.parse::<u32>() {
                                                if (1..=31).contains(&d) && d < cd {
                                                    return true;
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    false
}

fn watermark_file_path(db_path: &PathBuf) -> PathBuf {
    db_path
        .parent()
        .unwrap_or_else(|| std::path::Path::new("D:\\deepernova-data"))
        .join("crawler_watermark.json")
}

pub fn load_or_init_watermark_ms(db_path: &PathBuf) -> i64 {
    let wm_path = watermark_file_path(db_path);
    if let Ok(raw) = std::fs::read_to_string(&wm_path) {
        if let Ok(v) = serde_json::from_str::<Value>(&raw) {
            if let Some(ts) = v.get("last_saved_pub_ms").and_then(|x| x.as_i64()) {
                if ts > 1_700_000_000_000 {
                    return ts;
                }
            }
        }
    }
    let init_ts = now_ms();
    save_watermark_ms(db_path, init_ts, 0);
    init_ts
}

fn save_watermark_ms(db_path: &PathBuf, last_saved_ms: i64, added_count: u64) {
    let wm_path = watermark_file_path(db_path);
    if let Some(parent) = wm_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let mut prev_min = last_saved_ms;
    let mut prev_total = 0u64;
    if let Ok(raw) = std::fs::read_to_string(&wm_path) {
        if let Ok(v) = serde_json::from_str::<Value>(&raw) {
            if let Some(m) = v.get("min_allowed_pub_ms").and_then(|x| x.as_i64()) {
                if m > 1_700_000_000_000 {
                    prev_min = m;
                }
            }
            if let Some(t) = v.get("total_saved_since_cutoff").and_then(|x| x.as_u64()) {
                prev_total = t;
            }
        }
    }
    let (y, m, d) = civil_from_ms(last_saved_ms);
    let payload = json!({
        "min_allowed_pub_ms": prev_min,
        "last_saved_pub_ms": last_saved_ms,
        "last_saved_wib_date": format!("{:04}-{:02}-{:02}", y, m, d),
        "updated_at_ms": now_ms(),
        "total_saved_since_cutoff": prev_total + added_count
    });
    if let Ok(txt) = serde_json::to_string_pretty(&payload) {
        let _ = std::fs::write(&wm_path, txt);
    }
}

fn fnv1a_64(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

fn strip_tracking_url(raw: &str) -> String {
    let base = raw.split('#').next().unwrap_or(raw).trim();
    if let Some((path_part, query_part)) = base.split_once('?') {
        let kept: Vec<&str> = query_part
            .split('&')
            .filter(|kv| {
                let k = kv.split('=').next().unwrap_or("").to_ascii_lowercase();
                !(k.starts_with("utm_")
                    || k == "fbclid"
                    || k == "gclid"
                    || k == "oc"
                    || k == "ref"
                    || k == "source"
                    || k == "campaign"
                    || k == "mc_cid"
                    || k == "mc_eid")
            })
            .collect();
        if kept.is_empty() {
            path_part.trim_end_matches('/').to_string()
        } else {
            format!("{}?{}", path_part.trim_end_matches('/'), kept.join("&"))
        }
    } else {
        base.trim_end_matches('/').to_string()
    }
}

fn normalize_title_key(title: &str) -> String {
    // Strip trailing publisher suffix like " - BBC News", " | Detikcom", " - CNN Indonesia"
    let mut core = title.trim();
    for sep in [" - ", " | ", " — ", " – "] {
        if let Some(idx) = core.rfind(sep) {
            if idx >= 18 && core.len() - idx <= 42 {
                core = &core[..idx];
            }
        }
    }
    core.chars()
        .map(|c| if c.is_alphanumeric() { c.to_ascii_lowercase() } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

struct DedupRegistry {
    url_hashes: std::collections::HashSet<u64>,
    title_hashes: std::collections::HashSet<u64>,
}

impl DedupRegistry {
    fn prewarm_from_db(db_path: &PathBuf) -> Self {
        let mut url_hashes = std::collections::HashSet::with_capacity(120_000);
        let mut title_hashes = std::collections::HashSet::with_capacity(120_000);
        if let Ok(conn) = rusqlite::Connection::open_with_flags(
            db_path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        ) {
            let _ = conn.execute_batch("PRAGMA busy_timeout = 3000;");
            if let Ok(mut stmt) = conn.prepare("SELECT url, title FROM pages ORDER BY id DESC LIMIT 150000") {
                if let Ok(rows) = stmt.query_map([], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                }) {
                    for row in rows.flatten() {
                        url_hashes.insert(fnv1a_64(&strip_tracking_url(&row.0)));
                        let tk = normalize_title_key(&row.1);
                        if tk.len() >= 12 {
                            title_hashes.insert(fnv1a_64(&tk));
                        }
                    }
                }
            }
        }
        Self { url_hashes, title_hashes }
    }

    fn try_claim(&mut self, url: &str, title: &str) -> bool {
        if self.url_hashes.len() > 400_000 {
            self.url_hashes.clear();
            self.title_hashes.clear();
        }
        let uh = fnv1a_64(&strip_tracking_url(url));
        if !self.url_hashes.insert(uh) {
            return false;
        }
        let tk = normalize_title_key(title);
        if tk.len() >= 12 {
            let th = fnv1a_64(&tk);
            if !self.title_hashes.insert(th) {
                return false;
            }
        }
        true
    }
}

type ConditionalCache = Arc<std::sync::Mutex<std::collections::HashMap<String, (Option<String>, Option<String>)>>>;

async fn fetch_text_conditional(
    client: &Client,
    url: &str,
    user_agent: &str,
    timeout_secs: u64,
    cache: &ConditionalCache,
) -> Option<String> {
    let mut req = client
        .get(url)
        .timeout(Duration::from_secs(timeout_secs))
        .header(reqwest::header::USER_AGENT, user_agent);
    if let Ok(guard) = cache.lock() {
        if let Some((etag, last_mod)) = guard.get(url) {
            if let Some(et) = etag {
                req = req.header(reqwest::header::IF_NONE_MATCH, et);
            }
            if let Some(lm) = last_mod {
                req = req.header(reqwest::header::IF_MODIFIED_SINCE, lm);
            }
        }
    }
    let resp = match req.send().await {
        Ok(r) => r,
        Err(_) => return None,
    };
    if resp.status() == reqwest::StatusCode::NOT_MODIFIED || !resp.status().is_success() {
        return None;
    }
    let new_etag = resp.headers().get(reqwest::header::ETAG).and_then(|v| v.to_str().ok()).map(|s| s.to_string());
    let new_lm = resp.headers().get(reqwest::header::LAST_MODIFIED).and_then(|v| v.to_str().ok()).map(|s| s.to_string());
    if new_etag.is_some() || new_lm.is_some() {
        if let Ok(mut guard) = cache.lock() {
            if guard.len() > 2000 { guard.clear(); }
            guard.insert(url.to_string(), (new_etag, new_lm));
        }
    }
    resp.text().await.ok()
}

async fn fetch_rss_feed(client: &Client, feed_url: &str, min_pub_ms: i64, cond_cache: &ConditionalCache) -> Vec<RssArticle> {
    let Some(xml) = fetch_text_conditional(
        client,
        feed_url,
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 DeeperNova-NewsBot/4.0",
        6,
        cond_cache,
    )
    .await
    else {
        return Vec::new();
    };

    let mut out = Vec::new();
    let delimiter = if xml.contains("<item>") || xml.contains("<item ") {
        "<item"
    } else {
        "<entry"
    };

    for block in xml.split(delimiter).skip(1).take(100) {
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
        let Some(pub_ms) = extract_rss_published_ms(chunk) else {
            // STRICT FORWARD-ONLY RULE: reject any RSS item without an explicit publish timestamp
            continue;
        };
        let now_check = now_ms();
        if pub_ms < min_pub_ms || pub_ms > now_check + 15 * 60 * 1000 {
            // Strictly block articles older than the saved watermark day (or future-dated spam)
            continue;
        }
        let canon = normalize_canonical_url(&link);
        if url_has_older_date(&canon, min_pub_ms) {
            continue;
        }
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
            description: desc.chars().take(500).collect(),
            full_content: String::new(),
            image_url,
            trust_score,
            is_verified,
            published_ms: pub_ms,
        });
    }
    out
}

const GLOBAL_NEWS_SITEMAPS: &[&str] = &[
    // Indonesia Massive Live News Sitemaps (each carries 200-1000+ fresh 24-48h articles!)
    "https://www.cnnindonesia.com/sitemap_news.xml",
    "https://www.cnbcindonesia.com/sitemap_news.xml",
    "https://news.detik.com/sitemap_news.xml",
    "https://finance.detik.com/sitemap_news.xml",
    "https://inet.detik.com/sitemap_news.xml",
    "https://sport.detik.com/sitemap_news.xml",
    "https://www.kompas.com/sitemap-news.xml",
    "https://www.tribunnews.com/sitemap_news.xml",
    "https://www.liputan6.com/sitemap_news.xml",
    "https://www.antaranews.com/sitemap/news.xml",
    "https://www.tempo.co/sitemap-news.xml",
    "https://www.sindonews.com/sitemap-news.xml",
    "https://www.okezone.com/sitemap-news.xml",
    "https://www.republika.co.id/sitemap_news.xml",
    "https://www.suara.com/sitemap-news.xml",
    "https://www.merdeka.com/sitemap-news.xml",
    "https://www.viva.co.id/sitemap-news.xml",
    "https://www.jawapos.com/sitemap-news.xml",
    "https://kumparan.com/sitemap-news.xml",
    "https://www.idntimes.com/sitemap-news.xml",
    "https://katadata.co.id/sitemap-news.xml",
    "https://www.bisnis.com/sitemap-news.xml",
    "https://www.kontan.co.id/sitemap-news.xml",
    // Global Major News Sitemaps (US, UK, Europe, Asia, Middle East, Oceania, Tech, Crypto)
    "https://www.theguardian.com/sitemaps/news.xml",
    "https://www.nytimes.com/sitemaps/new/news.xml.gz",
    "https://www.bbc.com/sitemaps/https-sitemap-com-news-1.xml",
    "https://www.cnbc.com/sitemap_news.xml",
    "https://www.aljazeera.com/news-sitemap.xml",
    "https://www.france24.com/en/news-sitemap.xml",
    "https://www.euronews.com/sitemaps/en/latest-news.xml",
    "https://techcrunch.com/news-sitemap.xml",
    "https://www.theverge.com/sitemaps/google_news",
    "https://www.wired.com/sitemap-news.xml",
    "https://www.japantimes.co.jp/news-sitemap.xml",
    "https://www.thehindu.com/sitemap/googlenews/all/all.xml",
    "https://timesofindia.indiatimes.com/staticsitemap/toi/news-sitemap.xml",
    "https://www.channelnewsasia.com/sitemap-news.xml",
    "https://www.straitstimes.com/sitemap-news.xml",
    "https://www.abc.net.au/news/newssitemap.xml",
    "https://www.smh.com.au/sitemap-news.xml",
    "https://www.coindesk.com/arc/outboundfeeds/news-sitemap-index/?outputType=xml",
    "https://cointelegraph.com/news-sitemap.xml",
    "https://www.espn.com/googlenewssitemap",
    "https://www.scmp.com/sitemap_news.xml",
    "https://www.arabnews.com/news-sitemap.xml",
];

const DYNAMIC_GLOBAL_TOPICS: &[(&str, &str, &str)] = &[
    // (query, hl, gl:ceid_lang) — 100+ live worldwide breaking streams (when:1d)
    ("Jakarta", "id", "ID"), ("Surabaya", "id", "ID"), ("Bandung", "id", "ID"), ("Medan", "id", "ID"),
    ("Bali", "id", "ID"), ("Makassar", "id", "ID"), ("Semarang", "id", "ID"), ("Yogyakarta", "id", "ID"),
    ("IHSG", "id", "ID"), ("Rupiah", "id", "ID"), ("Bank Indonesia", "id", "ID"), ("BUMN", "id", "ID"),
    ("Pertamina", "id", "ID"), ("PLN", "id", "ID"), ("Telkom", "id", "ID"), ("GoTo", "id", "ID"),
    ("Prabowo", "id", "ID"), ("DPR", "id", "ID"), ("KPK", "id", "ID"), ("Polri", "id", "ID"),
    ("BMKG", "id", "ID"), ("Gempa", "id", "ID"), ("Banjir", "id", "ID"), ("Cuaca", "id", "ID"),
    ("Timnas Indonesia", "id", "ID"), ("Liga 1", "id", "ID"), ("MotoGP", "id", "ID"), ("Badminton", "id", "ID"),
    ("Harga Emas", "id", "ID"), ("Bitcoin", "id", "ID"), ("Otomotif", "id", "ID"), ("Mobil Listrik", "id", "ID"),
    ("Smartphone", "id", "ID"), ("Kecerdasan Buatan", "id", "ID"), ("Startup Indonesia", "id", "ID"), ("Pendidikan", "id", "ID"),
    ("Kesehatan", "id", "ID"), ("Kuliner", "id", "ID"), ("Wisata", "id", "ID"), ("Film Indonesia", "id", "ID"),
    // Global EN Breaking Topics across ALL regions
    ("OpenAI", "en-US", "US"), ("Google Gemini", "en-US", "US"), ("Anthropic Claude", "en-US", "US"), ("NVIDIA", "en-US", "US"),
    ("Apple", "en-US", "US"), ("Microsoft", "en-US", "US"), ("Tesla", "en-US", "US"), ("SpaceX", "en-US", "US"),
    ("Meta AI", "en-US", "US"), ("Amazon AWS", "en-US", "US"), ("Semiconductor", "en-US", "US"), ("Robotics", "en-US", "US"),
    ("Quantum Computing", "en-US", "US"), ("Cybersecurity", "en-US", "US"), ("Wall Street", "en-US", "US"), ("Federal Reserve", "en-US", "US"),
    ("Bitcoin Ethereum", "en-US", "US"), ("Gold Oil Price", "en-US", "US"), ("Inflation Economy", "en-US", "US"), ("Startup Funding", "en-US", "US"),
    ("United Nations", "en-US", "US"), ("European Union", "en-GB", "GB"), ("London UK", "en-GB", "GB"), ("Germany Berlin", "en-GB", "GB"),
    ("France Paris", "en-GB", "GB"), ("Ukraine Russia", "en-GB", "GB"), ("Middle East", "en-US", "US"), ("Saudi Arabia UAE", "en-US", "US"),
    ("China Beijing", "en-US", "US"), ("Japan Tokyo", "en-US", "US"), ("South Korea Seoul", "en-US", "US"), ("India Delhi", "en-IN", "IN"),
    ("Singapore ASEAN", "en-SG", "SG"), ("Australia Sydney", "en-AU", "AU"), ("Canada Toronto", "en-CA", "CA"), ("Brazil Mexico", "en-US", "US"),
    ("Africa Nigeria Kenya", "en-ZA", "ZA"), ("NASA Space", "en-US", "US"), ("Climate Energy", "en-US", "US"), ("Medicine Health", "en-US", "US"),
    ("Premier League", "en-GB", "GB"), ("Champions League", "en-GB", "GB"), ("NBA Basketball", "en-US", "US"), ("Formula 1", "en-GB", "GB"),
    ("Cinema Hollywood", "en-US", "US"), ("Gaming Esports", "en-US", "US"), ("Aviation Airlines", "en-US", "US"), ("Electric Vehicles", "en-US", "US"),
];

async fn fetch_news_sitemap(client: &Client, sitemap_url: &str, min_pub_ms: i64, cond_cache: &ConditionalCache) -> Vec<RssArticle> {
    let Some(xml) = fetch_text_conditional(
        client,
        sitemap_url,
        "Mozilla/5.0 (compatible; DeeperNova-NewsBot/4.0; +https://deepernova.com)",
        6,
        cond_cache,
    )
    .await
    else {
        return Vec::new();
    };

    let mut out = Vec::new();
    let now_check = now_ms();
    for block in xml.split("<url").skip(1).take(350) {
        let end = block.find("</url>").unwrap_or(block.len());
        let chunk = &block[..end];
        let loc = extract_xml_tag(chunk, "loc");
        if !loc.starts_with("http") {
            continue;
        }
        let pub_raw = {
            let p1 = extract_xml_tag(chunk, "news:publication_date");
            if !p1.is_empty() {
                p1
            } else {
                extract_xml_tag(chunk, "lastmod")
            }
        };
        let Some(pub_ms) = parse_rss_datetime_ms(&pub_raw) else {
            continue;
        };
        if pub_ms < min_pub_ms || pub_ms > now_check + 15 * 60 * 1000 {
            continue;
        }
        let canon = normalize_canonical_url(&loc);
        if url_has_older_date(&canon, min_pub_ms) {
            continue;
        }
        let mut title = extract_xml_tag(chunk, "news:title");
        if title.len() < 6 {
            // Derive readable title fallback from URL slug if sitemap omits news:title
            if let Some(slug) = canon.rsplit('/').find(|s| s.len() >= 10) {
                title = slug.replace(['-', '_'], " ").trim().to_string();
            }
        }
        if title.len() < 8 || is_spam_url_or_text(&canon, &title, "") {
            continue;
        }
        let domain = extract_domain(&canon);
        let (trust_score, is_verified) = domain_trust_score(&domain);
        let image_url = {
            let img = extract_xml_tag(chunk, "image:loc");
            if img.starts_with("http") { Some(img) } else { None }
        };
        out.push(RssArticle {
            url: canon,
            domain,
            title: title.chars().take(240).collect(),
            description: title.chars().take(400).collect(),
            full_content: String::new(),
            image_url,
            trust_score,
            is_verified,
            published_ms: pub_ms,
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
    let shared_dedup: Arc<std::sync::Mutex<DedupRegistry>> =
        Arc::new(std::sync::Mutex::new(DedupRegistry::prewarm_from_db(&db_path)));
    let cond_cache: ConditionalCache = Arc::new(std::sync::Mutex::new(std::collections::HashMap::with_capacity(512)));
    let shared_watermark = Arc::new(AtomicU64::new(load_or_init_watermark_ms(&db_path).max(0) as u64));
    let (tx, mut rx) = tokio::sync::mpsc::channel::<Vec<RssArticle>>(512);

    let prewarmed_cnt = shared_dedup.lock().map(|g| g.url_hashes.len()).unwrap_or(0);
    println!(
        "⚡ [HYPERSCALE ANTI-DUP D:\\ Worldwide Crawler] Active! Prewarmed={} hashes, 304-ETag=ON, AdaptiveBackoff=ON -> {}",
        prewarmed_cnt,
        db_path.display()
    );

    // ========================================================================
    // DEDICATED LOCK-FREE SQLITE WAL BATCH WRITER (500 articles/tx, lean RAM!)
    // ========================================================================
    {
        let db_writer = db_path.clone();
        let tel_writer = telemetry.clone();
        let wm_writer = shared_watermark.clone();
        tokio::spawn(async move {
            let mut buffer: Vec<RssArticle> = Vec::with_capacity(600);
            let mut interval = tokio::time::interval(Duration::from_millis(900));
            loop {
                tokio::select! {
                    maybe_batch = rx.recv() => {
                        match maybe_batch {
                            Some(mut b) => {
                                buffer.append(&mut b);
                                if buffer.len() < 400 {
                                    continue;
                                }
                            }
                            None => break,
                        }
                    }
                    _ = interval.tick() => {
                        if buffer.is_empty() {
                            continue;
                        }
                    }
                }

                let batch_to_write = std::mem::take(&mut buffer);
                let active_day_cutoff = wib_day_start_ms(wm_writer.load(Ordering::Relaxed) as i64);
                let db_save = db_writer.clone();
                let tel = tel_writer.clone();

                let (saved_info, newest_pub_ms): (Vec<(String, String, String)>, i64) = tokio::task::spawn_blocking(move || {
                    let mut inserted_logs = Vec::new();
                    let mut max_pub = active_day_cutoff;
                    let conn = match rusqlite::Connection::open(&db_save) {
                        Ok(c) => c,
                        Err(_) => return (inserted_logs, max_pub),
                    };
                    let _ = conn.execute_batch(
                        "PRAGMA busy_timeout = 10000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -32000; PRAGMA mmap_size = 134217728;"
                    );
                    let _ = conn.execute_batch("BEGIN IMMEDIATE;");
                    let now = now_ms();
                    let mut p_stmt = match conn.prepare(
                        "INSERT OR IGNORE INTO pages (
                            url, domain, title, description, headings, content,
                            lang, word_count, content_hash, status_code, latency_ms,
                            pagerank, crawled_at, published_at, lead_image_url,
                            trust_score, category, reading_time_min, schema_type, is_verified_trust
                        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 200, 35, 2.5, ?10, ?11, ?12, ?13, 'news', 3, 'NewsArticle', ?14)"
                    ) {
                        Ok(s) => s,
                        Err(_) => {
                            let _ = conn.execute_batch("ROLLBACK;");
                            return (inserted_logs, max_pub);
                        }
                    };
                    let mut fts_stmt = conn.prepare(
                        "INSERT INTO fts_pages (rowid, title, description, headings, content) VALUES (?1, ?2, ?3, ?4, ?5)"
                    ).ok();
                    let mut news_cache_stmt = conn.prepare(
                        "INSERT OR REPLACE INTO recent_news_cache (page_id, url, domain, title, description, lead_image_url, logo_url, pagerank, in_links_count, published_at, crawled_at, category)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, '', 2.5, 0, ?7, ?8, 'news')"
                    ).ok();
                    let mut img_stmt = conn.prepare(
                        "INSERT OR IGNORE INTO images (page_id, page_url, domain, image_url, alt_text, title, context_text, is_logo, width, height, created_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, 800, 450, ?8)"
                    ).ok();
                    let mut fts_img_stmt = conn.prepare(
                        "INSERT INTO fts_images (rowid, alt_text, title, context_text, domain) VALUES (?1, ?2, ?3, ?4, ?5)"
                    ).ok();

                    for art in &batch_to_write {
                        if art.published_ms < active_day_cutoff {
                            continue;
                        }
                        let clean_url = strip_tracking_url(&art.url);
                        let body_text = if art.full_content.len() >= art.description.len() {
                            &art.full_content
                        } else {
                            &art.description
                        };
                        let lang = if art.domain.ends_with(".id") || art.domain.contains("detik") || art.domain.contains("kompas") || art.domain.contains("tribun") || art.domain.contains("cnnindonesia") || art.domain.contains("cnbcindonesia") || art.domain.contains("liputan6") || art.domain.contains("antara") || art.domain.contains("tempo") || art.domain.contains("kumparan") {
                            "id"
                        } else {
                            "en"
                        };
                        // Cross-outlet anti-duplication hash: uses normalized headline (publisher suffix stripped!)
                        let norm_title = normalize_title_key(&art.title);
                        let chash = compute_content_hash("global", &norm_title, "");
                        let dup: bool = conn
                            .query_row("SELECT 1 FROM pages WHERE content_hash = ?1 OR url = ?2 LIMIT 1", rusqlite::params![&chash, &clean_url], |_| Ok(true))
                            .unwrap_or(false);
                        if dup {
                            continue;
                        }
                        let wc = body_text.split_whitespace().count() as i64 + art.title.split_whitespace().count() as i64;
                        if let Ok(changed) = p_stmt.execute(rusqlite::params![
                            &clean_url, &art.domain, &art.title, &art.description, &art.title, body_text,
                            lang, wc, &chash, now, art.published_ms, &art.image_url, art.trust_score, art.is_verified
                        ]) {
                            if changed == 1 {
                                let rowid = conn.last_insert_rowid();
                                if art.published_ms > max_pub {
                                    max_pub = art.published_ms;
                                }
                                if let Some(ref mut fs) = fts_stmt {
                                    let _ = fs.execute(rusqlite::params![rowid, &art.title, &art.description, &art.title, body_text]);
                                }
                                if let Some(ref mut ncs) = news_cache_stmt {
                                    let _ = ncs.execute(rusqlite::params![rowid, &clean_url, &art.domain, &art.title, &art.description, &art.image_url, art.published_ms, now]);
                                }
                                if let Some(ref img_u) = art.image_url {
                                    if let Some(ref mut ist) = img_stmt {
                                        if let Ok(ic) = ist.execute(rusqlite::params![
                                            rowid, &clean_url, &art.domain, img_u, &art.title, &art.title, &art.description, now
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
                                inserted_logs.push((clean_url, art.domain.clone(), art.title.clone()));
                            }
                        }
                    }
                    let _ = conn.execute_batch("COMMIT;");
                    if !inserted_logs.is_empty() && max_pub >= active_day_cutoff {
                        save_watermark_ms(&db_save, max_pub, inserted_logs.len() as u64);
                    }
                    (inserted_logs, max_pub)
                })
                .await
                .unwrap_or_default();

                if newest_pub_ms > wm_writer.load(Ordering::Relaxed) as i64 {
                    wm_writer.store(newest_pub_ms as u64, Ordering::Relaxed);
                }
                let count = saved_info.len() as u64;
                tel_writer.news_last_run.store(now_ms() as u64, Ordering::Relaxed);
                if count > 0 {
                    tel_writer.news_crawled.fetch_add(count, Ordering::Relaxed);
                    for (url, domain, title) in saved_info.into_iter().take(8) {
                        tel_writer.broadcast(
                            "crawl_log",
                            json!({
                                "url": url,
                                "domain": domain,
                                "title": format!("[GLOBAL-HYPER] {}", title),
                                "status": 200,
                                "latencyMs": 35,
                                "timestamp": now_ms(),
                                "source": "hyperscale-global"
                            }),
                        );
                    }
                }
            }
        });
    }

    // ========================================================================
    // ENGINE A: 220+ GLOBAL RSS TURBO ENGINE (304 ETag + 96x HTML + Adaptive Backoff)
    // ========================================================================
    {
        let client_a = client.clone();
        let db_a = db_path.clone();
        let paused_a = paused.clone();
        let dedup_a = shared_dedup.clone();
        let cond_a = cond_cache.clone();
        let wm_a = shared_watermark.clone();
        let tx_a = tx.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(400)).await;
            let mut feed_offset: usize = 0;
            let mut empty_streak: u64 = 0;
            loop {
                let lock_file = db_a.parent().unwrap_or_else(|| std::path::Path::new("D:\\deepernova-data")).join("backup_pause.lock");
                if paused_a.load(Ordering::Relaxed) || lock_file.exists() {
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    continue;
                }
                let active_day_cutoff = wib_day_start_ms(wm_a.load(Ordering::Relaxed) as i64);
                let batch_size = 96;
                let mut batch_feeds = Vec::with_capacity(batch_size);
                for i in 0..batch_size {
                    batch_feeds.push(NEWS_RSS_FEEDS[(feed_offset + i) % NEWS_RSS_FEEDS.len()]);
                }
                feed_offset = (feed_offset + batch_size) % NEWS_RSS_FEEDS.len();

                let futs = batch_feeds.into_iter().map(|u| {
                    let c = client_a.clone();
                    let cc = cond_a.clone();
                    async move { fetch_rss_feed(&c, u, active_day_cutoff, &cc).await }
                });
                let feed_results = futures_util::future::join_all(futs).await;
                let mut fresh_articles = Vec::new();
                if let Ok(mut guard) = dedup_a.lock() {
                    for art in feed_results.into_iter().flatten() {
                        if guard.try_claim(&art.url, &art.title) {
                            fresh_articles.push(art);
                        }
                    }
                }
                if !fresh_articles.is_empty() {
                    empty_streak = 0;
                    use futures_util::stream::{self, StreamExt};
                    let enriched: Vec<RssArticle> = stream::iter(fresh_articles)
                        .map(|art| {
                            let c = client_a.clone();
                            async move { enrich_article_full_text(&c, art).await }
                        })
                        .buffer_unordered(96)
                        .collect()
                        .await;
                    let _ = tx_a.send(enriched).await;
                    tokio::time::sleep(Duration::from_millis(500)).await;
                } else {
                    empty_streak = (empty_streak + 1).min(6);
                    tokio::time::sleep(Duration::from_secs((empty_streak * 2).min(12))).await;
                }
            }
        });
    }

    // ========================================================================
    // ENGINE B: GLOBAL LIVE NEWS SITEMAP ENGINE (304 ETag + 96x HTML + Adaptive Backoff)
    // ========================================================================
    {
        let client_b = client.clone();
        let db_b = db_path.clone();
        let paused_b = paused.clone();
        let dedup_b = shared_dedup.clone();
        let cond_b = cond_cache.clone();
        let wm_b = shared_watermark.clone();
        let tx_b = tx.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(700)).await;
            let mut sm_offset: usize = 0;
            let mut empty_streak: u64 = 0;
            loop {
                let lock_file = db_b.parent().unwrap_or_else(|| std::path::Path::new("D:\\deepernova-data")).join("backup_pause.lock");
                if paused_b.load(Ordering::Relaxed) || lock_file.exists() {
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    continue;
                }
                let active_day_cutoff = wib_day_start_ms(wm_b.load(Ordering::Relaxed) as i64);
                let batch_size = 16;
                let mut batch_sms = Vec::with_capacity(batch_size);
                for i in 0..batch_size {
                    batch_sms.push(GLOBAL_NEWS_SITEMAPS[(sm_offset + i) % GLOBAL_NEWS_SITEMAPS.len()]);
                }
                sm_offset = (sm_offset + batch_size) % GLOBAL_NEWS_SITEMAPS.len();

                let futs = batch_sms.into_iter().map(|u| {
                    let c = client_b.clone();
                    let cc = cond_b.clone();
                    async move { fetch_news_sitemap(&c, u, active_day_cutoff, &cc).await }
                });
                let sm_results = futures_util::future::join_all(futs).await;
                let mut fresh_articles = Vec::new();
                if let Ok(mut guard) = dedup_b.lock() {
                    for art in sm_results.into_iter().flatten() {
                        if guard.try_claim(&art.url, &art.title) {
                            fresh_articles.push(art);
                        }
                    }
                }
                if !fresh_articles.is_empty() {
                    empty_streak = 0;
                    use futures_util::stream::{self, StreamExt};
                    for chunk in fresh_articles.chunks(300) {
                        let owned: Vec<RssArticle> = chunk.iter().map(|a| RssArticle {
                            url: a.url.clone(),
                            domain: a.domain.clone(),
                            title: a.title.clone(),
                            description: a.description.clone(),
                            full_content: a.full_content.clone(),
                            image_url: a.image_url.clone(),
                            trust_score: a.trust_score,
                            is_verified: a.is_verified,
                            published_ms: a.published_ms,
                        }).collect();
                        let enriched: Vec<RssArticle> = stream::iter(owned)
                            .map(|art| {
                                let c = client_b.clone();
                                async move { enrich_article_full_text(&c, art).await }
                            })
                            .buffer_unordered(96)
                            .collect()
                            .await;
                        let _ = tx_b.send(enriched).await;
                    }
                    tokio::time::sleep(Duration::from_millis(800)).await;
                } else {
                    empty_streak = (empty_streak + 1).min(6);
                    tokio::time::sleep(Duration::from_secs((empty_streak * 2).min(12))).await;
                }
            }
        });
    }

    // ========================================================================
    // ENGINE C: DYNAMIC 100+ WORLDWIDE BREAKING TOPIC FLOOD ENGINE (304 ETag + Adaptive)
    // ========================================================================
    {
        let client_c = client.clone();
        let db_c = db_path.clone();
        let paused_c = paused.clone();
        let dedup_c = shared_dedup.clone();
        let cond_c = cond_cache.clone();
        let wm_c = shared_watermark.clone();
        let tx_c = tx.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(1000)).await;
            let mut t_offset: usize = 0;
            let mut empty_streak: u64 = 0;
            loop {
                let lock_file = db_c.parent().unwrap_or_else(|| std::path::Path::new("D:\\deepernova-data")).join("backup_pause.lock");
                if paused_c.load(Ordering::Relaxed) || lock_file.exists() {
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    continue;
                }
                let active_day_cutoff = wib_day_start_ms(wm_c.load(Ordering::Relaxed) as i64);
                let batch_size = 24;
                let mut urls = Vec::with_capacity(batch_size);
                for i in 0..batch_size {
                    let (q, hl, gl) = DYNAMIC_GLOBAL_TOPICS[(t_offset + i) % DYNAMIC_GLOBAL_TOPICS.len()];
                    let ceid_lang = if hl.starts_with("id") { "id" } else { "en" };
                    let enc_q = q.replace(' ', "+");
                    urls.push(format!(
                        "https://news.google.com/rss/search?q={}+when:1d&hl={}&gl={}&ceid={}:{}",
                        enc_q, hl, gl, gl, ceid_lang
                    ));
                }
                t_offset = (t_offset + batch_size) % DYNAMIC_GLOBAL_TOPICS.len();

                let futs = urls.into_iter().map(|u| {
                    let c = client_c.clone();
                    let cc = cond_c.clone();
                    async move { fetch_rss_feed(&c, &u, active_day_cutoff, &cc).await }
                });
                let res = futures_util::future::join_all(futs).await;
                let mut fresh_articles = Vec::new();
                if let Ok(mut guard) = dedup_c.lock() {
                    for mut art in res.into_iter().flatten() {
                        if guard.try_claim(&art.url, &art.title) {
                            art.full_content = art.description.clone();
                            fresh_articles.push(art);
                        }
                    }
                }
                if !fresh_articles.is_empty() {
                    empty_streak = 0;
                    let _ = tx_c.send(fresh_articles).await;
                    tokio::time::sleep(Duration::from_millis(600)).await;
                } else {
                    empty_streak = (empty_streak + 1).min(6);
                    tokio::time::sleep(Duration::from_secs((empty_streak * 2).min(12))).await;
                }
            }
        });
    }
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
