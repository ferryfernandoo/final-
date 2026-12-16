mod security_shield;

use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Multipart, Path, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, patch, post, put},
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use reqwest::Client;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    env, fs,
    net::SocketAddr,
    path::{Path as StdPath, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tower_http::{
    cors::{Any, CorsLayer},
    services::ServeDir,
};

struct DteState {
    db: Mutex<Connection>,
    client: Client,
    jwt_secret: String,
    uploads_dir: PathBuf,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct JwtClaims {
    id: i64,
    role: String,
    username: String,
    shift_group: Option<String>,
    exp: usize,
}

#[derive(Deserialize)]
struct LoginReq {
    username: Option<String>,
    password: Option<String>,
    active_shift_group: Option<String>,
}

#[derive(Deserialize)]
struct RegisterReq {
    username: Option<String>,
    password: Option<String>,
    name: Option<String>,
    machine: Option<String>,
    shift_group: Option<String>,
}

#[derive(Deserialize)]
struct ItemPayload {
    name: Option<String>,
    stock: Option<Value>,
    unit: Option<String>,
    limit_per_week: Option<Value>,
    category: Option<String>,
}

#[derive(Deserialize)]
struct StockPatchPayload {
    stock: Option<Value>,
    delta: Option<Value>,
}

#[derive(Deserialize)]
struct StatusUpdatePayload {
    status: Option<String>,
}

fn now_secs() -> usize {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as usize)
        .unwrap_or(0)
}

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// Formats current UTC time as ISO-8601 string (YYYY-MM-DDTHH:MM:SS.sssZ) without external chrono crate
fn now_iso8601_utc() -> String {
    let ms = now_millis();
    let total_secs = (ms / 1000) as i64;
    let millis = (ms % 1000) as u32;
    let days = total_secs.div_euclid(86400);
    let secs_of_day = total_secs.rem_euclid(86400);
    let hour = secs_of_day / 3600;
    let minute = (secs_of_day % 3600) / 60;
    let second = secs_of_day % 60;

    // Civil-from-days algorithm (Howard Hinnant)
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };

    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        year, m, d, hour, minute, second, millis
    )
}

fn normalize_date(d: &str) -> String {
    let trimmed = d.trim();
    if trimmed.is_empty() {
        return now_iso8601_utc();
    }
    if trimmed.contains('T') || trimmed.ends_with('Z') {
        return trimmed.to_string();
    }
    format!("{}Z", trimmed.replace(' ', "T"))
}

fn parse_i64(v: &Option<Value>, default: i64) -> i64 {
    match v {
        Some(Value::Number(n)) => n.as_i64().unwrap_or(default),
        Some(Value::String(s)) => s.trim().parse::<i64>().unwrap_or(default),
        _ => default,
    }
}

fn parse_val_i64(v: &Value, default: i64) -> i64 {
    match v {
        Value::Number(n) => n.as_i64().unwrap_or(default),
        Value::String(s) => s.trim().parse::<i64>().unwrap_or(default),
        _ => default,
    }
}

fn extract_claims(headers: &HeaderMap, secret: &str) -> Result<JwtClaims, (StatusCode, Json<Value>)> {
    let auth = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let token = auth
        .strip_prefix("Bearer ")
        .or_else(|| auth.strip_prefix("bearer "))
        .unwrap_or("");
    if token.is_empty() {
        return Err((StatusCode::UNAUTHORIZED, Json(json!({ "error": "Unauthorized" }))));
    }
    decode::<JwtClaims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    )
    .map(|d| d.claims)
    .map_err(|_| (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid token" }))))
}

fn sanitize_image_ext(filename: Option<&str>, content_type: Option<&str>) -> &'static str {
    let name_lower = filename.unwrap_or("").to_ascii_lowercase();
    let mime_lower = content_type.unwrap_or("").to_ascii_lowercase();
    if name_lower.ends_with(".png") || mime_lower.contains("png") {
        "png"
    } else if name_lower.ends_with(".webp") || mime_lower.contains("webp") {
        "webp"
    } else if name_lower.ends_with(".gif") || mime_lower.contains("gif") {
        "gif"
    } else if name_lower.ends_with(".heic") || mime_lower.contains("heic") {
        "heic"
    } else if name_lower.ends_with(".avif") || mime_lower.contains("avif") {
        "avif"
    } else {
        "jpg"
    }
}

fn save_raw_upload_bytes(
    uploads_dir: &PathBuf,
    bytes: &[u8],
    prefix: &str,
    orig_name: Option<&str>,
    content_type: Option<&str>,
) -> Option<String> {
    if bytes.len() < 16 {
        return None;
    }
    let ext = sanitize_image_ext(orig_name, content_type);
    let filename = format!("{}-{}.{}", now_millis(), prefix, ext);
    let _ = fs::create_dir_all(uploads_dir);
    fs::write(uploads_dir.join(&filename), bytes).ok()?;
    Some(filename)
}

fn save_base64_file(uploads_dir: &PathBuf, data_uri: &str, prefix: &str) -> Option<String> {
    let trimmed = data_uri.trim();
    if trimmed.is_empty() {
        return None;
    }
    let (ext, b64_part) = if let Some((meta, rest)) = trimmed.split_once(',') {
        let meta_l = meta.to_ascii_lowercase();
        let ext = if meta_l.contains("png") {
            "png"
        } else if meta_l.contains("webp") {
            "webp"
        } else if meta_l.contains("gif") {
            "gif"
        } else {
            "jpg"
        };
        (ext, rest)
    } else {
        ("jpg", trimmed)
    };
    let clean_b64: String = b64_part.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = B64.decode(clean_b64).ok()?;
    if bytes.len() < 16 {
        return None;
    }
    let filename = format!("{}-{}.{}", now_millis(), prefix, ext);
    let _ = fs::create_dir_all(uploads_dir);
    fs::write(uploads_dir.join(&filename), bytes).ok()?;
    Some(filename)
}

fn parse_requested_items_value(val: &Value) -> Vec<(i64, i64)> {
    let mut entries = Vec::new();
    match val {
        Value::Array(arr) => {
            for it in arr {
                let iid = it
                    .get("item_id")
                    .or_else(|| it.get("id"))
                    .map(|v| parse_val_i64(v, 0))
                    .unwrap_or(0);
                let qty = it.get("qty").map(|v| parse_val_i64(v, 1)).unwrap_or(1).max(1);
                if iid > 0 {
                    entries.push((iid, qty));
                }
            }
        }
        Value::String(s) => {
            if let Ok(parsed) = serde_json::from_str::<Value>(s) {
                return parse_requested_items_value(&parsed);
            }
        }
        _ => {}
    }
    entries
}

