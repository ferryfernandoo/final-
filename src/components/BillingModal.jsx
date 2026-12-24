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

function getTierBadgeLabel(subOrPlanId = '') {
  if (subOrPlanId && typeof subOrPlanId === 'object') {
    if (subOrPlanId.badgeLabel) return subOrPlanId.badgeLabel;
    if (subOrPlanId.planId === 'pro_max_29k') return 'PRO MAX';
    if (subOrPlanId.planId === 'pro_10k' || subOrPlanId.planId === 'starter_10k') return 'PRO';
    if (subOrPlanId.isActivePaid || Number(subOrPlanId.creditsBalance || 0) > 0) return 'VIP';
    return '';
  }
  if (subOrPlanId === 'pro_max_29k') return 'PRO MAX';
  if (subOrPlanId === 'pro_10k' || subOrPlanId === 'starter_10k') return 'PRO';
  if (subOrPlanId === 'topup_5k' || subOrPlanId === 'vip_topup') return 'VIP';
  return '';
}

function playCelebrationChime() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      const t0 = ctx.currentTime + i * 0.11;
      g.gain.setValueAtTime(0.001, t0);
      g.gain.exponentialRampToValueAtTime(0.22, t0 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.42);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.45);
    });
  } catch { }
}

const CONFETTI_PIECES = Array.from({ length: 24 }, (_, idx) => ({
  id: idx,
  left: `${4 + ((idx * 19) % 92)}%`,
  delay: `${(idx % 6) * 0.12}s`,
  duration: `${2.2 + (idx % 4) * 0.4}s`,
  color: ['#f59e0b', '#fbbf24', '#0ea5e9', '#10b981', '#ec4899', '#eab308'][idx % 6]
}));

