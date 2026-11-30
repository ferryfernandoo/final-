export const config = {
  runtime: 'edge',
};

function isSafeImageTarget(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = (u.hostname || '').toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === '0.0.0.0' ||
      host === '::1' ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
      },
    });
  }

  const reqUrl = new URL(req.url);
  const targetUrl = (reqUrl.searchParams.get('url') || '').trim();
  if (!targetUrl || !isSafeImageTarget(targetUrl)) {
    return new Response('Invalid or forbidden image URL', { status: 400 });
  }

  try {
    const parsedTarget = new URL(targetUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    const upstream = await fetch(targetUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        'Referer': `${parsedTarget.origin}/`
      }
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      return new Response('Upstream image unavailable', { status: 404 });
    }

    const ctype = (upstream.headers.get('content-type') || '').toLowerCase();
    if (!ctype.startsWith('image/')) {
      return new Response('Target is not an image', { status: 415 });
    }

    const buf = await upstream.arrayBuffer();
    if (!buf || buf.byteLength < 80 || buf.byteLength > 8 * 1024 * 1024) {
      return new Response('Image size out of bounds', { status: 413 });
    }

    return new Response(buf, {
      status: 200,
      headers: {
        'Content-Type': ctype,
        'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
        'Access-Control-Allow-Origin': '*',
        'X-Content-Type-Options': 'nosniff'
      }
    });
  } catch {
    return new Response('Image proxy timeout or error', { status: 502 });
  }
}