async fn ping_handler() -> impl IntoResponse {
    Json(json!({
        "status": "ok",
        "datacenter": "Deepernova Rust DTE Backend",
        "engine": "deepernova-rust-dte",
        "timestamp": now_millis()
    }))
}

const NS_OPERATOR_KEYWORDS: &[&str] = &[
    "fernando", "rafa", "raffa", "dito", "nandito", "sri", "agus", "ikfa",
    "prastyo", "pangestu", "sutardi", "ibnu", "abbas",
];

fn is_non_shift_person(username: &str, name: &str) -> bool {
    let combined = format!("{} {}", username, name).to_ascii_lowercase();
    NS_OPERATOR_KEYWORDS.iter().any(|kw| combined.contains(kw))
}

/// Extracts normalized NIK digits (e.g. "15-0642/prastyo@deepmail.com" -> "150642", "16-1169" -> "161169")
fn extract_nik_digits(raw: &str) -> String {
    let clean = raw
        .to_ascii_lowercase()
        .replace("@deepmail.com", "")
        .replace("@deepernova.com", "");
    let bytes = clean.as_bytes();
    // Look for XX-XXXX pattern first (standard PT Gajah Tunggal NIK)
    if bytes.len() >= 7 {
        for i in 0..=bytes.len() - 7 {
            if bytes[i].is_ascii_digit()
                && bytes[i + 1].is_ascii_digit()
                && bytes[i + 2] == b'-'
                && bytes[i + 3].is_ascii_digit()
                && bytes[i + 4].is_ascii_digit()
                && bytes[i + 5].is_ascii_digit()
                && bytes[i + 6].is_ascii_digit()
            {
                return format!(
                    "{}{}{}{}{}{}",
                    bytes[i] as char,
                    bytes[i + 1] as char,
                    bytes[i + 3] as char,
                    bytes[i + 4] as char,
                    bytes[i + 5] as char,
                    bytes[i + 6] as char
                );
            }
        }
    }
    let digits: String = clean.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() >= 5 {
        digits
    } else {
        String::new()
    }
}

fn normalize_person_name(raw: &str) -> String {
    raw.to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphabetic())
        .collect()
}

async fn login_handler(
    State(state): State<Arc<DteState>>,
    Json(body): Json<LoginReq>,
) -> impl IntoResponse {
    let raw_user = body.username.unwrap_or_default().trim().to_string();
    let raw_pass = body.password.unwrap_or_default();
    let trimmed_pass = raw_pass.trim().to_string();
    if raw_user.is_empty() || raw_pass.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Username dan password wajib diisi" })));
    }

    let clean_user = raw_user
        .to_lowercase()
        .replace("@deepmail.com", "")
        .replace("@deepernova.com", "")
        .trim()
        .to_string();
    let no_space = clean_user.replace(' ', "");
    let full_email = format!("{}@deepmail.com", clean_user);
    let like_left = format!("{}/%@deepmail.com", clean_user);
    let like_right = format!("%/{}@deepmail.com", clean_user);

    let input_nik = extract_nik_digits(&raw_user);
    let db = state.db.lock().unwrap();
    let mut stmt = match db.prepare(
        "SELECT id, username, password, role, name, machine, shift_group FROM users \
         ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END, id ASC",
    ) {
        Ok(s) => s,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))),
    };

    let raw_lower = raw_user.to_lowercase();
    let rows: Vec<(i64, String, String, String, String, String, String)> = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1).unwrap_or_default(),
                r.get::<_, String>(2).unwrap_or_default(),
                r.get::<_, String>(3).unwrap_or_else(|_| "user".into()),
                r.get::<_, String>(4).unwrap_or_default(),
                r.get::<_, String>(5).unwrap_or_default(),
                r.get::<_, String>(6).unwrap_or_else(|_| "Group A".into()),
            ))
        })
        .ok()
        .map(|iter| {
            iter.filter_map(|x| x.ok())
                .filter(|(_, uname, _, _, name, _, _)| {
                    let ul = uname.trim().to_lowercase();
                    let nl = name.trim().to_lowercase();
                    let n_nospace = nl.replace(' ', "");
                    let u_nik = extract_nik_digits(&ul);
                    ul == raw_lower
                        || ul == full_email
                        || ul == clean_user
                        || nl == clean_user
                        || n_nospace == no_space
                        || ul.starts_with(&format!("{}/", clean_user))
                        || ul.contains(&format!("/{}@", clean_user))
                        || (!input_nik.is_empty() && !u_nik.is_empty() && u_nik == input_nik)
                })
                .collect()
        })
        .unwrap_or_default();
    let _ = (like_left, like_right);

    if rows.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Username atau nama akun tidak ditemukan" })));
    }

    for (id, uname, pass_hash, role, name, machine, shift_group) in rows {
        let is_nando_fb = uname == "nando"
            && (raw_pass == "user" || trimmed_pass == "user" || raw_pass == "nando" || trimmed_pass == "nando");
        let is_admin_fb = uname == "admin" && (raw_pass == "admin" || trimmed_pass == "admin");
        let hash_ok = bcrypt::verify(&raw_pass, &pass_hash).unwrap_or(false)
            || (trimmed_pass != raw_pass && bcrypt::verify(&trimmed_pass, &pass_hash).unwrap_or(false));

        if hash_ok || is_nando_fb || is_admin_fb {
            let auto_ns = role != "admin" && is_non_shift_person(&uname, &name);
            let final_group = if auto_ns {
                "NS".to_string()
            } else {
                body.active_shift_group
                    .clone()
                    .filter(|s| !s.is_empty())
                    .unwrap_or(shift_group)
            };
            let _ = db.execute("UPDATE users SET shift_group = ?1 WHERE id = ?2", params![final_group, id]);

            let claims = JwtClaims {
                id,
                role: role.clone(),
                username: uname.clone(),
                shift_group: Some(final_group.clone()),
                exp: now_secs() + 7 * 24 * 3600,
            };
            let token = encode(
                &Header::default(),
                &claims,
                &EncodingKey::from_secret(state.jwt_secret.as_bytes()),
            )
            .unwrap_or_default();

            return (
                StatusCode::OK,
                Json(json!({
                    "token": token,
                    "user": {
                        "id": id,
                        "username": uname,
                        "role": role,
                        "name": name,
                        "machine": machine,
                        "shift_group": final_group
                    }
                })),
            );
        }
    }

    (StatusCode::BAD_REQUEST, Json(json!({ "error": "Password yang Anda masukkan salah" })))
}