export default function BillingModal({
  open,
  onClose,
  user,
  apiHeaders = {},
  onPaymentSuccess
}) {
  const [plans, setPlans] = useState([]);
  const [subscription, setSubscription] = useState(null);
  const [usage, setUsage] = useState(null);
  const [loading, setLoading] = useState(false);
  const [creatingPlanId, setCreatingPlanId] = useState('');
  const [activeOrder, setActiveOrder] = useState(null);
  const [paidSuccess, setPaidSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [timeLeftMs, setTimeLeftMs] = useState(15 * 60 * 1000);
  const [downloadingQr, setDownloadingQr] = useState(false);
  const [qrImgSrc, setQrImgSrc] = useState('');
  const [qrFailed, setQrFailed] = useState(false);
  const pollRef = useRef(null);

  const syncGlobalSubscription = useCallback((sub) => {
    if (!sub) return;
    try {
      localStorage.setItem('dpn_billing_sub', JSON.stringify(sub));
      window.dispatchEvent(new CustomEvent('dpn-billing-updated', { detail: sub }));
    } catch { }
  }, []);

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
      if (!resp.ok || !data.success) throw new Error(data.error || 'Gagal memuat paket');
      setPlans(data.plans || []);
      setSubscription(data.subscription || null);
      if (data.usage) setUsage(data.usage);
      if (data.subscription) syncGlobalSubscription(data.subscription);
    } catch (err) {
      setErrorMsg(err.message || 'Gagal memuat paket');
    } finally {
      setLoading(false);
    }
  }, [apiHeaders, syncGlobalSubscription]);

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

  useEffect(() => {
    if (!open || !activeOrder?.expiresAt || activeOrder.status !== 'pending') return;
    const tick = () => setTimeLeftMs(Math.max(0, Number(activeOrder.expiresAt) - Date.now()));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [open, activeOrder?.expiresAt, activeOrder?.status]);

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
          try { localStorage.removeItem('dpn_pending_order_id'); } catch { }
          setActiveOrder(data.order);
          setSubscription(data.subscription || null);
          if (data.subscription) syncGlobalSubscription(data.subscription);
          setPaidSuccess(true);
          playCelebrationChime();
          onPaymentSuccess?.(data.subscription, data.order);
          setTimeout(() => {
            onClose?.();
            window.dispatchEvent(new Event('dpn-open-vip-card'));
          }, 900);
        } else if (data?.order?.status === 'expired') {
          clearInterval(pollRef.current);
          try { localStorage.removeItem('dpn_pending_order_id'); } catch { }
          setActiveOrder(data.order);
        }
      } catch { }
    }, 3000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [open, activeOrder?.id, activeOrder?.status, apiHeaders, onPaymentSuccess, syncGlobalSubscription]);

  useEffect(() => {
    setQrFailed(false);
    setQrImgSrc(activeOrder?.qrisUrl || activeOrder?.qrisFallbackUrl || '');
  }, [activeOrder?.id, activeOrder?.qrisUrl, activeOrder?.qrisFallbackUrl]);

  const isLoggedInAccount = Boolean(
    user &&
    !user.guest &&
    !user.isGuest &&
    (user.id || (user.email && user.email !== 'guest@deepernova.com'))
  );

  const openLoginScreen = () => {
    onClose?.();
    try {
      window.dispatchEvent(new Event('dpn-open-login'));
    } catch { }
  };

  const handleCreateQris = async (planId) => {
    if (!isLoggedInAccount) {
      setErrorMsg('Anda harus masuk atau membuat akun terlebih dahulu sebelum upgrade paket.');
      openLoginScreen();
      return;
    }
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
      if (!resp.ok || !data.success) throw new Error(data.error || 'Gagal membuat QRIS');
      try { if (data.order?.id) localStorage.setItem('dpn_pending_order_id', data.order.id); } catch { }
      setActiveOrder(data.order);
    } catch (err) {
      setErrorMsg(err.message || 'Gagal menyiapkan pembayaran');
    } finally {
      setCreatingPlanId('');
    }
  };

  const handleDownloadQris = async () => {
    const dlUrl = qrImgSrc || activeOrder?.qrisUrl || activeOrder?.qrisFallbackUrl;
    if (!dlUrl) return;
    setDownloadingQr(true);
    try {
      const resp = await fetch(dlUrl);
      const blob = await resp.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `QRIS-DeeperNova-${activeOrder.planId || 'Pro'}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
    } catch {
      window.open(dlUrl, '_blank', 'noopener,noreferrer');
    } finally {
      setDownloadingQr(false);
    }
  };

  if (!open) return null;

  const activeTierBadge = getTierBadgeLabel(subscription);
  const celebBadge = getTierBadgeLabel(activeOrder?.planId || activeOrder?.plan_id) || getTierBadgeLabel(subscription) || 'PRO';

  return (
    <div className="dpn-pay-backdrop">
      <div className="dpn-pay-shell">
        <header className="dpn-pay-topbar">
          <div className="dpn-pay-topbar-inner">
            <div className="dpn-pay-nav-left">
              <button type="button" className="dpn-pay-back-btn" onClick={onClose} aria-label="Kembali">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
              </button>
              <img src="/logo192.png" alt="DeeperNova" className="dpn-pay-brand-mark" />
              <span className="dpn-pay-brand-word">DeeperNova</span>
              <span className="dpn-pay-one-tag">{activeTierBadge || 'Pro'}</span>
            </div>

            <div className="dpn-pay-nav-right">
              <div className="dpn-pay-status-chip">
                <span>Saldo <strong>{subscription?.creditsBalance || 0}</strong> Kredit</span>
                <span className="dpn-pay-dot-sep">•</span>
                <span>Pro <strong>{usage?.proMessagesUsed ?? 0}/{usage?.proMessagesLimit ?? 15}</strong></span>
                <span className="dpn-pay-dot-sep">•</span>
                <span className="dpn-pay-unlimited-txt">Flash Unlimited</span>
              </div>
              <div className={`dpn-pay-avatar-wrap ${activeTierBadge ? 'is-gold' : ''}`}>
                <img src={user?.picture || '/logo192.png'} alt={user?.name || 'Akun'} className="dpn-pay-logo" />
              </div>
            </div>
          </div>
        </header>

        <main className="dpn-pay-container">
          {!paidSuccess && !activeOrder && (
            <div className="dpn-pay-hero-header">
              <h1>Dapatkan lebih banyak dari DeeperNova AI</h1>
              <p>Upgrade ke paket Pro untuk akses model premium, kredit Office Agent Cloud VM, dan pembayaran QRIS instan.</p>
            </div>
          )}

          {errorMsg && (
            <div className="dpn-pay-alert">
              <span>{errorMsg}</span>
            </div>
          )}

          {paidSuccess && activeOrder ? (
            <div className="dpn-pay-celebration">
              <div className="dpn-confetti-layer" aria-hidden="true">
                {CONFETTI_PIECES.map((c) => (
                  <span
                    key={c.id}
                    className="dpn-confetti-piece"
                    style={{
                      left: c.left,
                      animationDelay: c.delay,
                      animationDuration: c.duration,
                      background: c.color
                    }}
                  />
                ))}
              </div>

              <div className="dpn-celeb-crown-wrap">
                <div className="dpn-celeb-gold-ring">
                  <img src={user?.picture || '/logo192.png'} alt="VIP Member" />
                </div>
                <span className="dpn-celeb-crown">👑</span>
              </div>

              <span className="dpn-gold-pill is-large">MEMBER {celebBadge} AKTIF</span>
              <h3>Selamat Datang di DeeperNova {celebBadge}!</h3>
              <p>
                Terima kasih telah menjadi bagian istimewa kami. Lingkaran profil emas, lencana <strong>{celebBadge}</strong>,
                dan <strong>+{activeOrder.creditsGrant || activeOrder.credits_grant} kredit eksklusif</strong> kini langsung aktif di akun Anda.
              </p>

              <button type="button" className="dpn-pay-cta-gold" onClick={onClose}>
                Mulai Nikmati Akses {celebBadge} →
              </button>
            </div>
          ) : activeOrder ? (
            <div className="dpn-pay-qris-clean">
              <div className="dpn-pay-qris-head">
                <div>
                  <div className="dpn-pay-qris-plan">{activeOrder.planName}</div>
                  <div className="dpn-pay-qris-amount">{formatRp(activeOrder.amountIdr || activeOrder.amount_idr)}</div>
                </div>
                <div className="dpn-pay-timer-pill">⏱ {formatCountdown(timeLeftMs)}</div>
              </div>

              <div className="dpn-pay-qr-card">
                {activeOrder.snapRedirectUrl ? (
                  <iframe
                    src={activeOrder.snapRedirectUrl}
                    title="Midtrans Checkout"
                    className="dpn-pay-snap-iframe"
                    allow="payment *"
                  />
                ) : qrImgSrc && !qrFailed ? (
                  <img
                    src={qrImgSrc}
                    alt="Kode QRIS Pembayaran"
                    onError={() => {
                      if (activeOrder.qrisFallbackUrl && qrImgSrc !== activeOrder.qrisFallbackUrl) {
                        setQrImgSrc(activeOrder.qrisFallbackUrl);
                      } else {
                        setQrFailed(true);
                      }
                    }}
                  />
                ) : qrFailed ? (
                  <div className="dpn-pay-qr-loading">QR gagal dimuat. Tekan "Pilih Paket Lain" lalu coba lagi.</div>
                ) : (
                  <div className="dpn-pay-qr-loading">Menyiapkan QRIS...</div>
                )}
                <div className="dpn-pay-qr-caption">
                  <strong>QRIS</strong> — Bisa transfer / bayar pakai bank &amp; e-wallet di bawah ini:
                </div>
                <div className="dpn-pay-bank-logos" aria-label="Metode Pembayaran Didukung">
                  <span className="dpn-bank-pill is-seabank">
                    <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="#FF5722" /><path d="M6 12c2-3 6-3 8 0" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" /></svg>
                    SeaBank
                  </span>
                  <span className="dpn-bank-pill is-danamon">
                    <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><rect width="20" height="20" rx="5" fill="#F97316" /><path d="M5 10h10M10 5l5 5-5 5" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    Danamon
                  </span>
                  <span className="dpn-bank-pill is-dana">
                    <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="#118EEA" /><path d="M5.5 10c1.6-1.4 3.2-1.4 4.5 0s2.9 1.4 4.5 0" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" /></svg>
                    DANA
                  </span>
                  <span className="dpn-bank-pill is-ovo">
                    <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="#4C3494" /><circle cx="10" cy="10" r="4" stroke="#fff" strokeWidth="2.2" fill="none" /></svg>
                    OVO
                  </span>
                </div>
              </div>

              <div className="dpn-pay-status-live">
                <span className="dpn-live-dot" />
                <span>Menunggu pembayaran — otomatis aktif begitu selesai bayar</span>
              </div>

              <div className="dpn-pay-qris-btns">
                <button
                  type="button"
                  className="dpn-pay-cta-primary"
                  disabled={downloadingQr}
                  onClick={activeOrder.snapRedirectUrl
                    ? () => window.open(activeOrder.snapRedirectUrl, '_blank', 'noopener,noreferrer')
                    : handleDownloadQris}
                >
                  {activeOrder.snapRedirectUrl
                    ? 'Buka Halaman Pembayaran Penuh ↗'
                    : (downloadingQr ? 'Mengunduh...' : '⬇ Unduh Kode QRIS')}
                </button>
                <button
                  type="button"
                  className="dpn-pay-cta-light"
                  onClick={() => setActiveOrder(null)}
                >
                  ← Pilih Paket Lain
                </button>
              </div>
            </div>
          ) : (
            <>
              {!isLoggedInAccount && (
                <div className="dpn-pay-auth-gate">
                  <div className="dpn-pay-auth-gate-text">
                    <strong>Wajib Login / Buat Akun</strong>
                    <span>Anda harus masuk atau membuat akun terlebih dahulu sebelum upgrade paket Pro.</span>
                  </div>
                  <button type="button" className="dpn-pay-auth-gate-btn" onClick={openLoginScreen}>
                    Masuk / Buat Akun →
                  </button>
                </div>
              )}
              <div className="dpn-pay-plans-grid">
                {loading && plans.length === 0 ? (
                  <div className="dpn-pay-loading-box">Memuat paket...</div>
                ) : (
                  plans.map((plan) => (
                    <div key={plan.id} className={`dpn-pay-card ${plan.highlight ? 'is-featured' : ''}`}>
                      <div className="dpn-pay-card-top">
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
                        className={plan.highlight ? 'dpn-pay-cta-primary' : 'dpn-pay-cta-light'}
                        disabled={Boolean(creatingPlanId)}
                        onClick={() => (isLoggedInAccount ? handleCreateQris(plan.id) : openLoginScreen())}
                      >
                        {!isLoggedInAccount
                          ? 'Masuk / Buat Akun untuk Upgrade'
                          : creatingPlanId === plan.id
                            ? 'Menyiapkan QRIS...'
                            : 'Pilih & Bayar QRIS'}
                      </button>
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {!paidSuccess && !activeOrder && (
            <div className="dpn-pay-qris-footer-strip">
              <div className="dpn-pay-qris-footer-text">
                <span className="dpn-qris-badge-tag">QRIS</span>
                <span>Bisa transfer / bayar pakai bank &amp; e-wallet ini:</span>
              </div>
              <div className="dpn-pay-bank-logos" aria-label="Bank dan E-Wallet Didukung">
                <span className="dpn-bank-pill is-seabank">
                  <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="#FF5722" /><path d="M6 12c2-3 6-3 8 0" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" /></svg>
                  SeaBank
                </span>
                <span className="dpn-bank-pill is-danamon">
                  <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><rect width="20" height="20" rx="5" fill="#F97316" /><path d="M5 10h10M10 5l5 5-5 5" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  Danamon
                </span>
                <span className="dpn-bank-pill is-dana">
                  <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="#118EEA" /><path d="M5.5 10c1.6-1.4 3.2-1.4 4.5 0s2.9 1.4 4.5 0" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" /></svg>
                  DANA
                </span>
                <span className="dpn-bank-pill is-ovo">
                  <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="#4C3494" /><circle cx="10" cy="10" r="4" stroke="#fff" strokeWidth="2.2" fill="none" /></svg>
                  OVO
                </span>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
