export const config = {
  runtime: 'edge',
};

import activeTunnel from '../active_tunnel.json' assert { type: 'json' };

/**
 * DeeperNova Search — 100% Native Rust Search Engine Proxy (ZERO Google / Bing / SerpAPI).
 * Routes /api/search strictly to the user's own DeeperNova Rust Search DB (D:\deepernova-data\search_engine.db).
 */
export default async function handler(req) {
  const url = new URL(req.url);
  const query = url.searchParams.get('q') || url.searchParams.get('query') || '';
  const limit = url.searchParams.get('limit') || '10';
  const page = url.searchParams.get('page') || '1';
  const lang = url.searchParams.get('lang') || 'id';

  const base = (
    process.env.SEARCH_ENGINE_URL ||
    activeTunnel?.search ||
    activeTunnel?.searchEngineUrl ||
    ''
  ).replace(/\/+$/, '');

  if (!base || !query.trim()) {
    return new Response(
      JSON.stringify({
        status: 'success',
        api_version: 'v1',
        engine: 'deepernova-rust-search',
        query,
        total_results: 0,
        results: []
      }),
      { status: 200, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } }
    );
  }

  try {
    const upstream = `${base}/api/search?q=${encodeURIComponent(query)}&limit=${encodeURIComponent(limit)}&page=${encodeURIComponent(page)}&lang=${encodeURIComponent(lang)}`;
    const resp = await fetch(upstream, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(9500)
    });
    const body = await resp.text();
    return new Response(body, {
      status: resp.status,
      headers: {
        'Content-Type': resp.headers.get('content-type') || 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=60, stale-while-revalidate=120'
      }
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        status: 'error',
        engine: 'deepernova-rust-search',
        error: 'DeeperNova Search Engine sementara tidak terjangkau',
        query,
        results: []
      }),
      { status: 503, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } }
    );
  }
}