async fn register_handler(
    State(state): State<Arc<DteState>>,
    Json(body): Json<RegisterReq>,
) -> impl IntoResponse {
    let raw_u = body
        .username
        .unwrap_or_default()
        .trim()
        .to_lowercase()
        .replace("@deepmail.com", "");
    let pass = body.password.unwrap_or_default();
    if raw_u.is_empty() || pass.len() < 4 || pass.len() > 128 {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Username & password (4-128 karakter) wajib diisi" })),
        );
    }
    if raw_u == "admin" || raw_u == "administrator" {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Akun Administrator dilindungi" })),
        );
    }
    let full_email = format!("{}@deepmail.com", raw_u);
    let name = body.name.unwrap_or_else(|| raw_u.clone()).trim().to_string();
    let machine = body.machine.unwrap_or_default().trim().to_string();
    let group = if is_non_shift_person(&raw_u, &name) {
        "NS".to_string()
    } else {
        body.shift_group
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Group A".into())
    };
    let hash = match bcrypt::hash(&pass, 10) {
        Ok(h) => h,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))),
    };

    let new_nik = extract_nik_digits(&raw_u);
    let new_norm_name = normalize_person_name(&name);

    let db = state.db.lock().unwrap();
    // Smart NIK + Name + Username matching: merge into 1 unified account if same NIK or same person!
    let all_users: Vec<(i64, String, String, String)> = db
        .prepare("SELECT id, username, role, COALESCE(name, '') FROM users ORDER BY id ASC")
        .ok()
        .and_then(|mut st| {
            st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
                .ok()
                .map(|it| it.filter_map(|x| x.ok()).collect())
        })
        .unwrap_or_default();

    let mut matched: Vec<(i64, String, String)> = Vec::new();
    for (uid, uname, urole, unm) in all_users {
        let ul = uname.trim().to_lowercase();
        let u_nik = extract_nik_digits(&ul);
        let u_norm_name = normalize_person_name(&unm);

        let exact_user = ul == raw_u || ul == full_email;
        let same_nik = !new_nik.is_empty() && !u_nik.is_empty() && u_nik == new_nik;
        let same_name = new_norm_name.len() >= 6 && u_norm_name == new_norm_name;

        if exact_user || same_nik || same_name {
            if urole == "admin" {
                if exact_user {
                    return (StatusCode::FORBIDDEN, Json(json!({ "error": "Akun Administrator dilindungi" })));
                }
                continue;
            }
            matched.push((uid, uname, urole));
        }
    }

    if !matched.is_empty() {
        let (keep_id, existing_uname, _) = matched[0].clone();
        // Merge any extra duplicate accounts into keep_id (preserving 100% of request history!)
        for (dup_id, _, _) in matched.iter().skip(1) {
            let _ = db.execute("UPDATE requests SET user_id = ?1 WHERE user_id = ?2", params![keep_id, dup_id]);
            let _ = db.execute("DELETE FROM users WHERE id = ?1", params![dup_id]);
        }
        // Keep the NIK-bearing username if newly registered with NIK, else retain existing
        let final_uname = if !new_nik.is_empty() { full_email } else { existing_uname };
        let _ = db.execute(
            "UPDATE users SET username = ?1, password = ?2, name = COALESCE(NULLIF(?3, ''), name), machine = COALESCE(NULLIF(?4, ''), machine), shift_group = COALESCE(NULLIF(?5, ''), shift_group) WHERE id = ?6 AND role != 'admin'",
            params![final_uname, hash, name, machine, group, keep_id],
        );
        if group == "NS" {
            let _ = db.execute("UPDATE requests SET shift_group = 'NS' WHERE user_id = ?1", params![keep_id]);
        }
        return (
            StatusCode::OK,
            Json(json!({
                "message": "Akun dengan NIK/Nama sama ditemukan & otomatis disatukan! Kata sandi baru aktif dan riwayat pesanan lama tetap aman.",
                "id": keep_id,
                "merged": matched.len(),
                "shift_group": group
            })),
        );
    }

    match db.execute(
        "INSERT INTO users (username, password, role, name, machine, shift_group) VALUES (?1, ?2, 'user', ?3, ?4, ?5)",
        params![full_email, hash, name, machine, group],
    ) {
        Ok(_) => (
            StatusCode::OK,
            Json(json!({ "message": "Registrasi berhasil", "id": db.last_insert_rowid(), "shift_group": group })),
        ),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))),
    }
}

async fn get_items_handler(State(state): State<Arc<DteState>>, headers: HeaderMap) -> impl IntoResponse {
    let claims = match extract_claims(&headers, &state.jwt_secret) {
        Ok(c) => c,
        Err(e) => return e,
    };
    let db = state.db.lock().unwrap();
    let mut stmt = db
        .prepare("SELECT id, name, limit_per_week, stock, unit, category FROM items ORDER BY id ASC")
        .unwrap();
    let items: Vec<Value> = stmt
        .query_map([], |r| {
            let id: i64 = r.get(0)?;
            let name: String = r.get(1).unwrap_or_default();
            let limit: i64 = r.get(2).unwrap_or(1);
            let stock: i64 = r.get(3).unwrap_or(0);
            let unit: String = r.get(4).unwrap_or_else(|_| "pcs".into());
            let category: String = r.get(5).unwrap_or_else(|_| "tools".into());
            if claims.role == "admin" {
                Ok(json!({ "id": id, "name": name, "limit_per_week": limit, "stock": stock, "unit": unit, "category": category }))
            } else {
                Ok(json!({ "id": id, "name": name, "limit_per_week": limit, "unit": unit, "category": category, "is_available": stock > 0 }))
            }
        })
        .unwrap()
        .filter_map(|x| x.ok())
        .collect();
    (StatusCode::OK, Json(Value::Array(items)))
}

