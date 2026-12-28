import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = path.join(__dirname, 'deepernova.db');

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Initialize database schema
export function initializeDatabase() {
  // Users table
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password TEXT,
      picture TEXT,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Add rate limiting columns for existing databases
  try {
    db.exec(`ALTER TABLE users ADD COLUMN tokenLimitResetTime DATETIME`);
  } catch {
    // Column already exists
  }

  try {
    db.exec(`ALTER TABLE users ADD COLUMN lastMessageTime DATETIME`);
  } catch {
    // Column already exists
  }

  try {
    db.exec(`ALTER TABLE users ADD COLUMN messageCountInMinute INTEGER DEFAULT 0`);
  } catch {
    // Column already exists
  }

  // 1 Million Free Tokens balance tracking
  try {
    db.exec(`ALTER TABLE users ADD COLUMN tokenQuota INTEGER DEFAULT 1000000`);
  } catch {
    // Column already exists
  }

  try {
    db.exec(`ALTER TABLE users ADD COLUMN tokensUsed INTEGER DEFAULT 0`);
  } catch {
    // Column already exists
  }

  try {
    db.exec(`UPDATE users SET tokenQuota = 1000000 WHERE tokenQuota IS NULL`);
  } catch {}

  try {
    db.exec(`UPDATE users SET tokensUsed = 0 WHERE tokensUsed IS NULL`);
  } catch {}

  try {
    db.exec(`ALTER TABLE api_keys ADD COLUMN tokensUsed INTEGER DEFAULT 0`);
  } catch {
    // Column already exists
  }

  try {
    db.exec(`UPDATE api_keys SET tokensUsed = 0 WHERE tokensUsed IS NULL`);
  } catch {}

  // Chat sessions table
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      title TEXT,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // Chat messages table
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      sessionId TEXT NOT NULL,
      userId TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      personality TEXT DEFAULT 'mentor',
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (sessionId) REFERENCES chat_sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // Alter chat_messages to add search columns if they don't exist
  try {
    db.exec(`ALTER TABLE chat_messages ADD COLUMN searchQuery TEXT`);
  } catch {
    // Column already exists
  }
  try {
    db.exec(`ALTER TABLE chat_messages ADD COLUMN searchSources TEXT`);
  } catch {
    // Column already exists
  }
  try {
    db.exec(`ALTER TABLE chat_messages ADD COLUMN searchImages TEXT`);
  } catch {
    // Column already exists
  }
  try {
    db.exec(`ALTER TABLE chat_messages ADD COLUMN metadata TEXT`);
  } catch {
    // Column already exists
  }

  // API keys table
  db.exec(`
    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      name TEXT NOT NULL,
      key TEXT NOT NULL UNIQUE,
      isActive INTEGER DEFAULT 1,
      lastUsed DATETIME,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // API usage logs table (for reports, charts, and admin dashboard)
  db.exec(`
    CREATE TABLE IF NOT EXISTS api_usage_logs (
      id TEXT PRIMARY KEY,
      apiKeyId TEXT,
      userId TEXT,
      endpoint TEXT NOT NULL,
      model TEXT,
      promptTokens INTEGER DEFAULT 0,
      completionTokens INTEGER DEFAULT 0,
      totalTokens INTEGER DEFAULT 0,
      statusCode INTEGER DEFAULT 200,
      latencyMs INTEGER DEFAULT 0,
      ip TEXT,
      userAgent TEXT,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_api_logs_user ON api_usage_logs(userId)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_api_logs_created ON api_usage_logs(createdAt)`);

  // Document artifacts table (session-persistent)
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_artifacts (
      id TEXT PRIMARY KEY,
      userId TEXT,
      sessionId TEXT NOT NULL,
      prompt TEXT NOT NULL,
      response TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'docx',
      title TEXT DEFAULT 'Untitled Document',
      content TEXT,
      excelSheets TEXT,
      activeSheet INTEGER DEFAULT 0,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE SET NULL
    )
  `);

  // Index for faster session-based queries
  db.exec(`CREATE INDEX IF NOT EXISTS idx_artifacts_session ON doc_artifacts(sessionId)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_artifacts_user ON doc_artifacts(userId)`);

  // Generated images table (persistent storage for all generated images)
  db.exec(`
    CREATE TABLE IF NOT EXISTS generated_images (
      id TEXT PRIMARY KEY,
      userId TEXT,
      sessionId TEXT,
      prompt TEXT NOT NULL,
      imageUrl TEXT NOT NULL,
      model TEXT DEFAULT 'imagen-4-fast',
      size TEXT DEFAULT '1024x1024',
      reasoningUrl TEXT,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (sessionId) REFERENCES chat_sessions(id) ON DELETE SET NULL
    )
  `);

  // Index for faster queries on generated images
  db.exec(`CREATE INDEX IF NOT EXISTS idx_images_session ON generated_images(sessionId)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_images_user ON generated_images(userId)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_images_created ON generated_images(createdAt)`);

  // Uploaded images table (persistent storage for user-uploaded images in chat)
  db.exec(`
    CREATE TABLE IF NOT EXISTS uploaded_images (
      id TEXT PRIMARY KEY,
      messageId TEXT,
      sessionId TEXT NOT NULL,
      userId TEXT,
      fileName TEXT NOT NULL,
      imageData TEXT NOT NULL,
      mimeType TEXT DEFAULT 'image/jpeg',
      size INTEGER,
      analysis TEXT,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (sessionId) REFERENCES chat_sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE SET NULL
    )
  `);

  // Index for faster queries on uploaded images
  db.exec(`CREATE INDEX IF NOT EXISTS idx_uploaded_images_session ON uploaded_images(sessionId)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_uploaded_images_user ON uploaded_images(userId)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_uploaded_images_message ON uploaded_images(messageId)`);

  // Long-term memory table (stores knowledge/conclusions about user across sessions)
  db.exec(`
    CREATE TABLE IF NOT EXISTS memory_long_term (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      summary TEXT NOT NULL,
      category TEXT,
      sourceSessionId TEXT,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  db.exec(`CREATE INDEX IF NOT EXISTS idx_memory_user ON memory_long_term(userId)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_memory_created ON memory_long_term(createdAt)`);

  // Research memory table (stores cached search results & sources)
  db.exec(`
    CREATE TABLE IF NOT EXISTS research_memory (
      id TEXT PRIMARY KEY,
      userId TEXT,
      query TEXT NOT NULL,
      searchResults TEXT NOT NULL,
      sources TEXT NOT NULL,
      summary TEXT,
      category TEXT,
      confidence INTEGER DEFAULT 80,
      searchEngine TEXT DEFAULT 'serpapi',
      totalTime INTEGER,
      queryHash TEXT UNIQUE,
      lastUpdated DATETIME DEFAULT CURRENT_TIMESTAMP,
      expiresAt DATETIME,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.exec(`CREATE INDEX IF NOT EXISTS idx_research_user ON research_memory(userId)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_research_query ON research_memory(queryHash)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_research_expires ON research_memory(expiresAt)`);

  // User Global Memory table (persistent knowledge base for each user across all sessions)
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_global_memory (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL UNIQUE,
      globalMemory TEXT NOT NULL DEFAULT '',
      messageCount INTEGER DEFAULT 0,
      lastUpdatedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  db.exec(`CREATE INDEX IF NOT EXISTS idx_global_memory_user ON user_global_memory(userId)`);

  // Cloud Explorer files & folders table
  db.exec(`
    CREATE TABLE IF NOT EXISTS cloud_files (
      id TEXT PRIMARY KEY,
      userId TEXT,
      parentId TEXT,
      name TEXT NOT NULL,
      type TEXT NOT NULL, -- 'folder', 'docx', 'excel', 'pptx'
      path TEXT NOT NULL DEFAULT '/',
      content TEXT, -- JSON payload of the document contents
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (parentId) REFERENCES cloud_files(id) ON DELETE CASCADE
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_cloud_parent ON cloud_files(parentId)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_cloud_user ON cloud_files(userId)`);
  try { db.exec(`ALTER TABLE cloud_files ADD COLUMN size INTEGER DEFAULT 0`); } catch {}
  try { db.exec(`ALTER TABLE cloud_files ADD COLUMN category TEXT DEFAULT 'other'`); } catch {}
  try { db.exec(`ALTER TABLE cloud_files ADD COLUMN fileData TEXT`); } catch {}
  try { db.exec(`ALTER TABLE cloud_files ADD COLUMN ownerEmail TEXT`); } catch {}
  try { db.exec(`ALTER TABLE cloud_files ADD COLUMN folderType TEXT DEFAULT 'private'`); } catch {}
  try { db.exec(`ALTER TABLE cloud_files ADD COLUMN founder TEXT`); } catch {}
  try { db.exec(`ALTER TABLE cloud_files ADD COLUMN founderEmail TEXT`); } catch {}
  try { db.exec(`ALTER TABLE cloud_files ADD COLUMN ceo TEXT`); } catch {}
  try { db.exec(`ALTER TABLE cloud_files ADD COLUMN ceoEmail TEXT`); } catch {}
  try { db.exec(`ALTER TABLE cloud_files ADD COLUMN employeeEmails TEXT`); } catch {}
  try { db.exec(`ALTER TABLE cloud_files ADD COLUMN folderCreator TEXT`); } catch {}
  try { db.exec(`ALTER TABLE cloud_files ADD COLUMN folderCreatorRole TEXT`); } catch {}
  try { db.exec(`ALTER TABLE cloud_files ADD COLUMN thumbnail TEXT`); } catch {}
  try { db.exec(`ALTER TABLE cloud_files ADD COLUMN checksum TEXT`); } catch {}
  try { db.exec(`CREATE INDEX IF NOT EXISTS idx_cloud_owner ON cloud_files(ownerEmail)`); } catch {}
  try { db.exec(`CREATE INDEX IF NOT EXISTS idx_cloud_foldertype ON cloud_files(folderType)`); } catch {}

  // 🔒 ZERO-TRUST PRIVACY SANITIZATION:
  // Convert any unshared files, KTP, photos, documents, and personal media to strictly 'private'
  try {
    const sanitized = db.prepare(`
      UPDATE cloud_files 
      SET folderType = 'private' 
      WHERE folderType = 'company' 
        AND (employeeEmails IS NULL OR employeeEmails = '' OR employeeEmails = '[]')
        AND (founderEmail IS NULL OR founderEmail = '')
        AND (ceoEmail IS NULL OR ceoEmail = '')
    `).run();
    if (sanitized.changes > 0) {
      console.log(`🔒 [SECURITY LOCKDOWN] Quarantined ${sanitized.changes} personal files to private mode`);
    }
  } catch (err) {
    // ignore
  }

  // ⚡ AI Agent Sessions & Transparent Chain-of-Work table
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_sessions (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      title TEXT,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_messages (
      id TEXT PRIMARY KEY,
      sessionId TEXT NOT NULL,
      userId TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      chainOfWork TEXT,
      sandboxFiles TEXT,
      screenshotUrl TEXT,
      reasoning TEXT,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  try {
    db.exec(`ALTER TABLE agent_messages ADD COLUMN reasoning TEXT`);
  } catch (_) {}
  db.exec(`CREATE INDEX IF NOT EXISTS idx_agent_messages_session ON agent_messages(sessionId)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_agent_sessions_user ON agent_sessions(userId)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_sessions_user ON chat_sessions(userId)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(sessionId)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(userId)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_api_keys_key ON api_keys(key)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_api_logs_user ON api_usage_logs(userId, createdAt)`);

  // Persistent background AI chat jobs table (survives APK backgrounding, network drops, & reloads)
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_jobs (
      id TEXT PRIMARY KEY,
      userId TEXT,
      deviceId TEXT,
      sessionId TEXT NOT NULL,
      userMessageId TEXT,
      assistantMessageId TEXT,
      status TEXT NOT NULL DEFAULT 'queued',
      model TEXT,
      personality TEXT DEFAULT 'mentor',
      language TEXT DEFAULT 'id',
      isPrivate INTEGER DEFAULT 0,
      userPrompt TEXT,
      text TEXT DEFAULT '',
      reasoningText TEXT DEFAULT '',
      reasoningDuration TEXT,
      searchQuery TEXT,
      searchSources TEXT,
      searchImages TEXT,
      searchSteps TEXT,
      error TEXT,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_jobs_session ON chat_jobs(sessionId, updatedAt)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_jobs_user ON chat_jobs(userId, updatedAt)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_jobs_device ON chat_jobs(deviceId, updatedAt)`);

  // Honest Real-Time Site Visitor & Active IP Analytics (Zero Fake Baselines)
  db.exec(`
    CREATE TABLE IF NOT EXISTS site_analytics_counters (
      metric TEXT PRIMARY KEY,
      value INTEGER NOT NULL DEFAULT 0,
      updatedAt INTEGER NOT NULL
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS site_visitor_ips (
      ipHash TEXT PRIMARY KEY,
      maskedIp TEXT,
      visitCount INTEGER NOT NULL DEFAULT 1,
      firstSeenAt INTEGER NOT NULL,
      lastSeenAt INTEGER NOT NULL
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_site_visitor_ips_last_seen ON site_visitor_ips(lastSeenAt)`);

  const nowInit = Date.now();
  const seedCounterStmt = db.prepare(`
    INSERT OR IGNORE INTO site_analytics_counters (metric, value, updatedAt)
    VALUES (?, 0, ?)
  `);
  seedCounterStmt.run('total_page_views', nowInit);
  seedCounterStmt.run('extra_tokens_generated', nowInit);

  // ========================================================================
  // 🏢 DEEPERNOVA OFFICE AGENT (GROKBOT-GRADE MULTI-BOT, ROUTINES, MCP & VAULT)
  // ========================================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS office_bots (
      id TEXT PRIMARY KEY,
      ownerKey TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      avatar TEXT DEFAULT 'briefcase',
      accentColor TEXT DEFAULT '#6366f1',
      systemRules TEXT DEFAULT '',
      workspaceScope TEXT NOT NULL,
      model TEXT DEFAULT 'nemotron-3.5-lightning',
      isCoordinator INTEGER DEFAULT 0,
      status TEXT DEFAULT 'idle',
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_office_bots_owner ON office_bots(ownerKey, isCoordinator DESC, createdAt ASC)`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS office_bot_memories (
      id TEXT PRIMARY KEY,
      botId TEXT NOT NULL,
      ownerKey TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'fact',
      content TEXT NOT NULL,
      source TEXT DEFAULT 'user',
      pinned INTEGER DEFAULT 0,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_office_mem_bot ON office_bot_memories(botId, pinned DESC, createdAt DESC)`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS office_bot_messages (
      id TEXT PRIMARY KEY,
      botId TEXT NOT NULL,
      ownerKey TEXT NOT NULL,
      senderType TEXT NOT NULL,
      senderName TEXT DEFAULT '',
      content TEXT NOT NULL,
      metadataJson TEXT DEFAULT '{}',
      createdAt INTEGER NOT NULL
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_office_msgs_bot ON office_bot_messages(botId, createdAt ASC)`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS office_bridge_messages (
      id TEXT PRIMARY KEY,
      ownerKey TEXT NOT NULL,
      fromBotId TEXT NOT NULL,
      toBotId TEXT NOT NULL,
      taskSummary TEXT NOT NULL,
      payloadJson TEXT DEFAULT '{}',
      responseText TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'delivered',
      createdAt INTEGER NOT NULL,
      completedAt INTEGER
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_office_bridge_owner ON office_bridge_messages(ownerKey, createdAt DESC)`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS office_routines (
      id TEXT PRIMARY KEY,
      botId TEXT NOT NULL,
      ownerKey TEXT NOT NULL,
      name TEXT NOT NULL,
      prompt TEXT NOT NULL,
      scheduleType TEXT NOT NULL DEFAULT 'interval',
      scheduleExpr TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
      approvalRequired INTEGER NOT NULL DEFAULT 1,
      allowedAppsJson TEXT DEFAULT '["canva","instagram","sandbox","web_search"]',
      enabled INTEGER NOT NULL DEFAULT 1,
      lastRunAt INTEGER,
      nextRunAt INTEGER,
      lastStatus TEXT DEFAULT 'never',
      lastSummary TEXT DEFAULT '',
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_office_routines_due ON office_routines(enabled, nextRunAt)`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS office_connections (
      id TEXT PRIMARY KEY,
      ownerKey TEXT NOT NULL,
      provider TEXT NOT NULL,
      label TEXT NOT NULL,
      externalAccountId TEXT DEFAULT '',
      authType TEXT NOT NULL DEFAULT 'token',
      encryptedCreds TEXT DEFAULT '',
      iv TEXT DEFAULT '',
      authTag TEXT DEFAULT '',
      scopes TEXT DEFAULT '',
      expiresAt INTEGER,
      metaJson TEXT DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'connected',
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_office_conns_owner ON office_connections(ownerKey, provider)`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS office_mcp_servers (
      id TEXT PRIMARY KEY,
      ownerKey TEXT NOT NULL,
      name TEXT NOT NULL,
      transport TEXT NOT NULL DEFAULT 'streamable_http',
      endpoint TEXT NOT NULL,
      authHeaderEnc TEXT DEFAULT '',
      iv TEXT DEFAULT '',
      authTag TEXT DEFAULT '',
      toolsJson TEXT DEFAULT '[]',
      enabled INTEGER NOT NULL DEFAULT 1,
      lastSyncAt INTEGER,
      lastError TEXT DEFAULT '',
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_office_mcp_owner ON office_mcp_servers(ownerKey, enabled)`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS office_skills (
      id TEXT PRIMARY KEY,
      botId TEXT DEFAULT '',
      ownerKey TEXT NOT NULL,
      name TEXT NOT NULL,
      triggerPhrase TEXT DEFAULT '',
      stepsJson TEXT NOT NULL DEFAULT '[]',
      compiledMarkdown TEXT NOT NULL DEFAULT '',
      useCount INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_office_skills_owner ON office_skills(ownerKey, createdAt DESC)`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS office_approvals (
      id TEXT PRIMARY KEY,
      ownerKey TEXT NOT NULL,
      botId TEXT NOT NULL,
      runId TEXT DEFAULT '',
      provider TEXT NOT NULL,
      actionName TEXT NOT NULL,
      riskLevel TEXT NOT NULL DEFAULT 'high',
      title TEXT NOT NULL,
      payloadJson TEXT NOT NULL,
      previewMetaJson TEXT DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending',
      decisionNote TEXT DEFAULT '',
      executionResultJson TEXT DEFAULT '{}',
      decidedAt INTEGER,
      createdAt INTEGER NOT NULL
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_office_approvals_owner ON office_approvals(ownerKey, status, createdAt DESC)`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS office_audit_logs (
      id TEXT PRIMARY KEY,
      ownerKey TEXT NOT NULL,
      botId TEXT DEFAULT '',
      sourceType TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'system',
      actionName TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ok',
      summary TEXT NOT NULL,
      detailJson TEXT DEFAULT '{}',
      createdAt INTEGER NOT NULL
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_office_audit_owner ON office_audit_logs(ownerKey, createdAt DESC)`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS office_groups (
      id TEXT PRIMARY KEY,
      ownerKey TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      memberBotIdsJson TEXT NOT NULL DEFAULT '[]',
      leadBotId TEXT DEFAULT '',
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_office_groups_owner ON office_groups(ownerKey, createdAt ASC)`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS office_group_messages (
      id TEXT PRIMARY KEY,
      groupId TEXT NOT NULL,
      ownerKey TEXT NOT NULL,
      senderType TEXT NOT NULL,
      senderBotId TEXT DEFAULT '',
      senderName TEXT DEFAULT '',
      senderColor TEXT DEFAULT '#0890ff',
      content TEXT NOT NULL,
      metadataJson TEXT DEFAULT '{}',
      createdAt INTEGER NOT NULL
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_office_group_msgs ON office_group_messages(groupId, createdAt ASC)`);

  console.log('✅ Database initialized');
}

// User operations
export const userDb = {
  create: (id, email, name, password, picture) => {
    const stmt = db.prepare(`
      INSERT INTO users (id, email, name, password, picture)
      VALUES (?, ?, ?, ?, ?)
    `);
    stmt.run(id, email, name, password, picture);
    return userDb.findById(id);
  },

  findById: (id) => {
    const stmt = db.prepare('SELECT * FROM users WHERE id = ?');
    return stmt.get(id);
  },

  findByEmail: (email) => {
    const stmt = db.prepare('SELECT * FROM users WHERE email = ?');
    return stmt.get(email);
  },

  update: (id, data) => {
    const ALLOWED_COLUMNS = new Set(['email', 'name', 'password', 'picture', 'tokenQuota', 'tokensUsed']);
    const keys = Object.keys(data || {}).filter(key => ALLOWED_COLUMNS.has(key));
    if (keys.length === 0) return userDb.findById(id);
    const set = keys.map(key => `${key} = ?`).join(', ');
    const values = keys.map(key => data[key]);
    const stmt = db.prepare(`
      UPDATE users 
      SET ${set}, updatedAt = CURRENT_TIMESTAMP 
      WHERE id = ?
    `);
    stmt.run(...values, id);
    return userDb.findById(id);
  },

  getTokenBalance: (userId) => {
    const user = userDb.findById(userId);
    if (!user) return null;
    const tokenQuota = (user.tokenQuota !== undefined && user.tokenQuota !== null) ? Number(user.tokenQuota) : 1000000;
    const tokensUsed = Number(user.tokensUsed || 0);
    return {
      tokenQuota,
      tokensUsed,
      remainingTokens: Math.max(0, tokenQuota - tokensUsed)
    };
  },

  consumeTokens: (userId, tokens) => {
    const numTokens = Math.max(0, parseInt(tokens, 10) || 0);
    if (numTokens <= 0) return userDb.getTokenBalance(userId);
    const stmt = db.prepare(`
      UPDATE users 
      SET tokensUsed = COALESCE(tokensUsed, 0) + ?, updatedAt = CURRENT_TIMESTAMP 
      WHERE id = ?
    `);
    stmt.run(numTokens, userId);
    return userDb.getTokenBalance(userId);
  }
};

// Chat session operations
export const sessionDb = {
  create: (id, userId, title) => {
    const stmt = db.prepare(`
      INSERT INTO chat_sessions (id, userId, title)
      VALUES (?, ?, ?)
    `);
    stmt.run(id, userId, title || null);
    return sessionDb.findById(id);
  },

  findById: (id) => {
    const stmt = db.prepare('SELECT * FROM chat_sessions WHERE id = ?');
    return stmt.get(id);
  },

  findByUserId: (userId) => {
    const stmt = db.prepare(`
      SELECT * FROM chat_sessions 
      WHERE userId = ? 
      ORDER BY updatedAt DESC
    `);
    return stmt.all(userId);
  },

  update: (id, data) => {
    const ALLOWED_COLUMNS = new Set(['title']);
    const keys = Object.keys(data || {}).filter(key => ALLOWED_COLUMNS.has(key));
    if (keys.length === 0) return sessionDb.findById(id);
    const set = keys.map(key => `${key} = ?`).join(', ');
    const values = keys.map(key => data[key]);
    const stmt = db.prepare(`
      UPDATE chat_sessions 
      SET ${set}, updatedAt = CURRENT_TIMESTAMP 
      WHERE id = ?
    `);
    stmt.run(...values, id);
    return sessionDb.findById(id);
  },

  delete: (id) => {
    const stmt = db.prepare('DELETE FROM chat_sessions WHERE id = ?');
    stmt.run(id);
  }
};

// Chat message operations
export const messageDb = {
  create: (id, sessionId, userId, role, content, personality, searchQuery, searchSources) => {
    const stmt = db.prepare(`
      INSERT INTO chat_messages (id, sessionId, userId, role, content, personality, searchQuery, searchSources)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(id, sessionId, userId, role, content, personality || 'mentor', searchQuery || null, searchSources ? JSON.stringify(searchSources) : null);
    return messageDb.findById(id);
  },

  findById: (id) => {
    const stmt = db.prepare('SELECT * FROM chat_messages WHERE id = ?');
    const row = stmt.get(id);
    if (row && row.searchSources) {
      try {
        row.searchSources = JSON.parse(row.searchSources);
      } catch (e) {
        row.searchSources = [];
      }
    }
    return row;
  },

  findBySessionId: (sessionId) => {
    const stmt = db.prepare(`
      SELECT rowid, * FROM chat_messages 
      WHERE sessionId = ? 
      ORDER BY createdAt ASC, rowid ASC
    `);
    const rows = stmt.all(sessionId);
    return rows.map(row => {
      if (row && row.searchSources) {
        try {
          row.searchSources = JSON.parse(row.searchSources);
        } catch (e) {
          row.searchSources = [];
        }
      }
      return row;
    });
  },

  deleteBySessionId: (sessionId) => {
    const stmt = db.prepare('DELETE FROM chat_messages WHERE sessionId = ?');
    stmt.run(sessionId);
  }
};

try { db.exec('ALTER TABLE chat_jobs ADD COLUMN browserPages TEXT'); } catch {}
try { db.exec('ALTER TABLE chat_jobs ADD COLUMN memoryActions TEXT'); } catch {}
try { db.exec('ALTER TABLE chat_jobs ADD COLUMN subAgentData TEXT'); } catch {}
try { db.exec("ALTER TABLE chat_jobs ADD COLUMN browserAgentMode TEXT DEFAULT 'auto'"); } catch {}

function deserializeChatJob(row) {
  if (!row) return null;
  const parseJson = (raw, fallback) => {
    if (!raw) return fallback;
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return fallback;
    }
  };
  return {
    ...row,
    isPrivate: Boolean(row.isPrivate),
    searchSources: parseJson(row.searchSources, []),
    searchImages: parseJson(row.searchImages, []),
    searchSteps: parseJson(row.searchSteps, []),
    browserPages: parseJson(row.browserPages, []),
    memoryActions: parseJson(row.memoryActions, []),
    subAgentData: parseJson(row.subAgentData, null),
    browserAgentMode: row.browserAgentMode || 'auto'
  };
}

export const chatJobDb = {
  upsert: (job) => {
    if (!job || !job.id) return null;
    const now = Date.now();
    const stmt = db.prepare(`
      INSERT INTO chat_jobs (
        id, userId, deviceId, sessionId, userMessageId, assistantMessageId,
        status, model, personality, language, isPrivate, userPrompt,
        text, reasoningText, reasoningDuration, searchQuery,
        searchSources, searchImages, searchSteps, browserPages, memoryActions, subAgentData, browserAgentMode,
        error, createdAt, updatedAt
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        text = excluded.text,
        reasoningText = excluded.reasoningText,
        reasoningDuration = excluded.reasoningDuration,
        searchQuery = excluded.searchQuery,
        searchSources = excluded.searchSources,
        searchImages = excluded.searchImages,
        searchSteps = excluded.searchSteps,
        browserPages = excluded.browserPages,
        memoryActions = excluded.memoryActions,
        subAgentData = excluded.subAgentData,
        browserAgentMode = excluded.browserAgentMode,
        error = excluded.error,
        updatedAt = excluded.updatedAt
    `);
    stmt.run(
      String(job.id),
      job.userId || null,
      job.deviceId || null,
      String(job.sessionId),
      job.userMessageId ? String(job.userMessageId) : null,
      job.assistantMessageId ? String(job.assistantMessageId) : null,
      String(job.status || 'queued'),
      job.model || null,
      job.personality || 'mentor',
      job.language || 'id',
      job.isPrivate ? 1 : 0,
      job.userPrompt || '',
      job.text || '',
      job.reasoningText || '',
      job.reasoningDuration || null,
      job.searchQuery || null,
      job.searchSources ? JSON.stringify(job.searchSources) : null,
      job.searchImages ? JSON.stringify(job.searchImages) : null,
      job.searchSteps ? JSON.stringify(job.searchSteps) : null,
      job.browserPages ? JSON.stringify(job.browserPages) : null,
      Array.isArray(job.memoryActions) && job.memoryActions.length > 0 ? JSON.stringify(job.memoryActions) : null,
      job.subAgentData ? JSON.stringify(job.subAgentData) : null,
      job.browserAgentMode || 'auto',
      job.error || null,
      Number(job.createdAt) || now,
      Number(job.updatedAt) || now
    );
    return chatJobDb.findById(job.id);
  },

  findById: (id) => {
    if (!id) return null;
    const row = db.prepare('SELECT * FROM chat_jobs WHERE id = ?').get(String(id));
    return deserializeChatJob(row);
  },

  findRecentForCaller: ({ userId = null, deviceId = null, sinceMs = 0, limit = 15 } = {}) => {
    let rows = [];
    if (userId) {
      rows = db.prepare(`
        SELECT * FROM chat_jobs
        WHERE (userId = ? OR (userId IS NULL AND deviceId = ?)) AND updatedAt >= ?
        ORDER BY updatedAt DESC
        LIMIT ?
      `).all(String(userId), deviceId ? String(deviceId) : '__none__', Number(sinceMs) || 0, limit);
    } else if (deviceId) {
      rows = db.prepare(`
        SELECT * FROM chat_jobs
        WHERE userId IS NULL AND deviceId = ? AND updatedAt >= ?
        ORDER BY updatedAt DESC
        LIMIT ?
      `).all(String(deviceId), Number(sinceMs) || 0, limit);
    }
    return rows.map(deserializeChatJob);
  },

  deleteBySessionId: (sessionId) => {
    db.prepare('DELETE FROM chat_jobs WHERE sessionId = ?').run(String(sessionId));
  },

  pruneOld: (maxAgeMs = 24 * 60 * 60 * 1000) => {
    const cutoff = Date.now() - maxAgeMs;
    db.prepare('DELETE FROM chat_jobs WHERE updatedAt < ?').run(cutoff);
  }
};

// API key operations
export const apiKeyDb = {
  create: (id, userId, name, key) => {
    const stmt = db.prepare(`
      INSERT INTO api_keys (id, userId, name, key, isActive)
      VALUES (?, ?, ?, ?, 1)
    `);
    stmt.run(id, userId, name, key);
    return apiKeyDb.findById(id);
  },

  findById: (id) => {
    const stmt = db.prepare('SELECT * FROM api_keys WHERE id = ?');
    return stmt.get(id);
  },

  findByUserId: (userId) => {
    const stmt = db.prepare(`
      SELECT id, userId, name, key, isActive, lastUsed, createdAt, updatedAt
      FROM api_keys 
      WHERE userId = ? 
      ORDER BY createdAt DESC
    `);
    return stmt.all(userId);
  },

  findByKey: (key) => {
    const stmt = db.prepare('SELECT * FROM api_keys WHERE key = ?');
    return stmt.get(key);
  },

  update: (id, data) => {
    const ALLOWED_COLUMNS = new Set(['name', 'isActive', 'lastUsed', 'tokensUsed']);
    const keys = Object.keys(data || {}).filter(key => ALLOWED_COLUMNS.has(key));
    if (keys.length === 0) return apiKeyDb.findById(id);
    const set = keys.map(key => `${key} = ?`).join(', ');
    const values = keys.map(key => data[key]);
    const stmt = db.prepare(`
      UPDATE api_keys 
      SET ${set}, updatedAt = CURRENT_TIMESTAMP 
      WHERE id = ?
    `);
    stmt.run(...values, id);
    return apiKeyDb.findById(id);
  },

  updateLastUsed: (id) => {
    const stmt = db.prepare(`
      UPDATE api_keys 
      SET lastUsed = CURRENT_TIMESTAMP 
      WHERE id = ?
    `);
    stmt.run(id);
  },

  consumeTokens: (id, tokens) => {
    const numTokens = Math.max(0, parseInt(tokens, 10) || 0);
    const stmt = db.prepare(`
      UPDATE api_keys 
      SET tokensUsed = COALESCE(tokensUsed, 0) + ?, lastUsed = CURRENT_TIMESTAMP, updatedAt = CURRENT_TIMESTAMP 
      WHERE id = ?
    `);
    stmt.run(numTokens, id);
  },

  delete: (id) => {
    const stmt = db.prepare('DELETE FROM api_keys WHERE id = ?');
    stmt.run(id);
  },

  deleteByUserId: (userId) => {
    const stmt = db.prepare('DELETE FROM api_keys WHERE userId = ?');
    stmt.run(userId);
  }
};

// API usage logs operations
export const apiLogDb = {
  create: (id, apiKeyId, userId, endpoint, model, promptTokens, completionTokens, totalTokens, statusCode, latencyMs, ip, userAgent) => {
    try {
      const stmt = db.prepare(`
        INSERT INTO api_usage_logs (id, apiKeyId, userId, endpoint, model, promptTokens, completionTokens, totalTokens, statusCode, latencyMs, ip, userAgent)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      stmt.run(
        id,
        apiKeyId || null,
        userId || null,
        endpoint || '/v1/chat/completions',
        model || 'qwen2.5-vl-72b',
        promptTokens || 0,
        completionTokens || 0,
        totalTokens || 0,
        statusCode || 200,
        latencyMs || 0,
        ip || null,
        userAgent || null
      );
    } catch (e) {
      console.warn('[apiLogDb] Insert log error:', e.message);
    }
  },

  getUserHistory: (userId, days = 7) => {
    try {
      const stmt = db.prepare(`
        SELECT 
          DATE(createdAt) as date,
          COUNT(*) as requestCount,
          COALESCE(SUM(totalTokens), 0) as totalTokens,
          COALESCE(SUM(promptTokens), 0) as promptTokens,
          COALESCE(SUM(completionTokens), 0) as completionTokens,
          ROUND(AVG(latencyMs)) as avgLatency
        FROM api_usage_logs
        WHERE userId = ?
        GROUP BY DATE(createdAt)
        ORDER BY date ASC
        LIMIT ?
      `);
      return stmt.all(userId, days);
    } catch (e) {
      return [];
    }
  },

  getRecentLogs: (userId, limit = 20) => {
    try {
      const stmt = db.prepare(`
        SELECT id, endpoint, model, promptTokens, completionTokens, totalTokens, statusCode, latencyMs, createdAt
        FROM api_usage_logs
        WHERE userId = ?
        ORDER BY createdAt DESC
        LIMIT ?
      `);
      return stmt.all(userId, limit);
    } catch (e) {
      return [];
    }
  },

  getAdminSummary: () => {
    try {
      const totals = db.prepare(`
        SELECT 
          COUNT(*) as totalRequests,
          COALESCE(SUM(totalTokens), 0) as totalTokensConsumed,
          COUNT(DISTINCT userId) as activeUsers,
          ROUND(AVG(latencyMs)) as overallAvgLatency
        FROM api_usage_logs
      `).get();

      const topModels = db.prepare(`
        SELECT model, COUNT(*) as count, COALESCE(SUM(totalTokens), 0) as tokens
        FROM api_usage_logs
        GROUP BY model
        ORDER BY count DESC
        LIMIT 5
      `).all();

      const recentActivity = db.prepare(`
        SELECT l.*, u.email as userEmail
        FROM api_usage_logs l
        LEFT JOIN users u ON l.userId = u.id
        ORDER BY l.createdAt DESC
        LIMIT 50
      `).all();

      return {
        totals,
        topModels,
        recentActivity
      };
    } catch (e) {
      return { error: e.message };
    }
  }
};

// Document artifact operations (session-persistent)
export const artifactDb = {
  create: (id, sessionId, prompt, response, type, title, content, excelSheets, activeSheet, userId) => {
    const stmt = db.prepare(`
      INSERT INTO doc_artifacts (id, userId, sessionId, prompt, response, type, title, content, excelSheets, activeSheet)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(id, userId || null, sessionId, prompt, response, type, title || 'Untitled Document',
      content ? JSON.stringify(content) : null,
      excelSheets ? JSON.stringify(excelSheets) : null,
      activeSheet ?? 0);
    return artifactDb.findById(id);
  },

  findById: (id) => {
    const stmt = db.prepare('SELECT * FROM doc_artifacts WHERE id = ?');
    const row = stmt.get(id);
    return row ? artifactDb._parse(row) : null;
  },

  findBySessionId: (sessionId) => {
    const stmt = db.prepare(`
      SELECT * FROM doc_artifacts 
      WHERE sessionId = ? 
      ORDER BY createdAt DESC
      LIMIT 50
    `);
    return stmt.all(sessionId).map(artifactDb._parse);
  },

  findByUserId: (userId) => {
    const stmt = db.prepare(`
      SELECT * FROM doc_artifacts 
      WHERE userId = ? 
      ORDER BY createdAt DESC
      LIMIT 50
    `);
    return stmt.all(userId).map(artifactDb._parse);
  },

  delete: (id) => {
    const stmt = db.prepare('DELETE FROM doc_artifacts WHERE id = ?');
    stmt.run(id);
  },

  deleteBySessionId: (sessionId) => {
    const stmt = db.prepare('DELETE FROM doc_artifacts WHERE sessionId = ?');
    stmt.run(sessionId);
  },

  _parse: (row) => {
    if (!row) return null;
    return {
      ...row,
      content: row.content ? JSON.parse(row.content) : null,
      excelSheets: row.excelSheets ? JSON.parse(row.excelSheets) : null,
    };
  }
};

// Generated images operations
export const imageDb = {
  create: (id, userId, sessionId, prompt, imageUrl, model, size, reasoningUrl) => {
    const stmt = db.prepare(`
      INSERT INTO generated_images (id, userId, sessionId, prompt, imageUrl, model, size, reasoningUrl)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(id, userId || null, sessionId || null, prompt, imageUrl, model, size, reasoningUrl || null);
    return imageDb.findById(id);
  },

  findById: (id) => {
    const stmt = db.prepare('SELECT * FROM generated_images WHERE id = ?');
    return stmt.get(id);
  },

  findBySessionId: (sessionId) => {
    const stmt = db.prepare(`
      SELECT * FROM generated_images 
      WHERE sessionId = ? 
      ORDER BY createdAt DESC
    `);
    return stmt.all(sessionId);
  },

  findByUserId: (userId) => {
    const stmt = db.prepare(`
      SELECT * FROM generated_images 
      WHERE userId = ? 
      ORDER BY createdAt DESC
      LIMIT 100
    `);
    return stmt.all(userId);
  },

  findRecent: (limit = 50) => {
    const stmt = db.prepare(`
      SELECT * FROM generated_images 
      ORDER BY createdAt DESC
      LIMIT ?
    `);
    return stmt.all(limit);
  },

  delete: (id) => {
    const stmt = db.prepare('DELETE FROM generated_images WHERE id = ?');
    stmt.run(id);
  },

  deleteBySessionId: (sessionId) => {
    const stmt = db.prepare('DELETE FROM generated_images WHERE sessionId = ?');
    stmt.run(sessionId);
  }
};

// Long-term memory operations
export const memoryDb = {
  create: (id, userId, summary, category = null, sourceSessionId = null) => {
    const stmt = db.prepare(`
      INSERT INTO memory_long_term (id, userId, summary, category, sourceSessionId, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `);
    stmt.run(id, userId, summary, category, sourceSessionId);
    return memoryDb.findById(id);
  },

  findById: (id) => {
    const stmt = db.prepare('SELECT * FROM memory_long_term WHERE id = ?');
    return stmt.get(id);
  },

  findByUser: (userId, limit = 100) => {
    const stmt = db.prepare(`
      SELECT * FROM memory_long_term 
      WHERE userId = ? 
      ORDER BY updatedAt DESC 
      LIMIT ?
    `);
    return stmt.all(userId, limit);
  },

  findByCategory: (userId, category) => {
    const stmt = db.prepare(`
      SELECT * FROM memory_long_term 
      WHERE userId = ? AND category = ? 
      ORDER BY updatedAt DESC
    `);
    return stmt.all(userId, category);
  },

  update: (id, data) => {
    const ALLOWED_COLUMNS = new Set(['summary', 'category', 'sourceSessionId']);
    const keys = Object.keys(data || {}).filter(key => ALLOWED_COLUMNS.has(key));
    if (keys.length === 0) return memoryDb.findById(id);
    const set = keys.map(key => `${key} = ?`).join(', ');
    const values = keys.map(key => data[key]);
    const stmt = db.prepare(`
      UPDATE memory_long_term 
      SET ${set}, updatedAt = CURRENT_TIMESTAMP 
      WHERE id = ?
    `);
    stmt.run(...values, id);
    return memoryDb.findById(id);
  },

  delete: (id) => {
    const stmt = db.prepare('DELETE FROM memory_long_term WHERE id = ?');
    stmt.run(id);
    return true;
  },

  deleteByUser: (userId) => {
    const stmt = db.prepare('DELETE FROM memory_long_term WHERE userId = ?');
    stmt.run(userId);
    return true;
  },

  getAsText: (userId) => {
    const memories = memoryDb.findByUser(userId, 500);
    if (!memories || memories.length === 0) {
      return 'No long-term memories recorded yet.';
    }

    let text = `=== LONG-TERM MEMORY FOR USER ${userId} ===\n`;
    text += `Generated: ${new Date().toISOString()}\n`;
    text += `Total Memories: ${memories.length}\n\n`;

    const grouped = {};
    memories.forEach(mem => {
      const cat = mem.category || 'General';
      if (!grouped[cat]) grouped[cat] = [];
      grouped[cat].push(mem);
    });

    for (const [category, mems] of Object.entries(grouped)) {
      text += `\n## ${category}\n`;
      mems.forEach((mem, idx) => {
        text += `\n${idx + 1}. ${mem.summary}\n`;
        text += `   (Updated: ${mem.updatedAt})\n`;
      });
    }

    return text;
  }
};

// Research memory operations (cached search results)
export const researchMemoryDb = {
  create: (id, userId, query, searchResults, sources, options = {}) => {
    const queryHash = crypto.createHash('sha256').update(query.toLowerCase()).digest('hex');
    const expiresAt = new Date(Date.now() + (options.ttl || 7 * 24 * 60 * 60 * 1000)); // 7 days default
    
    const stmt = db.prepare(`
      INSERT INTO research_memory 
      (id, userId, query, searchResults, sources, summary, category, confidence, searchEngine, totalTime, queryHash, lastUpdated, expiresAt, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, CURRENT_TIMESTAMP)
    `);
    
    stmt.run(
      id,
      userId,
      query,
      JSON.stringify(searchResults),
      JSON.stringify(sources),
      options.summary || null,
      options.category || 'general',
      options.confidence || 80,
      options.searchEngine || 'serpapi',
      options.totalTime || null,
      queryHash,
      expiresAt.toISOString()
    );
    
    return researchMemoryDb.findById(id);
  },

  findById: (id) => {
    const stmt = db.prepare('SELECT * FROM research_memory WHERE id = ?');
    const result = stmt.get(id);
    if (result) {
      result.searchResults = JSON.parse(result.searchResults);
      result.sources = JSON.parse(result.sources);
    }
    return result;
  },

  findByQueryHash: (queryHash) => {
    const stmt = db.prepare('SELECT * FROM research_memory WHERE queryHash = ? AND expiresAt > CURRENT_TIMESTAMP');
    const result = stmt.get(queryHash);
    if (result) {
      result.searchResults = JSON.parse(result.searchResults);
      result.sources = JSON.parse(result.sources);
    }
    return result;
  },

  findByUser: (userId, limit = 100) => {
    const stmt = db.prepare(`
      SELECT * FROM research_memory 
      WHERE userId = ? AND expiresAt > CURRENT_TIMESTAMP
      ORDER BY lastUpdated DESC 
      LIMIT ?
    `);
    const results = stmt.all(userId, limit);
    return results.map(r => ({
      ...r,
      searchResults: JSON.parse(r.searchResults),
      sources: JSON.parse(r.sources)
    }));
  },

  findByCategory: (userId, category) => {
    const stmt = db.prepare(`
      SELECT * FROM research_memory 
      WHERE userId = ? AND category = ? AND expiresAt > CURRENT_TIMESTAMP
      ORDER BY lastUpdated DESC
    `);
    const results = stmt.all(userId, category);
    return results.map(r => ({
      ...r,
      searchResults: JSON.parse(r.searchResults),
      sources: JSON.parse(r.sources)
    }));
  },

  update: (id, data) => {
    const ALLOWED_COLUMNS = new Set(['query', 'searchResults', 'sources', 'summary', 'category', 'confidence', 'searchEngine', 'totalTime', 'expiresAt']);
    const keys = Object.keys(data || {}).filter(key => ALLOWED_COLUMNS.has(key));
    if (keys.length === 0) return researchMemoryDb.findById(id);
    const set = keys.map(key => `${key} = ?`).join(', ');
    const values = keys.map(key => data[key]);
    const stmt = db.prepare(`
      UPDATE research_memory 
      SET ${set}, lastUpdated = CURRENT_TIMESTAMP 
      WHERE id = ?
    `);
    stmt.run(...values, id);
    return researchMemoryDb.findById(id);
  },

  delete: (id) => {
    const stmt = db.prepare('DELETE FROM research_memory WHERE id = ?');
    stmt.run(id);
    return true;
  },

  cleanExpired: () => {
    const stmt = db.prepare('DELETE FROM research_memory WHERE expiresAt < CURRENT_TIMESTAMP');
    const result = stmt.run();
    return result.changes;
  },

  updateConfidence: (id, confidence) => {
    const stmt = db.prepare('UPDATE research_memory SET confidence = ?, lastUpdated = CURRENT_TIMESTAMP WHERE id = ?');
    stmt.run(confidence, id);
    return researchMemoryDb.findById(id);
  }
};

// Uploaded images operations (user-uploaded images in chat)
export const uploadedImageDb = {
  create: (id, messageId, sessionId, userId, fileName, imageData, mimeType, size) => {
    const stmt = db.prepare(`
      INSERT INTO uploaded_images 
      (id, messageId, sessionId, userId, fileName, imageData, mimeType, size, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `);
    stmt.run(id, messageId || null, sessionId, userId || null, fileName, imageData, mimeType, size);
    return uploadedImageDb.findById(id);
  },

  findById: (id) => {
    const stmt = db.prepare('SELECT * FROM uploaded_images WHERE id = ?');
    return stmt.get(id);
  },

  findByMessageId: (messageId) => {
    const stmt = db.prepare('SELECT * FROM uploaded_images WHERE messageId = ? ORDER BY createdAt ASC');
    return stmt.all(messageId);
  },

  findBySessionId: (sessionId) => {
    const stmt = db.prepare(`
      SELECT * FROM uploaded_images 
      WHERE sessionId = ? 
      ORDER BY createdAt DESC
    `);
    return stmt.all(sessionId);
  },

  findByUserId: (userId, limit = 100) => {
    const stmt = db.prepare(`
      SELECT * FROM uploaded_images 
      WHERE userId = ? 
      ORDER BY createdAt DESC 
      LIMIT ?
    `);
    return stmt.all(userId, limit);
  },

  updateAnalysis: (id, analysis) => {
    const stmt = db.prepare('UPDATE uploaded_images SET analysis = ? WHERE id = ?');
    stmt.run(analysis, id);
    return uploadedImageDb.findById(id);
  },

  delete: (id) => {
    const stmt = db.prepare('DELETE FROM uploaded_images WHERE id = ?');
    stmt.run(id);
    return true;
  },

  deleteByMessageId: (messageId) => {
    const stmt = db.prepare('DELETE FROM uploaded_images WHERE messageId = ?');
    const result = stmt.run(messageId);
    return result.changes;
  }
};

export function checkRateLimiting(userId) {
  const user = userDb.findById(userId);
  if (!user) return { isRateLimited: false };
  
  const now = new Date();
  const lastMessageTime = user.lastMessageTime ? new Date(user.lastMessageTime) : null;
  const messageCount = user.messageCountInMinute || 0;
  
  // Reset counter if more than 1 minute has passed
  if (!lastMessageTime || (now - lastMessageTime) > 60000) {
    const stmt = db.prepare(`
      UPDATE users 
      SET lastMessageTime = ?,
          messageCountInMinute = 1,
          updatedAt = CURRENT_TIMESTAMP 
      WHERE id = ?
    `);
    stmt.run(now.toISOString(), userId);
    return { isRateLimited: false, messageCount: 1 };
  }
  
  // Increment message count
  const newCount = messageCount + 1;
  const stmt = db.prepare(`
    UPDATE users 
    SET messageCountInMinute = ?,
        updatedAt = CURRENT_TIMESTAMP 
    WHERE id = ?
  `);
  stmt.run(newCount, userId);
  
  // Check if rate limit exceeded (100 messages in 1 minute)
  if (newCount > 100) {
    return { isRateLimited: true, messageCount: newCount };
  }
  
  return { isRateLimited: false, messageCount: newCount };
}

// Global Memory operations
export const globalMemoryDb = {
  getOrCreate: (userId) => {
    const stmt = db.prepare(`
      SELECT * FROM user_global_memory WHERE userId = ?
    `);
    let record = stmt.get(userId);
    
    if (!record) {
      const id = crypto.randomUUID();
      const insertStmt = db.prepare(`
        INSERT INTO user_global_memory (id, userId, globalMemory, messageCount)
        VALUES (?, ?, '', 0)
      `);
      insertStmt.run(id, userId);
      record = stmt.get(userId);
    }
    
    return record;
  },

  get: (userId) => {
    const stmt = db.prepare(`
      SELECT * FROM user_global_memory WHERE userId = ?
    `);
    return stmt.get(userId);
  },

  update: (userId, globalMemory) => {
    const stmt = db.prepare(`
      UPDATE user_global_memory 
      SET globalMemory = ?, lastUpdatedAt = CURRENT_TIMESTAMP
      WHERE userId = ?
    `);
    stmt.run(globalMemory, userId);
    return globalMemoryDb.get(userId);
  },

  incrementMessageCount: (userId) => {
    const stmt = db.prepare(`
      UPDATE user_global_memory 
      SET messageCount = messageCount + 1
      WHERE userId = ?
    `);
    stmt.run(userId);
    return globalMemoryDb.get(userId);
  },

  resetMessageCount: (userId) => {
    const stmt = db.prepare(`
      UPDATE user_global_memory 
      SET messageCount = 0
      WHERE userId = ?
    `);
    stmt.run(userId);
    return globalMemoryDb.get(userId);
  },

  delete: (userId) => {
    const stmt = db.prepare('DELETE FROM user_global_memory WHERE userId = ?');
    stmt.run(userId);
    return true;
  }
};





// Cloud Explorer database operations
export const cloudDb = {
  createFolder: (id, parentId, name, userId, ownerEmail = null, folderType = 'private', founder = null, founderEmail = null, ceo = null, ceoEmail = null, employeeEmails = null) => {
    let finalFolderId = id || `folder_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    // 🔒 Zero-Trust Anti-IDOR Check: Prevent overwriting another user's existing folder ID
    try {
      const existing = db.prepare('SELECT id, userId, ownerEmail FROM cloud_files WHERE id = ?').get(finalFolderId);
      if (existing) {
        const cleanEmail = (ownerEmail || '').toLowerCase().trim();
        const isOwner = (userId && existing.userId === userId) || (cleanEmail && existing.ownerEmail && existing.ownerEmail.toLowerCase().trim() === cleanEmail);
        if (!isOwner) {
          console.warn(`[SECURITY ALERT] Blocked cross-user folder ID overwrite on ${finalFolderId} by ${userId || ownerEmail}`);
          finalFolderId = `folder_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        }
      }
    } catch (_e) {}

    let safeParentId = parentId || null;
    if (safeParentId) {
      try {
        const parentRecord = db.prepare('SELECT id, userId, ownerEmail, folderType, founderEmail, ceoEmail, employeeEmails FROM cloud_files WHERE id = ?').get(safeParentId);
        if (!parentRecord) {
          safeParentId = null;
        } else {
          const cleanEmail = (ownerEmail || '').toLowerCase().trim();
          const isOwner = (userId && parentRecord.userId === userId) || (cleanEmail && parentRecord.ownerEmail && parentRecord.ownerEmail.toLowerCase().trim() === cleanEmail);
          let isCollab = false;
          if (!isOwner && cleanEmail && parentRecord.folderType === 'company') {
            if (parentRecord.founderEmail && parentRecord.founderEmail.toLowerCase().trim() === cleanEmail) isCollab = true;
            if (parentRecord.ceoEmail && parentRecord.ceoEmail.toLowerCase().trim() === cleanEmail) isCollab = true;
            if (parentRecord.employeeEmails) {
              try {
                const emps = typeof parentRecord.employeeEmails === 'string' ? JSON.parse(parentRecord.employeeEmails) : parentRecord.employeeEmails;
                if (Array.isArray(emps) && emps.some(e => typeof e === 'string' && e.toLowerCase().trim() === cleanEmail)) isCollab = true;
              } catch {}
            }
          }
          if (!isOwner && !isCollab) {
            safeParentId = null;
          }
        }
      } catch (_e) {
        safeParentId = null;
      }
    }

    const empStr = Array.isArray(employeeEmails) ? JSON.stringify(employeeEmails) : (typeof employeeEmails === 'string' ? employeeEmails : null);
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO cloud_files (id, parentId, name, type, path, content, userId, ownerEmail, folderType, founder, founderEmail, ceo, ceoEmail, employeeEmails, updatedAt)
      VALUES (?, ?, ?, 'folder', '/', NULL, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `);
    stmt.run(finalFolderId, safeParentId, name, userId || null, ownerEmail || null, folderType || 'private', founder || null, founderEmail || null, ceo || null, ceoEmail || null, empStr);
    return cloudDb.findById(finalFolderId, userId, ownerEmail);
  },

  saveFolder: (id, parentId, name, userId, ownerEmail = null, folderType = 'private', founder = null, founderEmail = null, ceo = null, ceoEmail = null, employeeEmails = null) => {
    return cloudDb.createFolder(id, parentId, name, userId, ownerEmail, folderType, founder, founderEmail, ceo, ceoEmail, employeeEmails);
  },

  save: (id, userId, ownerEmail, name, content, size, mimeType = 'code', category = 'code', parentId = null) => {
    return cloudDb.saveFile(
      id,
      parentId,
      name,
      mimeType,
      category,
      size || (typeof content === 'string' ? content.length : JSON.stringify(content || '').length),
      content,
      null,
      userId,
      ownerEmail,
      'private'
    );
  },

  saveFile: (idOrObj, parentId, name, type, category = 'other', size = 0, content = null, fileData = null, userId = null, ownerEmail = null, folderType = null, founder = null, founderEmail = null, ceo = null, ceoEmail = null, employeeEmails = null, folderCreator = null, folderCreatorRole = null, thumbnail = null) => {
    let finalId = idOrObj;
    let finalParentId = parentId;
    let finalName = name;
    let finalType = type;
    let finalCategory = category;
    let finalSize = size;
    let finalContent = content;
    let finalFileData = fileData;
    let finalUserId = userId;
    let finalOwnerEmail = ownerEmail;
    let finalFolderType = folderType;
    let finalFounder = founder;
    let finalFounderEmail = founderEmail;
    let finalCeo = ceo;
    let finalCeoEmail = ceoEmail;
    let finalEmployeeEmails = employeeEmails;
    let finalFolderCreator = folderCreator;
    let finalFolderCreatorRole = folderCreatorRole;
    let finalThumbnail = thumbnail;
    let finalChecksum = null;

    // 1. Support Object parameter syntax
    if (typeof idOrObj === 'object' && idOrObj !== null) {
      finalId = idOrObj.id;
      finalParentId = idOrObj.parentId;
      finalName = idOrObj.name;
      finalType = idOrObj.type;
      finalCategory = idOrObj.category;
      finalSize = idOrObj.sizeBytes || idOrObj.size;
      finalContent = idOrObj.content !== undefined ? idOrObj.content : idOrObj.text;
      finalFileData = idOrObj.fileData || idOrObj.dataUrl;
      finalUserId = idOrObj.userId;
      finalOwnerEmail = idOrObj.ownerEmail;
      finalFolderType = idOrObj.folderType;
      finalFounder = idOrObj.founder;
      finalFounderEmail = idOrObj.founderEmail;
      finalCeo = idOrObj.ceo;
      finalCeoEmail = idOrObj.ceoEmail;
      finalEmployeeEmails = idOrObj.employeeEmails;
      finalFolderCreator = idOrObj.folderCreator;
      finalFolderCreatorRole = idOrObj.folderCreatorRole;
      finalThumbnail = idOrObj.thumbnail;
      finalChecksum = idOrObj.checksum || null;
    } else {
      // 2. Smart auto-repair for misplaced arguments
      if (typeof finalCategory === 'object' || (typeof finalCategory === 'string' && (finalCategory.length > 30 || finalCategory.includes('\n') || finalCategory.startsWith('{') || finalCategory.startsWith('[')))) {
        finalContent = finalCategory;
        finalCategory = finalType || 'other';
      }
      if (typeof finalSize === 'string' && (finalSize.startsWith('user_') || finalSize.includes('@'))) {
        finalUserId = finalSize;
        finalSize = 0;
      }
    }

    if (!finalId) finalId = `cloud_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    // 🔒 Zero-Trust Anti-IDOR Check: Prevent overwriting another user's existing file ID
    try {
      const existingFile = db.prepare('SELECT id, userId, ownerEmail, folderType, founderEmail, ceoEmail, employeeEmails FROM cloud_files WHERE id = ?').get(finalId);
      if (existingFile) {
        const cleanEmail = (finalOwnerEmail || '').toLowerCase().trim();
        const isOwner = (finalUserId && existingFile.userId === finalUserId) || (cleanEmail && existingFile.ownerEmail && existingFile.ownerEmail.toLowerCase().trim() === cleanEmail);
        let isCollab = false;
        if (!isOwner && cleanEmail && existingFile.folderType === 'company') {
          if (existingFile.founderEmail && existingFile.founderEmail.toLowerCase().trim() === cleanEmail) isCollab = true;
          if (existingFile.ceoEmail && existingFile.ceoEmail.toLowerCase().trim() === cleanEmail) isCollab = true;
          if (existingFile.employeeEmails) {
            try {
              const emps = typeof existingFile.employeeEmails === 'string' ? JSON.parse(existingFile.employeeEmails) : existingFile.employeeEmails;
              if (Array.isArray(emps) && emps.some(e => typeof e === 'string' && e.toLowerCase().trim() === cleanEmail)) isCollab = true;
            } catch {}
          }
        }
        if (!isOwner && !isCollab) {
          console.warn(`[SECURITY ALERT] Blocked cross-user file ID overwrite on ${finalId} by ${finalUserId || finalOwnerEmail}`);
          finalId = `cloud_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        }
      }
    } catch (_e) {}
    if (!finalName) finalName = 'Untitled';
    if (!finalType) finalType = finalCategory || 'other';
    if (!finalCategory) finalCategory = finalType || 'other';
    if (!finalSize && finalContent) {
      finalSize = typeof finalContent === 'string' ? finalContent.length : JSON.stringify(finalContent).length;
    }

    const empStr = Array.isArray(finalEmployeeEmails) ? JSON.stringify(finalEmployeeEmails) : (typeof finalEmployeeEmails === 'string' ? finalEmployeeEmails : null);

    // 🔒 Zero-Trust Parent Hierarchy Verification (No Ghost Folders, No Cross-User Hijacking)
    let safeParentId = finalParentId || null;
    if (safeParentId) {
      try {
        const parentRecord = db.prepare('SELECT id, userId, ownerEmail, folderType, founderEmail, ceoEmail, employeeEmails FROM cloud_files WHERE id = ?').get(safeParentId);
        if (!parentRecord) {
          safeParentId = null;
        } else {
          const cleanEmail = (finalOwnerEmail || '').toLowerCase().trim();
          const isParentOwner = (finalUserId && parentRecord.userId === finalUserId) || (cleanEmail && parentRecord.ownerEmail && parentRecord.ownerEmail.toLowerCase().trim() === cleanEmail);
          let isParentCollaborator = false;
          if (!isParentOwner && cleanEmail && parentRecord.folderType === 'company') {
            if (parentRecord.founderEmail && parentRecord.founderEmail.toLowerCase().trim() === cleanEmail) isParentCollaborator = true;
            if (parentRecord.ceoEmail && parentRecord.ceoEmail.toLowerCase().trim() === cleanEmail) isParentCollaborator = true;
            if (parentRecord.employeeEmails) {
              try {
                const emps = typeof parentRecord.employeeEmails === 'string' ? JSON.parse(parentRecord.employeeEmails) : parentRecord.employeeEmails;
                if (Array.isArray(emps) && emps.some(e => typeof e === 'string' && e.toLowerCase().trim() === cleanEmail)) {
                  isParentCollaborator = true;
                }
              } catch {}
            }
          }

          if (!isParentOwner && !isParentCollaborator) {
            console.warn(`[SECURITY ALERT] Blocked attempt to place file into unauthorized parent folder ${safeParentId} by ${finalUserId || cleanEmail}`);
            safeParentId = null;
          } else if (parentRecord.folderType === 'company' && (!finalFolderType || finalFolderType === 'private')) {
            finalFolderType = 'company';
          }
        }
      } catch (_err) {
        safeParentId = null;
      }
    }

    const stmt = db.prepare(`
      INSERT OR REPLACE INTO cloud_files (id, parentId, name, type, category, size, path, content, fileData, thumbnail, userId, ownerEmail, folderType, founder, founderEmail, ceo, ceoEmail, employeeEmails, folderCreator, folderCreatorRole, checksum, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, '/', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `);

    const stringifiedContent = finalContent !== null && typeof finalContent === 'object' ? JSON.stringify(finalContent) : finalContent;

    try {
      stmt.run(
        finalId,
        safeParentId,
        finalName,
        finalType,
        finalCategory,
        finalSize || 0,
        stringifiedContent,
        finalFileData || null,
        finalThumbnail || null,
        finalUserId || null,
        finalOwnerEmail || null,
        finalFolderType || 'private',
        finalFounder || null,
        finalFounderEmail || null,
        finalCeo || null,
        finalCeoEmail || null,
        empStr,
        finalFolderCreator || null,
        finalFolderCreatorRole || null,
        finalChecksum || null
      );
    } catch (err) {
      if (err.code === 'SQLITE_CONSTRAINT_FOREIGNKEY' || (err.message && err.message.includes('FOREIGN KEY'))) {
        console.warn('[cloudDb.saveFile] SQLITE_CONSTRAINT_FOREIGNKEY caught! Retrying with parentId = NULL for id:', finalId);
        stmt.run(
          finalId,
          null,
          finalName,
          finalType,
          finalCategory,
          finalSize || 0,
          stringifiedContent,
          finalFileData || null,
          finalThumbnail || null,
          finalUserId || null,
          finalOwnerEmail || null,
          finalFolderType || 'private',
          finalFounder || null,
          finalFounderEmail || null,
          finalCeo || null,
          finalCeoEmail || null,
          empStr,
          finalFolderCreator || null,
          finalFolderCreatorRole || null,
          finalChecksum || null
        );
      } else {
        throw err;
      }
    }
    return cloudDb.findById(finalId, finalUserId, finalOwnerEmail);
  },

  findById: (id, userId = null, userEmail = null) => {
    const stmt = db.prepare('SELECT * FROM cloud_files WHERE id = ?');
    const row = stmt.get(id);
    if (!row) return null;

    // Strict Zero-Trust Ownership & Access Check
    if (userId || userEmail) {
      const cleanEmail = (userEmail || '').toLowerCase().trim();
      const isOwner = (userId && row.userId === userId) || (cleanEmail && row.ownerEmail && row.ownerEmail.toLowerCase().trim() === cleanEmail);
      
      let isCollaborator = false;
      if (!isOwner && cleanEmail && row.folderType === 'company') {
        if (row.founderEmail && row.founderEmail.toLowerCase().trim() === cleanEmail) isCollaborator = true;
        if (row.ceoEmail && row.ceoEmail.toLowerCase().trim() === cleanEmail) isCollaborator = true;
        if (row.employeeEmails) {
          try {
            const emps = typeof row.employeeEmails === 'string' ? JSON.parse(row.employeeEmails) : row.employeeEmails;
            if (Array.isArray(emps) && emps.some(e => typeof e === 'string' && e.toLowerCase().trim() === cleanEmail)) {
              isCollaborator = true;
            }
          } catch {}
        }
      }

      if (!isOwner && !isCollaborator) {
        return null;
      }
    }

    let emps = row.employeeEmails;
    if (typeof emps === 'string' && (emps.startsWith('[') || emps.startsWith('{'))) {
      try { emps = JSON.parse(emps); } catch (_e) {}
    }
    let parsedContent = row.content;
    if (typeof row.content === 'string' && (row.content.startsWith('{') || row.content.startsWith('['))) {
      try { parsedContent = JSON.parse(row.content); } catch (_e) {}
    }
    return {
      ...row,
      employeeEmails: emps,
      content: parsedContent,
      dataUrl: row.fileData || null,
      fileData: row.fileData || null
    };
  },

  listAll: () => {
    const stmt = db.prepare(`
      SELECT * FROM cloud_files ORDER BY createdAt DESC, name ASC
    `);
    const rows = stmt.all();
    return rows.map(r => {
      let emps = r.employeeEmails;
      if (typeof emps === 'string' && (emps.startsWith('[') || emps.startsWith('{'))) {
        try { emps = JSON.parse(emps); } catch (_e) {}
      }
      let parsedContent = r.content;
      if (typeof r.content === 'string' && (r.content.startsWith('{') || r.content.startsWith('['))) {
        try { parsedContent = JSON.parse(r.content); } catch (_e) {}
      }
      return {
        ...r,
        employeeEmails: emps,
        content: parsedContent
      };
    });
  },

  // 🔒 Zero-Trust Row-Level Security: Only returns files owned by or explicitly shared with this user
  listByUser: (userId, userEmail) => {
    if (!userId && !userEmail) return [];
    const cleanEmail = (userEmail || '').toLowerCase().trim();

    // 1. Files directly owned by this user (by userId OR ownerEmail)
    const stmt = db.prepare(`
      SELECT * FROM cloud_files 
      WHERE (userId = ? OR (ownerEmail IS NOT NULL AND LOWER(ownerEmail) = ?))
      ORDER BY createdAt DESC, name ASC
    `);
    const ownRows = stmt.all(userId || '', cleanEmail || '');

    // 2. Shared company files where user is explicitly verified in employeeEmails/founderEmail/ceoEmail
    let sharedCompanyRows = [];
    if (cleanEmail) {
      try {
        const compStmt = db.prepare(`
          SELECT * FROM cloud_files 
          WHERE folderType = 'company' 
            AND (userId != ? OR userId IS NULL)
            AND (ownerEmail IS NULL OR LOWER(ownerEmail) != ?)
            AND (
              LOWER(founderEmail) = ?
              OR LOWER(ceoEmail) = ?
              OR employeeEmails LIKE ?
            )
        `);
        const candidates = compStmt.all(userId || '', cleanEmail, cleanEmail, cleanEmail, `%"${cleanEmail}"%`);
        sharedCompanyRows = candidates.filter(r => {
          if (r.founderEmail && r.founderEmail.toLowerCase().trim() === cleanEmail) return true;
          if (r.ceoEmail && r.ceoEmail.toLowerCase().trim() === cleanEmail) return true;
          if (r.employeeEmails) {
            try {
              const emps = typeof r.employeeEmails === 'string' ? JSON.parse(r.employeeEmails) : r.employeeEmails;
              if (Array.isArray(emps) && emps.some(e => typeof e === 'string' && e.toLowerCase().trim() === cleanEmail)) {
                return true;
              }
            } catch {}
          }
          return false;
        });
      } catch (_e) {}
    }

    const allAllowed = [...ownRows, ...sharedCompanyRows];
    const seen = new Set();
    const result = [];
    for (const r of allAllowed) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        let emps = r.employeeEmails;
        if (typeof emps === 'string' && (emps.startsWith('[') || emps.startsWith('{'))) {
          try { emps = JSON.parse(emps); } catch (_e) {}
        }
        let parsedContent = r.content;
        if (typeof r.content === 'string' && (r.content.startsWith('{') || r.content.startsWith('['))) {
          try { parsedContent = JSON.parse(r.content); } catch (_e) {}
        }
        result.push({
          ...r,
          employeeEmails: emps,
          content: parsedContent
        });
      }
    }
    return result;
  },

  getTotalUsage: (userId, userEmail) => {
    if (!userId && !userEmail) return 0;
    const cleanEmail = (userEmail || '').toLowerCase().trim();
    const stmt = db.prepare(`
      SELECT SUM(size) as totalSize FROM cloud_files 
      WHERE (userId = ? OR (ownerEmail IS NOT NULL AND LOWER(ownerEmail) = ?))
    `);
    const row = stmt.get(userId || '', cleanEmail || '');
    return row && row.totalSize ? Number(row.totalSize) : 0;
  },

  delete: (id, userId, userEmail, fileName) => {
    try {
      if (!userId && !userEmail) return false;
      const cleanEmail = (userEmail || '').toLowerCase().trim();

      // Verify ownership before delete
      const target = db.prepare('SELECT id, userId, ownerEmail FROM cloud_files WHERE id = ?').get(id);
      if (!target) return false;

      const isOwner = (userId && target.userId === userId) || (cleanEmail && target.ownerEmail && target.ownerEmail.toLowerCase().trim() === cleanEmail);
      if (!isOwner) {
        console.warn(`[cloudDb.delete] BLOCKED: Unauthorized delete on ${id} by ${userId}/${cleanEmail}`);
        return false;
      }

      // Find all nested child IDs recursively so deleting a folder deletes all children
      const idsToDelete = [id];
      const queue = [id];
      while (queue.length > 0) {
        const currentId = queue.shift();
        try {
          const children = db.prepare('SELECT id FROM cloud_files WHERE parentId = ?').all(currentId);
          for (const child of children) {
            if (child && child.id && !idsToDelete.includes(child.id)) {
              idsToDelete.push(child.id);
              queue.push(child.id);
            }
          }
        } catch (_e) {}
      }

      const placeholders = idsToDelete.map(() => '?').join(',');

      // 🧹 Clean up physical files from disk for all deleted records
      try {
        const rowsToUnlink = db.prepare(`SELECT fileData FROM cloud_files WHERE id IN (${placeholders})`).all(...idsToDelete);
        const uploadDirs = [
          path.join(__dirname, 'temp-files', 'uploads'),
          path.join(__dirname, 'temp-files')
        ];
        for (const r of rowsToUnlink) {
          if (r && r.fileData && typeof r.fileData === 'string' && r.fileData.startsWith('/download/uploads/')) {
            const fname = path.basename(r.fileData);
            for (const udir of uploadDirs) {
              const resolvedBase = path.resolve(udir);
              const fullPath = path.resolve(resolvedBase, fname);
              if (fullPath.startsWith(resolvedBase + path.sep) && fs.existsSync(fullPath)) {
                try {
                  fs.unlinkSync(fullPath);
                  console.log(`[STORAGE CLEANUP] Successfully unlinked disk file: ${fname}`);
                } catch (uErr) {
                  console.warn(`[STORAGE CLEANUP] Could not unlink ${fname}:`, uErr.message);
                }
              }
            }
          }
        }
      } catch (cleanErr) {
        console.warn('[STORAGE CLEANUP] Disk sweep warning:', cleanErr.message);
      }

      db.prepare(`DELETE FROM cloud_files WHERE id IN (${placeholders})`).run(...idsToDelete);
      
      if (fileName) {
        db.prepare('DELETE FROM cloud_files WHERE name = ? AND (userId = ? OR LOWER(ownerEmail) = ?)').run(fileName, userId || '', cleanEmail || '');
      }
      return true;
    } catch (err) {
      console.warn('[cloudDb.delete] Error deleting from database:', err.message);
      return false;
    }
  }
};

// ============================================================================
// ⚡ AI AGENT AUTONOMOUS DATABASE OPERATIONS
// ============================================================================
export const agentSessionDb = {
  create: (id, userId, title = 'Tugas Otonom AI') => {
    const existing = db.prepare('SELECT id, userId FROM agent_sessions WHERE id = ?').get(id);
    if (existing && existing.userId && existing.userId !== userId) {
      throw new Error('Unauthorized: Agent session belongs to another user');
    }
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO agent_sessions (id, userId, title, createdAt, updatedAt)
      VALUES (?, ?, ?, COALESCE((SELECT createdAt FROM agent_sessions WHERE id = ?), CURRENT_TIMESTAMP), CURRENT_TIMESTAMP)
    `);
    stmt.run(id, userId, title, id);
    return agentSessionDb.findById(id);
  },
  findById: (id) => {
    return db.prepare('SELECT * FROM agent_sessions WHERE id = ?').get(id);
  },
  findByUser: (userId) => {
    return db.prepare('SELECT * FROM agent_sessions WHERE userId = ? ORDER BY updatedAt DESC').all(userId);
  },
  update: (id, title) => {
    return db.prepare('UPDATE agent_sessions SET title = COALESCE(?, title), updatedAt = CURRENT_TIMESTAMP WHERE id = ?').run(title, id);
  },
  delete: (id, userId) => {
    const res = db.prepare('DELETE FROM agent_sessions WHERE id = ? AND userId = ?').run(id, userId);
    if (res.changes > 0) {
      db.prepare('DELETE FROM agent_messages WHERE sessionId = ?').run(id);
    }
    return res;
  }
};

export const agentMessageDb = {
  create: (id, sessionId, userId, role, content, chainOfWork = [], sandboxFiles = [], screenshotUrl = null, reasoning = null) => {
    const stmt = db.prepare(`
      INSERT INTO agent_messages (id, sessionId, userId, role, content, chainOfWork, sandboxFiles, screenshotUrl, reasoning, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `);
    stmt.run(
      id,
      sessionId,
      userId,
      role,
      content,
      typeof chainOfWork === 'string' ? chainOfWork : JSON.stringify(chainOfWork || []),
      typeof sandboxFiles === 'string' ? sandboxFiles : JSON.stringify(sandboxFiles || []),
      screenshotUrl,
      reasoning || null
    );
    return agentMessageDb.findById(id);
  },
  findById: (id) => {
    const row = db.prepare('SELECT * FROM agent_messages WHERE id = ?').get(id);
    if (!row) return null;
    return {
      ...row,
      chainOfWork: row.chainOfWork ? JSON.parse(row.chainOfWork) : [],
      sandboxFiles: row.sandboxFiles ? JSON.parse(row.sandboxFiles) : [],
      reasoning: row.reasoning || null
    };
  },
  findBySession: (sessionId) => {
    const rows = db.prepare('SELECT * FROM agent_messages WHERE sessionId = ? ORDER BY createdAt ASC, rowid ASC').all(sessionId);
    return rows.map(r => ({
      ...r,
      chainOfWork: r.chainOfWork ? JSON.parse(r.chainOfWork) : [],
      sandboxFiles: r.sandboxFiles ? JSON.parse(r.sandboxFiles) : [],
      reasoning: r.reasoning || null
    }));
  }
};

function normalizeAnalyticsIp(rawIp = '') {
  let ip = String(rawIp || '').trim();
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1') ip = '127.0.0.1';
  // Strip optional port on IPv4 (e.g. "203.0.113.5:54321")
  if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.split(':')[0];
  }
  return ip.toLowerCase();
}

function maskIpForAudit(ip = '') {
  if (!ip) return 'unknown';
  if (ip.includes('.')) {
    const parts = ip.split('.');
    return parts.length === 4 ? `${parts[0]}.${parts[1]}.x.x` : ip;
  }
  if (ip.includes(':')) {
    const parts = ip.split(':').filter(Boolean);
    return `${parts.slice(0, 2).join(':')}::x`;
  }
  return 'masked';
}

export const siteAnalyticsDb = {
  recordVisit: (rawIp = '') => {
    const now = Date.now();
    const cleanIp = normalizeAnalyticsIp(rawIp);
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO site_analytics_counters (metric, value, updatedAt)
        VALUES ('total_page_views', 1, ?)
        ON CONFLICT(metric) DO UPDATE SET
          value = value + 1,
          updatedAt = excluded.updatedAt
      `).run(now);

      if (cleanIp && cleanIp !== 'unknown') {
        const ipHash = crypto.createHash('sha256').update(`dpn_ip_v1:${cleanIp}`).digest('hex');
        const masked = maskIpForAudit(cleanIp);
        db.prepare(`
          INSERT INTO site_visitor_ips (ipHash, maskedIp, visitCount, firstSeenAt, lastSeenAt)
          VALUES (?, ?, 1, ?, ?)
          ON CONFLICT(ipHash) DO UPDATE SET
            visitCount = visitCount + 1,
            lastSeenAt = excluded.lastSeenAt
        `).run(ipHash, masked, now, now);
      }
    });
    tx();
    return siteAnalyticsDb.getHonestStats();
  },

  touchActiveIp: (rawIp = '') => {
    const cleanIp = normalizeAnalyticsIp(rawIp);
    if (!cleanIp || cleanIp === 'unknown') return;
    try {
      const now = Date.now();
      const ipHash = crypto.createHash('sha256').update(`dpn_ip_v1:${cleanIp}`).digest('hex');
      const masked = maskIpForAudit(cleanIp);
      db.prepare(`
        INSERT INTO site_visitor_ips (ipHash, maskedIp, visitCount, firstSeenAt, lastSeenAt)
        VALUES (?, ?, 1, ?, ?)
        ON CONFLICT(ipHash) DO UPDATE SET
          lastSeenAt = excluded.lastSeenAt
      `).run(ipHash, masked, now, now);
    } catch (_) { }
  },

  addGeneratedTokens: (tokenCount = 0) => {
    const delta = Math.max(0, Math.round(Number(tokenCount) || 0));
    if (delta <= 0) return;
    try {
      db.prepare(`
        INSERT INTO site_analytics_counters (metric, value, updatedAt)
        VALUES ('extra_tokens_generated', ?, ?)
        ON CONFLICT(metric) DO UPDATE SET
          value = value + excluded.value,
          updatedAt = excluded.updatedAt
      `).run(delta, Date.now());
    } catch (_) { }
  },

  getHonestStats: () => {
    const now = Date.now();
    const totalVisitors = db.prepare(`SELECT value FROM site_analytics_counters WHERE metric = 'total_page_views'`).get()?.value || 0;
    const extraTokens = db.prepare(`SELECT value FROM site_analytics_counters WHERE metric = 'extra_tokens_generated'`).get()?.value || 0;
    const activeIpUsers = db.prepare(`SELECT COUNT(*) as c FROM site_visitor_ips`).get()?.c || 0;
    const activeIps24h = db.prepare(`SELECT COUNT(*) as c FROM site_visitor_ips WHERE lastSeenAt >= ?`).get(now - 86400000)?.c || 0;

    let chatMsgCount = 0;
    let agentMsgCount = 0;
    let chatChars = 0;
    let agentChars = 0;
    try {
      chatMsgCount = db.prepare(`SELECT COUNT(*) as c FROM chat_messages`).get()?.c || 0;
      chatChars = db.prepare(`SELECT COALESCE(SUM(LENGTH(content)), 0) as s FROM chat_messages`).get()?.s || 0;
    } catch (_) { }
    try {
      agentMsgCount = db.prepare(`SELECT COUNT(*) as c FROM agent_messages`).get()?.c || 0;
      agentChars = db.prepare(`SELECT COALESCE(SUM(LENGTH(content)), 0) as s FROM agent_messages`).get()?.s || 0;
    } catch (_) { }

    const totalMessages = chatMsgCount + agentMsgCount;
    // Honest token count strictly derived from real stored chat + agent text (~4 chars/token) + tracked live API tokens (ZERO fake baseline!)
    const totalTokens = Math.round((chatChars + agentChars) / 4) + extraTokens;

    return {
      totalVisitors,
      activeIpUsers,
      activeIps24h,
      totalMessages,
      totalTokens
    };
  }
};

// ============================================================================
// 🏢 DEEPERNOVA OFFICE AGENT DATABASE OPERATIONS
// ============================================================================
export const officeAgentDb = {
  // Bots
  listBots: (ownerKey) => {
    return db.prepare(`SELECT * FROM office_bots WHERE ownerKey = ? ORDER BY isCoordinator DESC, createdAt ASC`).all(ownerKey);
  },
  getBot: (id, ownerKey) => {
    return ownerKey
      ? db.prepare(`SELECT * FROM office_bots WHERE id = ? AND ownerKey = ?`).get(id, ownerKey)
      : db.prepare(`SELECT * FROM office_bots WHERE id = ?`).get(id);
  },
  createBot: (bot) => {
    const now = Date.now();
    db.prepare(`
      INSERT INTO office_bots (id, ownerKey, name, role, avatar, accentColor, systemRules, workspaceScope, model, isCoordinator, status, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      bot.id,
      bot.ownerKey,
      bot.name,
      bot.role,
      bot.avatar || 'briefcase',
      bot.accentColor || '#6366f1',
      bot.systemRules || '',
      bot.workspaceScope,
      bot.model || 'nemotron-3.5-lightning',
      bot.isCoordinator ? 1 : 0,
      bot.status || 'idle',
      bot.createdAt || now,
      bot.updatedAt || now
    );
    return officeAgentDb.getBot(bot.id, bot.ownerKey);
  },
  updateBot: (id, ownerKey, patch = {}) => {
    const allowed = new Set(['name', 'role', 'avatar', 'accentColor', 'systemRules', 'model', 'status']);
    const keys = Object.keys(patch).filter((k) => allowed.has(k));
    if (keys.length === 0) return officeAgentDb.getBot(id, ownerKey);
    const sets = keys.map((k) => `${k} = ?`).join(', ');
    const vals = keys.map((k) => patch[k]);
    db.prepare(`UPDATE office_bots SET ${sets}, updatedAt = ? WHERE id = ? AND ownerKey = ?`).run(...vals, Date.now(), id, ownerKey);
    return officeAgentDb.getBot(id, ownerKey);
  },
  deleteBot: (id, ownerKey) => {
    db.prepare(`DELETE FROM office_bot_memories WHERE botId = ? AND ownerKey = ?`).run(id, ownerKey);
    db.prepare(`DELETE FROM office_bot_messages WHERE botId = ? AND ownerKey = ?`).run(id, ownerKey);
    db.prepare(`DELETE FROM office_routines WHERE botId = ? AND ownerKey = ?`).run(id, ownerKey);
    return db.prepare(`DELETE FROM office_bots WHERE id = ? AND ownerKey = ?`).run(id, ownerKey);
  },

  // Per-Bot Isolated Memory
  listMemories: (botId, ownerKey) => {
    return db.prepare(`SELECT * FROM office_bot_memories WHERE botId = ? AND ownerKey = ? ORDER BY pinned DESC, createdAt DESC LIMIT 120`).all(botId, ownerKey);
  },
  addMemory: (mem) => {
    const now = Date.now();
    db.prepare(`
      INSERT INTO office_bot_memories (id, botId, ownerKey, kind, content, source, pinned, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(mem.id, mem.botId, mem.ownerKey, mem.kind || 'fact', mem.content, mem.source || 'user', mem.pinned ? 1 : 0, now, now);
    return db.prepare(`SELECT * FROM office_bot_memories WHERE id = ?`).get(mem.id);
  },
  deleteMemory: (id, ownerKey) => {
    return db.prepare(`DELETE FROM office_bot_memories WHERE id = ? AND ownerKey = ?`).run(id, ownerKey);
  },

  // Bot Messages (Command Threads) — always fetch the MOST RECENT `limit` messages in chronological order
  listMessages: (botId, ownerKey, limit = 80) => {
    const rows = db.prepare(`SELECT * FROM office_bot_messages WHERE botId = ? AND ownerKey = ? ORDER BY createdAt DESC LIMIT ?`).all(botId, ownerKey, limit);
    return rows.reverse();
  },
  addMessage: (msg) => {
    const now = Date.now();
    db.prepare(`
      INSERT INTO office_bot_messages (id, botId, ownerKey, senderType, senderName, content, metadataJson, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      msg.id,
      msg.botId,
      msg.ownerKey,
      msg.senderType || 'user',
      msg.senderName || '',
      msg.content || '',
      typeof msg.metadataJson === 'string' ? msg.metadataJson : JSON.stringify(msg.metadata || {}),
      msg.createdAt || now
    );
    return db.prepare(`SELECT * FROM office_bot_messages WHERE id = ?`).get(msg.id);
  },
  clearMessages: (botId, ownerKey) => {
    return db.prepare(`DELETE FROM office_bot_messages WHERE botId = ? AND ownerKey = ?`).run(botId, ownerKey);
  },

  // Inter-Bot Bridge
  addBridgeMessage: (b) => {
    const now = Date.now();
    db.prepare(`
      INSERT INTO office_bridge_messages (id, ownerKey, fromBotId, toBotId, taskSummary, payloadJson, responseText, status, createdAt, completedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      b.id,
      b.ownerKey,
      b.fromBotId,
      b.toBotId,
      b.taskSummary,
      typeof b.payloadJson === 'string' ? b.payloadJson : JSON.stringify(b.payload || {}),
      b.responseText || '',
      b.status || 'delivered',
      now,
      b.completedAt || null
    );
    return db.prepare(`SELECT * FROM office_bridge_messages WHERE id = ?`).get(b.id);
  },
  completeBridgeMessage: (id, responseText, status = 'completed') => {
    db.prepare(`UPDATE office_bridge_messages SET responseText = ?, status = ?, completedAt = ? WHERE id = ?`).run(responseText, status, Date.now(), id);
  },
  listBridgeMessages: (ownerKey, limit = 40) => {
    return db.prepare(`SELECT * FROM office_bridge_messages WHERE ownerKey = ? ORDER BY createdAt DESC LIMIT ?`).all(ownerKey, limit);
  },

  // Routines (Scheduler & Cron)
  listRoutines: (ownerKey) => {
    return db.prepare(`SELECT * FROM office_routines WHERE ownerKey = ? ORDER BY createdAt DESC`).all(ownerKey);
  },
  listDueRoutines: (nowMs = Date.now()) => {
    return db.prepare(`SELECT * FROM office_routines WHERE enabled = 1 AND nextRunAt IS NOT NULL AND nextRunAt <= ? ORDER BY nextRunAt ASC LIMIT 12`).all(nowMs);
  },
  getRoutine: (id, ownerKey) => {
    return ownerKey
      ? db.prepare(`SELECT * FROM office_routines WHERE id = ? AND ownerKey = ?`).get(id, ownerKey)
      : db.prepare(`SELECT * FROM office_routines WHERE id = ?`).get(id);
  },
  createRoutine: (r) => {
    const now = Date.now();
    db.prepare(`
      INSERT INTO office_routines (id, botId, ownerKey, name, prompt, scheduleType, scheduleExpr, timezone, approvalRequired, allowedAppsJson, enabled, lastRunAt, nextRunAt, lastStatus, lastSummary, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      r.id,
      r.botId,
      r.ownerKey,
      r.name,
      r.prompt,
      r.scheduleType || 'interval',
      r.scheduleExpr || 'every:60m',
      r.timezone || 'Asia/Jakarta',
      r.approvalRequired !== undefined ? (r.approvalRequired ? 1 : 0) : 1,
      typeof r.allowedAppsJson === 'string' ? r.allowedAppsJson : JSON.stringify(r.allowedApps || ['canva', 'instagram', 'sandbox', 'web_search']),
      r.enabled !== undefined ? (r.enabled ? 1 : 0) : 1,
      r.lastRunAt || null,
      r.nextRunAt || null,
      r.lastStatus || 'never',
      r.lastSummary || '',
      now,
      now
    );
    return officeAgentDb.getRoutine(r.id, r.ownerKey);
  },
  updateRoutine: (id, ownerKey, patch = {}) => {
    const allowed = new Set(['botId', 'name', 'prompt', 'scheduleType', 'scheduleExpr', 'timezone', 'approvalRequired', 'allowedAppsJson', 'enabled', 'lastRunAt', 'nextRunAt', 'lastStatus', 'lastSummary']);
    const keys = Object.keys(patch).filter((k) => allowed.has(k));
    if (keys.length === 0) return officeAgentDb.getRoutine(id, ownerKey);
    const sets = keys.map((k) => `${k} = ?`).join(', ');
    const vals = keys.map((k) => {
      if (k === 'approvalRequired' || k === 'enabled') return patch[k] ? 1 : 0;
      if (k === 'allowedAppsJson' && typeof patch[k] !== 'string') return JSON.stringify(patch[k]);
      return patch[k];
    });
    if (ownerKey) {
      db.prepare(`UPDATE office_routines SET ${sets}, updatedAt = ? WHERE id = ? AND ownerKey = ?`).run(...vals, Date.now(), id, ownerKey);
      return officeAgentDb.getRoutine(id, ownerKey);
    }
    db.prepare(`UPDATE office_routines SET ${sets}, updatedAt = ? WHERE id = ?`).run(...vals, Date.now(), id);
    return officeAgentDb.getRoutine(id);
  },
  deleteRoutine: (id, ownerKey) => {
    return db.prepare(`DELETE FROM office_routines WHERE id = ? AND ownerKey = ?`).run(id, ownerKey);
  },

  // Encrypted Connector Vault
  listConnections: (ownerKey) => {
    return db.prepare(`SELECT id, ownerKey, provider, label, externalAccountId, authType, scopes, expiresAt, metaJson, status, createdAt, updatedAt FROM office_connections WHERE ownerKey = ? ORDER BY updatedAt DESC`).all(ownerKey);
  },
  getConnectionRaw: (id, ownerKey) => {
    return ownerKey
      ? db.prepare(`SELECT * FROM office_connections WHERE id = ? AND ownerKey = ?`).get(id, ownerKey)
      : db.prepare(`SELECT * FROM office_connections WHERE id = ?`).get(id);
  },
  findConnectionByProviderRaw: (ownerKey, provider) => {
    return db.prepare(`SELECT * FROM office_connections WHERE ownerKey = ? AND provider = ? AND status = 'connected' ORDER BY updatedAt DESC LIMIT 1`).get(ownerKey, provider);
  },
  upsertConnection: (c) => {
    const now = Date.now();
    db.prepare(`
      INSERT INTO office_connections (id, ownerKey, provider, label, externalAccountId, authType, encryptedCreds, iv, authTag, scopes, expiresAt, metaJson, status, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        label = excluded.label,
        externalAccountId = excluded.externalAccountId,
        authType = excluded.authType,
        encryptedCreds = CASE WHEN excluded.encryptedCreds != '' THEN excluded.encryptedCreds ELSE office_connections.encryptedCreds END,
        iv = CASE WHEN excluded.iv != '' THEN excluded.iv ELSE office_connections.iv END,
        authTag = CASE WHEN excluded.authTag != '' THEN excluded.authTag ELSE office_connections.authTag END,
        scopes = excluded.scopes,
        expiresAt = excluded.expiresAt,
        metaJson = excluded.metaJson,
        status = excluded.status,
        updatedAt = excluded.updatedAt
    `).run(
      c.id,
      c.ownerKey,
      c.provider,
      c.label,
      c.externalAccountId || '',
      c.authType || 'token',
      c.encryptedCreds || '',
      c.iv || '',
      c.authTag || '',
      c.scopes || '',
      c.expiresAt || null,
      typeof c.metaJson === 'string' ? c.metaJson : JSON.stringify(c.meta || {}),
      c.status || 'connected',
      c.createdAt || now,
      now
    );
    return db.prepare(`SELECT id, ownerKey, provider, label, externalAccountId, authType, scopes, expiresAt, metaJson, status, createdAt, updatedAt FROM office_connections WHERE id = ?`).get(c.id);
  },
  deleteConnection: (id, ownerKey) => {
    return db.prepare(`DELETE FROM office_connections WHERE id = ? AND ownerKey = ?`).run(id, ownerKey);
  },

  // Custom MCP Servers
  listMcpServers: (ownerKey) => {
    return db.prepare(`SELECT id, ownerKey, name, transport, endpoint, toolsJson, enabled, lastSyncAt, lastError, createdAt, updatedAt FROM office_mcp_servers WHERE ownerKey = ? ORDER BY createdAt DESC`).all(ownerKey);
  },
  getMcpServerRaw: (id, ownerKey) => {
    return ownerKey
      ? db.prepare(`SELECT * FROM office_mcp_servers WHERE id = ? AND ownerKey = ?`).get(id, ownerKey)
      : db.prepare(`SELECT * FROM office_mcp_servers WHERE id = ?`).get(id);
  },
  upsertMcpServer: (m) => {
    const now = Date.now();
    db.prepare(`
      INSERT INTO office_mcp_servers (id, ownerKey, name, transport, endpoint, authHeaderEnc, iv, authTag, toolsJson, enabled, lastSyncAt, lastError, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        transport = excluded.transport,
        endpoint = excluded.endpoint,
        authHeaderEnc = CASE WHEN excluded.authHeaderEnc != '' THEN excluded.authHeaderEnc ELSE office_mcp_servers.authHeaderEnc END,
        iv = CASE WHEN excluded.iv != '' THEN excluded.iv ELSE office_mcp_servers.iv END,
        authTag = CASE WHEN excluded.authTag != '' THEN excluded.authTag ELSE office_mcp_servers.authTag END,
        toolsJson = excluded.toolsJson,
        enabled = excluded.enabled,
        lastSyncAt = excluded.lastSyncAt,
        lastError = excluded.lastError,
        updatedAt = excluded.updatedAt
    `).run(
      m.id,
      m.ownerKey,
      m.name,
      m.transport || 'streamable_http',
      m.endpoint,
      m.authHeaderEnc || '',
      m.iv || '',
      m.authTag || '',
      typeof m.toolsJson === 'string' ? m.toolsJson : JSON.stringify(m.tools || []),
      m.enabled !== undefined ? (m.enabled ? 1 : 0) : 1,
      m.lastSyncAt || null,
      m.lastError || '',
      m.createdAt || now,
      now
    );
    return db.prepare(`SELECT id, ownerKey, name, transport, endpoint, toolsJson, enabled, lastSyncAt, lastError, createdAt, updatedAt FROM office_mcp_servers WHERE id = ?`).get(m.id);
  },
  deleteMcpServer: (id, ownerKey) => {
    return db.prepare(`DELETE FROM office_mcp_servers WHERE id = ? AND ownerKey = ?`).run(id, ownerKey);
  },

  // Show-a-Bot Skills
  listSkills: (ownerKey) => {
    return db.prepare(`SELECT * FROM office_skills WHERE ownerKey = ? ORDER BY createdAt DESC`).all(ownerKey);
  },
  createSkill: (s) => {
    const now = Date.now();
    db.prepare(`
      INSERT INTO office_skills (id, botId, ownerKey, name, triggerPhrase, stepsJson, compiledMarkdown, useCount, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      s.id,
      s.botId || '',
      s.ownerKey,
      s.name,
      s.triggerPhrase || '',
      typeof s.stepsJson === 'string' ? s.stepsJson : JSON.stringify(s.steps || []),
      s.compiledMarkdown || '',
      s.useCount || 0,
      now,
      now
    );
    return db.prepare(`SELECT * FROM office_skills WHERE id = ?`).get(s.id);
  },
  incrementSkillUse: (id) => {
    db.prepare(`UPDATE office_skills SET useCount = useCount + 1, updatedAt = ? WHERE id = ?`).run(Date.now(), id);
  },
  deleteSkill: (id, ownerKey) => {
    return db.prepare(`DELETE FROM office_skills WHERE id = ? AND ownerKey = ?`).run(id, ownerKey);
  },

  // Human-in-the-Loop Approval Gates
  listApprovals: (ownerKey, statusFilter = null) => {
    if (statusFilter) {
      return db.prepare(`SELECT * FROM office_approvals WHERE ownerKey = ? AND status = ? ORDER BY createdAt DESC LIMIT 80`).all(ownerKey, statusFilter);
    }
    return db.prepare(`SELECT * FROM office_approvals WHERE ownerKey = ? ORDER BY createdAt DESC LIMIT 80`).all(ownerKey);
  },
  getApproval: (id, ownerKey) => {
    return ownerKey
      ? db.prepare(`SELECT * FROM office_approvals WHERE id = ? AND ownerKey = ?`).get(id, ownerKey)
      : db.prepare(`SELECT * FROM office_approvals WHERE id = ?`).get(id);
  },
  createApproval: (a) => {
    const now = Date.now();
    db.prepare(`
      INSERT INTO office_approvals (id, ownerKey, botId, runId, provider, actionName, riskLevel, title, payloadJson, previewMetaJson, status, decisionNote, executionResultJson, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', '{}', ?)
    `).run(
      a.id,
      a.ownerKey,
      a.botId,
      a.runId || '',
      a.provider,
      a.actionName,
      a.riskLevel || 'high',
      a.title,
      typeof a.payloadJson === 'string' ? a.payloadJson : JSON.stringify(a.payload || {}),
      typeof a.previewMetaJson === 'string' ? a.previewMetaJson : JSON.stringify(a.previewMeta || {}),
      now
    );
    return officeAgentDb.getApproval(a.id, a.ownerKey);
  },
  resolveApproval: (id, ownerKey, status, decisionNote = '', executionResult = {}) => {
    db.prepare(`
      UPDATE office_approvals
      SET status = ?, decisionNote = ?, executionResultJson = ?, decidedAt = ?
      WHERE id = ? AND ownerKey = ?
    `).run(status, decisionNote, JSON.stringify(executionResult || {}), Date.now(), id, ownerKey);
    return officeAgentDb.getApproval(id, ownerKey);
  },

  // Transparent Audit Ledger
  addAuditLog: (log) => {
    const now = Date.now();
    db.prepare(`
      INSERT INTO office_audit_logs (id, ownerKey, botId, sourceType, provider, actionName, status, summary, detailJson, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      log.id,
      log.ownerKey,
      log.botId || '',
      log.sourceType || 'chat',
      log.provider || 'system',
      log.actionName,
      log.status || 'ok',
      log.summary,
      typeof log.detailJson === 'string' ? log.detailJson : JSON.stringify(log.detail || {}),
      now
    );
  },
  listAuditLogs: (ownerKey, limit = 120) => {
    return db.prepare(`SELECT * FROM office_audit_logs WHERE ownerKey = ? ORDER BY createdAt DESC LIMIT ?`).all(ownerKey, limit);
  },

  // Multi-Bot Group Chats (Grok Bot 2-6 Bots Collaborative Rooms)
  listGroups: (ownerKey) => {
    return db.prepare(`SELECT * FROM office_groups WHERE ownerKey = ? ORDER BY createdAt ASC`).all(ownerKey);
  },
  getGroup: (id, ownerKey) => {
    return ownerKey
      ? db.prepare(`SELECT * FROM office_groups WHERE id = ? AND ownerKey = ?`).get(id, ownerKey)
      : db.prepare(`SELECT * FROM office_groups WHERE id = ?`).get(id);
  },
  createGroup: (g) => {
    const now = Date.now();
    db.prepare(`
      INSERT INTO office_groups (id, ownerKey, name, description, memberBotIdsJson, leadBotId, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      g.id,
      g.ownerKey,
      g.name,
      g.description || '',
      typeof g.memberBotIdsJson === 'string' ? g.memberBotIdsJson : JSON.stringify(g.memberBotIds || []),
      g.leadBotId || '',
      now,
      now
    );
    return officeAgentDb.getGroup(g.id, g.ownerKey);
  },
  deleteGroup: (id, ownerKey) => {
    db.prepare(`DELETE FROM office_group_messages WHERE groupId = ? AND ownerKey = ?`).run(id, ownerKey);
    return db.prepare(`DELETE FROM office_groups WHERE id = ? AND ownerKey = ?`).run(id, ownerKey);
  },
  listGroupMessages: (groupId, ownerKey, limit = 80) => {
    const rows = db.prepare(`SELECT * FROM office_group_messages WHERE groupId = ? AND ownerKey = ? ORDER BY createdAt DESC LIMIT ?`).all(groupId, ownerKey, limit);
    return rows.reverse();
  },
  addGroupMessage: (m) => {
    const now = Date.now();
    db.prepare(`
      INSERT INTO office_group_messages (id, groupId, ownerKey, senderType, senderBotId, senderName, senderColor, content, metadataJson, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      m.id,
      m.groupId,
      m.ownerKey,
      m.senderType || 'user',
      m.senderBotId || '',
      m.senderName || '',
      m.senderColor || '#0890ff',
      m.content || '',
      typeof m.metadataJson === 'string' ? m.metadataJson : JSON.stringify(m.metadata || {}),
      m.createdAt || now
    );
    return db.prepare(`SELECT * FROM office_group_messages WHERE id = ?`).get(m.id);
  },
  clearGroupMessages: (groupId, ownerKey) => {
    return db.prepare(`DELETE FROM office_group_messages WHERE groupId = ? AND ownerKey = ?`).run(groupId, ownerKey);
  },

  // Shared Office Design & Content Asset Library (User-Uploaded + AI-Created Designs)
  listAssets: (ownerKey, limit = 60) => {
    ensureOfficeOfficeTables();
    return db.prepare(`SELECT * FROM office_assets WHERE ownerKey = ? ORDER BY createdAt DESC LIMIT ?`).all(ownerKey, limit);
  },
  getAsset: (id, ownerKey) => {
    ensureOfficeOfficeTables();
    return ownerKey
      ? db.prepare(`SELECT * FROM office_assets WHERE id = ? AND ownerKey = ?`).get(id, ownerKey)
      : db.prepare(`SELECT * FROM office_assets WHERE id = ?`).get(id);
  },
  createAsset: (a) => {
    ensureOfficeOfficeTables();
    const now = Date.now();
    db.prepare(`
      INSERT INTO office_assets (id, ownerKey, title, kind, sourceType, createdByName, custodianBotId, mediaId, filePath, publicUrl, notes, tagsJson, status, deliveredToJson, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      a.id,
      a.ownerKey,
      a.title || 'Untitled Design',
      a.kind || 'design',
      a.sourceType || 'user',
      a.createdByName || 'User',
      a.custodianBotId || '',
      a.mediaId || '',
      a.filePath || '',
      a.publicUrl || '',
      a.notes || '',
      typeof a.tagsJson === 'string' ? a.tagsJson : JSON.stringify(a.tags || []),
      a.status || 'ready',
      typeof a.deliveredToJson === 'string' ? a.deliveredToJson : JSON.stringify(a.deliveredTo || []),
      a.createdAt || now,
      now
    );
    return officeAgentDb.getAsset(a.id, a.ownerKey);
  },
  markAssetDelivered: (id, ownerKey, deliveredRecord) => {
    ensureOfficeOfficeTables();
    const existing = officeAgentDb.getAsset(id, ownerKey);
    if (!existing) return null;
    let list = [];
    try { list = JSON.parse(existing.deliveredToJson || '[]'); } catch {}
    list.push({ ...deliveredRecord, deliveredAt: Date.now() });
    db.prepare(`UPDATE office_assets SET deliveredToJson = ?, status = 'delivered', updatedAt = ? WHERE id = ? AND ownerKey = ?`)
      .run(JSON.stringify(list), Date.now(), id, ownerKey);
    return officeAgentDb.getAsset(id, ownerKey);
  },
  deleteAsset: (id, ownerKey) => {
    ensureOfficeOfficeTables();
    return db.prepare(`DELETE FROM office_assets WHERE id = ? AND ownerKey = ?`).run(id, ownerKey);
  },

  // Leader AI (Chief of Staff) Office Journey Chronicle
  addJourneyLog: (j) => {
    ensureOfficeOfficeTables();
    const now = Date.now();
    db.prepare(`
      INSERT INTO office_journey_logs (id, ownerKey, actorBotId, actorName, actorColor, targetName, category, summary, detailJson, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      j.id,
      j.ownerKey,
      j.actorBotId || '',
      j.actorName || 'Chief of Staff',
      j.actorColor || '#0890ff',
      j.targetName || '',
      j.category || 'activity',
      j.summary || '',
      typeof j.detailJson === 'string' ? j.detailJson : JSON.stringify(j.detail || {}),
      j.createdAt || now
    );
    return db.prepare(`SELECT * FROM office_journey_logs WHERE id = ?`).get(j.id);
  },
  listJourneyLogs: (ownerKey, limit = 80) => {
    ensureOfficeOfficeTables();
    return db.prepare(`SELECT * FROM office_journey_logs WHERE ownerKey = ? ORDER BY createdAt DESC LIMIT ?`).all(ownerKey, limit);
  }
};

let _officeExtraTablesReady = false;
function ensureOfficeOfficeTables() {
  if (_officeExtraTablesReady) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS office_assets (
      id TEXT PRIMARY KEY,
      ownerKey TEXT NOT NULL,
      title TEXT NOT NULL,
      kind TEXT DEFAULT 'design',
      sourceType TEXT DEFAULT 'user',
      createdByName TEXT DEFAULT 'User',
      custodianBotId TEXT DEFAULT '',
      mediaId TEXT DEFAULT '',
      filePath TEXT DEFAULT '',
      publicUrl TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      tagsJson TEXT DEFAULT '[]',
      status TEXT DEFAULT 'ready',
      deliveredToJson TEXT DEFAULT '[]',
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_office_assets_owner ON office_assets(ownerKey, createdAt DESC);

    CREATE TABLE IF NOT EXISTS office_journey_logs (
      id TEXT PRIMARY KEY,
      ownerKey TEXT NOT NULL,
      actorBotId TEXT DEFAULT '',
      actorName TEXT NOT NULL,
      actorColor TEXT DEFAULT '#0890ff',
      targetName TEXT DEFAULT '',
      category TEXT DEFAULT 'activity',
      summary TEXT NOT NULL,
      detailJson TEXT DEFAULT '{}',
      createdAt INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_office_journey_owner ON office_journey_logs(ownerKey, createdAt DESC);
  `);
  _officeExtraTablesReady = true;
}

export default db;
