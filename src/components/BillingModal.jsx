import React, { useState, useEffect, useCallback, useRef } from 'react';
import { API_BASE_URL } from '../apiConfig';
import './BillingModal.css';

function formatRp(num) {
  return `Rp ${Number(num || 0).toLocaleString('id-ID')}`;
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
  const [gateway, setGateway] = useState(null);
  const [loading, setLoading] = useState(false);
  const [creatingPlanId, setCreatingPlanId] = useState('');
  const [activeOrder, setActiveOrder] = useState(null);
  const [paidSuccess, setPaidSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [simulating, setSimulating] = useState(false);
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
      setGateway(data.gateway || null);
    } catch (err) {
      setErrorMsg(err.message || 'Gagal memuat info pembayaran');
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

  // Auto-poll QRIS payment status every 3s while pending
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
      setErrorMsg(err.message || 'Gagal membuat transaksi QRIS');
    } finally {
      setCreatingPlanId('');
    }
  };

  const handleSimulatePaid = async () => {
    if (!activeOrder?.id) return;
    setSimulating(true);
    setErrorMsg('');
    try {
      const resp = await fetch(`${API_BASE_URL}/api/billing/sandbox-simulate-paid`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...apiHeaders },
        body: JSON.stringify({ orderId: activeOrder.id })
      });
      const raw = await resp.text();
      const data = raw ? JSON.parse(raw) : {};
      if (!resp.ok || !data.success) throw new Error(data.error || 'Simulasi gagal');
      setActiveOrder(data.order);
      setSubscription(data.subscription || null);
      setPaidSuccess(true);
      onPaymentSuccess?.(data.subscription, data.order);
    } catch (err) {
      setErrorMsg(err.message || 'Simulasi pembayaran gagal');
    } finally {
      setSimulating(false);
    }
  };

  if (!open) return null;

  return (
    <div className="dpn-billing-backdrop" onClick={onClose}>
      <div className="dpn-billing-modal" onClick={(e) => e.stopPropagation()}>
        <div className="dpn-billing-header">
          <div>
            <div className="dpn-billing-kicker">💎 DEEPERNOVA AI • QRIS INSTAN</div>
            <h2>Upgrade Paket Hemat &amp; Top-Up Kredit</h2>
            <p>Bayar pakai QRIS (GoPay, DANA, OVO, ShopeePay, BCA, BRI, Mandiri) — aktif otomatis dalam 3 detik.</p>
          </div>
          <button type="button" className="dpn-billing-close" onClick={onClose} aria-label="Tutup">✕</button>
        </div>

        {subscription && (
          <div className="dpn-billing-status-bar">
            <span>Paket aktif: <strong>{subscription.planName || 'Free'}</strong></span>
            <span>•</span>
            <span>Saldo Kredit VM: <strong>{subscription.creditsBalance || 0} kredit</strong></span>
            {gateway?.mode !== 'production' && (
              <span className="dpn-billing-sandbox-pill">🧪 Mode {gateway?.configured ? 'Midtrans Sandbox' : 'Demo Sandbox'}</span>
            )}
          </div>
        )}

        {errorMsg && <div className="dpn-billing-error">{errorMsg}</div>}

        {paidSuccess && activeOrder ? (
          <div className="dpn-billing-success-box">
            <div className="dpn-billing-success-icon">🎉</div>
            <h3>Pembayaran QRIS Berhasil!</h3>
            <p>
              Paket <strong>{activeOrder.planName || activeOrder.plan_name}</strong> aktif!
              <strong> +{activeOrder.creditsGrant || activeOrder.credits_grant} kredit</strong> sudah masuk otomatis ke akun Anda.
            </p>
            <div className="dpn-billing-order-id">Order ID: {activeOrder.id}</div>
            <button type="button" className="dpn-billing-btn-primary" onClick={onClose}>
              Mulai Pakai Office Agent →
            </button>
          </div>
        ) : activeOrder ? (
          <div className="dpn-billing-qris-stage">
            <div className="dpn-billing-qris-card">
              <div className="dpn-billing-qris-top">
                <span className="dpn-qris-badge">QRIS</span>
                <strong>{formatRp(activeOrder.amountIdr || activeOrder.amount_idr)}</strong>
              </div>
              <div className="dpn-billing-qris-img-wrap">
                {activeOrder.qrisUrl ? (
                  <img src={activeOrder.qrisUrl} alt="QRIS Pembayaran DeeperNova AI" />
                ) : (
                  <div className="dpn-billing-qris-placeholder">QRIS Siap Dipindai</div>
                )}
              </div>
              <div className="dpn-billing-qris-meta">
                <div>Paket: <strong>{activeOrder.planName}</strong> (+{activeOrder.creditsGrant} kredit)</div>
                <div className="dpn-billing-order-id">{activeOrder.id}</div>
                <div className="dpn-billing-wait-pill">⏳ Menunggu pembayaran... (otomatis terdeteksi)</div>
              </div>
              <div className="dpn-billing-qris-actions">
                {activeOrder.canSimulateSandbox && (
                  <button
                    type="button"
                    className="dpn-billing-btn-sandbox"
                    disabled={simulating}
                    onClick={handleSimulatePaid}
                  >
                    {simulating ? 'Memproses...' : '🧪 Simulasikan Bayar Lunas (Sandbox)'}
                  </button>
                )}
                <button
                  type="button"
                  className="dpn-billing-btn-ghost"
                  onClick={() => setActiveOrder(null)}
                >
                  ← Pilih Paket Lain
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="dpn-billing-grid">
            {loading && plans.length === 0 ? (
              <div className="dpn-billing-loading">Memuat daftar paket...</div>
            ) : (
              plans.map((plan) => (
                <div key={plan.id} className={`dpn-plan-card ${plan.highlight ? 'is-featured' : ''}`}>
                  {plan.badge && <div className="dpn-plan-badge">{plan.badge}</div>}
                  <div className="dpn-plan-name">{plan.name}</div>
                  <div className="dpn-plan-price">
                    <span>{formatRp(plan.priceIdr)}</span>
                    <small>{plan.periodLabel}</small>
                  </div>
                  <ul className="dpn-plan-features">
                    {(plan.features || []).map((f, idx) => (
                      <li key={idx}>✓ {f}</li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    className={plan.highlight ? 'dpn-billing-btn-primary' : 'dpn-billing-btn-outline'}
                    disabled={Boolean(creatingPlanId)}
                    onClick={() => handleCreateQris(plan.id)}
                  >
                    {creatingPlanId === plan.id ? 'Membuat QRIS...' : `Bayar QRIS ${formatRp(plan.priceIdr)}`}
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