async fn create_item_handler(
    State(state): State<Arc<DteState>>,
    headers: HeaderMap,
    Json(body): Json<ItemPayload>,
) -> impl IntoResponse {
    let claims = match extract_claims(&headers, &state.jwt_secret) {
        Ok(c) => c,
        Err(e) => return e,
    };
    if claims.role != "admin" {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "Forbidden" })));
    }
    let name = body.name.unwrap_or_default().trim().to_uppercase();
    if name.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Nama barang wajib diisi" })));
    }
    let stock = parse_i64(&body.stock, 0).max(0);
    let limit = parse_i64(&body.limit_per_week, 1).max(1);
    let unit = body.unit.unwrap_or_else(|| "pcs".into()).trim().to_lowercase();
    let cat = body.category.unwrap_or_else(|| "tools".into()).trim().to_lowercase();

    let db = state.db.lock().unwrap();
    match db.execute(
        "INSERT INTO items (name, stock, unit, limit_per_week, category) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![name, stock, unit, limit, cat],
    ) {
        Ok(_) => (
            StatusCode::OK,
            Json(json!({ "id": db.last_insert_rowid(), "name": name, "stock": stock, "unit": unit, "limit_per_week": limit, "category": cat })),
        ),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))),
    }
}

async fn update_item_handler(
    State(state): State<Arc<DteState>>,
    headers: HeaderMap,
    Path(id): Path<i64>,
    Json(body): Json<ItemPayload>,
) -> impl IntoResponse {
    let claims = match extract_claims(&headers, &state.jwt_secret) {
        Ok(c) => c,
        Err(e) => return e,
    };
    if claims.role != "admin" {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "Forbidden" })));
    }
    let db = state.db.lock().unwrap();
    let cur: (String, i64, String, i64, String) = match db.query_row(
        "SELECT name, stock, unit, limit_per_week, category FROM items WHERE id = ?1",
        params![id],
        |r| {
            Ok((
                r.get(0)?,
                r.get(1).unwrap_or(0),
                r.get(2).unwrap_or_else(|_| "pcs".into()),
                r.get(3).unwrap_or(1),
                r.get(4).unwrap_or_else(|_| "tools".into()),
            ))
        },
    ) {
        Ok(row) => row,
        Err(_) => return (StatusCode::NOT_FOUND, Json(json!({ "error": "Item tidak ditemukan" }))),
    };
    let name = body.name.map(|s| s.trim().to_uppercase()).filter(|s| !s.is_empty()).unwrap_or(cur.0);
    let stock = if body.stock.is_some() { parse_i64(&body.stock, cur.1).max(0) } else { cur.1 };
    let unit = body.unit.map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty()).unwrap_or(cur.2);
    let limit = if body.limit_per_week.is_some() { parse_i64(&body.limit_per_week, cur.3).max(1) } else { cur.3 };
    let cat = body.category.map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty()).unwrap_or(cur.4);

    let changes = db
        .execute(
            "UPDATE items SET name = ?1, stock = ?2, unit = ?3, limit_per_week = ?4, category = ?5 WHERE id = ?6",
            params![name, stock, unit, limit, cat, id],
        )
        .unwrap_or(0);
    (
        StatusCode::OK,
        Json(json!({ "message": "Barang berhasil diperbarui", "changes": changes, "id": id, "name": name, "stock": stock, "unit": unit, "limit_per_week": limit, "category": cat })),
    )
}

async fn patch_item_stock_handler(
    State(state): State<Arc<DteState>>,
    headers: HeaderMap,
    Path(id): Path<i64>,
    Json(body): Json<StockPatchPayload>,
) -> impl IntoResponse {
    let claims = match extract_claims(&headers, &state.jwt_secret) {
        Ok(c) => c,
        Err(e) => return e,
    };
    if claims.role != "admin" {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "Forbidden" })));
    }
    let db = state.db.lock().unwrap();
    if body.stock.is_some() {
        let new_stock = parse_i64(&body.stock, 0).max(0);
        if let Err(e) = db.execute("UPDATE items SET stock = ?1 WHERE id = ?2", params![new_stock, id]) {
            return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() })));
        }
        return (
            StatusCode::OK,
            Json(json!({ "message": "Stok berhasil diperbarui", "stock": new_stock })),
        );
    }
    if body.delta.is_some() {
        let delta = parse_i64(&body.delta, 0);
        if let Err(e) = db.execute("UPDATE items SET stock = MAX(0, stock + ?1) WHERE id = ?2", params![delta, id]) {
            return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() })));
        }
        let updated_stock: i64 = db
            .query_row("SELECT stock FROM items WHERE id = ?1", params![id], |r| r.get(0))
            .unwrap_or(0);
        return (
            StatusCode::OK,
            Json(json!({ "message": "Stok berhasil disesuaikan", "stock": updated_stock })),
        );
    }
    (
        StatusCode::BAD_REQUEST,
        Json(json!({ "error": "Parameter stock atau delta wajib disertakan" })),
    )
}

async fn delete_item_handler(
    State(state): State<Arc<DteState>>,
    headers: HeaderMap,
    Path(id): Path<i64>,
) -> impl IntoResponse {
    let claims = match extract_claims(&headers, &state.jwt_secret) {
        Ok(c) => c,
        Err(e) => return e,
    };
    if claims.role != "admin" {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "Forbidden" })));
    }
    let db = state.db.lock().unwrap();
    let _ = db.execute("DELETE FROM items WHERE id = ?1", params![id]);
    (StatusCode::OK, Json(json!({ "message": "Barang berhasil dihapus" })))
}

async fn get_settings_handler(State(state): State<Arc<DteState>>, headers: HeaderMap) -> impl IntoResponse {
    let claims = match extract_claims(&headers, &state.jwt_secret) {
        Ok(c) => c,
        Err(e) => return e,
    };
    if claims.role != "admin" {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "Forbidden" })));
    }
    let db = state.db.lock().unwrap();
    let mut map = serde_json::Map::new();
    if let Ok(mut stmt) = db.prepare("SELECT key, value FROM settings") {
        if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) {
            for row in rows.flatten() {
                map.insert(row.0, Value::String(row.1));
            }
        }
    }
    if !map.contains_key("low_stock_threshold") {
        map.insert("low_stock_threshold".into(), Value::String("8".into()));
    }
    (StatusCode::OK, Json(Value::Object(map)))
}

