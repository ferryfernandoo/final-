/**
 * Conversation Persistence Service
 * Handles saving/loading conversation history based on auth status
 * - Guests: Save to localStorage
 * - Authenticated users: Save to backend server
 */

import { API_BASE_URL } from '../apiConfig';
import { getDeviceId } from './realtimeSyncService';

const STORAGE_KEY = 'chatbot_conversations';
const LEGACY_LOCAL_CHAT_KEYS = [
  'chatbot_conversations',
  'cached_conversations',
  'deepernova_memory_system',
  'guest_global_memory',
  'guest_global_memory_updated',
  'chat_history',
  'conversations',
  'deepernova_conversations'
];

let _memoryCache = null;
let _lastSavedBackendHash = '';
let _lastSavedBackendAt = 0;

class ConversationPersistenceService {
  /**
   * Permanently purge all legacy browser localStorage chat & memory keys so
   * stale local browser history NEVER pollutes AI context or wastes invisible tokens.
   */
  static purgeAllLocalBrowserHistory() {
    if (typeof localStorage === 'undefined') return;
    try {
      for (const k of LEGACY_LOCAL_CHAT_KEYS) {
        localStorage.removeItem(k);
      }
    } catch (_e) { }
  }

  /**
   * Determine if should use backend cloud storage
   */
  static shouldUseBackendStorage(isAuthenticated, isGuest) {
    return isAuthenticated === true && isGuest === false;
  }

  /**
   * Get in-memory cached cloud conversations (NEVER reads localStorage!)
   */
  static getCachedConversations(isAuthenticated, isGuest) {
    if (this.shouldUseBackendStorage(isAuthenticated, isGuest) && _memoryCache && Array.isArray(_memoryCache)) {
      return _memoryCache;
    }
    return [];
  }

  /**
   * Load conversations STRICTLY from Cloud Backend DB (100% Cloud-Only, zero localStorage!)
   */
  static async loadConversations(isAuthenticated, isGuest, options = {}) {
    this.purgeAllLocalBrowserHistory();
    const isAuth = this.shouldUseBackendStorage(isAuthenticated, isGuest);

    if (!isAuth) {
      _memoryCache = [];
      return null;
    }

    try {
      const backendConvs = await this.loadFromBackend(options);
      if (Array.isArray(backendConvs)) {
        if (!options.offset) {
          _memoryCache = backendConvs;
        }
        return backendConvs.length > 0 ? backendConvs : null;
      }
    } catch (err) {
      console.warn('[ConversationPersistence] Cloud backend load error:', err);
    }
    return (!options.offset && _memoryCache && _memoryCache.length > 0) ? _memoryCache : null;
  }

  static isPrivateConversation(conv) {
    return Boolean(conv?.isPrivate || String(conv?.id || '').startsWith('private_'));
  }

  static filterPublicConversations(conversations) {
    if (!Array.isArray(conversations)) return [];
    return conversations.filter((c) => c && !this.isPrivateConversation(c));
  }

  /**
   * Save conversations STRICTLY to Cloud Backend DB (NEVER writes to browser localStorage!)
   */
  static async saveConversations(conversations, isAuthenticated, isGuest) {
    this.purgeAllLocalBrowserHistory();
    const publicConversations = this.filterPublicConversations(conversations);
    if (publicConversations.length === 0) return true;

    if (this.shouldUseBackendStorage(isAuthenticated, isGuest)) {
      _memoryCache = publicConversations;
      try {
        await this.saveToBackend(publicConversations);
      } catch (err) {
        console.warn('[ConversationPersistence] Cloud backend save error:', err);
      }
    }
    return true;
  }

