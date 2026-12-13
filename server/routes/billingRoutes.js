/**
 * ============================================================================
 * 💎 DEEPERNOVA BILLING & MIDTRANS QRIS PAYMENT ENGINE
 * - Supports Indonesian Individual accounts (KTP only, no PT/CV needed!)
 * - QRIS Only (0.7% fee = Rp 70 on Rp 10.000 -> Rp 9.930 net profit!)
 * - Auto-activates subscription & credits via Midtrans SHA-512 Webhook + Polling
 * - Built-in Sandbox simulator when MIDTRANS_IS_PRODUCTION !== 'true'
 * ============================================================================
 */

import express from 'express';
import crypto from 'crypto';
import fetch from 'node-fetch';
import db from '../database.js';

const router = express.Router();

// Initialize SQLite WAL billing tables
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
`);

export const BILLING_PLANS = [
  {
    id: 'starter_10k',
    name: 'Starter',
    badge: 'PALING LARIS',
    priceIdr: 10000,
    periodLabel: '/ bulan',
    durationDays: 30,
    creditsGrant: 300,
    highlight: true,
    features: [
      'Unlimited Altern Flash 1.4 (Lokal GPU)',
      '+300 Kredit Office Agent Cloud VM',
      '50 pesan/hari Model Pro & Reasoning',
      'Export DOCX / XLSX / PPTX tanpa watermark',
      'Bayar cepat via QRIS (GoPay, DANA, OVO, Bank)'
    ]
  },
  {
    id: 'pro_29k',
    name: 'Pro Studio',
    badge: 'POWER USER',
    priceIdr: 29000,
    periodLabel: '/ bulan',
    durationDays: 30,
    creditsGrant: 1200,
    highlight: false,
    features: [
      'Semua fitur paket Starter',
      '+1.200 Kredit Office Agent Cloud VM',
      'Rekrut hingga 3 Karyawan AI paralel',
      'Prioritas antrean VM & Codex AI penuh',
      'Simpan sesi login Canva & Google Workspace'
    ]
  },
  {
    id: 'topup_5k',
    name: 'Top-Up Kredit',
    badge: 'ECERAN',
    priceIdr: 5000,
    periodLabel: 'sekali bayar',
    durationDays: 0,
    creditsGrant: 100,
    highlight: false,
    features: [
      '+100 Kredit Office Agent Cloud VM',
      'Kredit tidak hangus selama akun aktif',
      'Cocok untuk tugas mendadak & riset cepat'
    ]
  }
];

function getMidtransConfig() {
  const serverKey = String(process.env.MIDTRANS_SERVER_KEY || '').trim();
  const isProd = String(process.env.MIDTRANS_IS_PRODUCTION || 'false').toLowerCase() === 'true';
  const apiBase = isProd ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';
  return {
    serverKey,
    isProd,
    apiBase,
    configured: Boolean(serverKey)
  };
}

function resolveBillingOwner(req) {
  const headerOwner = String(req.headers['x-office-owner'] || '').trim();
  const deviceId = String(req.headers['x-device-id'] || '').trim();
  const bodyOwner = String(req.body?.ownerKey || req.query?.ownerKey || '').trim();
  const raw = headerOwner || bodyOwner || (deviceId ? `guest_${deviceId}` : 'guest_default');
  return raw.replace(/[^a-zA-Z0-9_@.-]/g, '_').slice(0, 64);
}

export function getSubscriptionStatus(ownerKey) {
  const cleanKey = String(ownerKey || 'guest_default').replace(/[^a-zA-Z0-9_@.-]/g, '_').slice(0, 64);
  const row = db.prepare(`SELECT * FROM user_subscriptions WHERE owner_key = ?`).get(cleanKey);
  const now = Date.now();
  if (!row) {
    return {
      ownerKey: cleanKey,
      planId: 'free',
      planName: 'Free',
      creditsBalance: 0,
      expiresAt: 0,
      isActivePaid: false
    };
  }
  const activePlan = row.plan_id !== 'free' && Number(row.expires_at || 0) > now;
  return {
    ownerKey: cleanKey,
    planId: activePlan ? row.plan_id : 'free',
    planName: activePlan ? row.plan_name : 'Free',
    creditsBalance: Number(row.credits_balance || 0),
    expiresAt: Number(row.expires_at || 0),
    isActivePaid: activePlan || Number(row.credits_balance || 0) > 0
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

    // Also reset guest office credit usage if applicable so user immediately feels unlocked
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

// GET /api/billing/plans
router.get('/plans', (req, res) => {
  const ownerKey = resolveBillingOwner(req);
  const cfg = getMidtransConfig();
  const subscription = getSubscriptionStatus(ownerKey);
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
    recentOrders,
    gateway: {
      provider: 'midtrans_qris',
      configured: cfg.configured,
      mode: cfg.configured ? (cfg.isProd ? 'production' : 'sandbox') : 'demo_sandbox',
      qrisFeePercent: 0.7
    }
  });
});

// POST /api/billing/create-qris
router.post('/create-qris', async (req, res) => {
  try {
    const ownerKey = resolveBillingOwner(req);
    const planId = String(req.body?.planId || 'starter_10k').trim();
    const userEmail = String(req.body?.email || '').trim().slice(0, 120);
    const plan = BILLING_PLANS.find((p) => p.id === planId);
    if (!plan) {
      return res.status(400).json({ success: false, error: 'Paket tidak ditemukan.' });
    }

    const now = Date.now();
    const orderId = `DPN-${plan.id.toUpperCase().slice(0, 6)}-${now.toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const expiresAt = now + 15 * 60 * 1000; // 15 minutes QRIS expiry
    const cfg = getMidtransConfig();

    let qrisUrl = '';
    let qrisString = '';
    let provider = 'demo_sandbox';

    if (cfg.configured) {
      // Real Midtrans Core API QRIS Charge (0.7% fee, instant QRIS!)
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
            name: `DeeperNova ${plan.name}`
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

      const mtResp = await fetch(`${cfg.apiBase}/v2/charge`, {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json',
          'Authorization': authHeader
        },
        body: JSON.stringify(chargeBody)
      });
      const mtData = await mtResp.json().catch(() => ({}));
      if (!mtResp.ok || (mtData.status_code && !['200', '201'].includes(String(mtData.status_code)))) {
        return res.status(502).json({
          success: false,
          error: mtData.status_message || 'Gagal membuat QRIS di Midtrans. Cek MIDTRANS_SERVER_KEY Anda.'
        });
      }

      const qrAction = Array.isArray(mtData.actions)
        ? mtData.actions.find((a) => a.name === 'generate-qr-code' || a.name === 'generate-qr-code-v2')
        : null;
      qrisUrl = qrAction?.url || '';
      qrisString = mtData.qr_string || '';
      provider = cfg.isProd ? 'midtrans_qris' : 'midtrans_sandbox';
    } else {
      // Clean Demo Sandbox QRIS so owner can test the full checkout UX before pasting Midtrans key
      qrisString = `00020101021226580014ID.DEEPERNOVA.WWW01189360000000000000000215${orderId}5204581553033605405${plan.priceIdr}5802ID5913DEEPERNOVA AI6007JAKARTA6304ABCD`;
      qrisUrl = `https://api.qrserver.com/v1/create-qr-code/?size=260x260&margin=12&data=${encodeURIComponent(qrisString)}`;
      provider = 'demo_sandbox';
    }

    db.prepare(`
      INSERT INTO billing_orders (
        id, owner_key, user_id, user_email, plan_id, plan_name, amount_idr,
        credits_grant, duration_days, status, provider, qris_url, qris_string,
        expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)
    `).run(
      orderId, ownerKey, ownerKey, userEmail, plan.id, plan.name, plan.priceIdr,
      plan.creditsGrant, plan.durationDays, provider, qrisUrl, qrisString,
      expiresAt, now, now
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
        qrisUrl,
        qrisString,
        expiresAt,
        canSimulateSandbox: !cfg.isProd
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message || 'Gagal membuat transaksi QRIS.' });
  }
});

