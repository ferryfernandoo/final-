/**
 * DeeperNova API Routes
 * OpenAI-compatible proxy endpoints powered by FreeLLM AI Gateway
 * Includes 1,000,000 Free Token Quota tracking
 */

import express from 'express';
import { apiProxyService } from '../apiProxyService.js';
import { userDb, apiKeyDb, apiLogDb } from '../database.js';

const router = express.Router();

// Global CORS middleware for public & authenticated API access from any origin
router.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Api-Key, X-Deepernova-Key, Api-Key');
  res.header('Access-Control-Allow-Credentials', 'true');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// In-memory 2-tier rate limiter & anonymous daily token cap
const rateBuckets = new Map(); // key -> { count, resetAt }
const anonDailyTokens = new Map(); // ip -> { used, resetAt }
const ANON_RPM_LIMIT = 8;
const AUTH_RPM_LIMIT = 60;
const ANON_DAILY_TOKEN_CAP = 15000;
const ANON_MAX_TOKENS_PER_REQ = 1024;

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(bucketKey, limitPerMin) {
  const now = Date.now();
  let b = rateBuckets.get(bucketKey);
  if (!b || now > b.resetAt) {
    b = { count: 0, resetAt: now + 60_000 };
    rateBuckets.set(bucketKey, b);
  }
  b.count += 1;
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets.entries()) {
      if (now > v.resetAt) rateBuckets.delete(k);
    }
  }
  return {
    allowed: b.count <= limitPerMin,
    remaining: Math.max(0, limitPerMin - b.count),
    resetInSec: Math.max(1, Math.ceil((b.resetAt - now) / 1000))
  };
}

function getAnonTokenUsage(ip) {
  const now = Date.now();
  let rec = anonDailyTokens.get(ip);
  if (!rec || now > rec.resetAt) {
    rec = { used: 0, resetAt: now + 24 * 60 * 60 * 1000 };
    anonDailyTokens.set(ip, rec);
  }
  return rec;
}

function extractOptionalApiKey(req) {
  const authHeader = req.headers.authorization;
  const xApiKey = req.headers['x-api-key'] || req.headers['api-key'] || req.headers['x-deepernova-key'];

  if (authHeader) {
    const trimmedAuth = authHeader.trim();
    const cleaned = /^bearer\s+/i.test(trimmedAuth)
      ? trimmedAuth.replace(/^bearer\s+/i, '').trim()
      : trimmedAuth;
    if (cleaned && !/^(null|undefined|none|anonymous|public)$/i.test(cleaned)) return cleaned;
  } else if (xApiKey) {
    const cleaned = String(xApiKey).trim();
    if (cleaned && !/^(null|undefined|none|anonymous|public)$/i.test(cleaned)) return cleaned;
  } else if (req.body && (req.body.api_key || req.body.apiKey)) {
    return String(req.body.api_key || req.body.apiKey).trim();
  } else if (req.query && (req.query.api_key || req.query.apiKey)) {
    return String(req.query.api_key || req.query.apiKey).trim();
  } else if (req.isAuthenticated && req.isAuthenticated() && req.user) {
    const keys = apiKeyDb.findByUserId(req.user.id);
    if (keys && keys.length > 0) return keys[0].key;
  }
  return null;
}

/**
 * Optional API Key middleware for public-hittable endpoints (/chat/completions, /models)
 * - With API Key: 60 req/min + UNLIMITED tokens
 * - Without API Key: 8 req/min + 15,000 tokens/day + max 1024 tokens/req
 */
