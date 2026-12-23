import React, { useState, useEffect, useCallback } from 'react';
import { API_BASE_URL } from '../apiConfig';
import { getDeviceId } from '../services/realtimeSyncService';
import './PremiumWelcomeModal.css';

function formatValidThru(expiresAt) {
  if (!expiresAt || Number(expiresAt) <= 0) return 'LIFETIME';
  const d = new Date(Number(expiresAt));
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = String(d.getFullYear()).slice(-2);
  return `${mm}/${yy}`;
}

function playVipChime() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      const t0 = ctx.currentTime + i * 0.1;
      g.gain.setValueAtTime(0.001, t0);
      g.gain.exponentialRampToValueAtTime(0.2, t0 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.42);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.45);
    });
  } catch { }
}

const CONFETTI = Array.from({ length: 22 }, (_, i) => ({
  id: i,
  left: `${5 + ((i * 17) % 90)}%`,
  delay: `${(i % 5) * 0.14}s`,
  duration: `${2.4 + (i % 4) * 0.35}s`,
  color: ['#f59e0b', '#fde047', '#ffffff', '#38bdf8', '#d97706'][i % 5]
}));

export default function PremiumWelcomeModal({ user }) {
  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState(null);
  const [usage, setUsage] = useState(null);

  const syncAndMaybeCelebrate = useCallback((nextSub, nextUsage, forceOpen = false) => {
    if (!nextSub) return;
    setSub(nextSub);
    if (nextUsage) setUsage(nextUsage);
    try {
      localStorage.setItem('dpn_billing_sub', JSON.stringify(nextSub));
      window.dispatchEvent(new CustomEvent('dpn-billing-updated', { detail: nextSub }));
    } catch { }

    if (nextSub.isActivePaid) {
      const stamp = `${nextSub.planId}:${nextSub.updatedAt || nextSub.creditsBalance}`;
      const seenStamp = localStorage.getItem('dpn_vip_welcome_seen_v1') || '';
      if (forceOpen || seenStamp !== stamp) {
        setOpen(true);
        playVipChime();
        try { localStorage.setItem('dpn_vip_welcome_seen_v1', stamp); } catch { }
      }
    }
  }, []);

  const checkLiveStatus = useCallback(async (forceOpen = false) => {
    try {
      const headers = {
        'x-device-id': getDeviceId(),
        ...(user?.id ? { 'x-office-owner': String(user.id) } : {})
      };
      // If user left the app to pay in GoPay/DANA, verify pending order immediately on return!
      const pendingOrderId = localStorage.getItem('dpn_pending_order_id') || '';
      if (pendingOrderId) {
        const oResp = await fetch(`${API_BASE_URL}/api/billing/order/${encodeURIComponent(pendingOrderId)}`, {
          credentials: 'include',
          headers
        });
        const oRaw = await oResp.text();
        const oData = oRaw ? JSON.parse(oRaw) : {};
        if (oData?.order?.status === 'paid') {
          localStorage.removeItem('dpn_pending_order_id');
          if (oData.subscription) {
            syncAndMaybeCelebrate(oData.subscription, null, true);
          }
        } else if (oData?.order?.status === 'expired') {
          localStorage.removeItem('dpn_pending_order_id');
        }
      }

      const resp = await fetch(`${API_BASE_URL}/api/billing/plans`, {
        credentials: 'include',
        headers
      });
      const raw = await resp.text();
      const data = raw ? JSON.parse(raw) : {};
      if (data?.subscription) {
        syncAndMaybeCelebrate(data.subscription, data.usage || null, forceOpen);
      }
    } catch { }
  }, [user?.id, syncAndMaybeCelebrate]);

  useEffect(() => {
    checkLiveStatus(false);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkLiveStatus(false);
      }
    };
    const onBillingUpdated = (e) => {
      if (e?.detail?.isActivePaid) {
        syncAndMaybeCelebrate(e.detail, null, false);
      }
    };
    const onOpenVipCard = () => {
      checkLiveStatus(true);
      setOpen(true);
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('dpn-billing-updated', onBillingUpdated);
    window.addEventListener('dpn-open-vip-card', onOpenVipCard);

    // Poll every 4s ONLY if there is an active pending QRIS payment in progress
    const timer = setInterval(() => {
      if (localStorage.getItem('dpn_pending_order_id')) {
        checkLiveStatus(false);
      }
    }, 4000);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('dpn-billing-updated', onBillingUpdated);
      window.removeEventListener('dpn-open-vip-card', onOpenVipCard);
      clearInterval(timer);
    };
  }, [checkLiveStatus, syncAndMaybeCelebrate]);

  if (!open || !sub?.isActivePaid) return null;

  const tierLabel = sub.badgeLabel || (sub.planId === 'pro_max_29k' ? 'PRO MAX' : sub.planId === 'pro_10k' ? 'PRO' : 'VIP');
  const holderName = String(user?.name || user?.email?.split('@')[0] || 'DEEPERNOVA MEMBER').toUpperCase();
  const cardNumber = sub.cardNumber || '4920 8814 2026 0001';
  const validThru = formatValidThru(sub.expiresAt);
  const proLimit = usage?.proMessagesLimit || (tierLabel === 'PRO MAX' ? 200 : tierLabel === 'PRO' ? 60 : 35);
  const codexLimit = usage?.codexRunsLimit || (tierLabel === 'PRO MAX' ? 150 : tierLabel === 'PRO' ? 40 : 15);

  const handlePrintCard = () => {
    window.print();
  };

  return (
    <div className="dpn-vip-backdrop" onClick={() => setOpen(false)}>
      <div className="dpn-vip-modal" onClick={(e) => e.stopPropagation()}>
        <div className="dpn-vip-confetti" aria-hidden="true">
          {CONFETTI.map((c) => (
            <span
              key={c.id}
              className="dpn-vip-confetti-dot"
              style={{
                left: c.left,
                animationDelay: c.delay,
                animationDuration: c.duration,
                background: c.color
              }}
            />
          ))}
        </div>

        <button type="button" className="dpn-vip-close no-print" onClick={() => setOpen(false)} aria-label="Tutup">
          ✕
        </button>

        <div className="dpn-vip-head">
          <div className="dpn-vip-crown-pill">👑 KEANGGOTAAN {tierLabel} AKTIF</div>
          <h2>Selamat Datang di DeeperNova {tierLabel}!</h2>
          <p>
            Terima kasih telah bergabung sebagai member istimewa. Berikut kartu keanggotaan eksklusif Anda beserta seluruh benefit yang kini aktif.
          </p>
        </div>

        {/* LUXURY AMEX-STYLE MATTE BLACK & GOLD VIP CARD (PRINTABLE!) */}
        <div className="dpn-black-card-stage" id="dpn-printable-vip-card">
          <div className="dpn-black-card">
            <div className="dpn-black-card-sheen" aria-hidden="true" />
            <div className="dpn-black-card-top">
              <div className="dpn-black-card-brand">
                <img src="/logo192.png" alt="DeeperNova" />
                <div>
                  <span className="dpn-bc-name">DEEPERNOVA</span>
                  <span className="dpn-bc-sub">PRIVATE AI CLUB</span>
                </div>
              </div>
              <span className="dpn-bc-tier">{tierLabel} BLACK</span>
            </div>

            <div className="dpn-black-card-chip-row">
              <div className="dpn-emv-chip" aria-hidden="true">
                <span /><span /><span /><span />
              </div>
              <span className="dpn-bc-nfc" aria-hidden="true">)))</span>
            </div>

            <div className="dpn-black-card-number">{cardNumber}</div>

            <div className="dpn-black-card-bottom">
              <div>
                <div className="dpn-bc-label">CARDHOLDER</div>
                <div className="dpn-bc-holder">{holderName}</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div className="dpn-bc-label">VALID THRU</div>
                <div className="dpn-bc-valid">{validThru}</div>
              </div>
            </div>
          </div>
        </div>

        {/* BENEFITS & TERMS */}
        <div className="dpn-vip-info-grid">
          <div className="dpn-vip-info-box">
            <h4>✨ Yang Anda Dapatkan</h4>
            <ul>
              <li>✓ <strong>Altern Flash 1.4 Unlimited</strong> (respon kilat GPU lokal)</li>
              <li>✓ <strong>Saldo {sub.creditsBalance || 0} Kredit</strong> untuk Office Agent Cloud Computer VM</li>
              <li>✓ <strong>{proLimit} pesan/hari</strong> Model Cloud Pro &amp; Reasoning</li>
              <li>✓ <strong>{codexLimit} run/hari</strong> DeeperNova Codex AI &amp; Export tanpa watermark</li>
              <li>✓ <strong>Lingkaran Profil Emas &amp; Lencana {tierLabel}</strong> aktif di seluruh aplikasi</li>
            </ul>
          </div>

          <div className="dpn-vip-info-box">
            <h4>📜 Ketentuan Keanggotaan</h4>
            <ul>
              <li>• Kuota pesan harian otomatis di-reset setiap pukul <strong>00:00 WIB</strong>.</li>
              <li>• Saldo kredit Office Agent VM tetap tersimpan selama akun aktif.</li>
              <li>• Paket langganan bulanan berlaku selama <strong>30 hari</strong> sejak pembayaran terverifikasi.</li>
              <li>• Kartu VIP ini bersifat pribadi untuk akun <strong>{holderName}</strong>.</li>
            </ul>
          </div>
        </div>

        <div className="dpn-vip-closing">
          Selamat menikmati kecanggihan <strong>DeeperNova AI</strong> — siap menemani karya terbaik Anda! 🚀
        </div>

        <div className="dpn-vip-actions no-print">
          <button type="button" className="dpn-vip-btn-print" onClick={handlePrintCard}>
            🖨️ Cetak / Simpan Kartu VIP
          </button>
          <button type="button" className="dpn-vip-btn-start" onClick={() => setOpen(false)}>
            Mulai Nikmati DeeperNova AI →
          </button>
        </div>
      </div>
    </div>
  );
}
