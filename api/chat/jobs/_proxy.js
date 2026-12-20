const FALLBACK_BACKEND_URL = 'https://synthetic-thanksgiving-advancement-equipment.trycloudflare.com';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-device-id',
};

export async function proxyChatJobs(req, targetPath) {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const incomingUrl = new URL(req.url);
  const cleanSearchParams = new URLSearchParams(incomingUrl.searchParams);
  cleanSearchParams.delete('jobId');
  const qs = cleanSearchParams.toString();

  // Single-hop direct to live tunnel FIRST (avoids double-proxy buffering via /api/upstream rewrite on Vercel!)
  const upstreamPath = targetPath.startsWith('/api/')
    ? `/api/upstream${targetPath.slice('/api'.length)}`
    : targetPath;
  const candidateUrls = Array.from(new Set([
    `${FALLBACK_BACKEND_URL}${targetPath}${qs ? `?${qs}` : ''}`,
    new URL(`${upstreamPath}${qs ? `?${qs}` : ''}`, incomingUrl.origin).toString()
  ]));

  const forwardHeaders = new Headers();
  for (const key of ['content-type', 'cookie', 'x-device-id', 'authorization', 'accept']) {
    const val = req.headers.get(key);
    if (val) forwardHeaders.set(key, val);
  }

  const hasBody = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
  const bodyBuffer = hasBody ? await req.arrayBuffer().catch(() => null) : null;

  let lastErr = null;
  for (const targetUrl of candidateUrls) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const upstreamResp = await fetch(targetUrl, {
          method: req.method,
          headers: forwardHeaders,
          body: bodyBuffer && bodyBuffer.byteLength > 0 ? bodyBuffer : undefined,
        });

        // Retry transiently on 502/503/504 before failing over to next route
        if (upstreamResp.status >= 502) {
          lastErr = new Error(`Upstream HTTP ${upstreamResp.status}`);
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 120));
            continue;
          }
          break;
        }

        const contentType = upstreamResp.headers.get('content-type') || 'application/json';
        const isSse = contentType.includes('text/event-stream');
        const respHeaders = new Headers(CORS_HEADERS);
        respHeaders.set('Content-Type', contentType);
        if (isSse) {
          respHeaders.set('Cache-Control', 'no-cache, no-transform');
          respHeaders.set('Connection', 'keep-alive');
          respHeaders.set('X-Accel-Buffering', 'no');
        } else {
          respHeaders.set('Cache-Control', 'no-store, no-cache, must-revalidate');
        }

        return new Response(upstreamResp.body, {
          status: upstreamResp.status,
          headers: respHeaders,
        });
      } catch (err) {
        lastErr = err;
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 120));
        }
      }
    }
  }

  return new Response(
    JSON.stringify({
      success: false,
      error: 'Server background job service temporarily unavailable',
      detail: lastErr?.message || 'Upstream connection failed',
    }),
    {
      status: 503,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    }
  );
}
