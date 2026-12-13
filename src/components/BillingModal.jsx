import React, { useState, useEffect, useCallback, useRef } from 'react';
import { API_BASE_URL } from '../apiConfig';
import './BillingModal.css';

function formatRp(num) {
  return `Rp ${Number(num || 0).toLocaleString('id-ID')}`;
}

function formatCountdown(msLeft) {
  const totalSec = Math.max(0, Math.floor(msLeft / 1000));
  const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export default function BillingModal({
  open,
  onClose,
  user,
  apiHeaders = {},
  onPaymentSuccess
}) {
  const [plans, setPlans] = useState([]);
  const [subscription, setSubscription] = useState(null);
  const [loading, setLoading] = useState(false);
  const [creatingPlanId, setCreatingPlanId] = useState('');
  const [activeOrder, setActiveOrder] = useState(null);
  const [paidSuccess, setPaidSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [timeLeftMs, setTimeLeftMs] = useState(15 * 60 * 1000);
  const pollRef = useRef(null);

  const loadBillingInfo = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const resp = await fetch(`${API_BASE_URL}/api/billing/plans`, {
        credentials: 'include',
        headers: apiHeaders
      });
      const raw = await resp.text();
      const data = raw ? JSON.parse(raw) : {};
      if (!resp.ok || !data.success) throw new Error(data.error || 'Gagal memuat paket langganan');
      setPlans(data.plans || []);
      setSubscription(data.subscription || null);
    } catch (err) {
      setErrorMsg(err.message || 'Gagal memuat paket langganan');
    } finally {
      setLoading(false);
    }
  }, [apiHeaders]);

  useEffect(() => {
    if (!open) {
      if (pollRef.current) clearInterval(pollRef.current);
      setActiveOrder(null);
      setPaidSuccess(false);
      setErrorMsg('');
      return;
    }
    loadBillingInfo();
  }, [open, loadBillingInfo]);

  // Live 1-second countdown timer for active QRIS order
  useEffect(() => {
    if (!open || !activeOrder?.expiresAt || activeOrder.status !== 'pending') return;
    const tick = () => setTimeLeftMs(Math.max(0, Number(activeOrder.expiresAt) - Date.now()));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [open, activeOrder?.expiresAt, activeOrder?.status]);

  // Live payment verification polling every 3s
  useEffect(() => {
    if (!open || !activeOrder?.id || activeOrder.status === 'paid' || activeOrder.status === 'expired') {
      if (pollRef.current) clearInterval(pollRef.current);
      return;
    }
    pollRef.current = setInterval(async () => {
      try {
        const resp = await fetch(`${API_BASE_URL}/api/billing/order/${encodeURIComponent(activeOrder.id)}`, {
          credentials: 'include',
          headers: apiHeaders
        });
        const raw = await resp.text();
        const data = raw ? JSON.parse(raw) : {};
        if (data?.order?.status === 'paid') {
          clearInterval(pollRef.current);
          setActiveOrder(data.order);
          setSubscription(data.subscription || null);
          setPaidSuccess(true);
          onPaymentSuccess?.(data.subscription, data.order);
        } else if (data?.order?.status === 'expired') {
          clearInterval(pollRef.current);
          setActiveOrder(data.order);
        }
      } catch { }
    }, 3000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [open, activeOrder?.id, activeOrder?.status, apiHeaders, onPaymentSuccess]);

  const handleCreateQris = async (planId) => {
    setCreatingPlanId(planId);
    setErrorMsg('');
    setPaidSuccess(false);
    try {
      const resp = await fetch(`${API_BASE_URL}/api/billing/create-qris`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...apiHeaders },
        body: JSON.stringify({
          planId,
          email: user?.email || ''
        })
      });
      const raw = await resp.text();
      const data = raw ? JSON.parse(raw) : {};
      if (!resp.ok || !data.success) throw new Error(data.error || 'Gagal membuat kode QRIS');
      setActiveOrder(data.order);
    } catch (err) {
      setErrorMsg(err.message || 'Gagal memproses pembayaran QRIS');
    } finally {
      setCreatingPlanId('');
    }
  };

  if (!open) return null;

  return (
    <div className="dpn-pay-backdrop" onClick={onClose}>
      <div className="dpn-pay-shell" onClick={(e) => e.stopPropagation()}>
        <div className="dpn-pay-glow" aria-hidden="true" />

        <div className="dpn-pay-top">
          <div className="dpn-pay-brand">
            <img src="/logo192.png" alt="DeeperNova" className="dpn-pay-logo" />
            <div>
              <div className="dpn-pay-eyebrow">DEEPERNOVA MEMBERSHIP</div>
              <h2>Upgrade ke DeeperNova Pro</h2>
            </div>
          </div>
          <button type="button" className="dpn-pay-close" onClick={onClose} aria-label="Tutup">✕</button>
        </div>

        <div className="dpn-pay-account-strip">
          <div className="dpn-pay-acc-item">
            <span className="dpn-pay-acc-label">Status Paket</span>
            <strong className={subscription?.isActivePaid ? 'is-pro' : ''}>
              {subscription?.planName || 'Free'}
            </strong>
          </div>
          <div className="dpn-pay-acc-divider" />
          <div className="dpn-pay-acc-item">
            <span className="dpn-pay-acc-label">Saldo Kredit VM</span>
            <strong>{subscription?.creditsBalance || 0} Kredit</strong>
          </div>
          <div className="dpn-pay-acc-divider" />
          <div className="dpn-pay-acc-item dpn-pay-acc-secure">
            <span>🔒 Pembayaran terverifikasi Midtrans QRIS</span>
          </div>
        </div>

        {errorMsg && (
          <div className="dpn-pay-alert">
            <span>⚠️</span>
            <span>{errorMsg}</span>
          </div>
        )}

        {paidSuccess && activeOrder ? (
          <div className="dpn-pay-success">
            <div className="dpn-pay-success-ring">✓</div>
            <h3>Pembayaran Berhasil Diterima!</h3>
            <p>
              Paket <strong>{activeOrder.planName || activeOrder.plan_name}</strong> sudah aktif secara otomatis.
              Saldo <strong>+{activeOrder.creditsGrant || activeOrder.credits_grant} kredit</strong> langsung siap digunakan.
            </p>
            <div className="dpn-pay-receipt-id">No. Transaksi: {activeOrder.id}</div>
            <button type="button" className="dpn-pay-cta-primary" onClick={onClose}>
              Lanjut ke DeeperNova AI →
            </button>
          </div>
        ) : activeOrder ? (
          <div className="dpn-pay-checkout">
            <div className="dpn-pay-checkout-left">
              <div className="dpn-pay-qr-header">
                <span className="dpn-pay-qris-tag">QRIS</span>
                <span className="dpn-pay-timer">⏱ {formatCountdown(timeLeftMs)}</span>
              </div>
              <div className="dpn-pay-qr-frame">
                {activeOrder.qrisUrl ? (
                  <img src={activeOrder.qrisUrl} alt="Kode QRIS Pembayaran DeeperNova AI" />
                ) : (
                  <div className="dpn-pay-qr-loading">Memuat QRIS...</div>
                )}
              </div>
              <div className="dpn-pay-wallets">
                <span>GoPay</span>
                <span>DANA</span>
                <span>OVO</span>
                <span>ShopeePay</span>
                <span>BCA</span>
                <span>BRI</span>
                <span>Mandiri</span>
              </div>
            </div>

            <div className="dpn-pay-checkout-right">
              <div className="dpn-pay-summary-badge">MENUNGGU PEMBAYARAN</div>
              <h3>{activeOrder.planName}</h3>
              <div className="dpn-pay-summary-price">
                {formatRp(activeOrder.amountIdr || activeOrder.amount_idr)}
              </div>

              <div className="dpn-pay-summary-rows">
                <div>
                  <span>Kredit Office Agent VM</span>
                  <strong>+{activeOrder.creditsGrant} Kredit</strong>
                </div>
                {Number(activeOrder.durationDays || 0) > 0 && (
                  <div>
                    <span>Masa Aktif</span>
                    <strong>{activeOrder.durationDays} Hari</strong>
                  </div>
                )}
                <div>
                  <span>Order ID</span>
                  <strong className="dpn-mono">{activeOrder.id}</strong>
                </div>
              </div>

              <div className="dpn-pay-live-indicator">
                <span className="dpn-pulse-dot" />
                <span>Sistem otomatis mengaktifkan paket dalam 3 detik setelah Anda scan &amp; bayar.</span>
              </div>

              <div className="dpn-pay-checkout-actions">
                {activeOrder.qrisUrl && (
                  <a
                    href={activeOrder.qrisUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    download={`${activeOrder.id}.png`}
                    className="dpn-pay-cta-secondary"
                  >
                    ⬇ Buka / Simpan Gambar QRIS
                  </a>
                )}
                <button
                  type="button"
                  className="dpn-pay-back-btn"
                  onClick={() => setActiveOrder(null)}
                >
                  ← Ganti Paket Lain
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="dpn-pay-plans-grid">
            {loading && plans.length === 0 ? (
              <div className="dpn-pay-loading-box">Memuat pilihan paket...</div>
            ) : (
              plans.map((plan) => (
                <div key={plan.id} className={`dpn-pay-card ${plan.highlight ? 'is-featured' : ''}`}>
                  <div className="dpn-pay-card-head">
                    <span className="dpn-pay-card-badge">{plan.badge}</span>
                    <h3>{plan.name}</h3>
                    {plan.tagline && <p className="dpn-pay-card-tagline">{plan.tagline}</p>}
                  </div>

                  <div className="dpn-pay-price-block">
                    <span className="dpn-pay-price-num">{formatRp(plan.priceIdr)}</span>
                    <span className="dpn-pay-price-period">{plan.periodLabel}</span>
                  </div>

                  <ul className="dpn-pay-feature-list">
                    {(plan.features || []).map((feat, i) => (
                      <li key={i}>
                        <span className="dpn-check-icon">✓</span>
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>

                  <button
                    type="button"
                    className={plan.highlight ? 'dpn-pay-cta-primary' : 'dpn-pay-cta-secondary'}
                    disabled={Boolean(creatingPlanId)}
                    onClick={() => handleCreateQris(plan.id)}
                  >
                    {creatingPlanId === plan.id
                      ? 'Menyiapkan QRIS...'
                      : `Berlangganan via QRIS • ${formatRp(plan.priceIdr)}`}
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