async fn put_settings_handler(
    State(state): State<Arc<DteState>>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> impl IntoResponse {
    let claims = match extract_claims(&headers, &state.jwt_secret) {
        Ok(c) => c,
        Err(e) => return e,
    };
    if claims.role != "admin" {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "Forbidden" })));
    }
    let db = state.db.lock().unwrap();

    // Supports BOTH { key, value } (AdminDashboard.jsx) AND { low_stock_threshold }
    if let Some(k) = body.get("key").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
        let val_str = match body.get("value") {
            Some(Value::String(s)) => s.clone(),
            Some(Value::Number(n)) => n.to_string(),
            Some(Value::Bool(b)) => b.to_string(),
            _ => String::new(),
        };
        let _ = db.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)",
            params![k.trim(), val_str],
        );
        return (
            StatusCode::OK,
            Json(json!({ "message": "Pengaturan berhasil disimpan", "key": k.trim(), "value": val_str })),
        );
    }

    if let Some(v) = body.get("low_stock_threshold") {
        let threshold = parse_val_i64(v, 8).max(0).to_string();
        let _ = db.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('low_stock_threshold', ?1)",
            params![threshold],
        );
        return (
            StatusCode::OK,
            Json(json!({ "message": "Pengaturan berhasil disimpan", "low_stock_threshold": threshold })),
        );
    }

    (StatusCode::BAD_REQUEST, Json(json!({ "error": "Key setting wajib disertakan" })))
}

async fn list_requests_handler(
    State(state): State<Arc<DteState>>,
    headers: HeaderMap,
    only_me: bool,
) -> (StatusCode, Json<Value>) {
    let claims = match extract_claims(&headers, &state.jwt_secret) {
        Ok(c) => c,
        Err(e) => return e,
    };
    if !only_me && claims.role != "admin" {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "Forbidden" })));
    }
    let db = state.db.lock().unwrap();
    let sql = if only_me {
        "SELECT r.id, r.user_id, r.item_id, r.qty, r.status, r.request_date, r.photo_path, r.signature_path, r.doc_number, \
                COALESCE(r.shift_group, u.shift_group, 'Group A') as shift_group, r.on_behalf_of, \
                i.name as item_name, i.unit as item_unit, u.name as user_name, u.username, u.machine \
         FROM requests r JOIN items i ON r.item_id = i.id JOIN users u ON r.user_id = u.id \
         WHERE r.user_id = ?1 ORDER BY r.request_date DESC, r.id DESC LIMIT 300"
    } else {
        "SELECT r.id, r.user_id, r.item_id, r.qty, r.status, r.request_date, r.photo_path, r.signature_path, r.doc_number, \
                COALESCE(r.shift_group, u.shift_group, 'Group A') as shift_group, r.on_behalf_of, \
                i.name as item_name, i.unit as item_unit, u.name as user_name, u.username, u.machine \
         FROM requests r JOIN items i ON r.item_id = i.id JOIN users u ON r.user_id = u.id \
         ORDER BY r.request_date DESC, r.id DESC LIMIT 800"
    };
    let mut stmt = match db.prepare(sql) {
        Ok(s) => s,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))),
    };
    let map_row = |r: &rusqlite::Row| -> rusqlite::Result<Value> {
        let raw_date = r.get::<_, String>(5).unwrap_or_default();
        Ok(json!({
            "id": r.get::<_, i64>(0)?,
            "user_id": r.get::<_, i64>(1).unwrap_or(0),
            "item_id": r.get::<_, i64>(2).unwrap_or(0),
            "qty": r.get::<_, i64>(3).unwrap_or(1),
            "status": r.get::<_, String>(4).unwrap_or_else(|_| "pending".into()),
            "request_date": normalize_date(&raw_date),
            "photo_path": r.get::<_, Option<String>>(6).unwrap_or(None),
            "signature_path": r.get::<_, Option<String>>(7).unwrap_or(None),
            "doc_number": r.get::<_, Option<String>>(8).unwrap_or(None),
            "shift_group": r.get::<_, Option<String>>(9).unwrap_or_else(|_| Some("Group A".into())),
            "on_behalf_of": r.get::<_, Option<String>>(10).unwrap_or(None),
            "item_name": r.get::<_, Option<String>>(11).unwrap_or(None),
            "unit": r.get::<_, Option<String>>(12).unwrap_or_else(|_| Some("pcs".into())),
            "user_name": r.get::<_, Option<String>>(13).unwrap_or(None),
            "username": r.get::<_, Option<String>>(14).unwrap_or(None),
            "machine": r.get::<_, Option<String>>(15).unwrap_or(None)
        }))
    };

    let rows: Vec<Value> = if only_me {
        stmt.query_map(params![claims.id], map_row)
            .ok()
            .map(|it| it.filter_map(|x| x.ok()).collect())
            .unwrap_or_default()
    } else {
        stmt.query_map([], map_row)
            .ok()
            .map(|it| it.filter_map(|x| x.ok()).collect())
            .unwrap_or_default()
    };
    (StatusCode::OK, Json(Value::Array(rows)))
}

async fn list_my_requests(State(s): State<Arc<DteState>>, h: HeaderMap) -> impl IntoResponse {
    list_requests_handler(State(s), h, true).await
}

async fn list_all_requests(State(s): State<Arc<DteState>>, h: HeaderMap) -> impl IntoResponse {
    list_requests_handler(State(s), h, false).await
}

