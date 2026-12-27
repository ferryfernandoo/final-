/**
 * Memory Writer Service
 * Automatically writes key points to global memory using qwen-flash (cheap model)
 * Called every 2 messages to summarize conversation insights
 */

const BULLET_PREFIXES = ['- ', '* ', '• '];

function normalizeBulletLine(line) {
  return line
    .trim()
    .replace(/^\s*[-\*•]\s*/, '')
    .replace(/\.$/, '')
    .trim();
}

function parseBulletPoints(text) {
  if (!text || typeof text !== 'string') return [];
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => normalizeBulletLine(line));
}

function mergeMemoryPoints(currentMemory, newPoints) {
  const existingPoints = parseBulletPoints(currentMemory);
  const existingSet = new Set(existingPoints.map((point) => point.toLowerCase()));
  const merged = [...existingPoints];

  for (const point of newPoints) {
    const normalized = point.toLowerCase();
    if (!existingSet.has(normalized) && normalized.length > 0) {
      existingSet.add(normalized);
      merged.push(point);
    }
  }

  return merged.map((point) => `- ${point}`).join('\n');
}

function isQuestion(text) {
  if (!text || typeof text !== 'string') return false;
  const clean = text.trim().toLowerCase();
  
  // Ends with or contains a question mark
  if (clean.includes('?')) return true;
  
  // Question words in Indonesian
  const indonesianQuestionWords = [
    'apa', 'apakah', 'bagaimana', 'mengapa', 'kenapa', 
    'siapa', 'siapakah', 'kapan', 'dimana', 'di mana', 
    'kemana', 'ke mana', 'darimana', 'dari mana', 
    'berapa', 'berapakah', 'mana'
  ];
  
  // Question words in English
  const englishQuestionWords = [
    'what', 'how', 'why', 'who', 'when', 'where', 
    'which', 'whose', 'whom', 'is', 'are', 'am', 
    'do', 'does', 'did', 'can', 'could', 'should', 
    'would', 'will', 'shall', 'may', 'might', 'must'
  ];
  
  const words = clean.split(/\s+/);
  if (words.length > 0) {
    const firstWord = words[0].replace(/[^a-z]/g, '');
    if (indonesianQuestionWords.includes(firstWord) || englishQuestionWords.includes(firstWord)) {
      return true;
    }
  }
  
  // Check if any question word is present at the start of sentences
  const sentenceStarts = clean.split(/[.!\n]+/).map(s => s.trim().split(/\s+/)[0]).filter(Boolean);
  for (const start of sentenceStarts) {
    const cleanStart = start.replace(/[^a-z]/g, '');
    if (indonesianQuestionWords.includes(cleanStart) || englishQuestionWords.includes(cleanStart)) {
      return true;
    }
  }
  
  return false;
}

function isNoisyTranscriptBullet(point = '') {
  const s = String(point || '').trim();
  if (!s || s.length < 4) return true;
  if (/^(?:user|ai|assistant)\s+prompted\s*:/i.test(s)) return true;
  if (/tidak\s+menemukan\s+catatan|tidak\s+memiliki\s+akses|arsip\s+sesi\s+yang\s+tersedia/i.test(s)) return true;
  return false;
}

export async function updateGlobalMemory(userId, recentMessages, currentMemory = '') {
  try {
    // Keep only clean durable facts from existing memory (strip legacy raw "User prompted:" / "AI prompted:" noise)
    const existingCleanPoints = parseBulletPoints(currentMemory).filter((p) => !isNoisyTranscriptBullet(p));

    // Build conversation context from recent messages (focus on user statements)
    const conversationText = (Array.isArray(recentMessages) ? recentMessages : [])
      .slice(-8)
      .map((msg, idx) => {
        const role = msg.role === 'user' ? 'User' : 'AI';
        const text = typeof msg.content === 'string' ? msg.content : '';
        return `${idx + 1}. ${role}: ${text.substring(0, 260)}`;
      })
      .join('\n');

    // ChatGPT Saved Memories / Claude User Profile prompt (durable facts ONLY; full chat archive is already in SQLite FTS5!)
    const systemPrompt = `You are a durable user-profile memory manager for DeeperNova AI (like ChatGPT Saved Memories & Claude Profile).
Your job is to extract ONLY durable, long-term personal facts about the user (name/nickname, profession/role, company, ongoing projects, tech stack, preferences, communication style, or explicit "remember this" requests).

Current Durable Profile Memory:
${existingCleanPoints.length > 0 ? existingCleanPoints.map((p) => `- ${p}`).join('\n') : '(empty)'}

STRICT RULES:
1. NEVER write "User prompted: ..." or "AI prompted: ..." or raw chat logs (all past chat transcripts are indexed separately in the database).
2. NEVER record one-off questions, temporary queries, or AI refusals ("tidak menemukan catatan", etc.).
3. PRESERVE all existing valid profile facts; only add NEW durable facts or update changed facts.
4. Start each bullet with "- ". Keep each point short (max 18 words) and factual.
5. If no new durable user facts appear in the conversation, return the exact Current Durable Profile Memory unchanged (or NONE if empty).
6. Output ONLY the bullet points, no preamble or markdown code fences.`;

    const userPrompt = `Recent conversation:\n${conversationText}\n\nReturn updated durable profile bullet points ONLY:`;

    const apiUrl = process.env.DEEPERNOVA_API_URL || 'http://127.0.0.1:8000/v1/chat/completions';
    const modelName = 'deepernova-smart-0.5b';

    let newCleanPoints = [];
    try {
      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelName,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ],
          temperature: 0.15,
          max_tokens: 320,
        }),
      });
      if (response.ok) {
        const data = await response.json();
        const rawOut = String(data.choices?.[0]?.message?.content || '').trim();
        if (rawOut && !/^none$/i.test(rawOut)) {
          newCleanPoints = parseBulletPoints(rawOut).filter(
            (p) => !isNoisyTranscriptBullet(p) && !isQuestion(p) && p.length <= 160
          );
        }
      }
    } catch (llmErr) {
      console.warn('[MEMORY_WRITER] Local LLM fallback skipped:', llmErr.message);
    }

    // Merge deterministically so existing durable memories are NEVER wiped by a weak model response
    const mergedText = mergeMemoryPoints(
      existingCleanPoints.map((p) => `- ${p}`).join('\n'),
      newCleanPoints
    );
    const finalPoints = parseBulletPoints(mergedText).slice(-40);
    if (finalPoints.length === 0) {
      return existingCleanPoints.map((p) => `- ${p}`).join('\n');
    }

    const formattedMemory = finalPoints.map((point) => `- ${point}`).join('\n');
    console.log(`[MEMORY_WRITER] Durable profile memory updated for user ${userId}. Total points: ${finalPoints.length}`);
    return formattedMemory.trim();
  } catch (error) {
    console.error('[MEMORY_WRITER] Error updating global memory:', error.message);
    return currentMemory;
  }
}

export default {
  updateGlobalMemory
};
