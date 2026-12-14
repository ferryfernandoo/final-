/**
 * ============================================================================
 * 🔐 DEEPERNOVA OFFICE AGENT — BANK SANDI (AES-256-GCM PASSWORD VAULT)
 * ============================================================================
 * Stores user site logins (Google, Canva, Facebook, Instagram, TikTok, etc.)
 * encrypted at rest with AES-256-GCM. Raw passwords NEVER enter LLM prompts
 * and NEVER appear in chat transcripts or frontend listings!
 * ============================================================================
 */
import { v4 as uuidv4 } from 'uuid';
import db from '../database.js';
import { encryptVaultSecret, decryptVaultSecret } from './officeAgentService.js';

try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS office_password_vault (
      id TEXT PRIMARY KEY,
      ownerKey TEXT NOT NULL,
      siteName TEXT NOT NULL,
      domain TEXT NOT NULL,
      loginUrl TEXT DEFAULT '',
      username TEXT NOT NULL,
      encryptedPass TEXT NOT NULL,
      iv TEXT NOT NULL,
      authTag TEXT NOT NULL,
      notes TEXT DEFAULT '',
      updatedAt INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_office_vault_owner ON office_password_vault(ownerKey, domain);
  `);
} catch (err) {
  console.warn('[OfficePasswordVault] Init table warning:', err.message);
}

const SITE_ALIASES = {
  google: 'google.com',
  gmail: 'google.com',
  youtube: 'google.com',
  fb: 'facebook.com',
  facebook: 'facebook.com',
  ig: 'instagram.com',
  instagram: 'instagram.com',
  canva: 'canva.com',
  tiktok: 'tiktok.com',
  shopee: 'shopee.co.id',
  tokopedia: 'tokopedia.com',
  github: 'github.com',
  notion: 'notion.so',
  figma: 'figma.com',
  x: 'x.com',
  twitter: 'x.com'
};

export function normalizeVaultDomain(raw = '') {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (SITE_ALIASES[s]) return SITE_ALIASES[s];
  try {
    const withProto = /^https?:\/\//i.test(s) ? s : `https://${s}`;
    return new URL(withProto).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return s.replace(/^www\./, '').replace(/[^a-z0-9.-]/g, '');
  }
}

export function listVaultEntries(ownerKey) {
  const rows = db.prepare(`
    SELECT id, siteName, domain, loginUrl, username, notes, updatedAt
    FROM office_password_vault
    WHERE ownerKey = ?
    ORDER BY updatedAt DESC
  `).all(String(ownerKey || 'guest_office'));
  return (rows || []).map((r) => ({
    ...r,
    hasPassword: true,
    maskedPassword: '••••••••'
  }));
}

export function saveVaultEntry(ownerKey, { id, siteName, domain, loginUrl, username, password, notes }) {
  const cleanOwner = String(ownerKey || 'guest_office');
  const cleanSite = String(siteName || domain || '').trim().slice(0, 80);
  const cleanDomain = normalizeVaultDomain(domain || loginUrl || siteName);
  const cleanUser = String(username || '').trim().slice(0, 160);
  const rawPass = String(password || '');

  if (!cleanSite || !cleanDomain || !cleanUser) {
    throw new Error('Nama situs, domain, dan email/username wajib diisi.');
  }

  const now = Date.now();
  const existingId = id || db.prepare(
    'SELECT id FROM office_password_vault WHERE ownerKey = ? AND domain = ? AND LOWER(username) = LOWER(?)'
  ).get(cleanOwner, cleanDomain, cleanUser)?.id;

  if (existingId && !rawPass) {
    // Update metadata only, keeping existing encrypted password intact
    db.prepare(`
      UPDATE office_password_vault
      SET siteName = ?, domain = ?, loginUrl = ?, username = ?, notes = ?, updatedAt = ?
      WHERE id = ? AND ownerKey = ?
    `).run(cleanSite, cleanDomain, String(loginUrl || '').trim(), cleanUser, String(notes || '').trim(), now, existingId, cleanOwner);
    return { id: existingId, siteName: cleanSite, domain: cleanDomain, loginUrl: String(loginUrl || '').trim(), username: cleanUser, notes: String(notes || '').trim(), hasPassword: true, maskedPassword: '••••••••', updatedAt: now };
  }

  if (!rawPass) {
    throw new Error('Kata sandi wajib diisi untuk akun baru.');
  }

  const enc = encryptVaultSecret({ password: rawPass });
  const entryId = existingId || `vault_${uuidv4().slice(0, 10)}`;

  db.prepare(`
    INSERT OR REPLACE INTO office_password_vault
      (id, ownerKey, siteName, domain, loginUrl, username, encryptedPass, iv, authTag, notes, updatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    entryId,
    cleanOwner,
    cleanSite,
    cleanDomain,
    String(loginUrl || '').trim(),
    cleanUser,
    enc.encryptedCreds,
    enc.iv,
    enc.authTag,
    String(notes || '').trim(),
    now
  );

  return {
    id: entryId,
    siteName: cleanSite,
    domain: cleanDomain,
    loginUrl: String(loginUrl || '').trim(),
    username: cleanUser,
    notes: String(notes || '').trim(),
    hasPassword: true,
    maskedPassword: '••••••••',
    updatedAt: now
  };
}

export function deleteVaultEntry(ownerKey, id) {
  const res = db.prepare('DELETE FROM office_password_vault WHERE id = ? AND ownerKey = ?').run(String(id), String(ownerKey || 'guest_office'));
  return res.changes > 0;
}

/**
 * Server-internal ONLY! Decrypts saved credential matching a domain or site name
 * so the Cloud Computer can auto-fill login forms without EVER exposing the password to the LLM.
 */
export function getDecryptedVaultForDomain(ownerKey, targetHint = '') {
  const cleanOwner = String(ownerKey || 'guest_office');
  const norm = normalizeVaultDomain(targetHint);
  const rawLow = String(targetHint || '').trim().toLowerCase();
  const rows = db.prepare(`
    SELECT id, siteName, domain, loginUrl, username, encryptedPass, iv, authTag, notes
    FROM office_password_vault
    WHERE ownerKey = ?
    ORDER BY updatedAt DESC
  `).all(cleanOwner);

  const match = (rows || []).find((r) => {
    const d = String(r.domain || '').toLowerCase();
    const s = String(r.siteName || '').toLowerCase();
    return (norm && (d === norm || d.includes(norm) || norm.includes(d)))
      || (rawLow && (s.includes(rawLow) || rawLow.includes(s)));
  });

  if (!match) return null;
  const dec = decryptVaultSecret(match.encryptedPass, match.iv, match.authTag);
  const password = typeof dec === 'object' ? dec?.password : String(dec || '');
  if (!password) return null;

  return {
    id: match.id,
    siteName: match.siteName,
    domain: match.domain,
    loginUrl: match.loginUrl,
    username: match.username,
    password,
    notes: match.notes
  };
}
