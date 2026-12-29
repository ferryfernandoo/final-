import { fetchWithLiveTunnel } from './_tunnel.js';

export const config = { runtime: 'edge' };

const BACKEND_ORIGIN = 'https://neo-retain-foto-manufacturing.trycloudflare.com';

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': req.headers.get('origin') || '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-device-id, Cache-Control',
        'Access-Control-Allow-Credentials': 'true'
      }
    });
  }

  const incomingUrl = new URL(req.url);
  const pathAndQuery = `${incomingUrl.pathname}${incomingUrl.search}`;

  const forwardHeaders = new Headers();
  for (const key of ['cookie', 'content-type', 'accept', 'x-device-id', 'authorization', 'user-agent', 'origin']) {
    const val = req.headers.get(key);
    if (val) forwardHeaders.set(key, val);
  }

  const hasBody = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
  const bodyBuf = hasBody ? await req.arrayBuffer().catch(() => null) : null;

  try {
    const upstreamResp = await fetchWithLiveTunnel(
      pathAndQuery,
      {
        method: req.method,
        headers: forwardHeaders,
        body: bodyBuf && bodyBuf.byteLength > 0 ? bodyBuf : undefined,
        redirect: 'manual'
      },
      BACKEND_ORIGIN
    );

    const respHeaders = new Headers({
      'Content-Type': upstreamResp.headers.get('content-type') || 'application/json',
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      'Vary': 'Cookie'
    });
    const setCookie = upstreamResp.headers.get('set-cookie');
    if (setCookie) respHeaders.set('set-cookie', setCookie);

    return new Response(upstreamResp.body, {
      status: upstreamResp.status,
      headers: respHeaders
    });
  } catch (_err) {
    return new Response(JSON.stringify({
      success: false,
      transientError: true,
      error: 'Database sementara tersambung ulang, mohon tunggu sebentar.'
    }), {
      status: 503,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      }
    });
  }
}