// GET /api/billing/order/:orderId (with live Midtrans status sync!)
router.get('/order/:orderId', async (req, res) => {
  try {
    const orderId = String(req.params.orderId || '').trim();
    const order = db.prepare(`SELECT * FROM billing_orders WHERE id = ?`).get(orderId);
    if (!order) {
      return res.status(404).json({ success: false, error: 'Order tidak ditemukan.' });
    }

    const cfg = getMidtransConfig();
    if (order.status === 'pending' && cfg.configured && (order.provider === 'midtrans_qris' || order.provider === 'midtrans_sandbox')) {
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

// POST /api/billing/webhook/midtrans (Official SHA-512 verified webhook!)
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
      if (signatureKey !== expectedSig) {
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

// POST /api/billing/sandbox-simulate-paid (ONLY available in Sandbox/Demo mode!)
router.post('/sandbox-simulate-paid', (req, res) => {
  const cfg = getMidtransConfig();
  if (cfg.isProd) {
    return res.status(403).json({ success: false, error: 'Simulasi dimatikan di mode Production.' });
  }
  const orderId = String(req.body?.orderId || '').trim();
  if (!orderId) return res.status(400).json({ success: false, error: 'orderId wajib diisi.' });
  const result = fulfillPaidOrder(orderId);
  if (!result) return res.status(404).json({ success: false, error: 'Order tidak ditemukan.' });
  res.json({
    success: true,
    simulated: true,
    order: result.order,
    subscription: result.subscription
  });
});

export default router;
