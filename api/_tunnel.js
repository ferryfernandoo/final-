// ============================================================
// DeeperNova Vercel Edge — Zero-Redeploy Live Tunnel Resolver
// Normal path: 0ms overhead (uses cached/baked live tunnel).
// Rotation path: On 502/503/504/network error, immediately fetches
// the newest tunnel URL from the unlisted GitHub Gist updated by
// deepernova-rust-controller in ~300ms (no 25s Vercel rebuild wait!).
// ============================================================

const TUNNEL_GIST_ID = '6ba3a43b802d2b1aa3c13b60952e3195';
const TUNNEL_GIST_API_URL = `https://api.github.com/gists/${TUNNEL_GIST_ID}`;
const TUNNEL_GIST_RAW_URL =
  `https://gist.githubusercontent.com/ferryfernandoo/${TUNNEL_GIST_ID}/raw/deepernova_tunnel.json`;

let _cachedOrigin = '';
let _cachedAtMs = 0;
let _lastApiRefreshMs = 0;
const CACHE_TTL_MS = 12_000;
const API_REFRESH_COOLDOWN_MS = 8_000;

function isAllowedTunnelOrigin(rawUrl = '') {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return (
      h.endsWith('.trycloudflare.com') ||
      h.endsWith('.lhr.life') ||
      h === 'api.deepernova.com' ||
      h.endsWith('.deepernova.com')
    );
  } catch {
    return false;
  }
}

export async function getLiveTunnelOrigin(fallbackOrigin = '', forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && _cachedOrigin && now - _cachedAtMs < CACHE_TTL_MS) {
    return _cachedOrigin;
  }

  if (forceRefresh || !_cachedOrigin) {
    // 1. Primary: Real-time GitHub Gist REST API (0s CDN cache! Instant tunnel rotation visibility!)
    if (now - _lastApiRefreshMs >= API_REFRESH_COOLDOWN_MS) {
      _lastApiRefreshMs = now;
      try {
        const apiResp = await fetch(TUNNEL_GIST_API_URL, {
          method: 'GET',
          cache: 'no-store',
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'deepernova-edge'
          }
        });
        if (apiResp.ok) {
          const gistData = await apiResp.json();
          const contentRaw = String(gistData?.files?.['deepernova_tunnel.json']?.content || '')
            .replace(/^\uFEFF/, '')
            .trim();
          if (contentRaw) {
            const parsed = JSON.parse(contentRaw);
            const candidate = String(parsed?.backendUrl || parsed?.backend || '').replace(/\/+$/, '');
            if (isAllowedTunnelOrigin(candidate)) {
              _cachedOrigin = candidate;
              _cachedAtMs = now;
              return _cachedOrigin;
            }
          }
        }
      } catch {
        // Fall through to raw URL fallback
      }
    }

    // 2. Secondary: Raw Gist CDN URL (zero API rate limit)
    try {
      const resp = await fetch(`${TUNNEL_GIST_RAW_URL}?t=${now}`, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json, text/plain' }
      });
      if (resp.ok) {
        const raw = (await resp.text()).replace(/^\uFEFF/, '').trim();
        const data = JSON.parse(raw);
        const candidate = String(data?.backendUrl || data?.backend || '').replace(/\/+$/, '');
        if (isAllowedTunnelOrigin(candidate)) {
          _cachedOrigin = candidate;
          _cachedAtMs = now;
          return _cachedOrigin;
        }
      }
    } catch {
      // Fall through cleanly to baked-in fallbackOrigin
    }
  }

  return _cachedOrigin || String(fallbackOrigin || '').replace(/\/+$/, '');
}

/**
 * Fetch an upstream backend path with automatic zero-downtime tunnel failover.
 * Retries ONCE on the freshly fetched Gist tunnel if the first tunnel returns 502/503/504 or fails to connect.
 */
export async function fetchWithLiveTunnel(pathWithQuery, fetchInit = {}, fallbackOrigin = '') {
  const cleanFallback = String(fallbackOrigin || '').replace(/\/+$/, '');
  const firstOrigin = (_cachedOrigin && Date.now() - _cachedAtMs < CACHE_TTL_MS)
    ? _cachedOrigin
    : (cleanFallback || await getLiveTunnelOrigin(cleanFallback, true));

  const tryOrigins = [firstOrigin].filter(Boolean);
  let lastResp = null;
  let lastErr = null;

  for (let i = 0; i < 2; i++) {
    const origin = i === 0
      ? tryOrigins[0]
      : await getLiveTunnelOrigin(cleanFallback, true);

    if (!origin) continue;
    if (i === 1 && origin === tryOrigins[0] && cleanFallback && cleanFallback !== origin) {
      // Also try baked fallback if Gist returned the same failing origin
      try {
        return await fetch(`${cleanFallback}${pathWithQuery}`, fetchInit);
      } catch (e) {
        lastErr = e;
        break;
      }
    }
    if (i === 1 && origin === tryOrigins[0]) {
      break;
    }

    try {
      const resp = await fetch(`${origin}${pathWithQuery}`, fetchInit);
      if (resp.status >= 502 && resp.status <= 504) {
        lastResp = resp;
        continue; // Rotate immediately via Gist!
      }
      _cachedOrigin = origin;
      _cachedAtMs = Date.now();
      return resp;
    } catch (err) {
      lastErr = err;
    }
  }

  if (lastResp) return lastResp;
  throw lastErr || new Error('Live tunnel unreachable');
}