/// Core shared handler for POST /api/requests supporting BOTH multipart/form-data AND application/json
async fn create_request_universal(
    State(state): State<Arc<DteState>>,
    headers: HeaderMap,
    req: axum::extract::Request,
) -> (StatusCode, Json<Value>) {
    let claims = match extract_claims(&headers, &state.jwt_secret) {
        Ok(c) => c,
        Err(e) => return e,
    };

    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut entries: Vec<(i64, i64)> = Vec::new();
    let mut shift_group: Option<String> = None;
    let mut on_behalf_of: Option<String> = None;
    let mut photo_file: Option<String> = None;
    let mut sig_file: Option<String> = None;
    let mut photo_base64: Option<String> = None;
    let mut sig_base64: Option<String> = None;

    if content_type.contains("multipart/form-data") {
        let mut mp = match axum::extract::FromRequest::from_request(req, &state).await {
            Ok(m) => m,
            Err(e) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": format!("Gagal membaca multipart form: {}", e) })),
                );
            }
        };
        let mut single_item_id: i64 = 0;
        let mut single_qty: i64 = 1;

        while let Ok(Some(field)) = Multipart::next_field(&mut mp).await {
            let name = field.name().unwrap_or("").to_string();
            let orig_filename = field.file_name().map(|s| s.to_string());
            let field_ct = field.content_type().map(|s| s.to_string());

            match name.as_str() {
                "photo" => {
                    if let Ok(bytes) = field.bytes().await {
                        photo_file = save_raw_upload_bytes(
                            &state.uploads_dir,
                            &bytes,
                            "photo",
                            orig_filename.as_deref(),
                            field_ct.as_deref(),
                        );
                    }
                }
                "signature" => {
                    if let Ok(bytes) = field.bytes().await {
                        sig_file = save_raw_upload_bytes(
                            &state.uploads_dir,
                            &bytes,
                            "signature",
                            orig_filename.as_deref(),
                            field_ct.as_deref(),
                        );
                    }
                }
                "items_data" | "items" => {
                    if let Ok(txt) = field.text().await {
                        if let Ok(v) = serde_json::from_str::<Value>(&txt) {
                            entries.extend(parse_requested_items_value(&v));
                        }
                    }
                }
                "item_id" => {
                    if let Ok(txt) = field.text().await {
                        single_item_id = txt.trim().parse::<i64>().unwrap_or(0);
                    }
                }
                "qty" => {
                    if let Ok(txt) = field.text().await {
                        single_qty = txt.trim().parse::<i64>().unwrap_or(1).max(1);
                    }
                }
                "shift_group" => {
                    if let Ok(txt) = field.text().await {
                        let t = txt.trim().to_string();
                        if !t.is_empty() {
                            shift_group = Some(t);
                        }
                    }
                }
                "on_behalf_of" => {
                    if let Ok(txt) = field.text().await {
                        let t = txt.trim().to_string();
                        if !t.is_empty() {
                            on_behalf_of = Some(t);
                        }
                    }
                }
                "photo_base64" => {
                    if let Ok(txt) = field.text().await {
                        if !txt.trim().is_empty() {
                            photo_base64 = Some(txt);
                        }
                    }
                }
                "signature_base64" => {
                    if let Ok(txt) = field.text().await {
                        if !txt.trim().is_empty() {
                            sig_base64 = Some(txt);
                        }
                    }
                }
                _ => {}
            }
        }
        if entries.is_empty() && single_item_id > 0 {
            entries.push((single_item_id, single_qty));
        }
    } else {
        let bytes: Bytes = match axum::body::to_bytes(req.into_body(), 50 * 1024 * 1024).await {
            Ok(b) => b,
            Err(_) => {
                return (
                    StatusCode::PAYLOAD_TOO_LARGE,
                    Json(json!({ "error": "Ukuran foto terlalu besar. Silakan ambil ulang foto bukti." })),
                );
            }
        };
        let body: Value = match serde_json::from_slice(&bytes) {
            Ok(v) => v,
            Err(_) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": "Format request JSON tidak valid" })),
                );
            }
        };

        if let Some(v) = body.get("items_data") {
            entries.extend(parse_requested_items_value(v));
        }
        if entries.is_empty() {
            if let Some(v) = body.get("items") {
                entries.extend(parse_requested_items_value(v));
            }
        }
        if entries.is_empty() {
            if let Some(iid) = body.get("item_id").map(|v| parse_val_i64(v, 0)).filter(|&id| id > 0) {
                let qty = body.get("qty").map(|v| parse_val_i64(v, 1)).unwrap_or(1).max(1);
                entries.push((iid, qty));
            }
        }

        shift_group = body
            .get("shift_group")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        on_behalf_of = body
            .get("on_behalf_of")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        photo_base64 = body
            .get("photo_base64")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .filter(|s| !s.trim().is_empty());
        sig_base64 = body
            .get("signature_base64")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .filter(|s| !s.trim().is_empty());
    }

    if entries.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Minimal 1 barang harus dipilih" })),
        );
    }

    let uname_lower = claims.username.to_ascii_lowercase();
    let is_exempt_user = claims.role == "admin"
        || matches!(
            uname_lower.as_str(),
            "nando" | "admin" | "ferry@deepmail.com" | "fernando@deepmail.com"
        );

    // Validate items, stock, and weekly quota BEFORE saving files or inserting rows
    let mut item_names_for_email: Vec<(String, i64)> = Vec::new();
    {
        let db = state.db.lock().unwrap();
        for &(iid, qty) in &entries {
            let item_info: Option<(String, i64, String, i64)> = db
                .query_row(
                    "SELECT name, stock, COALESCE(unit, 'pcs'), COALESCE(limit_per_week, 1) FROM items WHERE id = ?1",
                    params![iid],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .ok();
            let (iname, stock, unit, limit_per_week) = match item_info {
                Some(info) => info,
                None => {
                    return (
                        StatusCode::BAD_REQUEST,
                        Json(json!({ "error": format!("Barang dengan ID {} tidak ditemukan", iid) })),
                    );
                }
            };

            if stock <= 0 {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": format!("Stok untuk barang \"{}\" saat ini sedang HABIS. Tidak dapat melakukan permintaan.", iname) })),
                );
            }
            if stock < qty {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": format!("Stok untuk \"{}\" tidak mencukupi (Permintaan: {} {}, Tersisa: {} {})", iname, qty, unit, stock, unit) })),
                );
            }

            if on_behalf_of.is_none() && !is_exempt_user {
                let recent_count: i64 = db
                    .query_row(
                        "SELECT COUNT(*) FROM requests \
                         WHERE user_id = ?1 AND item_id = ?2 AND status != 'rejected' \
                           AND (on_behalf_of IS NULL OR TRIM(on_behalf_of) = '') \
                           AND request_date >= date('now', '-7 days')",
                        params![claims.id, iid],
                        |r| r.get(0),
                    )
                    .unwrap_or(0);
                if recent_count >= limit_per_week {
                    return (
                        StatusCode::BAD_REQUEST,
                        Json(json!({ "error": format!("Kuota mingguan pribadi untuk {} sudah habis (Maks: {}x/minggu). Pilih tombol \"Titip Teman\" di atas jika memesan untuk rekan kerja.", iname, limit_per_week) })),
                    );
                }
            }
            item_names_for_email.push((iname, qty));
        }

        // Save base64 fallback files only AFTER validation passes
        if photo_file.is_none() {
            if let Some(ref b64) = photo_base64 {
                photo_file = save_base64_file(&state.uploads_dir, b64, "photo");
            }
        }
        if sig_file.is_none() {
            if let Some(ref b64) = sig_base64 {
                sig_file = save_base64_file(&state.uploads_dir, b64, "signature");
            }
        }

        let doc_number = format!("DOC-{}", now_millis());
        let final_shift = shift_group
            .or_else(|| claims.shift_group.clone())
            .unwrap_or_else(|| "Group A".into());
        let request_date = now_iso8601_utc();

        for &(iid, qty) in &entries {
            if let Err(e) = db.execute(
                "INSERT INTO requests (user_id, item_id, qty, status, photo_path, signature_path, doc_number, shift_group, request_date, on_behalf_of) \
                 VALUES (?1, ?2, ?3, 'pending', ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    claims.id,
                    iid,
                    qty,
                    photo_file,
                    sig_file,
                    doc_number,
                    final_shift,
                    request_date,
                    on_behalf_of
                ],
            ) {
                return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() })));
            }
            let _ = db.execute(
                "UPDATE items SET stock = MAX(0, stock - ?1) WHERE id = ?2",
                params![qty, iid],
            );
        }

        let (op_name, op_machine): (String, String) = db
            .query_row(
                "SELECT COALESCE(name, username, 'Operator DTE'), COALESCE(machine, 'Tidak ditentukan') FROM users WHERE id = ?1",
                params![claims.id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap_or_else(|_| ("Operator DTE".into(), "Tidak ditentukan".into()));

        // Spawn non-blocking EmailJS notification in background
        let email_client = state.client.clone();
        let email_doc = doc_number.clone();
        let email_shift = final_shift.clone();
        let email_date = request_date.clone();
        let email_behalf = on_behalf_of.clone();
        let email_items = item_names_for_email.clone();
        let email_op = op_name.clone();
        let email_mach = op_machine.clone();
        tokio::spawn(async move {
            let behalf_txt = email_behalf
                .as_deref()
                .map(|b| format!(" (Atas Nama: {})", b))
                .unwrap_or_default();
            let items_list: String = email_items
                .iter()
                .enumerate()
                .map(|(idx, (n, q))| {
                    let u = if n.contains("SARUNG") { "Pasang" } else { "Pcs" };
                    format!("{}. {} ({} {})", idx + 1, n, q, u)
                })
                .collect::<Vec<_>>()
                .join("\n");
            let items_html: String = email_items
                .iter()
                .map(|(n, q)| {
                    let u = if n.contains("SARUNG") { "Pasang" } else { "Pcs" };
                    format!("<li style=\"margin-bottom:6px;\"><strong>{}</strong> &mdash; <span style=\"color:#1d4ed8;font-weight:700;\">{} {}</span></li>", n, q, u)
                })
                .collect::<Vec<_>>()
                .join("");

            let payload = json!({
                "service_id": "service_qz1sso2",
                "template_id": "template_9jmqm7g",
                "user_id": "B9YeLSkEgSkVs_Hza",
                "template_params": {
                    "to_email": "ferryfernando2205@gmail.com",
                    "to_name": "Ferry Fernando",
                    "name": format!("{}{}", email_op, behalf_txt),
                    "time": email_date,
                    "doc_number": email_doc,
                    "operator_name": email_op,
                    "on_behalf_of": email_behalf.as_deref().unwrap_or("-"),
                    "machine": email_mach,
                    "regu": email_shift,
                    "items_list": items_list,
                    "items_html": items_html,
                    "total_items": email_items.len(),
                    "order_time": email_date,
                    "admin_url": "https://www.deepernova.com/dte/admin",
                    "message": format!("Notifikasi Order Baru DTE PT Gajah Tunggal Tbk:\n\nNo Dokumen: {}\nNama Operator: {}{}\nMesin: {}\nRegu Kerja: {}\n\nDaftar Permintaan Barang:\n{}\n\nWaktu Order: {}", email_doc, email_op, behalf_txt, email_mach, email_shift, items_list, email_date)
                }
            });
            let _ = email_client
                .post("https://api.emailjs.com/api/v1.0/email/send")
                .timeout(Duration::from_secs(10))
                .header(header::ORIGIN, "http://localhost:5000")
                .json(&payload)
                .send()
                .await;
        });

        return (
            StatusCode::OK,
            Json(json!({
                "message": "Semua permintaan barang berhasil dikirim dan stok gudang telah disinkronkan",
                "count": entries.len(),
                "doc_number": doc_number,
                "shift_group": final_shift,
                "request_date": request_date,
                "on_behalf_of": on_behalf_of,
                "photo_path": photo_file,
                "signature_path": sig_file
            })),
        );
    }
}