  /**
   * Repair and guarantee user-first message sequence ('user' prompt ALWAYS before 'bot' response)
   */
  static normalizeMessageOrder(messages) {
    if (!Array.isArray(messages) || messages.length <= 1) return messages || [];

    // Sort messages chronologically by timestamp if available, ensuring user prompt comes before bot response
    const sorted = [...messages].sort((a, b) => {
      const timeA = a.timestamp ? new Date(a.timestamp).getTime() : 0;
      const timeB = b.timestamp ? new Date(b.timestamp).getTime() : 0;
      if (timeA && timeB && !isNaN(timeA) && !isNaN(timeB) && timeA !== timeB) {
        return timeA - timeB;
      }
      // If timestamps match or are missing, user prompt (0) comes before bot response (1)
      const isUserA = (a.sender === 'user' || a.role === 'user') ? 0 : 1;
      const isUserB = (b.sender === 'user' || b.role === 'user') ? 0 : 1;
      return isUserA - isUserB;
    });

    return sorted;
  }

  /**
   * Disabled: Local browser chat history is permanently removed to prevent context/token pollution.
   */
  static loadFromLocalStorage() {
    this.purgeAllLocalBrowserHistory();
    return null;
  }

  /**
   * Disabled: Never persist chat history in browser localStorage (100% Cloud DB only).
   */
  static saveToLocalStorage() {
    this.purgeAllLocalBrowserHistory();
    return true;
  }