const optionalApiKeyMiddleware = (req, res, next) => {
  const key = extractOptionalApiKey(req);
  const ip = getClientIp(req);
  if (key) {
    req.apiKey = key;
    req.isAnonymous = false;
    const rl = checkRateLimit(`auth:${key.slice(0, 24)}`, AUTH_RPM_LIMIT);
    res.setHeader('X-RateLimit-Tier', 'authenticated-unlimited');
    res.setHeader('X-RateLimit-Limit', String(AUTH_RPM_LIMIT));
    res.setHeader('X-RateLimit-Remaining', String(rl.remaining));
    res.setHeader('X-Token-Quota', 'unlimited');
    if (!rl.allowed) {
      return res.status(429).json({
        error: {
          message: `Rate limit exceeded (${AUTH_RPM_LIMIT} req/min). Retry in ${rl.resetInSec}s.`,
          type: 'rate_limit_error',
          code: 'RATE_LIMIT_EXCEEDED'
        }
      });
    }
  } else {
    req.apiKey = '__PUBLIC_ANONYMOUS__';
    req.isAnonymous = true;
    const rl = checkRateLimit(`anon:${ip}`, ANON_RPM_LIMIT);
    const tokRec = getAnonTokenUsage(ip);
    res.setHeader('X-RateLimit-Tier', 'public-anonymous');
    res.setHeader('X-RateLimit-Limit', String(ANON_RPM_LIMIT));
    res.setHeader('X-RateLimit-Remaining', String(rl.remaining));
    res.setHeader('X-Token-Quota', String(ANON_DAILY_TOKEN_CAP));
    res.setHeader('X-Token-Quota-Remaining', String(Math.max(0, ANON_DAILY_TOKEN_CAP - tokRec.used)));
    if (!rl.allowed) {
      return res.status(429).json({
        error: {
          message: `Public anonymous rate limit exceeded (${ANON_RPM_LIMIT} req/min). Sign up for a free DeeperNova API Key to unlock ${AUTH_RPM_LIMIT} req/min & UNLIMITED tokens.`,
          type: 'rate_limit_error',
          code: 'ANONYMOUS_RATE_LIMIT'
        }
      });
    }
    if (req.method === 'POST' && tokRec.used >= ANON_DAILY_TOKEN_CAP) {
      return res.status(429).json({
        error: {
          message: `Public anonymous daily token cap (${ANON_DAILY_TOKEN_CAP.toLocaleString()} tokens) reached. Create a free DeeperNova API Key for UNLIMITED tokens.`,
          type: 'rate_limit_error',
          code: 'ANONYMOUS_TOKEN_LIMIT'
        }
      });
    }
    if (req.method === 'POST' && req.body) {
      const requestedMax = Number(req.body.max_tokens || ANON_MAX_TOKENS_PER_REQ);
      req.body.max_tokens = Math.min(Math.max(64, requestedMax), ANON_MAX_TOKENS_PER_REQ);
    }
  }
  next();
};

/**
 * Strict Middleware: Requires API Key or active session (for /balance, /usage, /admin/stats)
 */
const apiKeyMiddleware = (req, res, next) => {
  const key = extractOptionalApiKey(req);
  if (!key) {
    return res.status(401).json({
      error: {
        message: 'Missing or invalid Authorization header. Pass Bearer <API_KEY> in the Authorization header or x-api-key.',
        type: 'invalid_request_error',
        code: 'unauthorized'
      }
    });
  }
  req.apiKey = key;
  next();
};

/**
 * POST /chat/completions (and /v1/chat/completions)
 * OpenAI compatible chat completion endpoint
 */
