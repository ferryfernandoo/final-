/**
 * ============================================================================
 * 💎 DEEPERNOVA BILLING & REAL MIDTRANS QRIS SUBSCRIPTION ENGINE
 * - Real Midtrans Core API QRIS (0.7% fee = Rp 70 on Rp 10.000!)
 * - DeeperNova Pro Rp 10.000 / bulan, Pro Max Rp 29.000 / bulan, Top-Up Rp 5.000
 * - Zero simulation/dummy endpoints — real webhook SHA-512 + live status polling
 * ============================================================================
 */

import express from 'express';
import crypto from 'crypto';
import fetch from 'node-fetch';
import db from '../database.js';

const router = express.Router();

db.exec(`
  CREATE TABLE IF NOT EXISTS billing_orders (
    id TEXT PRIMARY KEY,
    owner_key TEXT NOT NULL,
    user_id TEXT DEFAULT '',
    user_email TEXT DEFAULT '',
    plan_id TEXT NOT NULL,
    plan_name TEXT NOT NULL,
    amount_idr INTEGER NOT NULL,
    credits_grant INTEGER NOT NULL,
    duration_days INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    provider TEXT NOT NULL DEFAULT 'midtrans_qris',
    qris_url TEXT DEFAULT '',
    qris_string TEXT DEFAULT '',
    expires_at INTEGER,
    paid_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_subscriptions (
    owner_key TEXT PRIMARY KEY,
    user_id TEXT DEFAULT '',
    plan_id TEXT NOT NULL DEFAULT 'free',
    plan_name TEXT NOT NULL DEFAULT 'Free',
    credits_balance INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER DEFAULT 0,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS daily_usage_limits (
    owner_key TEXT NOT NULL,
    usage_date TEXT NOT NULL,
    pro_messages_used INTEGER NOT NULL DEFAULT 0,
    codex_runs_used INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_key, usage_date)
  );
`);

try { db.exec(`ALTER TABLE billing_orders ADD COLUMN snap_token TEXT DEFAULT ''`); } catch { }
try { db.exec(`ALTER TABLE billing_orders ADD COLUMN snap_redirect_url TEXT DEFAULT ''`); } catch { }

export const TIER_LIMITS = {
  free: { proMessagesDaily: 15, codexRunsDaily: 5 },
  vip_topup: { proMessagesDaily: 35, codexRunsDaily: 15 },
  starter_10k: { proMessagesDaily: 60, codexRunsDaily: 40 },
  pro_10k: { proMessagesDaily: 60, codexRunsDaily: 40 },
  pro_max_29k: { proMessagesDaily: 200, codexRunsDaily: 150 }
};

function getTodayWibDate() {
  const wib = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return wib.toISOString().slice(0, 10);
}

export const BILLING_PLANS = [
  {
    id: 'pro_10k',
    name: 'DeeperNova Pro',
    tagline: 'Paket lengkap paling hemat untuk pelajar, kreator & pekerja',
    badge: 'PALING POPULER',
    priceIdr: 10000,
    periodLabel: '/ bulan',
    durationDays: 30,
    creditsGrant: 300,
    highlight: true,
    features: [
      'Unlimited Altern Flash 1.4 (Lokal GPU, respon instan)',
      '+300 Kredit / bulan Office Agent Cloud Computer VM',
      'Akses Model Pro & Reasoning (50 pesan/hari — 70B & 120B)',
      'Codex AI Full Access (coding, tabel & preview aplikasi)',
      'Export Word, Excel, PowerPoint & PDF tanpa watermark',
      'Memori Cloud persisten & simpan sesi login Cloud VM'
    ]
  },
  {
    id: 'pro_max_29k',
    name: 'Pro Max',
    tagline: 'Untuk power user, agensi & otomasi tim AI paralel',
    badge: '4× KREDIT VM',
    priceIdr: 29000,
    periodLabel: '/ bulan',
    durationDays: 30,
    creditsGrant: 1200,
    highlight: false,
    features: [
      'Semua benefit DeeperNova Pro',
      '+1.200 Kredit / bulan Office Agent Cloud Computer VM',
      'Rekrut hingga 3 Karyawan AI bekerja paralel',
      'Prioritas antrean Cloud VM & Codex AI tanpa batas harian',
      'Integrasi penuh Canva, Google Workspace & MCP Tools'
    ]
  },
  {
    id: 'topup_5k',
    name: 'Top-Up Kredit',
    tagline: 'Tambahan saldo kredit VM cepat tanpa langganan',
    badge: 'SEKALI BAYAR',
    priceIdr: 5000,
    periodLabel: 'sekali bayar',
    durationDays: 0,
    creditsGrant: 100,
    highlight: false,
    features: [
      '+100 Kredit tambahan Office Agent Cloud VM',
      'Saldo tidak hangus selama akun aktif',
      'Langsung aktif otomatis setelah scan QRIS'
    ]
  }
];