  /**
   * Load from Cloud Backend DB (Authenticated users) with no-store & transient retry.
   * Supports optional pagination (`limit`, `offset`, `lite`) for instant 11 KB sidebar loads over tunnels!
   */
  static async loadFromBackend(options = {}) {
    const params = new URLSearchParams();
    if (options.limit) params.set('limit', String(options.limit));
    if (options.offset) params.set('offset', String(options.offset));
    if (options.lite) params.set('lite', '1');
    params.set('_t', String(Date.now()));
    const attemptFetch = async () => fetch(`${API_BASE_URL}/api/conversations?${params.toString()}`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache, no-store'
      },
    });
    try {
      let response = null;
      const retryDelays = [450, 950, 1600];
      for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        try {
          response = await attemptFetch();
          if (response.status >= 500 && attempt < retryDelays.length) {
            await new Promise((r) => setTimeout(r, retryDelays[attempt]));
            continue;
          }
          break;
        } catch (netErr) {
          if (attempt < retryDelays.length) {
            await new Promise((r) => setTimeout(r, retryDelays[attempt]));
            continue;
          }
          throw netErr;
        }
      }

      if (!response.ok) {
        if (response.status === 401) {
          console.log('[ConversationPersistence] Not authenticated on cloud backend (401)');
          return null;
        }
        console.error(`[ConversationPersistence] Cloud backend error: ${response.status}`);
        return null;
      }

      const data = await response.json();
      if (data.conversations && Array.isArray(data.conversations)) {
        console.log(`[ConversationPersistence] Loaded ${data.conversations.length} conversations from backend`);

        return data.conversations.map((conv) => {
          // Process messages and restore image URLs from images array if available
          const messages = Array.isArray(conv.messages)
            ? conv.messages.map((msg) => {
              const processedMsg = {
                ...msg,
                sender: msg.sender === 'assistant' ? 'bot' : msg.sender,
                timestamp: msg.timestamp ? new Date(msg.timestamp) : new Date(),
              };

              // If message has imageUrl from server or embedded in text, keep it
              let imgUrl = msg.imageUrl;
              if (!imgUrl && msg.text) {
                const match = msg.text.match(/!\[.*?\]\((https?:\/\/[^\s\)]+|data:image\/[^\s\)]+)\)/i) ||
                  msg.text.match(/\[IMAGE_URL:\s*(https?:\/\/[^\s\]]+|data:image\/[^\s\]]+)\]/i);
                if (match) imgUrl = match[1];
              }

              if (imgUrl) {
                processedMsg.imageUrl = imgUrl;
                processedMsg.imageId = msg.imageId;
                processedMsg.isImage = true;
                console.log(`[ConversationPersistence] Message has image URL: ${imgUrl.substring(0, 80)}...`);
              }

              return processedMsg;
            })
            : [];

          // Guarantee user ask comes before bot response
          const normalizedMsgs = this.normalizeMessageOrder(messages);

          const imageCount = normalizedMsgs.filter(m => m.imageUrl).length;
          console.log(`[ConversationPersistence] Conversation ${conv.id}: ${normalizedMsgs.length} messages, ${imageCount} with images`);

          // Include images array for reference
          const result = {
            ...conv,
            messages: normalizedMsgs,
          };

          // Preserve images array if it exists
          if (conv.images && Array.isArray(conv.images)) {
            result.images = conv.images;
          }

          console.log(`[ConversationPersistence] Loaded conversation ${conv.id}: ${messages.length} messages, ${conv.images ? conv.images.length : 0} images`);

          return result;
        });
      }
      return null;
    } catch (err) {
      console.error('Error loading from backend:', err);
      return null;
    }
  }

  /**
   * Save to backend (Authenticated users)
   */
  static sanitizeMessagesForBackend(messages = []) {
    if (!Array.isArray(messages)) return [];
    const cleaned = [];
    for (const m of messages) {
      if (!m || typeof m !== 'object') continue;
      const text = typeof m.text === 'string' ? m.text : (typeof m.content === 'string' ? m.content : '');
      const hasAttachedImages = Array.isArray(m.images) && m.images.length > 0;
      const hasMedia = Boolean(m.imageUrl || hasAttachedImages || (Array.isArray(m.imageUrls) && m.imageUrls.length > 0) || m.downloadUrl || m.subAgentData);
      const hasSearch = Array.isArray(m.searchSources) && m.searchSources.length > 0;

      // Normalize uploaded user images for cross-device data center persistence
      const persistedImages = hasAttachedImages
        ? m.images.slice(0, 8).map((img, idx) => {
          const rawPub = String(img?.publicUrl || img?.url || '').trim();
          const serveMatch = rawPub.match(/(\/api\/serve-upload\/[^\s"'?]+)/i);
          const cleanPublicUrl = serveMatch ? serveMatch[1] : (rawPub && !rawPub.startsWith('data:image/') ? rawPub : null);
          const rawData = String(img?.dataUrl || '').trim();
          // Prefer lightweight permanent server URL; fallback to compressed dataUrl (< 320KB) only if upload was offline
          const keepDataUrl = !cleanPublicUrl && rawData.startsWith('data:image/') && rawData.length <= 320000 ? rawData : undefined;
          return {
            id: img?.id || `img_${idx}`,
            fileName: img?.fileName || 'photo.jpg',
            ...(cleanPublicUrl ? { publicUrl: cleanPublicUrl } : {}),
            ...(keepDataUrl ? { dataUrl: keepDataUrl } : {}),
            status: 'analyzed'
          };
        }).filter((img) => img.publicUrl || img.dataUrl)
        : [];

      // Drop unstarted / empty streaming bot placeholders so blank rows never pollute DB
      if (m.sender !== 'user' && !text.trim() && !hasMedia && !hasSearch) {
        continue;
      }

      const compactMsg = {
        id: m.id,
        sender: m.sender === 'user' ? 'user' : 'bot',
        text: text.length > 80000 ? text.slice(0, 80000) : text,
        timestamp: m.timestamp,
        ...(m.personality ? { personality: m.personality } : {}),
        ...(m.searchQuery ? { searchQuery: m.searchQuery } : {}),
        ...(hasSearch
          ? {
            searchSources: m.searchSources.slice(0, 12).map((s) => ({
              title: s.title,
              link: s.link || s.url,
              url: s.url || s.link,
              domain: s.domain,
              snippet: typeof s.snippet === 'string' ? s.snippet.slice(0, 400) : '',
              thumbnail: s.thumbnail,
              accuracyScore: s.accuracyScore,
              date: s.date,
              sourceEngine: s.sourceEngine,
            })),
          }
          : {}),
        ...(Array.isArray(m.searchImages) && m.searchImages.length > 0
          ? { searchImages: m.searchImages.slice(0, 8) }
          : {}),
        ...(Array.isArray(m.memoryActions) && m.memoryActions.length > 0
          ? { memoryActions: m.memoryActions.slice(0, 16) }
          : {}),
        ...(m.subAgentData ? { subAgentData: m.subAgentData } : {}),
        ...(m.downloadUrl ? { downloadUrl: m.downloadUrl } : {}),
        ...(m.fileName ? { fileName: m.fileName } : {}),
        ...(m.downloadSummary ? { downloadSummary: m.downloadSummary } : {}),
        ...(m.imageUrl && !String(m.imageUrl).startsWith('data:image/') ? { imageUrl: m.imageUrl } : {}),
        ...(persistedImages.length > 0 ? { images: persistedImages } : {}),
      };
      cleaned.push(compactMsg);
    }
    return cleaned;
  }

  static async saveToBackend(conversations) {
    try {
      const sanitizedConvs = this.filterPublicConversations(conversations)
        .map((c) => {
          const msgs = this.sanitizeMessagesForBackend(c.messages || []);
          const firstUser = msgs.find((m) => m.sender === 'user' && m.text?.trim());
          const title = (c.title && String(c.title).trim()) || (firstUser ? firstUser.text.trim().slice(0, 45) : 'Obrolan AI');
          return {
            ...c,
            title,
            messages: msgs,
          };
        })
        .filter((c) => c.id && c.messages.length > 0);

      if (sanitizedConvs.length === 0) return true;

      // Stay well below Vercel's 4.5MB serverless request body limit
      const cappedConvs = [];
      let runningBytes = 0;
      const MAX_PAYLOAD_BYTES = 3.2 * 1024 * 1024;
      for (const conv of sanitizedConvs) {
        const chunkBytes = JSON.stringify(conv).length;
        if (cappedConvs.length > 0 && runningBytes + chunkBytes > MAX_PAYLOAD_BYTES) {
          break;
        }
        cappedConvs.push(conv);
        runningBytes += chunkBytes;
      }

      const deviceId = getDeviceId();
      const bodyStr = JSON.stringify({ conversations: cappedConvs, deviceId });
      const now = Date.now();
      if (bodyStr === _lastSavedBackendHash && now - _lastSavedBackendAt < 15000) {
        return true;
      }
      _lastSavedBackendHash = bodyStr;
      _lastSavedBackendAt = now;

      console.log(`[ConversationPersistence] Saving ${cappedConvs.length} conversations to backend (device: ${deviceId})...`);
      const response = await fetch(`${API_BASE_URL}/api/conversations`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'x-device-id': deviceId,
        },
        body: bodyStr,
      });

      if (!response.ok) {
        _lastSavedBackendHash = '';
        console.error(`Failed to save conversations: ${response.status}`);
        return false;
      }

      return true;
    } catch (err) {
      _lastSavedBackendHash = '';
      console.error('Error saving to backend:', err);
      return false;
    }
  }

  /**
   * Clear in-memory cache (used on logout / session switch)
   */
  static clearMemoryCache() {
    _memoryCache = null;
    _lastSavedBackendHash = '';
    _lastSavedBackendAt = 0;
  }

  /**
   * Clear all conversations
   */
  static async clearAll(isAuthenticated, isGuest) {
    _memoryCache = null;
    try {
      if (this.shouldUseBackendStorage(isAuthenticated, isGuest)) {
        // For backend, just make a delete request
        const response = await fetch(`${API_BASE_URL}/api/conversations`, {
          method: 'DELETE',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
          },
        });
        return response.ok;
      } else {
        // For localStorage
        localStorage.removeItem(STORAGE_KEY);
        return true;
      }
    } catch (err) {
      console.error('Error clearing conversations:', err);
      return false;
    }
  }

  /**
   * Delete specific conversation
   */
  static async deleteConversation(conversationId, isAuthenticated, isGuest) {
    try {
      if (this.shouldUseBackendStorage(isAuthenticated, isGuest)) {
        const response = await fetch(`${API_BASE_URL}/api/conversations/${conversationId}`, {
          method: 'DELETE',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
          },
        });
        return response.ok;
      } else {
        // For localStorage, it will be handled by setConversations in component
        return true;
      }
    } catch (err) {
      console.error('Error deleting conversation:', err);
      return false;
    }
  }
}

export { ConversationPersistenceService };