router.post('/chat/completions', optionalApiKeyMiddleware, async (req, res) => {
  try {
    const { stream } = req.body;

    if (stream) {
      try {
        const streamStartTime = Date.now();
        const streamResult = await apiProxyService.chatCompletionsStream(req.apiKey, req.body);
        const { stream: responseStream, auth, requestedModel } = streamResult;

        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('Access-Control-Allow-Origin', '*');

        let totalTokensFromStream = 0;
        let generatedTextLen = 0;

        responseStream.on('data', (chunk) => {
          const text = chunk.toString('utf8');
          const lines = text.split('\n');

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;

            if (trimmed.startsWith('data: ')) {
              const dataStr = trimmed.substring(6).trim();
              if (dataStr === '[DONE]') {
                res.write('data: [DONE]\n\n');
              } else {
                try {
                  const parsed = JSON.parse(dataStr);
                  parsed.model = requestedModel || 'qwen2.5-vl-72b';
                  parsed.owned_by = 'freellmapi';
                  if (parsed.usage?.total_tokens) {
                    totalTokensFromStream = parsed.usage.total_tokens;
                  }
                  if (parsed.choices?.[0]?.delta?.content) {
                    generatedTextLen += parsed.choices[0].delta.content.length;
                  }
                  res.write(`data: ${JSON.stringify(parsed)}\n\n`);
                } catch {
                  res.write(`${line}\n\n`);
                }
              }
            } else {
              res.write(`${line}\n`);
            }
          }
        });

        responseStream.on('end', () => {
          // If usage chunk was not sent by upstream, estimate tokens (4 chars/token)
          const consumedTokens = totalTokensFromStream > 0
            ? totalTokensFromStream
            : Math.max(10, Math.ceil((JSON.stringify(req.body.messages || []).length + generatedTextLen) / 4));

          if (auth.isDbKey) {
            try {
              userDb.consumeTokens(auth.user.id, consumedTokens);
              apiKeyDb.consumeTokens(auth.keyRecord.id, consumedTokens);
              console.log(`[Stream] Deducted ${consumedTokens} tokens for user ${auth.user.id}`);
            } catch (err) {
              console.warn('[Stream Token Deduction]', err.message);
            }

            try {
              apiLogDb.create(
                `log_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
                auth.keyRecord?.id || null,
                auth.user?.id || null,
                '/v1/chat/completions',
                requestedModel || 'qwen2.5-vl-72b',
                Math.ceil(JSON.stringify(req.body.messages || []).length / 4),
                Math.ceil(generatedTextLen / 4),
                consumedTokens,
                200,
                Date.now() - streamStartTime,
                req.ip,
                req.headers['user-agent']
              );
            } catch (logErr) {
              console.warn('[Stream Log Insert Error]', logErr.message);
            }
          }
          res.end();
        });

        responseStream.on('error', (error) => {
          console.error('[Stream Error]', error.message);
          res.write(`data: ${JSON.stringify({ error: error.message })}\n\n`);
          res.end();
        });

      } catch (streamError) {
        const statusCode = streamError.status || 500;
        return res.status(statusCode).json({
          error: {
            message: streamError.message || 'Stream initialization error',
            type: 'api_error',
            code: streamError.error_code || 'STREAM_ERROR'
          }
        });
      }
    } else {
      // Non-streaming response
      const result = await apiProxyService.chatCompletions(req.apiKey, req.body);
      if (req.isAnonymous) {
        const ip = getClientIp(req);
        const rec = getAnonTokenUsage(ip);
        const usedNow = Number(result?.usage?.total_tokens || 120);
        rec.used += usedNow;
        res.setHeader('X-Token-Quota-Remaining', String(Math.max(0, ANON_DAILY_TOKEN_CAP - rec.used)));
      }
      res.json(result);
    }
  } catch (error) {
    const statusCode = error.status || 500;
    res.status(statusCode).json({
      error: {
        message: error.message || 'Internal server error',
        type: 'api_error',
        code: error.error_code || 'INTERNAL_ERROR'
      }
    });
  }
});

/**
 * GET /models
 * OpenAI compatible models endpoint
 */
router.get('/models', optionalApiKeyMiddleware, async (req, res) => {
  try {
    const models = await apiProxyService.listModels(req.apiKey);
    res.json(models);
  } catch (error) {
    res.status(error.status || 500).json({
      error: {
        message: error.message,
        type: 'api_error',
        code: error.error_code || 'INTERNAL_ERROR'
      }
    });
  }
});

/**
 * GET /balance
 * Live remaining token balance for the user
 */
router.get('/balance', apiKeyMiddleware, async (req, res) => {
  try {
    const stats = await apiProxyService.getUsageStats(req.apiKey);
    res.json({
      success: true,
      token_quota: stats.token_quota,
      tokens_used: stats.tokens_used,
      remaining_tokens: stats.remaining_tokens,
      user_id: stats.user_id
    });
  } catch (error) {
    res.status(error.status || 500).json({
      error: {
        message: error.message,
        type: 'api_error',
        code: error.error_code || 'INTERNAL_ERROR'
      }
    });
  }
});

/**
 * GET /usage & GET /usage/history
 * Live usage statistics & 7-day token history
 */
router.get(['/usage', '/usage/history'], apiKeyMiddleware, async (req, res) => {
  try {
    const stats = await apiProxyService.getUsageStats(req.apiKey);
    res.json(stats);
  } catch (error) {
    res.status(error.status || 500).json({
      error: {
        message: error.message,
        type: 'api_error',
        code: error.error_code || 'INTERNAL_ERROR'
      }
    });
  }
});

/**
 * GET /admin/stats
 * Aggregated server-side metrics from api_usage_logs (requires authenticated API key or session)
 */
router.get('/admin/stats', apiKeyMiddleware, async (req, res) => {
  try {
    const summary = apiLogDb.getAdminSummary();
    // Redact sensitive PII (emails and raw IPs) in recent logs
    if (summary && Array.isArray(summary.recentLogs)) {
      summary.recentLogs = summary.recentLogs.map(log => ({
        ...log,
        userEmail: log.userEmail ? log.userEmail.replace(/^(..).*(@.*)$/, '$1***$2') : null,
        ipAddress: log.ipAddress ? log.ipAddress.replace(/\.\d+$/, '.xxx') : null
      }));
    }
    res.json({
      success: true,
      service: 'DeeperNova API Management Platform',
      timestamp: new Date().toISOString(),
      summary
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

/**
 * POST /test
 * Live interactive API Hit tester endpoint
 */
router.post('/test', apiKeyMiddleware, async (req, res) => {
  try {
    const prompt = req.body.prompt || 'Halo, perkenalkan model AI yang sedang berjalan secara singkat.';
    const model = req.body.model || 'qwen2.5-vl-72b';

    const startTime = Date.now();
    const result = await apiProxyService.chatCompletions(req.apiKey, {
      model,
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 300
    });
    const latency = Date.now() - startTime;

    res.json({
      success: true,
      status: 200,
      latency_ms: latency,
      model: result.model,
      reply: result.choices?.[0]?.message?.content || '',
      tokens_consumed: result.deepernova?.tokens_consumed || result.usage?.total_tokens || 0,
      remaining_tokens: result.deepernova?.remaining_tokens ?? 1000000,
      token_quota: result.deepernova?.token_quota ?? 1000000,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(error.status || 500).json({
      success: false,
      error: error.message,
      error_code: error.error_code || 'TEST_HIT_FAILED'
    });
  }
});

/**
 * GET /health
 */
router.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'FreeLLM Cloud AI Gateway',
    version: '1.5.0',
    timestamp: new Date().toISOString()
  });
});

/**
 * GET /docs
 */
router.get('/docs', (req, res) => {
  res.json({
    name: 'FreeLLM Cloud AI API',
    version: '1.5.0',
    description: 'High-speed OpenAI-compatible AI gateway powered by real FreeLLM models with 1 Million Free Tokens',
    base_url: 'https://api.deepernova.id/v1',
    endpoints: {
      'POST /v1/chat/completions': 'OpenAI-compatible chat completion endpoint',
      'GET /v1/models': 'List available models',
      'GET /v1/balance': 'Check remaining token balance out of 1,000,000 quota',
      'GET /v1/usage': 'Get usage statistics',
      'POST /v1/test': 'Interactive API test endpoint'
    },
    models: [
      { id: 'qwen2.5-vl-72b', description: 'Qwen 2.5 VL 72B — Ultra-fast multimodal text & vision (~1.2s)' },
      { id: 'nemotron-3-ultra-550b', description: 'NVIDIA Nemotron 3 Ultra 550B — 800K context high-capacity model (~1.1s)' },
      { id: 'nemotron-3.5-lightning', description: 'NVIDIA Nemotron 3.5 Lightning — 838K context fast model (~1.4s)' },
      { id: 'north-mini-code', description: 'Cohere North Mini Code — Instant coding & logic model (~0.8s)' },
      { id: 'free-router', description: 'FreeRouter Auto — Fastest automatic FreeLLM router (~1.0s)' },
      { id: 'nemotron-3.5-super-vl', description: 'NVIDIA Nemotron 3.5 Super VL — Deep analytical & long context' }
    ],
    free_quota: '1,000,000 input & output tokens per account'
  });
});

export default router;