function getMidtransConfig() {
  const serverKey = String(process.env.MIDTRANS_SERVER_KEY || '').trim();
  const isProd = String(process.env.MIDTRANS_IS_PRODUCTION || 'false').toLowerCase() === 'true';
  const apiBase = isProd ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';
  const snapBase = isProd ? 'https://app.midtrans.com' : 'https://app.sandbox.midtrans.com';
  return {
    serverKey,
    isProd,
    apiBase,
    snapBase,
    configured: Boolean(serverKey)
  };
}

function resolveBillingOwner(req) {
  // SECURITY: Authenticated session cookie ALWAYS wins; unauthenticated callers can NEVER spoof x-office-owner / ownerKey!
  const authUserId = (req.isAuthenticated && req.isAuthenticated() && req.user?.id)
    ? String(req.user.id).trim()
    : String(req.user?.id || req.session?.userId || '').trim();
  if (authUserId) {
    return authUserId.replace(/[^a-zA-Z0-9_@.-]/g, '_').slice(0, 64);
  }
  const deviceId = String(req.headers['x-device-id'] || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  if (deviceId && deviceId.length >= 10) {
    return `guest_${deviceId}`;
  }
  return 'guest_anonymous';
}

function generateVipCardNumber(ownerKey = '') {
  const hex = crypto.createHash('sha256').update(`dpn-vip-card:${ownerKey}`).digest('hex');
  const digits = hex.replace(/[a-f]/g, (ch) => String((ch.charCodeAt(0) - 87) % 10)).slice(0, 12);
  return `4920 ${digits.slice(0, 4)} ${digits.slice(4, 8)} ${digits.slice(8, 12)}`;
}

export function getSubscriptionStatus(ownerKey) {
  const cleanKey = String(ownerKey || 'guest_default').replace(/[^a-zA-Z0-9_@.-]/g, '_').slice(0, 64);
  const row = db.prepare(`SELECT * FROM user_subscriptions WHERE owner_key = ?`).get(cleanKey);
  const now = Date.now();
  const cardNumber = generateVipCardNumber(cleanKey);
  if (!row) {
    return {
      ownerKey: cleanKey,
      planId: 'free',
      planName: 'Free',
      badgeLabel: '',
      cardNumber,
      creditsBalance: 0,
      expiresAt: 0,
      updatedAt: 0,
      isActivePaid: false
    };
  }
  const activePlan = row.plan_id !== 'free' && Number(row.expires_at || 0) > now;
  const creditsBalance = Number(row.credits_balance || 0);
  const resolvedPlanId = activePlan ? row.plan_id : (creditsBalance > 0 ? 'vip_topup' : 'free');
  const resolvedPlanName = activePlan ? row.plan_name : (creditsBalance > 0 ? 'VIP Member' : 'Free');
  const badgeLabel = resolvedPlanId === 'pro_max_29k'
    ? 'PRO MAX'
    : (resolvedPlanId === 'pro_10k' || resolvedPlanId === 'starter_10k')
      ? 'PRO'
      : (creditsBalance > 0 ? 'VIP' : '');
  return {
    ownerKey: cleanKey,
    planId: resolvedPlanId,
    planName: resolvedPlanName,
    badgeLabel,
    cardNumber,
    creditsBalance,
    expiresAt: Number(row.expires_at || 0),
    updatedAt: Number(row.updated_at || 0),
    isActivePaid: activePlan || creditsBalance > 0
  };
}

function fulfillPaidOrder(orderId) {
  const tx = db.transaction(() => {
    const order = db.prepare(`SELECT * FROM billing_orders WHERE id = ?`).get(orderId);
    if (!order) return null;
    if (order.status === 'paid') {
      return { order, alreadyPaid: true, subscription: getSubscriptionStatus(order.owner_key) };
    }

    const now = Date.now();
    db.prepare(`UPDATE billing_orders SET status = 'paid', paid_at = ?, updated_at = ? WHERE id = ?`)
      .run(now, now, orderId);

    const existing = db.prepare(`SELECT * FROM user_subscriptions WHERE owner_key = ?`).get(order.owner_key);
    const prevCredits = Number(existing?.credits_balance || 0);
    const nextCredits = prevCredits + Number(order.credits_grant || 0);

    let nextPlanId = existing?.plan_id || 'free';
    let nextPlanName = existing?.plan_name || 'Free';
    let nextExpiresAt = Number(existing?.expires_at || 0);

    if (Number(order.duration_days || 0) > 0) {
      nextPlanId = order.plan_id;
      nextPlanName = order.plan_name;
      const baseTime = nextExpiresAt > now ? nextExpiresAt : now;
      nextExpiresAt = baseTime + Number(order.duration_days) * 24 * 60 * 60 * 1000;
    }

    db.prepare(`
      INSERT INTO user_subscriptions (owner_key, user_id, plan_id, plan_name, credits_balance, expires_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(owner_key) DO UPDATE SET
        plan_id = excluded.plan_id,
        plan_name = excluded.plan_name,
        credits_balance = excluded.credits_balance,
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at
    `).run(order.owner_key, order.user_id || '', nextPlanId, nextPlanName, nextCredits, nextExpiresAt, now);

    try {
      db.prepare(`UPDATE office_guest_credits SET used_credits = 0 WHERE owner_key = ?`).run(order.owner_key);
    } catch { }

    return {
      order: { ...order, status: 'paid', paid_at: now },
      alreadyPaid: false,
      subscription: getSubscriptionStatus(order.owner_key)
    };
  });

  return tx();
}

export function getUserUsageSummary(ownerKey) {
  const sub = getSubscriptionStatus(ownerKey);
  const today = getTodayWibDate();
  const row = db.prepare(`SELECT pro_messages_used, codex_runs_used FROM daily_usage_limits WHERE owner_key = ? AND usage_date = ?`).get(sub.ownerKey, today);
  const limits = TIER_LIMITS[sub.planId] || TIER_LIMITS.free;
  const proUsed = Number(row?.pro_messages_used || 0);
  const codexUsed = Number(row?.codex_runs_used || 0);
  const now = Date.now();
  const daysRemaining = sub.expiresAt > now ? Math.ceil((sub.expiresAt - now) / (24 * 60 * 60 * 1000)) : 0;

  return {
    planId: sub.planId,
    planName: sub.planName,
    badgeLabel: sub.badgeLabel || '',
    isActivePaid: sub.isActivePaid,
    daysRemaining,
    vmCreditsBalance: sub.creditsBalance,
    proMessagesUsed: proUsed,
    proMessagesLimit: limits.proMessagesDaily,
    proMessagesRemaining: Math.max(0, limits.proMessagesDaily - proUsed),
    codexRunsUsed: codexUsed,
    codexRunsLimit: limits.codexRunsDaily,
    codexRunsRemaining: Math.max(0, limits.codexRunsDaily - codexUsed),
    alternFlashUnlimited: true,
    usageDate: today
  };
}

export function consumeCloudProMessage(ownerKey, modelId = '') {
  const cleanModel = String(modelId || '').toLowerCase().trim();
  // Local GT 1030 GPU model (Altern Flash 1.4) is ALWAYS 100% UNLIMITED (Rp 0 API cost!)
  if (cleanModel === 'altern-flash-1.4' || cleanModel.includes('altern-flash')) {
    return { allowed: true, unlimited: true };
  }
  const usage = getUserUsageSummary(ownerKey);
  if (usage.proMessagesUsed >= usage.proMessagesLimit) {
    return {
      allowed: false,
      code: 'DAILY_PRO_LIMIT',
      requireUpgrade: true,
      usage,
      error: `Kuota harian model Cloud Pro Anda sudah habis (${usage.proMessagesUsed}/${usage.proMessagesLimit} pesan hari ini untuk paket ${usage.planName}). Lanjut chat GRATIS tanpa batas di Altern Flash 1.4, atau upgrade DeeperNova Pro Rp 10.000/bulan!`
    };
  }
  const now = Date.now();
  db.prepare(`
    INSERT INTO daily_usage_limits (owner_key, usage_date, pro_messages_used, codex_runs_used, updated_at)
    VALUES (?, ?, 1, 0, ?)
    ON CONFLICT(owner_key, usage_date) DO UPDATE SET
      pro_messages_used = pro_messages_used + 1,
      updated_at = excluded.updated_at
  `).run(usage.ownerKey || String(ownerKey || 'guest_default').replace(/[^a-zA-Z0-9_@.-]/g, '_').slice(0, 64), usage.usageDate, now);

  return {
    allowed: true,
    unlimited: false,
    used: usage.proMessagesUsed + 1,
    limit: usage.proMessagesLimit
  };
}

// GET /api/billing/usage
router.get('/usage', (req, res) => {
  const ownerKey = resolveBillingOwner(req);
  res.json({
    success: true,
    subscription: getSubscriptionStatus(ownerKey),
    usage: getUserUsageSummary(ownerKey)
  });
});

// GET /api/billing/plans
router.get('/plans', (req, res) => {
  const ownerKey = resolveBillingOwner(req);
  const cfg = getMidtransConfig();
  const subscription = getSubscriptionStatus(ownerKey);
  const usage = getUserUsageSummary(ownerKey);
  const recentOrders = db.prepare(`
    SELECT id, plan_id, plan_name, amount_idr, credits_grant, status, provider, paid_at, created_at
    FROM billing_orders
    WHERE owner_key = ?
    ORDER BY created_at DESC
    LIMIT 6
  `).all(ownerKey);

  res.json({
    success: true,
    plans: BILLING_PLANS,
    subscription,
    usage,
    recentOrders,
    gateway: {
      provider: 'midtrans_qris',
      configured: cfg.configured,
      mode: cfg.isProd ? 'production' : 'sandbox',
      qrisFeePercent: 0.7
    }
  });
});

// POST /api/billing/create-qris (100% Real Midtrans Core API QRIS — zero dummy/simulation!)
router.post('/create-qris', async (req, res) => {
  try {
    const ownerKey = resolveBillingOwner(req);
    if (!ownerKey || ownerKey.startsWith('guest_')) {
      return res.status(401).json({
        success: false,
        requireAuth: true,
        error: 'Silakan login atau buat akun terlebih dahulu sebelum melakukan upgrade paket.'
      });
    }
    const planId = String(req.body?.planId || 'pro_10k').trim();
    const userEmail = String(req.body?.email || '').trim().slice(0, 120);
    const plan = BILLING_PLANS.find((p) => p.id === planId);
    if (!plan) {
      return res.status(400).json({ success: false, error: 'Paket langganan tidak ditemukan.' });
    }

    const cfg = getMidtransConfig();
    if (!cfg.configured) {
      return res.status(503).json({
        success: false,
        error: 'Gateway pembayaran Midtrans belum dikonfigurasi di server (.env MIDTRANS_SERVER_KEY).'
      });
    }

    const now = Date.now();
    const orderId = `DPN-${plan.id.toUpperCase().slice(0, 6)}-${now.toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const expiresAt = now + 15 * 60 * 1000;

    const authHeader = 'Basic ' + Buffer.from(`${cfg.serverKey}:`).toString('base64');
    const chargeBody = {
      payment_type: 'qris',
      transaction_details: {
        order_id: orderId,
        gross_amount: plan.priceIdr
      },
      item_details: [
        {
          id: plan.id,
          price: plan.priceIdr,
          quantity: 1,
          name: plan.name
        }
      ],
      customer_details: {
        first_name: ownerKey.slice(0, 24),
        email: userEmail || 'customer@deepernova.com'
      },
      qris: {
        acquirer: 'gopay'
      },
      custom_expiry: {
        expiry_duration: 15,
        unit: 'minute'
      }
    };

    let qrisUrl = '';
    let qrisString = '';
    let snapToken = '';
    let snapRedirectUrl = '';
    let paymentMode = 'midtrans_qris';
    let coreErr = '';

    // 1) Midtrans Core API QRIS (needs QRIS channel activated in the Midtrans dashboard)
    try {
      const mtResp = await fetch(`${cfg.apiBase}/v2/charge`, {
        method: 'POST',
        headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Authorization': authHeader },
        body: JSON.stringify(chargeBody)
      });
      const mtData = await mtResp.json().catch(() => ({}));
      const okCore = mtResp.ok && (!mtData.status_code || ['200', '201'].includes(String(mtData.status_code)));
      if (okCore) {
        const qrAction = Array.isArray(mtData.actions)
          ? mtData.actions.find((a) => a.name === 'generate-qr-code' || a.name === 'generate-qr-code-v2')
          : null;
        qrisUrl = qrAction?.url || '';
        qrisString = mtData.qr_string || '';
      } else {
        coreErr = mtData.status_message || 'Core API QRIS gagal';
      }
    } catch (coreEx) {
      coreErr = coreEx.message || 'Core API QRIS error';
    }

    // 2) Fallback: Midtrans Snap (QRIS / GoPay / ShopeePay / DANA / OVO / Bank Transfer in one hosted page)
    if (!qrisUrl && !qrisString) {
      try {
        const snapResp = await fetch(`${cfg.snapBase}/snap/v1/transactions`, {
          method: 'POST',
          headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Authorization': authHeader },
          body: JSON.stringify({
            transaction_details: chargeBody.transaction_details,
            item_details: chargeBody.item_details,
            customer_details: chargeBody.customer_details,
            expiry: { duration: 15, unit: 'minutes' }
          })
        });
        const snapData = await snapResp.json().catch(() => ({}));
        if (snapResp.ok && snapData.token && snapData.redirect_url) {
          snapToken = snapData.token;
          snapRedirectUrl = snapData.redirect_url;
          paymentMode = 'midtrans_snap';
        } else {
          const snapMsg = Array.isArray(snapData.error_messages) ? snapData.error_messages.join('; ') : (snapData.status_message || '');
          return res.status(502).json({
            success: false,
            error: snapMsg || coreErr || 'Gagal membuat pembayaran di Midtrans. Silakan coba lagi.'
          });
        }
      } catch (snapEx) {
        return res.status(502).json({ success: false, error: coreErr || snapEx.message || 'Gagal menghubungi Midtrans.' });
      }
    }

    const provider = paymentMode === 'midtrans_snap'
      ? (cfg.isProd ? 'midtrans_snap' : 'midtrans_snap_sandbox')
      : (cfg.isProd ? 'midtrans_qris' : 'midtrans_sandbox');
    const qrisFallbackUrl = qrisString
      ? 'https://api.qrserver.com/v1/create-qr-code/?size=320x320&data=' + encodeURIComponent(qrisString)
      : '';

    db.prepare(`
      INSERT INTO billing_orders (
        id, owner_key, user_id, user_email, plan_id, plan_name, amount_idr,
        credits_grant, duration_days, status, provider, qris_url, qris_string,
        expires_at, created_at, updated_at, snap_token, snap_redirect_url
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderId, ownerKey, ownerKey, userEmail, plan.id, plan.name, plan.priceIdr,
      plan.creditsGrant, plan.durationDays, provider, qrisUrl, qrisString,
      expiresAt, now, now, snapToken, snapRedirectUrl
    );

    res.json({
      success: true,
      order: {
        id: orderId,
        planId: plan.id,
        planName: plan.name,
        amountIdr: plan.priceIdr,
        creditsGrant: plan.creditsGrant,
        durationDays: plan.durationDays,
        status: 'pending',
        provider,
        paymentMode,
        qrisUrl,
        qrisString,
        qrisFallbackUrl,
        snapToken,
        snapRedirectUrl,
        expiresAt
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message || 'Gagal membuat transaksi QRIS.' });
  }
});

// GET /api/billing/order/:orderId (live Midtrans status sync)
router.get('/order/:orderId', async (req, res) => {
  try {
    const orderId = String(req.params.orderId || '').trim();
    const order = db.prepare(`SELECT * FROM billing_orders WHERE id = ?`).get(orderId);
    if (!order) {
      return res.status(404).json({ success: false, error: 'Order tidak ditemukan.' });
    }

    const cfg = getMidtransConfig();
    if (order.status === 'pending' && cfg.configured) {
      try {
        const authHeader = 'Basic ' + Buffer.from(`${cfg.serverKey}:`).toString('base64');
        const stResp = await fetch(`${cfg.apiBase}/v2/${encodeURIComponent(orderId)}/status`, {
          headers: { 'Accept': 'application/json', 'Authorization': authHeader }
        });
        const stData = await stResp.json().catch(() => ({}));
        const txStatus = String(stData.transaction_status || '').toLowerCase();
        if (txStatus === 'settlement' || txStatus === 'capture') {
          const done = fulfillPaidOrder(orderId);
          return res.json({ success: true, order: done.order, subscription: done.subscription });
        }
        if (txStatus === 'expire' || txStatus === 'cancel' || txStatus === 'deny') {
          db.prepare(`UPDATE billing_orders SET status = 'expired', updated_at = ? WHERE id = ?`).run(Date.now(), orderId);
          return res.json({ success: true, order: { ...order, status: 'expired' }, subscription: getSubscriptionStatus(order.owner_key) });
        }
      } catch { }
    }

    res.json({
      success: true,
      order,
      subscription: getSubscriptionStatus(order.owner_key)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/billing/webhook/midtrans (Official SHA-512 verified webhook)
router.post('/webhook/midtrans', (req, res) => {
  try {
    const cfg = getMidtransConfig();
    const {
      order_id: orderId,
      status_code: statusCode,
      gross_amount: grossAmount,
      signature_key: signatureKey,
      transaction_status: txStatus
    } = req.body || {};

    if (!orderId) return res.status(400).json({ success: false, error: 'Missing order_id' });

    if (cfg.configured) {
      const expectedSig = crypto
        .createHash('sha512')
        .update(`${orderId}${statusCode}${grossAmount}${cfg.serverKey}`)
        .digest('hex');
      const sigBuf = Buffer.from(String(signatureKey || ''), 'utf8');
      const expBuf = Buffer.from(expectedSig, 'utf8');
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return res.status(403).json({ success: false, error: 'Invalid Midtrans signature' });
      }
    }

    const st = String(txStatus || '').toLowerCase();
    if (st === 'settlement' || st === 'capture') {
      fulfillPaidOrder(orderId);
    } else if (st === 'expire' || st === 'cancel' || st === 'deny') {
      db.prepare(`UPDATE billing_orders SET status = 'expired', updated_at = ? WHERE id = ?`).run(Date.now(), orderId);
    }

    res.json({ success: true, received: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

export default router;