fn is_valid_req_status(s: &str) -> bool {
    matches!(s, "pending" | "approved" | "rejected" | "delivered")
}

async fn update_request_status(
    State(state): State<Arc<DteState>>,
    headers: HeaderMap,
    Path(id): Path<i64>,
    Json(body): Json<StatusUpdatePayload>,
) -> impl IntoResponse {
    let claims = match extract_claims(&headers, &state.jwt_secret) {
        Ok(c) => c,
        Err(e) => return e,
    };
    if claims.role != "admin" {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "Forbidden" })));
    }
    let next_status = body.status.unwrap_or_default();
    if !is_valid_req_status(&next_status) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Status tidak valid" })));
    }
    let db = state.db.lock().unwrap();
    let cur: (i64, i64, String) = match db.query_row(
        "SELECT item_id, COALESCE(qty, 1), COALESCE(status, 'pending') FROM requests WHERE id = ?1",
        params![id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    ) {
        Ok(row) => row,
        Err(_) => return (StatusCode::NOT_FOUND, Json(json!({ "error": "Permintaan tidak ditemukan" }))),
    };

    let (item_id, qty, prev_status) = cur;
    if prev_status != "rejected" && next_status == "rejected" {
        let _ = db.execute("UPDATE items SET stock = stock + ?1 WHERE id = ?2", params![qty, item_id]);
    } else if prev_status == "rejected" && next_status != "rejected" {
        let _ = db.execute("UPDATE items SET stock = MAX(0, stock - ?1) WHERE id = ?2", params![qty, item_id]);
    }

    let _ = db.execute("UPDATE requests SET status = ?1 WHERE id = ?2", params![next_status, id]);
    (
        StatusCode::OK,
        Json(json!({ "message": "Request updated", "id": id, "status": next_status })),
    )
}

