import React, { useState, useEffect, useCallback } from 'react';
import { API_BASE_URL } from '../apiConfig';

const PRESET_SITES = [
  { siteName: 'Google / Gmail', domain: 'google.com', loginUrl: 'https://accounts.google.com' },
  { siteName: 'Canva', domain: 'canva.com', loginUrl: 'https://www.canva.com/login' },
  { siteName: 'Facebook', domain: 'facebook.com', loginUrl: 'https://www.facebook.com/login' },
  { siteName: 'Instagram', domain: 'instagram.com', loginUrl: 'https://www.instagram.com/accounts/login/' },
  { siteName: 'TikTok', domain: 'tiktok.com', loginUrl: 'https://www.tiktok.com/login' },
  { siteName: 'GitHub', domain: 'github.com', loginUrl: 'https://github.com/login' }
];

export default function BankSandiModal({ isOpen, onClose, headersBuilder }) {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [form, setForm] = useState({ siteName: 'Google / Gmail', domain: 'google.com', loginUrl: 'https://accounts.google.com', username: '', password: '', notes: '' });

  const loadEntries = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/vault`, {
        headers: headersBuilder ? headersBuilder() : {},
        credentials: 'include'
      });
      const data = await resp.json().catch(() => ({}));
      if (data?.success && Array.isArray(data.entries)) {
        setEntries(data.entries);
      }
    } catch { } finally {
      setLoading(false);
    }
  }, [headersBuilder]);

  useEffect(() => {
    if (isOpen) {
      setStatusMsg('');
      loadEntries();
    }
  }, [isOpen, loadEntries]);

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.username.trim() || !form.password.trim()) {
      setStatusMsg('Email/username dan kata sandi wajib diisi.');
      return;
    }
    setSaving(true);
    setStatusMsg('');
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/vault`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(headersBuilder ? headersBuilder() : {})
        },
        credentials: 'include',
        body: JSON.stringify(form)
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.success) {
        setStatusMsg(data.error || 'Gagal menyimpan ke Bank Sandi.');
      } else {
        setEntries(data.entries || []);
        setForm((prev) => ({ ...prev, username: '', password: '', notes: '' }));
        setStatusMsg('✅ Akun tersimpan & terenkripsi AES-256-GCM. AI bisa auto-login tanpa melihat sandi!');
      }
    } catch {
      setStatusMsg('Koneksi bermasalah, coba lagi.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/vault/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: headersBuilder ? headersBuilder() : {},
        credentials: 'include'
      });
      const data = await resp.json().catch(() => ({}));
      if (data?.success) setEntries(data.entries || []);
    } catch { }
  };

  if (!isOpen) return null;

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(15, 23, 42, 0.65)',
        backdropFilter: 'blur(5px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px'
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '520px',
          maxHeight: '88vh',
          overflowY: 'auto',
          background: '#ffffff',
          color: '#0f172a',
          borderRadius: '18px',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.28)',
          border: '1px solid #e2e8f0',
          padding: '20px'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.12rem', fontWeight: 800 }}>🔐 Bank Sandi Office Agent</h3>
            <p style={{ margin: '2px 0 0', fontSize: '0.8rem', color: '#475569' }}>
              Terenkripsi AES-256-GCM • AI auto-login &amp; Asisten OTP Gmail otomatis tanpa bakar token
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ border: 'none', background: '#f1f5f9', borderRadius: '8px', padding: '6px 10px', cursor: 'pointer', fontWeight: 700 }}
          >
            ✕
          </button>
        </div>

        {/* Preset Quick Select */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '12px' }}>
          {PRESET_SITES.map((p) => (
            <button
              key={p.domain}
              type="button"
              onClick={() => setForm((prev) => ({ ...prev, siteName: p.siteName, domain: p.domain, loginUrl: p.loginUrl }))}
              style={{
                padding: '5px 10px',
                borderRadius: '8px',
                border: form.domain === p.domain ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                background: form.domain === p.domain ? '#eff6ff' : '#f8fafc',
                color: form.domain === p.domain ? '#1d4ed8' : '#334155',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              {p.siteName}
            </button>
          ))}
        </div>

        <form onSubmit={handleSave} style={{ display: 'grid', gap: '8px', marginBottom: '14px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            <input
              type="text"
              placeholder="Nama Situs (mis. Canva)"
              value={form.siteName}
              onChange={(e) => setForm((p) => ({ ...p, siteName: e.target.value }))}
              style={{ padding: '9px 11px', borderRadius: '9px', border: '1px solid #cbd5e1', fontSize: '0.86rem' }}
            />
            <input
              type="text"
              placeholder="Domain (mis. canva.com)"
              value={form.domain}
              onChange={(e) => setForm((p) => ({ ...p, domain: e.target.value }))}
              style={{ padding: '9px 11px', borderRadius: '9px', border: '1px solid #cbd5e1', fontSize: '0.86rem' }}
            />
          </div>
          <input
            type="text"
            placeholder="Email / Username akun"
            value={form.username}
            onChange={(e) => setForm((p) => ({ ...p, username: e.target.value }))}
            style={{ padding: '9px 11px', borderRadius: '9px', border: '1px solid #cbd5e1', fontSize: '0.86rem' }}
          />
          <input
            type="password"
            placeholder="Kata Sandi (disimpan terenkripsi AES-256-GCM)"
            value={form.password}
            onChange={(e) => setForm((p) => ({ ...p, password: e.target.value }))}
            style={{ padding: '9px 11px', borderRadius: '9px', border: '1px solid #cbd5e1', fontSize: '0.86rem' }}
          />
          <button
            type="submit"
            disabled={saving}
            style={{
              padding: '10px 14px',
              borderRadius: '10px',
              border: 'none',
              background: '#0f172a',
              color: '#ffffff',
              fontWeight: 700,
              fontSize: '0.88rem',
              cursor: 'pointer'
            }}
          >
            {saving ? 'Menyimpan Terenkripsi...' : 'Simpan ke Bank Sandi'}
          </button>
          {statusMsg && (
            <div style={{ fontSize: '0.8rem', fontWeight: 600, color: statusMsg.startsWith('✅') ? '#059669' : '#dc2626' }}>
              {statusMsg}
            </div>
          )}
        </form>

        <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '12px' }}>
          <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#334155', marginBottom: '8px' }}>
            Akun Tersimpan ({entries.length})
          </div>
          {loading ? (
            <div style={{ fontSize: '0.82rem', color: '#64748b' }}>Memuat Bank Sandi...</div>
          ) : entries.length === 0 ? (
            <div style={{ fontSize: '0.82rem', color: '#64748b' }}>
              Belum ada akun tersimpan. Tambahkan akun Google/Gmail, Canva, atau sosmed di atas agar AI bisa login &amp; baca OTP otomatis.
            </div>
          ) : (
            <div style={{ display: 'grid', gap: '8px' }}>
              {entries.map((it) => (
                <div
                  key={it.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '9px 12px',
                    borderRadius: '10px',
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0'
                  }}
                >
                  <div>
                    <div style={{ fontSize: '0.86rem', fontWeight: 800 }}>{it.siteName} <span style={{ color: '#64748b', fontWeight: 500 }}>({it.domain})</span></div>
                    <div style={{ fontSize: '0.78rem', color: '#475569' }}>{it.username} • {it.maskedPassword}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDelete(it.id)}
                    style={{ border: 'none', background: '#fee2e2', color: '#b91c1c', borderRadius: '7px', padding: '5px 9px', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                  >
                    Hapus
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
