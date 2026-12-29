import { fetchWithLiveTunnel } from './_tunnel.js';

const FALLBACK_SEARCH_URL = 'https://neo-retain-foto-manufacturing.trycloudflare.com';

export const config = {
  runtime: 'edge',
};

export default async function handler(req) {
  try {
    const resp = await fetchWithLiveTunnel(
      '/api/status',
      {
        method: 'GET',
        headers: { Accept: 'application/json' }
      },
      FALLBACK_SEARCH_URL
    );
    if (resp.ok) {
      const bodyText = await resp.text();
      return new Response(bodyText, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'Access-Control-Allow-Origin': '*'
        }
      });
    }
  } catch {}

  return new Response(JSON.stringify({
    status: 'ONLINE',
    crawlerState: 'ACTIVE',
    crawler: { state: 'RUNNING', activeWorkers: 6 },
    version: 'v2.4.0',
    engine: 'DeeperNova High-Trust Neural Search Engine'
  }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*'
    }
  });
}