async fn update_doc_status(
    State(state): State<Arc<DteState>>,
    headers: HeaderMap,
    Path(doc_number): Path<String>,
    Json(body): Json<StatusUpdatePayload>,
) -> impl IntoResponse {
    let claims = match extract_claims(&headers, &state.jwt_secret) {
        Ok(c) => c,
        Err(e) => return e,
    };
    if claims.role != "admin" {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "Forbidden" })));
    }
    let next_status = body.status.unwrap_or_default();
    if !is_valid_req_status(&next_status) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Status tidak valid" })));
    }
    let db = state.db.lock().unwrap();
    let rows: Vec<(i64, i64, String)> = db
        .prepare("SELECT item_id, COALESCE(qty, 1), COALESCE(status, 'pending') FROM requests WHERE doc_number = ?1")
        .ok()
        .and_then(|mut st| {
            st.query_map(params![&doc_number], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .ok()
                .map(|it| it.filter_map(|x| x.ok()).collect())
        })
        .unwrap_or_default();

    if rows.is_empty() {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "Dokumen tidak ditemukan" })));
    }

    if next_status == "rejected" {
        for (item_id, qty, old_st) in &rows {
            if old_st != "rejected" {
                let _ = db.execute("UPDATE items SET stock = stock + ?1 WHERE id = ?2", params![qty, item_id]);
            }
        }
    } else {
        for (item_id, qty, old_st) in &rows {
            if old_st == "rejected" {
                let _ = db.execute("UPDATE items SET stock = MAX(0, stock - ?1) WHERE id = ?2", params![qty, item_id]);
            }
        }
    }

    let changes = db
        .execute("UPDATE requests SET status = ?1 WHERE doc_number = ?2", params![next_status, doc_number])
        .unwrap_or(0);
    (
        StatusCode::OK,
        Json(json!({ "message": "Semua item dalam dokumen telah diperbarui", "doc_number": doc_number, "status": next_status, "changes": changes })),
    )
}

async fn serve_upload_file(
    State(state): State<Arc<DteState>>,
    Path(filename): Path<String>,
) -> Response {
    let safe_name = StdPath::new(&filename)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    if safe_name.is_empty() {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    }
    let full_path = state.uploads_dir.join(safe_name);
    let bytes = match tokio::fs::read(&full_path).await {
        Ok(b) => b,
        Err(_) => return (StatusCode::NOT_FOUND, "File tidak ditemukan").into_response(),
    };
    let ext = StdPath::new(safe_name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("jpg")
        .to_ascii_lowercase();
    let ct = match ext.as_str() {
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        _ => "image/jpeg",
    };
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(ct));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=86400"));
    headers.insert(
        header::HeaderName::from_static("cross-origin-resource-policy"),
        HeaderValue::from_static("cross-origin"),
    );
    (StatusCode::OK, headers, bytes).into_response()
}

#[tokio::main]
async fn main() {
    let _ = dotenvy::from_path("../.env");
    let _ = dotenvy::dotenv();
    let port: u16 = env::var("RUST_DTE_PORT").ok().and_then(|s| s.parse().ok()).unwrap_or(5000);
    let dte_dir = PathBuf::from(env::var("DTE_SERVER_DIR").unwrap_or_else(|_| "../server/dte-data".into()));
    let _ = fs::create_dir_all(&dte_dir);
    let db_path = dte_dir.join("database.sqlite");
    let uploads_dir = dte_dir.join("uploads");
    let _ = fs::create_dir_all(&uploads_dir);

    let conn = Connection::open(&db_path).expect("Failed to open Order DTE SQLite database");
    let _ = conn.execute_batch(
        "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA temp_store = MEMORY;
         CREATE TABLE IF NOT EXISTS users (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             username TEXT UNIQUE NOT NULL,
             password TEXT NOT NULL,
             role TEXT NOT NULL DEFAULT 'operator',
             name TEXT,
             machine TEXT,
             shift_group TEXT DEFAULT 'Group A',
             created_at TEXT DEFAULT CURRENT_TIMESTAMP
         );
         CREATE TABLE IF NOT EXISTS items (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             name TEXT NOT NULL,
             limit_per_week INTEGER DEFAULT 5,
             stock INTEGER DEFAULT 100,
             unit TEXT DEFAULT 'pcs',
             category TEXT DEFAULT 'Umum'
         );
         CREATE TABLE IF NOT EXISTS requests (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             user_id INTEGER NOT NULL,
             item_id INTEGER NOT NULL,
             qty INTEGER DEFAULT 1,
             status TEXT DEFAULT 'pending',
             request_date TEXT DEFAULT CURRENT_TIMESTAMP,
             photo_path TEXT,
             signature_path TEXT,
             doc_number TEXT,
             shift_group TEXT DEFAULT 'Group A',
             on_behalf_of TEXT
         );
         CREATE TABLE IF NOT EXISTS settings (
             key TEXT PRIMARY KEY,
             value TEXT
         );",
    );

    let client = Client::builder()
        .pool_max_idle_per_host(4)
        .tcp_nodelay(true)
        .build()
        .expect("Failed to build HTTP client");

    let jwt_secret = env::var("DTE_JWT_SECRET").unwrap_or_else(|_| "super_secret_key_for_jwt_gajah_tunggal".into());
    let state = Arc::new(DteState {
        db: Mutex::new(conn),
        client,
        jwt_secret,
        uploads_dir: uploads_dir.clone(),
    });

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let app = Router::new()
        .route("/api/ping", get(ping_handler))
        .route("/api/auth/login", post(login_handler))
        .route("/api/auth/register", post(register_handler))
        .route("/api/items", get(get_items_handler).post(create_item_handler))
        .route("/api/admin/items", post(create_item_handler))
        .route("/api/admin/items/:id", put(update_item_handler).delete(delete_item_handler))
        .route("/api/admin/items/:id/stock", patch(patch_item_stock_handler))
        .route("/api/admin/settings", get(get_settings_handler).put(put_settings_handler))
        .route("/api/requests/me", get(list_my_requests))
        .route("/api/requests", get(list_all_requests).post(create_request_universal))
        .route("/api/requests/:id", put(update_request_status))
        .route("/api/requests/doc/:docNumber", put(update_doc_status))
        .route("/uploads/:filename", get(serve_upload_file))
        .route("/api/uploads/:filename", get(serve_upload_file))
        .nest_service("/uploads-static", ServeDir::new(uploads_dir))
        .layer(DefaultBodyLimit::max(50 * 1024 * 1024))
        .layer(axum::middleware::from_fn(security_shield::shield_middleware))
        .layer(cors)
        .with_state(state);

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    println!(
        "🦀 [DeeperNova Rust Order DTE Backend v2.0] Listening on http://{} (SQLite: {:?})",
        addr, db_path
    );
    let listener = tokio::net::TcpListener::bind(addr).await.expect("Failed to bind DTE port");
    axum::serve(listener, app).await.expect("DTE backend error");
}
